/**
 * Router staging MAAM: satu port untuk semua proyek tim.
 * - /staging/<grup>/<token>/... → file statis di MAAM_STAGING_ROOT/<grup>/
 * - bila ada .app-port → endpoint api/health/webhooks/docs dialihkan ke
 *   aplikasi lokal proyek itu.
 *
 * Keamanan origin: artefak staging adalah kode tak tepercaya (hasil AI).
 * Halaman HTML disajikan dengan CSP `sandbox` TANPA allow-same-origin,
 * jadi skrip artefak berjalan di origin buram (opaque): tidak bisa membaca
 * localStorage/cookie origin utama (token login member ada di sana) walau
 * URL-nya masih satu domain. Konsekuensinya cookie staging tidak ikut
 * terkirim pada subresource dari dokumen buram — karena itu token akses
 * ditaruh di path URL (/staging/<grup>/<token>/...) supaya aset & fetch
 * relatif tetap terotorisasi tanpa cookie. Cookie HttpOnly tetap dipasang
 * sebagai jalan masuk lama (?t=/cookie → redirect ke path ber-token).
 * Origin terpisah sungguhan bisa diaktifkan operator lewat
 * MAAM_STAGING_ORIGIN (lihat .env.example + template nginx); sandbox CSP
 * ini tetap berlaku di sana sebagai lapis kedua.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ROOT = process.env.MAAM_STAGING_ROOT || '/opt/arkx-staging'
const PORT = Number(process.env.MAAM_STAGING_PORT || 8890)
const HOST = process.env.MAAM_STAGING_HOST || '127.0.0.1'
const MAKS_BODY_APP = 10 * 1024 * 1024

// Secret token staging: env, atau file <ROOT>/.staging-secret (mode 600) supaya
// restart PM2 tanpa env tidak membuka akses. Sama dengan MAAM_STAGING_SECRET
// yang dipakai server aplikasi untuk membuat token. Tanpa secret: fail closed.
const SECRET = (process.env.MAAM_STAGING_SECRET || (() => {
  try { return fs.readFileSync(path.join(ROOT, '.staging-secret'), 'utf8') } catch { return '' }
})()).trim()

/** Token `<expUnix>.<hmac16>` per grup — paritas persis dengan server/lib/maamStaging.ts. */
function tokenValid(grup, token) {
  const m = /^(\d{10,})\.([0-9a-f]{32})$/.exec(String(token || ''))
  if (!SECRET || !m) return false
  const exp = Number(m[1])
  if (exp * 1000 <= Date.now()) return false
  const expected = crypto.createHmac('sha256', SECRET).update(`staging:${grup}:${exp}`).digest('hex').slice(0, 32)
  const a = Buffer.from(expected)
  const b = Buffer.from(m[2])
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function cookieValue(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return ''
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.py': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
}

// CSP dokumen HTML artefak: sandbox origin buram + skrip inline/eval dan
// CDN https diizinkan (artefak demo lazim memakainya; yang dijaga adalah
// origin utama, bukan isi artefaknya). frame-ancestors membatasi siapa
// yang boleh meng-iframe: aplikasi utama saja.
const CSP_HTML =
  "sandbox allow-scripts allow-forms allow-popups allow-modals; " +
  "default-src 'self' data: blob: https:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https:; " +
  "style-src 'self' 'unsafe-inline' https:; " +
  "img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; " +
  "font-src 'self' data: https:; connect-src 'self' data: blob: https: wss:; " +
  "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; " +
  "form-action 'self' https:; " +
  "frame-ancestors 'self' https://arkxmotion-studio.win https://www.arkxmotion-studio.win"
// File non-HTML (termasuk SVG yang bisa membawa skrip): tidak boleh jadi
// dokumen aktif sama sekali.
const CSP_FILE = "default-src 'none'; sandbox; frame-ancestors 'self' https://arkxmotion-studio.win https://www.arkxmotion-studio.win"

function headerAman(res, csp) {
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  // no-referrer: URL ber-token tidak boleh bocor lewat Referer ke situs luar.
  res.setHeader('referrer-policy', 'no-referrer')
  if (csp) res.setHeader('content-security-policy', csp)
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

/**
 * Segmen path sisa yang aman: decode tiap segmen, tolak traversal, backslash,
 * NUL, dan dotfile (.app-port, .staging-secret, staging.db tidak pernah
 * boleh disajikan — hanya ekstensi allowlist MIME yang keluar).
 */
function segmenAman(bagian) {
  const out = []
  for (const mentah of bagian) {
    let s
    try { s = decodeURIComponent(mentah) } catch { return null }
    if (!s || s === '.' || s === '..' || s.startsWith('.') || s.includes('/') || s.includes('\\') || s.includes('\0')) {
      return null
    }
    out.push(s)
  }
  return out
}

/** Target akhir (setelah symlink) wajib berada di dalam folder grup. */
function dalamFolder(folder, file) {
  try {
    const root = fs.realpathSync(folder)
    const target = fs.realpathSync(file)
    return target === root || target.startsWith(root + path.sep)
  } catch {
    return false
  }
}

function pasangCookie(req, res, grup, token) {
  const exp = Number(String(token).split('.')[0])
  const maxAge = Math.max(0, exp - Math.floor(Date.now() / 1000))
  const host = String(req.headers.host || '').split(':')[0].toLowerCase()
  const lokal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
  const secure = !lokal || String(req.headers['x-forwarded-proto'] || '').includes('https')
  res.setHeader('Set-Cookie',
    `arkx_staging_${grup}=${token}; Path=/staging/${grup}/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    const bagian = url.pathname.split('/').filter(Boolean)
    if (bagian[0] !== 'staging' || !bagian[1]) {
      headerAman(res, CSP_FILE)
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
    }
    const grup = bagian[1]
    if (!/^\d{1,10}$/.test(grup)) {
      headerAman(res, CSP_FILE)
      res.writeHead(400, { 'content-type': 'text/plain' }); return res.end('invalid group')
    }

    if (!SECRET) {
      headerAman(res, CSP_FILE)
      res.writeHead(503, { 'content-type': 'text/plain' })
      return res.end('staging belum dikonfigurasi')
    }

    // Token bisa datang dari path (cara utama), ?t=, atau cookie (cara lama).
    const tokenPath = /^\d{10,}\.[0-9a-f]{32}$/.test(bagian[2] || '') ? bagian[2] : ''
    const sisaBagian = tokenPath ? bagian.slice(3) : bagian.slice(2)
    const cookieName = `arkx_staging_${grup}`
    const tQuery = url.searchParams.get('t') || ''
    const tokenCookie = cookieValue(req, cookieName)
    const token = tokenPath && tokenValid(grup, tokenPath) ? tokenPath
      : tQuery && tokenValid(grup, tQuery) ? tQuery
      : tokenCookie && tokenValid(grup, tokenCookie) ? tokenCookie
      : ''
    if (!token) {
      headerAman(res, CSP_FILE)
      res.writeHead(403, { 'content-type': 'text/plain' })
      return res.end('akses staging ditolak')
    }
    pasangCookie(req, res, grup, token)

    // Masuk lewat ?t=/cookie: pindahkan ke path ber-token supaya aset &
    // fetch relatif dari dokumen sandbox (origin buram, cookie tidak ikut)
    // tetap terotorisasi. Hanya GET/HEAD — redirect tidak boleh menelan body.
    if (!tokenPath && (req.method === 'GET' || req.method === 'HEAD')) {
      const sisaPath = sisaBagian.map(encodeURIComponent).join('/')
      const query = new URLSearchParams(url.searchParams)
      query.delete('t')
      const qs = query.toString()
      headerAman(res, CSP_FILE)
      res.writeHead(302, {
        location: `/staging/${grup}/${token}/${sisaPath}${qs ? `?${qs}` : ''}`,
      })
      return res.end()
    }

    const folder = path.join(ROOT, grup)
    if (!fs.existsSync(folder)) {
      headerAman(res, CSP_FILE)
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('project belum tersedia')
    }

    const segmen = segmenAman(sisaBagian)
    if (segmen === null) {
      headerAman(res, CSP_FILE)
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
    }
    const sisa = segmen.join('/')

    // Hanya endpoint API/health yang diteruskan ke aplikasi lokal; halaman
    // utama tetap menampilkan daftar artefak agar bisa dibuka tanpa login.
    const untukApp = /^(api\/|health|webhooks\/|docs)/.test(sisa)
    const portFile = path.join(folder, '.app-port')
    if (untukApp && fs.existsSync(portFile)) {
      const port = Number(fs.readFileSync(portFile, 'utf8'))
      // Port aplikasi staging selalu 8900-8999 (maamStaging). Di luar itu
      // berarti .app-port ditulis ulang artefak untuk menunjuk layanan
      // internal lain (API utama :6000 dsb.) — jangan pernah diteruskan.
      if (Number.isInteger(port) && port >= 8900 && port <= 8999) {
        // Preflight dari dokumen sandbox (Origin: null) — token di path
        // adalah otorisasinya, jadi ACAO * aman di sini.
        if (req.method === 'OPTIONS') {
          headerAman(res, CSP_FILE)
          res.writeHead(204, {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
            'access-control-allow-headers': String(req.headers['access-control-request-headers'] || 'content-type').slice(0, 512),
            'access-control-max-age': '600',
          })
          return res.end()
        }
        if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
          headerAman(res, CSP_FILE)
          res.writeHead(405, { 'content-type': 'text/plain' }); return res.end('method not allowed')
        }
        let body
        if (!['GET', 'HEAD'].includes(req.method)) {
          const chunks = []
          let total = 0
          for await (const chunk of req) {
            total += chunk.length
            if (total > MAKS_BODY_APP) {
              headerAman(res, CSP_FILE)
              res.writeHead(413, { 'content-type': 'text/plain' }); return res.end('body terlalu besar')
            }
            chunks.push(chunk)
          }
          body = Buffer.concat(chunks)
        }
        // Jangan teruskan kredensial origin utama ke aplikasi artefak:
        // cookie (termasuk arkx_session) & Authorization dibuang.
        const headers = {}
        for (const [k, v] of Object.entries(req.headers)) {
          if (['host', 'cookie', 'authorization', 'connection', 'content-length',
            'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-real-ip'].includes(k)) continue
          headers[k] = v
        }
        headers.host = `127.0.0.1:${port}`
        const query = new URLSearchParams(url.searchParams)
        query.delete('t')
        const qs = query.toString()
        const target = `http://127.0.0.1:${port}/${segmen.map(encodeURIComponent).join('/')}${qs ? `?${qs}` : ''}`
        const up = await fetch(target, {
          method: req.method,
          headers,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        }).catch(() => null)
        if (up) {
          const buf = Buffer.from(await up.arrayBuffer())
          const outHeaders = {}
          for (const [k, v] of up.headers.entries()) {
            // Aplikasi artefak tidak boleh memasang cookie/CSP/header
            // framing atas nama origin ini.
            if (['set-cookie', 'content-security-policy', 'x-frame-options',
              'content-length', 'transfer-encoding', 'connection'].includes(k)) continue
            outHeaders[k] = v
          }
          const tipe = String(outHeaders['content-type'] || '')
          headerAman(res, tipe.includes('text/html') ? CSP_HTML : CSP_FILE)
          res.writeHead(up.status, {
            ...outHeaders,
            'access-control-allow-origin': '*',
          })
          return res.end(req.method === 'HEAD' ? undefined : buf)
        }
        headerAman(res, CSP_FILE)
        res.writeHead(502, { 'content-type': 'text/plain' }); return res.end('aplikasi staging tidak menjawab')
      }
    }

    if (sisa.startsWith('api/')) {
      // Endpoint API yang tidak ter-proxy (app tidak jalan / .app-port
      // tidak valid) adalah 404, bukan index.html menyamar respons API.
      headerAman(res, CSP_FILE)
      res.writeHead(404, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'aplikasi staging tidak berjalan' }))
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      headerAman(res, CSP_FILE)
      res.writeHead(405, { 'content-type': 'text/plain' }); return res.end('method not allowed')
    }

    let rel = sisa || 'index.html'
    let file = path.join(folder, rel)
    const adaFile = fs.existsSync(file) && fs.statSync(file).isFile()
    if (!adaFile) {
      // Rute SPA tanpa ekstensi → index.html. Aset berekstensi yang hilang
      // atau di luar allowlist → 404 jujur (bukan index menyamar aset).
      const ext = path.extname(rel).toLowerCase()
      if (ext && ext !== '.html' && ext !== '.htm') {
        headerAman(res, CSP_FILE)
        res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
      }
      file = path.join(folder, 'index.html')
      rel = 'index.html'
    }
    if (!fs.existsSync(file)) {
      const daftar = fs.readdirSync(folder).filter((f) => /\.html?$/i.test(f)).sort()
      if (daftar.length) { file = path.join(folder, daftar[0]); rel = daftar[0] }
    }
    if (!fs.existsSync(file)) {
      // Tidak ada index.html: tampilkan daftar artefak proyek ini.
      // Nama file di-escape (nama artefak dari AI tidak boleh jadi XSS)
      // dan href relatif supaya token di path tetap terbawa.
      const semua = fs.readdirSync(folder)
        .filter((f) => !f.startsWith('.') && MIME[path.extname(f).toLowerCase()])
        .sort()
      const isi = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>STAGING · Grup ${grup}</title>` +
        `<style>body{font:15px system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 18px;color:#e8f0ff;background:#080d18}h1{font-size:24px}a{color:#56ccff}.box{border:1px solid #1e3558;border-radius:12px;padding:14px;margin:10px 0;background:#0d1628}small{color:#8aa3c4}</style></head>` +
        `<body><h1>Hasil proyek · Grup ${grup}</h1><p><small>Artifact otomatis dari 7 AI employees. Klik file untuk melihat isinya.</small></p>` +
        semua.map((f) => `<div class="box"><a href="${encodeURIComponent(f)}">${escapeHtml(f)}</a></div>`).join('') +
        `</body></html>`
      headerAman(res, CSP_HTML)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(req.method === 'HEAD' ? undefined : isi)
    }
    const ext = path.extname(file).toLowerCase()
    if (!MIME[ext] || !dalamFolder(folder, file)) {
      headerAman(res, CSP_FILE)
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
    }
    headerAman(res, ext === '.html' || ext === '.htm' ? CSP_HTML : CSP_FILE)
    res.writeHead(200, {
      'content-type': MIME[ext],
      'content-length': String(fs.statSync(file).size),
    })
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file).pipe(res)
  } catch (e) {
    console.error('[maam-staging]', e?.message || e)
    if (!res.headersSent) {
      headerAman(res, CSP_FILE)
      res.writeHead(500, { 'content-type': 'text/plain' })
    }
    res.end('internal error')
  }
})

// Hanya localhost: publik masuk lewat nginx (proxy_pass 127.0.0.1). Bind semua
// interface sebelumnya membuka port ini langsung ke internet melewati nginx.
server.listen(PORT, HOST, () => console.log(`MAAM staging router listening on ${HOST}:${PORT}`))
