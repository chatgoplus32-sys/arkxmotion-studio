// ─── Worker eksekusi V2 (Fase 2 Paket 2, 29 Des 2026) ────────────────────
// Mengunci kontrak rencana Fase 2 Paket 2 dengan adaptor mock (tanpa
// generate live/berbayar): klaim atomik anti-dobel, kuota lane V2 menahan
// batch 15 tanpa antrean global, circuit breaker per gaya + global,
// resume sesudah restart tanpa submit ulang, dan kegagalan
// sukses/gagal/timeout/ambigu berakhir terklasifikasi tidak menggantung.
// Basis data sementara lokal, bukan produksi.
import test from 'node:test'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const {
  AffiliateV2UpstreamError,
  createAffiliateV2Worker,
  startAffiliateV2Worker,
} = await import('../server/lib/affiliateV2Worker.js')
const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')
const { getAffiliateV2Job, listAffiliateV2Attempts } = await import(
  '../server/lib/affiliateV2Jobs.js'
)
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'
import type {
  AffiliateV2UpstreamAdapter,
  AffiliateV2UpstreamContext,
} from '../server/lib/affiliateV2Worker.js'

// Basis data in-memory terpisah per test agar sisa job satu test tidak
// ikut terklaim tick test lain.
function buatDb(): Database.Database {
  const database = new Database(':memory:')
  database.exec(
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password TEXT, name TEXT, role TEXT, approved INTEGER)',
  )
  ensureAffiliateV2Schema(database)
  return database
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

const SEMUA_GAYA_MENYALA: Record<AffiliateV2Style, boolean> = {
  review_kamera: true,
  pov_pakai: true,
  storytelling: true,
  unboxing: true,
  demo_cara_pakai: true,
  racun_live: true,
}

let userBerikutnya = 7300
let kunciBerikutnya = 0

function buatBatch(
  db: Database.Database,
  style: AffiliateV2Style,
  jumlahJob: number,
  status = 'queued',
): { userId: number; jobIds: number[] } {
  const userId = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(userId, `v2w-${userId}@test.local`)
  const campaign = db
    .prepare(
      `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
       VALUES (?, 'tiktok', ?, 'face_product', 'active')`,
    )
    .run(userId, style)
  const batch = db
    .prepare(
      `INSERT INTO affiliate_v2_batch
         (user_id, campaign_id, size, seed, submit_idempotency_key)
       VALUES (?, ?, ?, 'seed-uji', ?)`,
    )
    .run(userId, Number(campaign.lastInsertRowid), jumlahJob === 1 ? 1 : jumlahJob <= 5 ? 5 : jumlahJob <= 10 ? 10 : 15, `worker-uji-${kunciBerikutnya++}`)
  const batchId = Number(batch.lastInsertRowid)
  const jobIds: number[] = []
  for (let i = 0; i < jumlahJob; i++) {
    const job = db
      .prepare(
        `INSERT INTO affiliate_v2_job
           (batch_id, user_id, video_index, status, dialog,
            charge_usage_id, charge_amount, charge_idempotency_key)
         VALUES (?, ?, ?, ?, 'dialog terkunci', ?, 1000, ?)`,
      )
      .run(batchId, userId, i, status, 500000 + kunciBerikutnya * 100 + i, `charge-uji-${kunciBerikutnya}-${i}`)
    jobIds.push(Number(job.lastInsertRowid))
  }
  return { userId, jobIds }
}

function adaptorSukses(catatan: AffiliateV2UpstreamContext[] = []): AffiliateV2UpstreamAdapter {
  return {
    async generate(ctx) {
      catatan.push(ctx)
      return {
        upstreamJobId: `up-${ctx.job.id}`,
        upstreamAccountId: 'lane-uji-1',
        resultUrl: `https://contoh.test/mentah-${ctx.job.id}.mp4`,
      }
    },
  }
}

function workerUji(
  db: Database.Database,
  adapter: AffiliateV2UpstreamAdapter,
  extra: Record<string, unknown> = {},
) {
  return createAffiliateV2Worker({
    database: db,
    adapter,
    enabled: true,
    styleFlags: SEMUA_GAYA_MENYALA,
    log: () => {},
    wallet: {
      charge: () => { throw new Error('worker tidak charge') },
      refund: ({ amount }) => ({ refunded: true, amount }),
    },
    ...extra,
  })
}

const tidur = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('flag mati dan tanpa adaptor: worker tidak mengambil job, start no-op', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'review_kamera', 1)
  const catatan: AffiliateV2UpstreamContext[] = []
  const mati = createAffiliateV2Worker({
    database: db,
    adapter: adaptorSukses(catatan),
    log: () => {},
  })
  const hasil = await mati.tick()
  assert.equal(hasil.skipped, 'flag_mati')
  assert.equal(hasil.claimed, 0)
  assert.equal(catatan.length, 0)
  assert.equal(mati.start(), false)
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'queued')

  const tanpaAdaptor = createAffiliateV2Worker({
    database: db,
    enabled: true,
    styleFlags: SEMUA_GAYA_MENYALA,
    log: () => {},
  })
  assert.equal((await tanpaAdaptor.tick()).skipped, 'tanpa_adaptor')
  assert.equal(tanpaAdaptor.start(), false)
  // Registrasi produksi paket ini tanpa adaptor: no-op walau dipanggil.
  assert.equal(startAffiliateV2Worker(), false)
})

test('mock sukses: job berhenti di finishing, attempt tercatat, belum terkirim', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'review_kamera', 1)
  const catatan: AffiliateV2UpstreamContext[] = []
  const hasil = await workerUji(db, adaptorSukses(catatan)).tick()
  assert.equal(hasil.claimed, 1)
  assert.equal(hasil.finished, 1)
  assert.equal(catatan[0].attemptNumber, 1)
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'finishing')
  assert.equal(job.result_url, '', 'hasil mentah bukan file final')
  assert.equal(
    (job.qa_report as { upstream_result_url?: string }).upstream_result_url,
    `https://contoh.test/mentah-${jobIds[0]}.mp4`,
  )
  const attempts = listAffiliateV2Attempts(userId, jobIds[0], db)
  assert.equal(attempts.length, 1)
  assert.equal(attempts[0].upstream_job_id, `up-${jobIds[0]}`)
  assert.equal(attempts[0].upstream_account_id, 'lane-uji-1')
  assert.equal(attempts[0].qa_classification, 'generate_selesai_menunggu_finishing')
  assert.ok(attempts[0].finished_at)
})

test('mock gagal jelas masuk retry, ambigu dan timeout terminal terklasifikasi', async () => {
  const db = buatDb()
  const kasus: { adapter: AffiliateV2UpstreamAdapter; code: string; klasifikasi: string }[] = [
    {
      adapter: {
        async generate() {
          throw new AffiliateV2UpstreamError('UPSTREAM_DITOLAK', 'Provider menolak prompt.')
        },
      },
      code: 'UPSTREAM_DITOLAK',
      klasifikasi: 'upstream_gagal',
    },
    {
      adapter: {
        async generate() {
          throw new AffiliateV2UpstreamError('UPSTREAM_5XX', 'Gateway upstream 502.', true)
        },
      },
      code: 'UPSTREAM_5XX',
      klasifikasi: 'upstream_ambigu',
    },
    {
      adapter: {
        generate: () => new Promise(() => {}),
      },
      code: 'UPSTREAM_TIMEOUT_AMBIGU',
      klasifikasi: 'upstream_ambigu',
    },
  ]
  for (const { adapter, code, klasifikasi } of kasus) {
    const { userId, jobIds } = buatBatch(db, 'pov_pakai', 1)
    const hasil = await workerUji(db, adapter, {
      config: { laneQuota: 1, upstreamTimeoutMs: 20 },
    }).tick()
    const job = getAffiliateV2Job(userId, jobIds[0], db)!
    if (klasifikasi === 'upstream_gagal') {
      // Paket 6: gagal jelas di-retry generate ulang, belum refund.
      assert.equal(hasil.retrying, 1)
      assert.equal(hasil.failedTerminal, 0)
      assert.equal(job.status, 'retrying')
      assert.equal(job.retry_target, 'queued')
    } else {
      // Ambigu tidak disubmit ulang: terminal lalu refund tercatat.
      assert.equal(hasil.failedTerminal, 1)
      assert.equal(job.status, 'refunded', 'gagal terminal lalu refund tercatat, tidak menggantung')
    }
    assert.equal(job.error_code, code)
    const attempts = listAffiliateV2Attempts(userId, jobIds[0], db)
    assert.equal(attempts[0].qa_classification, klasifikasi)
    assert.ok(attempts[0].finished_at)
  }
})

test('kuota lane menahan batch 15: hanya 2 generating, sisanya antre di V2', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'storytelling', 15)
  let lepaskan!: () => void
  const gerbang = new Promise<void>((resolve) => {
    lepaskan = resolve
  })
  let dipanggil = 0
  const adapter: AffiliateV2UpstreamAdapter = {
    async generate(ctx) {
      dipanggil += 1
      await gerbang
      return { upstreamJobId: `up-${ctx.job.id}`, upstreamAccountId: 'lane-uji', resultUrl: 'https://contoh.test/x.mp4' }
    },
  }
  const tick = workerUji(db, adapter).tick()
  await tidur(50)
  assert.equal(dipanggil, 2, 'kuota lane bawaan 2')
  const status = jobIds.map((id) => getAffiliateV2Job(userId, id, db)?.status)
  assert.equal(status.filter((s) => s === 'generating').length, 2)
  assert.equal(status.filter((s) => s === 'queued').length, 13)
  lepaskan()
  const hasil = await tick
  assert.equal(hasil.claimed, 2)
  assert.equal(hasil.finished, 2)
})

test('klaim anti-dobel: dua worker bersamaan, satu job digenerate sekali', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'unboxing', 1)
  let lepaskan!: () => void
  const gerbang = new Promise<void>((resolve) => {
    lepaskan = resolve
  })
  let dipanggil = 0
  const adapter: AffiliateV2UpstreamAdapter = {
    async generate(ctx) {
      dipanggil += 1
      await gerbang
      return { upstreamJobId: `up-${ctx.job.id}`, upstreamAccountId: 'lane-uji', resultUrl: 'https://contoh.test/x.mp4' }
    },
  }
  const tickA = workerUji(db, adapter).tick()
  const tickB = workerUji(db, adapter).tick()
  await tidur(50)
  assert.equal(dipanggil, 1)
  lepaskan()
  const [hasilA, hasilB] = await Promise.all([tickA, tickB])
  assert.equal(hasilA.claimed + hasilB.claimed, 1)
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.attempt_count, 1)
})

test('gaya flag mati tidak diambil walau gaya lain jalan', async () => {
  const db = buatDb()
  const mati = buatBatch(db, 'racun_live', 1)
  const hidup = buatBatch(db, 'demo_cara_pakai', 1)
  const hasil = await workerUji(db, adaptorSukses(), {
    styleFlags: { ...SEMUA_GAYA_MENYALA, racun_live: false },
  }).tick()
  assert.equal(hasil.claimed, 1)
  assert.equal(getAffiliateV2Job(mati.userId, mati.jobIds[0], db)?.status, 'queued')
  assert.equal(getAffiliateV2Job(hidup.userId, hidup.jobIds[0], db)?.status, 'finishing')
})

function semaiKegagalanBeruntun(db: Database.Database, style: AffiliateV2Style, jumlah: number) {
  const { userId, jobIds } = buatBatch(db, style, jumlah, 'failed_terminal')
  for (const jobId of jobIds) {
    db.prepare(
      `INSERT INTO affiliate_v2_attempt
         (job_id, user_id, attempt_number, qa_classification, started_at, finished_at)
       VALUES (?, ?, 1, 'upstream_gagal', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run(jobId, userId)
    db.prepare('UPDATE affiliate_v2_job SET attempt_count = 1 WHERE id = ?').run(jobId)
  }
}

test('circuit breaker per gaya menjeda gaya gagal beruntun, gaya lain jalan', async () => {
  const db = buatDb()
  semaiKegagalanBeruntun(db, 'review_kamera', 3)
  const dijeda = buatBatch(db, 'review_kamera', 1)
  const jalan = buatBatch(db, 'pov_pakai', 1)
  const hasil = await workerUji(db, adaptorSukses()).tick()
  assert.deepEqual(hasil.breakerStyles, ['review_kamera'])
  assert.equal(hasil.claimed, 1)
  assert.equal(getAffiliateV2Job(dijeda.userId, dijeda.jobIds[0], db)?.status, 'queued')
  assert.equal(getAffiliateV2Job(jalan.userId, jalan.jobIds[0], db)?.status, 'finishing')
})

test('circuit breaker global menghentikan pengambilan job baru', async () => {
  const db = buatDb()
  semaiKegagalanBeruntun(db, 'storytelling', 2)
  semaiKegagalanBeruntun(db, 'unboxing', 1)
  const { userId, jobIds } = buatBatch(db, 'demo_cara_pakai', 1)
  const catatan: AffiliateV2UpstreamContext[] = []
  const hasil = await workerUji(db, adaptorSukses(catatan), {
    config: { breakerGlobalFailures: 3 },
  }).tick()
  assert.equal(hasil.skipped, 'breaker_global')
  assert.equal(hasil.claimed, 0)
  assert.equal(catatan.length, 0)
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'queued')
})

test('resume restart: generating macet dilanjutkan tanpa submit ulang', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'review_kamera', 1, 'generating')
  db.prepare(
    `INSERT INTO affiliate_v2_attempt
       (job_id, user_id, attempt_number, upstream_job_id, upstream_account_id, started_at)
     VALUES (?, ?, 1, 'up-lama', 'lane-uji-2', datetime('now', '-1 hour'))`,
  ).run(jobIds[0], userId)
  db.prepare(
    "UPDATE affiliate_v2_job SET attempt_count = 1, updated_at = datetime('now', '-1 hour') WHERE id = ?",
  ).run(jobIds[0])
  let generateDipanggil = 0
  const adapter: AffiliateV2UpstreamAdapter = {
    async generate() {
      generateDipanggil += 1
      throw new Error('tidak boleh submit ulang')
    },
    async resume(ctx) {
      assert.equal(ctx.upstreamJobId, 'up-lama')
      return { upstreamJobId: 'up-lama', upstreamAccountId: 'lane-uji-2', resultUrl: 'https://contoh.test/resume.mp4' }
    },
  }
  const hasil = await workerUji(db, adapter).tick()
  assert.equal(hasil.recovered, 1)
  assert.equal(generateDipanggil, 0)
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'finishing')
  assert.equal(listAffiliateV2Attempts(userId, jobIds[0], db).length, 1, 'attempt tidak dobel')
})

test('restart tanpa jejak upstream dan retrying tidak menggantung', async () => {
  const db = buatDb()
  const macet = buatBatch(db, 'pov_pakai', 1, 'generating')
  db.prepare(
    "UPDATE affiliate_v2_job SET attempt_count = 1, updated_at = datetime('now', '-1 hour') WHERE id = ?",
  ).run(macet.jobIds[0])
  db.prepare(
    `INSERT INTO affiliate_v2_attempt (job_id, user_id, attempt_number, started_at)
     VALUES (?, ?, 1, datetime('now', '-1 hour'))`,
  ).run(macet.jobIds[0], macet.userId)

  const retry = buatBatch(db, 'storytelling', 1, 'retrying')
  db.prepare('UPDATE affiliate_v2_job SET attempt_count = 1 WHERE id = ?').run(retry.jobIds[0])

  const hasil = await workerUji(db, adaptorSukses()).tick()
  assert.equal(hasil.recovered, 2)
  const jobMacet = getAffiliateV2Job(macet.userId, macet.jobIds[0], db)!
  assert.equal(jobMacet.status, 'refunded', 'macet tanpa jejak gagal terminal lalu refund')
  assert.equal(jobMacet.error_code, 'WORKER_RESTART_TIDAK_TERLACAK')
  // retrying kembali antre lalu diambil tick yang sama.
  assert.equal(getAffiliateV2Job(retry.userId, retry.jobIds[0], db)?.status, 'finishing')
})

test('start/stop polling jalan saat flag menyala dan adaptor ada', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 'demo_cara_pakai', 1)
  const worker = workerUji(db, adaptorSukses(), { config: { pollMs: 10 } })
  assert.equal(worker.start(), true)
  assert.equal(worker.start(), false, 'start kedua no-op')
  for (let i = 0; i < 50; i++) {
    if (getAffiliateV2Job(userId, jobIds[0], db)?.status === 'finishing') break
    await tidur(10)
  }
  worker.stop()
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'finishing')
})

test('isolasi: antrean global tidak disentuh, registrasi worker satu kali', () => {
  const worker = read('server/lib/affiliateV2Worker.ts')
  assert.ok(!worker.includes('nexabotGlobalQueue'), 'worker V2 tidak memakai antrean global')
  assert.ok(!worker.includes('affiliateBulkWorker'), 'worker V2 tidak memakai worker bulk lama')
  const background = read('server/lib/backgroundWorkers.ts')
  assert.equal(background.split('startAffiliateV2Worker()').length - 1, 1)
  const flags = read('server/lib/featureFlags.ts')
  assert.ok(flags.includes('export const AFFILIATE_V2_ENABLED = false'), 'flag tetap mati')
})
