/**
 * Mode "Animation Generator" ARKX Animasi (provider ARKX Nxbot).
 *
 * Mencerminkan opsi halaman NexaBot Animation Generator yang dibaca
 * langsung dalam keadaan login (31 Des 2026, read-only): satu prompt
 * maks 4000 karakter, 5 gaya, durasi 30/45/60 detik, voice-over
 * 11 bahasa, subtitle Karaoke/Bold/Clean/Box/Off, switch musik.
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
    id: 'flat-vector',
    label: 'Flat Vector',
    desc: 'Clean explainer look',
    preset:
      'Flat vector animation style: clean 2D vector illustration, bold simple shapes, ' +
      'flat colors with minimal shading, tidy explainer-video look, smooth shape ' +
      'transitions, consistent flat characters in every scene.',
  },
  {
    id: 'paper-cutout',
    label: 'Paper Cutout',
    desc: 'Layered paper diorama',
    preset:
      'Paper cutout animation style: layered colored-paper diorama with visible paper ' +
      'texture and soft drop shadows between layers, handcrafted stop-motion feel, ' +
      'consistent paper characters in every scene.',
  },
  {
    id: 'low-poly',
    label: 'Low Poly',
    desc: 'Faceted geometric',
    preset:
      'Low poly 3D animation style: faceted geometric surfaces, flat-shaded polygons, ' +
      'minimalist stylized environment, gentle gradient sky, smooth camera movement, ' +
      'consistent low-poly characters in every scene.',
  },
  {
    id: 'retro-game',
    label: 'Retro Game',
    desc: 'Early-2000s console',
    preset:
      'Retro game animation style: early-2000s console game graphics, slightly chunky ' +
      'polygons, saturated colors, simple textures, nostalgic video-game HUD-free ' +
      'presentation, consistent retro game characters in every scene.',
  },
]

export const GAYA_ANIMATION_DEFAULT = 'voxel-3d'

export function gayaAnimation(id: unknown): GayaAnimation {
  return GAYA_ANIMATION.find((g) => g.id === id) || GAYA_ANIMATION[0]
}

/**
 * Label gaya di panel hasil scene. Mode Animation Generator menampilkan
 * gaya terpilih saat scene dibuat (snapshot id), bukan gaya global mode
 * lama Dari Topik/Narasi Bebas; mode lama tetap gaya globalnya.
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
 * 11 bahasa voice-over NexaBot, default Indonesian. Narasi ditulis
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
  { id: 'hindi', label: 'Hindi', namaNarasi: 'Hindi' },
  { id: 'arabic', label: 'Arabic', namaNarasi: 'Arabic' },
  { id: 'japanese', label: 'Japanese', namaNarasi: 'Japanese' },
  { id: 'korean', label: 'Korean', namaNarasi: 'Korean' },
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
