import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-admin-funnel-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { buildAdminFunnel, parseFunnelDays, featureLabel } =
  await import('../server/lib/adminFunnel.js')

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_PATH + suffix, { force: true }) } catch { /* file sementara */ }
  }
})

const NOW = new Date('2026-12-26T01:00:00.000Z')
const at = (iso: string) => iso.replace('T', ' ').slice(0, 19)

function user(email: string, createdAt: string, role = 'user') {
  return Number(db.prepare(
    `INSERT INTO users (email, password, name, role, approved, plan, created_at, updated_at)
     VALUES (?, 'x', ?, ?, 1, 'free', ?, ?)`,
  ).run(email, `Nama ${email}`, role, at(createdAt), at(createdAt)).lastInsertRowid)
}

test('parseFunnelDays hanya menerima 7/30', () => {
  assert.equal(parseFunnelDays(undefined), 30)
  assert.equal(parseFunnelDays('7'), 7)
  assert.equal(parseFunnelDays('30'), 30)
  assert.equal(parseFunnelDays('14'), null)
  assert.equal(parseFunnelDays('abc'), null)
  assert.equal(featureLabel('image-to-video'), 'Image to Video')
  assert.equal(featureLabel('member-rahasia@example.com'), 'Fitur lain')
})

test('funnel kohort berurutan, anti injeksi/komisi, fitur dan aktif agregat tanpa PII', () => {
  const admin = user('admin-rahasia@example.com', '2026-12-25T00:00:00Z', 'admin')
  const a = user('a-rahasia@example.com', '2026-12-20T00:00:00Z') // daftar -> topup -> generate
  const b = user('b-rahasia@example.com', '2026-12-21T00:00:00Z') // daftar -> topup, belum generate sesudahnya
  const c = user('c-rahasia@example.com', '2026-12-22T00:00:00Z') // daftar, generate gratis, topup pending
  const d = user('d-rahasia@example.com', '2026-12-23T00:00:00Z') // daftar saja, injeksi admin bukan topup
  const old = user('old-rahasia@example.com', '2026-11-01T00:00:00Z') // di luar kohort 7 hari, aktif periode
  const addonOwner = a
  const addon = user('addon-rahasia@example.com', '2026-12-24T00:00:00Z')
  db.prepare(
    'INSERT INTO account_addon_links (addon_user_id, owner_user_id) VALUES (?, ?)',
  ).run(addon, addonOwner)

  // A top up approved 1 hari sesudah daftar, lalu generate Image to Video.
  db.prepare(
    `INSERT INTO nexabot_topup (user_id, amount, status, proof_note, created_at, updated_at)
     VALUES (?, 50000, 'approved', 'bukti', ?, ?)`,
  ).run(a, at('2026-12-21T00:00:00Z'), at('2026-12-21T01:00:00Z'))
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status, created_at)
     VALUES (?, 'image-to-video', 'nexabot', 'model-rahasia', 'prompt rahasia', 'completed', ?)`,
  ).run(a, at('2026-12-21T03:00:00Z'))
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status, created_at)
     VALUES (?, 'image-to-video', 'nexabot', 'model-rahasia', 'prompt rahasia', 'completed', ?)`,
  ).run(a, at('2026-12-22T03:00:00Z'))

  // B top up lisensi approved; generate-nya SEBELUM top up, jadi tidak masuk
  // tahap generate funnel walau tercatat generatedAny/beforeTopup.
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status, created_at)
     VALUES (?, 'edit-image', 'nexabot', 'model', 'prompt', 'completed', ?)`,
  ).run(b, at('2026-12-21T12:00:00Z'))
  db.prepare(
    `INSERT INTO license_payments (user_id, amount, status, created_at, updated_at, paid_at)
     VALUES (?, 75000, 'approved', ?, ?, ?)`,
  ).run(b, at('2026-12-22T00:00:00Z'), at('2026-12-22T01:00:00Z'), at('2026-12-22T01:00:00Z'))

  // C generate gratis + pengajuan pending.
  db.prepare(
    `INSERT INTO shorts_job (user_id, status, stage, result_url, created_at, updated_at)
     VALUES (?, 'done', 'Selesai', 'https://rahasia.example/short.mp4', ?, ?)`,
  ).run(c, at('2026-12-23T00:00:00Z'), at('2026-12-23T01:00:00Z'))
  db.prepare(
    `INSERT INTO nexabot_topup (user_id, amount, status, proof_note, created_at, updated_at)
     VALUES (?, 15000, 'pending', 'bukti', ?, ?)`,
  ).run(c, at('2026-12-23T02:00:00Z'), at('2026-12-23T02:00:00Z'))

  // D hanya injeksi admin + beli paket komisi affiliate: bukan top up tunai.
  db.prepare(
    `INSERT INTO nexabot_topup (user_id, amount, status, proof_note, created_at, updated_at)
     VALUES (?, 100000, 'approved', '[inject]', ?, ?)`,
  ).run(d, at('2026-12-24T00:00:00Z'), at('2026-12-24T00:00:00Z'))
  const commissionTopup = Number(db.prepare(
    `INSERT INTO nexabot_topup (user_id, amount, status, proof_note, created_at, updated_at)
     VALUES (?, 15000, 'approved', 'komisi', ?, ?)`,
  ).run(d, at('2026-12-24T01:00:00Z'), at('2026-12-24T02:00:00Z')).lastInsertRowid)
  db.prepare(
    `INSERT INTO affiliate_package_purchases
       (user_id, wallet_user_id, kind, slug, label, amount, topup_id, status, idempotency_key)
     VALUES (?, ?, 'unlimited', 'unlimited_nexavids_daily', 'Unlimited', 15000, ?, 'completed', 'funnel-test')`,
  ).run(d, d, commissionTopup)

  // Aktivitas member lama + admin dalam periode: admin tidak dihitung aktif,
  // member lama masuk aktivitas/fitur tapi bukan kohort 7 hari.
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status, created_at)
     VALUES (?, 'image-to-video', 'nexabot', 'model', 'prompt', 'failed', ?)`,
  ).run(old, at('2026-12-25T00:00:00Z'))
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status, created_at)
     VALUES (?, 'image-to-video', 'nexabot', 'model', 'prompt admin', 'completed', ?)`,
  ).run(admin, at('2026-12-25T01:00:00Z'))
  db.prepare(
    `INSERT INTO animasi_batch (user_id, status, input_json, merged_url, created_at, updated_at)
     VALUES (?, 'done', '{"mode":"dracin","prompt":"rahasia"}', 'https://rahasia.example/dracin.mp4', ?, ?)`,
  ).run(old, at('2026-12-25T02:00:00Z'), at('2026-12-25T03:00:00Z'))

  const funnel = buildAdminFunnel(7, NOW)
  assert.deepEqual(
    funnel.stages.map((stage) => [stage.id, stage.members, stage.conversionFromPrevious]),
    [
      ['registered', 4, 100],
      ['topup', 2, 50],
      ['generate', 1, 50],
    ],
  )
  assert.equal(funnel.stages[2].conversionFromRegistered, 25)
  assert.equal(funnel.cohort.revenue, 125000)
  assert.equal(funnel.cohort.topupAttemptMembers, 3)
  assert.equal(funnel.cohort.topupPendingMembers, 1)
  assert.equal(funnel.cohort.generatedAnyMembers, 3)
  assert.equal(funnel.cohort.generatedBeforeTopupMembers, 2)
  assert.equal(funnel.biggestLeak?.from, 'Daftar')
  assert.equal(funnel.biggestLeak?.lostMembers, 2)
  assert.match(funnel.biggestLeak?.advice || '', /pending/)
  assert.equal(funnel.activity.payingMembers, 2)
  assert.equal(funnel.activity.revenue, 125000)
  assert.equal(funnel.activity.activeGenerateMembers, 4)
  assert.equal(funnel.activity.repeatGenerateMembers, 1)
  assert.deepEqual(
    funnel.topFeatures.slice(0, 3).map((feature) => [feature.feature, feature.attempts, feature.members]),
    [
      ['Image to Video', 3, 2],
      ['Drama Cina', 1, 1],
      ['Edit Image', 1, 1],
    ],
  )
  assert.equal(funnel.daily.length, 8) // 19..26 Des inklusif untuk jendela 7x24 jam
  assert.equal(funnel.daily.find((day) => day.day === '2026-12-20')?.registered, 1)

  const json = JSON.stringify(funnel)
  for (const secret of [
    'rahasia@example.com',
    'Nama ',
    'prompt rahasia',
    'model-rahasia',
    'rahasia.example',
  ]) {
    assert.ok(!json.includes(secret), `funnel tidak boleh memuat ${secret}`)
  }
})

test('route funnel khusus admin dan UI periode/fitur terhubung', () => {
  const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.match(
    read('server/routes/admin.ts'),
    /router\.get\('\/analytics\/funnel', authenticateToken, requireAdmin/,
  )
  assert.match(read('src/pages/AdminAnalytics.tsx'), /\/api\/admin\/analytics\/funnel\?days=\$\{funnelDays\}/)
  assert.match(read('src/pages/AdminAnalytics.tsx'), /Funnel Member/)
  assert.match(read('src/pages/AdminAnalytics.tsx'), /Fitur Generate Terlaris/)
  assert.doesNotMatch(read('src/pages/AdminAnalytics.tsx'), /topUsers|u\.email/)
  assert.doesNotMatch(read('server/routes/admin.ts'), /SELECT u\.name, u\.email, COUNT\(g\.id\)/)
})
