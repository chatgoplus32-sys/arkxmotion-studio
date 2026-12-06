import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROBONEO = fs.readFileSync(path.join(ROOT, 'src/lib/roboneo.ts'), 'utf8')

test('upload media mencoba penyimpanan ARKX sebelum host eksternal', () => {
  const fn = ROBONEO.slice(ROBONEO.indexOf('export async function uploadToCatbox'))
  const cdn = fn.indexOf('uploadBlobToCdn')
  const eksternal = fn.indexOf('for (const [name, uploader] of ordered)')
  assert.ok(cdn > -1, 'uploadBlobToCdn harus dipakai')
  assert.ok(eksternal > -1, 'rantai host eksternal tetap ada sebagai cadangan')
  assert.ok(cdn < eksternal, 'Server ARKX harus dicoba sebelum Uguu/x0.at')
  assert.match(fn, /validateMedia\(hasil\.url, kind\)/, 'URL Server ARKX tetap divalidasi')
})
