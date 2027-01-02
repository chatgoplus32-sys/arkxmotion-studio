// Seal mesin Dracin versi Indonesia + sheet GPT Image persisten + retry safety.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  DRACIN_DURASI_SCENE,
  DRACIN_JUMLAH_SCENE,
  DRACIN_JUMLAH_FRAME,
  DRACIN_MAKS_NARASI,
  DRACIN_MAKS_KATA_PER_BARIS_DIALOG,
  jadwalFrameSinkronDialogDracin,
  hitungKataDracin,
  DRACIN_TROPE_KATALOG,
  promptTokohDracin,
  susunPromptVideoDracinBaru,
  validasiRencanaDracin,
  validasiSceneDracin,
  normalisasiSceneDracin,
  bangunSceneDracin,
  normalisasiCastDracin,
  normalisasiIdTokohDracin,
  promptIdeCeritaDracin,
  promptJudulOtomatisDracin,
  promptRencanaDracin,
  promptSceneDracin,
  promptSheetKarakterDracin,
  parseReferensiWajahDracin,
  pesanErrorSheetDracin,
  parseSheetTersimpanDracin,
  gabungSheetTersimpanDracin,
  urlSheetPersistenDracin,
  mediaSheetPerSceneDracin,
  sidikTokohDracin,
  sidikSemuaTokohDracin,
  saringSheetSesuaiTokohDracin,
  teksPunyaKataDracin,
  potongKataDracin,
  aksiNgobrolSajaDracin,
  pesanTokenKedaluwarsaDracin,
  DRACIN_MODEL_SHEET,
  type DracinTokoh,
  type DracinLokasi,
  type DracinScene,
  type DracinRencana,
} from '../src/lib/dracinBaru.js'
import {
  amankanPromptAwalDracin,
  catatanRetrySafetyDracin,
  ditolakSafetyFilterDracin,
  lembutkanPromptSafetyDracin,
  bolehRetrySceneDracin,
  batchMasihMemprosesDracin,
  MAKS_RETRY_SAFETY_DRACIN,
  PESAN_SAFETY_FINAL_DRACIN,
} from '../shared/dracinSafety.js'

/**
 * Dracin baru (rebuild dari nol, struktur BBU): lokasi dikunci, garis
 * waktu beats 0→15, dialog ber-timestamp, satu pembicara dalam satu
 * waktu, lip sync otomatis dari model video. Tanpa TTS terpisah, tanpa
 * pemisahan suara per tokoh.
 */

const TOKOH: DracinTokoh[] = [
  {
    id: 'c1', nama: 'Sari', peran: 'Pewaris konglomerat', umur: 24,
    sifat: ['tegas', 'penyayang'],
    penampilanEn: 'A 24-year-old Indonesian woman with an oval face, large dark eyes, straight black shoulder-length hair, warm brown skin and a slim build.',
    outfitEn: 'A beige wool coat over a white blouse, dark trousers and low heels.',
  },
  {
    id: 'c2', nama: 'Rizky', peran: 'CEO dingin', umur: 28,
    sifat: ['dingin', 'protektif'],
    penampilanEn: 'A 28-year-old Indonesian man with a square jaw, sharp eyes, short black hair, tall and broad-shouldered.',
    outfitEn: 'A dark navy tailored suit, white shirt, no tie, black leather shoes.',
  },
  {
    id: 'c3', nama: 'Nadia', peran: 'Sahabat Sari', umur: 23,
    sifat: ['ceria', 'setia'],
    penampilanEn: 'A 23-year-old Indonesian woman with a round face, bright eyes, long wavy black hair and a warm smile.',
    outfitEn: 'A red knitted sweater, blue jeans and white sneakers.',
  },
]

const LOKASI: DracinLokasi = {
  id: 'L1',
  nama: 'Kafe Senja Jakarta',
  descriptionEn: 'A small cozy cafe in Jakarta with warm wooden tables, a glass window facing the street, soft evening light through the glass, and a counter with jars of coffee beans at the back.',
}

const SCENE: DracinScene = {
  no: 1,
  locationId: 'L1',
  cast: ['c1', 'c2'],
  beat: 'Sari menatap Rizky di kafe.',
  purpose: 'hook penghinaan',
  emosi: 'malu berubah marah',
  aksi: 'menampar meja dan membuka surat warisan',
  turn: 'surat membuktikan Sari pewaris',
  narasi: [{ start: 10.5, end: 13, text: 'Tiga tahun ia dihina di rumah itu.' }],
  shotEn: 'Medium two-shot, eye level, slow push-in.',
  blockingEn: '{c1} sits screen-left facing {c2}, who stands screen-right and looks at {c1}.',
  beats: [
    { start: 0, end: 2.5, en: 'Wide shot: {c1} looks up from her coffee cup and meets {c2} eyes, both visible.' },
    { start: 2.5, end: 5, en: 'Medium close-up: {c1} grips the cup, staring at {c2} in disbelief.' },
    { start: 5, end: 7.5, en: 'Close-up reaction: {c2} takes a step closer, jaw tight, looking down at {c1}.' },
    { start: 7.5, end: 10, en: 'Insert shot: {c2} hand places a folded blank letter on the table beside {c1} trembling fingers.' },
    { start: 10, end: 12.5, en: 'Over-the-shoulder two-shot: {c1} opens the folded letter while {c2} watches from the opposite side.' },
    { start: 12.5, end: 15, en: 'Extreme close-up: {c1} eyes widen in shock, held still.' },
  ],
  lines: [
    { who: 'c1', start: 0, end: 3, text: 'Kamu lagi di mana selama ini?', deliveryEn: 'quiet and trembling' },
    { who: 'c2', start: 3.4, end: 6.9, text: 'Aku di sini, menunggu kamu pulang.', deliveryEn: 'calm and firm' },
  ],
  endStateEn: '{c1} holds the letter with both hands, tears in her eyes, looking at {c2}.',
}

const RENCANA: DracinRencana = {
  premisTrope: 'Istri dihina ternyata pewaris perusahaan keluarga.',
  lukaTokoh: 'Sari bertahun-tahun dianggap tidak pantas di keluarga Rizky.',
  rahasia: 'Sari pewaris sebenarnya; Rizky tahu, Sari belum tahu.',
  lapisanRahasia: 'Scene 1 penonton lihat nama di amplop; scene 3 Sari tahu ia pewaris; scene 5 alasan Rizky terbuka; siapa menunggu di dewan belum terbuka.',
  musuhDekat: 'Rizky, suaminya sendiri, menyimpan surat keluarga Sari.',
  acaraTenggat: 'Rapat dewan malam ini menentukan pewaris perusahaan.',
  janjiCerita: 'Sari yang dihina akan mengambil kembali hak dan statusnya.',
  penghinaan: 'Rizky meremehkan Sari di depan keluarga soal surat warisan.',
  taruhan: 'Status, perusahaan keluarga, dan pernikahan mereka.',
  cliffhangerAkhir: 'Dewan menuntut Sari datang malam ini — siapa yang menunggu di sana?',
  logline: 'Pewaris yang disembunyikan bertemu CEO yang menyimpan surat keluarga.',
  pertanyaanInti: 'Siapa pewaris sebenarnya dan kenapa surat itu disembunyikan?',
  kebenaranTersembunyi: 'Sari pewaris sebenarnya; Rizky tahu, Sari belum tahu.',
  janjiHook: 'Isi surat keluarga akan mengubah status Sari.',
  setupPayoff: 'Surat keluarga ditanam scene 1, jadi bukti pengakuan scene 5.',
  payoff: 'Sari mengambil alih perusahaan dan memilih tetap bersama Rizky.',
  locations: [LOKASI],
  scenes: [
    { no: 1, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Sari menatap Rizky di kafe, surat keluarga di meja.', purpose: 'hook penghinaan', emosi: 'malu dan marah', aksi: 'menampar meja dan menunjukkan surat', turn: 'surat keluarga muncul', masuk: 'Sari menuntut jawaban soal keluarganya.', perkenalan: 'Sari istri Rizky di kafe Jakarta; taruhannya status dan perusahaan keluarga.', petunjukRahasia: 'Penonton melihat nama Sari di amplop surat keluarga, Rizky belum sadar Sari melihatnya.', infoBaru: 'Rizky menyimpan surat keluarga Sari.', pemicuVisual: 'Amplop surat keluarga di meja, nama Sari terlihat penonton.', perubahan: 'Penonton tahu ada rahasia surat; Sari curiga.', keluar: 'Sari memegang surat, belum berani membuka.' },
    { no: 2, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Rizky melarang Sari membuka surat itu sekarang.', purpose: 'tekanan naik', emosi: 'terpojok', aksi: 'menahan tangan Sari', turn: 'harga membuka surat naik', masuk: 'Sari memegang surat, belum berani membuka.', infoBaru: 'Membuka surat sekarang membahayakan Sari.', pemicuVisual: 'Tangan Sari menyentuh amplop surat, Rizky menahannya.', perubahan: 'Sari tahu membuka surat berisiko; kepercayaan retak.', keluar: 'Sari membuka surat karena merasa dibohongi.' },
    { no: 3, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Isi surat membalik makna: nama Sari adalah pewaris.', purpose: 'turn bukti', emosi: 'kaget', aksi: 'membuka surat di depan Rizky', turn: 'nama Sari pewaris', masuk: 'Sari membuka surat karena merasa dibohongi.', infoBaru: 'Nama Sari tercatat sebagai pewaris.', pemicuVisual: 'Amplop surat dibuka, nama pewaris terlihat.', perubahan: 'Sari tahu ia pewaris; statusnya berbalik.', keluar: 'Sari menuduh Rizky merebut haknya.' },
    { no: 4, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Konfrontasi: Sari menuntut Rizky pergi.', purpose: 'power flip', emosi: 'marah berbalik berani', aksi: 'berdiri dan menunjuk pintu', turn: 'Sari berbalik menguasai ruangan', masuk: 'Sari menuduh Rizky merebut haknya.', infoBaru: 'Rizky menolak pergi tanpa menjelaskan alasannya.', pemicuVisual: 'Sari berdiri menunjuk pintu sambil memegang surat.', perubahan: 'Rizky kehilangan kuasa; Sari memegang kendali.', keluar: 'Sari memberi pilihan: jujur sekarang atau selesai.' },
    { no: 5, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Rizky mengaku menyembunyikan kebenaran demi melindungi Sari.', purpose: 'konfrontasi puncak', emosi: 'haru dan marah', aksi: 'menunjukkan rekaman di ponsel', turn: 'identitas nyaris terbongkar penuh', masuk: 'Sari memberi pilihan: jujur sekarang atau selesai.', infoBaru: 'Rizky menyembunyikan surat atas pesan ibu Sari.', pemicuVisual: 'Ponsel Rizky memutar rekaman suara ibu Sari.', perubahan: 'Sari tahu Rizky melindunginya; hubungan berubah.', keluar: 'Sari memutuskan mengambil haknya.' },
    { no: 6, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Sari menyatakan mengambil alih perusahaan, lalu telepon dewan masuk.', purpose: 'cliffhanger part 2', emosi: 'tegang', aksi: 'menggenggam surat dan pergi', turn: 'dewan menuntut datang malam ini', masuk: 'Sari memutuskan mengambil haknya.', infoBaru: 'Dewan perusahaan menuntut Sari datang malam ini.', pemicuVisual: 'Ponsel Sari berdering, nama dewan perusahaan muncul.', perubahan: 'Dewan tahu Sari pewaris; Sari belum tahu siapa menunggu.', keluar: 'Sari menggenggam surat dan menatap Rizky.' },
  ],
}

test('konstanta dracin baru: 6 scene × 15 detik', () => {
  assert.equal(DRACIN_DURASI_SCENE, 15)
  assert.equal(DRACIN_JUMLAH_SCENE, 6)
})

test('prompt video: deskripsi lokasi disalin verbatim (lokasi terkunci)', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes(LOKASI.descriptionEn), 'deskripsi lokasi harus disalin kata per kata')
  assert.ok(prompt.includes('LOCATION (locked'), 'lokasi harus ditandai terkunci')
  assert.ok(prompt.includes('exactly 6 clean storyboard frames in 15 seconds'), 'master: 6 frame storyboard bersih 15 detik')
  assert.ok(!prompt.includes('ONE continuous 15-second shot'), 'one continuous shot lama harus hilang (hanya disebut sebagai larangan)')
  assert.ok(prompt.includes('aspect ratio 9:16'), 'rasio harus masuk prompt')
})

test('prompt video: dialog ber-timestamp + aturan pembicara, tanpa video bisu', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('0–'), 'suara pertama mulai detik 0')
  assert.ok(/Sari speaks/.test(prompt), 'baris dialog harus ber-timestamp')
  assert.ok(prompt.includes('Kamu lagi di mana selama ini?'), 'teks dialog harus masuk prompt')
  assert.ok(prompt.includes('SPEAKER RULE'), 'aturan pembicara harus ada')
  assert.ok(prompt.includes("only that speaker's lips move"), 'hanya pembicara yang bibirnya bergerak')
  assert.ok(prompt.includes('keeps the mouth closed'), 'pendengar mulutnya tertutup')
  assert.ok(!/no spoken dialogue/i.test(prompt), 'prompt Dracin tidak boleh memerintahkan video bisu')
  assert.ok(!/no narration/i.test(prompt), 'prompt Dracin tidak boleh melarang bicara')
})

test('prompt video: hanya tokoh cast adegan itu yang disebut', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('Sari'), 'tokoh cast harus disebut')
  assert.ok(prompt.includes('Rizky'), 'tokoh cast harus disebut')
  assert.ok(!prompt.includes('Nadia'), 'tokoh di luar cast tidak boleh muncul')
  assert.ok(!prompt.includes('{c3}'), 'placeholder tokoh luar cast tidak boleh muncul')
  assert.ok(prompt.includes('ON SCREEN: only Sari and Rizky'), 'hanya cast yang tampil di layar')
})

test('prompt video: negative prompt + musik dramatis lembut boleh, subtitle dilarang', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('NEGATIVE PROMPT'), 'negative prompt harus ada')
  assert.ok(prompt.includes('soft dramatic Indonesian short-drama background score'), 'musik dramatis lembut harus boleh')
  assert.ok(!prompt.includes('ABSOLUTELY NO MUSIC'), 'larangan musik total lama harus dicabut')
  assert.ok(prompt.includes('subtitles'), 'subtitle tetap dilarang di negative prompt')
  assert.ok(prompt.includes('NARRATOR VOICEOVER'), 'narasi voice over harus masuk prompt')
  assert.ok(prompt.includes('Tiga tahun ia dihina'), 'teks narasi harus masuk prompt')
})

test('prompt video idempoten: input sama selalu hasil sama', () => {
  const a = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  const b = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.equal(a, b)
})

test('validasi scene: scene contoh lolos semua aturan', () => {
  assert.deepEqual(validasiSceneDracin(SCENE), [])
})

test('validasi scene: beats tidak kontigu ditolak', () => {
  const rusak: DracinScene = {
    ...SCENE,
    beats: [
      { start: 0, end: 2, en: 'Frame satu.' },
      { start: 4, end: 6, en: 'Frame dua dengan jeda.' },
      { start: 6, end: 8, en: 'Frame tiga.' },
      { start: 8, end: 10, en: 'Frame empat.' },
      { start: 10, end: 12, en: 'Frame lima.' },
      { start: 12, end: 15, en: 'Frame enam.' },
    ],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /beat 2 harus mulai di 2/.test(m)), `gap beats harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi scene: dialog tumpang tindih ditolak', () => {
  const rusak: DracinScene = {
    ...SCENE,
    lines: [
      { who: 'c1', start: 1, end: 5, text: 'Kamu lagi di mana?', deliveryEn: '' },
      { who: 'c2', start: 5.1, end: 8, text: 'Aku di sini.', deliveryEn: '' },
    ],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /tumpang tindih/.test(m)), `dialog berdekatan harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi scene: pembicara di luar cast ditolak', () => {
  const rusak: DracinScene = {
    ...SCENE,
    lines: [{ who: 'c3', start: 1, end: 4, text: 'Aku Nadia.', deliveryEn: '' }],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /bukan anggota cast/.test(m)), `pembicara luar cast harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi scene: dialog terlalu panjang untuk jendelanya ditolak', () => {
  const rusak: DracinScene = {
    ...SCENE,
    lines: [{ who: 'c1', start: 1, end: 2, text: 'Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh kata.', deliveryEn: '' }],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /butuh sekitar/.test(m)), `dialog kepanjangan harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi scene: baris berakhir setelah 14,5 detik ditolak', () => {
  const rusak: DracinScene = {
    ...SCENE,
    lines: [{ who: 'c1', start: 13, end: 14.8, text: 'Tunggu dulu.', deliveryEn: '' }],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /14.5/.test(m)), `baris melewati 14,5 detik harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('normalisasi scene: beat pertama dijepit ke 0, beat terakhir ke 15, tepat 6 frame', () => {
  const hasil = normalisasiSceneDracin({
    ...SCENE,
    beats: [
      { start: 0.2, end: 5, en: 'Aksi pertama.' },
      { start: 5, end: 14.7, en: 'Aksi kedua.' },
    ],
  })
  assert.equal(hasil.beats.length, 6, '2 beats dibelah deterministik jadi 6 frame')
  assert.equal(hasil.beats[0].start, 0)
  assert.equal(hasil.beats[hasil.beats.length - 1].end, 15)
  assert.equal(Math.min(...hasil.lines.map((l) => l.start), ...(hasil.narasi || []).map((n) => n.start)), 0, 'suara pertama mulai detik 0')
})

test('validasi rencana: rencana contoh lolos', () => {
  assert.deepEqual(validasiRencanaDracin(RENCANA, TOKOH.slice(0, 2)), [])
})

test('validasi rencana: jumlah scene bukan 6 ditolak', () => {
  const masalah = validasiRencanaDracin({ ...RENCANA, scenes: RENCANA.scenes.slice(0, 4) }, TOKOH.slice(0, 2))
  assert.ok(masalah.some((m) => /tepat 6/.test(m)), `rencana 4 scene harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi rencana: tokoh tidak dipakai di scene mana pun ditolak', () => {
  const masalah = validasiRencanaDracin(RENCANA, TOKOH)
  assert.ok(masalah.some((m) => /Nadia.*tidak dipakai/.test(m)), `tokoh tak terpakai harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi rencana: lokasi scene tidak ada ditolak', () => {
  const rusak: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s) => (s.no === 2 ? { ...s, locationId: 'L9' } : s)),
  }
  const masalah = validasiRencanaDracin(rusak, TOKOH.slice(0, 2))
  assert.ok(masalah.some((m) => /location_id tidak ada/.test(m)), `lokasi tak dikenal harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('validasi rencana: nomor scene duplikat dan id lokasi duplikat ditolak', () => {
  const nomorDuplikat: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s, i) => (i === 1 ? { ...s, no: 1 } : s)),
  }
  const m1 = validasiRencanaDracin(nomorDuplikat, TOKOH.slice(0, 2))
  assert.ok(m1.some((m) => /nomor scene harus tepat 1 sampai 6/.test(m)), `nomor duplikat harus ditolak, dapat: ${m1.join('; ')}`)

  const lokasiDuplikat: DracinRencana = {
    ...RENCANA,
    locations: [LOKASI, { ...LOKASI, nama: 'Kafe Lain' }],
  }
  const m2 = validasiRencanaDracin(lokasiDuplikat, TOKOH.slice(0, 2))
  assert.ok(m2.some((m) => /id lokasi harus unik/.test(m)), `id lokasi duplikat harus ditolak, dapat: ${m2.join('; ')}`)

  const castDuplikat: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s, i) => (i === 0 ? { ...s, cast: ['c1', 'c1'] } : s)),
  }
  const m3 = validasiRencanaDracin(castDuplikat, TOKOH.slice(0, 2))
  assert.ok(m3.some((m) => /cast tidak boleh duplikat/.test(m)), `cast duplikat harus ditolak, dapat: ${m3.join('; ')}`)
})

test('bangun scene dari jawaban Gemini: data lengkap jadi scene, data kosong tetap tidak valid', () => {
  const jadi = bangunSceneDracin(
    {
      no: 1,
      shot_en: 'Medium two-shot, eye level, slow push-in.',
      blocking_en: '{c1} sits screen-left facing {c2}.',
      beats: [
        { start: 0, end: 5, en: '{c1} looks up.' },
        { start: 5, end: 15, en: '{c2} places a letter on the table.' },
      ],
      lines: [{ who: 'c1', start: 1, end: 4, text: 'Kamu lagi di mana?', delivery_en: 'quiet' }],
      emosi: 'kaget', aksi: 'membuka surat', turn: 'pewaris terbongkar', narasi: [{ start: 10.5, end: 13, text: 'Malam ini semua berubah.' }],
      end_state_en: '{c1} holds the letter.',
    },
    RENCANA.scenes[0],
  )
  assert.ok(jadi, 'scene lengkap harus dibangun')
  assert.equal(jadi?.no, 1)
  assert.equal(jadi?.locationId, 'L1')
  assert.deepEqual(jadi?.cast, ['c1', 'c2'])
  assert.equal(bangunSceneDracin(null, RENCANA.scenes[0]), null)
  // Scene kosong kini dilengkapi dari rencana (shot/beats/end_state) tapi
  // tetap TIDAK valid tanpa dialog+narasi — repair Gemini yang mengisinya.
  const kosong = bangunSceneDracin({ no: 1 }, RENCANA.scenes[0])
  assert.ok(kosong && validasiSceneDracin(kosong).length > 0)
})

test('normalisasi cast: nama tokoh dari Gemini dipetakan ke id', () => {
  assert.equal(normalisasiIdTokohDracin('Sari', TOKOH), 'c1')
  assert.equal(normalisasiIdTokohDracin('sari', TOKOH), 'c1')
  assert.equal(normalisasiIdTokohDracin('Rizky', TOKOH), 'c2')
  assert.equal(normalisasiIdTokohDracin('c3', TOKOH), 'c3')
  assert.equal(normalisasiIdTokohDracin('Orang Asing', TOKOH), 'Orang Asing')
  assert.deepEqual(normalisasiCastDracin(['Sari', 'c2', 'Sari', 'Rizky'], TOKOH), ['c1', 'c2'])
  assert.deepEqual(normalisasiCastDracin('c1,c2', TOKOH), ['c1', 'c2'])
  assert.deepEqual(normalisasiCastDracin(null, TOKOH), [])
})

test('bangun scene menormalisasi pembicara bernama menjadi id', () => {
  const scene = bangunSceneDracin(
    {
      no: 1,
      shot_en: 'Medium two-shot.',
      blocking_en: '{c1} sits left facing {c2}.',
      beats: [
        { start: 0, end: 8, en: '{c1} looks up.' },
        { start: 8, end: 15, en: '{c2} steps closer.' },
      ],
      lines: [{ who: 'Sari', start: 1, end: 4, text: 'Kamu di mana?', delivery_en: 'quiet' }, { who: 'c2', start: 5, end: 8, text: 'Aku di sini, menunggumu.', delivery_en: 'calm' }],
      emosi: 'kaget', aksi: 'membuka surat', turn: 'pewaris terbongkar', narasi: [{ start: 10.5, end: 13, text: 'Malam ini semua berubah.' }],
      end_state_en: '{c1} holds the letter.',
    },
    RENCANA.scenes[0],
    TOKOH,
  )
  assert.ok(scene)
  assert.equal(scene?.lines[0]?.who, 'c1')
  assert.deepEqual(validasiSceneDracin(scene!), [])
})

test('prompt ide cerita: kata kunci menjadi 10 judul teratas versi Indonesia', () => {
  const umum = promptIdeCeritaDracin()
  assert.ok(!umum.includes('KATA KUNCI / CONTOH'), 'prompt umum tidak boleh membawa kata kunci')
  assert.ok(umum.includes('10 PILIHAN JUDUL TERATAS'), 'harus meminta 10 judul teratas')
  assert.ok(umum.includes('janji_emosi'), 'judul harus membawa janji emosi')
  assert.ok(umum.includes('tokoh & latar Indonesia') || umum.includes('Tokoh orang Indonesia'), 'konsep Indonesia harus ditegaskan')
  const seeded = promptIdeCeritaDracin({ kataKunci: 'istri dihina mertua ternyata pewaris' })
  assert.ok(seeded.includes('KATA KUNCI'))
  assert.ok(seeded.includes('istri dihina mertua ternyata pewaris'))
  assert.ok(seeded.includes('tepat 10 item'))
})

test('prompt judul otomatis: satu judul dari Gemini, benih konsep penonton dihormati', () => {
  const umum = promptJudulOtomatisDracin()
  assert.ok(umum.includes('SATU judul'), 'prompt umum harus meminta tepat satu judul')
  assert.ok(umum.includes('ala drama Cina TikTok'), 'judul otomatis harus ala dracin')
  assert.ok(!umum.includes('title_zh'), 'judul Cina tidak boleh diminta lagi')
  assert.ok(umum.includes('"synopsis"'), 'prompt judul harus meminta synopsis pengisi konsep')
  const seeded = promptJudulOtomatisDracin({ kataKunci: 'CEO kontrak dingin' })
  assert.ok(seeded.includes('CEO kontrak dingin'), 'kata kunci harus masuk prompt')
  assert.ok(seeded.includes('jangan ganti tema'), 'judul harus lahir dari kata kunci')
})

test('prompt tulis scene ke Gemini: dialog langsung + narasi voice over + aksi fisik', () => {
  const prompt = promptSceneDracin(
    { judul: 'Istri yang Kuhina Ternyata Pewaris', trope: 'istri dihina, pewaris tersembunyi', genre: 'Balas dendam modern', settingEn: 'modern Jakarta office', sinopsis: 'Pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
    RENCANA,
    [1],
    '',
  )
  assert.ok(prompt.includes('Dialog percakapan LANGSUNG'), 'dialog harus percakapan langsung')
  assert.ok(prompt.includes('narasi voice over'), 'narasi VO harus diminta')
  assert.ok(prompt.includes('AKSI FISIK wajib'), 'aksi fisik harus wajib')
  assert.ok(prompt.includes('Tepat 15 detik'), 'durasi 15 detik harus ditegaskan')
  assert.ok(prompt.includes('3 detik pertama adalah hook'), 'scene harus membuka dengan hook 3 detik')
  assert.ok(prompt.includes('cliffhanger'), 'scene harus menutup dengan cliffhanger')
  assert.ok(prompt.includes('close-up'), 'shot harus dekat ke wajah ala drama vertikal')
  assert.ok(prompt.includes('Bahasa Indonesia sehari-hari'), 'dialog/lip sync tetap Bahasa Indonesia sehari-hari')
})

test('prompt rencana: arc hook penghinaan → turn → power flip → cliffhanger part 2', () => {
  const prompt = promptRencanaDracin(
    { judul: 'Istri yang Kuhina Ternyata Pewaris', trope: 'istri dihina, pewaris tersembunyi', genre: 'Balas dendam modern', settingEn: 'modern Jakarta office', sinopsis: 'Hook: pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
  )
  assert.ok(prompt.includes('Scene 1 = hook penghinaan'), 'scene 1 hook penghinaan')
  assert.ok(prompt.includes('Scene 3 = turn bukti'), 'scene 3 turn bukti')
  assert.ok(prompt.includes('Scene 4 = power flip'), 'scene 4 power flip')
  assert.ok(prompt.includes('Scene 6 = cliffhanger part 2'), 'scene 6 cliffhanger part 2')
  assert.ok(prompt.includes('premis_trope') && prompt.includes('penghinaan') && prompt.includes('taruhan'), 'bible trope/penghinaan/taruhan harus diminta')
  assert.ok(prompt.includes('Bahasa Indonesia'), 'alur tetap direncanakan untuk dialog Bahasa Indonesia')
})

test('prompt video final: pacing short-drama TikTok di STYLE', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('Indonesian vertical short drama'), 'prompt final drama pendek Indonesia')
  assert.ok(prompt.includes('dramatic hook in the first 3 seconds'), 'prompt final harus membuka hook 3 detik')
  assert.ok(prompt.includes('Bahasa Indonesia'), 'prompt final tetap mengunci dialog Bahasa Indonesia')
})

test('file dracinBaru: tidak ada pemisahan suara per tokoh', () => {
  const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const sumber = readFileSync(path.join(ROOT, 'src/lib/dracinBaru.ts'), 'utf8')
  assert.ok(!/gender/i.test(sumber), 'dracinBaru.ts tidak boleh memuat logika pemisahan suara per tokoh')
  assert.ok(!/dracinTts/i.test(sumber), 'dracinBaru.ts tidak boleh menghidupkan lagi dracinTts')
  assert.ok(!/posbot/i.test(sumber), 'dracinBaru.ts tidak boleh memakai PosBot')
})

test('validasi scene: dialog beraksara Cina ditolak (wajib Bahasa Indonesia)', () => {
  const rusak: DracinScene = {
    ...SCENE,
    lines: [{ who: 'c1', start: 1, end: 4, text: '你在这里吗？', deliveryEn: '' }],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /aksara Cina/.test(m)), `dialog Mandarin harus ditolak, dapat: ${masalah.join('; ')}`)
})

test('prompt video mengunci bahasa Indonesia dan tokoh Indonesia', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('SPOKEN LANGUAGE LOCK'), 'harus ada kunci bahasa')
  assert.match(prompt, /All characters are Indonesian/i)
  assert.match(prompt, /Mandarin or Chinese speech/i, 'negative prompt harus melarang dialog Cina')
})

test('alur cerita: rencana tanpa bible / rantai masuk-keluar ditolak', () => {
  const tanpaBible = validasiRencanaDracin({ ...RENCANA, kebenaranTersembunyi: '', setupPayoff: '' }, TOKOH.slice(0, 2))
  assert.ok(tanpaBible.some((m) => /kebenaran_tersembunyi kosong/.test(m)), `bible kosong harus ditolak: ${tanpaBible.join('; ')}`)
  const tanpaRantai: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 3 ? { ...sc, masuk: '', infoBaru: '' } : sc) }
  const m = validasiRencanaDracin(tanpaRantai, TOKOH.slice(0, 2))
  assert.ok(m.some((x) => /scene 3: masuk kosong/.test(x)), `rantai putus harus ditolak: ${m.join('; ')}`)
})

test('alur cerita: purpose di luar urutan busur dan cast tunggal ditolak', () => {
  const acak: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 3 ? { ...sc, purpose: 'romansa' } : sc) }
  assert.ok(validasiRencanaDracin(acak, TOKOH.slice(0, 2)).some((m) => /purpose harus "turn bukti"/.test(m)))
  const tunggal: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 2 ? { ...sc, cast: ['c1'] } : sc) }
  assert.ok(validasiRencanaDracin(tunggal, TOKOH.slice(0, 2)).some((m) => /cast minimal 2/.test(m)))
})

test('alur cerita: scene bisu / satu pembicara ditolak', () => {
  const bisu: DracinScene = { ...SCENE, lines: [] }
  assert.ok(validasiSceneDracin(bisu).some((m) => /dialog minimal 2 baris/.test(m)))
  const monolog: DracinScene = { ...SCENE, lines: [
    { who: 'c1', start: 1, end: 4, text: 'Aku harus pergi sekarang.', deliveryEn: '' },
    { who: 'c1', start: 5, end: 8, text: 'Jangan ikuti aku lagi.', deliveryEn: '' },
  ] }
  assert.ok(validasiSceneDracin(monolog).some((m) => /minimal 2 pembicara/.test(m)))
})

test('alur cerita: prompt scene membawa sinopsis, bible, rantai, dan konteks sebelumnya', () => {
  const prompt = promptSceneDracin(
    { judul: 'Istri yang Kuhina Ternyata Pewaris', trope: 'istri dihina, pewaris tersembunyi', genre: 'Balas dendam modern', settingEn: 'modern Jakarta office', sinopsis: 'Pewaris bertemu CEO penyimpan surat.' },
    TOKOH.slice(0, 2), RENCANA, [4, 5, 6], SCENE.endStateEn, undefined,
    'Scene 3 (turn bukti): nama Sari tercatat sebagai pewaris. Dialog: Sari: "Jadi aku pewarisnya?"',
  )
  assert.ok(prompt.includes('Pewaris bertemu CEO penyimpan surat'), 'sinopsis harus sampai ke penulis scene')
  assert.ok(prompt.includes('BIBLE CERITA'), 'bible harus dikunci ke penulis scene')
  assert.ok(prompt.includes('kebenaran_tersembunyi') || prompt.includes('Kebenaran tersembunyi'), 'kebenaran tersembunyi harus dibawa')
  assert.ok(prompt.includes('info_baru:'), 'jadwal info baru per scene harus dibawa')
  assert.ok(prompt.includes('YANG SUDAH TERJADI DI SCENE SEBELUMNYA'), 'konteks batch sebelumnya harus dibawa')
  assert.ok(prompt.includes('Jadi aku pewarisnya?'), 'dialog sebelumnya harus dibawa supaya reveal tidak diulang')
  assert.ok(prompt.includes('jangan membuka kebenaran di luar jadwal'), 'reveal di luar jadwal harus dilarang')
})

test('alur cerita: prompt rencana menuntut sebab-akibat dan setup-payoff', () => {
  const prompt = promptRencanaDracin(
    { judul: 'Istri yang Kuhina Ternyata Pewaris', trope: 'istri dihina, pewaris tersembunyi', genre: 'Balas dendam modern', settingEn: 'modern Jakarta office', sinopsis: 'Hook: pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
  )
  for (const penanda of ['premis_trope', 'rahasia', 'penghinaan', 'taruhan', 'cliffhanger_akhir', 'pertanyaan_inti', 'kebenaran_tersembunyi', 'janji_hook', 'setup_payoff', 'emosi', 'aksi', 'turn', 'masuk', 'info_baru', 'keluar', 'Sebab-akibat']) {
    assert.ok(prompt.includes(penanda), `prompt rencana harus memuat ${penanda}`)
  }
})

test('alur cerita: episode lanjutan mengunci lokasi dan membawa ringkasan+bible lama', () => {
  const prompt = promptRencanaDracin(
    { judul: 'Istri yang Kuhina Ternyata Pewaris', trope: 'istri dihina, pewaris tersembunyi', genre: 'Balas dendam modern', settingEn: 'modern Jakarta office', sinopsis: 'Pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
    { episodeSebelumnya: 1, akhirSebelumnya: SCENE.endStateEn, ringkasanSebelumnya: 'Scene 6: dewan menuntut Sari datang malam ini.', lokasiSebelumnya: [LOKASI], bibleSebelumnya: '- Kebenaran tersembunyi: Sari pewaris sebenarnya.' },
  )
  assert.ok(prompt.includes('LOKASI TERKUNCI'), 'lokasi lanjutan harus dikunci')
  assert.ok(prompt.includes(LOKASI.descriptionEn), 'deskripsi lokasi lama harus dibawa persis')
  assert.ok(prompt.includes('dewan menuntut Sari datang'), 'ringkasan episode lalu harus dibawa')
  assert.ok(prompt.includes('menjawab/membayar cliffhanger akhir episode sebelumnya'), 'scene 1 lanjutan harus membayar cliffhanger lama dulu')
})

test('konsep Indonesia: katalog trope 11 + tokoh Indonesia + validasi anti cuma-ngomong', () => {
  assert.equal(DRACIN_TROPE_KATALOG.length, 11)
  const tokohPrompt = promptTokohDracin({ judul: 'Suami Miskinku Ternyata CEO', genre: 'Balas dendam', settingEn: 'modern Jakarta office', sinopsis: 'Suami diremehkan ternyata CEO.' })
  assert.ok(tokohPrompt.includes('tokoh utama Indonesia'))
  assert.ok(!tokohPrompt.includes('Han Chinese'))
  const tanpaNarasi = validasiSceneDracin({ ...SCENE, narasi: [] })
  assert.ok(tanpaNarasi.some((m) => /narasi voice over kosong/.test(m)))
  const tanpaAksi = validasiSceneDracin({ ...SCENE, aksi: '', turn: '', emosi: '' })
  assert.ok(tanpaAksi.some((m) => /aksi fisik kosong/.test(m)))
  assert.ok(tanpaAksi.some((m) => /turn kosong/.test(m)))
  const tumpang = validasiSceneDracin({ ...SCENE, narasi: [{ start: 2, end: 4, text: 'Ia dihina bertahun-tahun.' }] })
  assert.ok(tumpang.some((m) => /tumpang tindih dialog/.test(m)))
  const rencanaTanpaEmosi: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 1 ? { ...sc, emosi: '', aksi: '', turn: '' } : sc) }
  assert.ok(validasiRencanaDracin(rencanaTanpaEmosi, TOKOH.slice(0, 2)).some((m) => /scene 1: emosi kosong/.test(m)))
})

test('sheet: error jaringan diterjemahkan, tidak pernah Failed to fetch mentah', () => {
  for (const err of [new TypeError('Failed to fetch'), new Error('Load failed'), new Error('ARKX Nxbot HTTP 503: upstream')]) {
    const pesan = pesanErrorSheetDracin(err, { tiketTerpotong: true, refundBerhasil: true })
    assert.ok(!/Failed to fetch|Load failed/.test(pesan), pesan)
    assert.ok(/Koneksi ke server terputus/.test(pesan))
    assert.ok(/sudah dikembalikan/.test(pesan))
    assert.ok(/Coba lagi/.test(pesan))
  }
  const belumRefund = pesanErrorSheetDracin(new TypeError('Failed to fetch'), { tiketTerpotong: true, refundBerhasil: false })
  assert.ok(/cek saldo sebelum mencoba lagi/.test(belumRefund))
  const sebelumCharge = pesanErrorSheetDracin(new TypeError('Failed to fetch'), { tiketTerpotong: false, refundBerhasil: null })
  assert.ok(/Saldo tidak terpotong/.test(sebelumCharge))
  const abort = pesanErrorSheetDracin(Object.assign(new Error('aborted'), { name: 'AbortError' }), { tiketTerpotong: false, refundBerhasil: null })
  assert.ok(/timeout di server/.test(abort) && !/restart/.test(abort.replace('bukan server restart', '')), abort)
})

test('sheet: halaman refund dulu, pesan diterjemahkan, tombol Coba lagi', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('pesanErrorSheetDracin(e, { tiketTerpotong: tiket != null && !admin, refundBerhasil })'))
  assert.ok(!page.includes("error: e?.message || 'Gagal membuat sheet'"), 'error mentah tidak boleh tampil')
  assert.ok(page.includes("'Coba lagi'"))
  assert.ok(page.includes('Membuat sheet ${tokoh.nama}'))
  // Fetch hasil gambar gagal tidak menggagalkan sheet (fallback URL upstream).
  assert.ok(page.includes('blob mentah tidak pernah disimpan ke localStorage'))
})

test('sheet: GPT Image 2, tanpa Nano Banana, error JSON bersih', () => {
  assert.equal(DRACIN_MODEL_SHEET, 'gpt_image_2')
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('model: DRACIN_MODEL_SHEET'), 'sheet harus memakai model yang diterima API')
  assert.ok(!page.includes('nano_banana'), 'sheet tidak boleh Nano Banana (arahan Citra 2026-12-24)')
  const lib = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/lib/dracinBaru.ts'), 'utf8')
  assert.ok(!lib.includes('nano_banana'), 'tidak ada fallback Nano Banana di lib Dracin')
  const pesan = pesanErrorSheetDracin(
    new Error('ARKX Nxbot HTTP 400: {"ok":false,"error":"model harus salah satu dari: nano_banana_pro_2_1, nexavids."}'),
    { tiketTerpotong: true, refundBerhasil: true },
  )
  assert.ok(!pesan.includes('{') && !pesan.includes('HTTP 400'), `JSON mentah tidak boleh tampil: ${pesan}`)
  assert.ok(/tidak tersedia/.test(pesan) && /sudah dikembalikan/.test(pesan))
})

test('sheet: jalur job async mode img, tahap + waktu berjalan, error jujur', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  // Sinkron /api/v1/image kena 524 Cloudflare (live 2026-12-23):
  // sheet wajib job async submit -> poll -> download seperti EditImage.
  assert.ok(page.includes("submitNexabot(") && page.includes("mode: 'img', prompt: promptFinal, model: DRACIN_MODEL_SHEET, aspect: 2"))
  assert.ok(page.includes('pollNexabotJob(submitted.jobId'))
  assert.ok(page.includes('downloadNexabotResult(submitted.jobId'))
  assert.ok(!page.includes('generateNexabotImage('), 'jalur sinkron tidak boleh dipakai sheet')
  assert.ok(page.includes('Menunggu hasil sheet') && page.includes('detik'))
  // Timeout vs koneksi vs upstream dibedakan, alasan upstream bersih tampil.
  const timeout = pesanErrorSheetDracin(new Error('ARKX Nxbot HTTP 524: timeout'), { tiketTerpotong: false, refundBerhasil: null })
  assert.ok(/timeout di server/.test(timeout) && !/Koneksi ke server terputus/.test(timeout), timeout)
  const upstream = pesanErrorSheetDracin(new Error('ARKX Nxbot HTTP 400: {"ok":false,"error":"prompt ditolak filter"}'), { tiketTerpotong: true, refundBerhasil: true })
  assert.ok(/prompt ditolak filter/.test(upstream) && !upstream.includes('{'), upstream)
  // Error Langkah 4 tampil inline dekat tombol, bukan hanya banner atas.
  assert.ok(page.includes('dracinPromptError') && page.includes('setDracinPromptError(String(e?.message'))
})

test('normalisasi: output Gemini berantakan Scene 1-2 jadi valid (fixture kegagalan live)', () => {
  // Meniru kegagalan live 2026-12-23: beats tidak kontigu, narasi tumpang
  // tindih dialog, jendela dialog sempit, dialog+narasi kelebihan kata,
  // shot/blocking/end_state kosong.
  const mentah = {
    no: 2,
    beats: [
      { start: 0.4, end: 3.1, en: '{c2} slams the table and points at {c1}.' },
      { start: 3.8, end: 8.2, en: '{c1} clutches her bag, tears falling, backing away.' },
      { start: 8.9, end: 13.5, en: '{c2} throws a contract onto the floor.' },
    ],
    lines: [
      { who: 'Rizky', start: 1.0, end: 2.0, text: 'Kamu itu cuma tukang cuci, jangan mimpi jadi pemilik perusahaan ini, paham tidak kamu?', delivery_en: 'shouting' },
      { who: 'Sari', start: 2.2, end: 3.0, text: 'Suatu hari Bapak akan menyesal menghina saya seperti ini di depan semua orang.', delivery_en: 'trembling' },
      { who: 'Rizky', start: 12.0, end: 14.9, text: 'Pergi dari rumah ini sekarang juga!', delivery_en: 'cold' },
    ],
    narasi: [
      { start: 0.5, end: 4.5, text: 'Tiga tahun Siska dihina mertuanya setiap hari tanpa pernah melawan sekalipun di rumah itu.' },
    ],
    emosi: '', aksi: '', turn: '',
  }
  const scene = bangunSceneDracin(mentah, RENCANA.scenes[1], TOKOH)
  assert.ok(scene, 'scene berantakan tetap harus terbangun')
  assert.deepEqual(validasiSceneDracin(scene), [], 'normalisasi harus meloloskan scene nyata')
  assert.equal(scene.beats[0].start, 0)
  assert.equal(scene.beats[scene.beats.length - 1].end, 15)
})

test('TERKUNCI live UJI Dracin Lock 27Des: pembicara sah di luar cast scene auto-masuk cast, bukan menolak prompt', () => {
  // Bukti live: rencana Scene 2 cast [c1,c2], Gemini menulis baris 1
  // pembicara c3 (sah di cast episode) — validator menolak seluruh
  // prompt 3x dan tiap repair membakar kuota AI Studio.
  const scene = bangunSceneDracin({
    no: 2,
    beats: [
      { start: 0, end: 7, en: '{c3} steps between {c1} and {c2}, raising a hand.' },
      { start: 7, end: 15, en: '{c1} clutches the letter, {c2} backing away.' },
    ],
    lines: [
      { who: 'c3', start: 1, end: 4, text: 'Berhenti, jangan paksa dia membuka surat itu!', delivery_en: 'firm' },
      { who: 'c1', start: 5, end: 8, text: 'Saya berhak tahu isi surat ini.', delivery_en: 'trembling' },
    ],
    narasi: [{ start: 9, end: 12, text: 'Tekanan memuncak di ruangan itu.' }],
    emosi: 'terpojok', aksi: 'menahan tangan dan menunjukkan surat', turn: 'tokoh ketiga menengahi',
  }, RENCANA.scenes[1], TOKOH)
  assert.ok(scene)
  assert.deepEqual(scene.cast, ['c1', 'c2', 'c3'], 'c3 harus auto-ditambahkan ke cast scene')
  assert.deepEqual(validasiSceneDracin(scene), [], 'scene harus valid tanpa repair Gemini')

  // Pembicara yang benar-benar tidak dikenal tetap ditolak.
  const asing = bangunSceneDracin({
    no: 2,
    beats: [
      { start: 0, end: 7, en: '{c1} points at {c2} across the table.' },
      { start: 7, end: 15, en: '{c2} stands and pushes the chair back.' },
    ],
    lines: [
      { who: 'c9', start: 1, end: 4, text: 'Saya datang membawa kabar penting!', delivery_en: 'loud' },
      { who: 'c1', start: 5, end: 8, text: 'Siapa kamu sebenarnya?', delivery_en: 'shocked' },
    ],
    narasi: [{ start: 9, end: 12, text: 'Ruangan mendadak senyap.' }],
    emosi: 'kaget', aksi: 'berdiri dan menunjuk pintu', turn: 'orang asing masuk',
  }, RENCANA.scenes[1], TOKOH)
  assert.ok(asing)
  assert.ok(!asing.cast.includes('c9'), 'pembicara asing tidak boleh masuk cast')
  assert.ok(validasiSceneDracin(asing).some((m) => /bukan anggota cast/.test(m)), 'pembicara asing harus tetap ditolak')
})

test('repair scene: hanya yang gagal, 5 percobaan internal, alasan spesifik', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('percobaan < 5'), 'repair internal sampai 5 percobaan')
  assert.ok(page.includes('tulisSekali(jadi.gagal'), 'repair hanya scene yang gagal')
  assert.ok(page.includes('jadi.catatanBaru.join'), 'error akhir menyebut alasan spesifik')
  assert.ok(!page.includes('masih belum valid setelah diperbaiki'), 'pesan generik lama harus hilang')
})

test('revisi Episode 1: 4 error validasi live ternormalisasi tanpa tekan ulang', () => {
  const tokohEp1: DracinTokoh[] = [
    { ...TOKOH[0], nama: 'Rina', peran: 'Istri dihina ternyata pewaris' },
    { ...TOKOH[1], nama: 'Bima', peran: 'Suami arogan' },
    { ...TOKOH[2], nama: 'Bu Ratna', peran: 'Ibu mertua kejam' },
  ]
  // Scene 6 dialog tumpang tindih + narasi meta Part 2.
  const s6 = bangunSceneDracin({
    no: 6,
    beats: [{ start: 0, end: 7, en: '{c2} kneels and grabs {c1} feet.' }, { start: 7, end: 15, en: '{c1} holds an eviction letter, cold stare.' }],
    lines: [
      { who: 'c2', start: 2, end: 6, text: 'Rina, tolong maafkan aku!', delivery_en: 'begging' },
      { who: 'c1', start: 4, end: 8, text: 'Rumah ini milikku, dan kalian adalah pengemis.', delivery_en: 'cold' },
    ],
    narasi: [{ start: 10, end: 14, text: 'Saksikan kehancuran total keluarga Bima di Part 2!' }],
    emosi: 'tegang', aksi: 'berlutut memegang kaki', turn: 'surat pengusiran',
  }, { ...RENCANA.scenes[5], cast: ['c1', 'c2', 'c3'] }, tokohEp1)
  assert.ok(s6)
  assert.deepEqual(validasiSceneDracin(s6), [], 'overlap + meta harus ternormalisasi valid')
  assert.ok(!/part 2|saksikan/i.test(s6.narasi![0].text), 'narasi meta Part 2 harus dibersihkan')
  assert.ok(s6.narasi![0].text.length > 10, 'narasi cliffhanger dalam-cerita pengganti harus ada')

  // Scene 1 narator menyebut nama tokoh "Bu Ratna" — wajar, tidak ditolak.
  const s1 = bangunSceneDracin({
    no: 1,
    beats: [{ start: 0, end: 7, en: '{c3} pours wash water over {c1} dress.' }, { start: 7, end: 15, en: '{c1} stands soaked, guests staring.' }],
    lines: [
      { who: 'c3', start: 3, end: 6.5, text: 'Parasit miskin seperti kamu, tidak pantas di keluarga ini!', delivery_en: 'shouting' },
      { who: 'c1', start: 7, end: 10, text: 'Suatu hari Ibu akan menyesal.', delivery_en: 'trembling' },
    ],
    narasi: [{ start: 0, end: 2.4, text: 'Bu Ratna tersenyum dingin malam itu.' }],
    emosi: 'malu', aksi: 'menyiram air cucian', turn: 'penghinaan di depan tamu',
  }, { ...RENCANA.scenes[0], cast: ['c1', 'c3'] }, tokohEp1)
  assert.ok(s1)
  assert.deepEqual(validasiSceneDracin(s1), [], 'narator menyebut nama tokoh tidak boleh menggagalkan')

  // Scene 5 dialog diakhiri "!." — dirapikan, bukan ditolak.
  const s5 = bangunSceneDracin({
    no: 5,
    beats: [{ start: 0, end: 7, en: '{c1} climbs the stage and takes the microphone.' }, { start: 7, end: 15, en: '{c2} falls to his knees.' }],
    lines: [
      { who: 'c1', start: 3, end: 7, text: 'Mulai malam ini perusahaan ini akan segera dilikuidasi!.', delivery_en: 'firm' },
      { who: 'c2', start: 8, end: 11, text: 'Tidak mungkin, ini pasti bohong?', delivery_en: 'shocked' },
    ],
    narasi: [{ start: 0, end: 2.4, text: 'Semua mata tertuju padanya.' }],
    emosi: 'puncak', aksi: 'naik panggung pegang mikrofon', turn: 'likuidasi diumumkan',
  }, RENCANA.scenes[4], tokohEp1)
  assert.ok(s5)
  assert.deepEqual(validasiSceneDracin(s5), [], 'tanda baca ganda harus ternormalisasi valid')
  assert.ok(s5.lines.every((l) => !/[!?]\./.test(l.text)), 'tanda baca ganda harus hilang')

  // Scene 2 narasi scene tengah DIBUANG normalisasi (narasi hanya 1/6).
  const s2 = bangunSceneDracin({
    no: 2,
    beats: [{ start: 0, end: 7, en: '{c2} snatches the envelope from {c1}.' }, { start: 7, end: 15, en: '{c1} reaches for it, blocked.' }],
    lines: [
      { who: 'c2', start: 2.5, end: 5, text: 'Amplop ini bukan untukmu!', delivery_en: 'cold' },
      { who: 'c1', start: 6, end: 9, text: 'Kembalikan, itu hak saya.', delivery_en: 'firm' },
    ],
    narasi: [{ start: 0, end: 2.4, text: 'Tekanan datang bertubi-tubi.' }],
    emosi: 'terpojok', aksi: 'merebut amplop', turn: 'amplop dirampas',
  }, RENCANA.scenes[1], tokohEp1)
  assert.ok(s2)
  assert.deepEqual(validasiSceneDracin(s2), [], 'narasi scene tengah dibuang harus ternormalisasi valid')
  assert.deepEqual(s2.narasi, [], 'narasi scene 2 harus dibuang')
  assert.equal(s2.lines[0].start, 0, 'dialog scene tengah mulai detik 0 tanpa narator')
})

test('revisi Episode 1: dialog terpotong ditolak, narasi meta ditolak mentah', () => {
  const terpotong: DracinScene = {
    ...SCENE,
    lines: [
      { who: 'c2', start: 1, end: 5, text: 'Parasit miskin seperti kamu, tidak pantas di keluarga ini!', deliveryEn: '' },
      { who: 'c1', start: 12.9, end: 14, text: 'Kalian yakin', deliveryEn: '' },
    ],
  }
  assert.ok(validasiSceneDracin(terpotong).some((m) => /dialog terpotong/.test(m)), 'dialog "Kalian yakin" harus ditolak untuk direpair')
  const meta: DracinScene = { ...SCENE, narasi: [{ start: 10.5, end: 13, text: 'Saksikan kehancuran total keluarga Bima di Part 2!' }] }
  assert.ok(validasiSceneDracin(meta).some((m) => /Part 2/.test(m)), 'narasi meta mentah harus ditolak')
  const prompt = promptSceneDracin(
    { judul: 'Istri Miskin yang Kubuang Ternyata Pewaris Tunggal', genre: 'Balas dendam', settingEn: 'modern Jakarta', sinopsis: 'Istri dihina ternyata pewaris.' },
    TOKOH.slice(0, 2), RENCANA, [6], '',
  )
  assert.ok(prompt.includes('DILARANG menyebut Part 2'), 'prompt scene harus melarang narasi meta')
  assert.ok(prompt.includes('KALIMAT UTUH'), 'prompt scene harus menuntut dialog utuh')
  assert.ok(prompt.includes('Narator BOLEH menyebut nama tokoh'), 'prompt harus melonggarkan nama tokoh di narasi')
})

test('revisi Episode 1: repair internal 5x + cache scene + rencana direpair', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('percobaan < 5'), 'repair scene internal sampai 5 percobaan')
  assert.ok(page.includes('dracinSceneCacheRef'), 'scene valid harus di-cache antar-tekanan')
  assert.ok(page.includes('Memperbaiki scene'), 'status repair internal harus terlihat member')
  assert.ok(page.includes('Memperbaiki rencana episode otomatis'), 'rencana tidak valid direpair internal')
  assert.ok(page.includes('catatanRencana'), 'catatan masalah rencana diteruskan ke repair')
})

test('revisi Episode 1: referensi sheet terpasang jelas + bisa dilepas', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('terpasang — ketuk untuk melepas'), 'status referensi terpasang harus eksplisit')
  assert.ok(page.includes('aria-pressed={terpasang}'), 'tombol referensi harus toggle terakses')
  assert.ok(page.includes('mediaSheetPerSceneDracin('), 'batch harus memakai helper payload sheet (menghormati referensi yang dilepas)')
  assert.ok(page.includes('otomatis terpasang sebagai foto referensi'), 'member harus tahu sheet otomatis terpasang')
})

test('kontinuitas: prompt kunci wajah/busana/lokasi + larangan overlay/timecode', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('CONTINUITY LOCK'), 'kunci kontinuitas harus ada di tiap scene')
  assert.ok(/same face, hairstyle, hair color, body and outfit/.test(prompt), 'wajah/rambut/busana sama persis')
  assert.ok(/unless the story plan explicitly says the character changes clothes/.test(prompt), 'ganti busana hanya bila direncanakan cerita')
  assert.ok(/do not move to a different place/.test(prompt), 'lokasi tidak boleh pindah tanpa alasan')
  assert.ok(prompt.includes('NO burned-in text, timecode, timestamp, name labels'), 'larangan overlay/timecode/label nama')
  assert.ok(/timecode.*name labels.*lower thirds.*HUD.*fps counter/.test(prompt), 'negative prompt harus menyebut overlay/timecode/label')
  assert.ok(prompt.includes('one character sheet per cast member'), 'urutan referensi per tokoh cast harus jelas')
})

test('kontinuitas: worker mengirim SEMUA sheet cast ke payload i2v', () => {
  const worker = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes('mediaKarakter.push(ambil.media)'), 'semua sheet cast harus dikumpulkan')
  assert.ok(!worker.includes('mediaKarakter = ambil.media; break'), 'berhenti di gambar pertama harus hilang')
  assert.ok(worker.includes('media: mediaKarakter'), 'payload harus membawa semua media referensi')
  assert.ok(worker.includes("mode: adaMediaKarakter ? 'i2v' : 't2v'"), 'mode i2v bila ada referensi')
  assert.ok(!worker.includes('All characters are Han Chinese'), 'fallback lama Han Chinese harus hilang')
  assert.ok(worker.includes('CONTINUITY LOCK'), 'fallback worker harus mengunci kontinuitas Indonesia')
})

test('revisi2: sheet tersimpan persisten diparse aman (reload pulih)', () => {
  const pulih = parseSheetTersimpanDracin(JSON.stringify({
    images: { c1: 'https://cdn.example/rina.png', c2: 'https://cdn.example/bima.png', c9: 'https://cdn.example/x.png', c3: 'javascript:alert(1)' },
    nonaktif: ['c2', 'c3', 'ngawur'],
  }))
  assert.deepEqual(pulih.images, { c1: 'https://cdn.example/rina.png', c2: 'https://cdn.example/bima.png' })
  assert.deepEqual(pulih.nonaktif, ['c2'], 'nonaktif hanya tokoh yang sheet-nya ada')
  assert.deepEqual(parseSheetTersimpanDracin('rusak{'), { images: {}, nonaktif: [], sidik: {} })
  assert.deepEqual(parseSheetTersimpanDracin(null), { images: {}, nonaktif: [], sidik: {} })
})

test('revisi3: urutan mount nyata — sheet jadi tersimpan, reload pulih, tidak tertimpa kosong/blob', () => {
  // Simulasi localStorage + urutan state halaman: mount kosong →
  // sheet jadi satu per satu → reload (parse) → effect mount kosong.
  let simpanan: string | null = null
  const tulis = (images: Record<string, { url: string; loading: boolean }>, nonaktif: string[] = []) => {
    const gabung = gabungSheetTersimpanDracin(simpanan, images, nonaktif)
    if (Object.keys(gabung.images).length) simpanan = JSON.stringify(gabung)
  }
  // Mount awal: state kosong tidak menulis/menghapus apa pun.
  tulis({})
  assert.equal(simpanan, null)
  // Sheet Rina jadi dengan URL persisten server (R2/disk).
  tulis({ c1: { url: 'https://arkxmotion-studio.win/api/public/r2-object/videos/rina.png', loading: false } })
  // Sheet Bima hasil download blob (upload CDN gagal) TIDAK menimpa
  // simpanan Rina dan tidak ikut tersimpan sebagai blob.
  tulis({
    c1: { url: 'https://arkxmotion-studio.win/api/public/r2-object/videos/rina.png', loading: false },
    c2: { url: 'blob:https://arkxmotion-studio.win/abc-123', loading: false },
  })
  let pulih = parseSheetTersimpanDracin(simpanan)
  assert.deepEqual(Object.keys(pulih.images), ['c1'], 'blob tidak boleh tersimpan')
  // Kontrak server hanya https: http disk + path relatif TIDAK
  // dianggap terpasang dan tidak ikut tersimpan.
  tulis({
    c2: { url: 'http://arkxmotion-studio.win/api/public/r2-file/videos/bima.png', loading: false },
    c3: { url: '/api/public/r2-object/videos/ratna.png', loading: false },
  }, ['c3'])
  pulih = parseSheetTersimpanDracin(simpanan)
  assert.deepEqual(Object.keys(pulih.images), ['c1'], 'http/path tidak boleh tersimpan sebagai sheet terpasang')
  // Bima + Bu Ratna menyusul dengan URL https persisten.
  tulis({
    c2: { url: 'https://arkxmotion-studio.win/api/public/r2-file/videos/bima.png', loading: false },
    c3: { url: 'https://arkxmotion-studio.win/api/public/r2-object/videos/ratna.png', loading: false },
  }, ['c3'])
  // Reload: ketiga sheet pulih + status nonaktif Bu Ratna.
  pulih = parseSheetTersimpanDracin(simpanan)
  assert.deepEqual(Object.keys(pulih.images).sort(), ['c1', 'c2', 'c3'])
  assert.deepEqual(pulih.nonaktif, ['c3'])
  // Mount setelah reload: state awal kosong sesaat tidak menghapus.
  tulis({})
  tulis({ c1: { url: '', loading: true } })
  pulih = parseSheetTersimpanDracin(simpanan)
  assert.deepEqual(Object.keys(pulih.images).sort(), ['c1', 'c2', 'c3'], 'mount kosong tidak boleh menghapus sheet')
  assert.equal(urlSheetPersistenDracin('https://cdn.example/x.png'), true)
  assert.equal(urlSheetPersistenDracin('http://cdn.example/x.png'), false)
  assert.equal(urlSheetPersistenDracin('/api/public/r2-object/videos/x.png'), false)
  assert.equal(urlSheetPersistenDracin('blob:x'), false)
  assert.equal(urlSheetPersistenDracin('data:image/png;base64,xx'), false)
  assert.equal(urlSheetPersistenDracin('javascript:alert(1)'), false)
  assert.equal(urlSheetPersistenDracin('//evil.example/x.png'), false)
})

test('revisi2: payload media = SEMUA sheet cast per scene, kurang terdeteksi', () => {
  const { mediaByScene, kurang } = mediaSheetPerSceneDracin(
    [{ cast: ['c1', 'c2', 'c3'] }, { cast: ['c1', 'c3'] }],
    TOKOH,
    { c1: { url: 'https://cdn.example/sari.png', loading: false }, c2: { url: 'https://cdn.example/rizky.png', loading: false } },
    [],
  )
  assert.deepEqual(mediaByScene[0], { c1: 'https://cdn.example/sari.png', c2: 'https://cdn.example/rizky.png' })
  assert.deepEqual(mediaByScene[1], { c1: 'https://cdn.example/sari.png' })
  assert.deepEqual(kurang, ['Nadia'], 'tokoh cast tanpa sheet harus terdeteksi untuk peringatan')
  const dilepas = mediaSheetPerSceneDracin([{ cast: ['c1'] }], TOKOH, { c1: 'https://cdn.example/sari.png' }, ['c1'])
  assert.deepEqual(dilepas.mediaByScene, [{}], 'referensi dilepas manual tidak dikirim')
  assert.deepEqual(dilepas.kurang, ['Sari'])
  const manual = mediaSheetPerSceneDracin([{ cast: ['c1'] }], TOKOH, {}, [], { c1: 'https://cdn.example/foto.jpg' })
  assert.deepEqual(manual.mediaByScene, [{ c1: 'https://cdn.example/foto.jpg' }], 'foto manual tokoh menimpa sheet')
  assert.deepEqual(manual.kurang, [])
})

test('revisi2: prompt membuka dengan panggung lokasi+aksi+emosi, anti-kafe', () => {
  const ballroom: DracinLokasi = {
    id: 'L9', nama: 'Ballroom Hotel Mewah',
    descriptionEn: 'A grand luxury hotel ballroom in Jakarta with crystal chandeliers, round reception tables, a raised stage with a microphone stand and gold curtains.',
  }
  const sceneBallroom: DracinScene = {
    ...SCENE, locationId: 'L9', cast: ['c1', 'c2', 'c3'],
    emosi: 'malu dan marah meledak', aksi: 'Bu Ratna menyiram air ke Sari dan mengusirnya dari panggung',
  }
  const prompt = susunPromptVideoDracinBaru(sceneBallroom, ballroom, TOKOH, '9:16')
  // Dialog-sentris (2026-12-27): DIALOG LOCK pertama, panggung sesudah
  // dialog — cakupan transkrip 12-43% saat dialog di ekor prompt.
  assert.ok(prompt.startsWith('DIALOG LOCK'), 'prompt membuka dengan kunci dialog')
  const barisPertama = prompt.split('\n\n').find((b) => b.startsWith('SCENE STAGE')) || ''
  assert.ok(barisPertama.includes('Ballroom Hotel Mewah'), 'lokasi di kalimat pertama')
  // Revisi5: aksi pemicu keras (menyiram air) dibersihkan di hulu jadi
  // staging verbal; aksi panggungnya tetap di kalimat pertama.
  assert.ok(barisPertama.includes('menunjuk marah') && barisPertama.includes('mengusirnya dari panggung'), 'aksi panggung di kalimat pertama, pemicu keras sudah dilembutkan')
  assert.ok(!barisPertama.includes('menyiram air'), 'pemicu keras tidak masuk prompt awal')
  assert.ok(barisPertama.includes('malu dan marah meledak'), 'emosi di kalimat pertama')
  assert.ok(prompt.includes('ALL of them must appear'), 'semua cast wajib tampil')
  assert.ok(prompt.includes('first 3 seconds'), 'aksi terlihat di 3 detik pertama')
  assert.ok(prompt.includes('close-up reaction'), 'close-up reaksi emosi dituntut')
  assert.ok(prompt.includes('NO cafe, NO coffee shop, NO warung kopi'), 'anti-kafe di negative prompt')
  assert.ok(prompt.includes('calm cafe conversation'), 'larangan ngobrol kafe tenang')
  assert.ok(prompt.includes('coffee cups'), 'larangan cangkir kopi bila tidak direncanakan')
  assert.ok((prompt.match(/Ballroom Hotel Mewah/g) || []).length >= 3, 'kunci lokasi diulang')
  // Rencana memang di kafe: anti-kafe tidak boleh muncul.
  const promptKafe = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(!promptKafe.includes('NO cafe, NO coffee shop'), 'rencana kafe tidak dilarang kafe')
})

test('revisi2: token kedaluwarsa diterjemahkan + batch tersambung lagi', () => {
  const pesan = pesanTokenKedaluwarsaDracin(new Error('Invalid or expired token'))
  assert.ok(pesan && pesan.includes('Sesi login kedaluwarsa'), 'pesan token harus Indonesia')
  assert.ok(pesan!.includes('Login ulang'), 'arahan login ulang')
  assert.ok(pesan!.includes('tidak ditagih ulang'), 'scene selesai tidak ditagih ulang')
  assert.equal(pesanTokenKedaluwarsaDracin(new Error('jaringan putus')), null)
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes("localStorage.getItem('arkx-dracin.batchId')"), 'id batch persisten dibaca untuk pemulihan')
  assert.ok(page.includes('pantauBatchServerDracin(batchId)'), 'panel batch disambung lagi')
  assert.ok(page.includes('}, [authToken]);'), 'pemulihan jalan lagi setelah login ulang (token berubah)')
  assert.ok(page.includes('pesanTokenKedaluwarsaDracin(e)'), 'error polling token diterjemahkan')
})

test('revisi2: persistensi sheet + peringatan sebelum generate di halaman', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes('arkxHealthDracinSheets'), 'sheet disimpan persisten')
  assert.ok(page.includes('parseSheetLokalDracin(localStorage.getItem(KUNCI_SHEET_DRACIN), tersimpan.tokoh, referensiPulih.images)'), 'sheet dipulihkan setelah reload hanya bila sidik tokoh cocok')
  assert.ok(page.includes('simpanSheetDracin(berikut, dracinReferensiNonaktif, dracinTokohRef.current)'), 'sheet baru langsung disimpan beserta sidik tokoh')
  assert.ok(page.includes('Character sheet belum terpasang untuk'), 'peringatan sheet kurang sebelum generate')
  assert.ok(page.includes('sheetKurangDracin'), 'daftar tokoh kurang dihitung dari helper payload yang sama')
  // Revisi3: sheet disimpan server-side (URL persisten), bukan blob
  // download yang mati setelah reload; effect menulis tanpa bergantung
  // side-effect updater setState.
  assert.ok(page.includes('saveNexabotResult(submitted.jobId, auth'), 'sheet disimpan server-side dulu')
  assert.ok(page.includes('sidik: simpanSidik'), 'snapshot persisten menyimpan sidik tokoh, sheet basi tidak hidup lagi')
  assert.ok(page.includes('simpanSheetDracin(dracinSheetImages, dracinReferensiNonaktif, dracinTokoh)'), 'effect persistensi sheet bersidik')
})

test('revisi4: safety filter — deteksi persis + prompt dilembutkan, cerita/dialog inti utuh', () => {
  assert.ok(ditolakSafetyFilterDracin('ARKX Nxbot NexaVids: This prompt was rejected by the safety filter. Try a different prompt.'))
  assert.ok(ditolakSafetyFilterDracin('Content was rejected by the safety filter. Credits are refunded automatically'))
  assert.equal(ditolakSafetyFilterDracin('Render ARKX Nxbot gagal'), false)
  const asli = 'Bu Ratna slaps Sari, humiliates the worthless menantu miskin, throws water at her. Dialog: "Kamu sampah, pergi dari rumah ini!" Sari menangis lalu menunjukkan akta perusahaan.'
  const lembut = lembutkanPromptSafetyDracin(asli, 1)
  assert.ok(!/\bslaps\b|\bhumiliates\b|\bworthless\b|\bthrows water\b/i.test(lembut), 'pemicu Inggris hilang')
  assert.ok(!/sampah|miskin/.test(lembut), 'penghinaan dialog dilembutkan')
  assert.ok(lembut.includes('pergi dari rumah ini'), 'dialog inti dipertahankan')
  assert.ok(lembut.includes('menunjukkan akta perusahaan'), 'turn cerita dipertahankan')
  assert.ok(lembut.includes('SAFETY-SAFE STAGING'), 'panggung verbal aman ditegaskan')
  const lembut2 = lembutkanPromptSafetyDracin(asli + ' Dia menyerang dengan pisau.', 2)
  assert.ok(!/pisau|menyerang/.test(lembut2), 'level 2 membuang kalimat senjata')
  assert.ok(lembut2.startsWith('A tense but safe'), 'level 2 membuka dengan bingkai aman')
  assert.ok(PESAN_SAFETY_FINAL_DRACIN.includes('dicoba ulang otomatis 5×'))
  assert.ok(PESAN_SAFETY_FINAL_DRACIN.includes('Ulangi Scene Gagal'))
  const worker = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes('upayaSafety < MAKS_RETRY_SAFETY_DRACIN'), 'retry safety otomatis dibatasi konstanta bersama di worker')
  assert.ok(worker.includes('lembutkanPromptSafetyDracin(promptAsli'), 'prompt dilembutkan sebelum submit ulang')
  assert.ok(worker.includes("input.mode === 'dracin' && ditolakSafetyFilterDracin"), 'hanya Dracin, provider lain tidak disentuh')
})

test('revisi4: kunci batch — selesai-sebagian membuka retry, antre ulang saat jalan boleh', () => {
  // Bukti live: 4/6 lalu retry ditolak "Batch masih berjalan".
  assert.ok(bolehRetrySceneDracin('failed', 'error', ['done', 'error', 'done', 'error', 'done', 'done']).boleh)
  assert.ok(bolehRetrySceneDracin('running', 'error', ['done', 'error', 'done', 'error', 'done', 'done']).boleh, 'status running basi, semua final')
  assert.ok(bolehRetrySceneDracin('queued', 'error', ['done', 'queued', 'done', 'error', 'done', 'done']).boleh, 'retry scene kedua setelah scene pertama diantrekan')
  assert.ok(bolehRetrySceneDracin('running', 'error', ['done', 'generating', 'done', 'error', 'done', 'done']).boleh, 'antre saat scene lain jalan')
  assert.equal(bolehRetrySceneDracin('running', 'done', ['done']).boleh, false, 'scene selesai tidak diulang/ditagih')
  assert.equal(bolehRetrySceneDracin('running', 'generating', ['generating']).boleh, false)
  assert.equal(bolehRetrySceneDracin('stopping', 'error', ['error']).boleh, false)
  assert.equal(batchMasihMemprosesDracin('running', ['done', 'error']), false, 'running basi bukan memproses')
  assert.equal(batchMasihMemprosesDracin('running', ['done', 'generating']), true)
  const route = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/routes/dracin.ts'), 'utf8')
  assert.ok(route.includes('bolehRetrySceneDracin(row.status, scene.status'), 'route memakai aturan retry bersama')
  assert.ok(!route.includes("tunggu selesai dulu untuk mengulang scene"), 'pesan kunci lama hilang')
  const worker = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes('Pindai ulang antrean'), 'worker memproses scene yang diantrekan saat batch jalan')
})

test('revisi4: token kedaluwarsa saat ulangi scene — pesan Indonesia, tombol bisa ditekan', () => {
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  const retry = page.slice(page.indexOf('const retryFailedScenes'), page.indexOf('// Pemulihan batch'))
  assert.ok(retry.includes('pesanTokenKedaluwarsaDracin(e)'), 'error retry token diterjemahkan')
  assert.ok(!retry.includes('if (loadingOmniBatch) return'), 'retry tidak dikunci status loading batch')
  assert.ok(page.includes('disabled={mergingBatch}'), 'tombol Ulangi Scene Gagal tidak disabled oleh loading batch')
  const pesan = pesanTokenKedaluwarsaDracin(new Error('Invalid or expired token'))
  assert.ok(pesan && pesan.includes('Login ulang') && pesan.includes('tidak ditagih ulang'))
})

test('revisi5: retry safety 5x pelembutan progresif level 1-5, cerita/dialog inti utuh', () => {
  // Bukti live 2026-12-24 09:08-09:26 WIB: auto-retry 2x belum cukup,
  // prompt sama akhirnya lolos di ulangan manual kedua (stokastik).
  assert.equal(MAKS_RETRY_SAFETY_DRACIN, 5, 'batas retry otomatis 5x per scene')
  const asli = [
    'Bu Ratna slaps Rina and throws water at her in the ballroom.',
    'Bu Ratna grabs Rina arm and pulls her toward the door.',
    'Dialog: "Kamu parasit pengemis, akan kuhancurkan hidupmu, balas dendam ini belum selesai!"',
    'Rina menangis lalu menunjukkan akta perusahaan: "Saya pewaris tunggal keluarga ini."',
  ].join('\n')
  // Kumulatif seperti worker: tiap retry melembutkan hasil level sebelumnya.
  let p = amankanPromptAwalDracin(asli)
  const hasil: string[] = []
  for (const level of [1, 2, 3, 4, 5] as const) {
    p = lembutkanPromptSafetyDracin(p, level)
    hasil.push(p)
  }
  for (let i = 1; i < hasil.length; i++) {
    assert.notEqual(hasil[i], hasil[i - 1], `level ${i + 1} lebih lembut dari level ${i}`)
  }
  const [l1, l2, l3, l4, l5] = hasil
  assert.ok(!/\bslaps\b|\bthrows water\b/i.test(l1), 'level 1: pemicu kekerasan hilang')
  assert.ok(l2.startsWith('A tense but safe'), 'level 2: bingkai aman di awal')
  assert.ok(!/parasit|pengemis|balas dendam/i.test(l3), 'level 3: dialog penghinaan dilembutkan')
  assert.ok(!/grabs Rina arm/i.test(l3), 'level 3: baris kontak fisik dibuang')
  assert.ok(l3.includes('menuntut keadilan'), 'level 3: balas dendam jadi tuntutan keadilan')
  assert.ok(l4.includes('SAFE-DISTANCE STAGING'), 'level 4: staging jarak aman tanpa sentuhan')
  assert.ok(l5.startsWith('FINAL SAFE STAGING OVERRIDE'), 'level 5: staging paling aman ekspresi+dialog')
  for (const teks of hasil) {
    assert.ok(teks.includes('menunjukkan akta perusahaan'), 'turn cerita utuh di semua level')
    assert.ok(teks.includes('Saya pewaris tunggal keluarga ini'), 'dialog inti utuh di semua level')
  }
  // Idempoten: level yang sama diterapkan ulang tidak menggandakan bingkai.
  assert.equal(lembutkanPromptSafetyDracin(l5, 5), l5, 'level 5 idempoten')
  assert.ok(catatanRetrySafetyDracin(3).includes('dicoba ulang otomatis (3/5)'), 'catatan status retry untuk UI')
})

test('revisi5: prompt awal bebas pemicu keras, emosi/dialog tidak dilemahkan', () => {
  const keras = 'Bu Ratna menampar Rina, menyiram air ke wajahnya, lalu memukul meja. Dialog: "Kamu parasit, pergi dari rumah ini!" Rina menangis menunjukkan akta.'
  const aman = amankanPromptAwalDracin(keras)
  assert.ok(!/menampar Rina|menyiram air/.test(aman), 'kekerasan fisik eksplisit dibersihkan sejak awal')
  assert.ok(aman.includes('memukul meja'), 'aksi ke benda (gebrak meja khas dracin) dipertahankan')
  assert.ok(aman.includes('Kamu parasit, pergi dari rumah ini!'), 'dialog penghinaan belum dilemahkan di hulu')
  assert.ok(aman.includes('menunjukkan akta'), 'turn utuh')
  assert.ok(aman.includes('FORMAL DIALOGUE STAGING'), 'staging dialog formal ditegaskan sejak awal')
  assert.equal(amankanPromptAwalDracin(aman), aman, 'pencegahan hulu idempoten')
  // Builder prompt scene memakai pencegahan hulu yang sama.
  const sceneKeras: DracinScene = {
    ...SCENE,
    aksi: 'Bu Ratna menampar Sari dan menyiram air, Sari menunjukkan surat warisan',
    beats: [
      { start: 0, end: 5, en: '{c3} slaps {c1} and throws water at her.' },
      { start: 5, end: 10, en: '{c1} opens the letter, hands trembling.' },
      { start: 10, end: 15, en: '{c1} shows the deed to {c2} in shock.' },
    ],
  }
  const prompt = susunPromptVideoDracinBaru(sceneKeras, LOKASI, TOKOH, '9:16')
  assert.ok(!/\bslaps\b|\bthrows water\b|menampar Sari|menyiram air/i.test(prompt), 'prompt scene sejak awal bebas pemicu keras')
  assert.ok(prompt.includes('FORMAL DIALOGUE STAGING'), 'prompt scene memuat staging dialog formal')
  assert.ok(prompt.includes('SCENE STAGE'), 'panggung lokasi/emosi tetap ada sesudah dialog')
})

test('revisi5: worker retry 5 level + refund per percobaan + status UI, tombol tidak terkunci', () => {
  const worker = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/lib/animasiWorker.ts'), 'utf8')
  assert.ok(worker.includes('upayaSafety < MAKS_RETRY_SAFETY_DRACIN'), 'batas percobaan dari konstanta bersama')
  assert.ok(worker.includes('as 1 | 2 | 3 | 4 | 5'), 'level pelembutan progresif 1-5')
  assert.ok(worker.includes('amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt'), 'prompt percobaan pertama diamankan di hulu')
  // Refund percobaan gagal sebelum retry: usage direset supaya percobaan
  // berikut memotong ulang dan hasil akhir tetap satu potongan.
  const cabangSafety = worker.slice(worker.indexOf("input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah) && upayaSafety"))
  assert.ok(worker.indexOf('if (!sudahPunyaJob) refund(usageId)') < worker.indexOf("upayaSafety < MAKS_RETRY_SAFETY_DRACIN"), 'refund percobaan gagal sebelum retry safety')
  assert.ok(cabangSafety.includes("usage_id: null"), 'usage direset per percobaan (satu potongan akhir)')
  assert.ok(cabangSafety.includes('catatanRetrySafetyDracin(upayaSafety + 1)'), 'status scene = catatan retry, bukan error final')
  assert.ok(cabangSafety.includes("status: 'generating'"), 'scene tetap generating selama auto-retry')
  const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/pages/DracinPage.tsx'), 'utf8')
  assert.ok(page.includes("b.error || 'Sedang dibuat ARKX Nxbot…'"), 'UI menampilkan catatan retry saat scene running')
  assert.ok(page.includes('disabled={mergingBatch}'), 'tombol Ulangi Scene Gagal tetap tidak terkunci loading batch')
})

test('P1: kontrak URL sheet = server, hanya https yang terkirim + kurang akurat + urutan cast', () => {
  // http/path/blob/data tidak masuk payload dan tokohnya masuk kurang.
  const hasil = mediaSheetPerSceneDracin(
    [{ cast: ['c2', 'c1', 'c3'] }],
    TOKOH,
    {
      c1: { url: 'https://cdn.example/sari.png', loading: false },
      c2: { url: 'http://cdn.example/rizky.png', loading: false },
      c3: { url: '/api/public/r2-object/videos/nadia.png', loading: false },
    },
    [],
  )
  assert.deepEqual(hasil.mediaByScene, [{ c1: 'https://cdn.example/sari.png' }])
  assert.deepEqual(hasil.kurang, ['Rizky', 'Nadia'], 'tokoh http/path harus diperingatkan sebagai kurang')
  for (const urlBuruk of ['blob:https://arkxmotion-studio.win/abc', 'data:image/png;base64,xx', '//cdn.example/x.png', 'foto-manual']) {
    const buruk = mediaSheetPerSceneDracin([{ cast: ['c1'] }], TOKOH, { c1: urlBuruk }, [])
    assert.deepEqual(buruk.mediaByScene, [{}], `${urlBuruk} tidak boleh terkirim`)
    assert.deepEqual(buruk.kurang, ['Sari'])
  }
  // Urutan record = urutan cast; tokoh tanpa media tidak menggeser urutan lain.
  const urut = mediaSheetPerSceneDracin(
    [{ cast: ['c3', 'c1', 'c2'] }, { cast: ['c3', 'c2', 'c1'] }],
    TOKOH,
    { c1: 'https://cdn.example/sari.png', c2: 'https://cdn.example/rizky.png', c3: 'https://cdn.example/nadia.png' },
    [],
  )
  assert.deepEqual(Object.keys(urut.mediaByScene[0]), ['c3', 'c1', 'c2'])
  assert.deepEqual(Object.keys(urut.mediaByScene[1]), ['c3', 'c2', 'c1'])
  const bolong = mediaSheetPerSceneDracin(
    [{ cast: ['c3', 'c2', 'c1'] }],
    TOKOH,
    { c1: 'https://cdn.example/sari.png', c3: 'https://cdn.example/nadia.png' },
    [],
  )
  assert.deepEqual(Object.keys(bolong.mediaByScene[0]), ['c3', 'c1'], 'tokoh tengah tanpa media tidak menyumbang entri')
  assert.deepEqual(bolong.kurang, ['Rizky'])
  // Foto manual sama: hanya https yang menimpa; manual tidak valid tanpa
  // sheet = kurang, dengan sheet https = sheet yang terkirim.
  const manualBuruk = mediaSheetPerSceneDracin([{ cast: ['c1'] }], TOKOH, {}, [], { c1: 'blob:foto' })
  assert.deepEqual(manualBuruk.mediaByScene, [{}])
  assert.deepEqual(manualBuruk.kurang, ['Sari'])
  const manualJatuhKeSheet = mediaSheetPerSceneDracin(
    [{ cast: ['c1'] }], TOKOH, { c1: 'https://cdn.example/sari.png' }, [], { c1: 'http://cdn.example/foto.jpg' },
  )
  assert.deepEqual(manualJatuhKeSheet.mediaByScene, [{ c1: 'https://cdn.example/sari.png' }])
  assert.deepEqual(manualJatuhKeSheet.kurang, [])
  const manualBagus = mediaSheetPerSceneDracin(
    [{ cast: ['c1'] }], TOKOH, { c1: 'https://cdn.example/sari.png' }, [], { c1: 'https://cdn.example/foto.jpg' },
  )
  assert.deepEqual(manualBagus.mediaByScene, [{ c1: 'https://cdn.example/foto.jpg' }], 'foto manual https menimpa sheet')
})

test('P1: REFERENCE IMAGES hanya tokoh yang medianya benar-benar terkirim', () => {
  const scene3: DracinScene = { ...SCENE, cast: ['c1', 'c2', 'c3'] }
  const bagianRef = (prompt: string) => prompt.slice(prompt.indexOf('REFERENCE IMAGES'), prompt.indexOf('LOCATION (locked'))
  // Sebagian terkirim: hanya Rizky yang didaftar, urutan sesuai daftar.
  const sebagian = susunPromptVideoDracinBaru(scene3, LOKASI, TOKOH, '9:16', ['c2'])
  const refSebagian = bagianRef(sebagian)
  assert.ok(refSebagian.includes('Rizky'), 'tokoh terkirim harus didaftar')
  assert.ok(!refSebagian.includes('Sari') && !refSebagian.includes('Nadia'), 'tokoh tak terkirim tidak boleh didaftar sebagai referensi')
  assert.ok(!sebagian.includes('one character sheet per cast member'), 'klaim sheet per cast tidak boleh muncul bila sebagian')
  assert.ok(refSebagian.includes('Exactly 1 reference image is uploaded'), 'jumlah referensi harus persis')
  assert.ok(refSebagian.includes('NO reference image uploaded'), 'cast tanpa referensi harus dinyatakan')
  // Urutan daftar dihormati (bukan urutan cast).
  const urut = bagianRef(susunPromptVideoDracinBaru(scene3, LOKASI, TOKOH, '9:16', ['c3', 'c1']))
  assert.ok(urut.indexOf('Nadia') < urut.indexOf('Sari'), 'urutan referensi mengikuti daftar terkirim')
  assert.ok(!urut.includes('Rizky'))
  // Kosong: nyatakan tidak ada referensi, tanpa nama tokoh di bagian itu.
  const kosong = susunPromptVideoDracinBaru(scene3, LOKASI, TOKOH, '9:16', [])
  const refKosong = bagianRef(kosong)
  assert.ok(refKosong.includes('REFERENCE IMAGES: none'), 'referensi kosong harus dinyatakan')
  assert.ok(refKosong.includes('NO reference image is uploaded'))
  assert.ok(!/Sari|Rizky|Nadia/.test(refKosong), 'tidak ada tokoh didaftar sebagai referensi')
  assert.ok(!kosong.includes('one character sheet per cast member'))
  // Id bukan cast/tidak dikenal tidak didaftar.
  const asing = bagianRef(susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16', ['c3']))
  assert.ok(asing.includes('REFERENCE IMAGES: none'), 'tokoh di luar cast bukan referensi scene ini')
  // Default lama (tanpa parameter) dipertahankan untuk kompatibilitas.
  const lama = susunPromptVideoDracinBaru(scene3, LOKASI, TOKOH, '9:16')
  assert.ok(lama.includes('one character sheet per cast member'))
  assert.ok(/Sari/.test(bagianRef(lama)) && /Rizky/.test(bagianRef(lama)) && /Nadia/.test(bagianRef(lama)))
})

test('P1: dialog/narasi hanya tanda baca ditolak, normalisasi tidak melahirkan "."', () => {
  assert.equal(teksPunyaKataDracin('.'), false)
  assert.equal(teksPunyaKataDracin('…!?'), false)
  assert.equal(teksPunyaKataDracin('Pergi!'), true)
  const dialogTitik: DracinScene = {
    ...SCENE,
    lines: [
      { who: 'c1', start: 1, end: 3, text: '.', deliveryEn: '' },
      { who: 'c2', start: 4, end: 7, text: 'Aku di sini, menunggu kamu pulang.', deliveryEn: '' },
    ],
  }
  assert.ok(validasiSceneDracin(dialogTitik).some((m) => /baris 1: teks kosong\/tanpa kata/.test(m)), 'dialog "." harus ditolak')
  const narasiTitik: DracinScene = { ...SCENE, narasi: [{ start: 10.5, end: 13, text: '…' }] }
  assert.ok(validasiSceneDracin(narasiTitik).some((m) => /narasi 1: teks kosong\/tanpa kata/.test(m)), 'narasi "…" harus ditolak')
  // Rencana: field teks "." dianggap kosong.
  const rencanaTitik: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s) => (s.no === 2 ? { ...s, aksi: '.', beat: '.' } : s)),
  }
  const masalahRencana = validasiRencanaDracin(rencanaTitik, TOKOH.slice(0, 2))
  assert.ok(masalahRencana.some((m) => /scene 2: aksi fisik kosong/.test(m)), `aksi "." harus ditolak: ${masalahRencana.join('; ')}`)
  assert.ok(masalahRencana.some((m) => /scene 2: beat kosong/.test(m)))
  // potongKata maks 0/kecil dan teks tanda baca tidak menghasilkan ".".
  assert.equal(potongKataDracin('Halo dunia sekarang.', 0), '')
  assert.equal(potongKataDracin('Halo dunia sekarang.', -2), '')
  assert.equal(potongKataDracin('.', 5), '')
  assert.equal(potongKataDracin('…', 3), '')
  assert.equal(potongKataDracin('— — —', 2), '')
  assert.equal(potongKataDracin('Halo dunia sekarang.', 1), 'Halo.')
  // Baris kosong terfilter normalisasi, lalu validasi menolak < 2 baris.
  const ternormalisasi = normalisasiSceneDracin({
    ...SCENE,
    lines: [
      { who: 'c1', start: 1, end: 3, text: '.', deliveryEn: '' },
      { who: 'c2', start: 4, end: 7, text: 'Aku di sini, menunggu kamu pulang.', deliveryEn: '' },
    ],
    narasi: [{ start: 10.5, end: 13, text: '.' }],
  })
  assert.equal(ternormalisasi.lines.length, 1, 'baris "." harus terfilter')
  assert.equal(ternormalisasi.narasi?.length, 0, 'narasi "." harus terfilter')
  const masalah = validasiSceneDracin(ternormalisasi)
  assert.ok(masalah.some((m) => /dialog minimal 2 baris/.test(m)), `sisa 1 baris harus ditolak: ${masalah.join('; ')}`)
  assert.ok(masalah.some((m) => /narasi voice over kosong/.test(m)))
})

test('P1: anti-ngobrol-saja — duduk ngobrol santai di kafe ditolak, konfrontasi di kafe lolos', () => {
  assert.equal(aksiNgobrolSajaDracin('duduk ngobrol santai di kafe'), true, 'kasus audit harus terdeteksi')
  assert.equal(aksiNgobrolSajaDracin('mereka duduk berbincang santai sambil minum kopi'), true)
  assert.equal(aksiNgobrolSajaDracin('they sit and chat casually at a cafe table'), true)
  assert.equal(aksiNgobrolSajaDracin('duduk ngobrol santai di kafe sambil memegang cangkir kopi dan tersenyum'), true, 'memegang cangkir bukan aksi kuat')
  // Kafe sebagai lokasi + aksi fisik kuat = sah.
  for (const aksiKuat of [
    'di kafe Sari berdiri dan menunjukkan dokumen warisan',
    'di kafe Rizky menahan tangan Sari',
    'di kafe Sari menyobek kontrak di depan Rizky',
    'di kafe Sari menunjuk pintu dan pergi',
    'di kafe Rizky berlutut sambil menangis',
    'at the cafe she stands up and shows the letter to him',
  ]) {
    assert.equal(aksiNgobrolSajaDracin(`duduk ngobrol santai, lalu ${aksiKuat}`), false, `konfrontasi kafe harus lolos: ${aksiKuat}`)
  }
  // Validasi rencana menolak scene ngobrol-saja.
  const rencanaNgobrol: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s) => (s.no === 2
      ? { ...s, aksi: 'duduk ngobrol santai di kafe', beat: 'Sari dan Rizky duduk ngobrol santai di kafe membicarakan surat itu.' }
      : s)),
  }
  assert.ok(
    validasiRencanaDracin(rencanaNgobrol, TOKOH.slice(0, 2)).some((m) => /scene 2: aksi\/beat cuma duduk ngobrol santai/.test(m)),
    'rencana ngobrol-saja harus ditolak',
  )
  const rencanaKonfrontasiKafe: DracinRencana = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((s) => (s.no === 2
      ? { ...s, aksi: 'di kafe Sari berdiri menunjukkan dokumen warisan', beat: 'Di kafe Sari menyobek kontrak, Rizky menahan tangannya sambil menangis.' }
      : s)),
  }
  assert.deepEqual(validasiRencanaDracin(rencanaKonfrontasiKafe, TOKOH.slice(0, 2)), [], 'konfrontasi di kafe harus lolos rencana')
  // Validasi scene menolak aksi+beats ngobrol-saja, meloloskan konfrontasi kafe.
  const sceneNgobrol: DracinScene = {
    ...SCENE,
    aksi: 'duduk ngobrol santai di kafe',
    beats: [
      { start: 0, end: 7, en: '{c1} and {c2} sit and chat casually at a cafe table over coffee.' },
      { start: 7, end: 15, en: '{c1} smiles and keeps talking while {c2} listens and nods.' },
    ],
  }
  assert.ok(validasiSceneDracin(sceneNgobrol).some((m) => /cuma duduk ngobrol santai/.test(m)), 'scene ngobrol-saja harus ditolak')
  const sceneKonfrontasiKafe: DracinScene = {
    ...SCENE,
    aksi: 'di kafe Sari berdiri menunjukkan surat warisan lalu pergi',
    beats: [
      { start: 0, end: 2.5, en: 'Wide shot at the cafe: {c1} stands up and shows the folded letter to {c2}.' },
      { start: 2.5, end: 5, en: 'Medium close-up: {c1} points at the letter, staring {c2} down.' },
      { start: 5, end: 7.5, en: 'Close-up reaction: {c2} flinches, tears in his eyes.' },
      { start: 7.5, end: 10, en: 'Insert shot: {c2} grabs {c1} hand over the letter.' },
      { start: 10, end: 12.5, en: 'Over-the-shoulder: {c1} pulls her hand away from {c2}.' },
      { start: 12.5, end: 15, en: 'Extreme close-up: {c1} turns and walks away, held stare.' },
    ],
  }
  assert.deepEqual(validasiSceneDracin(sceneKonfrontasiKafe), [], 'konfrontasi di kafe harus lolos scene')
})

test('P1: sidik tokoh mengikat sheet ke identitas, sheet basi dibuang', () => {
  const sari = TOKOH[0]
  assert.equal(sidikTokohDracin(sari), sidikTokohDracin({ ...sari, nama: '  SARI ', penampilanEn: sari.penampilanEn.replace(/ /g, '  ') }), 'kapital/spasi tidak mengubah sidik')
  assert.notEqual(sidikTokohDracin(sari), sidikTokohDracin({ ...sari, nama: 'Rina' }), 'ganti nama mengubah sidik')
  assert.notEqual(sidikTokohDracin(sari), sidikTokohDracin({ ...sari, outfitEn: 'A red dress.' }), 'ganti outfit mengubah sidik')
  assert.notEqual(sidikTokohDracin(sari), sidikTokohDracin({ ...sari, penampilanEn: 'Short curly hair.' }), 'ganti penampilan mengubah sidik')
  const sidikTersimpan = sidikSemuaTokohDracin(TOKOH)
  // Tokoh c2 diganti outfit setelah sheet dibuat -> sheet-nya basi.
  const tokohBaru = TOKOH.map((t) => (t.id === 'c2' ? { ...t, outfitEn: 'A white casual shirt and jeans.' } : t))
  const tersaring = saringSheetSesuaiTokohDracin(
    {
      c1: 'https://cdn.example/sari.png',
      c2: 'https://cdn.example/rizky.png',
      c3: 'https://cdn.example/nadia.png',
    },
    tokohBaru,
    { c1: sidikTersimpan.c1, c2: sidikTersimpan.c2 },
  )
  assert.deepEqual(tersaring, { c1: 'https://cdn.example/sari.png' }, 'sheet basi (c2) dan tanpa sidik (c3) harus dibuang')
  // URL non-https dibuang walau sidik cocok; loading sidik cocok dipertahankan.
  const campuran = saringSheetSesuaiTokohDracin(
    {
      c1: { url: 'http://cdn.example/sari.png', loading: false },
      c2: { url: '', loading: true },
      c3: { url: 'https://cdn.example/nadia.png', loading: false },
    },
    TOKOH,
    sidikTersimpan,
  )
  assert.deepEqual(Object.keys(campuran), ['c2', 'c3'])
  // Sidik ikut tersimpan dan tidak terhapus penulisan ulang gabung.
  const tersimpan = gabungSheetTersimpanDracin(null, { c1: 'https://cdn.example/sari.png' }, [], { c1: sidikTersimpan.c1, c2: sidikTersimpan.c2 })
  assert.deepEqual(tersimpan.sidik, { c1: sidikTersimpan.c1 }, 'sidik tanpa sheet tidak disimpan')
  const pulih = parseSheetTersimpanDracin(JSON.stringify(tersimpan))
  assert.deepEqual(pulih.sidik, { c1: sidikTersimpan.c1 }, 'sidik pulih setelah reload')
  const ditulisUlang = gabungSheetTersimpanDracin(JSON.stringify(pulih), {}, [])
  assert.deepEqual(ditulisUlang.sidik, { c1: sidikTersimpan.c1 }, 'penulisan ulang tidak menghapus sidik')
})

test('P1: integrasi prompt realistis 4000-10000 karakter, dialog-sentris di depan, audio/negative utuh', () => {
  const tokohRealistis: DracinTokoh[] = [
    { ...TOKOH[0], nama: 'Rina', penampilanEn: 'A 26-year-old Indonesian woman with an oval face, large dark brown eyes, straight black shoulder-length hair with a side part, warm brown skin, a small mole on her left cheek and a slim build.', outfitEn: 'A plain cream blouse with long sleeves, a dark brown ankle-length skirt, flat black shoes and a worn canvas tote bag on her shoulder.' },
    { ...TOKOH[1], nama: 'Bima', penampilanEn: 'A 30-year-old Indonesian man with a square jaw, sharp dark eyes, short neat black hair, light brown skin, a tall broad-shouldered build and a gold wedding ring on his left hand.', outfitEn: 'An expensive dark navy tailored suit, a crisp white shirt with the top button open, a silver wristwatch and polished black leather shoes.' },
    { ...TOKOH[2], nama: 'Bu Ratna', penampilanEn: 'A 58-year-old Indonesian woman with a stern round face, grey-streaked black hair in a tight bun, heavy gold earrings, sharp eyes behind thin glasses and a heavyset build.', outfitEn: 'An elegant maroon kebaya with gold embroidery, a batik sarong skirt, a large gold necklace and a structured handbag held in both hands.' },
  ]
  const ballroom: DracinLokasi = {
    id: 'L1',
    nama: 'Ballroom Hotel Mewah Jakarta',
    descriptionEn: 'A grand luxury hotel ballroom in Jakarta at night with tall crystal chandeliers, round reception tables covered in white linen, gold chiavari chairs, a raised stage with a microphone stand at the far end, floor-to-ceiling windows showing city lights, marble pillars, warm golden lighting and a deep red carpet running down the center aisle toward the stage.',
  }
  const sceneRealistis: DracinScene = {
    no: 5,
    locationId: 'L1',
    cast: ['c1', 'c2', 'c3'],
    beat: 'Rina naik panggung menunjukkan akta perusahaan di depan tamu.',
    purpose: 'konfrontasi puncak',
    emosi: 'malu berubah menjadi marah dan berani, Bu Ratna kaget, Bima panik',
    aksi: 'Rina berdiri di panggung menunjukkan akta perusahaan, Bu Ratna menunjuk marah, Bima berlutut menangis memegang kaki Rina',
    turn: 'akta membuktikan Rina pewaris tunggal perusahaan keluarga',
    narasi: [],
    shotEn: 'Medium close-up at eye level with vertical composition, slow push-in from the red carpet toward the stage, faces large in frame and the chandeliers visible above.',
    blockingEn: '{c1} stands center stage holding the deed with both hands facing the room; {c3} stands screen-left below the stage pointing up at {c1}; {c2} kneels screen-right at the stage steps looking up at {c1}, both listeners keeping their mouths closed.',
    beats: [
      { start: 0, end: 2.5, en: 'Wide shot: {c1} climbs the stage steps holding the folded company deed high, chin raised, while {c3} points at her in disbelief and {c2} freezes beside the red carpet.' },
      { start: 2.5, end: 5, en: 'Medium close-up: {c1} shows the folded deed toward {c3} and {c2}, her hand trembling but her stare cold and steady.' },
      { start: 5, end: 7.5, en: 'Close-up reaction: {c3} steps closer to the stage, mouth closed in shock, clutching her handbag.' },
      { start: 7.5, end: 10, en: 'Insert shot: {c1} hands grip the folded blank deed, chandeliers glittering above the silent ballroom.' },
      { start: 10, end: 12.5, en: 'Over-the-shoulder: {c2} drops to his knees at the steps with tears in his eyes while {c3} backs away pale and silent.' },
      { start: 12.5, end: 15, en: 'Extreme close-up: {c1} holds her cold stare in a held cliffhanger pose.' },
    ],
    lines: [
      { who: 'c1', start: 0, end: 3.2, text: 'Mulai malam ini, perusahaan ini milik saya!', deliveryEn: 'firm and ringing across the ballroom' },
      { who: 'c3', start: 3.6, end: 6.8, text: 'Tidak mungkin! Kamu cuma menantu miskin!', deliveryEn: 'shrill and panicking' },
      { who: 'c2', start: 7.2, end: 10.4, text: 'Rina, tolong maafkan aku, jangan usir kami!', deliveryEn: 'begging through tears' },
    ],
    endStateEn: '{c1} stands center stage holding the deed with both hands, cold stare into camera; {c2} kneels at the steps gripping her skirt hem; {c3} stands pale below the stage, handbag clutched to her chest.',
  }
  assert.deepEqual(validasiSceneDracin(sceneRealistis), [], 'scene realistis harus valid')
  const prompt = susunPromptVideoDracinBaru(sceneRealistis, ballroom, tokohRealistis, '9:16', ['c1', 'c2', 'c3'])
  assert.ok(prompt.length > 4000, `prompt realistis harus > 4000 karakter, dapat ${prompt.length}`)
  assert.ok(prompt.length <= 10000, `prompt realistis harus <= 10000 karakter, dapat ${prompt.length}`)
  const urutan = ['DIALOG LOCK', 'DIALOGUE', 'NARRATOR VOICEOVER', 'SCENE STAGE', 'AUDIO:', 'NEGATIVE PROMPT'].map((penanda) => prompt.indexOf(penanda))
  assert.ok(urutan.every((posisi) => posisi >= 0), 'DIALOG LOCK/DIALOGUE/NARRATOR/STAGE/AUDIO/NEGATIVE harus ada')
  assert.ok(urutan.every((posisi, i) => i === 0 || urutan[i - 1] < posisi), 'urutan prompt dialog-sentris: lock, dialog, narator, panggung, audio, negative')
  for (const baris of sceneRealistis.lines) assert.ok(prompt.includes(`"${baris.text}"`), `dialog utuh: ${baris.text}`)
  assert.ok(prompt.includes('NARRATOR VOICEOVER: none in this scene.'), 'scene tengah tanpa narasi')
  assert.ok(prompt.includes('soft dramatic Indonesian short-drama background score'), 'audio utuh')
  assert.ok(prompt.trimEnd().endsWith('friendly chat.') || prompt.includes('NO cafe, NO coffee shop'), 'negative prompt anti-kafe utuh di akhir')
  assert.ok(prompt.slice(urutan[3]).includes('subtitles'), 'negative prompt tidak terpotong')
})


test('referensi wajah: hanya https + sidik tokoh cocok yang pulih', () => {
  const sidik = sidikSemuaTokohDracin(TOKOH)
  const raw = JSON.stringify({
    images: { c1: 'https://cdn.example/wajah-sari.png', c2: 'blob:lokal', c3: 'https://cdn.example/nadia.png' },
    sidik: { c1: sidik.c1, c2: sidik.c2, c3: 'v1|c3|orang lain||' },
  })
  const hasil = parseReferensiWajahDracin(raw, TOKOH)
  assert.deepEqual(Object.keys(hasil.images), ['c1'])
  assert.equal(hasil.images.c1, 'https://cdn.example/wajah-sari.png')
  // Tokoh diganti nama: referensi lama tidak pulih.
  const tokohBaru = TOKOH.map((t) => t.id === 'c1' ? { ...t, nama: 'Dewi' } : t)
  assert.deepEqual(parseReferensiWajahDracin(raw, tokohBaru).images, {})
})

test('prompt sheet: dengan referensi wajah ada identity lock, tanpa referensi alur lama', () => {
  const cerita = { judul: 'Istri Pewaris', genre: 'Drama', settingEn: 'modern Jakarta', sinopsis: 'Sari dihina.' }
  const dengan = promptSheetKarakterDracin(TOKOH[0], cerita, true)
  assert.ok(dengan.includes('IDENTITY LOCK'), 'identity lock harus ada bila ada foto referensi')
  assert.ok(dengan.includes('SAME face'), 'wajah harus sama dengan foto referensi')
  assert.ok(dengan.includes('three full-body views'), 'layout sheet pose tetap')
  const tanpa = promptSheetKarakterDracin(TOKOH[0], cerita)
  assert.ok(!tanpa.includes('IDENTITY LOCK'), 'tanpa referensi tidak boleh mengklaim foto terlampir')
})

test('validasi rencana: bible luka/musuh/tenggat/janji wajib', () => {
  const kurang = validasiRencanaDracin({ ...RENCANA, lukaTokoh: '', musuhDekat: '', acaraTenggat: '', janjiCerita: '' }, TOKOH.slice(0, 2))
  for (const label of ['luka_tokoh', 'musuh_dekat', 'acara_tenggat', 'janji_cerita']) {
    assert.ok(kurang.some((m) => m.includes(label)), `bible ${label} kosong harus ditolak: ${kurang.join('; ')}`)
  }
})

test('validasi rencana: opening tanpa perkenalan/petunjuk rahasia ditolak', () => {
  const tanpa = {
    ...RENCANA,
    scenes: RENCANA.scenes.map((sc) => sc.no === 1 ? { ...sc, perkenalan: '', petunjukRahasia: '' } : sc),
  }
  const masalah = validasiRencanaDracin(tanpa, TOKOH.slice(0, 2))
  assert.ok(masalah.some((m) => /scene 1: perkenalan kosong/.test(m)), masalah.join('; '))
  assert.ok(masalah.some((m) => /scene 1: petunjuk_rahasia kosong/.test(m)), masalah.join('; '))
})

test('prompt rencana+scene: ritme opening jelas dan rahasia penonton duluan', () => {
  const cerita = { judul: 'Istri Pewaris', genre: 'Drama', settingEn: 'modern Jakarta', sinopsis: 'Sari dihina mertua.' }
  const rencana = promptRencanaDracin(cerita, TOKOH.slice(0, 2))
  assert.ok(rencana.includes('luka_tokoh') && rencana.includes('musuh_dekat') && rencana.includes('acara_tenggat') && rencana.includes('janji_cerita'))
  assert.ok(rencana.includes('perkenalan') && rencana.includes('petunjuk_rahasia'))
  assert.ok(/penonton.*paham siapa|siapa\/relasi\/lokasi\/taruhan/.test(rencana), 'opening wajib jelas siapa/relasi/lokasi/taruhan')
  assert.ok(!rencana.includes('Bukan perkenalan'), 'larangan perkenalan lama harus dicabut')
  const scene = promptSceneDracin(cerita, TOKOH.slice(0, 2), RENCANA, [1], '')
  assert.ok(scene.includes('SCENE 1 KHUSUS'), 'aturan opening scene 1 harus sampai penulis scene')
  assert.ok(scene.includes('petunjuk_rahasia_penonton'), 'petunjuk rahasia rencana harus diteruskan')
})

test('prompt video scene 1: opening clarity + petunjuk hanya penonton', () => {
  const scene1 = { ...SCENE, perkenalan: RENCANA.scenes[0].perkenalan, petunjukRahasia: RENCANA.scenes[0].petunjukRahasia }
  const prompt = susunPromptVideoDracinBaru(scene1, LOKASI, TOKOH, '9:16', ['c1', 'c2'])
  assert.ok(prompt.includes('OPENING CLARITY'), 'blok opening clarity harus ada di scene 1')
  assert.ok(prompt.includes('Audience-only secret clue'), 'petunjuk rahasia hanya penonton')
  assert.ok(prompt.includes('nama Sari di amplop'), 'isi petunjuk rahasia harus masuk prompt')
  assert.ok(prompt.length <= 10000, `prompt scene 1 ${prompt.length} karakter melebihi batas 10.000`)
  const scene2 = susunPromptVideoDracinBaru({ ...scene1, no: 2 }, LOKASI, TOKOH, '9:16', ['c1', 'c2'])
  assert.ok(!scene2.includes('OPENING CLARITY'), 'opening clarity hanya scene 1')
})

test('master microdrama: prompt video 6 frame bersih hard cut, speaker lock, audio 0, ducking', () => {
  assert.equal(DRACIN_JUMLAH_FRAME, 6)
  assert.equal(DRACIN_MAKS_NARASI, 1)
  const prompt = susunPromptVideoDracinBaru({ ...SCENE, no: 6 }, LOKASI, TOKOH, '9:16')
  for (const penanda of [
    'MASTER STORYBOARD', 'exactly 6 clean storyboard frames',
    'visually VERY different', 'NO text or caption',
    'HARD CUT at', 'NEVER morph, dissolve, crossfade',
    'Frame 1 (0–', 'Frame 6 (', 'wide establishing shot',
    'extreme close-up closing reaction',
    'maximum 4 lines', 'ONLY the exact words inside the quotes',
    'SPEAKER LOCK', 'keeps the mouth closed', 'NO off-screen voices',
    'Nobody speaks while crying or sobbing',
    'maximum 1 line, 1 sentence only', 'NOBODY lip-syncs the voiceover',
    'native Bahasa Indonesia', 'NO subtitles',
    'CLOSING EXPRESSION (scene 6, Frame 6)', 'chin raised', 'dry eyes', 'no tears',
    'slow and steady', 'no morph, warp or stretch',
    'Shop signs and glass lettering stay blurred and completely unreadable',
    'a stamp or seal ONLY pressed on a paper document',
    'never on skin, a hand or any body part',
    'documents blank, folded or face-down',
    'sound starts at second 0', 'NO silent intro',
    'ducked FAR below the voices', 'ducked further under every spoken line',
  ]) {
    assert.ok(prompt.includes(penanda), `prompt master harus memuat: ${penanda}`)
  }
  assert.ok(!/Single take|no cuts/i.test(prompt), 'aturan one-take lama harus hilang')
  // Closing tegas hanya scene 6, bukan scene lain.
  const bukanEnam = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(!bukanEnam.includes('CLOSING EXPRESSION'), 'closing tegas khusus scene 6')
})

test('master microdrama: normalisasi beats <6 dibelah, >6 digabung utuh, suara mulai 0', () => {
  const sedikit = normalisasiSceneDracin({
    ...SCENE,
    beats: [{ start: 0, end: 15, en: '{c1} stands and shows the folded letter to {c2}.' }],
    lines: [
      { who: 'c1', start: 4, end: 7, text: 'Surat ini milik saya.', deliveryEn: '' },
      { who: 'c2', start: 8, end: 11, text: 'Tidak mungkin, itu bohong!', deliveryEn: '' },
    ],
    narasi: [{ start: 12, end: 14, text: 'Malam ini semua berubah.' }],
  })
  assert.equal(sedikit.beats.length, 6)
  assert.ok(sedikit.beats.every((b) => b.en.includes('shows the folded letter')), 'belahan tidak mengarang aksi baru')
  assert.equal(sedikit.lines[0].start, 0, 'dialog pertama digeser ke detik 0')
  assert.deepEqual(validasiSceneDracin(sedikit), [])

  const banyak = normalisasiSceneDracin({
    ...SCENE,
    beats: Array.from({ length: 8 }, (_, i) => ({ start: i * 1.875, end: (i + 1) * 1.875, en: `Aksi unik nomor ${i + 1} terlihat jelas.` })),
  })
  assert.equal(banyak.beats.length, 6, '8 beats digabung jadi 6 frame')
  const gabungan = banyak.beats.map((b) => b.en).join(' ')
  for (let i = 1; i <= 8; i++) assert.ok(gabungan.includes(`nomor ${i}`), `teks beat ${i} tidak boleh hilang saat digabung`)
  // Kontigu 0→15 dan tiap frame minimal ~1 detik.
  assert.equal(banyak.beats[0].start, 0)
  assert.equal(banyak.beats[5].end, 15)
  banyak.beats.forEach((b, i) => {
    if (i > 0) assert.ok(Math.abs(b.start - banyak.beats[i - 1].end) <= 0.11, 'frame kontigu')
    assert.ok(b.end - b.start >= 0.99, `frame ${i + 1} minimal 1 detik`)
  })
})

test('master microdrama: validasi menolak beats bukan 6, narasi >1, suara tidak mulai 0', () => {
  const tigaFrame: DracinScene = { ...SCENE, beats: SCENE.beats.slice(0, 3) }
  assert.ok(validasiSceneDracin(tigaFrame).some((m) => /tepat 6 frame storyboard/.test(m)))
  const narasiBanyak: DracinScene = {
    ...SCENE,
    narasi: [
      { start: 7.3, end: 8.5, text: 'Satu kalimat pembuka.' },
      { start: 8.9, end: 10.1, text: 'Kalimat kedua di tengah.' },
      { start: 10.5, end: 11.7, text: 'Kalimat ketiga penutup.' },
    ],
  }
  assert.ok(validasiSceneDracin(narasiBanyak).some((m) => /narasi maksimal 1/.test(m)))
  const hening: DracinScene = {
    ...SCENE,
    lines: SCENE.lines.map((l) => ({ ...l, start: l.start + 2, end: l.end + 2 })),
    narasi: [{ start: 12, end: 14, text: 'Malam ini semua berubah.' }],
  }
  assert.ok(validasiSceneDracin(hening).some((m) => /mulai di detik 0 tanpa intro hening/.test(m)))
})

test('master microdrama: prompt rencana + scene membawa pakem 6 frame hard cut', () => {
  const cerita = { judul: 'Istri Pewaris', genre: 'Drama', settingEn: 'modern Jakarta', sinopsis: 'Sari dihina mertua.' }
  const rencana = promptRencanaDracin(cerita, TOKOH.slice(0, 2))
  const scene = promptSceneDracin(cerita, TOKOH.slice(0, 2), RENCANA, [6], '')
  for (const prompt of [rencana, scene]) {
    for (const penanda of [
      'MASTER MICRODRAMA', 'storyboard BERSIH tepat 6 frame',
      'SANGAT berbeda', 'TIDAK ada teks/caption',
      'HARD CUT', 'BUKAN morph, dissolve, fade, atau one continuous shot',
      'Narasi voiceover MAKS 1', 'Dialog 3-4 baris',
      'HANYA kata persis', 'Speaker lock', 'mulut tokoh lain tertutup',
      'TIDAK di-lip-sync', 'Tidak bicara sambil menangis',
      'Tanpa suara luar layar', 'tanpa subtitle',
      'Audio mulai detik 0 tanpa intro hening', 'musik ducking jauh di bawah suara',
      'papan toko/kaca blur tidak terbaca',
      'cap/stempel hanya di kertas', 'dokumen kosong/terlipat',
      'dagu tegak, mata kering tanpa air mata',
      'tanpa morph/warp wajah',
    ]) {
      assert.ok(prompt.includes(penanda), `prompt Gemini harus memuat: ${penanda}`)
    }
    assert.ok(!/SATU shot sinambung|Satu take: tanpa cut/.test(prompt), 'aturan one-shot lama harus hilang')
  }
  assert.ok(scene.includes('TEPAT 6 item'), 'penulis scene wajib tepat 6 beats/frame')
  assert.ok(scene.includes('beats 6 frame 0-2,5'), 'template cut list per detik harus ada')
  assert.ok(scene.includes('suara pertama WAJIB mulai tepat di 0'), 'template suara mulai 0')
})

test('safety cultivator: pedang/duel/racun/ancaman mati dilembutkan sejak awal + level 5 dialog saja', () => {
  const asli = 'Lin Feng draws his sword for a duel. Zhao Tianba threatens poison. "Sampah sekte, berlutut atau mati!" He will kill his enemy in battle.'
  const aman = amankanPromptAwalDracin(asli)
  assert.ok(!/\b(sword|duel|poison|kill|enemy|battle)\b/i.test(aman), aman)
  assert.ok(!/sampah sekte|berlutut|mati/i.test(aman), aman)
  let p = aman
  for (const level of [1, 2, 3, 4, 5] as const) p = lembutkanPromptSafetyDracin(p, level)
  assert.ok(p.includes('FINAL SAFE STAGING OVERRIDE'))
  assert.ok(p.includes('"'), 'dialog dipertahankan')
  assert.ok(!/\b(sword|duel|poison|kill|battle|pedang|racun)\b/i.test(p), p)
})


test('regresi 27Des: placeholder dialog/narasi diganti nama, dialog lock pertama', () => {
  const scene: DracinScene = {
    ...SCENE,
    narasi: [{ start: 12.5, end: 14.5, text: 'Cahaya pusaka kini patuh pada {c1}.' }],
    lines: [
      { who: 'c2', start: 0, end: 4, text: 'Jangan asal tuduh, {c3}! Dia tidak bersalah.' },
      { who: 'c3', start: 4.5, end: 9, text: 'Mundur, atau kau akan ikut dihukum bersamanya.' },
    ],
  }
  const prompt = susunPromptVideoDracinBaru(scene, LOKASI, TOKOH, '9:16')
  assert.ok(!/\{c[123]\}/.test(prompt), 'placeholder mentah tidak boleh terkirim')
  assert.ok(prompt.startsWith('DIALOG LOCK'), 'dialog lock baris pertama')
  assert.ok(prompt.indexOf('DIALOGUE') < prompt.indexOf('SCENE STAGE'), 'dialog sebelum visual')
  assert.ok(prompt.includes('first spoken word is "Jangan"'), 'kata pertama dikunci')
  assert.ok(!/dihukum/.test(prompt), 'hukuman dilembutkan sejak prompt pertama')
})

test('regresi 27Des: state retry safety/dialog dipersist untuk resume restart', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const worker = readFileSync(path.join(root, 'server/lib/animasiWorker.ts'), 'utf8')
  const db = readFileSync(path.join(root, 'server/db.ts'), 'utf8')
  assert.ok(db.includes('upaya_safety') && db.includes('prompt_override'), 'kolom state retry ada')
  assert.ok(worker.includes('upaya_safety: upayaSafety + 1, upaya_dialog: upayaDialog, prompt_override: promptLembut'), 'retry safety dipersist sebelum rekursi')
  assert.ok(worker.includes('scene.prompt_override'), 'resume membaca prompt tersimpan')
})

test('alur jelas: prompt ide/rencana/scene/video membawa pemicu, sebab-akibat, rahasia berlapis, visual bersih', () => {
  const ide = promptIdeCeritaDracin({ kataKunci: 'CEO dipaksa nikah' })
  assert.ok(ide.includes('PEMICU VISUAL') && ide.includes('RAHASIA BERLAPIS') && ide.includes('KESENJANGAN PENGETAHUAN'))
  assert.ok(ide.includes('CEO dipaksa kakek/keluarga menikah') && ide.includes('jangan menyalin tokoh/dialog'))
  assert.ok(DRACIN_TROPE_KATALOG[0].id === 'ceo-dipaksa-nikah')
  const cerita = { judul: 'Istri Kecil CEO', genre: 'Romansa CEO', settingEn: 'modern Jakarta mansion', sinopsis: 'CEO dipaksa menikah, istri diremehkan keluarga.' }
  const rencanaPrompt = promptRencanaDracin(cerita, TOKOH.slice(0, 2))
  for (const kunci of ['lapisan_rahasia', 'pemicu_visual', 'perubahan', 'mengulang kata kunci "keluar"']) {
    assert.ok(rencanaPrompt.includes(kunci), `prompt rencana memuat ${kunci}`)
  }
  const scenePrompt = promptSceneDracin(cerita, TOKOH.slice(0, 2), RENCANA, [1, 2, 3], '')
  assert.ok(scenePrompt.includes('DIALOG BERSABAB') && scenePrompt.includes('pemicu_visual terlihat jelas'))
  assert.ok(scenePrompt.includes(RENCANA.scenes[0].pemicuVisual), 'pemicu rencana diteruskan ke penulis scene')
  assert.ok(scenePrompt.includes('Lapisan rahasia'), 'jadwal lapisan diteruskan ke penulis scene')
  const video = susunPromptVideoDracinBaru(
    { ...SCENE, pemicuVisual: 'Ponsel di meja berdering, nama kakek muncul di layar.', perubahan: 'Sari tahu kakek yang memaksa pernikahan ini.' },
    LOKASI, TOKOH.slice(0, 2), '9:16',
  )
  assert.ok(video.includes('CAUSE AND EFFECT LOCK') && video.includes('nobody suddenly starts talking'))
  assert.ok(video.includes('Ponsel di meja berdering'), 'pemicu spesifik masuk prompt video')
  assert.ok(video.includes('faces/upper bodies dominant') && video.includes('bright clean light'))
  assert.ok(video.includes('eyelines at the speaker/trigger'))
})

test('alur jelas: validasi rencana menolak scene tanpa pemicu/perubahan, tanpa lapisan, dan lompatan alur', () => {
  assert.deepEqual(validasiRencanaDracin(RENCANA, TOKOH.slice(0, 2)), [], 'rencana berantai tetap lolos')
  const tanpaPemicu: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 2 ? { ...sc, pemicuVisual: '' } : sc) }
  assert.ok(validasiRencanaDracin(tanpaPemicu, TOKOH.slice(0, 2)).some((m) => /scene 2: pemicu_visual kosong/.test(m)))
  const tanpaPerubahan: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 4 ? { ...sc, perubahan: '' } : sc) }
  assert.ok(validasiRencanaDracin(tanpaPerubahan, TOKOH.slice(0, 2)).some((m) => /scene 4: perubahan kosong/.test(m)))
  const tanpaLapisan: DracinRencana = { ...RENCANA, lapisanRahasia: '' }
  assert.ok(validasiRencanaDracin(tanpaLapisan, TOKOH.slice(0, 2)).some((m) => /lapisan_rahasia kosong/.test(m)))
  const lompat: DracinRencana = { ...RENCANA, scenes: RENCANA.scenes.map((sc) => sc.no === 3 ? { ...sc, masuk: 'Besoknya di pasar tradisional yang ramai sekali.' } : sc) }
  assert.ok(validasiRencanaDracin(lompat, TOKOH.slice(0, 2)).some((m) => /scene 3: masuk tidak menyambung keluar scene 2/.test(m)))
})


test('kualitas dracin Indonesia: dialog padat 4 baris, narasi hanya bingkai, voice lock + visual premium', () => {
  const sceneTengah: DracinScene = {
    ...SCENE,
    no: 3,
    narasi: [],
    lines: [
      { who: 'c1', start: 0, end: 2.8, text: 'Surat ini membuktikan aku pewarisnya!', deliveryEn: 'furious, controlled' },
      { who: 'c2', start: 3.2, end: 6, text: 'Kamu tidak tahu bahaya di baliknya.', deliveryEn: 'cold warning' },
      { who: 'c1', start: 6.4, end: 9.2, text: 'Bahaya apa? Kamu yang merebut hakku!', deliveryEn: 'accusing' },
      { who: 'c2', start: 9.6, end: 12.8, text: 'Dewan menunggu. Sekali melangkah, tidak bisa mundur.', deliveryEn: 'grave' },
    ],
  }
  assert.deepEqual(validasiSceneDracin(sceneTengah), [], 'scene tengah tanpa narasi dengan 4 baris dialog harus valid')
  const prompt = susunPromptVideoDracinBaru(sceneTengah, LOKASI, TOKOH, '9:16')
  for (const penanda of ['VOICE LOCK', 'exact same Indonesian voice in every scene', 'premium micro-drama production value', 'glamorous status-contrast', 'upscale Indonesian sets', 'shallow depth of field', '85mm reaction close-ups']) {
    assert.ok(prompt.includes(penanda), `prompt kualitas harus memuat: ${penanda}`)
  }
  const cerita = { judul: 'Istri Pewaris', genre: 'Drama', settingEn: 'modern Jakarta', sinopsis: 'Sari dihina mertua.' }
  const promptScene = promptSceneDracin(cerita, TOKOH.slice(0, 2), RENCANA, [3], '')
  assert.ok(promptScene.includes('scene 2-5 array kosong'), 'narasi scene tengah harus dikosongkan')
  assert.ok(promptScene.includes('DIALOG ADALAH MESINNYA'), 'dialog harus jadi mesin cerita')
})




test('cut list sinkron dialog: cut hanya di jeda antar-baris, reaksi di jeda, closing sesudah suara terakhir', () => {
  const suara = [
    { start: 0, end: 2.8 }, { start: 3.2, end: 6 }, { start: 6.4, end: 9.2 }, { start: 9.6, end: 12.8 },
  ]
  const batas = jadwalFrameSinkronDialogDracin(suara, 15)
  assert.equal(batas.length, 7)
  assert.equal(batas[0], 0)
  assert.equal(batas[6], 15)
  for (let i = 1; i < 6; i++) {
    assert.ok(batas[i] - batas[i - 1] >= 1, `frame ${i} minimal 1 dtk`)
    assert.ok(!suara.some((x) => batas[i] > x.start + 0.01 && batas[i] < x.end - 0.01),
      `cut ${batas[i]} tidak boleh di tengah kalimat`)
  }
  // Frame 3 (reaksi, mulai batas[2]) dan 4 (insert, batas[3]) tidak mulai
  // tepat saat baris berikutnya bicara — mereka duduk di jeda.
  assert.ok(!suara.some((x) => Math.abs(x.start - batas[2]) < 0.01), 'frame reaksi mulai di jeda')
  assert.ok(batas[5] >= 12.8, 'frame closing sesudah suara terakhir')
  // Normalisasi memakai jadwal sinkron yang sama untuk beats.
  const scene = normalisasiSceneDracin({
    ...SCENE, no: 3, narasi: [],
    lines: [
      { who: 'c1', start: 0, end: 2.8, text: 'Surat ini membuktikan aku pewarisnya!', deliveryEn: 'firm' },
      { who: 'c2', start: 3.2, end: 6, text: 'Tidak mungkin, kamu pasti memalsukannya!', deliveryEn: 'shocked' },
      { who: 'c1', start: 6.4, end: 9.2, text: 'Baca namanya baik-baik, itu namaku.', deliveryEn: 'cold' },
      { who: 'c2', start: 9.6, end: 12.8, text: 'Kalau begitu rapat dewan malam ini milikmu.', deliveryEn: 'defeated' },
    ],
  })
  assert.equal(scene.beats.length, 6)
  const jendela = scene.lines.map((l) => ({ start: l.start, end: l.end }))
  for (const b of scene.beats.slice(1)) {
    assert.ok(!jendela.some((x) => b.start > x.start + 0.01 && b.start < x.end - 0.01),
      `beat mulai ${b.start} tidak boleh memotong tengah dialog`)
  }
  assert.deepEqual(validasiSceneDracin(scene), [])
})

test('narasi: hanya scene 1/6, 1 kalimat; scene tengah dibuang, validator menolak mentah', () => {
  const tengah = normalisasiSceneDracin({ ...SCENE, no: 4 })
  assert.deepEqual(tengah.narasi, [], 'narasi scene 4 dibuang normalisasi')
  assert.ok(validasiSceneDracin({ ...SCENE, no: 4 }).some((m) => /narasi hanya boleh di scene 1 dan 6/.test(m)))
  const duaKalimat = { ...SCENE, narasi: [{ start: 10.5, end: 13, text: 'Tiga tahun ia dihina. Malam ini semua berubah.' }] }
  assert.ok(validasiSceneDracin(duaKalimat).some((m) => /maksimal 1 kalimat/.test(m)))
  const dinormalisasi = normalisasiSceneDracin(duaKalimat)
  assert.equal(dinormalisasi.narasi!.length, 1)
  assert.ok(!dinormalisasi.narasi![0].text.includes('Malam ini'), 'kalimat kedua narasi dibuang')
  const duaBaris = { ...SCENE, narasi: [...SCENE.narasi!, { start: 13.4, end: 14.4, text: 'Semua akan berubah.' }] }
  assert.ok(validasiSceneDracin(duaBaris).some((m) => /narasi maksimal 1 baris/.test(m)))
  // Scene 1: narasi pembuka maks 5 kata, anggaran dialog tetap ≥24 kata.
  const s1 = normalisasiSceneDracin({
    ...SCENE,
    narasi: [{ start: 0, end: 3, text: 'Tiga tahun lamanya ia dihina mertuanya setiap hari.' }],
    lines: [
      { who: 'c3', start: 3.4, end: 6, text: 'Parasit miskin seperti kamu tidak pantas tinggal di keluarga ini!', deliveryEn: 'shouting' },
      { who: 'c1', start: 6.4, end: 9, text: 'Suatu hari Ibu akan menyesal menghina saya seperti ini.', deliveryEn: 'trembling' },
      { who: 'c3', start: 9.4, end: 12, text: 'Pergi sekarang juga dari rumah ini sebelum pengawal datang!', deliveryEn: 'cold' },
      { who: 'c1', start: 12.4, end: 14.4, text: 'Baik, dengar kata-kataku, rumah ini milikku!', deliveryEn: 'firm' },
    ],
    cast: ['c1', 'c3'],
  })
  assert.ok(hitungKataDracin(s1.narasi![0].text) <= 5, 'narasi pembuka maks 5 kata')
  const kataDialog = s1.lines.reduce((n, l) => n + hitungKataDracin(l.text), 0)
  assert.ok(kataDialog >= 22, `dialog scene 1 tidak terpangkas narasi (anggaran 24), dapat ${kataDialog} kata`)
})

test('dialog maks 12 kata per baris: normalisasi memotong adil, validator menolak mentah', () => {
  assert.equal(DRACIN_MAKS_KATA_PER_BARIS_DIALOG, 12)
  const panjang = 'Kamu itu cuma menantu miskin yang tidak pantas tinggal di rumah keluarga besar ini selamanya!'
  const mentah: DracinScene = {
    ...SCENE, no: 3, narasi: [],
    lines: [
      { who: 'c2', start: 0, end: 6, text: panjang, deliveryEn: 'shouting' },
      { who: 'c1', start: 6.4, end: 10, text: 'Suatu hari Bapak akan menyesal.', deliveryEn: 'trembling' },
    ],
  }
  assert.ok(validasiSceneDracin(mentah).some((m) => /maksimal 12 kata per baris/.test(m)))
  const hasil = normalisasiSceneDracin(mentah)
  for (const l of hasil.lines) {
    assert.ok(hitungKataDracin(l.text) <= 12, `baris "${l.text}" maks 12 kata`)
  }
  assert.deepEqual(validasiSceneDracin(hasil), [])
  // Alokasi adil: 4 baris panjang, baris reveal terakhir tidak habis.
  const padat = normalisasiSceneDracin({
    ...SCENE, no: 5, narasi: [],
    lines: [0, 1, 2, 3].map((i) => ({
      who: i % 2 ? 'c1' : 'c2', start: i * 3.4, end: i * 3.4 + 3,
      text: 'Kata satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas duabelas.',
      deliveryEn: 'firm',
    })),
  })
  assert.ok(padat.lines.every((l) => hitungKataDracin(l.text) >= 6),
    `semua baris kebagian kata, dapat ${padat.lines.map((l) => hitungKataDracin(l.text)).join(',')}`)
})
