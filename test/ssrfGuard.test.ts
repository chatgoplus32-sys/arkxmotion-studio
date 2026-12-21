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
