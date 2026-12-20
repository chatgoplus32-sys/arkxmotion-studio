import test from 'node:test'
import assert from 'node:assert/strict'
import { filterMaamAccounts, maamStatusLabel, summarizeMaamAccounts } from '../src/lib/maamSummary.ts'
import type { MaamStateAccount } from '../src/lib/maam.ts'

const acc = (over: Partial<MaamStateAccount>): MaamStateAccount => ({
  id: 1, user_id: 1, provider: 'muse', alias: 'Akun', email: null, uuid: '',
  status_auth: 'unknown', timezone: null, cookie_expiry: null, proxy_url: null,
  proxy_pool_id: null, vpn_profile_id: null, auto_approve: 0, daily_limit: 0,
  quota_pause_percent: 0, lightweight_chat: 0, active_agent: null, role: '',
  instructions: '', created_at: '', updated_at: '', quota: null, has_secret: false,
  ...over,
})

test('label status akun berbahasa Indonesia, nilai mentah tidak bocor', () => {
  assert.equal(maamStatusLabel('authenticated'), 'Terhubung')
  assert.equal(maamStatusLabel('logged_out'), 'Sesi berakhir')
  assert.equal(maamStatusLabel(''), 'Belum diuji')
  assert.equal(maamStatusLabel(undefined), 'Belum diuji')
  assert.equal(maamStatusLabel('aneh'), 'Belum diuji')
})

test('ringkasan akun: terhubung vs belum kredensial vs perlu perhatian', () => {
  const s = summarizeMaamAccounts([
    acc({ id: 1, has_secret: true, status_auth: 'authenticated' }),
    acc({ id: 2, has_secret: false }),
    acc({ id: 3, has_secret: true, status_auth: 'logged_out' }),
    acc({ id: 4, has_secret: true, status_auth: 'unknown' }),
  ])
  assert.deepEqual(s, { total: 4, connected: 1, needsCredential: 1, needsAttention: 2 })
})

test('pencarian akun cocok nama/email/provider/peran', () => {
  const list = [
    acc({ id: 1, alias: 'Rio', email: 'rio@mail.id', provider: 'muse', role: 'Penulis' }),
    acc({ id: 2, alias: 'Budi', provider: 'hark', role: 'QA' }),
  ]
  assert.equal(filterMaamAccounts(list, 'rio').length, 1)
  assert.equal(filterMaamAccounts(list, 'HARK').length, 1)
  assert.equal(filterMaamAccounts(list, 'qa').length, 1)
  assert.equal(filterMaamAccounts(list, '').length, 2)
  assert.equal(filterMaamAccounts(list, 'tidakada').length, 0)
})

test('password URL proxy disamarkan saat ditampilkan', async () => {
  const { maskProxyUrl } = await import('../src/lib/maamSummary.ts')
  assert.equal(maskProxyUrl('http://user:rahasia@1.2.3.4:8080'), 'http://user:••••@1.2.3.4:8080')
  assert.equal(maskProxyUrl('socks5://1.2.3.4:1080'), 'socks5://1.2.3.4:1080')
})
