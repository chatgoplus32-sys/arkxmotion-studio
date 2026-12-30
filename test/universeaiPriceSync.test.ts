// ─── Test sinkronisasi harga otomatis ARKX Studio ───────────────────────────
// Fixture = snapshot probe docs API publik 30 Des 2026 (GET /models butuh
// API key; bentuk disusun dari docs resmi). Fetch di-stub, DB test terpisah.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import { UNIVERSEAI_MODEL_PRICES, universeAiComboKey } from '../shared/universeaiSpec.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-universeai-price-sync.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-universeai-price-sync-secret'
process.env.JWT_SECRET = JWT_SECRET
delete process.env.UNIVERSEAI_PRICE_SYNC_MODE

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'universeai-models-probe.json'), 'utf8'))

const db = (await import('../server/db.js')).default as any
const sync = await import('../server/lib/universeaiPriceSync.js')
const { providerUnitCharge, getProviderPricing, setProviderPricing } = await import('../server/lib/providerPricing.js')
const universeAiWalletRoutes = (await import('../server/routes/universeaiWallet.js')).default
const { validateUniverseAiPayload } = await import('../server/routes/publicUniverseAi.js')

const app = express()
app.use(express.json())
app.use('/api/universeai-wallet', universeAiWalletRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
const token = jwt.sign({ id: 1, email: 'sync@test.local', role: 'user' }, JWT_SECRET)

before(async () => {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (1, 'sync@test.local', 'x', 'Sync Test', 'user', 1)").run()
  db.prepare('INSERT INTO universeai_balance (user_id, balance) VALUES (1, 1000000)').run()
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  server?.close()
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

const stubFetch = (payload: unknown) => async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })

function fixtureDenganHarga(modelId: string, mode: string | null, duration: string, resolution: string, price: number) {
  const copy = JSON.parse(JSON.stringify(fixture))
  const model = copy.data.find((m: any) => m.id === modelId)
  const row = model.prices.find((p: any) => p.mode === mode && p.duration === duration && p.resolution === resolution)
  assert.ok(row, `${modelId} ${mode} ${duration} ${resolution}`)
  row.price_rupiah = price
  return copy
}

test('parser + pemetaan fixture probe: cakupan tinggi, model baru dikenal, per-detik terderivasi', () => {
  const { models } = sync.parseUniverseAiModels(fixture)
  assert.equal(models.length, 50)
  const mapped = sync.mapUniverseAiPrices(models)
  assert.ok(mapped.coverage >= 0.8, `coverage ${mapped.coverage}`)
  assert.deepEqual(mapped.unknownModels, [])
  // Model baru 30 Des terpetakan persis harga API.
  assert.equal(mapped.prices['seedance26_official|image-to-video|15|720p'], 18450)
  assert.equal(mapped.prices['seedance26_oflash|video-to-video|30|720p'], 32850)
  assert.equal(mapped.prices['wan_30_s2|video-to-video|15 detik|720p'], 13500)
  assert.equal(mapped.prices['muse_2|text-to-video|30|720p'], 1800)
  assert.equal(mapped.prices['nonax_motion_30s|image-to-video|Ikut video (maks 20 detik)|1080p'], 5400)
  assert.equal(mapped.prices['lipsync_v2|lipsync|Ikut audio (maks 30 detik)|1080p'], 5400)
  // HappyWAN per detik: combo biasa dan detik tertagih mode edit.
  assert.equal(mapped.prices['happywan|text-to-video|10|720p'], 8550 + 1440 * 8)
  assert.equal(mapped.prices['happywan|video-to-video|90|1080p'], 11250 + 2880 * 88)
  assert.equal(mapped.prices['wan4v_prime|image-to-video|4|480p'], 8100 + 1350 * 2)
  // Musik/gambar mode null upstream terpetakan ke mode spec.
  assert.equal(mapped.prices['suno_v6|music||'], 900)
  assert.equal(mapped.prices['hq_nano_banana_3|image||1K'], 585)
  // Alias id Kling MC upstream -> spec lama.
  assert.equal(mapped.prices['kmc_26_std|image-to-video|Ikut video (maks 30 detik)|720p'], 3600)
})

test('parser menerima bentuk per_second berkey produksi (rates + first_2s_rupiah)', () => {
  const { models } = sync.parseUniverseAiModels({
    data: [{
      id: 'happywan', name: 'HappyWAN 4.0', kind: 'video', status: 'ready', prices: [],
      per_second: { min_seconds: 2, edit_mode: 'video-to-video', rates: [{ resolution: '480p', first_2s_rupiah: 6930, per_second_rupiah: 720 }] },
    }],
  })
  assert.deepEqual(models[0].perSecond, [{ resolution: '480p', firstSeconds: 2, firstPrice: 6930, perSecond: 720 }])
})

test('parser menolak format rusak dan harga tidak wajar', () => {
  assert.throws(() => sync.parseUniverseAiModels({ data: [] }), /tidak berisi/)
  assert.throws(() => sync.parseUniverseAiModels({ data: [{ id: 'x', prices: [{ mode: null, duration: '15', resolution: '720p', price_rupiah: 0 }] }] }), /tidak wajar/)
  assert.throws(() => sync.parseUniverseAiModels({ data: [{ id: 'x', prices: [] }] }), /tanpa harga/)
})

test('pengaman: cakupan rendah ditolak utuh, lompatan besar ditahan lalu terkonfirmasi', () => {
  const { models } = sync.parseUniverseAiModels(fixture)
  const mapped = sync.mapUniverseAiPrices(models)
  const state = sync.readUniverseAiPriceSyncState()
  const now = new Date('2026-12-30T08:00:00Z')

  const low = sync.planUniverseAiPriceUpdate({
    currentPrices: { ...UNIVERSEAI_MODEL_PRICES },
    mapped: { ...mapped, coverage: 0.5, mapped: 10 },
    state, now,
  })
  assert.match(low.rejected || '', /Cakupan/)
  assert.deepEqual(low.applyPrices, {})

  // PixVerse naik >100% dari harga spec: ditahan di poll pertama.
  const combo = 'pixverse_v7|text-to-video|15|720p'
  const plan1 = sync.planUniverseAiPriceUpdate({ currentPrices: { ...UNIVERSEAI_MODEL_PRICES }, mapped, state, now })
  assert.ok(plan1.held.some((h) => h.combo === combo), 'lompatan besar ditahan')
  assert.equal(plan1.applyPrices[combo], undefined)
  // Poll berikutnya angka sama = terkonfirmasi, boleh diterapkan.
  const plan2 = sync.planUniverseAiPriceUpdate({
    currentPrices: { ...UNIVERSEAI_MODEL_PRICES }, mapped,
    state: { ...state, held: plan1.held, absent_counts: plan1.absentCounts }, now,
  })
  assert.equal(plan2.applyPrices[combo], mapped.prices[combo])
})

test('pengaman: perubahan massal ditahan sampai fetch identik; model absen 3 poll dinonaktifkan', () => {
  const { models } = sync.parseUniverseAiModels(fixture)
  const mapped = sync.mapUniverseAiPrices(models)
  // Semua harga berubah 10% -> massal.
  const massPrices = Object.fromEntries(Object.entries(mapped.prices).map(([k, v]) => [k, Math.round(v * 1.1)]))
  const massMapped = { ...mapped, prices: massPrices }
  const state = { ...sync.readUniverseAiPriceSyncState(), held: [], absent_counts: {}, pending_mass_hash: null }
  const now = new Date('2026-12-30T08:00:00Z')
  const plan1 = sync.planUniverseAiPriceUpdate({ currentPrices: { ...mapped.prices }, mapped: massMapped, state, now })
  assert.deepEqual(plan1.applyPrices, {})
  assert.ok(plan1.pendingMassHash)
  const plan2 = sync.planUniverseAiPriceUpdate({
    currentPrices: { ...mapped.prices }, mapped: massMapped,
    state: { ...state, held: plan1.held, pending_mass_hash: plan1.pendingMassHash, absent_counts: plan1.absentCounts }, now,
  })
  assert.ok(Object.keys(plan2.applyPrices).length > 0)

  // MAGI 2 tidak ada di fixture: poll ke-3 masuk disabledModels.
  let absent = plan1.absentCounts
  assert.ok(!plan1.disabledModels.includes('magi_2'))
  for (let i = 0; i < 2; i++) {
    const plan = sync.planUniverseAiPriceUpdate({
      currentPrices: { ...UNIVERSEAI_MODEL_PRICES }, mapped,
      state: { ...state, absent_counts: absent }, now,
    })
    absent = plan.absentCounts
    if (i === 1) assert.ok(plan.disabledModels.includes('magi_2'))
  }
})

test('mode off tidak fetch; observe mencatat tanpa menerapkan; apply menerapkan tampil=potong', async () => {
  let fetchCount = 0
  const countingFetch = async () => { fetchCount += 1; return new Response(JSON.stringify(fixture), { status: 200 }) }
  const off = await sync.runUniverseAiPriceSync({ mode: 'off', fetchImpl: countingFetch as any, alert: false })
  assert.equal(off.skipped, true)
  assert.equal(fetchCount, 0)
  assert.equal(sync.readUniverseAiPriceSnapshot(), null)

  const observed = await sync.runUniverseAiPriceSync({ mode: 'observe', fetchImpl: stubFetch(fixture) as any, alert: false })
  assert.equal(observed.ok, true)
  assert.ok(observed.coverage >= 0.8)
  assert.equal(sync.readUniverseAiPriceSnapshot(), null, 'observe tidak menulis snapshot')
  assert.ok(sync.readUniverseAiPriceSyncState().last_diff)

  const applied = await sync.runUniverseAiPriceSync({ mode: 'apply', fetchImpl: stubFetch(fixture) as any, alert: false })
  assert.equal(applied.ok, true)
  const snapshot = sync.readUniverseAiPriceSnapshot()
  assert.ok(snapshot && Object.keys(snapshot.prices).length > 100)
  // Tampil (katalog efektif) = potong (providerUnitCharge) untuk combo berubah.
  const combo = 'suno_v6|music||'
  assert.equal(getProviderPricing('universeai').catalog[combo], 900)
  assert.equal(providerUnitCharge('universeai', combo), 900)
  // Provider lain tidak berubah perilakunya.
  assert.ok(providerUnitCharge('posbot', 'model-tidak-ada') > 0)
  assert.equal(getProviderPricing('posbot').disabled, undefined)
})

test('pin manual admin menang atas snapshot; approve antrean menerapkan harga', async () => {
  const combo = 'suno_v6|music||'
  setProviderPricing('universeai', { models: { [combo]: 1234 } })
  assert.equal(providerUnitCharge('universeai', combo), 1234)
  assert.equal(getProviderPricing('universeai').catalog[combo], 1234)
  setProviderPricing('universeai', { models: { [combo]: null } })
  assert.equal(providerUnitCharge('universeai', combo), 900)

  // Lompatan besar baru masuk antrean, lalu admin approve.
  const jumped = fixtureDenganHarga('suno_v6', null, '-', '-', 5000)
  const res = await sync.runUniverseAiPriceSync({ mode: 'apply', fetchImpl: stubFetch(jumped) as any, alert: false })
  assert.equal(res.ok, true)
  assert.ok(sync.readUniverseAiPriceSyncState().held.some((h) => h.combo === combo))
  assert.equal(providerUnitCharge('universeai', combo), 900, 'belum diterapkan sebelum approve/konfirmasi')
  assert.equal(sync.approveHeldUniverseAiPrice(combo), true)
  assert.equal(providerUnitCharge('universeai', combo), 5000)
  // Kembalikan ke harga fixture untuk test berikutnya (turun besar juga ditahan -> approve).
  await sync.runUniverseAiPriceSync({ mode: 'apply', fetchImpl: stubFetch(fixture) as any, alert: false })
  sync.approveHeldUniverseAiPrice(combo)
  assert.equal(providerUnitCharge('universeai', combo), 900)
})

test('deduct: expected_unit_price basi -> 409 PRICE_CHANGED tanpa potong; harga cocok terpotong persis', async () => {
  const combo = universeAiComboKey('muse_ai', 'image-to-video', '10 detik', '720p')
  const price = providerUnitCharge('universeai', combo)
  const balanceBefore = (db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance
  const stale = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: combo, quantity: 1, expected_unit_price: price + 1 }),
  })
  assert.equal(stale.status, 409)
  const staleBody = await stale.json() as any
  assert.equal(staleBody.code, 'PRICE_CHANGED')
  assert.equal(staleBody.unit_price, price)
  assert.equal((db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance, balanceBefore)

  const ok = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: combo, quantity: 1, expected_unit_price: price }),
  })
  assert.equal(ok.status, 200)
  const okBody = await ok.json() as any
  assert.equal(okBody.deducted, price)
  // Refund mengembalikan persis usage.cost tersimpan.
  const refund = await fetch(`${base}/api/universeai-wallet/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ usage_id: okBody.usage_id }),
  })
  assert.equal(refund.status, 200)
  assert.equal((await refund.json() as any).refunded, price)
})

test('model absen 3 poll: disabled di snapshot, deduct + relay menolak sebelum potong', async () => {
  for (let i = 0; i < 3; i++) {
    await sync.runUniverseAiPriceSync({ mode: 'apply', fetchImpl: stubFetch(fixture) as any, alert: false })
  }
  const snapshot = sync.readUniverseAiPriceSnapshot()
  assert.ok(snapshot?.disabled_models.includes('magi_2'))
  const combo = 'magi_2|image-to-video|30|1080p'
  assert.equal(sync.isUniverseAiComboDisabled(combo), true)
  assert.ok(getProviderPricing('universeai').disabled?.includes(combo))

  const balanceBefore = (db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance
  const res = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: combo, quantity: 1 }),
  })
  assert.equal(res.status, 409)
  assert.equal((await res.json() as any).code, 'MODEL_DISABLED')
  assert.equal((db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance, balanceBefore)

  const valid = validateUniverseAiPayload({ model: 'magi_2', mode: 'image-to-video', prompt: 'x', images: ['https://x.test/a.jpg'], duration: '30', resolution: '1080p', aspect: '16:9' })
  assert.equal(valid.ok, false)
  if (!valid.ok) assert.match(valid.error, /maintenance/)
})

test('fetch gagal: snapshot lama tetap berlaku, error tercatat', async () => {
  const before = sync.readUniverseAiPriceSnapshot()
  const res = await sync.runUniverseAiPriceSync({
    mode: 'apply',
    fetchImpl: (async () => { throw new Error('jaringan putus') }) as any,
    alert: false,
  })
  assert.equal(res.ok, false)
  assert.match(res.error || '', /jaringan putus/)
  assert.deepEqual(sync.readUniverseAiPriceSnapshot()?.prices, before?.prices)
  assert.match(sync.readUniverseAiPriceSyncState().last_error || '', /jaringan putus/)
})
