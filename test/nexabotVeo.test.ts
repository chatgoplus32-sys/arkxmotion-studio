import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nexabotPriceForModel, isBoosterModelName, isNexavidsModelName, NEXAVIDS_PREMIUM_PACKS, NEXAVIDS_PREMIUM_CREDIT_PRICE, findNexavidsPremiumPack } from '../shared/pricing.ts'
import { nexabotFreeForModel } from '../src/lib/nexabotWallet.ts'
import { nbValidateMedia, nbMaxImages } from '../src/lib/nexabotMediaRules.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('harga member Veo 3.1 Rp100/generate', () => {
  assert.equal(nexabotPriceForModel('veo_t2v', 150), 100)
  assert.equal(nexabotPriceForModel('veo_i2v', 150), 100)
  assert.equal(nexabotPriceForModel('t2v', 150), 150)
})

test('aturan media Veo: t2v tanpa gambar, i2v 1-3 gambar', () => {
  assert.equal(nbMaxImages('veo_i2v'), 3)
  assert.equal(nbValidateMedia('veo_t2v', 0, 0), null)
  assert.ok(nbValidateMedia('veo_t2v', 1, 0))
  assert.equal(nbValidateMedia('veo_i2v', 2, 0), null)
  assert.ok(nbValidateMedia('veo_i2v', 0, 0))
  assert.ok(nbValidateMedia('veo_i2v', 4, 0))
})

test('relay Veo terpasang: submit/job/download/save ke /api/v1/veo', () => {
  const server = baca('server/routes/nexabot.ts')
  for (const frag of ["router.post('/veo'", "router.get('/veo/job/:id'", "router.get('/veo/download/:id'", "router.post('/veo/save/:id'", '/api/v1/veo/jobs/']) {
    assert.ok(server.includes(frag), frag)
  }
  const katalog = baca('src/pages/image-to-video/constants.ts')
  // Veo 3.1 Nxbot sengaja dicabut dari picker (commit 0e13a49); relay tetap ada.
  assert.ok(!katalog.includes("'nb:veo_t2v'") && !katalog.includes("'nb:veo_i2v'"))
})

test('harga member NexaVids 2.0 Rp500/generate (0,5 Premium Credit pass-through)', () => {
  assert.equal(NEXAVIDS_PREMIUM_CREDIT_PRICE, 500)
  for (const m of ['nexavids_t2v', 'nexavids_i2v', 'nexavids_r2v', 'nexavids_extend', 'nexavids_img']) {
    assert.equal(nexabotPriceForModel(m, 150), 500, m)
    assert.ok(isNexavidsModelName(m), m)
  }
  assert.equal(isNexavidsModelName('t2v'), false)
  // Paket topup: kelipatan Rp2.000, 1 kredit = Rp1.000 = 2 generate.
  for (const p of NEXAVIDS_PREMIUM_PACKS) {
    assert.equal(p.price, p.credits * 1000, p.slug)
    assert.ok(p.price >= 2000 && p.price % 2000 === 0, p.slug)
  }
  assert.equal(findNexavidsPremiumPack('nexavids_24')?.credits, 24)
  assert.equal(findNexavidsPremiumPack('bukan-paket'), null)
})

test('aturan media NexaVids: i2v 1-20 gambar, r2v 1-5 video, extend tepat 1 video', () => {
  assert.equal(nbMaxImages('nexavids_i2v'), 20)
  assert.equal(nbValidateMedia('nexavids_t2v', 0, 0), null)
  assert.equal(nbValidateMedia('nexavids_i2v', 20, 0), null)
  assert.ok(nbValidateMedia('nexavids_i2v', 0, 0))
  assert.ok(nbValidateMedia('nexavids_i2v', 21, 0))
  assert.equal(nbValidateMedia('nexavids_r2v', 2, 5), null)
  assert.ok(nbValidateMedia('nexavids_r2v', 0, 0))
  assert.ok(nbValidateMedia('nexavids_r2v', 0, 6))
  assert.equal(nbValidateMedia('nexavids_extend', 0, 1), null)
  assert.ok(nbValidateMedia('nexavids_extend', 0, 2))
  assert.equal(nbValidateMedia('nexavids_img', 0, 0), null)
})

test('relay NexaVids terpasang: submit/job/download/save ke /api/premium (model nexavids)', () => {
  const server = baca('server/routes/nexabot.ts')
  for (const frag of ["router.post('/nexavids'", "router.get('/nexavids/job/:id'", "router.get('/nexavids/download/:id'", "router.post('/nexavids/save/:id'", '/api/premium/generate', '/api/premium/jobs/']) {
    assert.ok(server.includes(frag), frag)
  }
  const katalog = baca('src/pages/image-to-video/constants.ts')
  for (const frag of ["'nb:nvx_t2v'", "'nb:nvx_i2v'", "'nb:nvx_r2v'", "'nb:nvx_extend'"]) {
    assert.ok(katalog.includes(frag), frag)
  }
  const editImage = baca('src/pages/EditImage.tsx')
  assert.ok(editImage.includes("'nb:nexavids_img'"), 'mode img NexaVids harus ada di Edit Image')
})

test('paket Unlimited/Booster TIDAK membebaskan NexaVids 2.0 (Premium Credit khusus)', () => {
  const wallet: any = { unlimited: { active: true }, booster_unlimited: { active: true } }
  assert.equal(nexabotFreeForModel(wallet, 'nexavids_t2v'), false)
  assert.equal(nexabotFreeForModel(wallet, 'nexavids_i2v'), false)
  assert.equal(nexabotFreeForModel(wallet, 'nexavids_img'), false)
  assert.equal(isBoosterModelName('nexavids_t2v'), false)
})

test('paket Unlimited reguler membebaskan Veo 3.1 (gratis, tanpa potong saldo)', () => {
  // Veo bukan model Booster: /deduct mencari paket semua-mode, jadi pemegang
  // Unlimited reguler generate Veo gratis; Booster saja tidak cukup.
  assert.equal(isBoosterModelName('veo_t2v'), false)
  assert.equal(isBoosterModelName('veo_i2v'), false)
  const wallet: any = { unlimited: { active: true }, booster_unlimited: { active: false } }
  assert.equal(nexabotFreeForModel(wallet, 'veo_t2v'), true)
  assert.equal(nexabotFreeForModel(wallet, 'veo_i2v'), true)
  const boosterSaja: any = { unlimited: { active: false }, booster_unlimited: { active: true } }
  assert.equal(nexabotFreeForModel(boosterSaja, 'veo_t2v'), false)
})
