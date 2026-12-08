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
