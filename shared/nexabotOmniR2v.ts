// ─── Kontrak Video to Reference Omni Flash 1.2 (mode r2v) ──────────────────
// Satu sumber kebenaran untuk UI member, relay server, orchestrator, dan
// API partner. Pakem Nexabot yang stabil:
//   mode=r2v, model omni_flash (default upstream, field model tidak dikirim),
//   prompt wajib, media[0]=1 video referensi, media[1]=1 gambar opsional,
//   rasio 16:9/9:16, resolusi 720/1080, duration diabaikan (mengikuti video
//   referensi yang dibatasi maks 10 detik dan dipotong otomatis bila lebih).

export const OMNI_R2V_MAX_REFERENCE_SECONDS = 10
export const OMNI_R2V_RATIOS = ['16:9', '9:16'] as const
export const OMNI_R2V_RESOLUTIONS = [720, 1080] as const

export type OmniR2vNormalizeResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string }

const DATA_URI_RE = /^data:(image|video)\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i

function mediaKind(item: unknown): 'image' | 'video' | null {
  if (typeof item !== 'string') return null
  const match = DATA_URI_RE.exec(item.trim())
  return match ? (match[1].toLowerCase() as 'image' | 'video') : null
}

function ratioOf(body: Record<string, unknown>): { ratio?: number } | { error: string } {
  const aspect = body.aspect_ratio ?? body.aspectRatio
  if (aspect != null && aspect !== '') {
    const text = String(aspect).trim()
    if (text === '16:9') return { ratio: 1 }
    if (text === '9:16') return { ratio: 2 }
    return { error: 'Rasio Video to Reference harus 16:9 atau 9:16.' }
  }
  if (body.ratio == null || body.ratio === '') return {}
  const ratio = Number(body.ratio)
  if (ratio !== 1 && ratio !== 2) {
    return { error: 'Rasio Video to Reference harus 16:9 atau 9:16.' }
  }
  return { ratio }
}

function resolutionOf(body: Record<string, unknown>): { resolution: number } | { error: string } {
  if (body.resolution == null || body.resolution === '') return { resolution: 720 }
  const resolution = Number(String(body.resolution).trim().replace(/p$/i, ''))
  if (!(OMNI_R2V_RESOLUTIONS as readonly number[]).includes(resolution)) {
    return { error: 'Resolusi Video to Reference harus 720 atau 1080.' }
  }
  return { resolution }
}

/**
 * Validasi + normalisasi payload r2v. Urutan media masukan tidak dipercaya:
 * video selalu dipindah ke media[0], gambar opsional ke media[1]. Field
 * duration/duration_sec sengaja dibuang (diabaikan), bukan ditolak.
 */
export function normalizeOmniR2vPayload(raw: unknown): OmniR2vNormalizeResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Payload Video to Reference tidak valid.' }
  }
  const body = raw as Record<string, unknown>
  const mode = String(body.mode || '').trim().toLowerCase()
  if (mode !== 'r2v') return { ok: false, error: 'Mode Video to Reference harus r2v.' }

  const model = typeof body.model === 'string' ? body.model.trim().toLowerCase() : ''
  if (model && model !== 'omni_flash') {
    return { ok: false, error: 'Video to Reference hanya tersedia di Omni Flash 1.2 (omni_flash).' }
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return { ok: false, error: 'Prompt wajib diisi untuk Video to Reference.' }
  if (prompt.length > 10_000) {
    return { ok: false, error: 'Prompt Video to Reference maksimum 10000 karakter.' }
  }

  if (!Array.isArray(body.media)) {
    return { ok: false, error: 'Video to Reference wajib 1 video referensi (media[0]) dan boleh 1 gambar opsional (media[1]).' }
  }
  const videos: string[] = []
  const images: string[] = []
  for (const item of body.media) {
    const kind = mediaKind(item)
    if (!kind) {
      return { ok: false, error: 'Media Video to Reference harus base64 data URI video/gambar, bukan URL.' }
    }
    ;(kind === 'video' ? videos : images).push(String(item).trim())
  }
  if (videos.length !== 1) {
    return { ok: false, error: `Video to Reference wajib tepat 1 video referensi (sekarang ${videos.length}).` }
  }
  if (images.length > 1) {
    return { ok: false, error: `Video to Reference menerima maks 1 gambar opsional (sekarang ${images.length}).` }
  }

  const ratio = ratioOf(body)
  if ('error' in ratio) return { ok: false, error: ratio.error }
  const resolution = resolutionOf(body)
  if ('error' in resolution) return { ok: false, error: resolution.error }

  const payload: Record<string, unknown> = {
    mode: 'r2v',
    prompt,
    media: images.length ? [videos[0], images[0]] : [videos[0]],
    resolution: resolution.resolution,
  }
  // Tanpa rasio eksplisit upstream mengikuti orientasi video sumber.
  if (ratio.ratio != null) payload.ratio = ratio.ratio
  // duration/duration_sec/model/aspect_ratio tidak diteruskan: duration
  // diabaikan r2v dan omni_flash adalah default upstream.
  return { ok: true, payload }
}

export function isOmniR2vPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  return String((raw as Record<string, unknown>).mode || '').trim().toLowerCase() === 'r2v'
}
