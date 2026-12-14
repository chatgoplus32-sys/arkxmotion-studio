import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'

ensureMaamTables()

export type MaamWorkflow = 'parallel' | 'review' | 'a2a_relay' | 'route'

export interface GroupMemberDetail {
  accountId: number
  role: string
  instructions: string
}

export interface GroupRecord {
  id: number
  user_id: number
  name: string
  workflow: MaamWorkflow
  max_relay_hops: number
  /** Batas total karakter keluaran satu run (guard biaya); 0 = tanpa batas. */
  max_run_chars?: number
  /** Maks run per hari untuk tim ini (0 = tanpa batas). */
  daily_run_limit?: number
  /** Jeda anggota bila kuota provider >= persen ini (0 = aturan akun/100%). */
  quota_pause_percent?: number
  /** 1 = run a2a yang selesai dengan handoff otomatis membuat run lanjutan. */
  auto_chain?: number
  /** Maks kedalaman rantai otomatis. */
  auto_chain_max?: number
  /** 1 = lanjutan hanya dibuat sebagai tugas, menunggu owner menjalankannya. */
  auto_chain_approval?: number
  created_at: string
  updated_at: string
  members: number[]
  memberDetails: GroupMemberDetail[]
}

/**
 * Batas karakter keluaran per run: 0 = tanpa batas, selain itu dijepit
 * [5.000, 2.000.000]. Default 60.000 bila tidak diisi.
 */
export function clampMaxRunChars(value: unknown, fallback = 60000): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return fallback
  if (n === 0) return 0
  return Math.max(5000, Math.min(2_000_000, Math.round(n)))
}

function owned(userId: number, groupId: number): GroupRecord {
  const row = db.prepare('SELECT * FROM maam_groups WHERE id = ? AND user_id = ?')
    .get(groupId, userId) as Omit<GroupRecord, 'members' | 'memberDetails'> | undefined
  if (!row) throw new Error('not found')
  const details = db.prepare(
    'SELECT account_id, role, instructions FROM maam_group_members WHERE group_id = ? AND user_id = ? ORDER BY id ASC',
  ).all(groupId, userId) as { account_id: number; role: string; instructions: string }[]
  return {
    ...row,
    workflow: row.workflow as MaamWorkflow,
    members: details.map((d) => d.account_id),
    memberDetails: details.map((d) => ({
      accountId: d.account_id,
      role: d.role || '',
      instructions: d.instructions || '',
    })),
  }
}

export async function createMaamGroup(
  userId: number,
  input: {
    name: string
    memberAccountIds?: number[]
    members?: { accountId: number; role?: string; instructions?: string }[]
    workflow?: MaamWorkflow
    maxRelayHops?: number
    maxRunChars?: number
    dailyRunLimit?: number
    quotaPausePercent?: number
    autoChain?: boolean
    autoChainMax?: number
    autoChainApproval?: boolean
  },
): Promise<{ id: number }> {
  const result = db.prepare(
    `INSERT INTO maam_groups (user_id, name, workflow, max_relay_hops, max_run_chars, daily_run_limit, quota_pause_percent, auto_chain, auto_chain_max, auto_chain_approval) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    String(input.name || 'Grup').slice(0, 100),
    input.workflow || 'parallel',
    input.maxRelayHops ?? 2,
    clampMaxRunChars(input.maxRunChars),
    Math.max(0, Math.min(1000, Number(input.dailyRunLimit) || 0)),
    Math.max(0, Math.min(100, Number(input.quotaPausePercent) || 0)),
    input.autoChain ? 1 : 0,
    Math.max(0, Math.min(10, Number(input.autoChainMax) || 3)),
    input.autoChainApproval ? 1 : 0,
  )
  const id = Number(result.lastInsertRowid)
  const insertMember = db.prepare(
    'INSERT INTO maam_group_members (user_id, group_id, account_id, role, instructions) VALUES (?, ?, ?, ?, ?)',
  )
  const detailList: { accountId: number; role?: string; instructions?: string }[] = input.members && input.members.length > 0
    ? input.members
    : (input.memberAccountIds || []).map((accountId) => ({ accountId: Number(accountId) }))
  db.transaction(() => {
    for (const m of detailList) {
      insertMember.run(
        userId, id, Number(m.accountId),
        String(m.role || '').slice(0, 80),
        String(m.instructions || '').slice(0, 2000),
      )
    }
  })()
  return { id }
}

export async function listMaamGroups(userId: number): Promise<GroupRecord[]> {
  const rows = db.prepare('SELECT * FROM maam_groups WHERE user_id = ? ORDER BY id DESC')
    .all(userId) as Omit<GroupRecord, 'members'>[]
  return rows.map((r) => owned(userId, r.id))
}

export async function updateMaamWorkflow(
  userId: number,
  groupId: number,
  workflow: MaamWorkflow,
  maxRelayHops: number,
): Promise<void> {
  owned(userId, groupId)
  const result = db.prepare(
    `UPDATE maam_groups SET workflow = ?, max_relay_hops = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(workflow, Math.max(1, Math.min(3, maxRelayHops)), groupId, userId)
  if (result.changes === 0) throw new Error('not found')
}

/**
 * Edit grup yang sudah dibuat: nama, workflow, maks hop, dan/atau susunan
 * anggota (peran + instruksi tetap per anggota). Bila `members` dikirim,
 * daftar anggota DIGANTI utuh di dalam transaksi yang sama dengan update grup
 * — tidak pernah setengah jadi. Riwayat pesan tidak disentuh.
 */
export async function updateMaamGroup(
  userId: number,
  groupId: number,
  input: {
    name?: string
    workflow?: MaamWorkflow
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
  owned(userId, groupId)
  const sets: string[] = []
  const values: unknown[] = []
  if (input.name !== undefined) {
    const name = String(input.name).trim().slice(0, 100)
    if (!name) throw new Error('Nama grup tidak boleh kosong')
    sets.push('name = ?'); values.push(name)
  }
  if (input.workflow !== undefined) { sets.push('workflow = ?'); values.push(input.workflow) }
  if (input.maxRelayHops !== undefined) { sets.push('max_relay_hops = ?'); values.push(Math.max(1, Math.min(3, Number(input.maxRelayHops) || 2))) }
  if (input.maxRunChars !== undefined) { sets.push('max_run_chars = ?'); values.push(clampMaxRunChars(input.maxRunChars)) }
  if (input.dailyRunLimit !== undefined) { sets.push('daily_run_limit = ?'); values.push(Math.max(0, Math.min(1000, Number(input.dailyRunLimit) || 0))) }
  if (input.quotaPausePercent !== undefined) { sets.push('quota_pause_percent = ?'); values.push(Math.max(0, Math.min(100, Number(input.quotaPausePercent) || 0))) }
  if (input.autoChain !== undefined) { sets.push('auto_chain = ?'); values.push(input.autoChain ? 1 : 0) }
  if (input.autoChainMax !== undefined) { sets.push('auto_chain_max = ?'); values.push(Math.max(0, Math.min(10, Number(input.autoChainMax) || 3))) }
  if (input.autoChainApproval !== undefined) { sets.push('auto_chain_approval = ?'); values.push(input.autoChainApproval ? 1 : 0) }

  const memberList = input.members
    ? input.members
        .map((m) => ({ accountId: Number(m.accountId), role: String(m.role || '').slice(0, 80), instructions: String(m.instructions || '').slice(0, 2000) }))
        .filter((m) => Number.isInteger(m.accountId) && m.accountId > 0)
    : undefined
  if (memberList && memberList.length === 0) throw new Error('Grup harus punya minimal satu anggota')

  db.transaction(() => {
    if (sets.length > 0) {
      db.prepare(`UPDATE maam_groups SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`)
        .run(...values, groupId, userId)
    }
    if (memberList) {
      db.prepare('DELETE FROM maam_group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId)
      const ins = db.prepare('INSERT INTO maam_group_members (user_id, group_id, account_id, role, instructions) VALUES (?, ?, ?, ?, ?)')
      for (const m of memberList) ins.run(userId, groupId, m.accountId, m.role, m.instructions)
    }
  })()
}

/**
 * Riwayat chat langsung ke satu akun (group_id NULL, account_id terisi di
 * kedua peran agar bisa difilter per akun).
 */
export async function listMaamDirectMessages(
  userId: number,
  accountId: number,
  limit = 200,
): Promise<GroupMessageRecord[]> {
  const ownedRow = db.prepare('SELECT id FROM maam_accounts WHERE id = ? AND user_id = ?').get(accountId, userId)
  if (!ownedRow) throw new Error('not found')
  const rows = db.prepare(
    'SELECT id, account_id, role, text, created_at FROM maam_messages WHERE user_id = ? AND group_id IS NULL AND account_id = ? ORDER BY id ASC LIMIT ?',
  ).all(userId, accountId, Math.max(1, Math.min(500, Math.floor(limit) || 200))) as {
    id: number; account_id: number | null; role: string; text: string; created_at: string
  }[]
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    role: (r.role === 'agent' ? 'agent' : 'user') as GroupMessageRecord['role'],
    text: r.text,
    createdAt: r.created_at,
  }))
}

export interface GroupMessageRecord {
  id: number
  accountId: number | null
  role: 'user' | 'agent'
  text: string
  createdAt: string
}

/** Riwayat pesan grup (lama->baru) untuk tampilan chat. Grup wajib milik user. */
export async function listMaamGroupMessages(
  userId: number,
  groupId: number,
  limit = 200,
): Promise<GroupMessageRecord[]> {
  owned(userId, groupId)
  const rows = db.prepare(
    'SELECT id, account_id, role, text, created_at FROM maam_messages WHERE user_id = ? AND group_id = ? ORDER BY id ASC LIMIT ?',
  ).all(userId, groupId, Math.max(1, Math.min(500, Math.floor(limit) || 200))) as {
    id: number; account_id: number | null; role: string; text: string; created_at: string
  }[]
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    role: (r.role === 'agent' ? 'agent' : 'user') as GroupMessageRecord['role'],
    text: r.text,
    createdAt: r.created_at,
  }))
}

/** Hapus grup beserta anggota, riwayat pesan, dan catatan run-nya. */
export async function deleteMaamGroup(userId: number, groupId: number): Promise<void> {
  owned(userId, groupId)
  db.transaction(() => {
    // Anak grup dihapus lebih dulu (FK): tanpa ini transaksi gagal total
    // begitu grup punya tugas/memori/jadwal/file/run-usage.
    const hapus = (sql: string) => { try { db.prepare(sql).run(groupId, userId) } catch { /* tabel lama boleh belum ada */ } }
    hapus('DELETE FROM maam_group_files WHERE group_id = ? AND user_id = ?')
    hapus('DELETE FROM maam_group_schedules WHERE group_id = ? AND user_id = ?')
    hapus('DELETE FROM maam_group_tasks WHERE group_id = ? AND user_id = ?')
    hapus('DELETE FROM maam_group_memory WHERE group_id = ? AND user_id = ?')
    hapus('DELETE FROM maam_run_usage WHERE group_id = ? AND user_id = ?')
    hapus('DELETE FROM maam_group_runs WHERE group_id = ? AND user_id = ?')
    db.prepare('DELETE FROM maam_group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId)
    db.prepare('DELETE FROM maam_messages WHERE group_id = ? AND user_id = ?').run(groupId, userId)
    db.prepare('DELETE FROM maam_groups WHERE id = ? AND user_id = ?').run(groupId, userId)
  })()
}

// ── Papan tugas tim ────────────────────────────────────────────────────────

export type GroupTaskStatus = 'todo' | 'doing' | 'review' | 'done'

export interface GroupTask {
  id: number
  groupId: number
  title: string
  detail: string
  status: GroupTaskStatus
  assigneeAccountId: number | null
  /** Tugas ini baru boleh dikerjakan setelah tugas itu selesai. */
  dependsOn: number | null
  createdAt: string
  updatedAt: string
}

interface TaskRow {
  id: number; group_id: number; title: string; detail: string; status: string
  assignee_account_id: number | null; depends_on: number | null; created_at: string; updated_at: string
}
const taskOf = (r: TaskRow): GroupTask => ({
  id: r.id, groupId: r.group_id, title: r.title, detail: r.detail,
  status: r.status as GroupTaskStatus,
  assigneeAccountId: r.assignee_account_id == null ? null : Number(r.assignee_account_id),
  dependsOn: r.depends_on == null ? null : Number(r.depends_on),
  createdAt: r.created_at, updatedAt: r.updated_at,
})

/** Pastikan tugas ketergantungan milik user & grup yang sama. */
function validasiDependensi(userId: number, groupId: number, dependsOn: number | null | undefined): number | null {
  if (dependsOn === null || dependsOn === undefined) return null
  const dep = Number(dependsOn)
  if (!Number.isInteger(dep) || dep <= 0) throw new Error('Tugas ketergantungan tidak valid')
  const ada = db.prepare('SELECT 1 FROM maam_group_tasks WHERE id = ? AND user_id = ? AND group_id = ?').get(dep, userId, groupId)
  if (!ada) throw new Error('Tugas ketergantungan tidak ditemukan di grup ini')
  return dep
}

export async function listGroupTasks(userId: number, groupId: number): Promise<GroupTask[]> {
  owned(userId, groupId)
  const rows = db.prepare(
    "SELECT * FROM maam_group_tasks WHERE user_id = ? AND group_id = ? ORDER BY CASE status WHEN 'doing' THEN 0 WHEN 'review' THEN 1 WHEN 'todo' THEN 2 ELSE 3 END, id DESC",
  ).all(userId, groupId) as TaskRow[]
  return rows.map(taskOf)
}

export async function createGroupTask(
  userId: number,
  groupId: number,
  input: { title: string; detail?: string; assigneeAccountId?: number | null; dependsOn?: number | null },
): Promise<GroupTask> {
  owned(userId, groupId)
  const title = String(input.title || '').trim().slice(0, 200)
  if (!title) throw new Error('Judul tugas wajib diisi')
  const dependsOn = validasiDependensi(userId, groupId, input.dependsOn)
  const r = db.prepare(
    'INSERT INTO maam_group_tasks (user_id, group_id, title, detail, assignee_account_id, depends_on) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, groupId, title, String(input.detail || '').slice(0, 2000), input.assigneeAccountId ?? null, dependsOn)
  return taskOf(db.prepare('SELECT * FROM maam_group_tasks WHERE id = ?').get(Number(r.lastInsertRowid)) as TaskRow)
}

export async function updateGroupTask(
  userId: number,
  taskId: number,
  patch: { title?: string; detail?: string; status?: GroupTaskStatus; assigneeAccountId?: number | null; dependsOn?: number | null },
): Promise<GroupTask> {
  const row = db.prepare('SELECT * FROM maam_group_tasks WHERE id = ? AND user_id = ?').get(taskId, userId) as TaskRow | undefined
  if (!row) throw new Error('not found')
  const sets: string[] = []
  const values: unknown[] = []
  if (patch.title !== undefined) {
    const title = String(patch.title).trim().slice(0, 200)
    if (!title) throw new Error('Judul tugas wajib diisi')
    sets.push('title = ?'); values.push(title)
  }
  if (patch.detail !== undefined) { sets.push('detail = ?'); values.push(String(patch.detail).slice(0, 2000)) }
  if (patch.status !== undefined) {
    if (!['todo', 'doing', 'review', 'done'].includes(patch.status)) throw new Error('Status tugas tidak valid')
    // Ketergantungan ditegakkan di server: tugas yang belum selesai
    // menghalangi tugas ini masuk doing/review/done.
    const dep = row.depends_on
    if (dep != null && patch.status !== 'todo') {
      const induk = db.prepare('SELECT status FROM maam_group_tasks WHERE id = ? AND user_id = ?').get(Number(dep), userId) as { status: string } | undefined
      if (!induk || induk.status !== 'done') {
        throw new Error(`Tugas ini menunggu tugas #${dep} selesai dulu`)
      }
    }
    sets.push('status = ?'); values.push(patch.status)
  }
  if (patch.assigneeAccountId !== undefined) { sets.push('assignee_account_id = ?'); values.push(patch.assigneeAccountId) }
  if (patch.dependsOn !== undefined) {
    const dep = validasiDependensi(userId, row.group_id, patch.dependsOn)
    if (dep === taskId) throw new Error('Tugas tidak boleh bergantung pada dirinya sendiri')
    // Cegah siklus: telusuri rantai ketergantungan calon induk.
    let walk = dep
    for (let i = 0; walk != null && i < 50; i++) {
      if (walk === taskId) throw new Error('Ketergantungan melingkar tidak diizinkan')
      const next = db.prepare('SELECT depends_on FROM maam_group_tasks WHERE id = ? AND user_id = ?').get(walk, userId) as { depends_on: number | null } | undefined
      walk = next?.depends_on == null ? null : Number(next.depends_on)
    }
    sets.push('depends_on = ?'); values.push(dep)
  }
  if (sets.length > 0) {
    db.prepare(`UPDATE maam_group_tasks SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`)
      .run(...values, taskId, userId)
  }
  return taskOf(db.prepare('SELECT * FROM maam_group_tasks WHERE id = ?').get(taskId) as TaskRow)
}

export async function deleteGroupTask(userId: number, taskId: number): Promise<void> {
  db.transaction(() => {
    const r = db.prepare('DELETE FROM maam_group_tasks WHERE id = ? AND user_id = ?').run(taskId, userId)
    if (r.changes === 0) throw new Error('not found')
    // Tugas yang menunggu tugas ini dilepas, bukan ikut terhapus.
    db.prepare('UPDATE maam_group_tasks SET depends_on = NULL WHERE depends_on = ? AND user_id = ?').run(taskId, userId)
  })()
}

// ── Riwayat run ────────────────────────────────────────────────────────────

export interface GroupRunUsage { accountId: number; chars: number }

export interface GroupRun {
  id: number
  groupId: number
  status: string
  workflow: string
  promptPreview: string
  error: string
  taskId: number | null
  createdAt: string
  updatedAt: string
  /** Ringkasan terminal: status · jumlah agen · total karakter. */
  summary: string
  /** Pemakaian karakter per agen pada run ini (laporan biaya tim). */
  usage: GroupRunUsage[]
  totalChars: number
}

export async function listGroupRuns(userId: number, groupId: number, limit = 50): Promise<GroupRun[]> {
  owned(userId, groupId)
  const rows = db.prepare(
    'SELECT id, group_id, status, workflow, prompt_preview, error, task_id, summary, created_at, updated_at FROM maam_group_runs WHERE user_id = ? AND group_id = ? ORDER BY id DESC LIMIT ?',
  ).all(userId, groupId, Math.max(1, Math.min(200, limit))) as Array<{
    id: number; group_id: number; status: string; workflow: string; prompt_preview: string; error: string
    task_id: number | null; summary: string; created_at: string; updated_at: string
  }>

  // Pemakaian per agen untuk run-run ini (satu query, bukan N+1).
  const usageByRun = new Map<number, GroupRunUsage[]>()
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id)
    const usageRows = db.prepare(
      `SELECT run_id, account_id, SUM(chars) AS chars FROM maam_run_usage
       WHERE user_id = ? AND run_id IN (${ids.map(() => '?').join(', ')})
       GROUP BY run_id, account_id ORDER BY run_id, chars DESC`,
    ).all(userId, ...ids) as Array<{ run_id: number; account_id: number; chars: number }>
    for (const u of usageRows) {
      usageByRun.set(u.run_id, [...(usageByRun.get(u.run_id) || []), { accountId: u.account_id, chars: Number(u.chars) || 0 }])
    }
  }

  return rows.map((r) => {
    const usage = usageByRun.get(r.id) || []
    return {
      id: r.id, groupId: r.group_id, status: r.status, workflow: r.workflow || '',
      promptPreview: r.prompt_preview || '', error: r.error || '',
      taskId: r.task_id == null ? null : Number(r.task_id),
      summary: r.summary || '',
      createdAt: r.created_at, updatedAt: r.updated_at,
      usage, totalChars: usage.reduce((n, u) => n + u.chars, 0),
    }
  })
}

// ── Memori tim ────────────────────────────────────────────────────────────

export interface GroupMemory { id: number; groupId: number; /** NULL = memori tim; angka = milik anggota. */ accountId: number | null; note: string; createdAt: string }

export async function listGroupMemory(userId: number, groupId: number): Promise<GroupMemory[]> {
  owned(userId, groupId)
  const rows = db.prepare('SELECT id, group_id, account_id, note, created_at FROM maam_group_memory WHERE user_id = ? AND group_id = ? ORDER BY id ASC')
    .all(userId, groupId) as Array<{ id: number; group_id: number; account_id: number | null; note: string; created_at: string }>
  return rows.map((r) => ({ id: r.id, groupId: r.group_id, accountId: r.account_id == null ? null : Number(r.account_id), note: r.note, createdAt: r.created_at }))
}

export async function addGroupMemory(userId: number, groupId: number, noteRaw: string, accountId?: number | null): Promise<GroupMemory> {
  owned(userId, groupId)
  const note = String(noteRaw || '').trim().slice(0, 2000)
  if (!note) throw new Error('Catatan memori kosong')
  const acc = accountId == null ? null : Number(accountId)
  if (acc !== null) {
    const milik = db.prepare('SELECT 1 FROM maam_group_members WHERE group_id = ? AND user_id = ? AND account_id = ?').get(groupId, userId, acc)
    if (!milik) throw new Error('Akun bukan anggota grup ini')
  }
  const r = db.prepare('INSERT INTO maam_group_memory (user_id, group_id, account_id, note) VALUES (?, ?, ?, ?)').run(userId, groupId, acc, note)
  return { id: Number(r.lastInsertRowid), groupId, accountId: acc, note, createdAt: new Date().toISOString() }
}

export async function deleteGroupMemory(userId: number, memoryId: number): Promise<void> {
  const r = db.prepare('DELETE FROM maam_group_memory WHERE id = ? AND user_id = ?').run(memoryId, userId)
  if (r.changes === 0) throw new Error('not found')
}

/** Teks memori tim untuk konteks otomatis di setiap run ('' bila kosong). */
export function groupMemoryForPrompt(userId: number, groupId: number, maxChars = 4000): string {
  const rows = db.prepare('SELECT note FROM maam_group_memory WHERE user_id = ? AND group_id = ? AND account_id IS NULL ORDER BY id ASC')
    .all(userId, groupId) as { note: string }[]
  if (rows.length === 0) return ''
  const text = rows.map((r, i) => `${i + 1}. ${r.note}`).join('\n')
  return text.slice(0, maxChars)
}

/** Memori pribadi satu anggota ('' bila kosong) — ikut hanya di prompt agen itu. */
export function memberMemoryForPrompt(userId: number, groupId: number, accountId: number, maxChars = 2000): string {
  const rows = db.prepare('SELECT note FROM maam_group_memory WHERE user_id = ? AND group_id = ? AND account_id = ? ORDER BY id ASC')
    .all(userId, groupId, accountId) as { note: string }[]
  if (rows.length === 0) return ''
  const text = rows.map((r, i) => `${i + 1}. ${r.note}`).join('\n')
  return text.slice(0, maxChars)
}

// ── Template tim ──────────────────────────────────────────────────────────

export interface GroupTemplateConfig {
  name: string
  workflow: MaamWorkflow
  maxRelayHops: number
  members: { accountId: number; role: string; instructions: string }[]
}

export interface GroupTemplate { id: number; name: string; config: GroupTemplateConfig; createdAt: string }

export async function saveGroupAsTemplate(userId: number, groupId: number, nameRaw?: string): Promise<{ id: number }> {
  const g = owned(userId, groupId)
  const name = String(nameRaw || g.name || 'Template Tim').trim().slice(0, 100) || 'Template Tim'
  const config: GroupTemplateConfig = {
    name: g.name,
    workflow: g.workflow,
    maxRelayHops: g.max_relay_hops,
    members: g.memberDetails.map((m) => ({ accountId: m.accountId, role: m.role, instructions: m.instructions })),
  }
  const r = db.prepare('INSERT INTO maam_group_templates (user_id, name, config) VALUES (?, ?, ?)')
    .run(userId, name, JSON.stringify(config))
  return { id: Number(r.lastInsertRowid) }
}

export async function listGroupTemplates(userId: number): Promise<GroupTemplate[]> {
  const rows = db.prepare('SELECT id, name, config, created_at FROM maam_group_templates WHERE user_id = ? ORDER BY id DESC')
    .all(userId) as Array<{ id: number; name: string; config: string; created_at: string }>
  return rows.map((r) => {
    let config: GroupTemplateConfig = { name: r.name, workflow: 'route', maxRelayHops: 2, members: [] }
    try { config = { ...config, ...JSON.parse(r.config) } } catch { /* config rusak -> default */ }
    return { id: r.id, name: r.name, config, createdAt: r.created_at }
  })
}

export async function instantiateGroupTemplate(userId: number, templateId: number, nameOverride?: string): Promise<{ id: number }> {
  const row = db.prepare('SELECT id, name, config FROM maam_group_templates WHERE id = ? AND user_id = ?').get(templateId, userId) as
    | { id: number; name: string; config: string }
    | undefined
  if (!row) throw new Error('not found')
  let config: GroupTemplateConfig = { name: row.name, workflow: 'route', maxRelayHops: 2, members: [] }
  try { config = { ...config, ...JSON.parse(row.config) } } catch { /* pakai default */ }
  const validMembers = config.members.filter((m) =>
    db.prepare('SELECT 1 FROM maam_accounts WHERE id = ? AND user_id = ?').get(m.accountId, userId),
  )
  if (validMembers.length === 0) throw new Error('Tidak ada anggota template yang masih menjadi akun Anda')
  return createMaamGroup(userId, {
    name: String(nameOverride || config.name || row.name).slice(0, 100),
    members: validMembers,
    workflow: config.workflow,
    maxRelayHops: config.maxRelayHops,
  })
}

export async function deleteGroupTemplate(userId: number, templateId: number): Promise<void> {
  const r = db.prepare('DELETE FROM maam_group_templates WHERE id = ? AND user_id = ?').run(templateId, userId)
  if (r.changes === 0) throw new Error('not found')
}

export async function appendMaamMessage(
  userId: number,
  groupId: number | null,
  accountId: number | null,
  role: 'user' | 'agent',
  text: string,
): Promise<number> {
  if (groupId) owned(userId, groupId)
  const result = db.prepare(
    'INSERT INTO maam_messages (user_id, group_id, account_id, role, text) VALUES (?, ?, ?, ?, ?)',
  ).run(userId, groupId, accountId, role, text)
  return Number(result.lastInsertRowid)
}
