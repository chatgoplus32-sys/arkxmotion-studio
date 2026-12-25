/**
 * Anti-dobel posting terjadwal: idempotency key + dedupe jadwal identik,
 * migrasi DB lama, job posting macet ditandai failed tanpa posting ulang,
 * dan retry hanya untuk kegagalan yang pasti belum terposting.
 */
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.MAAM_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const { default: db } = await import('../server/db.ts')

after(() => bersihkanTempDb())

// ── Seed + skema lama (pra-instagram, tanpa idempotency_key) ──────────────
const userId = Number(db.prepare(
  "INSERT INTO users (email, password, name, plan) VALUES ('sosial@test.local', 'x', 'Sosial', 'pro')",
).run().lastInsertRowid)
const user2Id = Number(db.prepare(
  "INSERT INTO users (email, password, name, plan) VALUES ('sosial2@test.local', 'x', 'Sosial2', 'pro')",
).run().lastInsertRowid)
const productId = Number(db.prepare(
  "INSERT INTO affiliate_auto_product (user_id, url, name) VALUES (?, 'https://shopee.co.id/x', 'Produk')",
).run(userId).lastInsertRowid)
const campaignId = Number(db.prepare(
  "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Campaign')",
).run(userId, productId).lastInsertRowid)
const variantId = Number(db.prepare(
  `INSERT INTO affiliate_auto_variant (user_id, campaign_id, status, result_url)
   VALUES (?, ?, 'done', '/uploads/video.mp4')`,
).run(userId, campaignId).lastInsertRowid)

db.exec(`
  CREATE TABLE social_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    platform TEXT NOT NULL CHECK(platform IN ('youtube','facebook','tiktok','pippit')),
    label TEXT NOT NULL DEFAULT '',
    external_id TEXT NOT NULL DEFAULT '',
    access_token_enc TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE scheduled_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    variant_id INTEGER NOT NULL,
    connection_id INTEGER NOT NULL,
    platform TEXT NOT NULL CHECK(platform IN ('youtube','facebook','tiktok')),
    caption TEXT NOT NULL DEFAULT '',
    scheduled_at DATETIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','posting','posted','failed')),
    posted_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (connection_id) REFERENCES social_connections(id)
  );
`)
const legacyConnId = Number(db.prepare(
  `INSERT INTO social_connections (user_id, platform, label, external_id, access_token_enc)
   VALUES (?, 'youtube', 'Lama', '', 'dummy')`,
).run(userId).lastInsertRowid)

const insertLegacy = db.prepare(
  `INSERT INTO scheduled_posts (user_id, variant_id, connection_id, platform, caption, scheduled_at, status, posted_url, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
)
const legacy = (platform: string, scheduledAt: string, status: string, updatedAt: string | null = null, postedUrl = '') =>
  Number(insertLegacy.run(userId, variantId, legacyConnId, platform, 'caption', scheduledAt, status, postedUrl, updatedAt).lastInsertRowid)

// Pasangan duplikat identik yang masih antre (caption beda tetap duplikat).
const dupKeeperId = legacy('youtube', '2030-01-01 10:00:00', 'queued')
const dupQueuedId = legacy('youtube', '2030-01-01 10:00:00', 'queued')
// Sudah terposting + duplikat antre di slot yang sama.
const postedKeeperId = legacy('facebook', '2030-01-02 10:00:00', 'posted', null, 'https://www.facebook.com/x/videos/1/')
const dupAfterPostedId = legacy('facebook', '2030-01-02 10:00:00', 'queued')
// Jadwal tunggal biasa.
const singleId = legacy('tiktok', '2030-01-03 10:00:00', 'queued')
// Macet di posting sejak 2 jam lalu, dan posting yang masih segar.
const stuckId = legacy('facebook', '2020-01-01 10:00:00', 'posting', new Date(Date.now() - 2 * 3600_000).toISOString().slice(0, 19).replace('T', ' '))
const freshPostingId = legacy('facebook', '2020-01-01 11:00:00', 'posting', new Date().toISOString().slice(0, 19).replace('T', ' '))

const {
  ensureSocialTables, addScheduledPost, addSocialConnection, deleteScheduledPost,
  tickSocialPosting, recoverStuckSocialPosts, scheduledPostIdempotencyKey,
  normalizeScheduledAt, SocialPostError, isRetryableSocialPostError,
} = await import('../server/lib/socialPosting.ts')

ensureSocialTables()

const row = (id: number) =>
  db.prepare('SELECT * FROM scheduled_posts WHERE id = ?').get(id) as any
const countPosts = () =>
  (db.prepare('SELECT COUNT(*) AS n FROM scheduled_posts').get() as any).n as number

const realFetch = globalThis.fetch
function stubFetch(fn: (url: string) => Promise<Response>): { calls: string[]; restore: () => void } {
  const calls: string[] = []
  globalThis.fetch = (async (input: any) => {
    const url = String(input?.url ?? input)
    calls.push(url)
    return fn(url)
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = realFetch } }
}
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const pastIso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()

test('migrasi DB lama: kolom + unique index, duplikat antre dibatalkan, riwayat utuh', () => {
  const columns = (db.prepare('PRAGMA table_info(scheduled_posts)').all() as any[]).map((c) => c.name)
  assert.ok(columns.includes('idempotency_key'), 'kolom idempotency_key ditambahkan')
  const index = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_scheduled_posts_idempotency'",
  ).get() as any
  assert.ok(index?.sql?.includes('UNIQUE'), 'unique index idempotency ada')
  assert.equal(countPosts(), 7, 'tidak ada baris lama yang hilang')

  assert.equal(row(dupKeeperId).status, 'queued')
  assert.ok(row(dupKeeperId).idempotency_key, 'keeper memegang kunci')
  assert.equal(row(dupQueuedId).status, 'failed', 'duplikat antre dibatalkan agar tidak dobel')
  assert.match(row(dupQueuedId).error, /duplikat/i)
  assert.equal(row(dupQueuedId).idempotency_key, null)

  assert.equal(row(postedKeeperId).status, 'posted')
  assert.ok(row(postedKeeperId).idempotency_key)
  assert.equal(row(dupAfterPostedId).status, 'failed', 'duplikat sesudah posted tidak dijalankan')
  assert.ok(row(singleId).idempotency_key, 'jadwal tunggal lama ikut terisi kunci')

  // Menambah jadwal identik dengan baris lama mengembalikan baris itu.
  const again = addScheduledPost({
    userId, variantId, connectionId: legacyConnId, platform: 'youtube',
    caption: 'caption lain sama sekali', scheduledAtIso: '2030-01-01T10:00:00.000Z',
  })
  assert.equal(again, dupKeeperId)
  assert.equal(countPosts(), 7, 'tidak ada baris baru untuk jadwal identik')
})

test('dedupe jadwal baru: identik = id sama, beda waktu/platform = id beda', () => {
  const connId = addSocialConnection({
    userId, platform: 'facebook', label: 'FB', externalId: 'page-1', accessToken: 'token-uji',
  })
  const opts = {
    userId, variantId, connectionId: connId, platform: 'facebook' as const,
    caption: 'halo', scheduledAtIso: '2031-05-01T10:00:00.000Z',
  }
  const first = addScheduledPost(opts)
  assert.equal(addScheduledPost({ ...opts, caption: 'caption diganti' }), first, 'caption tidak membedakan jadwal')
  assert.equal(addScheduledPost({ ...opts, scheduledAtIso: '2031-05-01 10:00:00' }), first, 'format waktu setara tetap dedupe')
  const otherTime = addScheduledPost({ ...opts, scheduledAtIso: '2031-05-01T11:00:00.000Z' })
  assert.notEqual(otherTime, first)
  assert.ok(row(first).idempotency_key)
  assert.notEqual(row(first).idempotency_key, row(otherTime).idempotency_key)

  // Kunci deterministik terhadap representasi waktu yang setara.
  assert.equal(normalizeScheduledAt('2031-05-01T10:00:00.000Z'), '2031-05-01 10:00:00')
  assert.equal(
    scheduledPostIdempotencyKey({ userId, variantId, connectionId: connId, platform: 'facebook', scheduledAt: '2031-05-01T10:00:00.000Z' }),
    row(first).idempotency_key,
  )
  assert.equal(deleteScheduledPost(first, userId), true)
  assert.equal(deleteScheduledPost(otherTime, userId), true)
})

test('job posting macet: failed hasil-tidak-diketahui tanpa posting ulang, yang segar utuh', async () => {
  assert.equal(recoverStuckSocialPosts(), 1, 'hanya job macet yang disembuhkan')
  assert.equal(row(stuckId).status, 'failed')
  assert.match(row(stuckId).error, /hasil tidak diketahui/i)
  assert.match(row(stuckId).error, /cek platform/i)
  assert.equal(row(freshPostingId).status, 'posting', 'posting segar tidak disentuh')
  assert.equal(recoverStuckSocialPosts(), 0, 'penyembuhan idempoten')

  const stub = stubFetch(async () => { throw new Error('fetch tidak boleh dipanggil') })
  try {
    const result = await tickSocialPosting()
    assert.equal(result.checked, 0, 'job macet tidak masuk antrean lagi')
    assert.equal(stub.calls.length, 0, 'tidak ada posting ulang')
  } finally { stub.restore() }
})

test('kegagalan ambigu sesudah submit (jaringan putus): failed, tidak auto-retry', async () => {
  const connId = addSocialConnection({
    userId, platform: 'facebook', label: 'FB ambigu', externalId: 'page-2', accessToken: 'token-uji',
  })
  const id = addScheduledPost({
    userId, variantId, connectionId: connId, platform: 'facebook',
    caption: 'ambigu', scheduledAtIso: pastIso(10),
  })
  const stub = stubFetch(async () => { throw new Error('socket hang up') })
  try {
    const result = await tickSocialPosting()
    assert.equal(result.failed, 1)
    assert.equal(row(id).status, 'failed', 'ambigu tidak di-requeue')
    assert.equal(row(id).attempts, 1)
    assert.match(row(id).error, /hasil tidak diketahui/i)
    assert.match(row(id).error, /tidak diulang otomatis/i)
    assert.equal(stub.calls.length, 1)

    const again = await tickSocialPosting()
    assert.equal(again.checked, 0, 'tick berikutnya tidak mencoba lagi')
    assert.equal(stub.calls.length, 1, 'platform tidak dipanggil ulang')
  } finally { stub.restore() }
})

test('penolakan eksplisit platform (HTTP 400): retry terjadwal, lalu sukses sekali', async () => {
  const connId = addSocialConnection({
    userId, platform: 'facebook', label: 'FB tolak', externalId: 'page-3', accessToken: 'token-uji',
  })
  const id = addScheduledPost({
    userId, variantId, connectionId: connId, platform: 'facebook',
    caption: 'ditolak dulu', scheduledAtIso: pastIso(9),
  })
  let stub = stubFetch(async () => jsonResponse(400, { error: { message: 'token kedaluwarsa' } }))
  try {
    await tickSocialPosting()
    assert.equal(row(id).status, 'queued', 'penolakan pasti belum terposting boleh diulang')
    assert.equal(row(id).attempts, 1)
    assert.ok(row(id).scheduled_at > new Date().toISOString().slice(0, 19).replace('T', ' '), 'retry dijadwalkan ke depan')
  } finally { stub.restore() }

  db.prepare("UPDATE scheduled_posts SET scheduled_at = datetime('now', '-1 minute') WHERE id = ?").run(id)
  stub = stubFetch(async () => jsonResponse(200, { id: 'video-123' }))
  try {
    const result = await tickSocialPosting()
    assert.equal(result.posted, 1)
    assert.equal(row(id).status, 'posted')
    assert.match(row(id).posted_url, /video-123/)
    assert.equal(row(id).attempts, 2)
    assert.equal(stub.calls.length, 1, 'sukses hanya diposting sekali')
  } finally { stub.restore() }
})

test('kegagalan pre-submit (file tidak ditemukan): retry terbatas lalu failed tanpa label ambigu', async () => {
  const connId = addSocialConnection({
    userId, platform: 'youtube', label: 'YT', externalId: '', accessToken: 'token-uji',
  })
  const id = addScheduledPost({
    userId, variantId, connectionId: connId, platform: 'youtube',
    caption: 'file hilang', scheduledAtIso: pastIso(8),
  })
  const stub = stubFetch(async (url) => {
    assert.match(url, /127\.0\.0\.1/, 'hanya mengambil file sendiri, belum submit ke YouTube')
    return new Response('tidak ada', { status: 404 })
  })
  try {
    await tickSocialPosting()
    assert.equal(row(id).status, 'queued')
    assert.equal(row(id).attempts, 1)
    assert.match(row(id).error, /File video hasil tidak bisa diambil/)

    db.prepare("UPDATE scheduled_posts SET attempts = 2, scheduled_at = datetime('now', '-1 minute') WHERE id = ?").run(id)
    await tickSocialPosting()
    assert.equal(row(id).status, 'failed', 'percobaan ketiga adalah final')
    assert.equal(row(id).attempts, 3)
    assert.doesNotMatch(row(id).error, /hasil tidak diketahui/i, 'pasti belum terposting, bukan ambigu')
  } finally { stub.restore() }
})

test('koneksi tidak ditemukan: pre-submit, platform tidak dipanggil', async () => {
  const foreignConnId = addSocialConnection({
    userId: user2Id, platform: 'facebook', label: 'Milik user lain', externalId: 'page-4', accessToken: 'token-uji',
  })
  const id = addScheduledPost({
    userId, variantId, connectionId: foreignConnId, platform: 'facebook',
    caption: 'koneksi hilang', scheduledAtIso: pastIso(7),
  })
  const stub = stubFetch(async () => { throw new Error('fetch tidak boleh dipanggil') })
  try {
    await tickSocialPosting()
    assert.equal(row(id).status, 'queued', 'pasti belum terposting boleh diulang')
    assert.match(row(id).error, /Koneksi platform tidak ditemukan/)
    assert.equal(stub.calls.length, 0)
  } finally { stub.restore() }
  assert.equal(deleteScheduledPost(id, userId), true)
})

test('tick konkuren pada jadwal yang sama hanya memposting sekali (claim atomik)', async () => {
  const connId = addSocialConnection({
    userId, platform: 'facebook', label: 'FB konkuren', externalId: 'page-5', accessToken: 'token-uji',
  })
  const id = addScheduledPost({
    userId, variantId, connectionId: connId, platform: 'facebook',
    caption: 'konkuren', scheduledAtIso: pastIso(6),
  })
  const stub = stubFetch(async () => {
    await new Promise((r) => setTimeout(r, 30))
    return jsonResponse(200, { id: 'video-konkuren' })
  })
  try {
    const [a, b] = await Promise.all([tickSocialPosting(), tickSocialPosting()])
    assert.equal(a.posted + b.posted, 1)
    assert.equal(stub.calls.length, 1, 'platform hanya dipanggil sekali')
    assert.equal(row(id).status, 'posted')
    assert.equal(row(id).attempts, 1)
  } finally { stub.restore() }
})

test('HTTP 5xx sesudah submit ambigu; error.code eksplisit TikTok adalah penolakan pasti', async () => {
  const fbConnId = addSocialConnection({
    userId, platform: 'facebook', label: 'FB 5xx', externalId: 'page-6', accessToken: 'token-uji',
  })
  const fbId = addScheduledPost({
    userId, variantId, connectionId: fbConnId, platform: 'facebook',
    caption: 'server error', scheduledAtIso: pastIso(5),
  })
  let stub = stubFetch(async () => jsonResponse(500, { error: { message: 'internal' } }))
  try {
    await tickSocialPosting()
    assert.equal(row(fbId).status, 'failed', '5xx bisa berarti sudah diproses: tidak diulang')
    assert.match(row(fbId).error, /hasil tidak diketahui/i)
  } finally { stub.restore() }

  const ttConnId = addSocialConnection({
    userId, platform: 'tiktok', label: 'TT tolak', externalId: '', accessToken: 'token-uji',
  })
  const ttId = addScheduledPost({
    userId, variantId, connectionId: ttConnId, platform: 'tiktok',
    caption: 'ditolak tiktok', scheduledAtIso: pastIso(4),
  })
  stub = stubFetch(async () => jsonResponse(200, { error: { code: 'access_token_invalid', message: 'token salah' } }))
  try {
    await tickSocialPosting()
    assert.equal(row(ttId).status, 'queued', 'penolakan eksplisit TikTok pasti belum terposting')
    assert.equal(row(ttId).attempts, 1)
  } finally { stub.restore() }
  assert.equal(deleteScheduledPost(ttId, userId), true)
})

test('klasifikasi retry: hanya pre_submit/rejected, error tak dikenal dianggap ambigu', () => {
  assert.equal(isRetryableSocialPostError(new SocialPostError('pre_submit', 'x')), true)
  assert.equal(isRetryableSocialPostError(new SocialPostError('rejected', 'x')), true)
  assert.equal(isRetryableSocialPostError(new SocialPostError('ambiguous', 'x')), false)
  assert.equal(isRetryableSocialPostError(new Error('x')), false)
})
