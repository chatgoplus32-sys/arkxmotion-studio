// ─── Harga live ARKX Muller ─────────────────────────────────────────────────
// Muller menagih per model × mode × durasi × resolusi (video), per detik
// media acuan (Muller Motion / Lipsync), per gambar, atau per lagu (Lyria).
// Angka resminya ada di GET /pricing (publik). Wallet memakai harga itu
// persis: 1 Kredit = Rp1, tanpa markup.
//
// Bentuk baris /pricing (live 2026-12-18, 459 baris):
// - mode bisa tunggal (`mode: 't2v'`) ATAU daftar (`modes: ['t2v','i2v',…]`
//   dengan `mode: null` — 377 baris, termasuk baris per_song Lyria);
// - `price_type: 'estimate'` (97 baris) = harga perkiraan (±): ditahan saat
//   order, lalu di-settle upstream dari pemakaian nyata — wallet member
//   direkonsiliasi di relay saat task selesai (server/lib/mullerSettle.ts);
// - baris `available: false` (107) tidak boleh ikut pool harga;
// - resolusi tidak konsisten kapitalnya ('1k' di pricing, '1K' di label UI).
import { masterKey } from './providerMasterKey.js'
import { durasiMediaDariUrl } from './mediaDuration.js'

const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface HargaMullerInput {
  model: string
  mode?: string
  duration?: number
  resolution?: string
  /**
   * URL media acuan (audio Lip Sync / video Motion & Upscale) yang sudah
   * diunggah klien ke CDN. Untuk model per_second server mengukur durasi
   * dari URL ini sendiri (mediaDuration.ts) — satu-satunya angka yang
   * ditagih. Model bukan per_second mengabaikannya (tidak diunduh).
   */
  mediaUrl?: string
  /**
   * @deprecated Angka durasi dari klien TIDAK dipercaya lagi (undercharge:
   * audio panjang bisa mengaku pendek). Diterima hanya agar pemanggil lama
   * tidak pecah; selalu diabaikan.
   */
  mediaSeconds?: number
}

export type HargaMullerResult =
  | { ok: true; price: number; label: string; unit: string; estimate: boolean; mediaSeconds?: number }
  | { ok: false; error: string }

/** Dependensi yang bisa diinjeksi di test (probe durasi media). */
export interface HargaMullerDeps {
  probeDurasiMedia?: (url: string) => Promise<number>
}

/** Mode yang dinyatakan satu baris harga (mode tunggal + modes[]). */
function modeBaris(r: any): string[] {
  const list: string[] = []
  if (r?.mode) list.push(String(r.mode))
  if (Array.isArray(r?.modes)) for (const m of r.modes) if (m) list.push(String(m))
  return list
}

/** Baris harga yang paling cocok: model sama, lalu mode/durasi/resolusi persis. */
export function pilihBarisHarga(rows: any[], input: HargaMullerInput): any | null {
  const kandidat = (rows || []).filter((r) => String(r?.model || '') === input.model)
  if (!kandidat.length) return null
  // Baris tersedia + berharga adalah satu-satunya pool yang boleh ditagih.
  // Baris available=false / tanpa harga hanya dikembalikan bila tidak ada
  // baris lain sama sekali, supaya hargaMuller menolaknya dengan pesan
  // "tidak tersedia" — bukan diam-diam menagih varian lain yang salah.
  const poolTersedia = kandidat.filter((r) => r?.available !== false && Number(r?.price) > 0)
  const pool = poolTersedia.length ? poolTersedia : kandidat
  const skor = (r: any): number => {
    const modes = modeBaris(r)
    let s = 0
    if (input.mode) {
      if (modes.includes(input.mode)) s += 8
      else if (modes.length) s -= 16 // baris menyatakan mode lain — bukan untuk order ini
      else s += 1 // baris generik tanpa mode
    } else if (!modes.length) s += 1
    if (input.duration) {
      if (Number(r.duration) === Number(input.duration)) s += 8
      else if (r.duration) s -= 16
      else s += 1
    } else if (!r.duration) s += 1
    if (input.resolution) {
      if (String(r.resolution || '').toLowerCase() === input.resolution.toLowerCase()) s += 8
      else if (r.resolution) s -= 16
      else s += 1
    } else if (!r.resolution) s += 1
    return s
  }
  const skorTerbaik = Math.max(...pool.map(skor))
  // Seri (mis. tier per-detik Muller Motion 250/295 tanpa mode terpilih):
  // ambil harga tertinggi supaya operator tidak menanggung selisih tier.
  // Member yang memilih tier lebih rendah secara eksplisit tetap cocok persis.
  return pool.filter((r) => skor(r) === skorTerbaik).sort((a, b) => Number(b.price) - Number(a.price))[0]
}

/**
 * Hitung biaya satu order dari harga live Muller. `per_second` dikali durasi
 * media acuan (minimal min_billable_seconds, dibulatkan ke bawah per detik).
 * `per_song`/`per_image`/`per_video` adalah harga satuan apa adanya; untuk
 * baris estimate angka ini adalah jumlah yang DITAHAN — biaya akhir
 * direkonsiliasi saat task selesai.
 */
export async function hargaMuller(input: HargaMullerInput, deps: HargaMullerDeps = {}): Promise<HargaMullerResult> {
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
  let detikTagih: number | undefined
  if (unit === 'per_second') {
    // Durasi media acuan diukur SERVER dari mediaUrl — angka detik dari
    // klien (mediaSeconds) sengaja tidak dibaca sama sekali, supaya media
    // panjang tidak bisa mengaku pendek. Tanpa URL / durasi tak terbaca:
    // tolak SEBELUM saldo dipotong, jangan jatuh ke minimum/angka klien.
    const mediaUrl = String(input.mediaUrl || '').trim()
    if (!mediaUrl) {
      return { ok: false, error: 'Model ini ditagih per detik media acuan — unggah media dulu agar durasinya dibaca server' }
    }
    let durasiServer: number
    try {
      durasiServer = await (deps.probeDurasiMedia || durasiMediaDariUrl)(mediaUrl)
    } catch (e: any) {
      return { ok: false, error: e?.message || 'Durasi media acuan tidak terbaca server — unggah ulang medianya' }
    }
    if (!Number.isFinite(durasiServer) || durasiServer <= 0) {
      return { ok: false, error: 'Durasi media acuan tidak terbaca server — unggah ulang medianya' }
    }
    detikTagih = Math.max(Number(row.min_billable_seconds) || 5, Math.floor(durasiServer))
    total = price * detikTagih
  }
  return {
    ok: true,
    price: Math.round(total),
    label: String(row.price_label || ''),
    unit,
    estimate: String(row.price_type || '') === 'estimate',
    ...(detikTagih != null ? { mediaSeconds: detikTagih } : {}),
  }
}
