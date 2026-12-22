// ─── Test harga provider lewat jalur Express + SQLite ───────────────────────
// Yang diuji: kunci app_settings, validasi saat admin menyimpan, dan apakah
// jalur potong saldo/token (providerUnitCharge) serta endpoint publik benar
// benar memakai harga yang disimpan admin — bukan default kode.
//
// DB dipisah lewat ARKXMOTION_DB_PATH supaya data dev tidak tersentuh; file
// test-*.db ada di dalam folder data/ yang sudah gitignored.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs, { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CREATEPULSE_DEFAULT_PRICE,
  CREATEPULSE_MODEL_PRICES,
  POSBOT_DEFAULT_CHARGE,
  POSBOT_MODEL_PRICES,
  RUNNINGHUB_CHARGE,
  SEAVI_DEFAULT_CHARGE,
  SEAVI_MODEL_TOKENS,
  getPosbotCharge,
  getSeaviCharge,
  getKieCharge,
  KIE_MODEL_PRICES,
} from '../shared/pricing.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-provider-pricing.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-provider-pricing'
process.env.JWT_SECRET = JWT_SECRET

// Import dinamis: db.ts membaca ARKXMOTION_DB_PATH saat modul dimuat.
const db = (await import('../server/db.js')).default as any
const {
  PROVIDER_IDS,
  getAllProviderPricing,
  getProviderPricing,
  providerUnitCharge,
  resetProviderPricing,
  setProviderPricing,
} = await import('../server/lib/providerPricing.js')
const { buildPublicPricing } = await import('../server/routes/publicPricing.js')
const adminRoutes = (await import('../server/routes/admin.js')).default
const express = (await import('express')).default
const jwt = (await import('jsonwebtoken')).default

const adminToken = jwt.sign({ id: 2, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const userToken = jwt.sign({ id: 1, email: 'user@test.local', role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/admin', adminRoutes)

let server: any
let base = ''

const startServer = async () => {
  server = app.listen(0)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as any).port}`
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

const SEAVI_MODEL = Object.keys(SEAVI_MODEL_TOKENS)[0]
const SEAVI_MAHAL = SEAVI_MODEL_TOKENS[SEAVI_MODEL]
const POSBOT_MODEL = Object.keys(POSBOT_MODEL_PRICES)[0]
const POSBOT_HARGA = POSBOT_MODEL_PRICES[POSBOT_MODEL]
const CP_MODEL = Object.keys(CREATEPULSE_MODEL_PRICES)[0]
const CP_HARGA = CREATEPULSE_MODEL_PRICES[CP_MODEL]

function settingsRows(): { key: string; value: string }[] {
  return db
    .prepare("SELECT key, value FROM app_settings WHERE key LIKE 'provider%' ORDER BY key")
    .all() as { key: string; value: string }[]
}

beforeEach(() => {
  // Mulai tiap test dari default supaya urutannya tidak saling memengaruhi.
  for (const p of PROVIDER_IDS) resetProviderPricing(p)
})

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('DB kosong → semua provider jatuh ke katalog kode', () => {
  assert.equal(providerUnitCharge('seavi', SEAVI_MODEL), SEAVI_MAHAL)
  assert.equal(providerUnitCharge('seavi', 'model-tanpa-harga'), SEAVI_DEFAULT_CHARGE)
  assert.equal(providerUnitCharge('posbot', POSBOT_MODEL), POSBOT_HARGA)
  assert.equal(providerUnitCharge('posbot', 'model-tanpa-harga'), POSBOT_DEFAULT_CHARGE)
  assert.equal(providerUnitCharge('runninghub'), RUNNINGHUB_CHARGE)
  assert.equal(providerUnitCharge('createpulse', CP_MODEL), CP_HARGA)
  assert.equal(providerUnitCharge('createpulse', 'model-tanpa-harga'), CREATEPULSE_DEFAULT_PRICE)
})

test('override harga model Seavi dipakai jalur charge, termasuk id ber-prefix sv:', () => {
  const harga = SEAVI_MAHAL + 3

  const eff = setProviderPricing('seavi', { models: { [SEAVI_MODEL]: harga } })

  assert.equal(eff.catalog[SEAVI_MODEL], harga)
  assert.equal(eff.models[SEAVI_MODEL], harga)
  assert.equal(providerUnitCharge('seavi', SEAVI_MODEL), harga)
  assert.equal(providerUnitCharge('seavi', `sv:${SEAVI_MODEL}`), harga)
  // Model lain tetap seperti katalog.
  assert.equal(eff.catalog[POSBOT_MODEL], undefined)
})

test('harga default PosBot berlaku untuk model tanpa override, override menang', () => {
  setProviderPricing('posbot', { default: 4242 })
  assert.equal(providerUnitCharge('posbot', 'model-tanpa-harga'), 4242)
  assert.equal(providerUnitCharge('posbot', POSBOT_MODEL), POSBOT_HARGA)

  setProviderPricing('posbot', { models: { [POSBOT_MODEL]: 999 } })
  assert.equal(providerUnitCharge('posbot', POSBOT_MODEL), 999)
  assert.equal(providerUnitCharge('posbot', 'model-tanpa-harga'), 4242)
})

test('RunningHub: harga per model dipakai di charge, override menang', () => {
  const eff = setProviderPricing('runninghub', { models: { 'submit-seedance2': 2999 } })

  assert.equal(eff.kind, 'model')
  assert.equal(eff.catalog['submit-seedance2'], 2999)
  assert.equal(eff.models['submit-seedance2'], 2999)
  assert.equal(providerUnitCharge('runninghub', 'submit-seedance2'), 2999)
  // Model lain tetap seperti katalog kode.
  assert.equal(providerUnitCharge('runninghub', 'motion-control-v3'), RUNNINGHUB_CHARGE)
  assert.equal(providerUnitCharge('runninghub', 'submit-h3-music-avatar'), RUNNINGHUB_CHARGE)
  // Provider lain tidak tersentuh.
  assert.equal(providerUnitCharge('createpulse', CP_MODEL), CP_HARGA)
})

test('Kie: harga per model Seedream 5.0 (Edit Image) di katalog + override admin menang', () => {
  const pro = 'seedream/5-pro-image-to-image'
  const flash = 'seedream/5-flash-image-to-image'
  const lite = 'seedream/5-lite-image-to-image'

  // Default kode: Rp 1.500 untuk ketiganya; katalog admin ikut menampilkan.
  const eff0 = getProviderPricing('kie')
  assert.equal(eff0.catalog[pro], 1500)
  assert.equal(eff0.catalog[flash], 1500)
  assert.equal(eff0.catalog[lite], 1500)
  assert.equal(providerUnitCharge('kie', pro), 1500)
  assert.equal(providerUnitCharge('kie', flash), 1500)
  assert.equal(providerUnitCharge('kie', lite), 1500)

  // Override satu model saja — yang lain tetap default.
  const eff = setProviderPricing('kie', { models: { [flash]: 3000, [lite]: 1000 } })
  assert.equal(eff.catalog[flash], 3000)
  assert.equal(eff.catalog[lite], 1000)
  assert.equal(eff.catalog[pro], 1500)
  assert.equal(providerUnitCharge('kie', flash), 3000)
  assert.equal(providerUnitCharge('kie', lite), 1000)
  assert.equal(providerUnitCharge('kie', pro), 1500)
  // Model Motion Control tidak tersentuh.
  assert.equal(providerUnitCharge('kie', 'kie:kling-2.6-motion'), 1500)
})

test('Kie: setting harga rusak di app_settings → fallback katalog, bukan crash', () => {
  // Tulis mentah (seolah admin/sistem lain merusak JSON): harga negatif dan
  // bukan angka — jalur charge harus jatuh ke default katalog Rp 1.500.
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(
    'provider_pricing',
    JSON.stringify({
      kie: {
        models: {
          'seedream/5-pro-image-to-image': -100,
          'seedream/5-flash-image-to-image': 'bukan-angka',
        },
      },
    }),
  )
  assert.equal(providerUnitCharge('kie', 'seedream/5-pro-image-to-image'), 1500)
  assert.equal(providerUnitCharge('kie', 'seedream/5-flash-image-to-image'), 1500)
  assert.equal(getProviderPricing('kie').catalog['seedream/5-pro-image-to-image'], 1500)
})

test('Kie Motion Control: id upstream garis miring memakai override kunci katalog (Rp1.000 benar-benar dipotong)', () => {
  // Kasus nyata 23 Des 2026: admin set Rp1.000 untuk `kling-2.6-motion`, tapi
  // relay menagih dengan id upstream `kling-2.6/motion-control` sehingga
  // override tidak pernah cocok dan tagihan tetap Rp1.500.
  setProviderPricing('kie', { models: { 'kling-2.6-motion': 1000, 'kling-3.0-motion': 1000 } })
  for (const id of ['kling-2.6/motion-control', 'kie:kling-2.6/motion-control', 'kling-2.6-motion']) {
    assert.equal(providerUnitCharge('kie', id), 1000, `charge ${id}`)
  }
  assert.equal(providerUnitCharge('kie', 'kling-3.0/motion-control'), 1000)
  // getKieCharge (shared) hanya katalog statis — override admin dibaca providerUnitCharge.
  assert.equal(getKieCharge('kling-2.6/motion-control'), KIE_MODEL_PRICES['kling-2.6-motion'])
  // Model lain tidak ikut berubah.
  assert.equal(providerUnitCharge('kie', 'seedream/5-pro-image-to-image'), 1500)
})

test('CreatePulse: override model & default ikut ke endpoint publik', () => {
  setProviderPricing('createpulse', { models: { [CP_MODEL]: 7777 }, default: 2000 })

  const cp = buildPublicPricing().providers.createpulse
  assert.equal(cp.default_price, 2000)
  assert.equal(cp.models[CP_MODEL], 7777)
  assert.ok(cp.price_range.min <= Math.min(...Object.values(cp.models)))
  assert.equal(cp.price_range.max, 7777)
  assert.equal(providerUnitCharge('createpulse', CP_MODEL), 7777)
})

test('Kie Motion Control: override harga ikut ke endpoint publik per model (menu Motion membacanya)', () => {
  // Kasus nyata: admin mengubah harga Motion Control Kie di System Settings,
  // tapi endpoint publik hanya mengirim flat konstanta dan cermin klien
  // tidak punya provider kie — label menu Motion tidak pernah berubah.
  setProviderPricing('kie', { models: { 'kling-3.0-motion': 2500, 'aa2-motion': 2000 } })
  const pub = buildPublicPricing().providers.kie
  assert.equal(pub.models['kling-3.0-motion'], 2500)
  assert.equal(pub.models['aa2-motion'], 2000)
  assert.equal(pub.models['kling-2.6-motion'], 1500)
  assert.equal(pub.default_charge, 1500)
  assert.equal(pub.flat_generate, 1500)
  assert.ok(pub.price_range.max >= 2500)

  // Halaman Motion memakai katalog wallet + overrideFor('kie', ...) untuk
  // label dropdown dan total — kunci segel sumbernya.
  const motion = readFileSync(new URL('../src/pages/Motion.tsx', import.meta.url), 'utf8')
  assert.ok(motion.includes("kieWallet?.models?.[kieSlug]"), 'harga menu Motion harus membaca katalog per model dari wallet')
  assert.ok(motion.includes("overrideFor('kie', kieSlug)"), 'harga menu Motion harus membaca override publik Kie')
  const eff = readFileSync(new URL('../src/lib/effectivePricing.ts', import.meta.url), 'utf8')
  assert.ok(eff.includes("'kie'"), 'cermin harga klien harus mengenal provider kie')
  assert.ok(eff.includes('kie: parseProvider(providers.kie'), 'cermin harga klien harus mem-parse kie dari /api/public/pricing')
  // Label dropdown tiap model Kie memakai harga per model (katalog wallet +
  // override), bukan satu harga default yang sama untuk semua model.
  assert.ok(motion.includes("providerId !== 'kie'"), 'withEffectivePrices harus mengenal provider kie')
  assert.ok(motion.includes('kieWallet?.models'), 'harga model Kie di dropdown harus dari katalog wallet')
  assert.ok(!motion.includes('kiePrice ?? 1500'), 'label Kie tidak boleh memakai satu harga default')
})

test('nilai null menghapus override → kembali ke katalog kode', () => {
  setProviderPricing('seavi', { models: { [SEAVI_MODEL]: 9 }, default: 5 })

  setProviderPricing('seavi', { models: { [SEAVI_MODEL]: null }, default: null })

  const eff = getProviderPricing('seavi')
  assert.equal(eff.catalog[SEAVI_MODEL], SEAVI_MAHAL)
  assert.deepEqual(eff.models, {})
  assert.equal(eff.default, SEAVI_DEFAULT_CHARGE)
})

test('reset membuang semua override provider itu saja', () => {
  setProviderPricing('seavi', { default: 5 })
  setProviderPricing('posbot', { default: 4000 })

  resetProviderPricing('seavi')

  assert.equal(getProviderPricing('seavi').default, SEAVI_DEFAULT_CHARGE)
  assert.equal(getProviderPricing('posbot').default, 4000)
  assert.deepEqual(settingsRows().map((r) => r.key), ['provider_pricing'])
})

test('semua override disimpan di satu kunci app_settings (bukan ribuan baris)', () => {
  setProviderPricing('seavi', { models: { [SEAVI_MODEL]: 4 } })
  setProviderPricing('posbot', { models: { [POSBOT_MODEL]: 1234 } })
  setProviderPricing('runninghub', { models: { 'motion-control-v3': 2100 } })

  const rows = settingsRows()
  assert.equal(rows.length, 1)
  const parsed = JSON.parse(rows[0].value)
  assert.deepEqual(Object.keys(parsed).sort(), ['posbot', 'runninghub', 'seavi'])
})

test('harga di luar batas / bukan angka ditolak dan tidak setengah tersimpan', () => {
  setProviderPricing('seavi', { default: 3 })

  assert.throws(() => setProviderPricing('seavi', { default: 0 }), /Harga default/)
  assert.throws(() => setProviderPricing('seavi', { models: { [SEAVI_MODEL]: 0 } }), /Harga model/)
  assert.throws(() => setProviderPricing('posbot', { default: -5 }), /Harga default/)
  assert.throws(() => setProviderPricing('runninghub', { flat: 'abc' }), /Tarif flat/)
  assert.throws(() => setProviderPricing('createpulse', { models: [] as any }), /models/)

  // Nilai lama tetap utuh, tidak berubah jadi parse-error.
  assert.equal(getProviderPricing('seavi').default, 3)
})

test('provider asing ditolak dengan pesan yang jelas', () => {
  assert.throws(() => setProviderPricing('nexabot' as any, { default: 1 }), /Provider tidak dikenal/)
  assert.throws(() => resetProviderPricing('foo' as any), /Provider tidak dikenal/)
})

test('getAllProviderPricing mencakup semua wallet + bentuk respons admin', () => {
  const all = getAllProviderPricing()
  assert.deepEqual(Object.keys(all).sort(), ['clipper', 'createpulse', 'dirghi', 'kie', 'muse', 'posbot', 'runninghub', 'seavi', 'sml', 'universeai'])
  for (const p of PROVIDER_IDS) {
    const eff = all[p]
    assert.equal(eff.provider, p)
    assert.ok(eff.limits.min >= 1)
    assert.ok(eff.limits.max > eff.limits.min)
  }
  // Bentuk ini yang dikirim `GET /api/admin/provider-pricing`.
  assert.deepEqual(Object.keys(all.seavi).sort(), [
    'catalog', 'default', 'flat', 'kind', 'limits', 'models', 'provider',
  ])
})

test('endpoint publik: RunningHub & Seavi memakai harga efektif', () => {
  setProviderPricing('runninghub', { default: 1750 })
  setProviderPricing('seavi', { models: { [SEAVI_MODEL]: 5 } })

  const body = buildPublicPricing()
  assert.equal(body.providers.runninghub.flat_generate, 1750)
  assert.equal(body.providers.seavi.models[SEAVI_MODEL], 5)
  assert.equal(body.providers.nexabot.price_per_generate, buildPublicPricing().providers.nexabot.price_per_generate)
})

test('fungsi harga lama di shared/pricing tetap sama dengan default lib', () => {
  // Jaring pengaman: kalau katalog kode diubah tapi lib tidak, tes ini gagal.
  assert.equal(providerUnitCharge('seavi', SEAVI_MODEL), getSeaviCharge(SEAVI_MODEL))
  assert.equal(providerUnitCharge('posbot', POSBOT_MODEL), getPosbotCharge(POSBOT_MODEL))
})

// ─── Endpoint admin (Express sungguhan: auth + validasi + bentuk respons) ───

before(startServer)

test('GET /api/admin/provider-pricing menolak non-admin (403)', async () => {
  const res = await fetch(`${base}/api/admin/provider-pricing`, { headers: auth(userToken) })
  assert.equal(res.status, 403)
})

test('GET /api/admin/provider-pricing mengembalikan semua provider', async () => {
  const res = await fetch(`${base}/api/admin/provider-pricing`, { headers: auth(adminToken) })
  assert.equal(res.status, 200)
  const body = await res.json() as any
  assert.equal(body.ok, true)
  assert.deepEqual(Object.keys(body.providers).sort(), ['clipper', 'createpulse', 'dirghi', 'kie', 'muse', 'posbot', 'runninghub', 'seavi', 'sml', 'universeai'])
})

test('PATCH /api/admin/provider-pricing menyimpan & langsung dipakai charge', async () => {
  const res = await fetch(`${base}/api/admin/provider-pricing`, {
    method: 'PATCH',
    headers: { ...auth(adminToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'runninghub', default: 3100 }),
  })
  assert.equal(res.status, 200)
  const body = await res.json() as any
  assert.equal(body.pricing.default, 3100)
  assert.equal(providerUnitCharge('runninghub'), 3100)
  assert.equal(providerUnitCharge('runninghub', 'model-tanpa-harga'), 3100)
  assert.equal(providerUnitCharge('runninghub', 'submit-seedance2'), 2500)
})

test('PATCH dengan provider asing / harga tidak masuk akal → 400 dengan pesan', async () => {
  const asing = await fetch(`${base}/api/admin/provider-pricing`, {
    method: 'PATCH',
    headers: { ...auth(adminToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'nexabot', flat: 1000 }),
  })
  assert.equal(asing.status, 400)
  assert.match((await asing.json() as any).error, /Provider tidak dikenal/)

  const negatif = await fetch(`${base}/api/admin/provider-pricing`, {
    method: 'PATCH',
    headers: { ...auth(adminToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'posbot', default: -1 }),
  })
  assert.equal(negatif.status, 400)
  assert.match((await negatif.json() as any).error, /Harga default/)
  // Tidak tersimpan setengah jalan.
  assert.equal(getProviderPricing('posbot').default, POSBOT_DEFAULT_CHARGE)
})

test('POST /api/admin/provider-pricing/reset mengembalikan harga kode', async () => {
  setProviderPricing('seavi', { default: 7 })

  const res = await fetch(`${base}/api/admin/provider-pricing/reset`, {
    method: 'POST',
    headers: { ...auth(adminToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'seavi' }),
  })
  assert.equal(res.status, 200)
  const body = await res.json() as any
  assert.equal(body.pricing.default, SEAVI_DEFAULT_CHARGE)
  assert.equal(providerUnitCharge('seavi', SEAVI_MODEL), SEAVI_MAHAL)
})
