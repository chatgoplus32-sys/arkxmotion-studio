// ─── Regresi P0-9: gerbang Pro /studio/ (ARKX AUTO Studio) tidak berlaku ───
// di nginx. Dulu `location = /studio/` dan `= /studio/index.html` cuma
// add_header tanpa proxy_pass, dan `location /` (try_files) melayani
// dist/studio/ langsung dari disk — curl tanpa cookie dapat 200 + HTML
// lengkap. requireProPage di server/index.ts sudah benar; yang rusak
// hanya nginx.
//
// Test ini TIDAK menjalankan nginx — yang diuji adalah isi conf repo:
// setiap location yang bisa cocok dengan /studio/ harus mem-proxy ke Node
// (127.0.0.1:6000, tempat requireProPage jalan), dan tidak satu pun boleh
// menyajikan berkas statis dari disk. Verifikasi live tetap wajib di VPS
// (curl tanpa login harus redirect/401 dari Node; cek `nginx -T`).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONF_PATH = path.join(__dirname, '..', 'nginx', 'arkxmotion-studio.conf')
const conf = fs.readFileSync(CONF_PATH, 'utf8')

// Location nginx di conf ini tidak bersarang — ambil selector + isi blok.
// Di-janchor ke awal baris supaya kata "location" di dalam komentar tidak
// ikut tercocokkan sebagai directive.
interface LocationBlock { selector: string; body: string }
const locations: LocationBlock[] = []
for (const m of conf.matchAll(/^[ \t]*location\s+([^{]+?)\s*\{([^}]*)\}/gm)) {
  locations.push({ selector: m[1].trim(), body: m[2] })
}

const studioLocations = locations.filter((l) => l.selector.includes('/studio'))
const NODE_UPSTREAM = 'proxy_pass http://127.0.0.1:6000;'

test('ada location yang mencakup /studio/', () => {
  assert.ok(studioLocations.length >= 2,
    `conf harus punya location /studio/, ditemukan: ${JSON.stringify(studioLocations.map((l) => l.selector))}`)
})

test('setiap location /studio/ mem-proxy ke Node, bukan melayani statis', () => {
  for (const loc of studioLocations) {
    assert.ok(loc.body.includes(NODE_UPSTREAM),
      `location ${loc.selector} harus mengandung "${NODE_UPSTREAM}"`)
    assert.ok(!/try_files|root\s+\//.test(loc.body),
      `location ${loc.selector} tidak boleh menyajikan berkas statis (try_files/root)`)
  }
})

test('semua jalan masuk /studio/ tercakup: bare, trailing slash, index, dan prefix aset', () => {
  const selectors = studioLocations.map((l) => l.selector)
  for (const expected of ['= /studio', '= /studio/', '= /studio/index.html', '^~ /studio/']) {
    assert.ok(selectors.includes(expected),
      `location "${expected}" harus ada; yang ada: ${JSON.stringify(selectors)}`)
  }
})

test('prefix ^~ /studio/ ada supaya regex aset statis tidak mencuri /studio/assets/*', () => {
  const prefix = studioLocations.find((l) => l.selector === '^~ /studio/')
  assert.ok(prefix, 'location ^~ /studio/ harus ada — tanpa ^~, location regex \\.(js|css|...)$ menang atas prefix biasa')
  assert.ok(prefix.body.includes(NODE_UPSTREAM))
})

test('setiap location /studio/ meneruskan X-Forwarded-For dengan IP asli di ekor', () => {
  // Perbaikan P0-8 (resolveArkxClientIp) bergantung pada ini: nginx harus
  // meng-append $remote_addr di akhir XFF, bukan mengganti/menimpa header.
  for (const loc of studioLocations) {
    assert.ok(loc.body.includes('proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;'),
      `location ${loc.selector} harus memakai $proxy_add_x_forwarded_for`)
  }
})

test('tidak ada location lain yang bisa menyajikan dist/studio/ dari disk', () => {
  // `location /` (try_files) tetap ada untuk berkas statis root, tapi
  // request /studio* tidak boleh sampai ke sana: exact + ^~ di atas
  // menang atas prefix `/` untuk semua varian /studio, /studio/ dan
  // /studio/<apa pun>. Test ini mengunci cakupan itu secara eksplisit.
  const selectors = new Set(studioLocations.map((l) => l.selector))
  assert.ok(selectors.has('= /studio'), 'bare /studio tanpa slash harus di-proxy (dulu jatuh ke try_files)')
  assert.ok(selectors.has('^~ /studio/'), 'semua path di bawah /studio/ harus di-proxy')
})

// ─── Timeout upload relay Kie (insiden 30 Des 2026) ───
// Upload video Motion Control (base64 JSON ±5 MB dari HP) kena default
// client_body_timeout 60s nginx → 408 di log, 520 di browser. Exact
// location relay Kie harus ada DI DALAM blok terkelola deploy (satu-
// satunya bagian vhost yang disinkronkan ke live) dengan timeout 300s,
// dan location ^~ /api/ conf repo konsisten.

test('exact location relay Kie di blok terkelola dengan timeout upload 300s', () => {
  const awal = conf.indexOf('# >>> ARKX STUDIO')
  const akhir = conf.indexOf('# <<< ARKX STUDIO')
  assert.ok(awal >= 0 && akhir > awal, 'blok terkelola deploy ada')
  const blok = conf.slice(awal, akhir)
  const cocok = [...blok.matchAll(/^[ \t]*location\s+= \/api\/public\/emixkie\s*\{([^}]*)\}/gm)]
  assert.equal(cocok.length, 1, 'tepat satu exact location = /api/public/emixkie di blok terkelola')
  const body = cocok[0][1]
  assert.ok(body.includes(NODE_UPSTREAM), 'relay Kie tetap di-proxy ke Node')
  for (const wajib of [
    'client_body_timeout 300s;',
    'proxy_send_timeout 300s;',
    'proxy_read_timeout 300s;',
    'client_max_body_size 50M;',
    'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
  ]) {
    assert.ok(body.includes(wajib), `exact location emixkie harus mengandung ${wajib}`)
  }
  assert.ok(!body.includes('add_header'),
    'tanpa add_header supaya header keamanan level server terwarisi')
  // Tidak ada duplikat exact location yang sama di luar blok terkelola.
  const semua = locations.filter((l) => l.selector === '= /api/public/emixkie')
  assert.equal(semua.length, 1, 'exact location emixkie tidak dobel di conf')
})

test('location ^~ /api/ conf repo punya client_body_timeout 300s', () => {
  const api = locations.find((l) => l.selector === '^~ /api/')
  assert.ok(api, 'location ^~ /api/ ada')
  assert.ok(api.body.includes('client_body_timeout 300s;'),
    'upload body lambat tidak boleh diputus default 60s')
  assert.ok(api.body.includes(NODE_UPSTREAM))
})
