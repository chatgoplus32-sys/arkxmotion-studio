import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { MaamAccount } from '../server/lib/maamTypes.js'

const fakeAccount: MaamAccount = {
  id: 1,
  user_id: 1,
  provider: 'hark',
  alias: 'A',
  uuid: 'uuid-hark',
  status_auth: 'unknown',
  quota_json: null,
  timezone: null,
  role: '',
  instructions: '',
  cookie_expiry: null,
  proxy_url: null,
  proxy_pool_id: null,
  lightweight_chat: 0,
  active_agent: null,
  created_at: '',
  updated_at: '',
}

let server: http.Server
let base = ''

before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/auth/get-session') return res.end(JSON.stringify({ ok: true }))
    if (req.url === '/billing/summary') return res.end(JSON.stringify({ daily: { used: 1, limit: 5 } }))
    if (req.url === '/messages/send') return res.end(JSON.stringify({ ok: true }))
    if (req.url === '/sync/poll') return res.end(JSON.stringify({ reply: 'halo dunia' }))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.MAAM_HARK_BASE = base
})

after(() => {
  server.close()
  delete process.env.MAAM_HARK_BASE
})

const { harkProtocol } = await import('../server/lib/maamProtocols/hark.js')

test('hark status parses quota and send polls reply', async () => {
  const st = await harkProtocol.status(fakeAccount, { cookies: 'sid=abc' })
  assert.equal(st.auth, 'authenticated')
  assert.deepEqual(st.quota, { daily: { used: 1, limit: 5 } })
  const events = []
  for await (const e of harkProtocol.send(fakeAccount, { cookies: 'sid=abc' }, { prompt: 'halo' })) events.push(e)
  assert.equal(events.at(-1)?.type, 'done')
  assert.ok(events.some((e) => e.type === 'text' && e.text?.includes('halo dunia')))
})
