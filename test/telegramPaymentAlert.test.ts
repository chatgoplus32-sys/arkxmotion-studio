/**
 * SEGEL: notifikasi pembayaran Telegram terpusat — semua pembayaran LUNAS
 * lewat handleRow (qrisPayment) memicu SATU alertInfo. Pembuatan checkout
 * (belum ada transaksi) TIDAK boleh memicu notif Telegram sama sekali.
 * Pengiriman memakai Telegram Bot API (TELEGRAM_BOT_TOKEN +
 * TELEGRAM_CHAT_ID) di alerts.ts.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('alerts.ts mengirim via Telegram Bot API dari env', () => {
  const s = baca('../server/lib/alerts.ts')
  assert.ok(s.includes('api.telegram.org/bot'), 'harus memakai Telegram Bot API')
  assert.ok(s.includes('TELEGRAM_BOT_TOKEN'), 'token dari env TELEGRAM_BOT_TOKEN')
  assert.ok(s.includes('TELEGRAM_CHAT_ID'), 'chat dari env TELEGRAM_CHAT_ID')
  assert.ok(s.includes('sendMessage'), 'memakai method sendMessage')
})

test('qrisPayment: satu alert terpusat di handleRow untuk semua tabel', () => {
  const s = baca('../server/lib/qrisPayment.ts')
  assert.ok(s.includes("alertInfo('💰 Pembayaran Masuk — ARKXMOTION STUDIO'"), 'alert lunas terpusat ada')
  const n = (s.match(/alertInfo\(/g) || []).length
  assert.equal(n, 1, `alertInfo di qrisPayment harus tepat 1 (terpusat), ditemukan ${n}`)
  assert.ok(s.includes("ref.source === 'velianpay' ? 'PayGateMe'"), 'sumber tampil harus PayGateMe, bukan velianpay')
  assert.ok(s.includes('infoUserAlert'), 'notif lunas harus menyertakan nama+email pembayar')
  assert.ok(s.includes('SELECT name, email FROM users'), 'identitas diambil dari tabel users')
})

test('bot pembayaran khusus pembayaran: generate tidak fallback ke token/chat pembayaran', () => {
  const s = baca('../server/lib/alerts.ts')
  assert.ok(!s.includes('|| TELEGRAM_BOT_TOKEN()'), 'generate tidak boleh fallback ke token bot pembayaran')
  assert.ok(!s.includes('|| TELEGRAM_CHAT_ID()'), 'generate tidak boleh fallback ke chat pembayaran')
  assert.ok(s.includes('TELEGRAM_BOT_TOKEN_GENERATE'), 'generate memakai token khususnya sendiri bila dikonfigurasi')
})

test('gateway: pembuatan checkout TIDAK memicu notif Telegram (belum ada transaksi)', () => {
  const s = baca('../server/lib/velianpay.ts')
  assert.ok(!s.includes('Pembayaran Baru di Web'), 'notif pending dihapus — checkout dibuat bukan transaksi')
  assert.equal((s.match(/alertInfo\(/g) || []).length, 0, 'konektor gateway tidak boleh mengirim alertInfo sama sekali')
  assert.ok(!s.includes('infoUserPending'), 'helper notif pending ikut dihapus')
})

test('notif generate hanya dari instance produksi (ARKX_INSTANCE menang atas NODE_ENV)', async () => {
  const alerts = await import('../server/lib/alerts.ts')
  const simpan = { inst: process.env.ARKX_INSTANCE, nodeEnv: process.env.NODE_ENV }
  try {
    delete process.env.ARKX_INSTANCE
    process.env.NODE_ENV = 'production'
    assert.equal(alerts.instanceGenerateProduksi(), true, 'NODE_ENV production tanpa penanda eksplisit tetap boleh')
    process.env.NODE_ENV = 'development'
    assert.equal(alerts.instanceGenerateProduksi(), false, 'dev lokal dengan .env salinan tidak boleh mengirim')
    process.env.ARKX_INSTANCE = 'staging'
    process.env.NODE_ENV = 'production'
    assert.equal(alerts.instanceGenerateProduksi(), false, 'penanda staging mengalahkan NODE_ENV')
    process.env.ARKX_INSTANCE = 'production'
    assert.equal(alerts.instanceGenerateProduksi(), true)
  } finally {
    if (simpan.inst === undefined) delete process.env.ARKX_INSTANCE; else process.env.ARKX_INSTANCE = simpan.inst
    if (simpan.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = simpan.nodeEnv
  }
  const s = baca('../server/lib/alerts.ts')
  assert.ok(s.includes('Instance:'), 'pesan generate wajib membawa penanda instance')
  assert.ok(s.includes('instance non-produksi dilewati'), 'kirimTelegramGenerate harus tergate instance produksi')
})

test('notif generate: format screenshot (tersamar, WIB, footer, tombol web) + hook 4 jalur', async () => {
  const alerts = await import('../server/lib/alerts.ts')
  assert.equal(alerts.samarkanClient('admin@arkxmotion-studio.win'), 'ad****')
  assert.equal(alerts.samarkanClient('Budi Santoso'), 'Bu****')
  assert.match(alerts.formatWaktuWib(new Date('2026-12-12T03:40:00Z')), /12\/12\/2026 10:40 WIB/)
  const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  for (const f of ['../server/routes/nexabot.ts', '../server/lib/queueWorker.ts', '../server/lib/affiliateBulkWorker.ts', '../server/lib/shortsWorker.ts']) {
    assert.ok(baca(f).includes('alertGenerateBerhasil'), `${f} harus memanggil alertGenerateBerhasil`)
  }
  assert.ok(baca('../server/lib/alerts.ts').includes('@ykkkkkoo'), 'footer ajakan @ykkkkkoo ada')
  assert.ok(baca('../server/lib/alerts.ts').includes('Buka Web ARKXMOTION STUDIO'), 'tombol buka web ada')
})
