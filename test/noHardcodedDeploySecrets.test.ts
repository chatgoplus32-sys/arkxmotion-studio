// ─── Penjaga P0-1/P0-2 audit 7 Des 2026: tidak ada secret deploy di repo ───
// `scripts/deploy-vps.sh` (skrip deploy VPS yang sudah mati sejak deploy
// pindah ke webhook) pernah menulis JWT/CRON/SMTP ke `.env` VPS dan
// dijaga tetap absen. Draf `scripts/deploy-webhook.sh` lama (server HTTP
// yang tidak bisa jalan) digantikan 25 Des 2026 oleh skrip deploy baru
// yang patuh kontrak — keberadaannya kini dijaga isinya (lock, gerbang
// test, start via ecosystem), bukan dilarang mutlak. Test ini juga
// menjaga agar tidak ada nilai secret literal di skrip mana pun di
// bawah scripts/.
//
// Yang dijaga di sini HANYA repo: menghapus file tidak menghapus secret
// dari histori git dan tidak merotasi nilai yang sudah dipakai di VPS.
// Daftar rotasi (butuh akses VPS) ada di deskripsi PR yang menghapus
// kedua file ini.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const SCRIPTS = path.join(ROOT, 'scripts')

// Nama variabel yang nilainya adalah secret produksi. Penugasan ke
// nama-nama ini hanya boleh: kosong, referensi variabel/environment
// (`${...}` / `$VAR`), atau hasil perintah (`$(openssl ...)` dan
// sejenisnya) — tidak pernah nilai literal.
const NAMA_SECRET = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'CRON_SECRET',
  'SMTP_PASS',
  'DEPLOY_WEBHOOK_SECRET',
  'WEBHOOK_SECRET',
  'GITHUB_WEBHOOK_SECRET',
]

// Placeholder yang jelas-jelas bukan nilai asli (contoh di dokumentasi).
const PLACEHOLDER = /^(your-|xxx+|example|placeholder|change-me|isi-|<[^>]*>)/i

/** Nilai penugasan shell dinyatakan aman, atau alasan ia tidak aman. */
function nilaiAman(nilaiMentah: string): string | null {
  const nilai = nilaiMentah.trim().replace(/^['"]|['"]$/g, '').trim()
  if (nilai === '') return null
  if (nilai.startsWith('$')) return null // $VAR, ${VAR}, $(perintah ...)
  if (PLACEHOLDER.test(nilai)) return null
  return 'nilai literal'
}

test('skrip deploy mati tetap absen; skrip webhook repo patuh kontrak bila ada', () => {
  assert.ok(
    !fs.existsSync(path.join(ROOT, 'scripts/deploy-vps.sh')),
    'scripts/deploy-vps.sh kembali ke repo — skrip deploy mati yang pernah menulis secret produksi ke .env VPS (P0-1 audit 7 Des 2026). Jangan kembalikan.',
  )
  // 25 Des 2026: draf webhook lama (P0-2, tidak bisa jalan sebagai server
  // HTTP) digantikan skrip deploy baru yang disengaja. Keberadaannya
  // sekarang dijaga dengan kontraknya, bukan dilarang mutlak: lock +
  // antrean pending, gerbang test SEBELUM build, start lewat ecosystem
  // (delete + start, BUKAN restart nama proses), dan health check.
  const webhookPath = path.join(ROOT, 'scripts/deploy-webhook.sh')
  if (fs.existsSync(webhookPath)) {
    const isi = fs.readFileSync(webhookPath, 'utf8')
    for (const wajib of ['flock', 'npm test', 'pm2 delete arkxmotion', 'pm2 start ecosystem.config.cjs', '/api/health']) {
      assert.ok(isi.includes(wajib), `scripts/deploy-webhook.sh wajib memuat "${wajib}" (kontrak docs/deploy-webhook.md)`)
    }
    const executable = isi.split(/\r?\n/).filter((l) => !l.trim().startsWith('#')).join('\n')
    assert.ok(!executable.includes('pm2 restart'), 'scripts/deploy-webhook.sh dilarang memakai pm2 restart <nama> — wajib delete + start ecosystem.config.cjs')
  }
})

test('tidak ada nilai secret literal di skrip mana pun di scripts/', () => {
  const pelanggaran: string[] = []
  for (const entri of fs.readdirSync(SCRIPTS, { withFileTypes: true })) {
    if (!entri.isFile()) continue
    const isi = fs.readFileSync(path.join(SCRIPTS, entri.name), 'utf8')
    isi.split(/\r?\n/).forEach((baris, i) => {
      if (baris.trim().startsWith('#')) return
      for (const nama of NAMA_SECRET) {
        // Penugasan shell: NAME=... atau export NAME=... (bukan kemunculan
        // nama di komentar, string, atau pemakaian $NAME di tempat lain).
        const cocok = new RegExp(`(?:^|\\s|;)\\s*(?:export\\s+)?${nama}=([^\\s#]*)`).exec(baris)
        if (!cocok) continue
        const alasan = nilaiAman(cocok[1])
        // Laporkan file:baris:nama saja — TIDAK PERNAH nilainya.
        if (alasan) pelanggaran.push(`${entri.name}:${i + 1}: ${nama} (${alasan})`)
      }
    })
  }
  assert.deepEqual(pelanggaran, [], `nilai secret literal di scripts/:\n${pelanggaran.join('\n')}`)
})

test('dokumen webhook mencatat kontrak skrip deploy repo', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'deploy-webhook.md'), 'utf8')
  assert.match(doc, /scripts\/deploy-webhook\.sh/)
  assert.match(doc, /flock/)
  assert.match(doc, /X-Hub-Signature-256/)
})
