// ─── Binding durasi/resolusi tarif rata + job lama tanpa owner ─────────────
// Tiket murah tidak bisa submit parameter mahal di relay kunci server yang
// sebelumnya meneruskan body apa adanya (Posbot/Seavi/CreatePulse/Kie/
// RunningHub pool/Nexabot reguler), dan job lama tanpa catatan pemilik
// punya jalur aman: backfill dari bukti server, klaim manual admin, atau
// penolakan jelas — tanpa klaim mandiri yang membuka IDOR.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.JWT_SECRET = 'test-secret-relay-param'

const db = (await import('../server/db.ts')).default
const {
  POSBOT_PARAM_SPECS,
  SEAVI_PARAM_SPECS,
  validateCreatepulseSubmitParams,
  validateKieSubmitParams,
  validateNexabotSubmitParams,
  validatePosbotSubmitParams,
  validateRunninghubPoolParams,
  validateSeaviSubmitParams,
} = await import('../shared/relayParamBinding.ts')
const {
  canAccessProviderJob,
  claimProviderJobOwner,
  pesanJobTidakDitemukan,
  providerJobOwnerId,
} = await import('../server/lib/providerChargeTicket.ts')
const { POSBOT_MODELS } = await import('../src/lib/posbot.ts')
const { SEAVI_MODELS, SEAVI_IMAGE_MODELS } = await import('../src/lib/seavi.ts')

for (const id of [1, 2]) {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Uji', 'user', 1)",
  ).run(id, `param${id}@uji.local`)
}

test('cermin spek server sama dengan spek klien Posbot/Seavi', () => {
  assert.deepEqual(Object.keys(POSBOT_PARAM_SPECS).sort(), Object.keys(POSBOT_MODELS).sort())
  for (const spec of Object.values(POSBOT_MODELS)) {
    const cermin = POSBOT_PARAM_SPECS[spec.id]
    assert.deepEqual(cermin.durations ?? null, spec.durations ?? null, spec.id)
    assert.deepEqual(cermin.aspects ?? [], spec.aspects ?? [], spec.id)
    assert.deepEqual(cermin.modes ?? null, spec.modes ?? null, spec.id)
    assert.equal(!!cermin.sendDuration, !!spec.sendDuration, spec.id)
    assert.equal(!!cermin.sendMode, !!spec.sendMode, spec.id)
    assert.equal(cermin.imageMax, spec.imageMax ?? 0, spec.id)
  }
  const seavi = { ...SEAVI_MODELS, ...SEAVI_IMAGE_MODELS }
  assert.deepEqual(Object.keys(SEAVI_PARAM_SPECS).sort(), Object.keys(seavi).sort())
  for (const spec of Object.values(seavi)) {
    const cermin = SEAVI_PARAM_SPECS[spec.id]
    assert.deepEqual(cermin.durations ?? [], spec.durations ?? [], spec.id)
    assert.deepEqual(cermin.aspects ?? [], spec.aspects ?? [], spec.id)
    assert.equal(cermin.imageMax, spec.imageMax ?? (spec.imageMode === 'single' ? 1 : 0), spec.id)
    assert.equal(cermin.videoMax, spec.videoMax ?? (spec.videoMode === 'single' ? 1 : 0), spec.id)
  }
})

test('Posbot: durasi/resolusi/mode/model di luar katalog ditolak, payload sah lolos', () => {
  // Sah persis bentuk builder klien.
  assert.equal(validatePosbotSubmitParams({
    model: 'omni_flash_12_1080p', prompt: 'x', mode: 't2v', aspect_ratio: '9:16', notify_telegram: false,
  }), null)
  assert.equal(validatePosbotSubmitParams({
    model: 'kling_30_std', image_url: 'https://a/b.jpg', video_url: 'https://a/b.mp4', duration: 15,
  }), null)
  // Tiket model 10 detik tidak bisa minta durasi 30 / resolusi asing / mode lain.
  assert.match(validatePosbotSubmitParams({ model: 'omni_flash_t2v', prompt: 'x', duration: 30 })!, /duration/)
  assert.match(validatePosbotSubmitParams({ model: 'omni_flash_t2v', prompt: 'x', resolution: '1080p' })!, /resolution/)
  assert.match(validatePosbotSubmitParams({ model: 'omni_flash_t2v', prompt: 'x', mode: 'r2v' })!, /mode/)
  assert.match(validatePosbotSubmitParams({ model: 'model-mahal-asing', prompt: 'x' })!, /katalog/)
  assert.match(validatePosbotSubmitParams({ model: 'suno_v6', prompt: 'x', quantity: 10 })!, /quantity/)
  assert.match(validatePosbotSubmitParams({ model: 'upscale_video', video_url: 'https://a/b.mp4', fps: 120 })!, /fps/)
  assert.equal(validatePosbotSubmitParams({ model: 'upscale_video', video_url: 'https://a/b.mp4', fps: 60 }), null)
})

test('Seavi: durasi di luar spek model & field mahal ditolak', () => {
  assert.equal(validateSeaviSubmitParams({
    model: 'kling3_server10',
    input: { image_url: 'https://a/b.jpg' },
    params: { prompt: 'x', duration: 10, aspect_ratio: '9:16' },
  }), null)
  assert.match(validateSeaviSubmitParams({
    model: 'kling3_server10', input: { image_url: 'https://a/b.jpg' }, params: { prompt: 'x', duration: 45 },
  })!, /duration/)
  // Model motion tanpa parameter durasi tidak bisa disisipi durasi.
  assert.match(validateSeaviSubmitParams({
    model: 'motion_control_v3_server19_15dtk',
    input: { image_url: 'https://a/b.jpg', video_url: 'https://a/b.mp4' },
    params: { duration: 60 },
  })!, /duration/)
  assert.match(validateSeaviSubmitParams({
    model: 'sora2_server10', input: { image_url: 'https://a/b.jpg' },
    params: { prompt: 'x', duration: 5, resolution: '4k' },
  })!, /resolution/)
  assert.match(validateSeaviSubmitParams({ model: 'model-asing', input: {}, params: {} })!, /katalog/)
})

test('CreatePulse/Kie/RunningHub/Nexabot: parameter mahal tarif rata ditolak', () => {
  assert.equal(validateCreatepulseSubmitParams({
    kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '9:16', duration: 10,
  }), null)
  assert.equal(validateCreatepulseSubmitParams({
    model: 'muse-2.0', prompt: 'x', duration: 30,
  }), null)
  assert.match(validateCreatepulseSubmitParams({
    model: 'muse-2.0', prompt: 'x', duration: 15,
  })!, /duration/)
  assert.match(validateCreatepulseSubmitParams({ model: 'model-mahal', prompt: 'x', duration: 10 })!, /katalog/)

  assert.equal(validateKieSubmitParams({
    model: 'kling-3.0/motion-control',
    input: {
      prompt: 'x', input_urls: ['https://a/b.jpg'], video_urls: ['https://a/b.mp4'],
      mode: '1080p', character_orientation: 'video', background_source: 'input_image',
    },
  }), null)
  assert.match(validateKieSubmitParams({
    model: 'kling-2.6/motion-control',
    input: { input_urls: ['https://a/b.jpg'], video_urls: ['https://a/b.mp4'], mode: '4k' },
  })!, /mode resolusi/)
  assert.match(validateKieSubmitParams({
    model: 'kling-3.0/motion-control',
    input: { input_urls: ['https://a/b.jpg'], video_urls: ['https://a/b.mp4'], duration: 60 },
  })!, /duration/)
  assert.match(validateKieSubmitParams({ model: 'veo3-fast', input: { prompt: 'x' } })!, /katalog/)
  assert.equal(validateKieSubmitParams({
    model: 'ai-music-api/generate',
    input: { custom_mode: false, instrumental: false, model: 'V6', prompt: 'lagu' },
  }), null)
  assert.match(validateKieSubmitParams({
    model: 'ai-music-api/generate', input: { model: 'V9_ULTRA', prompt: 'lagu' },
  })!, /Suno/)

  assert.equal(validateRunninghubPoolParams({ instanceType: '', usePersonalQueue: false }), null)
  assert.equal(validateRunninghubPoolParams({ instanceType: 'default' }), null)
  assert.match(validateRunninghubPoolParams({ instanceType: 'ultra' })!, /instanceType/)
  assert.match(validateRunninghubPoolParams({ usePersonalQueue: true })!, /usePersonalQueue/)
  assert.match(validateRunninghubPoolParams({ retainSeconds: 180 })!, /retainSeconds/)
  assert.match(validateRunninghubPoolParams({ webhookUrl: 'https://evil.example/hook' })!, /webhookUrl/)

  assert.equal(validateNexabotSubmitParams({ mode: 't2v', prompt: 'x', duration: 15, resolution: 1080 }), null)
  assert.equal(validateNexabotSubmitParams({ mode: 'r2v', prompt: 'x', resolution: 720 }), null)
  assert.match(validateNexabotSubmitParams({ mode: 't2v', prompt: 'x', duration: 60 })!, /duration/)
  assert.match(validateNexabotSubmitParams({ mode: 't2v', prompt: 'x', resolution: 2160 })!, /resolution/)
  assert.match(validateNexabotSubmitParams({ mode: 'img', prompt: 'x', duration: 15 })!, /duration/)
  assert.match(validateNexabotSubmitParams({ mode: 'i2v', model: 'omni_lama', duration: 15 })!, /Omni Lama/)
})

test('rute relay memvalidasi sebelum klaim tiket (urutan di kode)', () => {
  const urutan = (file: string, validasi: string, klaim: string) => {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    const i = src.indexOf(validasi)
    const j = src.indexOf(klaim, i)
    assert.ok(i >= 0 && j > i, `${file}: ${validasi} harus sebelum ${klaim}`)
  }
  urutan('server/routes/publicPosbot.ts', 'validatePosbotSubmitParams(req.body)', "decideCredential('posbot'")
  urutan('server/routes/publicSeavi.ts', 'validateSeaviSubmitParams(req.body)', "decideCredential('seavi'")
  urutan('server/routes/publicCreatepulse.ts', 'validateCreatepulseSubmitParams(body)', 'claimCreatepulseTicket(')
  urutan('server/routes/publicEmixKie.ts', 'validateKieSubmitParams(payload)', "claimChargeTicket('kie'")
  urutan('server/routes/publicRunninghub.ts', 'validateRunninghubPoolParams(params)', "claimChargeTicket('runninghub'")
  urutan('server/routes/nexabot.ts', 'validateNexabotSubmitParams(req.body)', "tiketServer(req, auth, 'submit'")
  urutan('server/routes/nexabotActivity.ts', 'validateNexabotSubmitParams(payload)', 'enqueue({')
})

test('job lama: backfill dari bukti tiket, generation_job bukan bukti, klaim manual admin', () => {
  // Bukti lama di tiket charge -> pemilik terbaca dan ter-backfill ke tabel owner.
  db.prepare(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES ('posbot', 777001, 1, 1, 1, 'job-lama-1', 0, 0)`,
  ).run()
  assert.equal(canAccessProviderJob('posbot', 'job-lama-1', 1), true)
  assert.equal(canAccessProviderJob('posbot', 'job-lama-1', 2), false)
  const backfill = db.prepare(
    "SELECT user_id FROM provider_job_owner WHERE provider = 'posbot' AND job_id = 'job-lama-1'",
  ).get() as { user_id: number } | undefined
  assert.equal(backfill?.user_id, 1)

  // Baris generation_job dicatat klien sendiri: mendaftarkan job orang lain
  // tidak memberi kepemilikan (klaim mandiri = IDOR).
  db.prepare(
    `INSERT INTO generation_job (user_id, provider, job_id, created_at, updated_at)
     VALUES (2, 'posbot', 'job-tanpa-owner', 0, 0)`,
  ).run()
  assert.equal(providerJobOwnerId('posbot', 'job-tanpa-owner'), null)
  assert.equal(canAccessProviderJob('posbot', 'job-tanpa-owner', 2), false)

  // Klaim manual admin mengisi kekosongan, tidak menimpa pemilik tercatat.
  const klaim = claimProviderJobOwner('posbot', 'job-tanpa-owner', 1)
  assert.equal(klaim.ok, true)
  assert.equal(canAccessProviderJob('posbot', 'job-tanpa-owner', 1), true)
  assert.equal(canAccessProviderJob('posbot', 'job-tanpa-owner', 2), false)
  const timpa = claimProviderJobOwner('posbot', 'job-tanpa-owner', 2)
  assert.equal(timpa.ok, false)
  assert.equal(claimProviderJobOwner('provider-asing', 'x', 1).ok, false)
  assert.equal(claimProviderJobOwner('posbot', 'job-baru', 999999).ok, false)

  // Pesan penolakan menyebut jalur klaim manual tanpa membocorkan keberadaan.
  assert.match(pesanJobTidakDitemukan('Job Uji'), /klaim manual/)
})

test('job lama Nexabot: bukti orchestrator membatasi, tanpa bukti tetap capability', () => {
  db.prepare(
    `INSERT INTO nexabot_global_job (user_id, provider, model, provider_job_id, idempotency_key, created_at)
     VALUES (1, 'nexabot', 't2v', 'uuid-orchestrator-1', 'uji-orch-1', 0)`,
  ).run()
  assert.equal(providerJobOwnerId('nexabot', 'uuid-orchestrator-1'), 1)
  assert.equal(canAccessProviderJob('nexabot', 'uuid-orchestrator-1', 2), false)

  // Desain lama yang disengaja: UUID Nexabot tanpa catatan pemilik tetap
  // capability di relay (jobServerBolehDiakses), bukan ditolak.
  const src = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(src, /if \(providerJobOwnerId\('nexabot', jobId\) == null\) return true/)
})
