// HTTP test untuk POST /scripts (P1-1) dan POST /variants/:id/start (P1-2).
//
// Bebas kuota harian (26 Des 2026): buat 100 varian lewat API, hapus
// semuanya, buat lagi tetap diterima — statistik pemakaian hanya dicatat.
// P1-2: /start memotong saldo DI SERVER dan mengembalikan usage_id sebagai
// tiket; saldo kurang dijawab 400 TANPA mencatat statistik/mengubah status.

import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'
import type { AddressInfo } from 'node:net'

const JWT_SECRET = 'test-secret-affiliate-auto-start'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const affiliateRouter = (await import('../server/routes/affiliateAuto.js')).default
const { hitungScriptHariIni, hitungVideoHariIni } = (await import('../server/routes/affiliateAuto.js')) as any

const app = express()
app.use(express.json())
app.use('/api/affiliate-auto', affiliateRouter)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  bersihkanTempDb()
})

let urutan = 0

function buatToken(userId: number, role: string): string {
  return jwt.sign({ id: userId, email: `u${userId}@test.local`, role }, JWT_SECRET)
}

async function api(
  method: string,
  path: string,
  token: string,
  body?: unknown,
): Promise<{ status: number; data: any }> {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Length': String(Buffer.byteLength(payload)),
    },
    body: payload || undefined,
  })
  return { status: res.status, data: await res.json().catch(() => ({})) }
}

function seedUser(role: string): { userId: number; token: string } {
  urutan += 1
  const userId = Number(
    db.prepare("INSERT INTO users (email, password, name, role, approved, plan) VALUES (?, 'x', 'U', ?, 1, 'pro')").run(`start${urutan}@test.local`, role).lastInsertRowid,
  )
  return { userId, token: buatToken(userId, role) }
}

function seedCampaign(userId: number): { campaignId: number } {
  const productId = Number(
    db.prepare("INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')").run(userId).lastInsertRowid,
  )
  const campaignId = Number(
    db.prepare("INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Camp')").run(userId, productId).lastInsertRowid,
  )
  return { campaignId }
}

function seedVarian(userId: number, campaignId: number, status = 'draft'): number {
  // Script wajib lolos template dialog terkunci di /start (7f01eef):
  // hook = kalimat pertama persis, total script+CTA 16–18 kata (15 detik),
  // CTA pola klik keranjang. Hook/script/CTA lama ('Hook'/'skrip'/'')
  // ditolak 400 sebelum saldo dicek.
  const hook = 'Kulit kering bikin wajah kusam dan terlihat lelah tiap pagi hari.'
  const script = `${hook} Serum ini melembapkan kulit tanpa rasa lengket sama sekali.`
  return Number(
    db.prepare(
      "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, cta, video_prompt, status) VALUES (?, ?, ?, ?, 'Klik keranjangnya sekarang juga ya', 'prompt video', ?)",
    ).run(userId, campaignId, hook, script, status).lastInsertRowid,
  )
}

function saldo(userId: number): number {
  const row = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any
  return row?.balance ?? 0
}

function aturSaldo(userId: number, jumlah: number): void {
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance').run(userId, jumlah)
}

function varianDb(id: number): any {
  return db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ?').get(id)
}

function jumlahUsage(userId: number, model: string): number {
  const row = db.prepare('SELECT COUNT(*) n FROM nexabot_usage WHERE user_id = ? AND model = ?').get(userId, model) as any
  return row?.n ?? 0
}

function buatScript(i: number): Record<string, string> {
  return { hook: `Hook ${i}`, script: `Skrip ${i}`, video_prompt: `Prompt ${i}`, cta: 'Beli', caption: `Cap ${i}`, hashtags: '#x' }
}

// ── P1-1 ───────────────────────────────────────────────────────────────────

test('bebas kuota: 100 script, hapus semua, script ke-101 tetap diterima', async () => {
  const { userId, token } = seedUser('user')
  const { campaignId } = seedCampaign(userId)
  const seratus = Array.from({ length: 100 }, (_, i) => buatScript(i + 1))

  // Endpoint membatasi 30 varian per panggilan — simpan dalam beberapa batch.
  for (let mulai = 0; mulai < seratus.length; mulai += 25) {
    const batch = seratus.slice(mulai, mulai + 25)
    const simpan = await api('POST', `/api/affiliate-auto/campaigns/${campaignId}/scripts`, token, { count: batch.length, variants: batch })
    assert.equal(simpan.status, 201, JSON.stringify(simpan.data))
    assert.equal(simpan.data.variants.length, batch.length)
  }
  assert.equal(hitungScriptHariIni(userId), 100)

  // Hapus SEMUA varian lewat API, seperti yang dilakukan user di UI.
  const daftar = await api('GET', `/api/affiliate-auto/campaigns/${campaignId}/variants`, token)
  assert.equal(daftar.data.variants.length, 100)
  for (const v of daftar.data.variants) {
    const hapus = await api('DELETE', `/api/affiliate-auto/variants/${v.id}`, token)
    assert.equal(hapus.status, 200, JSON.stringify(hapus.data))
  }
  assert.equal((await api('GET', `/api/affiliate-auto/campaigns/${campaignId}/variants`, token)).data.variants.length, 0)

  // Statistik tetap tercatat, tapi tidak menolak: script ke-101 diterima.
  assert.equal(hitungScriptHariIni(userId), 100)
  const lagi = await api('POST', `/api/affiliate-auto/campaigns/${campaignId}/scripts`, token, { count: 1, variants: [buatScript(101)] })
  assert.equal(lagi.status, 201, JSON.stringify(lagi.data))
  assert.equal(hitungScriptHariIni(userId), 101)
  // Summary menyatakan bebas kuota.
  const ringkas = await api('GET', '/api/affiliate-auto/summary', token)
  assert.equal(ringkas.data.kuotaBebas, true)
  assert.equal(ringkas.data.scriptCap, null)
  assert.equal(ringkas.data.videoCap, null)
})

// ── P1-2 ───────────────────────────────────────────────────────────────────

test('P1-2: /start memotong saldo di server dan mengembalikan tiket', async () => {
  const { userId, token } = seedUser('user')
  const { campaignId } = seedCampaign(userId)
  const variantId = seedVarian(userId, campaignId)
  aturSaldo(userId, 1000)

  const mulai = await api('POST', `/api/affiliate-auto/variants/${variantId}/start`, token, { model: 't2v' })
  assert.equal(mulai.status, 200, JSON.stringify(mulai.data))
  assert.equal(typeof mulai.data.usage_id, 'number')
  assert.ok(mulai.data.usage_id > 0)
  assert.equal(mulai.data.balance, 850)
  assert.equal(mulai.data.deducted, 150)
  assert.equal(mulai.data.variant.status, 'generating')
  assert.equal(saldo(userId), 850)
  assert.equal(hitungVideoHariIni(userId), 1)
  assert.equal(jumlahUsage(userId, 't2v'), 1)
  const usage = db.prepare('SELECT * FROM nexabot_usage WHERE user_id = ?').get(userId) as any
  assert.equal(usage.status, 'used')
  assert.equal(usage.cost, 150)
})

test('P1-2: /start saldo kurang dijawab 400 tanpa menyentuh statistik dan status', async () => {
  const { userId, token } = seedUser('user')
  const { campaignId } = seedCampaign(userId)
  const variantId = seedVarian(userId, campaignId)
  aturSaldo(userId, 0)

  const mulai = await api('POST', `/api/affiliate-auto/variants/${variantId}/start`, token, { model: 't2v' })
  assert.equal(mulai.status, 400, JSON.stringify(mulai.data))
  assert.match(mulai.data.error || '', /Saldo ARKX Nxbot tidak cukup/)
  assert.equal(mulai.data.balance, 0)
  // Statistik TIDAK tercatat, status TIDAK berubah, saldo TIDAK tersentuh.
  assert.equal(hitungVideoHariIni(userId), 0)
  assert.equal(varianDb(variantId).status, 'draft')
  assert.equal(saldo(userId), 0)
  assert.equal(jumlahUsage(userId, 't2v'), 0)
})

test('bebas kuota: /start tetap jalan walau statistik video hari ini sudah 100', async () => {
  const { userId, token } = seedUser('user')
  const { campaignId } = seedCampaign(userId)
  const variantId = seedVarian(userId, campaignId)
  aturSaldo(userId, 1000)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now', '+7 hours'), 'video', 100)",
  ).run(userId)
  const mulai = await api('POST', `/api/affiliate-auto/variants/${variantId}/start`, token, { model: 't2v' })
  assert.equal(mulai.status, 200, JSON.stringify(mulai.data))
  assert.equal(hitungVideoHariIni(userId), 101)
})

test('P1-2: /start sebagai admin gratis tanpa usage', async () => {
  const { userId, token } = seedUser('admin')
  const { campaignId } = seedCampaign(userId)
  const variantId = seedVarian(userId, campaignId)

  const mulai = await api('POST', `/api/affiliate-auto/variants/${variantId}/start`, token, { model: 'i2v' })
  assert.equal(mulai.status, 200, JSON.stringify(mulai.data))
  assert.equal(mulai.data.usage_id, null)
  assert.equal(mulai.data.variant.status, 'generating')
  assert.equal(hitungVideoHariIni(userId), 1)
  assert.equal((db.prepare('SELECT COUNT(*) n FROM nexabot_usage WHERE user_id = ?').get(userId) as any).n, 0)
})

test('P1-2: /start varian generating ditolak tanpa memotong saldo', async () => {
  const { userId, token } = seedUser('user')
  const { campaignId } = seedCampaign(userId)
  const variantId = seedVarian(userId, campaignId, 'generating')
  aturSaldo(userId, 1000)

  const mulai = await api('POST', `/api/affiliate-auto/variants/${variantId}/start`, token, { model: 't2v' })
  assert.equal(mulai.status, 400, JSON.stringify(mulai.data))
  assert.equal(saldo(userId), 1000)
  assert.equal(hitungVideoHariIni(userId), 0)
  assert.equal(jumlahUsage(userId, 't2v'), 0)
})

test('regresi live Hanger: CTA kosong disimpan/diedit/dibaca selalu Klik keranjang', async () => {
  const { userId, token } = seedUser('user')
  const productId = Number(
    db.prepare("INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/kaos', 'shopee', 'Kaos')").run(userId).lastInsertRowid,
  )
  const campaignId = Number(
    db.prepare(
      "INSERT INTO affiliate_auto_campaign (user_id, product_id, name, style, product_variants, video_duration) VALUES (?, ?, 'Kaos Hanger', 'Pamer Varian Pegang Hanger', ?, 15)",
    ).run(userId, productId, 'Kaos denim\nKaos abu abu').lastInsertRowid,
  )
  const script = 'Stop dulu Kaos denim terus nah Kaos abu abu'
  const simpan = await api('POST', `/api/affiliate-auto/campaigns/${campaignId}/scripts`, token, {
    count: 1,
    variants: [{ hook: 'Stop dulu, Kaos denim!', script, cta: '', video_prompt: 'hanger', caption: 'Kaos', hashtags: '#kaos' }],
  })
  assert.equal(simpan.status, 201, JSON.stringify(simpan.data))
  assert.equal(simpan.data.variants[0].cta, 'Klik keranjang sekarang jangan sampai habis.')
  const total = `${simpan.data.variants[0].script} ${simpan.data.variants[0].cta}`.split(/\s+/).filter(Boolean).length
  assert.ok(total >= 22 && total <= 25, `script+CTA ${total} kata harus 10-12 untuk 15 detik`)
  const variantId = simpan.data.variants[0].id

  const editKosong = await api('PATCH', `/api/affiliate-auto/variants/${variantId}`, token, { cta: '' })
  assert.equal(editKosong.status, 200, JSON.stringify(editKosong.data))
  assert.equal(editKosong.data.variant.cta, 'Klik keranjang sekarang jangan sampai habis.')

  // Varian lama yang terlanjur kosong di DB dilengkapi saat dibaca.
  db.prepare("UPDATE affiliate_auto_variant SET cta = '' WHERE id = ?").run(variantId)
  const daftar = await api('GET', `/api/affiliate-auto/campaigns/${campaignId}/variants`, token)
  assert.equal(daftar.data.variants[0].cta, 'Klik keranjang sekarang jangan sampai habis.')
  assert.equal(varianDb(variantId).cta, 'Klik keranjang sekarang jangan sampai habis.')
})
