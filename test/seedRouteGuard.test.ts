// ─── Stack Vercel legacy sudah dihapus, rute seed HTTP ikut mati ───────────
//
// Dulu `api/auth.ts?path=seed` membuat/mengatur ulang akun admin lewat HTTP
// (sempat tanpa penjaga apa pun, lalu dijaga SEED_KEY). Seluruh stack
// serverless Vercel (`api/*`, `vercel.json`) sekarang dihapus dari repo:
// produksi hanya Express di VPS, dan seed admin hanya lewat CLI
// server/seed.ts. Test ini menjaga penghapusan itu tidak diam-diam
// dibatalkan — menghidupkan lagi api/ berarti menghidupkan permukaan
// serangan lama (CORS *, relay tanpa auth, seed via HTTP).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const ada = (rel: string) => fs.existsSync(new URL(`../${rel}`, import.meta.url))

test('folder api/ dan vercel.json tidak ada lagi di repo', () => {
  assert.equal(ada('api'), false, 'api/ (serverless Vercel) harus tetap terhapus')
  assert.equal(ada('vercel.json'), false, 'vercel.json harus tetap terhapus')
})

test('dependensi khusus Vercel/Neon tidak kembali ke package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  assert.ok(!('@vercel/postgres' in deps), '@vercel/postgres hanya dipakai api/ lama')
  assert.ok(!('@neondatabase/serverless' in deps), '@neondatabase/serverless hanya dipakai api/ lama')
})

test('tidak ada kode server/src yang mengimpor dari api/ legacy', () => {
  const pola = /from\s+['"][^'"]*(?:^|\/)api\/[^'"]*['"]/
  const jelajah = (dir: string): string[] =>
    fs.readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
      .flatMap((e) => {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) return jelajah(rel)
        return /\.tsx?$/.test(e.name) ? [rel] : []
      })
  for (const rel of [...jelajah('server'), ...jelajah('src')]) {
    const isi = fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
    assert.ok(!pola.test(isi), `${rel} mengimpor dari api/ legacy`)
  }
})
