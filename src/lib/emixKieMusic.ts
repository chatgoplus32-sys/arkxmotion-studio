/**
 * Suno Music lewat kunci Kie AI yang sama seperti Motion Control.
 * Endpoint dan payload mengikuti implementasi rujukan yang terverifikasi:
 *   generate : model `ai-music-api/generate`
 *   cover    : model `ai-music-api/upload-and-cover-audio`
 */
import { proxyEmixKie, type EmixKieProvider } from '@/lib/emixKie'
import { isKieRecordNotFoundError } from '@/lib/providerErrorPatterns'

export const SUNO_MODELS = ['V6', 'V6_MINI', 'V6_WILD', 'V5_5', 'V5', 'V4_5PLUS', 'V4_5', 'V4'] as const
export type SunoModel = typeof SUNO_MODELS[number]

/** Slug model upstream Kie untuk Suno — dipakai payload dan penagihan wallet. */
export const SUNO_UPSTREAM_MODELS = {
  generate: 'ai-music-api/generate',
  cover: 'ai-music-api/upload-and-cover-audio',
} as const

/** Slug upstream untuk mode Suno (dipakai submit + /deduct wallet Kie). */
export function sunoUpstreamModel(mode: SunoMode): string {
  return mode === 'cover' ? SUNO_UPSTREAM_MODELS.cover : SUNO_UPSTREAM_MODELS.generate
}

export type SunoMode = 'simple' | 'custom' | 'cover'

/**
 * Suno belum punya endpoint biaya publik. Observasi lapangan: saldo 11,9 kredit
 * ditolak "Credits insufficient", saldo 42,2 kredit berhasil submit. Minimum 20
 * dipakai supaya key yang jelas kurang dilewati sebelum upload audio.
 */
export const SUNO_MIN_CREDITS = 20

export interface SunoGenerateInput {
  provider: EmixKieProvider
  apiKey: string
  model: SunoModel
  mode: SunoMode
  instrumental: boolean
  prompt?: string
  style?: string
  title?: string
  lyrics?: string
  negativeTags?: string
  vocalGender?: string
  /** URL audio sumber untuk mode cover. */
  uploadUrl?: string
  audioWeight?: number
  styleWeight?: number
}

export interface SunoPayload {
  model: string
  input: Record<string, unknown>
}

export function buildSunoPayload(input: SunoGenerateInput): SunoPayload {
  const payload: SunoPayload = {
    model: sunoUpstreamModel(input.mode),
    input: {
      custom_mode: input.mode !== 'simple',
      instrumental: input.instrumental,
      model: input.model,
    },
  }

  const set = (key: string, value?: string) => {
    const trimmed = (value || '').trim()
    if (trimmed) payload.input[key] = trimmed
  }

  if (input.mode === 'simple') {
    set('prompt', input.prompt)
    set('style', input.style)
  } else if (input.mode === 'custom') {
    set('title', input.title)
    set('style', input.style)
    set('lyrics', input.lyrics)
    if (!input.instrumental && input.lyrics?.trim()) payload.input.prompt = input.lyrics.trim()
    set('negative_tags', input.negativeTags)
    if (!input.instrumental) set('vocal_gender', input.vocalGender)
  } else {
    set('style', input.style)
    set('title', input.title)
    set('lyrics', input.lyrics)
    if (!input.instrumental && input.lyrics?.trim()) payload.input.prompt = input.lyrics.trim()
    if (!input.instrumental) set('vocal_gender', input.vocalGender)
    payload.input.audio_weight = Number.isFinite(input.audioWeight) ? input.audioWeight : 0.65
    payload.input.style_weight = Number.isFinite(input.styleWeight) ? input.styleWeight : 0.65
    set('upload_url', input.uploadUrl)
  }

  return payload
}

/**
 * Submit lagu ke Suno. `chargeId` = tiket /deduct wallet Kie (usage_id) —
 * wajib diisi saat memakai token pool server (relay menolak non-admin tanpa
 * tiket); kosong untuk jalur kunci member.
 */
export async function submitSunoMusic(input: SunoGenerateInput, chargeId?: number | null): Promise<string> {
  const payload = buildSunoPayload(input)
  if (input.mode === 'cover' && !String(payload.input.upload_url || '').startsWith('http')) {
    throw new Error('URL audio sumber cover tidak valid')
  }
  const data = await proxyEmixKie('submit', {
    provider: input.provider,
    apiKey: input.apiKey,
    payload,
  }, { chargeId })
  const taskId = data?.taskId || data?.task_id || data?.id || data?.data?.taskId
  if (!taskId) throw new Error('Penyedia tidak mengembalikan Task ID lagu')
  return String(taskId)
}

export interface SunoTrack {
  title: string
  tags: string
  audioUrl: string
}

export interface SunoStatus {
  state: 'waiting' | 'generating' | 'success' | 'fail'
  tracks: SunoTrack[]
  error?: string
}

function pushTrack(tracks: SunoTrack[], item: any, index: number): void {
  if (!item) return
  if (typeof item === 'string' && /^https?:\/\//i.test(item)) {
    tracks.push({ title: `Variasi Lagu #${index}`, tags: 'Suno AI', audioUrl: item })
    return
  }
  const url = String(item.audio_url || item.audioUrl || item.stream_audio_url || item.streamAudioUrl || item.source_audio_url || item.url || '')
  if (!/^https?:\/\//i.test(url)) return
  tracks.push({
    title: String(item.title || `Variasi Lagu #${index}`),
    tags: String(item.tags || item.style || 'Suno AI'),
    audioUrl: url,
  })
}

export function extractSunoTracks(payload: any): SunoTrack[] {
  const tracks: SunoTrack[] = []
  if (!payload) return tracks
  const d = payload.data || payload

  if (d.resultJson) {
    try {
      const parsed = typeof d.resultJson === 'string' ? JSON.parse(d.resultJson) : d.resultJson
      const list = parsed?.sunoData || parsed?.data || parsed?.tracks || parsed?.resultUrls || parsed?.audioUrls
      if (Array.isArray(list)) list.forEach((item, i) => pushTrack(tracks, item, i + 1))
      else pushTrack(tracks, parsed, 1)
    } catch { /* abaikan JSON rusak */ }
  }

  if (tracks.length === 0) {
    const candidates = d?.response?.sunoData || d?.sunoData || d?.tracks || d?.output || d?.resultUrls
    if (Array.isArray(candidates)) candidates.forEach((item, i) => pushTrack(tracks, item, i + 1))
    else pushTrack(tracks, d, 1)
  }
  return tracks
}

export async function pollSunoMusic(
  provider: EmixKieProvider,
  apiKey: string,
  taskId: string,
  chargeId?: number | null,
): Promise<SunoStatus> {
  let data: any
  try {
    data = await proxyEmixKie('status', { provider, apiKey, taskId }, { chargeId })
  } catch (err) {
    // Record belum ditemukan ("recordInfo is null") = record belum
    // tertulis sesaat setelah createTask, bukan job gagal. Kembalikan
    // waiting supaya loop polling halaman (deadline 8 menit) yang
    // memutuskan — melempar di sini membuat withTokenRotation mengulang
    // SELURUH submit dari awal dengan kunci lain (job + tagihan baru).
    if (isKieRecordNotFoundError(err)) return { state: 'waiting', tracks: [] }
    throw err
  }
  const payload = data?.data || data || {}
  const d = payload.recordInfo || payload
  const raw = String(d.state || d.status || '').toLowerCase()
  let state: SunoStatus['state'] = 'waiting'
  if (['success', 'succeeded', 'completed', 'done', 'first_success'].includes(raw)) state = 'success'
  else if (['fail', 'failed', 'error', 'cancelled', 'canceled', 'create_task_failed', 'generate_audio_failed'].includes(raw)) state = 'fail'
  else if (['generating', 'processing', 'running', 'in_progress', 'text_success'].includes(raw)) state = 'generating'

  const tracks = state === 'success' ? extractSunoTracks(data) : []
  return {
    state,
    tracks,
    error: state === 'fail' ? String(d.failMsg || d.error || d.msg || 'Tugas musik gagal') : undefined,
  }
}
