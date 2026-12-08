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

const OVERRIDE_ENVS: Record<MaamProvider, string> = {
  muse: 'MAAM_MUSE_BASE',
  hark: 'MAAM_HARK_BASE',
  cue: 'MAAM_CUE_BASE',
  dot: 'MAAM_DOT_BASE',
  xiaodou: 'MAAM_XIAODOU_BASE',
}

export function providerBase(provider: MaamProvider, defaultBase: string): string {
  const override = process.env[OVERRIDE_ENVS[provider]]
  if (override && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(override).hostname)) return override
  return defaultBase
}

export async function maamSafeFetch(url: string, init: RequestInit, provider: MaamProvider): Promise<Response> {
  const parsed = new URL(url)
  const overridden = process.env[OVERRIDE_ENVS[provider]]
  const overrideOrigin = overridden ? new URL(overridden).origin : null
  const isLoopbackOverride = overrideOrigin && parsed.origin === overrideOrigin &&
    ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)

  let safe: URL
  if (isLoopbackOverride) {
    if (parsed.username || parsed.password) throw new Error('URL tidak boleh memuat kredensial')
    safe = parsed
  } else {
    safe = await assertSafeSourceUrl(url)
    if (!hostAllowed(safe.hostname, provider)) {
      throw new Error(`host ${safe.hostname} tidak diizinkan untuk provider ${provider}`)
    }
    if (safe.protocol === 'http:') throw new Error('Hanya HTTPS yang diizinkan untuk provider ini')
  }
  return fetch(safe.toString(), init)
}
