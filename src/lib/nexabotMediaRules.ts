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
    // Batas per MODE, bukan per model: t2v tanpa media, i2v/avatar
    // tanpa video — lampiran mode lama tidak ikut terkirim.
    return {
      minImages: ['i2v', 'motion', 'avatar'].includes(beta.mode) ? 1 : 0,
      maxImages: beta.mode === 't2v' ? 0 : m.maxImages,
      minVideos: ['extend', 'motion', 'v2v'].includes(beta.mode) ? 1 : 0,
      maxVideos: ['t2v', 'i2v', 'avatar'].includes(beta.mode) ? 0 : m.maxVideos,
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

/**
 * Lampiran Nxbot/Beta sebagai pasangan file+url murni.
 *
 * Kegagalan live VEED Fabric 2.0 28 Des 2026 (dua kali): audio avatar
 * terpasang, lalu upload foto membuat slot audio kosong lagi. Akarnya
 * handler foto membaca state lampiran dari closure render dan menimpa
 * state secara non-fungsional — upload foto yang tiba sebelum render
 * audio commit membaca daftar lama tanpa audio. Helper murni ini selalu
 * menerima daftar TERBARU (handler menyimpannya di ref sinkron) dan
 * mempertahankan jenis lampiran lain apa pun urutan upload-nya.
 * Invariant urutan: [gambar..., video?, audio?].
 */
export interface NbLampiran {
  files: File[]
  urls: string[]
}

const jenisLampiran = (f: File): 'image' | 'video' | 'audio' | 'lain' =>
  f.type.startsWith('image/') ? 'image'
    : f.type.startsWith('video/') ? 'video'
      : f.type.startsWith('audio/') ? 'audio' : 'lain'

/** Ganti kumpulan gambar; video + audio yang sudah terpasang dipertahankan. */
export function nbLampiranGantiGambar(prev: NbLampiran, imgs: File[], imgUrls: string[]): NbLampiran {
  const sisaIdx = prev.files
    .map((f, i) => (jenisLampiran(f) === 'video' || jenisLampiran(f) === 'audio' ? i : -1))
    .filter((i) => i >= 0)
  return {
    files: [...imgs, ...sisaIdx.map((i) => prev.files[i])],
    urls: [...imgUrls, ...sisaIdx.map((i) => prev.urls[i])],
  }
}

/** Pasang/ganti audio; gambar + video dipertahankan, audio selalu terakhir. */
export function nbLampiranPasangAudio(prev: NbLampiran, file: File, url: string): NbLampiran {
  const tanpaAudio = prev.files.map((f, i) => i).filter((i) => jenisLampiran(prev.files[i]) !== 'audio')
  return {
    files: [...tanpaAudio.map((i) => prev.files[i]), file],
    urls: [...tanpaAudio.map((i) => prev.urls[i]), url],
  }
}

/** Pasang/ganti video; gambar + audio dipertahankan, video sebelum audio. */
export function nbLampiranPasangVideo(prev: NbLampiran, file: File, url: string): NbLampiran {
  const imgs = prev.files.map((f, i) => i).filter((i) => jenisLampiran(prev.files[i]) === 'image')
  const auds = prev.files.map((f, i) => i).filter((i) => jenisLampiran(prev.files[i]) === 'audio')
  return {
    files: [...imgs.map((i) => prev.files[i]), file, ...auds.map((i) => prev.files[i])],
    urls: [...imgs.map((i) => prev.urls[i]), url, ...auds.map((i) => prev.urls[i])],
  }
}

/** Hapus satu gambar; video/audio hanya lewat tombol panelnya sendiri. */
export function nbLampiranHapusGambar(prev: NbLampiran, index: number): NbLampiran {
  const target = prev.files[index]
  if (!target || jenisLampiran(target) !== 'image') return prev
  return {
    files: prev.files.filter((_, i) => i !== index),
    urls: prev.urls.filter((_, i) => i !== index),
  }
}

/**
 * Pangkas lampiran mengikuti model/mode Premium Beta tujuan saat switch
 * model/mode: gambar/video/audio yang diterima mode tujuan dipertahankan
 * (avatar ke avatar: foto + audio tetap terpasang), sisanya dilepas.
 */
export function nbLampiranPangkasBeta(prev: NbLampiran, apiModel: string): NbLampiran {
  const beta = parsePremiumBetaBillingName(apiModel)
  if (!beta) return prev
  const terimaAudio = beta.mode === 'avatar' || (beta.mode === 'r2v' && beta.model.maxAudios > 0)
  const rule = nbMediaRule(apiModel)
  const batas: Record<string, number> = {
    image: rule.maxImages,
    video: rule.maxVideos,
    audio: terimaAudio ? Math.max(1, beta.model.maxAudios) : 0,
    lain: 0,
  }
  const hitung: Record<string, number> = { image: 0, video: 0, audio: 0, lain: 0 }
  const keepIdx = prev.files.map((f, i) => i).filter((i) => {
    const j = jenisLampiran(prev.files[i])
    hitung[j] += 1
    return hitung[j] <= batas[j]
  })
  const urut = (j: string) => keepIdx.filter((i) => jenisLampiran(prev.files[i]) === j)
  const idx = [...urut('image'), ...urut('video'), ...urut('audio')]
  return { files: idx.map((i) => prev.files[i]), urls: idx.map((i) => prev.urls[i]) }
}
