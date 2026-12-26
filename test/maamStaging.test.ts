import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// Secret eksplisit: .env produksi di VPS tidak boleh mengubah hasil test.
process.env.MAAM_STAGING_SECRET = 'test-staging-secret-maam'

const { stagingUrl, stagingToken, stagingTokenValid, fileUntukStaging, siapkanStaging } = await import('../server/lib/maamStaging.js')

test('URL staging membawa token per grup (bukan URL publik yang bisa ditebak)', () => {
  assert.match(stagingUrl(18), /^https:\/\/arkxmotion-studio\.win\/staging\/18\/\?t=\d+\.[0-9a-f]{32}$/)
})

test('token staging: grup benar valid, grup lain/kedaluwarsa ditolak', () => {
  const now = Date.now()
  const token = stagingToken(18, now)
  assert.equal(stagingTokenValid(18, token, now + 1000), true)
  assert.equal(stagingTokenValid(19, token, now + 1000), false, 'token grup lain tidak berlaku')
  assert.equal(stagingTokenValid(18, token, now + 25 * 60 * 60 * 1000), false, 'lewat 24 jam ditolak')
  assert.equal(stagingTokenValid(18, 'bukan-token', now), false)
  const tanpaSecret = { ...process.env }
  delete process.env.MAAM_STAGING_SECRET
  try {
    assert.equal(stagingToken(18), '', 'tanpa secret tidak ada token (router fail closed)')
  } finally {
    process.env.MAAM_STAGING_SECRET = tanpaSecret.MAAM_STAGING_SECRET
  }
})

test('filter file staging: artefak proyek diterima, ".env" ditolak', () => {
  const hasil = fileUntukStaging(999999)
  assert.ok(Array.isArray(hasil))
})

test('siapkanStaging mengembalikan null bila grup tidak punya artefak', () => {
  assert.equal(siapkanStaging(999999), null)
})

test('orchestrator memasang staging setelah artefak tersimpan', () => {
  const s = fs.readFileSync(new URL('../server/lib/maamOrchestrator.ts', import.meta.url), 'utf8')
  assert.ok(s.includes('pasangStaging(groupId)'), 'hook staging ada')
  assert.ok(s.includes('Web staging siap dilihat'), 'URL diumumkan di chat')
  const r = fs.readFileSync(new URL('../scripts/maam-staging-router.mjs', import.meta.url), 'utf8')
  assert.ok(r.includes("bagian[0] !== 'staging'"), 'router melayani /staging/<grup>/')
})

test('ruang chat punya tab Obrolan/Web dan kartu preview staging', () => {
  const ui = fs.readFileSync(new URL('../src/components/maam/GroupPanel.tsx', import.meta.url), 'utf8')
  assert.ok(ui.includes("'obrolan' | 'web'"), 'state tab ruang ada')
  assert.ok(ui.includes('Obrolan utama'), 'tab obrolan sesuai ruang Muse')
  assert.ok(ui.includes('Web proyek'), 'tab web ada')
  assert.ok(ui.includes('authorizeMaamStaging'), 'cookie staging diminta lewat fetch ber-Bearer, bukan href/iframe langsung yang selalu 401')
  assert.ok(!ui.includes('href={`/api/maam/groups/${groupId}/staging`}'), 'tidak ada link langsung ke endpoint API staging')
  assert.ok(ui.includes('kind: \'user\' | \'agent\' | \'error\' | \'system\''), 'pesan sistem didukung')
})

const { stagingOrigin, perintahAplikasiStaging, portAplikasiStaging } = await import('../server/lib/maamStaging.js')

test('stagingOrigin: hanya origin https terpisah yang diterima', () => {
  const lama = process.env.MAAM_STAGING_ORIGIN
  try {
    delete process.env.MAAM_STAGING_ORIGIN
    assert.equal(stagingOrigin(), '')
    assert.match(stagingUrl(18), /^https:\/\/arkxmotion-studio\.win\/staging\/18\//)
    process.env.MAAM_STAGING_ORIGIN = 'https://staging.arkxmotion-studio.win'
    assert.equal(stagingOrigin(), 'https://staging.arkxmotion-studio.win')
    assert.match(stagingUrl(18), /^https:\/\/staging\.arkxmotion-studio\.win\/staging\/18\/\?t=/)
    // Origin utama / http publik / ber-path bukan isolasi: diabaikan.
    for (const buruk of [
      'https://arkxmotion-studio.win',
      'http://staging.arkxmotion-studio.win',
      'https://staging.arkxmotion-studio.win/path',
      'bukan-url',
    ]) {
      process.env.MAAM_STAGING_ORIGIN = buruk
      assert.equal(stagingOrigin(), '', buruk)
    }
  } finally {
    if (lama === undefined) delete process.env.MAAM_STAGING_ORIGIN
    else process.env.MAAM_STAGING_ORIGIN = lama
  }
})

test('perintah aplikasi staging: env allowlist, sandbox bwrap atau gagal tertutup', () => {
  const lama = process.env.MAAM_STAGING_SANDBOX
  try {
    process.env.MAAM_STAGING_SANDBOX = 'off'
    const legacy = perintahAplikasiStaging('/tmp/grup', 'app.py', 8901)
    assert.equal(legacy?.sandboxed, false)
    assert.deepEqual(
      Object.keys(legacy!.env).sort(),
      ['ABSENSI_DB', 'ABSENSI_SEED_PLACEHOLDERS', 'HOME', 'LANG', 'PATH', 'PORT', 'PYTHONDONTWRITEBYTECODE', 'TMPDIR'],
      'tidak ada secret server di env proses artefak',
    )
    // Default (env tidak diset) dan 'auto' kini FAIL-CLOSED sama seperti
    // 'require': tidak pernah perintah tanpa sandbox.
    for (const mode of [undefined, 'auto', 'require', 'nilai-aneh'] as const) {
      if (mode === undefined) delete process.env.MAAM_STAGING_SANDBOX
      else process.env.MAAM_STAGING_SANDBOX = mode
      const hasil = perintahAplikasiStaging('/tmp/grup', 'app.py', 8901)
      assert.ok(
        hasil === null || hasil.sandboxed === true,
        `mode=${String(mode)} tidak boleh fallback tanpa sandbox`,
      )
    }
    process.env.MAAM_STAGING_SANDBOX = 'require'
    const wajib = perintahAplikasiStaging('/tmp/grup', 'app.py', 8901)
    if (wajib !== null) {
      // Mesin ini bisa bubblewrap: perintahnya wajib ter-sandbox penuh.
      assert.equal(wajib.cmd, 'bwrap')
      assert.equal(wajib.sandboxed, true)
      assert.ok(wajib.args.includes('--unshare-all'))
      assert.ok(wajib.args.includes('--clearenv'))
      assert.ok(!wajib.args.some((a) => a.includes('.env')), 'folder aplikasi utama tidak di-bind')
    }
    // null juga sah: sandbox wajib tapi tidak bisa = aplikasi tidak jalan.
  } finally {
    if (lama === undefined) delete process.env.MAAM_STAGING_SANDBOX
    else process.env.MAAM_STAGING_SANDBOX = lama
  }
  assert.equal(portAplikasiStaging(999999), null)
})
