// Pesan asli dari server harus sampai ke form login. Sebelum ini semua
// kegagalan (termasuk 403 "menunggu persetujuan admin" dan 502) diratakan
// jadi "Network error", sehingga pengguna tidak tahu apa yang harus dilakukan.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

function stub(status: number, body: string) {
  globalThis.fetch = async () => new Response(body, {
    status,
    headers: { 'Content-Type': status === 200 ? 'application/json' : 'text/plain' },
  })
}

test('login meneruskan pesan error server (akun belum disetujui)', async () => {
  stub(403, JSON.stringify({ error: 'Your account is pending admin approval' }))
  const { useAuthStore } = await import('../src/stores/authStore.js')
  const result = await useAuthStore.getState().login('user@example.com', 'rahasia123')
  assert.equal(result.error, 'Your account is pending admin approval')
})

test('login menjelaskan 429 dan 500 walau respons bukan JSON', async () => {
  const { useAuthStore } = await import('../src/stores/authStore.js')
  stub(429, '<html>rate limited</html>')
  assert.match(String((await useAuthStore.getState().login('user@example.com', 'x')).error), /Terlalu banyak percobaan/)

  stub(502, '<html>bad gateway</html>')
  assert.match(String((await useAuthStore.getState().login('user@example.com', 'x')).error), /HTTP 502/)
})

test('email dikirim dalam huruf kecil', async () => {
  let sentBody = ''
  globalThis.fetch = async (_url, init) => {
    sentBody = String(init?.body ?? '')
    return new Response(JSON.stringify({ error: 'Invalid email or password' }), { status: 401 })
  }
  const { useAuthStore } = await import('../src/stores/authStore.js')
  await useAuthStore.getState().login('  User@Example.COM ', 'x')
  assert.equal(JSON.parse(sentBody).email, 'user@example.com')
})
