// ─── Binding media tiket charge Muller (anti submit media lebih panjang) ───
// Deduct per_second mengukur mediaUrl di server dan memotong per detiknya.
// Tiket hasil deduct media pendek TIDAK boleh dipakai submit media panjang
// (atau model lain, atau tiket riset) ke relay /tasks: ditolak sebelum klaim
// tiket, tanpa potongan tambahan, dan submit ulang media yang benar memakai
// tiket yang sama — tidak ada charge dobel.
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.JWT_SECRET = 'uji-binding-media'
process.env.MULLER_API_KEY = 'kunci-server-uji'

const db = (await import('../server/db.ts')).default
const publicMuller = (await import('../server/routes/publicMuller.ts')).default
const mullerWallet = (await import('../server/routes/mullerWallet.ts')).default

/** WAV PCM senyap sepanjang `detik` (cukup untuk ffprobe server). */
function wav(detik: number): Buffer {
  const sampleRate = 8000
  const dataBytes = Math.floor(sampleRate * detik) * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataBytes, 40)
  return buf
}

// IP literal publik: lolos penjaga SSRF tanpa DNS, fetch-nya dicegat mock.
const MEDIA_PENDEK = 'https://93.184.216.34/pendek.wav'
const MEDIA_PANJANG = 'https://93.184.216.34/panjang.wav'

db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (1, 'a@uji.local', 'x', 'A', 'user', 1)").run()
db.prepare('INSERT INTO muller_balance (user_id, balance) VALUES (1, 100000)').run()

let tugasUpstream = 0
const fetchAsli = globalThis.fetch
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url)
  const json = (status: number, body: any) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  })
  if (u.includes('93.184.216.34')) {
    return new Response(new Uint8Array(wav(u.includes('panjang') ? 30 : 2)), {
      status: 200, headers: { 'content-type': 'audio/wav' },
    })
  }
  if (!u.includes('mullerai.id')) return fetchAsli(url, init)
  if (u.endsWith('/pricing')) {
    return json(200, {
      data: [
        { model: 'uji-lipsync', price: 100, unit: 'per_second', min_billable_seconds: 5, available: true },
        { model: 'uji-motion', mode: '23s', price: 200, unit: 'per_second', min_billable_seconds: 5, available: true },
        { model: 'uji-flat', price: 50, unit: 'per_video', available: true },
      ],
    })
  }
  if (u.endsWith('/tasks')) {
    tugasUpstream++
    // cost order sama dengan yang dipotong wallet, supaya settle relay tidak
    // mengembalikan selisih dan mengaburkan cek charge dobel di test ini.
    const model = JSON.parse(String(init?.body || '{}'))?.model
    const cost = model === 'uji-motion' ? 1000 : model === 'uji-flat' ? 50 : 500
    return json(200, { id: `task-${tugasUpstream}`, status: 'processing', cost })
  }
  return json(404, { error: 'tidak dikenal' })
}) as typeof fetch

const app = express()
app.use(express.json())
app.use('/api/public/muller', publicMuller)
app.use('/api/muller', mullerWallet)
const server = app.listen(0)
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
const token = jwt.sign({ id: 1, email: 'a@uji.local', role: 'user' }, process.env.JWT_SECRET)

async function panggil(path: string, body: any, charge?: number) {
  const res = await fetchAsli(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-App-Token': token,
      // Authorization di relay berarti kunci Muller member sendiri; JWT app
      // hanya untuk wallet (sama seperti klien asli src/lib/muller.ts).
      ...(path.startsWith('/api/muller/') ? { Authorization: `Bearer ${token}` } : {}),
      ...(charge ? { 'X-Provider-Charge': String(charge) } : {}),
    },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}
const saldo = () => (db.prepare('SELECT balance FROM muller_balance WHERE user_id = 1').get() as { balance: number }).balance
const jatahTerpakai = (usageId: number) => {
  const row = db.prepare("SELECT used_jobs FROM provider_charge_ticket WHERE provider = 'muller' AND usage_id = ?")
    .get(usageId) as { used_jobs: number } | undefined
  return row?.used_jobs ?? 0
}

test('deduct media pendek lalu submit media panjang ditolak; submit media benar tiket sama tanpa charge dobel', async () => {
  const potong = await panggil('/api/muller/deduct', { model: 'uji-lipsync', mediaUrl: MEDIA_PENDEK })
  assert.equal(potong.status, 200)
  assert.equal(potong.data.deducted, 500, '2 detik dibulatkan ke minimum 5 × Rp100')
  const usageId = potong.data.usage_id
  const saldoSesudahDeduct = saldo()

  // Submit media panjang dengan tiket media pendek: ditolak, upstream tidak
  // dipanggil, jatah tiket tidak terkonsumsi, saldo tidak dipotong lagi.
  const panjang = await panggil('/api/public/muller/tasks',
    { model: 'uji-lipsync', audio: MEDIA_PANJANG, images: ['https://93.184.216.34/wajah.jpg'] }, usageId)
  assert.equal(panjang.status, 402)
  assert.equal(panjang.data.code, 'tiket_media_tidak_cocok')
  assert.equal(tugasUpstream, 0)
  assert.equal(jatahTerpakai(usageId), 0)
  assert.equal(saldo(), saldoSesudahDeduct)

  // Menyelundupkan media panjang lewat alias di samping media yang dibayar
  // juga ditolak.
  const alias = await panggil('/api/public/muller/tasks',
    { model: 'uji-lipsync', audio: MEDIA_PENDEK, audio_url: MEDIA_PANJANG }, usageId)
  assert.equal(alias.status, 402)
  assert.equal(tugasUpstream, 0)
  assert.equal(jatahTerpakai(usageId), 0)

  // Media yang sama persis (foto wajah di images tetap sah): lolos dengan
  // tiket yang sama, saldo tidak berubah (tidak ada charge dobel).
  const benar = await panggil('/api/public/muller/tasks',
    { model: 'uji-lipsync', audio: MEDIA_PENDEK, images: ['https://93.184.216.34/wajah.jpg'] }, usageId)
  assert.equal(benar.status, 200)
  assert.equal(tugasUpstream, 1)
  assert.equal(jatahTerpakai(usageId), 1)
  assert.equal(saldo(), saldoSesudahDeduct)

  // Tiket yang sama tidak bisa dipakai job kedua.
  const ulang = await panggil('/api/public/muller/tasks', { model: 'uji-lipsync', audio: MEDIA_PENDEK }, usageId)
  assert.equal(ulang.status, 402)
  assert.equal(tugasUpstream, 1)
})

test('tiket model flat / riset tidak bisa submit model per_second media panjang', async () => {
  const flat = await panggil('/api/muller/deduct', { model: 'uji-flat' })
  assert.equal(flat.status, 200)
  assert.equal(flat.data.deducted, 50)
  const salahModel = await panggil('/api/public/muller/tasks',
    { model: 'uji-lipsync', audio: MEDIA_PANJANG }, flat.data.usage_id)
  assert.equal(salahModel.status, 402)
  assert.equal(salahModel.data.code, 'tiket_media_tidak_cocok')
  assert.equal(jatahTerpakai(flat.data.usage_id), 0, 'penolakan tidak mengonsumsi tiket flat')
  // Model flat yang benar tetap lolos dengan tiket yang sama.
  const benar = await panggil('/api/public/muller/tasks', { model: 'uji-flat', prompt: 'halo' }, flat.data.usage_id)
  assert.equal(benar.status, 200)

  const riset = await panggil('/api/muller/deduct', { model: 'riset', research: true, amount: 300 })
  assert.equal(riset.status, 200)
  const saldoRiset = saldo()
  const pakaiRiset = await panggil('/api/public/muller/tasks', { model: 'uji-flat' }, riset.data.usage_id)
  assert.equal(pakaiRiset.status, 402, 'tiket riset tanpa binding tidak bisa jadi job /tasks')
  assert.equal(saldo(), saldoRiset)
  // Job tidak pernah dibuat → tiket riset tetap bisa direfund penuh.
  const refund = await panggil('/api/muller/refund', { usage_id: riset.data.usage_id })
  assert.equal(refund.status, 200)
  assert.equal(saldo(), saldoRiset + 300)
})

test('Motion/Upscale: field video terikat mediaUrl yang dibayar', async () => {
  const potong = await panggil('/api/muller/deduct', { model: 'uji-motion', mode: '23s', mediaUrl: MEDIA_PENDEK })
  assert.equal(potong.status, 200)
  assert.equal(potong.data.deducted, 1000, 'minimum 5 detik × Rp200')
  const saldoSesudahDeduct = saldo()
  const panjang = await panggil('/api/public/muller/tasks',
    { model: 'uji-motion', mode: '23s', video: MEDIA_PANJANG, images: ['https://93.184.216.34/orang.jpg'] },
    potong.data.usage_id)
  assert.equal(panjang.status, 402)
  assert.equal(jatahTerpakai(potong.data.usage_id), 0)
  const benar = await panggil('/api/public/muller/tasks',
    { model: 'uji-motion', mode: '23s', video: MEDIA_PENDEK, images: ['https://93.184.216.34/orang.jpg'] },
    potong.data.usage_id)
  assert.equal(benar.status, 200)
  assert.equal(saldo(), saldoSesudahDeduct, 'submit benar tidak memotong saldo kedua kali')
})

test.after(() => server.close())
