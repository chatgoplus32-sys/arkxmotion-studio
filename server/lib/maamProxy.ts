import { isIP } from 'node:net'
import { ProxyAgent } from 'undici'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { getMaamAccountRow } from './maamAccounts.js'
import {
  decryptMaamSecret,
  encryptMaamSecret,
  isEncryptedMaamSecret,
  proxyUrlHasCredentials,
} from './maamCrypto.js'
import type { MaamAccount } from './maamTypes.js'
import { vpnLocalPort } from './maamVpn.js'

ensureMaamTables()

export interface ParsedProxy {
  protocol: 'http' | 'socks5'
  host: string
  port: number
  username?: string
  password?: string
}

const BLOCKED_HOSTS = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1|\[::ffff:127|::ffff:127)/i

function isBlockedIp(host: string): boolean {
  if (BLOCKED_HOSTS.test(host)) return true
  if (/^\d+$/.test(host)) {
    const n = Number(host)
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) return true
    const dotted = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
    return BLOCKED_HOSTS.test(dotted)
  }
  if (isIP(host) === 6 && /::ffff:/i.test(host)) return true
  if (isIP(host) === 4) {
    const octets = host.split('.').map(Number)
    if (octets[0] === 0 || octets[0] >= 224) return true
  }
  return false
}

export function parseMaamProxyUrl(raw: string): ParsedProxy {
  const url = new URL(raw)
  const protocol = url.protocol === 'socks5:' ? 'socks5' : url.protocol === 'http:' ? 'http' : null
  if (!protocol) throw new Error('Proxy hanya mendukung http:// atau socks5://')
  const port = Number(url.port || (protocol === 'http' ? 80 : 1080))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port proxy tidak valid')
  return {
    protocol,
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  }
}

export function validateMaamProxyUrl(raw: string): void {
  const parsed = parseMaamProxyUrl(raw)
  // undici ProxyAgent tidak bisa menjalankan socks5 — tolak di depan dengan
  // alasan jelas, bukan diterima lalu Tes/chat selalu gagal.
  if (parsed.protocol === 'socks5') {
    throw new Error('Proxy socks5 belum didukung di web — pakai endpoint http:// (mis. http://user:pass@host:port)')
  }
  if (isBlockedIp(parsed.host)) throw new Error('Alamat proxy tidak diizinkan')
}

/**
 * URL proxy berkredensial disimpan terenkripsi (skema yang sama dengan
 * proxy akun Fase 1); tanpa kredensial disimpan apa adanya. Kunci tidak
 * dikonfigurasi -> encrypt melempar (fail-closed), bukan plaintext diam-diam.
 */
export function encodeProxyUrlForStorage(url: string): string {
  return proxyUrlHasCredentials(url) ? encryptMaamSecret(url) : url
}

/** Kebalikan encode di atas; nilai lama plaintext dibaca apa adanya. */
export function decodeProxyUrlFromStorage(stored: string): string {
  return isEncryptedMaamSecret(stored) ? decryptMaamSecret(stored) : stored
}

/**
 * Hapus pool milik user: akun yang menunjuk ke pool ini dijadikan direct,
 * semua node-nya ikut terhapus. Kembalikan false bila pool tidak ditemukan
 * (termasuk milik user lain) — pemanggil membalas 404.
 */
export function hapusMaamProxyPool(userId: number, poolId: number): boolean {
  return db.transaction(() => {
    const pool = db.prepare('SELECT id FROM maam_proxy_pools WHERE id = ? AND user_id = ?').get(poolId, userId)
    if (!pool) return false
    db.prepare('UPDATE maam_accounts SET proxy_pool_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE proxy_pool_id = ? AND user_id = ?')
      .run(poolId, userId)
    db.prepare('DELETE FROM maam_proxy_nodes WHERE pool_id = ? AND user_id = ?').run(poolId, userId)
    db.prepare('DELETE FROM maam_proxy_pools WHERE id = ? AND user_id = ?').run(poolId, userId)
    return true
  })()
}

function fnv1a(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function pinNodeForAccount(uuid: string, nodes: string[]): string {
  if (nodes.length === 0) throw new Error('Tidak ada proxy node')
  return nodes[fnv1a(uuid) % nodes.length]!
}

export function markMaamProxyFailure(nodeId: number): void {
  const row = db.prepare('SELECT fail_count FROM maam_proxy_nodes WHERE id = ?')
    .get(nodeId) as { fail_count: number } | undefined
  if (!row) return
  const fail = row.fail_count + 1
  const cooldown = fail >= 2 ? Date.now() + 60_000 : 0
  db.prepare('UPDATE maam_proxy_nodes SET fail_count = ?, cooldown_until = ? WHERE id = ?')
    .run(fail >= 2 ? 0 : fail, cooldown, nodeId)
}

type ProxyRow = { id: number; url: string; fail_count: number; cooldown_until: number }

export async function resolveMaamProxy(
  userId: number,
  accountId: number,
): Promise<{ url: string; dispatcher?: ProxyAgent; viaVpn?: boolean } | null> {
  const account = getMaamAccountRow(userId, accountId)
  // VPN WireGuard (tab VPN) diutamakan: HTTP inbound lokal dari tunnel.
  // Bila profil terputus, JANGAN fallback diam-diam ke direct/proxy lain —
  // akun yang sengaja memakai VPN harus gagal jelas.
  if (account.vpn_profile_id) {
    const port = vpnLocalPort(account.vpn_profile_id, userId)
    if (!port) throw new Error('VPN akun terputus — sambungkan dulu di tab VPN Multi-Agent')
    const localUrl = `http://127.0.0.1:${port}`
    return { url: localUrl, dispatcher: new ProxyAgent(localUrl), viaVpn: true }
  }
  if (account.proxy_url) {
    validateMaamProxyUrl(account.proxy_url)
    return { url: account.proxy_url, dispatcher: new ProxyAgent(account.proxy_url) }
  }
  if (!account.proxy_pool_id) return null

  const now = Date.now()
  const rows = (db.prepare(
    `SELECT id, url, fail_count, cooldown_until FROM maam_proxy_nodes
     WHERE user_id = ? AND pool_id = ? AND cooldown_until <= ? ORDER BY id ASC`,
  ).all(userId, account.proxy_pool_id, now) as ProxyRow[])
    .map((r) => ({ ...r, url: decodeProxyUrlFromStorage(r.url) }))
  if (rows.length === 0) throw new Error('Semua proxy node sedang cooldown — direct connection diblokir')

  const chosen = pinNodeForAccount(account.uuid, rows.map((r) => r.url))
  const row = rows.find((r) => r.url === chosen) || rows[0]!
  validateMaamProxyUrl(row.url)
  return { url: row.url, dispatcher: new ProxyAgent(row.url) }
}

/** Dispatcher proxy untuk panggilan keluar sebuah akun; tanpa proxy -> undefined (direct). */
export async function dispatcherForAccount(account: MaamAccount): Promise<ProxyAgent | undefined> {
  // Akun VPN-saja (tanpa proxy_url/pool) tetap harus lewat tunnel — tanpa
  // vpn_profile_id di cek ini, chat diam-diam keluar direct.
  if (!account.proxy_url && !account.proxy_pool_id && !account.vpn_profile_id) return undefined
  const resolved = await resolveMaamProxy(account.user_id, account.id)
  return resolved?.dispatcher
}

/** Negara asal IP keluar (best-effort; jaringan terbatas -> kosong). */
export async function negaraDariIp(ip: string, fetchFn: typeof fetch = fetch): Promise<{ country?: string; countryCode?: string }> {
  if (!ip) return {}
  try {
    const res = await fetchFn(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return {}
    const d: any = await res.json()
    return {
      country: String(d?.country_name || '') || undefined,
      countryCode: String(d?.country_code || '') || undefined,
    }
  } catch {
    return {}
  }
}

export async function testMaamProxyNode(raw: string, opts?: { allowLocalTunnel?: boolean }): Promise<{
  ok: boolean
  exitIp?: string
  country?: string
  countryCode?: string
  latencyMs: number
  error?: string
}> {
  const started = Date.now()
  try {
    // Tunnel VPN internal memang 127.0.0.1:<port> — hanya boleh bila pemanggil
    // membuktikan URL ini berasal dari resolveMaamProxy viaVpn, dan host-nya
    // persis loopback itu. Proxy isian user tetap diblokir alamat lokal.
    const parsed = parseMaamProxyUrl(raw)
    if (!(opts?.allowLocalTunnel && parsed.host === '127.0.0.1')) validateMaamProxyUrl(raw)
    const agent = new ProxyAgent(raw)
    const res = await fetch('https://api.ipify.org?format=json', { dispatcher: agent as any, signal: AbortSignal.timeout(15000) } as RequestInit)
    const data = await res.json().catch(() => ({})) as any
    const exitIp = String(data?.ip || '')
    const lokasi = res.ok ? await negaraDariIp(exitIp) : {}
    return { ok: res.ok, exitIp, ...lokasi, latencyMs: Date.now() - started }
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } })?.cause
    const sebab = cause?.code || cause?.message || (e instanceof Error ? e.message : 'Gagal')
    return { ok: false, latencyMs: Date.now() - started, error: `Trafik tidak keluar lewat proxy/VPN (${sebab})`.slice(0, 300) }
  }
}
