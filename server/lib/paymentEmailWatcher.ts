/**
 * Pemantau email notifikasi bank/e-wallet untuk verifikasi pembayaran QRIS.
 *
 * MODE NOTIFIKASI SAJA (P0-11): watcher TIDAK PERNAH meng-approve
 * pembayaran dari email. Email yang cocok dengan baris pending hanya
 * dicatat di payment_verify_log (action `email_match_review`) + notifikasi
 * admin; approve tetap lewat jalur yang punya bukti kuat: poll API VelianPay
 * (tahu persis baris mana yang dibayar), /match-text admin, atau approve
 * admin manual.
 *
 * Alasan: email tidak punya bukti pengirim — `From` bisa dipalsukan siapa
 * saja (tanpa validasi DKIM), dan satu-satunya "bukti" lama hanyalah nominal
 * (amount_total) yang justru terlihat member di halaman top-up-nya sendiri.
 * Siapa pun yang tahu alamat inbox + nominal pending-nya bisa mengirim email
 * "Transfer berhasil Rp 50.137" dan mendapat saldo/Pro/token gratis.
 * Allowlist pengirim bank TIDAK dipakai sebagai gantinya: alur sah di sini
 * adalah user MENERUSKAN notifikasi bank, jadi From-nya alamat user sendiri
 * (bukan domain bank) — allowlist domain bank justru memblokir alur sah,
 * sementara From tetap gampang dipalsukan tanpa DKIM.
 *
 * Alur: inbox menerima email notifikasi transfer masuk (user meneruskan
 * notifikasi dari bank/e-wallet ke inbox ini) → watcher membaca pesan BELUM
 * dibaca tiap 5 menit → ekstrak nominal → cocokkan ke baris top-up pending
 * (read-only) → catat + beri tahu admin.
 *
 * Konfigurasi (.env):
 *   PAYMENT_IMAP_HOST     imap.gmail.com / outlook.office365.com / dll
 *   PAYMENT_IMAP_PORT     default 993
 *   PAYMENT_IMAP_SECURE   default true (SSL)
 *   PAYMENT_IMAP_USER     alamat inbox
 *   PAYMENT_IMAP_PASS     app-password / kata sandi IMAP
 *   PAYMENT_IMAP_ENABLED  'false' untuk mematikan tanpa menghapus kredensial
 *
 * Pesan ditandai \Seen setelah diproses — jadi tidak ada cursor terpisah,
 * dan restart server tidak memproses email yang sama dua kali.
 */
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import db from '../db.js'
import { extractAmounts, findPendingRowForAmount, logPaymentVerify } from './qrisPayment.js'
import { alertWarn } from './alerts.js'

const POLL_MS = 5 * 60 * 1000
/** Email yang tidak mirip notifikasi transaksi diabaikan (promo dsb.). */
const TRANSACTION_RE = /transfer|transaksi|pembayaran|mutasi|masuk|debit|diterima|berhasil|qris|top-?up|payment|received|credited/i

export type PaymentEmailDecision = 'ignore' | 'no_amount' | 'review'

/**
 * Keputusan per pesan — fungsi murni (tanpa I/O) supaya bisa diuji unit.
 * 'review' = email mirip notifikasi transaksi + ada nominal → butuh review
 * admin (TIDAK otomatis approve). Pengirim TIDAK dipercaya: From bisa
 * dipalsukan, jadi keputusan ini sengaja tidak membedakan pengirim.
 */
export function evaluatePaymentEmailMessage(input: {
  from: string
  fromName?: string
  subject: string
  text?: string
  html?: string
}): { decision: PaymentEmailDecision; amounts: number[] } {
  const haystack = `${input.subject} ${input.fromName || ''} ${input.from}`
  if (!TRANSACTION_RE.test(haystack)) return { decision: 'ignore', amounts: [] }
  const body = [input.subject, input.text || '', stripHtml(input.html || '')].join('\n')
  const amounts = extractAmounts(body)
  if (!amounts.length) return { decision: 'no_amount', amounts: [] }
  return { decision: 'review', amounts }
}

/** Notifikasi in-app untuk admin (kolom sama seperti qrisPayment.insertNotification). */
function notifyAdmins(title: string, message: string): void {
  try {
    db.prepare('INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, ?, ?, ?)').run(
      title, message, 'warning', 'admins', null,
    )
  } catch (e) {
    console.warn('[payment-email] Gagal menulis notifikasi admin:', e)
  }
}

/**
 * Klien IMAP minimal yang dipakai watcher — ImapFlow asli memenuhinya secara
 * struktural; test menyuntikkan klien palsu lewat opts.createClient.
 */
export interface ImapClientLike {
  connect(): Promise<void>
  getMailboxLock(mailbox: string): Promise<{ release(): void }>
  fetch(
    query: { seen: boolean },
    opts: { envelope: boolean; source: boolean; uid: boolean },
  ): AsyncIterable<{ uid: number; source?: unknown }>
  messageFlagsAdd(uid: number, flags: string[], opts: { uid: boolean }): Promise<unknown>
  logout(): Promise<void>
}

interface PaymentImapConfig {
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  enabled: boolean
}

export function paymentImapConfig(): PaymentImapConfig {
  return {
    host: (process.env.PAYMENT_IMAP_HOST || '').trim(),
    port: Number(process.env.PAYMENT_IMAP_PORT) || 993,
    secure: String(process.env.PAYMENT_IMAP_SECURE ?? 'true').toLowerCase() !== 'false',
    user: (process.env.PAYMENT_IMAP_USER || '').trim(),
    pass: process.env.PAYMENT_IMAP_PASS || '',
    enabled: String(process.env.PAYMENT_IMAP_ENABLED || '').toLowerCase() !== 'false',
  }
}

export function paymentEmailReady(): boolean {
  const c = paymentImapConfig()
  return c.enabled && !!c.host && !!c.user && !!c.pass
}

function setSetting(key: string, value: string): void {
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(key, value)
  } catch (e) {
    console.warn('[payment-email] Gagal simpan pengaturan:', e)
  }
}

export function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value || ''
}

export interface PaymentEmailStatus {
  ready: boolean
  enabled: boolean
  /** Mode watcher: 'notify_only' — email tidak pernah meng-approve (P0-11). */
  mode: 'notify_only'
  /** Selalu false: auto-approve lewat email dimatikan (P0-11). */
  auto_approve: false
  host: string
  user: string
  last_check_at: string
  last_error: string
  last_result: string
  processed_total: number
}

export function getPaymentEmailStatus(): PaymentEmailStatus {
  const c = paymentImapConfig()
  return {
    ready: paymentEmailReady(),
    enabled: c.enabled,
    mode: 'notify_only',
    auto_approve: false,
    host: c.host,
    user: c.user,
    last_check_at: getSetting('payment_email_last_check'),
    last_error: getSetting('payment_email_last_error'),
    last_result: getSetting('payment_email_last_result'),
    processed_total: Number(getSetting('payment_email_processed') || 0),
  }
}

// Satu siklus koneksi — dicegah tumpang-tindih dengan flag sederhana.
let running = false

export interface CheckResult {
  checked: number
  matched: number
  skipped: number
  error?: string
}

/** Satu kali siklus: baca pesan belum-dibaca, cocokkan (read-only), tandai \Seen. */
export async function checkPaymentEmailOnce(opts?: {
  /** Suntikkan klien IMAP palsu (test). Default: ImapFlow asli. */
  createClient?: (config: { host: string; port: number; secure: boolean; user: string; pass: string }) => ImapClientLike
}): Promise<CheckResult> {
  const result: CheckResult = { checked: 0, matched: 0, skipped: 0 }
  if (!paymentEmailReady()) {
    result.error = 'Email verifikasi belum dikonfigurasi (PAYMENT_IMAP_*)'
    return result
  }
  if (running) {
    result.error = 'Siklus sebelumnya masih berjalan'
    return result
  }
  running = true
  const c = paymentImapConfig()
  // P1-17: verifikasi sertifikat TLS IMAP diaktifkan (default). Jangan
  // kembalikan penonaktifan verifikasi sertifikat — MITM di jalur IMAP
  // bisa menyuntikkan email palsu.
  const client: ImapClientLike = opts?.createClient
    ? opts.createClient({ host: c.host, port: c.port, secure: c.secure, user: c.user, pass: c.pass })
    : new ImapFlow({
        host: c.host,
        port: c.port,
        secure: c.secure,
        auth: { user: c.user, pass: c.pass },
        logger: false,
      })

  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX')
    try {
      // Pesan belum pernah dibaca (belum diproses watcher).
      for await (const msg of client.fetch({ seen: false }, { envelope: true, source: true, uid: true })) {
        result.checked++
        try {
          // source: true diminta di fetch di atas, jadi isinya selalu ada;
          // cast ini mendokumentasikan kontrak itu (gagal parse tetap
          // ditangkap catch di bawah).
          const parsed = await simpleParser(msg.source as Buffer)
          const subject = parsed.subject || ''
          const from = typeof parsed.from?.value?.[0]?.address === 'string' ? String(parsed.from.value[0].address) : ''
          const fromName = parsed.from?.value?.[0]?.name || ''

          const { decision, amounts } = evaluatePaymentEmailMessage({
            from,
            fromName,
            subject,
            text: parsed.text || '',
            html: parsed.html || '',
          })

          // Bukan notifikasi transaksi (promo/newsletter) → lewati.
          if (decision === 'ignore') {
            result.skipped++
            logPaymentVerify({
              action: 'ignored_sender',
              emailFrom: from,
              emailSubject: subject,
              detail: 'Bukan email notifikasi transaksi',
            })
          } else if (decision === 'no_amount') {
            result.skipped++
            logPaymentVerify({
              action: 'no_amount',
              emailFrom: from,
              emailSubject: subject,
              detail: 'Tidak ada nominal terdeteksi di email',
            })
          } else {
            // P0-11: HANYA cocokkan (read-only) untuk review admin — jangan
            // pernah approve dari email. Nominal terbesar dulu: nominal
            // utama transfer biasanya yang paling besar; nominal kecil
            // (biaya) tidak boleh mengambil baris orang lain lebih dulu.
            let candidate: { table: string; id: number; user_id: number } | null = null
            let candidateAmount = 0
            for (const amount of [...amounts].sort((a, b) => b - a)) {
              const row = findPendingRowForAmount(amount)
              if (row) { candidate = row; candidateAmount = amount; break }
            }
            if (candidate) {
              result.matched++
              logPaymentVerify({
                source: 'email',
                refTable: candidate.table,
                refId: candidate.id,
                amount: candidateAmount,
                action: 'email_match_review',
                emailFrom: from,
                emailSubject: subject,
                detail: `Email cocok dengan ${candidate.table}#${candidate.id} (user ${candidate.user_id}) Rp ${candidateAmount.toLocaleString('id-ID')} — MENUNGGU approve admin, tidak otomatis dikredit.`,
              })
              notifyAdmins(
                'Pembayaran masuk via email — butuh review',
                `Email dari ${from || '(pengirim tidak dikenal)'} ("${subject.slice(0, 80)}") cocok dengan ${candidate.table}#${candidate.id} Rp ${candidateAmount.toLocaleString('id-ID')}. Verifikasi & approve manual di panel admin (PayGateMe / match-text).`,
              )
            } else {
              logPaymentVerify({
                source: 'email',
                amount: Math.max(...amounts),
                action: 'email_no_match',
                emailFrom: from,
                emailSubject: subject,
                detail: 'Tidak ada baris pending yang cocok — tidak ada saldo yang dikredit',
              })
            }
          }
        } catch (e: any) {
          result.skipped++
          console.warn('[payment-email] Gagal memproses pesan:', e?.message)
        }
        // Tandai dibaca SETELAH diproses — kalau proses gagal di tengah,
        // pesan tetap terbaca ulang pada siklus berikutnya.
        await client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true })
      }
    } finally {
      lock.release()
    }

    setSetting('payment_email_last_check', new Date().toISOString())
    setSetting('payment_email_last_error', '')
    setSetting('payment_email_last_result', `checked=${result.checked} matched=${result.matched} (butuh review admin) skipped=${result.skipped}`)
    if (result.checked > 0) {
      const total = Number(getSetting('payment_email_processed') || 0) + result.checked
      setSetting('payment_email_processed', String(total))
    }
  } catch (e: any) {
    result.error = String(e?.message || e)
    setSetting('payment_email_last_error', result.error.slice(0, 300))
    // Alert bercooldown (lihat alerts.ts) — gagal IMAP berulang tidak
    // membanjiri webhook admin.
    alertWarn('Email verifikasi pembayaran gagal dicek', { error: result.error.slice(0, 200), host: c.host })
  } finally {
    try { await client.logout() } catch { /* koneksi sudah tutup */ }
    running = false
  }
  return result
}

function stripHtml(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ')
}

/** Jadwal poll internal — dipanggil dari server/index.ts saat boot. */
export function startPaymentEmailWatcher(): () => void {
  if (!paymentEmailReady()) {
    console.log('[payment-email] Nonaktif — isi PAYMENT_IMAP_* di .env untuk mengaktifkan pemantau email.')
    return () => {}
  }
  console.log(`[payment-email] Aktif (mode notifikasi saja — email tidak pernah meng-approve; approve tetap manual/VelianPay) — memantau ${(process.env.PAYMENT_IMAP_USER || '').trim()} tiap ${POLL_MS / 60000} menit.`)
  const timer = setInterval(() => {
    checkPaymentEmailOnce().catch((e) => console.warn('[payment-email] Siklus gagal:', e))
  }, POLL_MS)
  timer.unref?.()
  // Cek pertama ditunda 45 detik supaya server selesai boot dulu.
  const first = setTimeout(() => {
    checkPaymentEmailOnce().catch((e) => console.warn('[payment-email] Siklus awal gagal:', e))
  }, 45_000)
  first.unref?.()
  return () => {
    clearInterval(timer)
    clearTimeout(first)
  }
}
