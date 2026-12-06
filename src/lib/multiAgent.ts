// Diadaptasi dari aryarifki/MAAM (Apache-2.0) dan
// ldjx7/multi-agent-account-manager (Apache-2.0).
// Subset tipe dari MAAM src/types.ts + shim invoke -> fetch POST /api/maam/:cmd.
// Fase 1: akun placeholder tanpa cookie/token; login & kirim pesan belum ada.
export type MaamProviderId = string
export type MaamAuthState = 'unknown' | 'authenticated' | 'logged_out'
export type MaamThemeMode = 'system' | 'light' | 'dark'

export interface MaamAccountKey {
  providerId: MaamProviderId
  uuid: string
}

export interface MaamProviderInfo {
  id: MaamProviderId
  name: string
  shortName: string
  enabled: boolean
  statusText: string
  entryUrl: string
  homepageUrl: string
  callbackOrigins: string[]
  verifiedMethods: string[]
  isCustom?: boolean
}

export interface MaamQuotaDetail {
  label: string
  value: string
  subtext?: string
  percent?: number | null
}

export interface MaamAccountRecord {
  providerId: MaamProviderId
  uuid: string
  alias: string
  proxyUrl: string | null
  proxyViaRelay: boolean
  proxyPoolId: string | null
  proxyPoolNodeId: string | null
  timezone: string | null
  avatarUrl: string | null
  quotaText: string | null
  quotaPercent: number | null
  quotaDetail: MaamQuotaDetail | null
  authState: MaamAuthState
  cookieExpiresAtMs: number | null
  cookieSessionOnly: boolean
  cueAgents: unknown[]
  activeCueAgentUid: string | null
  lightweightChat: boolean
}

export interface MaamAppSettings {
  minimizeToTray: boolean
  globalShortcut: string
  autoApprove: boolean
  isolateSameProxyKeepAlive: boolean
  silentSyncIntervalMins: number
  enableProtocolTransport: boolean
  uiZoomPercent: number
  replyNotificationEnabled: boolean
  replySoundEnabled: boolean
  replySoundVolume: number
  notifyOnlyWhenBackground: boolean
}

export interface MaamManagerSnapshot {
  platform: string
  providers: MaamProviderInfo[]
  accounts: MaamAccountRecord[]
  selectedProviderId: string
  activeAccount: MaamAccountKey | null
  switchingAccount: MaamAccountKey | null
  warmAccounts: string[]
  lastCommitted: number
  pendingCleanup: boolean
  conflicts: unknown[]
  notice: string | null
  modalActive: string | null
  settings: MaamAppSettings
  globalShortcutActive: boolean
  globalShortcutError: string | null
  groupChats: unknown[]
  activeGroupId: string | null
  externalAgents: unknown[]
  customProviders: MaamProviderInfo[]
  promptTemplates: unknown[]
  themeMode: MaamThemeMode
  language: string
  uiZoomPercent: number
}

/** Provider bawaan MAAM v0.5.4 (tampilan saja — status asli dari server). */
export const MAAM_BUILTIN_PROVIDERS: Pick<MaamProviderInfo, 'id' | 'name' | 'shortName' | 'entryUrl'>[] = [
  { id: 'muse', name: 'Muse', shortName: 'Muse', entryUrl: 'https://muse.ai' },
  { id: 'hark', name: 'Hark', shortName: 'Hark', entryUrl: 'https://hark.com' },
  { id: 'cue', name: 'Cue', shortName: 'Cue', entryUrl: 'https://cue.im' },
  { id: 'dot', name: 'ChatGPT · Dot', shortName: 'Dot', entryUrl: 'https://chatgpt.com' },
  { id: 'xiaodou', name: 'Xiaodou', shortName: 'Xiaodou', entryUrl: 'https://www.doubao.com' },
  { id: 'api', name: 'API Eksternal', shortName: 'API', entryUrl: '' },
  { id: 'cli', name: 'CLI Lokal', shortName: 'CLI', entryUrl: '' },
]

export class MaamApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * Shim pengganti Tauri invoke(): POST /api/maam/:cmd dengan body argumen.
 * Melempar MaamApiError berisi pesan server ({ error } / code NOT_IMPLEMENTED
 * / NOT_APPLICABLE) supaya halaman bisa menampilkannya apa adanya.
 */
export async function callMaam<T = MaamManagerSnapshot>(
  cmd: string,
  args: Record<string, unknown> = {},
  token: string | null,
): Promise<T> {
  const res = await fetch(`/api/maam/${encodeURIComponent(cmd)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(args),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new MaamApiError(
      (data as { error?: string }).error || `HTTP ${res.status}`,
      res.status,
      (data as { code?: string }).code,
    )
  }
  return data as T
}
