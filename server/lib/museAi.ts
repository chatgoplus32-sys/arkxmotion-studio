/**
 * MuseAI (MusangAPI / GemuseAPI) — jembatan OpenAI-compatible ke muse.ai.
 *
 * Server MusangAPI jalan di VPS (systemd musangapi, port 18610) dan
 * mengekspos /v1/chat/completions, /v1/images/generations, /v1/videos.
 * Kredensial (MUSE2API_KEY) DISIMPAN SERVER-LEVEL di app_settings, dengan
 * fallback env MUSE2API_KEY / MUSE_BASE — tidak pernah dikirim ke browser.
 *
 * Semua generate lewat relay /api/public/muse — member tidak punya kunci,
 * cukup saldo wallet (muse_balance) yang dipotong saat submit & direfund
 * kalau upstream gagal.
 */
import db from '../db.js'

export const MUSE_KEY_SETTING = 'muse_api_key'
export const MUSE_BASE_SETTING = 'muse_api_base'
export const DEFAULT_MUSE_BASE = 'http://127.0.0.1:18610/v1'

const MAX_MUSE_BASE_LENGTH = 512

/** Error validasi base URL; route admin memetakannya ke HTTP 400. */
export class MuseBaseValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MuseBaseValidationError'
  }
}

export type MuseBaseValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: string }

function invalidBase(reason: string): MuseBaseValidationResult {
  return { ok: false, error: `Base URL Muse tidak valid: ${reason}` }
}

/** Oktet IPv4 dari hostname yang sudah dinormalisasi parser URL, atau null. */
function parseIpv4(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return null
  const octets = match.slice(1).map(Number)
  return octets.every(o => o <= 255) ? octets : null
}

/** Alasan penolakan IPv4 non-publik (privat/link-local/metadata/dll.), atau null bila publik. */
function ipv4RejectReason([a, b]: number[]): string | null {
  if (a === 0) return 'alamat 0.0.0.0/8 tidak diizinkan'
  if (a === 10) return 'alamat privat 10.0.0.0/8 tidak diizinkan'
  if (a === 100 && b >= 64 && b <= 127) return 'alamat CGNAT 100.64.0.0/10 tidak diizinkan'
  if (a === 127) return 'loopback hanya boleh 127.0.0.1'
  if (a === 169 && b === 254) return 'alamat link-local/metadata 169.254.0.0/16 tidak diizinkan'
  if (a === 172 && b >= 16 && b <= 31) return 'alamat privat 172.16.0.0/12 tidak diizinkan'
  if (a === 192 && b === 168) return 'alamat privat 192.168.0.0/16 tidak diizinkan'
  if (a >= 224) return 'alamat multicast/reserved tidak diizinkan'
  return null
}

/** Kelompok 16-bit IPv6 (8 grup) dari hostname tanpa kurung siku, atau null. */
function parseIpv6(host: string): number[] | null {
  let text = host.toLowerCase()
  // IPv4 tertanam di ekor (mis. ::ffff:1.2.3.4) diubah jadi dua grup hex.
  const embedded = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (embedded) {
    const octets = embedded.slice(1).map(Number)
    if (octets.some(o => o > 255)) return null
    const hi = ((octets[0] << 8) | octets[1]).toString(16)
    const lo = ((octets[2] << 8) | octets[3]).toString(16)
    text = `${text.slice(0, embedded.index)}${hi}:${lo}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const groups = side.split(':').map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN))
    return groups.some(Number.isNaN) ? null : groups
  }
  const left = parseSide(halves[0])
  const right = halves.length === 2 ? parseSide(halves[1]) : []
  if (!left || !right) return null
  if (halves.length === 1) return left.length === 8 ? left : null
  const missing = 8 - left.length - right.length
  if (missing < 1) return null
  return [...left, ...Array(missing).fill(0), ...right]
}

/** Alasan penolakan IPv6 non-publik, atau null bila publik (loopback ::1 ditangani pemanggil). */
function ipv6RejectReason(groups: number[]): string | null {
  const [g0, g1, g2, g3, g4, g5] = groups
  if (groups.every(g => g === 0)) return 'alamat :: tidak diizinkan'
  if ((g0 & 0xfe00) === 0xfc00) return 'alamat privat fc00::/7 (termasuk fd00::/8) tidak diizinkan'
  if ((g0 & 0xffc0) === 0xfe80) return 'alamat link-local fe80::/10 tidak diizinkan'
  if ((g0 & 0xff00) === 0xff00) return 'alamat multicast tidak diizinkan'
  // Bentuk tertanam yang bisa menyembunyikan IPv4 privat/metadata.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return 'alamat IPv4-mapped ::ffff:0:0/96 tidak diizinkan'
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return 'alamat NAT64 64:ff9b::/96 tidak diizinkan'
  }
  if (g0 === 0x2002) return 'alamat 6to4 2002::/16 tidak diizinkan'
  return null
}

/**
 * Validasi base URL Muse anti SSRF/eksfiltrasi key.
 *
 * Key Muse dikirim sebagai Bearer ke base ini, jadi base tidak boleh bisa
 * diarahkan admin nakal/kompromi ke layanan internal atau metadata cloud:
 * - hanya http/https, tanpa username/password, tanpa query/fragment;
 * - http hanya untuk loopback persis (127.0.0.1, localhost, ::1) — tempat
 *   MusangAPI lokal jalan; host publik wajib https;
 * - IP privat/link-local/metadata/CGNAT dan hostname .local/.internal ditolak
 *   apa pun skemanya.
 * Nilai lolos dinormalisasi (host huruf kecil, slash ekor dibuang).
 */
export function validateMuseBaseUrl(raw: string): MuseBaseValidationResult {
  if (typeof raw !== 'string' || !raw.trim()) return invalidBase('base URL kosong')
  const text = raw.trim()
  if (text.length > MAX_MUSE_BASE_LENGTH) {
    return invalidBase(`terlalu panjang (maksimal ${MAX_MUSE_BASE_LENGTH} karakter)`)
  }
  // Parser URL membuang tab/newline dan memperlakukan \ sebagai / pada skema
  // khusus; tolak mentah-mentah supaya tidak ada penyelundupan host.
  if (/[\s\\\u0000-\u001f\u007f]/.test(text)) {
    return invalidBase('mengandung spasi, backslash, atau karakter kontrol')
  }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return invalidBase('bukan URL yang valid')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return invalidBase('skema harus http atau https')
  }
  if (url.username || url.password) {
    return invalidBase('tidak boleh mengandung username/password')
  }
  if (url.search || url.hash) {
    return invalidBase('tidak boleh mengandung query atau fragment')
  }
  if (!url.hostname) return invalidBase('hostname kosong')
  if (url.port === '0') return invalidBase('port 0 tidak diizinkan')

  // Hostname URL IPv6 terbungkus kurung siku; titik ekor FQDN dibuang untuk cek.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1'

  if (!isLoopback) {
    if (host.includes(':')) {
      const groups = parseIpv6(host)
      if (!groups) return invalidBase('alamat IPv6 tidak valid')
      const reason = ipv6RejectReason(groups)
      if (reason) return invalidBase(reason)
    } else {
      const octets = parseIpv4(host)
      if (octets) {
        const reason = ipv4RejectReason(octets)
        if (reason) return invalidBase(reason)
      } else {
        if (
          host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa') ||
          host.endsWith('.localhost') || host.endsWith('.localdomain')
        ) {
          return invalidBase('hostname internal (.local/.internal) tidak diizinkan')
        }
        if (!host.includes('.') || host.startsWith('.') || host.includes('..')) {
          return invalidBase('hostname harus domain publik lengkap')
        }
      }
    }
    if (url.protocol !== 'https:') {
      return invalidBase('host publik wajib https (http hanya untuk loopback)')
    }
  }

  const path = url.pathname.replace(/\/+$/, '')
  return { ok: true, value: `${url.protocol}//${url.host}${path}` }
}

function setting(key: string): string {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return (row?.value || '').trim()
  } catch {
    return ''
  }
}

export function museApiKey(): string {
  return setting(MUSE_KEY_SETTING) || (process.env.MUSE2API_KEY || '').trim()
}

export function museBaseUrl(): string {
  // Setting DB/env yang tidak lolos validasi (mis. warisan sebelum validasi
  // ada, atau diubah langsung di DB) tidak pernah dipakai: jatuh ke sumber
  // berikutnya yang aman, terakhir default loopback.
  const fromDb = setting(MUSE_BASE_SETTING)
  if (fromDb) {
    const validated = validateMuseBaseUrl(fromDb)
    if (validated.ok) return validated.value
  }
  const fromEnv = (process.env.MUSE_BASE || '').trim()
  if (fromEnv) {
    const validated = validateMuseBaseUrl(fromEnv)
    if (validated.ok) return validated.value
  }
  return DEFAULT_MUSE_BASE
}

export function museStatus(): {
  configured: boolean
  source: 'database' | 'env' | 'none'
  base: string
} {
  const dbKey = setting(MUSE_KEY_SETTING)
  const envKey = (process.env.MUSE2API_KEY || '').trim()
  const key = dbKey || envKey
  return {
    configured: !!key,
    source: dbKey ? 'database' : envKey ? 'env' : 'none',
    base: museBaseUrl(),
  }
}

export function saveMuseCredentials(apiKey: string, baseUrl: string): void {
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  const base = typeof baseUrl === 'string' ? baseUrl.trim() : ''
  // Base kosong berarti "tidak mengubah base" (update key saja). Base yang
  // diisi wajib lolos validasi sebelum apa pun disimpan, supaya key tidak
  // ikut tersimpan menunjuk base berbahaya.
  let normalizedBase = ''
  if (base) {
    const validated = validateMuseBaseUrl(base)
    // `ok === false`, bukan `!ok`: tsconfig proyek (strict: false, TS 6.0)
    // tidak me-narrow `!x.ok` ke cabang false.
    if (validated.ok === false) throw new MuseBaseValidationError(validated.error)
    normalizedBase = validated.value
  }
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  )
  db.transaction(() => {
    if (key) upsert.run(MUSE_KEY_SETTING, key)
    if (normalizedBase) upsert.run(MUSE_BASE_SETTING, normalizedBase)
  })()
}

export function deleteMuseCredentials(): void {
  db.prepare('DELETE FROM app_settings WHERE key IN (?, ?)').run(MUSE_KEY_SETTING, MUSE_BASE_SETTING)
}

export class MuseApiError extends Error {
  constructor(message: string, public status?: number, public upstream?: any) {
    super(message)
    this.name = 'MuseApiError'
  }
}

/** POST ke endpoint MusangAPI dengan Bearer key. */
export async function museRequest(
  path: string,
  body: Record<string, any>,
  opts: { timeoutMs?: number; method?: string; headers?: Record<string, string> } = {},
): Promise<any> {
  const key = museApiKey()
  if (!key) throw new MuseApiError('Kredensial MuseAI belum diatur admin')
  const url = `${museBaseUrl()}${path}`
  const res = await fetch(url, {
    method: opts.method || 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    body: opts.method === 'GET' ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(opts.timeoutMs || 300000),
  })
  const text = await res.text()
  let json: any
  try { json = JSON.parse(text) } catch { throw new MuseApiError(`Respons bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`) }
  if (!res.ok) {
    throw new MuseApiError(json?.error?.message || json?.message || `MuseAI HTTP ${res.status}`, res.status, json)
  }
  return json
}
