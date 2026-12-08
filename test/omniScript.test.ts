import test from 'node:test'
import assert from 'node:assert/strict'
import {
  hitungKataOmni,
  potongVoiceoverOmni,
  susunPromptVideoOmni,
  susunPromptVideoNarasiBebas,
  susunPromptVideoDracin,
  MAKS_KATA_VOICEOVER,
  NARASI_VOICE_OPTIONS,
  DEFAULT_NARASI_VOICE,
  isNarasiVoiceId,
  pastikanKarakterKonsisten,
  MAKS_TOKOH_DRACIN,
  MIN_TOKOH_DRACIN,
  MAKS_JUDUL_DRACIN,
  GAYA_DRACIN,
  MAKS_ARAH_LANJUTAN,
  DRACIN_BIBLE_KEY,
  DRACIN_HISTORY_KEY,
  buatBibleDracinKosong,
  buatTokohDracinKosong,
  cariSuaraDracinBelumDipakai,
  validasiDracinBible,
  parseDracinBible,
  parseDracinHistory,
  susunBibleTeks,
  tempelBibleKePromptVideo,
  pastikanGayaDracin,
  peranDracinUntukJumlah,
  peranDracinLanjutan,
  potongArahLanjutan,
  potongRingkasanEpisode,
  satuKalimat,
  ringkasEpisodeUntukContinue,
  susunKonteksContinue,
  suaraUntukSpeakerDracin,
  kanonisasiSpeakerDracin,
  seimbangkanPembicaraDracin,
  apakahNarasiDracin,
  CONTOH_DIALOG_DRACIN,
  validasiDialogDracin,
  MAKS_KATA_DIALOG_DRACIN,
  MIN_KATA_DIALOG_DRACIN,
  SUARA_DRACIN_PEREMPUAN,
  SUARA_DRACIN_LAKI_LAKI,
  genderSuaraDracin,
  suaraDracinUntukGender,
  tebakGenderTokohDracin,
  tokohDracinTerisi,
  validasiNamaTokohDracin,
  parseTokohDracinOtomatis,
  gantiNamaDiTeks,
  gantiNamaTokohDiScene,
  gantiNamaTokohDiEpisode,
  gantiNamaTokohDiHistory,
  type DracinBible,
  type DracinEpisode,
  type DracinHistory,
} from '../src/lib/omniScript.js'

const bibleContoh = (): DracinBible => ({
  judul: 'Cinta di Balik Kontrak',
  logline: 'CEO dingin menikah kontrak dengan gadis miskin, lalu jatuh cinta sungguhan.',
  trope: 'CEO dingin + gadis miskin',
  tokoh: [
    { nama: 'Arka', peran: 'CEO dingin', umur: '28 tahun', penampilan: 'Rambut hitam rapi, mata tajam, tinggi 185 cm', pakaianKhas: 'Setelan jas abu gelap', sifat: 'Dingin tapi perhatian', suara: 'Kore' },
    { nama: 'Nara', peran: 'Gadis miskin', umur: '24 tahun', penampilan: 'Rambut panjang cokelat, mata besar, tinggi 165 cm', pakaianKhas: 'Blus putih dan rok krem', sifat: 'Ceria dan keras kepala', suara: 'Leda' },
  ],
  narator: 'Achernar',
})

const episodeContoh = (nomor: number, judul = 'Cinta di Balik Kontrak'): DracinEpisode => ({
  episode: nomor,
  judul,
  logline: 'CEO dingin menikah kontrak dengan gadis miskin.',
  ringkasan: `Episode ${nomor}: Arka dan Nara semakin dekat. Rahasia masa lalu mulai terungkap.`,
  cliffhanger: 'Pintu terbuka, dan sosok dari masa lalu Arka berdiri di ambang.',
  scenes: [
    { scene: 1, role: 'Hook', speaker: 'Arka', voice: 'Kore', voiceover: 'Kamu lagi di mana? Aku sudah menunggumu sejak tadi.', visual: 'Arka menelepon di ruang kerja mewah pada malam hari.', video_prompt: 'A CEO calls someone on the phone in a luxurious office at night.' },
    { scene: 2, role: 'Pertemuan', speaker: 'Nara', voice: 'Leda', voiceover: 'Kau tidak bisa terus mengatur hidupku, Arka.', visual: 'Nara menatap Arka di lobi kantor.', video_prompt: 'A young woman confronts a CEO in a lobby.' },
  ],
})

test('hitung kata mengabaikan spasi berlebih', () => {
  assert.equal(hitungKataOmni('  Halo   teman  semua '), 3)
  assert.equal(hitungKataOmni(''), 0)
})

test('voiceover dipotong maksimal 33 kata dan diakhiri tanda baca', () => {
  const panjang = Array.from({ length: 60 }, (_, i) => `kata${i}`).join(' ')
  const hasil = potongVoiceoverOmni(panjang)
  assert.equal(hitungKataOmni(hasil), MAKS_KATA_VOICEOVER)
  assert.match(hasil, /[.,!?;:]$/)
})

test('voiceover yang sudah pendek tidak diubah', () => {
  const teks = 'Kalsium menjaga tulang tetap kuat.'
  assert.equal(potongVoiceoverOmni(teks), teks)
})

test('prompt video memuat durasi 15 detik dan satu instruksi voiceover persis', () => {
  const vo = 'Kalsium menjaga tulang tetap kuat.'
  const prompt = susunPromptVideoOmni('Close up organ, cinematic lighting.', vo)
  assert.match(prompt, /Duration: exactly 15 seconds/)
  assert.match(prompt, /saying exactly: "Kalsium menjaga tulang tetap kuat\."/)
  assert.equal(prompt.split(/voiceover narrates/i).length - 1, 1)
})

test('instruksi voiceover lama dibuang (tidak dobel) dan idempoten', () => {
  const vo = 'Narasi baru yang pas.'
  const lama = 'Close up organ.\nA voiceover narrates in Indonesian, saying exactly: "narasi lama".'
  const sekali = susunPromptVideoOmni(lama, vo)
  assert.equal(sekali.split(/voiceover narrates/i).length - 1, 1)
  assert.doesNotMatch(sekali, /narasi lama/)
  assert.equal(susunPromptVideoOmni(sekali, vo), sekali)
})

test('voiceover kosong tidak menyisipkan instruksi', () => {
  const prompt = susunPromptVideoOmni('Close up organ.', '')
  assert.doesNotMatch(prompt, /voiceover narrates/i)
  assert.match(prompt, /Duration: exactly 15 seconds/)
})

test('prompt Narasi Bebas membuang suara bawaan model dan idempoten', () => {
  const lama = [
    'A warm animated village at sunrise, cinematic camera movement.',
    'A voiceover narrates in Indonesian, saying exactly: "Suara lama yang berubah-ubah."',
  ].join('\n')
  const sekali = susunPromptVideoNarasiBebas(lama)
  assert.doesNotMatch(sekali, /Suara lama/)
  assert.match(sekali, /no spoken dialogue, no narration, no voiceover/)
  assert.match(sekali, /fixed narrator voice will be added separately/)
  assert.match(sekali, /Duration: exactly 15 seconds/)
  assert.equal(susunPromptVideoNarasiBebas(sekali), sekali)
})

test('pilihan suara Narasi Bebas valid dan default termasuk daftar', () => {
  const ids = NARASI_VOICE_OPTIONS.map((option) => option.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, 30, 'semua suara Gemini TTS tersedia agar tidak bosan')
  for (const id of ['Achernar', 'Kore', 'Zephyr', 'Fenrir', 'Sadaltager']) {
    assert.ok(isNarasiVoiceId(id), `${id} harus bisa dipilih`)
  }
  assert.ok(isNarasiVoiceId(DEFAULT_NARASI_VOICE))
  assert.equal(isNarasiVoiceId('SuaraTidakAda'), false)
})

test('karakter konsisten: instruksi ditempel sekali dan idempoten', () => {
  const sekali = pastikanKarakterKonsisten('A character walks in a garden.')
  assert.match(sekali, /Character consistency: the main character must be exactly/)
  assert.match(sekali, /same face, same hairstyle, same outfit/)
  assert.equal(pastikanKarakterKonsisten(sekali), sekali)
})

// ============================================================================
// MODE DRACIN
// ============================================================================

test('dracin: konstanta dan kunci localStorage', () => {
  assert.equal(MIN_TOKOH_DRACIN, 2)
  assert.equal(MAKS_TOKOH_DRACIN, 3)
  assert.equal(MAKS_JUDUL_DRACIN, 5)
  assert.equal(GAYA_DRACIN, 'Dracin Sinematik')
  assert.equal(MAKS_ARAH_LANJUTAN, 300)
  assert.equal(DRACIN_BIBLE_KEY, 'arkxHealthDracinBible')
  assert.equal(DRACIN_HISTORY_KEY, 'arkxHealthDracinHistory')
})

test('dracin: bible kosong berisi 2 tokoh dengan suara berbeda dari narator', () => {
  const bible = buatBibleDracinKosong()
  assert.equal(bible.tokoh.length, 2)
  assert.equal(bible.narator, DEFAULT_NARASI_VOICE)
  const suara = [bible.narator, ...bible.tokoh.map((t) => t.suara)]
  assert.equal(new Set(suara).size, suara.length)
  assert.equal(validasiDracinBible(bible).ok, false, 'bible kosong belum valid untuk generate')
  assert.equal(buatTokohDracinKosong('Kore').suara, 'Kore')
  assert.equal(cariSuaraDracinBelumDipakai(['Achernar', 'Kore']), 'Sulafat')
})

test('dracin: validasi bible menolak tokoh kurang/lebih dan suara dobel', () => {
  const bible = bibleContoh()
  assert.deepEqual(validasiDracinBible(bible), { ok: true, masalah: [] })

  const kurang = { ...bible, tokoh: bible.tokoh.slice(0, 1) }
  assert.equal(validasiDracinBible(kurang).ok, false)

  const lebih = { ...bible, tokoh: [...bible.tokoh, buatTokohDracinKosong('Fenrir'), buatTokohDracinKosong('Zephyr')] }
  assert.equal(validasiDracinBible(lebih).ok, false)

  const suaraSama = { ...bible, tokoh: bible.tokoh.map((t) => ({ ...t, suara: 'Kore' as const })) }
  const hasilSama = validasiDracinBible(suaraSama)
  assert.equal(hasilSama.ok, false)
  assert.ok(hasilSama.masalah.some((m) => /beda suara/.test(m)))

  const suaraNaratorSama = { ...bible, narator: 'Kore' as const }
  assert.equal(validasiDracinBible(suaraNaratorSama).ok, false)

  const suaraTidakValid = { ...bible, tokoh: bible.tokoh.map((t, i) => (i === 0 ? { ...t, suara: 'SuaraTidakAda' } : t)) }
  assert.equal(validasiDracinBible(suaraTidakValid as never).ok, false)

  const tanpaJudul = { ...bible, judul: '' }
  assert.equal(validasiDracinBible(tanpaJudul).ok, false)
  assert.equal(validasiDracinBible(null).ok, false)
  assert.equal(validasiDracinBible('bukan bible').ok, false)
})

test('dracin: parse bible dari storage memperbaiki suara tidak valid/dobel', () => {
  const rusak = { ...bibleContoh(), tokoh: bibleContoh().tokoh.map((t) => ({ ...t, suara: 'SuaraTidakAda' })), narator: 'JugaTidakAda' }
  const hasil = parseDracinBible(rusak as never)
  assert.ok(hasil)
  assert.ok(isNarasiVoiceId(hasil!.narator))
  const suara = [hasil!.narator, ...hasil!.tokoh.map((t) => t.suara)]
  assert.equal(new Set(suara).size, suara.length)
  assert.equal(parseDracinBible(null), null)
  assert.equal(parseDracinBible({ ...bibleContoh(), tokoh: [] }), null)
})

test('dracin: susunBibleTeks deterministik dan memuat semua tokoh', () => {
  const bible = bibleContoh()
  const sekali = susunBibleTeks(bible)
  assert.equal(sekali, susunBibleTeks(bible))
  assert.match(sekali, /Cinta di Balik Kontrak/)
  assert.match(sekali, /Tokoh 1: Arka \(CEO dingin, 28 tahun\)/)
  assert.match(sekali, /Tokoh 2: Nara \(perempuan, Gadis miskin, 24 tahun\)/, 'gender tokoh ikut ditulis di bible teks')
  assert.match(sekali, /Setelan jas abu gelap/)
})

test('dracin: tempel bible ke prompt video idempoten dan tidak terbuang oleh Narasi Bebas', () => {
  const bibleTeks = susunBibleTeks(bibleContoh())
  const prompt = 'A CEO walks into a lobby, cinematic camera movement.'
  const sekali = tempelBibleKePromptVideo(prompt, bibleTeks)
  assert.match(sekali, /Use ONLY these character descriptions verbatim/)
  assert.ok(sekali.includes(bibleTeks))
  assert.equal(tempelBibleKePromptVideo(sekali, bibleTeks), sekali)
  // Bible bukan baris voiceover — susunPromptVideoNarasiBebas tidak boleh membuangnya.
  const tanpaSuara = susunPromptVideoNarasiBebas(sekali)
  assert.ok(tanpaSuara.includes(bibleTeks), 'bible tidak boleh hilang saat prompt dibersihkan dari suara')
  assert.equal(tempelBibleKePromptVideo('', bibleTeks), `${bibleTeks}\nUse ONLY these character descriptions verbatim. Do not change, rename, redesign, or swap any character.`)
})

test('dracin: pastikanGayaDracin menambah gaya bila belum disebut', () => {
  assert.equal(pastikanGayaDracin(''), 'Dracin Sinematik animation.')
  assert.equal(pastikanGayaDracin('Dracin Sinematik animation. A lobby.'), 'Dracin Sinematik animation. A lobby.')
  assert.match(pastikanGayaDracin('A lobby, cinematic.'), /^Dracin Sinematik animation\. A lobby/)
})

test('dracin: peran scene berurutan untuk 3/4/6 scene dan lanjutan selalu 6', () => {
  assert.deepEqual(peranDracinUntukJumlah(6), ['Hook', 'Pertemuan', 'Konflik', 'Salah Paham', 'Pengakuan', 'Cliffhanger'])
  assert.deepEqual(peranDracinUntukJumlah(4), ['Hook', 'Pertemuan', 'Konflik', 'Cliffhanger'])
  assert.deepEqual(peranDracinUntukJumlah(3), ['Hook', 'Konflik', 'Cliffhanger'])
  assert.equal(peranDracinUntukJumlah(6)[5], 'Cliffhanger')
  assert.deepEqual(peranDracinLanjutan(), [
    'Hook (dari cliffhanger sebelumnya)',
    'Perkembangan',
    'Konflik Baru',
    'Salah Paham / Pengungkapan',
    'Pengakuan / Keputusan',
    'Cliffhanger Baru',
  ])
})

test('dracin: arah lanjutan dibatasi 300 karakter di batas kata', () => {
  assert.equal(potongArahLanjutan(''), '')
  assert.equal(potongArahLanjutan('fokus ke rahasia'), 'fokus ke rahasia')
  const panjang = `kata ${'panjang '.repeat(60)}akhir`
  const hasil = potongArahLanjutan(panjang)
  assert.ok(hasil.length <= MAKS_ARAH_LANJUTAN)
  assert.ok(!hasil.endsWith('pan'), 'tidak boleh terpotong di tengah kata')
})

test('dracin: ringkasan episode dipotong 600 karakter dan satu kalimat diambil', () => {
  assert.equal(potongRingkasanEpisode('pendek'), 'pendek')
  const panjang = 'kata '.repeat(200).trim()
  assert.ok(potongRingkasanEpisode(panjang).length <= 601)
  assert.equal(satuKalimat('Kalimat pertama. Kalimat kedua!'), 'Kalimat pertama.')
  assert.equal(satuKalimat(''), '')
})

test('dracin dialog: suara scene mengikuti pembicara, fallback ke tokoh pertama (bukan narator)', () => {
  const bible = bibleContoh()
  assert.equal(suaraUntukSpeakerDracin(bible, 'Arka'), 'Kore')
  assert.equal(suaraUntukSpeakerDracin(bible, 'Nara'), 'Leda')
  assert.equal(suaraUntukSpeakerDracin(bible, 'Narator'), 'Kore', 'Narator tidak dipakai — jatuh ke tokoh pertama')
  assert.equal(suaraUntukSpeakerDracin(bible, 'TokohTidakAda'), 'Kore', 'pembicara tak dikenal jatuh ke tokoh pertama')
  assert.equal(suaraUntukSpeakerDracin(bible, undefined), 'Kore', 'tanpa pembicara jatuh ke tokoh pertama')
})

test('dracin: konteks continue memuat cliffhanger terakhir, bukan semua voiceover lama', () => {
  const bible = bibleContoh()
  const history: DracinHistory = {
    judul: bible.judul,
    logline: bible.logline,
    bible,
    episode: [1, 2, 3, 4, 5].map((n) => episodeContoh(n)),
  }
  const konteks = susunKonteksContinue(history)
  assert.equal(konteks, susunKonteksContinue(history), 'konteks harus deterministik')
  assert.ok(konteks.includes(bible.judul))
  assert.ok(konteks.includes(susunBibleTeks(bible)))
  // Cliffhanger episode terakhir harus ada; voiceover episode lama tidak dikirim lengkap.
  assert.ok(konteks.includes('sosok dari masa lalu Arka berdiri di ambang'))
  assert.ok(konteks.includes('Ep 5 - Cinta di Balik Kontrak'))
  assert.ok(konteks.includes('Ringkasan episode lama'), 'episode lama diringkas satu kalimat')
  assert.ok(konteks.includes('Jangan mengulang plot'), 'larangan mengulang plot harus ada')
  assert.ok(konteks.includes('Jangan mengubah judul/logline'), 'larangan mengubah judul harus ada')
  // Episode lama hanya 1 kalimat ringkasan, bukan ringkasan lengkapnya.
  assert.ok(!konteks.includes('Episode 1: Arka dan Nara semakin dekat. Rahasia masa lalu mulai terungkap.'), 'ringkasan lengkap episode lama tidak boleh dikirim')
})

test('dracin: konteks continue memakai arah lanjutan bila diisi', () => {
  const history: DracinHistory = { judul: 'Cinta di Balik Kontrak', logline: 'Logline.', bible: bibleContoh(), episode: [episodeContoh(1)] }
  const konteks = susunKonteksContinue(history, 'fokus ke rahasia masa lalu Arka')
  assert.ok(konteks.includes('fokus ke rahasia masa lalu Arka'))
  assert.ok(!susunKonteksContinue(history).includes('Instruksi user'), 'tanpa arah, tidak ada bagian instruksi user')
})

test('dracin: parse riwayat membuang episode berjudul lain', () => {
  const history: DracinHistory = {
    judul: 'Cinta di Balik Kontrak',
    logline: 'Logline.',
    bible: bibleContoh(),
    episode: [episodeContoh(1), episodeContoh(2, 'Judul Lain')],
  }
  const hasil = parseDracinHistory(history)
  assert.ok(hasil)
  assert.equal(hasil!.episode.length, 1)
  assert.equal(hasil!.episode[0].episode, 1)
  assert.equal(parseDracinHistory(null), null)
  assert.equal(parseDracinHistory({ ...history, judul: '' }), null)
})

test('dracin: ringkas episode memuat nomor, judul, dan cliffhanger', () => {
  const ringkas = ringkasEpisodeUntukContinue(episodeContoh(2))
  assert.ok(ringkas.startsWith('Ep 2 - Cinta di Balik Kontrak:'))
  assert.ok(ringkas.includes('sosok dari masa lalu Arka'))
})

// --- Tokoh Otomatis + ganti nama (2026-12-07) ---

test('dracin tokoh otomatis: parse memakai suara slot bible, bukan suara Gemini', () => {
  const mentah = [
    { nama: 'Bimo', peran: 'CEO dingin', umur: '30 tahun', penampilan: 'Rambut hitam rapi', pakaianKhas: 'Jas hitam', sifat: 'Dingin' },
    { nama: 'Sinta', peran: 'Gadis miskin', umur: '25 tahun', penampilan: 'Rambut panjang', pakaianKhas: 'Blus putih', sifat: 'Ceria' },
  ]
  const hasil = parseTokohDracinOtomatis(mentah, bibleContoh())
  assert.ok(hasil, 'tokoh lengkap harus ter-parse')
  assert.equal(hasil![0].nama, 'Bimo')
  assert.equal(hasil![0].suara, 'Kore', 'slot 1 memakai suara bible, bukan dari Gemini')
  assert.equal(hasil![1].suara, 'Leda', 'slot 2 memakai suara bible')
  assert.notEqual(hasil![0].suara, hasil![1].suara)
})

test('dracin tokoh otomatis: parse menolak data tidak lengkap/duplikat/jumlah salah', () => {
  const bible = bibleContoh()
  const lengkap = [
    { nama: 'Bimo', peran: 'CEO dingin', umur: '30 tahun', penampilan: 'Rambut hitam rapi', pakaianKhas: 'Jas hitam', sifat: 'Dingin' },
    { nama: 'Sinta', peran: 'Gadis miskin', umur: '25 tahun', penampilan: 'Rambut panjang', pakaianKhas: 'Blus putih', sifat: 'Ceria' },
  ]
  assert.equal(parseTokohDracinOtomatis(null, bible), null)
  assert.equal(parseTokohDracinOtomatis([lengkap[0]], bible), null, 'jumlah tokoh harus sama dengan slot bible')
  assert.equal(parseTokohDracinOtomatis([...lengkap, lengkap[0]], bible), null, '3 tokoh untuk 2 slot ditolak')
  const tanpaSifat = [{ ...lengkap[0], sifat: '' }, lengkap[1]]
  assert.equal(parseTokohDracinOtomatis(tanpaSifat, bible), null, 'field kosong ditolak')
  const namaSama = [{ ...lengkap[0] }, { ...lengkap[1], nama: 'bimo' }]
  assert.equal(parseTokohDracinOtomatis(namaSama, bible), null, 'nama duplikat (beda kapital) ditolak')
  const namaNarator = [{ ...lengkap[0], nama: 'Narator' }, lengkap[1]]
  assert.equal(parseTokohDracinOtomatis(namaNarator, bible), null, "nama 'Narator' ditolak")
})

test('dracin tokoh otomatis: tokohDracinTerisi membedakan bible kosong dan terisi sebagian', () => {
  assert.equal(tokohDracinTerisi(buatBibleDracinKosong()), false)
  assert.equal(tokohDracinTerisi(bibleContoh()), true)
  const sebagian = buatBibleDracinKosong()
  sebagian.tokoh[0].peran = 'CEO dingin'
  assert.equal(tokohDracinTerisi(sebagian), true, 'satu field terisi saja sudah dihitung terisi')
})

test('dracin ganti nama: validasi nama kosong/duplikat/Narator memberi pesan jelas', () => {
  const bible = bibleContoh()
  assert.equal(validasiNamaTokohDracin(bible, 0, 'Bimo'), null)
  assert.match(validasiNamaTokohDracin(bible, 0, '  ') || '', /tidak boleh kosong/)
  assert.match(validasiNamaTokohDracin(bible, 0, 'nara') || '', /sudah dipakai Tokoh 2/)
  assert.match(validasiNamaTokohDracin(bible, 0, 'Narator') || '', /tidak boleh 'Narator'/)
  assert.equal(validasiNamaTokohDracin(bible, 0, 'Arka'), null, 'nama sendiri (tidak berubah) tetap valid')
})

test('dracin ganti nama: validasi bible menolak nama tokoh duplikat', () => {
  const bible = bibleContoh()
  bible.tokoh[1].nama = 'arka'
  const hasil = validasiDracinBible(bible)
  assert.equal(hasil.ok, false)
  assert.ok(hasil.masalah.some((m) => m.includes('beda nama')), 'masalah harus menyebut nama harus beda')
})

test('dracin ganti nama: gantiNamaDiTeks hanya mengganti kata utuh', () => {
  assert.equal(gantiNamaDiTeks('Arka dan Nara pergi.', 'Arka', 'Bimo'), 'Bimo dan Nara pergi.')
  assert.equal(gantiNamaDiTeks('Narasi tentang Arka.', 'Arka', 'Bimo'), 'Narasi tentang Bimo.', 'substring di kata lain tidak ikut terganti')
  assert.equal(gantiNamaDiTeks('Arka Wijaya menatap.', 'Arka Wijaya', 'Bimo Santoso'), 'Bimo Santoso menatap.')
  assert.equal(gantiNamaDiTeks('Arka pergi.', 'Arka', 'Arka'), 'Arka pergi.', 'nama sama tidak mengubah teks')
  assert.equal(gantiNamaDiTeks('Arka pergi.', '', 'Bimo'), 'Arka pergi.', 'nama lama kosong tidak mengubah teks')
})

test('dracin ganti nama: scene ikut ganti speaker + teks, suara tetap', () => {
  const scene = episodeContoh(1).scenes[0]
  const diubah = gantiNamaTokohDiScene(
    { ...scene, speaker: 'Arka', voiceover: 'Arka menatap Nara.', visual: 'Arka memakai jas.', video_prompt: 'Arka in a suit, Nara beside him.' },
    'Arka',
    'Bimo',
  )
  assert.equal(diubah.speaker, 'Bimo')
  assert.equal(diubah.voiceover, 'Bimo menatap Nara.')
  assert.equal(diubah.visual, 'Bimo memakai jas.')
  assert.equal(diubah.video_prompt, 'Bimo in a suit, Nara beside him.')
  assert.equal(diubah.voice, scene.voice, 'suara scene tidak berubah saat nama diganti')
  const takTersentuh = gantiNamaTokohDiScene({ ...scene, speaker: 'Nara' }, 'Arka', 'Bimo')
  assert.equal(takTersentuh.speaker, 'Nara', 'pembicara lain tidak ikut berubah')
})

test('dracin ganti nama: riwayat ikut ganti bible + episode, judul tetap', () => {
  const history: DracinHistory = {
    judul: 'Cinta di Balik Kontrak',
    logline: 'Logline.',
    bible: bibleContoh(),
    episode: [
      { ...episodeContoh(1), scenes: [{ ...episodeContoh(1).scenes[0], speaker: 'Arka', voiceover: 'Arka ragu.', visual: 'Arka diam.', video_prompt: 'Arka silent.' }] },
    ],
  }
  const diubah = gantiNamaTokohDiHistory(history, 'Arka', 'Bimo')
  assert.equal(diubah.bible.tokoh[0].nama, 'Bimo')
  assert.equal(diubah.bible.tokoh[1].nama, 'Nara', 'tokoh lain tidak berubah')
  assert.equal(diubah.episode[0].scenes[0].speaker, 'Bimo')
  assert.equal(diubah.episode[0].scenes[0].voiceover, 'Bimo ragu.')
  assert.equal(diubah.episode[0].ringkasan.includes('Bimo'), true, 'ringkasan ikut memakai nama baru')
  assert.equal(diubah.episode[0].cliffhanger.includes('Bimo'), true, 'cliffhanger ikut memakai nama baru')
  assert.equal(diubah.judul, 'Cinta di Balik Kontrak', 'judul tidak ikut berubah')
  assert.equal(history.bible.tokoh[0].nama, 'Arka', 'riwayat asal tidak dimutasi')
  const episodeSaja = gantiNamaTokohDiEpisode(episodeContoh(1), 'Arka', 'Bimo')
  assert.equal(episodeSaja.ringkasan.includes('Bimo'), true, 'rename per episode ikut mengubah ringkasan')
  assert.equal(episodeSaja.cliffhanger.includes('Bimo'), true, 'rename per episode ikut mengubah cliffhanger')
})

// --- Dialog Dracin (2026-12-08): drama dialog antar tokoh, bukan narasi ---
// Tiap scene WAJIB dibicarakan nama tokoh dari bible (tidak ada Narator),
// voiceover adalah dialog langsung tokoh itu, dan pembicara bergantian.

test('dracin dialog: kanonisasi speaker menolak Narator dan nama di luar bible', () => {
  const bible = bibleContoh()
  assert.equal(kanonisasiSpeakerDracin('Arka', bible), 'Arka')
  assert.equal(kanonisasiSpeakerDracin('arka', bible), 'Arka', 'ejaan dikembalikan ke bible')
  assert.equal(kanonisasiSpeakerDracin('Nara', bible), 'Nara')
  assert.equal(kanonisasiSpeakerDracin('Narator', bible), null, 'Narator bukan pembicara Dracin')
  assert.equal(kanonisasiSpeakerDracin('TokohTidakAda', bible), null)
  assert.equal(kanonisasiSpeakerDracin('', bible), null)
  assert.equal(kanonisasiSpeakerDracin(undefined, bible), null)
})

test('dracin dialog: pembicara diseimbangkan — Narator/tak dikenal diganti, bergantian A-B', () => {
  const bible = bibleContoh()
  const buat = (speaker: string | undefined) => ({ speaker, voiceover: 'Kamu lagi di mana?' })
  // Narator di scene pertama diganti tokoh pertama.
  assert.deepEqual(
    seimbangkanPembicaraDracin([buat('Narator'), buat('Nara')], bible).map((s) => s.speaker),
    ['Arka', 'Nara'],
  )
  // Nama di luar bible diganti tokoh yang bukan pembicara sebelumnya.
  assert.deepEqual(
    seimbangkanPembicaraDracin([buat('Arka'), buat('SiapaIni'), buat('Nara')], bible).map((s) => s.speaker),
    ['Arka', 'Nara', 'Arka'],
  )
  // Enam scene yang semuanya 1 tokoh dipaksa bergantian.
  assert.deepEqual(
    seimbangkanPembicaraDracin(Array.from({ length: 6 }, () => buat('Arka')), bible).map((s) => s.speaker),
    ['Arka', 'Nara', 'Arka', 'Nara', 'Arka', 'Nara'],
  )
  // Pembicara valid yang sudah bergantian dipertahankan apa adanya.
  assert.deepEqual(
    seimbangkanPembicaraDracin([buat('Nara'), buat('Arka'), buat('Nara')], bible).map((s) => s.speaker),
    ['Nara', 'Arka', 'Nara'],
  )
})

test('dracin dialog: apakahNarasiDracin membedakan dialog dan narasi penjelasan', () => {
  const bible = bibleContoh()
  assert.equal(apakahNarasiDracin('Kamu lagi di mana?', bible), false)
  assert.equal(apakahNarasiDracin('Iya, saya lagi di sini.', bible), false)
  assert.equal(apakahNarasiDracin('Kau tidak bisa terus mengatur hidupku, Arka.', bible), false)
  assert.equal(apakahNarasiDracin('Arka, kamu di mana?', bible), false, 'nama + koma = vokatif dialog')
  assert.equal(apakahNarasiDracin('Dia pergi ke kantor tanpa pamit.', bible), true)
  assert.equal(apakahNarasiDracin('Mereka pun berpisah malam itu.', bible), true)
  assert.equal(apakahNarasiDracin('Keesokan harinya, kontrak itu terbakar.', bible), true)
  assert.equal(apakahNarasiDracin('Arka menatap Nara dengan dingin.', bible), true, 'nama + kata kerja = narasi orang ketiga')
  assert.equal(apakahNarasiDracin('', bible), false, 'teks kosong bukan narasi')
  // Bentuk narasi yang dulu lolos dari detektor (akar masalah v2: hasil
  // live masih terdengar seperti dongeng yang dibacakan).
  assert.equal(apakahNarasiDracin('Suatu hari, Nara bertemu Arka di sebuah kafe.', bible), true, 'suatu hari = dongeng')
  assert.equal(apakahNarasiDracin('Arka adalah CEO muda yang dingin.', bible), true, 'nama + adalah = deskripsi tokoh')
  assert.equal(apakahNarasiDracin('Nara, gadis miskin itu, menatap Arka.', bible), true, 'nama + koma + deskripsi = narasi')
  assert.equal(apakahNarasiDracin('Di sebuah kota besar, Arka menunggu Nara.', bible), true, 'di sebuah = pembuka narasi')
  assert.equal(apakahNarasiDracin('Dengan hati berdebar, dia membuka pintu.', bible), true, 'dengan hati = narasi')
  assert.equal(apakahNarasiDracin('Tanpa sadar, air matanya jatuh.', bible), true, 'tanpa sadar = narasi')
  assert.equal(apakahNarasiDracin('Lalu, mereka berpisah malam itu.', bible), true, 'lalu + kalimat berita = narasi')
  // ...dan dialog yang tidak boleh ditandai narasi.
  assert.equal(apakahNarasiDracin('Lalu kenapa kamu pergi?', bible), false, 'kalimat tanya = dialog')
  assert.equal(apakahNarasiDracin('Dia di mana?', bible), false, 'tanya tentang orang ketiga = dialog')
  assert.equal(apakahNarasiDracin('Aku tidak akan menyerah.', bible), false, 'orang pertama = ucapan langsung')
  assert.equal(apakahNarasiDracin('Tidak. Aku tidak mau.', bible), false, 'penolakan langsung = dialog')
  assert.equal(apakahNarasiDracin('Maafkan aku, Arka.', bible), false, 'permohonan langsung = dialog')
  assert.equal(apakahNarasiDracin('Kamu tahu kenapa aku di sini?', bible), false, 'tanya ke lawan bicara = dialog')
})

test('dracin dialog v2: contoh few-shot dialog memuat pola benar dan yang dilarang', () => {
  assert.ok(CONTOH_DIALOG_DRACIN.includes('Kamu lagi di mana?'), 'contoh dialog benar harus ada')
  assert.ok(CONTOH_DIALOG_DRACIN.includes('Iya, saya lagi di sini.'), 'contoh jawaban dialog harus ada')
  assert.ok(CONTOH_DIALOG_DRACIN.includes('Arka pergi ke kantor tanpa pamit.'), 'contoh narasi dilarang harus ada')
  assert.ok(CONTOH_DIALOG_DRACIN.includes('Suatu hari, Nara bertemu Arka di sebuah kafe.'), 'contoh dongeng dilarang harus ada')
  assert.ok(CONTOH_DIALOG_DRACIN.includes('Arka adalah CEO muda'), 'contoh deskripsi tokoh dilarang harus ada')
})

test('dracin dialog: validasiDialogDracin menandai Narator, narasi, dan 1 tokoh terus', () => {
  const bible = bibleContoh()
  const dialog = [
    { speaker: 'Arka', voice: 'Kore' as const, voiceover: 'Kamu lagi di mana?' },
    { speaker: 'Nara', voice: 'Leda' as const, voiceover: 'Iya, saya lagi di sini.' },
  ]
  assert.deepEqual(validasiDialogDracin(dialog, bible), [], 'dialog A-B yang benar harus lolos')
  const narator = [{ speaker: 'Narator', voice: 'Achernar' as const, voiceover: 'Kamu lagi di mana?' }]
  assert.ok(validasiDialogDracin(narator, bible).some((m) => m.includes('Narator')), 'speaker Narator harus ditandai')
  const narasi = [{ speaker: 'Arka', voice: 'Kore' as const, voiceover: 'Dia pergi ke kantor tanpa pamit.' }]
  assert.ok(validasiDialogDracin(narasi, bible).some((m) => m.includes('narasi')), 'voiceover narasi harus ditandai')
  const dongeng = [{ speaker: 'Nara', voice: 'Leda' as const, voiceover: 'Suatu hari, Nara bertemu Arka di sebuah kafe.' }]
  assert.ok(validasiDialogDracin(dongeng, bible).some((m) => m.includes('narasi')), 'voiceover dongeng harus ditandai')
  const satuTokoh = Array.from({ length: 6 }, () => ({ speaker: 'Arka', voice: 'Kore' as const, voiceover: 'Aku di sini.' }))
  assert.ok(validasiDialogDracin(satuTokoh, bible).some((m) => m.includes('bergantian')), '6 scene 1 tokoh harus ditandai')
  const suaraSalah = [{ speaker: 'Arka', voice: 'Leda' as const, voiceover: 'Kamu lagi di mana?' }]
  assert.ok(validasiDialogDracin(suaraSalah, bible).some((m) => m.includes('suara')), 'suara bukan suara pembicara harus ditandai')
  assert.ok(validasiDialogDracin([], bible).length > 0, 'tanpa scene harus ditandai')
})

test('dracin dialog: konteks continue melarang narasi penjelasan', () => {
  const history: DracinHistory = { judul: 'Cinta di Balik Kontrak', logline: 'Logline.', bible: bibleContoh(), episode: [episodeContoh(1)] }
  assert.ok(susunKonteksContinue(history).includes('dialog langsung tokoh, bukan narasi'), 'larangan narasi harus ada di konteks continue')
})

// ============================================================================
// SUARA DRACIN PER GENDER + MITIGASI LIP SYNC OPSI A (2026-12-08)
// Isabella: tokoh cewek suara cewek, tokoh cowok suara cowok — jangan
// acak. Akar masalah: bible tidak punya field gender, default suara
// Kore/Sulafat (keduanya cewek) sehingga tokoh cowok otomatis bersuara
// cewek. Pemetaan gender suara di bawah JUJUR: Google tidak memberi
// label gender resmi — ini persepsi yang dilaporkan luas (lihat
// omniScript.ts). Mitigasi lip sync: dialog 35-45 kata supaya suara
// mengisi ~13-14 detik scene, BUKAN lip sync sungguhan.
// ============================================================================

test('dracin suara gender: pemetaan 14 perempuan + 16 laki-laki menutupi semua 30 suara, tanpa dobel', () => {
  assert.equal(SUARA_DRACIN_PEREMPUAN.length, 14, 'suara perempuan harus 14')
  assert.equal(SUARA_DRACIN_LAKI_LAKI.length, 16, 'suara laki-laki harus 16')
  const semua = [...SUARA_DRACIN_PEREMPUAN, ...SUARA_DRACIN_LAKI_LAKI]
  assert.equal(new Set(semua).size, 30, 'tidak ada suara yang masuk dua daftar')
  for (const option of NARASI_VOICE_OPTIONS) {
    assert.ok(semua.includes(option.id), `suara ${option.id} harus masuk salah satu daftar gender`)
  }
  assert.equal(genderSuaraDracin('Achernar'), 'perempuan')
  assert.equal(genderSuaraDracin('Kore'), 'perempuan')
  assert.equal(genderSuaraDracin('Sulafat'), 'perempuan')
  assert.equal(genderSuaraDracin('Puck'), 'laki-laki')
  assert.equal(genderSuaraDracin('Charon'), 'laki-laki')
  assert.equal(genderSuaraDracin('TidakAda'), null, 'suara tidak dikenal = null')
})

test('dracin suara gender: cari suara pertama gender itu yang belum dipakai', () => {
  assert.equal(suaraDracinUntukGender('perempuan', []), 'Achernar')
  assert.equal(suaraDracinUntukGender('laki-laki', []), 'Achird')
  assert.equal(suaraDracinUntukGender('perempuan', ['Achernar']), 'Aoede', 'suara yang sudah dipakai dilewati')
  assert.equal(suaraDracinUntukGender('laki-laki', ['Achird', 'Algenib']), 'Algieba')
  assert.equal(cariSuaraDracinBelumDipakai([], 'perempuan'), 'Achernar', 'cari suara memakai gender bila diberikan')
  assert.equal(cariSuaraDracinBelumDipakai(['Achernar', 'Kore'], 'perempuan'), 'Aoede')
  assert.equal(cariSuaraDracinBelumDipakai(['Achernar']), 'Kore', 'tanpa gender, perilaku lama dipertahankan')
})

test('dracin suara gender: tebak gender dari peran/penampilan, jangan menebak bila tidak ada petunjuk', () => {
  assert.equal(tebakGenderTokohDracin({ peran: 'Gadis miskin' }), 'perempuan')
  assert.equal(tebakGenderTokohDracin({ peran: 'CEO wanita' }), 'perempuan')
  assert.equal(tebakGenderTokohDracin({ penampilan: 'Rambut panjang, ibu dua anak' }), 'perempuan')
  assert.equal(tebakGenderTokohDracin({ peran: 'Pria tampan' }), 'laki-laki')
  assert.equal(tebakGenderTokohDracin({ peran: 'Ayah yang tegas' }), 'laki-laki')
  assert.equal(tebakGenderTokohDracin({ gender: 'laki-laki', peran: 'Gadis miskin' }), 'laki-laki', 'gender eksplisit menang atas tebakan')
  assert.equal(tebakGenderTokohDracin({ peran: 'CEO dingin' }), null, 'CEO dingin tanpa petunjuk = tidak diketahui, jangan ditebak')
  assert.equal(tebakGenderTokohDracin({ peran: 'Sahabat lama' }), null)
  assert.equal(tebakGenderTokohDracin({ nama: 'Arka' }), null, 'nama saja bukan petunjuk gender')
})

test('dracin suara gender: validasi bible menandai suara yang tidak cocok gender tokoh', () => {
  const bible = bibleContoh()
  bible.tokoh[0].gender = 'laki-laki'
  bible.tokoh[0].suara = 'Puck'
  bible.tokoh[1].gender = 'perempuan'
  const lolos = validasiDracinBible(bible)
  assert.equal(lolos.ok, true, 'suara sesuai gender harus lolos')
  bible.tokoh[0].suara = 'Kore'
  const gagal = validasiDracinBible(bible)
  assert.equal(gagal.ok, false)
  assert.ok(gagal.masalah.some((m) => m.includes('Tokoh 1') && m.includes('tidak cocok')), 'masalah harus menyebut suara tidak cocok gender')
  const tanpaGender = bibleContoh()
  assert.equal(validasiDracinBible(tanpaGender).ok, true, 'bible lama tanpa gender tetap lolos bila suaranya valid')
})

test('dracin suara gender: parse bible lama memperbaiki suara yang tidak cocok gender', () => {
  // Bible lama dari storage: tokoh cowok (peran "Pria tampan") bersuara
  // Kore (cewek) — persis bug di video Isabella. Parse harus mengganti
  // suaranya ke suara laki-laki, tanpa membuang data tokoh lain.
  const lama = {
    judul: 'Cinta di Balik Kontrak',
    logline: 'Logline.',
    trope: '',
    tokoh: [
      { nama: 'Arka', peran: 'Pria tampan', umur: '28 tahun', penampilan: 'Tinggi', pakaianKhas: 'Jas', sifat: 'Dingin', suara: 'Kore' },
      { nama: 'Nara', peran: 'Gadis miskin', umur: '24 tahun', penampilan: 'Rambut panjang', pakaianKhas: 'Blus', sifat: 'Ceria', suara: 'Leda' },
    ],
    narator: 'Achernar',
  }
  const hasil = parseDracinBible(lama)
  assert.ok(hasil, 'bible lama harus tetap bisa dimuat')
  assert.equal(genderSuaraDracin(hasil!.tokoh[0].suara), 'laki-laki', 'suara tokoh cowok harus diganti ke suara laki-laki')
  assert.equal(hasil!.tokoh[0].nama, 'Arka', 'nama tokoh tidak boleh berubah saat suara diganti')
  assert.equal(hasil!.tokoh[1].suara, 'Leda', 'suara tokoh cewek yang sudah cocok dipertahankan')
  assert.equal(hasil!.tokoh[0].gender, 'laki-laki', 'gender tebakan ikut tersimpan')
  // Bible lama tanpa petunjuk gender: suara dipertahankan apa adanya.
  const tanpaPetunjuk = { ...lama, tokoh: [{ ...lama.tokoh[0], peran: 'CEO dingin', suara: 'Kore' }, lama.tokoh[1]] }
  assert.equal(parseDracinBible(tanpaPetunjuk)!.tokoh[0].suara, 'Kore', 'tanpa petunjuk gender, suara lama dipertahankan')
})

test('dracin suara gender: parse tokoh otomatis memakai gender Gemini + suara sesuai gender', () => {
  const mentah = [
    { nama: 'Bimo', peran: 'CEO dingin', umur: '30 tahun', penampilan: 'Rambut hitam rapi', pakaianKhas: 'Jas hitam', sifat: 'Dingin', gender: 'laki-laki' },
    { nama: 'Sinta', peran: 'Gadis miskin', umur: '25 tahun', penampilan: 'Rambut panjang', pakaianKhas: 'Blus putih', sifat: 'Ceria', gender: 'perempuan' },
  ]
  // Bible contoh: slot 1 bersuara Kore (cewek) — tidak cocok untuk Bimo
  // (laki-laki), jadi harus diganti; slot 2 Leda (cewek) cocok untuk Sinta.
  const hasil = parseTokohDracinOtomatis(mentah, bibleContoh())
  assert.ok(hasil, 'tokoh lengkap dengan gender harus ter-parse')
  assert.equal(genderSuaraDracin(hasil![0].suara), 'laki-laki', 'tokoh laki-laki harus bersuara laki-laki')
  assert.notEqual(hasil![0].suara, 'Kore', 'suara slot yang tidak cocok gender harus diganti')
  assert.equal(hasil![1].suara, 'Leda', 'suara slot yang cocok gender dipertahankan')
  assert.equal(hasil![0].gender, 'laki-laki')
  assert.equal(hasil![1].gender, 'perempuan')
  // Tanpa gender dari Gemini: ditebak dari peran.
  const tanpaGender = [
    { nama: 'Bimo', peran: 'Pria tampan', umur: '30 tahun', penampilan: 'Rambut hitam rapi', pakaianKhas: 'Jas hitam', sifat: 'Dingin' },
    { nama: 'Sinta', peran: 'Gadis miskin', umur: '25 tahun', penampilan: 'Rambut panjang', pakaianKhas: 'Blus putih', sifat: 'Ceria' },
  ]
  const hasilTebak = parseTokohDracinOtomatis(tanpaGender, bibleContoh())
  assert.ok(hasilTebak)
  assert.equal(genderSuaraDracin(hasilTebak![0].suara), 'laki-laki', 'tanpa gender dari Gemini, peran "Pria tampan" ditebak laki-laki')
  assert.equal(hasilTebak![1].suara, 'Leda')
})

test('dracin suara gender: bible teks memuat gender supaya Gemini konsisten', () => {
  const bible = bibleContoh()
  bible.tokoh[0].gender = 'laki-laki'
  bible.tokoh[1].gender = 'perempuan'
  const teks = susunBibleTeks(bible)
  assert.ok(teks.includes('Arka (laki-laki,'), 'bible teks harus menyebut gender Arka')
  assert.ok(teks.includes('Nara (perempuan,'), 'bible teks harus menyebut gender Nara')
})

test('dracin lip sync mitigasi A: anggaran kata dialog 35-45 supaya suara mengisi scene', () => {
  assert.equal(MIN_KATA_DIALOG_DRACIN, 35)
  assert.equal(MAKS_KATA_DIALOG_DRACIN, 45)
  assert.ok(MAKS_KATA_DIALOG_DRACIN > MAKS_KATA_VOICEOVER, 'dialog Dracin harus lebih panjang dari narasi 33 kata')
  const panjang = Array.from({ length: 50 }, (_, i) => `kata${i + 1}`).join(' ')
  assert.equal(potongVoiceoverOmni(panjang, MAKS_KATA_DIALOG_DRACIN).split(/\s+/).length, 45, 'dialog dipotong di 45 kata')
  assert.equal(potongVoiceoverOmni(panjang).split(/\s+/).length, 33, 'default narasi tetap 33 kata')
  assert.ok(CONTOH_DIALOG_DRACIN.includes('SUARA MENGIKUTI GENDER TOKOH'), 'penegasan suara per gender harus ada di contoh dialog')
})

// ============================================================================
// DRACIN — prompt video lip sync NexaBot Omni Flash 1.2 (2026-12-08)
// ============================================================================

test('dracin prompt lip sync: prompt membawa dialog + nama pembicara, tanpa larangan bicara', () => {
  const visual = 'Close-up Nara in the rain, holding a letter, cinematic lighting.'
  const dialog = 'Ternyata selama ini, aku bukan anak tukang roti miskin itu. Kenapa perusahaan ini menyebut namaku?'
  const prompt = susunPromptVideoDracin(visual, 'Nara', dialog, 'perempuan')
  assert.match(prompt, /Close-up Nara in the rain/, 'visual scene harus tetap ada')
  assert.match(prompt, /Dialogue \/ lip sync: the character Nara speaks/, 'arahan lip sync + nama pembicara harus ada')
  assert.ok(prompt.includes(dialog), 'teks dialog lengkap harus dilempar ke NexaBot')
  assert.match(prompt, /lip movements .* synchronized to these exact words/, 'bibir harus disinkronkan ke kata-kata dialog')
  assert.match(prompt, /Only Nara speaks in this scene/, 'hanya pembicara yang bicara di scene itu')
  assert.match(prompt, /Duration: exactly 15 seconds/)
  assert.doesNotMatch(prompt, /no spoken dialogue/i, 'larangan bicara tidak boleh ada di prompt Dracin')
  // Catatan: arahan lip sync sendiri memang menulis "No narration, no
  // voiceover from an off-screen narrator" — itu BUKAN larangan bicara,
  // melainkan penegas hanya pembicara yang bicara di scene itu.
  assert.doesNotMatch(prompt, /narrator voice will be added separately/i)
})

test('dracin prompt lip sync: kata ganti mengikuti gender tokoh, netral bila tidak diketahui', () => {
  const cewek = susunPromptVideoDracin('Visual.', 'Nara', 'Aku tidak akan menyerah.', 'perempuan')
  assert.match(cewek, /she mouth moves as she says each word/, 'tokoh cewek memakai she/her')
  assert.match(cewek, /without moving her lips/)
  const cowok = susunPromptVideoDracin('Visual.', 'Arka', 'Dengarkan aku dulu.', 'laki-laki')
  assert.match(cowok, /he mouth moves as he says each word/, 'tokoh cowok memakai he/his')
  assert.match(cowok, /without moving his lips/)
  const netral = susunPromptVideoDracin('Visual.', 'Raka', 'Aku tidak akan menyerah.')
  assert.match(netral, /the speaking character mouth moves as the speaking character says each word/, 'gender tidak diketahui memakai frasa netral')
  assert.doesNotMatch(netral, /\bshe\b|\bhe\b/, 'frasa netral tidak boleh memakai she/he')
})

test('dracin prompt lip sync: dialog dipotong 45 kata — teks yang sama persis dengan TTS NexaBot', () => {
  const panjang = Array.from({ length: 50 }, (_, i) => `kata${i + 1}`).join(' ')
  const prompt = susunPromptVideoDracin('Visual.', 'Nara', panjang, 'perempuan')
  const dialogTts = potongVoiceoverOmni(panjang, MAKS_KATA_DIALOG_DRACIN)
  assert.ok(prompt.includes(dialogTts), 'dialog di prompt video harus sama persis dengan yang dipakai TTS')
  assert.doesNotMatch(prompt, /kata46/, 'kata ke-46 ke atas tidak boleh ikut ke prompt')
})

test('dracin prompt lip sync: tiap scene memakai dialognya sendiri, dan idempoten', () => {
  const satu = susunPromptVideoDracin('Visual satu.', 'Nara', 'Kamu lagi di mana? Aku sudah menunggumu.', 'perempuan')
  const dua = susunPromptVideoDracin('Visual dua.', 'Arka', 'Jangan pergi. Dengarkan aku dulu.', 'laki-laki')
  assert.ok(satu.includes('Kamu lagi di mana?'), 'scene 1 memakai dialog scene 1')
  assert.ok(!satu.includes('Jangan pergi'), 'scene 1 tidak boleh memakai dialog scene 2')
  assert.ok(dua.includes('Jangan pergi'), 'scene 2 memakai dialog scene 2')
  assert.ok(!dua.includes('Kamu lagi di mana?'), 'scene 2 tidak boleh memakai dialog scene 1')
  assert.equal(susunPromptVideoDracin(satu, 'Nara', 'Kamu lagi di mana? Aku sudah menunggumu.', 'perempuan'), satu, 'dipanggil 2x hasilnya sama')
})

test('dracin prompt lip sync: arahan bisu lama dibuang, dialog kosong tidak menambah arahan', () => {
  const lama = [
    'Close-up Nara, cinematic lighting.',
    'Audio direction: no spoken dialogue, no narration, no voiceover, and no singing in the generated video. Use only soft ambient sound effects; the fixed narrator voice will be added separately.',
    'A voiceover narrates in Indonesian, saying exactly: "Suara lama."',
  ].join('\n')
  const prompt = susunPromptVideoDracin(lama, 'Nara', 'Aku tidak akan menyerah.', 'perempuan')
  assert.doesNotMatch(prompt, /no spoken dialogue/i, 'arahan bisu lama harus dibuang')
  assert.doesNotMatch(prompt, /Suara lama/, 'baris voiceover lama harus dibuang')
  assert.match(prompt, /Dialogue \/ lip sync: the character Nara speaks/, 'arahan lip sync baru harus ada')
  const kosong = susunPromptVideoDracin('Visual.', 'Nara', '', 'perempuan')
  assert.doesNotMatch(kosong, /Dialogue \/ lip sync:/, 'dialog kosong tidak boleh menambah arahan lip sync')
  assert.doesNotMatch(kosong, /no spoken dialogue/i, 'dialog kosong juga tidak boleh mengembalikan larangan bicara')
})
