import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// Logo brand di shell member harus TUNGGAL per bar: wordmark gambar sudah
// memuat ikon A + ARKXMOTION + STUDIO, jadi tidak boleh ditambah ikon kotak
// atau teks STUDIO terpisah (keluhan member: logo terlihat ganda).
const brand = fs.readFileSync('src/components/layout/BrandLogo.tsx', 'utf8')
const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8')
const header = fs.readFileSync('src/components/layout/Header.tsx', 'utf8')

test('BrandLogo adalah satu-satunya sumber gambar logo di shell member', () => {
  assert.ok(brand.includes('/landing/arkx-logo-brand.webp'), 'varian full memakai wordmark')
  assert.ok(brand.includes('/favicon-64.png'), 'varian mark memakai ikon A')
  for (const [nama, isi] of [['Sidebar', sidebar], ['Header', header]] as const) {
    assert.ok(isi.includes('BrandLogo'), `${nama} memakai BrandLogo`)
    assert.ok(!isi.includes('arkx-logo-brand'), `${nama} tidak memuat wordmark langsung`)
    assert.ok(!isi.includes('favicon-64'), `${nama} tidak memuat ikon A langsung`)
  }
})

test('header drawer/sidebar tidak menampilkan logo ganda atau teks STUDIO terpisah', () => {
  assert.ok(!sidebar.includes('sidebar-brand-logo'), 'kelas logo lama hilang')
  assert.ok(!/>Studio</.test(sidebar), 'tidak ada teks STUDIO terpisah di bawah logo')
  assert.ok(!header.includes('arkx-brand-mark'), 'kotak ikon Sparkles lama di header hilang')
})
