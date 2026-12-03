/**
 * Katalog model Motion Control Weavy — diambil dari implementasi aa2gen.my.id
 * (bundle 3 Des 2026: BUAT_MODEL_WV, kode AA2_WV_MODEL di server mereka).
 *
 * Kode `wvmc26`, `wvmc26p`, `wvmc30s` adalah kode model aa2gen; ARKX memakai
 * prefix `wv:` pada key dropdown supaya konsisten dengan provider lain.
 */
export interface WeavyMotionModel {
  /** Kode model aa2gen (tanpa prefix wv:). */
  code: string
  label: string
  /** Id node fal.ai yang dikirim ke Weavy lewat relay. */
  upstreamModel: string
  /** Kredit Weavy per video (tarif tetap, bukan per detik). */
  credits: number
  minSeconds: number
  maxSeconds: number
}

export const WEAVY_MOTION_MODELS: WeavyMotionModel[] = [
  {
    code: 'wvmc26',
    label: 'KLING V2.6 STANDARD (Weavy)',
    upstreamModel: 'fal-ai/kling-video/v2.6/standard/motion-control',
    credits: 68,
    minSeconds: 3,
    maxSeconds: 30,
  },
  {
    code: 'wvmc26p',
    label: 'KLING V2.6 PRO (Weavy)',
    upstreamModel: 'fal-ai/kling-video/v2.6/pro/motion-control',
    credits: 109,
    minSeconds: 3,
    maxSeconds: 30,
  },
  {
    code: 'wvmc30s',
    label: 'KLING V3.0 STANDARD (Weavy)',
    upstreamModel: 'fal-ai/kling-video/v3.0/standard/motion-control',
    credits: 123,
    minSeconds: 3,
    maxSeconds: 30,
  },
  {
    // Model Kling 3.0 Pro MC dari katalog creator.dirghi-studio.web.id
    // (model-statuses: engine weavy, active). Tarif upstream belum terukur —
    // pakai estimasi konservatif 180 kredit, bukan angka pasti seperti 3 model
    // pertama yang berasal dari tarif terukur aa2gen.
    code: 'wvmc30p',
    label: 'KLING V3.0 PRO (Weavy)',
    upstreamModel: 'fal-ai/kling-video/v3.0/pro/motion-control',
    credits: 180,
    minSeconds: 3,
    maxSeconds: 30,
  },
]

/** Prompt bawaan aa2gen untuk Motion Control (kolom prompt opsional). */
export const WEAVY_MOTION_PROMPT =
  'Keep the motion, pose and timing from the reference video. Natural realistic result, smooth movement, no distortion.'

export function weavyModelByKey(modelKey: string): WeavyMotionModel | undefined {
  const code = String(modelKey || '').replace(/^wv:/, '')
  return WEAVY_MOTION_MODELS.find((m) => m.code === code)
}

/** Id model upstream untuk payload /v1/batches/recipes/execute. */
export function weavyUpstreamModel(modelKey: string): string {
  return weavyModelByKey(modelKey)?.upstreamModel || WEAVY_MOTION_MODELS[0].upstreamModel
}

/** Kredit Weavy yang diperlukan per slot (tarif tetap aa2gen). */
export function weavyRequiredCredits(modelKey: string): number {
  return weavyModelByKey(modelKey)?.credits || WEAVY_MOTION_MODELS[0].credits
}
