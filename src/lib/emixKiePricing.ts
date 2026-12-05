// ─── Tarif kredit Emix/Kie (murni, tanpa dependensi) ───────────────────────
//
// Dipindah ke sini dari lib/emixKie.ts supaya modul yang hanya butuh angka
// tarif (mis. tokenRotation untuk pembatasan rotasi kunci) tidak ikut menarik
// seluruh klien Emix/Kie ke bundle awal. Tetap SATU sumber kebenaran: tarif
// ini dipakai untuk label dropdown (`cr`), precheck saldo, dan pembatasan
// rotasi kunci. Jangan ada angka hardcode lain.
//
// Fungsi/konstanta ini tetap di-re-export dari lib/emixKie.ts, jadi import
// lama (`from '@/lib/emixKie'`) tetap jalan tanpa perubahan.

/**
 * Tarif Kie per detik yang dideklarasikan (setelah metadata MVHP di-patch 3 detik):
 * - Kling 3.0: 22,7 kredit/dtk @720p, 30,2 @1080p → 3 dtk = 68,1 / 90,6
 * - Kling 2.6: 12,6 kredit/dtk @720p, 20,2 @1080p → 3 dtk = 37,8 / 60,6
 * Angka 68,1 untuk video 24 detik berasal dari 3 detik × 22,7, sesuai
 * pengukuran member dan implementasi rujukan.
 */
export const EMIX_KIE_CREDITS_PER_SECOND = {
  'kling-3.0/motion-control': { '720p': 22.7, '1080p': 30.2 },
  'kling-2.6/motion-control': { '720p': 12.6, '1080p': 20.2 },
} as const

export const EMIX_KIE_DECLARED_SECONDS = 3
export type EmixKieQuality = '720p' | '1080p'

export function emixKieRequiredCredits(model: string, mode: EmixKieQuality): number {
  const rates = EMIX_KIE_CREDITS_PER_SECOND[model as keyof typeof EMIX_KIE_CREDITS_PER_SECOND]
    ?? EMIX_KIE_CREDITS_PER_SECOND['kling-2.6/motion-control']
  return Math.ceil(EMIX_KIE_DECLARED_SECONDS * rates[mode])
}
