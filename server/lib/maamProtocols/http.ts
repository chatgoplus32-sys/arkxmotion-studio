import { assertSafeSourceUrlPin } from '../uploadGuards.js'
import { fetchAllowlistedPinned, type ResolvedAddress } from '../ssrfGuard.js'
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

async function validatePin(
  raw: string,
  provider: MaamProvider,
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const url = new URL(raw)
  if (loopbackOverride(url, provider)) {
    if (url.username || url.password) throw new Error('URL tidak boleh memuat kredensial')
    // Override loopback eksplisit operator (dev/test): tidak ada pin,
    // alamatnya memang tertulis di URL.
    return { url, addresses: [] }
  }
  const { url: safe, addresses } = await assertSafeSourceUrlPin(url.toString())
  if (!hostAllowed(safe.hostname, provider)) {
    throw new Error(`host ${safe.hostname} tidak diizinkan untuk provider ${provider}`)
  }
  if (safe.protocol === 'http:') throw new Error('Hanya HTTPS yang diizinkan untuk provider ini')
  return { url: safe, addresses }
}

/**
 * Fetch provider MAAM: allowlist host per provider + validasi ulang setiap
 * hop redirect, dan koneksi DI-PIN ke IP hasil validasi hop itu (anti
 * TOCTOU DNS-rebinding — dulu validasi resolve sekali lalu fetch biasa
 * me-resolve ulang). Dengan dispatcher proxy, resolusi target terjadi di
 * sisi proxy sehingga pin lokal tidak berlaku; allowlist + cek resolve
 * publik lokal tetap jalan tiap hop.
 * Header kredensial dipertahankan antar-hop karena target redirect wajib
 * tetap host allowlist provider yang sama (perilaku lama jalur OAuth).
 */
export async function maamSafeFetch(
  url: string,
  init: RequestInit,
  provider: MaamProvider,
  opts?: { dispatcher?: unknown },
): Promise<Response> {
  return fetchAllowlistedPinned(url, init, (raw) => validatePin(raw, provider), {
    maxRedirects: 5,
    dispatcher: opts?.dispatcher,
    stripSensitiveOnCrossOrigin: false,
  })
}
