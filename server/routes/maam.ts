// Diadaptasi dari aryarifki/MAAM (Apache-2.0) dan
// ldjx7/multi-agent-account-manager (Apache-2.0).
// Port web Fase 1: kerangka Multi-Agent — kelola akun placeholder + pengaturan.
// TIDAK ada login provider, pengiriman pesan, cookie/token asli, atau proxy live.
// Command yang belum ada dijawab stub jujur 501 NOT_IMPLEMENTED / 410 NOT_APPLICABLE,
// tidak pernah memalsukan sukses.
import { Router, type NextFunction, type Response } from 'express'
import crypto from 'node:crypto'
import db from '../db.js'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'

/**
 * Gerbang Pro server-side (P1-1). Frontend ProRoute saja tidak cukup: tanpa
 * ini, user non-Pro yang login bisa memanggil /api/maam/* langsung.
 * Admin lolos seperti ProRoute (role admin atau users.plan = 'pro').
 */
export function requireMaamPro(req: AuthRequest, res: Response, next: NextFunction): void {
  const userId = req.user?.id
  if (!userId) {
    res.status(401).json({ error: 'Access token required' })
    return
  }
  if (req.user?.role === 'admin') {
    next()
    return
  }
  const row = db.prepare('SELECT plan FROM users WHERE id = ?').get(userId) as { plan?: string } | undefined
  if (row?.plan === 'pro') {
    next()
    return
  }
  res.status(403).json({ error: 'Fitur Multi-Agent khusus member Pro', code: 'PRO_REQUIRED' })
}

/** Batas akun Multi-Agent per user (P1-3, budaya PR #50: semua koleksi dibatasi). */
export const MAX_MAAM_ACCOUNTS_PER_USER = 100
import {
  decryptMaamSecret,
  encryptMaamSecret,
  isEncryptedMaamSecret,
  maskProxyUrl,
  proxyUrlHasCredentials,
} from '../lib/maamCrypto.js'
import { hapusMaamProxyPool } from '../lib/maamProxy.js'
import { maamEnabled } from '../lib/maamConfig.js'

export interface MaamProviderInfo {
  id: string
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

export const BUILTIN_PROVIDERS: MaamProviderInfo[] = [
  { id: 'muse', name: 'Muse', shortName: 'Muse', enabled: true, statusText: 'Tersedia lewat REST API Multi-Agent', entryUrl: 'https://muse.ai', homepageUrl: 'https://muse.ai', callbackOrigins: [], verifiedMethods: [] },
  { id: 'hark', name: 'Hark', shortName: 'Hark', enabled: true, statusText: 'Tersedia lewat REST API Multi-Agent', entryUrl: 'https://hark.com', homepageUrl: 'https://hark.com', callbackOrigins: [], verifiedMethods: [] },
  { id: 'cue', name: 'Cue', shortName: 'Cue', enabled: true, statusText: 'Tersedia lewat REST API Multi-Agent', entryUrl: 'https://cue.im', homepageUrl: 'https://cue.im', callbackOrigins: [], verifiedMethods: [] },
  { id: 'dot', name: 'ChatGPT · Dot', shortName: 'Dot', enabled: true, statusText: 'Tersedia lewat REST API Multi-Agent', entryUrl: 'https://chatgpt.com', homepageUrl: 'https://chatgpt.com', callbackOrigins: [], verifiedMethods: [] },
  { id: 'xiaodou', name: 'Xiaodou', shortName: 'Xiaodou', enabled: true, statusText: 'Tersedia lewat REST API Multi-Agent', entryUrl: 'https://www.doubao.com', homepageUrl: 'https://www.doubao.com', callbackOrigins: [], verifiedMethods: [] },
  { id: 'api', name: 'API Eksternal', shortName: 'API', enabled: true, statusText: 'Belum tersedia di port web (Fase 2)', entryUrl: '', homepageUrl: '', callbackOrigins: [], verifiedMethods: [] },
  { id: 'cli', name: 'CLI Lokal', shortName: 'CLI', enabled: true, statusText: 'Tidak tersedia di web', entryUrl: '', homepageUrl: '', callbackOrigins: [], verifiedMethods: [] },
]

export const NOT_APPLICABLE_COMMANDS = new Set([
  'check_for_updates',
  'download_and_install_update',
  'window_control',
  'set_desktop_drawer_open',
  'set_desktop_left_pane_width',
  'reveal_downloaded_file',
])

/** Inventaris lengkap 110 command Tauri MAAM v0.5.4 (lib.rs generate_handler). */
export const MAAM_COMMANDS = new Set([
  'add_account', 'rename_account', 'remove_account', 'reorder_accounts', 'switch_account',
  'reload_account', 'clear_account_data', 'resolve_uuid_conflict', 'trigger_quota_sync',
  'copy_account_cookie', 'import_account_cookies', 'start_cue_browser_login',
  'import_cue_token_or_cookies', 'refresh_cue_account_status', 'sync_cue_agents',
  'select_cue_agent', 'save_cue_custom_role', 'delete_cue_custom_role', 'logout_cue_account',
  'cancel_cue_browser_waiting', 'start_xiaodou_qr_login', 'poll_xiaodou_qr_login',
  'logout_xiaodou_account', 'send_xiaodou_sms_code', 'login_xiaodou_sms_code',
  'open_xiaodou_sso_login', 'check_xiaodou_login_status', 'start_dot_browser_login',
  'cancel_dot_browser_login', 'complete_dot_oauth_callback', 'logout_dot_account',
  'reopen_hark_browser_login', 'cancel_hark_browser_waiting',
  'select_provider', 'open_official_site', 'add_custom_provider', 'delete_custom_provider',
  'send_direct_message', 'send_cue_direct_message', 'clear_direct_chat', 'clear_cue_direct_chat',
  'cancel_direct_message', 'retry_direct_message', 'resolve_direct_approval',
  'set_account_lightweight_chat', 'switch_direct_chat_topic', 'delete_direct_chat_topic',
  'export_chat_markdown',
  'select_group_chat', 'create_group_chat', 'update_group_chat', 'delete_group_chat',
  'send_group_message', 'retry_group_message', 'sync_group_message_reply',
  'clear_group_messages', 'start_group_new_topic', 'update_group_knowledge',
  'append_group_shared_context', 'update_group_workflow', 'reset_group_thread_binding',
  'upsert_external_agent', 'delete_external_agent',
  'test_account_proxy', 'update_relay_proxy_settings', 'fetch_subscription_nodes',
  'save_proxy_pool', 'delete_proxy_pool', 'test_proxy_pool', 'check_accounts_proxy_health',
  'export_sync_bundle', 'import_sync_bundle', 'start_lan_sync_share', 'start_relay_sync_share',
  'stop_lan_sync_share', 'pull_lan_sync_share', 'scan_sync_qr_code', 'test_cloud_sync',
  'push_cloud_sync', 'pull_cloud_sync', 'test_webdav_sync', 'push_webdav_sync',
  'pull_webdav_sync', 'update_cloud_sync_config', 'export_cloud_sync_config_qr',
  'import_cloud_sync_config_uri', 'update_webdav_auto_sync',
  'update_app_settings', 'set_app_theme', 'set_app_language', 'set_ui_zoom',
  'set_modal_active', 'dismiss_notice', 'set_desktop_drawer_open',
  'set_desktop_left_pane_width', 'window_control', 'test_reply_notification',
  'save_prompt_template', 'delete_prompt_template',
  'check_for_updates', 'download_and_install_update',
  'get_manager_state', 'set_protocol_capture_enabled', 'export_protocol_capture',
  'reveal_downloaded_file', 'get_site_adapters', 'save_site_adapter_overrides',
  'reset_site_adapter_overrides', 'get_community_qr', 'open_external_url',
])

const IMPLEMENTED_COMMANDS = new Set([
  'get_manager_state', 'select_provider', 'add_account', 'rename_account',
  'remove_account', 'reorder_accounts', 'switch_account', 'update_app_settings',
  'set_app_theme', 'set_app_language', 'set_ui_zoom', 'delete_proxy_pool',
])

const NOT_IMPLEMENTED_REASONS: Record<string, string> = {
  send_direct_message: 'gunakan REST POST /api/maam/direct/:id/messages',
  send_cue_direct_message: 'gunakan REST POST /api/maam/direct/:id/messages',
  send_group_message: 'gunakan REST POST /api/maam/groups/:id/messages',
  trigger_quota_sync: 'gunakan POST /api/maam/accounts/:id/test',
  test_account_proxy: 'pengujian proxy live belum tersedia (Fase 4)',
  test_proxy_pool: 'pengujian proxy live belum tersedia (Fase 4)',
  check_accounts_proxy_health: 'pengujian proxy live belum tersedia (Fase 4)',
  fetch_subscription_nodes: 'pengambilan subscription proxy belum tersedia (Fase 4)',
  export_sync_bundle: 'sync bundle terenkripsi belum tersedia (Fase 4)',
  import_sync_bundle: 'sync bundle terenkripsi belum tersedia (Fase 4)',
  test_webdav_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
  push_webdav_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
  pull_webdav_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
  test_cloud_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
  push_cloud_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
  pull_cloud_sync: 'sinkronisasi cloud belum tersedia (Fase 4)',
}

class MaamError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'MAAM_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

function badRequest(message: string): MaamError {
  return new MaamError(400, message, 'VALIDATION_ERROR')
}

function notFound(message: string): MaamError {
  return new MaamError(404, message, 'NOT_FOUND')
}

interface MaamAccountRow {
  provider_id: string
  uuid: string
  alias: string
  auto_alias: number
  proxy_url: string | null
  proxy_display: string | null
  proxy_via_relay: number
  proxy_pool_id: string | null
  proxy_pool_node_id: string | null
  timezone: string | null
  avatar_url: string | null
  quota_text: string | null
  quota_percent: number | null
  quota_detail: string | null
  auth_state: string
  cookie_expires_at_ms: number | null
  cookie_session_only: number
  lightweight_chat: number
  cue_agents: string | null
  active_cue_agent_uid: string | null
  sort_order: number
}

interface MaamSettingsRow {
  settings_json: string
  selected_provider_id: string
  active_provider_id: string | null
  active_uuid: string | null
  theme_mode: string
  language: string
  ui_zoom_percent: number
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

const DEFAULT_SETTINGS: MaamAppSettings = {
  minimizeToTray: false,
  globalShortcut: '',
  autoApprove: false,
  isolateSameProxyKeepAlive: false,
  silentSyncIntervalMins: 15,
  enableProtocolTransport: false,
  uiZoomPercent: 100,
  replyNotificationEnabled: false,
  replySoundEnabled: false,
  replySoundVolume: 80,
  notifyOnlyWhenBackground: false,
}

function ensureSettings(userId: number): MaamSettingsRow {
  db.prepare('INSERT OR IGNORE INTO maam_settings (user_id) VALUES (?)').run(userId)
  const row = db.prepare('SELECT * FROM maam_settings WHERE user_id = ?').get(userId) as MaamSettingsRow | undefined
  if (!row) throw new MaamError(500, 'Gagal memuat pengaturan Multi-Agent')
  return row
}

function parseSettingsJson(raw: string): MaamAppSettings {
  try {
    const parsed = JSON.parse(raw) as Partial<MaamAppSettings>
    return { ...DEFAULT_SETTINGS, ...parsed }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings(userId: number, row: MaamSettingsRow, settings: MaamAppSettings): void {
  db.prepare(
    `UPDATE maam_settings SET settings_json = ?, selected_provider_id = ?, active_provider_id = ?,
     active_uuid = ?, theme_mode = ?, language = ?, ui_zoom_percent = ?, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ?`,
  ).run(
    JSON.stringify(settings), row.selected_provider_id, row.active_provider_id, row.active_uuid,
    row.theme_mode, row.language, row.ui_zoom_percent, userId,
  )
}

export function listMaamAccounts(userId: number): MaamAccountRow[] {
  return db.prepare(
    'SELECT * FROM maam_accounts WHERE user_id = ? ORDER BY sort_order ASC, id ASC',
  ).all(userId) as MaamAccountRow[]
}

function listCustomProviders(userId: number): MaamProviderInfo[] {
  const rows = db.prepare(
    'SELECT * FROM maam_custom_providers WHERE user_id = ? ORDER BY id ASC',
  ).all(userId) as { provider_id: string; name: string; short_name: string; entry_url: string; allowed_hosts: string }[]
  return rows.map((r) => ({
    id: r.provider_id,
    name: r.name,
    shortName: r.short_name,
    enabled: true,
    statusText: 'Provider kustom',
    entryUrl: r.entry_url,
    homepageUrl: r.entry_url,
    callbackOrigins: [],
    verifiedMethods: [],
    isCustom: true,
  }))
}

function isKnownProvider(userId: number, providerId: string): boolean {
  if (BUILTIN_PROVIDERS.some((p) => p.id === providerId)) return true
  return listCustomProviders(userId).some((p) => p.id === providerId)
}

/**
 * Tampilan proxy untuk snapshot (P1-7). Jalur utama: pakai `proxy_display`
 * yang disimpan ter-masking saat write — tanpa PBKDF2 per request.
 * Fallback hanya untuk baris lama tanpa proxy_display: dekripsi sekali;
 * bila gagal, laporkan `failed: true` supaya snapshot menampilkan notice
 * yang jelas, bukan diam-diam menghilangkan proxy.
 */
function displayProxyUrl(row: MaamAccountRow): { display: string | null; failed: boolean } {
  if (row.proxy_display) return { display: row.proxy_display, failed: false }
  const stored = row.proxy_url
  if (!stored) return { display: null, failed: false }
  if (isEncryptedMaamSecret(stored)) {
    try {
      return { display: maskProxyUrl(decryptMaamSecret(stored)), failed: false }
    } catch {
      return { display: null, failed: true }
    }
  }
  return { display: maskProxyUrl(stored), failed: false }
}

function rowToAccount(row: MaamAccountRow): { account: Record<string, unknown>; decryptFailed: boolean } {
  let quotaDetail: unknown = null
  if (row.quota_detail) {
    try { quotaDetail = JSON.parse(row.quota_detail) } catch { quotaDetail = null }
  }
  let cueAgents: unknown = []
  if (row.cue_agents) {
    try { cueAgents = JSON.parse(row.cue_agents) } catch { cueAgents = [] }
  }
  const proxy = displayProxyUrl(row)
  return {
    account: {
      providerId: row.provider_id,
      uuid: row.uuid,
      alias: row.alias,
      proxyUrl: proxy.display,
    proxyViaRelay: Boolean(row.proxy_via_relay),
    proxyPoolId: row.proxy_pool_id,
    proxyPoolNodeId: row.proxy_pool_node_id,
    timezone: row.timezone,
    avatarUrl: row.avatar_url,
    quotaText: row.quota_text,
    quotaPercent: row.quota_percent,
    quotaDetail,
    authState: row.auth_state,
    cookieExpiresAtMs: row.cookie_expires_at_ms,
    cookieSessionOnly: Boolean(row.cookie_session_only),
    cueAgents,
    activeCueAgentUid: row.active_cue_agent_uid,
    lightweightChat: Boolean(row.lightweight_chat),
    },
    decryptFailed: proxy.failed,
  }
}

/** Snapshot state Multi-Agent milik user — sumber tunggal untuk semua command Fase 1. */
export function buildManagerSnapshot(userId: number): Record<string, unknown> {
  const settingsRow = ensureSettings(userId)
  const settings = parseSettingsJson(settingsRow.settings_json)
  settings.uiZoomPercent = settingsRow.ui_zoom_percent
  const accountRows = listMaamAccounts(userId)
  let proxyDecryptFailed = false
  const accounts = accountRows.map((row) => {
    const { account, decryptFailed } = rowToAccount(row)
    if (decryptFailed) proxyDecryptFailed = true
    return account
  })
  const active = settingsRow.active_provider_id && settingsRow.active_uuid
    ? accountRows.find((a) => a.provider_id === settingsRow.active_provider_id && a.uuid === settingsRow.active_uuid)
    : undefined
  return {
    platform: 'web',
    providers: [...BUILTIN_PROVIDERS, ...listCustomProviders(userId)],
    accounts,
    selectedProviderId: settingsRow.selected_provider_id,
    activeAccount: active ? { providerId: active.provider_id, uuid: active.uuid } : null,
    switchingAccount: null,
    warmAccounts: [],
    lastCommitted: Date.now(),
    pendingCleanup: false,
    conflicts: [],
    notice: proxyDecryptFailed
      ? 'Sebagian proxy tidak bisa didekripsi — periksa MAAM_ENCRYPTION_KEY di server'
      : null,
    modalActive: null,
    settings,
    globalShortcutActive: false,
    globalShortcutError: null,
    groupChats: [],
    activeGroupId: null,
    externalAgents: [],
    customProviders: listCustomProviders(userId),
    promptTemplates: [],
    themeMode: settingsRow.theme_mode,
    language: settingsRow.language,
    uiZoomPercent: settingsRow.ui_zoom_percent,
  }
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`Field '${key}' wajib diisi`)
  return value.trim()
}

function findAccount(userId: number, providerId: string, uuid: string): MaamAccountRow {
  const row = db.prepare(
    'SELECT * FROM maam_accounts WHERE user_id = ? AND provider_id = ? AND uuid = ?',
  ).get(userId, providerId, uuid) as MaamAccountRow | undefined
  if (!row) throw notFound('Akun Multi-Agent tidak ditemukan')
  return row
}

function handleAddAccount(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const providerId = requireString(args, 'providerId')
  if (!isKnownProvider(userId, providerId)) throw badRequest(`Provider '${providerId}' tidak dikenal`)
  // Fase 1: tidak menerima cookie/token/sesi apa pun — akun hanya placeholder.
  for (const key of ['cookie', 'cookies', 'token', 'sessionToken', 'session']) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== '') {
      throw badRequest('Cookie/token sesi tidak diterima di Fase 1 — login provider belum tersedia')
    }
  }
  const aliasRaw = typeof args.alias === 'string' ? args.alias.trim() : ''
  if (aliasRaw.length > 100) throw badRequest('Alias maksimal 100 karakter')
  const proxyUrl = typeof args.proxyUrl === 'string' && args.proxyUrl.trim() ? args.proxyUrl.trim() : null
  if (proxyUrl) {
    try {
      new URL(proxyUrl)
    } catch {
      throw badRequest('proxyUrl harus URL yang valid')
    }
    if (!/^https?:|^socks5h?:|^socks5:/.test(proxyUrl)) throw badRequest('proxyUrl harus http/https/socks5')
  }
  const timezone = typeof args.timezone === 'string' && args.timezone.trim() ? args.timezone.trim() : null
  const count = (db.prepare('SELECT COUNT(*) AS n FROM maam_accounts WHERE user_id = ?').get(userId) as { n: number }).n
  if (count >= MAX_MAAM_ACCOUNTS_PER_USER) {
    throw new MaamError(429, `Batas akun Multi-Agent tercapai (maksimal ${MAX_MAAM_ACCOUNTS_PER_USER} akun per user)`, 'ACCOUNT_LIMIT')
  }
  const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM maam_accounts WHERE user_id = ?').get(userId) as { m: number }).m
  const uuid = crypto.randomUUID()
  const alias = aliasRaw || `Akun ${count + 1}`
  let storedProxyUrl: string | null = null
  if (proxyUrl) {
    if (proxyUrlHasCredentials(proxyUrl)) {
      try {
        storedProxyUrl = encryptMaamSecret(proxyUrl)
      } catch {
        throw new MaamError(500, 'Proxy berkredensial butuh MAAM_ENCRYPTION_KEY di server')
      }
    } else {
      storedProxyUrl = proxyUrl
    }
  }
  // P1-7: string tampilan ter-masking disimpan saat write — snapshot tinggal baca.
  const proxyDisplay = proxyUrl ? maskProxyUrl(proxyUrl) : null
  db.prepare(
    `INSERT INTO maam_accounts (user_id, provider_id, uuid, alias, auto_alias, proxy_url, proxy_display, timezone, auth_state, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?)`,
  ).run(userId, providerId, uuid, alias, aliasRaw ? 0 : 1, storedProxyUrl, proxyDisplay, timezone, maxOrder + 1)
  return buildManagerSnapshot(userId)
}

function handleRenameAccount(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const providerId = requireString(args, 'providerId')
  const uuid = requireString(args, 'uuid')
  const alias = requireString(args, 'alias')
  if (alias.length > 100) throw badRequest('Alias maksimal 100 karakter')
  findAccount(userId, providerId, uuid)
  db.prepare(
    "UPDATE maam_accounts SET alias = ?, auto_alias = 0, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND provider_id = ? AND uuid = ?",
  ).run(alias, userId, providerId, uuid)
  return buildManagerSnapshot(userId)
}

function handleRemoveAccount(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const providerId = requireString(args, 'providerId')
  const uuid = requireString(args, 'uuid')
  findAccount(userId, providerId, uuid)
  db.prepare('DELETE FROM maam_accounts WHERE user_id = ? AND provider_id = ? AND uuid = ?').run(userId, providerId, uuid)
  const settingsRow = ensureSettings(userId)
  if (settingsRow.active_provider_id === providerId && settingsRow.active_uuid === uuid) {
    settingsRow.active_provider_id = null
    settingsRow.active_uuid = null
    saveSettings(userId, settingsRow, parseSettingsJson(settingsRow.settings_json))
  }
  return buildManagerSnapshot(userId)
}

function handleReorderAccounts(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const order = args.order
  if (!Array.isArray(order) || order.length === 0) throw badRequest("Field 'order' harus array [{providerId, uuid}] yang tidak kosong")
  const accounts = listMaamAccounts(userId)
  const seen = new Set<string>()
  let sort = 0
  for (const item of order) {
    if (!item || typeof item !== 'object') throw badRequest("Setiap item 'order' harus {providerId, uuid}")
    const { providerId, uuid } = item as Record<string, unknown>
    if (typeof providerId !== 'string' || typeof uuid !== 'string') throw badRequest("Setiap item 'order' harus {providerId, uuid}")
    const key = `${providerId}:${uuid}`
    if (seen.has(key)) throw badRequest('Duplikat di order')
    seen.add(key)
    if (!accounts.some((a) => a.provider_id === providerId && a.uuid === uuid)) throw notFound('Akun Multi-Agent tidak ditemukan')
    db.prepare('UPDATE maam_accounts SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND provider_id = ? AND uuid = ?')
      .run(sort, userId, providerId, uuid)
    sort += 1
  }
  for (const account of accounts) {
    if (seen.has(`${account.provider_id}:${account.uuid}`)) continue
    db.prepare('UPDATE maam_accounts SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND provider_id = ? AND uuid = ?')
      .run(sort, userId, account.provider_id, account.uuid)
    sort += 1
  }
  return buildManagerSnapshot(userId)
}

function handleSwitchAccount(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const providerId = requireString(args, 'providerId')
  const uuid = requireString(args, 'uuid')
  findAccount(userId, providerId, uuid)
  const settingsRow = ensureSettings(userId)
  settingsRow.active_provider_id = providerId
  settingsRow.active_uuid = uuid
  settingsRow.selected_provider_id = providerId
  saveSettings(userId, settingsRow, parseSettingsJson(settingsRow.settings_json))
  return buildManagerSnapshot(userId)
}

function handleDeleteProxyPool(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const poolId = Number(args.poolId ?? args.id)
  if (!Number.isInteger(poolId) || poolId <= 0) throw badRequest("Field 'poolId' wajib diisi")
  if (!hapusMaamProxyPool(userId, poolId)) throw notFound('Pool proxy tidak ditemukan')
  return buildManagerSnapshot(userId)
}

function handleSelectProvider(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const providerId = requireString(args, 'providerId')
  if (!isKnownProvider(userId, providerId)) throw badRequest(`Provider '${providerId}' tidak dikenal`)
  const settingsRow = ensureSettings(userId)
  settingsRow.selected_provider_id = providerId
  saveSettings(userId, settingsRow, parseSettingsJson(settingsRow.settings_json))
  return buildManagerSnapshot(userId)
}

const SETTINGS_BOOL_KEYS = [
  'minimizeToTray', 'autoApprove', 'isolateSameProxyKeepAlive', 'enableProtocolTransport',
  'replyNotificationEnabled', 'replySoundEnabled', 'notifyOnlyWhenBackground',
] as const

function handleUpdateAppSettings(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const incoming = args.settings
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    throw badRequest("Field 'settings' harus objek")
  }
  const settingsRow = ensureSettings(userId)
  const settings = parseSettingsJson(settingsRow.settings_json)
  const patch = incoming as Record<string, unknown>
  for (const key of SETTINGS_BOOL_KEYS) {
    if (patch[key] !== undefined) {
      if (typeof patch[key] !== 'boolean') throw badRequest(`settings.${key} harus boolean`)
      settings[key] = patch[key]
    }
  }
  if (patch.globalShortcut !== undefined) {
    if (typeof patch.globalShortcut !== 'string' || patch.globalShortcut.length > 50) throw badRequest('settings.globalShortcut maksimal 50 karakter')
    settings.globalShortcut = patch.globalShortcut
  }
  if (patch.silentSyncIntervalMins !== undefined) {
    const n = Number(patch.silentSyncIntervalMins)
    if (!Number.isInteger(n) || n < 1 || n > 1440) throw badRequest('settings.silentSyncIntervalMins harus 1-1440')
    settings.silentSyncIntervalMins = n
  }
  if (patch.replySoundVolume !== undefined) {
    const n = Number(patch.replySoundVolume)
    if (!Number.isInteger(n) || n < 0 || n > 100) throw badRequest('settings.replySoundVolume harus 0-100')
    settings.replySoundVolume = n
  }
  if (patch.uiZoomPercent !== undefined) {
    const n = Number(patch.uiZoomPercent)
    if (!Number.isInteger(n) || n < 50 || n > 200) throw badRequest('settings.uiZoomPercent harus 50-200')
    settings.uiZoomPercent = n
    settingsRow.ui_zoom_percent = n
  }
  saveSettings(userId, settingsRow, settings)
  return buildManagerSnapshot(userId)
}

function handleSetTheme(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const theme = args.theme ?? args.themeMode
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') throw badRequest("theme harus 'system', 'light', atau 'dark'")
  const settingsRow = ensureSettings(userId)
  settingsRow.theme_mode = theme
  saveSettings(userId, settingsRow, parseSettingsJson(settingsRow.settings_json))
  return buildManagerSnapshot(userId)
}

function handleSetLanguage(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const language = requireString(args, 'language')
  if (language !== 'id' && language !== 'en') throw badRequest("language harus 'id' atau 'en'")
  const settingsRow = ensureSettings(userId)
  settingsRow.language = language
  saveSettings(userId, settingsRow, parseSettingsJson(settingsRow.settings_json))
  return buildManagerSnapshot(userId)
}

function handleSetUiZoom(userId: number, args: Record<string, unknown>): Record<string, unknown> {
  const zoom = Number(args.uiZoomPercent ?? args.zoomPercent)
  if (!Number.isInteger(zoom) || zoom < 50 || zoom > 200) throw badRequest('uiZoomPercent harus 50-200')
  const settingsRow = ensureSettings(userId)
  settingsRow.ui_zoom_percent = zoom
  const settings = parseSettingsJson(settingsRow.settings_json)
  settings.uiZoomPercent = zoom
  saveSettings(userId, settingsRow, settings)
  return buildManagerSnapshot(userId)
}

/**
 * Dispatcher command MAAM -> HTTP. Dipakai route dan test.
 * Mengembalikan { status, body }; body sukses = ManagerSnapshot.
 */
export function dispatchMaamCommand(
  userId: number,
  cmd: string,
  args: Record<string, unknown>,
): { status: number; body: Record<string, unknown> } {
  if (!cmd || typeof cmd !== 'string') return { status: 400, body: { error: 'Perintah tidak valid', code: 'VALIDATION_ERROR' } }
  try {
    if (IMPLEMENTED_COMMANDS.has(cmd)) {
      switch (cmd) {
        case 'get_manager_state': return { status: 200, body: buildManagerSnapshot(userId) }
        case 'select_provider': return { status: 200, body: handleSelectProvider(userId, args) }
        case 'add_account': return { status: 200, body: handleAddAccount(userId, args) }
        case 'rename_account': return { status: 200, body: handleRenameAccount(userId, args) }
        case 'remove_account': return { status: 200, body: handleRemoveAccount(userId, args) }
        case 'reorder_accounts': return { status: 200, body: handleReorderAccounts(userId, args) }
        case 'switch_account': return { status: 200, body: handleSwitchAccount(userId, args) }
        case 'update_app_settings': return { status: 200, body: handleUpdateAppSettings(userId, args) }
        case 'set_app_theme': return { status: 200, body: handleSetTheme(userId, args) }
        case 'set_app_language': return { status: 200, body: handleSetLanguage(userId, args) }
        case 'set_ui_zoom': return { status: 200, body: handleSetUiZoom(userId, args) }
        case 'delete_proxy_pool': return { status: 200, body: handleDeleteProxyPool(userId, args) }
        default: break
      }
    }
    if (NOT_APPLICABLE_COMMANDS.has(cmd)) {
      return {
        status: 410,
        body: {
          error: `not_applicable: ${cmd} hanya tersedia di aplikasi desktop MAAM dan tidak berlaku di web`,
          command: cmd,
          code: 'NOT_APPLICABLE',
        },
      }
    }
    if (MAAM_COMMANDS.has(cmd)) {
      const reason = NOT_IMPLEMENTED_REASONS[cmd] ?? 'belum tersedia di port web ARKX'
      return {
        status: 501,
        body: {
          error: `not_implemented: ${cmd} ${reason}`,
          command: cmd,
          code: 'NOT_IMPLEMENTED',
        },
      }
    }
    return { status: 400, body: { error: `Perintah '${cmd}' tidak dikenal`, command: cmd, code: 'UNKNOWN_COMMAND' } }
  } catch (err) {
    if (err instanceof MaamError) {
      return { status: err.status, body: { error: err.message, code: err.code } }
    }
    return { status: 500, body: { error: 'Terjadi kesalahan server', code: 'INTERNAL_ERROR' } }
  }
}

const router = Router()

router.post('/:cmd', authenticateToken, requireMaamPro, (req: AuthRequest, res: Response) => {
  if (!maamEnabled()) {
    return res.status(503).json({ error: 'Fitur Multi-Agent belum aktif di server', code: 'MAAM_DISABLED' })
  }
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Access token required' })
  const body = (req.body ?? {}) as Record<string, unknown>
  const args = (body.args && typeof body.args === 'object' && !Array.isArray(body.args))
    ? (body.args as Record<string, unknown>)
    : body
  const cmdParam = req.params.cmd
  const cmd = Array.isArray(cmdParam) ? cmdParam[0] : cmdParam
  const { status, body: result } = dispatchMaamCommand(userId, cmd, args)
  return res.status(status).json(result)
})

export default router
