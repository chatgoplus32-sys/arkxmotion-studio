/**
 * VPN WireGuard untuk Multi-Agent ("Keamanan & Jaringan").
 *
 * Alur:
 *  1. User menempel/mengunggah file .conf WireGuard.
 *  2. Server mem-parse & memvalidasi, lalu menyimpan SELURUH .conf
 *     TERENKRIPSI (envelope MAAM, kunci MAAM_ENCRYPTION_KEY). Private key
 *     tidak pernah dikembalikan ke klien, tidak dilog, dan tidak disimpan
 *     plaintext di DB.
 *  3. Connect menjalankan tunnel lokal TANPA root lewat sing-box (userspace
 *     WireGuard endpoint) + HTTP inbound 127.0.0.1:<port>. Konfigurasi
 *     runtime 0600 ditulis sebentar, lalu DIHAPUS setelah proses start.
 *  4. Akun MAAM di-bind ke profil VPN; request keluar akun itu memakai
 *     http://127.0.0.1:<port> (diutamakan di atas proxy pool).
 *  5. Status Tersambung/Terputus + IP keluar/negara bisa diuji dari UI.
 *
 * Binary sing-box adalah dependensi runtime di VPS (tidak di-vendor):
 * set MAAM_SINGBOX_BIN (default 'sing-box' di PATH). Tanpa binary, connect
 * gagal dengan pesan jelas dan status 'error' — akun tidak dipaksa direct
 * diam-diam selama profil ter-bind, request akun akan gagal jelas.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { ProxyAgent } from 'undici'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import {
  decryptMaamSecret,
  encryptMaamSecret,
  fingerprintMaamSecret,
} from './maamCrypto.js'

ensureMaamTables()

const CONNECT_TIMEOUT_MS = 15_000
const RUNTIME_DIR = path.join(process.cwd(), 'data', 'vpn')

// ── Parse .conf ────────────────────────────────────────────────────────────

export interface WireguardPeer {
  publicKey: string
  presharedKey?: string
  endpointHost: string
  endpointPort: number
  allowedIps: string[]
  persistentKeepalive?: number
}

export interface WireguardConf {
  addresses: string[]
  dns: string[]
  mtu?: number
  privateKey: string
  peers: WireguardPeer[]
}

/**
 * Parser .conf WireGuard (format INI: [Interface] / [Peer]). Melempar Error
 * berpesan manusiawi bila wajib ada yang kurang. Tidak pernah mencetak isi key.
 */
export function parseWireguardConf(raw: string): WireguardConf {
  const text = String(raw || '').replace(/\r\n/g, '\n').trim()
  if (!text) throw new Error('File .conf kosong')
  if (!/\[Interface\]/i.test(text)) throw new Error('Bagian [Interface] tidak ditemukan')
  if (!/\[Peer\]/i.test(text)) throw new Error('Bagian [Peer] tidak ditemukan')

  let section = ''
  const iface: Record<string, string[]> = {}
  const peers: Record<string, string[]>[] = []
  for (const lineRaw of text.split('\n')) {
    const line = lineRaw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const header = /^\[(Interface|Peer)\]$/i.exec(line)
    if (header) {
      section = header[1]!.toLowerCase()
      if (section === 'peer') peers.push({})
      continue
    }
    const eq = line.indexOf('=')
    if (eq < 0) continue
    const key = line.slice(0, eq).trim().toLowerCase()
    const value = line.slice(eq + 1).trim()
    if (!value) continue
    const target = section === 'interface' ? iface : section === 'peer' ? peers[peers.length - 1] : undefined
    if (!target) continue
    ;(target[key] ||= []).push(value)
  }

  const single = (m: Record<string, string[]> | undefined, k: string) => (m?.[k]?.[0] || '').trim()

  const privateKey = single(iface, 'privatekey')
  if (!privateKey) throw new Error('PrivateKey di [Interface] wajib diisi')
  const addresses = (iface['address'] || []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)
  if (addresses.length === 0) throw new Error('Address di [Interface] wajib diisi')
  const dns = (iface['dns'] || []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)
  const mtuRaw = Number(single(iface, 'mtu'))
  const mtu = Number.isFinite(mtuRaw) && mtuRaw > 0 ? Math.round(mtuRaw) : undefined

  if (peers.length === 0) throw new Error('Minimal satu [Peer] diperlukan')
  const parsedPeers: WireguardPeer[] = peers.map((p, i) => {
    const publicKey = single(p, 'publickey')
    if (!publicKey) throw new Error(`PublicKey di [Peer] #${i + 1} wajib diisi`)
    const endpoint = single(p, 'endpoint')
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(endpoint) || /^([^:\s]+):(\d+)$/.exec(endpoint)
    if (!m) throw new Error(`Endpoint di [Peer] #${i + 1} harus host:port`)
    const allowedIps = (p['allowedips'] || []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)
    const keepaliveRaw = Number(single(p, 'persistentkeepalive'))
    return {
      publicKey,
      presharedKey: single(p, 'presharedkey') || undefined,
      endpointHost: m[1]!,
      endpointPort: Number(m[2]),
      allowedIps: allowedIps.length ? allowedIps : ['0.0.0.0/0', '::/0'],
      persistentKeepalive: Number.isFinite(keepaliveRaw) && keepaliveRaw > 0 ? Math.round(keepaliveRaw) : undefined,
    }
  })

  return { addresses, dns, mtu, privateKey, peers: parsedPeers }
}

// ── Konfigurasi sing-box ───────────────────────────────────────────────────

/**
 * Bangun konfigurasi sing-box (>= 1.11, skema endpoint WireGuard + DNS format baru) dengan HTTP
 * inbound lokal. Fungsi murni supaya bisa diuji tanpa binary.
 */
export function buildSingboxConfig(conf: WireguardConf, listenPort: number): Record<string, unknown> {
  const peer = conf.peers[0]!
  const endpoint: Record<string, unknown> = {
    type: 'wireguard',
    tag: 'wg-out',
    address: conf.addresses,
    private_key: conf.privateKey,
    peers: [
      {
        address: peer.endpointHost,
        port: peer.endpointPort,
        public_key: peer.publicKey,
        ...(peer.presharedKey ? { pre_shared_key: peer.presharedKey } : {}),
        allowed_ips: peer.allowedIps,
        ...(peer.persistentKeepalive ? { persistent_keepalive_interval: peer.persistentKeepalive } : {}),
      },
    ],
    ...(conf.mtu ? { mtu: conf.mtu } : {}),
  }
  const config: Record<string, unknown> = {
    log: { level: 'warn', timestamp: true },
    inbounds: [{ type: 'http', tag: 'http-in', listen: '127.0.0.1', listen_port: listenPort }],
    endpoints: [endpoint],
    route: { final: 'wg-out' },
  }
  if (conf.dns.length) {
    // Format DNS server sing-box >= 1.12 (legacy {address} dihapus di 1.14):
    // { type: 'udp', tag, server, detour }. DNS dari .conf WireGuard umumnya
    // IP polos; skema/port eksplisit bila ada tetap dihormati.
    config.dns = {
      servers: conf.dns.map((raw, i) => {
        const m = raw.trim().match(/^(?:(udp|tcp|tls|https):\/\/)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?(\/.*)?$/)
        const type = m?.[1] ?? 'udp'
        const server = (m?.[2] ?? raw.trim()).replace(/^\[|\]$/g, '')
        const port = m?.[3] ? Number(m[3]) : undefined
        return {
          type,
          tag: i === 0 ? 'wg-dns' : `wg-dns-${i + 1}`,
          server,
          ...(port ? { server_port: port } : {}),
          ...(type === 'https' && m?.[4] ? { path: m[4] } : {}),
          detour: 'wg-out',
        }
      }),
      final: 'wg-dns',
    }
    // Cadangan DNS publik (tetap lewat tunnel): DNS internal .conf yang mati
    // tidak boleh membuat semua request gagal resolve padahal tunnel hidup.
    const servers = (config.dns as { servers: Record<string, unknown>[] }).servers
    if (!servers.some((srv) => srv.server === '1.1.1.1')) {
      servers.push({ type: 'udp', tag: 'wg-dns-fallback', server: '1.1.1.1', detour: 'wg-out' })
    }
  }
  return config
}

// ── Proses tunnel ─────────────────────────────────────────────────────────

interface RunningVpn {
  child: ChildProcess
  port: number
  startedAt: number
  stderrTail: () => string
}

const running = new Map<number, RunningVpn>()

function singboxBin(): string {
  return (process.env.MAAM_SINGBOX_BIN || 'sing-box').trim()
}

/** Apakah binary sing-box tersedia di server (untuk ditampilkan di UI). */
export function singboxStatus(): { available: boolean; bin: string } {
  const bin = singboxBin()
  const r = spawnSync(bin, ['version'], { timeout: 5000, encoding: 'utf8' })
  return { available: !r.error && r.status === 0, bin }
}

function portAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, '127.0.0.1')
  })
}

async function pickPort(profileId: number): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = 20100 + ((profileId + i) % 900)
    if (!runningPorts().has(port) && (await portAvailable(port))) return port
  }
  throw new Error('Tidak ada port lokal yang bebas untuk tunnel VPN')
}

function runningPorts(): Set<number> {
  return new Set([...running.values()].map((r) => r.port))
}

function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect({ host: '127.0.0.1', port })
      sock.once('connect', () => { sock.destroy(); resolve() })
      sock.once('error', () => {
        sock.destroy()
        if (Date.now() > deadline) reject(new Error('Tunnel VPN tidak siap (port lokal tidak merespons)'))
        else setTimeout(attempt, 300)
      })
    }
    attempt()
  })
}

function killChild(child: ChildProcess): void {
  if (child.exitCode !== null || child.killed) return
  try { child.kill('SIGTERM') } catch { /* sudah mati */ }
  const t = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* sudah mati */ } }, 3000)
  t.unref?.()
}

// Pastikan tidak ada proses tunnel yang tertinggal saat server mati.
let shutdownHooked = false
function hookShutdown(): void {
  if (shutdownHooked) return
  shutdownHooked = true
  // HANYA event 'exit': memasang listener SIGTERM/SIGINT akan MENGGANTI
  // perilaku default Node dan bisa membuat pm2/restart tidak bisa
  // menghentikan server. 'exit' tidak mengubah semantik sinyal.
  process.once('exit', () => { for (const r of running.values()) killChild(r.child) })
}

// ── Baris DB ─────────────────────────────────────────────────────────────

interface VpnRow {
  id: number
  user_id: number
  name: string
  kind: string
  conf_enc: string
  key_fp: string
  endpoint: string
  addresses: string
  allowed_ips: string
  dns: string
  mtu: number | null
  socks_port: number | null
  status: string
  exit_ip: string
  country_code: string
  last_error: string
  connected_at: string | null
  created_at: string
  updated_at: string
}

export interface VpnProfilePublic {
  id: number
  name: string
  kind: 'wireguard'
  status: 'disconnected' | 'connected' | 'error'
  endpoint: string
  addresses: string[]
  allowedIps: string[]
  dns: string[]
  mtu: number | null
  socksPort: number | null
  exitIp: string
  countryCode: string
  lastError: string
  connectedAt: string | null
  createdAt: string
  /** .conf tersimpan terenkripsi di server (isi tidak pernah dikirim). */
  hasConf: true
}

function publicOf(row: VpnRow): VpnProfilePublic {
  return {
    id: row.id,
    name: row.name,
    kind: 'wireguard',
    status: row.status as VpnProfilePublic['status'],
    endpoint: row.endpoint,
    addresses: row.addresses ? row.addresses.split(',').filter(Boolean) : [],
    allowedIps: row.allowed_ips ? row.allowed_ips.split(',').filter(Boolean) : [],
    dns: row.dns ? row.dns.split(',').filter(Boolean) : [],
    mtu: row.mtu,
    socksPort: row.socks_port,
    exitIp: row.exit_ip,
    countryCode: row.country_code,
    lastError: row.last_error,
    connectedAt: row.connected_at,
    createdAt: row.created_at,
    hasConf: true,
  }
}

function getRow(userId: number, id: number): VpnRow {
  const row = db.prepare('SELECT * FROM maam_vpn_profiles WHERE id = ? AND user_id = ?').get(id, userId) as VpnRow | undefined
  if (!row) throw new Error('not found')
  return row
}

// ── CRUD ─────────────────────────────────────────────────────────────────

export function listVpnProfiles(userId: number): VpnProfilePublic[] {
  const rows = db.prepare('SELECT * FROM maam_vpn_profiles WHERE user_id = ? ORDER BY id DESC').all(userId) as VpnRow[]
  return rows.map(publicOf)
}

export function saveVpnProfile(userId: number, name: string, confText: string): VpnProfilePublic {
  const conf = parseWireguardConf(confText)
  const profileName = String(name || '').trim().slice(0, 80) || `WireGuard ${new Date().toLocaleDateString('id-ID')}`
  const peer = conf.peers[0]!
  const encrypted = encryptMaamSecret(String(confText).trim())
  const r = db.prepare(
    `INSERT INTO maam_vpn_profiles (user_id, name, conf_enc, key_fp, endpoint, addresses, allowed_ips, dns, mtu)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    profileName,
    encrypted,
    fingerprintMaamSecret(conf.privateKey),
    `${peer.endpointHost}:${peer.endpointPort}`,
    conf.addresses.join(','),
    peer.allowedIps.join(','),
    conf.dns.join(','),
    conf.mtu ?? null,
  )
  return publicOf(getRow(userId, Number(r.lastInsertRowid)))
}

export async function deleteVpnProfile(userId: number, id: number): Promise<void> {
  getRow(userId, id)
  await disconnectVpnProfile(userId, id)
  db.prepare('UPDATE maam_accounts SET vpn_profile_id = NULL WHERE user_id = ? AND vpn_profile_id = ?').run(userId, id)
  db.prepare('DELETE FROM maam_vpn_profiles WHERE id = ? AND user_id = ?').run(id, userId)
}

// ── Connect / disconnect / test ─────────────────────────────────────────

export async function connectVpnProfile(userId: number, id: number): Promise<VpnProfilePublic> {
  const row = getRow(userId, id)
  if (row.status === 'connected' && running.has(id)) return publicOf(row)

  let conf: WireguardConf
  try {
    conf = parseWireguardConf(decryptMaamSecret(row.conf_enc))
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 160) : 'Konfigurasi VPN tidak terbaca'
    db.prepare("UPDATE maam_vpn_profiles SET status = 'error', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(msg, id)
    throw new Error(msg)
  }

  const bin = singboxBin()
  const check = spawnSync(bin, ['version'], { timeout: 5000, encoding: 'utf8' })
  if (check.error || check.status !== 0) {
    const msg = `Binary sing-box tidak ditemukan/gagal dijalankan (${bin}). Pasang sing-box di VPS atau set MAAM_SINGBOX_BIN.`
    db.prepare("UPDATE maam_vpn_profiles SET status = 'error', last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(msg, id)
    throw new Error(msg)
  }

  const port = await pickPort(id)
  fs.mkdirSync(RUNTIME_DIR, { recursive: true, mode: 0o700 })
  const cfgPath = path.join(RUNTIME_DIR, `wg-${id}-${process.pid}.json`)
  fs.writeFileSync(cfgPath, JSON.stringify(buildSingboxConfig(conf, port), null, 2), { mode: 0o600 })

  const child = spawn(bin, ['run', '-c', cfgPath], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-800) })
  child.once('exit', () => {
    running.delete(id)
    // Proses mati tak terduga → jangan tetap "connected".
    try {
      db.prepare("UPDATE maam_vpn_profiles SET status = 'disconnected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'connected'").run(id)
    } catch { /* DB sedang tutup */ }
  })

  try {
    await waitForPort(port, CONNECT_TIMEOUT_MS)
  } catch (e) {
    killChild(child)
    const msg = `${e instanceof Error ? e.message : 'Tunnel gagal'}${stderr ? `: ${stderr.slice(-300)}` : ''}`
    db.prepare("UPDATE maam_vpn_profiles SET status = 'error', last_error = ?, socks_port = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(msg.slice(0, 500), id)
    throw new Error(msg)
  } finally {
    // Private key tidak boleh tertinggal plaintext di disk.
    try { fs.unlinkSync(cfgPath) } catch { /* sudah hilang */ }
  }

  running.set(id, { child, port, startedAt: Date.now(), stderrTail: () => stderr })
  hookShutdown()
  db.prepare(
    "UPDATE maam_vpn_profiles SET status = 'connected', socks_port = ?, last_error = '', connected_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(port, id)
  // Uji IP/negara keluar di latar (tidak menggagalkan connect).
  void testVpnProfile(userId, id).catch(() => { /* best-effort */ })
  return publicOf(getRow(userId, id))
}

export async function disconnectVpnProfile(userId: number, id: number): Promise<VpnProfilePublic> {
  getRow(userId, id)
  const run = running.get(id)
  if (run) {
    killChild(run.child)
    running.delete(id)
  }
  db.prepare("UPDATE maam_vpn_profiles SET status = 'disconnected', socks_port = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
  return publicOf(getRow(userId, id))
}

/**
 * Uji IP keluar/negara lewat tunnel profil. Bila profil belum tersambung:
 * kembalikan status apa adanya tanpa memanggil jaringan.
 */
/**
 * Ambil IP keluar lewat dispatcher (proxy/tunnel). Endpoint ipify HTTPS
 * bisa macet dari tunnel tertentu (teramati pada profil FREE: HTTPS ke
 * api.ipify.org timeout, padahal HTTP ke sana + HTTPS ke situs lain
 * jalan) — jadi ada rangkaian cadangan echo-IP. HTTP polos hanya dipakai
 * untuk echo IP (tidak ada data sensitif), dan hanya bila HTTPS gagal.
 */
export async function fetchExitIpViaDispatcher(dispatcher: unknown): Promise<string> {
  const probes: Array<{ url: string; json: boolean }> = [
    { url: 'https://api.ipify.org?format=json', json: true },
    { url: 'http://api.ipify.org?format=json', json: true },
    { url: 'https://icanhazip.com', json: false },
    { url: 'https://ifconfig.me/ip', json: false },
    { url: 'https://api64.ipify.org?format=json', json: true },
  ]
  let lastErr: unknown = null
  for (const probe of probes) {
    try {
      const res = await fetch(probe.url, { dispatcher, signal: AbortSignal.timeout(12_000) } as RequestInit)
      if (!res.ok) continue
      let ip = ''
      if (probe.json) {
        const d = (await res.json().catch(() => ({}))) as { ip?: string }
        ip = String(d?.ip || '').trim()
      } else {
        ip = ((await res.text()).trim().split(/\s+/)[0] || '').trim()
      }
      if (ip && net.isIP(ip)) return ip
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Semua endpoint echo-IP gagal')
}

export async function testVpnProfile(userId: number, id: number): Promise<{
  ok: boolean
  connected: boolean
  exitIp?: string
  country?: string
  countryCode?: string
  latencyMs: number
  error?: string
}> {
  const row = getRow(userId, id)
  const run = running.get(id)
  if (!run || row.status !== 'connected') {
    return { ok: false, connected: false, latencyMs: 0, error: 'VPN terputus — sambungkan dulu' }
  }
  const started = Date.now()
  try {
    const agent = new ProxyAgent(`http://127.0.0.1:${run.port}`)
    const exitIp = await fetchExitIpViaDispatcher(agent)
    let country = ''
    let countryCode = ''
    {
      try {
        const geo = await fetch(`https://ipapi.co/${encodeURIComponent(exitIp)}/json/`, { signal: AbortSignal.timeout(8000) })
        const g = (await geo.json()) as { country_name?: string; country_code?: string }
        country = String(g?.country_name || '')
        countryCode = String(g?.country_code || '')
      } catch { /* lokasi best-effort */ }
    }
    db.prepare('UPDATE maam_vpn_profiles SET exit_ip = ?, country_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(exitIp, countryCode, id)
    return { ok: true, connected: true, exitIp, country, countryCode, latencyMs: Date.now() - started }
  } catch (e) {
    // undici menyembunyikan sebab asli di e.cause ("fetch failed" saja tidak
    // memberi tahu apa-apa) — tampilkan kode/pesan cause + ekor log sing-box.
    const cause = (e as { cause?: { code?: string; message?: string } })?.cause
    const sebab = cause?.code || cause?.message || (e instanceof Error ? e.message : 'Gagal menguji VPN')
    const log = run.stderrTail().trim().split('\n').filter(Boolean).slice(-2).join(' | ')
    return {
      ok: false,
      connected: true,
      latencyMs: Date.now() - started,
      error: `Tunnel tersambung lokal tapi trafik tidak keluar (${sebab}). Biasanya handshake WireGuard gagal: .conf kedaluwarsa/kunci tidak cocok, endpoint tidak terjangkau, atau UDP keluar diblokir VPS.${log ? ` Log sing-box: ${log.slice(-220)}` : ''}`.slice(0, 500),
    }
  }
}

/** Port HTTP inbound lokal untuk akun (null bila profil terputus). */
export function vpnLocalPort(profileId: number | null, userId: number): number | null {
  if (!profileId) return null
  const row = db.prepare("SELECT socks_port, status FROM maam_vpn_profiles WHERE id = ? AND user_id = ?").get(profileId, userId) as
    | { socks_port: number | null; status: string }
    | undefined
  return row && row.status === 'connected' ? row.socks_port : null
}
