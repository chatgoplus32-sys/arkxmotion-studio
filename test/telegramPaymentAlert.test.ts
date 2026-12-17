/**
 * SEGEL: notifikasi pembayaran Telegram terpusat — semua pembayaran lunas
 * lewat handleRow (qrisPayment) memicu SATU alertInfo, dan pembuatan
 * checkout memicu notif pending. Pengiriman memakai Telegram Bot API
 * (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) di alerts.ts.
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

test('gateway: pembuatan pembayaran memicu notif pending', () => {
  const s = baca('../server/lib/velianpay.ts')
  assert.ok(s.includes('Pembayaran Baru di Web (menunggu bayar)'), 'notif pending ada di konektor gateway')
  assert.equal((s.match(/Pembayaran Baru di Web/g) || []).length, 1, 'notif pending hanya PayGateMe — VelianPay mati, tidak ada fallback')
  assert.ok(!s.includes("gateway: 'VelianPay'"), 'tidak ada notif gateway VelianPay')
  assert.ok(s.includes('infoUserPending'), 'notif pending harus menyertakan nama+email pembayar')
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
