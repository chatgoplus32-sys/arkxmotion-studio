// ─── Pembersih watermark Python untuk hasil NexaVids ────────────────────────
//
// NexaVids menyimpan hasil lewat server, dan pembersihnya harus pipeline
// Python yang sama dengan jalur motion control RunningHub (bukan blur region
// biasa). Yang dikunci di sini:
//  1. Buffer hasil benar-benar lewat pipeline; output pipeline yang dipakai.
//  2. Pipeline gagal (exit ≠ 0 / tidak ada output) → buffer ASLI kembali,
//     applied=false + alasan — simpan tidak pernah menggantung.
//  3. Kebijakan 27 Des 2026 (ditegaskan pemilik): yang ber-watermark
//     HANYA Omni Flash 1.2 provider ARKX Nxbot (pembersih standar);
//     Veo/NexaVids/HappyWAN/Seedance/premium-web bersih dari upstream
//     dan disimpan langsung (pembersih: 'tidak', via 'tidak-perlu'
//     supaya klien tidak membersihkan ulang di browser).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const dir = mkdtempSync(path.join(os.tmpdir(), 'wm-python-uji-'))
const fakeOk = path.join(dir, 'python-ok.sh')
const fakeGagal = path.join(dir, 'python-gagal.sh')
writeFileSync(fakeOk, '#!/bin/sh\nin=""; out=""\nwhile [ $# -gt 0 ]; do case "$1" in --input) in="$2"; shift 2;; --output) out="$2"; shift 2;; *) shift;; esac; done\nprintf "bersih-dari-pipeline" > "$out"\n')
writeFileSync(fakeGagal, '#!/bin/sh\nexit 1\n')
const { chmodSync } = await import('node:fs')
chmodSync(fakeOk, 0o755)
chmodSync(fakeGagal, 0o755)

const { cleanVideoWithPython } = await import('../server/lib/watermarkPython.ts')

test('pipeline python dipakai: output bersihnya yang dikembalikan', async () => {
  process.env.PYTHON_EXECUTABLE = fakeOk
  try {
    const hasil = await cleanVideoWithPython(Buffer.from('video-kotor'))
    assert.equal(hasil.applied, true)
    assert.equal(hasil.via, 'python-pipeline')
    assert.equal(hasil.buffer.toString(), 'bersih-dari-pipeline')
  } finally {
    delete process.env.PYTHON_EXECUTABLE
  }
})

test('pipeline gagal: buffer asli kembali dengan alasan, bukan throw', async () => {
  process.env.PYTHON_EXECUTABLE = fakeGagal
  try {
    const asli = Buffer.from('video-kotor')
    const hasil = await cleanVideoWithPython(asli)
    assert.equal(hasil.applied, false)
    assert.equal(hasil.via, 'none')
    assert.equal(hasil.buffer, asli)
    assert.match(String(hasil.reason), /keluar 1/)
  } finally {
    delete process.env.PYTHON_EXECUTABLE
  }
})

test('segel sumber: hanya Omni Flash 1.2 dibersihkan, model lain simpan langsung', () => {
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(route, /const bersih = await cleanVideoIfVideo\(bufferHasil, sniffedHasil\.mimeType, sniffedHasil\.ext, \{/, 'pembersih standar Omni tetap ada')
  // Tidak ada lagi jalur pembersih python / pengecualian affiliate-auto:
  // yang ber-watermark hanya Omni Flash 1.2 (27 Des 2026).
  assert.equal((route.match(/pembersih: 'python'/g) || []).length, 0)
  assert.ok(!route.includes("opts.pembersih !== 'tidak' ||"), 'tidak ada pengecualian pembersihan di luar Omni')
  // Veo, NexaVids, HappyWAN, Seedance 2.5 Flash, premium-web: bersih
  // dari upstream, simpan langsung tanpa pembersihan.
  assert.equal((route.match(/pembersih: 'tidak'/g) || []).length, 5)
  assert.ok(route.includes("/api/premium/jobs/${jobId}/download`, { cookieSaja: true, pembersih: 'tidak' }"), 'simpan premium-web langsung tanpa pembersih')
  assert.ok(route.includes("/seedance25flash/save/:id"), 'route simpan Seedance 2.5 Flash ada')
  // via 'tidak-perlu' diteruskan ke klien, dan klien menghormatinya:
  // model tanpa watermark tidak dibersihkan ulang di browser.
  assert.ok(route.includes("via: 'tidak-perlu'"), 'server menandai tidak-perlu')
  const klien = readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(klien.includes("watermarkServer?.via !== 'tidak-perlu'"), 'klien melewati pembersihan browser untuk model tanpa watermark')
  assert.ok(existsSync(new URL('../server/lib/watermarkPython.ts', import.meta.url)))
})
