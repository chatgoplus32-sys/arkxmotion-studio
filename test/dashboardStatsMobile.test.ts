import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DASHBOARD = readFileSync(path.join(ROOT, 'src/pages/Dashboard.tsx'), 'utf8')

/**
 * Temuan audit mobile di HP Android James, 2026-12-05: empat kartu ringkasan
 * dashboard dalam grid 2 kolom labelnya terpotong elipsis di layar HP
 * ("CREDITS T…", "PAKET AK…", "TOTAL GEN…", "SUCCESS …") dan nilai paket
 * "Unlimited Member Pro" jadi "Unlimited M…".
 *
 * Penyebab: layout horizontal (ikon 40px + gap 12px + padding 16px) di kartu
 * selebar ~174px hanya menyisakan ~90px untuk teks, sementara label
 * "CREDITS TERPAKAI" (10px, tracking 0.2em) butuh ~128px dan nama paket
 * (15px) ~160px. Test di sini mengunci perbaikan: isi kartu ditumpuk
 * vertikal di bawah breakpoint sm agar teks memakai lebar penuh kartu,
 * tanpa truncate di mana pun pada label/nilai.
 */

// Potongan blok STATS ROW saja, supaya assert tidak kena truncate lain
// (mis. judul aktivitas atau provider) yang memang disengaja.
function statsBlock(): string {
  const start = DASHBOARD.indexOf('STATS ROW')
  const end = DASHBOARD.indexOf('Request Fitur', start)
  assert.ok(start !== -1 && end !== -1, 'Blok STATS ROW tidak ditemukan di Dashboard.tsx')
  return DASHBOARD.slice(start, end)
}

test('kartu ringkasan: label dan nilai tidak memakai truncate (boleh membungkus)', () => {
  const block = statsBlock()
  assert.ok(!block.includes('truncate'), 'Kartu ringkasan masih memakai truncate — label/nilai bisa terpotong elipsis di HP')
})

test('kartu ringkasan: isi ditumpuk vertikal di HP, horizontal mulai sm', () => {
  const block = statsBlock()
  assert.ok(
    block.includes('flex flex-col items-start gap-2 sm:flex-row sm:items-center'),
    'Kartu ringkasan tidak menumpuk vertikal di HP (flex-col) dan horizontal di sm+',
  )
})

test('kartu ringkasan: baris nilai min-h (bukan h tetap) supaya tidak memotong nilai dua baris', () => {
  const block = statsBlock()
  assert.ok(block.includes('min-h-7 items-center'), 'Baris nilai kartu ringkasan tidak memakai min-h-7')
  assert.ok(!block.includes(' h-7 '), 'Baris nilai masih memakai tinggi tetap h-7 — nilai dua baris di HP akan terpotong')
})

test('kartu ringkasan: nama paket lebih kecil di HP agar muat satu baris', () => {
  const block = statsBlock()
  assert.ok(block.includes("c.isText ? 'text-sm sm:text-[15px]'"), 'Nilai teks (nama paket) tidak diperkecil di HP')
})

test('kartu ringkasan: keempat label dan grid 2 kolom di HP tetap ada', () => {
  const block = statsBlock()
  for (const label of ['Kredit Terpakai', 'Paket Aktif', 'Total Generate', 'Tingkat Berhasil']) {
    assert.ok(block.includes(`label: '${label}'`), `Label kartu ringkasan "${label}" hilang`)
  }
  assert.ok(block.includes('grid grid-cols-2'), 'Grid kartu ringkasan tidak lagi 2 kolom di HP')
  assert.ok(block.includes('lg:grid-cols-4'), 'Grid kartu ringkasan tidak lagi 4 kolom di desktop')
})
