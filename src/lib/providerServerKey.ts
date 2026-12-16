// ─── Kunci server ARKX SV labs ─────────────────────────────────────────────────────
// Member yang sudah top up saldo provider tidak wajib punya API key sendiri:
// relay /api/public/seavi bisa memasang kunci milik operator untuk mereka.
// Kunci itu tidak pernah sampai ke browser — klien hanya mengirim identitas app
// (JWT) dan, untuk request yang membuat job, tiket pembayaran dari
// /api/seavi/deduct.
//
// Nilai sentinel di bawah dipakai sebagai `apiKey` di lib provider: selama
// berupa string biasa, header Authorization berisi kunci member seperti dulu.
import type { ProviderKey } from '../stores/providerManager.js'
import { useAuthStore } from '../stores/authStore.js'
import { isTokenExpiring } from './sessionExpiry.js'

/** Penanda "pakai kunci server" di parameter apiKey lib provider. */
export const SERVER_KEY = '__arkxmotion_server_key__'

export function isServerKey(apiKey: string | null | undefined): boolean {
  return apiKey === SERVER_KEY
}

/**
 * JWT app untuk relay. Sumber kebenaran adalah store auth (selalu sinkron
 * dengan refresh terakhir); localStorage hanya cadangan. Null kalau sesi
 * tidak ada / sudah dihapus.
 */
export function appToken(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return useAuthStore.getState().token || localStorage.getItem('arkxmotion_token')
  } catch {
    return null
  }
}

/**
 * Header kredensial relay.
 *
 * - kunci member → `Authorization: Bearer <key>` (perilaku lama)
 * - kunci server → `X-App-Token` + `X-Provider-Charge` (hanya submit)
 *
 * Header `Authorization` sengaja TIDAK dikirim pada jalur server: relay
 * menganggap Authorization sebagai kunci member, dan kunci server tidak boleh
 * pernah menyentuh browser.
 *
 * Access token berumur 15 menit: bila token yang akan dikirim sudah mepet
 * kedaluwarsa, refresh dipicu di latar (fire-and-forget) — pemanggil yang
 * mengulang request berkala (polling job) otomatis memakai token baru pada
 * percobaan berikutnya, tidak perlu menunggu siklus refresh global 30 detik.
 */
export function relayAuthHeaders(apiKey: string, chargeId?: number | null): Record<string, string> {
  if (!isServerKey(apiKey)) {
    return apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
  }
  const token = appToken()
  if (isTokenExpiring(token)) {
    void useAuthStore.getState().refreshIfExpiring().catch(() => {})
  }
  const headers: Record<string, string> = {}
  if (token) headers['X-App-Token'] = token
  if (typeof chargeId === 'number' && chargeId > 0) headers['X-Provider-Charge'] = String(chargeId)
  return headers
}

/**
 * Entri kunci semu supaya `withTokenRotation` bisa menjalankan satu percobaan
 * lewat relay tanpa kunci member. Tidak pernah disimpan ke providerManager.
 */
export function serverKeyEntry(provider: 'seavi' | 'posbot' | 'kie' | 'dirghi' | 'universeai'): ProviderKey {
  const nama = provider === 'posbot' ? 'ARKX PSbot' : provider === 'kie' ? 'Kie AI' : provider === 'dirghi' ? 'ARKX Drghi' : provider === 'universeai' ? 'ARKX Studio' : 'ARKX SV labs'
  return {
    id: `server-key:${provider}`,
    key: SERVER_KEY,
    name: `Kunci server ${nama}`,
    status: 'active',
  }
}
