// ─── Gerbang 3a: proses produksi harus benar-benar NODE_ENV=production ───────
// Gerbang ini membaca environment proses MENURUT OS (/proc/<pid>/environ), jadi
// mengujinya berarti menjalankan skripnya sungguhan dengan berkas environ
// sintetis — bukan menebak dari kode. Kasus yang paling penting: proses yang
// melayani tanpa NODE_ENV sama sekali, yaitu keadaan produksi 17 Sep 2026 yang
// membuat backup otomatis mati tanpa terlihat.
//
// Dua penjaga sumber ikut di bawah: ecosystem.config.cjs harus tetap
// mendeklarasikan NODE_ENV=production, dan deploy harus me-restart lewat berkas
// itu — bukan `pm2 restart <nama>`, yang menyegarkan environment dari shell
// sesi SSH (tanpa NODE_ENV).
//
// DEPLOY PINDAH KE WEBHOOK (7 Des 2026): `deploy-vps.yml` dihapus saat
// migrasi ke VPS baru; deploy jalan lewat endpoint webhook di VPS, bukan
// GitHub Actions. Empat test yang dulu membaca workflow itu diganti penjaga
// baru di bawah: skrip gerbang tetap ada di repo (endpoint memanggilnya
// dari checkout di VPS), kontrak gerbang terdokumentasi, dan workflow lama
// tidak hidup lagi. Apakah endpoint webhook benar-benar menjalankan gerbang
// itu BELUM terverifikasi — lihat docs/deploy-webhook.md, jangan klaim aman.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BASH, SKIP_TANPA_BASH } from './helpers/bash'
import { tmpTes, bersihkanFolderTes } from './helpers/tmp'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const GATE = path.join(ROOT, 'scripts', 'check-prod-env.sh')

const server = http.createServer((req, res) => {
  if (req.url === '/api/backup/status' || req.url === '/api/backup/status/local') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ startup: { outcome: 'not-run', reason: 'NODE_ENV=(tidak diset)' } }))
    return
  }
  res.writeHead(404)
  res.end('{}')
})

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as { port: number }).port

test.after(() => server.close())
test.after(bersihkanFolderTes)

interface Hasil {
  code: number
  out: string
}

/** Berkas /proc/<pid>/environ sintetis: entri dipisah NUL, seperti aslinya. */
function tulisEnviron(entries: string[]): string {
  const dir = tmpTes('prodenv-')
  const file = path.join(dir, 'environ')
  const buf = Buffer.from(entries.join('\0') + (entries.length ? '\0' : ''), 'utf8')
  fs.writeFileSync(file, buf)
  return file
}

function jalankanGerbang(env: Record<string, string>): Promise<Hasil> {
  return new Promise((resolve) => {
    const child = spawn(BASH, [GATE], {
      cwd: ROOT,
      env: {
        ...process.env,
        PM2_PID: '4242',
        BASE_URL: `http://127.0.0.1:${port}`,
        ...env,
      },
    })
    let out = ''
    child.stdout.on('data', (d) => (out += String(d)))
    child.stderr.on('data', (d) => (out += String(d)))
    child.on('close', (code) => resolve({ code: code ?? -1, out }))
  })
}

// ── Perilaku gerbang ────────────────────────────────────────────────────────

test('NODE_ENV=production → lolos', { skip: SKIP_TANPA_BASH }, async () => {
  const file = tulisEnviron(['PATH=/usr/bin', 'NODE_ENV=production', 'PORT=6000', 'pm_id=0'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 0, hasil.out)
  assert.match(hasil.out, /GERBANG 3a LOLOS/)
})

test('KASUS PRODUKSI: tanpa NODE_ENV → gagal dan sebabnya dinamai', { skip: SKIP_TANPA_BASH }, async () => {
  // Keadaan nyata proses pm2 17 Sep 2026: PORT ada, NODE_ENV sama sekali tidak.
  const file = tulisEnviron(['PATH=/usr/bin', 'PORT=6000', 'pm_id=0'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 1, hasil.out)
  assert.match(hasil.out, /TIDAK PUNYA NODE_ENV/)
  assert.match(hasil.out, /mode dev/)
  assert.match(hasil.out, /pm2 startOrReload ecosystem\.config\.cjs/)
})

test('NODE_ENV=development → gagal, nilainya ikut dicetak', { skip: SKIP_TANPA_BASH }, async () => {
  const file = tulisEnviron(['NODE_ENV=development', 'PORT=6000'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 1, hasil.out)
  assert.match(hasil.out, /NODE_ENV='development', bukan 'production'/)
})

test('NODE_ENV kosong → gagal, bukan dianggap production', { skip: SKIP_TANPA_BASH }, async () => {
  const file = tulisEnviron(['NODE_ENV=', 'PORT=6000'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 1, hasil.out)
  assert.match(hasil.out, /NODE_ENV='', bukan 'production'/)
})

test('variabel lain yang berakhiran NODE_ENV tidak dihitung', { skip: SKIP_TANPA_BASH }, async () => {
  // MY_NODE_ENV=production pernah cukup untuk membuat pencocokan longgar lolos.
  const file = tulisEnviron(['MY_NODE_ENV=production', 'APP_NODE_ENV=production'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 1, hasil.out)
  assert.match(hasil.out, /TIDAK PUNYA NODE_ENV/)
})

test('NODE_ENV=productionProduction tidak lolos (bukan kecocokan sebagian)', { skip: SKIP_TANPA_BASH }, async () => {
  const file = tulisEnviron(['NODE_ENV=productionProduction'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.equal(hasil.code, 1, hasil.out)
})

test('environment yang tidak terbaca → gagal dengan petunjuk, bukan lolos', { skip: SKIP_TANPA_BASH }, async () => {
  const hasil = await jalankanGerbang({ ENVIRON_FILE: '/tmp/tidak-ada-environ-xyz' })
  assert.equal(hasil.code, 1, hasil.out)
  assert.match(hasil.out, /tidak bisa dibaca/)
})

test('kegagalan mencetak diagnosis: deklarasi ecosystem dan laporan aplikasi', { skip: SKIP_TANPA_BASH }, async () => {
  const file = tulisEnviron(['PORT=6000'])
  const hasil = await jalankanGerbang({ ENVIRON_FILE: file })
  assert.match(hasil.out, /yang dideklarasikan ecosystem\.config\.cjs/)
  assert.match(hasil.out, /NODE_ENV: 'production'/)
  assert.match(hasil.out, /laporan aplikasi sendiri/)
  assert.match(hasil.out, /not-run/)
})

// ── Penjaga sumber: konfigurasi dan deploy tidak boleh lepas satu sama lain ──

function baca(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

/** Baris kode saja — komentar `#` dan `//` dibuang supaya penjaga tidak cocok
 *  dengan kalimat penjelas yang justru menyebut pola lamanya. */
function kode(rel: string): string {
  return baca(rel)
    .split('\n')
    .filter((l) => {
      const t = l.trim()
      return !t.startsWith('#') && !t.startsWith('//')
    })
    .join('\n')
}

test('ecosystem.config.cjs: NODE_ENV production, PORT, dan script berpath absolut', () => {
  const eco = kode('ecosystem.config.cjs')
  assert.match(eco, /NODE_ENV:\s*'production'/, 'NODE_ENV produksi hilang dari ecosystem.config.cjs')
  assert.match(eco, /PORT:\s*6000/)
  // Path relatif seperti 'tsx' hanya di-resolve pm2 di jalur start, dan itu di
  // sisi CLI. Jalur restart/reload dari berkas mengirim konfigurasi mentah ke
  // daemon, yang gagal me-resolve-nya dan menolak menyalakan proses — produksi
  // 502 pada 17 Sep 2026.
  assert.match(eco, /script:\s*path\.join\(__dirname/, "script harus path absolut, bukan 'tsx'")
})

// ── Penjaga sumber: gerbang deploy sudah pindah ke webhook ─────────────────
// deploy-vps.yml dihapus saat migrasi ke VPS baru (7 Des 2026). Yang dijaga
// di sini bukan lagi isi workflow, melainkan: (1) skrip gerbangnya tetap ada
// di repo (endpoint webhook memanggilnya dari checkout di VPS), (2) kontrak
// gerbang terdokumentasi di docs/deploy-webhook.md, (3) workflow lama tidak
// hidup lagi — kalau dihidupkan tanpa mematikan webhook, satu push deploy
// dua kali dan keduanya berebut me-restart pm2.

test('skrip gerbang deploy masih ada dan lolos syntax check', { skip: SKIP_TANPA_BASH }, async () => {
  for (const skrip of ['scripts/check-prod-env.sh', 'scripts/check-boot-backup.sh']) {
    const p = path.join(ROOT, skrip)
    assert.ok(fs.existsSync(p), `${skrip} hilang dari repo — endpoint webhook memanggilnya dari checkout di VPS`)
    await new Promise<void>((resolve, reject) => {
      const child = spawn(BASH, ['-n', p], { cwd: ROOT })
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${skrip}: bash -n gagal (exit ${code})`))))
    })
  }
})

test('kontrak deploy webhook mendokumentasikan gerbang yang wajib dijalankan endpoint', () => {
  const doc = baca('docs/deploy-webhook.md')
  assert.match(doc, /npm test/, 'kontrak harus mewajibkan test sebelum restart')
  assert.match(doc, /npm run build/, 'kontrak harus mewajibkan build sebelum restart')
  assert.match(doc, /\/api\/health\/live/, 'kontrak harus mewajibkan smoke test health')
  assert.match(doc, /pm2 delete arkxmotion/, 'kontrak harus memakai jalur start (delete + start), bukan restart')
  assert.match(doc, /pm2 start ecosystem\.config\.cjs/, 'kontrak harus menyalakan dari berkas ecosystem')
  assert.match(doc, /check-prod-env\.sh/, 'kontrak harus menyebut gerbang 3a')
  assert.match(doc, /check-boot-backup\.sh/, 'kontrak harus menyebut gerbang 3')
  assert.match(doc, /Status verifikasi/, 'kontrak harus menyatakan status verifikasi gerbang endpoint secara eksplisit')
  assert.match(doc, /arkx-deploy\.sh/, 'kontrak harus menamai skrip deploy live yang menjalankan gerbang')
})

test('workflow deploy GitHub Actions sudah tidak ada (deploy lewat webhook)', () => {
  assert.ok(
    !fs.existsSync(path.join(ROOT, '.github/workflows/deploy-vps.yml')),
    'deploy-vps.yml hidup lagi — satu push akan deploy dua kali (webhook + workflow). Matikan webhook dulu sebelum menghidupkan workflow ini.',
  )
})

test('rute /api/backup/* didaftarkan sebelum catch-all frontend production', () => {
  // Di production index.ts memasang app.get('/{*splat}') yang menjawab setiap
  // jalur /api/ dengan 404. Express mencocokkan menurut urutan pendaftaran,
  // jadi rute yang didaftarkan sesudahnya tidak pernah tercapai — dan itu hanya
  // terlihat kalau proses benar-benar berjalan sebagai production.
  const idx = kode('server/index.ts')
  const catchAll = idx.indexOf("app.get('/{*splat}'")
  assert.ok(catchAll > 0, "catch-all frontend production tidak ditemukan di server/index.ts")

  for (const rute of ['"/api/backup/status"', '"/api/backup/run"']) {
    const pos = idx.indexOf(rute)
    assert.ok(pos > 0, `rute ${rute} tidak ditemukan`)
    assert.ok(
      pos < catchAll,
      `rute ${rute} didaftarkan SETELAH catch-all frontend production, jadi selalu dijawab 404 saat isProd`,
    )
  }
})
