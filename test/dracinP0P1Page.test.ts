// P0-3 + P1 halaman Dracin: draft Part 2 bertimestamp, edit scene sebelum
// bayar, Generate Lagi per scene, konfirmasi edit tokoh, blokir Langkah 4
// <2 tokoh, maxLength, pesan server manusia, caption, kuota+batal Gemini,
// indikator header, snapshot resume rasio/sheet/foto.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/DracinPage.tsx'), 'utf8')
const IND = readFileSync(path.join(ROOT, 'src/components/layout/GenerationIndicator.tsx'), 'utf8')

test('P0-3: draft lokal bertimestamp, pemulihan server lama tidak menimpa draft baru', () => {
  assert.ok(PAGE.includes('tersimpanPada'), 'draft harus menyimpan timestamp')
  assert.ok(PAGE.includes('draftTersimpanPadaRef.current = tersimpanPada'), 'timestamp draft harus dicatat saat simpan')
  assert.ok(PAGE.includes('draftTersimpanPadaRef.current > waktuBatch'), 'pemulihan harus membandingkan waktu draft vs batch')
  assert.ok(PAGE.includes('waktuBatchDracin(batch)'), 'waktu batch server harus dibaca dari created_at/updated_at')
  assert.ok(PAGE.includes('setPemulihanServerDracin(batch)'), 'batch lama hanya ditawarkan, bukan diterapkan')
  assert.ok(PAGE.includes('Pertahankan draft saya'), 'pilihan pertahankan draft tidak ada')
  assert.ok(PAGE.includes('Pakai hasil server (timpa draft)'), 'pilihan pakai server tidak ada')
  assert.ok(PAGE.includes('draft dipertahankan dan pemulihan server tidak menimpanya'), 'pesan draft dipertahankan tidak ada')
})

test('P1a: edit dialog/beat/narasi per scene sebelum bayar + validasi sebelum modal', () => {
  assert.ok(PAGE.includes('ubahSceneDracin'), 'handler edit scene tidak ada')
  assert.ok(PAGE.includes('Beat / prompt scene (bisa diedit sebelum bayar)'), 'textarea beat tidak ada')
  assert.ok(PAGE.includes('bisa diedit sebelum bayar'), 'textarea dialog tidak ada')
  assert.ok(PAGE.includes('validasiSebelumBayarDracin'), 'validasi sebelum modal tidak ada')
  const genAt = PAGE.indexOf('const generateDracinBatch')
  const genFn = PAGE.slice(genAt, PAGE.indexOf('const mergeBatchVideosLokal', genAt))
  assert.ok(genFn.indexOf('validasiSebelumBayarDracin()') < genFn.indexOf('setOmniConfirmOpen(true)'),
    'validasi harus sebelum modal konfirmasi dibuka')
  assert.ok(PAGE.includes('validasiSceneDracin(sc)'), 'validasi scene hasil edit harus memakai aturan yang sama')
  assert.ok(PAGE.includes('BATAS_INPUT_DRACIN.promptScene'), 'batas prompt server harus dicek sebelum bayar')
})

test('P1b: Generate Lagi per scene selesai berlabel harga satuan (Rp150)', () => {
  assert.ok(PAGE.includes('generateLagiSceneDracin'), 'handler Generate Lagi tidak ada')
  assert.ok(PAGE.includes('Generate Lagi · {gratisEpisodeDracin ? labelGratisDracin : formatRupiahDracin(hargaSatuanDracin)}'),
    'tombol Generate Lagi harus berlabel harga satuan')
  assert.ok(PAGE.includes("harga sama Rp150/scene"), 'harga Rp150/scene harus terdokumentasi')
  const fnAt = PAGE.indexOf('const generateLagiSceneDracin')
  const fn = PAGE.slice(fnAt, PAGE.indexOf('const finishingUlangScenes', fnAt))
  assert.ok(fn.includes('/retry-scene'), 'Generate Lagi harus memakai endpoint retry scene yang ada')
  assert.ok(fn.includes('window.confirm'), 'Generate Lagi berbayar harus konfirmasi dulu')
  assert.ok(fn.includes("cekSaldoDracin(1, 'i2v'"), 'saldo 1 scene harus dicek sebelum Generate Lagi')
})

test('P1c: konfirmasi sebelum edit/hapus/tambah tokoh menghapus scene', () => {
  assert.ok(PAGE.includes('pastikanEditTokohDracin'), 'helper konfirmasi edit tokoh tidak ada')
  assert.ok(PAGE.includes("pastikanEditTokohDracin('Mengedit tokoh')"), 'edit tokoh harus konfirmasi')
  assert.ok(PAGE.includes("pastikanEditTokohDracin('Menghapus tokoh ini')"), 'hapus tokoh harus konfirmasi')
  assert.ok(PAGE.includes("pastikanEditTokohDracin('Menambah tokoh')"), 'tambah tokoh harus konfirmasi')
  assert.ok(PAGE.includes('akan menghapus ${dracinScenes.length} scene'), 'konfirmasi harus menyebut scene terhapus')
  assert.ok(PAGE.includes('konfirmasiEditTokohRef'), 'konfirmasi sekali per rangkaian edit, bukan tiap ketikan')
})

test('P1d: Langkah 4 terblokir bila tokoh < 2 dengan pesan jelas', () => {
  assert.ok(PAGE.includes('dracinTokoh.length < 2'), 'guard <2 tokoh tidak ada')
  assert.ok(PAGE.includes('Langkah 4 terkunci: butuh minimal 2 tokoh'), 'pesan blokir Langkah 4 tidak ada')
  assert.ok(PAGE.includes('disabled={!dracinCerita || dracinTokoh.length < 2'), 'tombol Langkah 4 harus terkunci <2 tokoh')
})

test('P1e: maxLength semua input selaras batas server', () => {
  assert.ok(PAGE.includes('BATAS_INPUT_DRACIN'), 'konstanta batas input tidak ada')
  assert.ok(PAGE.includes('roleScene: 40'), 'batas role server 40 tidak selaras')
  assert.ok(PAGE.includes('voiceoverScene: 2500'), 'batas voiceover server 2500 tidak selaras')
  assert.ok(PAGE.includes('promptScene: 12000'), 'batas prompt server 12000 tidak selaras')
  const inputs = PAGE.match(/<(input|textarea)\b[^>]*>/g) || []
  const tanpaBatas = inputs.filter((t) => !t.includes('maxLength') && !t.includes('type="file"') && !t.includes('readOnly'))
  assert.deepEqual(tanpaBatas, [], `input tanpa maxLength: ${tanpaBatas.join(' | ')}`)
})

test('P1f: error membaca data.message server, license_expired tampil manusia', () => {
  assert.ok(PAGE.includes('pesanServerDracin'), 'helper pesan server tidak ada')
  assert.ok(PAGE.includes("data?.message"), 'data.message server harus dibaca')
  assert.ok(PAGE.includes("kode === 'license_expired'"), 'license_expired harus ditangani khusus')
  assert.ok(PAGE.includes('Perpanjang lisensi dulu untuk memakai Drama Cina'), 'pesan lisensi manusia tidak ada')
  assert.ok(!/throw new Error\(data\?\.error/.test(PAGE), 'error mentah data.error masih dilempar langsung ke UI')
})

test('P1g: caption + hashtag siap posting dengan tombol salin', () => {
  assert.ok(PAGE.includes('captionPostingDracin'), 'caption posting tidak dibangun')
  assert.ok(PAGE.includes('Caption + hashtag siap posting'), 'panel caption tidak ada')
  assert.ok(PAGE.includes('Salin caption + hashtag'), 'tombol salin caption tidak ada')
  assert.ok(PAGE.includes('#DramaCina') && PAGE.includes('#Dracin'), 'hashtag dasar tidak ada')
})

test('P1h: sisa kuota Gemini tampil + tombol batal AbortController', () => {
  assert.ok(PAGE.includes('Sisa kuota Gemini hari ini'), 'sisa kuota tidak tampil di halaman')
  assert.ok(PAGE.includes('sisaKuotaGeminiDracin'), 'sisa kuota tidak dihitung dari cap-used')
  assert.ok(PAGE.includes('new AbortController()'), 'AbortController tidak dipakai')
  assert.ok(PAGE.includes('Batalkan panggilan Gemini'), 'tombol batal Gemini tidak ada')
  assert.ok(PAGE.includes('geminiAbortRef.current?.abort()'), 'batal harus meng-abort controller')
  assert.ok(PAGE.includes('kuota mungkin tetap terpakai'), 'batal harus jujur soal kuota server')
})

test('P1i: indikator progres header terdaftar untuk Dracin', () => {
  assert.ok(IND.includes("dracin: { href: '/generate/dracin', label: 'Drama Cina'"), 'PAGE_META dracin tidak ada')
  assert.ok(PAGE.includes("startGenerationTask({"), 'DracinPage harus mendaftarkan task header')
  assert.ok(PAGE.includes("page: 'dracin'"), "task header harus page 'dracin'")
  assert.ok(PAGE.includes('removeActiveTask(tugasHeaderDracinRef.current)'), 'task header harus dilepas saat selesai')
})

test('P1j: snapshot resume memakai rasio/sheet/foto dari respons batch server', () => {
  assert.ok(PAGE.includes('terapkanSnapshotServerDracin'), 'penerap snapshot server tidak ada')
  assert.ok(PAGE.includes('batch.input?.aspectRatio'), 'rasio harus dari respons batch')
  assert.ok(PAGE.includes('batch.input?.mediaByScene'), 'sheet/foto harus dari mediaByScene batch')
  assert.ok(PAGE.includes('ep.referensiWajah'), 'foto wajah snapshot harus dipakai')
  assert.ok(PAGE.includes('ep.sheets'), 'sheet snapshot harus dipakai')
  assert.ok(PAGE.includes('rasio: omniAspectRatio'), 'snapshot kirim harus memuat rasio')
  assert.ok(PAGE.includes('fotoPerTokoh,'), 'snapshot kirim harus memuat foto per tokoh')
})
