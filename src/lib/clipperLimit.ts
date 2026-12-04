// ─── Pemetaan hasil "Cek Limit" Clipper ────────────────────────────────────
// Clipper memakai kunci server (di Settings → Kunci Server Clipper), bukan API
// key per member. Karena itu "Cek limit" tidak boleh memprobes key yang diketik
// di Kelola Token — yang dicek adalah kesehatan kunci server + saldo/unlimited
// wallet member. Pure function di sini dipakai UI dan test.
import type { ClipperWallet } from './clipperWallet'

export interface ClipperLimitCheck {
  state: 'active' | 'empty' | 'failed' | 'invalid'
  detail: string
  balance?: number
  // Opsional supaya hasil ini bisa disimpan di statusMap Kelola Token yang
  // juga dipakai provider lain (RunningHub menyimpan ringkasan wallet).
  email?: string
  wallet?: null
  walletSource?: 'user' | 'server'
}

const rp = (n: number) => `Rp ${Math.max(0, Math.floor(n)).toLocaleString('id-ID')}`

/** Hasil probe kunci server (/api/admin/clipper/master-key/check). */
export function clipperLimitFromMasterCheck(check: {
  valid?: boolean
  transient?: boolean
  detail?: string
  error?: string
} | null | undefined): ClipperLimitCheck {
  if (!check) return { state: 'failed', detail: 'Gagal memeriksa kunci server Clipper' }
  if (check.valid) {
    return {
      state: 'active',
      detail: `Kunci server Clipper valid${check.detail ? ` — ${check.detail}` : ''}`,
    }
  }
  if (check.transient) {
    return { state: 'failed', detail: check.detail || 'Cek kunci server gagal sementara — coba lagi' }
  }
  return {
    state: 'invalid',
    detail: check.detail || check.error || 'Kunci server Clipper ditolak cuplik.online — perbarui di Settings',
  }
}

/** Hasil GET /api/clipper-wallet/balance (saldo Rupiah + Unlimited Harian). */
export function clipperLimitFromWallet(
  wallet: ClipperWallet | null | undefined,
  alasanGagal = 'Gagal memuat saldo Clipper',
): ClipperLimitCheck {
  if (!wallet) return { state: 'failed', detail: alasanGagal }
  if (!wallet.server_key.available) {
    return {
      state: 'failed',
      detail: wallet.server_key.reason || 'Kunci server Clipper belum aktif — isi di Settings → Kunci Server Clipper',
    }
  }
  const saldo = Math.max(0, Number(wallet.balance) || 0)
  const unlimited = wallet.unlimited
  const harga = `· ${rp(wallet.clip_price || 1500)}/klip`
  if (unlimited?.active && unlimited.remaining_today > 0) {
    return {
      state: 'active',
      balance: saldo,
      detail: `Saldo Clipper ${rp(saldo)} · Unlimited sisa ${unlimited.remaining_today}/${unlimited.daily_quota} klip hari ini`,
    }
  }
  if (unlimited?.active && unlimited.remaining_today <= 0) {
    return {
      state: saldo > 0 ? 'active' : 'empty',
      balance: saldo,
      detail: `Saldo Clipper ${rp(saldo)} ${harga} · kuota Unlimited hari ini habis`,
    }
  }
  return {
    state: saldo > 0 ? 'active' : 'empty',
    balance: saldo,
    detail: saldo > 0
      ? `Saldo Clipper ${rp(saldo)} ${harga}`
      : 'Saldo Clipper habis — top up atau beli Paket Unlimited Harian',
  }
}
