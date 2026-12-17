// Validasi initData Telegram Mini App. Hanya dipakai untuk login akun yang
// SUDAH tertaut (chat id disimpan di akun) — tidak pernah membuat akun baru.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

const TOKEN = '123456:bot-token-uji'
const { validateInitData } = await import('../server/lib/telegramAuth.js')

const userJson = JSON.stringify({ id: 987654321, first_name: 'Member', username: 'member_uji' })

/** Penandatangan independen mengikuti algoritma resmi Telegram. */
function sign(fields: Record<string, string>, botToken: string): string {
  const dataCheckString = Object.entries(fields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  return crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex')
}

function makeInitData(overrides: Record<string, string> = {}, botToken = TOKEN): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'AAH-query',
    user: userJson,
    ...overrides,
  }
  return new URLSearchParams({ ...fields, hash: sign(fields, botToken) }).toString()
}

test('initData sah diterima dan user terbaca', () => {
  const result = validateInitData(makeInitData(), TOKEN)
  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(result.user.id, '987654321')
    assert.equal(result.user.username, 'member_uji')
  }
})

test('initData yang diubah ditolak', () => {
  const valid = makeInitData()
  const params = new URLSearchParams(valid)
  params.set('user', JSON.stringify({ id: 1, first_name: 'Penyusup' }))
  assert.equal(validateInitData(params.toString(), TOKEN).ok, false)
})

test('token bot yang salah ditolak', () => {
  assert.equal(validateInitData(makeInitData({}, 'token-lain'), TOKEN).ok, false)
})

test('auth_date basi ditolak, yang baru diterima', () => {
  const old = String(Math.floor(Date.now() / 1000) - 3600)
  assert.equal(validateInitData(makeInitData({ auth_date: old }), TOKEN, { maxAgeSeconds: 60 }).ok, false)
  assert.equal(validateInitData(makeInitData({ auth_date: old }), TOKEN, { maxAgeSeconds: 7200 }).ok, true)
})

test('tanpa hash atau user tidak sah ditolak', () => {
  assert.equal(validateInitData('auth_date=1&query_id=x', TOKEN).ok, false)
  assert.equal(validateInitData('', TOKEN).ok, false)
})

test('dokumentasi: akun tidak pernah dibuat otomatis dari Telegram', async () => {
  const fs = await import('node:fs')
  const source = fs.readFileSync(new URL('../server/lib/telegramAuth.ts', import.meta.url), 'utf8')
  assert.ok(!/INSERT\s+INTO\s+users/i.test(source), 'validator tidak boleh menulis akun baru')
})
