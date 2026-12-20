import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SIDEBAR = readFileSync(path.join(ROOT, 'src/components/layout/Sidebar.tsx'), 'utf8')
const NAVMENU = readFileSync(path.join(ROOT, 'src/lib/navMenu.ts'), 'utf8')
const PALETTE = readFileSync(path.join(ROOT, 'src/components/layout/CommandPalette.tsx'), 'utf8')
const LANDING = readFileSync(path.join(ROOT, 'src/pages/LandingPage.tsx'), 'utf8')
const ROUTE_META = readFileSync(path.join(ROOT, 'src/lib/routeMeta.ts'), 'utf8')

/**
 * Menu yang sudah dihapus atas permintaan operator. Guard ini mencegah commit
 * dari cabang lama (atau "audit UI" berikutnya) memunculkannya lagi secara
 * tidak sengaja — gate npm test akan merah sebelum deploy.
 */
const HIDDEN = [
  { label: 'Bulk Fashion', href: '/generate/bulk-fashion' },
  { label: 'Image Generator', href: '/generate/image' },
  { label: 'Dola Chat', href: '/generate/dola-chat' },
  { label: 'H3 Image to Video', href: '/generate/h3-i2v' },
  { label: 'UGC Studio', href: '/generate/ugc' },
  { label: 'UGC Storyboard', href: '/generate/ugc-storyboard' },
  { label: 'UGC Pro', href: '/generate/ugc-pro' },
  { label: 'Routing Provider', href: '/manage/routing' },
  { label: 'Second Brain', href: '/tools/second-brain' },
  { label: 'Clip Genius', href: '/tools/clip-genius' },
  { label: 'Provider Status', href: '/admin/status' },
  { label: 'Panduan Mulai', href: '/quick-start' },
] as const

test('menu yang sudah dihapus tidak boleh muncul lagi di sidebar', () => {
  for (const item of HIDDEN) {
    assert.ok(
      !SIDEBAR.includes(`label: '${item.label}'`),
      `Sidebar masih memuat menu "${item.label}"`,
    )
    assert.ok(
      !SIDEBAR.includes(`href: '${item.href}'`),
      `Sidebar masih memuat rute "${item.href}"`,
    )
  }
})

test('menu yang sudah dihapus tidak boleh muncul lagi di command palette', () => {
  for (const item of HIDDEN) {
    assert.ok(
      !PALETTE.includes(`label: '${item.label}'`),
      `Command palette masih memuat menu "${item.label}"`,
    )
    assert.ok(
      !PALETTE.includes(`route: '${item.href}'`),
      `Command palette masih memuat rute "${item.href}"`,
    )
  }
})

test('landing page tidak boleh mempromosikan fitur yang sudah dihapus', () => {
  for (const item of HIDDEN) {
    assert.ok(
      !LANDING.includes(`title: '${item.label}'`),
      `Landing masih mempromosikan "${item.label}"`,
    )
    assert.ok(
      !LANDING.includes(`to: '${item.href}'`),
      `Landing masih menautkan "${item.href}"`,
    )
  }
})

test('komponen chat MAAM tidak memakai dangerouslySetInnerHTML', () => {
  const chat = path.join(ROOT, 'src/components/maam/ChatPanel.tsx')
  const group = path.join(ROOT, 'src/components/maam/GroupPanel.tsx')
  for (const file of [chat, group]) {
    const src = readFileSync(file, 'utf8')
    assert.ok(!src.includes('dangerouslySetInnerHTML'), `${file} memakai dangerouslySetInnerHTML`)
  }
})

test('menu Multi Agent terdaftar sebagai Pro di sidebar, palette, dan metadata', () => {
  assert.ok(NAVMENU.includes("label: 'Tim AI'"))
  assert.ok(NAVMENU.includes("href: '/generate/multi-agent'"))
  assert.ok(NAVMENU.includes('pro: true'))
  assert.ok(PALETTE.includes("route: '/tools/multi-agent'"))
  assert.ok(PALETTE.includes('proOnly: true'))
  assert.ok(ROUTE_META.includes("'/tools/multi-agent': ['Multi Agent', 'Buat', true]"))
  assert.ok(ROUTE_META.includes("'/tools/maam': ['Multi Agent', 'Buat', true]"))
})
