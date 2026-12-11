// WAJIB PALING DULU: set ARKXMOTION_DB_PATH ke file temp sebelum server/db.ts dievaluasi.
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import db from '../server/db.ts'
import maamRoutes, { dispatchMaamCommand } from '../server/routes/maam.ts'
import {
  decryptMaamSecret,
  encryptMaamSecret,
  isEncryptedMaamSecret,
  maskProxyUrl,
} from '../server/lib/maamCrypto.ts'

process.env.JWT_SECRET = 'maam-test-jwt-secret'
process.env.MAAM_ENABLED = '1'
process.env.MAAM_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

const app = express()
app.use(express.json())
app.use('/api/maam', maamRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

const tokenUser1 = jwt.sign({ id: 1, email: 'u1@test.local', role: 'user' }, process.env.JWT_SECRET)
const tokenUser2 = jwt.sign({ id: 2, email: 'u2@test.local', role: 'user' }, process.env.JWT_SECRET)
const tokenFree = jwt.sign({ id: 3, email: 'u3@test.local', role: 'user' }, process.env.JWT_SECRET)
const tokenAdmin = jwt.sign({ id: 4, email: 'admin@test.local', role: 'admin' }, process.env.JWT_SECRET)

async function call(cmd: string, token: string | null, args: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/api/maam/${cmd}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(args),
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, any>
  return { status: res.status, body }
}

test('setup: server + user uji', async () => {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (1, 'u1@test.local', 'x', 'U1', 'user', 1, 'pro')").run()
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (2, 'u2@test.local', 'x', 'U2', 'user', 1, 'pro')").run()
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (3, 'u3@test.local', 'x', 'U3', 'user', 1, 'free')").run()
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (4, 'admin@test.local', 'x', 'Admin', 'admin', 1, 'free')").run()
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      resolve()
    })
  })
})

after(() => {
  server?.close()
  bersihkanTempDb()
})

test('get_manager_state: snapshot kosong + default', async () => {
  const { status, body } = await call('get_manager_state', tokenUser1)
  assert.equal(status, 200)
  assert.equal(body.platform, 'web')
  assert.equal(body.accounts.length, 0)
  assert.equal(body.providers.length, 7)
  assert.equal(body.selectedProviderId, 'muse')
  assert.equal(body.activeAccount, null)
  assert.equal(body.themeMode, 'system')
  assert.equal(body.language, 'id')
  assert.equal(body.uiZoomPercent, 100)
  assert.equal(body.settings.silentSyncIntervalMins, 15)
})

test('tanpa token: 401', async () => {
  const { status, body } = await call('get_manager_state', null)
  assert.equal(status, 401)
  assert.ok(body.error)
})

test('P1-1 Pro gating server-side: non-Pro 403, admin lolos', async () => {
  const free = await call('get_manager_state', tokenFree)
  assert.equal(free.status, 403)
  assert.equal(free.body.code, 'PRO_REQUIRED')
  const admin = await call('get_manager_state', tokenAdmin)
  assert.equal(admin.status, 200)
  assert.equal(admin.body.accounts.length, 0)
  const freeAdd = await call('add_account', tokenFree, { providerId: 'muse', alias: 'Tidak boleh' })
  assert.equal(freeAdd.status, 403)
})

test('add_account: placeholder tanpa cookie, authState unknown', async () => {
  const { status, body } = await call('add_account', tokenUser1, { providerId: 'muse', alias: 'Muse Utama' })
  assert.equal(status, 200)
  assert.equal(body.accounts.length, 1)
  const akun = body.accounts[0]
  assert.equal(akun.alias, 'Muse Utama')
  assert.equal(akun.authState, 'unknown')
  assert.equal(akun.quotaText, null)
  assert.equal(akun.quotaPercent, null)
  assert.ok(akun.uuid)
})

test('add_account menolak cookie/token dan provider tak dikenal', async () => {
  const { status } = await call('add_account', tokenUser1, { providerId: 'muse', cookie: 'a=1' })
  assert.equal(status, 400)
  const bad = await call('add_account', tokenUser1, { providerId: 'tidak-ada' })
  assert.equal(bad.status, 400)
})

test('isolasi per-user: akun user2 tidak terlihat user1', async () => {
  const added = await call('add_account', tokenUser2, { providerId: 'muse', alias: 'Milik U2' })
  assert.equal(added.status, 200)
  assert.equal(added.body.accounts.length, 1)
  const snap1 = await call('get_manager_state', tokenUser1)
  assert.equal(snap1.body.accounts.length, 1)
  assert.equal(snap1.body.accounts[0].alias, 'Muse Utama')
})

test('rename + select_provider + switch_account', async () => {
  const snap = await call('get_manager_state', tokenUser1)
  const uuid = snap.body.accounts[0].uuid as string
  const renamed = await call('rename_account', tokenUser1, { providerId: 'muse', uuid, alias: 'Muse Ganti' })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.body.accounts[0].alias, 'Muse Ganti')
  const selected = await call('select_provider', tokenUser1, { providerId: 'hark' })
  assert.equal(selected.body.selectedProviderId, 'hark')
  const switched = await call('switch_account', tokenUser1, { providerId: 'muse', uuid })
  assert.equal(switched.status, 200)
  assert.deepEqual(switched.body.activeAccount, { providerId: 'muse', uuid })
  assert.equal(switched.body.selectedProviderId, 'muse')
})

test('rename akun milik user lain: 404', async () => {
  const snap2 = await call('get_manager_state', tokenUser2)
  const uuid2 = snap2.body.accounts[0].uuid as string
  const { status } = await call('rename_account', tokenUser1, { providerId: 'muse', uuid: uuid2, alias: 'Curi' })
  assert.equal(status, 404)
})

test('reorder_accounts membalik urutan', async () => {
  await call('add_account', tokenUser1, { providerId: 'hark', alias: 'Hark Satu' })
  await call('add_account', tokenUser1, { providerId: 'hark', alias: 'Hark Dua' })
  const snap = await call('get_manager_state', tokenUser1)
  const hark = snap.body.accounts.filter((a: any) => a.providerId === 'hark')
  assert.deepEqual(hark.map((a: any) => a.alias), ['Hark Satu', 'Hark Dua'])
  const reordered = await call('reorder_accounts', tokenUser1, {
    order: hark.reverse().map((a: any) => ({ providerId: a.providerId, uuid: a.uuid })),
  })
  assert.equal(reordered.status, 200)
  const hark2 = reordered.body.accounts.filter((a: any) => a.providerId === 'hark')
  assert.deepEqual(hark2.map((a: any) => a.alias), ['Hark Dua', 'Hark Satu'])
})

test('settings/theme/language/zoom bertahan', async () => {
  const updated = await call('update_app_settings', tokenUser1, {
    settings: { autoApprove: true, silentSyncIntervalMins: 30 },
  })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.settings.autoApprove, true)
  assert.equal(updated.body.settings.silentSyncIntervalMins, 30)
  const themed = await call('set_app_theme', tokenUser1, { theme: 'dark' })
  assert.equal(themed.body.themeMode, 'dark')
  const lang = await call('set_app_language', tokenUser1, { language: 'en' })
  assert.equal(lang.body.language, 'en')
  const zoom = await call('set_ui_zoom', tokenUser1, { uiZoomPercent: 125 })
  assert.equal(zoom.body.uiZoomPercent, 125)
  assert.equal(zoom.body.settings.uiZoomPercent, 125)
  const badTheme = await call('set_app_theme', tokenUser1, { theme: 'pink' })
  assert.equal(badTheme.status, 400)
  const badZoom = await call('set_ui_zoom', tokenUser1, { uiZoomPercent: 999 })
  assert.equal(badZoom.status, 400)
})

test('remove_account + hapus kedua kali 404', async () => {
  const snap = await call('get_manager_state', tokenUser1)
  const target = snap.body.accounts.find((a: any) => a.alias === 'Hark Dua')
  const removed = await call('remove_account', tokenUser1, { providerId: 'hark', uuid: target.uuid })
  assert.equal(removed.status, 200)
  assert.ok(!removed.body.accounts.some((a: any) => a.uuid === target.uuid))
  const again = await call('remove_account', tokenUser1, { providerId: 'hark', uuid: target.uuid })
  assert.equal(again.status, 404)
})

test('stub jujur: 501 send_direct_message, 410 check_for_updates, 400 perintah tak dikenal', async () => {
  const msg = await call('send_direct_message', tokenUser1, { text: 'Halo' })
  assert.equal(msg.status, 501)
  assert.equal(msg.body.code, 'NOT_IMPLEMENTED')
  assert.match(msg.body.error, /send_direct_message/)
  const upd = await call('check_for_updates', tokenUser1)
  assert.equal(upd.status, 410)
  assert.equal(upd.body.code, 'NOT_APPLICABLE')
  const unknown = await call('bukan_perintah', tokenUser1)
  assert.equal(unknown.status, 400)
  assert.equal(unknown.body.code, 'UNKNOWN_COMMAND')
})

test('proxy berkredensial terenkripsi di DB dan ter-masking di snapshot', async () => {
  const added = await call('add_account', tokenUser1, {
    providerId: 'cue',
    alias: 'Cue Proxy',
    proxyUrl: 'http://user-rahasia:kata-sandi@proxy.local:8080',
  })
  assert.equal(added.status, 200)
  const akun = added.body.accounts.find((a: any) => a.alias === 'Cue Proxy')
  assert.ok(akun.proxyUrl.includes('***'))
  assert.ok(!akun.proxyUrl.includes('kata-sandi'))
  assert.ok(!akun.proxyUrl.includes('user-rahasia'))
  const row = db.prepare(
    'SELECT proxy_url, proxy_display FROM maam_accounts WHERE user_id = 1 AND provider_id = ? AND uuid = ?',
  ).get('cue', akun.uuid) as { proxy_url: string; proxy_display: string }
  assert.ok(row.proxy_url.startsWith('v1:'))
  assert.ok(!row.proxy_url.includes('kata-sandi'))
  // P1-7: tampilan ter-masking tersimpan saat write, snapshot tinggal baca.
  assert.equal(row.proxy_display, akun.proxyUrl)
  assert.ok(row.proxy_display.includes('***'))
  assert.ok(!row.proxy_display.includes('kata-sandi'))
})

test('P1-7 baris lama tanpa proxy_display yang gagal didekripsi: notice jelas, bukan hilang diam-diam', async () => {
  const saved = process.env.MAAM_ENCRYPTION_KEY
  // Segel dengan kunci lain, lalu kembalikan kunci semula — baris ini jadi "lama".
  process.env.MAAM_ENCRYPTION_KEY = 'f'.repeat(64)
  const sealedLain = encryptMaamSecret('http://lama:rahasia@proxy.lama:8080')
  process.env.MAAM_ENCRYPTION_KEY = saved
  db.prepare(
    `INSERT INTO maam_accounts (user_id, provider_id, uuid, alias, proxy_url, proxy_display, auth_state, sort_order)
     VALUES (1, 'muse', 'legacy-uuid-1', 'Akun Lama', ?, NULL, 'unknown', 99)`,
  ).run(sealedLain)
  const { status, body } = await call('get_manager_state', tokenUser1)
  assert.equal(status, 200)
  assert.match(body.notice as string, /tidak bisa didekripsi/)
  const akun = body.accounts.find((a: any) => a.uuid === 'legacy-uuid-1')
  assert.equal(akun.proxyUrl, null)
  // Akun lain yang proxy_display-nya tersimpan tetap tampil normal.
  const cue = body.accounts.find((a: any) => a.alias === 'Cue Proxy')
  assert.ok(cue.proxyUrl.includes('***'))
})

test('P1-3 cap 100 akun/user: akun ke-101 ditolak 429', async () => {
  // User2 sudah punya 1 akun dari test isolasi; tambah 99 lagi sampai 100.
  for (let i = 0; i < 99; i++) {
    const r = await call('add_account', tokenUser2, { providerId: 'muse', alias: `Cap ${i}` })
    assert.equal(r.status, 200)
  }
  const snap = await call('get_manager_state', tokenUser2)
  assert.equal(snap.body.accounts.length, 100)
  const over = await call('add_account', tokenUser2, { providerId: 'muse', alias: 'Ke-101' })
  assert.equal(over.status, 429)
  assert.equal(over.body.code, 'ACCOUNT_LIMIT')
})

test('P1-2 MAAM_ENCRYPTION_KEY tidak valid: fail-closed dengan pesan jelas', () => {
  const saved = process.env.MAAM_ENCRYPTION_KEY
  try {
    process.env.MAAM_ENCRYPTION_KEY = 'lemah'
    assert.throws(() => encryptMaamSecret('x'), /64 karakter hex/)
    process.env.MAAM_ENCRYPTION_KEY = 'zz'.repeat(32)
    assert.throws(() => encryptMaamSecret('x'), /64 karakter hex/)
    process.env.MAAM_ENCRYPTION_KEY = 'abcd'
    assert.throws(() => encryptMaamSecret('x'), /64 karakter hex/)
    delete process.env.MAAM_ENCRYPTION_KEY
    assert.throws(() => encryptMaamSecret('x'), /belum dikonfigurasi/)
    // Kunci hex 64 karakter yang valid tetap bisa dipakai.
    process.env.MAAM_ENCRYPTION_KEY = saved
    assert.equal(decryptMaamSecret(encryptMaamSecret('ok')), 'ok')
  } finally {
    process.env.MAAM_ENCRYPTION_KEY = saved
  }
})

test('maamCrypto: roundtrip + tamper gagal + masking', () => {
  const sealed = encryptMaamSecret('http://a:b@host:1')
  assert.ok(isEncryptedMaamSecret(sealed))
  assert.equal(decryptMaamSecret(sealed), 'http://a:b@host:1')
  // Balik satu karakter di tengah ciphertext: tag GCM harus gagal.
  const parts = sealed.split(':')
  const tamperedCipher = parts[3].slice(0, 10) + (parts[3][10] === 'A' ? 'B' : 'A') + parts[3].slice(11)
  assert.throws(() => decryptMaamSecret(`v1:${parts[1]}:${parts[2]}:${tamperedCipher}`))
  assert.equal(maskProxyUrl('http://user:pass@host:8080'), 'http://***@host:8080/')
  assert.equal(maskProxyUrl('http://host:8080'), 'http://host:8080/')
  assert.equal(maskProxyUrl(null), null)
})

test('dispatchMaamCommand bisa dipakai langsung (tanpa HTTP)', () => {
  const { status, body } = dispatchMaamCommand(1, 'get_manager_state', {})
  assert.equal(status, 200)
  assert.ok(Array.isArray((body as any).accounts))
})
