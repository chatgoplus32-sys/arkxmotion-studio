import { formatRp } from './payment'

export { formatRp }

/** Harga lisensi bulanan (Rp) — fallback sebelum config server termuat. */
export const DEFAULT_LICENSE_FEE = 75000
export const LICENSE_PERIOD_DAYS = 30
/** Bonus saldo member baru (Rp) — fallback sebelum config server termuat. */
export const DEFAULT_NEW_MEMBER_BONUS = 3000
/** Komisi referral (%) — fallback; angka live dari /api/license/config. */
export const DEFAULT_REFERRAL_RATE = 25
export const DEFAULT_REFERRAL_MIN_WITHDRAWAL = 50000

export interface NewMemberBonusConfig {
  enabled: boolean
  amount: number
}

export interface ReferralConfig {
  rate: number
  minWithdrawal: number
}

export interface LicensePayment {
  id: number
  channel?: 'VELIANPAY' | 'PAYGATEME' | string
  /** Payload QRIS dinamis PayGateMe (siap dirender jadi QR). */
  qrisPayload?: string | null
  amount: number
  amountTotal?: number | null
  uniqueCode?: number | null
  status: 'pending' | 'approved' | 'rejected'
  proofNote: string
  adminNote: string
  periodStart?: string | null
  periodEnd?: string | null
  createdAt: string
  checkoutUrl?: string | null
  qrisImage?: string | null
  checkoutExpiresAt?: string | null
}

export interface LicenseStatus {
  ok: boolean
  /** EXISTING = member lama/admin — tidak pernah ditagih lisensi. LIFETIME = upgrade manual admin, aktif selamanya. */
  kind: 'EXISTING' | 'MONTHLY_LICENSE' | 'LIFETIME'
  status: 'EXISTING' | 'PENDING_PAYMENT' | 'ACTIVE' | 'EXPIRED'
  isActive: boolean
  isAdmin: boolean
  periodStart: string | null
  periodEnd: string | null
  fee: number
  periodDays: number
  guardEnabled: boolean
  newMemberBonus?: NewMemberBonusConfig
  referral?: ReferralConfig
  /** ISO sampai kapan gateway utama PayGateMe ditangguhkan (null = normal). */
  gatewaySuspendedUntil?: string | null
  paygateme?: { available: boolean; mode: 'sidecar' | 'native' | null; sidecarConfigured: boolean; staticConfigured: boolean }
  needsLicense: boolean
  payment: LicensePayment | null
}

export async function fetchLicenseConfig(): Promise<{ fee: number; periodDays: number; guardEnabled: boolean; newMemberBonus?: NewMemberBonusConfig; referral?: ReferralConfig; gatewaySuspendedUntil?: string | null; paygateme?: LicenseStatus['paygateme'] }> {
  try {
    const res = await fetch('/api/license/config', { signal: AbortSignal.timeout(8000) })
    const data = await res.json()
    const fee = Number(data?.fee)
    if (Number.isFinite(fee) && fee > 0) return { fee, periodDays: Number(data.periodDays) || LICENSE_PERIOD_DAYS, guardEnabled: data.guardEnabled !== false, newMemberBonus: data.newMemberBonus, referral: data.referral, gatewaySuspendedUntil: typeof data?.gatewaySuspendedUntil === 'string' ? data.gatewaySuspendedUntil : null, paygateme: data.paygateme }
  } catch (e) {
    console.warn('[license] Failed to fetch license config:', e)
  }
  return { fee: DEFAULT_LICENSE_FEE, periodDays: LICENSE_PERIOD_DAYS, guardEnabled: true, gatewaySuspendedUntil: null }
}

export async function fetchLicenseStatus(token: string): Promise<LicenseStatus> {
  const res = await fetch('/api/license/status', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal memuat status lisensi')
  return data as LicenseStatus
}

/** Ajukan pembayaran lisensi (nominal ditentukan server). */
export async function submitLicensePayment(
  token: string,
  proofNote: string,
  channel?: 'velianpay' | 'paygateme',
): Promise<{ payment: LicensePayment; channel?: string; velianpay?: { checkout_url?: string; payable_amount?: number; unique_code?: number; qris_image?: string; expires_at?: string | null } | null }> {
  const res = await fetch('/api/license/payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ proof_note: proofNote, ...(channel ? { channel } : {}) }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal mengirim pembayaran lisensi')
  return data as { payment: LicensePayment; velianpay?: { checkout_url?: string; payable_amount?: number; unique_code?: number; qris_image?: string; expires_at?: string | null } | null }
}

export interface AdminLicensePayment extends LicensePayment {
  userId: number
  email: string
  name: string
  role: string
  plan: string
}

export async function fetchAdminLicensePayments(token: string): Promise<{ fee: number; lifetimeFee?: number; guardEnabled: boolean; newMemberBonus?: NewMemberBonusConfig; paygateme?: LicenseStatus['paygateme']; paygatemeEnabledSetting?: boolean; paygatemeStaticConfigured?: boolean; payments: AdminLicensePayment[] }> {
  const res = await fetch('/api/license/admin/payments', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal memuat pembayaran lisensi')
  return data as { fee: number; lifetimeFee?: number; guardEnabled: boolean; newMemberBonus?: NewMemberBonusConfig; paygateme?: LicenseStatus['paygateme']; paygatemeEnabledSetting?: boolean; paygatemeStaticConfigured?: boolean; payments: AdminLicensePayment[] }
}

export interface LifetimeCandidate {
  userId: number
  email: string
  name: string
  status: string
  isActive: boolean
  periodStart: string | null
  periodEnd: string | null
}

/** Cari member MONTHLY_LICENSE yang bisa diupgrade manual ke lifetime. */
export async function fetchLifetimeCandidates(token: string, q: string): Promise<{ fee: number; candidates: LifetimeCandidate[] }> {
  const res = await fetch(`/api/license/admin/lifetime/candidates?q=${encodeURIComponent(q)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal mencari kandidat lifetime')
  return data as { fee: number; candidates: LifetimeCandidate[] }
}

/** Approve upgrade lifetime manual (pembayaran sudah diterima admin di luar sistem). */
export async function adminApproveLifetime(token: string, userId: number, amount?: number, note?: string): Promise<{ message: string }> {
  const res = await fetch('/api/license/admin/lifetime/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ userId, amount, note }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal approve lifetime')
  return data as { message: string }
}

export async function adminApproveLicense(token: string, id: number): Promise<void> {
  const res = await fetch(`/api/license/admin/payments/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal menyetujui lisensi')
}

export async function adminRejectLicense(token: string, id: number, note: string): Promise<void> {
  const res = await fetch(`/api/license/admin/payments/${id}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ admin_note: note }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal menolak lisensi')
}

export async function adminUpdateLicenseSettings(token: string, patch: { fee?: number; lifetimeFee?: number; guardEnabled?: boolean; newMemberBonusAmount?: number; newMemberBonusEnabled?: boolean; paygatemeEnabled?: boolean; paygatemeStaticQris?: string }): Promise<{ fee: number; lifetimeFee?: number; guardEnabled: boolean; newMemberBonus?: NewMemberBonusConfig; paygateme?: LicenseStatus['paygateme'] }> {
  const res = await fetch('/api/license/admin/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(patch),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pengaturan lisensi')
  return data as { fee: number; lifetimeFee?: number; guardEnabled: boolean; newMemberBonus?: NewMemberBonusConfig }
}
