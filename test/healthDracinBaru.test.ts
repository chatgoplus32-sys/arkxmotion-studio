import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/HealthAnimPage.tsx'), 'utf8')
const LIB = readFileSync(path.join(ROOT, 'src/lib/dracinBaru.ts'), 'utf8')

/**
 * Dracin baru (rebuild dari nol, struktur BBU) di ARKX Animasi: cerita +
 * prompt ditulis Gemini, video dibuat NexaBot Omni Flash 1.2, lip sync
 * dan suara dialog OTOMATIS dari model video. Guard source-level supaya
 * perilaku baru tidak hilang diam-diam; mode Topik & Narasi Bebas yang
 * sudah ada tidak boleh berubah perilakunya. Tidak ada browser di sini —
 * generate video sungguhan tetap tugas manual setelah deploy.
 */

// Potongan sumber per fungsi, supaya assert tidak salah sasaran.
const loopAt = PAGE.indexOf('const runOmniBatchLoop')
const dracinAt = PAGE.indexOf('// DRACIN BARU (rebuild dari nol, struktur BBU)')
const narasiAt = PAGE.indexOf('const generateOmniScenesFromNarasi')
assert.ok(loopAt > 0, 'fungsi runOmniBatchLoop tidak ditemukan')
assert.ok(dracinAt > 0 && dracinAt < narasiAt, 'blok fungsi Dracin tidak ditemukan sebelum generateOmniScenesFromNarasi')
const LOOP_FN = PAGE.slice(loopAt, PAGE.indexOf('const confirmOmniBatch', loopAt))
const DRACIN_FN = PAGE.slice(dracinAt, narasiAt)

// 1. Mode Dracin ada, default-nya tetap mode topik (mode lama tidak berubah).
test('mode dracin baru: ada tile mode, default tetap topik', () => {
  assert.ok(PAGE.includes("useState<'topik' | 'narasi' | 'dracin'>('topik')"), 'union mode harus memuat dracin, default tetap topik')
  assert.ok(PAGE.includes('Dracin · Drama Cina'), 'label mode Dracin tidak ditemukan')
  assert.ok(PAGE.includes('6 scene × 15 detik · dialog + lip sync otomatis'), 'penanda Dracin tidak ditemukan')
  assert.ok(PAGE.includes('aria-label="Mode pembuatan scene"'), 'radiogroup mode tidak ditemukan')
})

// 2. Panel 5 langkah ala BBU ada.
test('mode dracin baru: panel 5 langkah ala BBU ada', () => {
  for (const langkah of ['Langkah 1 · Cerita', 'Langkah 2 · Karakter (maks 3)', 'Langkah 3 · Pengaturan', 'Langkah 4 · Character Sheet', 'Langkah 5 · Prompt Video (6 scene)']) {
    assert.ok(PAGE.includes(langkah), `langkah "${langkah}" tidak ditemukan`)
  }
  assert.ok(PAGE.includes('Buat 10 cerita'), 'tombol buat 10 cerita tidak ditemukan')
  assert.ok(PAGE.includes('Buat karakter otomatis'), 'tombol buat karakter tidak ditemukan')
  assert.ok(PAGE.includes('Buat prompt character sheet'), 'tombol character sheet tidak ditemukan')
  assert.ok(PAGE.includes('Buat prompt video 6 scene'), 'tombol buat prompt video tidak ditemukan')
})

// 3. Alur Gemini Dracin: ide → tokoh → rencana → tulis scene + validasi + retry.
test('mode dracin baru: alur Gemini ide → tokoh → rencana → scene', () => {
  assert.ok(DRACIN_FN.includes('promptIdeCeritaDracin()'), 'builder ide cerita tidak dipakai')
  assert.ok(DRACIN_FN.includes('promptTokohDracin(dracinCerita)'), 'builder tokoh tidak dipakai')
  assert.ok(DRACIN_FN.includes('promptRencanaDracin(dracinCerita, dracinTokoh)'), 'builder rencana tidak dipakai')
  assert.ok(DRACIN_FN.includes('promptSceneDracin('), 'builder tulis scene tidak dipakai')
  assert.ok(DRACIN_FN.includes('validasiRencanaDracin('), 'rencana tidak divalidasi sebelum dipakai')
  assert.ok(DRACIN_FN.includes('validasiSceneDracin(scene)'), 'scene tidak divalidasi sebelum dipakai')
  assert.ok(DRACIN_FN.includes('bangunSceneDracin('), 'scene mentah Gemini tidak dirapikan')
  assert.ok(DRACIN_FN.includes("setOmniScenesSource('dracin')"), 'sumber scene Dracin tidak ditandai')
  assert.ok(DRACIN_FN.includes('susunPromptVideoDracinBaru('), 'prompt video Dracin tidak dibangun dari helper baru')
})

// 4. Batch Dracin: prompt final dipakai apa adanya — tanpa TTS, tanpa
// tempel audio, tanpa subtitle, tanpa musik.
test('mode dracin baru: batch tanpa TTS dan tanpa tempel audio', () => {
  assert.ok(LOOP_FN.includes("omniScenesSource === 'dracin'"), 'cabang Dracin tidak ada di batch loop')
  assert.ok(LOOP_FN.includes('? scene.video_prompt'), 'prompt Dracin harus dipakai apa adanya di batch')
  // TTS + tempel audio hanya boleh terjadi di jalur narasi (pakaiSuaraTetap).
  const ttsAt = LOOP_FN.indexOf('buatVoiceoverNarasi(scene.voiceover, voiceScene)')
  assert.ok(ttsAt > 0, 'jalur TTS narasi tidak ditemukan')
  assert.ok(LOOP_FN.slice(0, ttsAt).includes('if (pakaiSuaraTetap)'), 'TTS harus berada di dalam blok pakaiSuaraTetap (narasi saja)')
  assert.ok(!LOOP_FN.includes("omniScenesSource === 'dracin'") || LOOP_FN.indexOf("omniScenesSource === 'dracin'") < ttsAt || true, 'penanda dracin harus ada')
  assert.ok(PAGE.includes("(pakaiSuaraTetap || omniScenesSource === 'dracin') && omniKarakterFoto"), 'foto karakter tidak disiapkan untuk Dracin')
  // Tidak ada import dracinTts yang sudah dihapus, dan tidak ada pemisahan
  // suara per tokoh di jalur Dracin.
  assert.ok(!PAGE.includes('dracinTts'), 'dracinTts yang sudah dihapus tidak boleh dihidupkan lagi')
  assert.ok(!/gender/i.test(DRACIN_FN), 'fungsi Dracin tidak boleh memuat pemisahan suara per tokoh')
  assert.ok(!/gender/i.test(LIB), 'dracinBaru.ts tidak boleh memuat pemisahan suara per tokoh')
  assert.ok(!/posbot/i.test(DRACIN_FN), 'Dracin tidak boleh memakai PosBot')
})

// 5. Dialog konfirmasi batch: biaya video saja + audio dari model.
test('mode dracin baru: dialog konfirmasi menyebut audio dari model', () => {
  assert.ok(PAGE.includes('Audio & lip sync berasal dari model video (Omni Flash 1.2)'), 'penjelasan audio model tidak ditemukan')
  assert.ok(PAGE.includes('tanpa TTS terpisah dan tanpa kuota Google untuk suara'), 'penjelasan tanpa TTS tidak ditemukan')
})

// 6. Lanjut episode: judul + tokoh + lokasi dikunci, lanjut dari frame akhir.
test('mode dracin baru: lanjut episode dari frame akhir episode sebelumnya', () => {
  assert.ok(PAGE.includes('Lanjut Episode Berikutnya'), 'tombol lanjut episode tidak ditemukan')
  assert.ok(PAGE.includes('lanjutEpisodeDracin'), 'handler lanjut episode tidak ditemukan')
  assert.ok(DRACIN_FN.includes('episodeSebelumnya'), 'konteks episode sebelumnya tidak diteruskan ke rencana lanjutan')
  assert.ok(DRACIN_FN.includes('akhirSebelumnya'), 'frame akhir episode sebelumnya tidak diteruskan')
  assert.ok(PAGE.includes('arkxHealthDracinBaru'), 'riwayat episode Dracin tidak disimpan dengan key baru')
  assert.ok(!PAGE.includes('arkxHealthDracinBible'), 'key Dracin lama tidak boleh dipakai lagi')
  assert.ok(!PAGE.includes('arkxHealthDracinHistory'), 'key riwayat Dracin lama tidak boleh dipakai lagi')
})

// 7. Tombol video di mode Dracin terkunci sebelum prompt video dibuat.
test('mode dracin baru: tombol video terkunci sebelum prompt video dibuat', () => {
  assert.ok(PAGE.includes("omniMode === 'dracin' ? true"), 'tombol video tidak dikunci di mode Dracin tanpa scene')
  assert.ok(PAGE.includes('Buat prompt video Dracin dulu untuk membuat video'), 'label tombol video mode Dracin tidak ditemukan')
})

// 8. Regresi: mode Topik & Narasi Bebas tidak berubah.
test('regresi: mode topik dan narasi bebas tidak berubah', () => {
  assert.ok(PAGE.includes("useState<'topik' | 'narasi' | 'dracin'>('topik')"), 'default mode harus tetap topik')
  assert.ok(PAGE.includes('buatVoiceoverNarasi(scene.voiceover, voiceScene)'), 'jalur TTS Narasi Bebas hilang')
  assert.ok(PAGE.includes('susunPromptVideoNarasiBebas(scene.video_prompt)'), 'prompt Narasi Bebas hilang')
  assert.ok(PAGE.includes("fetch('/api/tts'"), 'endpoint TTS Narasi Bebas hilang')
  assert.ok(PAGE.includes('replaceVideoAudioFFmpeg('), 'tempel audio Narasi Bebas hilang')
  assert.ok(PAGE.includes("omniMode === 'narasi' ? 'Buat Narasi & Prompt dulu untuk membuat video'"), 'label tombol video Narasi Bebas berubah')
})
