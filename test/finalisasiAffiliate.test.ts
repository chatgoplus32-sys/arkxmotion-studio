import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  BULK_FINALISASI_DEADLINE_MS,
  BULK_MAKS_BERSIH_MS,
  BULK_SIMPAN_TIMEOUT_MS,
  BULK_UNDUH_TIMEOUT_MS,
  buatBatasFinalisasiBulk,
} from '../server/lib/affiliateBulkWorker.ts'

after(() => bersihkanTempDb())

// User 28 Des 2026: cek Affiliate Automation — watermark baru sudah
// terpasang belum + batas finalisasi cepat yang sama (Generate 5b2a5d8,
// Animasi/Dracin ee44e7f) berlaku single + bulk, Admin maupun member.
// Audit: cleaner geminiKhusus yang sama sudah dipakai, tapi batas
// bersih masih 4 menit, simpan R2 120 detik, unduh/narasi tanpa batas
// total. Single dan bulk satu worker yang sama (variant_ids).
test('batas finalisasi Affiliate sama: total 60s, bersih 45s, unduh/simpan 15s', () => {
  assert.equal(BULK_FINALISASI_DEADLINE_MS, 60_000)
  assert.ok(BULK_MAKS_BERSIH_MS <= 45_000, `bersih ${BULK_MAKS_BERSIH_MS}ms`)
  assert.ok(BULK_UNDUH_TIMEOUT_MS <= 15_000)
  assert.ok(BULK_SIMPAN_TIMEOUT_MS <= 15_000)
})

test('deadline finalisasi bulk memutus tahap lambat, tahap cepat lolos', async () => {
  await assert.rejects(
    buatBatasFinalisasiBulk(30)(new Promise((r) => setTimeout(r, 500)), 'bersihkan watermark'),
    (e: any) => /melewati batas/.test(e.message) && e.nonRetryable === true,
  )
  assert.equal(await buatBatasFinalisasiBulk(1_000)(Promise.resolve('ok'), 'unduh hasil'), 'ok')
})

test('jalur affiliate: watermark geminiKhusus baru + semua tahap finalisasi berbatas', () => {
  const src = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  // Remover khusus Gemini yang sama dengan Generate/Animasi/Dracin.
  assert.match(src, /cleanVideoWatermark\(buf, \{ normalisasiAudio: true, bergerak: true, geminiKhusus: true \}\)/)
  assert.match(src, /denganBatasFinalisasi\(\(async \(\) => \{/)
  assert.match(src, /'unduh hasil'\)/)
  assert.match(src, /'narasi'\)/)
  assert.match(src, /'bersihkan watermark'\)/)
  assert.match(src, /denganBatasFinalisasi\(deps\.simpan\(buf/)
  assert.match(src, /timeoutMs: BULK_SIMPAN_TIMEOUT_MS/)
  assert.match(src, /Timing finalisasi varian/)
  // GERBANG KERAS: hanya exact terverifikasi yang simpan/done; gagal/
  // blur/tidak terverifikasi tidak disimpan berwatermark, retry finishing
  // job yang sama tanpa potong baru (bukan done berperingatan).
  assert.match(src, /watermarkExactTerverifikasi\(bersih\)/)
  assert.match(src, /video berwatermark tidak disimpan/)
  assert.match(src, /Retry finishing watermark job yang sama \(tanpa potong saldo\/submit baru\)/)
  assert.doesNotMatch(src, /video asli tetap disimpan/)
  assert.doesNotMatch(src, /video asli disimpan/)
  // Single fallback browser: /save gerbang keras affiliate + retry
  // finishing di halaman, tidak jatuh ke download mentah.
  const nexabot = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(nexabot, /watermarkExactTerverifikasi\(watermark\)/)
  assert.match(nexabot, /watermark_gate: true/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /saved\.watermarkGate/)
  assert.match(halaman, /mengulang finishing job yang sama/)
  // Single varian lewat antrean server yang sama dengan bulk.
  const routes = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(routes, /variant_ids opsional: generate SATU varian lewat antrean server yang/)
})
