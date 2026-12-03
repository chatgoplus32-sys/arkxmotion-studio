/**
 * Katalog Motion Control aa2gen.my.id yang dipetakan ke provider ARKX.
 *
 * Sumber: bundle halaman / (3 Des 2026) — BUAT_MODEL, BUAT_MODEL_KIE,
 * BUAT_MODEL_EMIX, BUAT_MODEL_WV. aa2gen menagih TARIF FLAT per video
 * (bukan per detik seperti tarif Kie/Emix generik di emixKie.ts).
 */
import { WEAVY_MOTION_PROMPT } from './weavyModels'

/** Prompt bawaan Motion Control aa2gen (sama untuk semua gateway). */
export const AA2_MOTION_PROMPT = WEAVY_MOTION_PROMPT

export interface Aa2MotionModel {
  /** Key model di dropdown ARKX. */
  key: string
  /** Kode aa2gen (kie-mc / emix-mc / wvmc...). */
  code: string
  label: string
  provider: 'kie' | 'emix'
  /** Id model upstream yang dikirim ke gateway. */
  model: string
  /** Kredit flat per video (alias `cr` supaya kompatibel dengan katalog Motion). */
  credits: number
  cr: number
}

export const AA2_MOTION_MODELS: Aa2MotionModel[] = [
  {
    key: 'kie:aa2-motion',
    code: 'kiemc',
    label: 'KLING V3.0 KIE (Aa2gen)',
    provider: 'kie',
    model: 'kling-3.0/motion-control',
    credits: 68,
    cr: 68,
  },
  {
    key: 'emix:aa2-motion',
    code: 'emixmc',
    label: 'KLING V3.0 EMIX (Aa2gen)',
    provider: 'emix',
    model: 'kling-3.0/motion-control',
    credits: 60,
    cr: 60,
  },
]

/** Kredit flat aa2gen untuk key model tertentu; null = pakai tarif lama. */
export function aa2MotionCredits(modelKey: string): number | null {
  return AA2_MOTION_MODELS.find((m) => m.key === modelKey)?.credits ?? null
}

/** Prompt yang dipakai aa2gen bila kolom prompt dikosongkan. */
export function aa2MotionPrompt(userPrompt: string): string {
  return userPrompt.trim() || AA2_MOTION_PROMPT
}
