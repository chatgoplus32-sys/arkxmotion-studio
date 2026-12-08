import { assertSafeSourceUrl } from '../uploadGuards.js'
import type { MaamProvider } from '../maamTypes.js'

export const MAAM_HOSTS: Record<MaamProvider, string[]> = {
  muse: ['muse.ai', 'meta.ai', 'hatch.metaaivm.com'],
  hark: ['app.hark.com'],
  cue: ['cue.im', 'api.manus.im'],
  dot: ['auth.openai.com', 'chatgpt.com', 'codex-cloud-backend.chatgpt.com'],
  xiaodou: ['api-normal.doubao.com', 'www.doubao.com', 'accounts.doubao.com'],
}

function hostAllowed(host: string, provider: MaamProvider): boolean {
  return MAAM_HOSTS[provider].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

export async function maamSafeFetch(url: string, init: RequestInit, provider: MaamProvider): Promise<Response> {
  const safe = await assertSafeSourceUrl(url)
  if (!hostAllowed(safe.hostname, provider)) {
    throw new Error(`host ${safe.hostname} tidak diizinkan untuk provider ${provider}`)
  }
  if (safe.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(safe.hostname)) {
    throw new Error('Hanya HTTPS yang diizinkan untuk provider ini')
  }
  return fetch(safe.toString(), init)
}
