// ─── Klien ARKX Shorts Studio (ARKX Nxbot) ────────────────────────────────
// Semua lewat relay same-origin /api/shorts dengan JWT sesi member. Pipeline
// berjalan di server, jadi halaman cukup poll GET /jobs/:id.

const API = '/api/shorts'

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
  voiceSpeed?: number
  subStyle?: string
  subPosition?: string
  motion?: 'auto' | 'none'
  quality?: number
  music?: 'auto' | 'none'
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
  input: ShortsInputPayload & { seconds: number; voiceId: string },
): Promise<ShortsCreateResult> {
  return req<ShortsCreateResult>(token, '/jobs', { method: 'POST', body: input })
}

export function getShortsJob(token: string, id: number): Promise<{ job: ShortsJob }> {
  return req<{ job: ShortsJob }>(token, `/jobs/${id}`)
}

export function listShortsJobs(token: string): Promise<{ jobs: ShortsJob[] }> {
  return req<{ jobs: ShortsJob[] }>(token, '/jobs')
}

/** Unduh hasil lewat fetch ber-JWT (link langsung butuh header Authorization). */
export async function downloadShortsVideo(token: string, id: number): Promise<{ url: string; filename: string }> {
  const res = await fetch(`${API}/jobs/${id}/download`, { headers: authHeaders(token), redirect: 'follow' })
  if (!res.ok) throw new Error(`Unduhan gagal (HTTP ${res.status})`)
  const blob = await res.blob()
  return { url: URL.createObjectURL(blob), filename: `arkx-short-${id}.mp4` }
}
