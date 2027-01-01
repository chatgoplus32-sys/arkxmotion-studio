import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateCreatepulseSubmitParams, CREATEPULSE_SERVER_MODEL, CREATEPULSE_SERVER_DURATIONS } from '../shared/relayParamBinding.ts'
import { getCreatepulseCharge, CREATEPULSE_MUSE_USD, CREATEPULSE_USD_IDR_RATE } from '../shared/pricing.ts'

const baca = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('CreatePulse ditutup: kartu hilang admin+member, Muse 2.0 tetap di katalog', () => {
  const page = baca('src/pages/ImageToVideo.tsx')
  // Flag mati di frontend+backend+api (tidak drift) dan kartu hanya
  // ditambah bila flag hidup DAN role admin — sekarang tidak ada yang melihat.
  for (const f of ['src/lib/featureFlags.ts', 'server/lib/featureFlags.ts', 'api/public/createpulse.ts', 'api/createpulse.ts']) {
    assert.match(baca(f), /CREATEPULSE_ENABLED = false/, f)
  }
  assert.match(page, /i2vProviderIds = \(role\?: string\).*CREATEPULSE_ENABLED && role === 'admin' \? \[\.\.\.I2V_PROVIDER_IDS, 'createpulse'\]/s)
  // Relay generate + deduct menolak 503 sebelum upstream/potong saldo;
  // saldo/top-up/refund/kunci server tidak dihapus.
  assert.match(baca('server/routes/publicCreatepulse.ts'), /!CREATEPULSE_ENABLED && action === 'generate'[\s\S]*?503[\s\S]*?CREATEPULSE_DISABLED/)
  assert.match(baca('server/routes/createpulse.ts'), /!CREATEPULSE_ENABLED[\s\S]*?503[\s\S]*?CREATEPULSE_DISABLED/)
  assert.match(baca('api/public/createpulse.ts'), /CREATEPULSE_DISABLED/)
  assert.match(baca('api/createpulse.ts'), /CREATEPULSE_DISABLED/)
  assert.doesNotMatch(page, /I2V_PROVIDER_IDS: ProviderId\[\] = \[[^\]]*'createpulse'/)
  const konst = baca('src/pages/image-to-video/constants.ts')
  assert.match(konst, /createpulse: \[\s*\{ value: 'cp:muse-2\.0', label: 'Muse 2\.0'/)
  assert.doesNotMatch(konst, /cp:dreamina-seedance/)
  // Durasi 10/20/30 tampil dengan harga per durasi.
  assert.match(konst, /20 detik · Rp396/)
  assert.match(konst, /30 detik · Rp576/)
  // Menu lain tidak ikut dibuka: provider tetap tersembunyi global.
  assert.match(baca('src/stores/providerManager.ts'), /HIDDEN_PROVIDERS[^\n]*'createpulse'/)
  // API menolak member: relay + deduct.
  assert.match(baca('server/routes/publicCreatepulse.ts'), /khusus admin/)
  assert.match(baca('server/routes/createpulse.ts'), /khusus admin/)
})

test('Server hanya menerima muse-2.0, durasi 10/20/30, rasio 16:9/9:16, harga per durasi', () => {
  assert.equal(CREATEPULSE_SERVER_MODEL, 'muse-2.0')
  assert.deepEqual([...CREATEPULSE_SERVER_DURATIONS], [10, 20, 30])
  for (const duration of [10, 20, 30]) {
    assert.equal(validateCreatepulseSubmitParams({ kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '9:16', duration }), null)
    assert.equal(validateCreatepulseSubmitParams({ kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '16:9', duration }), null)
  }
  assert.match(validateCreatepulseSubmitParams({ model: 'muse-2.0', prompt: 'x', duration: 15 })!, /duration/)
  assert.match(validateCreatepulseSubmitParams({ model: 'dreamina-seedance-2.0', prompt: 'x', duration: 10 })!, /katalog/)
  assert.match(validateCreatepulseSubmitParams({ model: 'muse-2.0', prompt: 'x', aspect: '1:1', duration: 10 })!, /aspect/)
  // Harga sesuai API saja: upstream $0,011/$0,022/$0,032 × kurs situs
  // Rp18.000/$ (pola ARKX Studio/UniverseAI) → Rp198/Rp396/Rp576.
  assert.deepEqual(CREATEPULSE_MUSE_USD, { 10: 0.011, 20: 0.022, 30: 0.032 })
  assert.equal(CREATEPULSE_USD_IDR_RATE, 18000)
  for (const d of [10, 20, 30]) {
    assert.equal(getCreatepulseCharge('muse-2.0', d), Math.round(CREATEPULSE_MUSE_USD[d] * CREATEPULSE_USD_IDR_RATE))
  }
  assert.equal(getCreatepulseCharge('muse-2.0', 10), 198)
  assert.equal(getCreatepulseCharge('muse-2.0', 20), 396)
  assert.equal(getCreatepulseCharge('muse-2.0', 30), 576)
})

test('Generate admin memakai kunci server dashboard, bukan rotasi kunci pribadi', () => {
  const page = baca('src/pages/ImageToVideo.tsx')
  // Jalur langsung kunci server: tidak ada lagi withTokenRotation createpulse
  // yang berhenti "No API keys" bila admin tidak punya kunci pribadi.
  assert.match(page, /generateWithCreatePulse\(SERVER_KEY\)/)
  assert.doesNotMatch(page, /withTokenRotation<string>\(\s*'createpulse'/)
  // Submit + polling tidak mengirim X-API-Key untuk kunci server; relay
  // menyuntikkan masterKey dari System Settings.
  assert.match(page, /if \(apiKey && !isServerKey\(apiKey\)\) submitHeaders\['X-API-Key'\] = apiKey/)
  assert.match(page, /if \(apiKey && !isServerKey\(apiKey\)\) pollHeaders\['X-API-Key'\] = apiKey/)
  const relay = baca('server/routes/publicCreatepulse.ts')
  assert.match(relay, /apiKey = createpulseServerKey\(\)/)
  assert.match(relay, /const apiKey = kunciKlien \|\| createpulseServerKey\(\)/)
  // Pesan credit hanya bila submit benar-benar terkirim.
  assert.match(page, /provider === 'createpulse' && cpSubmitTerkirimRef\.current/)
  assert.doesNotMatch(page, /\['roboneo', 'framia', 'createpulse'\]\.includes\(provider\)/)
})

test('Banner maintenance CreatePulse tidak tampil, provider lain tetap', () => {
  const page = baca('src/pages/ImageToVideo.tsx')
  // CreatePulse khusus admin Muse 2.0 + kunci server aktif: flag
  // maintenance lama tidak ditampilkan lagi sebagai peringatan.
  assert.match(page, /provider !== 'createpulse' && <MaintenanceBanner providerId=\{provider\} \/>/)
  assert.doesNotMatch(page, /^\s*<MaintenanceBanner providerId=\{provider\} \/>/m)
})
