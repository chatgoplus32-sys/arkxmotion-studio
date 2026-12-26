// ─── CSP aplikasi utama: tanpa unsafe-inline, nginx == konstanta server ────
// Script/style inline statis diizinkan lewat hash. Test ini menghitung
// ulang hash dari sumbernya dan memastikan string CSP di nginx sama persis
// dengan server/lib/securityHeaders.ts — kalau salah satu diubah tanpa
// yang lain, dokumen bisa terblokir CSP di produksi tanpa ketahuan lokal.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { MAIN_CSP, STUDIO_CSP } from '../server/lib/securityHeaders.js'

const baca = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const hash = (isi: string) =>
  `'sha256-${crypto.createHash('sha256').update(isi).digest('base64')}'`

test('CSP utama tanpa unsafe-inline untuk script/style element', () => {
  assert.ok(!/script-src [^;]*'unsafe-inline'/.test(MAIN_CSP), 'script-src tidak boleh unsafe-inline')
  assert.ok(!/style-src [^;]*'unsafe-inline'/.test(MAIN_CSP), 'style-src tidak boleh unsafe-inline')
  assert.match(MAIN_CSP, /script-src-attr 'none'/)
  assert.ok(!/connect-src [^;]*\bwss:/.test(MAIN_CSP), 'connect-src tanpa wss: blanket')
  assert.ok(!/frame-src [^;]*\bhttps:;/.test(MAIN_CSP), 'frame-src bukan https: blanket')
})

test('hash JSON-LD + <style> statis cocok dengan CSP', () => {
  const index = baca('index.html')
  const ldJson = index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(ldJson, 'JSON-LD ada di index.html')
  assert.ok(MAIN_CSP.includes(hash(ldJson[1])), 'hash JSON-LD ada di script-src')
  const styleIndex = index.match(/<style>([\s\S]*?)<\/style>/)
  assert.ok(styleIndex && MAIN_CSP.includes(hash(styleIndex[1])), 'hash <style> index.html')

  const landing = baca('src/pages/LandingPage.tsx').match(/<style>\{`([\s\S]*?)`\}<\/style>/)
  assert.ok(landing && MAIN_CSP.includes(hash(landing[1])), 'hash <style> LandingPage')

  const health = baca('src/pages/HealthAnimPage.tsx')
    .match(/dangerouslySetInnerHTML=\{\{ __html: `([\s\S]*?)` \}\}/)
  assert.ok(health && MAIN_CSP.includes(hash(health[1])), 'hash <style> HealthAnimPage')
})

test('index.html & status.html tidak punya skrip inline yang akan terblokir', () => {
  for (const rel of ['index.html', 'public/status.html']) {
    const html = baca(rel)
    for (const m of html.matchAll(/<script([^>]*)>/g)) {
      assert.ok(
        m[1].includes('src=') || m[1].includes('application/ld+json'),
        `${rel}: skrip inline tanpa src/hash: <script${m[1]}>`,
      )
    }
    assert.ok(!/\son\w+=/.test(html), `${rel}: handler inline terlarang script-src-attr`)
  }
})

test('CSP nginx sama persis dengan konstanta server (main + studio)', () => {
  const conf = baca('nginx/arkxmotion-studio.conf')
  const semua = [...conf.matchAll(/add_header Content-Security-Policy "([^"]+)" always;/g)]
    .map((m) => m[1])
  const utama = semua.filter((c) => c === MAIN_CSP)
  const studio = semua.filter((c) => c === STUDIO_CSP)
  assert.ok(utama.length >= 5, `CSP utama di nginx (${utama.length} lokasi)`)
  assert.equal(studio.length, 4, 'CSP studio tepat di 4 lokasi /studio')
  for (const c of semua) {
    assert.ok(
      c === MAIN_CSP || c === STUDIO_CSP || c === "default-src 'none'; sandbox",
      `CSP nginx tidak dikenal (drift?): ${c.slice(0, 80)}…`,
    )
  }
})

test('nginx: staging/media-proxy/watermark tidak diiris CSP utama', () => {
  const conf = baca('nginx/arkxmotion-studio.conf')
  for (const lokasi of ['location ^~ /staging/ {', 'location = /api/maam/media-proxy {',
    'location ^~ /api/public/watermark-engine/ {']) {
    const mulai = conf.indexOf(lokasi)
    assert.ok(mulai >= 0, lokasi)
    const blok = conf.slice(mulai, conf.indexOf('\n    }', mulai))
    assert.ok(!blok.includes('add_header Content-Security-Policy'),
      `${lokasi} tidak boleh memasang CSP sendiri (router/Node yang memasang)`)
    assert.ok(blok.includes('proxy_pass'), lokasi)
  }
})
