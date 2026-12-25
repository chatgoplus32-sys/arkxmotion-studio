// ─── ARKXVids 2.0 Premium: UI setara Premium Generator ─────────────────────
// Satu model, 5 mode (t2v/i2v/r2v/extend/img), chip 8 rasio urutan upstream,
// slider durasi 4–30 (default 10), prompt maks 12.000, pool lampiran
// ATTACH 20/25/21/20, biaya flat 0,5 Premium Credit (Rp500). Yang dikunci:
// aturan murni di src/lib/arkxvids.ts, katalog + opsi durasi + batas rasio,
// aturan media, dan segel sumber panel (mode/pool/slider/tombol) supaya
// regresi diam-diam (extend tanpa upload, r2v 1 video, label "Resolusi")
// tidak kembali.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ARKXVIDS_CREDIT_COST,
  ARKXVIDS_DURATION,
  ARKXVIDS_MODES,
  ARKXVIDS_PRICE_RP,
  ARKXVIDS_PROMPT_MAX,
  ARKXVIDS_RATIOS,
  arkxvidsIsModelValue,
  arkxvidsJalurAwal,
  arkxvidsModeMeta,
  arkxvidsMaxDurationSec,
  arkxvidsModeOfApiModel,
  arkxvidsPayloadError,
  arkxvidsValidate,
  arkxvidsVideoTargetMb,
} from '../src/lib/arkxvids.ts'
import { NB_MEDIA_RULES, nbValidateMedia } from '../src/lib/nexabotMediaRules.ts'
import { MODEL_RATIO_RESTRICTIONS, PROVIDER_MODELS, QUALITY_OPTIONS } from '../src/pages/image-to-video/constants.ts'
import { NEXABOT_MODEL_PRICES, premiumUnitsForModel } from '../shared/pricing.ts'

const img = (name = 'a.jpg', size = 1000) => ({ type: 'image/jpeg', name, size })
const vid = (name = 'a.mp4', size = 1000) => ({ type: 'video/mp4', name, size })
const imgs = (n: number) => Array.from({ length: n }, (_, i) => img(`g${i}.jpg`))
const vids = (n: number) => Array.from({ length: n }, (_, i) => vid(`v${i}.mp4`))

test('mode ARKXVids: 5 mode, label upstream, ATTACH per mode', () => {
  assert.deepEqual(ARKXVIDS_MODES.map((m) => m.mode), ['t2v', 'i2v', 'r2v', 'extend', 'img'])
  assert.deepEqual(
    ARKXVIDS_MODES.map((m) => m.label),
    ['Text to Video', 'Image to Video', 'Video Reference to Video', 'Extend Video', 'Generate Image'],
  )
  assert.equal(arkxvidsModeMeta('i2v').attachMax, 20)
  assert.equal(arkxvidsModeMeta('r2v').attachMax, 25)
  assert.equal(arkxvidsModeMeta('extend').attachMax, 21)
  assert.equal(arkxvidsModeMeta('img').attachMax, 10)
  assert.equal(arkxvidsModeOfApiModel('nexavids_extend'), 'extend')
  assert.equal(arkxvidsModeOfApiModel('happywan_t2v'), null)
})

test('rasio 8 chip urutan upstream, durasi 4–30 default 10, prompt 12.000, biaya flat', () => {
  assert.deepEqual([...ARKXVIDS_RATIOS], ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'])
  assert.deepEqual({ ...ARKXVIDS_DURATION }, { min: 4, max: 30, default: 10 })
  assert.equal(ARKXVIDS_PROMPT_MAX, 12_000)
  assert.equal(ARKXVIDS_CREDIT_COST, 0.5)
  assert.equal(ARKXVIDS_PRICE_RP, 500)
})

test('batas durasi nexavids: semua mode maks 30 dtk — audit ulang 25 Des 2026 membatalkan cap i2v 20s', () => {
  // Bukti live API langsung (key server sama, tanpa relay): t2v 30 dtk ->
  // 30,0s; i2v 1 gambar, 3 gambar, dan sheet storyboard+prompt pengguna ->
  // semuanya 30,0s. Job relay yang menghasilkan 20,0s berbeda karena crop
  // server di relay — crop itu sudah dicabut untuk nexavids.
  assert.equal(arkxvidsMaxDurationSec('i2v'), 30)
  assert.equal(arkxvidsMaxDurationSec('t2v'), 30)
  assert.equal(arkxvidsValidate('i2v', 'halo', imgs(1), [], 30), null)
  assert.match(String(arkxvidsValidate('i2v', 'halo', imgs(1), [], 31)), /maksimal 30 detik/)
  assert.equal(arkxvidsValidate('t2v', 'halo', [], [], 30), null)
  const halaman = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes('arkxvidsMaxDurationSec(nvModeUi)'))
  assert.ok(halaman.includes('max={nvMaxDurasi}'))
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(!route.includes('di-clamp ke 20s'), 'clamp i2v 20s sudah dicabut')
  // Rasio: frame i2v/img di-crop ke rasio perintah di relay (laporan
  // member hasil mengikuti rasio sumber), hasil dinormalisasi saat simpan.
  assert.ok(route.includes("mode === 'i2v' || mode === 'img'"), 'nexavids harus meng-crop frame i2v/img ke rasio')
  assert.ok(route.includes('normalisasiHasilKeRasio'), 'hasil harus dinormalisasi ke rasio perintah saat disimpan')
  assert.ok(route.includes('cobaCadanganSaatStatus: [402, 429, 503]'), 'akun pool lain harus dicoba saat kredit akun pertama habis/kedaluwarsa')
})

test('validasi lokal per mode: media wajib/jumlah/ukuran sebelum potong saldo', () => {
  assert.equal(arkxvidsValidate('t2v', 'halo', [], []), null)
  assert.match(String(arkxvidsValidate('t2v', 'halo', imgs(1), [])), /tidak memakai gambar/)
  assert.match(String(arkxvidsValidate('t2v', '', [], [])), /prompt/i)
  assert.match(String(arkxvidsValidate('t2v', 'x'.repeat(12_001), [], [])), /12\.000/)
  assert.equal(arkxvidsValidate('t2v', 'x'.repeat(12_000), [], []), null)

  assert.match(String(arkxvidsValidate('i2v', 'halo', [], [])), /minimal 1 gambar/)
  assert.equal(arkxvidsValidate('i2v', 'halo', imgs(20), []), null)
  assert.match(String(arkxvidsValidate('i2v', 'halo', imgs(21), [])), /Maksimal 20 gambar/)
  assert.match(String(arkxvidsValidate('i2v', 'halo', imgs(1), vids(1))), /tidak memakai video/)

  assert.match(String(arkxvidsValidate('r2v', 'halo', imgs(2), [])), /minimal 1 video/)
  assert.equal(arkxvidsValidate('r2v', 'halo', imgs(20), vids(5)), null)
  assert.match(String(arkxvidsValidate('r2v', 'halo', [], vids(6))), /Maksimal 5 video/)

  // Extend dari keadaan bersih: tanpa video = alasan jelas, 1 video + 20 gambar sah.
  assert.match(String(arkxvidsValidate('extend', 'lanjutkan', [], [])), /1 video sumber/)
  assert.equal(arkxvidsValidate('extend', 'lanjutkan', imgs(20), vids(1)), null)
  assert.match(String(arkxvidsValidate('extend', 'lanjutkan', [], vids(2))), /tepat 1 video/)

  assert.equal(arkxvidsValidate('img', 'gambar', [], []), null)
  // Live options max_images_by_mode.img=10 (mode video 20).
  assert.equal(arkxvidsValidate('img', 'gambar', imgs(10), []), null)
  assert.match(String(arkxvidsValidate('img', 'gambar', imgs(11), [])), /Maksimal 10 gambar/)
  assert.match(String(arkxvidsValidate('img', 'gambar', [], vids(1))), /tidak memakai video/)

  assert.match(String(arkxvidsValidate('i2v', 'halo', [img('besar.jpg', 26 * 1024 * 1024)], [])), /terlalu besar/)
  assert.match(String(arkxvidsValidate('extend', 'halo', [], [vid('besar.mp4', 121 * 1024 * 1024)])), /terlalu besar/)
})

test('aturan media bersama sepakat dengan mode ARKXVids', () => {
  assert.deepEqual(NB_MEDIA_RULES.nexavids_extend, { minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 1 })
  assert.deepEqual(NB_MEDIA_RULES.nexavids_r2v, { minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 5 })
  assert.deepEqual(NB_MEDIA_RULES.nexavids_img, { minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 0 })
  assert.equal(nbValidateMedia('nexavids_extend', 20, 1), null)
  assert.ok(nbValidateMedia('nexavids_extend', 0, 2))
  assert.equal(nbValidateMedia('nexavids_r2v', 20, 5), null)
})

test('guard payload + target kompresi video jujur di bawah limit JSON relay', () => {
  assert.equal(arkxvidsPayloadError(['data:image/jpeg;base64,AAAA']), null)
  assert.match(String(arkxvidsPayloadError(['x'.repeat(28_000_001)])), /terlalu besar/)
  assert.equal(arkxvidsVideoTargetMb(1), 12)
  assert.equal(arkxvidsVideoTargetMb(2), 10)
  assert.equal(arkxvidsVideoTargetMb(5), 4)
})

test('katalog: 5 entri mode ARKXVids, harga 0,5/Rp500, durasi slider 4–30', () => {
  const katalog = PROVIDER_MODELS.nexabot
  for (const meta of ARKXVIDS_MODES) {
    const entri = katalog.find((m) => m.apiModel === meta.apiModel)
    assert.ok(entri, `katalog harus memuat ${meta.apiModel}`)
    assert.equal(entri.value, meta.modelValue)
    assert.equal(entri.cr, 0.5, meta.apiModel)
    assert.equal(NEXABOT_MODEL_PRICES[meta.apiModel], 500, meta.apiModel)
    assert.equal(premiumUnitsForModel(meta.apiModel), 2, meta.apiModel)
    assert.deepEqual(MODEL_RATIO_RESTRICTIONS[meta.apiModel], [...ARKXVIDS_RATIOS], meta.apiModel)
    const kualitas = QUALITY_OPTIONS.nexabot[entri.value]
    assert.ok(kualitas?.length, `opsi durasi ${entri.value}`)
    assert.ok(kualitas.every((q) => q.cr === 0.5), meta.apiModel)
    if (meta.mode !== 'img') {
      assert.deepEqual(
        kualitas.map((q) => q.duration).sort((a, b) => a - b),
        Array.from({ length: 27 }, (_, i) => 4 + i),
        `${meta.apiModel} harus menawarkan semua durasi 4–30`,
      )
      assert.equal(kualitas[0].duration, 10, 'default durasi 10 detik')
    }
  }
})

test('segel sumber panel video: satu kartu, pemilih mode, pool ATTACH, slider, tombol biaya', () => {
  const page = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  for (const frag of [
    'ARKXVids 2.0 Premium',
    '5 mode · 0,5 Premium Credit (Rp500)/generate',
    'ATTACH {refFiles.length}/{nvMeta.attachMax}',
    '@Video${nomor}',
    '@Image${nomor}',
    'aria-label="Durasi video dalam detik"',
    '✦ Generate | 0,5 Premium Credit (Rp500)',
    'ARKXVIDS_PROMPT_PLACEHOLDER',
    'handleArkxvidsAttach',
    'handleArkxvidsMode',
    // Media disiapkan sebelum charge: prep muncul sebelum chargeNexabotWallet
    // di cabang nexabot (urutan indeks membuktikannya).
  ]) {
    assert.ok(page.includes(frag), `panel ARKXVids kehilangan: ${frag}`)
  }
  const idxPrep = page.indexOf('nvMediaSiap = {')
  const idxCharge = page.indexOf('const charge = await chargeNexabotWallet(authToken, modelTagih)')
  assert.ok(idxPrep > 0 && idxCharge > idxPrep, 'media ARKXVids harus disiapkan sebelum saldo dipotong')
  // Label "Resolusi" menyesatkan tidak lagi untuk ARKXVids: pengaturan
  // tambahan disembunyikan saat model ini aktif.
  assert.ok(page.includes('showAdvanced && !isNbNexavids'), 'panel tambahan harus disembunyikan untuk ARKXVids')
})

test('segel sumber Edit Image: referensi 10, 8 rasio, counter, fallback biaya 0,5', () => {
  const page = readFileSync(new URL('../src/pages/EditImage.tsx', import.meta.url), 'utf8')
  assert.ok(page.includes('const refMax = 10'))
  assert.ok(page.includes('ARKXVIDS_RATIOS.map'))
  assert.ok(page.includes('creditCost = submitted.creditCost ?? 0.5'))
  assert.ok(!page.includes('creditCost ?? 0.4'), 'fallback biaya basi 0,4 tidak boleh kembali')
})

test('teks basi 0,4/Rp400 ARKXVids tidak ada lagi di jalur submit', () => {
  for (const rel of ['../src/lib/nexabot.ts', '../server/routes/nexabot.ts', '../src/pages/image-to-video/constants.ts']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.ok(!/0,4 Premium Credit|Rp400\/generate/.test(src), `${rel} masih menyebut harga basi`)
  }
})

test('jalur terpisah: default Biasa, Premium hanya via kartu/deep-link sah', () => {
  assert.equal(arkxvidsJalurAwal(''), 'biasa')
  assert.equal(arkxvidsJalurAwal('?foo=bar'), 'biasa')
  assert.equal(arkxvidsJalurAwal('?jalur=biasa'), 'biasa')
  assert.equal(arkxvidsJalurAwal('?jalur=premium'), 'premium')
  assert.equal(arkxvidsJalurAwal('?model=arkxvids'), 'premium')
  assert.equal(arkxvidsIsModelValue('nb:nvx_extend'), true)
  assert.equal(arkxvidsIsModelValue('nb:t2v'), false)
  assert.equal(arkxvidsIsModelValue(''), false)
  // Label mode bahasa Indonesia untuk kartu besar member pemula.
  assert.deepEqual(
    ARKXVIDS_MODES.map((m) => m.labelId),
    ['Video dari Teks', 'Gambar Jadi Video', 'Video Referensi', 'Lanjutkan Video', 'Buat Gambar'],
  )
})

test('segel sumber dua jalur: kartu Biasa/Premium, picker biasa tanpa ARKXVids, panel premium terpisah', () => {
  const page = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  for (const frag of [
    // Langkah pertama: dua kartu jalur besar yang jelas.
    '1 · Mau pakai jalur yang mana?',
    'Model Video Biasa',
    'Pilihan umum',
    'Paket Premium',
    'PAKET PREMIUM',
    '0,5–2 Premium Credit per generate',
    'bukan Paket Unlimited',
    'Sedang dipakai',
    'pilihJalur',
    'arkxvidsJalurAwal',
    // Alur biasa tetap utuh.
    '2 · Pilih Layanan Video',
    '4 · Pilih Model, Tulis Prompt & Buat Video',
    '<ModelPicker',
    'Buat Video',
    // Panel premium bernomor 1–6 (model → mode → ukuran → lampiran →
    // prompt → ringkasan) + jalan kembali.
    '◆ 1 · Pilih Model Premium',
    '◆ 2 · Pilih mau buat apa',
    '◆ 3 · Atur ukuran',
    '◆ 4 · Lampirkan gambar/video',
    "'◆ 5 · Tulis prompt'",
    '◆ 6 · Periksa ringkasan',
    '← Ganti jalur / kembali ke Model Biasa',
    'Kamu memakai:',
    'Top up Premium Credit / saldo',
    'tidak gratis oleh Paket Unlimited',
  ]) {
    assert.ok(page.includes(frag), `UI dua jalur kehilangan: ${frag}`)
  }
  // Picker jalur biasa mengeluarkan ARKXVids seluruhnya (tidak ada duplikat).
  assert.ok(
    page.includes("models.filter((m) => !String(m.apiModel || '').startsWith('nexavids_'))"),
    'picker jalur biasa harus menyaring keluar entri nexavids_*',
  )
  assert.ok(!page.includes("'nb:nvx_t2v'))"), 'kartu ARKXVids lama di picker biasa tidak boleh kembali')
  // Kontrol jalur biasa (provider + picker) hanya tampil di jalur biasa.
  assert.ok(page.includes('{!isPremiumJalur && ('), 'kontrol jalur biasa harus disembunyikan di jalur Premium')
  assert.ok(page.includes('{isPremiumJalur && ('), 'panel Premium hanya tampil di jalur Premium')
  // Mode dipilih lewat kartu besar berlabel Indonesia, bukan dropdown campur.
  assert.ok(page.includes('{m.labelId}'), 'kartu mode harus berlabel Indonesia')
  assert.ok(!page.includes('options={ARKXVIDS_MODES.map'), 'dropdown mode lama tidak boleh kembali')
  // Pindah jalur mengingat pilihan terakhir + prompt tidak dihapus.
  assert.ok(page.includes('biasaTerakhirRef'), 'pilihan jalur biasa terakhir harus diingat')
  assert.ok(page.includes('nvRatioTerakhirRef'), 'rasio premium terakhir harus diingat')
})
