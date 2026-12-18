/**
 * Router staging MAAM: satu port untuk semua proyek tim.
 * - /staging/<grup>/... → file statis di MAAM_STAGING_ROOT/<grup>/
 * - bila ada .app-port → request dialihkan ke aplikasi lokal proyek itu.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ROOT = process.env.MAAM_STAGING_ROOT || '/opt/arkx-staging'
const PORT = Number(process.env.MAAM_STAGING_PORT || 8890)
const HOST = process.env.MAAM_STAGING_HOST || '127.0.0.1'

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

function aman(rel) {
  const s = String(rel || '').replace(/^\/+/, '')
  if (!s || s.includes('..') || s.includes('\0')) return null
  return s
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    const bagian = url.pathname.split('/').filter(Boolean)
    if (bagian[0] !== 'staging' || !bagian[1]) {
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
    }
    const grup = bagian[1].replace(/[^0-9]/g, '')
    if (!grup) { res.writeHead(400); return res.end('invalid group') }

    // Token per grup: cookie HttpOnly (dipasang endpoint /api/maam/groups/:id/
    // staging) atau ?t= sekali pakai yang langsung dijadikan cookie agar aset
    // halaman (css/js/gambar) tetap terotorisasi. Fail closed tanpa secret.
    if (!SECRET) {
      res.writeHead(503, { 'content-type': 'text/plain' })
      return res.end('staging belum dikonfigurasi')
    }
    const cookieName = `arkx_staging_${grup}`
    const tQuery = url.searchParams.get('t') || ''
    if (tQuery && tokenValid(grup, tQuery)) {
      const exp = Number(tQuery.split('.')[0])
      const maxAge = Math.max(0, exp - Math.floor(Date.now() / 1000))
      const secure = url.protocol === 'https:' || String(req.headers['x-forwarded-proto'] || '').includes('https')
      res.setHeader('Set-Cookie',
        `${cookieName}=${tQuery}; Path=/staging/${grup}/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
    } else if (!tokenValid(grup, cookieValue(req, cookieName))) {
      res.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      return res.end('akses staging ditolak')
    }

    const folder = path.join(ROOT, grup)
    if (!fs.existsSync(folder)) { res.writeHead(404); return res.end('project belum tersedia') }

    const sisa = bagian.slice(2).join('/')
    // Hanya endpoint API/health yang diteruskan ke aplikasi lokal; halaman
    // utama tetap menampilkan daftar artefak agar bisa dibuka tanpa login.
    const untukApp = /^(api\/|health|webhooks\/|docs)/.test(sisa)
    const portFile = path.join(folder, '.app-port')
    if (untukApp && fs.existsSync(portFile)) {
      const port = Number(fs.readFileSync(portFile, 'utf8'))
      if (port > 0) {
        const target = `http://127.0.0.1:${port}/${aman(sisa) || ''}`
        const up = await fetch(target, {
          method: req.method,
          headers: { ...req.headers, host: `127.0.0.1:${port}` },
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((r) => {
            const chunks = []
            req.on('data', (c) => chunks.push(c))
            req.on('end', () => r(Buffer.concat(chunks)))
          }),
        }).catch(() => null)
        if (up) {
          res.writeHead(up.status, Object.fromEntries(up.headers.entries()))
          return res.end(Buffer.from(await up.arrayBuffer()))
        }
      }
    }

    let rel = aman(bagian.slice(2).join('/')) || 'index.html'
    let file = path.join(folder, rel)
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(folder, 'index.html')
    if (!fs.existsSync(file)) {
      const daftar = fs.readdirSync(folder).filter((f) => /\.html?$/i.test(f)).sort()
      if (daftar.length) file = path.join(folder, daftar[0])
    }
    if (!fs.existsSync(file)) {
      // Tidak ada index.html: tampilkan daftar artefak proyek ini.
      const semua = fs.readdirSync(folder).filter((f) => !f.startsWith('.')).sort()
      const isi = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>STAGING · Grup ${grup}</title>` +
        `<style>body{font:15px system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 18px;color:#e8f0ff;background:#080d18}h1{font-size:24px}a{color:#56ccff}.box{border:1px solid #1e3558;border-radius:12px;padding:14px;margin:10px 0;background:#0d1628}small{color:#8aa3c4}</style></head>` +
        `<body><h1>Hasil proyek · Grup ${grup}</h1><p><small>Artifact otomatis dari 7 AI employees. Klik file untuk melihat isinya.</small></p>` +
        semua.map((f) => `<div class="box"><a href="/staging/${grup}/${encodeURIComponent(f)}">${f}</a></div>`).join('') +
        `</body></html>`
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      return res.end(isi)
    }
    if (!dalamFolder(folder, file)) {
      res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found')
    }
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // no-referrer: URL ber-token tidak boleh bocor lewat Referer ke situs luar.
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; img-src 'self' data: https:; connect-src 'self' https:",
    })
    fs.createReadStream(file).pipe(res)
  } catch (e) {
    console.error('[maam-staging]', e?.message || e)
    res.writeHead(500, { 'content-type': 'text/plain' }); res.end('internal error')
  }
})

// Hanya localhost: publik masuk lewat nginx (proxy_pass 127.0.0.1). Bind semua
// interface sebelumnya membuka port ini langsung ke internet melewati nginx.
server.listen(PORT, HOST, () => console.log(`MAAM staging router listening on ${HOST}:${PORT}`))
