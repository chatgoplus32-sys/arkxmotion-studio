// ─── Mode "cookie saja" untuk pool akun ARKX Nxbot milik server ─────────────
// Masalah lapangan: begitu sesi cookie sebuah akun sibuk/kedaluwarsa, generate
// Affiliate Automation diam-diam pindah ke API key (bayar per video) padahal
// akun Unlimited lain masih menganggur. Yang dikunci di sini:
//  1. mode cookie saja → kandidat submit HANYA cookie, tidak ada API key;
//  2. tiga akun cookie dipakai bergiliran (round-robin);
//  3. akun yang sesinya ditolak dilewati + admin diberi notifikasi sekali;
//  4. lane dikunci per akun (cookie & API key satu akun = satu lane);
//  5. mode 'off' mempertahankan perilaku lama (cookie dulu, API key cadangan).
import { bersihkanTempDb } from './helpers/tempDb.js'
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import db from '../server/db.js'
import { urutanKandidatSubmit } from '../server/lib/arkxNexabot.js'
import {
  COOKIE_ONLY_SETTING,
  akunSesiDitolak,
  cookieOnlyActive,
  cookieOnlySetting,
  lepasTandaSesi,
  resetCookiePoolState,
  setCookieOnlySetting,
  tandaiSesiDitolak,
} from '../server/lib/nexabotCookiePool.js'
import { nexabotSubmitLaneKey } from '../shared/nexabotProxy.js'

delete process.env.NEXABOT_MASTER_KEY_MODE
delete process.env.NEXABOT_MASTER_API_KEY
delete process.env.NEXABOT_COOKIE_ONLY

const COOKIE_A = 'session=uji-akun-a; x=1'
const COOKIE_B = 'session=uji-akun-b; x=1'
const COOKIE_C = 'session=uji-akun-c; x=1'

function tulisSetelan(key: string, value: string) {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(key, value)
}

function aturAkun(list: Array<{ id: string; label: string; cookie?: string; api_key?: string }>) {
  tulisSetelan('nexabot_master_accounts', JSON.stringify(list))
}

function hapusSetelan(...keys: string[]) {
  for (const key of keys) db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
}

/** Tiga akun Unlimited, masing-masing juga punya API key berbayar. */
function tigaAkunCampuran() {
  aturAkun([
    { id: 'akun-a', label: 'Akun A', cookie: COOKIE_A, api_key: 'kunci-uji-a-123456' },
    { id: 'akun-b', label: 'Akun B', cookie: COOKIE_B, api_key: 'kunci-uji-b-123456' },
    { id: 'akun-c', label: 'Akun C', cookie: COOKIE_C, api_key: 'kunci-uji-c-123456' },
  ])
}

beforeEach(() => {
  resetCookiePoolState()
  hapusSetelan(
    COOKIE_ONLY_SETTING,
    'nexabot_master_accounts',
    'nexabot_master_api_key',
    'nexabot_master_cookie',
  )
})

after(() => {
  db.close()
  bersihkanTempDb()
})

test("default 'auto': aktif begitu ada akun bercookie, mati untuk pool API key saja", () => {
  aturAkun([{ id: 'akun-k', label: 'Kunci saja', api_key: 'kunci-uji-k-123456' }])
  assert.equal(cookieOnlySetting(), 'auto')
  assert.equal(cookieOnlyActive(), false, 'pool tanpa cookie ikut dipaksa cookie saja')
  assert.deepEqual(
    urutanKandidatSubmit('job').map((k) => k.kind),
    ['api-key'],
    'instalasi API key saja berhenti bisa generate',
  )

  tigaAkunCampuran()
  assert.equal(cookieOnlyActive(), true)
})

test('mode cookie saja: kandidat submit hanya cookie, tidak pernah API key', () => {
  tigaAkunCampuran()
  setCookieOnlySetting('on')
  const urut = urutanKandidatSubmit('job')
  assert.equal(urut.length, 3)
  assert.ok(urut.every((k) => k.kind === 'cookie'), 'API key berbayar masuk daftar kandidat')
  assert.deepEqual(urut.map((k) => k.accountId).sort(), ['akun-a', 'akun-b', 'akun-c'])
})

test("mode 'on' tanpa cookie sama sekali: tidak ada kandidat (ditolak, bukan API key)", () => {
  aturAkun([{ id: 'akun-k', label: 'Kunci saja', api_key: 'kunci-uji-k-123456' }])
  setCookieOnlySetting('on')
  assert.equal(urutanKandidatSubmit('job').length, 0)
})

test('tiga akun cookie dipakai bergiliran', () => {
  tigaAkunCampuran()
  setCookieOnlySetting('on')
  const pertama = [0, 1, 2, 3].map(() => urutanKandidatSubmit('job', { bergilir: true })[0].accountId)
  assert.deepEqual(pertama, ['akun-a', 'akun-b', 'akun-c', 'akun-a'])
})

test('akun yang sesinya ditolak dilewati, admin diberi notifikasi sekali', () => {
  tigaAkunCampuran()
  setCookieOnlySetting('on')
  const sebelum = (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE target = 'admins'`).get() as { n: number }).n

  tandaiSesiDitolak('akun-b', COOKIE_B)
  tandaiSesiDitolak('akun-b', COOKIE_B) // request kedua tidak boleh spam admin

  const urut = urutanKandidatSubmit('job').map((k) => k.accountId)
  assert.deepEqual(urut, ['akun-a', 'akun-c'], 'akun dengan sesi kedaluwarsa masih dipakai')
  assert.deepEqual(akunSesiDitolak(), ['Akun B'])

  const notif = db
    .prepare(`SELECT title, message FROM notifications WHERE target = 'admins' ORDER BY id DESC`)
    .all() as Array<{ title: string; message: string }>
  assert.equal(notif.length - sebelum, 1, 'notifikasi admin tidak tepat satu kali')
  assert.match(notif[0].message, /Akun B/)
  assert.match(notif[0].message, /cookie baru/i)
  assert.ok(!notif[0].message.includes(COOKIE_B), 'nilai cookie bocor ke notifikasi')

  // Admin menempel cookie baru → sidik jari berubah → akun langsung dipakai lagi.
  aturAkun([
    { id: 'akun-a', label: 'Akun A', cookie: COOKIE_A },
    { id: 'akun-b', label: 'Akun B', cookie: 'session=uji-akun-b-baru; x=2' },
    { id: 'akun-c', label: 'Akun C', cookie: COOKIE_C },
  ])
  assert.deepEqual(urutanKandidatSubmit('job').map((k) => k.accountId), ['akun-a', 'akun-b', 'akun-c'])
})

test('semua sesi ditolak: tidak ada kandidat dan tidak jatuh ke API key', () => {
  tigaAkunCampuran()
  tandaiSesiDitolak('akun-a', COOKIE_A)
  tandaiSesiDitolak('akun-b', COOKIE_B)
  tandaiSesiDitolak('akun-c', COOKIE_C)
  assert.equal(cookieOnlyActive(), true)
  assert.equal(urutanKandidatSubmit('job').length, 0)

  lepasTandaSesi('akun-c')
  assert.deepEqual(urutanKandidatSubmit('job').map((k) => k.accountId), ['akun-c'])
})

test('lane dikunci per akun: cookie dan API key satu akun berbagi satu lane', () => {
  const lewatCookie = nexabotSubmitLaneKey({ kind: 'cookie', source: 'master', secret: COOKIE_A, accountId: 'akun-a' })
  const lewatKunci = nexabotSubmitLaneKey({ kind: 'api-key', source: 'master', secret: 'kunci-uji-a', accountId: 'akun-a' })
  assert.equal(lewatCookie, 'lane:acct:akun-a')
  assert.equal(lewatKunci, lewatCookie)
  assert.notEqual(
    nexabotSubmitLaneKey({ kind: 'cookie', source: 'master', secret: COOKIE_B, accountId: 'akun-b' }),
    lewatCookie,
  )
  // Kredensial pribadi member tetap per kredensial dan tidak pernah memakai id akun.
  assert.equal(
    nexabotSubmitLaneKey({ kind: 'cookie', source: 'own-cookie', secret: COOKIE_A, accountId: 'akun-a' }),
    `lane:cookie:${COOKIE_A}`,
  )

  tigaAkunCampuran()
  setCookieOnlySetting('on')
  assert.deepEqual(
    urutanKandidatSubmit('job').map((k) => k.laneKey),
    ['lane:acct:akun-a', 'lane:acct:akun-b', 'lane:acct:akun-c'],
  )
})

test("mode 'off': perilaku lama — cookie dulu, API key sebagai cadangan", () => {
  tigaAkunCampuran()
  setCookieOnlySetting('off')
  assert.equal(cookieOnlyActive(), false)
  const urut = urutanKandidatSubmit('job')
  assert.equal(urut.length, 6)
  assert.equal(urut[0].kind, 'cookie')
  assert.ok(urut.some((k) => k.kind === 'api-key'))
})

test('image_sync tetap boleh memakai API key walau mode cookie saja aktif', () => {
  tigaAkunCampuran()
  setCookieOnlySetting('on')
  assert.equal(urutanKandidatSubmit('image_sync')[0].kind, 'api-key')
})

test('setelan tak dikenal ditolak', () => {
  assert.throws(() => setCookieOnlySetting('mungkin'), /auto|on|off/)
})
