import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  POLL_JOB_HILANG_JENDELA_MS,
  POLL_UNKNOWN_JENDELA_MS,
  putuskanPollUnknownScene,
} from '../server/lib/animasiWorker.ts'

after(() => bersihkanTempDb())

// Insiden dracin 28 Des 2026 15:56 WIB: Scene 1 + 3 error "Status tidak
// bisa dibaca 12x berturut-turut" sementara Scene 2/4/5/6 bersih.
// Poll adaptif awal berjeda 2 detik, jadi 12x gagal cepat hanya ~24
// detik — jauh sebelum render sehat selesai dan tanpa sebab HTTP
// tercatat (fetch status menelan 401/403/404/429/5xx/timeout jadi
// 'unknown' polos). Vonis error secepat itu memaksa Retry manual dan
// mempertaruhkan file upstream yang kedaluwarsa 30 menit sesudah jadi.
test('poll unknown 12x gagal cepat TIDAK langsung vonis error', () => {
  assert.ok(POLL_UNKNOWN_JENDELA_MS >= 5 * 60_000, 'jendela unknown minimal 5 menit')
  assert.ok(POLL_JOB_HILANG_JENDELA_MS >= 2 * 60_000, 'jendela job hilang minimal 2 menit')
  const mulai = 1_000_000
  // 12x gagal dalam 24 detik (pola insiden persis): tetap tunggu.
  assert.equal(putuskanPollUnknownScene({
    gagalBeruntun: 12, unknownSejakMs: mulai, sekarangMs: mulai + 24_000, jobHilang: false,
  }), 'tunggu')
  // Bahkan 404 sesaat sesudah submit (job belum tereplikasi upstream)
  // tidak langsung terminal.
  assert.equal(putuskanPollUnknownScene({
    gagalBeruntun: 12, unknownSejakMs: mulai, sekarangMs: mulai + 30_000, jobHilang: true,
  }), 'tunggu')
})

test('poll unknown: job hilang persisten terminal, gangguan sesaat rekonsiliasi otomatis', () => {
  const mulai = 1_000_000
  // 404/410 dari akun pembuat + semua kandidat persisten melewati
  // jendela: job benar hilang -> terminal (refund + Ulangi scene saja).
  assert.equal(putuskanPollUnknownScene({
    gagalBeruntun: 30, unknownSejakMs: mulai,
    sekarangMs: mulai + POLL_JOB_HILANG_JENDELA_MS, jobHilang: true,
  }), 'hilang-terminal')
  // 429/5xx/timeout persisten melewati jendela unknown: bukan vonis
  // hilang, rekonsiliasi otomatis job yang sama sebelum kedaluwarsa.
  assert.equal(putuskanPollUnknownScene({
    gagalBeruntun: 60, unknownSejakMs: mulai,
    sekarangMs: mulai + POLL_UNKNOWN_JENDELA_MS, jobHilang: false,
  }), 'rekonsiliasi-otomatis')
})

test('fetch status: sebab HTTP tercatat, afinitas akun pembuat didahulukan', () => {
  const src = fs.readFileSync(new URL('../server/lib/arkxNexabot.ts', import.meta.url), 'utf8')
  // Unknown membawa sebab + tanda job hilang, bukan polos.
  assert.match(src, /\{ state: 'unknown'; error: string; httpStatus\?: number; jobHilang\?: boolean \}/)
  // Kandidat akun pembuat job tetap urutan pertama.
  assert.match(src, /candidateForAccount\(accountId, opts\)/)
  // Sebab per kandidat dicatat di log tanpa kredensial.
  assert.match(src, /poll job .*HTTP|poll status job/)
  // Transient kandidat pertama tidak langsung menyerah: kandidat lain
  // tetap dicoba (afinitas basi/salah akun masih bisa menemukan job).
  assert.doesNotMatch(src, /catch \{\s*return \{ state: 'unknown' \}/)
})

test('worker scene: sebab poll tampil, hilang refund terminal, sesaat otomatis', () => {
  const src = fs.readFileSync(new URL('../server/lib/animasiWorker.ts', import.meta.url), 'utf8')
  assert.match(src, /putuskanPollUnknownScene\(/)
  // Pesan error menyebut sebab persis dari fetch status.
  assert.match(src, /sebabPoll/)
  // Job hilang: refund + jejak job mati dibersihkan (admin tidak
  // direkonsiliasi ke job yang sama selamanya).
  assert.match(src, /hilang-terminal/)
  // Gangguan sesaat: jadwal rekonsiliasi otomatis yang sama dengan
  // unduh otomatis, bukan menunggu Retry manual user.
  assert.match(src, /rekonsiliasi-otomatis/)
  assert.match(src, /jadwalkanRekonsiliasiOtomatis\(batch\.id, scene\.idx, scene\.id\)/)
})
