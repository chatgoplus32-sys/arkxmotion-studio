// Dukungan Telegram Mini App: aman di luar Telegram dan menyiapkan viewport
// saat dibuka dari bot @ARKXMOTIONStdio_bot.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const { getTelegramWebApp, initTelegramWebApp } = await import('../src/lib/telegramWebApp.js')

after(() => { delete (globalThis as any).window })

test('di luar Telegram tidak melakukan apa pun', () => {
  assert.equal(getTelegramWebApp(), null)
  assert.deepEqual(initTelegramWebApp(), { inTelegram: false, initData: '' })
})

test('di dalam Telegram memanggil ready/expand dan mengembalikan initData', () => {
  const calls: string[] = []
  ;(globalThis as any).window = {
    Telegram: {
      WebApp: {
        initData: 'query_id=abc',
        ready: () => calls.push('ready'),
        expand: () => calls.push('expand'),
      },
    },
  }
  assert.deepEqual(initTelegramWebApp(), { inTelegram: true, initData: 'query_id=abc' })
  assert.deepEqual(calls, ['ready', 'expand'])
})

test('skrip Telegram dimuat sebelum bundle aplikasi', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
  const telegram = html.indexOf('telegram-web-app.js')
  const app = html.indexOf('/src/main.tsx')
  assert.ok(telegram > 0, 'skrip Telegram harus ada')
  assert.ok(telegram < app, 'dimuat sebelum aplikasi')
})
