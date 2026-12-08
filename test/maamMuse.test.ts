import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { MaamAccount } from '../server/lib/maamTypes.js'

const fakeAccount: MaamAccount = {
  id: 1, user_id: 1, provider: 'muse', alias: 'M', uuid: 'muse-1', status_auth: 'unknown',
  quota_json: null, timezone: null, role: '', instructions: '', cookie_expiry: null, proxy_url: null, proxy_pool_id: null,
  lightweight_chat: 0, active_agent: null, created_at: '', updated_at: '',
}

let server: http.Server

before(async () => {
  server = http.createServer((_req, res) => {
    res.statusCode = 502
    res.setHeader('Content-Type', 'application/json')
    res.end('{}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  process.env.MAAM_MUSE_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  server.close()
  delete process.env.MAAM_MUSE_BASE
})

const { museProtocol } = await import('../server/lib/maamProtocols/muse.js')

test('muse gateway failure returns honest status', async () => {
  const st = await museProtocol.status(fakeAccount, { cookies: 'sid=x' })
  assert.equal(st.auth, 'unknown')
  assert.match(st.note || '', /tidak tersedia/i)
})
