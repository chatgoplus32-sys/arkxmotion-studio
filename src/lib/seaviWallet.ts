// ─── Klien wallet ARKX SV labs ─────────────────────────────────────────────────────
// Saldo TOKEN per user (1 token = Rp 1.700). Generate memotong N token sesuai
// bobot model; paket token dibeli di halaman /topup/seavi dan dikredit admin.
// Semua angka otoritatif datang dari server lewat /api/seavi/*.
//
// Dipakai halaman /topup/seavi dan alur generate (Image to Video, Edit Image,
// Video Upscaler).
import { rememberPendingCharge } from './pendingCharges'
const API = '/api/seavi'

/** Satu paket token (harga & isi efektif versi server). */
export interface SeaviPackage {
  slug: string
  label: string
  price: number
  tokens: number
}

/**
 * Cermin katalog shared/pricing.ts untuk keadaan darurat: dipakai kalau
 * /balance belum sempat dijawab server. Angka di sini hanya tampilan —
 * yang benar-benar ditagih selalu harga dari server.
 */
export const SEAVI_PACKAGE_FALLBACKS: SeaviPackage[] = [
  { slug: 'seavi_2', label: '2 Token', price: 3400, tokens: 2 },
  { slug: 'seavi_3', label: '3 Token', price: 5100, tokens: 3 },
  { slug: 'seavi_4', label: '4 Token', price: 6800, tokens: 4 },
  { slug: 'seavi_5', label: '5 Token', price: 8500, tokens: 5 },
  { slug: 'seavi_10', label: '10 Token', price: 17000, tokens: 10 },
  { slug: 'seavi_25', label: '25 Token', price: 42500, tokens: 25 },
  { slug: 'seavi_50', label: '50 Token', price: 85000, tokens: 50 },
]

export interface SeaviWallet {
  /** Saldo token user. */
  balance: number
  /** Sama dengan balance (alias agar enak dibaca di UI). */
  tokens: number
  min_topup: number
  token_price: number
  packages: SeaviPackage[]
  /**
   * Boleh tidaknya memakai kunci server ARKX SV labs tanpa API key sendiri.
   * Dihitung server (top up / admin); UI hanya menampilkan apa adanya.
   */
  server_key?: { available: boolean; reason?: string }
}

function authHeaders(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

/** Ambil saldo token + katalog paket. Null kalau request gagal. */
export async function fetchSeaviWallet(token: string): Promise<SeaviWallet | null> {
  try {
    const res = await fetch(`${API}/balance`, { headers: authHeaders(token) })
    if (!res.ok) return null
    const data = await res.json()
    const packages: SeaviPackage[] = Array.isArray(data.packages) && data.packages.length > 0
      ? data.packages
      : SEAVI_PACKAGE_FALLBACKS
    const balance = data.tokens ?? data.balance ?? 0
    return {
      balance,
      tokens: balance,
      min_topup: data.min_topup ?? 3400,
      token_price: data.token_price ?? 1700,
      packages,
      server_key: data.server_key && typeof data.server_key === 'object'
        ? { available: !!data.server_key.available, reason: data.server_key.reason }
        : undefined,
    }
  } catch {
    return null
  }
}

export interface SeaviCharge {
  /** Sisa token setelah dipotong. */
  balance: number
  tokens: number
  /** Token yang dipotong generate ini. */
  deducted: number
  batchId: string
  /** usage_id server — tiket yang dikirim ke relay pada jalur kunci server. */
  usageId?: number
}

/**
 * Potong token untuk satu aksi generate. `quantity` = jumlah generate
 * (mis. Motion Control multi-slot). batchId dibuat di sini supaya refund
 * bisa dicari walau submit upstream belum sempat jalan. Throw kalau token
 * tidak cukup.
 */
export async function chargeSeaviWallet(
  token: string,
  model?: string,
  quantity = 1,
  batchId?: string,
): Promise<SeaviCharge> {
  const batch = batchId || `seavi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const res = await fetch(`${API}/deduct`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ model: model || '', quantity, batch_id: batch }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal memotong token ARKX SV labs')
  // Simpan pasangan potongan → jobId untuk jaring pengaman tab-mati (P1-1):
  // fondasi resume ARKX SV labs di masa depan; sweeper server yang me-refund.
  // Best-effort — cermin dirghiWallet.ts.
  rememberPendingCharge('seavi', {
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
    batchId: batch,
    model,
  })
  const balance = data.tokens ?? data.balance ?? 0
  return {
    balance,
    tokens: balance,
    deducted: data.deducted ?? 0,
    batchId: batch,
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
  }
}

// ─── Refund token: retry + antre persisten ────────────────────────────────────
// Refund ditembak dari browser yang sama yang baru saja gagal generate —
// kalau jaringan member sedang putus, refund ikut gagal. Dulu kegagalan itu
// ditelan diam-diam (return null tanpa log) dan token member hangus.
// Sekarang: error jaringan/5xx di-retry beberapa kali dengan backoff, dan
// bila tetap gagal refund batch_id diantre di localStorage untuk dicoba lagi
// saat aplikasi dibuka / koneksi kembali online (startPendingSeaviRefundFlush).
//
// Idempoten: server me-refund per batch_id dengan conditional update
// (status 'used' → 'refunded'), jadi mengulang batch_id yang sama tidak bisa
// mengkredit dua kali — pengulangan sesudah sukses menjawab 404. Refund
// berbasis model TIDAK di-retry/di-antre: server memilih usage 'used'
// terakhir model itu, sehingga pengulangan bisa me-refund potongan lain.

const PENDING_REFUND_KEY = 'arkxmotion.pendingSeaviRefunds'

export interface SeaviRefundOptions {
  batch_id?: string
  model?: string
  onLog?: (msg: string, level?: string) => void
  /** Jumlah percobaan langsung sebelum diantre. Default 4. */
  maxAttempts?: number
  /** Jeda dasar antar percobaan (ms), digandakan tiap gagal. Default 1000. */
  retryDelayMs?: number
}

interface PendingSeaviRefund {
  batch_id: string
  at: number
}

function bacaAntreanRefund(): PendingSeaviRefund[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(PENDING_REFUND_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? parsed.filter((e) => e && typeof e.batch_id === 'string' && e.batch_id)
      : []
  } catch {
    return []
  }
}

function simpanAntreanRefund(list: PendingSeaviRefund[]): void {
  if (typeof window === 'undefined') return
  try {
    // Buang yang berumur > 7 hari dan batasi 40 entri.
    const batas = Date.now() - 7 * 24 * 60 * 60 * 1000
    localStorage.setItem(PENDING_REFUND_KEY, JSON.stringify(list.filter((e) => e.at > batas).slice(-40)))
  } catch {
    // localStorage penuh — abaikan; retry langsung tetap sudah dicoba.
  }
}

function antreRefund(batchId: string): void {
  const list = bacaAntreanRefund()
  if (!list.some((e) => e.batch_id === batchId)) list.push({ batch_id: batchId, at: Date.now() })
  simpanAntreanRefund(list)
}

function hapusAntreanRefund(batchId: string): void {
  simpanAntreanRefund(bacaAntreanRefund().filter((e) => e.batch_id !== batchId))
}

type RefundAttempt =
  | { kind: 'ok'; tokens: number | null }
  | { kind: 'terminal'; status: number; message: string }
  | { kind: 'retryable'; message: string }

async function cobaRefundSekali(
  token: string,
  opts: { batch_id?: string; model?: string },
): Promise<RefundAttempt> {
  let res: Response
  try {
    res = await fetch(`${API}/refund`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify(opts.batch_id ? { batch_id: opts.batch_id } : { model: opts.model || '' }),
    })
  } catch (e: any) {
    return { kind: 'retryable', message: e?.message || 'Failed to fetch' }
  }
  const data = await res.json().catch(() => ({}))
  if (res.ok) return { kind: 'ok', tokens: data.tokens ?? data.balance ?? null }
  const message = String(data?.error || `HTTP ${res.status}`)
  // 404 = usage tidak ada / sudah direfund; 409 = job sudah dibuat upstream
  // (refundGuard server) — mengulang tidak akan mengubah jawaban.
  if (res.status === 404 || res.status === 409 || (res.status >= 400 && res.status < 500)) {
    return { kind: 'terminal', status: res.status, message }
  }
  return { kind: 'retryable', message }
}

/**
 * Kembalikan token saat generate gagal. Return sisa token baru, atau null
 * kalau refund belum berhasil (sudah diantre untuk batch_id) / ditolak
 * server secara terminal. Kegagalan selalu di-log lewat onLog bila diberikan.
 */
export async function refundSeaviWallet(
  token: string,
  opts: SeaviRefundOptions,
): Promise<number | null> {
  const { onLog } = opts
  // Tanpa batch_id tidak aman di-retry (lihat catatan di atas): satu percobaan.
  const maxAttempts = opts.batch_id ? Math.max(1, opts.maxAttempts ?? 4) : 1
  const baseDelay = opts.retryDelayMs ?? 1000
  let terakhir = ''
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, baseDelay * 2 ** (attempt - 2)))
    const hasil = await cobaRefundSekali(token, opts)
    if (hasil.kind === 'ok') {
      if (opts.batch_id) hapusAntreanRefund(opts.batch_id)
      return hasil.tokens
    }
    if (hasil.kind === 'terminal') {
      if (opts.batch_id) hapusAntreanRefund(opts.batch_id)
      onLog?.(
        hasil.status === 409
          ? '⚠️ Token tidak dikembalikan: job sudah terlanjur dibuat di server ARKX SV labs'
          : `⚠️ Refund token ditolak server (${hasil.message})`,
        'warn',
      )
      return null
    }
    terakhir = hasil.message
    if (attempt < maxAttempts) {
      onLog?.(`Refund token gagal (${terakhir}) — dicoba ulang ${attempt + 1}/${maxAttempts}...`, 'warn')
    }
  }
  if (opts.batch_id) {
    antreRefund(opts.batch_id)
    onLog?.(
      `⚠️ Refund token belum berhasil (${terakhir}) — diantre dan akan dicoba lagi otomatis saat koneksi kembali`,
      'warn',
    )
  } else {
    onLog?.(`⚠️ Refund token belum berhasil (${terakhir})`, 'warn')
  }
  return null
}

/**
 * Coba lagi semua refund batch_id yang terantre. Dipanggil saat aplikasi
 * dibuka dan saat koneksi kembali online. Entri yang sukses atau ditolak
 * terminal dihapus; yang masih gagal jaringan tetap diantre.
 */
export async function flushPendingSeaviRefunds(
  token: string,
  opts: { onLog?: SeaviRefundOptions['onLog']; retryDelayMs?: number } = {},
): Promise<number> {
  const antrean = bacaAntreanRefund()
  let berhasil = 0
  for (const entri of antrean) {
    const hasil = await cobaRefundSekali(token, { batch_id: entri.batch_id })
    if (hasil.kind === 'ok') {
      hapusAntreanRefund(entri.batch_id)
      berhasil++
      opts.onLog?.(`💸 Refund token tertunda berhasil ✓ sisa ${hasil.tokens ?? '-'} token`, 'warn')
    } else if (hasil.kind === 'terminal') {
      hapusAntreanRefund(entri.batch_id)
    }
    // retryable: biarkan di antrean untuk flush berikutnya.
  }
  return berhasil
}

let flushTerdaftar = false

/** Daftarkan flush antrean refund saat load + saat online. Aman dipanggil sekali. */
export function startPendingSeaviRefundFlush(): void {
  if (typeof window === 'undefined' || flushTerdaftar) return
  flushTerdaftar = true
  const jalankan = () => {
    try {
      const token = localStorage.getItem('arkxmotion_token')
      if (token && bacaAntreanRefund().length > 0) void flushPendingSeaviRefunds(token)
    } catch {
      // abaikan — flush berikutnya saat online/load lagi
    }
  }
  jalankan()
  window.addEventListener('online', jalankan)
}
