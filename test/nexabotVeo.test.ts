import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nexabotPriceForModel, isBoosterModelName } from '../shared/pricing.ts'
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
