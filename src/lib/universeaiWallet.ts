// ─── Klien wallet ARKX Studio ────────────────────────────────────────────────────
// Saldo RUPIAH per user. Generate memotong tarif per combo model|mode|durasi|resolusi (shared/universeaiSpec.ts);
// top up lewat QRIS. Sistemnya sama dengan provider lain — relay memasang
// kunci server dengan tiket pembayaran dari /deduct.
//
// Dipakai halaman /topup/universeai dan alur generate Image to Video.
import { rememberPendingCharge } from './pendingCharges'
import { universeAiEffectivePrice } from './effectivePricing'
import { UNIVERSEAI_MODEL_PRICES } from '../../shared/universeaiSpec'
const API = '/api/universeai-wallet'

/** Nominal cepat yang ditampilkan sebagai tombol preset di halaman top up. */
export interface UniverseAiWallet {
  /** Saldo Rupiah user. */
  balance: number
  min_topup: number
  max_topup: number
  presets: number[]
  /**
   * Boleh tidaknya memakai kunci server ARKX Studio tanpa API key sendiri.
   * Dihitung server (top up / admin); UI hanya menampilkan apa adanya.
   */
  server_key?: { available: boolean; reason?: string }
}

/** Cermin preset shared/pricing.ts untuk keadaan darurat (/balance gagal jawab). */
export const UNIVERSEAI_PRESET_FALLBACKS: number[] = [10000, 25000, 50000, 100000, 250000, 500000]

function authHeaders(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

/** Ambil saldo Rupiah + preset. Null kalau request gagal. */
export async function fetchUniverseAiWallet(token: string): Promise<UniverseAiWallet | null> {
  try {
    const res = await fetch(`${API}/balance`, { headers: authHeaders(token) })
    if (!res.ok) return null
    const data = await res.json()
    const presets: number[] = Array.isArray(data.presets) && data.presets.length > 0
      ? data.presets
      : UNIVERSEAI_PRESET_FALLBACKS
    return {
      balance: Number(data.balance) || 0,
      min_topup: data.min_topup ?? 10000,
      max_topup: data.max_topup ?? 5000000,
      presets,
      server_key: data.server_key && typeof data.server_key === 'object'
        ? { available: !!data.server_key.available, reason: data.server_key.reason }
        : undefined,
    }
  } catch {
    return null
  }
}

export interface UniverseAiCharge {
  /** Sisa saldo Rupiah setelah dipotong. */
  balance: number
  /** Rupiah yang dipotong generate ini. */
  deducted: number
  batchId: string
  /** usage_id server — tiket yang dikirim ke relay pada jalur kunci server. */
  usageId?: number
}

/**
 * Potong saldo untuk satu aksi generate. `quantity` = jumlah generate
 * (mis. Motion Control multi-slot). batchId dibuat di sini supaya refund
 * bisa dicari walau submit upstream belum sempat jalan. Throw kalau saldo
 * tidak cukup.
 */
export async function chargeUniverseAiWallet(
  token: string,
  model?: string,
  quantity = 1,
  batchId?: string,
  expectedUnitPrice?: number,
): Promise<UniverseAiCharge> {
  const batch = batchId || `universeai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  // Harga yang sedang tampil ke member: server menolak (409 PRICE_CHANGED)
  // bila sinkronisasi API mengubah harga di antara tampil dan klik.
  const expected = expectedUnitPrice
    ?? (model && UNIVERSEAI_MODEL_PRICES[model] != null
      ? universeAiEffectivePrice(model, UNIVERSEAI_MODEL_PRICES[model])
      : undefined)
  const res = await fetch(`${API}/deduct`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ model: model || '', quantity, batch_id: batch, expected_unit_price: expected }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal memotong saldo ARKX Studio')
  // Simpan pasangan potongan → jobId untuk jalur resume (refund otomatis bila job
  // gagal terminal saat aplikasi dibuka lagi). Best-effort.
  rememberPendingCharge('universeai', {
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
    batchId: batch,
    model,
  })
  return {
    balance: Number(data.balance) || 0,
    deducted: data.deducted ?? 0,
    batchId: batch,
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
  }
}

/** Kembalikan saldo saat generate gagal. Return sisa Rupiah baru, atau null kalau gagal. */
export async function refundUniverseAiWallet(
  token: string,
  opts: { batch_id?: string; model?: string; usage_id?: number },
): Promise<number | null> {
  try {
    const res = await fetch(`${API}/refund`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify(opts.usage_id ? { usage_id: opts.usage_id } : opts.batch_id ? { batch_id: opts.batch_id } : { model: opts.model || '' }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data.balance === 'number' ? data.balance : null
  } catch {
    return null
  }
}

/**
 * Apakah alur generate boleh menawarkan jalur kunci server ARKX Studio. Sama seperti
 * provider lain: hanya kalau relay bilang layak (member sudah top up / admin) dan member
 * tidak membawa API key sendiri.
 */
export function universeAiPreferServerKey(wallet: UniverseAiWallet | null | undefined, hasOwnKey: boolean): boolean {
  if (hasOwnKey) return false
  return !!wallet?.server_key?.available
}
