import { ProxyAgent } from 'undici'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import type { MaamAccount } from './maamTypes.js'

ensureMaamTables()

export interface ParsedProxy {
  protocol: 'http' | 'socks5'
  host: string
  port: number
  username?: string
  password?: string
}

const BLOCKED_HOSTS = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[::1\]|::1)/i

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
  if (BLOCKED_HOSTS.test(parsed.host)) throw new Error('Alamat proxy tidak diizinkan')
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
): Promise<{ url: string; dispatcher?: ProxyAgent } | null> {
  const account = db.prepare('SELECT * FROM maam_accounts WHERE id = ? AND user_id = ?')
    .get(accountId, userId) as MaamAccount | undefined
  if (!account) throw new Error('not found')
  if (account.proxy_url) {
    validateMaamProxyUrl(account.proxy_url)
    return { url: account.proxy_url, dispatcher: new ProxyAgent(account.proxy_url) }
  }
  if (!account.proxy_pool_id) return null

  const now = Date.now()
  const rows = db.prepare(
    `SELECT id, url, fail_count, cooldown_until FROM maam_proxy_nodes
     WHERE user_id = ? AND pool_id = ? AND cooldown_until <= ? ORDER BY id ASC`,
  ).all(userId, account.proxy_pool_id, now) as ProxyRow[]
  if (rows.length === 0) throw new Error('Semua proxy node sedang cooldown — direct connection diblokir')

  const chosen = pinNodeForAccount(account.uuid, rows.map((r) => r.url))
  const row = rows.find((r) => r.url === chosen) || rows[0]!
  validateMaamProxyUrl(row.url)
  return { url: row.url, dispatcher: new ProxyAgent(row.url) }
}

export async function testMaamProxyNode(raw: string): Promise<{
  ok: boolean
  exitIp?: string
  latencyMs: number
  error?: string
}> {
  const started = Date.now()
  try {
    validateMaamProxyUrl(raw)
    const agent = new ProxyAgent(raw)
    const res = await fetch('https://api.ipify.org?format=json', { dispatcher: agent as any } as RequestInit)
    const data = await res.json().catch(() => ({}))
    return { ok: res.ok, exitIp: String(data?.ip || ''), latencyMs: Date.now() - started }
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, error: e instanceof Error ? e.message.slice(0, 160) : 'Gagal' }
  }
}
