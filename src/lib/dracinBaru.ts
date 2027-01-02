/**
 * Dracin versi Indonesia — alur drama Cina TikTok/Reels, tokoh & latar Indonesia.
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
 * - Master microdrama per adegan 15 detik: storyboard BERSIH tepat
 *   6 frame visual yang sangat berbeda (tanpa teks/caption di frame),
 *   hard cut antar-frame sesuai cut list per detik (bukan morph/
 *   dissolve/one continuous shot), narasi hanya pembuka scene 1 dan
 *   penutup scene 6, dialog padat maks 4 baris, speaker lock satu
 *   pembicara, narasi voiceover tidak
 *   di-lip-sync, tanpa bicara sambil menangis, tanpa suara luar layar,
 *   audio mulai detik 0, musik ducking jauh di bawah suara.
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

import { amankanPromptAwalDracin } from '../../shared/dracinSafety.js'

export const DRACIN_DURASI_SCENE = 15
export const DRACIN_JUMLAH_SCENE = 6
/** Master microdrama: tiap scene 15 detik = storyboard bersih 6 frame. */
export const DRACIN_JUMLAH_FRAME = 6
/** Narasi voiceover maks 2 per scene (pembuka + closing). */
export const DRACIN_MAKS_NARASI = 2
export const DRACIN_MAKS_TOKOH = 3
/** Budget bicara per adegan 15 detik: maks 12 detik bicara, ~30 kata. Dialog adalah mesin dracin, narasi hanya bingkai episode. */
export const DRACIN_MAKS_BARIS_DIALOG = 4
export const DRACIN_MAKS_KATA_DIALOG = 30
export const DRACIN_MAKS_DETIK_BICARA = 12
export const DRACIN_JEDA_MIN_ANTAR_BARIS = 0.4
/** Mode storyboard per shot: 1 scene 15 detik dipecah 3 shot x 5 detik,
 *  tiap shot 1 generate fokus, hard-cut hasil edit ffmpeg antar-shot. */
export const DRACIN_SHOT_PER_SCENE = 3
export const DRACIN_DURASI_SHOT = 5
/** Toleransi kontiguitas beats, mengikuti BBU (0,11 detik). */
export const DRACIN_TOLERANSI_BEAT = 0.11
/**
 * Model gambar character sheet: GPT Image 2 (arahan Citra 2026-12-24
 * "Pakai gpt img bikin gambar lancar. Jangan nano banana").
 * Id persis dari katalog EditImage ARKX Nxbot ('GPT Image 2', 0,1 cr,
 * upstreamModel 'gpt_image_2') dan termasuk allowlist relay mode img
 * (NEXABOT_IMAGE_MODELS). Jalur job async submit→poll→download,
 * aspect 2 = 16:9. Charge member tetap 'img'. TIDAK ada fallback
 * ke model Nano Banana dalam bentuk apa pun.
 */
export const DRACIN_MODEL_SHEET = 'gpt_image_2'

/** Sheet cast yang sudah jadi + tokoh yang referensinya dilepas manual
 *  + sidik identitas tokoh pemilik tiap sheet (lihat sidikTokohDracin).
 *  Disimpan persisten (localStorage) supaya reload tidak menghilangkan
 *  thumbnail/status terpasang — live 2026-12-24 generate ulang berjalan
 *  tanpa referensi sheet dan visualnya datar (kafe ngobrol, cast berubah). */
export interface DracinSheetTersimpan {
  images: Record<string, string>
  nonaktif: string[]
  /** Sidik identitas tokoh saat sheet dibuat, per id tokoh. Sheet yang
   *  sidiknya tidak cocok lagi dengan tokoh sekarang adalah sheet basi
   *  (tokoh diganti nama/penampilan/outfit) dan wajib dibuang. */
  sidik: Record<string, string>
}

/** URL sheet yang benar-benar dianggap terpasang/terkirim: HANYA
 *  `https://`, persis kontrak server (server/routes/dracin.ts membuang
 *  media non-https diam-diam). `http://`, path same-origin, `blob:`,
 *  dan `data:` TIDAK dihitung terpasang — dulu ketiganya lolos di
 *  klien lalu dibuang server, sehingga peringatan "sheet kurang"
 *  tidak muncul padahal scene terkirim tanpa referensi. */
export function urlSheetPersistenDracin(url: unknown): url is string {
  return typeof url === 'string' && /^https:\/\//i.test(url)
}

/** Bagian identitas tokoh yang menentukan sheet-nya masih berlaku. */
export type DracinIdentitasTokoh = Pick<DracinTokoh, 'id' | 'nama' | 'penampilanEn' | 'outfitEn'>

const normalisasiSidikDracin = (teks: unknown): string =>
  String(teks || '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Sidik identitas tokoh: id + nama + penampilan + outfit ternormalisasi
 * (huruf kecil, spasi dirapikan). Page menyimpan sidik ini bersama sheet
 * (DracinSheetTersimpan.sidik); bila tokoh diganti nama/penampilan/
 * outfit, sidik berubah dan sheet lama terdeteksi basi. Perubahan
 * kapitalisasi/spasi saja TIDAK mengubah sidik.
 */
export function sidikTokohDracin(tokoh: DracinIdentitasTokoh): string {
  return [
    'v1',
    normalisasiSidikDracin(tokoh?.id),
    normalisasiSidikDracin(tokoh?.nama),
    normalisasiSidikDracin(tokoh?.penampilanEn),
    normalisasiSidikDracin(tokoh?.outfitEn),
  ].join('|')
}

/** Peta sidik semua tokoh, siap disimpan bersama sheet. */
export function sidikSemuaTokohDracin(tokoh: DracinIdentitasTokoh[]): Record<string, string> {
  const peta: Record<string, string> = {}
  for (const t of tokoh || []) {
    if (t?.id) peta[t.id] = sidikTokohDracin(t)
  }
  return peta
}

/**
 * Saring sheet yang masih milik tokoh sekarang: hanya entri yang
 * tokohnya ada, sidik tersimpannya persis sama dengan sidik tokoh
 * sekarang, dan URL-nya https (kontrak server) yang dipertahankan.
 * Sheet tanpa sidik tersimpan (simpanan lama sebelum sidik ada) tidak
 * bisa dibuktikan milik tokoh sekarang, jadi dibuang. Entri yang masih
 * `loading` dengan sidik cocok dipertahankan (sheet sedang dibuat,
 * belum jadi). Urutan entri masukan dipertahankan.
 */
export function saringSheetSesuaiTokohDracin<T extends Record<string, { url?: string; loading?: boolean } | string>>(
  images: T,
  tokoh: DracinIdentitasTokoh[],
  sidikTersimpan: Record<string, string> | null | undefined,
): T {
  const sidikSekarang = sidikSemuaTokohDracin(tokoh || [])
  const hasil: Record<string, { url?: string; loading?: boolean } | string> = {}
  for (const [id, img] of Object.entries(images || {})) {
    if (!sidikSekarang[id] || sidikTersimpan?.[id] !== sidikSekarang[id]) continue
    const url = typeof img === 'string' ? img : img?.url
    const loading = typeof img === 'string' ? false : Boolean(img?.loading)
    if (loading || urlSheetPersistenDracin(url)) hasil[id] = img
  }
  return hasil as T
}

export function parseSheetTersimpanDracin(raw: unknown): DracinSheetTersimpan {
  const kosong: DracinSheetTersimpan = { images: {}, nonaktif: [], sidik: {} }
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!data || typeof data !== 'object') return kosong
    const images: Record<string, string> = {}
    for (const [id, url] of Object.entries((data as any).images || {})) {
      if (/^c[123]$/.test(id) && urlSheetPersistenDracin(url)) images[id] = url
    }
    const nonaktif = (Array.isArray((data as any).nonaktif) ? (data as any).nonaktif : [])
      .filter((id: unknown): id is string => typeof id === 'string' && /^c[123]$/.test(id) && Boolean(images[id]))
    const sidik: Record<string, string> = {}
    for (const [id, nilai] of Object.entries((data as any).sidik || {})) {
      if (/^c[123]$/.test(id) && images[id] && typeof nilai === 'string' && nilai.trim()) sidik[id] = nilai
    }
    return { images, nonaktif: [...new Set<string>(nonaktif)], sidik }
  } catch {
    return kosong
  }
}

/** Gabung sheet yang baru jadi ke simpanan lama untuk ditulis ke
 *  localStorage. Aturan anti-hilang:
 *  - hanya URL https yang ditulis (http/path/blob/data dibuang, bukan
 *    menimpa URL bagus yang sudah tersimpan);
 *  - state kosong sesaat (mount sebelum pulih / lagi loading) tidak
 *    menghapus simpanan lama;
 *  - sheet tokoh lain yang sudah tersimpan tetap dipertahankan;
 *  - sidik identitas ikut dipertahankan/digabung (sidikBaru menimpa
 *    sidik lama per tokoh) supaya penulisan ulang tidak menghapus
 *    ikatan sheet↔tokoh. */
export function gabungSheetTersimpanDracin(
  tersimpanRaw: unknown,
  images: Record<string, { url?: string; loading?: boolean } | string>,
  nonaktif: string[],
  sidikBaru: Record<string, string> = {},
): DracinSheetTersimpan {
  const lama = parseSheetTersimpanDracin(tersimpanRaw)
  const gabung: Record<string, string> = { ...lama.images }
  for (const [id, img] of Object.entries(images || {})) {
    const url = typeof img === 'string' ? img : img?.url
    const loading = typeof img === 'string' ? false : Boolean(img?.loading)
    if (/^c[123]$/.test(id) && !loading && urlSheetPersistenDracin(url)) gabung[id] = url
  }
  const nonaktifBersih = [...new Set((nonaktif || [])
    .filter((id) => /^c[123]$/.test(id) && Boolean(gabung[id])))]
  const sidik: Record<string, string> = {}
  for (const [id, nilai] of Object.entries({ ...lama.sidik, ...(sidikBaru || {}) })) {
    if (/^c[123]$/.test(id) && gabung[id] && typeof nilai === 'string' && nilai.trim()) sidik[id] = nilai
  }
  return { images: gabung, nonaktif: nonaktifBersih, sidik }
}

export interface DracinReferensiWajahTersimpan {
  images: Record<string, string>
  sidik: Record<string, string>
}

/** Foto wajah referensi buatan member per tokoh: hanya URL https dan
 *  hanya bila sidik identitas tokohnya masih cocok. Ganti foto = URL
 *  berubah, dan sidik sheet (di halaman) ikut memuat URL ini sehingga
 *  sheet lama otomatis tidak berlaku. */
export function parseReferensiWajahDracin(raw: unknown, tokoh: DracinIdentitasTokoh[]): DracinReferensiWajahTersimpan {
  const kosong: DracinReferensiWajahTersimpan = { images: {}, sidik: {} }
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!data || typeof data !== 'object') return kosong
    const sidikKini = sidikSemuaTokohDracin(tokoh || [])
    const images: Record<string, string> = {}
    const sidik: Record<string, string> = {}
    for (const [id, url] of Object.entries((data as any).images || {})) {
      if (/^c[123]$/.test(id) && sidikKini[id] && (data as any).sidik?.[id] === sidikKini[id] && urlSheetPersistenDracin(url)) {
        images[id] = url
        sidik[id] = sidikKini[id]
      }
    }
    return { images, sidik }
  } catch { return kosong }
}

/** Payload media per scene: SEMUA sheet cast scene itu (urutan cast),
 *  kecuali yang dilepas manual; foto manual tokoh menimpa sheet tokohnya.
 *  Kontrak server: HANYA URL https yang benar-benar terkirim — sheet
 *  maupun foto manual ber-URL http/path/blob/data tidak masuk payload
 *  (foto manual tidak valid jatuh kembali ke sheet https tokohnya bila
 *  ada dan tidak dilepas). Urutan entri record mengikuti urutan cast;
 *  tokoh tanpa media tidak menyumbang entri, jadi urutan tokoh lain
 *  tidak bergeser. `kurang` = nama tokoh cast yang referensinya tidak
 *  akan terkirim, supaya peringatan ke member akurat. */
export function mediaSheetPerSceneDracin(
  scenes: Array<{ cast?: string[] }>,
  tokoh: Array<{ id: string; nama: string }>,
  images: Record<string, { url?: string; loading?: boolean } | string>,
  nonaktif: string[],
  fotoManual: Record<string, string> = {},
): { mediaByScene: Array<Record<string, string>>; kurang: string[] } {
  const urlSheet = (id: string): string => {
    const img = images[id]
    if (!img) return ''
    const url = typeof img === 'string' ? img : (img.loading ? '' : img.url || '')
    return urlSheetPersistenDracin(url) ? url : ''
  }
  const kurang = new Set<string>()
  const mediaByScene = scenes.map((scene) => {
    const perTokoh: Record<string, string> = {}
    for (const tokohId of scene.cast ?? []) {
      const manual = fotoManual[tokohId]
      const url = urlSheetPersistenDracin(manual)
        ? manual
        : (!nonaktif.includes(tokohId) ? urlSheet(tokohId) : '')
      if (url) perTokoh[tokohId] = url
      else kurang.add(tokoh.find((t) => t.id === tokohId)?.nama || tokohId)
    }
    return perTokoh
  })
  return { mediaByScene, kurang: [...kurang] }
}

/** Token sesi kedaluwarsa di tengah batch → pesan Indonesia + arahan
 *  login ulang; batch server tidak hilang dan scene selesai tidak
 *  ditagih ulang. Null bila bukan error token. */
export function pesanTokenKedaluwarsaDracin(error: unknown): string | null {
  const teks = String((error as any)?.message || error || '')
  if (!/invalid or expired token|token.*(expired|invalid|kedaluwarsa)|unauthorized|http 401/i.test(teks)) return null
  return 'Sesi login kedaluwarsa di tengah batch. Login ulang — batch di server tetap berjalan, panel progres akan tersambung lagi otomatis dan scene yang sudah selesai tidak ditagih ulang.'
}

export interface DracinCerita {
  /** Legacy data lama; alur baru tidak memakainya. */
  judulZh?: string
  trope?: string
  hook?: string
  janjiEmosi?: string
  kataKunci?: string
  judul: string
  genre: string
  settingEn: string
  sinopsis: string
}

export interface DracinTokoh {
  id: 'c1' | 'c2' | 'c3'
  nama: string
  namaZh?: string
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

export interface DracinNarasi { start: number; end: number; text: string }
export interface DracinScene {
  emosi?: string
  aksi?: string
  turn?: string
  narasi?: DracinNarasi[]
  no: number
  locationId: string
  cast: string[]
  beat: string
  purpose: string
  /** Keadaan cerita saat masuk scene (lanjutan keluar scene sebelumnya). */
  masuk?: string
  /** Scene 1: perkenalan siapa/relasi/lokasi/taruhan untuk penonton. */
  perkenalan?: string
  /** Scene 1: petunjuk rahasia yang hanya penonton lihat/dengar. */
  petunjukRahasia?: string
  /** Satu info baru yang hanya boleh terbuka di scene ini. */
  infoBaru?: string
  /** Pemicu visual terlihat yang menyebabkan dialog scene ini. */
  pemicuVisual?: string
  /** Perubahan pengetahuan tokoh / status hubungan di akhir scene. */
  perubahan?: string
  /** Keadaan/keputusan saat keluar scene — pintu masuk scene berikutnya. */
  keluar?: string
  shotEn: string
  blockingEn: string
  beats: DracinBeat[]
  lines: DracinBaris[]
  endStateEn: string
}

export interface DracinRencanaScene {
  emosi: string
  aksi: string
  turn: string
  no: number
  locationId: string
  cast: string[]
  beat: string
  purpose: string
  masuk: string
  /** Wajib scene 1: siapa tokohnya, relasinya, di mana, apa taruhannya. */
  perkenalan?: string
  /** Wajib scene 1: petunjuk rahasia hanya untuk penonton. */
  petunjukRahasia?: string
  infoBaru: string
  /** Pemicu visual terlihat (benda/kejadian/orang datang/ingatan) yang
   *  muncul SEBELUM atau bersamaan baris pertama — dialog adalah reaksi
   *  atas pemicu ini, bukan tokoh tiba-tiba bicara. */
  pemicuVisual: string
  /** Yang berubah karena scene ini: siapa jadi tahu apa / status
   *  hubungan bergeser bagaimana. Scene tanpa perubahan = filler. */
  perubahan: string
  keluar: string
}

/**
 * Bible cerita: dikunci SEKALI di rencana, lalu diteruskan ke penulis
 * scene 1–3 maupun 4–6. Tanpa ini tiap batch mengarang rahasia/twist
 * sendiri-sendiri — penyebab utama alur loncat dan reveal berulang.
 */
export interface DracinRencana {
  premisTrope?: string
  /** Luka lama tokoh utama yang membuat penghinaan terasa personal. */
  lukaTokoh?: string
  rahasia?: string
  /** Lapisan rahasia identitas: dibuka bertahap per scene lewat bukti
   *  visual/telepon/ingatan/sapaan + alasan tokoh lain belum tahu. */
  lapisanRahasia?: string
  /** Musuh/orang terdekat yang menekan tokoh utama dari dalam lingkaran. */
  musuhDekat?: string
  /** Acara tenggat yang memaksa keputusan (rapat, pernikahan, sidang). */
  acaraTenggat?: string
  /** Janji cerita ke penonton yang dibayar bertahap sampai akhir. */
  janjiCerita?: string
  penghinaan?: string
  taruhan?: string
  cliffhangerAkhir?: string
  logline: string
  /** Pertanyaan yang membuat penonton bertahan sampai scene 6. */
  pertanyaanInti: string
  /** Kebenaran sebenarnya + siapa yang sudah tahu / belum tahu. */
  kebenaranTersembunyi: string
  /** Janji hook scene 1 yang wajib dibayar di scene 6. */
  janjiHook: string
  /** Benda/fakta yang ditanam scene 1–2 lalu dibayar scene 5–6. */
  setupPayoff: string
  /** Akibat keputusan tokoh yang terlihat di akhir (bukan cuma tangisan). */
  payoff: string
  locations: DracinLokasi[]
  scenes: DracinRencanaScene[]
}

/** Label purpose wajib per nomor scene — urutan busur cerita dikunci. */
export const DRACIN_PURPOSE_SCENE = [
  'hook penghinaan',
  'tekanan naik',
  'turn bukti',
  'power flip',
  'konfrontasi puncak',
  'cliffhanger part 2',
] as const

export const DRACIN_TROPE_KATALOG = [
  { id:'ceo-dipaksa-nikah', label:'CEO dipaksa nikah, istri kecil dimanjakan', kataKunci:'CEO dipaksa kakek menikah dikira menolak ternyata jatuh cinta dan memanjakan istri kecil yang diremehkan keluarga' },
  { id:'istri-pewaris', label:'Istri dihina ternyata pewaris', kataKunci:'istri dihina mertua ternyata pewaris perusahaan' },
  { id:'suami-ceo', label:'Suami miskin ternyata CEO', kataKunci:'suami diremehkan ternyata CEO miliarder' },
  { id:'menantu-pemilik', label:'Menantu diremehkan ternyata pemilik perusahaan', kataKunci:'menantu miskin dihina ternyata pemilik perusahaan' },
  { id:'nikah-kontrak', label:'Pernikahan kontrak CEO dingin', kataKunci:'pernikahan kontrak CEO dingin jatuh cinta' },
  { id:'balas-selingkuh', label:'Balas dendam suami selingkuh', kataKunci:'istri dikhianati suami selingkuh balas dendam' },
  { id:'anak-hilang', label:'Anak hilang ternyata pewaris', kataKunci:'anak hilang ditemukan ternyata pewaris keluarga kaya' },
  { id:'mertua-jahat', label:'Mertua jahat vs menantu sabar', kataKunci:'mertua jahat mengusir menantu ternyata kaya' },
  { id:'sekretaris', label:'Sekretaris vs wanita lain', kataKunci:'sekretaris setia difitnah wanita lain di kantor CEO' },
  { id:'warisan-dna', label:'Warisan & tes DNA', kataKunci:'perebutan warisan tes DNA membongkar rahasia keluarga' },
  { id:'ditinggal', label:'Ditinggal 6 tahun, kembali sukses', kataKunci:'ditinggal pasangan enam tahun kembali jadi orang sukses' },
] as const

/** Teks punya kata sungguhan (huruf/angka), bukan cuma tanda baca
 *  seperti "." atau "…" yang tidak bisa diucapkan tokoh/narator. */
export function teksPunyaKataDracin(teks: unknown): boolean {
  return /[\p{L}\p{N}]/u.test(String(teks || ''))
}

export function hitungKataDracin(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter((kata) => teksPunyaKataDracin(kata)).length
}

/** Sinyal scene cuma duduk ngobrol santai / kafe / chat. */
const POLA_NGOBROL_SANTAI_DRACIN = /ngobrol|mengobrol|berbincang|bercakap|membicarakan|berbicara santai|bicara santai|percakapan santai|percakapan ringan|diskusi santai|berdiskusi santai|ngopi santai|chat santai|chatting|small talk|casual conversation|relaxed conversation|sitting and talking|sit(?:s|ting)? and chat|chat(?:ting)? over coffee|talking over coffee|sitting at (?:a|the) (?:cafe|coffee)|seated at (?:a|the) (?:cafe|coffee)|duduk[^.]{0,40}\b(?:santai|kafe|cafe|warung kopi|kedai kopi|coffee shop)\b|duduk berhadapan|berhadapan di meja|minum kopi[^.]{0,30}\b(?:santai|ngobrol|berbincang|tertawa)\b/i

/** Aksi fisik / konfrontasi kuat yang menyelamatkan scene berlatar kafe
 *  dari cap ngobrol-saja (menunjukkan dokumen, berdiri, pergi, menahan,
 *  menyobek, menunjuk, berlutut, menangis, dst). Kata lemah seperti
 *  duduk/tersenyum/menatap/memegang cangkir TIDAK termasuk. */
const POLA_AKSI_KUAT_DRACIN = /menunjukkan|menunjuk|berdiri|bangkit|pergi|menahan|menyobek|berlutut|menangis|tersedu|berlinang|menampar|menggebrak|memukul meja|merebut|mencengkeram|menarik tangan|mendorong|mengusir|menuntut|menuduh|mengancam|menghina|berteriak|membentak|menolak|gemetar|bergetar|terjatuh|tersungkur|pingsan|melangkah|mendekat|menerobos|memeluk|berlari|mengejar|kabur|keluar dari|membuka (?:surat|dokumen|amplop|berkas|map|pintu|kontrak|akta)|memegang (?:tangan|surat|dokumen|amplop|kaki|mikrofon|ponsel|kontrak|akta)|menggenggam (?:surat|tangan|dokumen|kontrak|akta|amplop)|mengambil (?:surat|dokumen|ponsel|mikrofon|kontrak|akta|amplop)|menyerahkan (?:surat|dokumen|kontrak|amplop|akta)|meletakkan (?:surat|dokumen|kontrak|amplop|akta)|mengangkat (?:surat|dokumen|kontrak|akta|amplop|ponsel)|\b(?:stands? up|standing up|stands?|leaves|leaving|walks away|points?|pointing|kneels?|kneeling|cries|crying|grabs?|grabbing|slams?|throws?|throwing|pushes|pushing|pulls|pulling|confronts?|confronting|shouts?|shouting|yells?|yelling|accuses?|accusing|demands?|demanding|trembling|snatches?|backs away|backing away|steps closer|approaches?|approaching|clutches|holds? back|runs away|chases?)\b|tears up|falls to (?:his|her|their) knees|shows? (?:the |a |her |his )?(?:letter|document|phone|photo|contract|deed|ring|card)|opens? (?:the |a )?(?:letter|document|envelope|door|contract|deed)|places? (?:the |a )?(?:letter|document|contract|envelope)|holds? (?:the |a )?(?:letter|document|contract|envelope|deed|phone|microphone)|tears in (?:his|her|their) eyes/i

/**
 * True bila aksi/beat intinya cuma duduk ngobrol santai / kafe / chat
 * TANPA aksi fisik atau konfrontasi. Menyebut kafe sebagai lokasi saja
 * tidak cukup untuk ditolak: scene konfrontasi di kafe (menunjukkan
 * dokumen, berdiri, pergi, menahan, menyobek, menunjuk, berlutut,
 * menangis, dst) lolos. Beri semua teks aksi+beat scene sekaligus
 * supaya aksi kuat di salah satunya ikut dihitung.
 */
export function aksiNgobrolSajaDracin(...teks: Array<string | null | undefined>): boolean {
  const gabung = teks.filter(Boolean).join(' ')
  if (!gabung.trim()) return false
  return POLA_NGOBROL_SANTAI_DRACIN.test(gabung) && !POLA_AKSI_KUAT_DRACIN.test(gabung)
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

/**
 * Substitusi placeholder di SEMUA teks scene/rencana (shot list, aksi,
 * emosi, turn, beat, narasi, dialog, blocking, end state) — bukan hanya
 * dialog. Live 2026-12-27: dialog sudah nama benar tetapi shot list
 * scene 1-4 + baris aksi scene 4 masih menampilkan {c1}/{c2}/{c3}
 * mentah di panel karena field itu dirender apa adanya.
 */
export function bersihkanPlaceholderDracin<T>(nilai: T, tokoh: DracinTokoh[]): T {
  if (typeof nilai === 'string') return gantiPlaceholderTokoh(nilai, tokoh) as T
  if (Array.isArray(nilai)) return nilai.map((x) => bersihkanPlaceholderDracin(x, tokoh)) as T
  if (nilai && typeof nilai === 'object') {
    const hasil: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(nilai as Record<string, unknown>)) {
      // cast/who/locationId adalah id struktural, bukan teks tampil.
      hasil[k] = k === 'cast' || k === 'who' || k === 'locationId' || k === 'id'
        ? v
        : bersihkanPlaceholderDracin(v, tokoh)
    }
    return hasil as T
  }
  return nilai
}

const NEGATIVE_PROMPT_DRACIN = (setting: string, antiKafe: boolean): string =>
  `NEGATIVE PROMPT (strict): loud music, singing, lyrics, silent intro; Mandarin or Chinese speech, foreign dialogue, improvised words, off-screen voices; text, subtitles, captions, logos, watermarks, timecode, frame numbers, name labels, lower thirds, HUD, camera overlay, readable shop signs/glass/paper, letters or numbers in frame, stamp or seal on skin/hand/body; extra people/crowds/unlisted characters; wrong speaker, listener lips moving, lip-syncing narration, two talking at once, speaking while crying; face/hairstyle/outfit changing, swapped faces, non-Indonesian people, East Asian costumes or Chinese sets; location change, objects appearing/vanishing; one continuous shot, morphing/dissolving/crossfade/fade, black frames, face warp; looping/freezing/glitches; distorted faces/hands, extra fingers, blurry, cartoon/anime/CGI; anything not belonging to ${setting}.${antiKafe ? ' NO cafe, NO coffee shop, NO warung kopi, NO calm cafe conversation, NO smiling relaxed chat, NO coffee cups — a staged tense formal scene, not a friendly chat.' : ''}`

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
  /**
   * Id tokoh cast yang media referensinya BENAR-BENAR terkirim untuk
   * scene ini (mis. Object.keys(mediaByScene[i])), urutan = urutan
   * upload. Bila diberikan, bagian REFERENCE IMAGES hanya mendaftar
   * tokoh itu — prompt tidak boleh mengklaim sheet yang tidak terkirim.
   * Bila tidak diberikan, perilaku lama dipertahankan (semua cast
   * didaftar) untuk kompatibilitas pemanggil/test lama.
   */
  referensiTerkirim?: string[],
): string {
  // Master microdrama ditegakkan di pintu prompt juga: beats menjadi
  // tepat 6 frame dan antrean suara mulai detik 0, walau scene lama
  // belum melewati normalisasi (idempoten untuk scene yang sudah rapi).
  scene = normalisasiSceneDracin(scene)
  const durasi = DRACIN_DURASI_SCENE
  const castTokoh = scene.cast
    .map((id) => tokoh.find((t) => t.id === id))
    .filter((t): t is DracinTokoh => Boolean(t))
  const refsTokoh = referensiTerkirim === undefined
    ? castTokoh
    : [...new Set(referensiTerkirim)]
      .map((id) => castTokoh.find((t) => t.id === id))
      .filter((t): t is DracinTokoh => Boolean(t))
  const refs = refsTokoh
    .map((t) => `${t.id} = ${t.nama}, ${t.umur} years old, Indonesian. Appearance: ${t.penampilanEn} Outfit: ${t.outfitEn}`)
    .join('\n')
  const bagianReferensi = referensiTerkirim === undefined
    ? `REFERENCE IMAGES (upload in this order):\n${refs}\nUploaded in the order above, one character sheet per cast member. Keep each face, hairstyle, body and outfit identical to THEIR OWN reference in every frame/scene; never swap between characters. All characters are Indonesian.`
    : refsTokoh.length
      ? `REFERENCE IMAGES (upload in this order):\n${refs}\nExactly ${refsTokoh.length} reference image${refsTokoh.length === 1 ? ' is' : 's are'} uploaded, one character sheet for each character listed above and nobody else; unlisted cast: NO reference image uploaded for them. Keep each listed face, hairstyle, body and outfit identical to THEIR OWN reference in every frame/scene; never swap. All characters are Indonesian.`
      : `REFERENCE IMAGES: none. NO reference image is uploaded, no character sheet attached. Keep every face, hairstyle, body and outfit consistent across all 6 frames and scenes. All characters are Indonesian.`
  const kunciSheet = referensiTerkirim === undefined
    ? 'as their character-sheet reference image'
    : refsTokoh.length
      ? 'as their listed character-sheet reference (unlisted cast keeps the same face, hairstyle, body and outfit in every scene)'
      : 'in every scene (no reference image uploaded)'
  const namaCast = castTokoh.map((t) => t.nama)
  const ganti = (teks: string) => gantiPlaceholderTokoh(teks, tokoh)
  // Dialog/narasi WAJIB ikut substitusi placeholder: Gemini menulis
  // "{c3}" di dalam teks dialog (live 2026-12-27 scene 2/5), dan dulu
  // hanya staging/beat yang diganti — placeholder mentah terkirim ke
  // model dan tampil di panel.
  const dialog = scene.lines.length
    ? `DIALOGUE (native Bahasa Indonesia, NO subtitles; maximum ${DRACIN_MAKS_BARIS_DIALOG} lines). Say ONLY the exact words inside the quotes, word for word — nothing added, improvised or repeated:\n` +
      scene.lines
        .map((l) => {
          const pembicara = tokoh.find((t) => t.id === l.who)
          return `${formatDetik(l.start)}–${formatDetik(l.end)} s: ${pembicara ? pembicara.nama : l.who} speaks${l.deliveryEn ? ` (${ganti(l.deliveryEn)})` : ''}: "${ganti(l.text)}"`
        })
        .join('\n') +
      `\nSPEAKER RULE / SPEAKER LOCK: only that speaker's lips move/voice is heard; every other character keeps the mouth closed and looks at the speaker. NO off-screen voices. Nobody speaks while crying or sobbing — steady breath first.
VOICE LOCK: exact same Indonesian voice in every scene, same pitch/timbre/pace, distinct per character. Never swap voices.`
    : `DIALOGUE: none. All characters keep their mouths closed. No character voices and no off-screen voices.`
  const narasi = (scene.narasi || []).length
    ? `NARRATOR VOICEOVER (maximum ${DRACIN_MAKS_NARASI} lines; native Bahasa Indonesia narrator voice, NOT a character/off-screen voice; ONLY the exact words in quotes):\n` +
      (scene.narasi || []).map((n) => `${formatDetik(n.start)}–${formatDetik(n.end)} s: narrator says: "${ganti(n.text)}"`).join('\n') +
      `\nDuring narration every character's mouth stays closed and NOBODY lip-syncs the voiceover.`
    : `NARRATOR VOICEOVER: none in this scene.`
  // DIALOG LOCK baris pertama (pola terbukti Affiliate 2026-12-27):
  // dialog di ekor prompt raksasa membuat cakupan transkrip scene
  // done cuma 12–21% — model mengimprovisasi/menghilangkan dialog.
  // Kunci di depan + baris berjendela waktu tepat sesudahnya.
  const semuaSuara = [
    ...(scene.narasi || []).map((n) => ({ start: n.start, end: n.end, text: ganti(n.text) })),
    ...scene.lines.map((l) => ({ start: l.start, end: l.end, text: ganti(l.text) })),
  ].sort((a, b) => a.start - b.start)
  const kataPertama = semuaSuara[0]?.text.trim().split(/\s+/)[0] || ''
  const akhirSuara = semuaSuara.length ? Math.max(...semuaSuara.map((x) => x.end)) : 0
  const kunciDialog = semuaSuara.length
    ? `DIALOG LOCK (first rule, overrides everything): audio starts at second 0, first spoken word is "${kataPertama}", nothing before it. ONLY speech: DIALOGUE/NARRATOR lines below, exact words, once each, in their windows, one voice at a time. Last line ends at second ${formatDetik(akhirSuara)}, then silence until second ${durasi} — no filler/repeat/improvised words.`
    : `DIALOG LOCK (first rule, overrides everything): no speech at all in this scene — every mouth stays closed for the full ${durasi} seconds.`
  const deskripsiLokasi = lokasi ? ganti(lokasi.descriptionEn) : ''
  const namaLokasi = ganti(lokasi?.nama || 'the locked location')
  // Kafe hanya boleh bila rencana memang di kafe/warung kopi; selain itu
  // dilarang eksplisit — live 2026-12-24 ballroom hotel berubah jadi
  // pasangan ngobrol santai di kafe tiap scene.
  const rencanaDiKafe = /cafe|coffee shop|warung kopi|kedai kopi|kafe/i.test(`${namaLokasi} ${deskripsiLokasi}`)
  const aksiFisik = ganti(scene.aksi || 'characters act, react and move with purpose')
  const emosiScene = ganti(scene.emosi || 'intense')
  // Pencegahan hulu safety filter: prompt sejak awal dibersihkan dari
  // frasa pemicu kekerasan fisik paling keras (tampar/pukul/siram air/
  // senjata) dan diganti staging konfrontasi verbal — emosi, dialog,
  // arc, dan turn tidak dilemahkan. Live 2026-12-24 scene ditolak
  // filter berulang kali; retry progresif di worker jadi jaring kedua.
  const pembukaJelas = scene.no === 1
    ? `OPENING CLARITY (scene 1 only, first 5 seconds): while the opening accusation is already happening, make the situation instantly readable — who these people are to each other, where they are, and what is at stake must be clear from the staging, props, expressions and the planned dialogue/narration. Audience-only secret clue: ${ganti(scene.petunjukRahasia || 'a visual clue only the audience notices hints at the hidden truth; the other characters do not see or understand it')}. Introduction context: ${ganti(scene.perkenalan || 'the relationship, location and stakes are unmistakable in the first frame')}. Do NOT start as a random dispute with no context, and do NOT reveal the full secret to the characters yet.`
    : ''
  // Framing deterministik per frame: visual tiap frame WAJIB sangat
  // berbeda dari frame sebelumnya (ukuran shot/sudut/fokus), bukan satu
  // shot sinambung yang digeser pelan.
  const framingFrame = [
    'wide establishing shot, all cast visible',
    'medium close-up actor/speaker',
    'close-up reaction, listener, new angle',
    'insert shot, hands/key prop',
    'over-the-shoulder two-shot, opposite side',
    'extreme close-up closing reaction, held',
  ]
  const cutList = scene.beats
    .map((b, i) => `Frame ${i + 1} (${formatDetik(b.start)}–${formatDetik(b.end)} s, ${framingFrame[i] || 'clearly different framing'}): ${ganti(b.en)}${i < scene.beats.length - 1 ? `\nHARD CUT at ${formatDetik(b.end)} s to Frame ${i + 2}.` : ''}`)
    .join('\n')
  const closingScene6 = scene.no === DRACIN_JUMLAH_SCENE
    ? ` CLOSING EXPRESSION (scene 6, Frame 6): the character holding the final decision ends FIRM and in control — chin raised level, dry eyes, absolutely no tears, no sobbing, steady stare, held to the last frame.`
    : ''
  // Dialog-sentris (pola Affiliate terbukti): DIALOG LOCK + baris
  // dialog/narasi berjendela waktu di DEPAN, visual sesudahnya.
  // Jaring terakhir placeholder: ganti() atas prompt utuh sebelum
  // pelembutan, supaya {c1}/{c2}/{c3} tidak pernah terkirim mentah
  // dari field mana pun (dialog, narasi, aksi, lokasi, sheet).
  return amankanPromptAwalDracin(ganti([
    kunciDialog,
    dialog,
    narasi,
    `SCENE STAGE (Frame 1, non-negotiable): inside ${namaLokasi}, ${namaCast.join(' and ') || 'the cast'} ALL on screen together in ${namaLokasi} in Frame 1, mid-action: ${aksiFisik}. Emotion: ${emosiScene}. Tense staged short-drama dialogue, NOT a calm conversation${rencanaDiKafe ? '' : ' and NOT a cafe or coffee-shop chat'}. Action and audio already running at second 0; nobody sits smiling and chatting.`,
    ...(pembukaJelas ? [pembukaJelas] : []),
    `MASTER STORYBOARD (strict): exactly ${DRACIN_JUMLAH_FRAME} clean storyboard frames in ${durasi} seconds, aspect ratio ${rasio}. Follow ONLY the frame list below; frame numbers NEVER rendered. Every frame visually VERY different (shot size/angle/focus), NO text or caption — NO burned-in text, timecode, timestamp, name labels, lower thirds, HUD, fps counter, camera overlay, watermark or subtitles. Instant HARD CUT at the listed second — NEVER morph, dissolve, crossfade, fade in/out, or one continuous shot. Camera stable; any push-in slow and steady, face geometry unchanged (no morph, warp or stretch). No looping; location never changes.${closingScene6}`,
    `CONTINUITY LOCK (every scene): each character keeps the EXACT same face, hairstyle, hair color, body and outfit ${kunciSheet}, unless the story plan explicitly says the character changes clothes and the action shows it; do not move to a different place/room/background without a story reason.`,
    `CAUSE AND EFFECT LOCK: nobody suddenly starts talking. Frame 1 shows this scene's trigger${scene.pemicuVisual ? ` — ${ganti(scene.pemicuVisual)}` : ' (object, arrival, phone or event)'} — and the first line reacts directly to it. Short functional dialogue, clear turns, listener face-reaction between lines before answering; eyelines at the speaker/trigger, never the camera.${scene.perubahan ? ` Changed by the end: ${ganti(scene.perubahan)}` : ''}`,
    `SPOKEN LANGUAGE LOCK + STYLE: native Bahasa Indonesia only, NO subtitles; all characters Indonesian. Photorealistic live-action Indonesian ${rasio === '9:16' ? 'vertical' : 'landscape'} short drama (TikTok/Reels), premium micro-drama production value, faces/upper bodies dominant, glamorous status-contrast costumes, upscale Indonesian sets, bright clean light, shallow depth of field, 85mm reaction close-ups, slow push-in on reveal, stable camera, natural skin, 24 fps; dramatic hook in the first 3 seconds, one turn (${ganti(scene.turn || scene.purpose || '')}), held cliffhanger.`,
    bagianReferensi,
    `LOCATION (locked, identical every scene; same layout/objects/colors/lighting): ${namaLokasi} — ${deskripsiLokasi} Keep it visible every frame; never a cafe/generic interior instead. Shop signs and glass lettering stay blurred and completely unreadable. REALISTIC PROPS: natural hands; a stamp or seal ONLY pressed on a paper document — never on skin, a hand or any body part; documents blank, folded or face-down, no readable writing.`,
    `ON SCREEN: only ${namaCast.join(' and ') || 'the cast'}, ALL of them must appear together in Frame 1; later frames may isolate speaker/listener/prop. No other people.`,
    `SHOT PLAN (Frame 1): ${ganti(scene.shotEn)} STAGING: ${ganti(scene.blockingEn)}`,
    `STORYBOARD FRAMES + CUT LIST (${durasi} seconds, ${DRACIN_JUMLAH_FRAME} frames, mid-action at second 0, held ending):\n${cutList}\nEnd state (Frame ${DRACIN_JUMLAH_FRAME}): ${ganti(scene.endStateEn)}`,
    `AUDIO: sound starts at second 0, already audible in Frame 1 — NO silent intro. Lines above + soft natural sounds + soft dramatic Indonesian short-drama background score (tense piano/strings, swell at the turn) ducked FAR below the voices and ducked further under every spoken line. No singing/lyrics.`,
    NEGATIVE_PROMPT_DRACIN('modern Indonesia', !rencanaDiKafe),
  ].join('\n\n')))
}


export interface ShotDracin {
  shotKe: number
  mulai: number
  selesai: number
  lines: DracinScene['lines']
  narasi: NonNullable<DracinScene['narasi']>
  beats: DracinScene['beats']
}

/** Pecah satu scene 15 detik menjadi 3 shot 5 detik. Dialog/narasi masuk
 *  shot berdasarkan waktu mulainya, timestamp digeser ke jendela shot. */
export function pecahSceneJadiShotDracin(scene: DracinScene): ShotDracin[] {
  const geser = <T extends { start: number; end: number }>(item: T, mulai: number): T => ({
    ...item,
    start: Math.max(0, Math.round((item.start - mulai) * 100) / 100),
    end: Math.min(DRACIN_DURASI_SHOT - 0.2, Math.max(0.4, Math.round((item.end - mulai) * 100) / 100)),
  })
  return Array.from({ length: DRACIN_SHOT_PER_SCENE }, (_, shotKe) => {
    const mulai = shotKe * DRACIN_DURASI_SHOT
    const selesai = mulai + DRACIN_DURASI_SHOT
    const dalam = (start: number) => start >= mulai && start < selesai
    return {
      shotKe,
      mulai,
      selesai,
      lines: (scene.lines || []).filter((l) => dalam(l.start)).map((l) => geser(l, mulai)),
      narasi: (scene.narasi || []).filter((n) => dalam(n.start)).map((n) => geser(n, mulai)),
      beats: (scene.beats || []).slice(shotKe * 2, shotKe * 2 + 2),
    }
  })
}

/**
 * Prompt SATU shot storyboard 5 detik: satu shot sinambung fokus satu
 * aksi/dialog, TANPA hard-cut di dalam klip (cut antar-shot dikerjakan
 * ffmpeg saat merge). Ini lawan dari mode scene 15 detik berisi 6 frame.
 */
export function susunPromptShotDracin(
  scene: DracinScene,
  lokasi: DracinLokasi | undefined,
  tokoh: DracinTokoh[],
  rasio: '9:16' | '16:9',
  shotKe: number,
  referensiTerkirim?: string[],
): string {
  // Scene sudah ternormalisasi di hulu; normalisasi ulang di sini akan
  // menjadwal ulang antrean suara dari 0 dan menggeser jendela shot.
  const shot = pecahSceneJadiShotDracin(scene)[shotKe]
  const castTokoh = scene.cast
    .map((id) => tokoh.find((t) => t.id === id))
    .filter((t): t is DracinTokoh => Boolean(t))
  const refsTokoh = referensiTerkirim === undefined
    ? castTokoh
    : [...new Set(referensiTerkirim)]
      .map((id) => castTokoh.find((t) => t.id === id))
      .filter((t): t is DracinTokoh => Boolean(t))
  const ganti = (teks: string) => gantiPlaceholderTokoh(teks, tokoh)
  const namaCast = castTokoh.map((t) => t.nama)
  const semuaSuara = [
    ...shot.narasi.map((n) => ({ start: n.start, end: n.end, text: ganti(n.text), narasi: true, who: '' })),
    ...shot.lines.map((l) => ({ start: l.start, end: l.end, text: ganti(l.text), narasi: false, who: l.who })),
  ].sort((a, b) => a.start - b.start)
  const kataPertama = semuaSuara[0]?.text.trim().split(/\s+/)[0] || ''
  const dialog = shot.lines.length
    ? `DIALOGUE (native Bahasa Indonesia, NO subtitles). Say ONLY the exact words inside the quotes, word for word:\n` +
      shot.lines.map((l) => {
        const pembicara = tokoh.find((t) => t.id === l.who)
        return `${formatDetik(l.start)}–${formatDetik(l.end)} s: ${pembicara ? pembicara.nama : l.who} speaks${l.deliveryEn ? ` (${ganti(l.deliveryEn)})` : ''}: "${ganti(l.text)}"`
      }).join('\n') +
      `\nSPEAKER LOCK: only that speaker's lips move; every other character keeps the mouth closed and looks at the speaker. NO off-screen voices. Nobody speaks while crying or sobbing.\nVOICE LOCK: exact same Indonesian voice in every shot, same pitch/timbre/pace, distinct per character. Never swap voices.`
    : `DIALOGUE: none in this shot. All characters keep their mouths closed, reacting with eyes, head and hands only.`
  const narasi = shot.narasi.length
    ? `NARRATOR VOICEOVER (native Bahasa Indonesia narrator, ONLY exact words in quotes):\n` +
      shot.narasi.map((n) => `${formatDetik(n.start)}–${formatDetik(n.end)} s: narrator says: "${ganti(n.text)}"`).join('\n') +
      `\nDuring narration every mouth stays closed and NOBODY lip-syncs the voiceover.`
    : `NARRATOR VOICEOVER: none in this shot.`
  const kunciDialog = semuaSuara.length
    ? `DIALOG LOCK (first rule): audio starts at second 0, first spoken word is "${kataPertama}", nothing before it. ONLY speech: lines below, exact words, once each, one voice at a time. Then silence to second ${DRACIN_DURASI_SHOT}.`
    : `DIALOG LOCK (first rule): no speech in this shot, every mouth closed for the full ${DRACIN_DURASI_SHOT} seconds, reaction only.`
  const framing = [
    'wide establishing shot, all cast visible',
    'medium close-up actor/speaker',
    'close-up reaction, listener, new angle',
    'insert shot, hands/key prop',
    'over-the-shoulder two-shot, opposite side',
    'extreme close-up closing reaction, held',
  ]
  const visualShot = shot.beats
    .map((b, i) => `${framing[shotKe * 2 + i] || 'clear framing'}: ${ganti(b.en)}`)
    .join(' Then the camera reframes smoothly within the same continuous shot to ')
  const refs = refsTokoh
    .map((t) => `${t.id} = ${t.nama}, ${t.umur} years old, Indonesian. Appearance: ${t.penampilanEn} Outfit: ${t.outfitEn}`)
    .join('\n')
  const bagianReferensi = refsTokoh.length
    ? `REFERENCE IMAGES (upload in this order):\n${refs}\nExactly ${refsTokoh.length} reference image${refsTokoh.length === 1 ? ' is' : 's are'} uploaded, one character sheet per listed character. Keep each face, hairstyle, body and outfit identical to THEIR OWN reference; never swap. All characters are Indonesian.`
    : `REFERENCE IMAGES: none. Keep every face, hairstyle, body and outfit consistent across all shots. All characters are Indonesian.`
  const namaLokasi = ganti(lokasi?.nama || 'the locked location')
  const deskripsiLokasi = lokasi ? ganti(lokasi.descriptionEn) : ''
  const rencanaDiKafe = /cafe|coffee shop|warung kopi|kedai kopi|kafe/i.test(`${namaLokasi} ${deskripsiLokasi}`)
  return amankanPromptAwalDracin(ganti([
    kunciDialog,
    dialog,
    narasi,
    `SINGLE SHOT STORYBOARD (strict): exactly ONE continuous ${DRACIN_DURASI_SHOT}-second shot, aspect ratio ${rasio}, NO hard cut, NO morph, NO dissolve inside this clip. The cut to the next shot is done by the editor. Camera stable with at most one slow push-in, face geometry unchanged. Action and audio already running at second 0, held reaction at the end, no fade in/out, no looping.`,
    `SHOT VISUAL: ${visualShot}`,
    `SCENE STAGE: inside ${namaLokasi}, ${namaCast.join(' and ') || 'the cast'} on screen, mid-action: ${ganti(scene.aksi || 'characters act and react with purpose')}. Emotion: ${ganti(scene.emosi || 'intense')}. Tense staged short-drama dialogue, NOT a calm conversation${rencanaDiKafe ? '' : ' and NOT a cafe or coffee-shop chat'}.`,
    `CONTINUITY LOCK: each character keeps the EXACT same face, hairstyle, hair color, body and outfit in every shot; location never changes. Eyelines at the speaker/trigger, never the camera.`,
    `SPOKEN LANGUAGE LOCK + STYLE: native Bahasa Indonesia only, NO subtitles; all characters Indonesian. Photorealistic live-action Indonesian ${rasio === '9:16' ? 'vertical' : 'landscape'} short drama (TikTok/Reels), premium micro-drama production value, faces/upper bodies dominant, glamorous status-contrast costumes, upscale Indonesian sets, bright clean light, shallow depth of field, 85mm reaction close-ups, natural skin, 24 fps.`,
    bagianReferensi,
    `LOCATION (locked, identical every shot): ${namaLokasi} — ${deskripsiLokasi} Shop signs and glass lettering stay blurred and unreadable. Documents blank or folded, stamp only on paper.`,
    `ON SCREEN: only ${namaCast.join(' and ') || 'the cast'}. No other people, no crowd. STAGING: ${ganti(scene.blockingEn)}`,
    `AUDIO: sound starts at second 0. Lines above + soft natural sounds + soft dramatic Indonesian short-drama background score ducked FAR below voices. No singing/lyrics.`,
    NEGATIVE_PROMPT_DRACIN('modern Indonesia', !rencanaDiKafe),
  ].join('\n\n')))
}

const KATA_RANTAI_UMUM_DRACIN = new Set([
  'yang', 'dengan', 'untuk', 'karena', 'tetapi', 'namun', 'sudah', 'belum',
  'akan', 'dari', 'pada', 'dalam', 'setelah', 'sebelum', 'ketika', 'saat',
  'scene', 'tokoh', 'cerita', 'kemudian', 'lalu', 'terus', 'masih', 'juga',
])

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
  if (lokasi.length > 3) masalah.push('locations maksimal 3 (alur 90 detik tidak kuat pindah-pindah tempat)')
  if (!teksPunyaKataDracin(rencana.logline)) masalah.push('logline kosong')
  for (const [field, label] of [['premisTrope', 'premis_trope'], ['lukaTokoh', 'luka_tokoh'], ['rahasia', 'rahasia'], ['lapisanRahasia', 'lapisan_rahasia'], ['musuhDekat', 'musuh_dekat'], ['acaraTenggat', 'acara_tenggat'], ['janjiCerita', 'janji_cerita'], ['penghinaan', 'penghinaan'], ['taruhan', 'taruhan'], ['cliffhangerAkhir', 'cliffhanger_akhir'], ['pertanyaanInti', 'pertanyaan_inti'], ['kebenaranTersembunyi', 'kebenaran_tersembunyi'], ['janjiHook', 'janji_hook'], ['setupPayoff', 'setup_payoff'], ['payoff', 'payoff']] as const) {
    if (!teksPunyaKataDracin((rencana as any)[field])) masalah.push(`bible cerita: ${label} kosong`)
  }
  lokasi.forEach((l) => {
    if (!l || !l.id || !teksPunyaKataDracin(l.descriptionEn)) masalah.push('lokasi tanpa id atau description_en')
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
    if (!s || !teksPunyaKataDracin(s.beat)) masalah.push(`scene ${i + 1}: beat kosong`)
    if (s && Array.isArray(s.cast) && s.cast.length < 2) {
      masalah.push(`scene ${i + 1}: cast minimal 2 tokoh (scene satu orang berubah jadi monolog/narasi)`)
    }
    const purposeWajib = DRACIN_PURPOSE_SCENE[Number(s?.no) - 1]
    if (purposeWajib && !String(s?.purpose || '').toLowerCase().includes(purposeWajib.split(' ')[0])) { // hook/tekanan/turn/power/konfrontasi/cliffhanger
      masalah.push(`scene ${s?.no}: purpose harus "${purposeWajib}", ada "${s?.purpose || ''}"`)
    }
    for (const [field, label] of [['masuk', 'masuk'], ['infoBaru', 'info_baru'], ['keluar', 'keluar']] as const) {
      if (!teksPunyaKataDracin((s as any)?.[field])) masalah.push(`scene ${i + 1}: ${label} kosong (rantai sebab-akibat putus)`)
    }
    if (!teksPunyaKataDracin(s?.pemicuVisual)) masalah.push(`scene ${i + 1}: pemicu_visual kosong (dialog wajib reaksi atas pemicu yang terlihat, bukan tokoh tiba-tiba bicara)`)
    if (!teksPunyaKataDracin(s?.perubahan)) masalah.push(`scene ${i + 1}: perubahan kosong (tiap scene wajib mengubah pengetahuan tokoh atau status hubungan)`)
    for (const [field, label] of [['emosi', 'emosi'], ['aksi', 'aksi fisik'], ['turn', 'turn']] as const) {
      if (!teksPunyaKataDracin((s as any)?.[field])) masalah.push(`scene ${i + 1}: ${label} kosong (scene cuma ngomong tanpa alur/emosi)`)
    }
    if (s && Number(s.no) === 1) {
      if (!teksPunyaKataDracin(s.perkenalan)) masalah.push('scene 1: perkenalan kosong (penonton wajib paham siapa tokohnya, relasinya, di mana, dan apa taruhannya sejak opening)')
      if (!teksPunyaKataDracin(s.petunjukRahasia)) masalah.push('scene 1: petunjuk_rahasia kosong (penonton wajib dapat petunjuk rahasia tokoh utama sejak awal, tokoh lain belum tahu)')
    }
    if (s && aksiNgobrolSajaDracin(s.aksi, s.beat)) {
      masalah.push(`scene ${i + 1}: aksi/beat cuma duduk ngobrol santai (kafe/chat) tanpa aksi fisik/konfrontasi — tambahkan aksi fisik terlihat (menunjukkan dokumen, berdiri, pergi, menahan, menyobek, menunjuk, berlutut, menangis)`)
    }
    ;(Array.isArray(s?.cast) ? s.cast : []).forEach((x) => dipakai.add(x))
  })
  // Rantai sebab-akibat terukur: "masuk" scene berikutnya wajib
  // menyambung "keluar" scene sebelumnya (berbagi kata isi yang sama,
  // bukan cuma nama tokoh) — lompatan alur ditolak untuk direpair.
  const kataIsi = (teks: unknown) => new Set(
    String(teks || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
      .filter((k) => k.length >= 4 && !KATA_RANTAI_UMUM_DRACIN.has(k)),
  )
  const namaTokoh = new Set(tokoh.flatMap((t) => t.nama.toLowerCase().split(/\s+/)))
  const urut = [...scenes].sort((a, b) => Number(a?.no) - Number(b?.no))
  for (let i = 1; i < urut.length; i++) {
    const keluarPrev = kataIsi(urut[i - 1]?.keluar)
    const masukIni = kataIsi(urut[i]?.masuk)
    if (!keluarPrev.size || !masukIni.size) continue
    const nyambung = [...masukIni].some((k) => keluarPrev.has(k) && !namaTokoh.has(k))
    if (!nyambung) masalah.push(`scene ${urut[i]?.no}: masuk tidak menyambung keluar scene ${urut[i - 1]?.no} (lompatan alur — scene berikutnya wajib akibat scene sebelumnya)`)
  }
  tokoh.forEach((t) => {
    if (!dipakai.has(t.id)) masalah.push(`tokoh ${t.nama} (${t.id}) tidak dipakai di scene mana pun`)
  })
  return masalah
}


/**
 * Rapikan tanda baca ganda hasil Gemini ("!.", "?.", "..", spasi sebelum
 * tanda baca). Hal sepele seperti ini pernah menggagalkan validasi live
 * Episode 1 (2026-12-24) dan memaksa member menekan ulang — sekarang
 * dinormalisasi deterministik, bukan ditolak.
 */
export function rapikanTandaBacaDracin(teks: string): string {
  return String(teks || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?…])/g, '$1')
    .replace(/([!?])\.+/g, '$1')
    .replace(/\.{2,}/g, '…')
    .replace(/([,.!?…])\1+/g, '$1')
    .trim()
}

/**
 * Narasi/dialog META yang memecah dinding keempat: menyebut Part 2,
 * episode berikutnya, atau mengajak penonton menyaksikan. Bukti live
 * Episode 1: narasi Scene 6 "Saksikan kehancuran total keluarga Bima di
 * Part 2!" — cliffhanger harus tetap di dalam cerita; urusan lanjut part
 * ditangani UI, bukan narator/tokoh.
 */
export const DRACIN_POLA_META = /\b(part|episode|babak)\s*(2|dua|berikutnya|selanjutnya)\b|\bsaksikan\b|\btonton\b|\blanjut(?:kan)?\s+(?:ke\s+)?(?:part|episode)\b|\bepisode\s+berikutnya\b/i

/** Kalimat cliffhanger dalam-cerita pengganti narasi meta. */
export const DRACIN_NARASI_CLIFFHANGER_AMAN = 'Malam itu juga, satu rahasia terakhir menunggu dibuka.'

/**
 * Buang kalimat meta dari narasi; bila seluruh narasi meta, ganti dengan
 * cliffhanger dalam-cerita yang aman. Deterministik: member tidak perlu
 * menekan ulang hanya karena narator menyebut Part 2.
 */
export function bersihkanNarasiMetaDracin(teks: string): string {
  const bersih = rapikanTandaBacaDracin(teks)
  if (!teksPunyaKataDracin(bersih)) return ''
  if (!DRACIN_POLA_META.test(bersih)) return bersih
  const kalimat = bersih.split(/(?<=[.!?…])\s+/).filter((k) => k.trim() && !DRACIN_POLA_META.test(k))
  return kalimat.length ? kalimat.join(' ') : DRACIN_NARASI_CLIFFHANGER_AMAN
}

const KATA_MENGGANTUNG_DRACIN = new Set([
  'yang', 'dan', 'atau', 'tapi', 'tetapi', 'karena', 'untuk', 'dengan',
  'di', 'ke', 'dari', 'pada', 'adalah', 'akan', 'sudah', 'belum', 'tidak',
  'bukan', 'ini', 'itu', 'saya', 'kamu', 'aku', 'dia', 'mereka', 'kita',
  'kalian', 'yakin', 'kalau', 'jika', 'saat', 'ketika', 'agar', 'supaya',
  'oleh', 'sebagai', 'dalam', 'atas', 'tentang', 'seperti', 'jadi',
])

/**
 * Dialog/narasi TERPOTONG: tidak berakhir tanda akhir kalimat, atau
 * berakhir kata menggantung. Bukti live Episode 1 Scene 1: Rina hanya
 * "Kalian yakin" (12,9–14 dtk) — kalimat tidak selesai sampai ke video.
 */
export function teksMenggantungDracin(teks: string): boolean {
  const t = rapikanTandaBacaDracin(teks)
  if (!teksPunyaKataDracin(t)) return true
  if (!/[.!?…]["'”’)]?$/.test(t)) return true
  const kata = t.replace(/[.!?…"'”’)]+$/g, '').split(/\s+/).filter(Boolean)
  const terakhir = (kata[kata.length - 1] || '').toLowerCase()
  return kata.length <= 3 && KATA_MENGGANTUNG_DRACIN.has(terakhir)
}

/** Validasi satu scene: beats kontigu 0→15, lines tidak tumpang tindih, budget bicara. */
export function validasiSceneDracin(
  scene: DracinScene | null | undefined,
  durasi: number = DRACIN_DURASI_SCENE,
): string[] {
  const masalah: string[] = []
  if (!scene || typeof scene !== 'object') return ['scene bukan objek']
  const cast = Array.isArray(scene.cast) ? scene.cast : []
  if (!teksPunyaKataDracin(scene.shotEn)) masalah.push('shot_en kosong')
  if (!teksPunyaKataDracin(scene.blockingEn)) masalah.push('blocking_en kosong')
  if (!teksPunyaKataDracin(scene.endStateEn)) masalah.push('end_state_en kosong')
  if (!teksPunyaKataDracin(scene.emosi)) masalah.push('emosi kosong (scene harus punya tujuan emosi)')
  if (!teksPunyaKataDracin(scene.aksi)) masalah.push('aksi fisik kosong (scene tidak boleh cuma ngomong)')
  if (!teksPunyaKataDracin(scene.turn)) masalah.push('turn kosong (tiap scene wajib satu pembalikan/info flip)')
  const narasi = Array.isArray(scene.narasi) ? scene.narasi : []
  if (!narasi.length && (scene.no === 1 || scene.no === DRACIN_JUMLAH_SCENE)) masalah.push('narasi voice over kosong (scene 1 pembuka dan scene 6 penutup wajib ada narator Bahasa Indonesia; scene tengah dialog saja)')
  if (narasi.length > DRACIN_MAKS_NARASI) masalah.push(`narasi maksimal ${DRACIN_MAKS_NARASI} baris per scene (pembuka + closing)`)
  const kataNarasi = narasi.reduce((n, x) => n + hitungKataDracin(x.text || ''), 0)
  if (kataNarasi > 12) masalah.push(`narasi ${kataNarasi} kata, maksimal 12 kata per scene (narasi bingkai, bukan pengganti dialog)`)
  narasi.forEach((n, i) => {
    if (!teksPunyaKataDracin(n.text)) masalah.push(`narasi ${i + 1}: teks kosong/tanpa kata (hanya tanda baca tidak bisa dinarasikan)`)
    if (!(Number(n.start) >= 0 && Number(n.end) > Number(n.start) && Number(n.end) <= durasi)) masalah.push(`narasi ${i + 1}: waktu harus di dalam 0-${durasi} detik`)
    if (DRACIN_POLA_META.test(String(n.text || ''))) masalah.push(`narasi ${i + 1}: narator dilarang menyebut Part 2/episode berikutnya atau mengajak menyaksikan — cliffhanger harus di dalam cerita`)
    if (teksPunyaKataDracin(n.text) && teksMenggantungDracin(n.text)) masalah.push(`narasi ${i + 1}: kalimat terpotong/menggantung, lengkapi sampai tanda akhir kalimat`)
  })
  const beats = Array.isArray(scene.beats) ? scene.beats : []
  if (beats.length !== DRACIN_JUMLAH_FRAME) masalah.push(`beats harus tepat ${DRACIN_JUMLAH_FRAME} frame storyboard bersih, ada ${beats.length} (normalisasi membagi/menggabung beats jadi ${DRACIN_JUMLAH_FRAME} tanpa mengarang makna)`)
  let t = 0
  beats.forEach((b, i) => {
    if (Math.abs(Number(b.start) - t) > DRACIN_TOLERANSI_BEAT) masalah.push(`beat ${i + 1} harus mulai di ${t}`)
    if (!(Number(b.end) > Number(b.start))) masalah.push(`beat ${i + 1} harus berakhir setelah mulai`)
    if (!teksPunyaKataDracin(b.en)) masalah.push(`beat ${i + 1} teks kosong`)
    t = Number(b.end)
  })
  if (beats.length && Math.abs(t - durasi) > DRACIN_TOLERANSI_BEAT) {
    masalah.push(`beats harus berakhir tepat di ${durasi}`)
  }
  if (aksiNgobrolSajaDracin(scene.aksi, ...beats.map((b) => b.en))) {
    masalah.push('aksi/beat cuma duduk ngobrol santai (kafe/chat) tanpa aksi fisik/konfrontasi — tambahkan aksi fisik terlihat (menunjukkan dokumen, berdiri, pergi, menahan, menyobek, menunjuk, berlutut, menangis)')
  }
  const lines = Array.isArray(scene.lines) ? scene.lines : []
  if (lines.length > DRACIN_MAKS_BARIS_DIALOG) masalah.push(`maksimal ${DRACIN_MAKS_BARIS_DIALOG} baris dialog`)
  if (lines.length < 2) masalah.push('dialog minimal 2 baris (tanya-jawab/aksi-reaksi, bukan scene bisu atau monolog)')
  if (new Set(lines.map((l) => l.who)).size < 2) masalah.push('dialog harus dari minimal 2 pembicara berbeda')
  const totalKata = lines.reduce((n, l) => n + hitungKataDracin(l.text || ''), 0)
  if (totalKata > DRACIN_MAKS_KATA_DIALOG) masalah.push(`dialog ${totalKata} kata, maksimal ${DRACIN_MAKS_KATA_DIALOG} kata per scene`)
  let terakhir = -1
  let totalBicara = 0
  lines.forEach((l, i) => {
    const mulai = Number(l.start)
    const selesai = Number(l.end)
    const kata = hitungKataDracin(l.text || '')
    const butuh = kata / 2.5
    if (!cast.includes(l.who)) masalah.push(`baris ${i + 1}: pembicara ${l.who} bukan anggota cast adegan ini`)
    if (!teksPunyaKataDracin(l.text)) masalah.push(`baris ${i + 1}: teks kosong/tanpa kata (hanya tanda baca tidak bisa diucapkan)`)
    if (teksPunyaKataDracin(l.text) && teksMenggantungDracin(l.text)) masalah.push(`baris ${i + 1}: dialog terpotong/menggantung ("${String(l.text).trim()}") — lengkapi jadi kalimat utuh bertanda akhir`)
    if (DRACIN_POLA_META.test(String(l.text || ''))) masalah.push(`baris ${i + 1}: tokoh dilarang menyebut Part 2/episode berikutnya — tetap di dalam cerita`)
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
  narasi.forEach((n, i) => {
    if (lines.some((l) => Number(n.start) < Number(l.end) && Number(l.start) < Number(n.end))) {
      masalah.push(`narasi ${i + 1}: tumpang tindih dialog (mulut tokoh harus tertutup saat narasi)`)
    } else if (lines.some((l) => {
      const jeda = Number(n.start) >= Number(l.end)
        ? Number(n.start) - Number(l.end)
        : Number(l.start) - Number(n.end)
      return jeda < DRACIN_JEDA_MIN_ANTAR_BARIS - 0.01
    })) {
      masalah.push(`narasi ${i + 1}: jeda ke dialog terdekat kurang dari ${DRACIN_JEDA_MIN_ANTAR_BARIS} detik`)
    }
  })
  if (totalBicara > DRACIN_MAKS_DETIK_BICARA + 0.3) {
    masalah.push(`total waktu bicara melebihi ${DRACIN_MAKS_DETIK_BICARA} detik`)
  }
  const awalSuara = [...lines, ...narasi].map((x) => Number(x.start)).filter(Number.isFinite)
  if (awalSuara.length && Math.min(...awalSuara) > DRACIN_TOLERANSI_BEAT) {
    masalah.push(`suara pertama (dialog/narasi) harus mulai di detik 0 tanpa intro hening, mulai di ${Math.min(...awalSuara)}`)
  }
  const semuaTeks = [scene.shotEn, scene.blockingEn, scene.endStateEn]
    .concat(beats.map((b) => b.en))
    .join(' ')
  const disebut = [...new Set((semuaTeks.match(/\{(c\d+)\}/g) || []).map((x) => x.slice(1, -1)).filter((id) => !cast.includes(id)))]
  if (disebut.length) masalah.push(`menyebut tokoh yang bukan cast adegan ini: ${disebut.join(', ')}`)
  return masalah
}

/**
 * Potong teks ke maksimal `maks` kata. Tidak pernah menghasilkan teks
 * tanpa kata: maks <= 0, teks hanya tanda baca (".", "…"), atau potongan
 * yang isinya hanya tanda baca semuanya menjadi '' — baris kosong itu
 * terfilter normalisasi lalu validasi menolak dialog/narasi < 2 baris,
 * bukan meloloskan "." sebagai dialog.
 */
export function potongKataDracin(teks: string, maks: number): string {
  if (!Number.isFinite(maks) || maks <= 0) return ''
  const kata = rapikanTandaBacaDracin(teks).split(/\s+/).filter((k) => teksPunyaKataDracin(k))
  if (!kata.length) return ''
  if (kata.length <= maks) return kata.join(' ')
  const potong = kata.slice(0, Math.floor(maks))
  if (!potong.length) return ''
  // Potong di batas kalimat terakhir supaya tidak lahir dialog terpotong
  // ("Kalian yakin" tanpa kelanjutan). Bila tidak ada batas kalimat,
  // kembalikan potongan apa adanya — validasi menggantung yang menolaknya
  // dan repair Gemini yang melengkapinya.
  for (let i = potong.length - 1; i >= 1; i--) {
    if (/[.!?…]$/.test(potong[i])) return potong.slice(0, i + 1).join(' ')
  }
  // Potongan KITA sendiri ditutup rapi: buang kata menggantung di ujung,
  // lalu akhiri titik. Dialog asli yang memang terpotong (tidak dipotong
  // di sini) tetap tanpa tanda akhir dan ditolak validasi untuk direpair.
  const rapi = [...potong]
  while (rapi.length > 2 && KATA_MENGGANTUNG_DRACIN.has(rapi[rapi.length - 1].toLowerCase().replace(/[,;:]$/, ''))) rapi.pop()
  return rapi.join(' ').replace(/[,;:]$/, '') + '.'
}

/**
 * Normalisasi deterministik output Gemini yang NYARIS valid — akar Error A
 * live 2026-12-23: beats tidak kontigu, narasi tumpang tindih dialog, jendela
 * dialog terlalu sempit untuk jumlah kata, dan kelebihan kata membuat scene
 * nyata tidak pernah lolos walau ceritanya bagus. Di sini teks/aksi/emosi
 * TIDAK diubah maknanya; hanya garis waktu dijadwal ulang berurutan dan
 * kelebihan kata dipotong dari baris terakhir:
 * - beats: menjadi TEPAT 6 frame storyboard tanpa mengarang makna —
 *   beats < 6: beat terpanjang dibelah dua (aksi sama berlanjut, framing
 *   berbeda ditegaskan di prompt); beats > 6: pasangan bersebelahan
 *   terpendek digabung teksnya utuh. Durasi dibagi proporsional
 *   (minimal 1 dtk/frame) kontigu 0→durasi, hard cut di tiap batas.
 * - narasi (maks 2, total 12 kata) + dialog (maks 4, total 30 kata)
 *   dijadwal ulang sesuai urutan start aslinya MULAI DETIK 0 (tanpa
 *   intro hening), jendela = kata/2,5 dtk (+0,3 dialog), jeda
 *   antar-suara 0,4 dtk, semua berakhir ≤ durasi-0,5.
 * Scene yang memang kurang bahan (dialog <2 baris / 1 pembicara / cast
 * salah) tetap tidak valid — itu tugas repair Gemini, bukan normalisasi.
 */
export function normalisasiSceneDracin(scene: DracinScene, durasi: number = DRACIN_DURASI_SCENE): DracinScene {
  // Tepat 6 frame tanpa mengarang makna: gabung pasangan bersebelahan
  // terpendek bila kelebihan (teks keduanya dipertahankan utuh), belah
  // beat terpanjang bila kekurangan (aksi yang sama berlanjut; prompt
  // menegaskan framing frame belahan harus sangat berbeda).
  const mentahBeats = (Array.isArray(scene.beats) ? scene.beats : [])
    .filter((b) => b && teksPunyaKataDracin(b.en))
    .map((b) => ({ ...b }))
  const durasiBeat = (b: DracinBeat) => Math.max(0.5, (Number(b.end) || 0) - (Number(b.start) || 0))
  while (mentahBeats.length > DRACIN_JUMLAH_FRAME) {
    let gabungDi = 0
    let terkecil = Infinity
    for (let i = 0; i < mentahBeats.length - 1; i++) {
      const jumlah = durasiBeat(mentahBeats[i]) + durasiBeat(mentahBeats[i + 1])
      if (jumlah < terkecil) { terkecil = jumlah; gabungDi = i }
    }
    const [a, b] = [mentahBeats[gabungDi], mentahBeats[gabungDi + 1]]
    mentahBeats.splice(gabungDi, 2, { start: a.start, end: b.end, en: `${String(a.en).trim()} ${String(b.en).trim()}` })
  }
  const awalanBelahan = 'Same action continues from a clearly different framing: '
  while (mentahBeats.length > 0 && mentahBeats.length < DRACIN_JUMLAH_FRAME) {
    let belahDi = 0
    let terpanjang = -1
    mentahBeats.forEach((b, i) => {
      if (durasiBeat(b) > terpanjang) { terpanjang = durasiBeat(b); belahDi = i }
    })
    const asal = mentahBeats[belahDi]
    const tengah = (Number(asal.start) || 0) + durasiBeat(asal) / 2
    const teksAsal = String(asal.en).trim().replace(new RegExp(`^${awalanBelahan}`), '')
    mentahBeats.splice(belahDi, 1,
      { ...asal, end: tengah, en: teksAsal },
      { ...asal, start: tengah, en: `${awalanBelahan}${teksAsal}` })
  }
  const bobot = mentahBeats.map(durasiBeat)
  const totalBobot = bobot.reduce((n, x) => n + x, 0) || 1
  // Minimal 1 detik per frame supaya hard cut terbaca; sisanya proporsional.
  const sisaDurasi = Math.max(0, durasi - mentahBeats.length)
  let kursorBeat = 0
  const beats = mentahBeats.map((b, i) => {
    const start = Math.round(kursorBeat * 100) / 100
    kursorBeat = i === mentahBeats.length - 1 ? durasi : kursorBeat + 1 + (sisaDurasi * bobot[i]) / totalBobot
    return { ...b, start, end: Math.round(kursorBeat * 100) / 100 }
  })

  // Anggaran suara total: narasi + dialog + jeda harus muat sebelum 14,5 dtk.
  // Narasi dipotong maks 8 kata dan dialog menyesuaikan, supaya jadwal
  // ulang tidak pernah meluber (fixture kegagalan live: narasi 17 kata +
  // dialog 25 kata mustahil muat dalam 15 detik).
  const kataNarasiAwal = Math.min(8, (Array.isArray(scene.narasi) ? scene.narasi : [])
    .reduce((n, x) => n + hitungKataDracin(x?.text || ''), 0))
  let sisaKataDialog = Math.max(8, Math.min(
    DRACIN_MAKS_KATA_DIALOG,
    Math.floor((11.8 - kataNarasiAwal / 2.5) * 2.5),
  ))
  const lines = (Array.isArray(scene.lines) ? scene.lines : [])
    .filter((l) => l && teksPunyaKataDracin(l.text))
    .sort((a, b) => Number(a.start) - Number(b.start))
    .slice(0, DRACIN_MAKS_BARIS_DIALOG)
    .map((l) => {
      const text = potongKataDracin(rapikanTandaBacaDracin(l.text), sisaKataDialog)
      sisaKataDialog -= hitungKataDracin(text)
      return { ...l, text }
    })
    .filter((l) => l.text)
  let sisaKataNarasi = 8
  const narasi = (Array.isArray(scene.narasi) ? scene.narasi : [])
    .filter((n) => n && teksPunyaKataDracin(n.text))
    .sort((a, b) => Number(a.start) - Number(b.start))
    .slice(0, 2)
    .map((n) => {
      const text = potongKataDracin(bersihkanNarasiMetaDracin(n.text), sisaKataNarasi)
      sisaKataNarasi -= hitungKataDracin(text)
      return { ...n, text }
    })
    .filter((n) => n.text)

  // Jadwal ulang narasi+dialog sebagai satu antrean suara berurutan.
  type Suara = { jenis: 'dialog' | 'narasi'; indeks: number; startAsli: number; kata: number }
  const antrean: Suara[] = [
    ...lines.map((l, indeks) => ({ jenis: 'dialog' as const, indeks, startAsli: Number(l.start) || 0, kata: hitungKataDracin(l.text) })),
    ...narasi.map((n, indeks) => ({ jenis: 'narasi' as const, indeks, startAsli: Number(n.start) || 0, kata: hitungKataDracin(n.text) })),
  ].sort((a, b) => a.startAsli - b.startAsli)
  const batasAkhir = durasi - 0.5
  // Jeda minimum 0,4 dtk untuk SEMUA pasangan suara, termasuk sesudah
  // narator (live Episode 1: jeda narator terlalu pendek ikut menggagalkan).
  const jedaSesudah = (_s: Suara, berikut?: Suara) => (berikut ? DRACIN_JEDA_MIN_ANTAR_BARIS : 0)
  // Audio mulai detik 0 tanpa intro hening: suara pertama (dialog atau
  // narasi, sesuai urutan aslinya) selalu dijadwalkan tepat di 0.
  let kursor = 0
  antrean.forEach((s, i) => {
    const butuh = s.kata / 2.5 + (s.jenis === 'dialog' ? 0.3 : 0.1)
    const sisaItem = antrean.length - i - 1
    const end = Math.min(batasAkhir - sisaItem * 0.6, kursor + Math.max(0.8, butuh))
    const start = Math.round(kursor * 100) / 100
    const selesai = Math.round(Math.max(start + 0.5, end) * 100) / 100
    if (s.jenis === 'dialog') lines[s.indeks] = { ...lines[s.indeks], start, end: selesai }
    else narasi[s.indeks] = { ...narasi[s.indeks], start, end: selesai }
    kursor = selesai + jedaSesudah(s, antrean[i + 1])
  })
  return { ...scene, beats, lines, narasi }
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
  // Pembicara/tokoh disebut yang SAH di cast episode tetapi belum masuk
  // cast scene rencana (bukti live "UJI Dracin Lock 27Des": Scene 2
  // baris 1 pembicara c3 ditolak 3x, seluruh prompt gagal + kuota AI
  // Studio terbakar tiap repair) ditambahkan otomatis ke cast scene —
  // sheet-nya ikut terkirim sebagai referensi. Hanya pembicara yang
  // benar-benar tidak dikenal yang tetap ditolak validasi.
  const idSah: Set<string> | null = tokoh?.length ? new Set(tokoh.map((t) => t.id)) : null
  const dikenal = (id: string) => (idSah ? idSah.has(id) : /^c\d+$/.test(id))
  const cast = [...rencanaScene.cast]
  const tambahCast = (id: string) => {
    if (id && dikenal(id) && !cast.includes(id)) cast.push(id)
  }
  lines.forEach((l) => tambahCast(l.who))
  const teksVisual: string = [mentah.shot_en, mentah.blocking_en, mentah.end_state_en]
    .concat(beats.map((b) => b.en)).join(' ')
  ;((teksVisual.match(/\{(c\d+)\}/g) || []) as string[]).forEach((x) => tambahCast(x.slice(1, -1)))
  const scene: DracinScene = {
    no: Number(mentah.no) || rencanaScene.no,
    locationId: rencanaScene.locationId,
    cast,
    beat: rencanaScene.beat,
    purpose: rencanaScene.purpose,
    emosi: String(mentah.emosi || rencanaScene.emosi || ''),
    aksi: String(mentah.aksi || rencanaScene.aksi || ''),
    turn: String(mentah.turn || rencanaScene.turn || ''),
    narasi: (Array.isArray(mentah.narasi) ? mentah.narasi : []).map((n: any) => ({ start: Number(n?.start) || 0, end: Number(n?.end) || 0, text: String(n?.text || '') })),
    masuk: rencanaScene.masuk,
    perkenalan: rencanaScene.perkenalan,
    petunjukRahasia: rencanaScene.petunjukRahasia,
    infoBaru: rencanaScene.infoBaru,
    pemicuVisual: String(mentah.pemicu_visual || rencanaScene.pemicuVisual || ''),
    perubahan: String(mentah.perubahan || rencanaScene.perubahan || ''),
    keluar: rencanaScene.keluar,
    shotEn: String(mentah.shot_en || 'Medium close-up at eye level, vertical composition, static camera, faces close to camera.'),
    blockingEn: String(mentah.blocking_en || cast.map((id, i) => `{${id}} stands ${i === 0 ? 'left of frame' : 'right of frame'} facing the other character, eyes on the speaker`).join('; ') + '.'),
    beats: beats.length ? beats : [
      { start: 0, end: 5, en: rencanaScene.aksi || rencanaScene.beat },
      { start: 5, end: 10, en: rencanaScene.turn || rencanaScene.beat },
      { start: 10, end: 15, en: 'Held close-up reaction, micro-cliffhanger pose, nobody moves.' },
    ],
    lines,
    endStateEn: String(mentah.end_state_en || rencanaScene.keluar || rencanaScene.beat),
  }
  return normalisasiSceneDracin(tokoh?.length ? bersihkanPlaceholderDracin(scene, tokoh) : scene)
}

// ============================================================================
// Builder prompt Gemini (dipakai callGeminiAPI di HealthAnimPage)
// ============================================================================

export interface DracinSeedIde {
  kataKunci?: string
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
const GAYA_TIKTOK_DRACIN = `GAYA DRAMA PENDEK VERTIKAL (WAJIB — alur drama Cina TikTok/Reels, versi Indonesia):
- Tokoh orang Indonesia, nama Indonesia, latar Indonesia (Jakarta/kota Indonesia: kantor, rumah mertua, kos, warung, rumah sakit, pengadilan, gala perusahaan). Dialog + narasi voice over Bahasa Indonesia.
- Mesin cerita: balas dendam + pembalikan status/kelas + identitas tersembunyi. Trope: istri dihina ternyata pewaris/CEO, suami miskin ternyata miliarder, menantu diremehkan ternyata pemilik perusahaan, pernikahan kontrak CEO dingin, mertua jahat, dokumen/warisan, tes DNA, rekaman bukti.
- Episode 6 scene x 15 detik, ritme hook→eskalasi→reveal→cliffhanger, satu turn tiap scene (~15 detik): S1 hook penghinaan/krisis 0-5 detik SEKALIGUS perkenalan jelas — penonton langsung paham siapa tokohnya, relasinya, di mana, dan apa taruhannya (lewat staging/properti/dialog/narasi, bukan ceramah), plus petunjuk rahasia tokoh utama yang HANYA penonton lihat/dengar (mis. pewaris kaya tersembunyi) sementara tokoh lain belum tahu; S2 tekanan naik dengan sebab-akibat jelas dari S1; S3 turn bukti; S4 power flip; S5 konfrontasi emosi puncak; S6 cliffhanger besar berhenti SEBELUM jawaban + narasi penutup DI DALAM cerita — narator/tokoh DILARANG menyebut Part 2, episode berikutnya, atau mengajak menyaksikan; lanjut part urusan UI. Opening tiba-tiba tanpa konteks = GAGAL, walau hook-nya keras.
- Tiap scene: satu turn, tujuan emosi jelas, AKSI FISIK terlihat (berdiri, menampar meja, menyobek kontrak, menunjukkan ponsel/dokumen, berlutut, pergi, menahan tangan), reaksi close-up, properti penanda status (kontrak, cincin, kartu, ponsel, mobil, seragam vs jas). Scene yang cuma orang ngomong = GAGAL.
- DIALOG ADALAH MESINNYA: 3-4 baris dialog pendek tajam per scene, saling memotong emosi (tuduhan, bantahan, reveal, ancaman/keputusan), satu baris satu emosi, kata-kata yang bisa dikutip penonton. NARASI hanya bingkai episode: 1 kalimat hook di scene 1 dan 1 kalimat cliffhanger di scene 6. Scene 2-5 TANPA narasi, kecuali lompatan waktu yang tidak bisa ditunjukkan visual. Narasi tidak boleh menjelaskan yang sudah terlihat.
- Sebab-akibat wajib, satu info baru per scene, rahasia tidak dibuka dua kali, tokoh hanya tahu yang sudah ia lihat/dengar.
- ALUR JELAS (pola dracin laku, WAJIB semua genre): tokoh TIDAK PERNAH tiba-tiba bicara. Setiap scene dibuka PEMICU VISUAL yang terlihat kamera (benda di tangan/meja, ponsel berdering, orang datang, dokumen dibuka, kejadian di depan mata, atau ingatan yang dibangun adegan sebelumnya) dan baris dialog pertama adalah REAKSI atas pemicu itu. Dialog pendek fungsional, giliran bicara jelas, di antara baris ada jeda reaksi wajah pendengar (menunduk, menyilangkan tangan, menahan napas, tertawa kecil) sebelum ia menjawab; arah pandang (eyeline) selalu ke lawan bicara/pemicu, bukan ke kamera. Scene berikutnya adalah AKIBAT langsung scene sebelumnya, dan tiap scene mengubah pengetahuan tokoh atau status hubungan — bukan sekadar ganti latar/kostum.
- RAHASIA BERLAPIS: satu rahasia identitas tokoh utama dibuka BERTAHAP lewat bukti visual, telepon, ingatan, dan sapaan orang yang mengenalnya; tokoh lain punya alasan masuk akal untuk belum tahu. Cliffhanger akhir episode adalah KESENJANGAN PENGETAHUAN (siapa yang sudah tahu rahasia ini dan siapa yang belum), bukan sekadar kejadian menggantung.
- VISUAL KELAS DRACIN, TETAP INDONESIA: vertikal 9:16, wajah + badan atas dominan dan terbaca di layar ponsel. Dunia tokoh dibuat naik kelas seperti dracin laku tetapi tetap Indonesia: mansion/rumah keluarga konglomerat Jakarta, ballroom hotel bintang lima, kantor CEO lantai atas, ruang rapat dewan, rumah sakit VIP, butik/gaun gala, mobil mewah sebagai penanda status. Kostum glamor dan kontras statusnya jelas (gaun/jas mahal vs seragam/pakaian sederhana) dan konsisten per tokoh. Cahaya sinematik terang bersih, kulit natural, latar sedikit blur (shallow depth of field), close-up reaksi 85mm, push-in pelan saat reveal. Hindari rasa sinetron datar: jangan set kafe/warung/kos generik kecuali cerita memang menuntutnya, jangan pencahayaan flat, jangan tokoh berdiri sejajar menghadap kamera seperti foto keluarga.
- Pola unggulan CEO nikah paksa: CEO dipaksa kakek/keluarga menikah, dikira menolak ternyata jatuh cinta pandangan pertama, istri yang diremehkan keluarga dibela dan dimanjakan di depan semua orang — tetap dengan pemicu visual, sebab-akibat, dan rahasia berlapis di atas; cerita orisinal, jangan menyalin tokoh/dialog drama mana pun.`

/**
 * Master prompt microdrama (pakem hasil uji generate): diterapkan ke
 * rencana + penulis scene, dan ditegakkan lagi di prompt video final.
 * Storyboard bersih 6 frame visual sangat berbeda tanpa teks/caption
 * di frame; dialog/narasi HANYA kata persis di field teks prompt.
 */
const MASTER_MICRODRAMA_DRACIN = `MASTER MICRODRAMA (WAJIB, tanpa kecuali):
- Tiap scene 15 detik = storyboard BERSIH tepat 6 frame visual yang SANGAT berbeda (ukuran shot, sudut kamera, fokus berubah tiap frame: wide semua cast → medium close-up pelaku/pembicara → close-up reaksi pendengar → insert tangan/properti kunci → over-the-shoulder dua tokoh sisi berlawanan → extreme close-up closing ditahan). Di dalam frame TIDAK ada teks/caption apa pun: jangan tulis dialog, narasi, subtitle, nomor frame, atau label di deskripsi visual frame.
- Antar-frame HARD CUT instan di batas detik cut list — BUKAN morph, dissolve, fade, atau one continuous shot. Push-in hanya pelan dan stabil, tanpa morph/warp wajah.
- Narasi voiceover MAKS 1 kalimat dan hanya di scene 1 (pembuka) atau scene 6 (closing), scene tengah dialog saja. Dialog 3-4 baris pendek padat per 15 detik; yang diucapkan HANYA kata persis di field lines/narasi, tanpa improvisasi/tambahan. Speaker lock: satu pembicara, mulut tokoh lain tertutup rapat. Narasi voiceover TIDAK di-lip-sync (semua mulut tertutup). Tidak bicara sambil menangis/tersedu (tenang dulu, baru bicara jernih). Tanpa suara luar layar. Dialog Bahasa Indonesia native, tanpa subtitle.
- Audio mulai detik 0 tanpa intro hening (suara pertama tepat di 0); musik ducking jauh di bawah suara.
- Properti realistis: papan toko/kaca blur tidak terbaca; cap/stempel hanya di kertas dokumen, tidak pernah di kulit/tangan; dokumen kosong/terlipat/tertutup tanpa tulisan terbaca.
- PEMICU SEBELUM DIALOG: frame 1 memperlihatkan pemicu visual scene (benda/kejadian/orang datang/ingatan dari adegan sebelumnya) dan baris pertama adalah reaksi atasnya — dilarang tokoh membuka mulut tanpa sebab yang terlihat. Antar-baris dialog ada jeda reaksi wajah pendengar; eyeline konsisten ke lawan bicara/pemicu.
- VISUAL BERSIH KELAS DRACIN: wajah + badan atas dominan (vertikal 9:16), set Indonesia kelas atas sesuai fungsi adegan, kostum glamor kontras status dan konsisten per tokoh, cahaya sinematik terang bersih, latar blur dangkal, close-up reaksi 85mm, push-in pelan saat reveal, kamera stabil di dalam frame.
- Closing scene 6: ekspresi tokoh penentu keputusan TEGAS, dagu tegak, mata kering tanpa air mata, ditahan sampai frame terakhir.`

export function promptIdeCeritaDracin(seed?: DracinSeedIde): string {
  const kunci = seed?.kataKunci?.trim() || seed?.konsep?.trim() || seed?.judul?.trim() || ''
  const seedTeks = kunci
    ? `\nKATA KUNCI / CONTOH DARI PENONTON: "${kunci}". Semua 10 judul WAJIB lahir dari kata kunci itu: pertahankan trope intinya, bedakan sudut penghinaan, rahasia, dan janji balas dendamnya.\n`
    : '\nTidak ada kata kunci: pilih 10 trope dracin paling laku yang berbeda-beda.\n'
  return `Kamu penulis judul drama pendek vertikal Indonesia ala drama Cina TikTok/Reels, difilmkan dengan AI video.
Tulis 10 PILIHAN JUDUL TERATAS yang berbeda.${seedTeks}
${GAYA_TIKTOK_DRACIN}
Setiap judul: pendek, janji balas dendam/identitas tersembunyi, gaya "Istri yang Kuhina Ternyata Pewaris" / "Suami Miskinku Ternyata CEO" / "Menantu Diremehkan, Ternyata Pemilik Perusahaan". Tokoh & latar Indonesia, 2-3 tokoh, 1-3 lokasi Indonesia, bukti visual rahasia (dokumen, rekaman, cincin, kartu).
Field tiap judul:
- title: judul Bahasa Indonesia catchy maksimal 8 kata
- trope: trope khasnya, beberapa kata (mis. "istri dihina, pewaris tersembunyi")
- hook: 1 kalimat hook scene 1 (penghinaan/krisis 3 detik pertama)
- janji_emosi: 1 kalimat janji emosi penonton (malu, marah, puas balas dendam)
- genre: genre Bahasa Indonesia beberapa kata
- setting_en: latar Indonesia dalam Bahasa Inggris 4-10 kata (mis. "modern Jakarta corporate office, present day")
- synopsis: tepat 2 kalimat Bahasa Indonesia: hook + konflik/janji twist, tanpa bocorkan akhir
Balas hanya JSON: {"stories":[{"title":"","trope":"","hook":"","janji_emosi":"","genre":"","setting_en":"","synopsis":""}]} berisi tepat 10 item, semua judul unik.`
}

/**
 * Satu judul otomatis dari Gemini untuk form "cerita saya": judul Cina +
 * terjemahan Indonesia yang menarik, plus genre/setting/sinopsis singkat
 * supaya form langsung bisa dipakai (tetap bisa diedit pengguna). Bila
 * pengguna sudah mengetik konsep/latar/judul awal, itu menjadi benihnya.
 */
export function promptJudulOtomatisDracin(seed?: DracinSeedIde): string {
  const kunci = seed?.kataKunci?.trim() || seed?.konsep?.trim() || seed?.judul?.trim() || ''
  return `Kamu penulis judul drama pendek vertikal Indonesia ala drama Cina TikTok/Reels.
Buat SATU judul dari kata kunci/contoh penonton: "${kunci || '(bebas, trope paling laku)'}". Judul lahir dari kata kunci itu, jangan ganti tema.
${GAYA_TIKTOK_DRACIN}
Field: title (judul Indonesia maksimal 8 kata, janji balas dendam/identitas), trope, hook (1 kalimat), janji_emosi (1 kalimat), genre, setting_en (latar Indonesia, Inggris, 4-10 kata), synopsis (2 kalimat Bahasa Indonesia).
Balas hanya JSON: {"title":"","trope":"","hook":"","janji_emosi":"","genre":"","setting_en":"","synopsis":""}`
}

export function promptTokohDracin(cerita: DracinCerita): string {
  return `Kamu casting director drama pendek vertikal Indonesia ala drama Cina TikTok/Reels.
CERITA: ${cerita.judul}. Trope: ${cerita.trope || cerita.genre}. Setting: ${cerita.settingEn || 'modern Indonesia'}. ${cerita.sinopsis}
Buat 2 atau 3 tokoh utama Indonesia (maks 3, generator video hanya menerima 3 referensi): pihak yang dihina/diremehkan, pihak yang menghina, dan bila perlu saksi/pembawa bukti.
Aturan:
- Nama Indonesia natural (mis. Sari, Rizky, Bu Ratna, Pak Haji Darmawan, Nadia, Bima), penampilan Indonesia beragam (kulit sawo matang/cokelat, rambut hitam, hijab bila cocok peran), latar & outfit Indonesia modern (kantor Jakarta, rumah mertua, seragam OB vs jas CEO sebagai penanda status).
- Mudah dibedakan: rambut, umur, warna outfit utama jelas berbeda.
- peran berisi hubungan + keinginan + rahasia yang disembunyikan (mesin konflik), bukan label pekerjaan saja.
Field: nama, peran, umur, sifat (3-4), penampilan_en (Inggris 35-55 kata detail visual), outfit_en (Inggris 25-45 kata).
Balas hanya JSON: {"characters":[{"nama":"","peran":"","umur":0,"sifat":[],"penampilan_en":"","outfit_en":""}]}`
}

export function promptRencanaDracin(
  cerita: DracinCerita,
  tokoh: DracinTokoh[],
  lanjutan?: {
    episodeSebelumnya: number
    akhirSebelumnya: string
    /** Ringkasan beat + dialog episode sebelumnya (bukan cuma frame akhir). */
    ringkasanSebelumnya?: string
    /** Lokasi episode sebelumnya — dikunci, pakai id persis. */
    lokasiSebelumnya?: DracinLokasi[]
    /** Bible episode sebelumnya supaya rahasia/payoff tidak di-reset. */
    bibleSebelumnya?: string
  },
  catatan?: string,
): string {
  const daftarTokoh = tokoh
    .map((t) => `${t.id}: ${t.nama}, ${t.umur} tahun, ${t.peran}. ${t.sifat.join(', ')}.`)
    .join('\n')
  const lokasiKunci = lanjutan?.lokasiSebelumnya?.length
    ? `
LOKASI TERKUNCI dari episode sebelumnya — pakai id ini persis, JANGAN buat lokasi baru, dan kembalikan daftar locations yang sama persis:
${lanjutan.lokasiSebelumnya.map((l) => `${l.id}: ${l.nama}. ${l.descriptionEn}`).join('\n')}
`
    : ''
  const konteksLanjut = lanjutan
    ? `
INI EPISODE LANJUTAN (Episode ${lanjutan.episodeSebelumnya + 1}). Judul, tokoh, dan lokasi DIKUNCI — jangan ubah tokoh, jangan tambah tokoh baru, jangan ubah lokasi.
${lanjutan.bibleSebelumnya ? `BIBLE EPISODE SEBELUMNYA (kebenaran dan janji ini tetap berlaku, jangan di-reset atau dibuka ulang seolah belum terjadi):
${lanjutan.bibleSebelumnya}
` : ''}${lanjutan.ringkasanSebelumnya ? `YANG SUDAH TERJADI (beat + dialog episode sebelumnya — penonton sudah melihat ini, jangan diulang sebagai info baru):
${lanjutan.ringkasanSebelumnya}
` : ''}Cerita lanjut dari frame akhir episode sebelumnya: ${lanjutan.akhirSebelumnya}
Scene 1 episode ini WAJIB menjawab/membayar cliffhanger akhir episode sebelumnya di 3 detik pertama, baru membuka pertanyaan baru. Bible baru episode ini adalah kelanjutan bible lama: pertanyaan_inti boleh naik tingkat, tetapi kebenaran_tersembunyi tidak boleh bertentangan dengan yang sudah terbuka.
`
    : ''
  return `Kamu head writer drama pendek vertikal Indonesia ala drama Cina TikTok/Reels.
CERITA: ${cerita.judul}. Trope: ${cerita.trope || cerita.genre}. Hook janji: ${cerita.hook || '-'} Setting: ${cerita.settingEn || cerita.genre}. ${cerita.sinopsis}
TOKOH:
${daftarTokoh}
${konteksLanjut}${lokasiKunci}
${GAYA_TIKTOK_DRACIN}
TUGAS: rencanakan cerita LENGKAP sebagai TEPAT ${DRACIN_JUMLAH_SCENE} scene. Tiap scene adalah storyboard bersih ${DRACIN_JUMLAH_FRAME} frame hard-cut selama ${DRACIN_DURASI_SCENE} detik. Kunci dulu BIBLE CERITA-nya, baru pecah jadi scene — semua scene harus tunduk pada bible yang sama.
${MASTER_MICRODRAMA_DRACIN}

BIBLE CERITA (wajib diisi sebelum scene, saling konsisten):
- "premis_trope": trope + premis satu kalimat.
- "luka_tokoh": luka lama tokoh utama yang membuat penghinaan scene 1 terasa personal.
- "rahasia": identitas/kebenaran tersembunyi + siapa tahu / belum tahu. Penonton diberi petunjuknya sejak scene 1; tokoh yang menghina belum tahu.
- "lapisan_rahasia": jadwal membuka rahasia berlapis per scene — lapisan apa terbuka di scene berapa, lewat bukti visual/telepon/ingatan/sapaan apa, dan alasan masuk akal tokoh lain belum tahu sampai saat itu. Lapisan terakhir TIDAK dibuka episode ini; cliffhanger_akhir adalah kesenjangan pengetahuan itu (siapa sudah tahu, siapa belum), bukan sekadar kejadian menggantung.
- "musuh_dekat": musuh/orang terdekat yang menekan tokoh utama dari dalam lingkaran (keluarga/pasangan/atasan).
- "acara_tenggat": acara tenggat yang memaksa keputusan (rapat dewan, pernikahan, sidang, gala) + kapan.
- "janji_cerita": janji cerita ke penonton yang dibayar bertahap (bukan sekali di akhir).
- "penghinaan": siapa menghina siapa, di depan siapa, kata/aksi paling menyakitkan di scene 1.
- "taruhan": yang dipertaruhkan (uang/status/cinta/keluarga) dan harga kegagalan.
- "cliffhanger_akhir": pertanyaan besar scene 6 yang berhenti sebelum jawaban, pintu Part 2.
- "pertanyaan_inti": satu pertanyaan yang membuat penonton bertahan sampai scene 6.
- "kebenaran_tersembunyi": kebenaran sebenarnya DAN siapa yang sudah tahu / siapa yang belum tahu. Twist hanya boleh membuka kebenaran ini, bukan mengarang kebenaran lain di tengah jalan.
- "janji_hook": janji yang dibuat hook scene 1 kepada penonton.
- "setup_payoff": satu benda/fakta visual yang ditanam di scene 1–2 dan dibayar (berubah makna / jadi bukti) di scene 5–6.
- "payoff": akibat keputusan tokoh utama yang TERLIHAT di akhir — hubungan berubah, status terbuka, pilihan diambil — bukan sekadar menangis atau pergi tanpa akibat.

BUSUR ${DRACIN_JUMLAH_SCENE} SCENE (purpose wajib persis urutan ini):
Scene 1 = hook penghinaan: 0-5 detik penghinaan/krisis sudah terjadi, SEKALIGUS perkenalan jelas siapa/relasi/lokasi/taruhan + "perkenalan" dan "petunjuk_rahasia" wajib diisi: petunjuk rahasia hanya penonton yang lihat/dengar, tokoh lain belum tahu. Tanam bukti setup. Dilarang opening tiba-tiba tanpa konteks.
Scene 2 = tekanan naik: harga naik karena akibat langsung scene 1 (sebab-akibat eksplisit), tokoh terpojok, keputusan berisiko.
Scene 3 = turn bukti: bukti/info baru membalik makna; tokoh tahu sebagian rahasia.
Scene 4 = power flip: pembalikan kecil, yang menghina mulai goyah, status bergeser terlihat.
Scene 5 = konfrontasi puncak: emosi tertinggi, dokumen/rekaman/identitas nyaris terbongkar penuh.
Scene 6 = cliffhanger part 2: janji hook terbayar sebagian, lalu cliffhanger_akhir berhenti SEBELUM reaksi/jawaban + narasi penutup cliffhanger di dalam cerita (tanpa menyebut Part 2/episode berikutnya). Frame closing scene 6 WAJIB ekspresi tegas tokoh penentu keputusan: dagu tegak, mata kering tanpa air mata.
Tiap scene wajib "emosi" (tujuan emosi), "aksi" (aksi fisik terlihat, bukan cuma ngomong), "turn" (satu pembalikan scene itu), "pemicu_visual" (benda/kejadian/orang datang/ingatan yang TERLIHAT kamera dan menyebabkan dialog scene ini — baris pertama adalah reaksi atas pemicu ini, dilarang tokoh tiba-tiba bicara tanpa sebab terlihat), dan "perubahan" (pengetahuan tokoh atau status hubungan yang berubah karena scene ini).

ATURAN RANTAI CERITA:
- Dialog + narasi voice over WAJIB Bahasa Indonesia sehari-hari tajam. Tokoh/latar Indonesia.
- "scenes" berisi tepat ${DRACIN_JUMLAH_SCENE} item, bernomor 1 sampai ${DRACIN_JUMLAH_SCENE}, purpose persis: ${DRACIN_PURPOSE_SCENE.join(' → ')}. Tulis "masuk" scene berikutnya dengan mengulang kata kunci "keluar" scene sebelumnya supaya rantai sebab-akibatnya eksplisit dan terukur.
- Tiap scene wajib punya "masuk" (keadaan cerita + pertanyaan yang dibawa dari scene sebelumnya), "info_baru" (SATU-SATUNYA info baru yang boleh terbuka di scene ini), dan "keluar" (keputusan/akibat yang menjadi pintu masuk scene berikutnya). "masuk" scene berikutnya harus melanjutkan "keluar" scene sebelumnya — tulis rantai itu secara eksplisit, jangan melompat.
- Pertanyaan di akhir satu scene dijawab atau dibayar sebagian di awal scene berikutnya sebelum pertanyaan baru dibuka. Info yang sudah terbuka tidak boleh dibuka lagi seolah baru. Tokoh hanya boleh bertindak berdasarkan yang sudah ia dengar/lihat.
- Satu scene adalah satu momen sederhana yang bisa dimainkan dalam ${DRACIN_DURASI_SCENE} detik sebagai ${DRACIN_JUMLAH_FRAME} frame visual sangat berbeda: satu lokasi, satu beat aksi utama yang bisa dipecah jadi 6 frame (wide, close-up pelaku, reaksi pendengar, insert properti, dua tokoh sisi berlawanan, extreme close-up closing), narasi hanya scene 1 dan 6 (maks 1 kalimat), 3 atau 4 baris dialog pendek padat persis dari minimal 2 pembicara, suara pertama di detik 0. Tanpa lompatan waktu di dalam scene, tanpa kerumunan. Hanya anggota cast yang tampil di layar, dan cast tiap scene minimal 2 tokoh.
- Tiap "beat" WAJIB mengandung hook 3 detik pertama scene itu DAN micro-cliffhanger di akhir scene-nya yang lahir dari akibat scene itu — penonton TikTok harus paham situasinya dalam 3 detik dan penasaran di detik terakhir.
- Lokasi sesedikit mungkin: 1 sampai 2 (maksimal 3). Pindah lokasi hanya bila "masuk" scene itu menjelaskan perpindahan tempat/waktunya; tokoh tidak boleh tiba-tiba berada di tempat lain tanpa sebab. Deskripsikan tiap lokasi SEKALI di sini; dipakai ulang tanpa berubah oleh setiap scene di lokasi itu. Lokasi yang sama di waktu berbeda harus jadi entri lokasi sendiri.
- location description_en: Bahasa Inggris, 50 sampai 80 kata, set fisik yang tetap: tata letak, arsitektur, bahan, warna, furnitur dan properti dengan posisi tetapnya, posisi jendela dan pintu, sumber dan kualitas cahaya, waktu, cuaca. Tanpa orang. Papan toko/kaca hanya blur tidak terbaca; tanpa gulungan, poster, buku, spanduk, atau layar bertulisan terbaca; dokumen kosong/terlipat, cap/stempel hanya di kertas.
- Usahakan setiap anggota cast dipakai minimal di satu scene.
- "beat": apa yang terjadi dalam 1 atau 2 kalimat Bahasa Indonesia, memakai nama tokoh, dibuka hook dan ditutup micro-cliffhanger scene itu. Nama lokasi: nama singkat Bahasa Indonesia.

${catatan ? `\nUPAYA SEBELUMNYA PUNYA MASALAH INI. PERBAIKI SEMUANYA:\n${catatan}\n` : ''}
Balas hanya JSON:
{"logline":"satu kalimat Bahasa Indonesia","premis_trope":"","luka_tokoh":"","rahasia":"","lapisan_rahasia":"","musuh_dekat":"","acara_tenggat":"","janji_cerita":"","penghinaan":"","taruhan":"","cliffhanger_akhir":"","pertanyaan_inti":"","kebenaran_tersembunyi":"","janji_hook":"","setup_payoff":"","payoff":"","locations":[{"id":"L1","name":"","description_en":""}],"scenes":[{"no":1,"location_id":"L1","cast":["c1","c2"],"beat":"","purpose":"hook penghinaan","emosi":"","aksi":"","turn":"","masuk":"","perkenalan":"siapa/relasi/lokasi/taruhan scene 1","petunjuk_rahasia":"petunjuk hanya untuk penonton","info_baru":"","pemicu_visual":"","perubahan":"","keluar":""}]}`
}

export function promptSceneDracin(
  cerita: DracinCerita,
  tokoh: DracinTokoh[],
  rencana: DracinRencana,
  nomorScene: number[],
  akhirSebelumnya: string,
  catatan?: string,
  /** Beat + dialog scene yang sudah ditulis (batch sebelumnya / episode lalu). */
  konteksSebelumnya?: string,
): string {
  const total = DRACIN_JUMLAH_SCENE
  const durasi = DRACIN_DURASI_SCENE
  const rencanaTeks = rencana.scenes
    .map((s) => `${s.no} | ${s.locationId} | ${s.cast.join(',')} | purpose: ${s.purpose} | emosi: ${s.emosi || '-'} | aksi: ${s.aksi || '-'} | turn: ${s.turn || '-'} | masuk: ${s.masuk || '-'}${s.perkenalan ? ` | perkenalan: ${s.perkenalan}` : ''}${s.petunjukRahasia ? ` | petunjuk_rahasia_penonton: ${s.petunjukRahasia}` : ''} | info_baru: ${s.infoBaru || '-'} | pemicu_visual: ${s.pemicuVisual || '-'} | perubahan: ${s.perubahan || '-'} | keluar: ${s.keluar || '-'} | beat: ${s.beat}`)
    .join('\n')
  const lokasiTeks = rencana.locations.map((l) => `${l.id}: ${l.nama}. ${l.descriptionEn}`).join('\n')
  const tokohTeks = tokoh
    .map((t) => `${t.id}: ${t.nama}, ${t.umur} tahun, ${t.peran}`)
    .join('\n')
  const kontinuitas = akhirSebelumnya
    ? `Scene ${nomorScene[0]} dimulai tepat setelah frame akhir scene sebelumnya: ${akhirSebelumnya}`
    : 'Tidak ada. Scene 1 membuka cerita.'
  const bible = [
    rencana.lukaTokoh ? `- Luka tokoh utama: ${rencana.lukaTokoh}` : '',
    rencana.rahasia ? `- Rahasia (penonton diberi petunjuk sejak scene 1, tokoh penghina belum tahu): ${rencana.rahasia}` : '',
    rencana.lapisanRahasia ? `- Lapisan rahasia (jadwal buka bertahap, jangan membuka lapisan di luar jadwal scene ini): ${rencana.lapisanRahasia}` : '',
    rencana.musuhDekat ? `- Musuh dekat: ${rencana.musuhDekat}` : '',
    rencana.acaraTenggat ? `- Acara tenggat: ${rencana.acaraTenggat}` : '',
    rencana.janjiCerita ? `- Janji cerita: ${rencana.janjiCerita}` : '',
    rencana.taruhan ? `- Taruhan: ${rencana.taruhan}` : '',
    rencana.pertanyaanInti ? `- Pertanyaan inti: ${rencana.pertanyaanInti}` : '',
    rencana.kebenaranTersembunyi ? `- Kebenaran tersembunyi (siapa tahu apa): ${rencana.kebenaranTersembunyi}` : '',
    rencana.janjiHook ? `- Janji hook scene 1: ${rencana.janjiHook}` : '',
    rencana.setupPayoff ? `- Setup → payoff: ${rencana.setupPayoff}` : '',
    rencana.payoff ? `- Payoff akhir: ${rencana.payoff}` : '',
  ].filter(Boolean).join('\n')
  return `Kamu menulis prompt produksi drama pendek Indonesia ala dracin TikTok/Reels hasil AI (Omni Flash 1.2). Setiap scene adalah storyboard bersih ${DRACIN_JUMLAH_FRAME} frame hard-cut TEPAT ${durasi} detik. Tulis scene ${nomorScene.join(', ')} dari ${total} sekarang.
${MASTER_MICRODRAMA_DRACIN}

CERITA: ${cerita.judul}. Setting: ${cerita.settingEn || cerita.genre}. Sinopsis: ${cerita.sinopsis || ''} Logline: ${rencana.logline || ''}
${bible ? `BIBLE CERITA (dikunci — jangan bertentangan, jangan membuka kebenaran di luar jadwal info_baru tiap scene):
${bible}
` : ''}FORMAT VIDEO: rasio video mengikuti pilihan user (9:16 vertikal atau 16:9 landscape).
BAHASA: dialog + narasi voice over Bahasa Indonesia saja.
${GAYA_TIKTOK_DRACIN}

TOKOH. Di setiap field teks Inggris, sebut tokoh HANYA dengan placeholder dalam kurung kurawal, contoh {c1}; sistem menggantinya dengan nama tokoh. Jangan tulis nama langsung.
${tokohTeks}

LOKASI (sistem menyisipkan deskripsi tetap ini ke prompt; jangan deskripsikan ulang tempatnya):
${lokasiTeks}

RENCANA CERITA YANG DISETUJUI (ikuti persis; nomor scene | lokasi | cast | purpose | masuk | info_baru | keluar | beat):
${rencanaTeks}

KONTINUITAS:
${kontinuitas}
${konteksSebelumnya ? `
YANG SUDAH TERJADI DI SCENE SEBELUMNYA (beat + dialog yang sudah ditulis — penonton sudah mendengar ini):
${konteksSebelumnya}
Jangan mengulang reveal/dialog itu sebagai info baru, jangan membuat tokoh lupa atau baru tahu hal yang sudah ia dengar, dan jawab pertanyaan yang menggantung dari scene terakhir di atas pada awal scene pertamamu.
` : ''}
Untuk tiap scene yang ditulis, kembalikan objek dengan field ini:
- "no": nomor scene
- "shot_en": satu kalimat framing Frame 1 (wide, semua cast terlihat, wajah terbaca, komposisi vertikal) + sudut kamera; frame berikutnya hard-cut ke framing yang sangat berbeda sesuai beats. Push-in bila ada hanya pelan tanpa morph/warp wajah
- "blocking_en": 1 atau 2 kalimat: posisi tiap tokoh di layar (kiri layar, kanan layar, depan, belakang), arah hadap, dan arah pandang. Sebut siapa bicara ke siapa dan pastikan arah pandang setiap pendengar mengarah ke pembicara.
- "pemicu_visual" dan "perubahan": salin dari rencana scene ini (boleh diperjelas visualnya, jangan diganti). Frame 1 WAJIB memperlihatkan pemicu_visual itu dan baris dialog pertama adalah reaksi langsung atasnya.
- "beats": TEPAT ${DRACIN_JUMLAH_FRAME} item {"start":0,"end":2.5,"en":"..."} = 6 frame storyboard BERSIH yang nyambung dari 0 sampai tepat ${durasi} dengan hard cut di tiap batas. Tiap "en" HANYA visual terlihat (present tense sederhana, framing frame itu disebut eksplisit) — TANPA teks/caption/dialog/narasi di dalam frame. Frame 1 wide semua cast + pemicu_visual terlihat jelas + HOOK sekaligus jawaban/reaksi atas akhir scene sebelumnya; Frame 2 medium close-up pelaku/pembicara; Frame 3 close-up reaksi pendengar sudut berbeda; Frame 4 insert tangan/properti kunci; Frame 5 over-the-shoulder dua tokoh sisi berlawanan; Frame 6 extreme close-up closing pose micro-cliffhanger ditahan (scene 6: ekspresi tegas, dagu tegak, mata kering tanpa air mata).
- "lines": 3 sampai ${DRACIN_MAKS_BARIS_DIALOG} item dari minimal 2 pembicara berbeda {"who":"c1","start":1.0,"end":3.4,"text":"baris dialog Bahasa Indonesia sehari-hari yang pendek dan tajam, satu baris satu emosi, KALIMAT UTUH berakhir . ! atau ? — dilarang dialog terpotong/menggantung seperti \"Kalian yakin\" tanpa kelanjutan, dan dilarang tanda baca ganda seperti !.","delivery_en":"nada bicara, contoh quiet and trembling"}. MAKS ${DRACIN_MAKS_BARIS_DIALOG} baris per 15 detik dan HANYA kata persis di "text" yang boleh diucapkan (tanpa improvisasi). Susun sebagai percakapan: baris pertama reaksi/jawaban atas scene sebelumnya, baris berikutnya info_baru atau keputusan scene ini, baris terakhir (bila ada) pertanyaan/reveal yang menggantung. Speaker lock satu pembicara, mulut lain tertutup; tidak bicara sambil menangis/tersedu; tanpa suara luar layar; Bahasa Indonesia native tanpa subtitle.
- "emosi": tujuan emosi scene (dari rencana)
- "aksi": aksi fisik utama terlihat (dari rencana, diperjelas)
- "turn": pembalikan scene ini (dari rencana)
- "narasi": scene 1 dan 6 tepat 1 item, scene 2-5 array kosong [] kecuali lompatan waktu yang tidak bisa divisualkan {"start":0,"end":2.5,"text":"narasi voice over Bahasa Indonesia, hanya kata persis ini yang dinarasikan"} — scene 1 narasi hook pembuka, scene 6 narasi penutup cliffhanger DI DALAM cerita (pertanyaan/ancaman yang belum terjawab, DILARANG menyebut Part 2/episode berikutnya/saksikan). Narator BOLEH menyebut nama tokoh (mis. "Bu Ratna tersenyum dingin."). Maks total 8 kata, TIDAK tumpang tindih dialog, mulut semua tokoh tertutup dan TIDAK ada yang lip-sync saat narasi voiceover.
- "end_state_en": frame akhir yang tepat: siapa di mana, memegang benda apa, postur dan ekspresi micro-cliffhanger yang ditahan (scene berikutnya mulai dari sini)

ATURAN:
1. Tepat ${durasi} detik, tidak ada sisa, tepat ${DRACIN_JUMLAH_FRAME} frame storyboard bersih visual sangat berbeda dengan hard cut antar-frame (bukan morph/dissolve/one continuous shot). Frame 1 mulai di 0 dengan aksi + audio sudah berjalan (tanpa fade-in, tanpa intro hening, tanpa setup kosong) — 3 detik pertama adalah hook yang membuat penonton berhenti scroll. Frame 6 berakhir di ${durasi} pada pose micro-cliffhanger yang ditahan, tanpa fade-out, tanpa waktu kosong, tanpa aksi berulang atau looping.
2. Budget bicara: total waktu bicara maksimal ${DRACIN_MAKS_DETIK_BICARA} detik. Maksimal 2,5 kata per detik, sekitar ${DRACIN_MAKS_KATA_DIALOG} kata total. Jendela tiap baris harus cukup untuk panjangnya dibagi kecepatan itu ditambah 0,3 dtk. Baris tidak tumpang tindih dan berjarak minimal ${DRACIN_JEDA_MIN_ANTAR_BARIS} dtk. Tiap baris berakhir paling lambat ${durasi - 0.5} dtk.
   TEMPLATE WAKTU AMAN (ikuti pola angka ini persis, sesuaikan isi saja): beats 6 frame 0-2,5, 2,5-5, 5-7,5, 7,5-10, 10-12,5, 12,5-15 (hard cut di 2,5/5/7,5/10/12,5); suara pertama WAJIB mulai tepat di 0 — scene 1 narasi pembuka 0-2,0 (maks 5 kata) lalu dialog 2,4-5,0, 5,4-8,0, 8,4-11,0, 11,4-14,0 (maks 6 kata/baris); scene tengah tanpa narasi dialog 0-2,8, 3,2-6,0, 6,4-9,2, 9,6-12,8 lalu reaksi ditahan; scene 6 dialog 0-2,8, 3,2-6,0, 6,4-9,2 lalu narasi closing 9,6-11,6 dan pose cliffhanger ditahan tanpa suara baru sampai 15. Musik ducking jauh di bawah suara. Jangan mengarang timestamp lain.
3. Speaker lock: satu pembicara dalam satu waktu, hanya bibirnya yang bergerak; pendengar mulutnya tertutup rapat dan bereaksi hanya dengan mata, kepala, atau tangan. Tanpa suara luar layar. Tidak ada yang bicara sambil menangis/tersedu.
4. Hanya cast scene itu yang tampil: tidak ada orang lain, tanpa orang latar. Semua anggota cast terlihat bersama di Frame 1; frame berikutnya boleh mengisolasi pembicara/pendengar/properti.
5. KONTINUITAS WAJIB: wajah, rambut, dan BUSANA tiap tokoh sama persis di semua scene mengikuti character sheet — dilarang mengganti busana/rambut/wajah antar scene kecuali rencana cerita memang merencanakan ganti busana dan beat menyebutkannya. Lokasi terkunci sesuai rencana; dilarang pindah tempat/ruangan/latar tanpa alasan cerita di beat. Dilarang teks overlay, timecode, label nama, watermark di frame.
6. Untuk scene di lokasi yang sama, tiap tokoh tetap di sisi layar yang sama seperti scene sebelumnya di lokasi itu, kecuali aksinya memindahkan mereka (maka deskripsikan perpindahannya). Benda yang dipegang tokoh di akhir scene sebelumnya tetap di tangannya di awal scene ini, kecuali beats menunjukkan ia meletakkannya.
7. HARD CUT antar-frame sesuai cut list per detik; dilarang morph, dissolve, fade, dan one continuous shot. Di dalam frame kamera stabil; push-in hanya pelan tanpa morph/warp wajah.
8. Deskripsikan hanya yang terlihat kamera, kata kerja konkret, AKSI FISIK wajib terlihat tiap frame (bukan cuma berdiri ngomong): menampar meja, menyobek, menunjukkan ponsel/dokumen, berlutut, pergi, menahan tangan, reaksi close-up. Tanpa tulisan/teks/caption di frame; papan toko/kaca blur tidak terbaca, cap/stempel hanya di kertas bukan kulit/tangan, dokumen kosong/terlipat.
9. Dialog percakapan LANGSUNG pendek tajam antar tokoh. Narasi voice over TERPISAH di field narasi (narator, bukan tokoh): gaya dracin, mis. "Tiga tahun ia dihina di rumah itu. Malam ini, semua berubah." Narasi tidak menggantikan aksi/dialog, hanya hook/jembatan/cliffhanger.
10. SCENE 1 KHUSUS: hook penghinaan 0-5 detik berjalan bersamaan dengan perkenalan jelas — dialog/narasi/beat pertama wajib membuat penonton paham siapa tokohnya, relasinya, di mana, dan apa taruhannya, plus petunjuk rahasia dari rencana (perkenalan + petunjuk_rahasia) yang hanya penonton tangkap; tokoh lain tidak boleh bereaksi seolah tahu rahasia itu. Dilarang membuka dengan pertengkaran tiba-tiba tanpa konteks.
11. DIALOG BERSABAB: tidak ada tokoh yang tiba-tiba bicara. Baris pertama bereaksi atas pemicu_visual yang terlihat di frame 1; antar-baris ada jeda reaksi wajah pendengar sebelum ia menjawab (frame reaksi dipakai untuk itu); eyeline selalu ke lawan bicara/pemicu. Di akhir scene, perubahan dari rencana harus sudah terjadi dan terlihat.
12. Setiap scene mengikuti frame akhir sebelumnya, memenuhi masuk → info_baru → keluar di rencana, dan menjaga alur cerita. Hanya info_baru scene itu yang boleh terbuka; kebenaran besar jangan dibuka lebih awal dari jadwalnya dan jangan dibuka dua kali. Scene ${total} harus menunjukkan payoff penyelesaian dengan jelas PLUS micro-cliffhanger terakhir yang lahir dari payoff itu sebagai tombol lanjut episode berikutnya.${catatan ? `

UPAYA SEBELUMNYA PUNYA MASALAH INI. PERBAIKI SEMUANYA:
${catatan}` : ''}

Balas hanya JSON: {"scenes":[...]}`
}

export function promptSheetKarakterDracin(tokoh: DracinTokoh, cerita: DracinCerita, adaReferensiWajah = false): string {
  return [
    ...(adaReferensiWajah ? [`IDENTITY LOCK — FACE REFERENCE ATTACHED: the attached photo is the exact face of this character, created/chosen by the member. Keep the SAME face, facial structure, eyes, nose, lips, skin tone and hairstyle from the reference photo in every view of the sheet. Do not beautify into a different person, do not swap identity, do not invent a new face. Only change pose, view angle, expression and outfit as instructed below.`] : []),
    `Character design reference sheet of ONE character, landscape 16:9 canvas, plain light grey seamless studio background, soft even studio lighting, photorealistic live-action cinematic drama style, sharp detail, natural skin texture.`,
    `CHARACTER: ${tokoh.nama}, a ${tokoh.umur}-year-old Indonesian person. Story setting: ${cerita.settingEn || 'modern Indonesia'}.`,
    `APPEARANCE: ${tokoh.penampilanEn}`,
    `OUTFIT: ${tokoh.outfitEn}`,
    `LAYOUT: on the left and in the center, three full-body views of the same character standing relaxed: front view, side view and back view, evenly spaced, same height and scale, the whole figure from head to shoes visible. On the right, one large head-and-shoulders portrait (front view) and below it three small face close-ups with different expressions (neutral, gentle smile, stern).`,
    `CONSISTENCY: exactly the same face, hairstyle, body proportions and outfit in every view. The character is Indonesian.`,
    `NEGATIVE PROMPT: text, letters, numbers, labels, captions, watermark, logo, signature, border, frame, extra people, second character, extra fingers, deformed hands, extra limbs, different face between views, non-Indonesian features, clothing that does not fit the era, cartoon, anime, illustration, 3D render, blur, low quality.`,
  ].join('\n\n')
}

/**
 * Pesan error generate character sheet untuk member. Error jaringan mentah
 * browser ("Failed to fetch" / "Load failed" / abort / timeout) dan 502/503
 * saat server restart TIDAK boleh tampil apa adanya. Retry otomatis setelah
 * charge tidak aman (charge tanpa batch_id idempoten bisa dobel potong),
 * jadi pesan mengarahkan member menekan "Coba lagi" manual setelah refund.
 */
export function pesanErrorSheetDracin(
  err: unknown,
  opts: { tiketTerpotong: boolean; refundBerhasil: boolean | null },
): string {
  const name = (err as { name?: string } | null)?.name || ''
  const msg = err instanceof Error ? err.message : String((err as { message?: string } | null)?.message || err || '')
  // Timeout upstream (524 Cloudflare ~100 dtk / abort klien) BEDA dari
  // koneksi putus: server tidak restart, generate-nya yang terlalu lama.
  const timeout = name === 'AbortError' || name === 'TimeoutError'
    || /HTTP 524\b|timed?\s*out|signal timed out|server ARKX Nxbot timeout/i.test(msg)
  const jaringan = !timeout && (/failed to fetch|load failed|networkerror|network error|fetch failed|terminated|socket/i.test(msg)
    || /HTTP (502|503|504|522)\b/.test(msg))
  const saldo = opts.tiketTerpotong
    ? (opts.refundBerhasil
      ? ' Saldo yang terpotong sudah dikembalikan.'
      : ' Bila saldo sempat terpotong, pengembaliannya diproses otomatis — cek saldo sebelum mencoba lagi.')
    : ' Saldo tidak terpotong untuk percobaan ini.'
  if (timeout) {
    return `Generate sheet terlalu lama dan timeout di server (bukan server restart).${saldo} Tekan "Coba lagi" — jalur job async tidak kena batas ini.`
  }
  if (jaringan) {
    return `Koneksi ke server terputus (server mungkin lagi restart/update atau jaringanmu terganggu).${saldo} Tunggu sebentar lalu tekan "Coba lagi".`
  }
  // Error HTTP upstream bisa membawa JSON mentah
  // (mis. 'ARKX Nxbot HTTP 400: {"ok":false,"error":"model harus..."}') —
  // JSON itu tidak boleh tampil ke member.
  const jsonMentah = msg.match(/\{[\s\S]*\}/)?.[0]
  let pesanUpstream = ''
  if (jsonMentah) {
    try { pesanUpstream = String(JSON.parse(jsonMentah)?.error || '') } catch { /* bukan JSON valid */ }
  }
  if (/model harus salah satu/i.test(pesanUpstream)) {
    return `Model gambar character sheet sedang tidak tersedia di server.${saldo} Coba lagi nanti, atau laporkan ke admin bila terus terjadi.`
  }
  const bersih = (pesanUpstream || msg.replace(/\{[\s\S]*\}/g, '').replace(/ARKX Nxbot HTTP \d+:?/gi, ''))
    .replace(/failed to fetch|load failed/gi, 'koneksi terputus')
    .trim()
  return `${bersih ? `Gagal membuat character sheet: ${bersih}` : 'Gagal membuat character sheet.'}${opts.tiketTerpotong ? saldo : ''}`
}
