/**
 * Aturan skrip/narasi untuk video Omni 15 detik per scene.
 *
 * Dipakai ARKX Animasi supaya panjang voiceover SELALU muat diucapkan
 * dalam satu video 15 detik, dan instruksi voiceover di prompt video tidak
 * dobel / tidak beda teks dengan field voiceover yang ditampilkan ke user.
 */

export const OMNI_DURATION_SECONDS = 15
/** ~150 kata/menit → 15 detik ≈ 37 kata; 33 kata memberi ruang jeda & napas. */
export const MAKS_KATA_VOICEOVER = 33

/**
 * Pilihan suara tetap untuk Narasi Bebas.
 *
 * Video tiap scene dibuat oleh job NexaBot yang terpisah. Bila suara
 * diserahkan ke model video, identitas narator bisa berubah antar-scene
 * walaupun prompt-nya sama. Karena itu Narasi Bebas memakai satu voice TTS
 * yang sama untuk semua scene, lalu track audio hasil video diganti.
 * Nilai `id` harus tetap termasuk daftar yang diterima endpoint /api/tts.
 */
export const NARASI_VOICE_OPTIONS = [
  { id: 'Achernar', label: 'Achernar · lembut' },
  { id: 'Kore', label: 'Kore · tegas & jelas' },
  { id: 'Sulafat', label: 'Sulafat · hangat' },
  { id: 'Puck', label: 'Puck · ceria' },
  { id: 'Charon', label: 'Charon · tenang & informatif' },
  { id: 'Zephyr', label: 'Zephyr · cerah' },
  { id: 'Fenrir', label: 'Fenrir · bersemangat' },
  { id: 'Leda', label: 'Leda · muda & ringan' },
  { id: 'Orus', label: 'Orus · tegas' },
  { id: 'Aoede', label: 'Aoede · santai' },
  { id: 'Callirrhoe', label: 'Callirrhoe · rileks' },
  { id: 'Autonoe', label: 'Autonoe · cerah' },
  { id: 'Enceladus', label: 'Enceladus · berdesah' },
  { id: 'Iapetus', label: 'Iapetus · jernih' },
  { id: 'Umbriel', label: 'Umbriel · rileks' },
  { id: 'Algieba', label: 'Algieba · halus' },
  { id: 'Despina', label: 'Despina · halus' },
  { id: 'Erinome', label: 'Erinome · jernih' },
  { id: 'Algenib', label: 'Algenib · serak khas' },
  { id: 'Rasalgethi', label: 'Rasalgethi · informatif' },
  { id: 'Laomedeia', label: 'Laomedeia · ceria' },
  { id: 'Alnilam', label: 'Alnilam · tegas' },
  { id: 'Schedar', label: 'Schedar · rata & stabil' },
  { id: 'Gacrux', label: 'Gacrux · dewasa' },
  { id: 'Pulcherrima', label: 'Pulcherrima · lugas' },
  { id: 'Achird', label: 'Achird · ramah' },
  { id: 'Zubenelgenubi', label: 'Zubenelgenubi · kasual' },
  { id: 'Vindemiatrix', label: 'Vindemiatrix · lembut' },
  { id: 'Sadachbia', label: 'Sadachbia · lincah' },
  { id: 'Sadaltager', label: 'Sadaltager · berwawasan' },
] as const

export type NarasiVoiceId = (typeof NARASI_VOICE_OPTIONS)[number]['id']

export const DEFAULT_NARASI_VOICE: NarasiVoiceId = 'Achernar'

export function isNarasiVoiceId(value: unknown): value is NarasiVoiceId {
  return NARASI_VOICE_OPTIONS.some((option) => option.id === value)
}

export function hitungKataOmni(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

/** Potong voiceover supaya pas dibacakan dalam 15 detik (tanpa memotong di tengah kata). */
export function potongVoiceoverOmni(teks: string, maksKata: number = MAKS_KATA_VOICEOVER): string {
  const kata = String(teks || '').trim().split(/\s+/).filter(Boolean)
  if (kata.length <= maksKata) return kata.join(' ')
  const dipotong = kata.slice(0, maksKata).join(' ')
  return /[.,!?;:]$/.test(dipotong) ? dipotong : dipotong + '.'
}

/**
 * Bangun prompt video dengan SATU instruksi voiceover yang persis sama dengan
 * teks yang dipakai UI. Baris voiceover lama dibuang dulu (Gemini sering
 * menambahkannya sendiri), jadi hasilnya selalu konsisten & idempoten.
 */
export function susunPromptVideoOmni(
  prompt: string,
  voiceover: string,
  durasiDetik: number = OMNI_DURATION_SECONDS,
): string {
  const vo = potongVoiceoverOmni(voiceover)
  const dasar = String(prompt || '')
    .split(/\r?\n/)
    .filter((baris) => !/\bvoiceover\b/i.test(baris))
    .join('\n')
    .trim()
  const durasi = `Duration: exactly ${durasiDetik} seconds.`
  const adaDurasi = new RegExp(`duration[^\\n]*${durasiDetik}`, 'i').test(dasar)
  const bagian = [adaDurasi ? dasar : `${dasar}\n${durasi}`.trim()]
  if (vo) {
    bagian.push(
      `A voiceover narrates in Indonesian (Bahasa Indonesia), warm and friendly tone, saying exactly: "${vo}". No English speech.`,
    )
  }
  return bagian.filter(Boolean).join('\n')
}

/**
 * Prompt video Narasi Bebas tanpa suara bawaan model.
 *
 * Narator ditambahkan terpisah dengan satu voice TTS yang sama untuk semua
 * scene. Instruksi voiceover lama dibuang supaya model video tidak membuat
 * suara lain yang identitasnya berubah-ubah. Fungsi ini idempoten.
 */
export function susunPromptVideoNarasiBebas(
  prompt: string,
  durasiDetik: number = OMNI_DURATION_SECONDS,
): string {
  const dasar = String(prompt || '')
    .split(/\r?\n/)
    .filter((baris) => !/\bvoiceover\b/i.test(baris))
    .filter((baris) => !/no spoken dialogue/i.test(baris))
    .join('\n')
    .trim()
  const durasi = `Duration: exactly ${durasiDetik} seconds.`
  const adaDurasi = new RegExp(`duration[^\\n]*${durasiDetik}`, 'i').test(dasar)
  const bagian = [adaDurasi ? dasar : `${dasar}\n${durasi}`.trim()]
  bagian.push(
    'Audio direction: no spoken dialogue, no narration, no voiceover, and no singing in the generated video. Use only soft ambient sound effects and gentle background music; the fixed narrator voice will be added separately.',
  )
  return bagian.filter(Boolean).join('\n')
}

/**
 * Instruksi karakter konsisten untuk mode i2v (ingredient) NexaBot:
 * foto referensi yang sama dikirim di semua scene, prompt menegaskan
 * wajah, rambut, dan pakaian karakter tidak berubah antar-scene.
 * Idempoten — aman dipanggil berulang pada prompt yang sama.
 */
export const INSTRUKSI_KARAKTER_KONSISTEN =
  'Character consistency: the main character must be exactly the same person/character as in the reference image in every scene — same face, same hairstyle, same outfit and colors. Do not change, replace, or redesign the character; only the action, pose, camera, and background follow the scene description.'

export function pastikanKarakterKonsisten(prompt: string): string {
  const dasar = String(prompt || '').trim()
  if (/character consistency: the main character must be exactly/i.test(dasar)) return dasar
  return dasar ? `${dasar}\n${INSTRUKSI_KARAKTER_KONSISTEN}` : INSTRUKSI_KARAKTER_KONSISTEN
}

// ============================================================================
// MODE DRACIN — drama Cina versi Indonesia (Narasi Bebas, 6 scene = 90 detik)
// ============================================================================

export const MAKS_TOKOH_DRACIN = 3
export const MIN_TOKOH_DRACIN = 2
export const MAKS_JUDUL_DRACIN = 5
export const GAYA_DRACIN = 'Dracin Sinematik'
export const MAKS_ARAH_LANJUTAN = 300
export const MAKS_RINGKASAN_EPISODE = 600
export const DRACIN_BIBLE_KEY = 'arkxHealthDracinBible'
export const DRACIN_HISTORY_KEY = 'arkxHealthDracinHistory'

export interface DracinTokoh {
  nama: string
  peran: string
  umur: string
  penampilan: string
  pakaianKhas: string
  sifat: string
  suara: NarasiVoiceId
}

export interface DracinBible {
  judul: string
  logline: string
  trope: string
  tokoh: DracinTokoh[]
  narator: NarasiVoiceId
}

/** Satu scene Dracin — sama seperti scene Omni, ditambah pembicara + suara. */
export interface DracinScene {
  scene: number
  role: string
  speaker?: string
  voice?: NarasiVoiceId
  voiceover: string
  visual: string
  video_prompt: string
}

export interface DracinEpisode {
  episode: number
  judul: string
  logline: string
  ringkasan: string
  cliffhanger: string
  scenes: DracinScene[]
  arahLanjutan?: string
}

export interface DracinHistory {
  judul: string
  logline: string
  bible: DracinBible
  episode: DracinEpisode[]
}

/** Cari suara TTS pertama yang belum dipakai (narator + tokoh harus beda). */
export function cariSuaraDracinBelumDipakai(dipakai: Array<string | undefined | null>): NarasiVoiceId {
  const sudah = new Set(dipakai.filter(Boolean))
  for (const option of NARASI_VOICE_OPTIONS) {
    if (!sudah.has(option.id)) return option.id
  }
  return DEFAULT_NARASI_VOICE
}

export function buatTokohDracinKosong(suara: NarasiVoiceId): DracinTokoh {
  return { nama: '', peran: '', umur: '', penampilan: '', pakaianKhas: '', sifat: '', suara }
}

export function buatBibleDracinKosong(narator: NarasiVoiceId = DEFAULT_NARASI_VOICE): DracinBible {
  const suaraNarator = isNarasiVoiceId(narator) ? narator : DEFAULT_NARASI_VOICE
  const suaraTokoh1 = cariSuaraDracinBelumDipakai([suaraNarator])
  const suaraTokoh2 = cariSuaraDracinBelumDipakai([suaraNarator, suaraTokoh1])
  return {
    judul: '',
    logline: '',
    trope: '',
    tokoh: [buatTokohDracinKosong(suaraTokoh1), buatTokohDracinKosong(suaraTokoh2)],
    narator: suaraNarator,
  }
}

/**
 * Validasi ketat Character Bible sebelum generate scene. Semua masalah
 * dikembalikan sekaligus (bukan satu-satu) supaya form bisa menampilkannya.
 */
export function validasiDracinBible(bible: unknown): { ok: boolean; masalah: string[] } {
  const masalah: string[] = []
  if (!bible || typeof bible !== 'object') return { ok: false, masalah: ['Character Bible belum diisi.'] }
  const b = bible as Partial<DracinBible>
  if (!String(b.judul || '').trim()) masalah.push('Judul Dracin belum dipilih.')
  if (!String(b.logline || '').trim()) masalah.push('Logline judul belum ada.')
  if (!Array.isArray(b.tokoh) || b.tokoh.length < MIN_TOKOH_DRACIN || b.tokoh.length > MAKS_TOKOH_DRACIN) {
    masalah.push(`Isi ${MIN_TOKOH_DRACIN}-${MAKS_TOKOH_DRACIN} tokoh utama.`)
  } else {
    const dipakai: string[] = []
    const namaDipakai: string[] = []
    b.tokoh.forEach((t, i) => {
      const label = `Tokoh ${i + 1}`
      if (!t || typeof t !== 'object') {
        masalah.push(`${label} belum lengkap.`)
        return
      }
      if (!String(t.nama || '').trim()) masalah.push(`${label}: nama belum diisi.`)
      else if (String(t.nama).trim().toLowerCase() === 'narator') {
        masalah.push(`${label}: namanya tidak boleh 'Narator'.`)
      } else if (namaDipakai.includes(String(t.nama).trim().toLowerCase())) {
        masalah.push(`${label}: namanya sama dengan tokoh lain - tiap tokoh harus beda nama.`)
      } else {
        namaDipakai.push(String(t.nama).trim().toLowerCase())
      }
      if (!String(t.peran || '').trim()) masalah.push(`${label}: peran belum diisi.`)
      if (!String(t.penampilan || '').trim()) masalah.push(`${label}: penampilan belum diisi.`)
      if (!String(t.pakaianKhas || '').trim()) masalah.push(`${label}: pakaian khas belum diisi.`)
      if (!String(t.sifat || '').trim()) masalah.push(`${label}: sifat belum diisi.`)
      if (!isNarasiVoiceId(t.suara)) masalah.push(`${label}: suara tidak valid.`)
      else if (dipakai.includes(t.suara)) masalah.push(`${label}: suaranya sama dengan tokoh lain - tiap tokoh harus beda suara.`)
      else dipakai.push(t.suara)
    })
  }
  if (!isNarasiVoiceId(b.narator)) masalah.push('Suara narator tidak valid.')
  else if (Array.isArray(b.tokoh) && b.tokoh.some((t) => t && t.suara === b.narator)) {
    masalah.push('Suara narator tidak boleh sama dengan suara tokoh.')
  }
  return { ok: masalah.length === 0, masalah }
}

/**
 * Muat bible dari localStorage (atau sumber lain) secara lunak: judul /
 * logline / trope boleh kosong (judul bisa dipilih lagi nanti), tetapi
 * struktur tokoh harus utuh. Suara yang tidak valid / dobel diperbaiki ke
 * suara unik berikutnya — jangan pernah memakai string mentah dari storage.
 */
export function parseDracinBible(value: unknown): DracinBible | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<DracinBible>
  if (!Array.isArray(v.tokoh) || v.tokoh.length < MIN_TOKOH_DRACIN || v.tokoh.length > MAKS_TOKOH_DRACIN) return null
  const dipakai: string[] = []
  const tokoh: DracinTokoh[] = []
  for (const t of v.tokoh) {
    if (!t || typeof t !== 'object') return null
    const suara =
      isNarasiVoiceId(t.suara) && !dipakai.includes(t.suara)
        ? t.suara
        : cariSuaraDracinBelumDipakai(dipakai)
    dipakai.push(suara)
    tokoh.push({
      nama: String(t.nama || '').trim(),
      peran: String(t.peran || '').trim(),
      umur: String(t.umur || '').trim(),
      penampilan: String(t.penampilan || '').trim(),
      pakaianKhas: String(t.pakaianKhas || '').trim(),
      sifat: String(t.sifat || '').trim(),
      suara,
    })
  }
  const narator =
    isNarasiVoiceId(v.narator) && !dipakai.includes(v.narator)
      ? v.narator
      : cariSuaraDracinBelumDipakai(dipakai)
  return {
    judul: String(v.judul || '').trim(),
    logline: String(v.logline || '').trim(),
    trope: String(v.trope || '').trim(),
    tokoh,
    narator,
  }
}

/**
 * Muat riwayat episode dari localStorage secara lunak: episode yang
 * judulnya beda dari judul seri dibuang (bukan menggagalkan seluruh
 * riwayat); penomoran harus tetap urut 1..n tanpa lompat.
 */
export function parseDracinHistory(value: unknown): DracinHistory | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<DracinHistory>
  const judul = String(v.judul || '').trim()
  const logline = String(v.logline || '').trim()
  if (!judul || !logline) return null
  const bible = parseDracinBible(v.bible)
  if (!bible) return null
  if (!Array.isArray(v.episode) || v.episode.length === 0) return null
  const episode: DracinEpisode[] = []
  for (const e of v.episode) {
    if (!e || typeof e !== 'object') continue
    if (String(e.judul || '').trim() !== judul) continue
    if (!Array.isArray(e.scenes) || e.scenes.length === 0) continue
    const scenes: DracinScene[] = []
    for (const s of e.scenes) {
      if (!s || typeof s !== 'object') continue
      scenes.push({
        scene: Number(s.scene) || scenes.length + 1,
        role: String(s.role || ''),
        speaker: s.speaker ? String(s.speaker) : undefined,
        voice: isNarasiVoiceId(s.voice) ? s.voice : undefined,
        voiceover: String(s.voiceover || ''),
        visual: String(s.visual || ''),
        video_prompt: String(s.video_prompt || ''),
      })
    }
    if (scenes.length === 0) continue
    episode.push({
      episode: episode.length + 1,
      judul,
      logline,
      ringkasan: String(e.ringkasan || '').trim(),
      cliffhanger: String(e.cliffhanger || '').trim(),
      scenes,
      ...(e.arahLanjutan ? { arahLanjutan: String(e.arahLanjutan) } : {}),
    })
  }
  if (episode.length === 0) return null
  return { judul, logline, bible, episode }
}

/**
 * Format kanonis SATU string Character Bible. String inilah yang ditempel
 * verbatim ke prompt Gemini dan ke tiap video_prompt — satu sumber
 * kebenaran: bila format ini berubah, semua scene berubah bersama.
 */
export function susunBibleTeks(bible: DracinBible): string {
  const tokoh = bible.tokoh
    .map((t, i) => {
      const identitas = [t.peran, t.umur].filter(Boolean).join(', ')
      return `Tokoh ${i + 1}: ${t.nama} (${identitas}) - Penampilan: ${t.penampilan}; Pakaian khas: ${t.pakaianKhas}; Sifat: ${t.sifat}`
    })
    .join(' | ')
  return `Judul: "${bible.judul}" - Logline: ${bible.logline} | ${tokoh}`
}

/** Tempel bible verbatim ke prompt video. Idempoten — aman dipanggil berulang. */
export const INSTRUKSI_BIBLE_VERBATIM =
  'Use ONLY these character descriptions verbatim. Do not change, rename, redesign, or swap any character.'

export function tempelBibleKePromptVideo(prompt: string, bibleTeks: string): string {
  const dasar = String(prompt || '').trim()
  const teks = String(bibleTeks || '').trim()
  if (!teks) return dasar
  if (dasar.includes(teks)) return dasar
  const blok = `${teks}\n${INSTRUKSI_BIBLE_VERBATIM}`
  return dasar ? `${dasar}\n${blok}` : blok
}

/** Jaminan gaya Dracin Sinematik ada di video_prompt (analog pastikanGaya). */
export function pastikanGayaDracin(prompt: string): string {
  const bersih = String(prompt || '').trim()
  if (!bersih) return `${GAYA_DRACIN} animation.`
  return bersih.toLowerCase().includes(GAYA_DRACIN.toLowerCase())
    ? bersih
    : `${GAYA_DRACIN} animation. ${bersih}`
}

/** Role scene Dracin Ep 1, berurutan sesuai jumlah scene (3/4/6). */
export function peranDracinUntukJumlah(jumlah: number): string[] {
  const penuh = ['Hook', 'Pertemuan', 'Konflik', 'Salah Paham', 'Pengakuan', 'Cliffhanger']
  if (jumlah >= 6) return penuh
  if (jumlah === 4) return ['Hook', 'Pertemuan', 'Konflik', 'Cliffhanger']
  if (jumlah <= 3) return ['Hook', 'Konflik', 'Cliffhanger']
  return [...penuh.slice(0, jumlah - 1), 'Cliffhanger']
}

/** Role scene episode lanjutan — selalu 6 scene dari cliffhanger sebelumnya. */
export function peranDracinLanjutan(): string[] {
  return [
    'Hook (dari cliffhanger sebelumnya)',
    'Perkembangan',
    'Konflik Baru',
    'Salah Paham / Pengungkapan',
    'Pengakuan / Keputusan',
    'Cliffhanger Baru',
  ]
}

/** Batasi arah lanjutan ke 300 karakter, potong di batas kata. */
export function potongArahLanjutan(teks: string): string {
  const bersih = String(teks || '').trim()
  if (bersih.length <= MAKS_ARAH_LANJUTAN) return bersih
  const potong = bersih.slice(0, MAKS_ARAH_LANJUTAN)
  const spasiTerakhir = potong.lastIndexOf(' ')
  return (spasiTerakhir > 0 ? potong.slice(0, spasiTerakhir) : potong).trim()
}

/** Potong ringkasan episode ke 600 karakter, di batas kata. */
export function potongRingkasanEpisode(teks: string): string {
  const bersih = String(teks || '').trim().replace(/\s+/g, ' ')
  if (bersih.length <= MAKS_RINGKASAN_EPISODE) return bersih
  const potong = bersih.slice(0, MAKS_RINGKASAN_EPISODE)
  const spasiTerakhir = potong.lastIndexOf(' ')
  return `${(spasiTerakhir > 0 ? potong.slice(0, spasiTerakhir) : potong).trim()}.`
}

/** Ambil kalimat pertama dari sebuah teks (untuk ringkasan episode lama). */
export function satuKalimat(teks: string): string {
  const bersih = String(teks || '').trim()
  if (!bersih) return ''
  const cocok = bersih.match(/^[^.!?]+[.!?]/)
  const kalimat = cocok ? cocok[0].trim() : bersih
  return kalimat.length <= 200 ? kalimat : `${kalimat.slice(0, 200).trim()}...`
}

/** Satu baris ringkas sebuah episode untuk konteks continue. */
export function ringkasEpisodeUntukContinue(episode: DracinEpisode): string {
  return `Ep ${episode.episode} - ${episode.judul}: ${episode.ringkasan} Cliffhanger: ${episode.cliffhanger}`
}

/**
 * Susun konteks continue untuk Gemini: judul + bible verbatim, ringkasan
 * (3 episode terakhir lengkap + 1 kalimat per episode lama), scene terakhir
 * + cliffhanger, daftar scene yang sudah ada, arah lanjutan user, dan
 * larangan mengulang/mengubah tokoh. Deterministik — konteks yang sama
 * selalu menghasilkan string yang sama.
 */
export function susunKonteksContinue(history: DracinHistory, arahLanjutan = ''): string {
  const { judul, logline, bible } = history
  const semua = history.episode
  const tigaTerakhir = semua.slice(-3)
  const lama = semua.slice(0, -3)
  const bagian: string[] = []
  bagian.push(`Judul (TERKUNCI - jangan diubah): "${judul}"\nLogline: ${logline}\n${susunBibleTeks(bible)}`)
  if (lama.length > 0) {
    bagian.push(
      `Ringkasan episode lama (satu kalimat per episode):\n${lama
        .map((ep) => `Ep ${ep.episode}: ${satuKalimat(ep.ringkasan)}`)
        .join('\n')}`,
    )
  }
  bagian.push(`Ringkasan 3 episode terakhir:\n${tigaTerakhir.map(ringkasEpisodeUntukContinue).join('\n')}`)
  const terakhir = semua[semua.length - 1]
  if (terakhir) {
    bagian.push(
      `Episode terakhir BERAKHIR di cliffhanger ini - episode baru HARUS mulai dari sini.\nCliffhanger: ${terakhir.cliffhanger}`,
    )
    bagian.push(
      `Daftar scene episode terakhir:\n${terakhir.scenes
        .map((s) => `Ep ${terakhir.episode} Scene ${s.scene} (${s.role}): ${s.voiceover}`)
        .join('\n')}`,
    )
    if (lama.length > 0) {
      bagian.push(
        `Role scene episode lama:\n${lama
          .map((ep) => `Ep ${ep.episode}: ${ep.scenes.map((s) => s.role).join(', ')}`)
          .join('\n')}`,
      )
    }
  }
  const arah = potongArahLanjutan(arahLanjutan)
  if (arah) bagian.push(`Instruksi user untuk episode ini (di atas cliffhanger): ${arah}`)
  bagian.push(
    'Larangan: Jangan mengulang plot/scene yang sudah ada. Jangan mengubah nama/sifat/hubungan tokoh. Jangan menyelesaikan konflik utama di episode ini kecuali arah lanjutan memintanya - episode harus berakhir dengan cliffhanger baru. Jangan mengubah judul/logline. Semua voiceover harus dialog langsung tokoh, bukan narasi penjelasan.\n' +
      CONTOH_DIALOG_DRACIN,
  )
  return bagian.join('\n\n')
}

/** Suara TTS untuk sebuah scene Dracin: suara tokoh yang berbicara.
 * Dracin itu drama dialog — narator TIDAK dipakai untuk scene apa pun.
 * Speaker yang tidak dikenal / bukan tokoh (termasuk 'Narator' dari data
 * lama) jatuh ke suara tokoh pertama, bukan ke suara narator. */
export function suaraUntukSpeakerDracin(bible: DracinBible, speaker?: string): NarasiVoiceId {
  const nama = String(speaker || '').trim().toLowerCase()
  if (nama && nama !== 'narator') {
    const tokoh = bible.tokoh.find((t) => t.nama.trim().toLowerCase() === nama)
    if (tokoh) return tokoh.suara
  }
  return bible.tokoh[0]?.suara ?? bible.narator
}

/**
 * Penegasan jalur suara Dracin (Isabella, 2026-12-08): Google (Gemini) HANYA
 * untuk skrip, prompt, dan tokoh; voice over + lip sync semuanya lewat
 * NexaBot. Ditempel ke CONTOH_DIALOG_DRACIN supaya masuk ke SEMUA prompt
 * Dracin (episode pertama, continue, perbaikan dialog, konteks continue)
 * — satu sumber kebenaran, bukan tempelan di satu jalur saja.
 */
export const PENEGASAN_LIPSYNC_NEXABOT_DRACIN = `JALUR SUARA: dialog ini diteruskan ke lip sync NexaBot — diucapkan dengan suara tokoh yang berbicara, BUKAN dibacakan narator Google. Tulis dialog yang wajar diucapkan dan disinkronkan ke gerakan bibir tokoh: kalimat langsung, natural, tanpa arahan suara atau narasi tambahan.`

/**
 * Contoh few-shot dialog Dracin: pola yang BENAR dan yang DILARANG.
 * Dipakai prompt Gemini (episode pertama + continue + perbaikan dialog)
 * dan konteks continue — satu sumber kebenaran supaya contohnya tidak
 * berbeda-beda antar jalur. Bukan teks yang ditampilkan ke user.
 */
export const CONTOH_DIALOG_DRACIN = `CONTOH DIALOG YANG BENAR — pakai pola ini (ucapan langsung tokoh kepada lawan bicaranya):
- Arka: "Kamu lagi di mana? Aku sudah menunggumu dari tadi."
- Nara: "Iya, saya lagi di sini. Maaf, aku terjebak macet."
- Nara: "Kau tidak bisa terus mengatur hidupku, Arka."
- Arka: "Jangan pergi. Dengarkan aku dulu."
CONTOH NARASI YANG DILARANG — JANGAN PERNAH tulis seperti ini:
- "Arka pergi ke kantor tanpa pamit."
- "Mereka pun berpisah malam itu."
- "Keesokan harinya, kontrak itu terbakar."
- "Suatu hari, Nara bertemu Arka di sebuah kafe."
- "Arka adalah CEO muda yang dingin dan berkuasa."
UJI SETIAP VOICEOVER: bisakah kalimat ini diucapkan langsung oleh pembicara kepada lawan bicaranya? Kalau tidak bisa — kalau kalimatnya menceritakan adegan dari luar — itu narasi, dan DILARANG.

${PENEGASAN_LIPSYNC_NEXABOT_DRACIN}`

/**
 * Apakah sebuah voiceover terdengar seperti narasi penjelasan orang
 * ketiga, bukan dialog yang diucapkan tokoh? Heuristik, bukan parser
 * bahasa: kalimat narasi biasanya diawali kata ganti orang ketiga /
 * penanda waktu ("Dia pergi...", "Malam itu, ...", "Suatu hari, ...")
 * atau diawali nama tokoh diikuti kata kerja / kata "adalah" / koma
 * non-vokatif ("Arka menatap Nara.", "Arka adalah CEO...", "Nara,
 * gadis miskin itu, ...") — sedangkan dialog menyapa nama itu dengan
 * koma + kata sapaan ("Arka, kamu di mana?"), bertanya ("Kamu lagi
 * di mana?"), atau memakai kata ganti orang pertama/kedua ("Aku...",
 * "Kamu..."). Kalimat pertama yang berupa pertanyaan selalu dianggap
 * dialog. Kalimat orang pertama ("Aku tidak akan menyerah.") sengaja
 * TIDAK ditandai — itu masih ucapan langsung yang bisa diucapkan tokoh.
 * Dipakai validasi dialog Dracin (dan test) DAN ditegakkan di halaman:
 * perbaikiDialogDracin menolak/menulis ulang voiceover yang lolos
 * deteksi ini — narasi tidak boleh lolos diam-diam ke TTS/video.
 */
// Awal kalimat yang menandai penceritaan orang ketiga / dongeng.
const AWAL_NARASI_DRACIN =
  /^(dia|ia|mereka|keesokan|kemudian|lalu|setelah itu|saat itu|malam itu|pagi itu|hari itu|sementara itu|akhirnya|tiba-tiba|suatu hari|di sebuah|di suatu|di tengah|pada suatu|pada hari|tanpa sadar|dengan hati|dengan perlahan|dengan cepat|dengan tenang|dengan gugup)\b/i

// Kata sapaan / perintah sesudah "Nama," — itu vokatif dialog, bukan narasi.
const SETELAH_KOMA_DIALOG = /^(kamu|kau|kalian|anda|tolong|jangan|maaf|dengar|lihat|hei|sayang|baik|tidak|ya|iya)\b/i

export function apakahNarasiDracin(voiceover: string, bible?: DracinBible): boolean {
  const teks = String(voiceover || '').trim()
  if (!teks) return false
  // Kalimat pertama berupa pertanyaan = ucapan langsung, bukan narasi
  // ("Kamu lagi di mana?", "Lalu kenapa?", "Dia di mana?").
  if (/^[^\n.!?]*\?/.test(teks)) return false
  if (AWAL_NARASI_DRACIN.test(teks)) return true
  if (bible) {
    for (const t of bible.tokoh) {
      const nama = String(t.nama || '').trim()
      if (!nama) continue
      const lolos = nama.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // "Nama adalah/merupakan ..." = deskripsi tokoh, bukan dialog.
      if (new RegExp(`^${lolos}\\s+(adalah|merupakan)\\b`, 'i').test(teks)) return true
      // "Nama, gadis miskin itu, ..." = narasi; "Nama, kamu di mana?" = dialog.
      const koma = teks.match(new RegExp(`^${lolos},\\s*(\\S+)`, 'i'))
      if (koma && !SETELAH_KOMA_DIALOG.test(koma[1])) return true
      // Nama + kata kerja langsung sesudahnya = narasi ("Arka pergi...").
      // Nama + koma/tanya/seru = vokatif dialog ("Arka, kamu di mana?").
      if (new RegExp(`^${lolos}\\s+[^,?!]`, 'i').test(teks)) return true
    }
  }
  return false
}

/** Kanonisasi nama pembicara ke ejaan di bible; null bila bukan tokoh. */
export function kanonisasiSpeakerDracin(speaker: unknown, bible: DracinBible): string | null {
  const nama = String(speaker || '').trim()
  if (!nama || nama.toLowerCase() === 'narator') return null
  const tokoh = bible.tokoh.find((t) => t.nama.trim().toLowerCase() === nama.toLowerCase())
  return tokoh ? tokoh.nama : null
}

/**
 * Perbaiki pembicara semua scene Dracin: tidak ada 'Narator', tidak ada
 * nama di luar bible, dan pembicara bergantian antar scene sebisa
 * mungkin (A-B-A-B...) — 1 scene = 1 tokoh yang berbicara. Pembicara
 * valid yang berbeda dari scene sebelumnya dipertahankan; pembicara yang
 * tidak valid / sama dengan scene sebelumnya diganti tokoh berikutnya
 * dalam urutan bible. Deterministik.
 */
export function seimbangkanPembicaraDracin<T extends { speaker?: string }>(
  scenes: T[],
  bible: DracinBible,
): T[] {
  const namaTokoh = bible.tokoh.map((t) => String(t.nama || '').trim()).filter(Boolean)
  if (namaTokoh.length === 0) return scenes
  let sebelum: string | null = null
  return scenes.map((scene) => {
    const kanonis = kanonisasiSpeakerDracin(scene.speaker, bible)
    let pilih: string
    if (kanonis && kanonis !== sebelum) {
      pilih = kanonis
    } else {
      const mulai = sebelum ? namaTokoh.findIndex((n) => n.toLowerCase() === sebelum!.toLowerCase()) + 1 : 0
      pilih = namaTokoh[((mulai % namaTokoh.length) + namaTokoh.length) % namaTokoh.length]
    }
    sebelum = pilih
    return { ...scene, speaker: pilih }
  })
}

/**
 * Validasi dialog satu episode Dracin: tiap scene harus dibicarakan
 * tokoh dari bible (bukan Narator), voiceover harus dialog langsung
 * (bukan narasi penjelasan), pembicara harus bergantian (tidak semua
 * scene 1 tokoh yang sama), dan suara scene harus suara pembicaranya.
 * Kembalikan daftar masalah (kosong = lolos). Dipakai test dan sebagai
 * jaring pengaman hasil Gemini — perbaikan pembicara dilakukan
 * seimbangkanPembicaraDracin, bukan di sini.
 */
export function validasiDialogDracin(
  scenes: Array<{ speaker?: string; voice?: NarasiVoiceId; voiceover: string }>,
  bible: DracinBible,
): string[] {
  const masalah: string[] = []
  if (!Array.isArray(scenes) || scenes.length === 0) return ['Belum ada scene Dracin.']
  scenes.forEach((scene, i) => {
    const label = `Scene ${i + 1}`
    const kanonis = kanonisasiSpeakerDracin(scene.speaker, bible)
    if (!kanonis) {
      masalah.push(`${label}: pembicara harus nama tokoh dari bible, bukan 'Narator'.`)
    } else if (scene.voice && scene.voice !== suaraUntukSpeakerDracin(bible, kanonis)) {
      masalah.push(`${label}: suara scene bukan suara ${kanonis}.`)
    }
    const vo = String(scene.voiceover || '').trim()
    if (!vo) masalah.push(`${label}: dialog kosong.`)
    else if (apakahNarasiDracin(vo, bible)) {
      masalah.push(`${label}: voiceover masih narasi penjelasan, bukan dialog tokoh ("${vo.slice(0, 60)}").`)
    }
  })
  if (bible.tokoh.length > 1 && scenes.length > 1) {
    const pembicara = scenes.map((s) => kanonisasiSpeakerDracin(s.speaker, bible))
    if (pembicara.every((p) => p && p === pembicara[0])) {
      masalah.push('Semua scene dibicarakan 1 tokoh yang sama — pembicara harus bergantian.')
    }
  }
  return masalah
}

// ============================================================================
// TOKOH OTOMATIS + GANTI NAMA — mode Dracin (2026-12-07)
// Tokoh diisi Gemini dari judul/logline (prefill, tetap bisa diedit), dan
// nama tokoh bisa diganti kapan saja — ganti nama merambat ke scene,
// voiceover, dan riwayat episode, bukan hanya ke bible.
// ============================================================================

/** Batas panjang field tokoh — sama dengan maxLength input form di halaman. */
export const MAKS_NAMA_TOKOH = 40
export const MAKS_PERAN_TOKOH = 60
export const MAKS_UMUR_TOKOH = 20
export const MAKS_PENAMPILAN_TOKOH = 200
export const MAKS_PAKAIAN_TOKOH = 120
export const MAKS_SIFAT_TOKOH = 120

/** True bila ada satu saja field tokoh yang sudah diisi (input manual). */
export function tokohDracinTerisi(bible: DracinBible): boolean {
  return bible.tokoh.some((t) =>
    [t.nama, t.peran, t.umur, t.penampilan, t.pakaianKhas, t.sifat].some((v) => String(v || '').trim()),
  )
}

/**
 * Validasi satu nama baru untuk tokoh ke-`index`: tidak boleh kosong,
 * tidak boleh "Narator" (nama itu dipakai suara narator), tidak boleh
 * sama dengan tokoh lain. Kembalikan pesan galat yang jelas, atau null
 * bila nama boleh dipakai. Pesan dipakai langsung di UI — jangan pernah
 * menolak edit nama diam-diam.
 */
export function validasiNamaTokohDracin(bible: DracinBible, index: number, namaBaru: string): string | null {
  const nama = String(namaBaru || '').trim()
  if (!nama) return 'Nama tokoh tidak boleh kosong.'
  if (nama.toLowerCase() === 'narator') return "Nama tokoh tidak boleh 'Narator' — nama itu dipakai untuk suara narator."
  const duplikat = bible.tokoh.findIndex(
    (t, i) => i !== index && t.nama.trim().toLowerCase() === nama.toLowerCase(),
  )
  if (duplikat >= 0) return `Nama '${nama}' sudah dipakai Tokoh ${duplikat + 1} — tiap tokoh harus beda nama.`
  return null
}

/**
 * Parse hasil JSON Gemini menjadi daftar tokoh otomatis. Syarat ketat:
 * jumlah tokoh harus SAMA dengan jumlah slot di bible (generate ulang
 * tidak boleh menambah/mengurangi slot), tiap tokoh lengkap (nama, peran,
 * umur, penampilan, pakaian khas, sifat), nama tidak duplikat dan bukan
 * "Narator". Suara TIDAK diminta dari Gemini — tiap slot memakai suara
 * yang sudah ada di bible bila masih valid dan unik, kalau tidak suara
 * unik berikutnya (narator selalu dikecualikan). Kembalikan null bila
 * ada yang tidak memenuhi syarat, supaya halaman bisa meminta generate
 * ulang, bukan memakai tokoh setengah jadi.
 */
export function parseTokohDracinOtomatis(value: unknown, bible: DracinBible): DracinTokoh[] | null {
  if (!Array.isArray(value)) return null
  const mentah = value as Array<Partial<DracinTokoh>>
  if (mentah.length !== bible.tokoh.length) return null
  if (mentah.length < MIN_TOKOH_DRACIN || mentah.length > MAKS_TOKOH_DRACIN) return null
  const dipakaiSuara: string[] = [bible.narator]
  const namaDipakai = new Set<string>()
  const tokoh: DracinTokoh[] = []
  for (let i = 0; i < mentah.length; i++) {
    const m = mentah[i]
    if (!m || typeof m !== 'object') return null
    const ambil = (v: unknown, maks: number): string => String(v || '').trim().slice(0, maks)
    const nama = ambil(m.nama, MAKS_NAMA_TOKOH)
    const peran = ambil(m.peran, MAKS_PERAN_TOKOH)
    const umur = ambil(m.umur, MAKS_UMUR_TOKOH)
    const penampilan = ambil(m.penampilan, MAKS_PENAMPILAN_TOKOH)
    const pakaianKhas = ambil(m.pakaianKhas, MAKS_PAKAIAN_TOKOH)
    const sifat = ambil(m.sifat, MAKS_SIFAT_TOKOH)
    if (!nama || !peran || !umur || !penampilan || !pakaianKhas || !sifat) return null
    if (nama.toLowerCase() === 'narator') return null
    if (namaDipakai.has(nama.toLowerCase())) return null
    namaDipakai.add(nama.toLowerCase())
    const suaraSlot = bible.tokoh[i]?.suara
    const suara =
      isNarasiVoiceId(suaraSlot) && !dipakaiSuara.includes(suaraSlot)
        ? suaraSlot
        : cariSuaraDracinBelumDipakai(dipakaiSuara)
    dipakaiSuara.push(suara)
    tokoh.push({ nama, peran, umur, penampilan, pakaianKhas, sifat, suara })
  }
  return tokoh
}

/** Ganti nama tokoh di dalam satu teks — hanya kata utuh (bukan substring). */
export function gantiNamaDiTeks(teks: string, namaLama: string, namaBaru: string): string {
  const lama = String(namaLama || '').trim()
  const baru = String(namaBaru || '').trim()
  if (!lama || !baru || lama.toLowerCase() === baru.toLowerCase()) return String(teks || '')
  const pola = new RegExp(`\\b${lama.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi')
  return String(teks || '').replace(pola, baru)
}

/**
 * Ganti nama tokoh di satu scene: field speaker diganti bila itu tokoh
 * tersebut, voiceover/visual/video_prompt diganti kata-per-kata. Suara
 * scene TIDAK berubah — suara terikat ke slot tokoh, bukan ke nama.
 */
export function gantiNamaTokohDiScene<
  T extends { speaker?: string; voiceover: string; visual: string; video_prompt: string },
>(scene: T, namaLama: string, namaBaru: string): T {
  const lama = String(namaLama || '').trim()
  const baru = String(namaBaru || '').trim()
  if (!lama || !baru || lama.toLowerCase() === baru.toLowerCase()) return scene
  return {
    ...scene,
    speaker:
      scene.speaker && scene.speaker.trim().toLowerCase() === lama.toLowerCase() ? baru : scene.speaker,
    voiceover: gantiNamaDiTeks(scene.voiceover, lama, baru),
    visual: gantiNamaDiTeks(scene.visual, lama, baru),
    video_prompt: gantiNamaDiTeks(scene.video_prompt, lama, baru),
  }
}

/** Ganti nama tokoh di satu episode: scene + ringkasan + cliffhanger. */
export function gantiNamaTokohDiEpisode(episode: DracinEpisode, namaLama: string, namaBaru: string): DracinEpisode {
  return {
    ...episode,
    ringkasan: gantiNamaDiTeks(episode.ringkasan, namaLama, namaBaru),
    cliffhanger: gantiNamaDiTeks(episode.cliffhanger, namaLama, namaBaru),
    scenes: episode.scenes.map((s) => gantiNamaTokohDiScene(s, namaLama, namaBaru)),
  }
}

/**
 * Ganti nama tokoh di seluruh riwayat: bible yang tersimpan di riwayat
 * ikut diganti, begitu juga semua episode. Judul/logline tidak disentuh.
 */
export function gantiNamaTokohDiHistory(history: DracinHistory, namaLama: string, namaBaru: string): DracinHistory {
  const lama = String(namaLama || '').trim()
  const baru = String(namaBaru || '').trim()
  if (!lama || !baru || lama.toLowerCase() === baru.toLowerCase()) return history
  return {
    ...history,
    bible: {
      ...history.bible,
      tokoh: history.bible.tokoh.map((t) =>
        t.nama.trim().toLowerCase() === lama.toLowerCase() ? { ...t, nama: baru } : t,
      ),
    },
    episode: history.episode.map((ep) => gantiNamaTokohDiEpisode(ep, lama, baru)),
  }
}
