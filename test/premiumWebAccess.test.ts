// ─── Akses Premium Credit jalur web + pin akun nuallakoko ───────────────
// Kejadian live 20 Des 2026: submit Kling ditolak "Premium Credit is not
// active or has expired" padahal akun nuallakoko saldonya 11,2 aktif —
// relay memilih akun pool lain. Yang dikunci di sini: parsing respons
// /api/premium/access, resolusi pin (setting admin > env > label
// nuallakoko), dan pemilihan akun tanpa fallback ke saldo akun lain.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cekAksesPremiumAkun,
  lupakanCacheAksesPremium,
  parsePremiumAccess,
  pilihKandidatPremium,
  premiumAccessAccountViews,
  resolvePremiumPin,
  type PremiumAccessStatus,
  type PremiumAccountCandidate,
} from '../server/lib/nexabotPremiumWebAccess.ts'

const NOW = Date.parse('2026-12-20T04:30:00Z')
const BESOK = NOW + 24 * 3600_000

test('parse access: bentuk premium_credit bersaldo cukup = aktif', () => {
  const a = parsePremiumAccess(
    { ok: true, access: { premium_credit: { balance: 11.2, active: true, until: BESOK } }, active: 0 },
    { now: NOW },
  )
  assert.equal(a.state, 'aktif')
  assert.equal(a.balance, 11.2)
  assert.equal(a.until, BESOK)

  const b = parsePremiumAccess(
    { ok: true, premium_credit: { balance: 2, until: Math.floor(BESOK / 1000) } },
    { now: NOW },
  )
  assert.equal(b.state, 'aktif')
  assert.equal(b.until, BESOK)
})

test('parse access: saldo kurang / masa aktif lewat / active false = tidak aktif', () => {
  assert.equal(
    parsePremiumAccess({ ok: true, access: { balance: 1.2, until: BESOK } }, { now: NOW }).state,
    'tidak-aktif',
  )
  assert.equal(
    parsePremiumAccess({ ok: true, access: { balance: 11.2, until: NOW - 1000 } }, { now: NOW }).state,
    'tidak-aktif',
  )
  assert.equal(
    parsePremiumAccess({ ok: true, access: { balance: 11.2, active: false } }, { now: NOW }).state,
    'tidak-aktif',
  )
  assert.equal(parsePremiumAccess({ ok: false, error: 'expired' }, { now: NOW }).state, 'tidak-aktif')
  assert.equal(parsePremiumAccess({ ok: true, access: false, active: 0 }, { now: NOW }).state, 'tidak-aktif')
})

test('parse access: varian field + active angka + bentuk tak dikenal', () => {
  assert.equal(
    parsePremiumAccess({ ok: true, access: { premium_balance: '3.5', expires_at: new Date(BESOK).toISOString() } }, { now: NOW }).state,
    'aktif',
  )
  assert.equal(parsePremiumAccess({ ok: true, access: true }, { now: NOW }).state, 'aktif')
  assert.equal(
    parsePremiumAccess({ ok: true, access: { plan: 'premium' }, active: 1 }, { now: NOW }).state,
    'aktif',
  )
  // active angka sendirian (hitugan job) tanpa access tidak boleh dianggap saldo.
  assert.equal(parsePremiumAccess({ ok: true, active: 2 }, { now: NOW }).state, 'tidak-dikenali')
  const asing = parsePremiumAccess({ ok: true, access: { sesuatu: 1 } }, { now: NOW })
  assert.equal(asing.state, 'tidak-dikenali')
  assert.match(asing.ringkas, /tidak dikenali/)
})

const POOL = [
  { id: 'utama', label: 'Akun utama', cookie: 'a=1' },
  { id: 'acc_2', label: 'Nuallakoko cadangan', cookie: 'b=2' },
  { id: 'acc_3', label: 'Akun 3', cookie: null },
]

test('pin default mencari label nuallakoko (case-insensitive substring)', () => {
  const hasil = resolvePremiumPin(POOL, {})
  assert.equal(hasil.akun?.id, 'acc_2')
  assert.equal(hasil.source, 'label-default')
  assert.equal(hasil.tidakKetemu, false)
})

test('pin setting admin menang atas label default, env menang atas setting', () => {
  assert.equal(resolvePremiumPin(POOL, { setting: 'utama' }).akun?.id, 'utama')
  assert.equal(resolvePremiumPin(POOL, { setting: 'Akun 3' }).akun?.id, 'acc_3')
  const env = resolvePremiumPin(POOL, { setting: 'utama', env: 'acc_2' })
  assert.equal(env.akun?.id, 'acc_2')
  assert.equal(env.source, 'env')
})

test('pin akun tidak ada = tidakKetemu; off = tanpa pin', () => {
  const hilang = resolvePremiumPin(POOL, { setting: 'akun-hantu' })
  assert.equal(hilang.akun, null)
  assert.equal(hilang.tidakKetemu, true)
  const tanpaLabel = resolvePremiumPin([{ id: 'utama', label: 'Akun utama', cookie: 'a=1' }], {})
  assert.equal(tanpaLabel.tidakKetemu, true)
  assert.equal(tanpaLabel.diminta, 'nuallakoko')
  assert.equal(resolvePremiumPin(POOL, { setting: 'off' }).source, 'tanpa-pin')
})

function kandidat(
  id: string,
  label: string,
  state: PremiumAccessStatus['state'],
  laneBebas = true,
  cookieDitolak = false,
): PremiumAccountCandidate<(typeof POOL)[number]> {
  return {
    akun: { id, label, cookie: 'x=1' },
    akses: { state, ringkas: state },
    laneBebas,
    cookieDitolak,
  }
}

test('pemilihan: akun aktif dipilih, yang tidak aktif dilewati + dicatat', () => {
  const hasil = pilihKandidatPremium([
    kandidat('utama', 'Akun utama', 'tidak-aktif'),
    kandidat('acc_2', 'Nuallakoko', 'aktif'),
  ])
  assert.equal(hasil.kandidat?.akun.id, 'acc_2')
  assert.equal(hasil.mode, 'aktif')
  assert.ok(hasil.dilewati.some((d) => d.label === 'Akun utama'))
})

test('pemilihan: aktif tapi lane sibuk tetap dipilih (antre, bukan pindah saldo)', () => {
  const hasil = pilihKandidatPremium([
    kandidat('acc_2', 'Nuallakoko', 'aktif', false),
    kandidat('acc_3', 'Akun 3', 'tidak-dikenali', true),
  ])
  assert.equal(hasil.kandidat?.akun.id, 'acc_2')
  assert.equal(hasil.mode, 'aktif')
})

test('pemilihan: semua tidak aktif/ditolak = tidak-ada; cookie ditolak tidak dipilih', () => {
  const hasil = pilihKandidatPremium([
    kandidat('utama', 'Akun utama', 'tidak-aktif'),
    kandidat('acc_2', 'Nuallakoko', 'ditolak'),
    kandidat('acc_3', 'Akun 3', 'aktif', true, true),
  ])
  assert.equal(hasil.kandidat, null)
  assert.equal(hasil.mode, 'tidak-ada')
})

test('pemilihan: bentuk tak dikenal / gagal jaringan = fallback berlabel jelas', () => {
  assert.equal(
    pilihKandidatPremium([kandidat('utama', 'Akun utama', 'tidak-dikenali')]).mode,
    'fallback-bentuk-tidak-dikenali',
  )
  assert.equal(
    pilihKandidatPremium([
      kandidat('utama', 'Akun utama', 'tidak-aktif'),
      kandidat('acc_2', 'Nuallakoko', 'gagal-jaringan'),
    ]).kandidat?.akun.id,
    'acc_2',
  )
})

test('cek akses: fetch mock + cache singkat per akun', async () => {
  lupakanCacheAksesPremium()
  let panggilan = 0
  const fetchFn = (async (url: any, init: any) => {
    panggilan++
    assert.match(String(url), /\/api\/premium\/access$/)
    assert.equal(init.headers.Cookie, 'sesi=rahasia')
    return new Response(
      JSON.stringify({ ok: true, access: { premium_credit: { balance: 11.2, until: BESOK } }, active: 0 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
  const akun = { id: 'acc_2', label: 'Nuallakoko', cookie: 'sesi=rahasia' }
  const opts = { base: 'https://nexabot.id', headers: { Cookie: 'sesi=rahasia' }, fetchFn, now: NOW }
  const pertama = await cekAksesPremiumAkun(akun, opts)
  const kedua = await cekAksesPremiumAkun(akun, { ...opts, now: NOW + 10_000 })
  assert.equal(pertama.state, 'aktif')
  assert.equal(kedua.state, 'aktif')
  assert.equal(panggilan, 1, 'panggilan kedua harus dari cache')
  const segar = await cekAksesPremiumAkun(akun, { ...opts, now: NOW + 10_000, segar: true })
  assert.equal(segar.state, 'aktif')
  assert.equal(panggilan, 2)
  lupakanCacheAksesPremium()
})

test('cek akses: 401 = ditolak, fetch melempar = gagal-jaringan', async () => {
  lupakanCacheAksesPremium()
  const akun = { id: 'acc_x', label: 'X', cookie: 'sesi=mati' }
  const ditolak = await cekAksesPremiumAkun(akun, {
    base: 'https://nexabot.id',
    headers: {},
    now: NOW,
    fetchFn: (async () => new Response('{}', { status: 401 })) as typeof fetch,
  })
  assert.equal(ditolak.state, 'ditolak')
  const gagal = await cekAksesPremiumAkun(
    { ...akun, id: 'acc_y' },
    {
      base: 'https://nexabot.id',
      headers: {},
      now: NOW,
      fetchFn: (async () => { throw new Error('fetch failed') }) as typeof fetch,
    },
  )
  assert.equal(gagal.state, 'gagal-jaringan')
  lupakanCacheAksesPremium()
})

test('status per akun admin: paralel, gagal satu akun tidak menggagalkan lain, tanpa cookie di hasil', async () => {
  lupakanCacheAksesPremium()
  const daftar = [
    { id: 'legacy', label: 'Akun utama', cookie: 'sesi=nuallakoko', legacy: true },
    { id: 'acc_2', label: 'NexaBot Unlimited #2', cookie: 'sesi=dua' },
    { id: 'acc_3', label: 'NexaBot Unlimited #3', cookie: 'sesi=tiga' },
    { id: 'acc_4', label: 'Tanpa cookie', cookie: null },
  ]
  const fetchFn = (async (_url: any, init: any) => {
    const cookie = String(init?.headers?.Cookie || '')
    if (cookie.includes('nuallakoko')) {
      return Response.json({
        ok: true,
        access: { premium_credit: { balance: 11.2, active: true, until: BESOK } },
        active: 0,
      })
    }
    if (cookie.includes('dua')) return new Response('{}', { status: 401 })
    throw new Error('fetch failed')
  }) as typeof fetch
  const views = await premiumAccessAccountViews(daftar, {
    base: 'https://nexabot.id',
    pinnedId: 'legacy',
    segar: true,
    fetchFn,
    now: NOW,
  })
  assert.equal(views.length, 3, 'akun tanpa cookie dilewati')
  assert.deepEqual(
    views.map((v) => [v.label, v.state, v.balance, v.pinned]),
    [
      ['Akun utama', 'aktif', 11.2, true],
      ['NexaBot Unlimited #2', 'ditolak', null, false],
      ['NexaBot Unlimited #3', 'gagal-jaringan', null, false],
    ],
  )
  assert.equal(views[0].until, BESOK)
  assert.equal(views[0].legacy, true)
  assert.ok(!JSON.stringify(views).includes('sesi='), 'nilai cookie tidak boleh keluar')
  lupakanCacheAksesPremium()
})

test('parse akses bentuk LIVE upstream: premiumBalance/premiumUntil/premiumActive camelCase', () => {
  // Respons live 20 Des 2026 dari /api/premium/access (akun utama):
  const live = {
    ok: true,
    access: {
      allowed: true, premiumActive: true, premiumBalance: 8.45, premiumUntil: 1797930428184,
      minCost: 0.5,
      models: [{ id: 'seedance25flash', label: 'Seedance 2.5 Flash · 30s 480p', minCost: 1.5, fixedCost: 1.5 }],
    },
    active: 0, unlimitedParallel: true,
  }
  const aktif = parsePremiumAccess(live, { now: 1797740000000 })
  assert.equal(aktif.state, 'aktif')
  assert.equal(aktif.balance, 8.45)
  assert.equal(aktif.until, 1797930428184)

  const mati = parsePremiumAccess(
    { ok: true, access: { allowed: false, premiumActive: false, premiumBalance: 0, premiumUntil: null, minCost: 0.5 }, active: 0 },
    { now: 1797740000000 },
  )
  assert.equal(mati.state, 'tidak-aktif')
  assert.equal(mati.balance, 0)
})

test('status per akun admin: bentuk tak dikenal tampil apa adanya, saldo tidak dikarang', async () => {
  lupakanCacheAksesPremium()
  const views = await premiumAccessAccountViews(
    [{ id: 'acc_z', label: 'Z', cookie: 'sesi=z' }],
    {
      base: 'https://nexabot.id',
      segar: true,
      now: NOW,
      fetchFn: (async () => Response.json({ ok: true, access: { foo: 1 }, active: 0 })) as typeof fetch,
    },
  )
  assert.equal(views[0].state, 'tidak-dikenali')
  assert.equal(views[0].balance, null)
  assert.match(views[0].ringkas, /tidak dikenali/)
  lupakanCacheAksesPremium()
})
