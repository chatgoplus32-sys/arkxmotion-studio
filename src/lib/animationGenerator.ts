/**
 * Animation Generator — menu/halaman sendiri (provider ARKX Nxbot).
 *
 * Mencerminkan opsi halaman NexaBot Animation Generator yang dibuktikan tes generate
 * langsung (31 Des 2026): satu prompt maks 4000 karakter + Enhance
 * prompt + Add image, 5 gaya, durasi 30/45/60 detik, voice-over
 * 20 bahasa, subtitle Karaoke/Bold/Clean/Box/Off, switch musik.
 * Pilihan rasio 16:9/9:16 adalah permintaan user (audit NexaBot
 * tidak punya pemilih rasio); pipeline batch hanya mendukung dua
 * rasio itu, jadi 1:1 tidak ditawarkan.
 * Di ARKXMOTION opsi itu dipetakan ke pipeline batch Animasi yang
 * sudah ada (scene Omni 15 detik, TTS tetap, subtitle ASS, musik
 * upload) — modul ini murni pemetaan deterministik supaya UI dan
 * tes tidak bisa menyimpang.
 */

export const MAKS_PROMPT_ANIMATION = 4000
/** Satu scene Omni = 15 detik; durasi total selalu kelipatannya. */
export const DURASI_SCENE_ANIMATION = 15

export interface GayaAnimation {
  id: string
  label: string
  desc: string
  /** Preset deterministik yang ditempel ke prompt video tiap scene. */
  preset: string
}

export const GAYA_ANIMATION: GayaAnimation[] = [
  {
    id: 'voxel-3d',
    label: 'Voxel 3D',
    desc: 'Blocky 3D world',
    preset:
      'Voxel 3D animation style: a blocky voxel world built from chunky cubes, ' +
      'bright saturated colors, soft studio lighting, playful miniature diorama look, ' +
      'smooth camera movement, consistent voxel characters in every scene.',
  },
  {
    id: 'flat-2d',
    label: 'Flat 2D',
    desc: 'Clean flat illustration',
    preset:
      'Flat 2D animation style: clean flat illustration, bold simple shapes, flat colors ' +
      'with minimal shading, tidy explainer-video look, smooth shape transitions, ' +
      'consistent flat characters in every scene.',
  },
  {
    id: 'cartoon',
    label: 'Cartoon',
    desc: 'Playful cartoon look',
    preset:
      'Cartoon animation style: playful hand-drawn cartoon look, expressive characters ' +
      'with big readable emotions, bold outlines, vibrant colors, bouncy squash-and-stretch ' +
      'movement, consistent cartoon characters in every scene.',
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    desc: 'Film-like scenes',
    preset:
      'Cinematic animation style: film-like scenes with dramatic lighting, rich depth of ' +
      'field, moody color grading, slow deliberate camera moves, consistent characters ' +
      'and wardrobe in every scene.',
  },
  {
    id: 'isometric',
    label: 'Isometric',
    desc: 'Isometric diorama',
    preset:
      'Isometric animation style: isometric diorama view at a fixed angled perspective, ' +
      'tidy miniature world, soft shadows, clean geometric shapes, consistent isometric ' +
      'characters in every scene.',
  },
]

export const GAYA_ANIMATION_DEFAULT = 'voxel-3d'

const ALIAS_GAYA_LAMA: Record<string, string> = {
  'flat-vector': 'flat-2d',
  'paper-cutout': 'cartoon',
  'low-poly': 'isometric',
  'retro-game': 'voxel-3d',
}

export function gayaAnimation(id: unknown): GayaAnimation {
  const kunci = typeof id === 'string' ? ALIAS_GAYA_LAMA[id] || id : id
  return GAYA_ANIMATION.find((g) => g.id === kunci) || GAYA_ANIMATION[0]
}

/**
 * Label gaya tampil: Animation Generator menampilkan gaya terpilih
 * (snapshot id); sumber lain memakai gaya global yang diberikan.
 */
export function labelGayaTampil(
  sumberScene: 'topik' | 'narasi' | 'animasi' | null,
  gayaIdSnapshot: unknown,
  gayaGlobal: string,
): string {
  return sumberScene === 'animasi' ? gayaAnimation(gayaIdSnapshot).label : gayaGlobal
}

/** Durasi total yang ditawarkan NexaBot; default 30 detik. */
export const DURASI_ANIMATION = [30, 45, 60] as const
export type DurasiAnimation = (typeof DURASI_ANIMATION)[number]
export const DURASI_ANIMATION_DEFAULT: DurasiAnimation = 30

export interface RasioAnimation {
  id: '16:9' | '9:16'
  label: string
  desc: string
  /** Instruksi komposisi yang ditempel ke prompt video. */
  instruksi: string
}

/** Rasio yang benar-benar didukung pipeline batch (server memaksa
 *  selain 16:9 menjadi 9:16), jadi hanya dua ini yang ditawarkan. */
export const RASIO_ANIMATION: RasioAnimation[] = [
  { id: '16:9', label: '16:9', desc: 'Landscape', instruksi: 'Compose for a 16:9 landscape frame: wide horizontal composition, subject centered with breathing room on both sides.' },
  { id: '9:16', label: '9:16', desc: 'Portrait', instruksi: 'Compose for a 9:16 portrait frame: tall vertical composition, subject centered, key action kept inside the vertical safe area.' },
]
export const RASIO_ANIMATION_DEFAULT: RasioAnimation['id'] = '16:9'

export function rasioAnimation(id: unknown): RasioAnimation {
  return RASIO_ANIMATION.find((r) => r.id === id) || RASIO_ANIMATION[0]
}

/** Tempel instruksi komposisi rasio, idempoten seperti preset gaya. */
export function terapkanRasioAnimation(promptVideo: string, rasioId: unknown): string {
  const rasio = rasioAnimation(rasioId)
  const dasar = String(promptVideo || '').trim()
  if (dasar.includes(rasio.instruksi)) return dasar
  return dasar ? `${dasar}\n${rasio.instruksi}` : rasio.instruksi
}

export function durasiAnimationValid(nilai: unknown): DurasiAnimation {
  const n = Number(nilai)
  return (DURASI_ANIMATION as readonly number[]).includes(n)
    ? (n as DurasiAnimation)
    : DURASI_ANIMATION_DEFAULT
}

/** 30→2 scene, 45→3 scene, 60→4 scene (15 detik per scene Omni). */
export function jumlahSceneAnimation(durasi: unknown): number {
  return durasiAnimationValid(durasi) / DURASI_SCENE_ANIMATION
}

export interface BahasaAnimation {
  id: string
  label: string
  /** Nama bahasa untuk instruksi penulisan narasi. */
  namaNarasi: string
}

/**
 * 20 bahasa voice-over NexaBot (tes generate langsung), default Indonesian. Narasi ditulis
 * dalam bahasa ini lalu dibaca TTS tetap yang sama (bahasa TTS
 * mengikuti teks narasi). Yang sudah terbukti live di pipeline kita
 * baru Indonesian; bahasa lain mengikuti kemampuan multibahasa TTS
 * dan belum diuji live satu per satu.
 */
export const BAHASA_ANIMATION: BahasaAnimation[] = [
  { id: 'indonesian', label: 'Indonesian', namaNarasi: 'Bahasa Indonesia' },
  { id: 'english', label: 'English', namaNarasi: 'English' },
  { id: 'malay', label: 'Malay', namaNarasi: 'Bahasa Melayu' },
  { id: 'spanish', label: 'Spanish', namaNarasi: 'Spanish (Español)' },
  { id: 'portuguese', label: 'Portuguese', namaNarasi: 'Portuguese (Português)' },
  { id: 'french', label: 'French', namaNarasi: 'French (Français)' },
  { id: 'german', label: 'German', namaNarasi: 'German (Deutsch)' },
  { id: 'italian', label: 'Italian', namaNarasi: 'Italian (Italiano)' },
  { id: 'japanese', label: 'Japanese', namaNarasi: 'Japanese' },
  { id: 'korean', label: 'Korean', namaNarasi: 'Korean' },
  { id: 'chinese', label: 'Chinese', namaNarasi: 'Chinese (Mandarin)' },
  { id: 'hindi', label: 'Hindi', namaNarasi: 'Hindi' },
  { id: 'arabic', label: 'Arabic', namaNarasi: 'Arabic' },
  { id: 'russian', label: 'Russian', namaNarasi: 'Russian' },
  { id: 'dutch', label: 'Dutch', namaNarasi: 'Dutch (Nederlands)' },
  { id: 'polish', label: 'Polish', namaNarasi: 'Polish (Polski)' },
  { id: 'turkish', label: 'Turkish', namaNarasi: 'Turkish (Türkçe)' },
  { id: 'vietnamese', label: 'Vietnamese', namaNarasi: 'Vietnamese (Tiếng Việt)' },
  { id: 'thai', label: 'Thai', namaNarasi: 'Thai' },
  { id: 'filipino', label: 'Filipino', namaNarasi: 'Filipino (Tagalog)' },
]

export const BAHASA_ANIMATION_DEFAULT = 'indonesian'

export function bahasaAnimation(id: unknown): BahasaAnimation {
  return BAHASA_ANIMATION.find((b) => b.id === id) || BAHASA_ANIMATION[0]
}

export interface SubtitleAnimation {
  id: string
  label: string
  /** Gaya subtitle ASS pipeline Animasi (karaoke|bold|box|classic|none). */
  subStyle: string
}

/** Subtitle NexaBot → gaya kita: Clean memakai preset classic yang ada. */
export const SUBTITLE_ANIMATION: SubtitleAnimation[] = [
  { id: 'karaoke', label: 'Karaoke', subStyle: 'karaoke' },
  { id: 'bold', label: 'Bold', subStyle: 'bold' },
  { id: 'clean', label: 'Clean', subStyle: 'classic' },
  { id: 'box', label: 'Box', subStyle: 'box' },
  { id: 'off', label: 'Off', subStyle: 'none' },
]

export const SUBTITLE_ANIMATION_DEFAULT = 'karaoke'

export function subtitleAnimation(id: unknown): SubtitleAnimation {
  return SUBTITLE_ANIMATION.find((s) => s.id === id) || SUBTITLE_ANIMATION[0]
}

/** Validasi prompt tunggal: wajib isi, maks 4000 karakter (batas NexaBot). */
export function validasiPromptAnimation(prompt: unknown): { ok: true; prompt: string } | { ok: false; error: string } {
  const teks = typeof prompt === 'string' ? prompt.trim() : ''
  if (!teks) return { ok: false, error: 'Isi prompt animasi dulu — ceritakan scene, karakter, dan aksinya.' }
  if (teks.length > MAKS_PROMPT_ANIMATION) {
    return { ok: false, error: `Prompt maksimal ${MAKS_PROMPT_ANIMATION} karakter (sekarang ${teks.length}).` }
  }
  return { ok: true, prompt: teks }
}

/**
 * Tempel preset gaya ke prompt video scene secara deterministik dan
 * idempoten: preset yang sama tidak pernah dobel walau scene dibuat
 * ulang dari prompt yang sudah berpreset.
 */
export function terapkanGayaAnimation(promptVideo: string, gayaId: unknown): string {
  const gaya = gayaAnimation(gayaId)
  const dasar = String(promptVideo || '').trim()
  if (dasar.includes(gaya.preset)) return dasar
  return dasar ? `${gaya.preset}\n${dasar}` : gaya.preset
}

/**
 * Estimasi biaya sebelum generate: skema Animasi yang ada memotong
 * saldo per scene (harga flat per generate ARKX Nxbot), jadi total =
 * jumlah scene × harga per scene. Harga tidak diubah di sini.
 */
export function estimasiBiayaAnimation(durasi: unknown, hargaPerScene: number): { scene: number; total: number } {
  const scene = jumlahSceneAnimation(durasi)
  const harga = Math.max(0, Math.floor(Number(hargaPerScene) || 0))
  return { scene, total: scene * harga }
}

export type KeadaanBatchAnimation =
  | 'berjalan'
  | 'menggabung'
  | 'antre-gabung'
  | 'sukses'
  | 'dihentikan'
  | 'gagal'

/**
 * Keputusan tampilan dari keadaan batch server — satu sumber kebenaran
 * supaya banner tidak pernah memvonis gagal batch yang semua scenenya
 * berhasil. Batch terminal semua-scene-done tanpa merged_url BUKAN
 * kegagalan: gabungan harus diantrekan (POST /merge) lalu dipantau
 * sampai merged_url tampil. Banner gagal hanya untuk scene yang
 * benar-benar error/stopped atau merge yang gagal.
 */
export function keadaanBatchAnimation(batch: {
  status?: unknown
  merge_status?: unknown
  merged_url?: unknown
  scenes?: Array<{ status?: unknown }> | unknown
}): { keadaan: KeadaanBatchAnimation; selesai: number; total: number; gagal: number } {
  const scenes = Array.isArray(batch?.scenes) ? batch.scenes : []
  const total = scenes.length
  const selesai = scenes.filter((x) => x?.status === 'done').length
  const gagal = scenes.filter((x) => x?.status === 'error' || x?.status === 'stopped').length
  const status = String(batch?.status || '')
  const mergeStatus = String(batch?.merge_status || '')
  let keadaan: KeadaanBatchAnimation
  if (mergeStatus === 'queued' || mergeStatus === 'running') keadaan = 'menggabung'
  else if (status === 'queued' || status === 'running' || status === 'stopping') keadaan = 'berjalan'
  else if (typeof batch?.merged_url === 'string' && batch.merged_url) keadaan = 'sukses'
  else if (status === 'stopped') keadaan = 'dihentikan'
  else if (total >= 2 && selesai === total && mergeStatus !== 'failed') keadaan = 'antre-gabung'
  else keadaan = 'gagal'
  return { keadaan, selesai, total, gagal }
}

/**
 * Label tahap proses mirip NexaBot (storyboard → voice/music/animation
 * → finishing/render), tanpa istilah scene/batch menghadap user.
 */
export function labelTahapAnimation(tahap: 'storyboard' | 'generating' | 'finishing', selesai = 0, total = 0): string {
  if (tahap === 'storyboard') return 'Writing the storyboard…'
  if (tahap === 'finishing') return 'Adding voice, subtitles & finishing render… halaman boleh ditinggal.'
  const pecahan = total > 0 ? ` ${Math.min(selesai, total)}/${total}` : ''
  return `Generating voice, music & animation${pecahan}… halaman boleh ditinggal, hasil tetap tersimpan.`
}
