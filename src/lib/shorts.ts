// ─── Klien ARKX Shorts Studio (ARKX Nxbot) ────────────────────────────────
// Semua lewat relay same-origin /api/shorts dengan JWT sesi member. Pipeline
// berjalan di server, jadi halaman cukup poll GET /jobs/:id.

const API = '/api/shorts'

/**
 * Shorts Studio HIDUP lewat API resmi YT Short NexaBot (sebelumnya ditahan
 * menunggu API ini). Gerbang server: SHORTS_ENABLED=false di .env mematikan.
 */
export const SHORTS_COMING_SOON = false

export interface ShortsVoice {
  id: string
  name: string
  provider?: string
  gender?: string
  languages?: string[]
}

export interface ShortsScript {
  title: string
  hook: string
  scenes: { narration: string; imagePrompt: string }[]
  caption: string
  hashtags: string
  /** Durasi video hasil render (detik) — diisi worker saat selesai. */
  renderedSeconds?: number
}

export interface ShortsInputPayload {
  topic?: string
  seconds?: number
  voiceId?: string
  language?: string
  tone?: string
  source?: 'topic' | 'script'
  scriptText?: string
  scenes?: number
  imageStyle?: string
  orientation?: 'portrait' | 'landscape'
  subColor?: string
  musicVolume?: number
  voiceSpeed?: number
  subStyle?: string
  subPosition?: string
  motion?: string
  quality?: number
  music?: string
  transition?: string
  /** 'image' = gambar + Ken Burns; 'video' = video AI Nxbot t2v per scene. */
  visual?: 'image' | 'video'
}

export interface ShortsJob {
  id: number
  status: 'queued' | 'running' | 'done' | 'failed'
  stage: string
  progress: number
  input: ShortsInputPayload
  script: ShortsScript | null
  result_url: string
  error: string
  created_at: string
  updated_at: string
}

export interface ShortsCreateResult {
  job: ShortsJob
  balance: number | null
  deducted: number
  unlimited: boolean
  admin?: boolean
}

function authHeaders(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

async function req<T>(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init?.method || 'GET',
    headers: authHeaders(token),
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as T
}

export async function listShortsVoices(token: string): Promise<ShortsVoice[]> {
  const data = await req<{ voices: ShortsVoice[] }>(token, '/voices')
  return data.voices || []
}

export function createShortsJob(
  token: string,
  input: ShortsInputPayload & { seconds: number; voiceId?: string },
): Promise<ShortsCreateResult> {
  return req<ShortsCreateResult>(token, '/jobs', { method: 'POST', body: input })
}

export function getShortsJob(token: string, id: number): Promise<{ job: ShortsJob }> {
  return req<{ job: ShortsJob }>(token, `/jobs/${id}`)
}

export function listShortsJobs(token: string): Promise<{ jobs: ShortsJob[] }> {
  return req<{ jobs: ShortsJob[] }>(token, '/jobs')
}

export function deleteShortsJob(token: string, id: number): Promise<{ ok: boolean }> {
  return req<{ ok: boolean }>(token, `/jobs/${id}`, { method: 'DELETE' })
}

export function deleteAllShortsJobs(token: string): Promise<{ ok: boolean; deleted: number; kept: number }> {
  return req<{ ok: boolean; deleted: number; kept: number }>(token, '/jobs', { method: 'DELETE' })
}

/**
 * Unduh hasil lewat fetch ber-JWT. Server mengalirkan file (?stream=1)
 * supaya tidak kena CORS/storage eksternal — fetch blob lintas origin
 * ke R2 sebelumnya gagal diam-diam di browser.
 */
export async function downloadShortsVideo(token: string, id: number): Promise<{ url: string; filename: string }> {
  const res = await fetch(`${API}/jobs/${id}/download?stream=1`, { headers: authHeaders(token), redirect: 'follow' })
  if (!res.ok) throw new Error(`Unduhan gagal (HTTP ${res.status})`)
  const blob = await res.blob()
  return { url: URL.createObjectURL(blob), filename: `arkx-short-${id}.mp4` }
}

/** Jumlah gambar/scene otomatis per durasi (sama dengan dashboard Nxbot). */
export function jumlahGambarUntukDurasi(seconds: number): number {
  switch (Number(seconds)) {
    case 15: return 4
    case 30: return 7
    case 45: return 10
    case 60: return 13
    default: return 7
  }
}

/** Script siap simpan sebagai teks (hook, narasi per scene, caption, hashtag). */
export function scriptKeTeks(s: ShortsScript | null): string {
  if (!s) return ''
  const baris = [s.title || 'Shorts', '']
  if (s.hook) baris.push(`HOOK: ${s.hook}`, '')
  s.scenes.forEach((sc, i) => baris.push(`SCENE ${i + 1}: ${sc.narration}`, `  Visual: ${sc.imagePrompt}`, ''))
  if (s.caption) baris.push(`CAPTION: ${s.caption}`)
  if (s.hashtags) baris.push(`HASHTAGS: ${s.hashtags}`)
  return baris.join('\n').trim() + '\n'
}
