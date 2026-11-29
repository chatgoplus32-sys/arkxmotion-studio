import type { ProviderId, ProviderKey } from '@/stores/providerManager'

export interface ProviderCardReadiness {
  pid: ProviderId
  keys: Record<ProviderId, ProviderKey[]>
  nexabotServerReady: boolean
  seaviServerReady: boolean
  posbotServerReady: boolean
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
}
