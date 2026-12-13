import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { maamSafeFetch, providerBase } from './http.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { emailFromCredential, extractEmailFromUnknown } from '../maamEmail.js'

const BASE = () => providerBase('xiaodou', 'https://api-normal.doubao.com')
const APP_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent': 'com.larus.doubaom/16000040 (Android; AID=1068172)',
}

export function parseXiaodouQuota(raw: any): unknown {
  return raw?.data?.quota ?? raw?.quota ?? raw ?? null
}

export class XiaodouSseAccumulator {
  private parts: string[] = []
  pushEvent(event: { event?: string; data?: { text?: string; content?: string } }): void {
    const text = event.data?.text || event.data?.content
    if (text) this.parts.push(text)
  }
  combinedText(): string {
    return this.parts.join('')
  }
}

async function get(path: string, creds: MaamCredential, dispatcher?: unknown): Promise<any> {
  const res = await maamSafeFetch(`${BASE()}${path}`, {
    headers: { ...APP_HEADERS, Cookie: creds.cookies || '' },
  }, 'xiaodou', { dispatcher })
  return res.json().catch(() => ({}))
}

export async function startXiaodouQr(_userId: number, dispatcher?: unknown): Promise<{ qrUrl: string; pollToken: string }> {
  const res = await maamSafeFetch(`${BASE()}/passport/mobile/get_qrcode`, { headers: APP_HEADERS }, 'xiaodou', { dispatcher })
  const data = await res.json().catch(() => ({})) as any
  return {
    qrUrl: String(data?.data?.qrcode || data?.qrUrl || ''),
    pollToken: String(data?.data?.token || data?.token || ''),
  }
}

export async function pollXiaodouQr(pollToken: string, dispatcher?: unknown): Promise<{
  state: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'refused'
  cookies?: string
}> {
  const res = await maamSafeFetch(`${BASE()}/passport/mobile/check_qrconnect`, {
    method: 'POST',
    headers: APP_HEADERS,
    body: JSON.stringify({ token: pollToken }),
  }, 'xiaodou', { dispatcher })
  const data = await res.json().catch(() => ({})) as any
  const state = String(data?.data?.state || 'waiting') as 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'refused'
  return { state, cookies: data?.data?.cookies }
}

export const xiaodouProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    try {
      const dispatcher = await dispatcherForAccount(account)
      const info = await get('/alice/user/launch/core', creds, dispatcher)
      if (!info?.data) return { auth: 'logged_out' }
      const quota = await get('/alice/commerce/sale/subscription/quota/summary/', creds, dispatcher)
      return {
        auth: 'authenticated',
        quota: parseXiaodouQuota(quota),
        email: extractEmailFromUnknown(info) || emailFromCredential(creds),
      }
    } catch (e) {
      return { auth: 'unknown', note: e instanceof Error ? e.message.slice(0, 160) : 'Gagal memuat status Xiaodou' }
    }
  },

  async *send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'status', text: 'Mengirim ke Xiaodou…', at: Date.now() }
    try {
      const dispatcher = await dispatcherForAccount(account)
      const res = await maamSafeFetch(`${BASE()}/chat/completion`, {
        method: 'POST',
        headers: { ...APP_HEADERS, Cookie: creds.cookies || '', Accept: 'text/event-stream' },
        body: JSON.stringify({ messages: [{ role: 'user', content: input.prompt }] }),
      }, 'xiaodou', { dispatcher })
      const text = await res.text()
      const acc = new XiaodouSseAccumulator()
      for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue
        try { acc.pushEvent(JSON.parse(line.slice(5).trim())) } catch { /* abaikan frame rusak */ }
      }
      const answer = acc.combinedText()
      if (answer) yield { type: 'text', text: answer, at: Date.now() }
      yield { type: 'done', at: Date.now() }
    } catch (e) {
      yield { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Gagal generate Xiaodou', at: Date.now() }
      yield { type: 'done', at: Date.now() }
    }
  },

  async resolveApproval() {},
  async logout() {},
}
