import { useAuthStore } from '@/stores/authStore'
import { maamErrorFromResponse } from './maamApiError'

const API = '/api/maam'

export type MaamProvider = 'muse' | 'hark' | 'cue' | 'dot' | 'xiaodou'
export type MaamSecretKind = 'cookie' | 'token' | 'oauth' | 'api_key'

export interface MaamGroup {
  id: number
  name: string
  workflow: 'parallel' | 'review' | 'a2a_relay' | 'route'
  max_relay_hops: number
  /** Batas total karakter keluaran satu run (0 = tanpa batas). */
  max_run_chars?: number
  /** Maks run per hari untuk tim (0 = tanpa batas). */
  daily_run_limit?: number
  /** Jeda anggota bila kuota provider >= persen ini (0 = aturan akun/100%). */
  quota_pause_percent?: number
  /** 1 = estafet yang selesai dengan handoff otomatis membuat run lanjutan. */
  auto_chain?: number
  auto_chain_max?: number
  auto_chain_approval?: number
  members: number[]
  memberDetails?: { accountId: number; role: string; instructions: string }[]
}

/** Detail kuota seperti disimpan server di quota_detail (snake_case, lih. MAAM QuotaDetail). */
export interface MaamQuotaDetail {
  plan_label: string
  plan_value: string
  plan_subtext: string | null
  plan_used_percent: number | null
  extra_label: string | null
  extra_value: string | null
  extra_subtext: string | null
  extra_used_percent: number | null
  /** Sisa token ekstra absolut dari server; null/undefined pada quota lama. */
  topup_balance?: number | null
  topup_total?: number | null
  resets_at_ms: number | null
}

export interface MaamStateAccount {
  id: number
  user_id: number
  provider: MaamProvider
  alias: string
  email: string | null
  uuid: string
  status_auth: string
  timezone: string | null
  cookie_expiry: string | null
  proxy_url: string | null
  proxy_pool_id: number | null
  /** Profil VPN WireGuard yang dipakai akun ini (diutamakan di atas proxy). */
  vpn_profile_id: number | null
  /** 1 = approval agen ini otomatis disetujui (tercatat di audit log). */
  auto_approve: number
  /** Maks run per hari untuk agen ini (0 = tanpa batas). */
  daily_limit: number
  /** Jeda bila kuota provider >= persen ini (0 = 100%). */
  quota_pause_percent: number
  lightweight_chat: number
  active_agent: string | null
  role: string
  instructions: string
  created_at: string
  updated_at: string
  quota: MaamQuotaDetail | null
  has_secret: boolean
}

function headers() {
  const token = useAuthStore.getState().token
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Timeout 30 detik: server menggantung tidak boleh membuat spinner abadi.
  const signal = init?.signal ?? (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(30_000) : undefined)
  let res: Response
  try {
    res = await fetch(`${API}${path}`, { ...init, signal, headers: { ...headers(), ...(init?.headers || {}) } })
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw new Error('Server Tim AI tidak merespons dalam 30 detik — periksa koneksi lalu coba lagi.')
    }
    throw e
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw maamErrorFromResponse(res.status, data)
  return data as T
}

export async function fetchMaamState(): Promise<{ enabled: boolean; encryptionConfigured?: boolean; accounts: MaamStateAccount[] }> {
  return request('/state')
}

export async function createMaamAccount(input: {
  provider: MaamProvider
  alias: string
  email?: string
  role?: string
  instructions?: string
  timezone?: string
  /** Batas run harian agen ini (0 = tanpa batas). */
  dailyLimit?: number
  /** Jeda bila kuota provider >= persen ini (0 = 100%). */
  quotaPausePercent?: number
}): Promise<MaamStateAccount> {
  return request('/accounts', { method: 'POST', body: JSON.stringify(input) })
}

export async function updateMaamAccountRole(id: number, role: string): Promise<void> {
  await request(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify({ role }) })
}

/** Isi/ubah email akun yang sudah ada (mis. akun lama yang alias-nya "Akun 1"). */
export async function updateMaamAccountEmail(id: number, email: string): Promise<void> {
  await request(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify({ email: email.trim() }) })
}

export async function saveMaamSecret(id: number, kind: MaamSecretKind, value: string): Promise<void> {
  await request(`/accounts/${id}/secrets`, { method: 'POST', body: JSON.stringify({ kind, value }) })
}

/**
 * Kirim cookie hasil "Login via Browser" ke server: server mendaftarkan
 * akun baru (atau memperbarui akun yang cookie-nya sama, dedupe via
 * fingerprint) lalu menyimpan secret-nya terenkripsi. Dipakai halaman
 * Multi-Agent setelah ekstensi mengembalikan header cookie — ekstensi
 * sendiri tidak pernah memanggil API ini (token ARKX tetap di halaman).
 */
export async function browserCaptureMaamCookies(
  provider: MaamProvider,
  cookies: string,
  aliasHint?: string,
  emailHint?: string,
): Promise<{ created: boolean; accountId: number }> {
  return request('/browser-capture', {
    method: 'POST',
    body: JSON.stringify({ provider, cookies, aliasHint: aliasHint || undefined, emailHint: emailHint || undefined }),
  })
}

export async function deleteMaamAccount(id: number): Promise<void> {
  await request(`/accounts/${id}`, { method: 'DELETE' })
}

export async function testMaamAccount(id: number): Promise<{ auth: string; note?: string; quota?: MaamQuotaDetail | null }> {
  return request(`/accounts/${id}/test`, { method: 'POST' })
}

export async function listMaamGroups(): Promise<MaamGroup[]> {
  const data = await request<{ groups: MaamGroup[] }>('/groups')
  return data.groups
}

export interface MaamGroupMessage {
  id: number
  accountId: number | null
  role: 'user' | 'agent'
  text: string
  createdAt: string
}

export async function deleteMaamGroup(groupId: number): Promise<void> {
  await request(`/groups/${groupId}`, { method: 'DELETE' })
}

export async function listMaamGroupMessages(groupId: number): Promise<MaamGroupMessage[]> {
  const data = await request<{ messages: MaamGroupMessage[] }>(`/groups/${groupId}/messages`)
  return data.messages
}

export async function createMaamGroup(input: {
  name: string
  memberAccountIds?: number[]
  members?: { accountId: number; role?: string; instructions?: string }[]
  workflow?: MaamGroup['workflow']
  maxRelayHops?: number
  maxRunChars?: number
  dailyRunLimit?: number
  quotaPausePercent?: number
  autoChain?: boolean
  autoChainMax?: number
  autoChainApproval?: boolean
}): Promise<{ id: number }> {
  return request('/groups', { method: 'POST', body: JSON.stringify(input) })
}

export async function updateMaamGroup(
  groupId: number,
  input: {
    name?: string
    workflow?: MaamGroup['workflow']
    maxRelayHops?: number
    maxRunChars?: number
    dailyRunLimit?: number
    quotaPausePercent?: number
    autoChain?: boolean
    autoChainMax?: number
    autoChainApproval?: boolean
    members?: { accountId: number; role?: string; instructions?: string }[]
  },
): Promise<void> {
  await request(`/groups/${groupId}`, { method: 'PATCH', body: JSON.stringify(input) })
}

// ── Papan tugas, run, memori, template, auto-approve ──────────────────────

export type MaamTaskStatus = 'todo' | 'doing' | 'review' | 'done'
export interface MaamGroupTask {
  id: number
  groupId: number
  title: string
  detail: string
  status: MaamTaskStatus
  assigneeAccountId: number | null
  /** Tugas ini menunggu tugas itu selesai dulu. */
  dependsOn: number | null
  createdAt: string
  updatedAt: string
}

export async function listMaamGroupTasks(groupId: number): Promise<MaamGroupTask[]> {
  const data = await request<{ tasks: MaamGroupTask[] }>(`/groups/${groupId}/tasks`)
  return data.tasks
}

export async function createMaamGroupTask(
  groupId: number,
  input: { title: string; detail?: string; assigneeAccountId?: number | null; dependsOn?: number | null },
): Promise<MaamGroupTask> {
  const data = await request<{ task: MaamGroupTask }>(`/groups/${groupId}/tasks`, { method: 'POST', body: JSON.stringify(input) })
  return data.task
}

export async function updateMaamGroupTask(
  taskId: number,
  patch: { title?: string; detail?: string; status?: MaamTaskStatus; assigneeAccountId?: number | null; dependsOn?: number | null },
): Promise<MaamGroupTask> {
  const data = await request<{ task: MaamGroupTask }>(`/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify(patch) })
  return data.task
}

export async function deleteMaamGroupTask(taskId: number): Promise<void> {
  await request(`/tasks/${taskId}`, { method: 'DELETE' })
}

export interface MaamGroupRun {
  id: number
  groupId: number
  status: string
  workflow: string
  promptPreview: string
  error: string
  taskId: number | null
  /** Ringkasan terminal: status · jumlah agen · total karakter. */
  summary: string
  createdAt: string
  updatedAt: string
  /** Pemakaian karakter per agen pada run ini (laporan biaya tim). */
  usage: { accountId: number; chars: number }[]
  totalChars: number
}

export async function listMaamGroupRuns(groupId: number): Promise<MaamGroupRun[]> {
  const data = await request<{ runs: MaamGroupRun[] }>(`/groups/${groupId}/runs`)
  return data.runs
}

// ── Workspace file tim ───────────────────────────────────────────────────
export interface MaamGroupFile {
  id: number
  attachmentId: number
  name: string
  mime: string
  size: number
  url: string
  createdAt: string
}

export async function listMaamGroupFiles(groupId: number): Promise<MaamGroupFile[]> {
  const data = await request<{ files: MaamGroupFile[] }>(`/groups/${groupId}/files`)
  return data.files
}

export async function addMaamGroupFile(groupId: number, attachmentId: number): Promise<MaamGroupFile> {
  const data = await request<{ file: MaamGroupFile }>(`/groups/${groupId}/files`, {
    method: 'POST',
    body: JSON.stringify({ attachmentId }),
  })
  return data.file
}

export async function deleteMaamGroupFile(fileId: number): Promise<void> {
  await request(`/group-files/${fileId}`, { method: 'DELETE' })
}

// ── Jadwal otomatis tim ──────────────────────────────────────────────────
export interface MaamSchedule {
  id: number
  groupId: number
  groupName?: string
  prompt: string
  intervalMinutes: number
  enabled: boolean
  nextRunAt: number
  lastRunAt: string | null
  lastStatus: string
  lastError: string
}

export async function listMaamSchedules(groupId: number): Promise<MaamSchedule[]> {
  const data = await request<{ schedules: MaamSchedule[] }>(`/groups/${groupId}/schedules`)
  return data.schedules
}

export async function createMaamSchedule(
  groupId: number,
  input: { prompt: string; intervalMinutes?: number; enabled?: boolean },
): Promise<MaamSchedule> {
  const data = await request<{ schedule: MaamSchedule }>(`/groups/${groupId}/schedules`, { method: 'POST', body: JSON.stringify(input) })
  return data.schedule
}

export async function updateMaamSchedule(
  scheduleId: number,
  patch: { prompt?: string; intervalMinutes?: number; enabled?: boolean },
): Promise<MaamSchedule> {
  const data = await request<{ schedule: MaamSchedule }>(`/schedules/${scheduleId}`, { method: 'PATCH', body: JSON.stringify(patch) })
  return data.schedule
}

export async function deleteMaamSchedule(scheduleId: number): Promise<void> {
  await request(`/schedules/${scheduleId}`, { method: 'DELETE' })
}

export interface MaamGroupMemory {
  id: number
  groupId: number
  /** NULL = memori tim; angka = memori pribadi anggota. */
  accountId: number | null
  note: string
  createdAt: string
}

export async function listMaamGroupMemory(groupId: number): Promise<MaamGroupMemory[]> {
  const data = await request<{ memory: MaamGroupMemory[] }>(`/groups/${groupId}/memory`)
  return data.memory
}

export async function addMaamGroupMemory(groupId: number, note: string, accountId?: number | null): Promise<MaamGroupMemory> {
  const data = await request<{ note: MaamGroupMemory }>(`/groups/${groupId}/memory`, {
    method: 'POST',
    body: JSON.stringify({ note, ...(accountId != null ? { accountId } : {}) }),
  })
  return data.note
}

export async function deleteMaamGroupMemory(memoryId: number): Promise<void> {
  await request(`/memory/${memoryId}`, { method: 'DELETE' })
}

export interface MaamGroupTemplate {
  id: number
  name: string
  config: {
    name: string
    workflow: MaamGroup['workflow']
    maxRelayHops: number
    members: { accountId: number; role: string; instructions: string }[]
  }
  createdAt: string
}

export async function listMaamGroupTemplates(): Promise<MaamGroupTemplate[]> {
  const data = await request<{ templates: MaamGroupTemplate[] }>('/group-templates')
  return data.templates
}

export async function saveMaamGroupTemplate(groupId: number, name?: string): Promise<{ id: number }> {
  return request('/groups/' + groupId + '/save-template', { method: 'POST', body: JSON.stringify({ name }) })
}

export async function instantiateMaamGroupTemplate(templateId: number, name?: string): Promise<{ id: number }> {
  return request(`/group-templates/${templateId}/instantiate`, { method: 'POST', body: JSON.stringify({ name }) })
}

export async function deleteMaamGroupTemplate(templateId: number): Promise<void> {
  await request(`/group-templates/${templateId}`, { method: 'DELETE' })
}

export async function setMaamAccountAutoApprove(accountId: number, enabled: boolean): Promise<void> {
  await request(`/accounts/${accountId}/auto-approve`, { method: 'PATCH', body: JSON.stringify({ enabled }) })
}

export interface MaamAuditEntry { id: number; accountId: number | null; action: string; createdAt: string }

export async function listMaamApprovalLog(): Promise<MaamAuditEntry[]> {
  const data = await request<{ entries: MaamAuditEntry[] }>('/audit/recent')
  return data.entries
}

export interface MaamAttachmentRef {
  id: number
  name: string
  mime: string
  size: number
  url: string
}

export async function uploadMaamAttachment(file: File): Promise<MaamAttachmentRef> {
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  return request('/attachments', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, mime: file.type || 'application/octet-stream', dataBase64 }),
  })
}

export async function sendGroupMessage(
  groupId: number,
  prompt: string,
  workflow?: MaamGroup['workflow'],
  maxRelayHops?: number,
  attachmentIds?: number[],
  targetAccountId?: number,
  taskId?: number,
): Promise<{ runId: string }> {
  return request(`/groups/${groupId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ prompt, workflow, maxRelayHops, attachmentIds, targetAccountId, taskId }),
  })
}

export async function listMaamDirectMessages(accountId: number): Promise<MaamGroupMessage[]> {
  const data = await request<{ messages: MaamGroupMessage[] }>(`/direct/${accountId}/messages`)
  return data.messages
}

export async function sendDirectMessage(
  accountId: number,
  prompt: string,
  attachmentIds?: number[],
): Promise<{ runId: string }> {
  return request(`/direct/${accountId}/messages`, { method: 'POST', body: JSON.stringify({ prompt, attachmentIds }) })
}

export interface MaamRunEvent {
  type: string
  text?: string
  approvalId?: string
  accountId?: number
  alias?: string
  provider?: string
  /** Nomor urut event server — dedupe saat replay/reconnect. */
  seq?: number
}

/**
 * Baca stream satu run sampai event `done`. Bila koneksi putus di tengah
 * (proxy memotong SSE yang diam, restart server, jaringan HP turun-sesaat),
 * sambung ulang otomatis — server menempelkan ulang subscriber ke run yang
 * masih berjalan, atau langsung membalas done bila run sudah selesai.
 */
export async function streamMaamRun(
  runId: string,
  onEvent: (event: MaamRunEvent) => void,
  options?: { signal?: AbortSignal; idleTimeoutMs?: number },
): Promise<void> {
  let sawDone = false
  let lastSeq = 0
  const MAX_ATTEMPTS = 6
  const idleTimeoutMs = options?.idleTimeoutMs ?? 120_000
  for (let attempt = 0; attempt < MAX_ATTEMPTS && !sawDone; attempt++) {
    if (options?.signal?.aborted) throw new DOMException('Dihentikan pengguna', 'AbortError')
    const controller = new AbortController()
    const onExternalAbort = () => controller.abort()
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true })
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => controller.abort(), idleTimeoutMs)
    }
    try {
      armIdle()
      const res = await fetch(`${API}/stream/${runId}`, {
        headers: { Authorization: `Bearer ${useAuthStore.getState().token}` },
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const reader = res.body?.getReader()
      if (!reader) throw new Error('Stream balasan tidak tersedia dari server.')
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        armIdle()
        buffer += decoder.decode(value, { stream: true })
        const chunks = buffer.split('\n\n')
        buffer = chunks.pop() || ''
        for (const chunk of chunks) {
          const line = chunk.split('\n').find((l) => l.startsWith('data:'))
          if (!line) continue
          try {
            const ev = JSON.parse(line.slice(5).trim()) as MaamRunEvent
            // Replay server setelah reconnect tidak boleh menggandakan teks.
            if (typeof ev?.seq === 'number') {
              if (ev.seq <= lastSeq) continue
              lastSeq = ev.seq
            }
            if (ev?.type === 'done') sawDone = true
            onEvent(ev)
          } catch { /* abaikan */ }
        }
        if (sawDone) break
      }
      try { await reader.cancel() } catch { /* sudah tertutup */ }
    } catch (e) {
      if (options?.signal?.aborted) throw new DOMException('Dihentikan pengguna', 'AbortError')
      if (attempt === MAX_ATTEMPTS - 1) {
        throw new Error('Koneksi balasan terputus dan tidak bisa disambung ulang — periksa riwayat chat, lalu kirim ulang bila perlu.')
      }
    } finally {
      if (idleTimer) clearTimeout(idleTimer)
      options?.signal?.removeEventListener('abort', onExternalAbort)
    }
    if (!sawDone && attempt < MAX_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
  if (!sawDone) {
    throw new Error('Balasan berhenti sebelum selesai — periksa riwayat chat, lalu kirim ulang bila perlu.')
  }
}

export interface MaamProxyPool {
  id: number
  user_id: number
  name: string
  created_at: string
}

export async function listMaamProxyPools(): Promise<MaamProxyPool[]> {
  const data = await request<{ pools: MaamProxyPool[] }>('/proxy/pools')
  return data.pools
}

export async function createMaamProxyPool(name: string): Promise<{ id: number }> {
  return request('/proxy/pools', { method: 'POST', body: JSON.stringify({ name }) })
}

export async function addMaamProxyNode(poolId: number, url: string): Promise<void> {
  await request(`/proxy/pools/${poolId}/nodes`, { method: 'POST', body: JSON.stringify({ url }) })
}

export interface MaamProxyNode {
  id: number
  url: string
  fail_count: number
  cooldown_until: number
  latency_ms: number | null
}

export async function listMaamProxyPoolNodes(poolId: number): Promise<MaamProxyNode[]> {
  const data = await request<{ nodes: MaamProxyNode[] }>(`/proxy/pools/${poolId}`)
  return data.nodes
}

export async function deleteMaamProxyPool(poolId: number): Promise<void> {
  await request(`/proxy/pools/${poolId}`, { method: 'DELETE' })
}

export async function deleteMaamProxyNode(nodeId: number): Promise<void> {
  await request(`/proxy/nodes/${nodeId}`, { method: 'DELETE' })
}

export interface MaamProxyTestResult {
  ok: boolean
  exitIp?: string
  country?: string
  countryCode?: string
  latencyMs: number
  error?: string
}

/** Uji node proxy dari server: IP keluar, negara, latensi. */
export async function testMaamProxyNode(nodeId: number): Promise<MaamProxyTestResult> {
  return request<MaamProxyTestResult>(`/proxy/nodes/${nodeId}/test`, { method: 'POST' })
}

/** Ringkasan satu baris hasil uji proxy untuk UI. */
export function ringkasLokasiProxy(r: MaamProxyTestResult | undefined): string {
  if (!r) return ''
  if (!r.ok) return `Gagal${r.error ? `: ${r.error}` : ''}`
  const ip = r.exitIp || '?'
  const negara = r.countryCode || r.country || ''
  return `${ip}${negara ? ` · ${negara}` : ''} · ${r.latencyMs} ms`
}

export async function bindMaamAccountProxy(accountId: number, poolId: number | null): Promise<void> {
  await request(`/accounts/${accountId}/proxy`, { method: 'PATCH', body: JSON.stringify({ proxy_pool_id: poolId }) })
}

export interface MaamVpnTestResult extends MaamProxyTestResult {
  mode: 'direct' | 'proxy'
  note?: string
}

/** Uji IP keluar/negara akun sesuai VPN yang terpasang (tanpa membocorkan URL). */
export async function testMaamAccountVpn(accountId: number): Promise<MaamVpnTestResult> {
  return request<MaamVpnTestResult>(`/accounts/${accountId}/vpn-test`, { method: 'POST' })
}

// ── VPN WireGuard (Keamanan & Jaringan) ─────────────────────────────────────

export interface MaamVpnProfile {
  id: number
  name: string
  kind: 'wireguard'
  status: 'disconnected' | 'connected' | 'error'
  endpoint: string
  addresses: string[]
  allowedIps: string[]
  dns: string[]
  mtu: number | null
  socksPort: number | null
  exitIp: string
  countryCode: string
  lastError: string
  connectedAt: string | null
  createdAt: string
  hasConf: true
}

export interface MaamVpnTestOutcome {
  ok: boolean
  connected: boolean
  exitIp?: string
  country?: string
  countryCode?: string
  latencyMs: number
  error?: string
}

export async function listMaamVpnProfiles(): Promise<{ profiles: MaamVpnProfile[]; singbox: { available: boolean; bin: string } }> {
  return request('/vpn/profiles')
}

/** Simpan .conf WireGuard — server memvalidasi lalu menyimpannya terenkripsi. */
export async function saveMaamVpnProfile(name: string, conf: string): Promise<MaamVpnProfile> {
  const data = await request<{ profile: MaamVpnProfile }>('/vpn/profiles', { method: 'POST', body: JSON.stringify({ name, conf }) })
  return data.profile
}

export async function deleteMaamVpnProfile(id: number): Promise<void> {
  await request(`/vpn/profiles/${id}`, { method: 'DELETE' })
}

export async function connectMaamVpnProfile(id: number): Promise<MaamVpnProfile> {
  const data = await request<{ profile: MaamVpnProfile }>(`/vpn/profiles/${id}/connect`, { method: 'POST' })
  return data.profile
}

export async function disconnectMaamVpnProfile(id: number): Promise<MaamVpnProfile> {
  const data = await request<{ profile: MaamVpnProfile }>(`/vpn/profiles/${id}/disconnect`, { method: 'POST' })
  return data.profile
}

export async function testMaamVpnProfile(id: number): Promise<MaamVpnTestOutcome> {
  return request<MaamVpnTestOutcome>(`/vpn/profiles/${id}/test`, { method: 'POST' })
}

export async function bindMaamAccountVpn(accountId: number, profileId: number | null): Promise<void> {
  await request(`/accounts/${accountId}/vpn`, { method: 'PATCH', body: JSON.stringify({ vpn_profile_id: profileId }) })
}

export async function resolveMaamRunApproval(
  runId: string,
  approvalId: string,
  decision: 'approve' | 'reject',
): Promise<void> {
  await request(`/runs/${runId}/approval`, { method: 'POST', body: JSON.stringify({ approvalId, decision }) })
}

export async function exportMaamSyncBundle(passphrase: string, includeProxy = false): Promise<{ filename: string; bundle: string }> {
  return request('/sync/export', { method: 'POST', body: JSON.stringify({ passphrase, includeProxy }) })
}

export async function importMaamSyncBundle(passphrase: string, bundle: string): Promise<{
  accounts: number
  groups: number
  conflicts: string[]
}> {
  return request('/sync/import', { method: 'POST', body: JSON.stringify({ passphrase, bundle }) })
}

export async function exportGroupMarkdown(groupId: number): Promise<void> {
  const res = await fetch(`${API}/groups/${groupId}/export.md`, {
    headers: { Authorization: `Bearer ${useAuthStore.getState().token}` },
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw maamErrorFromResponse(res.status, data)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `maam-group-${groupId}.md`
  a.click()
  // Revoke ditunda: revoke langsung bisa menggagalkan unduhan di sebagian browser.
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/**
 * Minta cookie akses staging grup lewat fetch ber-Bearer. Link/iframe biasa
 * tidak bisa mengirim header Authorization (token di localStorage), jadi
 * href langsung ke /api/maam/groups/:id/staging selalu 401. Setelah cookie
 * HttpOnly terpasang, iframe/tab cukup membuka /staging/:id/ langsung.
 */
export async function authorizeMaamStaging(groupId: number): Promise<string> {
  const res = await fetch(`${API}/groups/${groupId}/staging?format=json`, {
    headers: { Authorization: `Bearer ${useAuthStore.getState().token}` },
    credentials: 'include',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw maamErrorFromResponse(res.status, data)
  }
  // Server menentukan URL-nya: path satu-origin (cookie terpasang) atau
  // URL origin staging terpisah ber-token bila dikonfigurasi operator.
  return typeof data?.url === 'string' && data.url ? data.url : `/staging/${groupId}/`
}

/** Mulai login OAuth Dot/ChatGPT untuk akun yang sudah dibuat. */
export async function startMaamDotOAuth(accountId: number): Promise<string> {
  const data = await request<{ url: string }>(`/oauth/dot/start?account_id=${accountId}&format=json`)
  return data.url
}
