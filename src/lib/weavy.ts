// Weavy credit balance check (client-side).
//
// Weavy di-host di api.weavy.ai yang mem-blok IP datacenter (VPS) lewat
// Cloudflare WAF, jadi penngecekan saldo HARUS dilakukan dari browser member
// (IP residential). Token yang disimpan bisa berupa:
//   - JWT access_token (eyJ...) dari extension → langsung dipakai
//   - Firebase refresh_token (AMf-vB...) → di-refresh ke id_token dulu
//
// Diadaptasi dari implementasi lama yang dihapus di commit 20a3616.

const WEAVY_API = 'https://api.weavy.ai/api'
// Firebase Web API key Weavy (bukan rahasia — public config, sama seperti yang
// dipakai app.weavy.ai di browser).
const FIREBASE_KEY = 'AIzaSyC-qLy3TFyXMogJPfMkZJ9H_q46hEu1sxI'

const TOKEN_CHECK_TIMEOUT_MS = 15000

interface RefreshResult {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

async function refreshWeavyToken(refreshToken: string): Promise<RefreshResult | null> {
  try {
    const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
      signal: AbortSignal.timeout(TOKEN_CHECK_TIMEOUT_MS),
    })
    if (!r.ok) return null
    const data = await r.json().catch(() => ({}))
    if (!data.id_token) return null
    return {
      accessToken: data.id_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresIn: Number(data.expires_in) || 3600,
    }
  } catch {
    return null
  }
}

function extractEmailFromJwt(token: string): string | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const payload = JSON.parse(atob(parts[1]))
    return payload.email || payload.user_id || null
  } catch {
    return null
  }
}

function isRefreshToken(token: string): boolean {
  const isJwt = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.trim())
  return !isJwt && token.trim().length > 40
}

async function fetchWeavyCredits(accessToken: string): Promise<number | null> {
  const endpoints = [
    `${WEAVY_API}/v1/credits`,
    `${WEAVY_API}/v1/user/credits`,
    `${WEAVY_API}/v1/user/balance`,
    `${WEAVY_API}/v1/user`,
    `${WEAVY_API}/v1/account`,
    `${WEAVY_API}/v1/subscription`,
  ]
  const readCredits = (data: any): number | null => {
    if (!data || typeof data !== 'object') return null
    const v = data.credits ?? data.balance ?? data.totalCredits ?? data.creditsRemaining
      ?? data.quota ?? data.usage?.credits ?? data.plan?.credits
      ?? data.data?.credits ?? data.user?.credits ?? null
    return typeof v === 'number' ? v : null
  }
  for (const url of endpoints) {
    try {
      const r = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TOKEN_CHECK_TIMEOUT_MS),
      })
      if (!r.ok) continue
      const credits = readCredits(await r.json().catch(() => null))
      if (credits !== null) return credits
    } catch {
      // endpoint berikutnya
    }
  }
  // Workspaces: workspaces[0].credits
  try {
    const r = await fetch(`${WEAVY_API}/v1/workspaces`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TOKEN_CHECK_TIMEOUT_MS),
    })
    if (r.ok) {
      const data = await r.json().catch(() => null)
      const list = Array.isArray(data) ? data : (data?.workspaces || data)
      const ws = Array.isArray(list) ? list[0] : list
      if (typeof ws?.credits === 'number') return ws.credits
    }
  } catch {
    // abaikan
  }
  return null
}

/**
 * Cek saldo kredit Weavy dari browser.
 * @returns ok = token bisa dipakai (format/refresh valid), balance = sisa kredit
 *   (null kalau endpoint saldo tidak bisa dibaca / Cloudflare mem-blok).
 */
export async function checkWeavyBalance(token: string): Promise<{
  ok: boolean
  balance: number | null
  email?: string
  error?: string
}> {
  const trimmed = String(token || '').trim()
  if (!trimmed) return { ok: false, balance: null, error: 'Token kosong' }
  let accessToken = trimmed
  if (isRefreshToken(trimmed)) {
    const refreshed = await refreshWeavyToken(trimmed)
    if (refreshed?.accessToken) accessToken = refreshed.accessToken
    else {
      // Refresh gagal (token expired) — tetap laporkan ok=false supaya UI
      // menandai key invalid dan user tahu harus ambil token baru.
      return { ok: false, balance: null, error: 'Token Weavy expired — ambil token baru dari app.weavy.ai' }
    }
  }
  const email = extractEmailFromJwt(accessToken) || undefined
  const balance = await fetchWeavyCredits(accessToken)
  return { ok: true, balance, email }
}
