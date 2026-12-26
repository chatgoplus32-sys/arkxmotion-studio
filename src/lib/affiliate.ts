/** Klien API Affiliate Tools. Semua endpoint butuh token member login. */

/** Sama dengan `MIN_WITHDRAWAL` di server/lib/affiliate.ts (dijaga test). */
export const MIN_WITHDRAWAL = 50000

export interface AffiliateCommission {
  id: number
  amount: number
  rate: number
  source: string
  createdAt: string
  referredName: string
}

export interface AffiliateWithdrawal {
  id: number
  amount: number
  destination: string
  note: string
  status: 'pending' | 'approved' | 'processing' | 'paid' | 'rejected'
  adminNote: string
  bankName?: string
  accountNumber?: string
  accountHolder?: string
  proofUrl?: string
  createdAt: string
  processedAt: string | null
  paidAt?: string | null
}

export interface AffiliateBalances {
  available: number
  reserved: number
  paid: number
  /** Saldo komisi yang sudah dipakai membeli paket/saldo generate. */
  spentPackages?: number
  totalEarned: number
}

export interface AffiliateRedeemOption {
  kind: 'unlimited' | 'premium'
  slug: string
  label: string
  price: number
  days?: number
  credits?: number
}

export interface AffiliatePackagePurchase {
  id: number
  kind: 'balance' | 'unlimited' | 'premium'
  slug: string
  label: string
  amount: number
  topupId: number | null
  status: string
  detail: string
  createdAt: string
}

export interface AffiliateData {
  referralCode: string
  balance: number
  totalEarned: number
  totalWithdrawn: number
  totalReferrals: number
  commissions: AffiliateCommission[]
  withdrawals: AffiliateWithdrawal[]
  /** Komisi per join member baru, dari harga lisensi yang berlaku sekarang. */
  joinCommission?: { rate: number; baseAmount: number; amount: number }
  /** Statistik komisi berulang 25% dari seluruh transaksi referral. */
  stats?: AffiliateStats
  balances?: AffiliateBalances
  transactions?: AffiliateTransactionCommission[]
  /** Katalog paket/saldo yang bisa dibeli dari saldo komisi. */
  redeemOptions?: {
    minBalanceTopup: number
    packages: AffiliateRedeemOption[]
    premiumPacks: AffiliateRedeemOption[]
  }
  packagePurchases?: AffiliatePackagePurchase[]
}

export interface AffiliateStats {
  totalMembers: number
  totalTransactions: number
  totalOmzet: number
  totalCommission: number
  commissionToday: number
  commissionThisMonth: number
  rate: number
}

export interface AffiliateTransactionCommission {
  id: number
  txKey: string
  affiliateUserId: number
  affiliateName: string
  referredUserId: number
  referredName: string
  refTable: string
  refId: number
  transactionType: string
  grossAmount: number
  commissionRate: number
  amount: number
  status: 'pending' | 'available' | 'withdrawn' | 'reversed'
  note: string
  createdAt: string
  updatedAt: string
}


export interface AdminWithdrawal extends AffiliateWithdrawal {
  userId: number
  email: string
  name: string
}

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/affiliate${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Permintaan gagal')
  return data as T
}

export function fetchAffiliate(token: string): Promise<AffiliateData> {
  return api<AffiliateData>(token, '/me')
}

export function requestWithdrawal(
  token: string,
  amount: number,
  destination: string,
  note: string,
  bank?: { bankName: string; accountNumber: string; accountHolder: string },
): Promise<{ ok: boolean; id: number }> {
  return api(token, '/withdraw', {
    method: 'POST',
    body: JSON.stringify({
      amount, destination, note,
      bankName: bank?.bankName || '',
      accountNumber: bank?.accountNumber || '',
      accountHolder: bank?.accountHolder || '',
    }),
  })
}

/** Beli paket/saldo generate dari saldo komisi (idempoten per key). */
export function redeemAffiliateBalance(
  token: string,
  input: { kind: 'balance' | 'unlimited' | 'premium'; slug?: string; amount?: number; idempotencyKey: string },
): Promise<{ ok: boolean; purchase: AffiliatePackagePurchase & { balanceAfter: number; detail: string; idempoten: boolean } }> {
  return api(token, '/redeem', { method: 'POST', body: JSON.stringify(input) })
}

export function fetchAdminOverview(token: string): Promise<any> {
  return api(token, '/admin/overview')
}

export function uploadWithdrawalProof(token: string, id: number, file: File): Promise<{ ok: boolean; proofUrl: string }> {
  return api(token, `/admin/withdrawals/${id}/proof`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  })
}

export function fetchAdminWithdrawals(token: string, status = ''): Promise<{ items: AdminWithdrawal[] }> {
  return api(token, `/admin/withdrawals${status ? `?status=${status}` : ''}`)
}

export function processWithdrawal(
  token: string,
  id: number,
  action: 'approved' | 'processing' | 'paid' | 'rejected',
  adminNote = '',
  proofUrl = '',
): Promise<{ ok: boolean }> {
  return api(token, `/admin/withdrawals/${id}/${action}`, {
    method: 'POST',
    body: JSON.stringify({ admin_note: adminNote, proofUrl }),
  })
}

export function adjustAffiliateCommission(token: string, userId: number, delta: number, reason: string): Promise<{ ok: boolean; balance: number }> {
  return api(token, '/admin/commission/adjust', {
    method: 'POST', body: JSON.stringify({ userId, delta, reason }),
  })
}

export function setAffiliateStatus(token: string, userId: number, status: 'active' | 'disabled'): Promise<{ ok: boolean }> {
  return api(token, `/admin/affiliates/${userId}/status`, {
    method: 'PATCH', body: JSON.stringify({ status }),
  })
}

export function reverseAffiliateCommission(token: string, txKey: string, reason: string): Promise<{ ok: boolean; reversed: number }> {
  return api(token, '/admin/commission/reverse', {
    method: 'POST', body: JSON.stringify({ txKey, reason }),
  })
}
