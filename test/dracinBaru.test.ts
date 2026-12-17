import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  DRACIN_DURASI_SCENE,
  DRACIN_JUMLAH_SCENE,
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
  type DracinTokoh,
  type DracinLokasi,
  type DracinScene,
  type DracinRencana,
} from '../src/lib/dracinBaru.js'

/**
 * Dracin baru (rebuild dari nol, struktur BBU): lokasi dikunci, garis
 * waktu beats 0→15, dialog ber-timestamp, satu pembicara dalam satu
 * waktu, lip sync otomatis dari model video. Tanpa TTS terpisah, tanpa
 * pemisahan suara per tokoh.
 */

const TOKOH: DracinTokoh[] = [
  {
    id: 'c1', nama: 'Lin Wan', namaZh: '林晚', peran: 'Pewaris konglomerat', umur: 24,
    sifat: ['tegas', 'penyayang'],
    penampilanEn: 'A 24-year-old Han Chinese woman with an oval face, large dark eyes, straight black shoulder-length hair, fair skin and a slim build.',
    outfitEn: 'A beige wool coat over a white blouse, dark trousers and low heels.',
  },
  {
    id: 'c2', nama: 'Chen Hao', namaZh: '陈浩', peran: 'CEO dingin', umur: 28,
    sifat: ['dingin', 'protektif'],
    penampilanEn: 'A 28-year-old Han Chinese man with a square jaw, sharp eyes, short black hair, tall and broad-shouldered.',
    outfitEn: 'A dark navy tailored suit, white shirt, no tie, black leather shoes.',
  },
  {
    id: 'c3', nama: 'Mei Ling', namaZh: '梅玲', peran: 'Sahabat Lin Wan', umur: 23,
    sifat: ['ceria', 'setia'],
    penampilanEn: 'A 23-year-old Han Chinese woman with a round face, bright eyes, long wavy black hair and a warm smile.',
    outfitEn: 'A red knitted sweater, blue jeans and white sneakers.',
  },
]

const LOKASI: DracinLokasi = {
  id: 'L1',
  nama: 'Kafe Senja',
  descriptionEn: 'A small cozy cafe in Shanghai with warm wooden tables, a glass window facing the street, soft evening light through the glass, and a counter with jars of coffee beans at the back.',
}

const SCENE: DracinScene = {
  no: 1,
  locationId: 'L1',
  cast: ['c1', 'c2'],
  beat: 'Lin Wan menatap Chen Hao di kafe.',
  purpose: 'Hook',
  shotEn: 'Medium two-shot, eye level, slow push-in.',
  blockingEn: '{c1} sits screen-left facing {c2}, who stands screen-right and looks at {c1}.',
  beats: [
    { start: 0, end: 5, en: '{c1} looks up from her coffee cup and meets {c2} eyes.' },
    { start: 5, end: 10, en: '{c2} takes a step closer and places a letter on the table.' },
    { start: 10, end: 15, en: '{c1} opens the letter, her hands trembling, and looks at {c2} in shock.' },
  ],
  lines: [
    { who: 'c1', start: 1, end: 4, text: 'Kamu lagi di mana selama ini?', deliveryEn: 'quiet and trembling' },
    { who: 'c2', start: 5, end: 8.5, text: 'Aku di sini, menunggu kamu pulang.', deliveryEn: 'calm and firm' },
  ],
  endStateEn: '{c1} holds the letter with both hands, tears in her eyes, looking at {c2}.',
}

const RENCANA: DracinRencana = {
  logline: 'Pewaris yang disembunyikan bertemu CEO yang menyimpan surat keluarga.',
  pertanyaanInti: 'Siapa pewaris sebenarnya dan kenapa surat itu disembunyikan?',
  kebenaranTersembunyi: 'Lin Wan pewaris sebenarnya; Chen Hao tahu, Lin Wan belum tahu.',
  janjiHook: 'Isi surat keluarga akan mengubah status Lin Wan.',
  setupPayoff: 'Surat keluarga ditanam scene 1, jadi bukti pengakuan scene 5.',
  payoff: 'Lin Wan mengambil alih perusahaan dan memilih tetap bersama Chen Hao.',
  locations: [LOKASI],
  scenes: [
    { no: 1, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Lin Wan menatap Chen Hao di kafe, surat keluarga di meja.', purpose: 'hook dingin', masuk: 'Lin Wan menuntut jawaban soal keluarganya.', infoBaru: 'Chen Hao menyimpan surat keluarga Lin Wan.', keluar: 'Lin Wan memegang surat, belum berani membuka.' },
    { no: 2, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Chen Hao melarang Lin Wan membuka surat itu sekarang.', purpose: 'eskalasi', masuk: 'Lin Wan memegang surat, belum berani membuka.', infoBaru: 'Membuka surat sekarang membahayakan Lin Wan.', keluar: 'Lin Wan membuka surat karena merasa dibohongi.' },
    { no: 3, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Isi surat membalik makna: nama Lin Wan adalah pewaris.', purpose: 'twist', masuk: 'Lin Wan membuka surat karena merasa dibohongi.', infoBaru: 'Nama Lin Wan tercatat sebagai pewaris.', keluar: 'Lin Wan menuduh Chen Hao merebut haknya.' },
    { no: 4, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Konfrontasi: Lin Wan menuntut Chen Hao pergi.', purpose: 'konfrontasi', masuk: 'Lin Wan menuduh Chen Hao merebut haknya.', infoBaru: 'Chen Hao menolak pergi tanpa menjelaskan alasannya.', keluar: 'Lin Wan memberi pilihan: jujur sekarang atau selesai.' },
    { no: 5, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Chen Hao mengaku menyembunyikan kebenaran demi melindungi Lin Wan.', purpose: 'pengakuan', masuk: 'Lin Wan memberi pilihan: jujur sekarang atau selesai.', infoBaru: 'Chen Hao menyembunyikan surat atas pesan ibu Lin Wan.', keluar: 'Lin Wan memutuskan mengambil haknya.' },
    { no: 6, locationId: 'L1', cast: ['c1', 'c2'], beat: 'Lin Wan menyatakan mengambil alih perusahaan, lalu telepon dewan masuk.', purpose: 'payoff cliffhanger', masuk: 'Lin Wan memutuskan mengambil haknya.', infoBaru: 'Dewan perusahaan menuntut Lin Wan datang malam ini.', keluar: 'Lin Wan menggenggam surat dan menatap Chen Hao.' },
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
  assert.ok(prompt.includes('ONE continuous 15-second shot'), 'durasi harus 15 detik')
  assert.ok(prompt.includes('aspect ratio 9:16'), 'rasio harus masuk prompt')
})

test('prompt video: dialog ber-timestamp + aturan pembicara, tanpa video bisu', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('1–4 s: Lin Wan speaks'), 'baris dialog harus ber-timestamp')
  assert.ok(prompt.includes('Kamu lagi di mana selama ini?'), 'teks dialog harus masuk prompt')
  assert.ok(prompt.includes('SPEAKER RULE'), 'aturan pembicara harus ada')
  assert.ok(prompt.includes("only that speaker's lips move"), 'hanya pembicara yang bibirnya bergerak')
  assert.ok(prompt.includes('keeps the mouth closed'), 'pendengar mulutnya tertutup')
  assert.ok(!/no spoken dialogue/i.test(prompt), 'prompt Dracin tidak boleh memerintahkan video bisu')
  assert.ok(!/no narration/i.test(prompt), 'prompt Dracin tidak boleh melarang bicara')
})

test('prompt video: hanya tokoh cast adegan itu yang disebut', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('Lin Wan'), 'tokoh cast harus disebut')
  assert.ok(prompt.includes('Chen Hao'), 'tokoh cast harus disebut')
  assert.ok(!prompt.includes('Mei Ling'), 'tokoh di luar cast tidak boleh muncul')
  assert.ok(!prompt.includes('{c3}'), 'placeholder tokoh luar cast tidak boleh muncul')
  assert.ok(prompt.includes('ON SCREEN: only Lin Wan and Chen Hao'), 'hanya cast yang tampil di layar')
})

test('prompt video: ada negative prompt + audio hanya dialog dan suara alam', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('NEGATIVE PROMPT'), 'negative prompt harus ada')
  assert.ok(prompt.includes('ABSOLUTELY NO MUSIC'), 'musik harus dilarang keras')
  assert.ok(prompt.includes('AUDIO: only the spoken lines above'), 'audio hanya dialog + suara alam')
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
      { start: 0, end: 5, en: 'Aksi pertama.' },
      { start: 7, end: 15, en: 'Aksi kedua dengan jeda.' },
    ],
  }
  const masalah = validasiSceneDracin(rusak)
  assert.ok(masalah.some((m) => /beat 2 harus mulai di 5/.test(m)), `gap beats harus ditolak, dapat: ${masalah.join('; ')}`)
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
    lines: [{ who: 'c3', start: 1, end: 4, text: 'Aku Mei Ling.', deliveryEn: '' }],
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

test('normalisasi scene: beat pertama dijepit ke 0, beat terakhir ke 15', () => {
  const hasil = normalisasiSceneDracin({
    ...SCENE,
    beats: [
      { start: 0.2, end: 5, en: 'Aksi pertama.' },
      { start: 5, end: 14.7, en: 'Aksi kedua.' },
    ],
  })
  assert.equal(hasil.beats[0].start, 0)
  assert.equal(hasil.beats[hasil.beats.length - 1].end, 15)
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
  assert.ok(masalah.some((m) => /Mei Ling.*tidak dipakai/.test(m)), `tokoh tak terpakai harus ditolak, dapat: ${masalah.join('; ')}`)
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

test('bangun scene dari jawaban Gemini: data lengkap jadi scene, data kosong null', () => {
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
      end_state_en: '{c1} holds the letter.',
    },
    RENCANA.scenes[0],
  )
  assert.ok(jadi, 'scene lengkap harus dibangun')
  assert.equal(jadi?.no, 1)
  assert.equal(jadi?.locationId, 'L1')
  assert.deepEqual(jadi?.cast, ['c1', 'c2'])
  assert.equal(bangunSceneDracin(null, RENCANA.scenes[0]), null)
  assert.equal(bangunSceneDracin({ no: 1 }, RENCANA.scenes[0]), null)
})

test('normalisasi cast: nama/nama Cina dari Gemini dipetakan ke id tokoh', () => {
  assert.equal(normalisasiIdTokohDracin('Lin Wan', TOKOH), 'c1')
  assert.equal(normalisasiIdTokohDracin('linwan', TOKOH), 'c1')
  assert.equal(normalisasiIdTokohDracin('陈浩', TOKOH), 'c2')
  assert.equal(normalisasiIdTokohDracin('c3', TOKOH), 'c3')
  assert.equal(normalisasiIdTokohDracin('Orang Asing', TOKOH), 'Orang Asing')
  assert.deepEqual(normalisasiCastDracin(['Lin Wan', 'c2', '林晚', 'Chen Hao'], TOKOH), ['c1', 'c2'])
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
      lines: [{ who: 'Lin Wan', start: 1, end: 4, text: 'Kamu di mana?', delivery_en: 'quiet' }, { who: 'c2', start: 5, end: 8, text: 'Aku di sini, menunggumu.', delivery_en: 'calm' }],
      end_state_en: '{c1} holds the letter.',
    },
    RENCANA.scenes[0],
    TOKOH,
  )
  assert.ok(scene)
  assert.equal(scene?.lines[0]?.who, 'c1')
  assert.deepEqual(validasiSceneDracin(scene!), [])
})

test('prompt ide cerita: satu judul/ide sendiri menjadi titik berangkat 10 rekomendasi', () => {
  const umum = promptIdeCeritaDracin()
  assert.ok(!umum.includes('TITIK BERANGKAT'), 'prompt umum tidak boleh membawa blok seed')
  assert.ok(umum.includes('GAYA DRAMA VERTIKAL TIKTOK'), 'ide harus memakai gaya TikTok')
  assert.ok(umum.includes('micro-cliffhanger'), 'ide harus menuntut cliffhanger ala TikTok')
  assert.ok(umum.includes('HOOK situasi paling mengejutkan'), 'sinopsis harus membuka dengan hook')
  const seeded = promptIdeCeritaDracin({
    judul: 'Cinta di Kampung Halaman',
    judulCina: '乡下爱情',
    konsep: 'Gadis desa bertemu pemuda kota yang pulang kampung.',
    latar: 'modern-day Indonesia, present day',
  })
  assert.ok(seeded.includes('TITIK BERANGKAT'))
  assert.ok(seeded.includes('Cinta di Kampung Halaman'))
  assert.ok(seeded.includes('Gadis desa bertemu pemuda kota'))
  assert.ok(seeded.includes('10 rekomendasi VARIASI'))
})

test('prompt judul otomatis: satu judul dari Gemini, benih konsep penonton dihormati', () => {
  const umum = promptJudulOtomatisDracin()
  assert.ok(umum.includes('SATU judul'), 'prompt umum harus meminta tepat satu judul')
  assert.ok(umum.includes('GAYA DRAMA VERTIKAL TIKTOK'), 'judul otomatis harus memakai gaya TikTok')
  assert.ok(umum.includes('"title_zh"'), 'prompt judul harus meminta title_zh')
  assert.ok(umum.includes('"synopsis"'), 'prompt judul harus meminta synopsis pengisi konsep')
  const seeded = promptJudulOtomatisDracin({
    judul: 'Cinta di Kampung Halaman',
    konsep: 'Gadis desa bertemu pemuda kota yang pulang kampung.',
    latar: 'modern-day Indonesia, present day',
  })
  assert.ok(seeded.includes('Gadis desa bertemu pemuda kota'), 'konsep penonton harus masuk prompt')
  assert.ok(seeded.includes('WAJIB lahir dari benih itu'), 'judul seeded harus lahir dari konsep penonton')
  assert.ok(seeded.includes('modern-day Indonesia'), 'latar penonton harus masuk prompt')
})

test('prompt tulis scene ke Gemini: dialog langsung, bukan narasi penjelasan', () => {
  const prompt = promptSceneDracin(
    { judulZh: '测试', judul: 'Tes', genre: 'Romansa modern', settingEn: 'modern-day Shanghai', sinopsis: 'Pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
    RENCANA,
    [1],
    '',
  )
  assert.ok(prompt.includes('percakapan LANGSUNG antar tokoh'), 'dialog harus percakapan langsung')
  assert.ok(prompt.includes('kamu lagi di mana'), 'contoh dialog langsung harus ada')
  assert.ok(prompt.includes('bukan narasi penjelasan'), 'narasi penjelasan harus dilarang')
  assert.ok(prompt.includes('Tepat 15 detik'), 'durasi 15 detik harus ditegaskan')
  assert.ok(prompt.includes('3 detik pertama adalah hook'), 'scene harus membuka dengan hook 3 detik')
  assert.ok(prompt.includes('micro-cliffhanger'), 'scene harus menutup dengan micro-cliffhanger')
  assert.ok(prompt.includes('close-up'), 'shot harus dekat ke wajah ala drama vertikal')
  assert.ok(prompt.includes('Bahasa Indonesia sehari-hari'), 'dialog/lip sync tetap Bahasa Indonesia sehari-hari')
})

test('prompt rencana: alur TikTok hook dingin → twist → payoff + cliffhanger', () => {
  const prompt = promptRencanaDracin(
    { judulZh: '测试', judul: 'Tes', genre: 'Romansa modern', settingEn: 'modern-day Shanghai', sinopsis: 'Hook: pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
  )
  assert.ok(prompt.includes('GAYA DRAMA VERTIKAL TIKTOK'), 'rencana harus memakai gaya TikTok')
  assert.ok(prompt.includes('Scene 1 = hook dingin'), 'scene 1 harus cold-open hook')
  assert.ok(prompt.includes('Scene 3 = twist'), 'scene 3 harus twist')
  assert.ok(prompt.includes('Scene 6 = payoff cliffhanger'), 'scene 6 harus payoff plus cliffhanger')
  assert.ok(prompt.includes('micro-cliffhanger'), 'tiap beat harus menuntut micro-cliffhanger')
  assert.ok(prompt.includes('Bahasa Indonesia'), 'alur tetap direncanakan untuk dialog Bahasa Indonesia')
})

test('prompt video final: pacing short-drama TikTok di STYLE', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('SHORT-DRAMA PACING (TikTok-style)'), 'prompt final harus membawa pacing TikTok')
  assert.ok(prompt.includes('hook in the first 3 seconds'), 'prompt final harus membuka hook 3 detik')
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

test('prompt video mengunci bahasa Indonesia walau settingnya drama Cina', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(prompt.includes('SPOKEN LANGUAGE LOCK'), 'harus ada kunci bahasa')
  assert.match(prompt, /NEVER speak Mandarin/i)
  assert.match(prompt, /Chinese dialogue/i, 'negative prompt harus melarang dialog Cina')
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
  assert.ok(validasiRencanaDracin(acak, TOKOH.slice(0, 2)).some((m) => /purpose harus "twist"/.test(m)))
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
    { judulZh: '测试', judul: 'Tes', genre: 'Romansa modern', settingEn: 'modern-day Shanghai', sinopsis: 'Pewaris bertemu CEO penyimpan surat.' },
    TOKOH.slice(0, 2), RENCANA, [4, 5, 6], SCENE.endStateEn, undefined,
    'Scene 3 (twist): nama Lin Wan tercatat sebagai pewaris. Dialog: Lin Wan: "Jadi aku pewarisnya?"',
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
    { judulZh: '测试', judul: 'Tes', genre: 'Romansa modern', settingEn: 'modern-day Shanghai', sinopsis: 'Hook: pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
  )
  for (const penanda of ['pertanyaan_inti', 'kebenaran_tersembunyi', 'janji_hook', 'setup_payoff', 'masuk', 'info_baru', 'keluar', 'SEBAB-AKIBAT']) {
    assert.ok(prompt.includes(penanda), `prompt rencana harus memuat ${penanda}`)
  }
})

test('alur cerita: episode lanjutan mengunci lokasi dan membawa ringkasan+bible lama', () => {
  const prompt = promptRencanaDracin(
    { judulZh: '测试', judul: 'Tes', genre: 'Romansa modern', settingEn: 'modern-day Shanghai', sinopsis: 'Pewaris bertemu CEO.' },
    TOKOH.slice(0, 2),
    { episodeSebelumnya: 1, akhirSebelumnya: SCENE.endStateEn, ringkasanSebelumnya: 'Scene 6: dewan menuntut Lin Wan datang malam ini.', lokasiSebelumnya: [LOKASI], bibleSebelumnya: '- Kebenaran tersembunyi: Lin Wan pewaris sebenarnya.' },
  )
  assert.ok(prompt.includes('LOKASI TERKUNCI'), 'lokasi lanjutan harus dikunci')
  assert.ok(prompt.includes(LOKASI.descriptionEn), 'deskripsi lokasi lama harus dibawa persis')
  assert.ok(prompt.includes('dewan menuntut Lin Wan datang'), 'ringkasan episode lalu harus dibawa')
  assert.ok(prompt.includes('menjawab/membayar cliffhanger akhir episode sebelumnya'), 'scene 1 lanjutan harus membayar cliffhanger lama dulu')
})
