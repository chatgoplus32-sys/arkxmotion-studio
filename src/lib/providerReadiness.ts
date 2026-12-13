import type { ProviderId, ProviderKey } from '@/stores/providerManager'

export interface ProviderCardReadiness {
  pid: ProviderId
  keys: Record<ProviderId, ProviderKey[]>
  nexabotServerReady: boolean
  seaviServerReady: boolean
  posbotServerReady: boolean
  dirghiServerReady?: boolean
  universeAiServerReady?: boolean
  mullerServerReady?: boolean
}

/**
 * Apakah kartu provider di halaman generate boleh ditandai "Siap dipakai".
 * Sumber kebenaran kunci server ada di respons `/balance` tiap provider — UI
 * tidak boleh menebak dari localStorage saja.
 */
export function isProviderCardReady(input: ProviderCardReadiness): boolean {
  const { pid, keys } = input
  return pid === 'createpulse'
    || (keys[pid] || []).some((k) => k.status !== 'invalid' && k.status !== 'expired')
    || (pid === 'nexabot' && input.nexabotServerReady)
    || (pid === 'seavi' && input.seaviServerReady)
    || (pid === 'posbot' && input.posbotServerReady)
    || (pid === 'dirghi' && !!input.dirghiServerReady)
    || (pid === 'universeai' && !!input.universeAiServerReady)
    || (pid === 'muller' && !!input.mullerServerReady)
}

/** Label status kartu: bedakan "belum ada saldo" dengan "belum ada API key". */
export function providerStatusLabel(input: {
  ready: boolean
  serverReason?: string | null
}): string {
  if (input.ready) return 'Siap dipakai'
  const reason = (input.serverReason || '').toLowerCase()
  if (reason.includes('belum diatur admin')) return 'Belum tersedia'
  if (/kosong|top up|saldo/.test(reason)) return 'Perlu saldo'
  return 'Perlu API key'
}
