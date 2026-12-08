import { randomUUID } from 'node:crypto'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { appendMaamMessage, type GroupRecord } from './maamGroups.js'
import { getMaamCredentials } from './maamAccounts.js'
import { protocolFor as defaultProtocolFor, type MaamProtocol } from './maamProtocols/index.js'
import type { MaamAccount, MaamCredential, MaamEvent, MaamProvider } from './maamTypes.js'

ensureMaamTables()

export interface OrchestratorDeps {
  protocolFor?: (provider: MaamProvider) => MaamProtocol
  getCredentials?: (userId: number, accountId: number) => Promise<MaamCredential>
  appendMessage?: (userId: number, groupId: number | null, accountId: number | null, role: 'user' | 'agent', text: string) => Promise<number>
}

export interface GroupRunOptions {
  deps?: OrchestratorDeps
  workflow?: 'parallel' | 'review' | 'a2a_relay'
  maxRelayHops?: number
}

const listeners = new Map<string, Set<(e: MaamEvent) => void>>()
const finishedRuns = new Set<string>()
const runOwners = new Map<string, number>()

function emit(runId: string, event: MaamEvent): void {
  if (event.type === 'done') finishedRuns.add(runId)
  for (const cb of listeners.get(runId) || []) cb(event)
}

export function subscribeRun(
  runId: string,
  cb: (e: MaamEvent) => void,
  userId?: number,
): () => void {
  const owner = runOwners.get(runId)
  if (userId !== undefined && owner !== undefined && owner !== userId) {
    throw new Error('forbidden')
  }
  const set = listeners.get(runId) || new Set()
  set.add(cb)
  listeners.set(runId, set)
  if (finishedRuns.has(runId) || owner === undefined) {
    setImmediate(() => cb({ type: 'done', at: Date.now() }))
  }
  return () => { set.delete(cb) }
}

function groupOf(userId: number, groupId: number): GroupRecord {
  const row = db.prepare('SELECT * FROM maam_groups WHERE id = ? AND user_id = ?')
    .get(groupId, userId) as Omit<GroupRecord, 'members'> | undefined
  if (!row) throw new Error('not found')
  const members = (db.prepare('SELECT account_id FROM maam_group_members WHERE group_id = ? AND user_id = ?')
    .all(groupId, userId) as { account_id: number }[]).map((m) => m.account_id)
  return { ...row, workflow: row.workflow as GroupRecord['workflow'], members }
}

function accountOf(userId: number, id: number): MaamAccount {
  const row = db.prepare('SELECT * FROM maam_accounts WHERE id = ? AND user_id = ?')
    .get(id, userId) as MaamAccount | undefined
  if (!row) throw new Error('not found')
  return row
}

interface PendingApproval {
  account: MaamAccount
  creds: MaamCredential
  protocol: MaamProtocol
  resolve: (decision: 'approve' | 'reject') => void
}

const pendingApprovals = new Map<string, PendingApproval>()

async function memberTurn(
  userId: number,
  account: MaamAccount,
  prompt: string,
  deps: OrchestratorDeps,
  runId: string,
): Promise<string> {
  const protocol = (deps.protocolFor || defaultProtocolFor)(account.provider)
  const creds = deps.getCredentials
    ? await deps.getCredentials(userId, account.id)
    : await getMaamCredentials(userId, account.id)
  let text = ''
  let currentPrompt = prompt
  for (let round = 0; round < 5; round++) {
    let approvalDecision: Promise<'approve' | 'reject'> | null = null
    for await (const event of protocol.send(account, creds, { prompt: currentPrompt })) {
      if (event.type === 'approval' && event.approvalId) {
        const approvalId = event.approvalId
        // Daftarkan approval SEBELUM emit agar resolve dari subscriber tidak race.
        approvalDecision = new Promise<'approve' | 'reject'>((resolve) => {
          pendingApprovals.set(`${runId}:${approvalId}`, { account, creds, protocol, resolve })
        })
        emit(runId, event)
        break
      }
      // `done` dari adapter menandai satu member, bukan akhir run — jangan diteruskan.
      if (event.type !== 'done') emit(runId, event)
      if (event.type === 'text' && event.text) text += event.text
    }
    if (!approvalDecision) return text
    const decision = await approvalDecision
    currentPrompt = `${prompt}\n[Lanjutkan setelah approval: ${decision}]`
  }
  return text
}

export async function startGroupRun(
  userId: number,
  groupId: number,
  prompt: string,
  options: GroupRunOptions = {},
): Promise<{ runId: string }> {
  const group = groupOf(userId, groupId)
  const runId = randomUUID()
  runOwners.set(runId, userId)
  db.prepare('INSERT INTO maam_group_runs (user_id, group_id, status) VALUES (?, ?, ?)')
    .run(userId, groupId, 'running')
  const deps = options.deps || {}
  const workflow = options.workflow || group.workflow
  const maxHops = Math.max(1, Math.min(3, options.maxRelayHops ?? group.max_relay_hops))
  const append = deps.appendMessage || appendMaamMessage

  setImmediate(async () => {
    try {
      await append(userId, groupId, null, 'user', prompt)
      const members = group.members.map((id) => accountOf(userId, id))
      if (workflow === 'parallel') {
        await Promise.all(members.map(async (m) => {
          const out = await memberTurn(userId, m, prompt, deps, runId)
          if (out) await append(userId, groupId, m.id, 'agent', out)
        }))
      } else {
        let current = prompt
        const count = workflow === 'a2a_relay' ? Math.min(maxHops, members.length) : members.length
        for (let i = 0; i < count; i++) {
          const out = await memberTurn(userId, members[i]!, current, deps, runId)
          if (out) {
            await append(userId, groupId, members[i]!.id, 'agent', out)
            current = `${prompt}\n\nKonteks sebelumnya:\n${out}`
          }
        }
      }
      db.prepare(`UPDATE maam_group_runs SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND group_id = ? AND status = 'running'`)
        .run(userId, groupId)
    } catch (e) {
      emit(runId, { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Error', at: Date.now() })
    } finally {
      emit(runId, { type: 'done', at: Date.now() })
    }
  })
  return { runId }
}

export async function startDirectRun(userId: number, accountId: number, prompt: string): Promise<{ runId: string }> {
  const account = accountOf(userId, accountId)
  const runId = randomUUID()
  runOwners.set(runId, userId)
  setImmediate(async () => {
    try {
      await memberTurn(userId, account, prompt, {}, runId)
    } catch (e) {
      emit(runId, { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Error', at: Date.now() })
    } finally {
      emit(runId, { type: 'done', at: Date.now() })
    }
  })
  return { runId }
}

export async function resolveMaamApproval(
  userId: number,
  runId: string,
  approvalId: string,
  decision: 'approve' | 'reject',
): Promise<void> {
  const owner = runOwners.get(runId)
  if (owner !== undefined && owner !== userId) throw new Error('forbidden')
  const key = `${runId}:${approvalId}`
  const pending = pendingApprovals.get(key)
  if (!pending) throw new Error('not found')
  pendingApprovals.delete(key)
  await pending.protocol.resolveApproval(pending.account, pending.creds, approvalId, decision)
  pending.resolve(decision)
}
