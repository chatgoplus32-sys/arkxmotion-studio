// ─── Klien ARKX Muller ─────────────────────────────────────────────────────
// Server-managed: generate memakai kunci server lewat relay same-origin
// /api/public/muller setelah wallet member dipotong sebesar harga live
// Muller (1 Kredit = Rp1). Kunci member sendiri (providerManager) tetap
// diterima relay apa adanya. Katalog model dinamis dari GET /models, jadi
// UI tidak menyimpan snapshot yang bisa basi.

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
  images: { min: number; max: number }
  video: { required: boolean; maxSeconds: number }
  audio: { required: boolean; maxSeconds: number }
} {
  const raw = m?.raw || {}
  const ambil = (v: unknown): string[] =>
    daftar(v).map((x) => String(typeof x === 'object' && x ? (x.id ?? x.value ?? x.name ?? '') : x)).filter(Boolean)
  const nums = (v: unknown): number[] =>
    daftar(v).map((x) => Number(typeof x === 'object' && x ? (x.duration ?? x.value ?? x.seconds) : x)).filter((n) => Number.isFinite(n) && n > 0)
  const batas = (v: any, medan: string[]) => {
    const o = typeof v === 'object' && v ? v : {}
    const angka = (k: string) => {
      for (const f of medan) { const n = Number(o?.[`${k}_${f}`] ?? o?.[f]); if (Number.isFinite(n)) return n }
      return 0
    }
    return { o, angka }
  }
  const img = batas(raw.images, ['min', 'max'])
  const vid = batas(raw.video, ['min_seconds', 'max_seconds'])
  const aud = batas(raw.audio, ['max_seconds'])
  const wajibVideo = raw.video === true || Number(vid.o?.min_seconds) > 0 || vid.angka('min') > 0
  const wajibAudio = raw.audio === true || Number(aud.o?.min_seconds) > 0 || aud.angka('min') > 0
  return {
    modes: ambil(raw.modes ?? raw.mode),
    durations: [...new Set(nums(raw.durations ?? raw.duration))],
    resolutions: ambil(raw.resolutions ?? raw.resolution),
    aspects: ambil(raw.aspects ?? raw.aspect_ratio ?? raw.aspectRatios),
    images: { min: img.angka('min') || 0, max: img.angka('max') || 0 },
    video: { required: wajibVideo, maxSeconds: vid.angka('max') || 0 },
    audio: { required: wajibAudio, maxSeconds: aud.angka('max') || 0 },
  }
}

/** Progres task (antrean/render) untuk ditampilkan ke user. */
export function mullerProgress(data: any): string {
  const d = data?.data ?? data
  const p = d?.progress
  if (!p) return ''
  const stage = String(p.stage || '')
  if (stage === 'waiting') return `Menunggu antrean${p.queue_ahead ? ` (${p.queue_ahead} di depan)` : ''}`
  if (stage === 'rendering') return `Merender${p.percent ? ` ${p.percent}%` : ''}`
  return stage || 'Diproses'
}

/** ID task dari jawaban POST /tasks (beberapa bentuk field). */
export function mullerTaskId(data: any): string {
  const d = data?.data ?? data
  return String(d?.id || d?.task_id || d?.taskId || d?.task?.id || '').trim()
}

/** URL hasil dari jawaban GET /tasks/{id}. */
/** Biaya & refund dari respons task (0 bila tidak ada). */
export function mullerBiaya(data: any): { cost: number; refunded: number } {
  const d = data?.data ?? data
  return { cost: Number(d?.cost) || 0, refunded: Number(d?.refunded) || 0 }
}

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

async function req<T>(key: string, path: string, init?: { method?: string; body?: unknown; chargeId?: number }): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init?.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : { 'X-App-Token': useAuthStore.getState().token || '' }),
      ...(init?.chargeId ? { 'X-Provider-Charge': String(init.chargeId) } : {}),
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

export function mullerBalance(key: string): Promise<any> {
  return req<any>(key, '/balance')
}

export function mullerCreateTask(key: string, body: Record<string, unknown>, chargeId?: number): Promise<any> {
  return req<any>(key, '/tasks', { method: 'POST', body, chargeId })
}

/** Saldo wallet ARKX Muller milik member (Rupiah/Kredit). */
export async function mullerWallet(token: string): Promise<{ balance: number }> {
  const res = await fetch('/api/muller/balance', { headers: { Authorization: `Bearer ${token}` } })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { balance: number }
}

/** Potong wallet dari harga live Muller (mode/durasi/resolusi ikut). */
export async function mullerDeduct(
  token: string,
  input: { model: string; mode?: string; duration?: number; resolution?: string; mediaSeconds?: number },
): Promise<{ usage_id: number; deducted: number; balance: number }> {
  const res = await fetch('/api/muller/deduct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { usage_id: number; deducted: number; balance: number }
}

/** Kembalikan tiket yang belum sempat jadi job. */
export async function mullerRefund(token: string, usageId: number): Promise<void> {
  await fetch('/api/muller/refund', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ usage_id: usageId }),
  }).catch(() => undefined)
}

export function mullerTask(key: string, id: string): Promise<any> {
  return req<any>(key, `/tasks/${encodeURIComponent(id)}`)
}

export function mullerLedger(key: string): Promise<any> {
  return req<any>(key, '/ledger')
}
