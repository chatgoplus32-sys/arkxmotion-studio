import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('landing tidak menjual RunningHub/Freebeat dan angka provider sinkron', () => {
  const landing = baca('src/pages/LandingPage.tsx')
  assert.ok(landing.includes("'markastools', 'runninghub'"), 'RunningHub harus keluar dari hitungan landing')
  assert.ok(!landing.includes('Seavi, Freebeat AI'), 'FAQ tidak boleh menyebut Freebeat')
  assert.ok(landing.includes('Dirghi Studio, Kie AI, Clipper'), 'FAQ harus menyebut provider wallet baru')
  assert.ok(!landing.includes('tutup tab tetap jalan'), 'klaim tutup tab berlebihan harus hilang')
  assert.ok(baca('index.html').includes('22 provider'), 'meta description harus 22 provider')
})

test('pricing publik memuat Kie/Clipper, RunningHub ditandai tutup, Booster disaring', () => {
  const pricing = baca('server/routes/publicPricing.ts')
  assert.ok(pricing.includes('kie: {'))
  assert.ok(pricing.includes('clipper: {'))
  assert.ok(pricing.includes('topup_closed: true'))
  assert.ok(pricing.includes('!isBoosterPackage(p.slug)'))
})
