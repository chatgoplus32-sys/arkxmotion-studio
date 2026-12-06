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
