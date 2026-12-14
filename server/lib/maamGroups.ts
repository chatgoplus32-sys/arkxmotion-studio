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
  created_at: string
  updated_at: string
  members: number[]
  memberDetails: GroupMemberDetail[]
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
  },
): Promise<{ id: number }> {
  const result = db.prepare(
    `INSERT INTO maam_groups (user_id, name, workflow, max_relay_hops) VALUES (?, ?, ?, ?)`,
  ).run(userId, String(input.name || 'Grup').slice(0, 100), input.workflow || 'parallel', input.maxRelayHops ?? 2)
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
    db.prepare('DELETE FROM maam_group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId)
    db.prepare('DELETE FROM maam_messages WHERE group_id = ? AND user_id = ?').run(groupId, userId)
    try {
      db.prepare('DELETE FROM maam_group_runs WHERE group_id = ? AND user_id = ?').run(groupId, userId)
    } catch { /* tabel run boleh belum ada di DB lama */ }
    db.prepare('DELETE FROM maam_groups WHERE id = ? AND user_id = ?').run(groupId, userId)
  })()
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
