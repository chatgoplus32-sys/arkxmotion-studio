// ─── ARKX Shorts Studio: helper murni + segel kabel biaya/refund ────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const { jumlahScene, maksKataShorts, buatAss, payloadYtShort, progressDariStatusYtShort } = await import('../server/lib/shortsWorker.js')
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

test('pilihan IMG style Shorts mengikuti picker Nxbot & kode API yang diterima worker', () => {
  const ui = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  const pasangan: Array<[string, string]> = [
    ['auto', 'Auto (follow my idea)'],
    ['cinematic', 'Cinematic'],
    ['documentary', 'Dark documentary'],
    ['anime', 'Anime'],
    ['3d', '3D cartoon'],
    ['comic', 'Comic book'],
    ['watercolor', 'Watercolor'],
    ['neon', 'Cyberpunk neon'],
    ['flat', 'Minimal flat'],
    ['history', 'Historical painting'],
  ]
  for (const [kode, label] of pasangan) {
    assert.ok(ui.includes(`{ value: '${kode}', label: '${label}' }`), `${kode} → ${label} harus ada di picker`)
    const p = payloadYtShort({ topic: 'x', scenes: 5, imageStyle: kode } as never)
    assert.equal(p.image_style, kode, `kode ${kode} tidak boleh jatuh ke auto`)
  }
  for (const usang of ['cinematic photo', 'realistic photo', 'anime illustration', '3d render', 'flat vector illustration', 'product photography']) {
    assert.ok(!ui.includes(usang), `label usang masih ada: ${usang}`)
  }
})

test('efek Editing Shorts: Motion/Transition/Format/warna/volume sesuai Nxbot', () => {
  const ui = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  const pasangan: Array<[string, string]> = [
    ['auto', 'Motion · Auto (Ken Burns mix)'],
    ['zoom_in', 'Motion · Slow zoom in'],
    ['zoom_out', 'Motion · Slow zoom out'],
    ['pan_left', 'Motion · Pan left'],
    ['pan_right', 'Motion · Pan right'],
    ['none', 'Motion · Static'],
    ['parallax_auto', 'Motion · 3D Auto mix'],
    ['parallax_orbit', 'Motion · 3D Orbit'],
    ['parallax_horizontal', 'Motion · 3D Slide sideways'],
    ['parallax_vertical', 'Motion · 3D Slide up/down'],
    ['parallax_sway', 'Motion · 3D Sway'],
    ['parallax_zoom', 'Motion · 3D Push in'],
    ['parallax_dolly', 'Motion · 3D Pull back'],
    ['mix', 'Transition · Mixed (varied)'],
    ['fade', 'Transition · Crossfade'],
    ['slide', 'Transition · Slide'],
    ['zoom', 'Transition · Zoom'],
    ['wipe', 'Transition · Wipe'],
    ['circle', 'Transition · Circle reveal'],
    ['smooth', 'Transition · Smooth swipe'],
    ['glitch', 'Transition · Pixelate'],
    ['none', 'Transition · Hard cut'],
    ['portrait', 'Format · Portrait 9:16'],
    ['landscape', 'Format · Landscape 16:9'],
  ]
  for (const [kode, label] of pasangan) {
    assert.ok(ui.includes(`{ value: '${kode}', label: '${label}' }`), `${kode} → ${label} harus ada di picker UI`)
  }
  for (const kode of ['auto', 'zoom_in', 'parallax_orbit', 'none']) {
    assert.equal(payloadYtShort({ topic: 'x', scenes: 5, motion: kode } as never).motion, kode)
  }
  for (const kode of ['mix', 'fade', 'glitch', 'none']) {
    assert.equal(payloadYtShort({ topic: 'x', scenes: 5, transition: kode } as never).transition, kode)
  }
  const p = payloadYtShort({
    topic: 'x', scenes: 5, orientation: 'landscape', subColor: '#39FF14', musicVolume: 0.31,
    motion: 'aneh', transition: 'aneh',
  } as never)
  assert.equal(p.orientation, 'landscape')
  assert.equal(p.subtitle_color, '#39FF14')
  assert.equal(p.music_volume, 0.31)
  assert.equal(p.motion, 'auto', 'motion tak dikenal jatuh ke auto')
  assert.equal(p.transition, 'mix', 'transisi tak dikenal jatuh ke mixed')
  const clamp = payloadYtShort({ topic: 'x', scenes: 5, musicVolume: 99 } as never)
  assert.equal(clamp.music_volume, 0.4)
})

test('payloadYtShort memetakan pilihan UI ke kontrak API resmi', () => {
  const p = payloadYtShort({
    topic: 'fakta lubang hitam', seconds: 45, voiceId: 'voice-1', language: 'Indonesia',
    tone: 'edukasi', source: 'topic', scenes: 10, imageStyle: 'cinematic', voiceSpeed: 1.1,
    subStyle: 'karoke' as never, subPosition: 'bottom', motion: 'auto', quality: 1080,
    music: 'pop', transition: 'cut',
  } as never)
  assert.equal(p.prompt, 'fakta lubang hitam')
  assert.equal(p.source, 'topic')
  assert.equal(p.language, 'id')
  assert.equal(p.tone, 'education', 'tone Indonesia dipetakan ke nilai API')
  assert.equal(p.image_style, 'cinematic')
  assert.equal(p.subtitle_style, 'karaoke', 'nilai tak dikenal jatuh ke default API')
  assert.equal(p.subtitle_position, 'bottom')
  assert.equal(p.transition, 'none', 'cut lokal = tanpa transisi di API')
  assert.equal(p.music, 'upbeat', 'pop lokal = upbeat API')
  assert.equal(p.resolution, 1080)
  assert.equal(p.voice_id, 'voice-1')
  assert.equal(p.voice_speed, 1.1)

  const skrip = payloadYtShort({
    topic: '', seconds: 30, voiceId: '', language: 'English', tone: 'lucu',
    source: 'script', scriptText: 'narasi saya sendiri', scenes: 99, imageStyle: 'aneh',
    voiceSpeed: 2, subStyle: 'bold', subPosition: 'top', motion: 'none', quality: 720,
    music: 'dark', transition: 'smooth',
  })
  assert.equal(skrip.prompt, 'narasi saya sendiri')
  assert.equal(skrip.language, 'en')
  assert.equal(skrip.tone, 'funny')
  assert.equal(skrip.scenes, 15, 'scene dijepit ke maksimum API')
  assert.equal(skrip.image_style, 'auto')
  assert.equal(skrip.voice_speed, 1.25, 'kecepatan dijepit ke maksimum API')
  assert.equal(skrip.music, 'suspense')
  assert.equal(skrip.resolution, 720)
  assert.equal(skrip.voice_id, 'Achernar', 'voice kosong memakai default bawaan Nexabot')
})

test('progressDariStatusYtShort memetakan tahap upstream ke persen UI', () => {
  assert.equal(progressDariStatusYtShort('queued', ''), 5)
  assert.equal(progressDariStatusYtShort('processing', 'Writing the script…'), 20)
  assert.equal(progressDariStatusYtShort('processing', 'Generating voice, music & images 4/10…'), 50)
  assert.equal(progressDariStatusYtShort('processing', 'Editing & rendering the video…'), 85)
  assert.equal(progressDariStatusYtShort('done', 'Done'), 100)
})

test('segel: route memotong wallet yt_short, worker API resmi + bersih watermark + refund, ada rute unduh', () => {
  const route = fs.readFileSync('server/routes/shorts.ts', 'utf8')
  assert.match(route, /potongSaldoNexabotServer\(userId, 'yt_short'/)
  assert.match(route, /kickShortsJob/)
  assert.match(route, /jobs\/:id\/download/)
  assert.match(route, /stream=1|req\.query\.stream/, 'unduh mengalirkan file dari server (anti-CORS diam-diam gagal)')
  assert.match(route, /Content-Disposition/, 'unduhan berupa attachment')
  assert.match(route, /router\.delete\('\/jobs\/:id'/, 'hapus satu job ada')
  assert.match(route, /router\.delete\('\/jobs'/, 'hapus semua job ada')
  assert.match(route, /source === 'script'/)
  assert.match(route, /voiceSpeed/)
  assert.doesNotMatch(route, /segera hadir/, 'gerbang Coming Soon harus sudah dicabut')
  const worker = fs.readFileSync('server/lib/shortsWorker.ts', 'utf8')
  assert.match(worker, /autoRefundUsage\('nexabot_usage', 'nexabot_balance'/)
  assert.match(worker, /\/api\/v1\/yt-short/, 'worker memakai API resmi YT Short')
  assert.match(worker, /cleanVideoIfVideo\(mentah, 'video\/mp4', 'mp4', \{ bergerak: true, geminiKhusus: true \}\)/, 'hasil dibersihkan remover khusus Gemini sebelum disimpan sebagai download utama')
  assert.match(worker, /upstream_job_id/, 'upstream id tersimpan untuk resume pasca-restart')
  const halaman = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  for (const needle of ['Script saya sendiri', 'Jumlah gambar / scene', 'Gaya subtitle', 'Kecepatan voice', 'Musik latar', 'Kualitas', 'SubSample', 'Hapus semua', 'deleteShortsJob', 'deleteAllShortsJobs']) {
    assert.ok(halaman.includes(needle), `halaman Shorts kehilangan kontrol: ${needle}`)
  }
  assert.ok(!halaman.includes('SHORTS_COMING_SOON'), 'halaman tidak lagi menampilkan Coming Soon')
  const sidebar = fs.readFileSync('src/lib/navMenu.ts', 'utf8')
  assert.ok(sidebar.includes("'/generate/shorts'"), 'menu Video Pendek harus terdaftar')
  assert.doesNotMatch(sidebar, /href: '\/generate\/shorts'[^}]*comingSoon/, 'menu Shorts tidak lagi bertanda Soon')
  const lib = fs.readFileSync('src/lib/shorts.ts', 'utf8')
  assert.match(lib, /SHORTS_COMING_SOON = false/)
})

test('segel: poll gagal sesaat tidak memvonis job, unduh diulang, rescue job gagal lama', () => {
  const s = fs.readFileSync(new URL('../server/lib/shortsWorker.ts', import.meta.url), 'utf8')
  assert.ok(s.includes('POLL_GAGAL_MAKS'), 'ambang gagal poll berurutan ada')
  assert.ok(s.includes('pollGagalBerurut'), 'counter gagal poll ada')
  assert.ok(s.includes("STATUS_SELESAI"), 'set status selesai diperluas')
  assert.ok(s.includes("'finished'"), 'status finished diakui selesai')
  assert.ok(s.includes('percobaan <= 3'), 'unduh diulang 3x')
  assert.ok(s.includes('Menyelamatkan hasil dari YT Short'), 'mode rescue ada')
  assert.ok(s.includes('rescue: true'), 'boot sweep memanggil rescue')
  assert.ok(s.includes('[shorts] job ${id} gagal:'), 'kegagalan dicatat ke log')
})

test('opsi setara Nexabot: bahasa/tone/musik/default/batas script', () => {
  const ui = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  for (const kode of ['id','ms','en','es','pt','fr','de','hi','ar','ja','ko']) {
    assert.ok(ui.includes(`{ value: '${kode}', label:`), `bahasa ${kode} ada`)
    assert.equal(payloadYtShort({ topic: 'x', scenes: 10, language: kode } as never).language, kode)
  }
  for (const kode of ['facts','story','mystery','motivation','education','news','funny']) {
    assert.ok(ui.includes(`{ value: '${kode}', label:`), `tone ${kode} ada`)
    assert.equal(payloadYtShort({ topic: 'x', scenes: 10, tone: kode } as never).tone, kode)
  }
  for (const kode of ['auto','epic','lofi','upbeat','suspense','piano','corporate','none']) {
    assert.ok(ui.includes(`{ value: '${kode}', label:`), `musik ${kode} ada`)
    assert.equal(payloadYtShort({ topic: 'x', scenes: 10, music: kode } as never).music, kode)
  }
  assert.match(ui, /useState<number>\(45\)/, 'durasi default 45')
  assert.match(ui, /useState\(10\)/, 'adegan default 10')
  assert.match(ui, /length: 13/, 'adegan 3-15')
  assert.match(ui, /slice\(0, 600\)/, 'topik maks 600')
  assert.match(ui, /slice\(0, 1100\)/, 'script maks 1100')
  assert.match(ui, /\[0\.9, 1, 1\.1, 1\.2\]/, 'preset kecepatan 0,9/1/1,1/1,2 seperti Nexabot')
  const route = fs.readFileSync('server/routes/shorts.ts', 'utf8')
  assert.match(route, /Topik maksimal 600/)
  assert.match(route, /Script sendiri maksimal 1100/)
  assert.match(route, /Jumlah adegan harus 3 sampai 15/)
  assert.match(route, /requirePro\('Shorts Studio'\)/, 'Pro gate tetap')
  assert.match(route, /refundNexabotUsageId/, 'refund tetap')
})

test('voice bawaan Nexabot selalu tersedia, ElevenLabs opsional, generate tidak terblokir', async () => {
  const { SHORTS_DEFAULT_VOICE_ID, SHORTS_DEFAULT_VOICES } = await import('../shared/shortsVoices.js')
  assert.equal(SHORTS_DEFAULT_VOICE_ID, 'Achernar')
  assert.equal(SHORTS_DEFAULT_VOICES.length, 30)
  const route = fs.readFileSync('server/routes/shorts.ts', 'utf8')
  const page = fs.readFileSync('src/pages/ShortsStudio.tsx', 'utf8')
  assert.ok(!route.includes('Pilih voice ElevenLabs dulu'), 'server tidak memblokir voice kosong')
  assert.ok(!page.includes('Pilih voice ElevenLabs dulu'), 'UI tidak memblokir voice kosong')
  assert.ok(!page.includes('Belum ada voice tersedia'), 'UI tidak menampilkan daftar kosong')
  assert.match(page, /useState<string>\(SHORTS_DEFAULT_VOICE_ID\)/, 'default terpilih otomatis')
  assert.match(route, /SHORTS_DEFAULT_VOICES\.map/, '/voices selalu mengembalikan voice bawaan')
})
