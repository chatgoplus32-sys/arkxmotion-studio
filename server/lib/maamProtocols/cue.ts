import { randomUUID } from 'node:crypto'
import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { maamSafeFetch, providerBase } from './http.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { emailFromCredential, extractEmailFromUnknown } from '../maamEmail.js'

const BASE = () => providerBase('cue', 'https://api.manus.im')

function cueToken(creds: MaamCredential): string {
  if (creds.token) return creds.token
  const match = (creds.cookies || '').match(/(?:cue_session_id|session_id)=([^;]+)/)
  return match?.[1] || ''
}

export function cueRpcHeaders(creds: MaamCredential): Record<string, string> {
  const token = cueToken(creds)
  return {
    'Content-Type': 'application/json',
    'connect-protocol-version': '1',
    'x-product-name': 'manus-agents',
    'x-client-type': 'web',
    'x-client-id': randomUUID(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    Cookie: creds.cookies || '',
  }
}

export class CueStreamAccumulator {
  private parts: string[] = []

  pushFrame(frame: { type?: string; text?: string }): void {
    if (frame.text) this.parts.push(frame.text)
  }

  combinedText(): string {
    return this.parts.join('')
  }
}

async function rpc(
  service: string,
  method: string,
  body: unknown,
  creds: MaamCredential,
  dispatcher?: unknown,
): Promise<any> {
  const res = await maamSafeFetch(`${BASE()}/${service}/${method}`, {
    method: 'POST',
    headers: cueRpcHeaders(creds),
    body: JSON.stringify(body),
  }, 'cue', { dispatcher })
  return res.json().catch(() => ({}))
}

export async function listCueAgents(creds: MaamCredential): Promise<{ id: string; name: string }[]> {
  const data = await rpc('agents.v1.AgentsService', 'ListAgentsV2', {}, creds)
  const agents = data?.agents || data?.result?.agents || []
  return Array.isArray(agents)
    ? agents.map((a: any) => ({ id: String(a.id || a.agentId || ''), name: String(a.name || a.title || '') }))
    : []
}

export const cueProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    if (!cueToken(creds) && !creds.cookies) return { auth: 'logged_out' }
    try {
      const dispatcher = await dispatcherForAccount(account)
      const info = await rpc('user.v1.UserService', 'UserInfo', {}, creds, dispatcher)
      if (info?.error) return { auth: 'logged_out' }
      return { auth: 'authenticated', quota: info, email: extractEmailFromUnknown(info) || emailFromCredential(creds) }
    } catch (e) {
      return { auth: 'unknown', note: e instanceof Error ? e.message.slice(0, 160) : 'Gagal memuat status Cue' }
    }
  },

  async *send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'status', text: 'Mengirim ke Cue…', at: Date.now() }
    try {
      const dispatcher = await dispatcherForAccount(account)
      const data = await rpc('agents.v1.AgentsService', 'InitManusAgent', { prompt: input.prompt }, creds, dispatcher)
      const acc = new CueStreamAccumulator()
      acc.pushFrame({ text: data?.reply || data?.text || '' })
      const text = acc.combinedText()
      if (text) yield { type: 'text', text, at: Date.now() }
      yield { type: 'done', at: Date.now() }
    } catch (e) {
      yield { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Gagal generate Cue', at: Date.now() }
      yield { type: 'done', at: Date.now() }
    }
  },

  async resolveApproval() {},
  async logout() {},
}
