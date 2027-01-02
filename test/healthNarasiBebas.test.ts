import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/HealthAnimPage.tsx'), 'utf8')
const DRACIN_PAGE = readFileSync(path.join(ROOT, 'src/pages/DracinPage.tsx'), 'utf8')
const GAYA_LIB = readFileSync(path.join(ROOT, 'src/lib/gayaAnimasi.ts'), 'utf8')

/**
 * Mode Narasi Bebas di ARKX Animasi (2026-12-05): tempel narasi apa
 * pun → AI deteksi tema & pecah jadi Hook → langkah-langkah → Penutup.
 * Guard source-level supaya perilaku baru tidak hilang diam-diam; mode
 * topik (kesehatan) yang sudah ada tidak boleh berubah perilakunya.
 * Tidak ada browser di sini — generate video sungguhan tetap tugas James
 * setelah deploy.
 */

// Potongan sumber per fungsi, supaya assert tidak salah sasaran.
const narasiAt = PAGE.indexOf('const generateOmniScenesFromNarasi')
const affiliateAt = PAGE.indexOf('const generateAffiliateIdeas')
const topikAt = PAGE.indexOf('const generateOmniScenes = async')
assert.ok(narasiAt > 0 && affiliateAt > narasiAt, 'fungsi generateOmniScenesFromNarasi tidak ditemukan')
assert.ok(topikAt > 0 && topikAt < narasiAt, 'fungsi generateOmniScenes (mode topik) tidak ditemukan')
const NARASI_FN = PAGE.slice(narasiAt, affiliateAt)
const TOPIK_FN = PAGE.slice(topikAt, narasiAt)

// 0. Batch scene dikerjakan WORKER SERVER (bisa ditinggal seperti Affiliate
//    Automation), bukan loop browser yang mati saat tab ditutup.
test('batch scene: dibuat & dipantau dari server, bisa disambung setelah reload', () => {
  assert.ok(PAGE.includes("fetch('/api/animasi/batches'"), 'batch harus dibuat lewat /api/animasi/batches')
  assert.ok(PAGE.includes('pantauBatchServer'), 'progres batch harus dipoll dari server')
  assert.ok(PAGE.includes("localStorage.setItem('arkx-animasi.batchId'"), 'id batch harus disimpan untuk resume')
  assert.ok(PAGE.includes('arkx-animasi.batchId'), 'resume batch setelah reload harus ada')
  assert.ok(PAGE.includes('hentikanBatchServer'), 'tombol berhenti harus memanggil stop server')
  assert.ok(!PAGE.includes('runOmniBatchLoop'), 'loop browser lama harus sudah dihapus')
  assert.ok(!PAGE.includes('Generate berurutan per scene'), 'teks lama "tab harus terbuka" harus hilang')
})

test('worker animasi: watermark dibersihkan & submit renderer ditolak diulang 3x', () => {
  const worker = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  assert.match(worker, /cleanVideoWatermark\(videoBuf,/, 'hasil upstream harus dibersihkan sebelum disimpan')
  assert.match(worker, /const MAKS_SUBMIT = 3/, 'batas retry submit harus 3 percobaan')
  assert.match(worker, /submitBisaDiulang\(submit\)/, 'penolakan mesin render harus masuk jalur retry')
  assert.match(worker, /ambiguous === true.*return false|ambiguous.*tidak boleh diulang/s, 'submit ambigu tidak boleh diulang (refund jalurnya)')
  assert.ok(worker.includes('buatVoiceoverNexabot'), 'voice-over worker harus Natural TTS NexaBot')
  assert.ok(!worker.includes('mintaGeminiTts'), 'voice-over tidak boleh lagi API Gemini')
})

test('relay universeai: no-store (anti 304) + notif telegram sekali per task', () => {
  const relay = readFileSync(path.join(ROOT, 'server/routes/publicUniverseAi.ts'), 'utf8')
  assert.match(relay, /Cache-Control.*no-store/, 'header no-store relay tidak ada')
  assert.match(relay, /notifUniverseAiSelesai\(taskId\)/, 'notif selesai tidak dipanggil dari /status')
  assert.match(relay, /alertGenerateBerhasil/, 'notif telegram tidak memakai helper bersama')
  assert.match(relay, /generate_notified/, 'penanda notif sekali tidak ada')
})

test('route animasi: gerbang Pro server (bukan cuma ProRoute di UI)', () => {
  const routes = readFileSync(path.join(ROOT, 'server/routes/animasi.ts'), 'utf8')
  assert.match(routes, /function requireProAnimasi/, 'middleware Pro route animasi tidak ada')
  assert.match(routes, /plan === 'pro'/, 'cek plan Pro tidak ada')
  assert.match(routes, /MONTHLY_LICENSE/, 'cek lisensi bulanan tidak ada')
  assert.match(routes, /pro_required/, 'respons pro_required tidak ada')
  // Semua endpoint batch dipasang di belakang gerbang yang sama.
  for (const rute of ["router.post('/batches'", "router.get('/batches'", "router.get('/batches/:id'", "router.post('/batches/:id/stop'", "router.post('/batches/:id/retry-scene'"]) {
    const baris = routes.split('\n').find((l) => l.includes(rute)) || ''
    assert.ok(baris.includes('requireProAnimasi'), `${rute} belum di belakang gerbang Pro`)
  }
})

test('dracin: batch ke server + sheet digenerate langsung (bukan cuma prompt)', () => {
  assert.ok(DRACIN_PAGE.includes("fetch('/api/dracin/batches'"), 'batch Dracin harus dibuat ke server')
  assert.ok(!DRACIN_PAGE.includes('runDracinBatchLoop'), 'loop browser Dracin harus hilang')
  assert.ok(DRACIN_PAGE.includes('buatGambarSheetDracin'), 'generate sheet langsung harus ada')
  assert.ok(DRACIN_PAGE.includes('submitNexabot'), 'sheet harus memakai generate gambar Nxbot (jalur async submitNexabot mode img)')
  assert.ok(DRACIN_PAGE.includes('Pakai sebagai foto referensi'), 'sheet jadi referensi harus ada')
  const route = readFileSync(path.join(ROOT, 'server/routes/dracin.ts'), 'utf8')
  assert.match(route, /requireProDracin/, 'route Dracin harus gerbang Pro')
  assert.match(route, /mediaByScene/, 'media per scene harus didukung')
  const index = readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8')
  assert.ok(index.includes("app.use('/api/dracin', dracinRoutes)"), 'route dracin harus terpasang')
})

test('worker animasi server: potong per scene, refund, resume dari job tercatat', () => {
  const worker = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  assert.match(worker, /potongSaldoNexabotServer/, 'worker harus memotong wallet per scene')
  assert.match(worker, /autoRefundUsage\('nexabot_usage', 'nexabot_balance'/, 'refund worker harus idempoten')
  assert.match(worker, /submitNexabotOmniSession/, 'submit harus lewat sesi cookie pool seperti Affiliate')
  assert.match(worker, /upstream_job_id/, 'job upstream harus tercatat untuk resume setelah restart')
  assert.match(worker, /gabungVideoDariFile\(inputPaths, outPath/, 'penggabungan harus di ffmpeg server')
  assert.match(worker, /failsafe|export function startAnimasiWorker/, 'worker harus punya scheduler start')
  const routes = readFileSync(path.join(ROOT, 'server/routes/animasi.ts'), 'utf8')
  assert.match(routes, /retry-scene/, 'endpoint retry scene harus ada')
  // Scene berbayar berjob direkonsiliasi (job sama, tanpa charge dobel),
  // bukan terkunci 409; yang tetap terkunci hanya usage terpotong tanpa
  // job tercatat (rencanaRetryScene di worker, diuji dracinRekonsiliasi).
  assert.match(routes, /antrekanUlangSceneBatch/, 'retry harus lewat antre ulang atomik+rekonsiliasi worker')
  assert.match(worker, /rencanaRetryScene/, 'rencana retry (rekonsiliasi/submit-baru/terkunci) harus ada di worker')
  const index = readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8')
  assert.ok(index.includes("app.use('/api/animasi', animasiRoutes)"), 'route animasi harus terpasang')
  assert.ok(index.includes('startAnimasiWorker()'), 'worker animasi harus dinyalakan di boot')
})

// 1. Mode baru ada, default-nya tetap mode topik (mode lama tidak berubah).
test('mode narasi bebas: ada toggle mode, default tetap topik', () => {
  assert.ok(PAGE.includes("useState<'topik' | 'narasi'>('topik')"), 'default mode harus topik')
  assert.ok(PAGE.includes('Narasi Bebas'), 'label mode Narasi Bebas tidak ditemukan')
  assert.ok(PAGE.includes('Tema apa pun · tempel narasi'), 'penanda tema apa pun tidak ditemukan')
  assert.ok(PAGE.includes('aria-label="Mode pembuatan scene"'), 'radiogroup mode tidak ditemukan')
})

// 2. Textarea narasi: batas 2000 karakter + penghitung karakter.
test('mode narasi bebas: textarea narasi dibatasi 2000 karakter dengan penghitung', () => {
  assert.ok(PAGE.includes('const MAKS_NARASI_BEBAS = 2000'), 'batas 2000 karakter tidak ditemukan')
  assert.ok(PAGE.includes('maxLength={MAKS_NARASI_BEBAS}'), 'textarea tidak memakai batas karakter')
  assert.ok(PAGE.includes('{omniNarasi.length}/{MAKS_NARASI_BEBAS} karakter'), 'penghitung karakter tidak ditemukan')
  assert.ok(PAGE.includes('id="omni-narasi"'), 'textarea narasi tidak ditemukan')
})

// 3. Narasi kosong ditolak dengan pesan yang jelas, sebelum memanggil AI.
test('mode narasi bebas: narasi kosong ditolak tanpa memanggil AI', () => {
  assert.ok(NARASI_FN.includes('if (!narasi || loadingScenes)'), 'guard narasi kosong tidak ditemukan')
  assert.ok(NARASI_FN.includes("setAppError('Tempel narasi dulu"), 'pesan penolakan narasi kosong tidak ditemukan')
  assert.ok(NARASI_FN.indexOf("setAppError('Tempel narasi dulu") < NARASI_FN.indexOf('callGeminiAPI'), 'validasi harus sebelum pemanggilan AI')
})

// 4. System instruction mode narasi GENERIK — bukan kesehatan.
test('mode narasi bebas: system instruction generik, bukan kesehatan', () => {
  assert.ok(NARASI_FN.includes('penulis skrip video vertikal serba tema'), 'system instruction generik tidak ditemukan')
  assert.ok(NARASI_FN.includes('Deteksi tema narasi dan tulis di field tema'), 'deteksi tema tidak diminta ke AI')
  assert.ok(!NARASI_FN.includes('penulis skrip video kesehatan vertikal'), 'system instruction kesehatan bocor ke mode narasi')
  assert.ok(!NARASI_FN.includes('di dalam tubuh manusia'), 'aturan latar tubuh manusia bocor ke mode narasi')
})

// 5. Anti-overclaim medis HANYA bila temanya kesehatan.
test('mode narasi bebas: aturan medis hanya berlaku bila tema kesehatan', () => {
  assert.ok(NARASI_FN.includes('HANYA berlaku bila tema yang terdeteksi adalah kesehatan'), 'kondisi anti-overclaim tidak ditemukan')
})

// 6. Struktur scene: Hook → langkah-langkah → Penutup, jumlah ikut pilihan.
test('mode narasi bebas: struktur Hook → langkah-langkah → Penutup, jumlah ikut pilihan', () => {
  assert.ok(NARASI_FN.includes('LANGKAH-LANGKAH isi narasi'), 'langkah-langkah proses tidak diminta')
  assert.ok(NARASI_FN.includes('PENUTUP singkat yang merangkum isi narasi'), 'penutup tidak diminta')
  assert.ok(NARASI_FN.includes('TEPAT ${omniSceneCount} scene'), 'jumlah scene harus mengikuti pilihan')
  assert.ok(NARASI_FN.includes("index === omniSceneCount - 1 ? 'Penutup' : 'Langkah'"), 'role scene terakhir harus Penutup')
})

// 7. Hasil masuk pipeline scene yang sama, tetapi prompt videonya tanpa
// suara bawaan model. Narator ditambahkan terpisah dengan voice tetap.
test('mode narasi bebas: hasil memakai pipeline scene yang sama', () => {
  assert.ok(NARASI_FN.includes('setOmniScenes(scenes.map'), 'hasil tidak masuk ke omniScenes')
  assert.ok(NARASI_FN.includes('validasiSceneNarasiBebas(scenes, omniSceneCount)'), 'hasil Gemini harus divalidasi jumlah + 15-33 kata')
  assert.ok(NARASI_FN.includes('susunPromptVideoNarasiBebas(vp)'), 'prompt Narasi Bebas harus tanpa suara bawaan model')
  assert.ok(!NARASI_FN.includes('susunPromptVideoOmni(vp, vo)'), 'prompt Narasi Bebas tidak boleh meminta suara dari model video')
  assert.ok(NARASI_FN.includes("setOmniScenesSource('narasi')"), 'sumber scene Narasi Bebas tidak ditandai')
  assert.ok(NARASI_FN.includes('setOmniTema('), 'tema terdeteksi tidak disimpan untuk ditampilkan')
  assert.ok(PAGE.includes('Tema terdeteksi:'), 'tema terdeteksi tidak ditampilkan di UI hasil')
})

// 8. Default jumlah scene 4 (permintaan James: sekitar tiga atau empat).
test('jumlah scene default 4', () => {
  assert.ok(PAGE.includes('const [omniSceneCount, setOmniSceneCount] = useState(4)'), 'default jumlah scene harus 4')
})

// 9. Gaya animasi: default mode lama tetap Pixar-style; gaya baru didukung.
test('gaya animasi: default tetap Microscopic 3D Pixar-style', () => {
  assert.ok(PAGE.includes("useState('Microscopic 3D Pixar-style')"), 'default gaya harus tetap Microscopic 3D Pixar-style')
  assert.ok(PAGE.includes('Gaya Animasi'), 'label pemilih Gaya Animasi tidak ditemukan')
})

test('gaya animasi: daftar berisi dongeng, promo, dokumenter, stop-motion, pixar', () => {
  for (const gaya of ['Dongeng 2D Storybook', 'Motion Graphics Promo', 'Dokumenter Sinematik', 'Stop-Motion Clay', 'Pixar 3D Cartoon']) {
    assert.ok(GAYA_LIB.includes(`value: '${gaya}'`), `gaya ${gaya} tidak ada di katalog`)
  }
})

// 10. Gaya yang dipilih dijamin masuk ke video_prompt tiap scene.
test('gaya animasi: gaya yang dipilih dijamin masuk ke video_prompt', () => {
  assert.ok(NARASI_FN.includes('Gaya animasi yang dipilih: ${globalPromptStyle}'), 'gaya tidak diteruskan ke prompt AI')
  assert.ok(NARASI_FN.includes('WAJIB menyebut gaya animasi'), 'AI tidak diwajibkan menyebut gaya di video_prompt')
  assert.ok(NARASI_FN.includes('pastikanGaya'), 'jaminan gaya di video_prompt tidak ditemukan')
  assert.ok(NARASI_FN.includes('`${globalPromptStyle} animation.'), 'fallback penambahan gaya tidak ditemukan')
  assert.ok(PAGE.includes('Gaya animasi: <strong'), 'gaya tidak ditampilkan di ringkasan hasil scene')
})

// 11. Mode topik TIDAK berubah: tetap kesehatan, tetap latar tubuh manusia.
test('mode topik: perilaku lama tidak berubah', () => {
  assert.ok(TOPIK_FN.includes('video kesehatan edukatif'), 'prompt mode topik berubah')
  assert.ok(TOPIK_FN.includes('Latar visual SELALU di dalam tubuh manusia'), 'aturan latar mode topik berubah')
  assert.ok(TOPIK_FN.includes('penulis skrip video kesehatan vertikal'), 'system instruction mode topik berubah')
})

// 12. Gaya Remotion Motion Graphics — aturan motion-design dari skill
// Remotion diterjemahkan menjadi arahan prompt untuk NexaBot, BUKAN render
// Remotion sungguhan (pipeline render server-side adalah pekerjaan terpisah
// dan tidak dibangun di sini).
test('gaya remotion: pilihan ada di daftar gaya', () => {
  assert.ok(GAYA_LIB.includes("value: 'Remotion Motion Graphics'"), 'gaya Remotion tidak ada di katalog')
})

test('gaya remotion: aturan motion-design masuk ke video_prompt saat dipilih', () => {
  // Konstanta arahan (didefinisikan tepat sebelum fungsi mode narasi) harus
  // memuat aturan inti dari skill Remotion.
  for (const aturan of ['springy eased entrances', 'stagger in one by one', 'kinetic typography', 'word-by-word caption reveal', 'Ken Burns', 'film grain', 'vignette', '30 frames per second']) {
    assert.ok(GAYA_LIB.includes(aturan), `aturan Remotion "${aturan}" tidak ditemukan di katalog gaya`)
  }
  // Arahan diteruskan ke prompt AI dan ditempel deterministik ke video_prompt.
  assert.ok(NARASI_FN.includes('arahanGayaAnimasi(globalPromptStyle)'), 'arahan gaya tidak diteruskan ke prompt AI')
  assert.ok(NARASI_FN.includes('tempelArahanGaya(pastikanGaya'), 'arahan gaya tidak ditempel deterministik ke video_prompt')
  assert.ok(GAYA_LIB.includes("includes('STRICT STYLE LOCK')"), 'penempelan deterministik tidak menghindari duplikasi')
})

test('gaya remotion: bukan render sungguhan — komentar batasan harus ada', () => {
  assert.ok(PAGE.includes('BUKAN render Remotion sungguhan'), 'batasan jujur soal Remotion tidak ditulis di kode')
  assert.ok(!PAGE.includes('remotion render'), 'kode tidak boleh berpura-pura me-render Remotion')
})

// 13. Tombol video di mode narasi tidak bisa dipakai sebelum scene dibuat.
test('mode narasi bebas: tombol video terkunci sebelum scene dibuat', () => {
  assert.ok(PAGE.includes("omniMode === 'narasi' ? true : !omniIdea.trim()"), 'tombol video tidak dikunci di mode narasi tanpa scene')
  assert.ok(PAGE.includes('Buat Narasi & Prompt dulu untuk membuat video'), 'label tombol video mode narasi tidak ditemukan')
  assert.ok(PAGE.includes("omniMode === 'topik' && omniScenes.length > 0"), 'tombol 1 video dari ide harusnya hanya di mode topik')
})

// 14. Gaya "Sinematik Realistis" (2026-12-05): tampilan film live-action
// sinematik — BUKAN dokumenter dan BUKAN animasi/render 3D. Harus dibedakan
// dengan jelas dari "Dokumenter Sinematik" (dokumenter faktual) dan dari
// "Realistic 3D" (render 3D realistis).
test('gaya sinematik realistis: ada di daftar pemilih gaya', () => {
  assert.ok(GAYA_LIB.includes("value: 'Sinematik Realistis'"), 'gaya Sinematik Realistis tidak ada di katalog')
  assert.ok(GAYA_LIB.includes('Sinematik Realistis · live-action film'), 'label gaya harus membedakannya sebagai live-action film')
  // Default tetap Pixar-style; gaya baru tidak menggantikan gaya lama.
  assert.ok(PAGE.includes("useState('Microscopic 3D Pixar-style')"), 'default gaya berubah')
  assert.ok(GAYA_LIB.includes("value: 'Dokumenter Sinematik'"), 'gaya Dokumenter Sinematik hilang')
  assert.ok(GAYA_LIB.includes("value: 'Realistic 3D'"), 'gaya Realistic 3D hilang')
})

test('gaya sinematik realistis: deskripsi membedakan dari dokumenter dan 3D', () => {
  // Konstanta arahan gaya harus memuat penanda film live-action sinematik…
  for (const penanda of ['Live-action cinematic film look', 'dramatic cinematic lighting', 'shallow depth of field', 'creamy bokeh', 'slow dolly', 'filmic color grade', 'film grain']) {
    assert.ok(GAYA_LIB.includes(penanda), `arahan Sinematik Realistis tidak menyebut "${penanda}"`)
  }
  // …dan menegaskan BUKAN animasi 3D dan BUKAN dokumenter.
  assert.ok(GAYA_LIB.includes('not 3D animation and not documentary'), 'arahan harus menegaskan bukan animasi 3D dan bukan dokumenter')
})

test('gaya sinematik realistis: arahan masuk ke prompt AI dan video_prompt saat dipilih', () => {
  assert.ok(NARASI_FN.includes('arahanGayaAnimasi(globalPromptStyle)'), 'arahan gaya tidak diteruskan ke prompt AI')
  assert.ok(NARASI_FN.includes('tempelArahanGaya(pastikanGaya'), 'arahan gaya tidak ditempel deterministik ke video_prompt')
  assert.ok(GAYA_LIB.includes("includes('STRICT STYLE LOCK')"), 'penempelan deterministik tidak menghindari duplikasi')
})

// 15. Suara narator Narasi Bebas harus tetap dan natural. Tipe suara tidak
// boleh diserahkan ke model video per scene karena identitasnya berubah.
test('mode narasi bebas: satu suara natural yang sama untuk semua scene', () => {
  assert.ok(PAGE.includes('id="omni-narasi-voice"'), 'pemilih suara narator tetap tidak ditemukan')
  assert.ok(PAGE.includes('Suara Narator Tetap'), 'label suara narator tetap tidak ditemukan')
  assert.ok(PAGE.includes('Satu suara Natural TTS bawaan NexaBot ini dipakai untuk semua scene'), 'penjelasan konsistensi suara tidak ditemukan')
  assert.ok(PAGE.includes("fetch('/api/animasi/voice-preview'"), 'preview suara harus endpoint Natural TTS NexaBot')
  assert.ok(!PAGE.includes("fetch('/api/tts'"), 'UI Animasi tidak boleh memanggil TTS Gemini')
  assert.ok(PAGE.includes('Natural TTS NexaBot'), 'label voice-over NexaBot tidak ditemukan')
  assert.ok(PAGE.includes("useFixedVoice: pakaiSuaraTetap"), 'batch harus menandai suara tetap ke worker server')
  const worker = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes('buatVoiceover(batch.user_id'), 'semua scene harus memakai voice yang dikunci saat batch')
  assert.ok(worker.includes('tempelSuaraVideo(videoBuf, wav'), 'audio bawaan video harus diganti voice-over tetap di server')
  assert.ok(PAGE.includes('omniBatchVoiceRef.current = voiceBatch'), 'voice batch tidak dikunci saat batch dimulai')
  assert.ok(PAGE.includes('susunPromptVideoNarasiBebas(scene.video_prompt, durasiScene)'), 'prompt batch Narasi Bebas harus tanpa suara bawaan model')
})

test('mode narasi bebas: TTS disiapkan sebelum saldo video dipotong', () => {
  // Di worker server: scene tanpa voiceover tetap gagal SEBELUM charge, dan
  // TTS dibuat sebelum tempelSuaraVideo — saldo scene hanya dipotong saat submit.
  const worker = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  const idxPotong = worker.indexOf("potongSaldoNexabotServer(batch.user_id")
  const idxTts = worker.indexOf('buatVoiceover(batch.user_id')
  assert.ok(idxPotong > 0 && idxTts > idxPotong, 'TTS worker harus sesudah potong hanya untuk scene yang menulis voiceover')
  assert.ok(worker.includes("if (input.mode !== 'dracin' && input.useFixedVoice && input.scenes[scene.idx]?.voiceover)"), 'TTS hanya jalan untuk mode suara tetap ber-voiceover (dan tidak untuk Dracin)')
})

test('mode narasi bebas: preview suara dan subtitle otomatis tersedia', () => {
  assert.ok(PAGE.includes('Dengar contoh suara'), 'tombol preview suara tidak ditemukan')
  assert.ok(PAGE.includes('dengarPreviewVoice'), 'handler preview suara tidak ditemukan')
  assert.ok(PAGE.includes('Subtitle otomatis'), 'toggle subtitle otomatis tidak ditemukan')
  assert.ok(PAGE.includes('subtitle: pakaiSuaraTetap && omniSubtitle'), 'subtitle tidak diteruskan ke batch server')
  assert.ok(readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8').includes('buatAss('), 'subtitle harus dibakar di ffmpeg server')
})

test('mode narasi bebas: foto karakter konsisten memakai i2v ingredient', () => {
  assert.ok(PAGE.includes('Foto Karakter Konsisten'), 'upload foto karakter tidak ditemukan')
  assert.ok(PAGE.includes('pastikanKarakterKonsisten(promptDasar)'), 'instruksi konsistensi karakter tidak ditempel ke prompt')
  const worker = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes("adaMediaKarakter ? 'i2v' : 't2v'") && worker.includes("adaMediaKarakter ? 'sfv' : 't2v'"), 'scene berkarakter i2v (Flash) / sfv (Omni Lama)')
  assert.ok(worker.includes('...(adaMediaKarakter ? { media: mediaKarakter } : {})'), 'foto karakter harus dikirim sebagai media')
  assert.ok(worker.includes("potongSaldoNexabotServer(batch.user_id, adaMediaKarakter ? 'i2v' : 't2v'"), 'potongan saldo server harus mengikuti mode i2v')
})

test('mode narasi bebas: musik latar dan caption hashtag tersedia', () => {
  assert.ok(PAGE.includes('Musik Latar (opsional)'), 'upload musik latar tidak ditemukan')
  assert.ok(PAGE.includes('musicUrl,'), 'musik harus diunggah & diteruskan ke batch server')
  const workerMusik = readFileSync(path.join(ROOT, 'server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(workerMusik.includes('gabungkanSceneDanSimpan') && workerMusik.includes('musicPath'), 'musik harus dipasang sekali di gabungan')
  assert.ok(workerMusik.includes('musicDiGabungan'), 'flag musik gabungan harus ada')
  assert.ok(PAGE.includes('Caption + Hashtag siap posting'), 'panel caption tidak ditemukan')
  assert.ok(PAGE.includes('buatCaptionHashtag'), 'handler caption tidak ditemukan')
  assert.ok(PAGE.includes('Salin caption'), 'tombol salin caption tidak ditemukan')
})


// 16. Gaya tren + arahan tegas untuk semua gaya (2027-01-01).
test('gaya animasi: gaya tren baru ada dan semua gaya punya arahan tegas', () => {
  for (const gaya of ['Chibi 3D Low-Poly', 'Voxel 3D', 'Papercraft Berlapis', 'Stickman Viral', 'Neon Cyberpunk', 'Retro VHS 90an', 'Anime Sinematik', 'Kawaii Pastel 3D', 'Diorama Miniatur', 'Wool Felt Craft']) {
    assert.ok(GAYA_LIB.includes(`value: '${gaya}'`), `gaya tren ${gaya} tidak ada di katalog`)
  }
  const jumlah = (GAYA_LIB.match(/value: '/g) || []).length
  assert.ok(jumlah >= 30, `katalog gaya harus >=30, dapat ${jumlah}`)
  assert.ok(GAYA_LIB.includes('STRICT STYLE LOCK'), 'arahan gaya harus mengunci gaya')
  assert.ok(PAGE.includes('GAYA_ANIMASI.map'), 'pemilih gaya harus membaca katalog bersama')
  assert.ok(TOPIK_FN.includes('arahanGayaAnimasi(globalPromptStyle)'), 'mode Dari Topik harus ikut arahan gaya tegas')
})
