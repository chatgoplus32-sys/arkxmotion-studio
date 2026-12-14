/**
 * SEGEL log stok ARKX Nxbot: saat akun/kredit kosong, log operator harus
 * menyebut "sedang refill" dengan jelas; deteksi tidak boleh salah membaca
 * rate limit atau kunci salah sebagai stok kosong; log di-throttle.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const { isNexabotStockEmptyText, logNexabotStok } = await import('../server/lib/nexabotStock.js')

test('deteksi stok kosong: hanya frasa tagihan yang jelas', () => {
  const kosong = [
    'Insufficient credits',
    'not enough balance',
    'quota exceeded',
    'kredit tidak cukup',
    'saldo habis',
    'credits exhausted',
    'HTTP 402',
  ]
  for (const t of kosong) assert.equal(isNexabotStockEmptyText(t), true, `${t} harus terdeteksi`)
  const bukan = ['rate limit exceeded', 'too many requests', 'unauthorized', 'invalid api key', '', 'success']
  for (const t of bukan) assert.equal(isNexabotStockEmptyText(t), false, `${t} bukan stok kosong`)
})

test('log stok di-throttle per kunci (5 menit)', () => {
  const asli = console.warn
  const pesan: string[] = []
  console.warn = (m: string) => { pesan.push(String(m)) }
  try {
    assert.equal(logNexabotStok('uji-throttle', 'pertama', 1_000_000), true)
    assert.equal(logNexabotStok('uji-throttle', 'kedua', 1_000_000 + 60_000), false, '60 dtk masih ditahan')
    assert.equal(logNexabotStok('uji-throttle', 'ketiga', 1_000_000 + 5 * 60_000), true, 'setelah 5 mnt boleh lagi')
  } finally {
    console.warn = asli
  }
  assert.equal(pesan.length, 2)
  assert.match(pesan[0], /^\[nexabot\] /)
})

test('relay Nxbot memanggil log stok di tiga kondisi', () => {
  const s = readFileSync(new URL('../server/lib/arkxNexabot.ts', import.meta.url), 'utf8')
  assert.ok(s.includes('logNexabotAkunKosong'), 'stok akun kosong dilog')
  assert.ok(s.includes('logNexabotSemuaSibuk'), 'semua jalur sibuk dilog')
  assert.ok(s.includes('logNexabotKreditKosong'), 'kredit upstream kosong dilog')
  const modul = readFileSync(new URL('../server/lib/nexabotStock.ts', import.meta.url), 'utf8')
  assert.ok(modul.includes('sedang refill'), 'pesan menyebut sedang refill')
})
