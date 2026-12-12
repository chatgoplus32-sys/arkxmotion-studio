/**
 * SEGEL: jalur utama pembayaran adalah QRIS dinamis VelianPay (nominal unik
 * + verifikasi otomatis). QRIS statis merchant (/qris-gopay-arkx.png) HANYA boleh
 * dirender sebagai fallback manual darurat di SATU tempat: QrisPanel
 * (src/components/QrisPayment.tsx), saat checkout dinamis tidak tersedia.
 * Di jalur manual, identitas pembayaran adalah nominal unik per pengajuan
 * (amount_total baris topup) yang dicocokkan dari mutasi/email atau
 * dikonfirmasi admin — bukan QR-nya yang unik.
 *
 * Di luar pengecualian sempit itu, referensi QRIS statis lain dan metode
 * bayar DANA (nomor/nama penerima) tetap dilarang di seluruh src.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function walkTs(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walkTs(p))
    else if (/\.(ts|tsx|js|jsx|css|html|md)$/.test(name)) out.push(p)
  }
  return out
}

const SRC_FILES = walkTs(join(ROOT, 'src'))
const rel = (p: string) => relative(ROOT, p).replaceAll('\\', '/')

const FORBIDDEN: Array<[string, string]> = [
  ['QRIS_IMG', 'konstanta gambar QRIS statis'],
  ['QRIS_MERCHANT', 'nama merchant QRIS statis'],
  ['QRIS_NMID', 'NMID QRIS statis'],
  ['PaymentMethodToggle', 'toggle metode bayar DANA/QRIS statis'],
  ['DANA_NUMBER', 'nomor DANA statis'],
  ['DANA_NAME', 'nama penerima DANA statis'],
  ['082280204445', 'nomor DANA statis (literal)'],
  ['Yusuf Prihandoko', 'nama penerima DANA statis (literal)'],
]

test('tidak ada referensi QRIS statis / metode DANA di src', () => {
  assert.ok(SRC_FILES.length > 50, 'walk src harus menemukan banyak file')
  for (const file of SRC_FILES) {
    const src = readFileSync(file, 'utf8')
    for (const [token, label] of FORBIDDEN) {
      assert.ok(
        !src.includes(token),
        `${rel(file)} masih mengandung ${label} (${token}) — ` +
          'pembayaran utama harus lewat QRIS dinamis VelianPay (statis hanya fallback manual terpusat)',
      )
    }
  }
})

test('qris-gopay-arkx hanya boleh dirujuk QRIS_MANUAL_SRC di QrisPayment (fallback manual)', () => {
  const pengecualian = join(ROOT, 'src/components/QrisPayment.tsx')
  for (const file of SRC_FILES) {
    if (file === pengecualian) continue
    const src = readFileSync(file, 'utf8')
    assert.ok(!src.includes('qris-gopay-arkx'), `${rel(file)} mereferensikan aset QRIS statis di luar fallback manual`)
  }
  const panel = readFileSync(pengecualian, 'utf8')
  assert.ok(panel.includes("const QRIS_MANUAL_SRC = '/qris-gopay-arkx.png'"), 'konstanta fallback manual harus terpusat')
  assert.ok(panel.includes('src={QRIS_MANUAL_SRC}'), 'QrisPanel harus merender QRIS_MANUAL_SRC')
})
