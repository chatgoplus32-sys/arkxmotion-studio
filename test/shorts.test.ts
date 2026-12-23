// ─── ARKX Shorts Studio: helper murni + segel kabel biaya/refund ────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const { jumlahScene, maksKataShorts, buatAss } = await import('../server/lib/shortsWorker.js')
const { NEXABOT_MODEL_PRICES, nexabotPriceForModel } = await import('../shared/pricing.js')
const { jumlahGambarUntukDurasi } = await import('../src/lib/shorts.js')

test('short 15/30/45/60 dtk: jumlah scene dan batas kata konsisten', () => {
  // Sama dengan dashboard Nxbot: gambar otomatis mengikuti durasi.
  assert.equal(jumlahScene(15), 4)
  assert.equal(jumlahScene(30), 7)
  assert.equal(jumlahScene(45), 10)
  assert.equal(jumlahScene(60), 13)
  assert.equal(jumlahScene(99), 7, 'durasi tak dikenal memakai default 30 dtk')
  // Server dan UI harus memakai pemetaan yang sama.
  for (const d of [15, 30, 45, 60, 99]) assert.equal(jumlahScene(d), jumlahGambarUntukDurasi(d), `pemetaan gambar ${d} dtk beda`)
  assert.equal(maksKataShorts(15), 27)
  assert.equal(maksKataShorts(30), 54)
  assert.equal(maksKataShorts(60), 108)
})

test('ASS: subtitle sinkron per kata (karaoke), gaya & posisi mengikuti pilihan', () => {
  const ass = buatAss([
    { narration: 'satu dua tiga empat lima enam tujuh delapan', seconds: 4 },
    { narration: 'lanjut scene kedua', seconds: 2 },
  ], 'karaoke', 'bottom')
  assert.match(ass, /PlayResX: 720/)
  assert.match(ass, /PlayResY: 1280/)
  assert.match(ass, /Alignment, MarginL/, 'header style ASS lengkap')
  const dialogue = ass.split('\n').filter((l) => l.startsWith('Dialogue:'))
  assert.ok(dialogue.length >= 3, 'satu baris per ±3 kata')
  assert.ok(dialogue.every((l) => l.includes('{\\k')), 'tiap kata punya tag karaoke \\k')
  assert.match(dialogue[0], /0:00:00\.00,0:00:01\.33,Default/)
  assert.match(dialogue[0], /satu/, 'kata asli ikut')
  // Posisi atas -> Alignment 8 di baris Style; tengah -> 5.
  assert.match(ass.split('\n').find((l) => l.startsWith('Style:')) || '', /,2,24,24,56,1$/, 'posisi bawah = Alignment 2')
  const atas = buatAss([{ narration: 'a b c', seconds: 1 }], 'bold', 'top')
  assert.match(atas.split('\n').find((l) => l.startsWith('Style:')) || '', /,8,24,24,64,1$/)
  assert.equal(buatAss([{ narration: 'a', seconds: 1 }], 'none', 'bottom'), '', 'gaya none = tanpa subtitle')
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
  assert.match(worker, /jalankanNexabotTahanGangguan\('nexabot_elevenlabs'/)
  // Gangguan sesaat upstream (cooldown/5xx) diulang otomatis, bukan menggagalkan short.
  assert.match(worker, /cooldown\|temporarily unavailable/)
  assert.match(worker, /jalankanNexabot\('nexabot_image'/)
  assert.match(worker, /exec\('ffmpeg'/)
  assert.match(worker, /sidechaincompress/, 'musik harus ducking saat voice berbunyi')
  assert.match(worker, /mode: 't2v'/, 'mode video per scene harus lewat Nxbot t2v')
  assert.match(route, /source === 'script'/)
  assert.match(route, /voiceSpeed/)
  const halaman = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  // 'Video AI Nxbot (t2v)' sudah tidak ada: jalur visual kini Omni 1.2 per
  // scene secara bawaan (tanpa kontrol di halaman).
  for (const needle of ['Script saya sendiri', 'Jumlah gambar / scene', 'Gaya subtitle', 'Kecepatan voice', 'Musik latar', 'Kualitas', 'SubSample']) {
    assert.ok(halaman.includes(needle), `halaman Shorts kehilangan kontrol: ${needle}`)
  }
  const app = fs.readFileSync('src/App.tsx', 'utf8')
  assert.ok(app.includes('/generate/shorts'), 'rute Shorts Studio harus terdaftar')
  // Halaman aktif; gerbang darurat tetap lewat SHORTS_ENABLED di route.
  const routeSoon = fs.readFileSync('server/routes/shorts.ts', 'utf8')
  assert.match(routeSoon, /SHORTS_ENABLED/)
  assert.match(routeSoon, /503/)
})

test('rakit video: video AI lebih pendek dari narasi dipadding, hasil = panjang audio', async () => {
  const { rakitVideo } = await import('../server/lib/shortsWorker.js')
  const { execFileSync } = await import('node:child_process')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-rakit-'))
  try {
    // Video 1 detik, audio 2 detik: tanpa tpad, -shortest akan memotong suara.
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=360x640:d=1', '-r', '30', path.join(dir, 'v.mp4')])
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', path.join(dir, 'a.wav')])
    const hasil = await rakitVideo(
      dir,
      [{ video: 'v.mp4', audio: 'a.wav', narration: 'Halo dunia uji padding' }],
      { width: 360, height: 640, subStyle: 'karaoke', subPosition: 'bottom', subColor: '#39FF14', transition: 'cut' },
    )
    assert.ok(hasil.buffer.length > 1000, 'hasil mp4 harus ada isinya')
    assert.ok(Math.abs(hasil.seconds - 2) < 0.4, `durasi mengikuti narasi (${hasil.seconds}s)`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
