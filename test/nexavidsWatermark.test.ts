// ─── Pembersih watermark Python untuk hasil NexaVids ────────────────────────
//
// NexaVids menyimpan hasil lewat server, dan pembersihnya harus pipeline
// Python yang sama dengan jalur motion control RunningHub (bukan blur region
// biasa). Yang dikunci di sini:
//  1. Buffer hasil benar-benar lewat pipeline; output pipeline yang dipakai.
//  2. Pipeline gagal (exit ≠ 0 / tidak ada output) → buffer ASLI kembali,
//     applied=false + alasan — simpan tidak pernah menggantung.
//  3. Kebijakan 27 Des 2026: yang ber-watermark hanya Omni Flash 1.2
//     (pembersih standar) dan premium-web (pipeline python); Veo/NexaVids/
//     HappyWAN/Seedance bersih dari upstream dan disimpan langsung
//     (pembersih: 'tidak') — membersihkannya hanya memicu HTTP 524.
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

test('segel sumber: hanya Omni + premium-web dibersihkan, model lain simpan langsung', () => {
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  // Fallback pembersih standar tetap ada untuk jalur yang membersihkan.
  assert.match(route, /cleanVideoWithPython\(bufferHasil\)/)
  assert.match(route, /bersih = await cleanVideoIfVideo\(bufferHasil, sniffedHasil\.mimeType, sniffedHasil\.ext, \{/, 'fallback pembersih standar tetap ada')
  // Premium-web (HappyWan 45s/Seedance jalur web) tetap pipeline python:
  // pembersih standar tercatat gemini-exact pada frame 480p tapi logo
  // masih terlihat (kasus nyata 20 Des 2026).
  assert.ok(route.includes("/api/premium/jobs/${jobId}/download`, { cookieSaja: true, pembersih: 'python' }"), 'simpan premium-web harus meminta pembersih python')
  assert.equal((route.match(/pembersih: 'python'/g) || []).length, 1)
  // Veo, NexaVids, HappyWAN, Seedance 2.5 Flash: bersih dari upstream,
  // simpan langsung tanpa pembersihan (anti HTTP 524, 27 Des 2026).
  assert.equal((route.match(/pembersih: 'tidak'/g) || []).length, 4)
  assert.ok(route.includes("/seedance25flash/save/:id"), 'route simpan Seedance 2.5 Flash ada')
  assert.ok(existsSync(new URL('../server/lib/watermarkPython.ts', import.meta.url)))
})
