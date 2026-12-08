import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ARKX_MUSE_LOGIN_DONE,
  ARKX_MUSE_LOGIN_FAILED,
  ARKX_MUSE_LOGIN_START,
  BROWSER_LOGIN_TIMEOUT_MS,
  browserLoginFailureText,
  buildBrowserLoginStartMessage,
  createBrowserLoginRequestId,
  parseBrowserLoginMessage,
} from '../src/lib/maamBrowserLogin.ts'

test('buildBrowserLoginStartMessage: bentuk pesan START + alias opsional', () => {
  const msg = buildBrowserLoginStartMessage('req-1', 'akun saya')
  assert.equal(msg.type, ARKX_MUSE_LOGIN_START)
  assert.equal(msg.requestId, 'req-1')
  assert.equal(msg.provider, 'muse')
  assert.equal(msg.aliasHint, 'akun saya')

  const tanpaAlias = buildBrowserLoginStartMessage('req-2')
  assert.equal(tanpaAlias.aliasHint, undefined)
  assert.equal('aliasHint' in tanpaAlias, false)
})

test('createBrowserLoginRequestId: unik dan tidak kosong', () => {
  const a = createBrowserLoginRequestId()
  const b = createBrowserLoginRequestId()
  assert.ok(a.length > 0)
  assert.notEqual(a, b)
})

test('parseBrowserLoginMessage: DONE valid dikenali', () => {
  const out = parseBrowserLoginMessage({
    type: ARKX_MUSE_LOGIN_DONE,
    requestId: 'req-1',
    cookies: 'session=abc123456789; lain=xyz987654321',
    count: 2,
  })
  assert.deepEqual(out, {
    kind: 'done',
    requestId: 'req-1',
    cookies: 'session=abc123456789; lain=xyz987654321',
    count: 2,
  })
})

test('parseBrowserLoginMessage: DONE tidak valid ditolak', () => {
  // Cookie terlalu pendek / kosong — bukan hasil capture yang sah.
  assert.equal(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_DONE, requestId: 'r', cookies: 'a=b', count: 1 }),
    null,
  )
  assert.equal(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_DONE, requestId: 'r', cookies: 'session=abc123456789', count: 0 }),
    null,
  )
  assert.equal(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_DONE, cookies: 'session=abc123456789', count: 1 }),
    null,
  )
  // Isi cookie tidak boleh bocor ke mana pun lewat parser — parser hanya
  // mengembalikan pesan, tanpa mencatat isinya.
  assert.equal(parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_DONE, requestId: 'r', cookies: 42, count: 1 }), null)
})

test('parseBrowserLoginMessage: FAILED dikenali, reason tak dikenal jadi unknown', () => {
  assert.deepEqual(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_FAILED, requestId: 'req-9', reason: 'cancelled' }),
    { kind: 'failed', requestId: 'req-9', reason: 'cancelled' },
  )
  assert.deepEqual(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_FAILED, requestId: 'req-9', reason: 'alasan-aneh' }),
    { kind: 'failed', requestId: 'req-9', reason: 'unknown' },
  )
  assert.deepEqual(
    parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_FAILED, requestId: 'req-9' }),
    { kind: 'failed', requestId: 'req-9', reason: 'unknown' },
  )
})

test('parseBrowserLoginMessage: pesan lain diabaikan', () => {
  assert.equal(parseBrowserLoginMessage(null), null)
  assert.equal(parseBrowserLoginMessage('teks'), null)
  assert.equal(parseBrowserLoginMessage({ type: 'ARKX_MUSE_PONG' }), null)
  assert.equal(parseBrowserLoginMessage({ type: ARKX_MUSE_LOGIN_START, requestId: 'r' }), null)
  assert.equal(parseBrowserLoginMessage({}), null)
})

test('browserLoginFailureText: semua reason punya teks Indonesia', () => {
  for (const reason of ['cancelled', 'timeout', 'already_running', 'no_cookies', 'tab_error', 'unknown'] as const) {
    const text = browserLoginFailureText(reason)
    assert.ok(text.length > 10, reason)
    // Tidak ada teks Inggris mentah yang lolos ke UI.
    assert.doesNotMatch(text, /failed|error|timeout/i, reason)
  }
})

test('BROWSER_LOGIN_TIMEOUT_MS: 10 menit', () => {
  assert.equal(BROWSER_LOGIN_TIMEOUT_MS, 10 * 60 * 1000)
})
