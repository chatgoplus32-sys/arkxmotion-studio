import { Router, Response } from 'express'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { fetchExternalMedia, UploadError } from '../lib/uploadGuards.js'

const router = Router()
const G5_BACKEND = 'https://aistudio-backend.calmdesert-ca599847.centralindia.azurecontainerapps.io'

async function fetchWithRetry(url: string, opts: RequestInit, retries = 2, delayMs = 1500): Promise<globalThis.Response> {
  let lastErr: Error | null = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try { return await fetch(url, opts) } catch (e: any) {
      lastErr = e
      const msg = (e.message || '').toLowerCase()
      if ((msg.includes('fetch failed') || msg.includes('network') || msg.includes('econnreset') || msg.includes('timeout') || msg.includes('socket hang up')) && attempt < retries) {
        await new Promise(r => setTimeout(r, delayMs * (attempt + 1)))
        continue
      }
      throw e
    }
  }
  throw lastErr ?? new Error('fetch gagal')
}

async function g5Fetch(path: string, headers: Record<string, string>, options: { method?: string; body?: any; timeout?: number } = {}): Promise<any> {
  const { method = 'GET', body, timeout = 30000 } = options
  const fetchOpts: RequestInit = { method, headers: { ...headers }, signal: AbortSignal.timeout(timeout) }
  if (body && method !== 'GET') fetchOpts.body = JSON.stringify(body)
  const res = await fetchWithRetry(`${G5_BACKEND}${path}`, fetchOpts, 2, 1500)
  const text = await res.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { data = text }
  console.log(`[g5Fetch] ${method} ${path} → ${res.status}`, text.slice(0, 500))
  if (!res.ok) {
    let detail: string
    if (typeof data === 'object' && data !== null) {
      const raw = data.detail || data.message || data.error || ''
      detail = typeof raw === 'object' ? JSON.stringify(raw) : String(raw)
    } else { detail = String(data).slice(0, 200) }
    throw new Error(`G5 HTTP ${res.status}: ${detail || 'request gagal'}`)
  }
  return data
}

function parseAuthHeaders(raw: any): Record<string, string> {
  if (!raw) throw new Error('Missing authHeaders')
  if (typeof raw === 'string') { try { return JSON.parse(raw) } catch { throw new Error('authHeaders: JSON parse gagal') } }
  if (typeof raw === 'object') return raw
  throw new Error('authHeaders: format tidak dikenal')
}

const G5_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/
const G5_MODEL_PATH_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)+$/

function buildHeaders(authHeaders: Record<string, string>, orgId?: string | null): Record<string, string> {
  const auth = authHeaders['Authorization'] || authHeaders['authorization'] || ''
  const h: Record<string, string> = { Accept: '*/*' }
  // Hanya Bearer token member sendiri; header lain dari klien tidak diteruskan.
  if (/^Bearer\s+\S+$/.test(String(auth).trim())) h['Authorization'] = String(auth).trim()
  if (orgId && G5_ID_RE.test(String(orgId))) h['x-organization-id'] = String(orgId)
  return h
}

// P0-5 audit 7 Des 2026: semua aksi wajib login (authenticateToken) dan aksi
// `upload` tidak lagi fetch fileUrl mentah — fetchExternalMedia memblokir IP
// privat (DNS resolve + cek tiap redirect), membatasi 200 MB, dan hanya
// menerima media (video/audio/gambar). Dulu: tanpa auth, URL apa pun
// di-fetch lalu seluruh isinya di-buffer ke RAM (SSRF + OOM).
router.post('/', authenticateToken, (req: AuthRequest, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

  if (req.method === 'OPTIONS') return res.status(200).end()

  ;(async () => {
    try {
      const body = req.body || {}
      const { action } = body
      if (!action) return res.status(400).json({ ok: false, error: 'Missing action' })

      if (action === 'info') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const headers = buildHeaders(authHeaders)
        headers['Content-Type'] = 'application/json'
        const data = await g5Fetch('/api/v1/auth/me/info', headers, { method: 'POST', body: {}, timeout: 15000 })
        return res.json({ ok: true, data })
      }

      if (action === 'submit') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { payload, orgId } = body
        if (!payload) return res.status(400).json({ ok: false, error: 'Missing payload' })
        const headers = buildHeaders(authHeaders, orgId)
        headers['Content-Type'] = 'application/json'
        const data = await g5Fetch('/api/v1/model-garden/submit-form-stream', headers, { method: 'POST', body: payload, timeout: 120000 })
        return res.json({ ok: true, data })
      }

      if (action === 'status') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { taskId, orgId } = body
        if (!taskId || !G5_ID_RE.test(String(taskId))) return res.status(400).json({ ok: false, error: 'taskId tidak valid' })
        const data = await g5Fetch(`/api/v1/unit-sessions/${encodeURIComponent(taskId)}`, buildHeaders(authHeaders, orgId), { timeout: 15000 })
        return res.json({ ok: true, data: data?.latest_inference ?? data })
      }

      if (action === 'session-create') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { payload, orgId } = body
        if (!payload) return res.status(400).json({ ok: false, error: 'Missing payload' })
        const headers = buildHeaders(authHeaders, orgId)
        headers['Content-Type'] = 'application/json'
        const data = await g5Fetch('/api/v1/unit-sessions', headers, { method: 'POST', body: payload, timeout: 30000 })
        return res.json({ ok: true, data })
      }

      if (action === 'session-link') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { uploadIds, sessionId, orgId } = body
        if (!Array.isArray(uploadIds) || uploadIds.length === 0 || uploadIds.length > 20
            || uploadIds.some((u: unknown) => !G5_ID_RE.test(String(u)))
            || !sessionId || !G5_ID_RE.test(String(sessionId))) {
          return res.status(400).json({ ok: false, error: 'uploadIds/sessionId tidak valid' })
        }
        const headers = buildHeaders(authHeaders, orgId)
        headers['Content-Type'] = 'application/json'
        const data = await g5Fetch('/api/v1/uploads/link-session', headers, { method: 'PATCH', body: { upload_ids: uploadIds, session_id: sessionId }, timeout: 30000 })
        return res.json({ ok: true, data })
      }

      if (action === 'estimate') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { modelPath, formFields, orgId } = body
        if (!modelPath || !G5_MODEL_PATH_RE.test(String(modelPath)) || String(modelPath).includes('..')) {
          return res.status(400).json({ ok: false, error: 'modelPath tidak valid' })
        }
        const headers = buildHeaders(authHeaders, orgId)
        headers['Content-Type'] = 'application/json'
        const data = await g5Fetch('/api/v1/model-garden/estimate-credits', headers, { method: 'POST', body: { model_path: modelPath, form_fields: formFields || {} }, timeout: 15000 })
        return res.json({ ok: true, data })
      }

      if (action === 'upload') {
        const authHeaders = parseAuthHeaders(body.authHeaders)
        const { fileUrl, fileName, contentType, orgId } = body
        if (!fileUrl) return res.status(200).json({ ok: false, error: 'Missing fileUrl' })

        // fetchExternalMedia: tolak URL internal (SSRF), ikuti redirect hanya
        // ke host aman, batas 200 MB, tolak bukan-media (termasuk halaman HTML
        // seperti tmpfiles.org — link file langsung tetap didukung).
        let media: { buffer: Buffer; mimeType: string; ext: string }
        try {
          media = await fetchExternalMedia(fileUrl)
        } catch (err: any) {
          if (err instanceof UploadError) {
            return res.status(200).json({ ok: false, error: err.message })
          }
          throw err
        }

        const fileBuffer = media.buffer
        const ext = fileName?.split('.').pop() || media.ext
        const headers = buildHeaders(authHeaders, orgId)
        delete headers['Content-Type']
        const formData = new FormData()
        formData.append('file', new Blob([new Uint8Array(fileBuffer)], { type: contentType || media.mimeType }), fileName || `upload.${ext}`)
        const uploadRes = await fetchWithRetry(`${G5_BACKEND}/api/v1/file-upload`, { method: 'POST', headers, body: formData, signal: AbortSignal.timeout(120000) }, 2, 2000)
        const text = await uploadRes.text()
        let data: any = null
        try { data = JSON.parse(text) } catch { data = text }
        if (!uploadRes.ok) return res.status(200).json({ ok: false, error: `Upload gagal (${uploadRes.status})` })
        const fileUrl2 = data?.file_url || data?.url
        if (!fileUrl2) return res.status(200).json({ ok: false, error: 'Upload gagal: file_url tidak ditemukan' })
        return res.json({ ok: true, data: { file_url: fileUrl2, upload_id: data?.upload_id ?? null } })
      }

      return res.status(400).json({ ok: false, error: `Unknown action: ${action}` })
    } catch (err: any) {
      console.error(`[galleri5-proxy] error:`, err.message)
      return res.status(502).json({ ok: false, error: err.message })
    }
  })()
})

export default router
