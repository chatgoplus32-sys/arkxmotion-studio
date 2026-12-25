import { Router } from 'express'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

export function verifikasiSignatureGithub(rawBody: Buffer, signature: string, secret: string): boolean {
  if (!secret || !signature.startsWith('sha256=')) return false
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

let deployBerjalan = false

const router = Router()

// Webhook deploy GitHub: push ke main -> git pull -> build -> pm2 restart.
// Aktif hanya bila DEPLOY_WEBHOOK_SECRET terpasang di env server.
router.post('/', (req, res) => {
  const secret = String(process.env.DEPLOY_WEBHOOK_SECRET || '').trim()
  if (!secret) return res.status(503).json({ ok: false, error: 'webhook deploy belum diaktifkan' })
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('')
  const signature = String(req.headers['x-hub-signature-256'] || '')
  if (!verifikasiSignatureGithub(raw, signature, secret)) {
    return res.status(401).json({ ok: false, error: 'signature tidak valid' })
  }
  const event = String(req.headers['x-github-event'] || '')
  if (event === 'ping') return res.json({ ok: true, pong: true })
  let payload: any = {}
  try { payload = JSON.parse(raw.toString('utf8')) } catch { /* abaikan */ }
  if (event !== 'push' || payload?.ref !== 'refs/heads/main') {
    return res.json({ ok: true, dilewati: true })
  }
  if (deployBerjalan) return res.json({ ok: true, antre: true })
  deployBerjalan = true
  res.json({ ok: true, deploy: 'dimulai' })
  const cwd = process.cwd()
  const cmd = 'git pull --ff-only >> /tmp/deploy-webhook.log 2>&1 && npm run build >> /tmp/deploy-webhook.log 2>&1 && pm2 restart arkxmotion --update-env >> /tmp/deploy-webhook.log 2>&1'
  const child = spawn('setsid', ['bash', '-lc', cmd], { cwd, detached: true, stdio: 'ignore' })
  child.on('exit', () => { deployBerjalan = false })
  child.on('error', () => { deployBerjalan = false })
  child.unref()
})

export default router
