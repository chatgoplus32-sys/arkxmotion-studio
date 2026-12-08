import { isIP } from 'node:net'
import { assertSafeSourceUrl } from '../uploadGuards.js'
import type { MaamProvider } from '../maamTypes.js'

export const MAAM_HOSTS: Record<MaamProvider, string[]> = {
  muse: ['muse.ai', 'meta.ai', 'hatch.metaaivm.com'],
  hark: ['app.hark.com'],
  cue: ['cue.im', 'api.manus.im'],
  dot: ['auth.openai.com', 'chatgpt.com', 'codex-cloud-backend.chatgpt.com'],
  xiaodou: ['api-normal.doubao.com', 'www.doubao.com', 'accounts.doubao.com'],
}

const OVERRIDE_ENVS: Record<MaamProvider, string> = {
  muse: 'MAAM_MUSE_BASE',
  hark: 'MAAM_HARK_BASE',
  cue: 'MAAM_CUE_BASE',
  dot: 'MAAM_DOT_BASE',
  xiaodou: 'MAAM_XIAODOU_BASE',
}

function hostAllowed(host: string, provider: MaamProvider): boolean {
  return MAAM_HOSTS[provider].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

export function providerBase(provider: MaamProvider, defaultBase: string): string {
  const override = process.env[OVERRIDE_ENVS[provider]]
  if (override && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(override).hostname)) return override
  return defaultBase
}

function loopbackOverride(parsed: URL, provider: MaamProvider): string | null {
  const override = process.env[OVERRIDE_ENVS[provider]]
  if (!override) return null
  const origin = new URL(override).origin
  if (parsed.origin !== origin) return null
  if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return null
  return origin
}

async function validate(url: URL, provider: MaamProvider): Promise<URL> {
  if (loopbackOverride(url, provider)) {
    if (url.username || url.password) throw new Error('URL tidak boleh memuat kredensial')
    return url
  }
  const safe = await assertSafeSourceUrl(url.toString())
  if (!hostAllowed(safe.hostname, provider)) {
    throw new Error(`host ${safe.hostname} tidak diizinkan untuk provider ${provider}`)
  }
  if (safe.protocol === 'http:') throw new Error('Hanya HTTPS yang diizinkan untuk provider ini')
  return safe
}

/** Fetch dengan validasi ulang setiap hop redirect — tidak mengikuti redirect buta. */
export async function maamSafeFetch(
  url: string,
  init: RequestInit,
  provider: MaamProvider,
  opts?: { dispatcher?: unknown },
): Promise<Response> {
  let current = new URL(url)
  for (let hop = 0; hop <= 5; hop++) {
    const safe = await validate(current, provider)
    const res = await fetch(safe.toString(), {
      ...init,
      redirect: 'manual',
      ...(opts?.dispatcher ? { dispatcher: opts.dispatcher } : {}),
    } as RequestInit)
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, safe)
      continue
    }
    return res
  }
  throw new Error('Terlalu banyak redirect untuk provider ini')
}
