// ─── Penjaga P0-1/P0-2 audit 7 Des 2026: tidak ada secret deploy di repo ───
// `scripts/deploy-vps.sh` (skrip deploy VPS yang sudah mati sejak deploy
// pindah ke webhook) dan `scripts/deploy-webhook.sh` (draf server webhook
// yang tidak pernah dipakai dan tidak bisa jalan sebagai server HTTP)
// dihapus dari repo. Keduanya pernah menjadi tempat secret produksi
// ditulis — deploy-vps.sh menulis JWT/CRON/SMTP ke `.env` VPS, dan draf
// webhook membaca secret dari environment tapi memverifikasinya dengan
// cara yang salah. Test ini menjaga agar keduanya tidak kembali, dan
// agar tidak ada nilai secret literal yang muncul di skrip mana pun di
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

test('skrip deploy mati dan draf webhook sudah tidak ada di repo', () => {
  for (const file of ['scripts/deploy-vps.sh', 'scripts/deploy-webhook.sh']) {
    assert.ok(
      !fs.existsSync(path.join(ROOT, file)),
      `${file} kembali ke repo — skrip deploy mati / draf webhook yang sudah dihapus (P0-1/P0-2 audit 7 Des 2026). Jangan kembalikan; endpoint live ada di luar repo.`,
    )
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

test('dokumen webhook mencatat penghapusan skrip draf', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'deploy-webhook.md'), 'utf8')
  assert.match(doc, /scripts\/deploy-webhook\.sh` dihapus dari repo/)
  assert.match(doc, /X-Hub-Signature-256/)
})
