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

/** Metadata satu mode dari GET /models (bentuk asli: modes[] berisi objek
 *  {mode,label,prompt,images{min,max},video{required,min_seconds,max_seconds},
 *  audio{required,max_seconds},variants[]}). */
export interface MullerModeMeta {
  mode: string
  label: string
  prompt: 'required' | 'optional' | 'not_used'
  images: { min: number; max: number }
  video: { required: boolean; minSeconds: number; maxSeconds: number }
  audio: { required: boolean; maxSeconds: number }
}

export function mullerModes(m: MullerModel | null | undefined): MullerModeMeta[] {
  const raw = m?.raw || {}
  const arr = daftar(raw.modes ?? raw.mode)
  return arr.map((x: any) => {
    if (typeof x === 'string') {
      return { mode: x, label: x, prompt: 'optional' as const, images: { min: 0, max: 0 }, video: { required: false, minSeconds: 0, maxSeconds: 0 }, audio: { required: false, maxSeconds: 0 } }
    }
    const o = x || {}
    const mode = String(o.mode ?? o.id ?? o.value ?? o.name ?? '')
    const img = o.images && typeof o.images === 'object' ? o.images : {}
    const vid = o.video && typeof o.video === 'object' ? o.video : null
    const aud = o.audio && typeof o.audio === 'object' ? o.audio : null
    const promptRaw = String(o.prompt ?? 'optional')
    return {
      mode,
      label: String(o.label ?? mode),
      prompt: (promptRaw === 'required' || promptRaw === 'not_used' ? promptRaw : 'optional') as MullerModeMeta['prompt'],
      images: { min: Number(img.min) || 0, max: Number(img.max) || 0 },
      video: {
        required: vid ? vid.required === true || Number(vid.min_seconds) > 0 : o.video === true,
        minSeconds: vid ? Number(vid.min_seconds) || 0 : 0,
        maxSeconds: vid ? Number(vid.max_seconds) || 0 : 0,
      },
      audio: {
        required: aud ? aud.required === true || Number(aud.min_seconds) > 0 : o.audio === true,
        maxSeconds: aud ? Number(aud.max_seconds) || 0 : 0,
      },
    }
  }).filter((x) => !!x.mode)
}

/** Meta mode terpilih (atau default_mode model, atau mode pertama). */
export function mullerModeMeta(m: MullerModel | null | undefined, mode?: string): MullerModeMeta | null {
  const modes = mullerModes(m)
  if (!modes.length) return null
  const want = mode || String(m?.raw?.default_mode || '') || modes[0].mode
  return modes.find((x) => x.mode === want) || modes[0]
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
    daftar(v).map((x) => String(typeof x === 'object' && x ? (x.id ?? x.value ?? x.name ?? x.mode ?? '') : x)).filter(Boolean)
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
  const modeList = mullerModes(m)
  const img = batas(raw.images, ['min', 'max'])
  const vid = batas(raw.video, ['min_seconds', 'max_seconds'])
  const aud = batas(raw.audio, ['max_seconds'])
  const wajibVideoLama = raw.video === true || Number(vid.o?.min_seconds) > 0 || vid.angka('min') > 0
  const wajibAudioLama = raw.audio === true || Number(aud.o?.min_seconds) > 0 || aud.angka('min') > 0
  // Durasi gabungan: field lama + variants per mode (bentuk asli) + default_duration.
  const durasiVariants: number[] = []
  for (const md of daftar(raw.modes)) {
    if (md && typeof md === 'object') {
      for (const v of daftar(md.variants)) {
        const d = Number((v as any)?.duration)
        if (Number.isFinite(d) && d > 0) durasiVariants.push(d)
      }
    }
  }
  const defaultDurasi = Number(raw.default_duration)
  return {
    modes: modeList.length ? modeList.map((x) => x.mode) : ambil(raw.modes ?? raw.mode),
    durations: [...new Set([...nums(raw.durations ?? raw.duration), ...durasiVariants, ...(Number.isFinite(defaultDurasi) && defaultDurasi > 0 ? [defaultDurasi] : [])])],
    resolutions: ambil(raw.resolutions ?? raw.resolution),
    aspects: ambil(raw.aspect_ratios ?? raw.aspect_ratio ?? raw.aspects ?? raw.aspectRatios),
    images: modeList.length ? modeList[0].images : { min: img.angka('min') || 0, max: img.angka('max') || 0 },
    video: {
      required: modeList.length ? modeList.some((x) => x.video.required) : wajibVideoLama,
      maxSeconds: modeList.length ? Math.max(0, ...modeList.map((x) => x.video.maxSeconds)) : (vid.angka('max') || 0),
    },
    audio: {
      required: modeList.length ? modeList.some((x) => x.audio.required) : wajibAudioLama,
      maxSeconds: modeList.length ? Math.max(0, ...modeList.map((x) => x.audio.maxSeconds)) : (aud.angka('max') || 0),
    },
  }
}

/** Keluarga model untuk pengelompokan UI (Kling, Seedance, Wan, …).
 *  Urutan aturan penting: motion/lipsync/upscale dicek sebelum brand,
 *  karena ada id gabungan seperti `kling-mc-*` dan `wan-motion-*`. */
const MULLER_FAMILY_RULES: Array<[RegExp, string, string]> = [
  [/^(mc-|motion-control|muller-motion|motion-pro|betamotion)|kling-mc|wan-motion/, 'motion', 'Motion Control'],
  [/lipsync|lip-sync/, 'lipsync', 'Lip Sync'],
  [/upscale|video-upscaler/, 'upscale', 'Upscale'],
  [/face-swap/, 'face-swap', 'Face Swap'],
  // Musik (Lyria, kind=audio/per_song sejak 2026-12-14) — sebelum brand lain.
  [/^lyria/, 'lyria', 'Lyria / Musik'],
  [/^kling/, 'kling', 'Kling'],
  [/^seedance/, 'seedance', 'Seedance'],
  [/^wan-/, 'wan', 'Wan'],
  [/^veo/, 'veo', 'Veo'],
  [/^minimax/, 'minimax', 'MiniMax'],
  // Keluarga baru katalog Des 2026 (MAGI-2 16 Des; HappyHorse/Agnes/PixVerse/
  // Genjutsu/Hailuo/LTX menyusul) — tanpa aturan ini semuanya jatuh ke Lainnya.
  // ^magi di-anchor supaya tidak menangkap "imagine" (grok-imagine-*).
  [/^magi/, 'magi', 'MAGI'],
  [/^happyhorse/, 'happyhorse', 'HappyHorse'],
  [/^happywan/, 'happywan', 'HappyWan'],
  [/^agnes/, 'agnes', 'Agnes'],
  [/^pixverse/, 'pixverse', 'PixVerse'],
  [/^genjutsu/, 'genjutsu', 'Genjutsu'],
  [/^hailuo/, 'hailuo', 'Hailuo'],
  [/^ltx/, 'ltx', 'LTX'],
  [/^grok/, 'grok', 'Grok'],
  [/^omni/, 'omni', 'Omni'],
  [/^muse/, 'muse', 'Muse'],
  [/^nano-banana/, 'nano', 'Nano Banana'],
  [/^gpt-image/, 'gpt-image', 'GPT Image'],
  [/^seedream/, 'seedream', 'Seedream'],
]

export interface MullerFamily { key: string; label: string; count: number }

export function mullerFamily(m: MullerModel | null | undefined): { key: string; label: string } {
  const id = String(m?.id || '').toLowerCase()
  const name = String(m?.name || m?.raw?.name || '').toLowerCase()
  for (const [re, key, label] of MULLER_FAMILY_RULES) {
    if (re.test(id) || re.test(name)) return { key, label }
  }
  return { key: 'lain', label: 'Lainnya' }
}

/** Daftar keluarga (dengan jumlah model) untuk chip filter, terbanyak dulu. */
export function mullerFamilies(list: MullerModel[]): MullerFamily[] {
  const map = new Map<string, MullerFamily>()
  for (const m of list) {
    const f = mullerFamily(m)
    const row = map.get(f.key) || { ...f, count: 0 }
    row.count++
    map.set(f.key, row)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export type MullerKategori = 'gambar' | 'video' | 'motion' | 'lipsync' | 'upscale-foto' | 'upscale-video' | 'face-swap' | 'musik'

/**
 * Kategori penempatan fitur Muller di ARKX (sesuai situs & katalog resmi):
 * gambar → Edit Image, video → Image to Video, motion → Motion Control,
 * lipsync → menu Lip Sync, upscale-* → halaman upscale/edit masing-masing,
 * musik → seksi Lyria di halaman musik (hasil MP3, bukan video).
 */
export function mullerKategori(m: MullerModel | null | undefined): MullerKategori {
  const id = String(m?.id || '').toLowerCase()
  const name = String(m?.name || m?.raw?.name || '').toLowerCase()
  const kind = String(m?.kind || m?.raw?.kind || '').toLowerCase()
  // Musik dicek paling awal: kind=audio / billing=per_song (Lyria) dulu jatuh
  // ke 'video' sehingga muncul di Image to Video dengan form yang salah.
  if (kind === 'audio' || String(m?.raw?.billing || '') === 'per_song' || id.startsWith('lyria')) return 'musik'
  if (/lipsync|lip-sync|lip sync/.test(id) || /lipsync|lip-sync/.test(name)) return 'lipsync'
  if (id.includes('upscaler')) return 'upscale-video'
  if (kind === 'image' && id.startsWith('upscale')) return 'upscale-foto'
  if (id === 'face-swap') return 'face-swap'
  if (
    id === 'muller-motion' || id.includes('motion-control') || id.startsWith('mc-') || id.startsWith('mc_')
    || id.includes('mc-kling') || id.includes('kling-mc') || id.includes('betamotion')
    || id.includes('motion-pro') || id.startsWith('wan-motion')
  ) return 'motion'
  if (kind === 'image') return 'gambar'
  if (kind === 'video') return 'video'
  const modes = mullerModes(m)
  if (modes.some((x) => x.audio.required)) return 'lipsync'
  if (modes.some((x) => x.video.required) && modes.every((x) => x.images.max <= 1)) return 'motion'
  if (String(m?.raw?.billing || '') === 'per_image') return 'gambar'
  return 'video'
}

/** Model sedang bisa diorder (status katalog bukan 'unavailable'). */
export function mullerTersedia(m: MullerModel | null | undefined): boolean {
  return String(m?.raw?.status || 'available') !== 'unavailable'
}

/** Harga variant termurah untuk label menu (0 bila tidak ada variant berharga). */
export function mullerHargaMulai(m: MullerModel | null | undefined): number {
  const raw = m?.raw || {}
  let best = 0
  for (const md of daftar(raw.modes)) {
    if (!md || typeof md !== 'object') continue
    for (const v of daftar(md.variants)) {
      const harga = Number((v as any)?.price)
      if (Number.isFinite(harga) && harga > 0 && ((v as any)?.available !== false)) {
        if (!best || harga < best) best = harga
      }
    }
  }
  return best
}

/** Batas prompt API Muller (naik 5.000 → 20.000 sejak 2026-12-10; sebagian
 *  model punya batas mesin lebih kecil dan ditolak upstream tanpa potongan). */
export const MULLER_PROMPT_MAX = 20_000
/** Batas lirik model musik Lyria (karakter). */
export const MULLER_LYRICS_MAX = 3_500

function variantCocok(v: any, duration?: number, resolution?: string): boolean {
  if (v?.available === false) return false
  if (duration != null && Number(v?.duration) !== Number(duration)) return false
  // Resolusi katalog tidak konsisten kapitalnya ('1k' vs label '1K').
  if (resolution && String(v?.resolution || '').toLowerCase() !== resolution.toLowerCase()) return false
  return true
}

/** Harga variant yang cocok dengan mode/durasi/resolusi (0 bila tidak ada). */
export function mullerVariantPrice(
  m: MullerModel | null | undefined,
  mode?: string,
  duration?: number,
  resolution?: string,
): number {
  const raw = m?.raw || {}
  let best = 0
  for (const md of daftar(raw.modes)) {
    if (!md || typeof md !== 'object') continue
    if (mode && String(md.mode) !== mode) continue
    for (const v of daftar(md.variants)) {
      if (!variantCocok(v, duration, resolution)) continue
      const harga = Number((v as any)?.price)
      if (Number.isFinite(harga) && harga > 0 && (!best || harga < best)) best = harga
    }
  }
  return best
}

/**
 * Jenis harga variant terpilih: 'estimate' berarti angka yang ditampilkan
 * adalah perkiraan (±) — ditahan saat order lalu di-settle dari pemakaian
 * nyata upstream (kelebihan kembali, kekurangan ditagih). UI wajib
 * menampilkannya dengan ±, bukan sebagai harga pasti.
 */
export function mullerVariantPriceType(
  m: MullerModel | null | undefined,
  mode?: string,
  duration?: number,
  resolution?: string,
): 'estimate' | 'fixed' | '' {
  const raw = m?.raw || {}
  for (const md of daftar(raw.modes)) {
    if (!md || typeof md !== 'object') continue
    if (mode && String(md.mode) !== mode) continue
    for (const v of daftar(md.variants)) {
      if (!variantCocok(v, duration, resolution)) continue
      const t = String((v as any)?.price_type || '')
      if (t === 'estimate' || t === 'fixed') return t
    }
  }
  const modelType = String(raw.price_type || '')
  return modelType === 'estimate' || modelType === 'fixed' ? modelType : ''
}

/** Model berharga perkiraan (untuk label ± di daftar model). */
export function mullerEstimate(m: MullerModel | null | undefined): boolean {
  if (String(m?.raw?.price_type || '') === 'estimate') return true
  return mullerVariantPriceType(m) === 'estimate'
}

/** Pilihan durasi/resolusi untuk satu mode (dari variants katalog). */
export function mullerModeOptions(
  m: MullerModel | null | undefined,
  mode?: string,
): { durations: number[]; resolutions: string[] } {
  const raw = m?.raw || {}
  const modes = daftar(raw.modes)
  const kumpul = (list: any[]) => {
    const durations = new Set<number>()
    const resolutions = new Set<string>()
    for (const md of list) {
      if (!md || typeof md !== 'object') continue
      for (const v of daftar(md.variants)) {
        const d = Number((v as any)?.duration)
        if (Number.isFinite(d) && d > 0) durations.add(d)
        const r = String((v as any)?.resolution || '')
        if (r) resolutions.add(r)
      }
    }
    return { durations: [...durations].sort((a, b) => a - b), resolutions: [...resolutions] }
  }
  const target = modes.find((md) => String((md as any)?.mode) === (mode || String(raw.default_mode || ''))) || modes[0]
  const own = target ? kumpul([target]) : { durations: [] as number[], resolutions: [] as string[] }
  if (own.durations.length && own.resolutions.length) return own
  const all = kumpul(modes)
  return {
    durations: own.durations.length ? own.durations : all.durations,
    resolutions: own.resolutions.length ? own.resolutions : all.resolutions,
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
  const url = out?.url || out?.video_url || out?.image_url || out?.audio_url
    || d?.output_url || d?.result_url || d?.video_url || d?.image_url || d?.audio_url || d?.url || ''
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

/**
 * Pesan error Muller yang bisa ditindak. `insufficient_balance` datang dari
 * AKUN MULLER DI SERVER (satuan Kredit) — bukan wallet Rp member — dan model
 * video-acuan ditagih per detik video acuan (minimal 4 detik), jadi saldo bisa
 * "ada" tapi tidak cukup untuk satu task. Dijelaskan supaya tidak bingung.
 */
export function mullerPesanError(pesan: string, code: string): string {
  const dasar = code && !pesan.includes(code) ? `${pesan} (kode: ${code})` : pesan
  if (code !== 'insufficient_balance') return dasar
  return `${dasar} Saldo yang kurang adalah saldo akun ARKX Muller di server (Kredit), bukan saldo wallet Rp Anda. `
    + 'Model video acuan ditagih per detik video acuan (minimal 4 detik) — perpendek video acuan, turunkan resolusi, atau top up akun Muller server.'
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
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      // Selalu sertakan identitas app (bila login): relay memakainya untuk
      // notifikasi Telegram generate, termasuk saat memakai key pribadi.
      ...(useAuthStore.getState().token ? { 'X-App-Token': useAuthStore.getState().token } : {}),
      ...(init?.chargeId ? { 'X-Provider-Charge': String(init.chargeId) } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) {
    const pesan = (typeof data?.error === 'string' ? data.error : data?.error?.message) || `HTTP ${res.status}`
    const code = String(data?.error?.code ?? data?.data?.error?.code ?? data?.error_code ?? '')
    throw new Error(mullerPesanError(pesan, code))
  }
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
export async function mullerWallet(token: string): Promise<{ balance: number; server_key?: { available: boolean; reason?: string } }> {
  const res = await fetch('/api/muller/balance', { headers: { Authorization: `Bearer ${token}` } })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { balance: number; server_key?: { available: boolean; reason?: string } }
}

/**
 * Potong wallet dari harga live Muller (mode/durasi/resolusi ikut).
 * Model per_second: kirim `mediaUrl` (URL media acuan yang sudah diunggah)
 * — server mengukur durasinya sendiri; detik dari klien tidak ditagih.
 */
export async function mullerDeduct(
  token: string,
  input: { model: string; mode?: string; duration?: number; resolution?: string; mediaUrl?: string },
): Promise<{ usage_id: number; deducted: number; balance: number; estimate?: boolean; label?: string; media_seconds?: number }> {
  const res = await fetch('/api/muller/deduct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { usage_id: number; deducted: number; balance: number; estimate?: boolean; label?: string; media_seconds?: number }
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

/** Poll satu task Muller sampai selesai/gagal (dipakai semua halaman fitur). */
export async function pollMullerTask(
  id: string,
  opts?: { signal?: AbortSignal; onStatus?: (text: string, pct: number, raw: any) => void; intervalMs?: number; timeoutMs?: number },
): Promise<{ url: string; raw: any }> {
  const interval = opts?.intervalMs ?? 4000
  const timeout = opts?.timeoutMs ?? 120 * 60_000
  const mulai = Date.now()
  for (;;) {
    if (opts?.signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError')
    let st: any = null
    try {
      st = await mullerTask('', id)
    } catch (e: any) {
      // Gangguan sesaat saat polling tidak boleh menggagalkan task yang berjalan.
      if (Date.now() - mulai > timeout) throw e
      opts?.onStatus?.(`Mengecek status… (${e?.message || 'jaringan'})`, 0, null)
      await new Promise((r) => setTimeout(r, interval))
      continue
    }
    const status = mullerStatus(st)
    const d = st?.data ?? st
    const pct = Number(d?.progress?.percent) || 0
    opts?.onStatus?.(mullerProgress(st) || (status === 'processing' ? 'Diproses Muller…' : status), pct, st)
    if (status === 'success') {
      const url = mullerOutputUrl(st)
      if (url) return { url, raw: st }
    }
    if (status === 'failed') {
      const err: any = new Error(mullerError(st) || 'Task Muller gagal di server provider')
      err.mullerRaw = st
      throw err
    }
    if (Date.now() - mulai > timeout) throw new Error('Batas waktu pantau status habis — hasil bisa dicek di riwayat generate')
    await new Promise((r) => setTimeout(r, interval))
  }
}

/** Durasi media (detik) dari file lokal — untuk tarif per detik (motion/lipsync/upscale). */
export function deteksiDurasiMedia(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const el = document.createElement(file.type.startsWith('video') ? 'video' : 'audio') as HTMLMediaElement
    const selesai = (v: number | null) => {
      URL.revokeObjectURL(url)
      resolve(v)
    }
    const timer = setTimeout(() => selesai(null), 10_000)
    el.preload = 'metadata'
    el.onloadedmetadata = () => {
      clearTimeout(timer)
      selesai(Number.isFinite(el.duration) ? el.duration : null)
    }
    el.onerror = () => {
      clearTimeout(timer)
      selesai(null)
    }
    el.src = url
  })
}

/** Potong wallet untuk satu ambil data riset (300 Kredit, kelipatan utk video multi-call). */
export async function mullerResearchDeduct(
  token: string,
  amount = 300,
): Promise<{ usage_id: number; deducted: number; balance: number }> {
  const res = await fetch('/api/muller/deduct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: 'riset', research: true, amount }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { usage_id: number; deducted: number; balance: number }
}

/** Panggil endpoint Riset TikTok Shop lewat relay (kunci server). */
export function mullerResearch(
  key: string,
  path: string,
  opts?: { method?: string; params?: Record<string, string | number | undefined>; body?: unknown; chargeId?: number },
): Promise<any> {
  const qs = opts?.params
    ? '?' + Object.entries(opts.params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : ''
  return req<any>(key, `/research${path}${qs}`, { method: opts?.method, body: opts?.body, chargeId: opts?.chargeId })
}

// ─── Video Faceless & Motion Grafis (naskah dulu, bayar setelah setuju) ────
// Layanan komposit Muller, bukan model /tasks: options → scripts (naskah
// gratis) → revise (gratis terbatas) → approve (Kredit dipotong sebesar
// price draft, render ±2–4 menit) → GET status completed/failed (gagal =
// Kredit kembali otomatis). Bentuk options upstream bisa berubah, jadi
// normalisasi di sini defensif: array/map, label/sample/extra price dibaca
// dari beberapa nama field yang masuk akal, harga pasti selalu price draft.

export type MullerScriptService = 'faceless' | 'motion'

export interface MullerScriptChoice {
  value: string
  label: string
  sample?: string
  samplePoster?: string
  extraPrice?: number
  voices?: string[]
}

function pilihanDari(v: unknown): MullerScriptChoice[] {
  if (Array.isArray(v)) {
    return v.map((x: any): MullerScriptChoice => (typeof x === 'string'
      ? { value: x, label: x }
      : {
          value: String(x?.value ?? x?.id ?? x?.key ?? x?.name ?? ''),
          label: String(x?.label ?? x?.name ?? x?.title ?? x?.value ?? x?.id ?? ''),
          sample: x?.sample || x?.sample_url || x?.sample_video || x?.preview || x?.preview_url || undefined,
          samplePoster: x?.sample_poster || x?.poster || undefined,
          extraPrice: Number(x?.extra_price ?? x?.style_extra_price) || undefined,
          voices: Array.isArray(x?.voices_for_style) ? x.voices_for_style.map(String) : undefined,
        })).filter((x) => !!x.value)
  }
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, any>).map(([value, x]: [string, any]): MullerScriptChoice => ({
      value,
      label: String((x && typeof x === 'object' ? x.label ?? x.name ?? x.title : x) || value),
      sample: x?.sample || x?.sample_url || x?.sample_video || x?.preview || x?.preview_url || undefined,
      samplePoster: x?.sample_poster || x?.poster || undefined,
      extraPrice: Number(x?.extra_price ?? x?.style_extra_price) || undefined,
      voices: Array.isArray(x?.voices_for_style) ? x.voices_for_style.map(String) : undefined,
    }))
  }
  return []
}

export interface MullerScriptOptions {
  types: MullerScriptChoice[]
  styles: MullerScriptChoice[]
  ais: MullerScriptChoice[]
  voices: MullerScriptChoice[]
  durations: number[]
  newsContext: { extraPrice: Record<string, number>; stylesNotSupported: string[] } | null
  raw: any
}

/** Normalisasi GET /{faceless,motion}/options (bentuk upstream defensif). */
export function normalizeMullerScriptOptions(data: any): MullerScriptOptions {
  const d = data?.data ?? data ?? {}
  const nc = d.news_context && typeof d.news_context === 'object' ? d.news_context : null
  const extra: Record<string, number> = {}
  if (nc) {
    if (typeof nc.extra_price === 'number') extra['*'] = nc.extra_price
    else if (nc.extra_price && typeof nc.extra_price === 'object') {
      for (const [k, v] of Object.entries(nc.extra_price)) extra[k] = Number(v) || 0
    }
  }
  const durations = daftar(d.durations ?? d.duration)
    .map((x: any) => Number(typeof x === 'object' && x ? x.duration ?? x.value : x))
    .filter((n: number) => [30, 60, 120].includes(n))
  return {
    types: pilihanDari(d.types ?? d.type),
    styles: pilihanDari(d.styles ?? d.style),
    ais: pilihanDari(d.ai ?? d.ais ?? d.ai_models ?? d.models),
    voices: pilihanDari(d.voices ?? d.voice),
    durations: durations.length ? [...new Set(durations)].sort((a, b) => a - b) : [30, 60, 120],
    newsContext: nc
      ? { extraPrice: extra, stylesNotSupported: daftar(nc.styles_not_supported).map(String) }
      : null,
    raw: d,
  }
}

/**
 * Harga perkiraan sebelum naskah dibuat, dari options live. Bentuk prices
 * upstream dicoba beberapa pola ({durasi:{ai:harga}}, {ai:{durasi:harga}},
 * baris array). 0 = tidak terbaca — UI menampilkan harga pasti dari price
 * draft sesudah naskah jadi, bukan mengarang angka.
 */
export function mullerScriptHargaOptions(options: any, duration: number, ai: string): number {
  const d = options?.raw ?? options?.data ?? options ?? {}
  const sumber = d.prices ?? d.pricing ?? d.price ?? d.tarif
  const angka = (v: unknown) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  }
  if (Array.isArray(sumber)) {
    for (const row of sumber) {
      if (Number(row?.duration) === duration && String(row?.ai ?? row?.model ?? '') === ai) {
        const p = angka(row?.price ?? row?.cost)
        if (p) return p
      }
    }
    return 0
  }
  if (sumber && typeof sumber === 'object') {
    return angka(sumber[String(duration)]?.[ai])
      || angka(sumber[ai]?.[String(duration)])
      || angka(sumber[`${duration}_${ai}`])
      || angka(sumber[duration])
      || 0
  }
  return 0
}

/** Harga Faceless terverifikasi live 2026-12-18 (cadangan bila options
 *  tidak memuat tabel harga; price draft tetap yang ditagih). */
export const MULLER_FACELESS_HARGA: Record<number, Record<string, number>> = {
  30: { gemini: 1000, haiku: 1000, sonnet: 1500, opus: 2000 },
  60: { gemini: 1500, haiku: 1500, sonnet: 2000, opus: 2500 },
  120: { gemini: 2500, haiku: 2500, sonnet: 3000, opus: 3500 },
}

export interface MullerScriptDraft {
  id: string
  status: string
  price: number
  lines: string[]
  freeRevisionsLeft: number | null
  videoUrl: string
  caption: string
  hashtags: string[]
  error: string
  errorCode: string
  raw: any
}

/** Normalisasi jawaban scripts/revise/approve/status kedua layanan. */
export function normalizeMullerScript(data: any): MullerScriptDraft {
  const d = data?.data ?? data ?? {}
  const scriptRaw = d.script ?? d.lines ?? d.scenes ?? d.naskah
  const lines = (Array.isArray(scriptRaw) ? scriptRaw : [])
    .map((x: any) => String(typeof x === 'string' ? x : x?.text ?? x?.narration ?? x?.narasi ?? x?.line ?? x?.caption ?? '').trim())
    .filter(Boolean)
  const hashtagsRaw = d.hashtags ?? d.tags
  const hashtags = (Array.isArray(hashtagsRaw) ? hashtagsRaw.map(String) : String(hashtagsRaw || '').split(/\s+/))
    .map((h) => h.trim()).filter(Boolean)
  const videoUrl = String(
    d.video_url ?? d.output_url ?? d.result_url
    ?? d.output?.url ?? d.output?.video_url ?? d.result?.url ?? d.url ?? '',
  )
  const errorCode = String(d.error?.code ?? data?.error?.code ?? d.error_code ?? data?.error_code ?? '')
  const errorPesan = String(typeof d.error === 'string' ? d.error : d.error?.message ?? d.message ?? '')
  return {
    id: String(d.id ?? d.script_id ?? ''),
    status: String(d.status || '').toLowerCase(),
    price: Number(d.price ?? d.cost) > 0 ? Math.round(Number(d.price ?? d.cost)) : 0,
    lines,
    freeRevisionsLeft: d.free_revisions_left === undefined || d.free_revisions_left === null
      ? null : Number(d.free_revisions_left),
    videoUrl: /^https?:\/\//i.test(videoUrl) ? videoUrl : '',
    caption: String(d.caption || ''),
    hashtags,
    // error.code upstream ikut ditampilkan bersama pesan supaya sebab gagal
    // render terlihat member/operator, bukan pesan generik saja.
    error: errorPesan && errorCode && !errorPesan.includes(errorCode)
      ? `${errorPesan} (kode: ${errorCode})`
      : errorPesan,
    errorCode,
    raw: d,
  }
}

export function mullerScriptOptions(service: MullerScriptService): Promise<any> {
  return req<any>('', `/${service}/options`)
}

export function mullerCreateScript(service: MullerScriptService, body: Record<string, unknown>): Promise<any> {
  return req<any>('', `/${service}/scripts`, { method: 'POST', body })
}

export function mullerReviseScript(service: MullerScriptService, id: string, instruction: string): Promise<any> {
  return req<any>('', `/${service}/scripts/${encodeURIComponent(id)}/revise`, { method: 'POST', body: { instruction } })
}

export function mullerApproveScript(service: MullerScriptService, id: string, chargeId?: number): Promise<any> {
  return req<any>('', `/${service}/scripts/${encodeURIComponent(id)}/approve`, { method: 'POST', body: { send_to_telegram: false }, chargeId })
}

export function mullerScriptStatus(service: MullerScriptService, id: string): Promise<any> {
  return req<any>('', `/${service}/${encodeURIComponent(id)}`)
}

/**
 * Potong wallet Muller sebesar price draft (harga ditentukan server dari
 * draft tercatat, bukan angka dari browser). Tiket hasil hanya sah untuk
 * approve draft ini.
 */
export async function mullerScriptDeduct(
  token: string,
  service: MullerScriptService,
  scriptId: string,
): Promise<{ usage_id: number; deducted: number; balance: number }> {
  const res = await fetch('/api/muller/deduct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: `muller-${service}`, script_service: service, script_id: scriptId }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as { usage_id: number; deducted: number; balance: number }
}
