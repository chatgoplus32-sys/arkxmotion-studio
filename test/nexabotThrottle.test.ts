// ─── Test retry sadar-throttle NexaBot (503 "dibatasi upstream") ─────────────
// 503 throttle dari nexabot.id membawa hitungan mundur di body ("Coba lagi
// dalam ~141s"). Dulu submit langsung gagal dan user menekan Generate lagi —
// yang justru memperbesar window throttle. Sekarang: tunggu sesuai anjuran
// (dipendekkan 3s, min. 5s) lalu submit ulang otomatis.
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  NexabotThrottleError,
  parseNexabotThrottleSeconds,
  runWithNexabotThrottleRetry,
  nexabotPremiumWebTransientFailure,
  runWithNexabotPremiumRetry,
} from '../src/lib/nexabot.js'

afterEach(() => {
})

test('parseNexabotThrottleSeconds membaca hitungan dari body 503', () => {
  const body = '{"ok":false,"error":"Server gambar sedang dibatasi upstream. Coba lagi dalam ~141s."}'
  assert.equal(parseNexabotThrottleSeconds(body), 141)
  assert.equal(parseNexabotThrottleSeconds('Coba lagi dalam 60s.'), 60)
  assert.equal(parseNexabotThrottleSeconds('error lain'), null)
  assert.equal(parseNexabotThrottleSeconds(''), null)
})

test('runWithNexabotThrottleRetry: throttle → tunggu → sukses (fake sleep)', async () => {
  const waits: number[] = []
  let calls = 0
  const result = await runWithNexabotThrottleRetry(
    async () => {
      calls++
      if (calls === 1) throw new NexabotThrottleError(30)
      if (calls === 2) throw new NexabotThrottleError(10)
      return 'video-url'
    },
    {
      onThrottle: (s) => waits.push(s),
      sleep: async (ms) => { waits.push(-ms) }, // negatif = durasi sleep
    },
  )
  assert.equal(result, 'video-url')
  assert.equal(calls, 3)
  // onThrottle dipanggil dengan anjuran upstream
  assert.deepEqual(waits.filter((w) => w > 0), [30, 10])
  // sleep = max(5, s-3) detik
  const sleeps = waits.filter((w) => w < 0).map((w) => -w)
  assert.deepEqual(sleeps, [27000, 7000])
})

test('runWithNexabotThrottleRetry: error lain langsung diteruskan', async () => {
  let calls = 0
  await assert.rejects(
    () =>
      runWithNexabotThrottleRetry(
        async () => {
          calls++
          throw new Error('API key tidak valid')
        },
        { sleep: async () => {} },
      ),
    /API key tidak valid/,
  )
  assert.equal(calls, 1)
})

test('runWithNexabotThrottleRetry: menyerah bila total menunggu melebihi batas', async () => {
  let calls = 0
  await assert.rejects(
    () =>
      runWithNexabotThrottleRetry(
        async () => {
          calls++
          throw new NexabotThrottleError(600)
        },
        { maxTotalMs: 60_000, sleep: async () => {} },
      ),
    /masih dibatasi upstream/,
  )
  assert.equal(calls, 1)
})

test('retry premium-web: kegagalan refund generik sesaat diulang, lainnya tidak', async () => {
  assert.equal(nexabotPremiumWebTransientFailure('ARKX Nxbot job gagal: Generation failed. Your Premium Credit has been refunded — please try again.'), true)
  // Bentuk nyata dari pollNexabotJob (sudah diterjemahkan) — dulu tidak
  // pernah cocok sehingga retry premium tidak pernah jalan.
  assert.equal(nexabotPremiumWebTransientFailure('ARKX Nxbot job gagal: render gagal di upstream dan kredit Premium sudah dikembalikan otomatis (bukan potongan Anda) — coba lagi'), true)
  assert.equal(nexabotPremiumWebTransientFailure('ARKX Nxbot job gagal: render terlalu lama dan dihentikan upstream (kredit premium/saldo sudah dikembalikan otomatis)'), true)
  // Bentuk jamak NexaVids (kasus nyata 25 Des 2026: 4 job i2v gagal di
  // detik ke-91) juga sesaat dan wajib retry:
  assert.equal(nexabotPremiumWebTransientFailure('ARKX Nxbot job gagal: NexaVids generation failed. Your premium credits have been refunded — please try again.'), true)
  assert.equal(nexabotPremiumWebTransientFailure('ARKX Nxbot job gagal: konten ditolak moderasi'), false)
  assert.equal(nexabotPremiumWebTransientFailure(null), false)

  const waits: number[] = []
  let calls = 0
  const result = await runWithNexabotPremiumRetry(
    async () => {
      calls++
      if (calls < 3) throw new Error('ARKX Nxbot job gagal: Generation failed. Your Premium Credit has been refunded — please try again.')
      return 'berhasil'
    },
    { sleep: async (ms) => { waits.push(ms) } },
  )
  assert.equal(result, 'berhasil')
  assert.equal(calls, 3)
  assert.deepEqual(waits, [30_000, 30_000])

  // Error non-transien langsung dilempar tanpa retry.
  let calls2 = 0
  await assert.rejects(
    runWithNexabotPremiumRetry(
      async () => { calls2++; throw new Error('ARKX Nxbot job gagal: prompt ditolak') },
      { sleep: async () => {} },
    ),
    /prompt ditolak/,
  )
  assert.equal(calls2, 1)
})
