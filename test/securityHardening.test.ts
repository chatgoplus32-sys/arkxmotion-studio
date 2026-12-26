import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { validR2ObjectKey } from '../server/routes/publicR2Object.js'
import { assertSafePublicUrl } from '../server/lib/ssrfGuard.js'
import { validateInitData } from '../server/lib/telegramAuth.js'

test('R2 publik: backup DB dan lampiran privat ditolak, media lolos', () => {
  assert.equal(validR2ObjectKey('backups/database/arkxmotion-20261226-010203.db'), null)
  assert.equal(validR2ObjectKey('maam-attachments/1/rahasia.png'), null)
  assert.equal(validR2ObjectKey('videos/123-abc.mp4'), 'videos/123-abc.mp4')
  assert.equal(validR2ObjectKey('videos/../backups/x.db'), null)
})

test('SSRF guard: privat, metadata, port asing, kredensial ditolak', async () => {
  for (const url of [
    'http://127.0.0.1:6000/api/health',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/',
    'https://example.com:2379/',
    'https://user:pass@example.com/',
    'file:///etc/passwd',
  ]) {
    await assert.rejects(() => assertSafePublicUrl(url), undefined, url)
  }
})

test('Telegram initData masa depan ditolak', () => {
  const botToken = 'test-bot-token'
  const authDate = Math.floor(Date.now() / 1000) + 3600
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: 123 }),
  })
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const hash = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex')
  params.set('hash', hash)
  assert.equal(validateInitData(params.toString(), botToken).ok, false)
})
