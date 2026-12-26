// ─── Test ssrfGuard + DNS resolve (P0-6 audit penuh 7 Des 2026) ─────────────
// Cek hostname saja rentan DNS rebinding: domain yang lolos allowlist masih
// bisa resolve ke IP privat. `assertAllowed*Url` harus me-resolve hostname
// dan menolak bila ADA SATU alamat hasil resolve yang privat/internal.
//
// Sandbox/CI: DNS untuk host publik bisa mengembalikan alamat
// 198.18.111.x (benchmarking) — rentang itu sengaja TIDAK diblokir
// (bukan jaringan internal), jadi URL Adobe/CDN yang sah tetap lolos di
// mana pun test ini jalan. Stub di bawah hanya membelokkan host `evil.*`
// ke IP privat; host lain memakai DNS asli.
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import {
  assertAllowedCleanVideoUrl,
  assertAllowedFireflyUrl,
  isAllowedCleanVideoUrl,
  isAllowedFireflyUrl,
  isBlockedResolvedAddress,
} from '../server/lib/ssrfGuard.js'

const originalLookup = dns.lookup

beforeEach(() => {
  ;(dns as any).lookup = async (host: string, opts?: any) => {
    if (host === 'evil.adobe.io') return [{ address: '127.0.0.1', family: 4 }]
    if (host === 'evil.xiaoyaoyou.com') return [{ address: '169.254.169.254', family: 4 }]
    if (host === 'mixed.adobe.io') {
      return [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ]
    }
    // Host sah di-stub ke IP publik tetap: test yang bergantung DNS asli
    // gagal acak saat resolver VPS/CI sedang tidak menjawab (deploy
    // terblokir karena "Domain tidak dapat di-resolve", bukan bug kode).
    if (host === 'firefly-3p.ff.adobe.io' || host === 'rh-hk-images.xiaoyaoyou.com') {
      return [{ address: '93.184.216.34', family: 4 }]
    }
    return (originalLookup as any)(host, opts)
  }
})

after(() => {
  ;(dns as any).lookup = originalLookup
})

test('isBlockedResolvedAddress: loopback/RFC1918/link-local/metadata diblokir, publik lolos', () => {
  for (const bad of ['127.0.0.1', '10.0.0.5', '172.16.4.4', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fc00::1', 'fe80::1', '100.64.0.1']) {
    assert.equal(isBlockedResolvedAddress(bad), true, bad)
  }
  for (const good of ['8.8.8.8', '93.184.216.34', '2001:4860:4860::8888', '198.18.111.191']) {
    assert.equal(isBlockedResolvedAddress(good), false, good)
  }
  // NAT64 64:ff9b::/96: dinilai dari IPv4 yang tertanam, bukan diblokir buta.
  // 64:ff9b::2b98:947a = 43.152.148.122 (publik) → lolos.
  assert.equal(isBlockedResolvedAddress('64:ff9b::2b98:947a'), false, 'NAT64 ke IP publik')
  // 64:ff9b::7f00:1 = 127.0.0.1 dan 64:ff9b::a00:1 = 10.0.0.1 → tetap ditolak.
  assert.equal(isBlockedResolvedAddress('64:ff9b::7f00:1'), true, 'NAT64 ke loopback')
  assert.equal(isBlockedResolvedAddress('64:ff9b::a00:1'), true, 'NAT64 ke RFC1918')
  assert.equal(isBlockedResolvedAddress('64:ff9b::a9fe:a9fe'), true, 'NAT64 ke metadata cloud')
})

test('assertAllowedFireflyUrl: host Adobe yang resolve ke publik → lolos', async () => {
  const url = await assertAllowedFireflyUrl('https://firefly-3p.ff.adobe.io/v2/3p-videos/generate-async')
  assert.equal(url.hostname, 'firefly-3p.ff.adobe.io')
})

test('assertAllowedFireflyUrl: subdomain Adobe yang resolve ke 127.0.0.1 → ditolak (DNS rebinding)', async () => {
  await assert.rejects(() => assertAllowedFireflyUrl('https://evil.adobe.io/v2/x'))
})

test('assertAllowedFireflyUrl: satu dari dua alamat resolve privat → ditolak', async () => {
  await assert.rejects(() => assertAllowedFireflyUrl('https://mixed.adobe.io/v2/x'))
})

test('assertAllowedFireflyUrl: host asing tetap ditolak', async () => {
  await assert.rejects(() => assertAllowedFireflyUrl('https://evil.example.com/x'))
  await assert.rejects(() => assertAllowedFireflyUrl('http://firefly-3p.ff.adobe.io/v2/x'))
})

test('assertAllowedCleanVideoUrl: CDN RunningHub yang resolve ke publik → lolos', async () => {
  const url = await assertAllowedCleanVideoUrl('https://rh-hk-images.xiaoyaoyou.com/abc/output.mp4')
  assert.equal(url.hostname, 'rh-hk-images.xiaoyaoyou.com')
})

test('assertAllowedCleanVideoUrl: subdomain CDN yang resolve ke metadata cloud → ditolak', async () => {
  await assert.rejects(() => assertAllowedCleanVideoUrl('https://evil.xiaoyaoyou.com/v.mp4'))
})

test('assertAllowedCleanVideoUrl: host asing tetap ditolak', async () => {
  await assert.rejects(() => assertAllowedCleanVideoUrl('https://evil.example.com/v.mp4'))
})

test('varian sinkron isAllowed*Url tidak berubah (hanya cek hostname)', () => {
  assert.equal(isAllowedFireflyUrl('https://firefly-3p.ff.adobe.io/v2/x'), true)
  assert.equal(isAllowedFireflyUrl('https://evil.example.com/x'), false)
  assert.equal(isAllowedCleanVideoUrl('https://rh-hk-images.xiaoyaoyou.com/v.mp4'), true)
  assert.equal(isAllowedCleanVideoUrl('https://evil.example.com/v.mp4'), false)
})

// ─── Pinning anti TOCTOU DNS-rebinding ──────────────────────────────────────
// Validasi resolve sekali, fetch biasa resolve lagi: jawaban kedua bisa
// privat. fetchPinned harus menghubungi IP tervalidasi walau hostname-nya
// tidak ada di DNS sama sekali, dengan Host header tetap hostname asli.
import http from 'node:http'
import { fetchPinned, pinnedLookup, resolvePublicAddresses } from '../server/lib/ssrfGuard.js'

test('pinnedLookup hanya mengembalikan alamat tervalidasi, hostname apa pun', async () => {
  const lookup = pinnedLookup([{ address: '93.184.216.34', family: 4 }])
  const semua = await new Promise((resolve, reject) => {
    lookup('rebind.evil.example', { all: true }, (err, addr) => (err ? reject(err) : resolve(addr)))
  })
  assert.deepEqual(semua, [{ address: '93.184.216.34', family: 4 }])
  const satu = await new Promise((resolve, reject) => {
    lookup('rebind.evil.example', {}, (err, addr, family) => (err ? reject(err) : resolve([addr, family])))
  })
  assert.deepEqual(satu, ['93.184.216.34', 4])
})

test('resolvePublicAddresses menolak campuran publik+privat dan fail-closed', async () => {
  await assert.rejects(
    () => resolvePublicAddresses('x.example', async () => [
      { address: '93.184.216.34' },
      { address: '127.0.0.1' },
    ]),
    /tidak diizinkan/,
  )
  await assert.rejects(
    () => resolvePublicAddresses('x.example', async () => { throw new Error('NXDOMAIN') }),
    /tidak dapat di-resolve/,
  )
  assert.deepEqual(
    await resolvePublicAddresses('x.example', async () => [{ address: '93.184.216.34' }]),
    [{ address: '93.184.216.34', family: 4 }],
  )
})

test('fetchPinned menghubungi IP pin, bukan DNS hostname (rebinding tidak berpengaruh)', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end(`host=${req.headers.host}`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = (server.address() as { port: number }).port
    // Hostname .invalid tidak pernah resolve; tanpa pin fetch ini gagal DNS.
    const res = await fetchPinned(
      `http://tidak-ada.invalid:${port}/media.mp4`,
      {},
      [{ address: '127.0.0.1', family: 4 }],
    )
    assert.equal(res.status, 200)
    assert.equal(await res.text(), `host=tidak-ada.invalid:${port}`)
  } finally {
    server.close()
  }
})

// ─── Jalur allowlist lain: pin + revalidasi redirect ───────────────────────
import {
  fetchAllowlistedPinned,
  validateAllowedCleanVideoUrlPin,
  validateAllowedFireflyUrlPin,
} from '../server/lib/ssrfGuard.js'

test('validateAllowed*UrlPin mengembalikan alamat tervalidasi untuk di-pin', async () => {
  const firefly = await validateAllowedFireflyUrlPin('https://firefly-3p.ff.adobe.io/v2/x')
  assert.deepEqual(firefly.addresses, [{ address: '93.184.216.34', family: 4 }])
  const clean = await validateAllowedCleanVideoUrlPin('https://rh-hk-images.xiaoyaoyou.com/a.mp4')
  assert.deepEqual(clean.addresses, [{ address: '93.184.216.34', family: 4 }])
  // Port non-443 di host allowlist ditolak (pemindaian layanan lain).
  await assert.rejects(() => validateAllowedFireflyUrlPin('https://firefly-3p.ff.adobe.io:8443/v2/x'))
  await assert.rejects(() => validateAllowedCleanVideoUrlPin('https://rh-hk-images.xiaoyaoyou.com:8080/a.mp4'))
})

test('fetchAllowlistedPinned: koneksi ter-pin (dispatcher), redirect keluar allowlist ditolak sebelum di-fetch', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; init: any }> = []
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), init: init || {} })
    return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data/' } })
  }) as typeof fetch
  try {
    await assert.rejects(
      () => fetchAllowlistedPinned(
        'https://firefly-3p.ff.adobe.io/v2/x',
        { method: 'POST', headers: { Authorization: 'Bearer x' }, body: '{}' },
        validateAllowedFireflyUrlPin,
      ),
      /tidak diizinkan/,
    )
    assert.equal(calls.length, 1, 'hop redirect di luar allowlist tidak pernah di-fetch')
    assert.ok(calls[0].init.dispatcher, 'fetch hop pertama memakai dispatcher pin-IP')
    assert.equal(calls[0].init.redirect, 'manual')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fetchAllowlistedPinned: redirect 302 POST→GET tanpa body, Authorization dibuang lintas origin', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; init: any }> = []
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), init: init || {} })
    if (calls.length === 1) {
      return new Response(null, { status: 302, headers: { Location: 'https://rh-hk-images.xiaoyaoyou.com/b.mp4' } })
    }
    return new Response('ok', { status: 200 })
  }) as typeof fetch
  try {
    // Validator campuran hanya untuk uji semantik redirect helper.
    const validator = async (raw: string) =>
      raw.includes('adobe.io') ? validateAllowedFireflyUrlPin(raw) : validateAllowedCleanVideoUrlPin(raw)
    const res = await fetchAllowlistedPinned(
      'https://firefly-3p.ff.adobe.io/v2/x',
      { method: 'POST', headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: '{}' },
      validator,
    )
    assert.equal(res.status, 200)
    assert.equal(calls[1].init.method, 'GET')
    assert.equal(calls[1].init.body, undefined)
    assert.equal(calls[1].init.headers.authorization, undefined)
    assert.ok(calls[1].init.dispatcher, 'hop kedua juga ter-pin')
  } finally {
    globalThis.fetch = originalFetch
  }
})
