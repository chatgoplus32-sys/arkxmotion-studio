// ─── Remark sukses pembayaran paket Unlimited ARKX Nxbot ────────────────────
//
// Begitu pembayaran paket Unlimited terverifikasi berhasil, halaman Top Up
// menampilkan remark operator:
//   ━━━━ ✅ PEMBAYARAN BERHASIL ━━━━
//   ♾️ Unlimited 1 Minggu aktif
//   ⚠️ NO GARANSI — ...
//   Terima kasih! 🎉
// Yang dikunci di sini: label durasi per varian paket (7→1 Minggu, 30→1 Bulan,
// 365→1 Tahun, 1→1 Hari) dan isi persis blok remark, termasuk baris NO GARANSI.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  nexabotUnlimitedDurationLabel,
  nexabotUnlimitedSuccessRemark,
} from '../src/lib/nexabotWallet.ts'

test('label durasi paket: 1/7/30/365 hari dan nilai lain', () => {
  assert.equal(nexabotUnlimitedDurationLabel(1), '1 Hari')
  assert.equal(nexabotUnlimitedDurationLabel(7), '1 Minggu')
  assert.equal(nexabotUnlimitedDurationLabel(30), '1 Bulan')
  assert.equal(nexabotUnlimitedDurationLabel(365), '1 Tahun')
  assert.equal(nexabotUnlimitedDurationLabel(14), '14 Hari')
})

test('remark Unlimited Mingguan persis format operator (termasuk NO GARANSI)', () => {
  assert.deepEqual(nexabotUnlimitedSuccessRemark(7), [
    '━━━━━━━━━━━━━━━━━━━━',
    '✅ PEMBAYARAN BERHASIL',
    '━━━━━━━━━━━━━━━━━━━━',
    '',
    '♾️ Unlimited 1 Minggu aktif',
    '',
    '⚠️ NO GARANSI — layanan/trik bisa mati kapan saja. Kami tidak bertanggung jawab. Harga murah ini hasil oprekan di belakang.',
    '',
    'Terima kasih! 🎉',
  ])
})

test('remark mengikuti durasi paket lain; Booster memakai namanya sendiri', () => {
  assert.ok(nexabotUnlimitedSuccessRemark(30).includes('♾️ Unlimited 1 Bulan aktif'))
  assert.ok(nexabotUnlimitedSuccessRemark(365).includes('♾️ Unlimited 1 Tahun aktif'))
  assert.ok(nexabotUnlimitedSuccessRemark(1, true).includes('♾️ Premium Booster 1 Hari aktif'))
})
