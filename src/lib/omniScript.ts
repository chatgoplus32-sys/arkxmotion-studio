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
 * Video tiap scene dibuat oleh job ARKX Nxbot yang terpisah. Bila suara
 * diserahkan ke model video, identitas narator bisa berubah antar-scene
 * walaupun prompt-nya sama. Karena itu Narasi Bebas memakai satu voice TTS
 * yang sama untuk semua scene, lalu track audio hasil video diganti.
 * Voice-over dibuat Natural TTS bawaan NexaBot (keputusan user 2027-01-02,
 * bukan API Gemini; script tetap Gemini). Nilai `id` harus persis daftar
 * voice NexaBot ARKX_API_NEXABOT_TTS_VOICES di shared/arkxApi.ts — dijaga
 * tes kesetaraan daftar.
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
 * Instruksi karakter konsisten untuk mode i2v (ingredient) ARKX Nxbot:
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

/** Narasi tempelan minimum: beberapa kalimat, bukan 1 kata yang dikarang AI. */
export const MIN_KATA_NARASI_BEBAS = 20
export const MIN_KATA_VOICEOVER_SCENE = 15

export interface SceneNarasiMentah { voiceover?: unknown; video_prompt?: unknown; visual?: unknown }

/**
 * Validasi hasil Gemini Narasi Bebas SEBELUM ditampilkan/dibayar:
 * jumlah scene harus persis, tiap voiceover 15-33 kata (tidak dipotong
 * diam-diam di tengah kalimat), prompt video wajib terisi.
 * Mengembalikan pesan error pertama, atau null bila sah.
 */
export function validasiSceneNarasiBebas(scenes: SceneNarasiMentah[], jumlahDiminta: number): string | null {
  if (!Array.isArray(scenes) || scenes.length !== jumlahDiminta) {
    return `AI mengembalikan ${Array.isArray(scenes) ? scenes.length : 0} scene, diminta tepat ${jumlahDiminta}. Coba buat scene lagi.`
  }
  for (let i = 0; i < scenes.length; i++) {
    const vo = String(scenes[i]?.voiceover || '').trim()
    const kata = hitungKataOmni(vo)
    if (kata < MIN_KATA_VOICEOVER_SCENE || kata > MAKS_KATA_VOICEOVER) {
      return `Voiceover scene ${i + 1} ${kata} kata — harus ${MIN_KATA_VOICEOVER_SCENE}-${MAKS_KATA_VOICEOVER} kata agar pas dibacakan. Coba buat scene lagi.`
    }
    if (!String(scenes[i]?.video_prompt || '').trim()) {
      return `Prompt video scene ${i + 1} kosong dari AI. Coba buat scene lagi.`
    }
  }
  return null
}
