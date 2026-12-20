import type { MaamStateAccount } from './maam'

/** Label status login akun dalam Bahasa Indonesia (bukan nilai mentah server). */
export function maamStatusLabel(status: string | null | undefined): string {
  switch ((status || '').trim().toLowerCase()) {
    case 'authenticated':
    case 'ok':
    case 'active':
      return 'Terhubung'
    case 'logged_out':
    case 'expired':
      return 'Sesi berakhir'
    case 'error':
    case 'failed':
      return 'Bermasalah'
    case '':
    case 'unknown':
      return 'Belum diuji'
    default:
      return 'Belum diuji'
  }
}

export interface MaamAccountSummary {
  total: number
  connected: number
  needsCredential: number
  needsAttention: number
}

/** Ringkasan kesehatan akun untuk kartu status di atas halaman Tim AI. Murni. */
export function summarizeMaamAccounts(accounts: MaamStateAccount[]): MaamAccountSummary {
  let connected = 0
  let needsCredential = 0
  let needsAttention = 0
  for (const a of accounts) {
    if (!a.has_secret) needsCredential += 1
    else if (maamStatusLabel(a.status_auth) === 'Terhubung') connected += 1
    else needsAttention += 1
  }
  return { total: accounts.length, connected, needsCredential, needsAttention }
}

/** Filter akun dari kotak pencarian (nama, email, provider, peran). Murni. */
export function filterMaamAccounts(accounts: MaamStateAccount[], query: string): MaamStateAccount[] {
  const q = query.trim().toLowerCase()
  if (!q) return accounts
  return accounts.filter((a) =>
    [a.alias, a.email || '', a.provider, a.role || ''].some((v) => v.toLowerCase().includes(q)),
  )
}

/** Samarkan password pada URL proxy (user:pass@host) sebelum ditampilkan. Murni. */
export function maskProxyUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/@:]+):[^/@]*@/i, '$1:••••@')
}
