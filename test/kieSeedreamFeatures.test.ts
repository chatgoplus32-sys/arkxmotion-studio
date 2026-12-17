import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  KIE_SEEDREAM_PRO_MODEL,
  buildKieImagePayload,
  decideKieSeedreamRoute,
  kieAspectFromGptAspect,
  kieAspectFromRatio,
} from '../src/lib/kieImage.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('slug Seedream 5.0 Pro persis kontrak Kie + payload image-to-image sah', () => {
  assert.equal(KIE_SEEDREAM_PRO_MODEL, 'seedream/5-pro-image-to-image')
  const payload = buildKieImagePayload({
    model: KIE_SEEDREAM_PRO_MODEL,
    prompt: 'Try on the garment from the second reference image',
    imageUrls: ['https://cdn.example/person.jpg', 'https://cdn.example/garment.jpg'],
    aspectRatio: '9:16',
    quality: 'basic',
  })
  assert.equal(payload.model, 'seedream/5-pro-image-to-image')
  assert.equal(payload.input.aspect_ratio, '9:16')
  assert.equal(payload.input.quality, 'basic')
  assert.equal(payload.input.image_urls.length, 2)
  // Whitelist relay + katalog harga server sudah menerima slug yang sama.
  assert.ok(baca('server/routes/publicEmixKie.ts').includes("'seedream/5-pro-image-to-image'"))
  assert.ok(baca('shared/pricing.ts').includes("'seedream/5-pro-image-to-image': 1500"))
})

test('aspect ARKX Nxbot 1/2/5 terpetakan ke 1:1/16:9/9:16', () => {
  assert.equal(kieAspectFromGptAspect(1), '1:1')
  assert.equal(kieAspectFromGptAspect(2), '16:9')
  assert.equal(kieAspectFromGptAspect(5), '9:16')
})

test('aspect dari rasio gambar memilih enum Kie terdekat', () => {
  assert.equal(kieAspectFromRatio(1), '1:1')
  assert.equal(kieAspectFromRatio(16 / 9), '16:9')
  assert.equal(kieAspectFromRatio(9 / 16), '9:16')
  assert.equal(kieAspectFromRatio(4 / 3), '4:3')
  assert.equal(kieAspectFromRatio(3 / 4), '3:4')
  assert.equal(kieAspectFromRatio(0), '1:1')
  assert.equal(kieAspectFromRatio(Number.NaN), '1:1')
})

test('keputusan jalur: kunci sendiri menang, server butuh token + saldo cukup', () => {
  const siap = { balance: 5000, server_key: { available: true } }
  assert.equal(
    decideKieSeedreamRoute({ wallet: siap, hasOwnKey: true, charge: 1500 }).route,
    'own-key',
  )
  assert.equal(
    decideKieSeedreamRoute({ wallet: siap, hasOwnKey: false, charge: 1500 }).route,
    'server',
  )
  // Admin: token pool tersedia = jalan tanpa potongan walau saldo 0.
  assert.equal(
    decideKieSeedreamRoute({
      wallet: { balance: 0, server_key: { available: true } },
      hasOwnKey: false,
      isAdmin: true,
      charge: 1500,
    }).route,
    'server',
  )
})

test('keputusan jalur: Kie belum siap → fallback ARKX Nxbot (fitur tidak mati)', () => {
  // Token pool belum diisi admin / saldo kosong (server_key tidak tersedia).
  assert.equal(
    decideKieSeedreamRoute({
      wallet: { balance: 0, server_key: { available: false } },
      hasOwnKey: false,
      charge: 1500,
    }).route,
    'fallback-nexabot',
  )
  // Token ada tapi saldo di bawah tarif Rp 1.500.
  const kurang = decideKieSeedreamRoute({
    wallet: { balance: 1000, server_key: { available: true } },
    hasOwnKey: false,
    charge: 1500,
  })
  assert.equal(kurang.route, 'fallback-nexabot')
  assert.ok(kurang.reason.includes('1.500'))
  // Wallet belum terverifikasi (tamu / gagal muat) tanpa kunci sendiri.
  assert.equal(
    decideKieSeedreamRoute({ wallet: null, hasOwnKey: false, charge: 1500 }).route,
    'fallback-nexabot',
  )
  // Tamu dengan API key Kie sendiri tetap bisa jalan di Kie.
  assert.equal(
    decideKieSeedreamRoute({ wallet: null, hasOwnKey: true, charge: 1500 }).route,
    'own-key',
  )
})

test('3 fitur: default Kie Seedream 5.0 Pro, label harga jujur, fallback terpasang', () => {
  const halaman: Array<[string, string]> = [
    ['src/pages/VirtualTryOn.tsx', "useState<TryOnProvider>('kie')"],
    ['src/pages/TravelPhoto.tsx', "useState<'runninghub' | 'nexabot' | 'kie'>('kie')"],
    ['src/pages/Upscaler.tsx', ">('kie')"],
  ]
  for (const [file, defaultKie] of halaman) {
    const source = baca(file)
    assert.ok(source.includes(defaultKie), `${file}: default bukan Kie`)
    assert.ok(source.includes('Seedream 5.0 Pro'), `${file}: label model hilang`)
    assert.ok(source.includes('saldo Kie AI'), `${file}: harga saldo Kie tidak disebut`)
    assert.ok(source.includes('generateKieSeedreamImage'), `${file}: helper bersama tidak dipakai`)
    assert.ok(source.includes('decideKieSeedreamRoute'), `${file}: keputusan fallback tidak dipakai`)
    assert.ok(source.includes('fallback-nexabot'), `${file}: fallback Nexabot tidak ditangani`)
    // ARKX Nxbot tetap tersedia sebagai opsi.
    assert.ok(source.includes('Nano Banana'), `${file}: opsi Nexabot hilang`)
  }
  // Quality: Try-On/Travel basic (1K), Upscaler high (2K).
  assert.ok(baca('src/pages/VirtualTryOn.tsx').includes("quality: 'basic'"))
  assert.ok(baca('src/pages/TravelPhoto.tsx').includes("quality: 'basic'"))
  assert.ok(baca('src/pages/Upscaler.tsx').includes("quality: 'high'"))
})
