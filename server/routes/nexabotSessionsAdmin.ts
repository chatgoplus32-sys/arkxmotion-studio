// API admin untuk empat session Nexabot. Tidak pernah mengembalikan cookie,
// API key, atau payload terenkripsi.
import { Router, type Response } from 'express'
import { authenticateToken, requireAdmin, type AuthRequest } from '../middleware/auth.js'
import {
  SESSION_IDS,
  getSession,
  listSessions,
  setAvailability,
  setHealth,
  upsertSession,
} from '../lib/nexabotSessionManager.js'
import { probeSession } from '../lib/nexabotSessionHealth.js'
import { orchestratorEnabled } from '../lib/nexabotOrchestratorWorker.js'

const router = Router()
router.use(authenticateToken, requireAdmin)

const ACTIONS = new Set(['test', 'reauthenticate', 'enable', 'disable', 'pause', 'resume'])

function isSessionId(id: string): boolean {
  return (SESSION_IDS as readonly string[]).includes(id)
}

router.get('/', (_req, res: Response) => {
  res.json({ sessions: listSessions(), orchestratorEnabled: orchestratorEnabled() })
})

router.post('/:id/:action', async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id || '')
    const action = String(req.params.action || '')
    if (!isSessionId(id)) return res.status(404).json({ error: 'Session tidak dikenal' })
    if (!ACTIONS.has(action)) return res.status(404).json({ error: 'Aksi tidak dikenal' })

    switch (action) {
      case 'test': {
        const result = await probeSession(id)
        return res.json({ ok: true, result })
      }
      case 'reauthenticate': {
        const { sessionId, kind, secret, apiKey } = req.body || {}
        // sessionId eksplisit wajib: mencegah kredensial masuk ke session yang salah.
        if (!sessionId || String(sessionId) !== id) {
          return res.status(400).json({ error: 'sessionId wajib diisi dan harus sama dengan session pada URL' })
        }
        if (kind !== 'cookie' && kind !== 'api_key') {
          return res.status(400).json({ error: 'kind harus cookie atau api_key' })
        }
        if (!secret || typeof secret !== 'string') {
          return res.status(400).json({ error: 'secret wajib diisi' })
        }
        const existing = getSession(id)
        upsertSession({
          id,
          label: existing?.label || id,
          authenticationType: kind,
          secret,
          apiKey: typeof apiKey === 'string' ? apiKey : undefined,
        })
        setHealth(id, 'VALID')
        return res.json({ ok: true, message: 'Kredensial session diperbarui' })
      }
      case 'enable': setAvailability(id, true, false); break
      case 'disable': setAvailability(id, false, false); break
      case 'pause': setAvailability(id, true, true); break
      case 'resume': setAvailability(id, true, false); break
    }
    return res.json({ ok: true })
  } catch (error: any) {
    console.error('[nexabot-sessions-admin]', error?.message || error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
