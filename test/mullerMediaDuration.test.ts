// ─── Durasi media per_second diukur server (anti-undercharge Lip Sync) ──────
// Klien mengirim mediaUrl (audio/video yang sudah diunggah ke CDN), server
// mengunduhnya dengan penjaga SSRF + batas ukuran, lalu ffprobe file lokal.
// Angka detik dari klien tidak pernah ditagih. Test ini mengunci:
//   1. probe membaca durasi nyata dari buffer media;
//   2. URL tidak aman (http, localhost, IP privat/metadata, kredensial,
//      port non-443, host aplikasi di luar jalur file publik, redirect ke
//      alamat internal) ditolak sebelum diunduh;
//   3. media terlalu besar / terlalu panjang / bukan audio-video ditolak;
//   4. halaman LipSync/Motion/Upscale mengirim mediaUrl dan wallet tidak
//      meneruskan mediaSeconds klien.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baca = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

const { durasiMediaDariUrl } = await import('../server/lib/mediaDuration.js')

/** WAV PCM 16-bit mono 8kHz senyap sepanjang `detik` (cukup untuk ffprobe). */
function wav(detik: number): Buffer {
  const sampleRate = 8000
  const dataBytes = Math.floor(sampleRate * detik) * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataBytes, 40)
  return buf
}

const lookupPublik = async () => [{ address: '93.184.216.34' }]
const fetchWav = (detik = 2) => (async () => new Response(new Uint8Array(wav(detik)), {
  status: 200,
  headers: { 'content-type': 'audio/wav' },
})) as any

test('durasiMediaDariUrl: membaca durasi nyata media dari URL publik', async () => {
  const d = await durasiMediaDariUrl('https://cdn.example/audio.wav', {
    lookup: lookupPublik,
    fetchImpl: fetchWav(2),
  })
  assert.ok(Math.abs(d - 2) < 0.1, `durasi terbaca ${d}`)
})

test('durasiMediaDariUrl: URL tidak aman ditolak sebelum unduh (anti-SSRF)', async () => {
  let fetchDipanggil = false
  const fetchJangan = (async () => { fetchDipanggil = true; return new Response('x') }) as any
  const terlarang = [
    'http://cdn.example/audio.wav', // bukan https
    'https://localhost/audio.wav',
    'https://127.0.0.1/audio.wav',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/audio.wav',
    'https://user:pass@cdn.example/audio.wav', // kredensial di URL
    'https://cdn.example:8443/audio.wav', // port non-443
    'https://arkxmotion-studio.win/api/admin/users', // host app di luar file publik
    'bukan-url',
  ]
  for (const url of terlarang) {
    await assert.rejects(
      () => durasiMediaDariUrl(url, { lookup: lookupPublik, fetchImpl: fetchJangan }),
      /.+/,
      url,
    )
  }
  assert.equal(fetchDipanggil, false)

  // Hostname publik yang resolve ke IP privat (DNS rebinding) juga ditolak.
  await assert.rejects(
    () => durasiMediaDariUrl('https://cdn.example/audio.wav', {
      lookup: async () => [{ address: '93.184.216.34' }, { address: '192.168.1.1' }],
      fetchImpl: fetchJangan,
    }),
    /internal/,
  )
  assert.equal(fetchDipanggil, false)
})

test('durasiMediaDariUrl: redirect ke alamat internal ditolak di hop berikutnya', async () => {
  const fetchRedirect = (async () => new Response(null, {
    status: 302,
    headers: { location: 'https://169.254.169.254/latest/meta-data/' },
  })) as any
  await assert.rejects(
    () => durasiMediaDariUrl('https://cdn.example/audio.wav', { lookup: lookupPublik, fetchImpl: fetchRedirect }),
    /internal/,
  )
  // Redirect ke endpoint API host aplikasi sendiri (bukan file publik) dan
  // ke port non-443 juga ditolak di hop berikutnya.
  for (const tujuan of ['https://arkxmotion-studio.win/api/admin/users', 'https://cdn.example:8443/audio.wav']) {
    const fetchKe = (async () => new Response(null, { status: 302, headers: { location: tujuan } })) as any
    await assert.rejects(
      () => durasiMediaDariUrl('https://cdn.example/audio.wav', { lookup: lookupPublik, fetchImpl: fetchKe }),
      /file publik R2|port 443/,
      tujuan,
    )
  }
})

test('durasiMediaDariUrl: file publik host aplikasi sendiri boleh (R2/disk)', async () => {
  const d = await durasiMediaDariUrl('https://arkxmotion-studio.win/api/public/r2-file/videos/audio.wav', {
    lookup: lookupPublik,
    fetchImpl: fetchWav(3),
  })
  assert.ok(Math.abs(d - 3) < 0.1, `durasi terbaca ${d}`)
})

test('durasiMediaDariUrl: terlalu besar / terlalu panjang / bukan media ditolak', async () => {
  await assert.rejects(
    () => durasiMediaDariUrl('https://cdn.example/audio.wav', {
      lookup: lookupPublik,
      fetchImpl: fetchWav(2),
      maksBytes: 1024,
    }),
    /terlalu besar/,
  )
  await assert.rejects(
    () => durasiMediaDariUrl('https://cdn.example/audio.wav', {
      lookup: lookupPublik,
      fetchImpl: fetchWav(2),
      maksDetik: 1,
    }),
    /terlalu panjang/,
  )
  const fetchTeks = (async () => new Response('ini bukan media sama sekali', { status: 200 })) as any
  await assert.rejects(
    () => durasiMediaDariUrl('https://cdn.example/audio.wav', { lookup: lookupPublik, fetchImpl: fetchTeks }),
    /tidak terbaca|bukan audio\/video/,
  )
})

test('segel klien: LipSync/Motion/Upscale kirim mediaUrl, wallet abaikan mediaSeconds klien', () => {
  const lipsync = baca('src/pages/LipSync.tsx')
  assert.ok(lipsync.includes('mediaUrl: perDetik ? upAudio?.url : undefined'), 'LipSync kirim URL audio terunggah')
  assert.ok(!lipsync.includes('mediaSeconds'), 'LipSync tidak lagi mengirim detik klien')

  const motion = baca('src/pages/Motion.tsx')
  assert.ok(motion.includes('mediaUrl: isPerSecond ? videoUrl : undefined'), 'Motion kirim URL video acuan')
  assert.ok(!motion.includes('mediaSeconds'), 'Motion tidak lagi mengirim detik klien')

  const upscale = baca('src/pages/UpscaleVideo.tsx')
  assert.ok(upscale.includes('mediaUrl: videoUrl'), 'Upscale kirim URL video terunggah')
  assert.ok(!upscale.includes('mediaSeconds'), 'Upscale tidak lagi mengirim detik klien')

  const wallet = baca('server/routes/mullerWallet.ts')
  assert.ok(wallet.includes("mediaUrlTagih = typeof req.body?.mediaUrl === 'string'"), 'wallet membaca mediaUrl klien')
  assert.ok(wallet.includes('mediaUrl: mediaUrlTagih'), 'wallet meneruskan mediaUrl ke hargaMuller + binding tiket')
  assert.ok(!wallet.includes('mediaSeconds: Number(req.body'), 'wallet tidak meneruskan mediaSeconds klien')

  const lib = baca('src/lib/muller.ts')
  assert.ok(lib.includes('mediaUrl?: string'), 'mullerDeduct menerima mediaUrl')
})
