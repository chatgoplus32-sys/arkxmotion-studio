// Webhook bot Telegram @ARKXMOTIONStdio_bot.
//
// Keamanan: endpoint ini publik, jadi SEMUA update wajib membawa header
// X-Telegram-Bot-Api-Secret-Token yang cocok. Tanpa secret terkonfigurasi
// endpoint menolak (fail closed) supaya tidak ada yang bisa memasukkan job
// atas nama member lain.
import { Router } from 'express'
import db from '../db.js'
import { enqueue, QueueLimitError } from '../lib/nexabotGlobalQueue.js'

const router = Router()

const BASE = () => (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')

/**
 * Kirim balasan bot. Koneksi VPS→Telegram pernah gagal sesaat ("fetch failed"
 * / timeout), jadi dicoba dua kali dengan timeout 15 detik: cukup untuk
 * menyelamatkan satu hiccup tanpa membuat Telegram menunggu terlalu lama.
 */
async function sendMessage(chatId: number, text: string, keyboard?: unknown): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return
  const body = JSON.stringify({
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: keyboard } : {}),
  })
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(15_000),
      })
      if (res.ok) return
      console.warn(`[telegram-webhook] Telegram HTTP ${res.status} (percobaan ${attempt}/2)`)
    } catch (error: any) {
      console.warn(`[telegram-webhook] gagal mengirim balasan (percobaan ${attempt}/2):`, error?.message || error)
    }
  }
}

function menuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '🎬 Generate', web_app: { url: `${BASE()}/` } },
        { text: '🔐 Login', web_app: { url: `${BASE()}/login` } },
      ],
      [{ text: '📊 Aktivitas Saya', web_app: { url: `${BASE()}/my-generation-activity` } }],
    ],
  }
}

/** Chat yang sudah menekan /generate dan menunggu prompt berikutnya. */
const awaitPrompt = new Map<number, number>()
const AWAIT_PROMPT_TTL_MS = 10 * 60 * 1000

/** Buat job dari prompt. Hanya untuk chat id yang tertaut. */
async function jalankanGenerate(chatId: number, prompt: string): Promise<void> {
  const user = db.prepare('SELECT id FROM users WHERE telegram_user_id = ?').get(String(chatId)) as { id: number } | undefined
  if (!user) {
    return sendMessage(chatId, 'Akun Telegram ini belum tertaut. Login di web, lalu hubungkan Telegram di pengaturan akun.', {
      inline_keyboard: [[{ text: '🔐 Buka Login', web_app: { url: `${BASE()}/login` } }]],
    })
  }
  try {
    const { jobId } = enqueue({
      userId: user.id,
      model: 't2v',
      payload: { mode: 't2v', prompt },
      idempotencyKey: `tg-${chatId}-${Date.now()}`,
    })
    return sendMessage(chatId, `✅ Masuk antrean #${jobId}. Hasil muncul di ${BASE()}/my-generation-activity`)
  } catch (error) {
    const message = error instanceof QueueLimitError ? error.message : 'Antrean sedang tidak bisa menerima job. Coba lagi nanti.'
    return sendMessage(chatId, message)
  }
}

async function handleMessage(chatId: number, text: string): Promise<void> {
  // Prompt lanjutan dari mode "Generate" di chat (bukan perintah).
  const menunggu = awaitPrompt.get(chatId)
  if (menunggu && Date.now() - menunggu < AWAIT_PROMPT_TTL_MS && text && !text.startsWith('/')) {
    awaitPrompt.delete(chatId)
    return jalankanGenerate(chatId, text)
  }
  if (text.startsWith('/')) awaitPrompt.delete(chatId)

  if (!text || text === '/start' || text === '/menu') {
    return sendMessage(
      chatId,
      'Selamat datang di ARKXMOTION STUDIO 🎬\nPilih menu di bawah, atau ketik /generate <prompt> untuk membuat video.',
      menuKeyboard(),
    )
  }

  if (text.startsWith('/login')) {
    return sendMessage(chatId, 'Buka halaman login, lalu hubungkan Telegram dari pengaturan akun.', {
      inline_keyboard: [[{ text: '🔐 Buka Login', web_app: { url: `${BASE()}/login` } }]],
    })
  }

  if (text.startsWith('/generate')) {
    const prompt = text.replace(/^\/generate(@\w+)?\s*/i, '').trim()
    if (!prompt) {
      // Mode interaktif: pesan teks berikutnya dianggap prompt (TTL 10 menit).
      awaitPrompt.set(chatId, Date.now())
      return sendMessage(chatId, 'Kirim prompt video yang ingin dibuat. Contoh: kucing astronot di bulan')
    }
    return jalankanGenerate(chatId, prompt)
  }

  return sendMessage(chatId, 'Perintah yang tersedia: /start, /menu, /login, /generate <prompt>', menuKeyboard())
}

router.post('/', (req, res) => {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || ''
  if (!secret || req.headers['x-telegram-bot-api-secret-token'] !== secret) {
    return res.status(401).json({ ok: false })
  }
  // Telegram cukup tahu update diterima; pemrosesan tidak boleh menahan request.
  res.json({ ok: true })

  const message = (req.body as any)?.message
  const chatId = Number(message?.chat?.id)
  if (!chatId) return
  const text = String(message.text || '').trim()
  handleMessage(chatId, text).catch((error) => {
    console.error('[telegram-webhook]', error?.message || error)
  })
})

export default router
