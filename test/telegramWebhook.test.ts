// Webhook bot Telegram: menu Mini App, login, dan generate via chat.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import type { AddressInfo } from 'node:net'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-telegram-webhook.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.TELEGRAM_BOT_TOKEN = '123456:bot-uji'
process.env.TELEGRAM_WEBHOOK_SECRET = 'secret-uji'
process.env.APP_URL = 'https://arkxmotion-studio.win'

const db = (await import('../server/db.js')).default as any
const webhookRoutes = (await import('../server/routes/telegramWebhook.js')).default

const app = express()
app.use(express.json())
app.use('/api/telegram/webhook', webhookRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

const sent: any[] = []
let failNextTelegram = false
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any, init: any) => {
  if (String(url).includes('127.0.0.1')) return originalFetch(url, init)
  if (failNextTelegram) {
    failNextTelegram = false
    throw new TypeError('fetch failed')
  }
  sent.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) })
  return new Response('{"ok":true}', { status: 200 })
}

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, telegram_user_id) VALUES (50, 'tg@test.local', 'x', 'TG', 'user', 1, '555')").run()
})

after(async () => {
  globalThis.fetch = originalFetch
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function update(payload: unknown, secret = 'secret-uji'): Promise<number> {
  const res = await fetch(`${base}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify(payload),
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  return res.status
}

const pesan = (chatId: number, text: string) => ({ message: { chat: { id: chatId }, text } })

test('secret salah ditolak dan tidak mengirim balasan', async () => {
  sent.length = 0
  assert.equal(await update(pesan(555, '/start'), 'secret-salah'), 401)
  assert.equal(sent.length, 0)
})

test('/start membalas menu dengan tombol Mini App', async () => {
  sent.length = 0
  assert.equal(await update(pesan(555, '/start')), 200)
  assert.equal(sent.length, 1)
  assert.ok(sent[0].url.startsWith('https://api.telegram.org/bot'))
  assert.equal(sent[0].body.chat_id, 555)
  const buttons = JSON.stringify(sent[0].body.reply_markup)
  assert.ok(buttons.includes('https://arkxmotion-studio.win/'))
  assert.ok(buttons.includes('/login'))
})

test('kegagalan sesaat dikirim ulang, bukan hilang', async () => {
  sent.length = 0
  failNextTelegram = true
  assert.equal(await update(pesan(555, '/start')), 200)
  assert.equal(sent.length, 1, 'percobaan kedua berhasil')
  assert.equal(sent[0].body.chat_id, 555)
})

test('/generate tanpa akun tertaut diminta login dulu', async () => {
  sent.length = 0
  assert.equal(await update(pesan(999, '/generate kucing')), 200)
  assert.match(String(sent[0].body.text), /tertaut/i)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM nexabot_global_job').get() as { n: number }).n, 0)
})

test('/generate tanpa prompt lalu kirim prompt memulai job', async () => {
  sent.length = 0
  await update(pesan(555, '/generate'))
  assert.match(String(sent[0].body.text), /kirim prompt/i)
  await update(pesan(555, 'kucing menari di bulan'))
  const job = db.prepare('SELECT payload_json FROM nexabot_global_job ORDER BY id DESC LIMIT 1').get() as any
  assert.match(job.payload_json, /kucing menari di bulan/)
  assert.match(String(sent[1].body.text), /antrean/i)
})

test('/generate dari chat tertaut masuk antrean', async () => {
  sent.length = 0
  assert.equal(await update(pesan(555, '/generate kucing astronot')), 200)
  const job = db.prepare('SELECT user_id, model, payload_json FROM nexabot_global_job ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(job.user_id, 50)
  assert.match(job.payload_json, /kucing astronot/)
  assert.match(String(sent[0].body.text), /antrean/i)
})
