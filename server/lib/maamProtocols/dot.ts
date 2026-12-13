import { createHash, randomBytes } from 'node:crypto'
import db from '../../db.js'
import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { maamSafeFetch, providerBase } from './http.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { emailFromCredential } from '../maamEmail.js'

const BASE = () => providerBase('dot', 'https://auth.openai.com')

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function dotPkce(): { verifier: string; challenge: string; state: string } {
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(24))
  return { verifier, challenge, state }
}

export function verifyDotState(state: string): boolean {
  const row = db.prepare('SELECT expires_at FROM maam_oauth_states WHERE state = ?')
    .get(state) as { expires_at: number } | undefined
  return !!row && row.expires_at > Date.now()
}

export async function exchangeDotCode(
  code: string,
  verifier: string,
  dispatcher?: unknown,
): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await maamSafeFetch(`${BASE()}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, grant_type: 'authorization_code' }),
  }, 'dot', { dispatcher })
  const data = await res.json().catch(() => ({})) as any
  if (!data?.access_token) throw new Error('Token exchange gagal')
  return { accessToken: String(data.access_token), refreshToken: String(data.refresh_token || '') }
}

function oauth(creds: MaamCredential) {
  return creds.oauth ? { Authorization: `Bearer ${creds.oauth.accessToken}` } : {}
}

export const dotProtocol: MaamProtocol = {
  async status(_account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    if (!creds.oauth?.accessToken) return { auth: 'logged_out' }
    return {
      auth: 'authenticated',
      quota: creds.oauth.expiresAt ? { expiresAt: creds.oauth.expiresAt } : null,
      // Email biasanya ada di claim access token OAuth.
      email: emailFromCredential(creds),
    }
  },

  async *send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'status', text: 'Mengirim ke Codex…', at: Date.now() }
    try {
      const dispatcher = await dispatcherForAccount(account)
      const res = await maamSafeFetch('https://codex-cloud-backend.chatgpt.com/grpc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codex-Method': '/oaiproto.codex_app_server_backend.ThreadService/SendMessage',
          ...oauth(creds),
        },
        body: JSON.stringify({ prompt: input.prompt }),
      }, 'dot', { dispatcher })
      const data = await res.json().catch(() => ({})) as any
      const text = String(data?.reply || data?.text || '')
      if (text) yield { type: 'text', text, at: Date.now() }
      yield { type: 'done', at: Date.now() }
    } catch (e) {
      yield { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Gagal generate Dot', at: Date.now() }
      yield { type: 'done', at: Date.now() }
    }
  },

  async resolveApproval() {},
  async logout() {},
}
