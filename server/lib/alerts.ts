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

const WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || ''
// Telegram Bot API langsung (jalur utama notifikasi pembayaran):
// TELEGRAM_BOT_TOKEN dari @BotFather + TELEGRAM_CHAT_ID chat admin/group tujuan.
const TELEGRAM_BOT_TOKEN = () => (process.env.TELEGRAM_BOT_TOKEN || '').trim()
const TELEGRAM_CHAT_ID = () => (process.env.TELEGRAM_CHAT_ID || process.env.ALERT_TELEGRAM_CHAT_ID || '').trim()
const SERVER_NAME = process.env.SERVER_NAME || 'arkxmotion-studio'

// Cooldown: don't spam same alert within 5 minutes
const cooldowns = new Map<string, number>()
const COOLDOWN_MS = 5 * 60 * 1000

// ── Send alert ────────────────────────────────────────────────
async function sendAlert(title: string, message: string, level: 'error' | 'warn' | 'info' = 'error') {
  // Prioritas 1: Telegram Bot API langsung ke chat admin.
  const botToken = TELEGRAM_BOT_TOKEN()
  const chatId = TELEGRAM_CHAT_ID()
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
/**
 * Info biasa (tanpa cooldown) untuk kejadian yang bukan error — mis. ada
 * pembayaran QRIS masuk. Kalau webhook belum diset, cukup dicatat ke log.
 */
export function alertInfo(title: string, details?: Record<string, any>) {
  const message = details
    ? Object.entries(details).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'No additional details'
  sendAlert(title, message, 'info')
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
  sendAlert(`✅ RECOVERED: ${title}`, message, 'info')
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

  // Check upstream APIs (fast probe, 5s timeout)
  for (const [name, url] of Object.entries(upstreams)) {
    if (url === 'internal') continue
    try {
      const start = Date.now()
      const ac = new AbortController()
      const tid = setTimeout(() => ac.abort(), 5000)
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
  }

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
