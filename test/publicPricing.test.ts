// ─── Test kontrak /api/public/pricing (Express, jalur produksi) ────────────
// Endpoint ini dibaca halaman landing tanpa login, jadi bentuk responsnya
// adalah kontrak: kalau `packages`/`package` hilang atau harga jadi 0,
// halaman publik ikut salah. Dulu test ini menguji versi Vercel
// (api/public/pricing.ts); stack itu sudah dihapus, yang diuji sekarang
// router Express yang benar-benar melayani produksi, dengan DB test
// terpisah (app_settings kosong = harga default kode).
import './helpers/tempDb.js'
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {
  CREATEPULSE_DEFAULT_PRICE,
  CREATEPULSE_MIN_TOPUP,
  NEXABOT_MIN_TOPUP,
  NEXABOT_PACKAGES,
  NEXABOT_UNLIMITED_SLUG,
  SEAVI_MIN_TOPUP,
  SEAVI_PACKAGES,
  SEAVI_TOKEN_PRICE,
  getSeaviCharge,
  parseNexabotPricing,
} from '../shared/pricing.js'

const publicPricingRoutes = (await import('../server/routes/publicPricing.js')).default

const app = express()
app.use('/api/public/pricing', publicPricingRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
after(() => server.close())

async function ambil() {
  const res = await fetch(`${base}/api/public/pricing`)
  return { status: res.status, headers: res.headers, body: await res.json() as any }
}

test('GET tanpa login → 200 dengan harga default (bukan error)', async () => {
  const { status, body } = await ambil()
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.currency, 'IDR')
  assert.ok(!Number.isNaN(Date.parse(body.updated_at)), 'updated_at harus ISO date')
})

test('respons NexaBot: harga per generate, min topup, varian utama & semua varian', async () => {
  const { body } = await ambil()
  const nexabot = body.providers.nexabot

  assert.equal(nexabot.name, 'ARKX Nxbot')
  assert.equal(nexabot.price_per_generate, 150)
  assert.equal(nexabot.min_topup, NEXABOT_MIN_TOPUP)

  // `package` (varian utama) tetap ada untuk klien lama.
  assert.equal(nexabot.package.slug, NEXABOT_UNLIMITED_SLUG)
  assert.equal(nexabot.package.price, NEXABOT_PACKAGES[0].defaultPrice)
  assert.equal(nexabot.package.days, NEXABOT_PACKAGES[0].days)

  // `packages` = semua varian, bentuknya sama dengan hasil parsing shared.
  assert.deepEqual(
    nexabot.packages,
    parseNexabotPricing({}).packages.filter((pkg: any) => pkg.slug !== 'unlimited_seedance_daily'),
  )
  for (const pkg of nexabot.packages) {
    assert.equal(typeof pkg.slug, 'string')
    assert.ok(pkg.slug.length > 0)
    assert.equal(typeof pkg.label, 'string')
    assert.ok(Number.isInteger(pkg.price) && pkg.price > 0, `${pkg.slug} harga harus integer > 0`)
    assert.ok(Number.isInteger(pkg.days) && pkg.days > 0, `${pkg.slug} durasi harus integer > 0`)
  }
})

test('respons CreatePulse: rentang harga & tarif model ikut terkirim', async () => {
  const { body } = await ambil()
  const createpulse = body.providers.createpulse

  assert.equal(createpulse.name, 'CreatePulse')
  assert.equal(createpulse.min_topup, CREATEPULSE_MIN_TOPUP)
  assert.equal(createpulse.default_price, CREATEPULSE_DEFAULT_PRICE)
  assert.ok(createpulse.price_range.min <= createpulse.price_range.max)
  assert.ok(Object.keys(createpulse.models).length > 0)
})

test('respons Seavi: harga per token, min topup, paket & bobot model', async () => {
  const { body } = await ambil()
  const seavi = body.providers.seavi

  assert.equal(seavi.name, 'ARKX SV labs')
  assert.equal(seavi.price_per_token, SEAVI_TOKEN_PRICE)
  assert.equal(seavi.min_topup, SEAVI_MIN_TOPUP)
  assert.deepEqual(seavi.packages, SEAVI_PACKAGES)
  // 1 token = Rp 1.700: paket harus konsisten (3400=2, 8500=5).
  for (const pkg of seavi.packages) {
    assert.ok(Number.isInteger(pkg.tokens) && pkg.tokens > 0, `${pkg.slug} token harus integer > 0`)
    assert.equal(pkg.price, pkg.tokens * SEAVI_TOKEN_PRICE)
  }
  // `models` hanya berisi bobot yang BERBEDA dari default_charge; konsumen
  // wajib memakai default_charge untuk model lain.
  assert.equal(typeof seavi.models, 'object')
  for (const [id, bobot] of Object.entries(seavi.models)) {
    assert.equal(bobot, getSeaviCharge(id), `${id} bobot publik harus sama dengan tarif server`)
    assert.ok((bobot as number) > seavi.default_charge, `${id} cukup didaftar kalau di atas default`)
  }
})

test('header cache terisi (harga publik boleh di-cache singkat)', async () => {
  const { headers } = await ambil()
  assert.match(headers.get('cache-control') || '', /public/)
  assert.match(headers.get('cache-control') || '', /s-maxage=\d+/)
})

test('POST → 404 (endpoint read-only, hanya GET)', async () => {
  const res = await fetch(`${base}/api/public/pricing`, { method: 'POST' })
  assert.equal(res.status, 404)
})
