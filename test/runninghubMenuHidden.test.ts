import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('menu RunningHub-only disembunyikan dari sidebar, palette, command, dashboard', () => {
  const sidebar = baca('src/components/layout/Sidebar.tsx')
  const palette = baca('src/components/layout/CommandPalette.tsx')
  const command = baca('src/pages/Command.tsx')
  const dashboard = baca('src/pages/Dashboard.tsx')
  for (const href of ['/generate/video-upscaler', '/generate/song-cover', '/generate/h3-music-avatar']) {
    assert.ok(!sidebar.includes(`href: '${href}'`), `${href} masih di sidebar`)
    assert.ok(!palette.includes(`route: '${href}'`), `${href} masih di command palette`)
  }
  assert.ok(!command.includes("route: '/generate/song-cover'"), 'song-cover masih di halaman Command')
  assert.ok(!dashboard.includes('/generate/video-upscaler'), 'dashboard masih mengarah ke upscale RunningHub')
  assert.ok(dashboard.includes('/generate/upscale-video'), 'dashboard harus mengarah ke upscale PosBot')
})

test('default provider menu campuran bukan RunningHub lagi', () => {
  // Sejak 2026-12-18 default Try-On/Travel/Upscaler = Kie AI Seedream 5.0
  // Pro (permintaan owner), ARKX Nxbot tetap opsi/fallback.
  assert.ok(baca('src/pages/VirtualTryOn.tsx').includes("useState<TryOnProvider>('kie')"))
  assert.ok(baca('src/pages/TravelPhoto.tsx').includes("useState<'runninghub' | 'nexabot' | 'kie'>('kie')"))
  assert.ok(baca('src/pages/Upscaler.tsx').includes(">('kie')"))
  assert.ok(!baca('src/pages/VirtualTryOn.tsx').includes("setProvider('runninghub')"))
  assert.ok(!baca('src/pages/TravelPhoto.tsx').includes("setProvider('runninghub')"))
  assert.ok(!baca('src/pages/EditImage.tsx').includes("label: 'RunningHub (Kontext)'"))
  assert.ok(!baca('src/pages/Upscaler.tsx').includes("label: 'AI Photo Enhancer (RunningHub)'"))
})
