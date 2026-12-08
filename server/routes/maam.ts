import { Router, type Request, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { maamEnabled } from '../lib/maamConfig.js'
import {
  createMaamAccount,
  deleteMaamAccount,
  listMaamAccounts,
  saveMaamSecret,
  updateMaamAccount,
} from '../lib/maamAccounts.js'
import type { MaamProvider } from '../lib/maamTypes.js'
import { dotPkce, exchangeDotCode, verifyDotState } from '../lib/maamProtocols/dot.js'
import { protocolFor } from '../lib/maamProtocols/index.js'
import { getMaamCredentials } from '../lib/maamAccounts.js'
import { createMaamGroup, listMaamGroups, updateMaamWorkflow } from '../lib/maamGroups.js'
import { resolveMaamApproval, startDirectRun, startGroupRun, subscribeRun } from '../lib/maamOrchestrator.js'
import type { MaamAccount } from '../lib/maamTypes.js'
import db from '../db.js'

const router = Router()

const PROVIDERS: MaamProvider[] = ['muse', 'hark', 'cue', 'dot', 'xiaodou']
const SECRET_KINDS = ['cookie', 'token', 'oauth', 'api_key'] as const

router.use((_req: Request, res: Response, next) => {
  if (!maamEnabled()) return res.status(404).json({ error: 'Not found' })
  next()
})

function fail(res: Response, error: unknown): Response {
  if (error instanceof Error && error.message === 'not found') {
    return res.status(404).json({ error: 'Not found' })
  }
  if (error instanceof Error && error.message === 'Unauthorized') {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  console.error('[maam] error:', error instanceof Error ? error.message : error)
  return res.status(500).json({ error: 'Internal server error' })
}

function ownedCheck(userId: number, accountId: number): void {
  const row = db.prepare('SELECT 1 FROM maam_accounts WHERE id = ? AND user_id = ?')
    .get(accountId, userId)
  if (!row) throw new Error('not found')
}

/** Callback tidak memakai Bearer: identitas dibuktikan oleh state yang disimpan server. */
router.get('/oauth/:provider/callback', async (req: Request, res: Response) => {
  try {
    const provider = String(req.params.provider || '')
    const state = String(req.query.state || '')
    const code = String(req.query.code || '')
    if (!verifyDotState(state) || !code) return res.status(400).send('State OAuth tidak valid atau kadaluarsa')
    const row = db.prepare('SELECT * FROM maam_oauth_states WHERE state = ?').get(state) as {
      user_id: number
      provider: string
      account_id: number
      code_verifier: string
    } | undefined
    db.prepare('DELETE FROM maam_oauth_states WHERE state = ?').run(state)
    if (!row || row.provider !== provider) return res.status(400).send('State OAuth tidak cocok')
    if (provider === 'dot') {
      const tokens = await exchangeDotCode(code, row.code_verifier)
      await saveMaamSecret(row.user_id, row.account_id, 'oauth', JSON.stringify({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: Date.now() + 3600_000,
      }))
    } else {
      await saveMaamSecret(row.user_id, row.account_id, 'token', code)
    }
    res.redirect('/tools/multi-agent?oauth=ok')
  } catch (e) { fail(res, e) }
})

router.use(authenticateToken)

function userId(req: AuthRequest): number {
  const id = req.user?.id
  if (!id) throw new Error('Unauthorized')
  return id
}

router.get('/state', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ enabled: true, accounts: await listMaamAccounts(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.get('/accounts', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ accounts: await listMaamAccounts(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.post('/accounts', async (req: AuthRequest, res: Response) => {
  try {
    const provider = String(req.body?.provider || '')
    if (!PROVIDERS.includes(provider as MaamProvider)) {
      return res.status(400).json({ error: 'Provider tidak dikenal' })
    }
    const alias = String(req.body?.alias || '').trim().slice(0, 80) || provider
    const account = await createMaamAccount(userId(req), {
      provider: provider as MaamProvider,
      alias,
      uuid: req.body?.uuid ? String(req.body.uuid).slice(0, 120) : undefined,
    })
    res.status(201).json(account)
  } catch (e) { fail(res, e) }
})

router.patch('/accounts/:id', async (req: AuthRequest, res: Response) => {
  try {
    const patch: Record<string, unknown> = {}
    for (const key of ['alias', 'proxy_url', 'lightweight_chat', 'active_agent']) {
      if (req.body?.[key] !== undefined) patch[key] = req.body[key]
    }
    res.json(await updateMaamAccount(userId(req), Number(req.params.id), patch))
  } catch (e) { fail(res, e) }
})

router.delete('/accounts/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteMaamAccount(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/accounts/:id/secrets', async (req: AuthRequest, res: Response) => {
  try {
    const kind = String(req.body?.kind || '')
    if (!(SECRET_KINDS as readonly string[]).includes(kind)) {
      return res.status(400).json({ error: 'Jenis secret tidak dikenal' })
    }
    const value = String(req.body?.value || '')
    if (!value) return res.status(400).json({ error: 'Nilai secret kosong' })
    const id = Number(req.params.id)
    ownedCheck(userId(req), id)
    await saveMaamSecret(userId(req), id, kind as typeof SECRET_KINDS[number], value)
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.get('/oauth/:provider/start', (req: AuthRequest, res: Response) => {
  try {
    const provider = String(req.params.provider || '')
    if (!['hark', 'cue', 'dot'].includes(provider)) {
      return res.status(400).json({ error: 'Provider OAuth tidak dikenal' })
    }
    const accountId = Number(req.query.account_id || 0)
    if (!accountId) return res.status(400).json({ error: 'account_id wajib diisi' })
    ownedCheck(userId(req), accountId)
    const { verifier, challenge, state } = dotPkce()
    db.prepare(
      'INSERT INTO maam_oauth_states (state, user_id, provider, account_id, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(state, userId(req), provider, accountId, verifier, Date.now() + 10 * 60 * 1000)

    if (provider === 'dot') {
      const clientId = process.env.MAAM_DOT_CLIENT_ID || 'app_EMoamEEZEWlj'
      const redirect = encodeURIComponent(`${process.env.APP_URL || ''}/api/maam/oauth/dot/callback`)
      return res.redirect(
        `https://auth.openai.com/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${redirect}&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`,
      )
    }
    const official = provider === 'cue' ? 'https://cue.im/login' : 'https://app.hark.com/login'
    res.redirect(`${official}?state=${encodeURIComponent(state)}`)
  } catch (e) { fail(res, e) }
})

router.post('/accounts/:id/test', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const account = db.prepare('SELECT * FROM maam_accounts WHERE id = ? AND user_id = ?')
      .get(id, uid) as MaamAccount | undefined
    if (!account) throw new Error('not found')
    const creds = await getMaamCredentials(uid, id)
    const status = await protocolFor(account.provider).status(account, creds)
    res.json(status)
  } catch (e) { fail(res, e) }
})

router.get('/groups', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ groups: await listMaamGroups(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups', async (req: AuthRequest, res: Response) => {
  try {
    const group = await createMaamGroup(userId(req), {
      name: String(req.body?.name || 'Grup'),
      memberAccountIds: Array.isArray(req.body?.memberAccountIds) ? req.body.memberAccountIds.map(Number) : [],
      workflow: req.body?.workflow,
      maxRelayHops: req.body?.maxRelayHops ? Number(req.body.maxRelayHops) : undefined,
    })
    res.status(201).json(group)
  } catch (e) { fail(res, e) }
})

router.patch('/groups/:id/workflow', async (req: AuthRequest, res: Response) => {
  try {
    await updateMaamWorkflow(
      userId(req),
      Number(req.params.id),
      req.body?.workflow || 'parallel',
      Number(req.body?.maxRelayHops || 2),
    )
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const run = await startGroupRun(userId(req), Number(req.params.id), String(req.body?.prompt || ''), {
      workflow: req.body?.workflow,
      maxRelayHops: req.body?.maxRelayHops ? Number(req.body.maxRelayHops) : undefined,
    })
    res.status(201).json(run)
  } catch (e) { fail(res, e) }
})

router.post('/direct/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const run = await startDirectRun(userId(req), Number(req.params.id), String(req.body?.prompt || ''))
    res.status(201).json(run)
  } catch (e) { fail(res, e) }
})

router.get('/stream/:runId', (req: AuthRequest, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  const off = subscribeRun(String(req.params.runId), (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`)
    if (event.type === 'done') { off(); res.end() }
  })
  req.on('close', off)
})

router.post('/runs/:runId/approval', async (req: AuthRequest, res: Response) => {
  try {
    await resolveMaamApproval(
      userId(req),
      String(req.params.runId),
      String(req.body?.approvalId || ''),
      req.body?.decision === 'approve' ? 'approve' : 'reject',
    )
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

function escapeMd(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/`/g, '\\`')
}

router.get('/groups/:id/export.md', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const groupId = Number(req.params.id)
    ownedCheck(uid, groupId)
    const rows = db.prepare(
      `SELECT role, text, created_at FROM maam_messages
       WHERE user_id = ? AND group_id = ? ORDER BY id ASC`,
    ).all(uid, groupId) as { role: string; text: string; created_at: string }[]
    const lines = [`# Obrolan Grup #${groupId}`, '']
    for (const r of rows) lines.push(`**${r.role}** — ${r.created_at}\n\n${escapeMd(r.text)}\n`)
    res.type('text/markdown').send(lines.join('\n'))
  } catch (e) { fail(res, e) }
})

export default router
