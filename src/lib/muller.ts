// ─── Klien ARKX Muller (BYOK) ──────────────────────────────────────────────
// API key Muller milik member dibaca dari providerManager (localStorage) dan
// dikirim lewat relay same-origin /api/public/muller. Katalog model dinamis
// dari GET /models, jadi UI tidak menyimpan snapshot yang bisa basi.

import { useAuthStore } from '@/stores/authStore'

const API = '/api/public/muller'

export interface MullerModel {
  id: string
  name?: string
  kind?: string
  raw: Record<string, any>
}

function daftar(v: unknown): any[] {
  return Array.isArray(v) ? v : []
}

/** Normalisasi respons /models yang bentuknya bisa array polos atau dibungkus. */
export function normalizeMullerModels(data: any): MullerModel[] {
  const arr = Array.isArray(data) ? data
    : daftar(data?.models).length ? data.models
      : daftar(data?.data).length ? data.data
        : daftar(data?.data?.models)
  return arr
    .map((m: any): MullerModel => (typeof m === 'string'
      ? { id: m, raw: { id: m } }
      : {
          id: String(m?.id || m?.model || m?.slug || ''),
          name: m?.name || m?.label || undefined,
          kind: m?.kind || m?.type || m?.category || undefined,
          raw: m || {},
        }))
    .filter((m) => !!m.id)
}

/** Opsi pilihan model (mode/durasi/resolusi/aspect) bila disediakan upstream. */
export function mullerModelMeta(m: MullerModel | null | undefined): {
  modes: string[]
  durations: number[]
  resolutions: string[]
  aspects: string[]
} {
  const raw = m?.raw || {}
  const ambil = (v: unknown): string[] =>
    daftar(v).map((x) => String(typeof x === 'object' && x ? (x.id ?? x.value ?? x.name ?? '') : x)).filter(Boolean)
  const nums = (v: unknown): number[] =>
    daftar(v).map((x) => Number(typeof x === 'object' && x ? (x.duration ?? x.value ?? x.seconds) : x)).filter((n) => Number.isFinite(n) && n > 0)
  return {
    modes: ambil(raw.modes ?? raw.mode),
    durations: [...new Set(nums(raw.durations ?? raw.duration))],
    resolutions: ambil(raw.resolutions ?? raw.resolution),
    aspects: ambil(raw.aspects ?? raw.aspect_ratio ?? raw.aspectRatios),
  }
}

/** ID task dari jawaban POST /tasks (beberapa bentuk field). */
export function mullerTaskId(data: any): string {
  const d = data?.data ?? data
  return String(d?.id || d?.task_id || d?.taskId || d?.task?.id || '').trim()
}

/** URL hasil dari jawaban GET /tasks/{id}. */
export function mullerOutputUrl(data: any): string {
  const d = data?.data ?? data
  const out = d?.output ?? d?.result ?? {}
  const url = out?.url || out?.video_url || out?.image_url
    || d?.output_url || d?.result_url || d?.video_url || d?.image_url || d?.url || ''
  return /^https?:\/\//i.test(String(url)) ? String(url) : ''
}

/** Status task dinormalisasi: processing | success | failed. */
export function mullerStatus(data: any): 'processing' | 'success' | 'failed' {
  const d = data?.data ?? data
  const st = String(d?.status ?? d?.task?.status ?? d?.state ?? '').toLowerCase()
  if (['success', 'succeeded', 'completed', 'done', 'finished'].includes(st)) return 'success'
  if (['failed', 'error', 'cancelled', 'canceled', 'timeout'].includes(st)) return 'failed'
  if (mullerOutputUrl(data)) return 'success'
  return 'processing'
}

/** Pesan error task (jika ada). */
export function mullerError(data: any): string {
  const d = data?.data ?? data
  return String(d?.error || d?.message || d?.task?.error || '')
}

async function req<T>(key: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init?.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      // Key member bila ada; selain itu identitas app (admin memakai kunci server).
      ...(key ? { Authorization: `Bearer ${key}` } : { 'X-App-Token': useAuthStore.getState().token || '' }),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as T
}

export function mullerModels(key: string): Promise<any> {
  return req<any>(key, '/models')
}

export function mullerCreateTask(key: string, body: Record<string, unknown>): Promise<any> {
  return req<any>(key, '/tasks', { method: 'POST', body })
}

export function mullerTask(key: string, id: string): Promise<any> {
  return req<any>(key, `/tasks/${encodeURIComponent(id)}`)
}

export function mullerLedger(key: string): Promise<any> {
  return req<any>(key, '/ledger')
}
