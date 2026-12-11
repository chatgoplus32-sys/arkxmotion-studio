// Chat Muse via gateway Noise — port minimal dari MAAM desktop
// (aryarifki/MAAM protocol_muse.rs: fetch_gateway_creds, connect_muse_noise,
// encrypt_noise_request, MuseNoiseConn, stream_muse_reply untuk teks).
//
// Alur: POST /api/hatch/vm/wake -> lease-vm -> token (+notary) -> WebSocket
// wss://<gateway>/v1/noise?vm_id&auth_token&notary_token&app_id=hatch-web
// -> handshake Noise_XX_25519_AESGCM_SHA256 -> frame protobuf terenkripsi:
// SERVICE_DAEMON POST /chat/subscribe {delta_stream:true}, lalu
// POST /chat/stream {items:[{type:text,text}], node_id, capabilities}.
// Balasan NDJSON: delta.text_append / delta.message_done / agent.status.
//
// Batasan v1 (disengaja, jujur di UI): teks saja — unggah lampiran biner
// lewat FS daemon dan jalur CVM (delegation.*) tidak didukung; approval
// dibaca lewat unary GET /approvals (service sentinel) dan dijawab lewat
// POST /approvals/{id}/decide. WebSocket gateway memakai dispatcher proxy
// akun bila ada (undici WebSocket mendukung opsi dispatcher — CONNECT
// tunnel untuk http://, dan untuk socks5:// agen undici yang sama).
import crypto from 'node:crypto'
import { WebSocket as UndiciWebSocket } from 'undici'
import { maamSafeFetch, providerBase } from './http.js'

const BASE = () => providerBase('muse', 'https://muse.ai')
const NOISE_PROTOCOL_NAME = 'Noise_XX_25519_AESGCM_SHA256'
const MAX_NOISE_CHUNK = 65489
const REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_NOISE_WS = 'wss://hatch.metaaivm.com/v1/noise'
export const SERVICE_DAEMON = 0
export const SERVICE_SENTINEL = 1
/** Ukuran chunk /fs/write ke VM Muse (MAAM desktop: 512 KiB). */
export const MUSE_FS_CHUNK_BYTES = 524_288

/** Path relatif upload di VM — port build_muse_upload_rel_path (MAAM desktop). */
export function buildMuseUploadRelPath(filename: string, idx: number, tag?: string): string {
  const clean = filename.trim()
  const dot = clean.lastIndexOf('.')
  const stem = dot > 0 ? clean.slice(0, dot) : clean
  const ext = dot > 0 ? clean.slice(dot) : ''
  let safeStem = ''
  for (const c of stem) {
    if (safeStem.length >= 48) break
    safeStem += /[A-Za-z0-9._\-]/.test(c) ? c : '_'
  }
  if (!safeStem) safeStem = 'file'
  const safeExt = ext.split('').filter((c) => /[A-Za-z0-9.]/.test(c)).slice(0, 16).join('')
  const t = tag ?? crypto.randomUUID().replace(/-/g, '').slice(0, 6)
  return `workspace/user/files/${safeStem}_${idx}_${t}${safeExt}`
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', json: 'application/json',
  csv: 'text/csv', zip: 'application/zip', html: 'text/html', htm: 'text/html',
}

export function guessMimeByName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() || ''
  return MIME_BY_EXT[ext] || 'application/octet-stream'
}

/* ── util kripto ─────────────────────────────────────────────────────── */

export function noiseHash(data: Buffer): Buffer {
  return crypto.createHash('sha256').update(data).digest()
}

function hmac(key: Buffer, data: Buffer): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest()
}

/** HKDF Noise (2 output): temp=HMAC(salt,ikm); out1=HMAC(temp,0x01); out2=HMAC(temp,out1||0x02). */
export function noiseHkdf2(salt: Buffer, ikm: Buffer): [Buffer, Buffer] {
  const temp = hmac(salt, ikm)
  const out1 = hmac(temp, Buffer.from([1]))
  const out2 = hmac(temp, Buffer.concat([out1, Buffer.from([2])]))
  return [out1, out2]
}

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')

export interface X25519KeyPair {
  publicKey: crypto.KeyObject
  privateKey: crypto.KeyObject
  publicRaw: Buffer
}

export function generateX25519KeyPair(): X25519KeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519')
  const der = publicKey.export({ format: 'der', type: 'spki' }) as Buffer
  return { publicKey, privateKey, publicRaw: Buffer.from(der.subarray(der.length - 32)) }
}

export function x25519DH(privateKey: crypto.KeyObject, peerPublicRaw: Buffer): Buffer {
  const peer = crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, peerPublicRaw]),
    format: 'der',
    type: 'spki',
  })
  const secret = crypto.diffieHellman({ privateKey, publicKey: peer })
  if (secret.every((b) => b === 0)) throw new Error('Noise DH: public key tidak valid')
  return secret
}

function encodeNonce(n: number): Buffer {
  const buf = Buffer.alloc(12)
  buf.writeBigUInt64BE(BigInt(n), 4)
  return buf
}

/** State AEAD transport/stateless: kunci + nonce eksplisit per pesan. */
export class AeadState {
  private nonce = 0
  constructor(private readonly key: Buffer | null) {}

  encrypt(ad: Buffer, plaintext: Buffer): Buffer {
    if (!this.key) return plaintext
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, encodeNonce(this.nonce))
    cipher.setAAD(ad)
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
    this.nonce += 1
    return ct
  }

  decrypt(ad: Buffer, ciphertext: Buffer): Buffer {
    if (!this.key) return ciphertext
    if (ciphertext.length < 16) throw new Error('Noise decrypt: ciphertext terlalu pendek')
    const tag = ciphertext.subarray(ciphertext.length - 16)
    const data = ciphertext.subarray(0, ciphertext.length - 16)
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, encodeNonce(this.nonce))
    decipher.setAAD(ad)
    decipher.setAuthTag(tag)
    const pt = Buffer.concat([decipher.update(data), decipher.final()])
    this.nonce += 1
    return pt
  }
}

/** Initiator Noise_XX_25519_AESGCM_SHA256 (sisi klien seperti MAAM desktop). */
export class NoiseXXInitiator {
  private h: Buffer
  private ck: Buffer
  private k: Buffer | null = null
  private n = 0
  private readonly ePriv: crypto.KeyObject
  private readonly ePub: Buffer
  private readonly sPriv: crypto.KeyObject
  private readonly sPub: Buffer
  private rePub: Buffer | null = null

  constructor() {
    // InitializeSymmetric (spec §5.2): nama <= HASHLEN -> h = nama + nol;
    // lalu Initialize mencampur prologue (kosong di pemakaian kita).
    const nameBuf = Buffer.from(NOISE_PROTOCOL_NAME, 'utf8')
    this.h = nameBuf.length <= 32
      ? Buffer.concat([nameBuf, Buffer.alloc(32 - nameBuf.length)])
      : noiseHash(nameBuf)
    this.ck = this.h
    this.mixHash(Buffer.alloc(0))
    const s = generateX25519KeyPair()
    this.sPriv = s.privateKey
    this.sPub = s.publicRaw
    const e = generateX25519KeyPair()
    this.ePriv = e.privateKey
    this.ePub = e.publicRaw
  }

  private mixHash(data: Buffer): void {
    this.h = noiseHash(Buffer.concat([this.h, data]))
  }

  private mixKey(shared: Buffer): void {
    const [ck, k] = noiseHkdf2(this.ck, shared)
    this.ck = ck
    this.k = k
    this.n = 0
  }

  private encryptWithAd(ad: Buffer, plaintext: Buffer): Buffer {
    if (!this.k) return plaintext
    const cipher = crypto.createCipheriv('aes-256-gcm', this.k, encodeNonce(this.n))
    cipher.setAAD(ad)
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
    this.n += 1
    return ct
  }

  private decryptWithAd(ad: Buffer, ciphertext: Buffer): Buffer {
    if (!this.k) return ciphertext
    if (ciphertext.length < 16) throw new Error('Noise handshake decrypt: pesan terlalu pendek')
    const tag = ciphertext.subarray(ciphertext.length - 16)
    const data = ciphertext.subarray(0, ciphertext.length - 16)
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.k, encodeNonce(this.n))
    decipher.setAAD(ad)
    decipher.setAuthTag(tag)
    const pt = Buffer.concat([decipher.update(data), decipher.final()])
    this.n += 1
    return pt
  }

  /** encrypt_and_mix_hash (snow): enkripsi dengan ad=h saat ini, lalu mixHash(ciphertext). */
  private encAndMix(pt: Buffer): Buffer {
    const ct = this.encryptWithAd(this.h, pt)
    this.mixHash(ct)
    return ct
  }

  /** decrypt_and_mix_hash (snow): dekripsi dengan ad=h saat ini, lalu mixHash(ciphertext). */
  private decAndMix(ct: Buffer): Buffer {
    const pt = this.decryptWithAd(this.h, ct)
    this.mixHash(ct)
    return pt
  }

  /** Message 1: e + payload kosong. */
  writeMessage1(): Buffer {
    this.mixHash(this.ePub)
    return Buffer.concat([this.ePub, this.encAndMix(Buffer.alloc(0))])
  }

  /** Message 2: e, ee, s, es + payload — mengembalikan payload plaintext. */
  readMessage2(msg: Buffer): Buffer {
    if (msg.length < 32 + 48) throw new Error('Noise msg2 terlalu pendek')
    const rePub = Buffer.from(msg.subarray(0, 32))
    this.rePub = rePub
    this.mixHash(rePub)
    this.mixKey(x25519DH(this.ePriv, rePub))
    const rsPub = this.decAndMix(Buffer.from(msg.subarray(32, 80)))
    this.mixKey(x25519DH(this.ePriv, rsPub))
    return this.decAndMix(Buffer.from(msg.subarray(80)))
  }

  /** Message 3: s, se + payload kosong. */
  writeMessage3(): Buffer {
    if (!this.rePub) throw new Error('Noise msg3 sebelum msg2')
    const sCt = this.encAndMix(this.sPub)
    this.mixKey(x25519DH(this.sPriv, this.rePub))
    return Buffer.concat([sCt, this.encAndMix(Buffer.alloc(0))])
  }

  split(): { write: AeadState; read: AeadState } {
    const [k1, k2] = noiseHkdf2(this.ck, Buffer.alloc(0))
    return { write: new AeadState(k1), read: new AeadState(k2) }
  }
}

/* ── protobuf (port PbWriter/pb_decode) ──────────────────────────────── */

export class PbWriter {
  private parts: Buffer[] = []

  private varint(v: bigint): void {
    let x = v
    const bytes: number[] = []
    do {
      let b = Number(x & 0x7fn)
      x >>= 7n
      if (x > 0n) b |= 0x80
      bytes.push(b)
    } while (x > 0n)
    this.parts.push(Buffer.from(bytes))
  }

  private tag(field: number, wire: number): void {
    this.varint(BigInt((field << 3) | wire))
  }

  uint(field: number, v: number | bigint): this {
    this.tag(field, 0)
    this.varint(BigInt(v))
    return this
  }

  bool(field: number, v: boolean): this {
    return this.uint(field, v ? 1 : 0)
  }

  bytes(field: number, v: Uint8Array): this {
    this.tag(field, 2)
    this.varint(BigInt(v.length))
    this.parts.push(Buffer.from(v))
    return this
  }

  string(field: number, v: string): this {
    return this.bytes(field, Buffer.from(v, 'utf8'))
  }

  finish(): Buffer {
    return Buffer.concat(this.parts)
  }
}

export interface PbField {
  field: number
  int?: bigint
  bytes?: Buffer
}

export function pbInt(f: PbField | undefined): number | undefined {
  return f?.int !== undefined ? Number(f.int) : undefined
}

export function pbDecode(buf: Buffer): PbField[] {
  const out: PbField[] = []
  let pos = 0
  const readVarint = (): bigint => {
    let res = 0n
    let shift = 0n
    for (;;) {
      if (pos >= buf.length) throw new Error('pb: varint terpotong')
      const b = buf[pos++]
      res |= BigInt(b & 0x7f) << shift
      if ((b & 0x80) === 0) return res
      shift += 7n
      if (shift > 63n) throw new Error('pb: varint overflow')
    }
  }
  while (pos < buf.length) {
    const key = Number(readVarint())
    const field = key >> 3
    const wire = key & 7
    if (field === 0) throw new Error('pb: field 0')
    if (wire === 0) {
      out.push({ field, int: readVarint() })
    } else if (wire === 2) {
      const len = Number(readVarint())
      if (pos + len > buf.length) throw new Error('pb: bytes terpotong')
      out.push({ field, bytes: Buffer.from(buf.subarray(pos, pos + len)) })
      pos += len
    } else if (wire === 1) {
      pos = Math.min(pos + 8, buf.length)
    } else if (wire === 5) {
      pos = Math.min(pos + 4, buf.length)
    } else {
      throw new Error(`pb: wire tidak didukung ${wire}`)
    }
  }
  return out
}

export function pbGet(fields: PbField[], n: number): PbField | undefined {
  return fields.find((f) => f.field === n)
}

/** Port encrypt_noise_request: HTTP-like request dibungkus frame service, di-chunk, dienkripsi. */
export function encryptNoiseRequest(
  transport: AeadState,
  streamId: number,
  service: number,
  verb: string,
  path: string,
  body: Buffer,
): Buffer[] {
  const header = (name: string, value: string) =>
    new PbWriter().string(1, name).string(2, value).finish()
  let app = new PbWriter()
    .string(1, verb)
    .string(2, path)
    .bytes(3, header('Accept-Encoding', 'identity'))
  if (verb !== 'GET' || body.length > 0) {
    app = app.bytes(3, header('content-type', 'application/json'))
  }
  if (body.length > 0) app = app.bytes(4, body)
  const appBytes = app.bool(5, true).finish()
  const serviceFrame = new PbWriter().uint(1, streamId).bytes(2, appBytes).finish()
  const srWriter = new PbWriter()
  if (service !== 0) srWriter.uint(1, service)
  const serviceReq = srWriter.bytes(2, serviceFrame).finish()

  const total = Math.max(1, Math.ceil(serviceReq.length / MAX_NOISE_CHUNK))
  const chunkId = crypto.randomBytes(6).readUIntLE(0, 6)
  const frames: Buffer[] = []
  for (let i = 0; i < total; i++) {
    const slice = serviceReq.subarray(i * MAX_NOISE_CHUNK, Math.min((i + 1) * MAX_NOISE_CHUNK, serviceReq.length))
    const plain = new PbWriter()
      .uint(1, chunkId)
      .uint(2, i)
      .uint(3, total)
      .bytes(4, slice)
      .finish()
    frames.push(transport.encrypt(Buffer.alloc(0), plain))
  }
  return frames
}

/* ── kredensial gateway ──────────────────────────────────────────────── */

export class MuseAuthError extends Error {}
export class MuseFallbackError extends Error {}

export interface MuseGatewayCreds {
  vmId: string
  vmName: string
  gatewayUrl: string
  authToken: string
  notaryToken?: string
}

function museHttpHeaders(cookie: string): Record<string, string> {
  const origin = new URL(BASE()).origin
  return {
    Cookie: cookie,
    Origin: origin,
    Referer: `${origin}/`,
    Accept: 'application/json',
    'sec-ch-ua': '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  }
}

async function musePostJson(
  path: string,
  body: unknown,
  cookie: string,
  dispatcher?: unknown,
): Promise<{ status: number; json: any }> {
  const res = await maamSafeFetch(`${BASE()}${path}`, {
    method: 'POST',
    headers: { ...museHttpHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }, 'muse', { dispatcher })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* bukan JSON */ }
  return { status: res.status, json }
}

const credsCache = new Map<string, { creds: MuseGatewayCreds; expiresAt: number }>()
const CREDS_TTL_MS = 240_000

export async function fetchMuseGatewayCreds(
  cookie: string,
  dispatcher?: unknown,
  forceRefresh = false,
): Promise<MuseGatewayCreds> {
  const cacheKey = noiseHash(Buffer.from(cookie, 'utf8')).toString('hex')
  if (!forceRefresh) {
    const hit = credsCache.get(cacheKey)
    if (hit && Date.now() < hit.expiresAt) return hit.creds
    if (hit) credsCache.delete(cacheKey)
  }

  try {
    await musePostJson('/api/hatch/vm/wake', { retry_count: 0 }, cookie, dispatcher)
  } catch { /* wake bersifat best-effort */ }

  let leased: { vmId: string; vmName: string; gatewayUrl: string } | null = null
  for (const vmType of ['standard', 'hatch_vm']) {
    let r: { status: number; json: any }
    try {
      r = await musePostJson('/api/hatch/lease-vm', { vmType }, cookie, dispatcher)
    } catch (e) {
      throw new MuseFallbackError(`Gagal lease VM Muse: ${e instanceof Error ? e.message : 'error jaringan'}`)
    }
    if (r.status === 401 || r.status === 403) {
      throw new MuseAuthError('Sesi Muse sudah kedaluwarsa — simpan cookie baru')
    }
    if (r.status < 200 || r.status >= 300 || !r.json) continue
    const status = String(r.json.status || '')
    const gatewayUrl = String(r.json.gatewayUrl || '')
    const vmName = String(r.json.vmName || '')
    const vmId = String(r.json.vmId || vmName)
    if (status === 'assigned' && gatewayUrl && vmId) {
      leased = { vmId, vmName: vmName || vmId, gatewayUrl }
      break
    }
  }
  if (!leased) {
    throw new MuseFallbackError('VM Muse belum tersedia (lease gagal) — coba lagi sebentar lagi')
  }

  const tok = await musePostJson('/api/hatch/token', { vmAddress: leased.gatewayUrl, vmName: leased.vmName }, cookie, dispatcher)
  const authToken = typeof tok.json?.token === 'string' ? tok.json.token : ''
  if (!authToken) {
    throw new MuseFallbackError('Token gateway Muse tidak diterima dari muse.ai')
  }

  let notaryToken: string | undefined = typeof tok.json?.notary_token === 'string' ? tok.json.notary_token : undefined
  if (!notaryToken) {
    try {
      const nr = await musePostJson('/api/hatch/noise-notary-token', { vmName: leased.vmName }, cookie, dispatcher)
      const v = nr.json?.notaryToken ?? nr.json?.notary_token
      if (typeof v === 'string' && v) notaryToken = v
    } catch { /* notary opsional di jalur non-CVM */ }
  }
  if (notaryToken && notaryToken.startsWith('delegation.')) {
    throw new MuseFallbackError('Akun Muse ini memakai VM terkonfirmasi (CVM) yang memerlukan bukti webview — chat dari server belum bisa untuk akun ini')
  }

  const creds: MuseGatewayCreds = { ...leased, authToken, notaryToken }
  if (credsCache.size > 64) credsCache.clear()
  credsCache.set(cacheKey, { creds, expiresAt: Date.now() + CREDS_TTL_MS })
  return creds
}

/** URL proxy ARKX untuk file di VM Muse (dibaca lewat /fs/read, bukan HTTP media VM). */
export function museMediaProxyPath(accountId: number, relPath: string): string {
  const clean = relPath.replace(/^\//, '')
  return `/api/maam/media-proxy?accountId=${accountId}&path=${encodeURIComponent(clean)}`
}

interface FsReadConn {
  unaryJson(service: number, verb: string, path: string, body: Buffer, timeoutMs: number): Promise<{ status: number; json: any }>
}

/**
 * Baca file dari VM Muse lewat FS daemon: POST /fs/read {path, offset, len}
 * per chunk 512KiB sampai eof. Path relatif (daemon menolak path absolut).
 */
export async function readMuseFsFile(conn: FsReadConn, relPath: string, maxBytes: number): Promise<Buffer> {
  const path = relPath.replace(/^\//, '')
  const chunks: Buffer[] = []
  let offset = 0
  let total = 0
  for (;;) {
    const body = Buffer.from(JSON.stringify({ path, offset, len: MUSE_FS_CHUNK_BYTES }))
    const { status, json } = await conn.unaryJson(SERVICE_DAEMON, 'POST', '/fs/read', body, 30_000)
    if (status < 200 || status >= 300) {
      throw new MuseFallbackError(`Baca file VM gagal (HTTP ${status})`)
    }
    const result = json?.result ?? json
    const b64 = typeof result?.data_base64 === 'string' ? result.data_base64 : null
    const text = typeof result?.text === 'string' ? result.text : null
    const chunk = b64 ? Buffer.from(b64, 'base64') : text ? Buffer.from(text, 'utf8') : Buffer.alloc(0)
    if (chunk.length === 0) break
    total += chunk.length
    if (total > maxBytes) throw new MuseFallbackError('File terlalu besar untuk ditampilkan (maks 25 MB)')
    chunks.push(chunk)
    offset += chunk.length
    if (result?.eof) break
  }
  return Buffer.concat(chunks)
}

export function resolveNoiseWsUrl(gatewayUrl: string): string {
  const trimmed = gatewayUrl.trim()
  try {
    let normalized = trimmed
    if (/^https?:\/\//i.test(normalized)) normalized = normalized.replace(/^https?:\/\//i, 'wss://')
    else if (!/^wss?:\/\//i.test(normalized)) normalized = `wss://${normalized}`
    const url = new URL(normalized)
    const host = url.hostname.toLowerCase()
    const allowed = host === 'hatch.metaaivm.com'
      || host.endsWith('.metaaivm.com')
      || host.endsWith('.muse.ai')
      || host.endsWith('.meta.ai')
    if (!allowed) return DEFAULT_NOISE_WS
    const path = url.pathname.replace(/\/$/, '')
    if (!path.endsWith('/v1/noise')) url.pathname = `${path}/v1/noise`
    url.search = ''
    return url.toString()
  } catch {
    return DEFAULT_NOISE_WS
  }
}

/* ── koneksi WebSocket + antrean pesan ───────────────────────────────── */

interface WsLike {
  binaryType: string
  send(data: ArrayBuffer | Uint8Array): void
  close(): void
  addEventListener(type: string, listener: (ev: any) => void): void
}

function toBuffer(data: unknown): Buffer {
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data))
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  return Buffer.from(String(data))
}

class WsQueue {
  private queue: Buffer[] = []
  private waiters: Array<(b: Buffer | null) => void> = []
  closed = false

  push(b: Buffer): void {
    const w = this.waiters.shift()
    if (w) w(b)
    else this.queue.push(b)
  }

  close(): void {
    this.closed = true
    for (const w of this.waiters.splice(0)) w(null)
  }

  next(timeoutMs: number): Promise<Buffer | null> {
    const head = this.queue.shift()
    if (head) return Promise.resolve(head)
    if (this.closed) return Promise.resolve(null)
    return new Promise((resolve) => {
      const waiter = (b: Buffer | null) => { clearTimeout(timer); resolve(b) }
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter)
        if (i >= 0) this.waiters.splice(i, 1)
        resolve(null)
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }
}

export function openWebSocket(url: string, dispatcher?: unknown): Promise<{ ws: WsLike; queue: WsQueue }> {
  return new Promise((resolve, reject) => {
    // Dengan dispatcher (proxy akun/VPN), pakai WebSocket undici yang
    // mendukung opsi dispatcher; tanpa dispatcher, WebSocket global.
    const ws = (dispatcher
      ? new (UndiciWebSocket as any)(url, { dispatcher })
      : new ((globalThis as any).WebSocket as new (u: string) => WsLike)(url)) as WsLike
    ws.binaryType = 'arraybuffer'
    const queue = new WsQueue()
    const cleanup = () => { clearTimeout(timer) }
    const timer = setTimeout(() => {
      cleanup()
      try { ws.close() } catch { /* abaikan */ }
      reject(new Error('Koneksi gateway Muse timeout'))
    }, 12_000)
    ws.addEventListener('message', (ev: any) => queue.push(toBuffer(ev.data)))
    ws.addEventListener('error', () => { queue.close(); cleanup(); reject(new Error('Koneksi gateway Muse gagal')) })
    ws.addEventListener('close', () => { queue.close(); cleanup() })
    ws.addEventListener('open', () => { cleanup(); resolve({ ws, queue }) })
  })
}

/* ── event stream ────────────────────────────────────────────────────── */

export type MuseStreamEvent =
  | { kind: 'response'; streamId: number; status: number; body: Buffer; endBody: boolean }
  | { kind: 'bodyChunk'; streamId: number; data: Buffer; endBody: boolean }
  | { kind: 'reset'; streamId: number; code: number; reason: string }

export interface PresentationLink {
  url: string
  label: string
  path?: string
}

function cleanSandboxPath(raw: string): string {
  return raw.replace(/^sandbox:\/\//, '').replace(/^\//, '')
}

function labelFromUrlOrPath(value: string): string {
  try {
    const u = new URL(value)
    const parts = u.pathname.split('/').filter(Boolean)
    const last = parts[parts.length - 1]
    if (last) return decodeURIComponent(last)
  } catch { /* bukan URL absolut */ }
  const parts = value.split('/').filter(Boolean)
  return parts[parts.length - 1] || 'File terlampir'
}

/**
 * Ekstrak link file/artefak dari payload event `delta.presentation` Muse.
 * Bentuk teramati (dari gateway asli):
 *   data.file = { label, mime, path: "sandbox://workspace/...",
 *                 variants: { original: "https://<vm>.metaaivm.com/media/raw/..." } }
 * fallback_text/display_text juga memuat markdown sandbox:// yang sama.
 * Path tanpa URL absolut dilengkapi dari mediaBaseUrl VM.
 */
export function extractPresentationLinks(payload: any, mediaBaseUrl?: string): PresentationLink[] {
  const out: PresentationLink[] = []
  const seen = new Set<string>()
  const push = (url: string, label?: string, path?: string) => {
    const u = url.trim()
    if (!/^https?:\/\//i.test(u) || seen.has(u)) return
    seen.add(u)
    out.push({ url: u, label: (label || '').trim() || labelFromUrlOrPath(u), path })
  }
  const fromPath = (rawPath: string, label?: string) => {
    const p = cleanSandboxPath(rawPath)
    if (!p || !mediaBaseUrl) return
    // Host gateway generik tidak bisa membuka file VM spesifik — jangan
    // bangun URL yang pasti salah; URL absolut dari presentasi tetap dipakai.
    try {
      if (new URL(mediaBaseUrl).hostname === 'hatch.metaaivm.com') return
    } catch { return }
    if (out.some((o) => o.path === p)) return
    push(`${mediaBaseUrl.replace(/\/$/, '')}/media/raw/${p}`, label, p)
  }

  const data = payload?.data
  const file = data?.file
  if (file && typeof file === 'object') {
    const label = typeof file.label === 'string' ? file.label : undefined
    const original = file.variants?.original || file.variants?.preview || file.url || file.href
    const p = typeof file.path === 'string' ? cleanSandboxPath(file.path) : undefined
    if (typeof original === 'string' && original) push(original, label, p)
    else if (p) fromPath(p, label)
  }

  const walk = (v: any, depth: number): void => {
    if (!v || depth > 5) return
    if (typeof v === 'string') {
      if (/^https?:\/\//i.test(v)) push(v)
      const sb = v.match(/sandbox:\/\/([^\s)"'\]]+)/)
      if (sb) fromPath(sb[1])
      return
    }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return }
    if (typeof v === 'object') { for (const val of Object.values(v)) walk(val, depth + 1) }
  }
  walk(data, 0)

  const fb = [payload?.fallback_text, payload?.display_text]
    .filter((x) => typeof x === 'string')
    .join('\n')
  if (fb) {
    for (const m of fb.matchAll(/https?:\/\/[^\s)"'\]]+/g)) push(m[0])
    for (const m of fb.matchAll(/sandbox:\/\/([^\s)"'\]]+)/g)) fromPath(m[1])
    for (const m of fb.matchAll(/\b(workspace\/[^\s`)"'\]]+)/g)) fromPath(m[1])
  }
  return out.slice(0, 5)
}

/** Ringkasan teks approval dari display daemon, mis. "Shell command · Host: x · Path: /api/tts". */
export function approvalSummaryText(item: any): string | undefined {
  const display = item?.display
  const name = typeof display?.display_name === 'string'
    ? display.display_name
    : (typeof item?.tool === 'string' ? item.tool : undefined)
  const rows = Array.isArray(display?.detail_rows)
    ? display.detail_rows
      .filter((r: any) => r && typeof r.label === 'string' && typeof r.value === 'string')
      .map((r: any) => `${r.label}: ${r.value}`)
    : []
  const parts = [name, ...rows].filter(Boolean)
  return parts.length ? parts.join(' · ').slice(0, 200) : undefined
}

/** Approval pending pertama dari daftar (item approvals.snapshot / respons /approvals). */
export function pendingApprovalFromList(list: any, ignoredIds: Set<string>): { approvalId: string; text?: string } | null {
  if (!Array.isArray(list)) return null
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const aid = String(item.approval_id || item.id || '').trim()
    if (!aid || ignoredIds.has(aid)) continue
    const st = String(item.status ?? item.state ?? 'pending').toLowerCase()
    if (!['pending', 'awaiting_approval', 'waiting_approval', ''].includes(st)) continue
    return { approvalId: aid, text: approvalSummaryText(item) }
  }
  return null
}

function approvalsArrayFrom(val: any): any[] | undefined {
  const root = val && typeof val === 'object' && 'result' in val ? val.result : val
  if (Array.isArray(root)) return root
  if (!root || typeof root !== 'object') return undefined
  const cand = root.pending_approvals ?? root.pending ?? root.approvals ?? root.items
    ?? root.data?.pending_approvals ?? root.data?.pending ?? root.data?.approvals
  return Array.isArray(cand) ? cand : undefined
}

export class MuseNoiseConn {
  private readonly assemblies = new Map<number, Map<number, Buffer>>()
  private subBuf = ''
  readonly queuedLines: string[] = []
  private nextStreamId = 2

  constructor(
    private readonly ws: WsLike,
    private readonly queue: WsQueue,
    private readonly writeState: AeadState,
    private readonly readState: AeadState,
    /** Basis URL media VM (`https://<vm>.metaaivm.com`) untuk path sandbox. */
    public readonly mediaBaseUrl: string = '',
  ) {}

  allocStreamId(): number {
    const id = this.nextStreamId
    this.nextStreamId += 1
    return id
  }

  async sendRequest(streamId: number, service: number, verb: string, path: string, body: Buffer): Promise<void> {
    const frames = encryptNoiseRequest(this.writeState, streamId, service, verb, path, body)
    for (const f of frames) this.ws.send(new Uint8Array(f))
  }

  async readNextEvent(timeoutMs: number): Promise<MuseStreamEvent | 'timeout'> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) return 'timeout'
      const raw = await this.queue.next(remaining)
      if (raw === null) {
        if (this.queue.closed) throw new Error('Koneksi gateway Muse tertutup')
        if (this.queue.next.length === 0) return 'timeout'
        return 'timeout'
      }
      let plain: Buffer
      try {
        plain = this.readState.decrypt(Buffer.alloc(0), raw)
      } catch (e) {
        throw new Error(`Dekripsi frame Muse gagal: ${e instanceof Error ? e.message : 'error'}`)
      }
      let nf: PbField[]
      try { nf = pbDecode(plain) } catch { continue }
      const chunkId = pbInt(pbGet(nf, 1)) ?? 0
      const idx = pbInt(pbGet(nf, 2)) ?? 0
      const total = pbInt(pbGet(nf, 3)) ?? 1
      const part = pbGet(nf, 4)?.bytes ?? Buffer.alloc(0)

      let whole: Buffer
      if (total <= 1) {
        whole = part
      } else {
        let entry = this.assemblies.get(chunkId)
        if (!entry) { entry = new Map(); this.assemblies.set(chunkId, entry) }
        entry.set(idx, part)
        if (entry.size < total) continue
        const joined: Buffer[] = []
        for (let i = 0; i < total; i++) {
          const p = entry.get(i)
          if (p) joined.push(p)
        }
        this.assemblies.delete(chunkId)
        whole = Buffer.concat(joined)
      }

      let sr: PbField[]
      try { sr = pbDecode(whole) } catch { continue }
      const sfBytes = pbGet(sr, 1)?.bytes
      if (!sfBytes) continue
      let sf: PbField[]
      try { sf = pbDecode(sfBytes) } catch { continue }
      const streamId = pbInt(pbGet(sf, 1)) ?? 0

      const respBytes = pbGet(sf, 3)?.bytes
      if (respBytes) {
        let rf: PbField[]
        try { rf = pbDecode(respBytes) } catch { continue }
        return {
          kind: 'response', streamId,
          status: pbInt(pbGet(rf, 1)) ?? 200,
          body: pbGet(rf, 3)?.bytes ?? Buffer.alloc(0),
          endBody: (pbInt(pbGet(rf, 4)) ?? 0) !== 0,
        }
      }
      const bcBytes = pbGet(sf, 4)?.bytes
      if (bcBytes) {
        let bf: PbField[]
        try { bf = pbDecode(bcBytes) } catch { continue }
        return {
          kind: 'bodyChunk', streamId,
          data: pbGet(bf, 1)?.bytes ?? Buffer.alloc(0),
          endBody: (pbInt(pbGet(bf, 2)) ?? 0) !== 0,
        }
      }
      const rstBytes = pbGet(sf, 5)?.bytes
      if (rstBytes) {
        let rst: PbField[]
        try { rst = pbDecode(rstBytes) } catch { continue }
        return {
          kind: 'reset', streamId,
          code: pbInt(pbGet(rst, 1)) ?? 0,
          reason: pbGet(rst, 2)?.bytes?.toString('utf8') ?? '',
        }
      }
      // Frame tanpa payload yang dikenali — loop baca pesan berikutnya.
    }
  }

  pushSubBytes(bytes: Buffer): void {
    if (bytes.length === 0) return
    this.subBuf += bytes.toString('utf8')
    for (;;) {
      const pos = this.subBuf.indexOf('\n')
      if (pos === -1) break
      const line = this.subBuf.slice(0, pos + 1)
      this.subBuf = this.subBuf.slice(pos + 1)
      const trimmed = line.trim()
      if (trimmed) this.queuedLines.push(trimmed)
    }
    const trimmed = this.subBuf.trim()
    if (trimmed && trimmed.endsWith('}')) {
      try {
        JSON.parse(trimmed)
        this.queuedLines.push(trimmed)
        this.subBuf = ''
      } catch { /* belum JSON utuh */ }
    }
  }

  async awaitSubscribeAck(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) return
      try {
        const ev = await this.readNextEvent(remaining)
        if (ev === 'timeout') return
        if (ev.kind === 'response') {
          this.pushSubBytes(ev.body)
          if (ev.streamId === 1) return
        } else if (ev.kind === 'bodyChunk') {
          this.pushSubBytes(ev.data)
        } else if (ev.kind === 'reset' && ev.streamId === 1) {
          return
        }
      } catch {
        return
      }
    }
  }

  async unaryJson(
    service: number,
    verb: string,
    path: string,
    body: Buffer,
    timeoutMs: number,
  ): Promise<{ status: number; json: any }> {
    const targetSid = this.allocStreamId()
    await this.sendRequest(targetSid, service, verb, path, body)
    let respStatus = 200
    const respBytes: Buffer[] = []
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`Muse Noise request ${path} timeout`)
      const ev = await this.readNextEvent(remaining)
      if (ev === 'timeout') throw new Error(`Muse Noise request ${path} timeout`)
      if (ev.kind === 'response') {
        if (ev.streamId === targetSid) {
          respStatus = ev.status
          respBytes.push(ev.body)
          if (ev.endBody) break
        } else this.pushSubBytes(ev.body)
      } else if (ev.kind === 'bodyChunk') {
        if (ev.streamId === targetSid) {
          respBytes.push(ev.data)
          if (ev.endBody) break
        } else this.pushSubBytes(ev.data)
      } else if (ev.kind === 'reset' && ev.streamId === targetSid) {
        throw new Error(`Muse Noise ${path} direset (${ev.code}): ${ev.reason}`)
      }
    }
    const joined = Buffer.concat(respBytes)
    let json: any = null
    if (joined.length > 0) {
      try { json = JSON.parse(joined.toString('utf8')) } catch { json = joined.toString('utf8') }
    }
    return { status: respStatus, json }
  }

  async fetchPendingApproval(ignoredIds: Set<string>, timeoutMs = 8_000): Promise<{ approvalId: string; text?: string } | null> {
    let val: any
    try {
      const { status, json } = await this.unaryJson(SERVICE_SENTINEL, 'GET', '/approvals', Buffer.alloc(0), timeoutMs)
      if (status < 200 || status >= 300) return null
      val = json
    } catch {
      return null
    }
    return pendingApprovalFromList(approvalsArrayFrom(val), ignoredIds)
  }

  close(): void {
    try { this.ws.close() } catch { /* abaikan */ }
  }
}

export async function connectMuseNoise(cookie: string, dispatcher?: unknown): Promise<MuseNoiseConn> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const creds = await fetchMuseGatewayCreds(cookie, dispatcher, attempt > 0)
      const baseUrl = attempt === 0 ? resolveNoiseWsUrl(creds.gatewayUrl) : DEFAULT_NOISE_WS
      const url = new URL(baseUrl)
      url.searchParams.set('vm_id', creds.vmId)
      url.searchParams.set('auth_token', creds.authToken)
      if (creds.notaryToken) url.searchParams.set('notary_token', creds.notaryToken)
      url.searchParams.set('app_id', 'hatch-web')
      url.searchParams.set('request_id', crypto.randomUUID())

      const { ws, queue } = await openWebSocket(url.toString(), dispatcher)
      try {
        const hs = new NoiseXXInitiator()
        ws.send(new Uint8Array(hs.writeMessage1()))
        const msg2 = await queue.next(10_000)
        if (!msg2) throw new Error('Noise msg2 tidak diterima dari gateway')
        const payload2 = hs.readMessage2(msg2)
        if (payload2.includes(Buffer.from('confidential'))) {
          throw new MuseFallbackError('Instance VM terkonfirmasi (CVM) memerlukan jalur webview — chat dari server belum bisa untuk akun ini')
        }
        ws.send(new Uint8Array(hs.writeMessage3()))
        const { write, read } = hs.split()
        return new MuseNoiseConn(ws, queue, write, read, `https://${url.hostname}`)
      } catch (e) {
        try { ws.close() } catch { /* abaikan */ }
        throw e
      }
    } catch (e) {
      lastError = e instanceof Error ? e : new Error('Koneksi gateway Muse gagal')
      if (e instanceof MuseAuthError) throw e
    }
  }
  throw lastError ?? new MuseFallbackError('Koneksi gateway Muse gagal')
}
