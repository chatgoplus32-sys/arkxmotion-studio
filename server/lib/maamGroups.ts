import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'

ensureMaamTables()

export type MaamWorkflow = 'parallel' | 'review' | 'a2a_relay'

export interface GroupRecord {
  id: number
  user_id: number
  name: string
  workflow: MaamWorkflow
  max_relay_hops: number
  created_at: string
  updated_at: string
  members: number[]
}

function owned(userId: number, groupId: number): GroupRecord {
  const row = db.prepare('SELECT * FROM maam_groups WHERE id = ? AND user_id = ?')
    .get(groupId, userId) as Omit<GroupRecord, 'members'> | undefined
  if (!row) throw new Error('not found')
  const members = (db.prepare('SELECT account_id FROM maam_group_members WHERE group_id = ? AND user_id = ?')
    .all(groupId, userId) as { account_id: number }[]).map((m) => m.account_id)
  return { ...row, workflow: row.workflow as MaamWorkflow, members }
}

export async function createMaamGroup(
  userId: number,
  input: { name: string; memberAccountIds: number[]; workflow?: MaamWorkflow; maxRelayHops?: number },
): Promise<{ id: number }> {
  const result = db.prepare(
    `INSERT INTO maam_groups (user_id, name, workflow, max_relay_hops) VALUES (?, ?, ?, ?)`,
  ).run(userId, String(input.name || 'Grup').slice(0, 100), input.workflow || 'parallel', input.maxRelayHops ?? 2)
  const id = Number(result.lastInsertRowid)
  const insertMember = db.prepare(
    'INSERT INTO maam_group_members (user_id, group_id, account_id) VALUES (?, ?, ?)',
  )
  db.transaction(() => {
    for (const accountId of input.memberAccountIds || []) insertMember.run(userId, id, Number(accountId))
  })()
  return { id }
}

export async function listMaamGroups(userId: number): Promise<GroupRecord[]> {
  const rows = db.prepare('SELECT * FROM maam_groups WHERE user_id = ? ORDER BY id DESC')
    .all(userId) as Omit<GroupRecord, 'members'>[]
  return rows.map((r) => owned(userId, r.id))
}

export async function updateMaamWorkflow(
  userId: number,
  groupId: number,
  workflow: MaamWorkflow,
  maxRelayHops: number,
): Promise<void> {
  owned(userId, groupId)
  const result = db.prepare(
    `UPDATE maam_groups SET workflow = ?, max_relay_hops = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(workflow, Math.max(1, Math.min(3, maxRelayHops)), groupId, userId)
  if (result.changes === 0) throw new Error('not found')
}

export async function appendMaamMessage(
  userId: number,
  groupId: number | null,
  accountId: number | null,
  role: 'user' | 'agent',
  text: string,
): Promise<number> {
  if (groupId) owned(userId, groupId)
  const result = db.prepare(
    'INSERT INTO maam_messages (user_id, group_id, account_id, role, text) VALUES (?, ?, ?, ?, ?)',
  ).run(userId, groupId, accountId, role, text)
  return Number(result.lastInsertRowid)
}
