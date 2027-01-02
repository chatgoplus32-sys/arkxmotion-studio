// ─── Antrean premium-web terlihat: gate FIFO penunggu akun ter-pin ────────
//
// Akun Premium Credit ter-pin serial satu job; penunggu sekarang punya
// urutan (bukan adu retry 429), posisi + perkiraan di body 429, kelas
// prioritas H3 dengan aging anti-starvation, heartbeat kedaluwarsa, dan
// TTL tiket yang diperpanjang selama mengantre. Yang dikunci di sini:
// urutan FIFO, posisi/estimasi, kedaluwarsa penunggu, prioritas+aging,
// jitter klien, dan perpanjangan TTL tiket.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PENUNGGU_PREMIUM_AGING_MS,
  PENUNGGU_PREMIUM_TTL_MS,
  catatDurasiPremium,
  jumlahPenungguPremium,
  medianDurasiPremiumDetik,
  nilaiAntreanPremium,
  resetAntreanPremium,
  selesaiAntreanPremium,
} from '../server/lib/nexabotPremiumQueue.ts'
import {
  formatPerkiraanAntrean,
  nexabotPremiumQueueDelayMs,
  parseNexabotPremiumQueue,
} from '../src/lib/nexabotRetry.ts'
import {
  markNexabotJobRunning,
  nexabotLaneSisaDetik,
  resetNexabotLaneJobs,
} from '../shared/nexabotProxy.ts'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-premium-antre-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const AKUN = 'akun-ter-pin'
const H3 = { model: 'minimax-h3', biayaPremium: 0.3 }
const SATU_SETENGAH = { model: 'happywan45', biayaPremium: 1.5 }

function nilai(key: string, opts: Partial<Parameters<typeof nilaiAntreanPremium>[0]> = {}) {
  return nilaiAntreanPremium({
    accountId: AKUN,
    key,
    ...H3,
    laneBebas: false,
    sisaJobDetik: 60,
    nowMs: 1_000_000,
    ...opts,
  })
}

test.beforeEach(() => {
  resetAntreanPremium()
  resetNexabotLaneJobs()
})

test('FIFO: hanya kepala antrean boleh submit saat lane bebas', () => {
  const t = 1_000_000
  assert.equal(nilai('a', { nowMs: t }).posisi, 1)
  assert.equal(nilai('b', { nowMs: t + 1000 }).posisi, 2)
  assert.equal(nilai('c', { nowMs: t + 2000 }).posisi, 3)

  // Lane bebas tapi B retry duluan: B tidak boleh menyalip A.
  const bDuluan = nilai('b', { nowMs: t + 3000, laneBebas: true, sisaJobDetik: 0 })
  assert.equal(bDuluan.bolehSubmit, false)
  assert.equal(bDuluan.posisi, 2)

  // Kepala boleh submit; sesudah jobnya lahir penunggu berikutnya kepala.
  assert.equal(nilai('a', { nowMs: t + 4000, laneBebas: true, sisaJobDetik: 0 }).bolehSubmit, true)
  selesaiAntreanPremium(AKUN, 'a')
  assert.equal(nilai('b', { nowMs: t + 5000, laneBebas: true, sisaJobDetik: 0 }).bolehSubmit, true)
  assert.equal(nilai('c', { nowMs: t + 5000, laneBebas: true, sisaJobDetik: 0 }).posisi, 2)
})

test('posisi + estimasi: sisa job berjalan + median penunggu di depan', () => {
  const t = 1_000_000
  // Median H3 awal 180 detik sebelum ada sampel nyata.
  const a = nilai('a', { nowMs: t, sisaJobDetik: 60 })
  assert.deepEqual(
    { posisi: a.posisi, diDepan: a.diDepan, perkiraan: a.perkiraanDetik },
    { posisi: 1, diDepan: 0, perkiraan: 60 },
  )
  const b = nilai('b', { nowMs: t, sisaJobDetik: 60 })
  assert.equal(b.posisi, 2)
  assert.equal(b.diDepan, 1)
  assert.equal(b.perkiraanDetik, 60 + 180)
  const c = nilai('c', { nowMs: t, sisaJobDetik: 60 })
  assert.equal(c.perkiraanDetik, 60 + 180 + 180)
  // Kepala retry mengikuti sisa job (dibatasi 30 dtk), bukan tetap 30.
  assert.equal(nilai('a', { nowMs: t, sisaJobDetik: 12 }).retryAfterDetik, 12)
  assert.equal(b.retryAfterDetik, 30)

  // Kepala sedang submit (lane direservasi, sisa job terpisah 0): median
  // kepala dihitung sekali dari daftar depan, tidak dobel.
  assert.equal(nilai('b', { nowMs: t, sisaJobDetik: 0 }).perkiraanDetik, 180)

  // Sampel durasi nyata menggantikan perkiraan awal lewat median.
  catatDurasiPremium('minimax-h3', 100)
  catatDurasiPremium('minimax-h3', 200)
  catatDurasiPremium('minimax-h3', 300)
  assert.equal(medianDurasiPremiumDetik('minimax-h3'), 200)
  assert.equal(nilai('b', { nowMs: t, sisaJobDetik: 60 }).perkiraanDetik, 60 + 200)
})

test('sisa lane dari startedAt+est tidak dibatasi cap Retry-After', () => {
  const t = 2_000_000
  markNexabotJobRunning('lane-uji', 'job-1', { nowMs: t, estSeconds: 300 })
  const sisa = nexabotLaneSisaDetik('lane-uji', t + 60_000)
  assert.equal(sisa.busy, true)
  assert.equal(sisa.sisaDetik, 240)
  // Tanpa est upstream: sibuk tapi sisa tidak diketahui (median fallback).
  markNexabotJobRunning('lane-uji', 'job-2', { nowMs: t })
  assert.deepEqual(nexabotLaneSisaDetik('lane-uji', t + 1000), { busy: true, sisaDetik: null })
})

test('penunggu kedaluwarsa tanpa heartbeat tidak memblokir antrean', () => {
  const t = 1_000_000
  nilai('a', { nowMs: t })
  nilai('b', { nowMs: t })
  // B heartbeat terus, A hilang (tab ditutup) melewati TTL penunggu.
  const t2 = t + PENUNGGU_PREMIUM_TTL_MS + 1000
  const b = nilai('b', { nowMs: t2, laneBebas: true, sisaJobDetik: 0 })
  assert.equal(b.bolehSubmit, true, 'kepala basi masih memblokir')
  assert.equal(jumlahPenungguPremium(AKUN, t2), 1)
  // A kembali sesudah kedaluwarsa: masuk lagi dari belakang, bukan posisi lama.
  selesaiAntreanPremium(AKUN, 'b')
  nilai('c', { nowMs: t2 })
  assert.equal(nilai('a', { nowMs: t2 + 1000 }).posisi, 2)
})

test('prioritas H3 di depan 1,5 PC, aging mengangkat penunggu lama', () => {
  const t = 1_000_000
  // 1,5 PC masuk duluan, H3 menyusul: H3 kelas prioritas lebih tinggi.
  assert.equal(nilai('lama', { ...SATU_SETENGAH, nowMs: t }).posisi, 1)
  assert.equal(nilai('h3', { nowMs: t + 1000 }).posisi, 1)
  assert.equal(nilai('lama', { ...SATU_SETENGAH, nowMs: t + 2000 }).posisi, 2)

  // Heartbeat berkala sampai melewati ambang aging: 1,5 PC naik kelas dan
  // FIFO waktu masuknya mengalahkan H3 yang datang belakangan.
  for (let langkah = 60_000; langkah <= PENUNGGU_PREMIUM_AGING_MS; langkah += 60_000) {
    nilai('lama', { ...SATU_SETENGAH, nowMs: t + langkah })
    nilai('h3', { nowMs: t + langkah })
  }
  const sesudahAging = t + PENUNGGU_PREMIUM_AGING_MS + 1000
  assert.equal(nilai('lama', { ...SATU_SETENGAH, nowMs: sesudahAging }).posisi, 1)
  assert.equal(nilai('h3', { nowMs: sesudahAging }).posisi, 2)
  // H3 baru yang datang sesudah aging tetap di belakang penunggu terangkat.
  assert.equal(nilai('h3-baru', { nowMs: sesudahAging + 1000 }).posisi, 3)
})

test('parser 429 antrean klien + jitter kecil + format perkiraan', () => {
  const info = parseNexabotPremiumQueue(JSON.stringify({
    ok: false,
    queued: true,
    retry_after_seconds: 30,
    queue_position: 3,
    ahead: 2,
    estimated_wait_seconds: 420,
    error: 'Antrean Premium Generator: posisi 3',
  }))
  assert.deepEqual(info, {
    queuePosition: 3,
    ahead: 2,
    estimatedWaitSeconds: 420,
    retryAfterSeconds: 30,
  })
  // Bukan 429 antrean kita / body rusak: perilaku retry lama.
  assert.equal(parseNexabotPremiumQueue(JSON.stringify({ ok: false, error: 'rate limited' })), null)
  assert.equal(parseNexabotPremiumQueue('bukan json'), null)
  assert.equal(parseNexabotPremiumQueue(JSON.stringify({ queued: true, queue_position: 0 })), null)

  // Jitter hanya menambah 0–3 detik di atas anjuran server.
  assert.equal(nexabotPremiumQueueDelayMs(30, () => 0), 30_000)
  assert.equal(nexabotPremiumQueueDelayMs(30, () => 1), 33_000)
  assert.equal(nexabotPremiumQueueDelayMs(30, () => 0.5), 31_500)

  assert.equal(formatPerkiraanAntrean(45), '±45 detik')
  assert.equal(formatPerkiraanAntrean(420), '±7 menit')
  assert.equal(formatPerkiraanAntrean(0), 'sebentar lagi')
})

// ─── TTL tiket selama mengantre ──────────────────────────────────────────

let db: any
let tiketModul: typeof import('../server/lib/nexabotChargeTicket.ts')
const MEMBER = 8301

before(async () => {
  db = (await import('../server/db.js')).default
  tiketModul = await import('../server/lib/nexabotChargeTicket.ts')
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, 'antre@test.local', 'x', 'uji', 'user', 1)",
  ).run(MEMBER)
})

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

function potongPremium(umurMenit: number): number {
  const info = db.prepare(
    `INSERT INTO nexabot_usage (user_id, model, cost, status, created_at)
     VALUES (?, 'minimax-h3_i2v', 300, 'used', datetime('now', ?))`,
  ).run(MEMBER, `-${umurMenit} minutes`)
  return Number(info.lastInsertRowid)
}

test('heartbeat antrean memperpanjang TTL tiket melewati 30 menit', () => {
  const usageId = potongPremium(5)
  // Mulai mengantre saat tiket masih sah.
  assert.equal(
    tiketModul.perpanjangTiketAntrePremium(MEMBER, usageId, 'minimax-h3_i2v').ok,
    true,
  )
  // Waktu berlalu: usage kini berumur 45 menit (melewati TTL biasa), tapi
  // heartbeat antrean segar → heartbeat berikutnya + reservasi submit sah.
  db.prepare("UPDATE nexabot_usage SET created_at = datetime('now', '-45 minutes') WHERE id = ?").run(usageId)
  assert.equal(
    tiketModul.perpanjangTiketAntrePremium(MEMBER, usageId, 'minimax-h3_i2v').ok,
    true,
    'heartbeat antrean ditolak padahal member masih mengantre sah',
  )
  assert.equal(
    tiketModul.reserveChargeTicket(MEMBER, usageId, 'submit', 'minimax-h3_i2v', {
      izinkanPerpanjangAntre: true,
    }).ok,
    true,
    'giliran tiba tapi tiket dianggap kedaluwarsa',
  )
})

test('tiket kedaluwarsa tanpa heartbeat antrean tidak dihidupkan lagi', () => {
  const usageId = potongPremium(45)
  const hasil = tiketModul.perpanjangTiketAntrePremium(MEMBER, usageId, 'minimax-h3_i2v')
  assert.equal(hasil.ok, false)
  assert.match(String(hasil.reason), /kedaluwarsa/i)
  // Tanpa opsi perpanjangan antrean, reservasi biasa tetap menolak.
  assert.equal(
    tiketModul.reserveChargeTicket(MEMBER, usageId, 'submit', 'minimax-h3_i2v').ok,
    false,
  )
  // Heartbeat basi (member pergi lama) juga tidak memperpanjang.
  const usageId2 = potongPremium(5)
  assert.equal(tiketModul.perpanjangTiketAntrePremium(MEMBER, usageId2, 'minimax-h3_i2v').ok, true)
  db.prepare("UPDATE nexabot_usage SET created_at = datetime('now', '-45 minutes') WHERE id = ?").run(usageId2)
  db.prepare('UPDATE nexabot_charge_ticket SET updated_at = ? WHERE usage_id = ?')
    .run(Date.now() - 10 * 60_000, usageId2)
  assert.equal(
    tiketModul.perpanjangTiketAntrePremium(MEMBER, usageId2, 'minimax-h3_i2v').ok,
    false,
    'heartbeat basi ikut memperpanjang TTL',
  )
})
