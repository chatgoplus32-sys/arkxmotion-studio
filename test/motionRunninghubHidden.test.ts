import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const MOTION = fs.readFileSync(path.join(ROOT, 'src/pages/Motion.tsx'), 'utf8')

test('Motion Control RunningHub disembunyikan sementara, default Dirghi', () => {
  const ids = MOTION.match(/const MOTION_PROVIDER_IDS = \[([^\]]+)\]/)?.[1] || ''
  assert.ok(!ids.includes("'runninghub'"), 'runninghub tidak boleh tampil di Motion')
  assert.ok(ids.includes("'dirghi'"), 'dirghi tetap tampil')
  assert.match(MOTION, /useLocalStorage<ProviderId>\('motion\.provider', 'dirghi'\)/)
  assert.match(MOTION, /setProvider\('dirghi'\)/, 'provider tersimpan lama diarahkan ke Dirghi')
  // Kode jalur RunningHub tetap ada untuk dipulihkan nanti.
  assert.match(MOTION, /submitRunningHubMotionControl/)
})
