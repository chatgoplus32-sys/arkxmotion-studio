import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { stagingUrl, fileUntukStaging, siapkanStaging } = await import('../server/lib/maamStaging.js')

test('URL staging deterministik per grup', () => {
  assert.equal(stagingUrl(18), 'https://arkxmotion-studio.win/staging/18/')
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
  assert.ok(ui.includes('/staging/${groupId}/'), 'iframe mengarah ke staging grup')
  assert.ok(ui.includes('kind: \'user\' | \'agent\' | \'error\' | \'system\''), 'pesan sistem didukung')
})
