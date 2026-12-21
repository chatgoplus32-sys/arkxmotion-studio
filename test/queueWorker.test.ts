// ─── Test worker antrean generasi ────────────────────────────────────────────
//
// Pola mengikuti test/adminDeleteUser.test.ts: DB sementara sendiri
// (ARKXMOTION_DB_PATH di-set SEBELUM import db), JWT_SECRET uji, dan
// upstream DIPALSUKAN — tidak ada request ke nexabot.id / api.posbot.web.id
// yang keluar dari test ini. fetch stub disuntikkan ke jalankanTickSekali.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-queue-worker.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-queue-worker'
// Kunci server PALSU untuk test (bukan kredensial asli): worker membacanya
// dari env/app_settings persis seperti di produksi.
process.env.POSBOT_MASTER_API_KEY = 'test-posbot-key-uji'

const db = (await import('../server/db.js')).default as any
const worker = await import('../server/lib/queueWorker.js')

const USER_ID = 1
const now = Date.now()

function seedJob(input: {
  provider: string
  jobId: string
  status?: string
  credentialSource?: string
  serverPoll?: number
  pollMisses?: number
  notifiedAt?: number | null
  prompt?: string
  updatedAt?: number
}) {
  const res = db
    .prepare(
      `INSERT INTO generation_job
       (user_id, provider, job_id, page, prompt, status, credential_source, server_poll, poll_misses, notified_at, created_at, updated_at)
       VALUES (?, ?, ?, 'motion', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      USER_ID,
      input.provider,
      input.jobId,
      input.prompt || '',
      input.status || 'pending',
      input.credentialSource ?? 'server',
      input.serverPoll ?? 1,
      input.pollMisses ?? 0,
      input.notifiedAt ?? null,
      now - 600_000,
      input.updatedAt ?? now - 600_000,
    )
  return Number(res.lastInsertRowid)
}

function bacaJob(jobId: string) {
  return db.prepare('SELECT * FROM generation_job WHERE job_id = ?').get(jobId) as any
}

function hitungNotifikasi(userId = USER_ID) {
  return (db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(userId) as { n: number }).n
}

/** fetch palsu: handler menerima (url, init) dan mengembalikan { status, ok, json }. */
function fetchPalsu(handler: (url: string, init: any) => { status: number; body: unknown }) {
  const panggilan: { url: string; init: any }[] = []
  const fn = (async (url: string, init: any) => {
    panggilan.push({ url, init })
    const { status, body } = handler(url, init)
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }
  }) as unknown as typeof fetch
  return { fn, panggilan }
}

before(() => {
  db.prepare(`INSERT INTO users (id, email, password, name, role, approved) VALUES (?, 'u@test.local', 'x', 'User Uji', 'user', 1)`).run(USER_ID)
  // Satu akun server NexaBot PALSU (api key uji) supaya serverAccounts() tidak kosong.
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('nexabot_master_accounts', ?)`)
    .run(JSON.stringify([{ id: 'acc_uji', label: 'Akun uji', api_key: 'test-nexabot-key-uji' }]))
})

after(async () => {
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('petakanStatusNexabot: completed/failed/berjalan/tidak-dikenal', () => {
  const p = (obj: unknown) => worker.petakanStatusNexabot(JSON.stringify(obj))
  assert.equal(p({ job: { status: 'completed' } }), 'selesai')
  assert.equal(p({ status: 'success' }), 'selesai')
  assert.equal(p({ job: { status: 'completed_with_error' } }), 'selesai')
  assert.equal(p({ job: { status: 'failed' } }), 'gagal')
  assert.equal(p({ status: 'cancelled' }), 'gagal')
  assert.equal(p({ job: { status: 'processing' } }), 'berjalan')
  assert.equal(p({ job: { status: 'queued' } }), 'berjalan')
  assert.equal(p({}), 'sementara')
  assert.equal(worker.petakanStatusNexabot(''), 'sementara')
  assert.equal(worker.petakanStatusNexabot('bukan-json'), 'sementara')
})

test('petakanStatusPosbot: completed membawa result_url, failed membawa error', () => {
  const ok = worker.petakanStatusPosbot({ status: 'completed', result_url: 'https://cdn/contoh.mp4' })
  assert.equal(ok.keadaan, 'selesai')
  assert.equal(ok.resultUrl, 'https://cdn/contoh.mp4')
  const gagal = worker.petakanStatusPosbot({ status: 'failed', error: 'saldo habis' })
  assert.equal(gagal.keadaan, 'gagal')
  assert.match(gagal.error || '', /saldo habis/)
  assert.equal(worker.petakanStatusPosbot({ status: 'processing', progress: 40 }).keadaan, 'berjalan')
  assert.equal(worker.petakanStatusPosbot({}).keadaan, 'sementara')
})

test('transisi yang dilaporkan klien diberitahu SEKALI saja (idempoten)', () => {
  seedJob({ provider: 'nexabot', jobId: 'job-klien-1', status: 'done', credentialSource: 'client', prompt: 'video kucing' })
  const sebelum = hitungNotifikasi()
  const dibuat1 = worker.beritahuTransisiKlien()
  assert.equal(dibuat1, 1)
  assert.equal(hitungNotifikasi(), sebelum + 1)
  const notif = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(USER_ID) as any
  assert.equal(notif.type, 'success')
  assert.equal(notif.link, '/queue')
  assert.match(notif.message, /video kucing/)
  assert.notEqual(bacaJob('job-klien-1').notified_at, null)
  // Tick kedua: tidak ada notifikasi baru.
  assert.equal(worker.beritahuTransisiKlien(), 0)
  assert.equal(hitungNotifikasi(), sebelum + 1)
})

test('worker: job PosBot kunci-server selesai → done + result_url + notifikasi', async () => {
  seedJob({ provider: 'posbot', jobId: 'pb-100', prompt: 'iklan sepatu' })
  const { fn, panggilan } = fetchPalsu((url) => {
    assert.match(url, /api\.posbot\.web\.id\/api\/v1\/status\/pb-100/)
    return { status: 200, body: { status: 'completed', result_url: 'https://cdn/pb-100.mp4' } }
  })
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.selesai, 1)
  const job = bacaJob('pb-100')
  assert.equal(job.status, 'done')
  assert.equal(job.result_url, 'https://cdn/pb-100.mp4')
  assert.notEqual(job.notified_at, null)
  const notif = db.prepare("SELECT * FROM notifications WHERE user_id = ? AND type = 'success' ORDER BY id DESC LIMIT 1").get(USER_ID) as any
  assert.ok(notif, 'notifikasi selesai harus ada')
  assert.match(notif.message, /iklan sepatu/)
  assert.equal(panggilan.length, 1)
})

test('worker: job NexaBot kunci-server selesai → done, result_url tetap kosong (disimpan klien)', async () => {
  seedJob({ provider: 'nexabot', jobId: 'nx-200', prompt: 'animasi logo' })
  const { fn, panggilan } = fetchPalsu((url, init) => {
    assert.match(url, /nexabot\.id\/api\/v1\/jobs\/nx-200/)
    assert.equal(init.headers['x-api-key'], 'test-nexabot-key-uji')
    return { status: 200, body: { job: { status: 'completed' } } }
  })
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.selesai, 1)
  const job = bacaJob('nx-200')
  assert.equal(job.status, 'done')
  assert.equal(job.result_url, '')
  assert.equal(panggilan.length, 1)
})

test('worker: job NexaBot selesai difinalisasi server (unduh session → bersih → simpan)', async () => {
  seedJob({ provider: 'nexabot', jobId: 'nx-final-1', prompt: 'animasi bersih' })
  const { fn } = fetchPalsu((url) => {
    assert.match(url, /nexabot\.id\/api\/v1\/jobs\/nx-final-1/)
    return { status: 200, body: { job: { status: 'completed' } } }
  })
  const terlihat: { bersihDari?: number[]; simpanDari?: number[] } = {}
  const deps = {
    unduhOmni: async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'video/mp4' } }),
    unduhVeo: async () => null,
    bersihkan: async (buf: Buffer) => {
      terlihat.bersihDari = [...buf]
      return { buffer: Buffer.from([9, 9]), applied: true, via: 'gemini-exact' as const }
    },
    simpan: async (buf: Buffer) => {
      terlihat.simpanDari = [...buf]
      return 'https://bucket.test.r2.dev/bersih.mp4'
    },
  }
  const hasil = await worker.jalankanTickSekali(fn, deps as any)
  assert.equal(hasil.selesai, 1)
  const job = bacaJob('nx-final-1')
  assert.equal(job.status, 'done')
  assert.equal(job.result_url, 'https://bucket.test.r2.dev/bersih.mp4', 'result_url harus URL tersimpan hasil finalisasi, bukan kosong/upstream')
  assert.deepEqual(terlihat.bersihDari, [1, 2, 3], 'buffer unduhan yang dibersihkan')
  assert.deepEqual(terlihat.simpanDari, [9, 9], 'buffer bersih yang disimpan')
})

test('worker: finalisasi NexaBot jatuh ke unduhan Veo bila Omni menolak', async () => {
  seedJob({ provider: 'nexabot', jobId: 'nx-final-veo', prompt: 'veo bersih' })
  const { fn } = fetchPalsu(() => ({ status: 200, body: { job: { status: 'completed' } } }))
  let veoDipanggil = 0
  const deps = {
    unduhOmni: async () => null,
    unduhVeo: async () => {
      veoDipanggil += 1
      return new Response(new Uint8Array([5]), { headers: { 'content-type': 'video/mp4' } })
    },
    bersihkan: async (buf: Buffer) => ({ buffer: buf, applied: true, via: 'seam-area' as const }),
    simpan: async () => 'https://bucket.test.r2.dev/veo-bersih.mp4',
  }
  const hasil = await worker.jalankanTickSekali(fn, deps as any)
  assert.equal(hasil.selesai, 1)
  assert.equal(veoDipanggil, 1)
  assert.equal(bacaJob('nx-final-veo').result_url, 'https://bucket.test.r2.dev/veo-bersih.mp4')
})

test('worker: job NexaVids ditemukan di /api/premium/jobs bila /jobs dan Veo 404', async () => {
  seedJob({ provider: 'nexabot', jobId: 'nx-nexavids-1', prompt: 'nexavids selesai' })
  const { fn, panggilan } = fetchPalsu((url: string) => {
    if (url.includes('/api/premium/jobs/')) {
      return { status: 200, body: { ok: true, job: { status: 'done', video_url: 'https://cdn.test/nexavids-hasil.mp4' } } }
    }
    return { status: 404, body: { ok: false, error: 'not found' } }
  })
  const deps = {
    unduhOmni: async () => null,
    unduhVeo: async () => null,
    bersihkan: async (buf: Buffer) => ({ buffer: buf, applied: false, via: 'none' as const }),
    simpan: async () => 'https://bucket.test.r2.dev/tidak-dipakai.mp4',
  }
  const hasil = await worker.jalankanTickSekali(fn, deps as any)
  assert.equal(hasil.selesai, 1)
  const job = bacaJob('nx-nexavids-1')
  assert.equal(job.status, 'done')
  assert.equal(job.result_url, 'https://cdn.test/nexavids-hasil.mp4')
  const nvCall = (panggilan as any[]).find((p) => String(p.url || p).includes('/api/premium/jobs/'))
  assert.ok(nvCall, 'endpoint NexaVids harus dipanggil')
})

test('worker: finalisasi NexaBot gagal total → tetap done (resume klien bisa menyimpan)', async () => {
  seedJob({ provider: 'nexabot', jobId: 'nx-final-gagal', prompt: 'tetap done' })
  const { fn } = fetchPalsu(() => ({ status: 200, body: { job: { status: 'completed' } } }))
  const deps = {
    unduhOmni: async () => null,
    unduhVeo: async () => null,
    bersihkan: async (buf: Buffer) => ({ buffer: buf, applied: false, via: 'none' as const }),
    simpan: async () => 'https://bucket.test.r2.dev/tidak-dipakai.mp4',
  }
  const hasil = await worker.jalankanTickSekali(fn, deps as any)
  assert.equal(hasil.selesai, 1)
  const job = bacaJob('nx-final-gagal')
  assert.equal(job.status, 'done')
  assert.equal(job.result_url, '')
})

test('worker: job gagal upstream → failed + notifikasi error', async () => {
  seedJob({ provider: 'posbot', jobId: 'pb-300' })
  const { fn } = fetchPalsu(() => ({ status: 200, body: { status: 'failed', error: 'model ditolak' } }))
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.gagal, 1)
  const job = bacaJob('pb-300')
  assert.equal(job.status, 'failed')
  assert.match(job.last_error, /model ditolak/)
  const notif = db.prepare("SELECT * FROM notifications WHERE user_id = ? AND type = 'error' ORDER BY id DESC LIMIT 1").get(USER_ID) as any
  assert.ok(notif)
})

test('worker: 404 TIDAK PERNAH menandai gagal — 3 miss mematikan polling server', async () => {
  seedJob({ provider: 'posbot', jobId: 'pb-404' })
  const notifSebelum = hitungNotifikasi()
  const { fn, panggilan } = fetchPalsu(() => ({ status: 404, body: {} }))
  for (let tick = 1; tick <= 3; tick++) {
    await worker.jalankanTickSekali(fn)
    const job = bacaJob('pb-404')
    assert.equal(job.status, 'pending', `tick ${tick}: status harus tetap pending`)
    assert.equal(job.poll_misses, tick)
  }
  const job = bacaJob('pb-404')
  assert.equal(job.server_poll, 0, 'setelah 3 miss polling server harus mati')
  assert.equal(hitungNotifikasi(), notifSebelum, 'tidak ada notifikasi untuk 404')
  const sebelum = panggilan.length
  await worker.jalankanTickSekali(fn)
  assert.equal(panggilan.length, sebelum, 'job yang dimatikan tidak boleh dipoll lagi')
})

test('worker: job berkunci pribadi TIDAK PERNAH dipoll upstream', async () => {
  seedJob({ provider: 'posbot', jobId: 'pb-pribadi', credentialSource: 'client' })
  seedJob({ provider: 'nexabot', jobId: 'nx-pribadi', credentialSource: 'client' })
  const { fn, panggilan } = fetchPalsu(() => ({ status: 200, body: { status: 'completed', result_url: 'https://cdn/x.mp4' } }))
  await worker.jalankanTickSekali(fn)
  assert.equal(panggilan.length, 0, 'tidak boleh ada panggilan upstream untuk kunci pribadi')
  assert.equal(bacaJob('pb-pribadi').status, 'pending')
  assert.equal(bacaJob('nx-pribadi').status, 'pending')
})

test('worker: job yang masih dipegang tab hidup dilewati (grace klaim)', async () => {
  // pending tapi updated_at baru 10 detik lalu (< grace 90 detik)
  seedJob({ provider: 'posbot', jobId: 'pb-baru', updatedAt: Date.now() - 10_000 })
  const { fn, panggilan } = fetchPalsu(() => ({ status: 200, body: { status: 'completed', result_url: 'https://cdn/x.mp4' } }))
  await worker.jalankanTickSekali(fn)
  assert.equal(panggilan.length, 0)
  assert.equal(bacaJob('pb-baru').status, 'pending')
})

// ─── P0-10: refund otomatis worker untuk NexaBot/PosBot yang gagal terminal ──
// Sebelum PR ini hanya Dirghi yang di-refund otomatis worker saat gagal;
// NexaBot/PosBot mengandalkan jalur resume klien — yang kini DITOLAK gate
// refund bila tiketnya sudah consumed. Jadi worker HARUS mengembalikan di
// sini, kalau tidak uang member nyangkut. Tautan usage↔job ditulis relay di
// tiket saat submit diterima upstream (pola sama seperti dirghi_task_owner).
function seedNexabotUsage(cost = 100): number {
  const res = db
    .prepare("INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, 'model-uji', ?, 'batch-nx', 'used')")
    .run(USER_ID, cost)
  return Number(res.lastInsertRowid)
}

function seedPosbotUsage(cost = 100): number {
  const res = db
    .prepare("INSERT INTO posbot_usage (user_id, model, cost, batch_id, status) VALUES (?, 'model-uji', ?, 'batch-pb', 'used')")
    .run(USER_ID, cost)
  return Number(res.lastInsertRowid)
}

function seedBalance(table: string, amount: number): void {
  db.prepare(`INSERT INTO ${table} (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance`).run(USER_ID, amount)
}

function balanceOf(table: string): number {
  const row = db.prepare(`SELECT balance FROM ${table} WHERE user_id = ?`).get(USER_ID) as { balance: number } | undefined
  return row?.balance ?? 0
}

test('worker P0-10: job NexaBot kunci-server gagal terminal → usage di-refund otomatis', async () => {
  db.prepare('DELETE FROM nexabot_usage').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('DELETE FROM nexabot_charge_ticket').run()
  const usageId = seedNexabotUsage(100)
  seedBalance('nexabot_balance', 1000)
  const nowMs = Date.now()
  db.prepare(
    `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at)
     VALUES (?, ?, 'generate', 'consumed', 'nx-900', ?, ?)`,
  ).run(usageId, USER_ID, nowMs, nowMs)
  seedJob({ provider: 'nexabot', jobId: 'nx-900' })
  const { fn } = fetchPalsu((url) => {
    assert.match(url, /nexabot\.id\/api\/v1\/jobs\/nx-900/)
    return { status: 200, body: { job: { status: 'failed', error: 'upstream gagal' } } }
  })
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.gagal, 1)
  assert.equal(bacaJob('nx-900').status, 'failed')
  const usage = db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as { status: string }
  assert.equal(usage.status, 'refunded', 'usage harus di-refund otomatis worker')
  assert.equal(balanceOf('nexabot_balance'), 1100, 'saldo harus kembali')
})

test('worker P0-10: job PosBot kunci-server gagal terminal → usage di-refund otomatis', async () => {
  db.prepare('DELETE FROM posbot_usage').run()
  db.prepare('DELETE FROM posbot_balance').run()
  db.prepare('DELETE FROM provider_charge_ticket').run()
  const usageId = seedPosbotUsage(100)
  seedBalance('posbot_balance', 1000)
  const nowMs = Date.now()
  db.prepare(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES ('posbot', ?, ?, 1, 1, 'pb-900', ?, ?)`,
  ).run(usageId, USER_ID, nowMs, nowMs)
  seedJob({ provider: 'posbot', jobId: 'pb-900' })
  const { fn } = fetchPalsu((url) => {
    assert.match(url, /api\.posbot\.web\.id\/api\/v1\/status\/pb-900/)
    return { status: 200, body: { status: 'failed', error: 'model ditolak' } }
  })
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.gagal, 1)
  assert.equal(bacaJob('pb-900').status, 'failed')
  const usage = db.prepare('SELECT status FROM posbot_usage WHERE id = ?').get(usageId) as { status: string }
  assert.equal(usage.status, 'refunded', 'usage harus di-refund otomatis worker')
  assert.equal(balanceOf('posbot_balance'), 1100, 'saldo harus kembali')
})

test('worker P0-10: job NexaBot sukses → TIDAK di-refund', async () => {
  db.prepare('DELETE FROM nexabot_usage').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('DELETE FROM nexabot_charge_ticket').run()
  const usageId = seedNexabotUsage(100)
  seedBalance('nexabot_balance', 1000)
  const nowMs = Date.now()
  db.prepare(
    `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at)
     VALUES (?, ?, 'generate', 'consumed', 'nx-901', ?, ?)`,
  ).run(usageId, USER_ID, nowMs, nowMs)
  seedJob({ provider: 'nexabot', jobId: 'nx-901' })
  const { fn } = fetchPalsu(() => ({ status: 200, body: { job: { status: 'completed' } } }))
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.selesai, 1)
  assert.equal(bacaJob('nx-901').status, 'done')
  const usage = db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as { status: string }
  assert.equal(usage.status, 'used', 'usage sukses tidak boleh di-refund')
  assert.equal(balanceOf('nexabot_balance'), 1000, 'saldo tidak boleh berubah')
})

test('worker P0-10: job gagal tanpa tiket/usage tertaut → no-op, tidak crash', async () => {
  db.prepare('DELETE FROM posbot_usage').run()
  db.prepare('DELETE FROM posbot_balance').run()
  db.prepare('DELETE FROM provider_charge_ticket').run()
  seedJob({ provider: 'posbot', jobId: 'pb-901' })
  const { fn } = fetchPalsu(() => ({ status: 200, body: { status: 'failed', error: 'model ditolak' } }))
  const hasil = await worker.jalankanTickSekali(fn)
  assert.equal(hasil.gagal, 1)
  assert.equal(bacaJob('pb-901').status, 'failed')
  assert.equal(balanceOf('posbot_balance'), 0)
})
