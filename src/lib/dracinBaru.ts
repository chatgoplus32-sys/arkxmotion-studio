/**
 * Dracin baru (drama Cina) — rebuild dari nol pakai struktur BBU.
 *
 * Mesin ARKX: cerita + prompt ditulis Gemini, video dibuat ARKX Nxbot
 * Omni Flash 1.2. Lip sync dan suara dialog OTOMATIS dari model video —
 * tidak ada jalur TTS terpisah, tidak ada tempel audio, tidak ada
 * pemisahan suara per tokoh. Fokus file ini: prompt video yang benar.
 *
 * Struktur yang diadopsi dari BBU (Drama China BBU):
 * - 5 langkah: ide cerita → karakter (maks 3) → pengaturan →
 *   character sheet → prompt video per adegan.
 * - Lokasi DIKUNCI: deskripsi lokasi ditulis sekali di rencana, disalin
 *   kata per kata ke setiap adegan yang memakainya.
 * - Garis waktu per adegan: beats nyambung 0 → 15 detik, dialog berupa
 *   lines ber-timestamp, satu pembicara dalam satu waktu, pendengar
 *   mulut tertutup dan mata ke pembicara.
 * - Kontinuitas: tiap adegan mulai dari frame akhir (end state) adegan
 *   sebelumnya.
 * - Ritme drama vertikal TikTok: hook 3 detik pertama, twist di tengah,
 *   micro-cliffhanger di akhir tiap adegan — dialog/lip sync tetap
 *   Bahasa Indonesia sehari-hari.
 * - Validasi + retry: beats harus kontigu, lines tidak tumpang tindih,
 *   pembicara harus anggota cast adegan itu, budget bicara tidak
 *   terlampaui; bila gagal, Gemini diminta perbaiki sekali.
 *
 * Yang disesuaikan ke ARKX: durasi 15 detik (BBU pakai 10 detik),
 * 6 adegan × 15 detik = 90 detik per episode, dialog Bahasa Indonesia.
 */

export const DRACIN_DURASI_SCENE = 15
export const DRACIN_JUMLAH_SCENE = 6
export const DRACIN_MAKS_TOKOH = 3
/** Budget bicara per adegan 15 detik: maks 10 detik bicara, ~25 kata. */
export const DRACIN_MAKS_BARIS_DIALOG = 3
export const DRACIN_MAKS_KATA_DIALOG = 25
export const DRACIN_MAKS_DETIK_BICARA = 10
export const DRACIN_JEDA_MIN_ANTAR_BARIS = 0.4
/** Toleransi kontiguitas beats, mengikuti BBU (0,11 detik). */
export const DRACIN_TOLERANSI_BEAT = 0.11

export interface DracinCerita {
  judulZh: string
  judul: string
  genre: string
  settingEn: string
  sinopsis: string
}

export interface DracinTokoh {
  id: 'c1' | 'c2' | 'c3'
  nama: string
  namaZh: string
  peran: string
  umur: number
  sifat: string[]
  penampilanEn: string
  outfitEn: string
}

export interface DracinLokasi {
  id: string
  nama: string
  descriptionEn: string
}

export interface DracinBaris {
  who: string
  start: number
  end: number
  text: string
  deliveryEn: string
}

export interface DracinBeat {
  start: number
  end: number
  en: string
}

export interface DracinScene {
  no: number
  locationId: string
  cast: string[]
  beat: string
  purpose: string
  shotEn: string
  blockingEn: string
  beats: DracinBeat[]
  lines: DracinBaris[]
  endStateEn: string
}

export interface DracinRencanaScene {
  no: number
  locationId: string
  cast: string[]
  beat: string
  purpose: string
}

export interface DracinRencana {
  logline: string
  locations: DracinLokasi[]
  scenes: DracinRencanaScene[]
}

export function hitungKataDracin(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

const formatDetik = (n: number): string => {
  const v = Number(n) || 0
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

/**
 * Petakan satu entri cast/pembicara dari Gemini menjadi id tokoh (c1/c2/c3).
 * Gemini kerap menjawab dengan nama tokoh ("Lin Wan") atau nama Cina-nya,
 * bukan id — tanpa normalisasi ini validasi rencana/scene selalu menolak.
 * Nilai yang tidak dikenali dikembalikan apa adanya agar validasi yang
 * menolaknya dengan pesan yang jelas.
 */
export function normalisasiIdTokohDracin(nilai: unknown, tokoh: DracinTokoh[]): string {
  if (!nilai) return ''
  const rawObj = typeof nilai === 'object'
    ? ((nilai as any).id || (nilai as any).nama || (nilai as any).name || (nilai as any).namaZh || '')
    : nilai
  const raw = String(rawObj).trim()
  if (!raw) return ''
  const byId = tokoh.find((t) => t.id === raw)
  if (byId) return byId.id
  const low = raw.toLowerCase()
  const compact = low.replace(/\s+/g, '')
  const byName = tokoh.find((t) =>
    t.nama.toLowerCase() === low
    || t.namaZh === raw
    || t.nama.toLowerCase().replace(/\s+/g, '') === compact)
  return byName ? byName.id : raw
}

/** Normalisasi daftar cast Gemini (nama/id/nama Cina, duplikat dibuang). */
export function normalisasiCastDracin(cast: unknown, tokoh: DracinTokoh[]): string[] {
  const entries = Array.isArray(cast)
    ? cast
    : typeof cast === 'string' && cast.trim()
      ? cast.split(',')
      : []
  const ids = entries
    .map((x) => normalisasiIdTokohDracin(x, tokoh))
    .filter(Boolean)
  return [...new Set(ids)]
}

/** Ganti placeholder {c1}/{c2}/{c3} dengan nama tokoh (idempoten). */
export function gantiPlaceholderTokoh(teks: string, tokoh: DracinTokoh[]): string {
  return String(teks || '').replace(/\{(c[123])\}/g, (_cocok, id: string) => {
    const ketemu = tokoh.find((t) => t.id === id)
    return ketemu ? ketemu.nama : id
  })
}

const NEGATIVE_PROMPT_DRACIN = (setting: string): string =>
  `NEGATIVE PROMPT (strict, applies to the whole video): music of any kind (ABSOLUTELY NO MUSIC), background music, soundtrack, score, theme song, singing, humming, musical instruments, melody, rhythmic beat; Mandarin speech, Chinese dialogue, Chinese narration, Cantonese, Chinese accent, speaking in Chinese; text, subtitles, captions, titles, logos, watermarks, signs or paper with writing, letters or numbers anywhere in frame; extra people, background people, crowds, any character not listed for this scene; wrong speaker, a listener whose lips move, two people talking at once; a listener looking away from the speaker, wrong or unnatural viewing direction, mirrored or flipped screen positions, characters swapping places; face, hairstyle or outfit changing between frames, characters swapping faces, non-Chinese people; location change, different room layout, objects appearing or vanishing; jump cuts, scene transitions, fade in, fade out, black frames; repeated actions, looping, duplicated movements, freezing, stuttering, flicker, morphing, glitches; distorted faces, deformed hands, extra fingers, extra limbs, blurry, low quality, cartoon, anime, CGI look; clothing or objects that do not belong to ${setting}.`

/**
 * Susun prompt video Dracin dari data scene yang sudah tervalidasi.
 * Adaptasi `buildVideoPrompt` BBU ke 15 detik. Dibangun dari data
 * terstruktur (bukan operasi string), jadi idempoten: input yang sama
 * selalu menghasilkan prompt yang sama. TIDAK ada instruksi video bisu
 * ("no spoken dialogue") di dalamnya — dialog justru wajib diucapkan
 * model video, dengan lip sync otomatis.
 */
export function susunPromptVideoDracinBaru(
  scene: DracinScene,
  lokasi: DracinLokasi | undefined,
  tokoh: DracinTokoh[],
  rasio: '9:16' | '16:9' = '9:16',
): string {
  const durasi = DRACIN_DURASI_SCENE
  const castTokoh = scene.cast
    .map((id) => tokoh.find((t) => t.id === id))
    .filter((t): t is DracinTokoh => Boolean(t))
  const refs = castTokoh
    .map((t) => `${t.id} = ${t.nama} (${t.namaZh}), ${t.umur} years old. Appearance: ${t.penampilanEn} Outfit: ${t.outfitEn}`)
    .join('\n')
  const namaCast = castTokoh.map((t) => t.nama)
  const ganti = (teks: string) => gantiPlaceholderTokoh(teks, tokoh)
  const dialog = scene.lines.length
    ? `DIALOGUE (spoken language: Indonesian / Bahasa Indonesia). Say exactly these lines and nothing more:\n` +
      scene.lines
        .map((l) => {
          const pembicara = tokoh.find((t) => t.id === l.who)
          return `${formatDetik(l.start)}–${formatDetik(l.end)} s: ${pembicara ? pembicara.nama : l.who} speaks${l.deliveryEn ? ` (${l.deliveryEn})` : ''}: "${l.text}"`
        })
        .join('\n') +
      `\nSPEAKER RULE: during each line only that speaker's lips move and only that voice is heard. Every other character keeps the mouth closed, listens, and looks toward the speaker.`
    : `DIALOGUE: none. All characters keep their mouths closed. No voices.`
  const deskripsiLokasi = lokasi ? lokasi.descriptionEn : ''
  return [
    `HARD RULES: ONE continuous ${durasi}-second shot, aspect ratio ${rasio}. NO music of any kind. NO text on screen. NO repeated or looping action. The location never changes. Only the speaker's lips move.`,
    `SPOKEN LANGUAGE LOCK: every spoken word must be Bahasa Indonesia (Indonesian), with a natural Indonesian accent. NEVER speak Mandarin, Cantonese or any Chinese language, even though the characters and setting are Chinese. Chinese names are written on screen only; when spoken, pronounce them in Indonesian spelling.`,
    `STYLE: photorealistic live-action Chinese drama, cinematic natural lighting, natural performance, stable camera, 24 fps. SHORT-DRAMA PACING (TikTok-style): hook in the first 3 seconds, expressive close framing, end on a held cliffhanger reaction.`,
    `REFERENCE IMAGES (upload in this order):\n${refs}\nKeep each character's face, hairstyle, body and outfit identical to their reference image in every frame. All characters are Han Chinese.`,
    `LOCATION (locked, identical in every scene at this location; do not change its layout, objects, colors or lighting): ${deskripsiLokasi}`,
    `ON SCREEN: only ${namaCast.join(' and ') || 'the cast'}. No other people anywhere in frame.`,
    `SHOT: ${ganti(scene.shotEn)} Single take, no cuts, no transitions, no fade in or fade out.`,
    `STAGING: ${ganti(scene.blockingEn)}`,
    `ACTION TIMELINE (exactly ${durasi} seconds; starts mid-action, ends on a held pose, no idle time left over):\n` +
      scene.beats.map((b) => `${formatDetik(b.start)}–${formatDetik(b.end)} s: ${ganti(b.en)}`).join('\n'),
    dialog,
    `AUDIO: only the spoken lines above plus soft natural sounds of the place and the action (footsteps, fabric, breath, wind). Absolutely no music, no singing, no humming, no instruments, no soundtrack, no rhythmic beat.`,
    NEGATIVE_PROMPT_DRACIN('the story era'),
  ].join('\n\n')
}

/** Validasi rencana: tepat 6 scene, lokasi ada, cast valid, semua tokoh dipakai. */
export function validasiRencanaDracin(
  rencana: DracinRencana | null | undefined,
  tokoh: DracinTokoh[],
): string[] {
  const masalah: string[] = []
  if (!rencana || typeof rencana !== 'object') return ['rencana bukan objek JSON']
  const lokasi = Array.isArray(rencana.locations) ? rencana.locations : []
  const scenes = Array.isArray(rencana.scenes) ? rencana.scenes : []
  if (!lokasi.length) masalah.push('locations kosong')
  if (lokasi.length > 5) masalah.push('locations maksimal 5')
  lokasi.forEach((l) => {
    if (!l || !l.id || !String(l.descriptionEn || '').trim()) masalah.push('lokasi tanpa id atau description_en')
  })
  if (scenes.length !== DRACIN_JUMLAH_SCENE) {
    masalah.push(`scenes harus tepat ${DRACIN_JUMLAH_SCENE} item, ada ${scenes.length}`)
  }
  const idLokasi = new Set(lokasi.map((l) => l && l.id))
  if (idLokasi.size !== lokasi.length) masalah.push('id lokasi harus unik')
  if (scenes.length === DRACIN_JUMLAH_SCENE) {
    const nomor = scenes.map((s) => Number(s?.no)).sort((a, b) => a - b)
    const nomorBenar = nomor.every((n, i) => n === i + 1)
    if (!nomorBenar) masalah.push(`nomor scene harus tepat 1 sampai ${DRACIN_JUMLAH_SCENE} tanpa duplikat, ada ${nomor.join(', ')}`)
  }
  const idTokoh = new Set<string>(tokoh.map((t) => t.id))
  const dipakai = new Set<string>()
  scenes.forEach((s, i) => {
    if (!s || !idLokasi.has(s.locationId)) masalah.push(`scene ${i + 1}: location_id tidak ada di locations`)
    if (!s || !Array.isArray(s.cast) || !s.cast.length || s.cast.some((x) => !idTokoh.has(x))) {
      masalah.push(`scene ${i + 1}: cast harus daftar id tokoh yang valid dan tidak kosong`)
    } else if (new Set(s.cast).size !== s.cast.length) {
      masalah.push(`scene ${i + 1}: cast tidak boleh duplikat`)
    }
    if (!s || !String(s.beat || '').trim()) masalah.push(`scene ${i + 1}: beat kosong`)
    ;(Array.isArray(s?.cast) ? s.cast : []).forEach((x) => dipakai.add(x))
  })
  tokoh.forEach((t) => {
    if (!dipakai.has(t.id)) masalah.push(`tokoh ${t.nama} (${t.id}) tidak dipakai di scene mana pun`)
  })
  return masalah
}

/** Validasi satu scene: beats kontigu 0→15, lines tidak tumpang tindih, budget bicara. */
export function validasiSceneDracin(
  scene: DracinScene | null | undefined,
  durasi: number = DRACIN_DURASI_SCENE,
): string[] {
  const masalah: string[] = []
  if (!scene || typeof scene !== 'object') return ['scene bukan objek']
  const cast = Array.isArray(scene.cast) ? scene.cast : []
  if (!String(scene.shotEn || '').trim()) masalah.push('shot_en kosong')
  if (!String(scene.blockingEn || '').trim()) masalah.push('blocking_en kosong')
  if (!String(scene.endStateEn || '').trim()) masalah.push('end_state_en kosong')
  const beats = Array.isArray(scene.beats) ? scene.beats : []
  if (beats.length < 2 || beats.length > 6) masalah.push(`beats harus 2 sampai 6 item, ada ${beats.length}`)
  let t = 0
  beats.forEach((b, i) => {
    if (Math.abs(Number(b.start) - t) > DRACIN_TOLERANSI_BEAT) masalah.push(`beat ${i + 1} harus mulai di ${t}`)
    if (!(Number(b.end) > Number(b.start))) masalah.push(`beat ${i + 1} harus berakhir setelah mulai`)
    if (!String(b.en || '').trim()) masalah.push(`beat ${i + 1} teks kosong`)
    t = Number(b.end)
  })
  if (beats.length && Math.abs(t - durasi) > DRACIN_TOLERANSI_BEAT) {
    masalah.push(`beats harus berakhir tepat di ${durasi}`)
  }
  const lines = Array.isArray(scene.lines) ? scene.lines : []
  if (lines.length > DRACIN_MAKS_BARIS_DIALOG) masalah.push(`maksimal ${DRACIN_MAKS_BARIS_DIALOG} baris dialog`)
  let terakhir = -1
  let totalBicara = 0
  lines.forEach((l, i) => {
    const mulai = Number(l.start)
    const selesai = Number(l.end)
    const kata = hitungKataDracin(l.text || '')
    const butuh = kata / 2.5
    if (!cast.includes(l.who)) masalah.push(`baris ${i + 1}: pembicara ${l.who} bukan anggota cast adegan ini`)
    if (!String(l.text || '').trim()) masalah.push(`baris ${i + 1}: teks kosong`)
    if (/[\u4e00-\u9fff]/.test(String(l.text || ''))) masalah.push(`baris ${i + 1}: dialog wajib Bahasa Indonesia (ada aksara Cina)`)
    if (!(mulai >= 0 && selesai > mulai && selesai <= durasi - 0.5)) {
      masalah.push(`baris ${i + 1}: waktu harus 0 <= mulai < selesai <= ${durasi - 0.5}`)
    }
    if (i > 0 && mulai < terakhir + DRACIN_JEDA_MIN_ANTAR_BARIS) {
      masalah.push(`baris ${i + 1}: tumpang tindih atau terlalu dekat dengan baris sebelumnya`)
    }
    if (butuh > selesai - mulai + 0.15) {
      masalah.push(`baris ${i + 1}: ${kata} kata butuh sekitar ${butuh.toFixed(1)} dtk, jendela hanya ${(selesai - mulai).toFixed(1)} dtk`)
    }
    terakhir = selesai
    totalBicara += selesai - mulai
  })
  if (totalBicara > DRACIN_MAKS_DETIK_BICARA + 0.3) {
    masalah.push(`total waktu bicara melebihi ${DRACIN_MAKS_DETIK_BICARA} detik`)
  }
  const semuaTeks = [scene.shotEn, scene.blockingEn, scene.endStateEn]
    .concat(beats.map((b) => b.en))
    .join(' ')
  const disebut = [...new Set((semuaTeks.match(/\{(c\d+)\}/g) || []).map((x) => x.slice(1, -1)).filter((id) => !cast.includes(id)))]
  if (disebut.length) masalah.push(`menyebut tokoh yang bukan cast adegan ini: ${disebut.join(', ')}`)
  return masalah
}

/** Jepit beat pertama ke 0 dan beat terakhir ke durasi scene. */
export function normalisasiSceneDracin(scene: DracinScene, durasi: number = DRACIN_DURASI_SCENE): DracinScene {
  const beats = (Array.isArray(scene.beats) ? scene.beats : []).map((b) => ({ ...b }))
  if (beats.length) {
    beats[0] = { ...beats[0], start: 0 }
    beats[beats.length - 1] = { ...beats[beats.length - 1], end: durasi }
  }
  const lines = (Array.isArray(scene.lines) ? scene.lines : [])
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => ({ ...l }))
    .sort((a, b) => Number(a.start) - Number(b.start))
  return { ...scene, beats, lines }
}

/**
 * Rapikan satu scene mentah dari Gemini menjadi DracinScene, mengikuti
 * rencana yang sudah disetujui. Mengembalikan null bila datanya tidak
 * bisa dipakai (bukan scene yang valid).
 */
export function bangunSceneDracin(
  mentah: any,
  rencanaScene: DracinRencanaScene,
  tokoh?: DracinTokoh[],
): DracinScene | null {
  if (!mentah || typeof mentah !== 'object') return null
  const beats = (Array.isArray(mentah.beats) ? mentah.beats : []).map((b: any) => ({
    start: Number(b?.start) || 0,
    end: Number(b?.end) || 0,
    en: String(b?.en || ''),
  }))
  const lines = (Array.isArray(mentah.lines) ? mentah.lines : []).map((l: any) => ({
    who: tokoh?.length ? normalisasiIdTokohDracin(l?.who, tokoh) : String(l?.who || ''),
    start: Number(l?.start) || 0,
    end: Number(l?.end) || 0,
    text: String(l?.text || ''),
    deliveryEn: String(l?.delivery_en || ''),
  }))
  const scene: DracinScene = {
    no: Number(mentah.no) || rencanaScene.no,
    locationId: rencanaScene.locationId,
    cast: [...rencanaScene.cast],
    beat: rencanaScene.beat,
    purpose: rencanaScene.purpose,
    shotEn: String(mentah.shot_en || ''),
    blockingEn: String(mentah.blocking_en || ''),
    beats,
    lines,
    endStateEn: String(mentah.end_state_en || ''),
  }
  if (!scene.beats.length || !scene.shotEn || !scene.blockingEn || !scene.endStateEn) return null
  return normalisasiSceneDracin(scene)
}

// ============================================================================
// Builder prompt Gemini (dipakai callGeminiAPI di HealthAnimPage)
// ============================================================================

export interface DracinSeedIde {
  judul?: string
  judulCina?: string
  konsep?: string
  latar?: string
}

/**
 * Gaya drama vertikal TikTok/Reels yang dipakai SEMUA prompt Gemini Dracin
 * (ide, judul, rencana, scene): hook 3 detik pertama, twist di tengah,
 * micro-cliffhanger di akhir tiap scene — tetapi seluruh dialog tetap
 * Bahasa Indonesia sehari-hari untuk lip sync model video.
 */
const GAYA_TIKTOK_DRACIN = `GAYA DRAMA VERTIKAL TIKTOK (WAJIB — seperti drama Cina pendek di TikTok/Reels):
- 3 detik pertama = HOOK: kalimat atau aksi paling mengejutkan dibuka langsung di depan mata, tanpa intro dan tanpa perkenalan tokoh yang lambat.
- Tiap scene berakhir di micro-cliffhanger: pertanyaan menggantung, reveal kecil, telepon/pintu/benda yang terlihat, atau ekspresi tertahan tokoh — penonton harus ingin menekan lanjut.
- Emosi besar dan terbaca dalam close-up: kaget, malu, marah, haru; reaksi pendengar terlihat jelas (mata melebar, mundur selangkah, menggenggam benda).
- Twist di tengah cerita (scene 3–4) membalik makna kejadian sebelumnya; akhir membayar janji hook scene 1.
- Konflik khas drama vertikal: salah paham, identitas/status tersembunyi, utang dan balas budi, pernikahan kontrak, pewaris yang menyembunyikan diri, pengkhianatan kecil — pilih yang kuat dimainkan dalam 6 scene hanya oleh 2–3 tokoh, tanpa kerumunan dan tanpa efek khusus berat.
- Dialog Bahasa Indonesia sehari-hari: pendek, tajam, satu baris satu emosi, mudah diingat — bukan bahasa narasi atau bahasa formal/buku.`

export function promptIdeCeritaDracin(seed?: DracinSeedIde): string {
  const seedTeks = seed && (seed.judul?.trim() || seed.konsep?.trim())
    ? `\nSatu judul/ide dari penonton menjadi TITIK BERANGKAT semua rekomendasi:
- Judul penonton: ${seed.judulCina?.trim() || ''}${seed.judulCina?.trim() && seed.judul?.trim() ? ' / ' : ''}${seed.judul?.trim() || '(belum ada judul)'}
- Konsep penonton: ${seed.konsep?.trim() || '(belum ada konsep — kembangkan dari judulnya)'}
- Latar yang diminta: ${seed.latar?.trim() || 'modern-day Indonesia, present day'}
Tulis 10 rekomendasi VARIASI dari titik berangkat itu: pertahankan tema/judul inti penonton, bedakan sudut konflik, latar adegan, dan akhir ceritanya. Salah satu item boleh memakai judul penonton persis. Semua sinopsis tetap Bahasa Indonesia dan setiap judul diterjemahkan ke Bahasa Indonesia.\n`
    : ''
  return `Kamu penulis naskah drama mikro Cina (China) yang difilmkan dengan AI video, beberapa adegan pendek per cerita.
Tulis 10 ide cerita yang BERBEDA.${seedTeks}
${GAYA_TIKTOK_DRACIN}
Setiap ide harus:
- sepenuhnya berlatar dan bertokoh Tionghoa: semua tokoh orang Han Chinese, hidup di Tiongkok masa kini atau di masa sejarah Tiongkok, tergantung genre. Sekitar setengah ide modern (pakaian kontemporer, ponsel, mobil, apartemen, kantor); jangan default ke drama kostum kuno;
- pas sebagai cerita mini yang utuh dalam beberapa adegan pendek: satu konflik jelas, 2 atau 3 tokoh utama (tidak lebih dari 3, karena generator video hanya menerima 3 gambar referensi), 1 sampai 3 lokasi, tanpa kerumunan, tanpa tentara, tanpa efek khusus berat;
- punya awal yang jelas, titik balik, dan akhir yang memuaskan.

Field tiap cerita:
- title_zh: judul Cina, 2 sampai 8 karakter
- title: judul diterjemahkan ke Bahasa Indonesia, catchy gaya TikTok (emosi + konflik, mudah diingat, maksimal ±6 kata)
- genre: genre dan era, Bahasa Indonesia, beberapa kata, sebut trope khasnya bila ada (mis. "CEO dingin, pernikahan kontrak, modern")
- setting_en: era dan tempat dalam Bahasa Inggris, 4 sampai 10 kata (contoh "Tang dynasty imperial palace, ancient China" atau "modern-day Shanghai, present day")
- synopsis: tepat 2 kalimat Bahasa Indonesia: kalimat pertama HOOK situasi paling mengejutkan (siapa tokohnya + konflik pemancingnya), kalimat kedua konflik utama dan janji twist-nya, tanpa membocorkan akhir cerita

Balas hanya JSON: {"stories":[{"title_zh":"","title":"","genre":"","setting_en":"","synopsis":""}]} berisi 10 item.`
}

/**
 * Satu judul otomatis dari Gemini untuk form "cerita saya": judul Cina +
 * terjemahan Indonesia yang menarik, plus genre/setting/sinopsis singkat
 * supaya form langsung bisa dipakai (tetap bisa diedit pengguna). Bila
 * pengguna sudah mengetik konsep/latar/judul awal, itu menjadi benihnya.
 */
export function promptJudulOtomatisDracin(seed?: DracinSeedIde): string {
  const seedTeks = seed && (seed.judul?.trim() || seed.konsep?.trim() || seed.latar?.trim())
    ? `\nBenih dari penonton (bila ada):
- Judul awal penonton: ${seed.judulCina?.trim() || ''}${seed.judulCina?.trim() && seed.judul?.trim() ? ' / ' : ''}${seed.judul?.trim() || '(belum ada — buat dari konsepnya)'}
- Konsep penonton: ${seed.konsep?.trim() || '(belum ada konsep — buat konsep utuh dari judul/temanya)'}
- Latar yang diminta: ${seed.latar?.trim() || 'modern-day Indonesia, present day'}
Judul final WAJIB lahir dari benih itu: pertahankan tema inti penonton, rapikan bahasanya bila perlu, jangan mengganti cerita ke tema lain. Sinopsis tetap mengikuti konsep penonton.\n`
    : '\nTidak ada benih dari penonton: buat tema cerita sendiri yang segar dan kuat untuk drama mikro, lalu judul lahir dari tema itu.\n'
  return `Kamu penulis judul drama mikro Cina (China) yang difilmkan dengan AI video.
Buat SATU judul cerita yang menarik dan mudah diingat, lengkap dengan pasangan terjemahannya.${seedTeks}
${GAYA_TIKTOK_DRACIN}
Aturan:
- Cerita sepenuhnya berlatar dan bertokoh Tionghoa: tokoh orang Han Chinese di Tiongkok masa kini atau masa sejarah Tiongkok sesuai genre; sekitar setengah peluang modern, jangan default ke drama kostum kuno.
- Pas sebagai cerita mini utuh dalam 6 adegan pendek: satu konflik jelas, 2 atau 3 tokoh utama, 1 sampai 3 lokasi, tanpa kerumunan dan tanpa efek khusus berat.
- title_zh: judul Cina, 2 sampai 8 karakter.
- title: judul diterjemahkan ke Bahasa Indonesia, catchy, maksimal ±6 kata.
- genre: genre dan era, Bahasa Indonesia, beberapa kata.
- setting_en: era dan tempat dalam Bahasa Inggris, 4 sampai 10 kata.
- synopsis: tepat 2 kalimat Bahasa Indonesia: kalimat pertama HOOK situasi paling mengejutkan (siapa tokohnya + konflik pemancingnya), kalimat kedua konflik utama dan janji twist-nya, tanpa membocorkan akhir cerita.

Balas hanya JSON: {"title_zh":"","title":"","genre":"","setting_en":"","synopsis":""}`
}

export function promptTokohDracin(cerita: DracinCerita): string {
  return `Kamu casting director drama mikro Cina (China) yang dibuat dengan AI video.
CERITA: ${cerita.judulZh} / ${cerita.judul}. Setting: ${cerita.settingEn || cerita.genre}. ${cerita.sinopsis}

Buat tokoh utama: 2 atau 3 tokoh, TIDAK PERNAH lebih dari 3 (generator video hanya menerima 3 gambar referensi). Pakai hanya tokoh yang benar-benar dibutuhkan cerita ini.
Aturan:
- Setiap tokoh adalah orang Han Chinese dengan fitur Asia Timur dan nama Cina yang natural (nama keluarga + nama depan) yang cocok dengan eranya.
- Buat tokoh mudah dibedakan di layar: rambut berbeda, kesan umur berbeda, dan warna outfit utama yang jelas berbeda tiap tokoh.
- "penampilan_en" dan "outfit_en" untuk image generator: hanya detail visual konkret, tanpa kata abstrak.

Field tiap tokoh:
- nama: nama dalam huruf pinyin tanpa tanda nada, nama keluarga dulu, contoh "Lin Wan"
- nama_zh: nama Cina
- peran: peran dalam cerita, Bahasa Indonesia, beberapa kata
- umur: angka
- sifat: 3 atau 4 ciri khas singkat Bahasa Indonesia (kepribadian plus kebiasaan yang membuat tokoh mudah dikenali)
- penampilan_en: Bahasa Inggris, 35 sampai 55 kata: bentuk wajah, mata, alis, hidung, bibir, warna kulit, gaya dan warna rambut, postur, kesan tinggi, satu tanda khas seperti tahi lalat atau bekas luka
- outfit_en: Bahasa Inggris, 25 sampai 45 kata: outfit lengkap dari kepala sampai sepatu dengan bahan, warna, dan aksesori yang cocok dengan era cerita. Cerita modern memakai pakaian kontemporer sehari-hari atau kerja, bukan kostum tradisional; cerita period memakai kostum era itu

Balas hanya JSON: {"characters":[{"nama":"","nama_zh":"","peran":"","umur":0,"sifat":[],"penampilan_en":"","outfit_en":""}]}`
}

export function promptRencanaDracin(
  cerita: DracinCerita,
  tokoh: DracinTokoh[],
  lanjutan?: { episodeSebelumnya: number; akhirSebelumnya: string },
): string {
  const daftarTokoh = tokoh
    .map((t) => `${t.id}: ${t.nama} (${t.namaZh}), ${t.umur} tahun, ${t.peran}. ${t.sifat.join(', ')}.`)
    .join('\n')
  const konteksLanjut = lanjutan
    ? `\nINI EPISODE LANJUTAN (Episode ${lanjutan.episodeSebelumnya + 1}). Judul, tokoh, dan lokasi DIKUNCI — jangan ubah tokoh, jangan tambah tokoh baru, jangan ubah lokasi. Cerita lanjut dari frame akhir episode sebelumnya: ${lanjutan.akhirSebelumnya}\n`
    : ''
  return `Kamu head writer dan script supervisor drama mikro AI-video di Tiongkok.
CERITA: ${cerita.judulZh} / ${cerita.judul}. Setting: ${cerita.settingEn || cerita.genre}. ${cerita.sinopsis}
TOKOH:
${daftarTokoh}
${konteksLanjut}
${GAYA_TIKTOK_DRACIN}
TUGAS: rencanakan cerita LENGKAP sebagai TEPAT ${DRACIN_JUMLAH_SCENE} scene. Tiap scene adalah SATU shot sinambung ${DRACIN_DURASI_SCENE} detik. Seluruh cerita harus terbayar (payoff) dalam tepat ${DRACIN_JUMLAH_SCENE} scene dengan ritme drama vertikal TikTok: Scene 1 = Hook dingin (cold open tepat di momen konflik paling mengejutkan — bukan perkenalan tokoh); Scene 2 = Eskalasi (tekanan naik, salah paham mengeras); Scene 3 = Twist (fakta/reveal kecil membalik keadaan); Scene 4 = Pecah emosi (konfrontasi, taruhan emosi tertinggi); Scene 5 = Pengakuan (kebenaran utama terbuka, emosi pecah); Scene 6 = Payoff + cliffhanger (janji hook scene 1 terbayar, lalu satu reveal/pertanyaan terakhir menggantung sebagai tombol lanjut episode berikutnya).

ATURAN:
- SEMUA dialog (lines[].text) WAJIB Bahasa Indonesia baku yang natural, dilarang aksara Han/Mandarin di lines[].text (nama tokoh pinyin boleh, tapi diucapkan gaya Indonesia). Cerita boleh berlatar Tiongkok; yang berbahasa Indonesia adalah dialog yang diucapkan model video.
- "scenes" berisi tepat ${DRACIN_JUMLAH_SCENE} item, bernomor 1 sampai ${DRACIN_JUMLAH_SCENE}.
- Satu scene adalah satu momen sederhana yang bisa dimainkan dalam ${DRACIN_DURASI_SCENE} detik: satu lokasi, satu beat aksi utama, maksimal 2 atau 3 baris dialog pendek. Tanpa lompatan waktu di dalam scene, tanpa montase, tanpa kerumunan. Hanya anggota cast yang tampil di layar.
- Tiap "beat" WAJIB mengandung hook 3 detik pertama scene itu DAN micro-cliffhanger di akhir scene-nya (pertanyaan menggantung, reveal kecil, atau reaksi tertahan) — penonton TikTok harus paham situasinya dalam 3 detik dan penasaran di detik terakhir.
- Lokasi sesedikit mungkin: 1 sampai 3. Deskripsikan tiap lokasi SEKALI di sini; dipakai ulang tanpa berubah oleh setiap scene di lokasi itu. Lokasi yang sama di waktu berbeda harus jadi entri lokasi sendiri.
- location description_en: Bahasa Inggris, 50 sampai 80 kata, set fisik yang tetap: tata letak, arsitektur, bahan, warna, furnitur dan properti dengan posisi tetapnya, posisi jendela dan pintu, sumber dan kualitas cahaya, waktu, cuaca. Tanpa orang. Tanpa papan nama, gulungan, poster, buku, spanduk, atau layar bertulisan; benda seperti itu harus tidak ada atau kosong.
- Usahakan setiap anggota cast dipakai minimal di satu scene.
- "beat": apa yang terjadi dalam 1 atau 2 kalimat Bahasa Indonesia, memakai nama pinyin tokoh, dibuka hook dan ditutup micro-cliffhanger scene itu. "purpose": label 1 sampai 3 kata Bahasa Indonesia mengikuti alur TikTok (contoh hook dingin, eskalasi, twist, pecah emosi, pengakuan, cliffhanger). Nama lokasi: nama singkat Bahasa Indonesia.

Balas hanya JSON:
{"logline":"satu kalimat Bahasa Indonesia","locations":[{"id":"L1","name":"","description_en":""}],"scenes":[{"no":1,"location_id":"L1","cast":["c1","c2"],"beat":"","purpose":""}]}`
}

export function promptSceneDracin(
  cerita: DracinCerita,
  tokoh: DracinTokoh[],
  rencana: DracinRencana,
  nomorScene: number[],
  akhirSebelumnya: string,
  catatan?: string,
): string {
  const total = DRACIN_JUMLAH_SCENE
  const durasi = DRACIN_DURASI_SCENE
  const rencanaTeks = rencana.scenes
    .map((s) => `${s.no} | ${s.locationId} | ${s.cast.join(',')} | ${s.beat}`)
    .join('\n')
  const lokasiTeks = rencana.locations.map((l) => `${l.id}: ${l.nama}. ${l.descriptionEn}`).join('\n')
  const tokohTeks = tokoh
    .map((t) => `${t.id}: ${t.nama}, ${t.umur} tahun, ${t.peran}`)
    .join('\n')
  const kontinuitas = akhirSebelumnya
    ? `Scene ${nomorScene[0]} dimulai tepat setelah frame akhir scene sebelumnya: ${akhirSebelumnya}`
    : 'Tidak ada. Scene 1 membuka cerita.'
  return `Kamu menulis prompt produksi drama mikro Cina hasil AI. Setiap scene adalah SATU shot sinambung TEPAT ${durasi} detik. Tulis scene ${nomorScene.join(', ')} dari ${total} sekarang.

CERITA: ${cerita.judulZh} / ${cerita.judul}. Setting: ${cerita.settingEn || cerita.genre}. ${rencana.logline || ''}
FORMAT VIDEO: rasio video mengikuti pilihan user (9:16 vertikal atau 16:9 landscape).
BAHASA DIALOG: Bahasa Indonesia. Setiap baris dialog ditulis dalam bahasa ini saja.
${GAYA_TIKTOK_DRACIN}

TOKOH. Di setiap field teks Inggris, sebut tokoh HANYA dengan placeholder dalam kurung kurawal, contoh {c1}; sistem menggantinya dengan nama tokoh. Jangan tulis nama langsung.
${tokohTeks}

LOKASI (sistem menyisipkan deskripsi tetap ini ke prompt; jangan deskripsikan ulang tempatnya):
${lokasiTeks}

RENCANA CERITA YANG DISETUJUI (ikuti; nomor scene | lokasi | cast | beat):
${rencanaTeks}

KONTINUITAS:
${kontinuitas}

Untuk tiap scene yang ditulis, kembalikan objek dengan field ini:
- "no": nomor scene
- "shot_en": satu kalimat: ukuran shot dengan wajah dekat kamera (utamakan close-up atau medium close-up setinggi mata, komposisi vertikal), sudut kamera, dan satu gerakan kamera sederhana atau "static camera"
- "blocking_en": 1 atau 2 kalimat: posisi tiap tokoh di layar (kiri layar, kanan layar, depan, belakang), arah hadap, dan arah pandang. Sebut siapa bicara ke siapa dan pastikan arah pandang setiap pendengar mengarah ke pembicara.
- "beats": 3 sampai 6 item {"start":0,"end":3,"en":"..."} yang nyambung dari 0 sampai tepat ${durasi}, masing-masing mendeskripsikan aksi yang terlihat dengan present tense sederhana. Beat pertama (0–3 dtk) adalah HOOK visual/verbal scene ini; beat terakhir berakhir di pose micro-cliffhanger yang ditahan.
- "lines": 0 sampai ${DRACIN_MAKS_BARIS_DIALOG} item {"who":"c1","start":1.0,"end":3.4,"text":"baris dialog Bahasa Indonesia sehari-hari yang pendek dan tajam, satu baris satu emosi","delivery_en":"nada bicara, contoh quiet and trembling"}. Baris terakhir scene sebisa mungkin pertanyaan atau reveal yang menggantung.
- "end_state_en": frame akhir yang tepat: siapa di mana, postur dan ekspresi micro-cliffhanger yang ditahan (scene berikutnya mulai dari sini)

ATURAN:
1. Tepat ${durasi} detik, tidak ada sisa. Beat pertama mulai di 0 dengan aksi sudah berjalan (tanpa fade-in, tanpa setup kosong) — 3 detik pertama adalah hook yang membuat penonton berhenti scroll. Beat terakhir berakhir di ${durasi} pada pose micro-cliffhanger yang ditahan, tanpa fade-out, tanpa waktu kosong, tanpa aksi berulang atau looping.
2. Budget bicara: total waktu bicara maksimal ${DRACIN_MAKS_DETIK_BICARA} detik. Maksimal 2,5 kata per detik, sekitar ${DRACIN_MAKS_KATA_DIALOG} kata total. Jendela tiap baris harus cukup untuk panjangnya dibagi kecepatan itu ditambah 0,3 dtk. Baris tidak tumpang tindih dan berjarak minimal ${DRACIN_JEDA_MIN_ANTAR_BARIS} dtk. Tiap baris berakhir paling lambat ${durasi - 0.5} dtk.
3. Satu pembicara dalam satu waktu. Pendengar mulutnya tertutup dan bereaksi hanya dengan mata, kepala, atau tangan.
4. Hanya cast scene itu yang tampil: tidak ada orang lain, tanpa orang latar. Semua anggota cast tetap terlihat di frame selama shot, kecuali aksinya membuat mereka keluar.
5. Untuk scene di lokasi yang sama, tiap tokoh tetap di sisi layar yang sama seperti scene sebelumnya di lokasi itu, kecuali aksinya memindahkan mereka (maka deskripsikan perpindahannya).
6. Satu take: tanpa cut, tanpa transisi. Gerakan kamera yang boleh: static, slow push-in, slow pull-out, slow pan, gentle tracking.
7. Deskripsikan hanya yang terlihat kamera, dengan kata kerja konkret sederhana. Tanpa metafora, tanpa musik atau sound design, tanpa tulisan atau teks di mana pun.
8. Dialog adalah percakapan LANGSUNG antar tokoh — bukan narasi penjelasan, bukan penceritaan orang ketiga. Contoh yang benar: tokoh A bertanya "kamu lagi di mana", tokoh B menjawab "iya saya lagi di sini". Dilarang menulis kalimat seperti "Suatu hari, Nara bertemu Arka" atau "Arka adalah CEO muda yang dingin". Bahasa dialognya Bahasa Indonesia sehari-hari yang pendek dan tajam (gaya TikTok), diucapkan langsung ke lawan bicara dengan reaksi pendengar yang jelas di beats.
9. Setiap scene mengikuti frame akhir sebelumnya, memenuhi beat di rencana, dan menjaga alur cerita. Scene ${total} harus menunjukkan payoff penyelesaian dengan jelas PLUS micro-cliffhanger terakhir sebagai tombol lanjut episode berikutnya.${catatan ? `\n\nUPAYA SEBELUMNYA PUNYA MASALAH INI. PERBAIKI SEMUANYA:\n${catatan}` : ''}

Balas hanya JSON: {"scenes":[...]}`
}

export function promptSheetKarakterDracin(tokoh: DracinTokoh, cerita: DracinCerita): string {
  return [
    `Character design reference sheet of ONE character, landscape 16:9 canvas, plain light grey seamless studio background, soft even studio lighting, photorealistic live-action cinematic drama style, sharp detail, natural skin texture.`,
    `CHARACTER: ${tokoh.nama} (${tokoh.namaZh}), a ${tokoh.umur}-year-old Han Chinese person with East Asian features. Story setting: ${cerita.settingEn || 'China'}.`,
    `APPEARANCE: ${tokoh.penampilanEn}`,
    `OUTFIT: ${tokoh.outfitEn}`,
    `LAYOUT: on the left and in the center, three full-body views of the same character standing relaxed: front view, side view and back view, evenly spaced, same height and scale, the whole figure from head to shoes visible. On the right, one large head-and-shoulders portrait (front view) and below it three small face close-ups with different expressions (neutral, gentle smile, stern).`,
    `CONSISTENCY: exactly the same face, hairstyle, body proportions and outfit in every view. The character is Chinese.`,
    `NEGATIVE PROMPT: text, letters, numbers, labels, captions, watermark, logo, signature, border, frame, extra people, second character, extra fingers, deformed hands, extra limbs, different face between views, non-Chinese features, clothing that does not fit the era, cartoon, anime, illustration, 3D render, blur, low quality.`,
  ].join('\n\n')
}
