import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import net from 'node:net'
import { ProxyAgent } from 'undici'
import {
  AeadState,
  buildMuseUploadRelPath,
  encryptNoiseRequest,
  extractPresentationLinks,
  guessMimeByName,
  museMediaProxyPath,
  pendingApprovalFromList,
  readMuseFsFile,
  generateX25519KeyPair,
  NoiseXXInitiator,
  noiseHash,
  noiseHkdf2,
  openWebSocket,
  pbDecode,
  pbGet,
  pbInt,
  PbWriter,
  x25519DH,
} from '../server/lib/maamProtocols/museNoise.ts'
import { museProtocol } from '../server/lib/maamProtocols/muse.ts'
import type { MaamAccount } from '../server/lib/maamTypes.ts'

test('protobuf roundtrip: uint/string/bool/bytes', () => {
  const encoded = new PbWriter()
    .uint(1, 42)
    .string(2, '/chat/stream')
    .bool(5, true)
    .bytes(6, Buffer.from([1, 2, 3]))
    .finish()
  const decoded = pbDecode(encoded)
  assert.equal(pbInt(pbGet(decoded, 1)), 42)
  assert.equal(pbGet(decoded, 2)?.bytes?.toString('utf8'), '/chat/stream')
  assert.equal(pbInt(pbGet(decoded, 5)), 1)
  assert.deepEqual([...(pbGet(decoded, 6)?.bytes || [])], [1, 2, 3])
})

test('AeadState: enkripsi/dekripsi berurutan dengan nonce naik', () => {
  const key = Buffer.alloc(32, 7)
  const a = new AeadState(key)
  const b = new AeadState(key)
  const c1 = a.encrypt(Buffer.alloc(0), Buffer.from('satu'))
  const c2 = a.encrypt(Buffer.alloc(0), Buffer.from('dua'))
  assert.equal(b.decrypt(Buffer.alloc(0), c1).toString(), 'satu')
  assert.equal(b.decrypt(Buffer.alloc(0), c2).toString(), 'dua')
  // Nonce salah urutan harus gagal.
  assert.throws(() => b.decrypt(Buffer.alloc(0), c1))
})

test('encryptNoiseRequest: frame terenkripsi bisa dibuka menjadi request semula', () => {
  const key = Buffer.alloc(32, 9)
  const writer = new AeadState(key)
  const reader = new AeadState(key)
  const frames = encryptNoiseRequest(writer, 2, 0, 'POST', '/chat/stream', Buffer.from('{"items":[]}'))
  assert.equal(frames.length, 1)
  const plain = reader.decrypt(Buffer.alloc(0), frames[0]!)
  const chunk = pbDecode(plain)
  const serviceReq = pbDecode(chunk[3]!.bytes!)
  const serviceFrame = pbDecode(pbGet(serviceReq, 2)!.bytes!)
  assert.equal(pbInt(pbGet(serviceFrame, 1)), 2)
  const app = pbDecode(pbGet(serviceFrame, 2)!.bytes!)
  assert.equal(pbGet(app, 1)?.bytes?.toString('utf8'), 'POST')
  assert.equal(pbGet(app, 2)?.bytes?.toString('utf8'), '/chat/stream')
  assert.equal(pbGet(app, 4)?.bytes?.toString('utf8'), '{"items":[]}')
  assert.equal(pbInt(pbGet(app, 5)), 1)
})

test('Noise XX handshake initiator<->responder + transport dua arah', () => {
  // Responder ditulis mengikuti pola Noise XX dari sisi responder:
  const nameBuf = Buffer.from('Noise_XX_25519_AESGCM_SHA256', 'utf8')
  let h = Buffer.concat([nameBuf, Buffer.alloc(32 - nameBuf.length)])
  let ck = h
  let k: Buffer | null = null
  let n = 0
  const mixHash = (d: Buffer) => { h = noiseHash(Buffer.concat([h, d])) }
  const mixKey = (shared: Buffer) => { const [c, kk] = noiseHkdf2(ck, shared); ck = c; k = kk; n = 0 }
  const nonceBuf = () => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b }
  const enc = (ad: Buffer, pt: Buffer): Buffer => {
    if (!k) return pt
    const c = crypto.createCipheriv('aes-256-gcm', k, nonceBuf()); c.setAAD(ad)
    const out = Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]); n++; return out
  }
  const dec = (ad: Buffer, ct: Buffer): Buffer => {
    if (!k) return ct
    const d = crypto.createDecipheriv('aes-256-gcm', k, nonceBuf()); d.setAAD(ad)
    d.setAuthTag(ct.subarray(ct.length - 16))
    const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]); n++; return pt
  }
  const respE = generateX25519KeyPair()
  const respS = generateX25519KeyPair()

  const encAndMix = (pt: Buffer): Buffer => { const ct = enc(h, pt); mixHash(ct); return ct }
  const decAndMix = (ct: Buffer): Buffer => { const pt = dec(h, ct); mixHash(ct); return pt }

  // Responder juga mencampur prologue kosong saat inisialisasi (snow).
  mixHash(Buffer.alloc(0))

  const initiator = new NoiseXXInitiator()
  const msg1 = initiator.writeMessage1()
  assert.equal(msg1.length, 32)

  // Responder read msg1: e + payload kosong (decrypt_and_mix_hash)
  const rePub = Buffer.from(msg1.subarray(0, 32))
  mixHash(rePub)
  decAndMix(Buffer.alloc(0))
  // Responder write msg2: e, ee, s, es
  mixHash(respE.publicRaw)
  mixKey(x25519DH(respE.privateKey, rePub)) // ee
  const sCt = encAndMix(respS.publicRaw)
  mixKey(x25519DH(respS.privateKey, rePub)) // es (dari sisi responder: DH(s_resp, e_init))
  const payloadCt = encAndMix(Buffer.from('halo-responder'))
  const msg2 = Buffer.concat([respE.publicRaw, sCt, payloadCt])

  const payload = initiator.readMessage2(msg2)
  assert.equal(payload.toString('utf8'), 'halo-responder')

  // Initiator msg3: s, se — responder read:
  const msg3 = initiator.writeMessage3()
  const rsPub = decAndMix(Buffer.from(msg3.subarray(0, 48)))
  assert.equal(rsPub.length, 32)
  mixKey(x25519DH(respE.privateKey, rsPub)) // se: DH(e_resp, s_init) — sisi lain dari DH(s_init, e_resp)
  const p3 = decAndMix(Buffer.from(msg3.subarray(48)))
  assert.equal(p3.length, 0)

  const [rk1, rk2] = noiseHkdf2(ck, Buffer.alloc(0))
  // Split snow: initiator menulis dengan k1 dan membaca dengan k2;
  // responder kebalikannya (tulis=k2, baca=k1).
  const respWrite = new AeadState(rk2)
  const respRead = new AeadState(rk1)
  const { write, read } = initiator.split()
  const c1 = write.encrypt(Buffer.alloc(0), Buffer.from('transport-A'))
  assert.equal(respRead.decrypt(Buffer.alloc(0), c1).toString(), 'transport-A')
  const c2 = respWrite.encrypt(Buffer.alloc(0), Buffer.from('transport-B'))
  assert.equal(read.decrypt(Buffer.alloc(0), c2).toString(), 'transport-B')
})

test('buildMuseUploadRelPath: sanitasi nama file seperti desktop', () => {
  assert.equal(
    buildMuseUploadRelPath('my photo (1).PNG', 2, 'abc123'),
    'workspace/user/files/my_photo__1__2_abc123.PNG',
  )
  assert.equal(
    buildMuseUploadRelPath('tanpa-ekstensi', 0, 'zz9999'),
    'workspace/user/files/tanpa-ekstensi_0_zz9999',
  )
  const long = buildMuseUploadRelPath(`${'a'.repeat(80)}.mp4`, 1, 't1t1t1')
  assert.ok(long.startsWith('workspace/user/files/aaaaaaaa'))
  assert.ok(long.endsWith('_1_t1t1t1.mp4'))
  assert.ok(long.length <= 'workspace/user/files/'.length + 48 + 20)
})

test('extractPresentationLinks: variants.original diprioritaskan dengan label file', () => {
  const payload = {
    kind: 'file',
    display_text: 'tes-link.html',
    fallback_text: '[tes-link.html](sandbox://workspace/your_files/tes-link/tes-link.html)\n',
    data: {
      file: {
        label: 'tes-link.html',
        mime: 'text/html',
        path: 'sandbox://workspace/your_files/tes-link/tes-link.html',
        variants: { original: 'https://vm123.metaaivm.com/media/raw/workspace/your_files/tes-link/tes-link.html' },
      },
    },
  }
  const links = extractPresentationLinks(payload, 'https://vm123.metaaivm.com')
  assert.equal(links.length, 1)
  assert.equal(links[0]!.url, 'https://vm123.metaaivm.com/media/raw/workspace/your_files/tes-link/tes-link.html')
  assert.equal(links[0]!.label, 'tes-link.html')
  assert.equal(links[0]!.path, 'workspace/your_files/tes-link/tes-link.html')
})

test('extractPresentationLinks: path sandbox saja dilengkapi dari mediaBaseUrl', () => {
  const links = extractPresentationLinks(
    { fallback_text: 'file: sandbox://workspace/your_files/a/b.html' },
    'https://vm.example.com',
  )
  assert.equal(links.length, 1)
  assert.equal(links[0]!.url, 'https://vm.example.com/media/raw/workspace/your_files/a/b.html')
  assert.equal(links[0]!.label, 'b.html')
})

test('extractPresentationLinks: host generik tidak dipakai untuk path-only', () => {
  const links = extractPresentationLinks(
    { fallback_text: 'file: sandbox://workspace/your_files/a/b.html' },
    'https://hatch.metaaivm.com',
  )
  assert.deepEqual(links, [])
})

test('readMuseFsFile membaca per chunk sampai eof dengan offset berurutan', async () => {
  const page1 = Buffer.from('bagian-1-')
  const page2 = Buffer.from('bagian-2')
  const calls: any[] = []
  const conn = {
    async unaryJson(_s: number, _v: string, _p: string, body: Buffer) {
      const req = JSON.parse(body.toString())
      calls.push(req)
      return req.offset === 0
        ? { status: 200, json: { ok: true, result: { path: req.path, offset: 0, len: page1.length, eof: false, data_base64: page1.toString('base64') } } }
        : { status: 200, json: { ok: true, result: { path: req.path, offset: req.offset, len: page2.length, eof: true, data_base64: page2.toString('base64') } } }
    },
  }
  const bytes = await readMuseFsFile(conn as any, 'workspace/a/b.html', 1024 * 1024)
  assert.equal(bytes.toString(), 'bagian-1-bagian-2')
  assert.deepEqual(calls.map((c) => c.offset), [0, page1.length])
  assert.equal(calls[0].path, 'workspace/a/b.html')
})

test('museMediaProxyPath meng-encode path relatif', () => {
  assert.equal(
    museMediaProxyPath(20, 'workspace/your_files/absensi-uji/absensi-uji.html'),
    '/api/maam/media-proxy?accountId=20&path=workspace%2Fyour_files%2Fabsensi-uji%2Fabsensi-uji.html',
  )
  assert.equal(
    museMediaProxyPath(3, '/workspace/a b.txt'),
    '/api/maam/media-proxy?accountId=3&path=workspace%2Fa%20b.txt',
  )
})

test('pendingApprovalFromList membaca item approvals.snapshot daemon', () => {
  const item = {
    approval_id: '2d35650d-3490-4329-a002-6f577b0c044e',
    status: 'pending',
    display: {
      display_name: 'Shell command',
      detail_rows: [
        { label: 'Host', value: 'arkxmotion-studio.win' },
        { label: 'Method', value: 'POST' },
        { label: 'Path', value: '/api/tts' },
      ],
    },
  }
  const ap = pendingApprovalFromList([item], new Set())
  assert.ok(ap)
  assert.equal(ap.approvalId, item.approval_id)
  assert.ok(ap.text?.includes('Shell command'))
  assert.ok(ap.text?.includes('/api/tts'))
  assert.equal(pendingApprovalFromList([item], new Set([item.approval_id])), null)
  assert.equal(pendingApprovalFromList([{ ...item, status: 'approved' }], new Set()), null)
  assert.equal(pendingApprovalFromList([], new Set()), null)
  assert.equal(pendingApprovalFromList(undefined, new Set()), null)
})

test('guessMimeByName: ekstensi umum foto/video/dokumen', () => {
  assert.equal(guessMimeByName('foto.JPG'), 'image/jpeg')
  assert.equal(guessMimeByName('klip.mp4'), 'video/mp4')
  assert.equal(guessMimeByName('dokumen.pdf'), 'application/pdf')
  assert.equal(guessMimeByName('absensi.html'), 'text/html')
  assert.equal(guessMimeByName('halaman.htm'), 'text/html')
  assert.equal(guessMimeByName('aneh.xyz'), 'application/octet-stream')
})

test('muse send tanpa cookie menghasilkan error yang jujur', async () => {
  const account = { id: 1, provider: 'muse' } as unknown as MaamAccount
  const gen = museProtocol.send(account, {}, { prompt: 'halo' })
  const first = await gen.next()
  assert.equal(first.done, false)
  assert.equal(first.value.type, 'error')
  assert.match(first.value.text || '', /Belum ada cookie Muse/)
  await gen.return(undefined)
})

test('openWebSocket dengan dispatcher melewati CONNECT proxy (VOCAB VPN akun)', async () => {
  // Server WebSocket mentah: jawab upgrade lalu kirim satu frame biner.
  const sockets = new Set<net.Socket>()
  const wsServer = http.createServer()
  wsServer.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    const accept = crypto.createHash('sha1')
      .update(String(req.headers['sec-websocket-key']) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    socket.write(Buffer.concat([Buffer.from([0x82, 0x04]), Buffer.from('test')]))
  })
  await new Promise<void>((r) => wsServer.listen(0, '127.0.0.1', r))
  const wsPort = (wsServer.address() as any).port

  // Proxy CONNECT mini yang mencatat tunnel.
  let tunneled = false
  const proxy = http.createServer()
  proxy.on('connect', (req, clientSocket, head) => {
    tunneled = true
    sockets.add(clientSocket as net.Socket)
    clientSocket.on('close', () => sockets.delete(clientSocket as net.Socket))
    const [host, port] = String(req.url).split(':')
    const upstream = net.connect(Number(port), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head?.length) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.on('error', () => clientSocket.destroy())
    clientSocket.on('error', () => upstream.destroy())
  })
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
  const proxyPort = (proxy.address() as any).port

  try {
    const agent = new ProxyAgent(`http://127.0.0.1:${proxyPort}`)
    const { ws, queue } = await openWebSocket(`ws://127.0.0.1:${wsPort}/`, agent)
    const msg = await queue.next(3000)
    assert.equal(msg?.toString(), 'test')
    assert.equal(tunneled, true, 'koneksi WebSocket harus melewati proxy CONNECT')
    ws.close()
  } finally {
    for (const s of sockets) s.destroy()
    wsServer.close()
    proxy.close()
  }
})
