import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  FACELESS_NEXABOT_HARGA, durasiProvider, hintKunciGemini, imageStyleNexabot,
  kunciGeminiValid, toneNexabot, validasiFacelessJob, voiceProvider,
} from '../shared/facelessProvider.js'
import { parseNaskahGemini } from '../server/lib/facelessGemini.js'

const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('provider: Muller default lama, Nexabot Rp500, Gemini BYOK tanpa potong', () => {
  assert.equal(FACELESS_NEXABOT_HARGA, 500)
  assert.deepEqual(durasiProvider('muller'), [30, 60, 120])
  assert.deepEqual(durasiProvider('nexabot'), [30, 60])
  assert.deepEqual(durasiProvider('gemini'), [30, 60])
  const ui = baca('src/pages/MullerFacelessMotion.tsx')
  assert.match(ui, /useState<FacelessProvider>\('muller'\)/)
  assert.match(ui, /FACELESS_PROVIDERS\.map/)
  assert.match(ui, /API key Gemini saya/)
  assert.match(ui, /type="password"/)
})

test('validasi job provider baru menolak Muller/durasi/topik salah sebelum potong', () => {
  assert.equal(validasiFacelessJob({ service: 'faceless', provider: 'muller', topic: 'gunung', duration: 60 }).ok, false)
  assert.equal(validasiFacelessJob({ service: 'faceless', provider: 'nexabot', topic: 'gunung', duration: 120 }).ok, false)
  assert.equal(validasiFacelessJob({ service: 'motion', provider: 'gemini', topic: 'x', duration: 30 }).ok, false)
  const ok = validasiFacelessJob({ service: 'motion', provider: 'gemini', topic: 'tabungan vs investasi', duration: 60, jenis: 'grafik', voice: 'ayu' })
  assert.equal(ok.ok, true)
})

test('pemetaan jenis/suara Muller ke Nexabot-Gemini', () => {
  assert.equal(toneNexabot('fakta_unik'), 'facts')
  assert.equal(toneNexabot('cerita'), 'story')
  assert.equal(imageStyleNexabot('sejarah'), 'history')
  assert.equal(voiceProvider('ayu'), 'Aoede')
  assert.equal(voiceProvider('arnold'), 'Charon')
  assert.equal(voiceProvider('asing'), 'Achernar')
})

test('kunci Gemini: validasi + hint tidak membocorkan kunci utuh', () => {
  const kunci = 'AIzaSyContohKunciPanjang1234567890'
  assert.equal(kunciGeminiValid(kunci), true)
  assert.equal(kunciGeminiValid('pendek'), false)
  assert.equal(kunciGeminiValid('ada spasi di tengah kunci panjang'), false)
  const hint = hintKunciGemini(kunci)
  assert.equal(hint, '••••7890')
  assert.ok(!hint.includes(kunci.slice(0, 12)))
})

test('parse naskah Gemini JSON scene/caption/hashtag', () => {
  const n = parseNaskahGemini(JSON.stringify({
    title: 'Gunung Berapi',
    scenes: [
      { narration: 'Tahukah kamu?', imagePrompt: 'volcano eruption vertical' },
      { narration: '', imagePrompt: 'kosong' },
      { narration: 'Indonesia punya banyak gunung aktif.', imagePrompt: 'mountain Indonesia' },
    ],
    caption: 'Fakta gunung', hashtags: ['#fakta'],
  }), 7)
  assert.equal(n?.scenes.length, 2)
  assert.equal(n?.caption, 'Fakta gunung')
  assert.equal(parseNaskahGemini('bukan json', 7), null)
})

test('segel server: kunci terenkripsi, tanpa kunci ditolak, Nexabot potong yt_short + refund yatim', () => {
  const lib = baca('server/lib/facelessGemini.ts')
  assert.match(lib, /encryptCredential\(apiKey\.trim\(\), kunciEnkripsi\(\)\)/)
  assert.match(lib, /decryptCredential\(row\.ciphertext/)
  assert.doesNotMatch(lib, /console\.(log|info|warn|error)\([^)]*apiKey/)
  const route = baca('server/routes/facelessProvider.ts')
  assert.match(route, /API key Gemini belum tersimpan/)
  assert.match(route, /potongSaldoNexabotServer\(userId, 'yt_short', 'shorts'\)/)
  assert.match(route, /refundNexabotUsageId\(usageId\)/)
  assert.match(route, /isAdminUser\(userId\)/)
  // Respons status hanya hint, tidak pernah ciphertext/kunci utuh.
  assert.doesNotMatch(route, /ciphertext/)
})
