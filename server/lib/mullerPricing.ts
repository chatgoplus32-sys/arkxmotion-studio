// ─── Harga live ARKX Muller ─────────────────────────────────────────────────
// Muller menagih per model × mode × durasi × resolusi (video) atau per detik
// media acuan (Muller Motion / Lipsync). Angka resminya ada di GET /pricing
// (publik). Wallet memakai harga itu persis: 1 Kredit = Rp1, tanpa markup.
import { masterKey } from './providerMasterKey.js'

const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface HargaMullerInput {
  model: string
  mode?: string
  duration?: number
  resolution?: string
  /** Durasi video/suara acuan untuk model per-detik. */
  mediaSeconds?: number
}

export type HargaMullerResult =
  | { ok: true; price: number; label: string; unit: string }
  | { ok: false; error: string }

/** Baris harga yang paling cocok: model sama, lalu mode/durasi/resolusi persis. */
export function pilihBarisHarga(rows: any[], input: HargaMullerInput): any | null {
  const kandidat = (rows || []).filter((r) => String(r?.model || '') === input.model)
  if (!kandidat.length) return null
  // Baris tanpa harga (model estimate/tidak tersedia, price null) hanya dipakai
  // bila tidak ada baris berharga sama sekali — hargaMuller akan menolaknya.
  const berharga = kandidat.filter((r) => Number(r?.price) > 0)
  const pool = berharga.length ? berharga : kandidat
  const skor = (r: any): number =>
    (r.mode && input.mode && String(r.mode) === input.mode ? 4 : 0) +
    (r.duration && input.duration && Number(r.duration) === Number(input.duration) ? 4 : 0) +
    (r.resolution && input.resolution && String(r.resolution) === input.resolution ? 4 : 0) +
    (!r.mode ? 1 : 0) + (!r.duration ? 1 : 0) + (!r.resolution ? 1 : 0)
  const skorTerbaik = Math.max(...pool.map(skor))
  // Seri (mis. tier per-detik Muller Motion 250/295 tanpa mode terpilih):
  // ambil harga tertinggi supaya operator tidak menanggung selisih tier.
  // Member yang memilih tier lebih rendah secara eksplisit tetap cocok persis.
  return pool.filter((r) => skor(r) === skorTerbaik).sort((a, b) => Number(b.price) - Number(a.price))[0]
}

/**
 * Hitung biaya satu order dari harga live Muller. `per_second` dikali durasi
 * media acuan (minimal min_billable_seconds, dibulatkan ke bawah per detik).
 */
export async function hargaMuller(input: HargaMullerInput): Promise<HargaMullerResult> {
  if (!input.model) return { ok: false, error: 'Model wajib diisi' }
  const kunci = masterKey('muller')
  if (!kunci) return { ok: false, error: 'Kunci server ARKX Muller belum diatur admin di System Settings' }
  let rows: any[] = []
  try {
    const res = await fetch(`${MULLER_BASE}/pricing`, {
      headers: { Accept: 'application/json', 'User-Agent': UA, Authorization: `Bearer ${kunci}` },
      signal: AbortSignal.timeout(20_000),
    })
    const data: any = await res.json().catch(() => null)
    rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
  } catch {
    return { ok: false, error: 'Gagal membaca daftar harga ARKX Muller — coba lagi' }
  }
  const row = pilihBarisHarga(rows, input)
  if (!row) return { ok: false, error: `Model ${input.model} tidak ditemukan di daftar harga Muller` }
  if (row.available === false) {
    return { ok: false, error: `Model ${input.model} sedang tidak tersedia di Muller — pilih model lain` }
  }
  const price = Number(row.price)
  if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Harga model Muller tidak terbaca' }
  const unit = String(row.unit || 'per_video')
  let total = price
  if (unit === 'per_second') {
    // Durasi media acuan WAJIB diisi member: tanpa itu tagihan jatuh ke
    // minimum dan operator menanggung selisih media yang panjang.
    const media = Math.floor(Number(input.mediaSeconds) || 0)
    if (!Number.isFinite(media) || media < 1) {
      return { ok: false, error: 'Model ini ditagih per detik media acuan — isi durasi video/suara (detik) dulu' }
    }
    const detik = Math.max(Number(row.min_billable_seconds) || 5, media)
    total = price * detik
  }
  return { ok: true, price: Math.round(total), label: String(row.price_label || ''), unit }
}
