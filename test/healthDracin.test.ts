import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/HealthAnimPage.tsx'), 'utf8')

/**
 * Mode Dracin di ARKX Animasi (2026-12-07): Narasi Bebas versi drama Cina
 * Indonesia — 5 ide judul (pilih 1, dikunci), Character Bible 2-3 tokoh,
 * narasi maks 6 scene x 15 detik = 90 detik per episode, bisa continue ke
 * episode berikutnya dengan judul + karakter yang sama. Guard source-level
 * supaya perilaku baru tidak hilang diam-diam; mode topik dan narasi yang
 * sudah ada tidak boleh berubah perilakunya. Tidak ada browser di sini —
 * generate video sungguhan tetap tugas manual setelah deploy.
 */

// Potongan sumber per fungsi, supaya assert tidak salah sasaran.
const petakanAt = PAGE.indexOf('const petakanSceneDracin')
const dracinJudulAt = PAGE.indexOf('const generateDracinJudul')
const dracinTokohAt = PAGE.indexOf('const generateDracinTokoh')
const dracinScenesAt = PAGE.indexOf('const generateDracinScenes')
const dracinContinueAt = PAGE.indexOf('const generateDracinContinue')
const affiliateAt = PAGE.indexOf('const generateAffiliateIdeas')
assert.ok(petakanAt > 0 && dracinJudulAt > petakanAt, 'fungsi petakanSceneDracin tidak ditemukan')
assert.ok(dracinJudulAt > 0 && dracinTokohAt > dracinJudulAt, 'fungsi generateDracinTokoh tidak ditemukan')
assert.ok(dracinTokohAt > 0 && dracinScenesAt > dracinTokohAt, 'fungsi generateDracinScenes tidak ditemukan')
assert.ok(dracinContinueAt > dracinScenesAt && affiliateAt > dracinContinueAt, 'fungsi generateDracinContinue tidak ditemukan')
const DRACIN_PETAKAN_FN = PAGE.slice(petakanAt, dracinJudulAt)
const DRACIN_JUDUL_FN = PAGE.slice(dracinJudulAt, dracinTokohAt)
const DRACIN_TOKOH_FN = PAGE.slice(dracinTokohAt, dracinScenesAt)
const DRACIN_SCENES_FN = PAGE.slice(dracinScenesAt, dracinContinueAt)
const CONTINUE_FN = PAGE.slice(dracinContinueAt, affiliateAt)
// Potongan handler pilih judul + ganti nama (di dekat state Dracin).
const pilihJudulAt = PAGE.indexOf('const pilihDracinJudul')
const selesaikanNamaAt = PAGE.indexOf('const selesaikanGantiNamaTokohDracin')
assert.ok(pilihJudulAt > 0, 'fungsi pilihDracinJudul tidak ditemukan')
assert.ok(selesaikanNamaAt > 0, 'fungsi selesaikanGantiNamaTokohDracin tidak ditemukan')
const PILIH_JUDUL_FN = PAGE.slice(pilihJudulAt, PAGE.indexOf('// Riwayat episode Dracin', pilihJudulAt))
const SELESAIKAN_NAMA_FN = PAGE.slice(selesaikanNamaAt, PAGE.indexOf('const tambahTokohDracin', selesaikanNamaAt))

// 1. Mode ketiga ada, default-nya tetap mode topik (mode lama tidak berubah).
test('mode dracin: ada mode ketiga, default tetap topik', () => {
  assert.ok(PAGE.includes("useState<'topik' | 'narasi' | 'dracin'>('topik')"), 'mode harus topik | narasi | dracin, default topik')
  assert.ok(PAGE.includes('Dracin'), 'label mode Dracin tidak ditemukan')
  assert.ok(PAGE.includes('Drama Cina Indo · judul + karakter'), 'penanda Dracin tidak ditemukan')
  assert.ok(PAGE.includes('pilihModeDracin'), 'handler masuk mode Dracin tidak ditemukan')
})

// 2. Ide judul: tepat 5, pilih 1, judul dikunci, validasi trope kosong dulu.
test('mode dracin: ide judul tepat 5, pilih 1, judul dikunci', () => {
  assert.ok(DRACIN_JUDUL_FN.includes('MAKS_JUDUL_DRACIN'), 'jumlah ide judul harus memakai konstanta')
  assert.ok(DRACIN_JUDUL_FN.includes('TEPAT ${MAKS_JUDUL_DRACIN} ide'), 'AI harus diminta tepat 5 ide')
  assert.ok(PAGE.includes('Minta 5 Ide Judul'), 'tombol minta ide judul tidak ditemukan')
  assert.ok(PAGE.includes('Pilih judul ini'), 'tombol pilih judul tidak ditemukan')
  assert.ok(PAGE.includes('Judul dikunci:'), 'judul terpilih tidak ditandai terkunci')
  assert.ok(PAGE.includes('Ganti judul / seri baru'), 'tombol seri baru tidak ditemukan')
  assert.ok(DRACIN_JUDUL_FN.includes('if (!trope || loadingDracinJudul)'), 'guard trope kosong tidak ditemukan')
  assert.ok(DRACIN_JUDUL_FN.includes("setAppError('Isi dulu tema/trope dracin-nya"), 'pesan penolakan trope kosong tidak ditemukan')
  assert.ok(DRACIN_JUDUL_FN.indexOf("setAppError('Isi dulu tema/trope dracin-nya") < DRACIN_JUDUL_FN.indexOf('callGeminiAPI'), 'validasi harus sebelum pemanggilan AI')
})

// 3. Character Bible: 2-3 tokoh, tiap tokoh punya suara, suara harus beda,
// bible dipersist ke localStorage.
test('mode dracin: bible 2-3 tokoh, tiap tokoh punya suara, persist', () => {
  assert.ok(PAGE.includes('Character Bible'), 'label Character Bible tidak ditemukan')
  assert.ok(PAGE.includes('Tambah tokoh ke-3'), 'tombol tambah tokoh tidak ditemukan')
  assert.ok(PAGE.includes('Suara tokoh'), 'pemilih suara tokoh tidak ditemukan')
  assert.ok(PAGE.includes('Suara tiap tokoh harus beda'), 'aturan suara beda tidak dijelaskan')
  assert.ok(PAGE.includes('Suara Narator Tetap'), 'pemilih suara narator Dracin tidak ditemukan')
  assert.ok(PAGE.includes('id="dracin-narator"'), 'dropdown narator Dracin tidak ditemukan')
  assert.ok(PAGE.includes('DRACIN_BIBLE_KEY'), 'key persistensi bible tidak dipakai')
  assert.ok(PAGE.includes('validasiDracinBible(dracinBible)'), 'validasi bible sebelum generate tidak ditemukan')
  assert.ok(PAGE.includes('susunBibleTeks(dracinBible)'), 'bible tidak disusun jadi teks kanonis')
})

// 4. Narasi Ep 1: maks 6 scene x 15 detik, role dracin berurutan, speaker
// dari bible saja (dialog, tanpa narator), voiceover dipotong 33 kata,
// bible ditempel verbatim, prompt tanpa suara bawaan model.
test('mode dracin: narasi maks 6 scene, role berurutan, speaker + suara per tokoh', () => {
  assert.ok(DRACIN_SCENES_FN.includes('peranDracinUntukJumlah(omniSceneCount)'), 'role scene harus mengikuti helper Dracin')
  assert.ok(DRACIN_PETAKAN_FN.includes('potongVoiceoverOmni(String(scene?.voiceover'), 'voiceover tidak dipotong ke 33 kata')
  assert.ok(DRACIN_PETAKAN_FN.includes('suaraUntukSpeakerDracin(bible, s.speaker)'), 'suara scene tidak mengikuti pembicara hasil penyeimbangan')
  assert.ok(DRACIN_PETAKAN_FN.includes('tempelBibleKePromptVideo(vp, bibleTeks)'), 'bible tidak ditempel verbatim ke video_prompt')
  assert.ok(DRACIN_PETAKAN_FN.includes('susunPromptVideoDracin(vp, pembicaraAwal, vo,'), 'prompt video Dracin harus membawa dialog + arahan lip sync ke NexaBot, bukan video bisu')
  assert.ok(!DRACIN_PETAKAN_FN.includes('susunPromptVideoNarasiBebas(vp)'), 'petakanSceneDracin tidak boleh lagi memakai prompt bisu Narasi Bebas')
  assert.ok(DRACIN_SCENES_FN.includes("setOmniScenesSource('dracin')"), 'sumber scene Dracin tidak ditandai')
  assert.ok(PAGE.includes('Buat Dialog Dracin & Prompt'), 'tombol buat dialog Dracin tidak ditemukan')
  assert.ok(PAGE.includes("omniMode === 'dracin' ? generateDracinScenes : generateOmniScenes"), 'tombol utama tidak memanggil generateDracinScenes di mode Dracin')
  assert.ok(PAGE.includes('Judul Dracin:'), 'judul Dracin tidak ditampilkan di ringkasan hasil scene')
})

// 5. Gaya Dracin Sinematik ada di daftar dan ditempel deterministik.
test('mode dracin: gaya Dracin Sinematik ada dan ditempel deterministik', () => {
  assert.ok(PAGE.includes('value="Dracin Sinematik"'), 'gaya Dracin Sinematik tidak ada di daftar')
  assert.ok(PAGE.includes('Dracin Sinematik · drama Cina, live-action sinematik'), 'label gaya harus membedakannya sebagai drama Cina')
  assert.ok(PAGE.includes('DRACIN_SINEMATIK_DIRECTION'), 'konstanta arahan Dracin Sinematik tidak ditemukan')
  assert.ok(PAGE.includes('Chinese drama (C-drama) pacing'), 'arahan framing dracin tidak ditemukan')
  assert.ok(DRACIN_PETAKAN_FN.includes("!vp.includes('Chinese drama (C-drama) pacing')"), 'penempelan deterministik tidak menghindari duplikasi')
  assert.ok(DRACIN_PETAKAN_FN.includes('pastikanGayaDracin(vp)'), 'jaminan gaya Dracin di video_prompt tidak ditemukan')
})

// 6. Foto referensi: 1 foto per batch (jujur) — tidak ada pengiriman 2 foto.
test('mode dracin: foto referensi gabungan 1 foto per batch, tanpa klaim multi-foto', () => {
  assert.ok(PAGE.includes('Foto Referensi Gabungan'), 'label foto gabungan tidak ditemukan')
  assert.ok(PAGE.includes('1 foto per batch'), 'batasan 1 foto per batch tidak ditulis jujur di UI')
  assert.ok(PAGE.includes('NexaBot i2v di halaman ini hanya memakai 1 foto referensi per batch'), 'penjelasan batasan i2v tidak ditemukan')
  assert.ok(!PAGE.includes('media: [karakterMedia,'), 'kode tidak boleh mengirim 2 foto sekaligus ke NexaBot')
  assert.ok(PAGE.includes('media: [karakterMedia]'), 'foto tetap dikirim sebagai 1 ingredient i2v')
  assert.ok(PAGE.includes('pastikanKarakterKonsisten(promptDasar)'), 'instruksi konsistensi karakter tidak ditempel ke prompt')
})

// 7. Continue episode: tombol ada, hanya muncul di mode Dracin, konteks
// continue lengkap, episode lanjutan selalu 6 scene, riwayat dipersist,
// judul/bible tidak di-reset saat continue.
test('mode dracin: tombol Lanjut Episode Berikutnya hanya di mode Dracin', () => {
  assert.ok(PAGE.includes('Lanjut Episode Berikutnya'), 'tombol continue tidak ditemukan')
  assert.ok(PAGE.includes("omniScenesSource === 'dracin' && omniScenes.length > 0"), 'panel continue harus hanya muncul bila scene Dracin ada')
  assert.ok(PAGE.includes('Lanjut Episode Berikutnya (Ep ${dracinEpisode + 1} · 6 scene · 90 detik)'), 'label tombol continue harus menyebut episode + 6 scene + 90 detik')
  assert.ok(PAGE.includes('Arah Lanjutan (opsional)'), 'input arah lanjutan tidak ditemukan')
  assert.ok(PAGE.includes('Episode baru = 6 potongan saldo NexaBot'), 'biaya episode lanjutan tidak dijelaskan')
  assert.ok(PAGE.includes('Video episode sebelumnya tidak tersimpan di sini'), 'batasan video episode lama tidak dijelaskan')
})

test('mode dracin: continue memakai konteks ringkasan + cliffhanger, selalu 6 scene', () => {
  assert.ok(CONTINUE_FN.includes('susunKonteksContinue'), 'konteks continue tidak dibangun dari riwayat')
  assert.ok(CONTINUE_FN.includes('peranDracinLanjutan()'), 'role episode lanjutan harus dari helper')
  assert.ok(CONTINUE_FN.includes('setOmniSceneCount(6)'), 'episode lanjutan harus selalu 6 scene')
  assert.ok(CONTINUE_FN.includes('setDracinEpisode(episodeBerikutnya)'), 'nomor episode tidak dinaikkan')
  assert.ok(CONTINUE_FN.includes('simpanDracinHistory(historyBaru)'), 'riwayat episode baru tidak disimpan')
  assert.ok(PAGE.includes('DRACIN_HISTORY_KEY'), 'key persistensi riwayat tidak dipakai')
  assert.ok(!CONTINUE_FN.includes('setDracinBible'), 'continue tidak boleh mengubah bible')
  assert.ok(!CONTINUE_FN.includes('mulaiSeriDracinBaru'), 'continue tidak boleh mereset seri')
  assert.ok(!CONTINUE_FN.includes('setDracinJudulTerkunci'), 'continue tidak boleh mengubah kunci judul')
})

// 8. Mode topik/narasi tidak berubah perilakunya.
test('mode dracin: mode topik dan narasi tetap ada dan tidak berubah', () => {
  assert.ok(PAGE.includes("setOmniScenesSource('narasi')"), 'sumber scene Narasi Bebas hilang')
  assert.ok(PAGE.includes('const generateOmniScenesFromNarasi'), 'fungsi Narasi Bebas hilang')
  assert.ok(PAGE.includes('const generateOmniScenes = async'), 'fungsi mode topik hilang')
  assert.ok(PAGE.includes('Buat Narasi & Prompt dulu untuk membuat video'), 'label tombol video mode narasi hilang')
})

// 9. Tokoh Otomatis (2026-12-07): begitu judul dipilih dan bible masih
// kosong, Gemini mengisi tokoh dari judul + logline. Bila user sudah isi
// manual, tidak ditimpa diam-diam — ada tombol isi/acak-ulang dengan
// konfirmasi dua langkah, dan judul tidak pernah diubah di sini.
test('mode dracin: tokoh otomatis terisi saat pilih judul bila bible masih kosong', () => {
  assert.ok(PILIH_JUDUL_FN.includes('generateDracinTokoh'), 'pilih judul harus memicu isi tokoh otomatis')
  assert.ok(PILIH_JUDUL_FN.includes('tokohDracinTerisi'), 'isi otomatis hanya bila bible masih kosong')
  assert.ok(DRACIN_TOKOH_FN.includes('parseTokohDracinOtomatis'), 'tokoh otomatis harus di-parse lewat helper')
  assert.ok(DRACIN_TOKOH_FN.includes('TEPAT ${jumlah} tokoh'), 'AI harus diminta tepat sejumlah slot tokoh')
  assert.ok(DRACIN_TOKOH_FN.includes('setDracinBible'), 'tokoh hasil generate harus masuk ke bible')
  assert.ok(!DRACIN_TOKOH_FN.includes('setDracinJudulTerkunci'), 'generate tokoh tidak boleh mengubah kunci judul')
  assert.ok(!DRACIN_TOKOH_FN.includes('mulaiSeriDracinBaru'), 'generate tokoh tidak boleh mereset seri')
  assert.ok(PAGE.includes('Isi Tokoh Otomatis'), 'tombol isi tokoh otomatis tidak ditemukan')
  assert.ok(PAGE.includes('Acak Ulang Tokoh'), 'tombol acak ulang tokoh tidak ditemukan')
  assert.ok(PAGE.includes('dracinKonfirmasiGantiTokoh'), 'konfirmasi dua langkah sebelum menimpa tokoh tidak ditemukan')
  assert.ok(PAGE.includes('Yakin ganti semua tokoh?'), 'label konfirmasi ganti tokoh tidak ditemukan')
  assert.ok(PAGE.includes('Tokoh diisi otomatis dari judul'), 'pesan prefill tokoh otomatis tidak ditemukan')
})

// 10. Ganti nama (2026-12-07): nama tokoh bisa diedit bebas; saat edit
// selesai (onBlur), nama baru divalidasi dengan pesan jelas dan merambat
// ke scene + riwayat episode, bukan hanya ke bible.
test('mode dracin: ganti nama tokoh bisa diedit dan merambat ke scene + riwayat', () => {
  assert.ok(PAGE.includes('onFocus={() => mulaiEditNamaTokohDracin(idx)}'), 'input nama harus mencatat nama awal saat fokus')
  assert.ok(PAGE.includes('onBlur={() => selesaikanGantiNamaTokohDracin(idx)}'), 'input nama harus menyelesaikan ganti nama saat blur')
  assert.ok(PAGE.includes('Nama bisa diganti kapan saja'), 'petunjuk nama bisa diganti tidak ditemukan')
  assert.ok(SELESAIKAN_NAMA_FN.includes('validasiNamaTokohDracin'), 'ganti nama harus divalidasi dengan pesan jelas')
  assert.ok(SELESAIKAN_NAMA_FN.includes('gantiNamaTokohDiScene'), 'ganti nama harus merambat ke scene yang tampil')
  assert.ok(SELESAIKAN_NAMA_FN.includes('gantiNamaTokohDiHistory'), 'ganti nama harus merambat ke riwayat episode')
  assert.ok(SELESAIKAN_NAMA_FN.includes('setAppError(galat)'), 'nama tidak valid harus menampilkan pesan galat')
})

// 11. Dialog Dracin (2026-12-08): drama dialog antar tokoh, bukan narasi
// penjelasan. Prompt melarang Narator dan narasi orang ketiga; petakan
// scene memperbaiki pembicara ke tokoh bible dan bergantian; batch tidak
// pernah jatuh ke suara narator; UI menampilkan Dialog, bukan Narasi.
test('mode dracin: dialog per tokoh, Narator dilarang di prompt dan di petakan', () => {
  const batchAt = PAGE.indexOf('const runOmniBatchLoop')
  const confirmAt = PAGE.indexOf('const confirmOmniBatch')
  assert.ok(batchAt > 0 && confirmAt > batchAt, 'fungsi runOmniBatchLoop / confirmOmniBatch tidak ditemukan')
  const BATCH_FN = PAGE.slice(batchAt, confirmAt)
  assert.ok(DRACIN_SCENES_FN.includes('DIALOG LANGSUNG'), 'prompt Ep 1 harus meminta dialog langsung')
  assert.ok(DRACIN_SCENES_FN.includes('DILARANG "Narator"'), 'prompt Ep 1 harus melarang speaker Narator')
  assert.ok(DRACIN_SCENES_FN.includes('Kamu lagi di mana?'), 'prompt Ep 1 harus mencontohkan dialog')
  assert.ok(DRACIN_SCENES_FN.includes('bergantian antar scene'), 'prompt Ep 1 harus meminta pembicara bergantian')
  assert.ok(CONTINUE_FN.includes('DIALOG LANGSUNG'), 'prompt continue harus meminta dialog langsung')
  assert.ok(CONTINUE_FN.includes('DILARANG "Narator"'), 'prompt continue harus melarang speaker Narator')
  assert.ok(DRACIN_PETAKAN_FN.includes('seimbangkanPembicaraDracin(mentah, bible)'), 'petakan harus menyeimbangkan pembicara')
  assert.ok(!DRACIN_PETAKAN_FN.includes("|| 'Narator'"), 'petakan tidak boleh default ke Narator')
  assert.ok(BATCH_FN.includes('dracinBible.tokoh[0]?.suara'), 'batch Dracin harus jatuh ke tokoh pertama, bukan narator')
  assert.ok(!BATCH_FN.includes('terkunci.narator'), 'batch Dracin tidak boleh memakai suara narator terkunci')
  assert.ok(PAGE.includes('Dialog per tokoh, tanpa narator'), 'ringkasan scene harus menyebut dialog tanpa narator')
  assert.ok(PAGE.includes("omniScenesSource === 'dracin' ? 'Dialog' : 'Narasi'"), 'label copy scene Dracin harus Dialog')
  assert.ok(PAGE.includes('dialog scene Dracin memakai suara tokoh yang berbicara, bukan narator'), 'catatan narator cadangan harus menjelaskan dialog')
  assert.ok(PAGE.includes('Dialog tiap scene dibacakan suara tokoh yang berbicara'), 'dialog konfirmasi video harus menyebut dialog per tokoh')
})

// 12. Auto-lanjut episode (2026-12-08): panel continue hanya muncul
// setelah video gabung selesai + episode punya ringkasan/cliffhanger;
// toggle "Lanjutkan cerita ke Episode N+1 otomatis" begitu dinyalakan
// langsung membuat episode berikutnya dari cliffhanger, maksimal 1
// episode otomatis per nyala — episode berikutnya butuh aksi user lagi.
test('mode dracin: panel continue butuh video gabung + ringkasan/cliffhanger, ada toggle auto-lanjut', () => {
  assert.ok(PAGE.includes('omniMerged && dracinBisaLanjut'), 'panel continue harus mensyaratkan video gabung + bisa lanjut')
  assert.ok(PAGE.includes('dracinBisaLanjut'), 'gate ringkasan + cliffhanger tidak ditemukan')
  assert.ok(PAGE.includes('Lanjutkan cerita ke Episode'), 'toggle auto-lanjut tidak ditemukan')
  assert.ok(PAGE.includes('aktifkanAutoLanjutDracin'), 'handler toggle auto-lanjut tidak ditemukan')
  assert.ok(PAGE.includes('dracinAutoLanjutUntukRef'), 'penanda 1 episode otomatis per toggle tidak ditemukan')
  assert.ok(PAGE.includes('Hanya 1 episode otomatis per nyala'), 'batasan 1 episode otomatis tidak dijelaskan di UI')
  assert.ok(PAGE.includes('Membuat Episode ${dracinEpisode + 1} dari cliffhanger Episode ${dracinEpisode}'), 'status continue harus menyebut cliffhanger episode sebelumnya')
  assert.ok(CONTINUE_FN.includes('Promise<boolean>'), 'continue harus mengembalikan berhasil/gagal untuk toggle')
  assert.ok(CONTINUE_FN.includes('dracinBisaLanjut'), 'continue harus menolak bila episode tak punya ringkasan/cliffhanger')
  assert.ok(CONTINUE_FN.includes('setDracinAutoLanjut(false)'), 'toggle harus dimatikan setelah continue jalan')
})

// 13. Dialog v2 (2026-12-08): hasil live PR #75 MASIH narasi seperti
// dongeng yang dibacakan. Akar masalah: apakahNarasiDracin +
// validasiDialogDracin hanya ada di omniScript + test, TIDAK PERNAH
// dipanggil di halaman — petakanSceneDracin hanya membetulkan NAMA
// pembicara, teks voiceover narasi lolos mentah ke TTS. Penegakan di
// sini harus deterministik: perbaikiDialogDracin menulis ulang scene
// narasi lewat Gemini (few-shot benar/salah), dan bila setelah itu
// masih narasi, generasi GAGAL dengan pesan jelas — narasi tidak boleh
// lolos diam-diam. Berlaku Ep 1 DAN continue; mode topik/narasi tidak
// tersentuh.
test('mode dracin: dialog v2 — narasi ditolak/di-perbaiki deterministik, bukan cuma harapan prompt', () => {
  const perbaikiAt = PAGE.indexOf('const perbaikiDialogDracin')
  assert.ok(perbaikiAt > 0, 'fungsi perbaikiDialogDracin tidak ditemukan')
  const PERBAIKI_FN = PAGE.slice(perbaikiAt, PAGE.indexOf('const generateDracinJudul', perbaikiAt))
  assert.ok(PAGE.includes('apakahNarasiDracin'), 'halaman harus memakai detektor narasi')
  assert.ok(PAGE.includes('CONTOH_DIALOG_DRACIN'), 'halaman harus memakai contoh few-shot dialog')
  assert.ok(DRACIN_SCENES_FN.includes('await perbaikiDialogDracin(scenes, bible)'), 'Ep 1 harus memperbaiki dialog setelah petakan')
  assert.ok(CONTINUE_FN.includes('await perbaikiDialogDracin(scenes, bible)'), 'continue harus memperbaiki dialog setelah petakan')
  assert.ok(DRACIN_SCENES_FN.includes('CONTOH_DIALOG_DRACIN'), 'prompt Ep 1 harus memuat contoh dialog benar/salah')
  assert.ok(CONTINUE_FN.includes('CONTOH_DIALOG_DRACIN'), 'prompt continue harus memuat contoh dialog benar/salah')
  assert.ok(!DRACIN_SCENES_FN.includes('Buat narasi drama Cina'), 'prompt Ep 1 tidak boleh dibuka kata "narasi"')
  assert.ok(PERBAIKI_FN.includes('masih berbentuk narasi setelah diperbaiki'), 'perbaikan yang gagal harus gagal dengan pesan jelas')
  assert.ok(PERBAIKI_FN.includes('callGeminiAPI'), 'perbaikan harus memakai Gemini untuk menulis ulang dialog')
  assert.ok(PAGE.includes('Menyusun dialog dan prompt'), 'status loading Dracin harus menyebut dialog, bukan narasi')
  assert.ok(DRACIN_SCENES_FN.includes('apakahNarasiDracin(String(parsed?.cliffhanger'), 'cliffhanger narasi harus diganti dialog scene terakhir')
})

// 14. Voice over Dracin lewat NexaBot TTS (2026-12-08): Gemini HANYA
// untuk skrip/prompt/tokoh; voice over Dracin tidak boleh lagi lewat
// /api/tts (Gemini TTS, kuota 40/hari dipakai bersama skrip — 6 panggilan
// TTS per episode = 15% kuota). Batch Dracin memakai
// buatVoiceoverDracinNexabot (mode 'tts', suara tokoh, saldo NexaBot,
// refund bila gagal, TANPA fallback ke /api/tts); Narasi Bebas tetap
// /api/tts lewat buatVoiceoverNarasi. Prompt Dracin menegaskan dialog
// diteruskan ke lip sync NexaBot, bukan narator Google (lihat
// PENEGASAN_LIPSYNC_NEXABOT_DRACIN di test/dracinTts.test.ts).
test('mode dracin: voice over lewat NexaBot TTS, bukan /api/tts', () => {
  const batchAt = PAGE.indexOf('const runOmniBatchLoop')
  const confirmAt = PAGE.indexOf('const confirmOmniBatch')
  assert.ok(batchAt > 0 && confirmAt > batchAt, 'fungsi runOmniBatchLoop / confirmOmniBatch tidak ditemukan')
  const BATCH = PAGE.slice(batchAt, confirmAt)
  assert.ok(PAGE.includes("import { buatVoiceoverDracinNexabot } from '@/lib/dracinTts'"), 'halaman harus mengimpor helper TTS NexaBot Dracin')
  assert.ok(BATCH.includes('buatVoiceoverDracinNexabot('), 'batch harus memakai helper TTS NexaBot untuk Dracin')
  assert.ok(BATCH.includes("omniScenesSource === 'dracin'"), 'batch harus membedakan Dracin dari Narasi Bebas')
  assert.ok(BATCH.includes('buatVoiceoverNarasi(scene.voiceover, voiceScene)'), 'Narasi Bebas harus tetap memakai /api/tts')
  // Dracin tidak boleh memanggil buatVoiceoverNarasi (Google): satu-satunya
  // pemanggilan itu di batch adalah cabang non-Dracin (ternary else).
  const pemakaianNarasi = [...BATCH.matchAll(/buatVoiceoverNarasi\(scene\.voiceover, voiceScene\)/g)]
  assert.equal(pemakaianNarasi.length, 1, 'buatVoiceoverNarasi hanya boleh dipakai sekali di batch (cabang Narasi Bebas)')
  assert.ok(BATCH.includes('tokoh (${voiceScene}, NexaBot)'), 'status batch Dracin harus menyebut NexaBot')
  assert.ok(BATCH.includes('Voice over NexaBot gagal dibuat.'), 'pesan gagal Dracin harus menyebut NexaBot, bukan kuota Google')
  assert.ok(PAGE.includes('kuota Google tidak dipakai untuk voice over Dracin'), 'UI harus jujur soal biaya TTS Dracin')
})

// 15. Suara Dracin per gender + subtitle mati + mitigasi lip sync opsi A
// (2026-12-08). Isabella: tokoh cewek suara cewek, tokoh cowok suara
// cowok; subtitle Dracin dimatikan (edit manual sendiri); lip sync
// belum mulus karena dialog ≤33 kata hanya ~10 detik lalu hening.
// Perbaikan: gender di bible + Gemini wajib kembalikan gender saat
// auto-fill + dropdown gender di form + voice over diganti sebelum
// charge bila tidak cocok gender; Dracin tidak pernah membakar
// subtitle; dialog 35-45 kata + audio diperlambat ringan (renggangkan
// Suara) supaya mengisi scene. BUKAN lip sync sungguhan — itu hanya
// lewat PosBot (opsi B, tidak dipilih).
test('mode dracin: suara mengikuti gender tokoh, subtitle mati, dialog 35-45 kata', () => {
  const batchAt = PAGE.indexOf('const runOmniBatchLoop')
  const confirmAt = PAGE.indexOf('const confirmOmniBatch')
  assert.ok(batchAt > 0 && confirmAt > batchAt, 'fungsi runOmniBatchLoop / confirmOmniBatch tidak ditemukan')
  const BATCH = PAGE.slice(batchAt, confirmAt)
  // Gender: prompt auto-fill + skema Gemini wajib mengembalikan gender.
  assert.ok(DRACIN_TOKOH_FN.includes('gender'), 'prompt auto-fill tokoh harus meminta gender')
  assert.ok(DRACIN_TOKOH_FN.includes("enum: ['perempuan', 'laki-laki']"), 'skema Gemini harus membatasi gender ke perempuan/laki-laki')
  assert.ok(DRACIN_TOKOH_FN.includes("'gender'"), 'skema Gemini harus mewajibkan field gender')
  // Form tokoh: dropdown gender + suara difilter sesuai gender.
  assert.ok(PAGE.includes('Gender'), 'form tokoh harus punya dropdown Gender')
  assert.ok(PAGE.includes('Suara tokoh mengikuti gender'), 'form harus menjelaskan suara mengikuti gender')
  assert.ok(PAGE.includes('genderSuaraDracin(option.id) === tokoh.gender'), 'dropdown suara harus difilter sesuai gender tokoh')
  // Batch: gender tokoh diteruskan ke TTS NexaBot (ganti suara sebelum charge).
  assert.ok(BATCH.includes('tebakGenderTokohDracin(tokohScene)'), 'batch harus meneruskan gender tokoh pembicara ke TTS')
  // Subtitle Dracin mati: tidak ada subtitleText untuk Dracin, apa pun
  // isi checkbox; panel Dracin menampilkan keterangan, bukan checkbox.
  assert.ok(BATCH.includes("omniScenesSource !== 'dracin'"), 'subtitle hanya boleh dibakar bila bukan Dracin')
  assert.ok(PAGE.includes('Subtitle otomatis: mati untuk Dracin'), 'panel Dracin harus menyatakan subtitle mati')
  assert.ok(PAGE.includes('edit subtitle manual sendiri'), 'panel harus menyebut subtitle diedit manual')
  // Dialog 35-45 kata di semua prompt Dracin (Ep 1, continue, perbaikan).
  assert.ok(DRACIN_SCENES_FN.includes('MAKS_KATA_DIALOG_DRACIN'), 'prompt Ep 1 harus memakai anggaran kata dialog Dracin')
  assert.ok(CONTINUE_FN.includes('MAKS_KATA_DIALOG_DRACIN'), 'prompt continue harus memakai anggaran kata dialog Dracin')
  assert.ok(PAGE.includes('MIN_KATA_DIALOG_DRACIN'), 'prompt harus memakai batas bawah kata dialog')
  // Mitigasi lip sync: audio Dracin direnggangkan supaya mengisi scene.
  assert.ok(BATCH.includes('renggangkanSuara: true'), 'batch Dracin harus merenggangkan audio supaya mengisi scene')
  // Narasi Bebas tidak disentuh: checkbox + subtitle + /api/tts tetap ada.
  assert.ok(PAGE.includes('Subtitle otomatis'), 'checkbox subtitle Narasi Bebas harus tetap ada')
  assert.ok(BATCH.includes('buatVoiceoverNarasi(scene.voiceover, voiceScene)'), 'Narasi Bebas harus tetap memakai /api/tts')
})

// 16. Prompt video Dracin untuk lip sync NexaBot Omni Flash 1.2
// (2026-12-08). Isabella: lip sync seharusnya dari generate NexaBot
// pakai Omni Flash 1.2 — jadi perbaiki prompt yang dilempar ke NexaBot.
// Akar masalah: prompt Dracin memakai susunPromptVideoNarasiBebas yang
// memerintahkan "no spoken dialogue" dan membuang teks dialog — model
// tidak tahu kalimat apa yang harus diucapkan. Perbaikan: prompt video
// Dracin membawa nama pembicara + teks dialog lengkap + arahan lip sync
// (susunPromptVideoDracin), dibangun ulang di batch dari dialog FINAL
// (perbaikan dialog PR #76 bisa mengubah voiceover setelah scene
// dibuat) dan saat dialog diperbaiki. Narasi Bebas TIDAK berubah:
// tetap video bisu + narator ditempel terpisah.
test('mode dracin: prompt video membawa dialog + lip sync ke NexaBot, bukan video bisu', () => {
  const batchAt = PAGE.indexOf('const runOmniBatchLoop')
  const confirmAt = PAGE.indexOf('const confirmOmniBatch')
  assert.ok(batchAt > 0 && confirmAt > batchAt, 'fungsi runOmniBatchLoop / confirmOmniBatch tidak ditemukan')
  const BATCH = PAGE.slice(batchAt, confirmAt)
  // Petakan scene: prompt Dracin dibangun dari pembicara + dialog scene itu.
  assert.ok(DRACIN_PETAKAN_FN.includes('susunPromptVideoDracin(vp, pembicaraAwal, vo,'), 'petakanSceneDracin harus memakai prompt lip sync Dracin')
  // Batch: prompt Dracin dibangun ulang dari dialog final, cabang Dracin
  // saja — Narasi Bebas tetap memakai prompt bisu.
  assert.ok(BATCH.includes('susunPromptVideoDracin(scene.video_prompt, scene.speaker'), 'batch harus membangun ulang prompt Dracin dari dialog final')
  assert.ok(BATCH.includes('susunPromptVideoNarasiBebas(scene.video_prompt)'), 'batch Narasi Bebas harus tetap memakai prompt bisu')
  // Perbaikan dialog: prompt video ikut dibangun ulang dari dialog hasil
  // perbaikan, supaya tidak memakai dialog lama.
  assert.ok(PAGE.includes('target.video_prompt = susunPromptVideoDracin(target.video_prompt, target.speaker'), 'perbaikan dialog harus membangun ulang prompt video dari dialog baru')
  // Impor helper baru ada.
  assert.ok(PAGE.includes('susunPromptVideoDracin,'), 'halaman harus mengimpor susunPromptVideoDracin')
})
