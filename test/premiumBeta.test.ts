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

test('picker Premium menampilkan Beta + model premium lama (terkunci)', () => {
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  // Tiga pilihan di picker Premium: ARKXVids, Seedance, Premium Beta.
  assert.match(ui, /id: 'arkxvids', nama: 'ARKXVids 2\.0'/)
  assert.match(ui, /id: 'seedance', nama: 'Seedance 2\.5 Flash'/)
  assert.match(ui, /id: 'beta', nama: 'Premium Beta'/)
  assert.match(ui, /premiumBetaModels = PROVIDER_MODELS\.nexabot\.filter/)
  assert.match(ui, /premiumModel === 'beta'/)
  const katalog = fs.readFileSync(new URL('../src/pages/image-to-video/constants.ts', import.meta.url), 'utf8')
  // Seedance 2.5 tidak lagi disembunyikan dari katalog.
  const blokSembunyi = katalog.slice(katalog.indexOf('MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA'), katalog.indexOf('export const PROVIDER_MODELS'))
  assert.doesNotMatch(blokSembunyi, /seedance25flash/)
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
