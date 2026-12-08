import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ada = (rel: string) => fs.existsSync(path.join(ROOT, rel))
const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('enam fitur tersembunyi dihapus total: halaman, route, kode eksklusif', () => {
  for (const f of [
    'src/pages/BulkFashion.tsx', 'src/pages/UGC.tsx', 'src/pages/DolaChat.tsx',
    'src/pages/H3ImageToVideo.tsx', 'src/pages/SecondBrain.tsx', 'src/pages/WeavyBridge.tsx',
    'src/lib/bulk-fashion.ts', 'src/stores/bulkFashionStore.ts',
    'src/lib/dola.ts', 'server/routes/publicDola.ts',
  ]) assert.ok(!ada(f), `${f} harus sudah dihapus`)
  const app = baca('src/App.tsx')
  for (const route of ['/generate/bulk-fashion', '/generate/ugc', '/generate/dola-chat', '/generate/h3-i2v', '/tools/second-brain', '/tools/weavy-bridge']) {
    assert.ok(!app.includes(`path="${route}"`), `route ${route} harus hilang`)
  }
  assert.ok(!baca('src/lib/genspark-tools.ts').includes('secondBrainAction'))
  assert.ok(!baca('server/index.ts').includes('publicDola'))
})

test('ARKX AUTO Motion lama + V2 dihapus total: halaman, route, berkas statis', () => {
  for (const f of [
    'src/pages/AutoMotionRedirect.tsx', 'src/pages/AutoMotionV2.tsx',
    'src/lib/autoMotionV2.ts', 'test/autoMotionV2.test.ts',
    'public/auto-motion/index.html', 'public/auto-motion',
    'server/routes/autoMotionTts.ts',
  ]) assert.ok(!ada(f), `${f} harus sudah dihapus`)
  const app = baca('src/App.tsx')
  for (const route of ['/generate/auto-motion', '/generate/auto-motion-v2']) {
    assert.ok(!app.includes(`path="${route}"`), `route ${route} harus hilang`)
  }
  for (const f of [
    'src/components/layout/Sidebar.tsx', 'src/components/layout/CommandPalette.tsx',
    'src/lib/routeMeta.ts', 'src/lib/backgroundTasks.ts',
    'src/components/layout/GenerationIndicator.tsx', 'src/pages/Assets.tsx', 'src/pages/Queue.tsx',
    'src/components/auth/ProRoute.tsx', 'src/pages/UpgradePro.tsx', 'src/pages/LandingPage.tsx',
    'src/pages/AdminMembership.tsx', 'server/index.ts', 'server/middleware/requireProPage.ts',
  ]) assert.ok(!baca(f).includes('ARKX AUTO Motion'), `${f} tidak boleh menyebut ARKX AUTO Motion`)
  assert.ok(!baca('server/index.ts').includes("'auto-motion'"), 'static auto-motion harus hilang dari server')
  // Yang dipertahankan: tab GeminiTools dan endpoint TTS untuk ARKX Animasi.
  assert.ok(app.includes('path="/generate/edit-video-auto-motion"'), 'tab GeminiTools harus tetap ada')
  assert.ok(ada('server/routes/tts.ts'), 'endpoint /api/tts harus tetap ada')
})
