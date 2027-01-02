// Task 3 — health monitor empat session Nexabot.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-session-health.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.NEXABOT_BASE = 'https://nexabot.id'
delete process.env.NEXABOT_MASTER_API_KEY

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth, listSessions } = await import('../server/lib/nexabotSessionManager.js')
const health = await import('../server/lib/nexabotSessionHealth.js')

upsertSession({ id: SESSION_IDS[0], label: 'Cookie', authenticationType: 'cookie', secret: 'session=cookie-satu; theme=dark' })
upsertSession({ id: SESSION_IDS[1], label: 'API', authenticationType: 'api_key', secret: 'api-key-dua', apiKey: 'api-key-dua' })
setHealth(SESSION_IDS[0], 'VALID')
setHealth(SESSION_IDS[1], 'VALID')

const calls: { url: string; init: any }[] = []
const originalFetch = globalThis.fetch
const originalWarn = console.warn
const logs: string[] = []
function stub(status: number, body = '{}', throwError?: unknown) {
  globalThis.fetch = async (url: any, init: any) => {
    calls.push({ url: String(url), init })
    if (throwError) throw throwError
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } })
  }
}
console.warn = (...args: any[]) => { logs.push(args.map(String).join(' ')) }

test('probe cookie memakai /api/v1/credits dan mengirim Cookie', async () => {
  calls.length = 0
  stub(200, '{"credit":10}')
  const result = await health.probeSession(SESSION_IDS[0])
  assert.equal(result.classification, 'VALID')
  assert.ok(calls[0].url.endsWith('/api/v1/credits'))
  assert.ok(calls[0].init.headers.Cookie.includes('cookie-satu'))
  assert.ok(calls[0].init.headers['User-Agent'])
})

test('probe api-key memakai /api/v1/api/credit dan tidak mengirim Cookie', async () => {
  calls.length = 0
  stub(200, '{"credit":10}')
  const result = await health.probeSession(SESSION_IDS[1])
  assert.equal(result.classification, 'VALID')
  assert.ok(calls[0].url.endsWith('/api/v1/api/credit'))
  assert.equal(calls[0].init.headers['x-api-key'], 'api-key-dua')
  assert.equal(calls[0].init.headers.Cookie, undefined)
})

test('401 menandai session UNHEALTHY dan mencatat kode AUTH_FAILURE', async () => {
  setHealth(SESSION_IDS[0], 'VALID')
  stub(401, '{"error":"unauthorized"}')
  const result = await health.probeSession(SESSION_IDS[0])
  assert.equal(result.classification, 'AUTH_FAILURE')
  const view = listSessions().find((s) => s.id === SESSION_IDS[0])!
  assert.equal(view.healthStatus, 'UNHEALTHY')
  assert.equal(view.lastErrorCode, 'AUTH_FAILURE')
})

test('429 dan 503 hanya DEGRADED, tidak UNHEALTHY', async () => {
  for (const [status, expected] of [[429, 'RATE_LIMITED'], [503, 'PROVIDER_UNAVAILABLE']] as const) {
    setHealth(SESSION_IDS[1], 'VALID')
    stub(status, '{"error":"busy"}')
    const result = await health.probeSession(SESSION_IDS[1])
    assert.equal(result.classification, expected)
    assert.equal(result.health, 'DEGRADED')
    assert.notEqual(listSessions().find((s) => s.id === SESSION_IDS[1])!.healthStatus, 'UNHEALTHY')
  }
})

test('timeout dan teks "harus login" diklasifikasikan aman', async () => {
  assert.equal(health.classifyProbe(200, 'Harus login lewat web'), 'REVOKED')
  setHealth(SESSION_IDS[0], 'VALID')
  stub(0, '', new DOMException('timeout', 'TimeoutError'))
  const result = await health.probeSession(SESSION_IDS[0])
  assert.equal(result.health, 'DEGRADED')
  assert.ok(!logs.join('\n').includes('cookie-satu'), 'log tidak boleh memuat kredensial')
})

test('runHealthChecks memeriksa keempat session', async () => {
  upsertSession({ id: SESSION_IDS[2], label: 'Cookie 3', authenticationType: 'cookie', secret: 'session=tiga; theme=dark' })
  upsertSession({ id: SESSION_IDS[3], label: 'API 4', authenticationType: 'api_key', secret: 'api-key-empat', apiKey: 'api-key-empat' })
  calls.length = 0
  stub(200, '{}')
  const results = await health.runHealthChecks()
  assert.equal(results.length, 4)
  // Empat probe kredit; sesi cookie tanpa sinyal paket di body credits
  // juga membaca /api/auth/me untuk masa berlaku (cache per session).
  assert.equal(calls.filter((c) => /\/api\/v1\/(credits|api\/credit)$/.test(c.url)).length, 4)
})

after(() => {
  globalThis.fetch = originalFetch
  console.warn = originalWarn
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})
