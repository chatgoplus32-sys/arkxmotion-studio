import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { maamSafeFetch, providerBase } from './http.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { emailFromCredential, extractEmailFromUnknown } from '../maamEmail.js'

const BASE = () => providerBase('hark', 'https://app.hark.com')

function headers(creds: MaamCredential): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Cookie: creds.cookies || '',
  }
}

async function json(path: string, creds: MaamCredential, init?: RequestInit, dispatcher?: unknown): Promise<any> {
  const res = await maamSafeFetch(`${BASE()}${path}`, {
    ...init,
    headers: { ...headers(creds), ...(init?.headers || {}) },
  }, 'hark', { dispatcher })
  return res.json().catch(() => ({}))
}

export const harkProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    try {
      const dispatcher = await dispatcherForAccount(account)
      const session = await json('/auth/get-session', creds, undefined, dispatcher)
      if (!session?.ok) return { auth: 'logged_out' }
      const billing = await json('/billing/summary', creds, undefined, dispatcher)
      return { auth: 'authenticated', quota: billing, email: extractEmailFromUnknown(session) || emailFromCredential(creds) }
    } catch (e) {
      return { auth: 'unknown', note: e instanceof Error ? e.message.slice(0, 160) : 'Gagal memuat status Hark' }
    }
  },

  async *send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'status', text: 'Mengirim ke Hark…', at: Date.now() }
    try {
      const dispatcher = await dispatcherForAccount(account)
      await json('/messages/send', creds, { method: 'POST', body: JSON.stringify({ message: input.prompt }) }, dispatcher)
      for (let i = 0; i < 20; i++) {
        const poll = await json('/sync/poll', creds, undefined, dispatcher)
        if (poll?.reply) {
          yield { type: 'text', text: String(poll.reply), at: Date.now() }
          break
        }
        if (poll?.approvalId) {
          yield { type: 'approval', approvalId: String(poll.approvalId), at: Date.now() }
          return
        }
        await new Promise((r) => setTimeout(r, 300))
      }
      yield { type: 'done', at: Date.now() }
    } catch (e) {
      yield { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Gagal generate Hark', at: Date.now() }
      yield { type: 'done', at: Date.now() }
    }
  },

  async resolveApproval(account: MaamAccount, creds: MaamCredential, approvalId: string, decision: 'approve' | 'reject') {
    const dispatcher = await dispatcherForAccount(account)
    await json('/messages/tool-response', creds, {
      method: 'POST',
      body: JSON.stringify({ approvalId, decision }),
    }, dispatcher)
  },

  async logout() {},
}
