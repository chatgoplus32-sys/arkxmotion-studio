// Parser kuota Muse — fixture RSC diadaptasi dari test MAAM
// (aryarifki/MAAM, Apache-2.0, protocol_muse.rs:
// parse_muse_subscription_rsc_extracts_usage_and_topup).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractMuseSubActionIdFromScript,
  fetchMuseSubscription,
  parseMuseSubscriptionResponse,
} from '../server/lib/maamMuseQuota.ts'

const RSC_FIXTURE =
  '0:["$","$L1",null,{}]\n'
  + '1:{"subscription":{"subscriptionType":"PAID","tier":{"name":"Plus"},"usage":{"state":"ACTIVE","percentUsed":42.4,"quotaStatus":"NORMAL"},"topupBalance":30,"topupTotal":100}}\n'

test('RSC langganan: paket, persen, dan topup dikenali', () => {
  const detail = parseMuseSubscriptionResponse(RSC_FIXTURE)
  assert.ok(detail)
  assert.equal(detail.plan_label, 'Plus')
  assert.equal(detail.plan_value, 'Terpakai 42%')
  assert.equal(detail.plan_used_percent, 42)
  assert.equal(detail.extra_label, 'Kuota tambahan')
  assert.equal(detail.extra_value, 'Terpakai 70%')
  assert.equal(detail.extra_used_percent, 70)
  assert.equal(detail.topup_balance, 30)
  assert.equal(detail.topup_total, 100)
  assert.equal(detail.resets_at_ms, null)
})

test('mapper melokalkan label EN: Free plan -> Paket gratis, "85% used" -> "Terpakai 85%"', () => {
  const body = '0:{"subscription":{"subscriptionType":"FREE","usageRowLabel":"Free plan",'
    + '"usageRowValueLabel":"85% used","usage":{"state":"ACTIVE","percentUsed":85,"quotaStatus":"NORMAL","resetsAt":1797164686},'
    + '"topupRowLabel":"Additional tokens","topupRowValueLabel":"0% used (11B tokens left)",'
    + '"topupBalance":440000000,"topupTotal":440000000}}\n'
  const detail = parseMuseSubscriptionResponse(body)
  assert.ok(detail)
  assert.equal(detail.plan_label, 'Paket gratis')
  assert.equal(detail.plan_value, 'Terpakai 85%')
  assert.equal(detail.plan_used_percent, 85)
  assert.equal(detail.extra_value, '0% used (11B tokens left)')
  assert.equal(detail.resets_at_ms, 1797164686 * 1000)
})

test('resetsAt epoch (detik) disimpan sebagai ms untuk tanggal absolut', () => {
  const body = '0:{"subscription":{"subscriptionType":"FREE","usage":{"state":"ACTIVE","percentUsed":66,"resetsAt":1794345600}}}\n'
  const detail = parseMuseSubscriptionResponse(body)
  assert.ok(detail)
  assert.equal(detail.plan_label, 'Paket gratis')
  assert.equal(detail.plan_used_percent, 66)
  assert.equal(detail.resets_at_ms, 1794345600 * 1000)
})

test('baris bukan JSON / tanpa subscription mengembalikan null', () => {
  assert.equal(parseMuseSubscriptionResponse('bukan json sama sekali'), null)
  assert.equal(parseMuseSubscriptionResponse('0:{"hello":"world"}\n'), null)
  assert.equal(parseMuseSubscriptionResponse(''), null)
})

test('action id diekstrak dari potongan script Next.js', () => {
  const js = 'createServerReference)("40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63","x","fetchSubscriptionAction")'
  assert.equal(
    extractMuseSubActionIdFromScript(js),
    '40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63',
  )
  assert.equal(extractMuseSubActionIdFromScript('tidak ada apa-apa di sini'), null)
})

function stubFetch(responses: Array<{ status: number; body: string }>): (url: string, init: RequestInit) => Promise<Response> {
  let i = 0
  return async () => {
    const next = responses[Math.min(i, responses.length - 1)]
    i += 1
    return new Response(next.body, { status: next.status, headers: { 'Content-Type': 'application/json' } })
  }
}

test('fetchMuseSubscription: auth ok + RSC kuota -> authenticated + quota', async () => {
  const fetchFn = stubFetch([
    { status: 200, body: '{"ok":true}' },
    { status: 200, body: RSC_FIXTURE },
  ])
  const result = await fetchMuseSubscription('sessionid=abc; datr=xyz', { fetchFn })
  assert.equal(result.auth, 'authenticated')
  assert.equal(result.quota?.plan_label, 'Plus')
  assert.equal(result.quota?.plan_used_percent, 42)
})

test('fetchMuseSubscription: auth 401 -> logged_out tanpa kuota', async () => {
  const fetchFn = stubFetch([{ status: 401, body: '{"ok":false}' }])
  const result = await fetchMuseSubscription('sessionid=kedaluwarsa', { fetchFn })
  assert.equal(result.auth, 'logged_out')
  assert.equal(result.quota, null)
})

test('fetchMuseSubscription: cookie kosong -> logged_out', async () => {
  const result = await fetchMuseSubscription('   ')
  assert.equal(result.auth, 'logged_out')
  assert.equal(result.quota, null)
})

// Regresi build Muse terkini: ID bawaan basi (409) dan chunk subscription
// lazy-loaded — hanya dirujuk dari script pemuat Settings, di luar daftar
// script homepage. Discovery harus menemukannya dan meng-cache ID-nya.
const FRESH_ACTION_ID = '406cd44441aabbccddeeff0011223344'
function discoveryStub(state: { postIds: string[]; homeFetches: number }) {
  return async (url: string, init?: any) => {
    const u = String(url)
    if (u.endsWith('/api/auth/check')) return new Response('{"ok":true}', { status: 200 })
    if (u === 'https://muse.ai/') {
      if (init?.method === 'POST') {
        const id = (init.headers as Record<string, string>)['next-action']
        state.postIds.push(id)
        return id === FRESH_ACTION_ID
          ? new Response(RSC_FIXTURE, { status: 200 })
          : new Response('Server Action unavailable.', { status: 409 })
      }
      state.homeFetches++
      const scripts = Array.from({ length: 15 }, (_, i) =>
        `<script src="/_next/static/immutable/chunks/s${i}.js"></script>`).join('')
      return new Response(`<html>${scripts}</html>`, { status: 200 })
    }
    if (u.endsWith('/chunks/s0.js')) {
      return new Response('loadSettings().then(({preloadHatchSettingsData}) => load("chunks/lazysettings.js"))', { status: 200 })
    }
    if (u.endsWith('/chunks/lazysettings.js')) {
      return new Response(`createServerReference)("${FRESH_ACTION_ID}","x","fetchSubscriptionAction")`, { status: 200 })
    }
    return new Response('/* chunk biasa */', { status: 200 })
  }
}

test('discovery: ID bawaan 409 -> temukan ID segar di chunk lazy -> quota terbaca', async () => {
  const state = { postIds: [] as string[], homeFetches: 0 }
  const result = await fetchMuseSubscription('sessionid=abc; datr=xyz', { fetchFn: discoveryStub(state) })
  assert.equal(result.auth, 'authenticated')
  assert.equal(result.quota?.plan_used_percent, 42)
  assert.deepEqual(state.postIds, ['40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63', FRESH_ACTION_ID])
  assert.ok(state.homeFetches >= 1)
})

test('cache ID discovery: panggilan berikutnya langsung pakai ID segar tanpa discovery ulang', async () => {
  const state = { postIds: [] as string[], homeFetches: 0 }
  const result = await fetchMuseSubscription('sessionid=abc; datr=xyz', { fetchFn: discoveryStub(state) })
  assert.equal(result.auth, 'authenticated')
  assert.deepEqual(state.postIds, [FRESH_ACTION_ID])
  assert.equal(state.homeFetches, 0)
})
