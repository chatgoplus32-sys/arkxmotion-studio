// ─── Status paket & kredit pool NexaBot ─────────────────────────────────────
//
// Pool produksi berisi 5 akun Unlimited ber-cookie, tapi cek admin semuanya
// menjawab "Sesi valid, tapi Unlimited tidak terdeteksi" dan saldo kredit
// tidak ditampilkan. Yang diuji di sini:
//  1. Parser bersama membaca bentuk lama snake_case DAN camelCase live-style,
//     termasuk objek premium_credit{balance,active,until} dari docs publik,
//     tanpa salah membaca tarif (credit_cost) sebagai saldo.
//  2. Masa berlaku lewat = kedaluwarsa, bukan Unlimited aktif; masa berlaku
//     sesi/cookie tidak disangka masa berlaku paket.
//  3. Endpoint status semua akun: admin saja, paralel, satu akun gagal tidak
//     menggagalkan akun lain, nilai cookie tidak pernah keluar.
// Upstream selalu mock lokal; tidak ada jaringan nyata yang disentuh.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import { parseNexabotCreditsStatus } from '../shared/nexabotCreditsStatus.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0)
const FUTURE_ISO = '2027-01-28T12:00:00Z'
const PAST_ISO = '2026-12-01T12:00:00Z'

// ── Parser murni ─────────────────────────────────────────────────────────────

test('parser: bentuk lama snake_case tetap terbaca', () => {
  const hasil = parseNexabotCreditsStatus({
    ok: true,
    data: {
      email: 'ops@nexabot.test',
      telegram_id: '998877',
      credits: 12.5,
      unlimited: true,
      plan: 'Unlimited Bulanan',
      expires_at: FUTURE_ISO,
    },
  }, NOW)
  assert.equal(hasil.unlimited, true)
  assert.equal(hasil.expired, false)
  assert.equal(hasil.plan, 'Unlimited Bulanan')
  assert.equal(hasil.until, FUTURE_ISO)
  assert.equal(hasil.balance, 12.5)
  assert.equal(hasil.email, 'ops@nexabot.test')
  assert.equal(hasil.telegramId, '998877')
})

test('parser: camelCase live-style + premium_credit terbaca, tarif bukan saldo', () => {
  const untilSec = Math.floor(Date.parse(FUTURE_ISO) / 1000)
  const hasil = parseNexabotCreditsStatus({
    ok: true,
    data: {
      user: { email: 'camel@nexabot.test', telegramId: '112233' },
      subscription: {
        planName: 'Omni Unlimited',
        unlimitedActive: true,
        unlimitedUntil: untilSec,
      },
      creditBalance: 7.25,
      credit_cost: 0.3,
      video_credit_cost: 0.3,
      premium_credit: { balance: 3.5, active: true, until: Date.parse(FUTURE_ISO), validity_hours: 720 },
    },
  }, NOW)
  assert.equal(hasil.unlimited, true)
  assert.equal(hasil.plan, 'Omni Unlimited')
  assert.equal(hasil.untilMs, Date.parse(FUTURE_ISO))
  assert.equal(hasil.balance, 7.25, 'creditBalance adalah saldo, bukan credit_cost')
  assert.equal(hasil.premiumBalance, 3.5, 'saldo premium tidak tertukar saldo biasa')
  assert.equal(hasil.premiumActive, true)
  assert.equal(hasil.premiumUntilMs, Date.parse(FUTURE_ISO))
  assert.equal(hasil.email, 'camel@nexabot.test')
  assert.equal(hasil.telegramId, '112233')
})

test('parser: bentuk docs publik credit singular + premium_credit, tanpa flag unlimited', () => {
  // GET /api/v1/api/credit (docs /developers): credit singular, tarif
  // terpisah, premium_credit objek. Masa berlaku premium TIDAK boleh
  // menyimpulkan paket Unlimited.
  const hasil = parseNexabotCreditsStatus({
    ok: true,
    telegram_id: '445566',
    registered: true,
    credit: 4,
    credit_cost: 0.3,
    video_credit_cost: 0.3,
    premium_credit: { balance: 0, active: false, until: null, validity_hours: 0 },
  }, NOW)
  assert.equal(hasil.balance, 4)
  assert.equal(hasil.premiumBalance, 0)
  assert.equal(hasil.premiumActive, false)
  assert.equal(hasil.unlimited, false)
  assert.equal(hasil.until, null)
})

test('parser: masa berlaku lewat = kedaluwarsa walau flag/paket bilang unlimited', () => {
  const hasil = parseNexabotCreditsStatus({
    data: { unlimited: true, plan: 'Omni Unlimited', expires_at: PAST_ISO, credits: 1 },
  }, NOW)
  assert.equal(hasil.expired, true)
  assert.equal(hasil.unlimited, false)
  assert.equal(hasil.balance, 1)
})

test('parser: masa berlaku masa depan tanpa flag menyimpulkan unlimited, flag false tidak', () => {
  const tanpaFlag = parseNexabotCreditsStatus(
    { data: { planName: 'Omni', unlimitedUntil: FUTURE_ISO, creditBalance: 0 } },
    NOW,
  )
  assert.equal(tanpaFlag.unlimited, true)

  const flagFalse = parseNexabotCreditsStatus(
    { data: { unlimitedActive: false, unlimitedUntil: FUTURE_ISO, creditBalance: 0 } },
    NOW,
  )
  assert.equal(flagFalse.unlimited, false, 'flag eksplisit false mengalahkan masa berlaku')
})

test('parser: objek unlimited/subscription bersarang; expiry sesi bukan expiry paket', () => {
  const bersarang = parseNexabotCreditsStatus({
    data: {
      subscription: { name: 'Omni Unlimited Mingguan' },
      unlimited: { active: true, until: FUTURE_ISO },
      remainingCredits: '9.5',
    },
  }, NOW)
  assert.equal(bersarang.unlimited, true)
  assert.equal(bersarang.plan, 'Omni Unlimited Mingguan')
  assert.equal(bersarang.balance, 9.5)

  const sesiSaja = parseNexabotCreditsStatus({
    data: { session: { expiresAt: FUTURE_ISO }, credits: 2 },
  }, NOW)
  assert.equal(sesiSaja.unlimited, false, 'expiry cookie/sesi tidak boleh jadi bukti Unlimited')
  assert.equal(sesiSaja.until, null)
})

test('parser: responseKeys hanya nama kunci aman, tanpa nilai dan tanpa kunci rahasia', () => {
  const hasil = parseNexabotCreditsStatus({
    ok: true,
    data: {
      someNewField: 'nilai-rahasia-uji',
      api_key: 'kunci-rahasia-uji',
      sessionToken: 'token-rahasia-uji',
      nested: { planName: 'Omni Unlimited' },
    },
  }, NOW)
  assert.ok(hasil.responseKeys.includes('data.someNewField'))
  assert.ok(hasil.responseKeys.includes('data.nested.planName'))
  const gabung = hasil.responseKeys.join(',')
  assert.doesNotMatch(gabung, /api_key|sessionToken/)
  assert.doesNotMatch(gabung, /rahasia-uji/)
})

test('parser: bentuk auth/me user+subscription+entitlements terbaca', () => {
  const hasil = parseNexabotCreditsStatus({
    ok: true,
    authenticated: true,
    user: {
      email: 'authme@nexabot.test',
      telegram_id: '778899',
      subscription: { name: 'Omni Flash Unlimited', status: 'active', planExpiresAt: FUTURE_ISO },
      entitlements: ['omni_unlimited', 'cooldown_booster'],
      cooldownBooster: { active: true, until: FUTURE_ISO },
    },
  }, NOW)
  assert.equal(hasil.authenticated, true)
  assert.equal(hasil.unlimited, true)
  assert.equal(hasil.plan, 'Omni Flash Unlimited')
  assert.equal(hasil.until, FUTURE_ISO)
  assert.equal(hasil.email, 'authme@nexabot.test')
  assert.equal(hasil.telegramId, '778899')
})

test('parser: auth/me tanpa sesi dan varian flag/paket lain', () => {
  const tanpaSesi = parseNexabotCreditsStatus({ ok: false, authenticated: false }, NOW)
  assert.equal(tanpaSesi.authenticated, false)
  assert.equal(tanpaSesi.unlimited, false)
  assert.equal(tanpaSesi.unlimitedFlag, null)

  const flagSaja = parseNexabotCreditsStatus(
    { authenticated: true, account: { isUnlimited: true, omniUnlimitedUntil: FUTURE_ISO } },
    NOW,
  )
  assert.equal(flagSaja.unlimited, true)
  assert.equal(flagSaja.unlimitedFlag, true)
  assert.equal(flagSaja.until, FUTURE_ISO)

  const arraySub = parseNexabotCreditsStatus(
    { authenticated: true, profile: { subscriptions: [{ type: 'omni_unlimited', status: 'active', currentPeriodEnd: FUTURE_ISO }] } },
    NOW,
  )
  assert.equal(arraySub.unlimited, true, 'subscriptions array + currentPeriodEnd terbaca')
  assert.equal(arraySub.until, FUTURE_ISO)
})

test('parser: cooldown booster dan paket non-unlimited tidak disangka Unlimited', () => {
  const cooldownSaja = parseNexabotCreditsStatus({
    authenticated: true,
    user: { cooldownBooster: { active: true, until: FUTURE_ISO }, credits: 3 },
  }, NOW)
  assert.equal(cooldownSaja.unlimited, false, 'masa berlaku booster bukan bukti Unlimited')
  assert.equal(cooldownSaja.until, null)

  const paketLain = parseNexabotCreditsStatus({
    authenticated: true,
    user: { subscription: { name: 'Cooldown Booster', status: 'active', expiresAt: FUTURE_ISO } },
  }, NOW)
  assert.equal(paketLain.unlimited, false, 'paket bernama lain + tanggal generik tidak menginferensi Unlimited')
  assert.equal(paketLain.plan, 'Cooldown Booster')
})

test('parser: subscription status expired = kedaluwarsa walau tanpa tanggal', () => {
  const hasil = parseNexabotCreditsStatus({
    authenticated: true,
    user: { subscription: { name: 'Omni Unlimited', status: 'expired' } },
  }, NOW)
  assert.equal(hasil.expired, true)
  assert.equal(hasil.unlimited, false)
  assert.equal(hasil.plan, 'Omni Unlimited')
})

// ── Endpoint status semua akun (upstream mock) ───────────────────────────────

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-nxb-status-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-nexabot-status'
process.env.JWT_SECRET = JWT_SECRET
process.env.NEXABOT_MASTER_API_KEY = ''
process.env.NEXABOT_MASTER_KEY_MODE = ''

import { createRequire } from 'node:module'
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const COOKIE_UTAMA = 'session=utama-RAHASIA-status; x=1'
const COOKIE_CAMEL = 'session=camel-RAHASIA-status; x=2'
const COOKIE_GAGAL = 'session=gagal-RAHASIA-status; x=3'

let panggilanCredits = 0
const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    const url = req.url || ''
    const cookie = (req.headers.cookie as string) || ''
    res.setHeader('Content-Type', 'application/json')
    const masaDepan = new Date(Date.now() + 30 * 24 * 3600 * 1000)

    if (url.startsWith('/api/v1/credits')) {
      panggilanCredits += 1
      if (cookie.includes('gagal-RAHASIA')) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: 'upstream sibuk' }))
        return
      }
      if (cookie.includes('camel-RAHASIA')) {
        res.end(JSON.stringify({
          ok: true,
          data: {
            user: { email: 'camel@nexabot.test', telegramId: '112233' },
            subscription: {
              planName: 'Omni Unlimited',
              unlimitedActive: true,
              unlimitedUntil: Math.floor(masaDepan.getTime() / 1000),
            },
            creditBalance: 7.25,
            credit_cost: 0.3,
            premium_credit: { balance: 3.5, active: true, until: masaDepan.getTime() },
          },
        }))
        return
      }
      // Bentuk live produksi: credits TANPA field paket sama sekali.
      res.end(JSON.stringify({
        ok: true,
        telegram_id: '998877',
        registered: true,
        credit: 12.5,
      }))
      return
    }

    if (url.startsWith('/api/auth/me')) {
      if (cookie.includes('camel-RAHASIA')) {
        // Kegagalan auth/me tidak boleh menggagalkan cek credits.
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false }))
        return
      }
      if (cookie.includes('gagal-RAHASIA')) {
        // Credits akun ini 500, tapi auth/me bilang authenticated+paket:
        // ok harus tetap false (credits otoritas sesi), paket tetap dilaporkan.
        res.end(JSON.stringify({
          ok: true,
          authenticated: true,
          user: {
            telegram_id: '334455',
            subscription: { name: 'Omni Unlimited', status: 'active', planExpiresAt: masaDepan.toISOString() },
          },
        }))
        return
      }
      res.end(JSON.stringify({
        ok: true,
        authenticated: true,
        user: {
          email: 'utama@nexabot.test',
          telegram_id: '998877',
          subscription: { name: 'Unlimited Bulanan', status: 'active', planExpiresAt: masaDepan.toISOString() },
          entitlements: ['omni_unlimited'],
        },
      }))
      return
    }

    if (url.startsWith('/api/premium/access')) {
      if (cookie.includes('gagal-RAHASIA')) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false }))
        return
      }
      if (cookie.includes('camel-RAHASIA')) {
        res.end(JSON.stringify({
          ok: true,
          access: { allowed: true, premiumActive: true, premiumBalance: 3.5, premiumUntil: masaDepan.getTime() },
          active: 1,
        }))
        return
      }
      res.end(JSON.stringify({
        ok: true,
        access: { allowed: false, premiumActive: false, premiumBalance: 0, premiumUntil: null },
        active: 0,
      }))
      return
    }

    res.statusCode = 404
    res.end(JSON.stringify({ ok: false }))
  })
})

let server: any
let base = ''
const ADMIN = { id: 8400, email: 'admin-status@test.local', role: 'admin' }
const MEMBER = { id: 8401, email: 'member-status@test.local', role: 'user' }
const tokenUntuk = (payload: Record<string, unknown>) => jwt.sign(payload, JWT_SECRET)

function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(DB_PATH)
  const info = db.prepare(sql).run(...args)
  db.close()
  return info
}

const ambilStatus = async (token: string, query = '') => {
  const res = await fetch(`${base}/api/admin/nexabot/master-accounts/status${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* bukan JSON */ }
  return { status: res.status, text, json }
}

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  process.env.NEXABOT_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`

  const adminRoutes = (await import('../server/routes/admin.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRoutes)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const u of [ADMIN, MEMBER]) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
      u.id, u.email, u.role,
    )
  }
  jalankanSql(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('nexabot_master_cookie', ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    COOKIE_UTAMA,
  )
  jalankanSql(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('nexabot_master_accounts', ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    JSON.stringify([
      { id: 'acc_camel', label: 'NexaBot Unlimited #2', cookie: COOKIE_CAMEL },
      { id: 'acc_gagal', label: 'NexaBot Unlimited #3', cookie: COOKIE_GAGAL },
    ]),
  )
})

after(() => {
  server.close()
  upstream.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

test('endpoint status semua akun: member ditolak, admin melihat paket & kredit tiap akun', async () => {
  const member = await ambilStatus(tokenUntuk(MEMBER))
  assert.equal(member.status, 403, 'member tidak boleh membaca status pool')

  const hasil = await ambilStatus(tokenUntuk(ADMIN))
  assert.equal(hasil.status, 200, hasil.text)
  const akun = hasil.json.accounts as any[]
  assert.equal(akun.length, 3, 'akun utama + dua akun tambahan ber-cookie')

  const utama = akun.find((a) => a.id === 'utama')
  assert.equal(utama.session.ok, true)
  assert.equal(utama.session.unlimited, true, 'paket terbaca dari auth/me, bukan credits')
  assert.equal(utama.session.plan, 'Unlimited Bulanan')
  assert.ok(utama.session.until, 'masa berlaku dari auth/me terbaca')
  assert.equal(utama.session.balance, 12.5, 'saldo tetap dari credits')
  assert.ok(
    utama.session.response_keys.some((k: string) => k.startsWith('auth.')),
    'diagnostik memuat kunci auth/me berprefix auth.',
  )
  assert.ok(utama.session.response_keys.includes('credit'), 'diagnostik memuat kunci credits apa adanya')
  assert.equal(utama.premium.state, 'tidak-aktif')
  assert.equal(utama.premium.balance, 0)

  const camel = akun.find((a) => a.id === 'acc_camel')
  assert.equal(camel.session.unlimited, true, 'camelCase unlimitedActive terbaca')
  assert.equal(camel.session.plan, 'Omni Unlimited')
  assert.ok(camel.session.until, 'masa berlaku epoch terbaca')
  assert.equal(camel.session.balance, 7.25)
  assert.equal(camel.session.premium_balance, 3.5)
  assert.ok(
    !camel.session.response_keys.some((k: string) => k.startsWith('auth.')),
    'auth/me 500 diabaikan: tidak ada kunci auth., cek credits tetap sukses',
  )
  assert.equal(camel.premium.state, 'aktif')
  assert.equal(camel.premium.balance, 3.5)

  // Satu akun gagal upstream tidak menggagalkan akun lain. Credits 500
  // tetap ok:false walau auth/me authenticated; paketnya tetap dilaporkan.
  const gagal = akun.find((a) => a.id === 'acc_gagal')
  assert.equal(gagal.session.ok, false)
  assert.equal(gagal.session.transient, true)
  assert.equal(gagal.session.unlimited, true, 'paket auth/me dilaporkan untuk diagnostik')
  assert.equal(gagal.session.plan, 'Omni Unlimited')
  assert.equal(gagal.premium.state, 'gagal-jaringan')

  for (const rahasia of [COOKIE_UTAMA, COOKIE_CAMEL, COOKIE_GAGAL, 'RAHASIA-status']) {
    assert.doesNotMatch(hasil.text, new RegExp(rahasia.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  assert.doesNotMatch(hasil.text, /@nexabot\.test/, 'email akun tidak ikut di status semua akun')
})

test('endpoint status semua akun: cache singkat, refresh=1 memaksa cek segar', async () => {
  const sebelum = panggilanCredits
  const cache = await ambilStatus(tokenUntuk(ADMIN))
  assert.equal(cache.status, 200)
  assert.equal(panggilanCredits, sebelum, 'panggilan kedua memakai cache, bukan upstream lagi')

  const segar = await ambilStatus(tokenUntuk(ADMIN), '?refresh=1')
  assert.equal(segar.status, 200)
  assert.ok(panggilanCredits > sebelum, 'refresh=1 menembak upstream lagi')
})
