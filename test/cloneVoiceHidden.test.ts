// ─── Clone Voice disembunyikan sementara dari member ───────────────────────
// Engine clone Nexabot belum aktif dan operator tidak memakai ElevenLabs
// terpisah, jadi fitur ditutup lewat flag CLONE_VOICE_ENABLED tanpa menghapus
// kode. Test statis: flag mati, menu/command palette/rute menghormatinya,
// dan halaman CloneVoice + backend ElevenLabs tetap ada untuk dihidupkan lagi.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

test('flag CLONE_VOICE_ENABLED mati', () => {
  assert.match(read('src/lib/featureFlags.ts'), /export const CLONE_VOICE_ENABLED = false/)
})

test('menu Sidebar dan CommandPalette menyembunyikan Clone Voice saat flag mati', () => {
  for (const file of ['src/lib/navMenu.ts', 'src/components/layout/CommandPalette.tsx']) {
    const src = read(file)
    assert.ok(src.includes('featureFlags'), `${file} mengimpor flag`)
    assert.match(src, /CLONE_VOICE_ENABLED\s*\n?\s*\?/, `${file} menggerbangi item Clone Voice dengan flag`)
  }
})

test('rute /generate/clone-voice menampilkan halaman dinonaktifkan saat flag mati', () => {
  const app = read('src/App.tsx')
  assert.ok(app.includes('CLONE_VOICE_ENABLED ? <ProRoute><CloneVoicePage /></ProRoute> : <FeaturePausedPage'), 'rute digerbangi flag + ProRoute saat hidup')
  assert.ok(app.includes('Clone Voice sedang dinonaktifkan sementara'), 'pesan sementara tampil')
})

test('kode Clone Voice dan ElevenLabs tidak dihapus', () => {
  for (const file of ['src/pages/CloneVoice.tsx', 'src/lib/elevenlabs.ts', 'server/routes/elevenlabs.ts', 'server/lib/elevenlabsKey.ts']) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} tetap ada`)
  }
})
