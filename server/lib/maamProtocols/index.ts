import type { MaamAccount, MaamCredential, MaamEvent, MaamProvider, MaamStatus } from '../maamTypes.js'
import { maamSafeFetch } from './http.js'

export type MaamSendInput = {
  prompt: string
  threadId?: string
  attachments?: { url: string; name: string; id?: number; mime?: string }[]
  approval?: { id: string; decision: 'approve' | 'reject' }
}

export interface MaamProtocol {
  status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus>
  send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent>
  resolveApproval(account: MaamAccount, creds: MaamCredential, approvalId: string, decision: 'approve' | 'reject'): Promise<void>
  logout(account: MaamAccount, creds: MaamCredential): Promise<void>
}

export { maamSafeFetch, MAAM_HOSTS } from './http.js'

const stub: MaamProtocol = {
  async status() {
    return { auth: 'unknown', note: 'Protocol adapter belum terpasang' }
  },
  async *send() {
    yield { type: 'error', text: 'Protocol adapter belum terpasang', at: Date.now() }
    yield { type: 'done', at: Date.now() }
  },
  async resolveApproval() {},
  async logout() {},
}

import { harkProtocol } from './hark.js'
import { cueProtocol } from './cue.js'
import { xiaodouProtocol } from './xiaodou.js'
import { dotProtocol } from './dot.js'
import { museProtocol } from './muse.js'

/** Registry akan mengganti stub dengan adapter nyata satu per satu (Task 2-6). */
export function protocolFor(provider: MaamProvider): MaamProtocol {
  if (provider === 'hark') return harkProtocol
  if (provider === 'cue') return cueProtocol
  if (provider === 'xiaodou') return xiaodouProtocol
  if (provider === 'dot') return dotProtocol
  if (provider === 'muse') return museProtocol
  return stub
}
