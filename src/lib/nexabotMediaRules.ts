/**
 * Aturan media ARKX Nxbot Omni Flash 1.2 — sumber kebenaran tunggal.
 *
 * Update 3 Des 2026 (nexabot.id/video-generator): mode "Ingredients to Video"
 * (i2v) menerima **1-5 gambar** (sebelumnya 1-3). Kontrak di bundle live:
 *   t2v    media none
 *   sfv    image:1
 *   i2v    image:1-5
 *   r2v    video:1 + image:0-1
 *   extend video:1
 */
import type { NexabotMode } from './nexabot'
import { parsePremiumBetaBillingName } from '../../shared/premiumBetaSpec'

export interface NbMediaRule {
  minImages: number
  maxImages: number
  minVideos: number
  maxVideos: number
}

export const NB_MEDIA_RULES: Record<NexabotMode | 'img' | 'music' | 'tts' | 'veo_t2v' | 'veo_i2v' | 'nexavids_t2v' | 'nexavids_i2v' | 'nexavids_r2v' | 'nexavids_extend' | 'nexavids_img' | 'happywan_t2v' | 'happywan_i2v' | 'happywan_r2v' | 'happywan_v2v' | 'happywan45_t2v' | 'happywan45_i2v' | 'happywan45_r2v' | 'seedance25flash_t2v' | 'seedance25flash_i2v' | 'seedance25flash_r2v' | 'seedance26flash_t2v' | 'seedance26flash_i2v' | 'seedance26flash_r2v' | 'klingmotion3_motion', NbMediaRule> = {
  t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  sfv: { minImages: 1, maxImages: 1, minVideos: 0, maxVideos: 0 },
  i2v: { minImages: 1, maxImages: 5, minVideos: 0, maxVideos: 0 },
  r2v: { minImages: 0, maxImages: 1, minVideos: 1, maxVideos: 1 },
  extend: { minImages: 0, maxImages: 0, minVideos: 1, maxVideos: 1 },
  img: { minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 0 },
  music: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  tts: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  // Veo 3.1: t2v tanpa media, i2v 1-3 gambar (docs /api/v1/veo).
  veo_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  veo_i2v: { minImages: 1, maxImages: 3, minVideos: 0, maxVideos: 0 },
  // ARKXVids 2.0 (docs Premium Generator /api/v1/premium): i2v 1-20 gambar, r2v 1-5 video
  // referensi + gambar opsional, extend tepat 1 video sumber + gambar opsional.
  nexavids_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  nexavids_i2v: { minImages: 1, maxImages: 20, minVideos: 0, maxVideos: 0 },
  nexavids_r2v: { minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 5 },
  nexavids_extend: { minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 1 },
  // Live options: max_images_by_mode.img = 10 (bukan 20 seperti mode video).
  nexavids_img: { minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 0 },
  // HappyWAN 2.0 (docs /api/v1/happywan): i2v frame pertama + frame akhir
  // opsional, r2v sampai 10 gambar / 5 video (+ audio lewat API), v2v tepat
  // 1 video sumber + referensi opsional.
  happywan_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  happywan_i2v: { minImages: 1, maxImages: 2, minVideos: 0, maxVideos: 0 },
  happywan_r2v: { minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 5 },
  happywan_v2v: { minImages: 0, maxImages: 10, minVideos: 1, maxVideos: 1 },
  // Model premium jalur web Premium Generator (recon bundle 20 Des 2026):
  // i2v frame awal + akhir (1-2 gambar). r2v mengikuti batas lampiran TOTAL
  // yang teramati di web (HappyWan 45s maks 20, Seedance maks 10) — lebih
  // ketat dari batas per-jenis di bundle (50/10 gambar, 10/5 video) supaya
  // payload data URI tetap masuk akal; minimal 1 media ditegakkan terpisah
  // di halaman + relay karena struct ini tidak bisa menyatakan "total".
  happywan45_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  happywan45_i2v: { minImages: 1, maxImages: 2, minVideos: 0, maxVideos: 0 },
  happywan45_r2v: { minImages: 0, maxImages: 20, minVideos: 0, maxVideos: 5 },
  // Seedance 2.5 Flash (docs Premium Generator 23 Des 2026): HANYA gambar,
  // i2v/r2v 1-10 gambar, tanpa video referensi.
  seedance25flash_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  seedance25flash_i2v: { minImages: 1, maxImages: 10, minVideos: 0, maxVideos: 0 },
  seedance25flash_r2v: { minImages: 1, maxImages: 10, minVideos: 0, maxVideos: 0 },
  seedance26flash_t2v: { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 },
  seedance26flash_i2v: { minImages: 1, maxImages: 2, minVideos: 0, maxVideos: 0 },
  seedance26flash_r2v: { minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 5 },
  // Kling Motion Control 3.0: tepat 1 gambar karakter + 1 video gerakan.
  klingmotion3_motion: { minImages: 1, maxImages: 1, minVideos: 1, maxVideos: 1 },
}

export function nbMediaRule(mode: string): NbMediaRule {
  const beta = parsePremiumBetaBillingName(mode)
  if (beta) {
    const m = beta.model
    return {
      minImages: ['i2v', 'motion', 'avatar'].includes(beta.mode) ? 1 : 0,
      maxImages: m.maxImages,
      minVideos: ['extend', 'motion', 'v2v'].includes(beta.mode) ? 1 : 0,
      maxVideos: m.maxVideos,
    }
  }
  return NB_MEDIA_RULES[mode as NexabotMode] || NB_MEDIA_RULES.t2v
}

export function nbMaxImages(mode: string): number {
  return nbMediaRule(mode).maxImages
}

/** Validasi jumlah media sebelum submit. Mengembalikan pesan galat atau null. */
export function nbValidateMedia(mode: string, images: number, videos: number): string | null {
  const r = nbMediaRule(mode)
  if (images < r.minImages || images > r.maxImages) {
    if (r.maxImages === 0) return `${mode.toUpperCase()} tidak menerima gambar input`
    if (r.minImages === r.maxImages) return `Mode ini butuh tepat ${r.minImages} gambar`
    return `Mode ini butuh ${r.minImages}-${r.maxImages} gambar (sekarang ${images})`
  }
  if (videos < r.minVideos || videos > r.maxVideos) {
    return r.minVideos === r.maxVideos
      ? `Mode ini butuh tepat ${r.minVideos} video referensi`
      : `Mode ini butuh ${r.minVideos}-${r.maxVideos} video (sekarang ${videos})`
  }
  return null
}
