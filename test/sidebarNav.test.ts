import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { getRouteInfo } from '../src/lib/routeMeta'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SIDEBAR = readFileSync(path.join(ROOT, 'src/components/layout/Sidebar.tsx'), 'utf8')
const DASHBOARD = readFileSync(path.join(ROOT, 'src/pages/Dashboard.tsx'), 'utf8')
const PALETTE = readFileSync(path.join(ROOT, 'src/components/layout/CommandPalette.tsx'), 'utf8')
const APP = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
// Menu member kini bersumber tunggal di src/lib/navMenu.ts (rombak mobile
// 2026-12-20); admin tetap di Sidebar.tsx.
const NAVMENU = readFileSync(path.join(ROOT, 'src/lib/navMenu.ts'), 'utf8')

/**
 * Prioritas #2 audit UI 2026-12-05: sidebar 50+ item sulit di-scan, dua tool
 * upscale video berlabel nyaris identik, dan dashboard punya tiga jalur
 * shortcut duplikat (hero, "Mulai 3 Langkah", Quick Generate).
 */

function sidebarHrefs(): string[] {
  const itemsOnly = NAVMENU.slice(NAVMENU.indexOf('export const NAV_ITEMS'), NAVMENU.indexOf('export const BOTTOM_NAV'))
  return [...(itemsOnly + SIDEBAR).matchAll(/href: '([^']+)'/g)].map((m) => m[1]).filter((h) => h.startsWith('/'))
}

function appRoutes(): Set<string> {
  return new Set([...APP.matchAll(/path="([^"]+)"/g)].map((m) => m[1]))
}

test('semua rute sidebar ada di App.tsx (tidak ada menu mati)', () => {
  const routes = appRoutes()
  for (const href of sidebarHrefs()) {
    assert.ok(routes.has(href), `Sidebar menaut ke "${href}" tapi tidak ada <Route path="${href}"> di App.tsx`)
  }
})

test('tidak ada rute duplikat di sidebar', () => {
  const hrefs = sidebarHrefs()
  const seen = new Set<string>()
  for (const href of hrefs) {
    assert.ok(!seen.has(href), `Rute "${href}" muncul dua kali di sidebar`)
    seen.add(href)
  }
})

test('grup satu item "PosBot AI" sudah dibubarkan', () => {
  assert.ok(!SIDEBAR.includes("'PosBot AI'"), 'Sidebar masih memuat grup "PosBot AI"')
  assert.ok(!SIDEBAR.includes('renderNavGroup(posbotNav'), 'Sidebar masih merender grup posbotNav')
})

test('upscale video ARKX PSbot tampil, RunningHub disembunyikan sementara (KOID)', () => {
  for (const src of [SIDEBAR, PALETTE, NAVMENU]) {
    assert.ok(!src.includes("label: 'Video Upscale (RunningHub)'"), 'Menu Video Upscale RunningHub harus disembunyikan')
  }
  assert.ok(NAVMENU.includes('Video Lebih Tajam'), 'Label awam "Video Lebih Tajam" hilang')
  assert.ok(!SIDEBAR.includes("label: 'Video Upscaler'"), 'Label ambigu "Video Upscaler" masih ada di sidebar')
  assert.ok(!SIDEBAR.includes("label: 'Upscale Video',"), 'Label ambigu "Upscale Video" masih ada di sidebar')
  assert.ok(!SIDEBAR.includes('Upscale Video (ARKX PSbot)'), 'Label jargon provider di menu harus diganti label awam')
})

test('grup Admin dipecah: item harian terlihat, item sistem bisa diciutkan', () => {
  assert.ok(SIDEBAR.includes('adminSystemNav'), 'Sidebar tidak punya grup adminSystemNav')
  assert.ok(SIDEBAR.includes("label: 'Admin · Sistem'") || SIDEBAR.includes("'Admin · Sistem'"), 'Grup "Admin · Sistem" hilang')
  // Default tertutup: hanya terbuka bila localStorage menyimpan '1'.
  assert.ok(
    SIDEBAR.includes("localStorage.getItem('arkxmotion.sidebar.adminSystemOpen') === '1'"),
    'Grup Admin · Sistem harus default tertutup (hanya terbuka bila tersimpan)',
  )
  for (const label of ['User Management', 'Approval TopUp', 'Membership', 'Upload Token', 'Order Token']) {
    assert.ok(SIDEBAR.includes(`label: '${label}'`), `Item admin harian "${label}" hilang`)
  }
  for (const label of ['Usage Analytics', 'Activity Feed', 'Credit Management', 'Affiliate Admin', 'System Settings', 'System Health', 'Notifications']) {
    assert.ok(SIDEBAR.includes(`label: '${label}'`), `Item admin sistem "${label}" hilang`)
  }
})

test('mode collapsed menampilkan tooltip label (bukan label hilang total)', () => {
  assert.ok(SIDEBAR.includes('miniTip'), 'Sidebar tidak punya state tooltip mode mini')
  assert.ok(SIDEBAR.includes('left-[84px]'), 'Tooltip mode mini tidak dirender fixed di samping rail')
  assert.ok(SIDEBAR.includes('showMiniTip'), 'Item sidebar tidak memasang handler tooltip mode mini')
})

test('dashboard: shortcut hero dan kartu "Mulai 3 Langkah" sudah dihapus', () => {
  assert.ok(!DASHBOARD.includes('HERO_ACTIONS'), 'Dashboard masih memuat HERO_ACTIONS (shortcut duplikat di hero)')
  assert.ok(!DASHBOARD.includes("title: 'Pilih Tool'"), 'Kartu langkah "Pilih Tool" masih ada')
  assert.ok(!DASHBOARD.includes("title: 'Upload & Isi'"), 'Kartu langkah "Upload & Isi" masih ada')
  // Onboarding baru: satu banner ramping yang hanya mengarah ke /quick-start.
  assert.ok(DASHBOARD.includes('Lihat Panduan 3 Langkah'), 'Banner onboarding baru hilang')
})

test('dashboard: Quick Generate tetap menjadi satu-satunya blok shortcut', () => {
  assert.ok(DASHBOARD.includes('QUICK_TOOLS'), 'Blok shortcut hilang dari dashboard')
  assert.ok(DASHBOARD.includes('Mau buat apa hari ini?'), 'Judul awam dashboard hilang')
  assert.ok(DASHBOARD.includes('DASHBOARD_SHORTCUTS'), 'Kartu besar shortcut hilang')
  for (const tool of ['Karakter Ikuti Gerakan', 'Coba Baju Virtual', 'Edit Gambar', 'Video Lebih Tajam', 'Suara Narasi', 'Foto Lebih Tajam', 'Buat Musik']) {
    assert.ok(DASHBOARD.includes(`label: '${tool}'`), `Tool "${tool}" hilang dari Quick Generate`)
  }
  // Gambar Jadi Video sudah jadi kartu besar shortcut — tidak diduplikasi
  // lagi di grid "Fitur populer lainnya" agar member awam tidak bingung.
  const quickTools = DASHBOARD.slice(DASHBOARD.indexOf('const QUICK_TOOLS'), DASHBOARD.indexOf('function timeAgo'))
  assert.ok(!quickTools.includes("label: 'Gambar Jadi Video'"), 'Gambar Jadi Video terduplikasi di grid populer')
})

test('kartu ringkasan sejajar: baris nilai setinggi minimal tetap, nama paket lebih kecil', () => {
  assert.ok(DASHBOARD.includes('min-h-7 items-center'), 'Baris nilai kartu ringkasan tidak setinggi minimal tetap')
  assert.ok(DASHBOARD.includes("c.isText ? 'text-sm sm:text-[15px]'"), 'Nilai teks (nama paket) tidak memakai ukuran lebih kecil')
})

test('routeMeta sejalan dengan sidebar (label & grup)', () => {
  assert.deepEqual(getRouteInfo('/generate/dracin'), { label: 'Drama Cina', section: 'Buat Video' })
  assert.deepEqual(getRouteInfo('/generate/image-to-video'), { label: 'Gambar Jadi Video', section: 'Buat Video' })
  assert.deepEqual(getRouteInfo('/admin/affiliate'), { label: 'Affiliate Admin', section: 'Admin' })
  assert.equal(getRouteInfo('/generate/auto-content').section, 'Buat Video')
  assert.equal(getRouteInfo('/generate/voice-over').section, 'Suara & Musik')
  assert.equal(getRouteInfo('/saldo').section, 'Saldo & Paket')
})
