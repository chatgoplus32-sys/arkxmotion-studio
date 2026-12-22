// ─── ARKX Muller: normalisasi katalog & status task ────────────────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { normalizeMullerModels, mullerModelMeta, mullerModes, mullerModeMeta, mullerKategori, mullerTersedia, mullerHargaMulai, mullerVariantPrice, mullerVariantPriceType, mullerEstimate, mullerTaskId, mullerOutputUrl, mullerStatus, mullerPesanError } = await import('../src/lib/muller.js')
const { mullerJobId } = await import('../server/lib/mullerJobId.js')

test('normalisasi /models: array polos, dibungkus models/data, string, buang kosong', () => {
  assert.deepEqual(normalizeMullerModels([{ id: 'kling-4-0', name: 'Kling 4.0', kind: 'video' }, 'wan-3-0', {}]).map((m) => m.id), ['kling-4-0', 'wan-3-0'])
  assert.deepEqual(normalizeMullerModels({ models: [{ model: 'seedance-2-5' }] }).map((m) => m.id), ['seedance-2-5'])
  assert.deepEqual(normalizeMullerModels({ data: [{ id: 'a' }] }).map((m) => m.id), ['a'])
  assert.deepEqual(normalizeMullerModels({ data: { models: [{ id: 'b' }] } }).map((m) => m.id), ['b'])
  assert.deepEqual(normalizeMullerModels(null), [])
})

test('meta model: mode/durasi/resolusi/aspek dari berbagai bentuk', () => {
  const meta = mullerModelMeta({
    id: 'x', raw: {
      modes: [{ id: 't2v' }, 'i2v'],
      durations: [5, 10, { duration: 15 }],
      resolutions: ['720p', '1080p'],
      aspect_ratio: ['9:16', '16:9'],
    },
  })
  assert.deepEqual(meta.modes, ['t2v', 'i2v'])
  assert.deepEqual(meta.durations, [5, 10, 15])
  assert.deepEqual(meta.resolutions, ['720p', '1080p'])
  assert.deepEqual(meta.aspects, ['9:16', '16:9'])
  assert.deepEqual(mullerModelMeta(null), { modes: [], durations: [], resolutions: [], aspects: [], images: { min: 0, max: 0 }, video: { required: false, maxSeconds: 0 }, audio: { required: false, maxSeconds: 0 } })
})

test('bentuk asli /models: modes[].mode, aspect_ratios, variants, syarat per mode', () => {
  const kling = normalizeMullerModels([{
    id: 'kling-4-0', name: 'Kling 4.0', kind: 'video', status: 'available', billing: 'per_video',
    aspect_ratios: ['16:9', '9:16', '1:1'], resolutions: ['720p', '1080p'], default_resolution: '720p',
    default_duration: 5, default_mode: 't2v',
      modes: [
        { mode: 't2v', label: 'Teks ke Video', prompt: 'optional', images: { min: 0, max: 10 }, variants: [{ available: true, price: 15379, duration: 5, resolution: '720p' }, { available: true, price: 92372, duration: 30, resolution: '720p' }] },
        { mode: 'r2v', label: 'Referensi Multi', prompt: 'optional', images: { min: 0, max: 10 }, video: { required: false, max_seconds: 15 }, variants: [{ available: true, price: 15379, duration: 5, resolution: '720p' }] },
        { mode: 'v2v', label: 'Video ke Video', prompt: 'optional', images: { min: 1, max: 9 }, video: { required: true, max_seconds: 15 }, variants: [{ available: true, price: 4047, duration: 5, resolution: '480p' }] },
      ],
  }])[0]
  const meta = mullerModelMeta(kling as any)
  assert.deepEqual(meta.modes, ['t2v', 'r2v', 'v2v'])
  assert.deepEqual(meta.durations, [5, 30])
  assert.deepEqual(meta.resolutions, ['720p', '1080p'])
  assert.deepEqual(meta.aspects, ['16:9', '9:16', '1:1'])
  assert.equal(meta.video.required, true)
  assert.equal(meta.video.maxSeconds, 15)
  assert.deepEqual(mullerModes(kling as any).map((m) => m.mode), ['t2v', 'r2v', 'v2v'])
  assert.equal(mullerModeMeta(kling as any, 'r2v')?.video.required, false)
  assert.equal(mullerModeMeta(kling as any, 'r2v')?.video.maxSeconds, 15)
  assert.equal(mullerModeMeta(kling as any, 'v2v')?.video.required, true)
  assert.equal(mullerModeMeta(kling as any)?.mode, 't2v')
  assert.equal(mullerHargaMulai(kling as any), 4047)
  assert.equal(mullerTersedia(kling as any), true)
  assert.equal(mullerTersedia({ id: 'x', raw: { status: 'unavailable' } } as any), false)
})

test('kategori penempatan: gambar/video/motion/lipsync/upscale/face-swap', () => {
  const kat = (id: string, kind?: string, name?: string) => mullerKategori({ id, name: name || id, kind, raw: { kind, name: name || id } } as any)
  assert.equal(kat('nano-banana-pro', 'image'), 'gambar')
  assert.equal(kat('gpt-image-2-6-flare', 'image'), 'gambar')
  assert.equal(kat('seedream-5-pro', 'image'), 'gambar')
  assert.equal(kat('grok-image-2', 'image'), 'gambar')
  assert.equal(kat('upscale-hd', 'image'), 'upscale-foto')
  assert.equal(kat('upscale-pro-ultra', 'image'), 'upscale-foto')
  assert.equal(kat('face-swap', 'image'), 'face-swap')
  assert.equal(kat('kling-4-0', 'video'), 'video')
  assert.equal(kat('seedance-2-5', 'video'), 'video')
  assert.equal(kat('wan-3-0', 'video'), 'video')
  assert.equal(kat('veo-3-1-lite-v7', 'video'), 'video')
  assert.equal(kat('muller-motion'), 'motion')
  assert.equal(kat('mc-kling-2-6-pro-r3', 'video'), 'motion')
  assert.equal(kat('kling-mc-2-6-std-v8', 'video'), 'motion')
  assert.equal(kat('wan-motion-15s-v11', 'video'), 'motion')
  assert.equal(kat('lipsync-hd'), 'lipsync')
  assert.equal(kat('muller-lipsync'), 'lipsync')
  assert.equal(kat('minimax-lipsync-pro-30s-v5', 'video'), 'lipsync')
  assert.equal(kat('video-upscaler-v13', 'video'), 'upscale-video')
})

test('ID task, URL hasil, dan status dari bentuk respons Muller', () => {
  assert.equal(mullerTaskId({ id: 't1' }), 't1')
  assert.equal(mullerTaskId({ data: { task_id: 't2' } }), 't2')
  assert.equal(mullerTaskId({ task: { id: 't3' } }), 't3')
  assert.equal(mullerTaskId({}), '')

  assert.equal(mullerOutputUrl({ output: { url: 'https://cdn.x/hasil.mp4' } }), 'https://cdn.x/hasil.mp4')
  assert.equal(mullerOutputUrl({ data: { result_url: 'https://cdn.x/g.png' } }), 'https://cdn.x/g.png')
  assert.equal(mullerOutputUrl({ output: { url: 'bukan-url' } }), '')

  assert.equal(mullerStatus({ status: 'processing' }), 'processing')
  assert.equal(mullerStatus({ status: 'completed' }), 'success')
  assert.equal(mullerStatus({ output: { url: 'https://cdn.x/v.mp4' } }), 'success')
  assert.equal(mullerStatus({ data: { status: 'failed' } }), 'failed')
})

test('relay & browser memakai prioritas ID task yang sama (top-level / data / task)', () => {
  assert.equal(mullerJobId({ id: 'MLR-1' }), 'MLR-1')
  assert.equal(mullerJobId({ data: { id: 'MLR-2' } }), 'MLR-2')
  assert.equal(mullerJobId({ task_id: 'MLR-3' }), 'MLR-3')
  assert.equal(mullerJobId({ data: { task: { id: 'MLR-4' } } }), 'MLR-4')
  assert.equal(mullerJobId({ job_id: 'MLR-5' }), 'MLR-5')
  assert.equal(mullerJobId({}), '')
})

test('riset berbayar: tiket dikirim, bukti hasil dicatat relay, refund klien diblokir', () => {
  const relay = fs.readFileSync('server/routes/publicMuller.ts', 'utf8')
  assert.match(relay, /RISET_BERBAYAR/)
  assert.match(relay, /jalur\.startsWith\('\/research\/'\) && usageId != null/)
  assert.match(relay, /noteChargeTicketJob\('muller', usageId, `riset:\$\{usageId\}`\)/)
  const lib = fs.readFileSync('src/lib/muller.ts', 'utf8')
  assert.match(lib, /chargeId: opts\?\.chargeId/)
  const page = fs.readFileSync('src/pages/RisetTiktok.tsx', 'utf8')
  assert.match(page, /chargeId: usageId/)
  const wallet = fs.readFileSync('server/routes/mullerWallet.ts', 'utf8')
  assert.match(wallet, /amt <= 30000/)
})

test('segel: relay tetap ke host Muller, kunci server lewat providerMasterKey + tiket wallet', () => {
  const relay = fs.readFileSync('server/routes/publicMuller.ts', 'utf8')
  assert.match(relay, /mullerai\.id\/api\/open\/v1/)
  // Relay tidak boleh MENCATAT KREDENSIAL: baris console mana pun yang memuat
  // token kunci/secret/authorization/cookie dilarang. Log aman (id task,
  // status, error.code & pesan upstream) tetap boleh — jejak debugging itu
  // yang justru dibutuhkan saat render gagal; isinya tidak pernah rahasia.
  const barisLog = relay.split('\n').filter((l) => /console\.(log|info|warn|error)/.test(l))
  assert.ok(barisLog.length > 0, 'jejak log aman relay harus ada untuk debugging')
  assert.ok(
    !barisLog.some((l) => /secret|authorization|bearer|cookie|api[-_ ]key/i.test(l)),
    'relay tidak boleh mencatat kredensial apa pun',
  )
  // Kunci induk tidak dibaca manual di relay; keputusan kredensial dan tiket
  // walletnya lewat providerRelay, dan kunci server hidup di providerMasterKey.
  assert.ok(!relay.includes('muller_master_api_key'), 'relay tidak boleh membaca kunci server langsung')
  assert.match(relay, /decideCredential\('muller'/)
  assert.match(relay, /noteChargeTicketJob\('muller'/)
  assert.match(relay, /RISET_SEGMEN/, 'relay riset harus ada')
  assert.ok(fs.existsSync('src/pages/RisetTiktok.tsx'), 'halaman Riset TikTok harus ada')
  assert.ok(fs.readFileSync('src/lib/navMenu.ts', 'utf8').includes("'/tools/riset-tiktok'"), 'menu Riset TikTok harus ada di menu')
  assert.match(fs.readFileSync('server/lib/providerMasterKey.ts', 'utf8'), /muller_master_api_key/)
  // Bukan menu sidebar: diakses dari kartu provider di Image to Video.
  const sidebar = fs.readFileSync('src/lib/navMenu.ts', 'utf8')
  assert.ok(!sidebar.includes("'/generate/muller'"), 'halaman campur Muller tidak boleh jadi menu sidebar sendiri')
  assert.ok(sidebar.includes("'/generate/lip-sync'"), 'menu Foto Bisa Bicara harus ada di menu')
  assert.ok(!fs.existsSync('src/pages/MullerStudio.tsx'), 'halaman campur MullerStudio sudah dihapus — fitur tersebar ke halaman kanonis')
  const i2v = fs.readFileSync('src/pages/ImageToVideo.tsx', 'utf8')
  assert.ok(i2v.includes("'universeai', 'muller']"), 'kartu Muller tersedia di Image to Video (model video)')
  assert.ok(!i2v.includes('to="/generate/muller"'), 'halaman campur lama tidak boleh dirujuk lagi')
})

test('setiap model Muller punya tempat: keluarga unik + kategori halaman', async () => {
  const { mullerFamily, mullerFamilies, mullerKategori } = await import('../src/lib/muller.ts')
  const model = (id: string, kind = '') => ({ id, kind, raw: { id, kind } }) as any
  assert.equal(mullerFamily(model('kling-4-0')).key, 'kling')
  assert.equal(mullerFamily(model('seedance-2-5')).key, 'seedance')
  assert.equal(mullerFamily(model('wan-3-0')).key, 'wan')
  assert.equal(mullerFamily(model('veo-3-1-lite-v7')).key, 'veo')
  assert.equal(mullerFamily(model('minimax-h3-v2-20s-v8')).key, 'minimax')
  // Id gabungan: motion menang atas brand.
  assert.equal(mullerFamily(model('kling-mc-2-6-std-v8')).key, 'motion')
  assert.equal(mullerFamily(model('mc-kling-2-6-pro-r3')).key, 'motion')
  assert.equal(mullerFamily(model('wan-motion-15s-v11')).key, 'motion')
  assert.equal(mullerFamily(model('lipsync-hd')).key, 'lipsync')
  const fams = mullerFamilies([model('kling-4-0'), model('kling-3-0'), model('seedance-2-5')])
  assert.equal(fams[0].key, 'kling')
  assert.equal(fams[0].count, 2)
  // Setiap kategori punya halaman tujuan (struktur penempatan).
  const fs = await import('node:fs')
  const baca = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
  assert.ok(baca('../src/pages/ImageToVideo.tsx').includes("mullerKategori(m) === 'video'"), 'video → Image to Video')
  assert.ok(baca('../src/pages/Motion.tsx').includes("mullerKategori(m) === 'motion'"), 'motion → Motion Control')
  assert.ok(baca('../src/pages/EditImage.tsx').includes("'gambar', 'upscale-foto', 'face-swap'"), 'gambar/upscale-foto/face-swap → Edit Image')
  assert.ok(baca('../src/pages/LipSync.tsx').includes("mullerKategori(m) === 'lipsync'"), 'lipsync → Lip Sync')
  assert.ok(baca('../src/pages/UpscaleVideo.tsx').includes("mullerKategori(m) === 'upscale-video'"), 'upscale-video → Upscale Video')
  assert.equal(mullerKategori(model('kling-4-0', 'video')), 'video')
})

test('update Des 2026: Lyria musik, keluarga baru, estimate, resolusi 1K', async () => {
  const { mullerFamily } = await import('../src/lib/muller.ts')
  const model = (id: string, kind = '', extra: any = {}) => ({ id, kind, raw: { id, kind, ...extra } }) as any
  // Lyria (kind=audio, per_song) tidak boleh masuk Image to Video.
  assert.equal(mullerKategori(model('lyria-3-5-music-r6', 'audio', { billing: 'per_song' })), 'musik')
  assert.equal(mullerKategori(model('lyria-clip-30s-r6', '', { billing: 'per_song' })), 'musik')
  assert.equal(mullerFamily(model('lyria-3-5-music-r6')).key, 'lyria')
  // Keluarga baru katalog live tidak jatuh ke Lainnya.
  assert.equal(mullerFamily(model('magi-2')).key, 'magi')
  assert.equal(mullerFamily(model('happyhorse-1-1')).key, 'happyhorse')
  assert.equal(mullerFamily(model('agnes-video-2-5')).key, 'agnes')
  assert.equal(mullerFamily(model('pixverse-v7-30s-v15')).key, 'pixverse')
  assert.equal(mullerFamily(model('genjutsu-v16')).key, 'genjutsu')
  assert.equal(mullerFamily(model('hailuo-2-3-pro-10s-v5')).key, 'hailuo')
  assert.equal(mullerFamily(model('ltx-2-5-pro-10s-v5')).key, 'ltx')
  // "imagine" bukan MAGI.
  assert.equal(mullerFamily(model('grok-imagine-1-5-15s-v5')).key, 'grok')
  assert.equal(mullerKategori(model('magi-2', 'video')), 'video')

  // Harga estimate (±) terbaca dari variant/model; resolusi tidak peka kapital.
  const nano = normalizeMullerModels([{
    id: 'nano-banana-pro', kind: 'image', price_type: 'estimate',
    modes: [{ mode: 'default', variants: [{ available: true, price: 875, resolution: '1k', price_type: 'estimate' }] }],
  }])[0]
  assert.equal(mullerVariantPrice(nano as any, 'default', undefined, '1K'), 875)
  assert.equal(mullerVariantPriceType(nano as any, 'default', undefined, '1K'), 'estimate')
  assert.equal(mullerEstimate(nano as any), true)
  const v17 = normalizeMullerModels([{
    id: 'gpt-image-2-v17', kind: 'image', price_type: 'fixed',
    modes: [{ mode: 'default', variants: [{ available: true, price: 150, resolution: '1k', price_type: 'fixed' }] }],
  }])[0]
  assert.equal(mullerVariantPrice(v17 as any, 'default', undefined, '1K'), 150)
  assert.equal(mullerEstimate(v17 as any), false)

  // Hasil musik MP3 terbaca dari result_url/audio_url.
  assert.equal(mullerOutputUrl({ result_url: 'https://cdn.x/lagu.mp3' }), 'https://cdn.x/lagu.mp3')
  assert.equal(mullerOutputUrl({ output: { audio_url: 'https://cdn.x/lagu.mp3' } }), 'https://cdn.x/lagu.mp3')

  // Penempatan musik + relay memaksa send_to_telegram=false.
  const fs2 = await import('node:fs')
  const baca = (rel: string) => fs2.readFileSync(new URL(rel, import.meta.url), 'utf8')
  const musik = baca('../src/pages/arkx-music/MullerMusicSection.tsx')
  assert.ok(musik.includes("mullerKategori(m) === 'musik'"), 'musik → seksi Lyria')
  assert.ok(musik.includes('body.lyrics') && musik.includes('body.instrumental'), 'lyrics + instrumental dikirim')
  assert.ok(baca('../src/pages/ArkxMusic.tsx').includes('MullerMusicSection'), 'tab Muller di halaman musik')
  assert.ok(baca('../server/routes/publicMuller.ts').includes('send_to_telegram: false'), 'relay memaksa send_to_telegram false')
  assert.ok(baca('../server/routes/publicMuller.ts').includes('settleMullerUsage'), 'relay settle biaya akhir')
})

test('pesan insufficient_balance menjelaskan Kredit akun server vs wallet Rp + tagihan per detik', () => {
  const p = mullerPesanError('Saldo tidak mencukupi untuk memproses permintaan ini.', 'insufficient_balance')
  assert.match(p, /kode: insufficient_balance/)
  assert.match(p, /akun ARKX Muller di server \(Kredit\), bukan saldo wallet Rp/)
  assert.match(p, /per detik video acuan \(minimal 4 detik\)/)
  // Kode lain tidak diubah: pesan + kode apa adanya.
  assert.equal(mullerPesanError('Model tidak ditemukan', 'model_not_found'), 'Model tidak ditemukan (kode: model_not_found)')
  assert.equal(mullerPesanError('Sudah berisi insufficient_balance', 'insufficient_balance').includes('(kode: insufficient_balance)'), false)
})
