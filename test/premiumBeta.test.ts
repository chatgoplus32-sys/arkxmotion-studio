import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  PREMIUM_BETA_MODELS,
  premiumBetaBillingName,
  premiumBetaDurationMax,
  premiumBetaModel,
  parsePremiumBetaBillingName,
} from '../shared/premiumBetaSpec.ts'
import {
  isPremiumBetaModelName,
  isPremiumCreditModelName,
  nexabotPriceForModel,
  premiumUnitsForModel,
} from '../shared/pricing.ts'

test('katalog Premium Beta: 54 model unik dari options, semua punya mode valid', () => {
  assert.equal(PREMIUM_BETA_MODELS.length, 54)
  assert.equal(new Set(PREMIUM_BETA_MODELS.map((m) => m.id)).size, 54)
  for (const m of PREMIUM_BETA_MODELS) {
    assert.ok(m.modes.length >= 1, m.id)
    assert.ok(m.label.length > 0, m.id)
  }
  // Tidak ada model Omni/Gemini di katalog live — watermark tidak relevan.
  assert.ok(!PREMIUM_BETA_MODELS.some((m) => /gemini|omni-flash/i.test(m.id)))
})

test('billing Premium Beta: Rp1.000 flat, 4 unit, Premium Credit', () => {
  const nama = premiumBetaBillingName('wan3-beta', 't2v')
  assert.equal(nama, 'premiumbeta_wan3-beta_t2v')
  assert.equal(nexabotPriceForModel(nama, 150), 1000)
  assert.equal(premiumUnitsForModel(nama), 4)
  assert.equal(isPremiumBetaModelName(nama), true)
  assert.equal(isPremiumCreditModelName(nama), true)
  const parsed = parsePremiumBetaBillingName(nama)
  assert.equal(parsed?.model.id, 'wan3-beta')
  assert.equal(parsed?.mode, 't2v')
  assert.equal(parsePremiumBetaBillingName('premiumbeta_tidak-ada_t2v'), null)
})

test('durasi maksimum menghormati resolusi dan mode dari options', () => {
  const wan = premiumBetaModel('wan3-beta')!
  assert.equal(premiumBetaDurationMax(wan, 't2v', '1080p'), 7)
  assert.equal(premiumBetaDurationMax(wan, 'r2v', '480p'), 15)
})

test('route + UI premium-beta terpasang', () => {
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /router\.post\('\/premium-beta'/)
  assert.match(route, /router\.get\('\/premium-beta\/job\/:id'/)
  assert.match(route, /router\.post\('\/premium-beta\/save\/:id'/)
  assert.match(route, /refundTiketJobGagal\(jobId\)/)
  const katalog = fs.readFileSync(new URL('../src/pages/image-to-video/constants.ts', import.meta.url), 'utf8')
  assert.match(katalog, /PREMIUM_BETA_MODELS\.flatMap/)
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(ui, /submitNexabotPremiumBeta/)
  assert.match(ui, /\/premium-beta\/save\//)
})

test('picker Premium: Premium Beta disembunyikan 30 Des 2026, ARKXVids tetap (terkunci)', async () => {
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  // Seedance 2.5 Flash Premium dihapus 28 Des 2026 (sudah ada di Premium Beta).
  assert.match(ui, /id: 'arkxvids', nama: 'ARKXVids 2\.0'/)
  assert.doesNotMatch(ui, /id: 'seedance', nama: 'Seedance 2\.5 Flash'/)
  // Premium Beta disembunyikan dari picker member lewat flag konstanta;
  // entri picker + section-nya hanya dirender bila flag menyala.
  assert.match(ui, /PREMIUM_BETA_DITAMPILKAN/)
  assert.match(ui, /\.\.\.\(PREMIUM_BETA_DITAMPILKAN/)
  assert.match(ui, /PREMIUM_BETA_DITAMPILKAN && premiumModel === 'beta'/)
  assert.match(ui, /premiumBetaModels = PROVIDER_MODELS\.nexabot\.filter/)
  const { PREMIUM_BETA_DITAMPILKAN, PROVIDER_MODELS } =
    await import('../src/pages/image-to-video/constants.ts')
  assert.equal(PREMIUM_BETA_DITAMPILKAN, false)
  // Katalog yang ditampilkan member bebas Premium Beta…
  assert.ok(!PROVIDER_MODELS.nexabot.some((m) => String(m.apiModel || '').startsWith('premiumbeta_')))
  // …tetapi ARKXVids 2.0 Premium tidak ikut tersembunyi.
  assert.ok(PROVIDER_MODELS.nexabot.some((m) => m.apiModel === 'nexavids_t2v'))
  const katalog = fs.readFileSync(new URL('../src/pages/image-to-video/constants.ts', import.meta.url), 'utf8')
  // Entri katalog Seedance 2.5 Flash Premium dibuang tuntas; Seedance
  // di Premium Beta (premiumBetaSpec) tetap ada.
  assert.doesNotMatch(katalog, /apiModel: 'seedance25flash_/)
  const beta = fs.readFileSync(new URL('../shared/premiumBetaSpec.ts', import.meta.url), 'utf8')
  assert.match(beta, /"label": "Seedance 2\.5 Flash"/)
})

test('cacat live 28 Des terkunci: antrean, Hasil/Riwayat, label, panel (terkunci)', () => {
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  // Beta jalur API key resmi: tidak masuk antrean orchestrator cookie
  // (dulu "Antrean server gagal (Model/mode tidak valid)").
  assert.match(ui, /!isPremiumWebModel && !isPremiumBetaModel\) \{/)
  assert.match(ui, /sessionCookies: isNexavidsModel \|\| isHappywanModel \|\| isPremiumBetaModel \? null/)
  // Panel media/prompt mengikuti mode Beta; t2v tanpa unggah gambar.
  assert.match(ui, /isNbPremiumBeta && nbBetaMode === 't2v'/)
  assert.match(ui, /Deskripsi video \$\{currentModel\?\.label \|\| 'Premium Beta'\}/)
  // Admin: label saldo tidak membingungkan.
  assert.match(ui, /admin — tanpa potongan saldo/)
  // Jejak server: catat saat submit, gagal terminal, hasil saat simpan.
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /catatPremiumBetaJob\(/)
  assert.match(route, /tandaiPremiumBetaGagal\(jobId/)
  assert.match(route, /simpanHasilPremiumBeta\(jobId, url\)/)
  // Activity (Riwayat + Hasil Saya) menggabungkan job Beta berlabel mode.
  const activity = fs.readFileSync(new URL('../server/routes/nexabotActivity.ts', import.meta.url), 'utf8')
  assert.match(activity, /daftarPremiumBetaJobs\(req\.user\.id\)/)
  assert.match(activity, /premiumBetaModeLabel\(j\.mode\)/)
  // Label langkah panel + sublabel dialog Generasi mengikuti mode job Beta
  // (cacat live 2026-12-28: t2v masih "Unggah gambar (wajib)"/"Image to Video").
  assert.match(ui, /3 · Tanpa Unggahan — Text to Video/)
  assert.match(ui, /3 · Unggah Media — \$\{nbBetaModeLabel\}/)
  const indikator = fs.readFileSync(new URL('../src/components/layout/GenerationIndicator.tsx', import.meta.url), 'utf8')
  assert.match(indikator, /modeLabelDariJudul\(task\.model, meta\.label\)/)
})

test('504 gateway HappyWan 29dtk terkunci: durasi valid, rekonsiliasi, HTML bersih, wallet cepat', async () => {
  // Durasi insiden valid menurut spec options: HappyWan 1.0 Beta 480p maks 29.
  const hw = premiumBetaModel('happywan-beta')!
  assert.equal(premiumBetaDurationMax(hw, 'i2v', '480p'), 29)
  assert.equal(premiumBetaDurationMax(hw, 'i2v', '720p'), 14)
  const { bodyBukanJson, cariJobRekonsiliasi, pesanGatewayBersih, petakanDaftarJobUpstream } =
    await import('../server/lib/premiumBetaGateway.ts')
  assert.equal(bodyBukanJson('<!DOCTYPE html><html>504</html>'), true)
  assert.equal(bodyBukanJson('{"ok":false}'), false)
  assert.doesNotMatch(pesanGatewayBersih(504), /</)
  const mulai = Date.parse('2026-12-28T00:43:55Z')
  const jobs = petakanDaftarJobUpstream(JSON.stringify({ jobs: [
    { job_id: 'lama', model: 'happywan-beta', mode: 'i2v', status: 'running', created_at: '2026-12-28T00:40:00Z' },
    { job_id: 'dikenal', model: 'happywan-beta', mode: 'i2v', status: 'running', created_at: '2026-12-28T00:44:00Z' },
    { job_id: 'baru', model: 'happywan-beta', mode: 'i2v', status: 'queued', created_at: '2026-12-28T00:44:05Z' },
    { job_id: 'gagal', model: 'happywan-beta', mode: 'i2v', status: 'failed', created_at: '2026-12-28T00:44:01Z' },
  ] }))
  const cocok = cariJobRekonsiliasi(jobs, {
    model: 'happywan-beta', mode: 'i2v', submitMulaiMs: mulai, jobDikenal: new Set(['dikenal']),
  })
  assert.equal(cocok?.jobId, 'baru')
  assert.equal(cariJobRekonsiliasi([], { model: 'happywan-beta', mode: 'i2v', submitMulaiMs: mulai, jobDikenal: new Set() }), null)
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /rekonsiliasiGateway/)
  assert.match(route, /job_tidak_terbentuk/)
  assert.match(route, /Idempotency-Key/)
  const klien = fs.readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(klien, /Premium Beta HTTP \$\{res\.status\}: \$\{errText/)
  const wallet = fs.readFileSync(new URL('../server/routes/nexabotWallet.ts', import.meta.url), 'utf8')
  assert.match(wallet, /Stale-while-revalidate/)
  assert.doesNotMatch(wallet, /AbortSignal\.timeout\(10_000\)/)
})

test('matriks 54 model x semua mode: body valid mock upstream + harga + label (terkunci)', async () => {
  const { premiumBetaValidasiBody, premiumBetaDurationMaxPenuh } = await import('../shared/premiumBetaSpec.ts')
  const { nbMediaRule } = await import('../src/lib/nexabotMediaRules.ts')
  const img = 'data:image/png;base64,iVBORw0KGgo='
  const vid = 'data:video/mp4;base64,AAAA'
  const aud = 'data:audio/mpeg;base64,AAAA'
  let kombinasi = 0
  for (const m of PREMIUM_BETA_MODELS) {
    for (const mode of m.modes) {
      kombinasi++
      const nama = premiumBetaBillingName(m.id, mode)
      assert.equal(nexabotPriceForModel(nama, 150), 1000, nama)
      assert.equal(premiumUnitsForModel(nama), 4, nama)
      assert.ok(m.label.length > 0 && !/[<>]/.test(m.label), nama)
      const rule = nbMediaRule(nama)
      // Batas slot per PERAN options (bukan maks model): i2v hanya frame
      // awal+akhir, r2v referensi, extend sumber+referensi, t2v kosong.
      const { premiumBetaMediaSlots } = await import('../shared/premiumBetaSpec.ts')
      const slots = premiumBetaMediaSlots(m, mode)
      assert.equal(rule.maxImages, slots.filter((x) => x.kind === 'image').reduce((n, x) => n + x.max, 0), nama)
      assert.equal(rule.maxVideos, slots.filter((x) => x.kind === 'video').reduce((n, x) => n + x.max, 0), nama)
      const res = m.resolutions[0]
      const aspect = m.aspectRatios.find((a) => a !== 'auto') || '16:9'
      const maks = premiumBetaDurationMaxPenuh(m, mode, res, aspect)
      const dur = m.durationDefault ?? m.durationMin ?? 5
      const input: any = {
        model: m.id, mode, resolution: res, aspect_ratio: aspect,
        prompt: m.promptMode === 'required' ? 'uji matriks premium beta' : '',
        duration_seconds: maks !== null ? Math.min(dur, maks) : dur,
      }
      if (['i2v', 'motion', 'avatar'].includes(mode)) input.images = [img]
      if (['extend', 'motion', 'v2v'].includes(mode)) input.reference_videos = [vid]
      if (mode === 'avatar') input.reference_audios = [aud]
      if (mode === 'r2v') input.images = [img]
      const hasil = premiumBetaValidasiBody(input)
      assert.equal(hasil.ok, true, `${nama}: ${hasil.ok ? '' : hasil.error}`)
      if (hasil.ok) {
        const b: any = hasil.upstreamBody
        assert.equal(b.model, m.id, nama)
        assert.equal(b.mode, mode, nama)
        if (m.aspectUnavailableModes.includes(mode)) assert.equal(b.aspect_ratio, undefined, nama)
        else assert.equal(b.aspect_ratio, aspect, nama)
        if (m.durationMin === null && m.durationMax === null) assert.equal(b.duration_seconds, undefined, nama)
        else {
          assert.ok(b.duration_seconds >= (m.durationMin ?? 0), nama)
          if (maks !== null) assert.ok(b.duration_seconds <= maks, nama)
        }
        if (m.promptMode === 'empty') assert.equal(b.prompt, undefined, nama)
      }
      // Invalid selalu ditolak pesan bersih.
      const buruk = premiumBetaValidasiBody({ ...input, mode: 'mode-ngawur' })
      assert.equal(buruk.ok, false, nama)
      if (!buruk.ok) assert.doesNotMatch(buruk.error, /[<>]/, nama)
      const resBuruk = premiumBetaValidasiBody({ ...input, resolution: '9999p' })
      assert.equal(resBuruk.ok, false, nama)
      if (m.promptMode === 'required') {
        assert.equal(premiumBetaValidasiBody({ ...input, prompt: '' }).ok, false, nama)
        assert.equal(premiumBetaValidasiBody({ ...input, prompt: 'x'.repeat(m.promptMaxChars + 1) }).ok, false, nama)
      }
      if (['i2v', 'motion', 'avatar'].includes(mode)) {
        assert.equal(premiumBetaValidasiBody({ ...input, images: [] }).ok, false, nama)
      }
      if (mode === 'avatar') {
        assert.equal(premiumBetaValidasiBody({ ...input, reference_audios: [] }).ok, false, nama)
      }
      if (m.maxRefTotal !== null && mode === 'r2v') {
        const banyak = Array.from({ length: m.maxRefTotal + 1 }, () => img)
        assert.equal(premiumBetaValidasiBody({ ...input, images: banyak }).ok, false, nama)
      }
    }
  }
  assert.equal(kombinasi, PREMIUM_BETA_MODELS.reduce((n, m) => n + m.modes.length, 0))
  assert.ok(kombinasi >= 110, `kombinasi ${kombinasi}`)
  // Batas per-rasio Seedance 2.5 480p 4:3 maks 13 (options live).
  const sd = premiumBetaModel('seedance_v2_5')!
  assert.equal(premiumBetaDurationMaxPenuh(sd, 't2v', '480p', '4:3'), 13)
  assert.equal(premiumBetaValidasiBody({
    model: sd.id, mode: 't2v', prompt: 'uji', resolution: '480p', aspect_ratio: '4:3', duration_seconds: 14,
  }).ok, false)
})

test('jalur error upstream semua status pesan manusia bersih (terkunci)', async () => {
  const { pesanErrorUpstreamBersih, pesanGatewayBersih } = await import('../server/lib/premiumBetaGateway.ts')
  for (const status of [400, 401, 402, 404, 409, 422, 429, 500, 502, 503, 504]) {
    for (const body of ['<!DOCTYPE html><html>error</html>', '{"error":"Traceback stack exception ECONNRESET"}', '']) {
      const pesan = pesanErrorUpstreamBersih(status, body)
      assert.doesNotMatch(pesan, /[<>]|Traceback|ECONN/i, `${status}`)
      assert.ok(pesan.length > 10, `${status}`)
    }
    assert.doesNotMatch(pesanGatewayBersih(status), /[<>]/)
  }
  // Detail validasi pendek aman dipertahankan.
  assert.match(pesanErrorUpstreamBersih(400, '{"error":"duration_seconds melebihi maksimum"}'), /duration_seconds/)
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /premiumBetaValidasiBody\(body\)/)
  assert.match(route, /pesanErrorUpstreamBersih\(response\.status, text\)/)
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(ui, /nbBetaPromptOpsional/)
  assert.match(ui, /handleBetaAudioChange/)
  assert.match(ui, /referenceAudios: nexRefAudios/)
})

test('resume restart + lampiran avatar terkunci (kegagalan live 28 Des)', async () => {
  const { premiumBetaValidasiBody } = await import('../shared/premiumBetaSpec.ts')
  const img = 'data:image/png;base64,iVBORw0KGgo='
  const aud = 'data:audio/mpeg;base64,SUQz'
  // Semua model avatar: body upstream memuat field peran source_image/source_audio.
  const avatars = PREMIUM_BETA_MODELS.filter((m) => m.modes.includes('avatar'))
  assert.ok(avatars.length >= 5, `avatar ${avatars.length}`)
  for (const m of avatars) {
    const v = premiumBetaValidasiBody({
      model: m.id, mode: 'avatar', prompt: '', resolution: m.resolutions[0],
      images: [img], reference_audios: [aud],
    })
    assert.equal(v.ok, true, m.id)
    if (v.ok) {
      assert.equal(v.upstreamBody.source_image, img, m.id)
      assert.equal(v.upstreamBody.source_audio, aud, m.id)
    }
  }
  // Resume: akun pembuat persisten + afinitas dipulihkan + worker polling.
  const jobs = fs.readFileSync(new URL('../server/lib/premiumBetaJobs.ts', import.meta.url), 'utf8')
  assert.match(jobs, /ADD COLUMN account_id/)
  assert.match(jobs, /daftarPremiumBetaProcessing/)
  assert.match(jobs, /akunPremiumBetaJob/)
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /accountId: auth\.accountId/)
  assert.equal((route.match(/pulihkanAkunPremiumBeta\(jobId\)/g) || []).length, 3)
  assert.match(route, /resumePremiumBetaProcessing/)
  assert.match(route, /runsWorkers\(\)/)
  // Refund resume hanya gagal terminal/404 upstream, bukan restart.
  const resume = route.slice(route.indexOf('async function resumePremiumBetaProcessing'))
  assert.match(resume, /isNexabotJobFailedText\(text\)[\s\S]{0,200}refundTiketJobGagal/)
  assert.match(resume, /prosesSimpanHasilJob/)
  // UI: ganti foto tidak membuang audio avatar.
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(ui, /Audio avatar\/referensi WAJIB dipertahankan/)
  assert.match(ui, /nbLampiranGantiGambar\(nbLampiranRef\.current/)
})

test('lampiran avatar urutan upload apa pun terkunci (VEED live 28 Des)', async () => {
  const {
    nbLampiranGantiGambar, nbLampiranPasangAudio, nbLampiranPasangVideo,
    nbLampiranHapusGambar, nbLampiranPangkasBeta,
  } = await import('../src/lib/nexabotMediaRules.ts')
  const foto = new File(['x'], 'foto.jpg', { type: 'image/jpeg' })
  const foto2 = new File(['y'], 'foto2.jpg', { type: 'image/jpeg' })
  const audio = new File(['a'], 'suara.mp3', { type: 'audio/mpeg' })
  const video = new File(['v'], 'gerak.mp4', { type: 'video/mp4' })
  const kosong = { files: [] as File[], urls: [] as string[] }
  const jenis = (l: { files: File[] }) => l.files.map((f) => f.type.split('/')[0])

  // Audio dulu, lalu foto: audio tetap terpasang (kegagalan live persis).
  let l = nbLampiranPasangAudio(kosong, audio, 'blob:audio')
  l = nbLampiranGantiGambar(l, [foto], ['blob:foto'])
  assert.deepEqual(jenis(l), ['image', 'audio'])
  assert.deepEqual(l.urls, ['blob:foto', 'blob:audio'])

  // Foto dulu, lalu audio.
  l = nbLampiranGantiGambar(kosong, [foto], ['blob:foto'])
  l = nbLampiranPasangAudio(l, audio, 'blob:audio')
  assert.deepEqual(jenis(l), ['image', 'audio'])

  // Ganti foto sesudah audio terpasang: audio dipertahankan.
  l = nbLampiranGantiGambar(l, [foto2], ['blob:foto2'])
  assert.deepEqual(l.files.map((f) => f.name), ['foto2.jpg', 'suara.mp3'])

  // Ganti audio + pasang video: foto dipertahankan, urutan invariant.
  l = nbLampiranPasangVideo(l, video, 'blob:video')
  assert.deepEqual(jenis(l), ['image', 'video', 'audio'])
  l = nbLampiranGantiGambar(l, [foto], ['blob:foto'])
  assert.deepEqual(jenis(l), ['image', 'video', 'audio'])

  // Hapus foto tidak menyentuh audio; hapus audio lewat indeks gambar ditolak.
  const tanpaFoto = nbLampiranHapusGambar(l, 0)
  assert.deepEqual(jenis(tanpaFoto), ['video', 'audio'])
  assert.equal(nbLampiranHapusGambar(l, 2), l)

  // Switch model avatar -> avatar lain: foto + audio tetap; ke t2v dilepas.
  const avatars = PREMIUM_BETA_MODELS.filter((m) => m.modes.includes('avatar'))
  assert.ok(avatars.length >= 5)
  const lampiranAvatar = { files: [foto, audio], urls: ['blob:foto', 'blob:audio'] }
  for (const m of avatars) {
    const p = nbLampiranPangkasBeta(lampiranAvatar, premiumBetaBillingName(m.id, 'avatar'))
    assert.deepEqual(jenis(p), ['image', 'audio'], m.id)
  }
  const t2v = PREMIUM_BETA_MODELS.find((m) => m.modes.includes('t2v'))!
  assert.deepEqual(nbLampiranPangkasBeta(lampiranAvatar, premiumBetaBillingName(t2v.id, 't2v')).files, [])

  // UI: handler membaca cermin sinkron, bukan closure render.
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(ui, /nbLampiranRef\.current/)
  assert.match(ui, /nbLampiranGantiGambar\(nbLampiranRef\.current/)
  assert.match(ui, /nbLampiranPasangAudio\(nbLampiranRef\.current/)
  assert.match(ui, /pangkasLampiranBeta\(value\)/)
})
