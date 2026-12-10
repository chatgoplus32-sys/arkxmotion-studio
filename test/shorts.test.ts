// ─── ARKX Shorts Studio: helper murni + segel kabel biaya/refund ────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const { jumlahScene, maksKataShorts, buatSrt } = await import('../server/lib/shortsWorker.js')
const { NEXABOT_MODEL_PRICES, nexabotPriceForModel } = await import('../shared/pricing.js')

test('short 15/30/45/60 dtk: jumlah scene dan batas kata konsisten', () => {
  assert.equal(jumlahScene(15), 3)
  assert.equal(jumlahScene(30), 4)
  assert.equal(jumlahScene(45), 6)
  assert.equal(jumlahScene(60), 8)
  assert.equal(jumlahScene(99), 4, 'durasi tak dikenal memakai default 30 dtk')
  assert.equal(maksKataShorts(15), 27)
  assert.equal(maksKataShorts(30), 54)
  assert.equal(maksKataShorts(60), 108)
})

test('SRT: narasi dipecah per ±6 kata dan waktunya menutup seluruh durasi', () => {
  const srt = buatSrt([
    { narration: 'satu dua tiga empat lima enam tujuh delapan', seconds: 4 },
    { narration: 'lanjut scene kedua', seconds: 2 },
  ])
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:02,000\nsatu dua tiga empat lima enam\n/)
  assert.match(srt, /\n2\n00:00:02,000 --> 00:00:04,000\ntujuh delapan\n/)
  assert.match(srt, /\n3\n00:00:04,000 --> 00:00:06,000\nlanjut scene kedua\n/)
  assert.ok(!srt.includes('\n0\n'), 'nomor SRT mulai dari 1')
})

test('harga YT Short Rp500 dan Unlimited membebaskan model ini', () => {
  assert.equal(NEXABOT_MODEL_PRICES.yt_short, 500)
  assert.equal(nexabotPriceForModel('yt_short', 150), 500)
})

test('segel: route memotong wallet yt_short, worker refund saat gagal, ada rute unduh', () => {
  const route = fs.readFileSync('server/routes/shorts.ts', 'utf8')
  assert.match(route, /potongSaldoNexabotServer\(userId, 'yt_short'/)
  assert.match(route, /kickShortsJob/)
  assert.match(route, /jobs\/:id\/download/)
  const worker = fs.readFileSync('server/lib/shortsWorker.ts', 'utf8')
  assert.match(worker, /autoRefundUsage\('nexabot_usage', 'nexabot_balance'/)
  assert.match(worker, /jalankanNexabot\('nexabot_elevenlabs'/)
  assert.match(worker, /jalankanNexabot\('nexabot_image'/)
  assert.match(worker, /exec\('ffmpeg'/)
  const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8')
  assert.ok(sidebar.includes("'/generate/shorts'"), 'menu Shorts Studio harus terdaftar')
})
