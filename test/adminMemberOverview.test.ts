/**
 * SEGEL fitur Member & Saldo: endpoint admin /member-overview menggabungkan
 * saldo semua wallet + paket unlimited + usage per member, halaman admin
 * menampilkan ringkasannya, dan route+menu terdaftar.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('endpoint member-overview menggabungkan saldo, paket, generate', () => {
  const s = baca('../server/routes/admin.ts')
  assert.ok(s.includes("router.get('/member-overview'"), 'route member-overview ada')
  for (const t of ['nexabot_balance', 'createpulse_balance', 'muse_balance', 'seavi_balance', 'posbot_balance', 'kie_balance', 'dirghi_balance', 'sml_balance', 'universeai_balance', 'clipper_balance', 'arkx_api_balance']) {
    assert.ok(s.includes(t), `endpoint harus membaca ${t}`)
  }
  for (const t of ['nexabot_usage', 'clipper_usage', 'nexabot_topup', 'clipper_unlimited', 'arkx_api_package']) {
    assert.ok(s.includes(t), `endpoint harus membaca ${t}`)
  }
  assert.ok(s.includes('balance_rp_total'), 'total saldo rupiah per member ada')
  assert.ok(s.includes("costColumn: 'amount'"), 'Clipper memakai kolom amount')
  assert.ok(s.includes('kolomBiaya'), 'kolom biaya per tabel dipakai di agregat')
  assert.ok(s.includes('berhasil') && s.includes('gagal'), 'ringkasan generate berhasil/gagal ada')
})

test('halaman + routing + menu terdaftar', () => {
  const page = baca('../src/pages/AdminMemberOverview.tsx')
  assert.ok(page.includes('Saldo tersisa'), 'halaman menampilkan saldo tersisa')
  assert.ok(page.includes('Paket aktif'), 'halaman menampilkan paket aktif')
  assert.ok(baca('../src/App.tsx').includes('/admin/member-overview'), 'route App ada')
  assert.ok(baca('../src/components/layout/Sidebar.tsx').includes("label: 'Member & Saldo'"), 'menu sidebar ada')
})

test('segel: spesifikasi SML memakai kolom cost, bukan amount', () => {
  const s = baca('../server/lib/providerMasterKey.ts')
  const blok = s.slice(s.indexOf('sml: {'), s.indexOf('universeai: {'))
  assert.ok(!blok.includes("usageAmountColumn: 'amount'"), 'SML tidak boleh memakai kolom amount')
  assert.ok(s.includes('catch {') && s.includes('return false'), 'hasRecentPaidUsage tahan error skema')
})
