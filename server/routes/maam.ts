import { Router, type Request, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { maamEnabled } from '../lib/maamConfig.js'
import {
  createMaamAccount,
  deleteMaamAccount,
  getMaamCredentials,
  listMaamAccounts,
  saveMaamSecret,
  updateMaamAccount,
} from '../lib/maamAccounts.js'
import type { MaamProvider } from '../lib/maamTypes.js'

const router = Router()

const PROVIDERS: MaamProvider[] = ['muse', 'hark', 'cue', 'dot', 'xiaodou']
const SECRET_KINDS = ['cookie', 'token', 'oauth', 'api_key'] as const

router.use((_req: Request, res: Response, next) => {
  if (!maamEnabled()) return res.status(404).json({ error: 'Not found' })
  next()
})
router.use(authenticateToken)

function userId(req: AuthRequest): number {
  const id = req.user?.id
  if (!id) throw new Error('Unauthorized')
  return id
}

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

router.get('/state', async (req: AuthRequest, res: Response) => {
  try {
    const accounts = await listMaamAccounts(userId(req))
    res.json({ enabled: true, accounts })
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
    await saveMaamSecret(userId(req), Number(req.params.id), kind as typeof SECRET_KINDS[number], value)
    await getMaamCredentials(userId(req), Number(req.params.id)) // pastikan bisa didekripsi
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/accounts/:id/test', async (req: AuthRequest, res: Response) => {
  try {
    const account = await listMaamAccounts(userId(req))
    if (!account.some((a) => a.id === Number(req.params.id))) {
      return res.status(404).json({ error: 'Not found' })
    }
    res.json({ auth: 'unknown', note: 'Protocol adapter belum terpasang' })
  } catch (e) { fail(res, e) }
})

export default router
