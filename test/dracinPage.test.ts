// Seal alur halaman Dracin versi Indonesia (langkah 1-6, urutan tampil).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { getRouteInfo } from '../src/lib/routeMeta'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/DracinPage.tsx'), 'utf8')
const HEALTH = readFileSync(path.join(ROOT, 'src/pages/HealthAnimPage.tsx'), 'utf8')
const LIB = readFileSync(path.join(ROOT, 'src/lib/dracinBaru.ts'), 'utf8')
const SIDEBAR = readFileSync(path.join(ROOT, 'src/lib/navMenu.ts'), 'utf8')
const APP = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
const META = readFileSync(path.join(ROOT, 'src/lib/routeMeta.ts'), 'utf8')
const PALETTE = readFileSync(path.join(ROOT, 'src/components/layout/CommandPalette.tsx'), 'utf8')
const TASKS = readFileSync(path.join(ROOT, 'src/lib/backgroundTasks.ts'), 'utf8')
const RELAY = readFileSync(path.join(ROOT, 'src/lib/geminiRelay.ts'), 'utf8')

/**
 * Dracin (Drama Cina) di halaman sendiri (/generate/dracin, menu "Drama Cina"
 * item pertama grup Buat): cerita + prompt ditulis Gemini, video dibuat
 * NexaBot Omni Flash 1.2, lip sync dan suara dialog OTOMATIS dari model video.
 * Guard source-level supaya perilaku ini tidak hilang diam-diam; mode Topik &
 * Narasi Bebas di ARKX Animasi tidak boleh berubah perilakunya. Tidak ada
 * browser di sini — generate video sungguhan tetap tugas manual setelah deploy.
 */

// Potongan sumber per fungsi, supaya assert tidak salah sasaran.
const dracinAt = PAGE.indexOf('// DRACIN — skema Gemini')
const batchAt = PAGE.indexOf('// ── Batch server Drama Cina')
const loopAt = PAGE.indexOf('const confirmDracinBatch')
assert.ok(dracinAt > 0 && dracinAt < batchAt, 'blok fungsi Dracin tidak ditemukan sebelum batch video')
assert.ok(loopAt > 0 && loopAt < PAGE.indexOf('const retryFailedScenes', loopAt), 'confirmDracinBatch tidak ditemukan')
const DRACIN_FN = PAGE.slice(dracinAt, batchAt)
const LOOP_FN = PAGE.slice(loopAt, PAGE.indexOf('const confirmDracinBatch', loopAt))

// 1. Halaman baru ada: header sendiri + panel 5 langkah ala BBU.
test('dracin: halaman sendiri panel 6 langkah versi Indonesia', () => {
  assert.ok(PAGE.includes('Drama Cina'), 'judul Drama Cina tidak ditemukan')
  assert.ok(PAGE.includes('6 scene × 15 detik'), 'penanda 6 scene × 15 detik tidak ditemukan')
  for (const langkah of ['Langkah 1 · Kata Kunci / Trope', 'Langkah 2 · Pilih Judul (10 teratas)', 'Langkah 3 · Tokoh Indonesia (maks 3)', 'Langkah 4 · Rencana Episode & Prompt Video (arc 6 scene)', 'Langkah 5 · Character Sheet', 'Langkah 6 · Generate Episode (6 scene × 15 detik)']) {
    assert.ok(PAGE.includes(langkah), `langkah "${langkah}" tidak ditemukan`)
  }
  // Urutan TAMPIL di JSX harus 1→6: Rencana Episode (4) sebelum Character
  // Sheet/pengaturan (5), bukan kebalik seperti urutan JSX lama.
  const urutanTampil = ['Langkah 1 · Kata Kunci / Trope', 'Langkah 2 · Pilih Judul (10 teratas)', 'Langkah 3 · Tokoh Indonesia (maks 3)', 'Langkah 4 · Rencana Episode & Prompt Video (arc 6 scene)', 'Langkah 5 · Character Sheet & Foto Referensi — Pengaturan', 'Langkah 6 · Generate Episode (6 scene × 15 detik)'].map((s) => PAGE.indexOf(s))
  assert.ok(urutanTampil.every((pos) => pos >= 0), 'judul langkah untuk cek urutan tampil tidak lengkap')
  assert.deepEqual([...urutanTampil].sort((a, b) => a - b), urutanTampil, 'urutan tampil langkah Dracin kebalik (harus 1-2-3-4-5-6)')
  assert.ok(PAGE.includes('Carikan 10 judul teratas dari kata kunci saya'), 'tombol 10 judul dari kata kunci tidak ditemukan')
  assert.ok(PAGE.includes('DRACIN_TROPE_KATALOG'), 'katalog trope tidak dipakai')
  assert.ok(PAGE.includes('kataKunciDracin'), 'input kata kunci tidak ditemukan')
  assert.ok(PAGE.includes('Buat karakter otomatis'), 'tombol buat karakter tidak ditemukan')
  assert.ok(PAGE.includes('Buat prompt character sheet'), 'tombol character sheet tidak ditemukan')
  assert.ok(PAGE.includes('Buat rencana episode & prompt 6 scene'), 'tombol rencana episode tidak ditemukan')
})

// 2. Alur Gemini Dracin: ide → tokoh → rencana → tulis scene + validasi + retry.
test('dracin: alur Gemini ide → tokoh → rencana → scene', () => {
  assert.ok(DRACIN_FN.includes('promptIdeCeritaDracin(seed)'), 'builder ide cerita tidak dipakai dengan seed')
  assert.ok(DRACIN_FN.includes('promptTokohDracin(dracinCerita)'), 'builder tokoh tidak dipakai')
  assert.ok(DRACIN_FN.includes('promptRencanaDracin(dracinCerita, dracinTokoh, undefined, catatanRencana)'), 'builder rencana tidak dipakai')
  assert.ok(DRACIN_FN.includes('promptSceneDracin('), 'builder tulis scene tidak dipakai')
  assert.ok(DRACIN_FN.includes('validasiRencanaDracin('), 'rencana tidak divalidasi sebelum dipakai')
  assert.ok(DRACIN_FN.includes('validasiSceneDracin(scene)'), 'scene tidak divalidasi sebelum dipakai')
  assert.ok(DRACIN_FN.includes('bangunSceneDracin('), 'scene mentah Gemini tidak dirapikan')
  assert.ok(DRACIN_FN.includes('susunPromptVideoDracinBaru('), 'prompt video Dracin tidak dibangun dari helper baru')
  assert.ok(DRACIN_FN.includes('petakanSceneDracinKeOmni('), 'scene Dracin tidak dipetakan ke pipeline batch')
})

// 3. Batch Dracin: prompt final dipakai apa adanya — tanpa TTS, tanpa
// tempel audio, tanpa subtitle, tanpa musik.
test('dracin: batch tanpa TTS dan tanpa tempel audio', () => {
  // Prompt submit dibangun ulang tepat sebelum kirim supaya blok
  // REFERENCE IMAGES hanya menyebut media yang benar-benar terkirim
  // (argumen ke-5 referensiTerkirim), bukan prompt basi apa adanya.
  assert.ok(PAGE.includes('video_prompt: ds'), 'prompt Dracin submit harus dibangun ulang dengan referensi terkirim')
  assert.ok(PAGE.includes('referensiTerkirimDracin(ds.cast, mediaByScene[dsIdx])'), 'prompt submit harus menerima referensi terkirim urutan cast')
  assert.ok(!PAGE.includes("fetch('/api/tts'"), 'halaman Dracin tidak boleh memanggil endpoint TTS')
  assert.ok(!PAGE.includes('buatVoiceoverNarasi'), 'halaman Dracin tidak boleh memakai voiceover TTS')
  assert.ok(!PAGE.includes('replaceVideoAudioFFmpeg'), 'halaman Dracin tidak boleh menempel audio')
  assert.ok(!PAGE.includes('subtitleText'), 'halaman Dracin tidak boleh membakar subtitle')
  assert.ok(!PAGE.includes('musicFile'), 'halaman Dracin tidak boleh mencampur musik')
  assert.ok(!PAGE.includes('omniBatchModel'), 'halaman Dracin tidak boleh menawarkan model batch lama')
  // Tidak ada import dracinTts yang sudah dihapus, dan tidak ada pemisahan
  // suara per tokoh di jalur Dracin.
  assert.ok(!PAGE.includes('dracinTts'), 'dracinTts yang sudah dihapus tidak boleh dihidupkan lagi')
  assert.ok(!/gender/i.test(DRACIN_FN), 'fungsi Dracin tidak boleh memuat pemisahan suara per tokoh')
  assert.ok(!/gender/i.test(LIB), 'dracinBaru.ts tidak boleh memuat pemisahan suara per tokoh')
  assert.ok(!/gender/i.test(LOOP_FN), 'batch Dracin tidak boleh memuat pemisahan suara per tokoh')
  assert.ok(!/posbot/i.test(DRACIN_FN), 'Dracin tidak boleh memakai PosBot')
  assert.ok(!/posbot/i.test(LOOP_FN), 'batch Dracin tidak boleh memakai PosBot')
})

// 4. Dialog konfirmasi batch: biaya video saja + audio dari model.
test('dracin: dialog konfirmasi menyebut audio dari model', () => {
  assert.ok(PAGE.includes('Audio & lip sync berasal dari model video (Omni Flash 1.2)'), 'penjelasan audio model tidak ditemukan')
  assert.ok(PAGE.includes('tanpa TTS terpisah dan tanpa kuota Google untuk suara'), 'penjelasan tanpa TTS tidak ditemukan')
})

// 5. Lanjut episode: judul + tokoh + lokasi dikunci, lanjut dari frame akhir.
test('dracin: lanjut episode dari frame akhir episode sebelumnya', () => {
  assert.ok(PAGE.includes('Lanjut Part'), 'tombol lanjut Part tidak ditemukan')
  assert.ok(PAGE.includes('lanjutEpisodeDracin'), 'handler lanjut episode tidak ditemukan')
  assert.ok(DRACIN_FN.includes('episodeSebelumnya'), 'konteks episode sebelumnya tidak diteruskan ke rencana lanjutan')
  assert.ok(DRACIN_FN.includes('akhirSebelumnya'), 'frame akhir episode sebelumnya tidak diteruskan')
  assert.ok(PAGE.includes('arkxHealthDracinBaru'), 'riwayat episode Dracin tidak disimpan dengan key baru')
  assert.ok(!PAGE.includes('arkxHealthDracinBible'), 'key Dracin lama tidak boleh dipakai lagi')
  assert.ok(!PAGE.includes('arkxHealthDracinHistory'), 'key riwayat Dracin lama tidak boleh dipakai lagi')
})

// 6. Tombol video terkunci sebelum prompt video dibuat.
test('dracin: tombol video terkunci sebelum prompt video dibuat', () => {
  assert.ok(PAGE.includes('omniScenes.length === 0'), 'tombol video tidak dikunci saat belum ada scene')
  assert.ok(PAGE.includes('Buat prompt video Dracin dulu untuk membuat video'), 'label tombol video Dracin tidak ditemukan')
})

// 7. Guard pemisahan: ARKX Animasi kembali hanya Topik + Narasi Bebas.
test('pemisahan: HealthAnimPage tidak lagi memuat Dracin', () => {
  assert.equal((HEALTH.match(/dracin/gi) || []).length, 0, 'HealthAnimPage masih memuat kata dracin')
  assert.ok(HEALTH.includes("useState<'topik' | 'narasi'>('topik')"), 'union mode harus kembali topik | narasi, default tetap topik')
  assert.ok(HEALTH.includes("useState<'topik' | 'narasi' | null>(null)"), 'union sumber scene harus kembali topik | narasi')
  // TTS Narasi Bebas kini di worker server (batch bisa ditinggal); preview
  // suara di halaman tetap memakai buatVoiceoverNarasi lokal.
  assert.ok(HEALTH.includes("fetch('/api/tts'"), 'jalur TTS Narasi Bebas hilang')
  assert.ok(HEALTH.includes('buatVoiceoverNarasi('), 'preview suara Narasi Bebas hilang')
  assert.ok(HEALTH.includes('susunPromptVideoNarasiBebas(scene.video_prompt, durasiScene)'), 'prompt Narasi Bebas hilang')
  assert.ok(HEALTH.includes("fetch('/api/tts'"), 'endpoint TTS Narasi Bebas hilang')
  assert.ok(readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8').includes('tempelSuaraVideo(videoBuf, wav'), 'tempel audio Narasi Bebas hilang')
  assert.ok(HEALTH.includes("omniMode === 'narasi' ? 'Buat Narasi & Prompt dulu untuk membuat video'"), 'label tombol video Narasi Bebas berubah')
  // Relay Gemini bersama tetap dipakai kedua halaman.
  assert.ok(HEALTH.includes("from '@/lib/geminiRelay'"), 'HealthAnimPage tidak memakai lib geminiRelay bersama')
  assert.ok(PAGE.includes("from '@/lib/geminiRelay'"), 'DracinPage tidak memakai lib geminiRelay bersama')
  assert.ok(RELAY.includes('export async function callGeminiRelay'), 'callGeminiRelay tidak ada di lib bersama')
  assert.ok(RELAY.includes('export function tanganiErrorApi'), 'tanganiErrorApi tidak ada di lib bersama')
})

// 8. Guard menu/route: Drama Cina item pertama grup Buat, route Pro.
test('menu: Drama Cina item pertama grup Buat, route /generate/dracin Pro', () => {
  assert.ok(SIDEBAR.includes("group: 'video'"), 'grup Buat Video ada di navMenu')
  assert.ok(SIDEBAR.includes("label: 'Drama Cina'") && SIDEBAR.includes("href: '/generate/dracin'"), 'entri Drama Cina tidak ditemukan di Sidebar')
  assert.ok(SIDEBAR.includes("icon: 'Drama'"), 'ikon Drama tidak dipakai di menu')
  assert.ok(APP.includes("const DracinPage = lazyWithRetry(() => import('@/pages/DracinPage'))"), 'lazy import DracinPage tidak ada di App.tsx')
  assert.ok(APP.includes('<Route path="/generate/dracin" element={<ProRoute><DracinPage /></ProRoute>} />'), 'route /generate/dracin (ProRoute) tidak ada di App.tsx')
  assert.ok(META.includes("'/generate/dracin': ['Drama Cina', 'Buat Video']"), 'entri routeMeta /generate/dracin tidak ada')
  assert.deepEqual(getRouteInfo('/generate/dracin'), { label: 'Drama Cina', section: 'Buat Video' })
  assert.ok(PALETTE.includes("id: 'dracin'"), 'entri CommandPalette dracin tidak ada')
  assert.ok(PALETTE.includes("route: '/generate/dracin'"), 'route CommandPalette dracin tidak ada')
  assert.ok(TASKS.includes("  | 'dracin'"), "page 'dracin' tidak ada di GenerationPage")
  assert.ok(TASKS.includes("dracin: '/generate/dracin'"), "path 'dracin' tidak ada di GENERATION_PAGE_PATH")
})

// 9. Audit: rasio sinkron, foto referensi per tokoh, riwayat pulih utuh,
// retry scene memakai kontinuitas yang benar.
test('dracin audit: rasio dipetakan ulang, foto per tokoh, riwayat rencana+scene tersimpan', () => {
  assert.ok(PAGE.includes('pilihRasioDracin'), 'handler ganti rasio tidak ditemukan')
  assert.ok(PAGE.includes('petakanSceneDracinKeOmni(dracinScenes, dracinRencana, rasio)'), 'prompt batch tidak dibangun ulang saat rasio berubah')
  assert.ok(!PAGE.includes('<select id="dracin-aspect"'), 'rasio tidak boleh memakai select native lagi')
  assert.ok(PAGE.includes('omniKarakterFotoUntuk'), 'target tokoh foto referensi tidak ditemukan')
  assert.ok(PAGE.includes('mediaSheetPerSceneDracin('), 'foto referensi harus hanya untuk scene yang memuat tokohnya (mediaByScene via helper teruji)')
  assert.ok(PAGE.includes('Foto ini hanya ditempel ke scene yang menampilkan tokoh pemiliknya'), 'label pemilik foto tidak ditemukan')
  assert.ok(PAGE.includes('rencana, scenes'), 'riwayat tidak menyimpan rencana+scene')
  assert.ok(PAGE.includes('tersimpan?.rencana'), 'restore tidak memulihkan rencana tersimpan')
  assert.ok(PAGE.includes("localStorage.removeItem('arkxHealthDracinBaru')"), 'pilih cerita baru harus membersihkan riwayat lama')
  assert.ok(PAGE.includes('retryAkhir'), 'retry scene harus memakai kontinuitas dari scene berhasil sebelumnya')
})

// 10. Cerita & tokoh buatan sendiri: judul/konsep dan nama tokoh diketik
// pengguna, narasi tetap Bahasa Indonesia lewat prompt yang sama.
test('dracin: judul, konsep, dan tokoh buatan sendiri bisa diketik pengguna', () => {
  assert.ok(PAGE.includes('Judul cerita saya'), 'input judul sendiri tidak ditemukan')
  assert.ok(PAGE.includes('Konsep / sinopsis saya (Bahasa Indonesia)'), 'input konsep sendiri tidak ditemukan')
  assert.ok(PAGE.includes('Pakai judul &amp; konsep saya'), 'tombol pakai konsep sendiri tidak ditemukan')
  assert.ok(PAGE.includes('pakaiKonsepSendiriDracin'), 'handler konsep sendiri tidak ditemukan')
  assert.ok(PAGE.includes('Nama tokoh'), 'input nama tokoh manual tidak ditemukan')
  assert.ok(PAGE.includes('Tambah tokoh sendiri'), 'tombol tambah tokoh sendiri tidak ditemukan')
  assert.ok(PAGE.includes('tambahTokohManualDracin'), 'handler tambah tokoh manual tidak ditemukan')
  assert.ok(PAGE.includes('hapusTokohDracin'), 'hapus tokoh manual tidak ditemukan')
  assert.ok(PAGE.includes("modern-day Indonesia, present day"), 'latar default versi Indonesia tidak ditemukan')
  assert.ok(PAGE.includes('Ketuk untuk memilih judul ini'), 'kartu judul harus bisa diklik utuh')
  assert.ok(PAGE.includes('Janji emosi:'), 'kartu judul harus menampilkan janji emosi')
})

// 11. Judul otomatis dari Gemini: satu klik mengisi form judul sendiri
// (judul Cina + Indonesia), konsep/latar hanya mengisi bila kosong.
test('dracin: tombol judul otomatis Gemini mengisi form judul sendiri', () => {
  assert.ok(PAGE.includes('Judul otomatis dari Gemini'), 'tombol judul otomatis tidak ditemukan')
  assert.ok(PAGE.includes('buatJudulOtomatisDracin'), 'handler judul otomatis tidak ditemukan')
  assert.ok(DRACIN_FN.includes('promptJudulOtomatisDracin('), 'builder prompt judul otomatis tidak dipakai handler')
  assert.ok(DRACIN_FN.includes('SKEMA_JUDUL_DRACIN'), 'skema judul otomatis tidak dipakai handler')
  assert.ok(DRACIN_FN.includes('setJudulSendiri(judul)'), 'judul hasil Gemini tidak mengisi form judul')
  assert.ok(DRACIN_FN.includes('if (sinopsis && !konsepSendiri.trim()) setKonsepSendiri(sinopsis)'), 'konsep ketikan sendiri tidak boleh ditimpa judul otomatis')
  assert.ok(LIB.includes('export function promptJudulOtomatisDracin'), 'builder prompt judul otomatis tidak ada di dracinBaru')
})

test('alur cerita dracin: bible + konteks antar-batch + lokasi lanjutan dikunci', () => {
  assert.ok(PAGE.includes('petakanRencanaDracin'), 'pemetaan rencana harus satu jalur untuk semua episode')
  assert.ok(PAGE.includes('pertanyaan_inti'), 'skema rencana harus meminta bible cerita')
  assert.ok(PAGE.includes('ringkasanSceneDracin(batch1)'), 'penulis scene 4-6 harus menerima ringkasan scene 1-3')
  assert.ok(PAGE.includes('lokasiSebelumnya: dracinLokasi'), 'episode lanjutan harus meneruskan lokasi terkunci')
  assert.ok(PAGE.includes('rencana.locations = dracinLokasi'), 'lokasi karangan Gemini di episode lanjutan harus diabaikan')
  assert.ok(PAGE.includes('bibleSebelumnya: bibleRencanaDracin(dracinRencana)'), 'bible episode lalu harus diteruskan')
})

// 12. P1 sheet terikat identitas tokoh: sidik id+nama+penampilan+outfit
// disimpan bersama sheet persisten; pulih hanya bila sidik cocok; data
// lama tanpa sidik dibuang; buat ulang/edit/hapus-tambah membersihkan.
test('dracin P1: sheet terikat sidik identitas tokoh', () => {
  assert.ok(PAGE.includes('sidikTokohDracin'), 'sidik tokoh tidak ditemukan')
  assert.ok(PAGE.includes('JSON.stringify([t.id, t.nama, t.penampilanEn, t.outfitEn])'), 'sidik harus id+nama+penampilan+outfit')
  assert.ok(PAGE.includes('parseSheetLokalDracin'), 'parser sheet lokal bersidik tidak ditemukan')
  assert.ok(PAGE.includes('sidik === sidikSheetDracin(t, referensiWajah[t.id]'), 'sheet pulih harus hanya bila sidik cocok')
  assert.ok(PAGE.includes('Data lama tanpa sidik TIDAK'), 'data lama tanpa sidik harus dibuang, bukan dipasang membabi buta')
  assert.ok(PAGE.includes('sidik: simpanSidik'), 'sidik harus disimpan bersama sheet persisten')
  assert.ok(PAGE.includes('bersihkanReferensiWajahTokohDracin([id])'), 'hapus/tambah/edit tokoh harus membersihkan sheet tokoh itu')
  assert.ok(PAGE.includes('identitasBerubah'), 'edit nama/penampilan/outfit harus terdeteksi sebagai identitas berubah')
  assert.ok(PAGE.includes('patch.penampilanEn !== lama!.penampilanEn'), 'edit penampilan harus membersihkan sheet')
  assert.ok(PAGE.includes('patch.outfitEn !== lama!.outfitEn'), 'edit outfit harus membersihkan sheet')
  // Buat ulang karakter: sheet lama + nonaktif + simpanan lokal dibuang.
  const buatTokohAt = PAGE.indexOf('const buatTokohDracin')
  const buatTokohFn = PAGE.slice(buatTokohAt, PAGE.indexOf('const ubahTokohDracin', buatTokohAt))
  assert.ok(buatTokohFn.includes('setDracinSheetImages({})'), 'buat ulang karakter tidak membersihkan sheet lama')
  assert.ok(buatTokohFn.includes('setDracinReferensiNonaktif([])'), 'buat ulang karakter tidak membersihkan nonaktif lama')
  assert.ok(buatTokohFn.includes('localStorage.removeItem(KUNCI_SHEET_DRACIN)'), 'buat ulang karakter tidak membersihkan simpanan sheet lokal')
  // Sheet async selesai setelah tokoh berubah tidak boleh terpasang.
  assert.ok(PAGE.includes('sidikSheetDracin(tokohKini, urlReferensiWajahDracin(tokoh.id)) !== sidikAwal'), 'sheet selesai setelah tokoh berubah harus dibuang')
})

// 13. P1 foto "Semua scene": untuk semua cast tiap scene + terhitung di
// peringatan; hanya URL https yang terpasang/dikirim.
test('dracin P1: foto Semua scene untuk semua cast, hanya https terpasang', () => {
  assert.ok(PAGE.includes('fotoManualPerTokohDracin'), 'pemetaan foto manual per tokoh tidak ditemukan')
  assert.ok(PAGE.includes('...dracinScenes.flatMap((sc) => sc.cast || [])'), 'foto Semua scene harus mencakup semua cast tiap scene')
  assert.ok(!PAGE.includes('setOmniKarakterFotoUntuk(dracinTokoh[0]!.id)'), 'upload foto tidak boleh memaksa pemilik tokoh pertama')
  assert.ok(!PAGE.includes("const pemilik = omniKarakterFotoUntuk || dracinTokoh[0]?.id"), 'submit foto Semua scene tidak boleh jatuh ke tokoh pertama')
  assert.ok(PAGE.includes('fotoPerTokoh = fotoManualPerTokohDracin(up.url)'), 'submit harus memakai pemetaan foto semua cast')
  assert.ok(PAGE.includes('hitungMediaDracin'), 'hitung media https+sidik tidak ditemukan')
  assert.ok(PAGE.includes("urlHttpsDracin"), 'saringan URL https tidak ditemukan')
  assert.ok(PAGE.includes('img.sidik === sidikSheetDracin(t, urlReferensiWajahDracin(id))'), 'sheet non-sidik/referensi berubah tidak boleh terhitung terpasang')
  assert.ok(PAGE.includes('FOTO_MANUAL_PLACEHOLDER_DRACIN'), 'peringatan sheet kurang harus menghitung foto Semua scene')
  assert.ok(PAGE.includes('URL-nya bukan https, jadi tidak dikirim sebagai referensi'), 'foto unggahan non-https harus ditolak sebelum batch')
  assert.ok(PAGE.includes('ditempel ke semua scene untuk semua tokoh cast'), 'label Semua scene harus jujur')
})

// 14. P1 prompt per scene: REFERENCE IMAGES hanya media terkirim, urutan
// cast scene, lewat argumen ke-5 referensiTerkirim lib.
test('dracin P1: prompt hanya menyebut referensi terkirim urutan cast', () => {
  assert.ok(PAGE.includes('referensiTerkirimDracin'), 'helper referensi terkirim tidak ditemukan')
  assert.ok(PAGE.includes('(cast || []).filter((id) => urlHttpsDracin(media?.[id]))'), 'referensi terkirim harus urutan cast dan hanya https')
  const panggilan = PAGE.match(/susunPromptVideoDracinBaru\(/g) || []
  const denganReferensi = PAGE.match(/susunPromptVideoDracinBaru\([^)]*referensiTerkirimDracin|sheetPulih\.images\[id\]/g) || []
  assert.ok(panggilan.length >= 4, 'panggilan susun prompt tidak lengkap')
  assert.ok(denganReferensi.length >= 3, 'susun prompt harus menerima referensi terkirim sebagai argumen ke-5')
  assert.ok(PAGE.includes('Prompt dibangun ulang tepat sebelum submit'), 'prompt submit harus dibangun ulang dengan media terkirim aktual')
})

// 15. P1 Part 2: konteks wajib sampai ke prompt lanjutan, Lanjut pulih
// setelah reload (batchId tidak dihapus saat merge), gabungan sebagian
// tidak mengklaim episode selesai.
test('dracin P1: Part 2 konteks lengkap, Lanjut pulih, gabungan sebagian jujur', () => {
  for (const field of ['premisTrope', 'rahasia', 'penghinaan', 'taruhan', 'cliffhangerAkhir', 'narasi scene 6']) {
    assert.ok(DRACIN_FN.includes(field), `konteks lanjutan ${field} tidak diteruskan`)
  }
  assert.ok(DRACIN_FN.includes('KONTEKS WAJIB EPISODE SEBELUMNYA'), 'konteks wajib harus masuk ringkasanSebelumnya terstruktur')
  const pantauAt = PAGE.indexOf('const pantauBatchServerDracin')
  const pantauFn = PAGE.slice(pantauAt, PAGE.indexOf('const hentikanBatchDracin', pantauAt))
  assert.ok(!pantauFn.includes("localStorage.removeItem('arkx-dracin.batchId')"), 'batchId tidak boleh dihapus saat merge (Lanjut harus pulih setelah reload)')
  assert.ok(pantauFn.includes('batchId SENGAJA tidak dihapus'), 'alasan batchId dipertahankan harus terdokumentasi')
  assert.ok(PAGE.includes('lengkap: boolean'), 'status gabungan lengkap/sebagian tidak ditemukan')
  assert.ok(PAGE.includes('Gabungan sebagian'), 'label gabungan sebagian tidak ditemukan')
  assert.ok(PAGE.includes('omniMerged?.lengkap &&'), 'tombol Lanjut hanya boleh tampil saat gabungan lengkap')
  assert.ok(PAGE.includes('episode belum selesai'), 'gabungan sebagian tidak boleh mengklaim episode selesai')
  assert.ok(PAGE.includes('lupakanBatchDracin'), 'reset cerita/tokoh/lanjut harus melupakan batch episode lama')
})

// 16. P1 harga jujur: nominal sheet per tokoh, episode 6x di modal, saldo
// member, gratis admin/Unlimited/Booster, blokir bila saldo kurang.
// Sumber harga: wallet.price server (/api/nexabot/balance), fallback
// cermin shared/pricing — bukan hardcode menyimpang.
test('dracin P1: harga jujur sheet + episode + saldo + blokir kurang', () => {
  assert.ok(PAGE.includes('fetchNexabotWallet'), 'saldo harus diambil dari endpoint wallet yang ada')
  assert.ok(PAGE.includes('dracinWallet?.price ?? NEXABOT_PRICE_FALLBACK'), 'harga satuan harus dari wallet server dengan fallback cermin pricing')
  assert.ok(PAGE.includes('Biaya generate sheet:'), 'nominal sheet harus tampil di area sheet')
  assert.ok(PAGE.includes('per tokoh'), 'nominal sheet per tokoh tidak ditemukan')
  assert.ok(PAGE.includes('Biaya episode'), 'biaya episode harus tampil di modal konfirmasi')
  assert.ok(PAGE.includes('Saldo ARKX Nxbot Anda'), 'saldo member harus tampil')
  assert.ok(PAGE.includes('totalEpisodeDracin'), 'total episode harus dihitung dari jumlah scene x harga satuan')
  assert.ok(PAGE.includes('cekSaldoDracin(omniScenes.length'), 'saldo total episode harus dicek sebelum submit')
  assert.ok(PAGE.includes("cekSaldoDracin(1, 'img'"), 'saldo sheet harus dicek sebelum potong')
  assert.ok(PAGE.includes('Saldo ARKX Nxbot tidak cukup'), 'pesan blokir saldo kurang tidak ditemukan')
  assert.ok(PAGE.includes('disabled={saldoKurangDracin > 0}'), 'tombol lanjut modal harus terkunci saat saldo kurang')
  assert.ok(PAGE.includes('nexabotFreeForModel(dracinWallet'), 'gratis Unlimited/Booster harus dari data wallet')
  assert.ok(PAGE.includes('Gratis · admin'), 'admin harus tampil gratis')
  assert.ok(PAGE.includes('Gratis · Paket Unlimited aktif'), 'Unlimited harus tampil gratis')
  assert.ok(PAGE.includes('Gratis · Premium Booster aktif'), 'Booster harus tampil gratis')
})

// retrigger deploy P1 dracin 2026-12-24


// 17. Referensi wajah per tokoh + ritme opening: upload per tokoh sebelum
// sheet, referensi terkirim ke GPT Image 2, ganti foto membatalkan sheet,
// bible/opening baru masuk skema+petakan+konteks lanjutan.
test('dracin: foto wajah per tokoh untuk sheet + opening jelas', () => {
  assert.ok(PAGE.includes('Foto wajah referensi per tokoh (opsional)'), 'upload wajah per tokoh tidak ditemukan')
  assert.ok(PAGE.includes('pilihReferensiWajahDracin(tokoh,'), 'handler upload per tokoh tidak terpasang')
  assert.ok(PAGE.includes('parseReferensiWajahDracin'), 'referensi wajah persisten tidak dipulihkan')
  assert.ok(PAGE.includes('KUNCI_REFERENSI_WAJAH_DRACIN'), 'kunci simpanan referensi wajah tidak ditemukan')
  assert.ok(PAGE.includes('reference_images: [urlReferensiAwal]'), 'foto wajah harus terkirim sebagai referensi generate sheet')
  assert.ok(PAGE.includes('model: DRACIN_MODEL_SHEET'), 'sheet tetap GPT Image 2')
  assert.ok(PAGE.includes('Referensi baru = sheet lama tidak berlaku lagi'), 'ganti foto harus membatalkan sheet lama')
  assert.ok(PAGE.includes('Upload gratis; biaya generate sheet tidak berubah'), 'harga sheet harus jujur tidak berubah')
  for (const field of ['luka_tokoh', 'musuh_dekat', 'acara_tenggat', 'janji_cerita', 'perkenalan', 'petunjuk_rahasia']) {
    assert.ok(PAGE.includes(field), `field ${field} tidak masuk skema/petakan rencana`)
  }
  for (const field of ['lukaTokoh', 'musuhDekat', 'acaraTenggat', 'janjiCerita']) {
    assert.ok(DRACIN_FN.includes(field), `bible ${field} tidak diteruskan ke lanjutan`)
  }
})

// 18. UI mobile + gabungan jujur: error tampil inline dekat aksi asal
// (bukan banner atas saja), daftar scene hanya sekali, merge server
// gagal jatuh ke merge lokal, teks simpan beda lokal vs server.
test('dracin UI: error dekat aksi, scene tidak dobel, merge background, simpan jujur', () => {
  // Error per-area dirender inline dekat tombol langkah terkait.
  assert.ok(PAGE.includes('errorDekatDracin'), 'renderer error inline tidak ditemukan')
  for (const area of ['ide', 'ceritaSendiri', 'tokoh', 'tokohManual', 'fotoKarakter', 'sheet', 'video', 'batch', 'lanjut']) {
    assert.ok(PAGE.includes(`{errorDekatDracin('${area}')}`), `error inline area ${area} tidak dirender dekat aksinya`)
    assert.ok(PAGE.includes(`'${area}'`), `area error ${area} tidak dipakai handler`)
  }
  assert.ok(PAGE.includes('role="alert"'), 'error inline harus role=alert')
  assert.ok(PAGE.includes("handleApiError(e, 'Gagal membuat ide cerita Dracin.', 'ide')"), 'error ide harus berarea ide')
  assert.ok(PAGE.includes("handleApiError(e, 'Gagal membuat episode lanjutan Dracin.', 'lanjut')"), 'error lanjut harus dekat tombol Lanjut')
  // Daftar scene hanya satu: panel omniScenes kedua yang dobel dibuang,
  // Copy Semua pindah ke daftar Langkah 4.
  assert.ok(!PAGE.includes('aria-label="Dialog dan prompt per scene"'), 'panel daftar scene kedua (dobel) masih ada')
  assert.equal((PAGE.match(/scene siap dicopy/g) || []).length, 1, 'judul daftar scene harus tampil sekali')
  assert.equal((PAGE.match(/Copy Semua Scene/g) || []).length, 1, 'Copy Semua Scene harus sekali')
  assert.equal((PAGE.match(/dracinScenes\.map\(\(scene, idx\)/g) || []).length, 1, 'kartu scene Langkah 4 harus sekali')
  // Merge server background: POST antre + polling, bukan menunggu ffmpeg
  // (timeout 120 dtk insiden 28 Des 2026). Lokal hanya tanpa batch server.
  const gabungAt = PAGE.indexOf('const gabungkanBatchDracin')
  assert.ok(gabungAt > 0, 'handler gabungkanBatchDracin tidak ditemukan')
  const gabungFn = PAGE.slice(gabungAt, PAGE.indexOf('// ── Batch server Drama Cina', gabungAt))
  assert.ok(gabungFn.includes('/merge`'), 'merge server tidak dicoba dulu')
  assert.ok(gabungFn.includes('pantauBatchServerDracin(batchId)'), 'merge background harus dipolling')
  assert.ok(gabungFn.includes('await mergeBatchVideosLokal(doneUrls)'), 'tanpa batch server tetap merge lokal')
  assert.ok(PAGE.includes('onClick={() => void gabungkanBatchDracin()}'), 'tombol gabung harus memakai handler background')
  // Teks simpan jujur: sumber gabungan menentukan klaim server/lokal.
  assert.ok(PAGE.includes("sumber: 'server' | 'lokal'"), 'sumber gabungan tidak dicatat')
  assert.ok(PAGE.includes("sumber: 'lokal'"), 'gabungan lokal tidak ditandai lokal')
  assert.ok(PAGE.includes("omniMerged.sumber === 'lokal'"), 'teks gabungan harus kondisional sumber')
  assert.ok(PAGE.includes('tidak tersimpan di server — unduh MP4-nya sekarang'), 'gabungan lokal harus menyuruh unduh, bukan klaim server')
  assert.ok(!PAGE.includes('Hasil disimpan permanen di server'), 'klaim simpan permanen tanpa syarat masih ada')
  assert.ok(PAGE.includes('tersimpan lokal di browser ini (bukan di server)'), 'simpanan cerita/prompt lokal harus jujur')
  assert.ok(PAGE.includes('jangan tutup tab sampai selesai'), 'progres merge lokal tidak boleh bilang tab boleh ditutup')
})

test('panel batch dracin: poll + fetch batch bertimeout, guard in-flight', () => {
  assert.match(PAGE, /fetchBatchDracin/)
  assert.match(PAGE, /AbortSignal\.timeout\(timeoutMs\)/)
  assert.match(PAGE, /dracinPollJalanRef/)
  assert.doesNotMatch(PAGE, /await fetch\(`\/api\/dracin\/batches/)
  assert.doesNotMatch(PAGE, /await fetch\('\/api\/dracin\/batches'/)
})
