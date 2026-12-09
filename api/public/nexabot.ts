import type { VercelRequest, VercelResponse } from '../vercel-types.ts'
import {
  NexabotUpstreamError,
  fetchNexabotUpstream,
  nexabotErrorAdvice,
  nexabotErrorCause,
  nexabotRelayHeaders,
  nexabotVideoModelError,
  nexabotWebModelId,
  type NexabotProxyAction,
} from '../../shared/nexabotProxy.js'

const NEXABOT_BASE = 'https://nexabot.id'

function isTimeout(err: any) {
  return err?.name === 'TimeoutError' || err?.name === 'AbortError'
}

/**
 * Satu call upstream dengan timeout & retry sesuai jenis request (kebijakan
 * bersama di shared/nexabotProxy.ts) lalu teruskan status + body apa adanya.
 * Read-only diulang; submit/generate tidak (hindari job & kredit ganda).
 */
async function relayJson(
  res: VercelResponse,
  action: NexabotProxyAction,
  url: string,
  init: RequestInit,
): Promise<void> {
  const { response, attempts, shared } = await fetchNexabotUpstream(url, init, {
    action,
    onRetry: ({ attempt, status, delayMs, message }) =>
      console.warn(
        `[nexabot-proxy] ${action} percobaan ${attempt} gagal (${message}${status ? ` HTTP ${status}` : ''}) — coba lagi dalam ${delayMs}ms`,
      ),
  })
  const text = await response.text()
  const sharedNote = shared ? ' (single-flight: respons dipakai bersama)' : ''
  console.log(`[nexabot-proxy] ${action} ${response.status}${attempts > 1 ? ` (percobaan ke-${attempts})` : ''}${sharedNote}: ${text.slice(0, 300)}`)
  res.writeHead(response.status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    ...nexabotRelayHeaders(response),
  })
  res.end(text)
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, X-Nexabot-Cookie, Authorization')

  if (req.method === 'OPTIONS') return res.status(200).end()

  try {
    const apiKey = req.headers['x-api-key'] as string | undefined
    // Mode session: cookie login nexabot.id dikirim sebagai X-Nexabot-Cookie
    // (browser melarang set header `Cookie`), lalu diterjemahkan ke `Cookie`
    // upstream. Hanya jalur web /generate yang menghormati paket Unlimited.
    const cookies = req.headers['x-nexabot-cookie'] as string | undefined
    if (!apiKey && !cookies) {
      return res.status(400).json({ ok: false, error: 'Missing X-Api-Key / X-Nexabot-Cookie header' })
    }

    const sessionHeaders = (): Record<string, string> => ({
      'Cookie': cookies as string,
      'Origin': NEXABOT_BASE,
      'Referer': `${NEXABOT_BASE}/`,
    })
    const authHeaders = (): Record<string, string> => (cookies ? sessionHeaders() : { 'x-api-key': apiKey as string })
    const requireApiKey = (what: string) => {
      if (!apiKey) return res.status(400).json({ ok: false, error: `${what} butuh X-Api-Key (mode API key)` })
      return null
    }

    // Dukung dua bentuk URL: ?action=credit (gaya lama) dan path-based
    // /credit, /generate, /submit, /job/:id, /download/:id — bentuk kedua yang
    // dipakai klien ARKXMotion (src/lib/nexabot.ts) & backend Express lokal,
    // agar satu klien jalan di lokal maupun produksi.
    const urlPath = (req.url || '').split('?')[0]
    const pathAction = urlPath.match(/\/(credit|submit|generate|session|job|download)(?:\/|$)/)?.[1]
    const jobIdFromPath = urlPath.match(/\/(?:job|download)\/([^/?]+)/)?.[1]
    const action = (req.query.action || req.body?.action || pathAction) as string

    // ── Action: credit (check balance) ──
    if (action === 'credit' || req.url?.includes('action=credit')) {
      const missing = requireApiKey('Cek saldo')
      if (missing) return missing
      console.log(`[nexabot-proxy] GET /api/v1/api/credit`)
      // /credit sering menggantung di sisi ARKX Nxbot — 30s × 3 percobaan dengan
      // backoff jauh lebih jarang berakhir 504 daripada satu kali 20s.
      await relayJson(res, 'credit', `${NEXABOT_BASE}/api/v1/api/credit`, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey as string,
          'Accept': 'application/json',
        },
      })
      return
    }

    // ── Action: session (mode cookie → status sesi & paket Unlimited) ──
    // Probe read-only ke endpoint web /api/v1/credits.
    if (action === 'session') {
      if (!cookies) {
        return res.status(400).json({ ok: false, error: 'Cek sesi butuh X-Nexabot-Cookie header' })
      }
      console.log(`[nexabot-proxy] GET /api/v1/credits (session probe)`)
      await relayJson(res, 'session', `${NEXABOT_BASE}/api/v1/credits`, {
        method: 'GET',
        headers: {
          ...sessionHeaders(),
          'Accept': 'application/json',
        },
      })
      return
    }

    // ── Action: generate (mode session / cookie → web endpoint) ──
    // POST /api/v1/generate dengan cookie login. Kalau akun punya paket
    // Unlimited, generate tidak dipotong kredit (beda dari API key).
    if (action === 'generate') {
      if (!cookies) {
        return res.status(400).json({ ok: false, error: 'Mode session butuh X-Nexabot-Cookie header' })
      }
      const body = req.body
      // Model video divalidasi dulu supaya permintaan invalid tidak menyentuh
      // upstream sama sekali (lihat nexabotVideoModelError).
      const salahModel = nexabotVideoModelError(body?.model)
      if (salahModel) return res.status(400).json({ ok: false, error: salahModel })
      console.log(`[nexabot-proxy] POST /api/v1/generate (session, mode: ${body.mode})`)

      const upstreamBody: Record<string, any> = {
        mode: body.mode,
        prompt: body.prompt,
      }
      if (body.ratio !== undefined) upstreamBody.ratio = body.ratio
      if (body.aspect !== undefined) upstreamBody.aspect = body.aspect
      if (body.voice) upstreamBody.voice = body.voice
      if (body.media) upstreamBody.media = body.media
      // Resolusi video 720|1080 & durasi (detik, mode Google Vids
      // t2v/sfv/i2v/extend: default 15, rentang 1–60) — docs nexabot.id/api-docs.
      if (body.resolution !== undefined) upstreamBody.resolution = body.resolution
      if (body.duration !== undefined) upstreamBody.duration = body.duration
      if (body.telegram_id) upstreamBody.telegram_id = body.telegram_id
      // Id model diterjemahkan ke id internal WEB (omni_lama → vertex_omni_flash):
      // web mengabaikan id API yang asing dan job-nya jatuh ke omni_flash. Default
      // (omni_flash) tidak dikirim sama sekali (update 10 Nov 2026).
      if (typeof body.model === 'string' && body.model) {
        const webModel = nexabotWebModelId(body.model)
        if (webModel) upstreamBody.model = webModel
      }

      // Tanpa retry: kalau responsnya hilang, job bisa saja sudah terbentuk.
      await relayJson(res, 'generate', `${NEXABOT_BASE}/api/v1/generate`, {
        method: 'POST',
        headers: {
          ...sessionHeaders(),
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(upstreamBody),
      })
      return
    }

    // ── Action: submit (generate video/image/music/tts via API key) ──
    if (action === 'submit') {
      const missing = requireApiKey('Submit')
      if (missing) return missing
      const body = req.body
      // Model video divalidasi dulu supaya permintaan invalid tidak menyentuh
      // upstream sama sekali (lihat nexabotVideoModelError).
      const salahModel = nexabotVideoModelError(body?.model)
      if (salahModel) return res.status(400).json({ ok: false, error: salahModel })
      console.log(`[nexabot-proxy] POST /api/v1/api (mode: ${body.mode})`)

      const upstreamBody: Record<string, any> = {
        mode: body.mode,
        prompt: body.prompt,
      }
      if (body.ratio !== undefined) upstreamBody.ratio = body.ratio
      if (body.aspect !== undefined) upstreamBody.aspect = body.aspect
      if (body.voice) upstreamBody.voice = body.voice
      if (body.media) upstreamBody.media = body.media
      // Resolusi video 720|1080 & durasi (detik, mode Google Vids
      // t2v/sfv/i2v/extend: default 15, rentang 1–60) — docs nexabot.id/api-docs.
      if (body.resolution !== undefined) upstreamBody.resolution = body.resolution
      if (body.duration !== undefined) upstreamBody.duration = body.duration
      // telegram_id = "user id for credit billing" (docs ARKX Nxbot) — menentukan
      // akun mana yang ditagih (0,3 cr/video Omni Flash 1.2, 0,2 cr NexaDance 3.0).
      if (body.telegram_id) upstreamBody.telegram_id = body.telegram_id
      // Model non-default (omni_lama) diteruskan; `omni_flash` sengaja TIDAK
      // dikirim — default upstream untuk mode video (update 10 Nov 2026).
      if (typeof body.model === 'string' && body.model) upstreamBody.model = body.model

      // Tanpa retry: kreditnya bisa terpotong dua kali kalau diulang.
      await relayJson(res, 'submit', `${NEXABOT_BASE}/api/v1/api`, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey as string,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(upstreamBody),
      })
      return
    }

    // ── Action: job (poll status) ──
    if (action === 'job') {
      const jobId = (req.query.id || jobIdFromPath) as string
      if (!jobId) {
        return res.status(400).json({ ok: false, error: 'Missing job id' })
      }
      console.log(`[nexabot-proxy] GET /api/v1/jobs/${jobId}`)
      // Read-only → aman diulang; hiccup gateway tidak langsung jadi 504.
      await relayJson(res, 'job', `${NEXABOT_BASE}/api/v1/jobs/${jobId}`, {
        method: 'GET',
        headers: {
          ...authHeaders(),
          'Accept': 'application/json',
        },
      })
      return
    }

    // ── Action: download (get result file) ──
    if (action === 'download') {
      const jobId = (req.query.id || jobIdFromPath) as string
      if (!jobId) {
        return res.status(400).json({ ok: false, error: 'Missing job id' })
      }
      console.log(`[nexabot-proxy] GET /api/v1/jobs/${jobId}/download`)
      const { response: upstreamRes } = await fetchNexabotUpstream(`${NEXABOT_BASE}/api/v1/jobs/${jobId}/download`, {
        method: 'GET',
        headers: authHeaders(),
        redirect: 'follow',
      }, { action: 'download' })

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '')
        console.log(`[nexabot-proxy] download ${upstreamRes.status}: ${errText.slice(0, 200)}`)
        res.writeHead(upstreamRes.status, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        })
        res.end(JSON.stringify({ ok: false, error: `Download gagal: HTTP ${upstreamRes.status}` }))
        return
      }

      // Check if response is JSON (error) or binary (file)
      const contentType = upstreamRes.headers.get('content-type') || ''
      if (contentType.includes('application/json')) {
        const text = await upstreamRes.text()
        console.log(`[nexabot-proxy] download json: ${text.slice(0, 300)}`)
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        })
        res.end(text)
        return
      }

      // Stream binary response
      const finalUrl = upstreamRes.url || `${NEXABOT_BASE}/api/v1/jobs/${jobId}/download`
      console.log(`[nexabot-proxy] download redirect final: ${finalUrl}`)

      res.writeHead(200, {
        'Content-Type': contentType || 'video/mp4',
        'Access-Control-Allow-Origin': '*',
        'Content-Disposition': `attachment; filename="nexabot-${jobId}.mp4"`,
      })

      const reader = upstreamRes.body?.getReader()
      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          res.write(value)
        }
      }
      res.end()
      return
    }

    // ── Default: proxy generic requests ──
    console.log(`[nexabot-proxy] ${req.method} ${req.url}`)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const rawBody = Buffer.concat(chunks)

    const headers: Record<string, string> = {
      ...authHeaders(),
      'Accept': 'application/json',
    }
    const ct = req.headers['content-type']
    if (ct) headers['Content-Type'] = ct

    // Path yang tidak dikenali: tetap diberi timeout supaya tidak menggantung
    // tanpa batas (tanpa retry karena isinya tidak diketahui).
    const { response: upstreamRes } = await fetchNexabotUpstream(`${NEXABOT_BASE}${req.url || '/'}`, {
      method: req.method,
      headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? rawBody : undefined,
    }, { action: 'generic' })

    const text = await upstreamRes.text()
    console.log(`[nexabot-proxy] ${upstreamRes.status}: ${text.slice(0, 300)}`)
    res.writeHead(upstreamRes.status, {
      'Content-Type': upstreamRes.headers.get('content-type') || 'application/json',
      'Access-Control-Allow-Origin': '*',
    })
    res.end(text)
  } catch (err: any) {
    const upstream = err instanceof NexabotUpstreamError ? err : null
    // `cause` = alasan asli dari undici (ECONNRESET, UND_ERR_SOCKET, dst) yang
    // tanpa ini hilang menjadi cuma "fetch failed".
    const cause = nexabotErrorCause(err)
    console.error(`[nexabot-proxy] error:`, err?.message, cause ? `(cause: ${cause})` : '')
    // Jenis aksi dibaca ulang dari URL karena catch ini di luar blok tempat
    // `action` dihitung — saran untuk submit/generate berbeda (job bisa ganda).
    const failedAction = ((req.url || '').match(/\/(credit|submit|generate|session|job|download)(?:\/|$)/)?.[1]
      || 'generic') as NexabotProxyAction
    const timedOut = upstream ? upstream.timeout : isTimeout(err)
    res.writeHead(timedOut ? 504 : 502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      ok: false,
      // Pesan NexabotUpstreamError sudah menyebut jenis request & jumlah
      // percobaan, jadi user tahu ini upstream yang menggantung.
      error: upstream
        ? `${upstream.message} — ${nexabotErrorAdvice(failedAction)}`
        : (isTimeout(err)
          ? 'ARKX Nxbot timeout — server mereka tidak merespons'
          : [err?.message, cause && `(${cause})`].filter(Boolean).join(' ')),
    }))
  }
}
