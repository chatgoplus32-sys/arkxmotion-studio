export type MaamProvider = 'muse' | 'hark' | 'cue' | 'dot' | 'xiaodou'

export interface MaamAccount {
  id: number
  user_id: number
  provider: MaamProvider
  alias: string
  /** Email akun provider (bisa kosong bila use tidak mengisinya). */
  email: string | null
  uuid: string
  status_auth: string
  quota_json: string | null
  timezone: string | null
  cookie_expiry: string | null
  proxy_url: string | null
  proxy_pool_id: number | null
  /** Profil VPN WireGuard yang dipakai akun ini (diutamakan di atas proxy). */
  vpn_profile_id: number | null
  /** 1 = permintaan approval agen ini dijawab setuju otomatis (tercatat di audit log). */
  auto_approve: number
  /** Maks run per hari untuk agen ini (0 = tanpa batas). */
  daily_limit: number
  /** Jeda otomatis bila kuota provider >= persen ini (0 = pakai 100%). */
  quota_pause_percent: number
  lightweight_chat: number
  active_agent: string | null
  role: string
  instructions: string
  created_at: string
  updated_at: string
}

export type MaamPublicAccount = Omit<MaamAccount, 'quota_json'> & {
  quota: unknown
  has_secret: boolean
  proxy_configured?: boolean
}

export interface MaamCredential {
  cookies?: string
  token?: string
  oauth?: { accessToken: string; refreshToken?: string; expiresAt?: number }
  apiKey?: string
}

export interface MaamStatus {
  auth: 'unknown' | 'authenticated' | 'logged_out'
  quota?: unknown
  expiry?: string | null
  note?: string
  /** Email akun hasil deteksi otomatis (provider/JWT) — null bila tidak ada. */
  email?: string | null
}

export interface MaamEvent {
  // 'member-done': satu giliran agent selesai (bukan akhir run) — UI grup
  // melepas indikator bekerjanya hanya pada sinyal ini, bukan pada teks pertama.
  type: 'text' | 'status' | 'approval' | 'error' | 'done' | 'member-done'
  text?: string
  approvalId?: string
  at: number
  /** Atribusi agen pengirim untuk event dari memberTurn (UI bubble per agen). */
  accountId?: number
  alias?: string
  provider?: MaamProvider
  /** Nomor urut event dalam satu run — dipakai klien untuk dedupe saat reconnect. */
  seq?: number
}
