// ─── Cek limit token Kie AI (probe + Cek Semua) ─────────────────────────────
// Yang diuji di sini:
//   1. Probe sukses: angka kredit mentah di `data` terbaca.
//   2. 401/403 → token ditolak permanen; 402 → kredit 0; 429 → transient.
//   3. Kegagalan jaringan transient (ECONNRESET) di-retry lalu sukses.
//   4. Kegagalan jaringan persisten → pesan berisi penyebab asli dari
//      err.cause (kode + pesan), bukan sekadar "fetch failed".
//   5. Timeout (AbortSignal) dianggap transient dan di-retry.
//   6. Error non-transient tidak di-retry.
//   7. Cek Semua: satu token yang gagal jaringan TIDAK menggagalkan batch —
//      hasil per token tetap tercatat (200 + results lengkap).
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-kie-pool-check-${process.pid}-${Date.now()}.db`)

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-jwt-secret-kie-pool-check'
process.env.JWT_SECRET = JWT_SECRET
delete process.env.KIE_MASTER_API_KEY

const db = (await import('../server/db.js')).default as any
const adminRoutes = (await import('../server/routes/admin.js')).default
const {
  kieProbePoolToken,
  isTransientKieNetworkError,
  describeKieNetworkError,
  kiePoolAddBulk,
  kiePoolCandidates,
  kiePoolCheckAllRunning,
  kiePoolDeleteAll,
  kiePoolList,
  kiePoolRecordCheck,
  kiePoolRememberCheck,
  kiePoolSummary,
  startKiePoolCheckAll,
  kiePoolCheckAllProgress,
} = await import('../server/lib/kiePool.js')

const ADMIN_ID = 1
const adminToken = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/admin', adminRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Admin Uji', 'admin', 1)").run(ADMIN_ID, 'admin@test.local')
})

beforeEach(() => {
  delete process.env.KIE_MASTER_API_KEY
  kiePoolDeleteAll() // sekalian membuang cache hasil cek antar-test
  db.prepare('DELETE FROM kie_task_token').run()
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

const realFetch = globalThis.fetch

/** Mock fetch upstream Kie; request ke server lokal diteruskan ke fetch asli. */
function mockKieFetch(handler: (url: string, init: any) => unknown) {
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    if (url.startsWith(base)) return realFetch(input, init)
    return handler(url, init)
  }) as typeof fetch
  return () => {
    globalThis.fetch = realFetch
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function networkError(code: string, message: string): TypeError {
  const err = new TypeError('fetch failed') as any
  const cause = new Error(message) as any
  cause.code = code
  cause.name = 'SocketError'
  err.cause = cause
  return err
}

async function tungguCheckAllSelesai(timeoutMs = 15000) {
  const mulai = Date.now()
  while (Date.now() - mulai < timeoutMs) {
    const res = await realFetch(`${base}/api/admin/kie/pool/check-all`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    const data = await res.json() as any
    if (!data.checkProgress?.running) return data
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('check-all tidak selesai tepat waktu')
}

test('probe sukses: angka kredit mentah di data terbaca', async () => {
  const restore = mockKieFetch(() => jsonResponse({ code: 200, msg: 'success', data: 80 }))
  try {
    const hasil = await kieProbePoolToken('key-ok-1')
    assert.equal(hasil.ok, true)
    assert.equal(hasil.creditBalance, 80)
    assert.match(hasil.message, /80/)
  } finally {
    restore()
  }
})

test('probe 401 → token ditolak permanen (rejected)', async () => {
  const restore = mockKieFetch(() => jsonResponse({ code: 401, msg: 'invalid key' }))
  try {
    const hasil = await kieProbePoolToken('key-bad-1')
    assert.equal(hasil.ok, false)
    assert.equal(hasil.rejected, true)
    assert.match(hasil.message, /401/)
  } finally {
    restore()
  }
})

test('probe 402 → kredit 0, bukan rejected', async () => {
  const restore = mockKieFetch(() => jsonResponse({ code: 402, msg: 'Insufficient credits' }))
  try {
    const hasil = await kieProbePoolToken('key-empty-1')
    assert.equal(hasil.ok, false)
    assert.equal(hasil.creditBalance, 0)
    assert.equal(hasil.rejected, false)
  } finally {
    restore()
  }
})

test('probe 429 → transient, bukan rejected', async () => {
  const restore = mockKieFetch(() => jsonResponse({ code: 429, msg: 'rate limited' }))
  try {
    const hasil = await kieProbePoolToken('key-rate-1')
    assert.equal(hasil.ok, false)
    assert.equal(hasil.transient, true)
    assert.match(hasil.message, /429/)
  } finally {
    restore()
  }
})

test('probe: ECONNRESET di-retry lalu sukses', async () => {
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    if (calls <= 2) throw networkError('ECONNRESET', 'read ECONNRESET')
    return jsonResponse({ code: 200, msg: 'success', data: 80 })
  })
  try {
    const hasil = await kieProbePoolToken('key-flaky-1')
    assert.equal(calls, 3)
    assert.equal(hasil.ok, true)
    assert.equal(hasil.creditBalance, 80)
  } finally {
    restore()
  }
})

test('probe: kegagalan jaringan persisten → pesan berisi penyebab asli dari err.cause', async () => {
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    throw networkError('ECONNRESET', 'read ECONNRESET')
  })
  try {
    const hasil = await kieProbePoolToken('key-dead-1')
    assert.equal(calls, 3, '2 retry setelah percobaan pertama')
    assert.equal(hasil.ok, false)
    assert.equal(hasil.transient, true)
    assert.match(hasil.message, /ECONNRESET/, 'kode penyebab ada di pesan')
    assert.match(hasil.message, /read ECONNRESET/, 'pesan penyebab ada di pesan')
    assert.notEqual(hasil.message, 'Gagal terhubung ke Kie AI: fetch failed — coba lagi', 'bukan sekadar "fetch failed" polos')
  } finally {
    restore()
  }
})

test('probe: timeout dianggap transient dan di-retry', async () => {
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    if (calls === 1) {
      const err = new Error('The operation was aborted due to timeout') as any
      err.name = 'TimeoutError'
      err.code = 23
      throw err
    }
    return jsonResponse({ code: 200, msg: 'success', data: 55 })
  })
  try {
    const hasil = await kieProbePoolToken('key-slow-1')
    assert.equal(calls, 2)
    assert.equal(hasil.ok, true)
    assert.equal(hasil.creditBalance, 55)
  } finally {
    restore()
  }
})

test('probe: error non-transient tidak di-retry', async () => {
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    throw new Error('boom-test')
  })
  try {
    const hasil = await kieProbePoolToken('key-boom-1')
    assert.equal(calls, 1, 'tidak ada retry untuk error non-transient')
    assert.equal(hasil.ok, false)
    assert.match(hasil.message, /boom-test/)
  } finally {
    restore()
  }
})

test('isTransientKieNetworkError + describeKieNetworkError: klasifikasi penyebab', () => {
  assert.equal(isTransientKieNetworkError(networkError('ECONNRESET', 'read ECONNRESET')), true)
  assert.equal(isTransientKieNetworkError(networkError('UND_ERR_SOCKET', 'other side closed')), true)
  const timeout = new Error('The operation was aborted due to timeout') as any
  timeout.name = 'TimeoutError'
  assert.equal(isTransientKieNetworkError(timeout), true)
  assert.equal(isTransientKieNetworkError(new Error('boom-test')), false)
  assert.match(describeKieNetworkError(networkError('ECONNRESET', 'read ECONNRESET')), /ECONNRESET/)
  assert.match(describeKieNetworkError(timeout), /timeout/i)
})

test('Cek Semua: job latar progresif, satu token gagal tidak menggagalkan batch', async () => {
  kiePoolAddBulk('pool-ok-1\npool-dead-1\npool-ok-2', 'Batch uji')
  const calls: string[] = []
  const restore = mockKieFetch((_url, init) => {
    const auth = String(init?.headers?.Authorization || '')
    const key = auth.replace(/^Bearer\s+/i, '')
    calls.push(key)
    if (key === 'pool-dead-1') throw networkError('ECONNRESET', 'read ECONNRESET')
    return jsonResponse({ code: 200, msg: 'success', data: key === 'pool-ok-1' ? 80 : 40 })
  })
  try {
    const mulai = Date.now()
    const res = await realFetch(`${base}/api/admin/kie/pool/check-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    const awal = await res.json() as any
    assert.equal(res.status, 202, 'POST langsung kembali, tidak menunggu semua probe')
    assert.ok(Date.now() - mulai < 2000, 'POST tidak menahan request')
    assert.equal(awal.checkProgress.total, 3, 'env tidak ikut bila tidak terkonfigurasi')
    const data = await tungguCheckAllSelesai()
    const progress = data.checkProgress
    assert.equal(progress.checked, 3)
    assert.equal(progress.ok, 2, 'dua token sehat tetap sukses')
    assert.equal(progress.failed, 1)
    const values = Object.values(progress.results) as Array<{ ok: boolean; message: string }>
    assert.equal(values.length, 3, 'hasil per token tetap tercatat semua')
    const failedNet = values.filter((v) => !v.ok && /ECONNRESET/.test(v.message))
    assert.equal(failedNet.length, 1, 'token gagal jaringan membawa penyebab asli')
    assert.ok(calls.includes('pool-ok-1') && calls.includes('pool-ok-2'), 'token sehat tetap dipanggil')
    assert.ok(progress.networkFailures >= 1, 'jumlah kegagalan jaringan dilaporkan')
    assert.ok(!JSON.stringify(progress).includes('pool-ok-1'), 'hasil tidak membocorkan token')
  } finally {
    restore()
  }
})

test('Cek Semua kedua sesaat sesudahnya memakai cache singkat tanpa probe ulang', async () => {
  kiePoolAddBulk('cache-ok-1\ncache-ok-2', 'Cache uji')
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    return jsonResponse({ code: 200, msg: 'success', data: 90 })
  })
  try {
    const pertama = startKiePoolCheckAll({ pacingMs: 0, cacheTtlMs: 45_000 })
    await pertama.done
    assert.equal(calls, 2)
    const kedua = startKiePoolCheckAll({ pacingMs: 0, cacheTtlMs: 45_000 })
    const progress = await kedua.done
    assert.equal(calls, 2, 'tidak ada probe upstream kedua')
    assert.equal(progress.cached, 2)
    assert.equal(progress.ok, 2)
  } finally {
    restore()
  }
})

test('Cek Semua paralel terbatas: lebih dari 1, tidak melebihi batas worker', async () => {
  const tokens = Array.from({ length: 12 }, (_, i) => `paralel-${i + 1}`).join('\n')
  kiePoolAddBulk(tokens, 'Paralel uji')
  let aktif = 0
  let maksAktif = 0
  const restore = mockKieFetch(async () => {
    aktif++
    maksAktif = Math.max(maksAktif, aktif)
    await new Promise((r) => setTimeout(r, 60))
    aktif--
    return jsonResponse({ code: 200, msg: 'success', data: 70 })
  })
  try {
    const { done } = startKiePoolCheckAll({ concurrency: 4, pacingMs: 0, cacheTtlMs: 0 })
    // Hasil parsial terlihat sebelum job selesai.
    await new Promise((r) => setTimeout(r, 90))
    const parsial = kiePoolCheckAllProgress()
    assert.ok(parsial.checked > 0 && parsial.checked < parsial.total, `progres parsial tampil (${parsial.checked}/${parsial.total})`)
    const progress = await done
    assert.equal(progress.checked, 12)
    assert.equal(progress.ok, 12)
    assert.ok(maksAktif > 1, 'benar-benar paralel')
    assert.ok(maksAktif <= 4, `konkurensi terbatas (maks ${maksAktif})`)
  } finally {
    restore()
  }
})

test('probe: pesan upstream yang memantulkan token disembunyikan', async () => {
  const restore = mockKieFetch(() => jsonResponse({ code: 500, msg: 'bad key secret-key-xyz' }, 500))
  try {
    const hasil = await kieProbePoolToken('secret-key-xyz')
    assert.equal(hasil.ok, false)
    assert.ok(!hasil.message.includes('secret-key-xyz'), 'token tidak bocor ke pesan error')
    assert.match(hasil.message, /disembunyikan/)
  } finally {
    restore()
  }
})

test('Cek Semua cepat: default konkurensi/pacing/cache untuk 400+ token', async () => {
  const mod = await import('../server/lib/kiePool.js')
  assert.ok(mod.KIE_CHECK_ALL_CONCURRENCY >= 12, `konkurensi ${mod.KIE_CHECK_ALL_CONCURRENCY}`)
  assert.ok(mod.KIE_CHECK_ALL_PACING_MS <= 100, `pacing ${mod.KIE_CHECK_ALL_PACING_MS}ms`)
  assert.ok(mod.KIE_CHECK_ALL_CACHE_TTL_MS >= 600_000, `cache ${mod.KIE_CHECK_ALL_CACHE_TTL_MS}ms`)
  // Estimasi kasar 400 token dari pacing saja: jauh di bawah pacing lama 550ms.
  assert.ok(400 * mod.KIE_CHECK_ALL_PACING_MS < 60_000)
})

test('Cek Semua: token bermasalah diprioritaskan, yang baru dicek dilewati dari cache', async () => {
  kiePoolAddBulk('prio-sehat-baru\nprio-ditolak\nprio-belum-dicek', 'Prioritas uji')
  const rows = db.prepare('SELECT id, token FROM kie_master_token ORDER BY id').all() as Array<{ id: number; token: string }>
  const byToken = new Map(rows.map((r) => [r.token, r.id]))
  const now = Date.now()
  db.prepare("UPDATE kie_master_token SET credit_balance = 90, credit_checked_at = ?, status = 'active' WHERE id = ?")
    .run(now, byToken.get('prio-sehat-baru'))
  db.prepare("UPDATE kie_master_token SET status = 'rejected', credit_balance = 0, credit_checked_at = ? WHERE id = ?")
    .run(now - 60 * 60 * 1000, byToken.get('prio-ditolak'))
  const urutan: string[] = []
  const restore = mockKieFetch((_url, init) => {
    const key = String(init?.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
    urutan.push(key)
    return jsonResponse({ code: 200, msg: 'success', data: 75 })
  })
  try {
    const { done } = startKiePoolCheckAll({ concurrency: 1, pacingMs: 0 })
    const progress = await done
    assert.equal(progress.checked, 3)
    assert.equal(progress.cached, 1, 'token sehat yang baru dicek dilewati')
    assert.ok(!urutan.includes('prio-sehat-baru'), 'tidak ada probe untuk token cache')
    assert.deepEqual(urutan, ['prio-ditolak', 'prio-belum-dicek'], 'bermasalah duluan')
    assert.equal(progress.ok, 3)
  } finally {
    restore()
  }
})

test('Cek Semua: 429 diantre ulang dengan pacing melambat, bukan gagal final', async () => {
  kiePoolAddBulk('rl-kena-429\nrl-sehat', 'Rate limit uji')
  let kenaCalls = 0
  const restore = mockKieFetch((_url, init) => {
    const key = String(init?.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
    if (key === 'rl-kena-429') {
      kenaCalls++
      if (kenaCalls === 1) return jsonResponse({ code: 429, msg: 'rate limited' })
    }
    return jsonResponse({ code: 200, msg: 'success', data: 60 })
  })
  try {
    const { done } = startKiePoolCheckAll({ concurrency: 2, pacingMs: 10, cacheTtlMs: 0 })
    const awal = kiePoolCheckAllProgress()
    assert.ok(awal.etaMs !== null && awal.etaMs >= 0, 'estimasi selesai tersedia sejak awal')
    const progress = await done
    assert.equal(progress.checked, 2)
    assert.equal(progress.ok, 2, 'token 429 akhirnya valid sesudah antre ulang')
    assert.equal(progress.failed, 0)
    assert.ok(progress.rateLimited >= 1, 'kejadian 429 dilaporkan')
    assert.equal(kenaCalls, 2)
    assert.ok(progress.pacingMs >= 250, `pacing melambat sesudah 429 (${progress.pacingMs}ms)`)
  } finally {
    restore()
  }
})

// ── Token env kredit habis + kejujuran cache ────────────────────────────────

test('env kredit <= 0: tidak siap pakai di summary/kandidat, masuk cooldown', () => {
  process.env.KIE_MASTER_API_KEY = 'env-kredit-habis'
  kiePoolRecordCheck(0, { ok: true, creditBalance: 0, message: 'Token valid · sisa 0 kredit Kie' })
  const s = kiePoolSummary()
  assert.equal(s.total, 1)
  assert.equal(s.usable, 0, 'env kredit 0 tidak dihitung siap pakai')
  assert.equal(s.cooldown, 1, 'env kredit 0 masuk cooldown')
  assert.ok(!kiePoolCandidates().some((c) => c.id === 0), 'env kredit 0 tidak jadi kandidat relay')

  kiePoolRecordCheck(0, { ok: true, creditBalance: 50, message: 'Token valid · sisa 50 kredit Kie' })
  assert.equal(kiePoolSummary().usable, 1, 'env pulih sesudah kredit terisi')
  assert.equal(kiePoolSummary().cooldown, 0)
  assert.equal(kiePoolCandidates().find((c) => c.id === 0)?.credit, 50)
  delete process.env.KIE_MASTER_API_KEY
})

test('cache seed rejected: tidak dihitung ok, pesan ditolak (bukan valid)', async () => {
  kiePoolAddBulk('cache-ditolak-1', 'Cache ditolak')
  const [row] = kiePoolList()
  db.prepare("UPDATE kie_master_token SET status = 'rejected', credit_balance = 90, credit_checked_at = ? WHERE id = ?")
    .run(Date.now(), row.id)
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    return jsonResponse({ code: 200, msg: 'success', data: 90 })
  })
  try {
    const progress = await startKiePoolCheckAll({ pacingMs: 0 }).done
    assert.equal(calls, 0, 'hasil cache dipakai, tanpa probe ulang')
    assert.equal(progress.cached, 1)
    assert.equal(progress.ok, 0, 'rejected tidak dihitung ok valid')
    assert.equal(progress.failed, 1)
    assert.equal(progress.results[row.id].rejected, true)
    assert.match(progress.results[row.id].message, /ditolak/i)
    assert.doesNotMatch(progress.results[row.id].message, /Token valid/)
  } finally {
    restore()
  }
})

test('cache seed cooldown: tidak dihitung ok valid', async () => {
  kiePoolAddBulk('cache-cooldown-1', 'Cache cooldown')
  const [row] = kiePoolList()
  db.prepare("UPDATE kie_master_token SET status = 'cooldown', cooldown_until = ?, credit_balance = 90, credit_checked_at = ? WHERE id = ?")
    .run(Date.now() + 5 * 60 * 1000, Date.now(), row.id)
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    return jsonResponse({ code: 200, msg: 'success', data: 90 })
  })
  try {
    const progress = await startKiePoolCheckAll({ pacingMs: 0 }).done
    assert.equal(calls, 0)
    assert.equal(progress.ok, 0, 'cooldown tidak dihitung ok valid')
    assert.equal(progress.failed, 1)
    assert.match(progress.results[row.id].message, /cooldown/i)
  } finally {
    restore()
  }
})

test('cache in-memory valid lama tidak menutupi token yang kini rejected', async () => {
  kiePoolAddBulk('cache-basi-1', 'Cache basi')
  const [row] = kiePoolList()
  kiePoolRememberCheck(row.id, {
    ok: true, creditBalance: 90, rejected: false, message: 'Token valid · sisa 90 kredit Kie',
  })
  db.prepare("UPDATE kie_master_token SET status = 'rejected' WHERE id = ?").run(row.id)
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    return jsonResponse({ code: 200, msg: 'success', data: 90 })
  })
  try {
    const progress = await startKiePoolCheckAll({ pacingMs: 0 }).done
    assert.equal(calls, 0)
    assert.equal(progress.ok, 0)
    assert.equal(progress.results[row.id].rejected, true)
    assert.match(progress.results[row.id].message, /ditolak/i)
  } finally {
    restore()
  }
})

test('cache env rejected: tidak ok, pesan ditolak', async () => {
  process.env.KIE_MASTER_API_KEY = 'env-ditolak-1'
  kiePoolRecordCheck(0, { ok: false, rejected: true, creditBalance: 90, message: 'Token ditolak Kie AI (401/403)' })
  let calls = 0
  const restore = mockKieFetch(() => {
    calls++
    return jsonResponse({ code: 200, msg: 'success', data: 90 })
  })
  try {
    const progress = await startKiePoolCheckAll({ pacingMs: 0 }).done
    assert.equal(progress.total, 1)
    assert.equal(calls, 0)
    assert.equal(progress.ok, 0, 'env rejected tidak dihitung ok valid')
    assert.equal(progress.results[0].rejected, true)
    assert.match(progress.results[0].message, /ditolak/i)
    assert.equal(kiePoolSummary().usable, 0)
    assert.equal(kiePoolSummary().rejected, 1)
  } finally {
    restore()
    kiePoolRecordCheck(0, { ok: true, creditBalance: 100, message: 'Token valid' })
    delete process.env.KIE_MASTER_API_KEY
  }
})

test('probe ok kredit 0 di Cek Semua dihitung gagal habis, bukan ok', async () => {
  kiePoolAddBulk('kredit-nol-1', 'Kredit nol')
  const restore = mockKieFetch(() => jsonResponse({ code: 200, msg: 'success', data: 0 }))
  try {
    const progress = await startKiePoolCheckAll({ pacingMs: 0, cacheTtlMs: 0 }).done
    assert.equal(progress.checked, 1)
    assert.equal(progress.ok, 0)
    assert.equal(progress.failed, 1)
    assert.match(Object.values(progress.results)[0].message, /habis/i)
    assert.equal(kiePoolSummary().usable, 0)
  } finally {
    restore()
  }
})

test('kiePoolCheckAllRunning: true selama job jalan (guard clear-all)', async () => {
  kiePoolAddBulk('running-1', 'Running uji')
  const restore = mockKieFetch(async () => {
    await new Promise((r) => setTimeout(r, 80))
    return jsonResponse({ code: 200, msg: 'success', data: 70 })
  })
  try {
    assert.equal(kiePoolCheckAllRunning(), false)
    const { done } = startKiePoolCheckAll({ pacingMs: 0, cacheTtlMs: 0 })
    assert.equal(kiePoolCheckAllRunning(), true)
    await done
    assert.equal(kiePoolCheckAllRunning(), false)
  } finally {
    restore()
  }
})
