import db from '../db.js'

/**
 * ElevenLabs langsung (bukan lewat Nexabot).
 *
 * Engine clone Nexabot mati di semua jalur (API: "Voice engine belum
 * tersedia", cookie: "Clone voice belum dikonfigurasi"), jadi Clone Voice
 * memakai API key ElevenLabs milik operator. Pola sama dengan kunci induk
 * provider lain: disimpan admin di app_settings, env sebagai cadangan,
 * dibaca per request tanpa cache, dan nilainya tidak pernah dikirim ke
 * browser — status yang diekspos hanya { configured, source }.
 *
 * Catatan biaya: Instant Voice Cloning butuh paket ElevenLabs Starter ke
 * atas; TTS memotong kuota karakter akun operator.
 */

export const ELEVENLABS_KEY_SETTING = 'elevenlabs_master_api_key'

/** Base API ElevenLabs; bisa diarahkan ke upstream tiruan saat test. */
export function elevenlabsBase(): string {
  return (process.env.ELEVENLABS_BASE || 'https://api.elevenlabs.io/v1').replace(/\/+$/, '')
}

function setting(key: string): string {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return (row?.value || '').trim()
  } catch {
    return ''
  }
}

/** Kunci ElevenLabs operator: dashboard menang, env cadangan, kosong = mati. */
export function elevenlabsApiKey(): string | null {
  const key = setting(ELEVENLABS_KEY_SETTING) || (process.env.ELEVENLABS_MASTER_API_KEY || '').trim()
  return key || null
}

export function elevenlabsKeyStatus(): { configured: boolean; source: 'database' | 'env' | 'none' } {
  if (setting(ELEVENLABS_KEY_SETTING)) return { configured: true, source: 'database' }
  if ((process.env.ELEVENLABS_MASTER_API_KEY || '').trim()) return { configured: true, source: 'env' }
  return { configured: false, source: 'none' }
}

export interface ElevenlabsKeyCheck {
  ok: boolean
  valid: boolean
  status: number | null
  detail?: string
  transient?: boolean
  error?: string
}

/**
 * Probe kunci: GET /user/subscription dengan header xi-api-key.
 * 401/403 = ditolak, 408/429/5xx = transient. Detail hanya tier + sisa
 * karakter, tidak pernah nilai kunci.
 */
export async function checkElevenlabsKey(): Promise<ElevenlabsKeyCheck> {
  const key = elevenlabsApiKey()
  if (!key) {
    return { ok: false, valid: false, status: null, error: 'Kunci ElevenLabs belum diatur admin.' }
  }
  try {
    const res = await fetch(`${elevenlabsBase()}/user/subscription`, {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(20_000),
    })
    const text = await res.text()
    if (res.status === 401 || res.status === 403) {
      return { ok: true, valid: false, status: res.status, error: 'Kunci ditolak ElevenLabs — periksa lagi kunci di dashboard ElevenLabs.' }
    }
    if (res.status === 408 || res.status === 429 || res.status >= 500) {
      return { ok: true, valid: false, status: res.status, transient: true, error: `ElevenLabs menjawab HTTP ${res.status} — coba cek lagi sebentar.` }
    }
    if (!res.ok) {
      return { ok: true, valid: false, status: res.status, error: `ElevenLabs menjawab HTTP ${res.status}.` }
    }
    let detail: string | undefined
    try {
      const data = JSON.parse(text)
      const tier = data?.tier ? String(data.tier) : ''
      const limit = Number(data?.character_limit)
      const used = Number(data?.character_count)
      const sisa = Number.isFinite(limit) && Number.isFinite(used)
        ? `sisa ${(limit - used).toLocaleString('id-ID')} karakter`
        : ''
      detail = [tier && `paket ${tier}`, sisa].filter(Boolean).join(' · ') || undefined
    } catch { /* detail opsional */ }
    return { ok: true, valid: true, status: res.status, detail }
  } catch (err: any) {
    return {
      ok: true,
      valid: false,
      status: null,
      transient: true,
      error: `Tidak bisa menghubungi ElevenLabs: ${err?.message || 'jaringan gagal'}`,
    }
  }
}

/** Pesan error upstream ElevenLabs: detail.message bila ada. */
export function elevenlabsErrorMessage(bodyText: string, fallback: string): string {
  try {
    const data = JSON.parse(bodyText)
    const msg = data?.detail?.message || data?.detail?.status || data?.error || data?.message
    if (msg) return String(msg).slice(0, 300)
  } catch { /* bukan JSON */ }
  return fallback
}
