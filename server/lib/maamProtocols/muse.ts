import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { maamSafeFetch, providerBase } from './http.js'
import { dispatcherForAccount } from '../maamProxy.js'

const BASE = () => providerBase('muse', 'https://muse.ai')

async function get(path: string, creds: MaamCredential, dispatcher?: unknown): Promise<Response> {
  return maamSafeFetch(`${BASE()}${path}`, {
    headers: { Cookie: creds.cookies || '' },
  }, 'muse', { dispatcher })
}

export const museProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    try {
      const dispatcher = await dispatcherForAccount(account)
      const auth = await get('/api/auth/check', creds, dispatcher)
      if (!auth.ok) {
        if (auth.status >= 500) return { auth: 'unknown', note: 'Muse gateway tidak tersedia' }
        return { auth: 'logged_out' }
      }
      // Gateway Noise/Protobuf hanya dipakai bila kredensial hatch tersedia.
      // Di web, kanal itu belum tersedia — jangan mengaku sukses.
      const gateway = await get('/api/hatch/token', creds, dispatcher)
      if (!gateway.ok) {
        return { auth: 'unknown', note: 'Muse Noise gateway tidak tersedia di adapter web' }
      }
      return {
        auth: 'authenticated',
        quota: await gateway.json().catch(() => null),
        note: 'Mode status-only: kanal Noise/Protobuf untuk chat belum tersedia di adapter web',
      }
    } catch (e) {
      return { auth: 'unknown', note: `Muse Noise gateway tidak tersedia: ${e instanceof Error ? e.message.slice(0, 100) : 'error'}` }
    }
  },

  async *send(_account: MaamAccount, _creds: MaamCredential, _input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'error', text: 'Muse Noise gateway tidak tersedia di adapter web', at: Date.now() }
    yield { type: 'done', at: Date.now() }
  },

  async resolveApproval() {},
  async logout() {},
}
