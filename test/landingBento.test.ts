/**
 * SEGEL pass UI "minimal + kaca + bento" pada halaman publik:
 *  - kaca memakai blur penuh hanya mulai sm (HP tetap ringan);
 *  - grid fitur landing punya kartu unggulan (bento) tanpa menyisakan baris pincang;
 *  - nav landing menandai section aktif secara semantik (desktop & mobile);
 *  - halaman auth ikut aturan blur yang sama.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('landing: kaca ringan di HP, penuh mulai sm', () => {
  const s = baca('../src/pages/LandingPage.tsx')
  assert.ok(s.includes('backdrop-blur-md sm:backdrop-blur-xl'), 'kaca kartu turun blur di HP')
  assert.ok(s.includes('backdrop-blur-lg sm:backdrop-blur-2xl'), 'navbar turun blur di HP')
  assert.ok(!s.replaceAll('sm:backdrop-blur-xl', '').includes('backdrop-blur-xl'), 'tidak ada blur-xl tanpa guard sm')
})

test('landing: grid fitur bento dengan kartu unggulan 2 kolom di lg', () => {
  const s = baca('../src/pages/LandingPage.tsx')
  assert.ok(s.includes('features.map((f, i)'), 'map fitur harus mengenal index')
  assert.ok(s.includes("i === 0 ? 'lg:col-span-2' : ''"), 'kartu fitur pertama jadi unggulan')
  // 8 fitur + 1 sel unggulan = 9 sel = 3 baris penuh di 3 kolom.
  assert.ok(s.includes('lg:grid-cols-3'), 'grid fitur tetap 3 kolom di lg')
})

test('landing: nav aktif semantik di desktop & mobile', () => {
  const s = baca('../src/pages/LandingPage.tsx')
  const n = s.split("aria-current={aktif === n.id ? 'location' : undefined}").length - 1
  assert.equal(n, 2, 'aria-current dipasang di nav desktop dan mobile')
})

test('halaman auth: blur kaca dikurangi di HP', () => {
  for (const f of ['Login', 'Register', 'ForgotPassword', 'ResetPassword']) {
    const s = baca(`../src/pages/${f}.tsx`)
    assert.ok(s.includes('backdrop-blur-md sm:backdrop-blur-xl'), `${f} belum memakai blur bertingkat`)
  }
})
