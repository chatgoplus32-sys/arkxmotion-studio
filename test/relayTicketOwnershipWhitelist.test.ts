// ─── Binding tiket model + ownership job + whitelist relay ─────────────────
// Item (2)(3)(4): tiket model murah tidak bisa submit model/durasi/resolusi
// mahal (Kie/RunningHub/Nexabot premium/SML combo/Muller varian), status job
// kredensial server hanya untuk pemiliknya, dan relay kunci-client hanya
// meneruskan method+path yang dipakai klien.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.JWT_SECRET = 'test-secret-relay-ticket'

const db = (await import('../server/db.ts')).default
const {
  canAccessProviderJob,
  claimChargeTicket,
  recordProviderJobOwner,
  ticketModelMatches,
} = await import('../server/lib/providerChargeTicket.ts')
const { matchRelayPath, relayUrlFromBase, RELAY_ID } = await import('../server/lib/providerRelay.ts')
const {
  nexabotExpectedModels,
  nexabotOrchestratorModelAllowed,
  reserveChargeTicket,
} = await import('../server/lib/nexabotChargeTicket.ts')
const { cekBindingMediaTiketMuller, ikatMediaTiketMuller } =
  await import('../server/lib/mullerMediaBinding.ts')

for (const id of [1, 2]) {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Uji', 'user', 1)",
  ).run(id, `u${id}@uji.local`)
}

function usage(tabel: string, userId: number, model: string): number {
  const info = db.prepare(
    `INSERT INTO ${tabel} (user_id, model, cost, status) VALUES (?, ?, 100, 'used')`,
  ).run(userId, model)
  return Number(info.lastInsertRowid)
}

test('binding model: alias Kie cocok, model kosong/murah ditolak, combo utuh', () => {
  assert.equal(ticketModelMatches('kie', 'kie:kling-3.0-motion', 'kling-3.0/motion-control'), true)
  assert.equal(ticketModelMatches('kie', 'kling-2.6-motion', 'kling-3.0/motion-control'), false)
  assert.equal(ticketModelMatches('kie', '', 'kling-3.0/motion-control'), false)
  assert.equal(ticketModelMatches('sml', 'wan-3.0', 'wan-3.0|1080p'), false)
  assert.equal(ticketModelMatches('sml', 'wan-3.0|1080p', 'wan-3.0|1080p'), true)
  assert.equal(ticketModelMatches('nexabot', 'happywan', 'happywan_15s'), false)
})

test('claimChargeTicket: Kie/RunningHub/SML menolak tiket model lain tanpa mengonsumsi', () => {
  const kieMurah = usage('kie_usage', 1, 'kie:kling-2.6-motion')
  const tolakKie = claimChargeTicket('kie', 1, kieMurah, 'kling-3.0/motion-control')
  assert.equal(tolakKie.ok, false)
  assert.equal(tolakKie.code, 'CHARGE_MODEL_MISMATCH')
  // Tiket yang sama tetap sah untuk model yang memang dibayar.
  assert.equal(claimChargeTicket('kie', 1, kieMurah, 'kling-2.6/motion-control').ok, true)

  const rhMurah = usage('runninghub_usage', 1, 'submit-tryon')
  assert.equal(claimChargeTicket('runninghub', 1, rhMurah, 'motion-control-v3').ok, false)
  assert.equal(claimChargeTicket('runninghub', 1, rhMurah, 'submit-tryon').ok, true)

  const sml720 = usage('sml_usage', 1, 'wan-3.0')
  assert.equal(claimChargeTicket('sml', 1, sml720, 'wan-3.0|1080p').ok, false)
  assert.equal(claimChargeTicket('sml', 1, sml720, 'wan-3.0').ok, true)
})

test('Nexabot premium: tiket murah/durasi pendek ditolak untuk rute premium', () => {
  const murah = usage('nexabot_usage', 1, 't2v')
  assert.equal(reserveChargeTicket(1, murah, 'submit', 'nexavids_t2v').ok, false)
  assert.equal(reserveChargeTicket(1, murah, 'submit', 'happywan_15s').ok, false)
  assert.equal(reserveChargeTicket(1, murah, 'submit', 't2v').ok, true)

  const premium = usage('nexabot_usage', 1, 'seedance26flash_i2v')
  assert.equal(reserveChargeTicket(1, premium, 'submit', 'seedance26flash_t2v').ok, false)
  assert.equal(reserveChargeTicket(1, premium, 'submit', 'seedance26flash_i2v').ok, true)
})

test('orchestrator Nexabot: payload tidak bisa menyelinapkan mode lain', () => {
  assert.equal(nexabotOrchestratorModelAllowed('music', { mode: 't2v' }), false)
  assert.equal(nexabotOrchestratorModelAllowed('music', { mode: 'music' }), true)
  assert.equal(nexabotOrchestratorModelAllowed('nano_banana_2', { prompt: 'x', refs: [] }), true)
  assert.equal(nexabotOrchestratorModelAllowed('model-asing', { mode: 't2v' }), false)
  assert.deepEqual(nexabotExpectedModels('nano_banana_2', { prompt: 'x' }),
    ['gpt-image', 'img', 'nano_banana_2'])
  assert.deepEqual(nexabotExpectedModels('veo_i2v', { mode: 'i2v' }), ['veo_i2v'])
})

test('ownership job: pemilik boleh, member lain & job tak dikenal ditolak, admin boleh', () => {
  recordProviderJobOwner('kie', 'task-1', 1)
  assert.equal(canAccessProviderJob('kie', 'task-1', 1), true)
  assert.equal(canAccessProviderJob('kie', 'task-1', 2), false)
  assert.equal(canAccessProviderJob('kie', 'task-asing', 1), false)
  assert.equal(canAccessProviderJob('kie', 'task-1', 2, true), true)
  assert.equal(canAccessProviderJob('kie', 'task-1', null), false)
})

test('Muller: mode/durasi/resolusi submit harus sama dengan yang dibayar', () => {
  ikatMediaTiketMuller({
    usageId: 9001, userId: 1, model: 'video-model',
    mode: 'i2v', duration: 5, resolution: '720p',
  })
  const cek = (body: unknown) => cekBindingMediaTiketMuller({
    usageId: 9001, userId: 1, model: 'video-model', body,
  })
  assert.equal(cek({ model: 'video-model', mode: 'i2v', duration: 5, resolution: '720p' }).ok, true)
  assert.equal(cek({ model: 'video-model', mode: 'i2v', duration: 15, resolution: '720p' }).ok, false)
  assert.equal(cek({ model: 'video-model', mode: 'i2v', duration: 5, resolution: '1080p' }).ok, false)
  assert.equal(cek({ model: 'video-model', mode: 'r2v', duration: 5, resolution: '720p' }).ok, false)
  // Durasi dibayar tapi tidak dikirim submit (kasus musik) tetap sah.
  assert.equal(cek({ model: 'video-model', mode: 'i2v', resolution: '720p' }).ok, true)
})

test('whitelist relay kunci-client: path sah lolos, traversal/method/query ditolak', () => {
  const allowed = [
    { method: 'GET', pattern: /^account$/ },
    { method: 'POST', pattern: /^renders$/ },
    { method: 'GET', pattern: new RegExp(`^renders/${RELAY_ID}$`) },
  ]
  assert.equal(matchRelayPath('GET', 'account', allowed), 'account')
  assert.equal(matchRelayPath('POST', '/renders', allowed), 'renders')
  assert.equal(matchRelayPath('GET', 'renders/abc-123', allowed), 'renders/abc-123')
  assert.equal(matchRelayPath('DELETE', 'renders/abc-123', allowed), null)
  assert.equal(matchRelayPath('GET', '../account', allowed), null)
  assert.equal(matchRelayPath('GET', 'renders/%2e%2e/account', allowed), null)
  assert.equal(matchRelayPath('GET', 'account?x=1', allowed), null)
  assert.equal(matchRelayPath('GET', 'https://evil.example/account', allowed), null)
  assert.equal(matchRelayPath('GET', 'admin/users', allowed), null)
  assert.equal(
    relayUrlFromBase('https://api.creatomate.com/v1', 'renders/abc-123'),
    'https://api.creatomate.com/v1/renders/abc-123',
  )
  assert.equal(relayUrlFromBase('https://user:pass@api.creatomate.com/v1', 'account'), null)
})
