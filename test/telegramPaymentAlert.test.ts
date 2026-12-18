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

test('bot pembayaran hanya menerima notif member: alert operasional tidak pernah ke bot itu', async () => {
  // Opt-in eksplisit melewati guard test-runner supaya jalur pengiriman bisa
  // diperiksa dengan fetch tiruan (tidak ada yang benar-benar dikirim).
  const alerts = await import('../server/lib/alerts.ts')
  const simpan = {
    allow: process.env.ARKXMOTION_TEST_ALLOW_ALERTS,
    tok: process.env.TELEGRAM_BOT_TOKEN,
    chat: process.env.TELEGRAM_CHAT_ID,
    alertTok: process.env.ALERT_TELEGRAM_BOT_TOKEN,
    alertChat: process.env.ALERT_TELEGRAM_CHAT_ID,
    hook: process.env.ALERT_WEBHOOK_URL,
  }
  const terkirim: string[] = []
  const fetchAsli = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input)
    if (url.includes('api.telegram.org')) terkirim.push(url)
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    process.env.ARKXMOTION_TEST_ALLOW_ALERTS = '1'
    process.env.TELEGRAM_BOT_TOKEN = '111111:payment-bot'
    process.env.TELEGRAM_CHAT_ID = '999'
    delete process.env.ALERT_TELEGRAM_BOT_TOKEN
    delete process.env.ALERT_TELEGRAM_CHAT_ID
    process.env.ALERT_WEBHOOK_URL = ''

    alerts.alertInfo('💰 Pembayaran Masuk — ARKXMOTION STUDIO', { sumber: 'member' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(terkirim.length, 1, 'notif pembayaran member tetap ke bot pembayaran')
    assert.match(terkirim[0], /payment-bot/)

    terkirim.length = 0
    alerts.alertError('Disk VPS hampir penuh', { disk: '90%' })
    alerts.alertWarn('Email verifikasi gagal dicek', { host: 'imap' })
    alerts.alertRecovery('Poller hidup')
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(terkirim.length, 0, 'alert operasional tidak boleh masuk ke bot pembayaran')

    // Bila operator mengatur bot alert terpisah, alert operasional ke sana.
    process.env.ALERT_TELEGRAM_BOT_TOKEN = '222222:ops-bot'
    process.env.ALERT_TELEGRAM_CHAT_ID = '888'
    alerts.alertRecovery('Poller hidup lagi')
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(terkirim.length, 1)
    assert.match(terkirim[0], /ops-bot/)
  } finally {
    globalThis.fetch = fetchAsli
    const set = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    set('ARKXMOTION_TEST_ALLOW_ALERTS', simpan.allow)
    set('TELEGRAM_BOT_TOKEN', simpan.tok)
    set('TELEGRAM_CHAT_ID', simpan.chat)
    set('ALERT_TELEGRAM_BOT_TOKEN', simpan.alertTok)
    set('ALERT_TELEGRAM_CHAT_ID', simpan.alertChat)
    set('ALERT_WEBHOOK_URL', simpan.hook)
  }
})

test('di dalam test runner alertInfo tidak mengirim ke Telegram sama sekali', async () => {
  // Gerbang deploy di VPS menjalankan npm test dengan .env produksi — tanpa
  // guard ini, pembayaran simulasi di test membanjiri bot produksi dengan
  // notifikasi transaksi uji (kasus nyata 18 Des 2026).
  assert.ok(process.env.NODE_TEST_CONTEXT, 'precondition: memang di dalam test runner')
  const alerts = await import('../server/lib/alerts.ts')
  const simpan = {
    tok: process.env.TELEGRAM_BOT_TOKEN,
    chat: process.env.TELEGRAM_CHAT_ID,
    hook: process.env.ALERT_WEBHOOK_URL,
  }
  let panggilanTelegram = 0
  const fetchAsli = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    if (String(input).includes('api.telegram.org')) panggilanTelegram++
    return fetchAsli(input, init)
  }) as typeof fetch
  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456789:AAuji-token-palsu'
    process.env.TELEGRAM_CHAT_ID = '999999'
    alerts.alertInfo('💰 Pembayaran Masuk — ARKXMOTION STUDIO', { sumber: 'uji' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(panggilanTelegram, 0, 'tidak boleh ada panggilan Telegram dari dalam test runner')
  } finally {
    globalThis.fetch = fetchAsli
    if (simpan.tok === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = simpan.tok
    if (simpan.chat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = simpan.chat
    if (simpan.hook === undefined) delete process.env.ALERT_WEBHOOK_URL; else process.env.ALERT_WEBHOOK_URL = simpan.hook
  }
})

test('mailer di dalam test runner tidak mengirim email sungguhan', async () => {
  assert.ok(process.env.NODE_TEST_CONTEXT, 'precondition: memang di dalam test runner')
  const { sendEmail } = await import('../server/mailer.ts')
  const simpan = {
    host: process.env.SMTP_HOST,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  }
  try {
    // SMTP terkonfigurasi penuh pun tidak boleh terkirim dari test runner.
    process.env.SMTP_HOST = 'smtp.example.test'
    process.env.SMTP_USER = 'uji'
    process.env.SMTP_PASS = 'uji'
    const r = await sendEmail({ to: 'siapa@test.dev', subject: 'uji', text: 'isi' })
    assert.equal(r.sent, false)
  } finally {
    if (simpan.host === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = simpan.host
    if (simpan.user === undefined) delete process.env.SMTP_USER; else process.env.SMTP_USER = simpan.user
    if (simpan.pass === undefined) delete process.env.SMTP_PASS; else process.env.SMTP_PASS = simpan.pass
  }
})
