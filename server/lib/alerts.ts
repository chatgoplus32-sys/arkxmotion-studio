/**
 * Server alert system — sends alerts via Telegram/Discord webhook.
 *
 * Env vars:
 *   ALERT_WEBHOOK_URL  — Telegram bot URL or Discord webhook URL
 *   ALERT_SECRET       — optional HMAC secret for webhook verification
 *
 * Usage:
 *   import { alertError, alertRecovery, checkHealth } from './alerts.js'
 *   alertError('API timeout', { endpoint: '/api/public/leonardo', upstream: 504 })
 */

import { isMaamEncryptionConfigured } from './maamCrypto.js'
import db from '../db.js'

const WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || ''
// Telegram Bot API langsung (jalur utama notifikasi pembayaran):
// TELEGRAM_BOT_TOKEN dari @BotFather + TELEGRAM_CHAT_ID chat admin/group tujuan.
// Di dalam test runner (npm test — termasuk gerbang deploy di VPS yang
// memuat .env produksi) alert TIDAK PERNAH dikirim ke jaringan: pembayaran
// simulasi di test tidak boleh membanjiri bot Telegram produksi dengan
// notifikasi transaksi uji. Cukup dicatat ke log.
const DI_DALAM_TEST = () =>
  !!process.env.NODE_TEST_CONTEXT && process.env.ARKXMOTION_TEST_ALLOW_ALERTS !== '1'

// Bot pembayaran member (@ARKXNotife_bot): HANYA notifikasi transaksi member
// asli yang ter-approve di web. Alert operasional server (disk, email watcher,
// recovery) memakai bot alert terpisah bila diatur, supaya bot pembayaran
// tidak pernah berisi pesan yang bukan dari aktivitas member.
const TELEGRAM_BOT_TOKEN = () => (process.env.TELEGRAM_BOT_TOKEN || '').trim()
const TELEGRAM_CHAT_ID = () => (process.env.TELEGRAM_CHAT_ID || process.env.ALERT_TELEGRAM_CHAT_ID || '').trim()
const ALERT_TELEGRAM_BOT_TOKEN = () => (process.env.ALERT_TELEGRAM_BOT_TOKEN || '').trim()
const ALERT_TELEGRAM_CHAT_ID = () => (process.env.ALERT_TELEGRAM_CHAT_ID || '').trim()
const SERVER_NAME = process.env.SERVER_NAME || 'arkxmotion-studio'

// Cooldown: don't spam same alert within 5 minutes
const cooldowns = new Map<string, number>()
const COOLDOWN_MS = 5 * 60 * 1000

// ── Send alert ────────────────────────────────────────────────
async function sendAlert(
  title: string,
  message: string,
  level: 'error' | 'warn' | 'info' = 'error',
  /** `pembayaran` = transaksi member (bot pembayaran); `operasional` = kesehatan server. */
  jalur: 'pembayaran' | 'operasional' = 'operasional',
) {
  if (DI_DALAM_TEST()) {
    console.log(`[alert:${level}] ${title}: ${message}`)
    return
  }
  // Prioritas 1: Telegram Bot API langsung ke chat admin.
  const botToken = jalur === 'pembayaran' ? TELEGRAM_BOT_TOKEN() : ALERT_TELEGRAM_BOT_TOKEN()
  const chatId = jalur === 'pembayaran' ? TELEGRAM_CHAT_ID() : ALERT_TELEGRAM_CHAT_ID()
  if (botToken && chatId) {
    const emoji = level === 'error' ? '🔴' : level === 'warn' ? '🟡' : '🟢'
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: `${emoji} ${title}\n\n${message}\n\nServer: ${SERVER_NAME}`,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) console.error('[alert] Telegram Bot API gagal:', res.status, (await res.text()).slice(0, 200))
      return
    } catch (err: any) {
      console.error('[alert] Telegram Bot API error:', err.message)
      // jatuh ke webhook di bawah bila terpasang
    }
  }
  if (!WEBHOOK_URL) {
    console.log(`[alert:${level}] ${title}: ${message}`)
    return
  }

  const emoji = level === 'error' ? '🔴' : level === 'warn' ? '🟡' : '🟢'
  const color = level === 'error' ? 0xff0000 : level === 'warn' ? 0xffaa00 : 0x00ff00

  // Detect Discord vs Telegram
  const isDiscord = WEBHOOK_URL.includes('discord.com')

  try {
    if (isDiscord) {
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [{
            title: `${emoji} ${title}`,
            description: message,
            color,
            timestamp: new Date().toISOString(),
            footer: { text: SERVER_NAME },
          }],
        }),
      })
    } else {
      // Telegram
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `${emoji} *${title}*\n\n${message}\n\n_Server: ${SERVER_NAME}_`,
          parse_mode: 'Markdown',
        }),
      })
    }
  } catch (err: any) {
    console.error('[alert] Failed to send alert:', err.message)
  }
}

// ── Public API ────────────────────────────────────────────────

/** Samarkan identitas client seperti contoh: dua huruf pertama + bintang. */
export function samarkanClient(label: string): string {
  const bersih = String(label || '').trim()
  if (!bersih) return '****'
  const inti = bersih.includes('@') ? bersih.split('@')[0] : bersih.split(/\s+/)[0]
  return `${inti.slice(0, 2)}****`
}

/** Waktu Jakarta format screenshot: 12/12/2026 10:40 WIB. */
export function formatWaktuWib(d: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
  const parts = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]))
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute} WIB`
}

/**
 * Identitas instance pengirim notifikasi generate. Notifikasi "GENERATE
 * BERHASIL" hanya boleh keluar dari instance PRODUKSI
 * (https://arkxmotion-studio.win): instance dev/staging yang menyalin .env
 * produksi (token+chat Telegram ikut) sebelumnya bisa mengirim notifikasi
 * yang tampak seperti transaksi member produksi padahal DB-nya lain
 * (temuan 18 Des 2026). Gerbang: ARKX_INSTANCE eksplisit menang; tanpa itu
 * hanya NODE_ENV=production (dipasang ecosystem PM2 produksi) yang lolos.
 * Dibaca dari env saat dipanggil supaya bisa diuji dan diubah tanpa impor ulang.
 */
export function instanceGenerateProduksi(): boolean {
  const inst = (process.env.ARKX_INSTANCE || '').trim().toLowerCase()
  if (inst) return inst === 'production' || inst === 'prod'
  return (process.env.NODE_ENV || '').trim().toLowerCase() === 'production'
}

/**
 * Notifikasi Telegram "GENERATE BERHASIL" untuk semua generate yang selesai
 * di ARKXMotion Studio (relay save, queue worker, bulk affiliate, Shorts).
 * Format mengikuti contoh reseller: Trx ID, Client tersamar, Model, Harga,
 * Status, Waktu (WIB), ajakan join @ykkkkkoo, dan tombol inline Buka Web.
 * Gagal di sini tidak boleh menggagalkan generate — pemanggil membungkusnya.
 */
export function alertGenerateBerhasil(opts: {
  userId: number
  trxId: string
  model: string
  hargaLabel: string
  clientLabel?: string
}): void {
  let client = opts.clientLabel || ''
  if (!client) {
    try {
      const u = db.prepare('SELECT name, email FROM users WHERE id = ?').get(opts.userId) as { name: string; email: string } | undefined
      client = u?.email || u?.name || ''
    } catch { /* lookup gagal: client tersamar kosong */ }
  }
  const text = [
    '✨ GENERATE BERHASIL',
    '———————————————',
    `🎞️ Trx ID:  ${opts.trxId}`,
    `👤 Client:  ${samarkanClient(client)}`,
    `🎬 Model:  ${opts.model}`,
    `💰 Harga:  ${opts.hargaLabel}`,
    '🔄 Status:  Selesai & Terkirim',
    `🖥️ Instance:  ${SERVER_NAME}`,
    `🗓️ Waktu:  ${formatWaktuWib()}`,
    '———————————————',
    'Ingin join ARKXMOTION STUDIO juga?',
    'Yuk gabung di ARKXMOTION STUDIO hub @ykkkkkoo',
  ].join('\n')
  void kirimTelegramGenerate(text)
}

/**
 * Notifikasi Telegram hasil run tim Multi-Agent (selesai / gagal).
 * Dikirim ke bot generate yang sama dengan notifikasi generate.
 */
export function alertRunGrup(opts: {
  groupName: string
  status: 'done' | 'error'
  prompt: string
  error?: string
}): void {
  const tugas = String(opts.prompt || '').trim().replace(/\s+/g, ' ').slice(0, 120) || '-'
  const text = [
    opts.status === 'done' ? '🧠 RUN TIM SELESAI' : '🔴 RUN TIM GAGAL',
    '———————————————',
    `👥 Tim:  ${opts.groupName}`,
    `📝 Tugas:  ${tugas}`,
    `🖥️ Instance:  ${SERVER_NAME}`,
    ...(opts.status === 'error' ? [`❗ Error:  ${String(opts.error || 'run gagal').slice(0, 160)}`] : []),
    `🗓️ Waktu:  ${formatWaktuWib()}`,
    '———————————————',
    'Buka ARKXMOTION STUDIO untuk meninjau hasilnya.',
  ].join('\n')
  void kirimTelegramGenerate(text)
}

async function kirimTelegramGenerate(text: string): Promise<void> {
  if (DI_DALAM_TEST()) {
    console.log(`[alert:info] notif generate di dalam test runner dilewati`)
    return
  }
  // Hanya instance produksi yang boleh mengirim notifikasi generate —
  // instance dev/staging dengan .env salinan cukup mencatat ke log lokal.
  if (!instanceGenerateProduksi()) {
    console.log('[alert:info] notif generate dari instance non-produksi dilewati')
    return
  }
  // Bot pembayaran (@ARKXNotife_bot) KHUSUS notifikasi pembayaran member —
  // notif generate TIDAK PERNAH jatuh ke sana. Tanpa token+chat khusus
  // generate, notif generate hanya dicatat ke log server.
  const botToken = (process.env.TELEGRAM_BOT_TOKEN_GENERATE || '').trim()
  const chatId = (process.env.TELEGRAM_CHAT_ID_GENERATE || '').trim()
  if (!botToken || !chatId) {
    console.log(`[alert:info] ${text}`)
    return
  }
  // Koneksi VPS→Telegram bisa gagal sesaat ("fetch failed"/timeout): retry sekali.
  const body = JSON.stringify({
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[{ text: '✨ Buka Web ARKXMOTION STUDIO', url: 'https://arkxmotion-studio.win/' }]],
    },
  })
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) return
      console.error(`[alert] Telegram generate gagal (percobaan ${attempt}/2):`, res.status, (await res.text()).slice(0, 200))
    } catch (err: any) {
      console.error(`[alert] Telegram generate error (percobaan ${attempt}/2):`, err.message)
    }
  }
}

/**
 * Info biasa (tanpa cooldown) untuk kejadian yang bukan error — mis. ada
 * pembayaran QRIS masuk. Kalau webhook belum diset, cukup dicatat ke log.
 */
export function alertInfo(title: string, details?: Record<string, any>) {
  const message = details
    ? Object.entries(details).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'No additional details'
  // Satu-satunya pengirim ke bot pembayaran: transaksi member ter-approve.
  sendAlert(title, message, 'info', 'pembayaran')
}

export function alertError(title: string, details?: Record<string, any>) {
  const key = `error:${title}`
  if (cooldowns.has(key) && Date.now() - cooldowns.get(key)! < COOLDOWN_MS) return
  cooldowns.set(key, Date.now())

  const message = details
    ? Object.entries(details).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'No additional details'
  sendAlert(title, message, 'error')
}

export function alertRecovery(title: string, details?: Record<string, any>) {
  const message = details
    ? Object.entries(details).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'Service recovered'
  sendAlert(`✅ RECOVERED: ${title}`, message, 'info', 'operasional')
}

export function alertWarn(title: string, details?: Record<string, any>) {
  const key = `warn:${title}`
  if (cooldowns.has(key) && Date.now() - cooldowns.get(key)! < COOLDOWN_MS) return
  cooldowns.set(key, Date.now())

  const message = details
    ? Object.entries(details).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'No additional details'
  sendAlert(title, message, 'warn')
}

// ── Health check with upstream probing ────────────────────────
export interface HealthCheckResult {
  status: 'ok' | 'degraded' | 'error'
  timestamp: string
  uptime: number
  checks: Record<string, { status: string; latencyMs?: number; error?: string; note?: string }>
}

const upstreams: Record<string, string> = {
  database: 'internal',
  createpulse: 'https://createpulse.online/api/status',
  framia: 'https://api.framia.pro/video/api',
  runninghub: 'https://www.runninghub.ai/enterprise-api/consumerApi',
}

/**
 * Status HTTP yang tetap berarti "service HIDUP" walau probe-nya ditolak:
 * 401/403 butuh kredensial, 404 endpoint probe memang tidak ada, 405 metode
 * HEAD tidak diizinkan, 429 sedang dibatasi. Selama server MENJAWAB, service
 * tidak boleh dilaporkan "degraded" — kalau tidak, /api/health selalu kuning
 * padahal upstreamnya sehat (createpulse 401, framia 404).
 */
const REACHABLE_HTTP = new Set([401, 403, 404, 405, 429])

/**
 * Klasifikasi satu respons probe upstream. Murni (tanpa jaringan/DOM) supaya
 * bisa diuji langsung, termasuk kasus di mana probe naive salah menyebut
 * service sehat sebagai "degraded".
 */
export function classifyProbe(status: number): { status: 'ok' | 'degraded'; note?: string } {
  if (status >= 200 && status < 300) return { status: 'ok' }
  if (REACHABLE_HTTP.has(status)) {
    return { status: 'ok', note: `HTTP ${status} — server menjawab (probe tanpa kredensial)` }
  }
  return { status: 'degraded', note: `HTTP ${status}` }
}

export async function checkHealth(): Promise<HealthCheckResult> {
  const checks: HealthCheckResult['checks'] = {}
  let overallStatus: HealthCheckResult['status'] = 'ok'

  // Check database
  try {
    const db = (await import('../db.js')).default
    db.prepare('SELECT 1').get()
    checks.database = { status: 'ok' }
  } catch (err: any) {
    checks.database = { status: 'error', error: err.message }
    overallStatus = 'error'
  }

  // Kesiapan kunci enkripsi MAAM — sinyal non-sensitif (boolean saja, bukan
  // nilai kunci): tanpa kunci ini simpan cookie MAAM pasti gagal. Sengaja
  // TIDAK mengubah status keseluruhan: ini kesiapan fitur, bukan gangguan
  // kesehatan server, supaya gate deploy yang membaca /api/health tidak
  // ikut merah karenanya.
  checks.maam_encryption = isMaamEncryptionConfigured()
    ? { status: 'ok', note: 'MAAM_ENCRYPTION_KEY terkonfigurasi' }
    : { status: 'degraded', note: 'MAAM_ENCRYPTION_KEY belum dikonfigurasi — simpan cookie MAAM akan gagal' }

  // Probe upstream PARALEL, timeout 3 detik: berurutan 5 detik × 3 membuat
  // /api/health sendiri timeout 15–30 detik saat upstream lambat (kasus
  // nyata 27 Des 2026, monitor mengira web down padahal homepage sehat).
  await Promise.all(Object.entries(upstreams).map(async ([name, url]) => {
    if (url === 'internal') return
    try {
      const start = Date.now()
      const ac = new AbortController()
      const tid = setTimeout(() => ac.abort(), 3000)
      const res = await fetch(url, { method: 'HEAD', signal: ac.signal })
      clearTimeout(tid)
      const latencyMs = Date.now() - start
      const verdict = classifyProbe(res.status)
      checks[name] = { ...verdict, latencyMs }
      if (verdict.status === 'degraded' && overallStatus === 'ok') overallStatus = 'degraded'
    } catch (err: any) {
      checks[name] = { status: 'error', error: err.message }
      if (overallStatus === 'ok') overallStatus = 'degraded'
    }
  }))

  const result: HealthCheckResult = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    checks,
  }

  // Alert on status change
  if (overallStatus === 'error') {
    alertError('Health check failed', {
      status: overallStatus,
      checks: JSON.stringify(checks),
    })
  }

  return result
}
