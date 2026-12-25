// Task 9 — pemeriksaan sumber UI admin/member: tidak ada kredensial yang
// dirender, route terdaftar, dan halaman member tidak menyebut session.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

test('halaman admin merender kartu dari data server (tanpa daftar ID duplikat) dan enam aksi', () => {
  const source = read('src/pages/AdminNexabotSessions.tsx')
  assert.ok(!source.includes('NEXABOT_SESSION_'), 'ID session tidak diduplikasi di UI')
  assert.ok(source.includes('sessions.map('), 'kartu dibuat dari respons server')
  for (const action of ['test', 'reauthenticate', 'enable', 'disable', 'pause', 'resume']) {
    assert.ok(source.includes(`'${action}'`) || source.includes(`"${action}"`), `aksi ${action} harus ada`)
  }
})

test('halaman admin tidak pernah merender kredensial', () => {
  const source = read('src/pages/AdminNexabotSessions.tsx')
  for (const forbidden of ['encrypted_credentials', 'cookie=', 'apiKey']) {
    assert.ok(!source.includes(forbidden), `JSX tidak boleh memuat ${forbidden}`)
  }
})

test('route admin dan member terdaftar, /queue tetap ada', () => {
  const app = read('src/App.tsx')
  assert.ok(app.includes('path="/admin/nexabot-sessions"'))
  assert.ok(app.includes('path="/my-generation-activity"'))
  assert.ok(app.includes('path="/queue"'))
})

test('Music Generator memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/MusicGenerator.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('chargeUsageId'))
  assert.ok(source.includes('viaMaster'))
})

test('ARKX Animasi memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/HealthAnimPage.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('auth.master'))
})

test('Voice Over memakai tiket charge wallet untuk jalur kunci server', () => {
  const source = read('src/pages/VoiceOver.tsx')
  assert.ok(source.includes('chargeNexabotWallet'))
  assert.ok(source.includes('chargeRef.current = charge.usageId'))
})

test('Edit Image memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/EditImage.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('auth.master'))
})

test('Travel Photo memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/TravelPhoto.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('use_unlimited'))
})

test('Virtual Try-On memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/VirtualTryOn.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('use_unlimited'))
})

test('Upscaler memakai helper orchestrator untuk jalur kunci server', () => {
  const source = read('src/pages/Upscaler.tsx')
  assert.ok(source.includes('runOrchestratedNexabotJob'))
  assert.ok(source.includes('auth.master'))
})

test('Edit Image jalur referensi memakai orchestrator', () => {
  const source = read('src/pages/EditImage.tsx')
  assert.ok(source.includes('runNexabotReferenceEdit'))
  assert.ok((source.match(/runOrchestratedNexabotJob/g) || []).length >= 2, 'T2I dan jalur referensi')
})

test('Settings punya tombol hubungkan Telegram lewat Mini App', () => {
  const source = read('src/pages/Settings.tsx')
  assert.ok(source.includes('/api/auth/telegram/link'))
  assert.ok(source.includes('initData'))
})

test('Login menawarkan masuk dengan Telegram di dalam Mini App', () => {
  const page = read('src/pages/Login.tsx')
  assert.ok(page.includes('Masuk dengan Telegram'))
  assert.ok(page.includes('loginWithTelegram'))
  const store = read('src/stores/authStore.ts')
  assert.ok(store.includes("'/api/auth/telegram'"))
})

test('halaman member tidak merender ID session', () => {
  const source = read('src/pages/MyGenerationActivity.tsx')
  for (const forbidden of ['NEXABOT_SESSION', 'sessionId', 'session_id']) {
    assert.ok(!source.includes(forbidden), `halaman member tidak boleh memuat ${forbidden}`)
  }
})
