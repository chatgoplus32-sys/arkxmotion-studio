import { randomUUID } from 'node:crypto'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { appendMaamMessage, createGroupTask, groupMemoryForPrompt, memberMemoryForPrompt, type GroupRecord } from './maamGroups.js'
import { groupFilesForPrompt } from './maamGroupFiles.js'
import { createNotification } from './notifications.js'
import { infoRepoUntukPrompt, simpanArtefakAgen, simpanHasilAgen } from './maamRepo.js'
import { pasangStaging } from './maamStaging.js'
import { getMaamAccountRow, getMaamCredentials, maamAudit } from './maamAccounts.js'
import { beritahuRunGrup } from './maamNotify.js'
import { protocolFor as defaultProtocolFor, type MaamProtocol } from './maamProtocols/index.js'
import type { MaamAccount, MaamCredential, MaamEvent, MaamProvider } from './maamTypes.js'

ensureMaamTables()

export interface OrchestratorDeps {
  protocolFor?: (provider: MaamProvider) => MaamProtocol
  getCredentials?: (userId: number, accountId: number) => Promise<MaamCredential>
  appendMessage?: (userId: number, groupId: number | null, accountId: number | null, role: 'user' | 'agent', text: string) => Promise<number>
}

export interface OrchestratorAttachment {
  name: string
  url: string
  id?: number
  mime?: string
}

export interface GroupRunOptions {
  deps?: OrchestratorDeps
  workflow?: 'parallel' | 'review' | 'a2a_relay' | 'route'
  maxRelayHops?: number
  attachments?: OrchestratorAttachment[]
  /** Target satu anggota saja (chip @anggota) — abaikan workflow, tetap tercatat di riwayat grup. */
  targetAccountId?: number
  /** Override batas waktu total run (test). Default RUN_TIMEOUT_MS. */
  runTimeoutMs?: number
  /** Tugas papan yang dijalankan run ini: statusnya diperbarui server. */
  taskId?: number
  /** Kedalaman rantai otomatis (0 = run biasa); dibatasi auto_chain_max grup. */
  chainDepth?: number
  /** Untuk estafet: mulai dari anggota ini, bukan anggota pertama. */
  mulaiDariAccountId?: number
  /** Agen yang sudah jalan di rantai otomatis sebelumnya (anti putaran balik). */
  chainUsedIds?: number[]
  /** Tugas asli dari run pertama — supaya prompt lanjutan tidak berlapis. */
  chainTask?: string
}

function withAttachments(prompt: string, attachments?: { name: string; url: string }[]): string {
  if (!attachments || attachments.length === 0) return prompt
  const list = attachments.map((a) => `  - ${a.name} — ${a.url}`).join('\n')
  return `${prompt}\n\n[Lampiran dari owner:]\n${list}`
}

interface RunSubscriber {
  cb: (e: MaamEvent) => void
  queue: MaamEvent[]
  scheduled: boolean
}

const listeners = new Map<string, Set<RunSubscriber>>()
const finishedRuns = new Set<string>()
const runOwners = new Map<string, number>()

function flushSubscriber(runId: string, sub: RunSubscriber): void {
  if (sub.scheduled) return
  sub.scheduled = true
  queueMicrotask(() => {
    sub.scheduled = false
    const set = listeners.get(runId)
    while (sub.queue.length > 0) {
      if (!set?.has(sub)) { sub.queue.length = 0; return }
      const ev = sub.queue.shift()!
      try {
        sub.cb(ev)
      } catch {
        set.delete(sub)
        sub.queue.length = 0
        return
      }
    }
  })
}
/**
 * Buffer event per run (dengan nomor urut) agar subscriber yang bergabung
 * terlambat / menyambung ulang setelah putus menerima ulang event yang
 * terlewat — tanpa ini, reconnect hanya menerima event mendatang dan
 * ekor balasan bisa hilang dari UI.
 */
const runEvents = new Map<string, MaamEvent[]>()
const runSeq = new Map<string, number>()
const MAX_EVENTS_PER_RUN = 1000
const RUN_RETENTION_MS = 10 * 60_000

function emit(runId: string, event: MaamEvent): void {
  const seq = (runSeq.get(runId) || 0) + 1
  runSeq.set(runId, seq)
  const stamped: MaamEvent = { ...event, seq }
  const buf = runEvents.get(runId) || []
  buf.push(stamped)
  if (buf.length > MAX_EVENTS_PER_RUN) buf.splice(0, buf.length - MAX_EVENTS_PER_RUN)
  runEvents.set(runId, buf)
  if (event.type === 'done') {
    finishedRuns.add(runId)
    const timer = setTimeout(() => {
      runEvents.delete(runId)
      runSeq.delete(runId)
      finishedRuns.delete(runId)
      runOwners.delete(runId)
      listeners.delete(runId)
    }, RUN_RETENTION_MS)
    if (typeof timer.unref === 'function') timer.unref()
  }
  for (const sub of [...(listeners.get(runId) || [])]) {
    sub.queue.push(stamped)
    flushSubscriber(runId, sub)
  }
}

/** Pastikan run (bila pemiliknya diketahui) milik user ini — dipakai route
 *  SSE untuk memeriksa SEBELUM header respons dikirim. */
export function assertRunOwner(runId: string, userId: number): void {
  const owner = runOwners.get(runId)
  if (owner !== undefined && owner !== userId) throw new Error('forbidden')
}

export function subscribeRun(
  runId: string,
  cb: (e: MaamEvent) => void,
  userId?: number,
): () => void {
  const owner = runOwners.get(runId)
  if (userId !== undefined) assertRunOwner(runId, userId)
  const set = listeners.get(runId) || new Set<RunSubscriber>()
  const snapshot = [...(runEvents.get(runId) || [])]
  const sub: RunSubscriber = { cb, queue: snapshot, scheduled: false }
  set.add(sub)
  listeners.set(runId, set)
  // Putar ulang event yang sudah terjadi sebelum subscriber ini bergabung.
  // Pengiriman lewat microtask (bukan sinkron di dalam subscribeRun) agar
  // pemanggil sempat memegang handle unsubscribe sebelum callback pertama.
  if (!snapshot.some((e) => e.type === 'done') && (finishedRuns.has(runId) || owner === undefined)) {
    sub.queue.push({ type: 'done', at: Date.now() })
  }
  flushSubscriber(runId, sub)
  return () => { set.delete(sub); sub.queue.length = 0 }
}

function groupOf(userId: number, groupId: number): GroupRecord {
  const row = db.prepare('SELECT * FROM maam_groups WHERE id = ? AND user_id = ?')
    .get(groupId, userId) as Omit<GroupRecord, 'members' | 'memberDetails'> | undefined
  if (!row) throw new Error('not found')
  const details = db.prepare(
    'SELECT account_id, role, instructions FROM maam_group_members WHERE group_id = ? AND user_id = ? ORDER BY id ASC',
  ).all(groupId, userId) as { account_id: number; role: string; instructions: string }[]
  return {
    ...row,
    workflow: row.workflow as GroupRecord['workflow'],
    members: details.map((d) => d.account_id),
    memberDetails: details.map((d) => ({
      accountId: d.account_id,
      role: d.role || '',
      instructions: d.instructions || '',
    })),
  }
}

function accountOf(userId: number, id: number): MaamAccount {
  return getMaamAccountRow(userId, id)
}

interface PendingApproval {
  account: MaamAccount
  creds: MaamCredential
  protocol: MaamProtocol
  resolve: (decision: 'approve' | 'reject') => void
}

const pendingApprovals = new Map<string, PendingApproval>()
/** Batas menunggu keputusan approval dari pengguna sebelum ditolak otomatis. */
export const APPROVAL_TIMEOUT_MS = 5 * 60_000
/** Batas total satu run (direct/grup) — stream provider yang menggantung
 *  tidak boleh menahan run selamanya. */
export const RUN_TIMEOUT_MS = 10 * 60_000
/** Anggota yang boleh jalan bersamaan pada workflow parallel — sisanya
 *  bergiliran per batch supaya satu grup besar tidak menembaki semua akun
 *  provider sekaligus. */
export const MAKS_PARALLEL_ANGGOTA = 3

/** Balap janji melawan tenggat; hasil janji yang telat datang diabaikan
 *  pemanggil (append dijaga cek tenggat), bukan membatalkan stream-nya. */
export async function denganBatasWaktu<T>(janji: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const batas = new Promise<never>((_, reject) => {
    // Sengaja ref'd: timer inilah yang menjamin run menggantung tetap selesai.
    timer = setTimeout(() => reject(new Error('Batas waktu run habis')), Math.max(0, ms))
  })
  try {
    return await Promise.race([janji, batas])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function memberPrompt(prompt: string, account: MaamAccount, member?: { role: string; instructions: string }, memory = ''): string {
  const role = (member?.role || account.role || '').trim()
  const instructions = (member?.instructions || account.instructions || '').trim()
  const mem = memory.trim()
  const head = [
    role ? `Peran kamu: ${role}.` : '',
    instructions ? `Instruksi tetap: ${instructions}` : '',
    mem ? `Memori kamu dari run sebelumnya:\n${mem}` : '',
  ].filter(Boolean).join(' ')
  return head ? `${head}\n\nTugas dari owner:\n${prompt}` : prompt
}

/**
 * Skor keluaran untuk best-of-N di alur review. Heuristik murah (tanpa
 * memanggil model lagi): panjang yang wajar, struktur (heading/bullet/kode)
 * menambah, frasa menyerah/error mengurangi. Bukan penilaian sempurna —
 * hanya membantu owner melihat mana yang paling siap dipakai.
 */
export function scoreOutput(text: string): number {
  const t = String(text || '').trim()
  if (!t) return 0
  let skor = Math.min(t.length, 8000) / 100
  if (/^#{1,3} /m.test(t) || /\n[-*] /.test(t)) skor += 6
  if (/```/.test(t)) skor += 6
  if (/\b(error|gagal|maaf, saya tidak bisa|tidak dapat menyelesaikan)\b/i.test(t)) skor -= 4
  return Math.round(skor * 10) / 10
}

/**
 * Kosakata tugas per peran untuk routing: prompt pengguna berbahasa sehari-hari
 * ("olah Excel bikin PPT") jarang memuat nama peran persis ("Analis Data"),
 * sehingga pencocokan mentah selalu jatuh ke fallback anggota pertama.
 */
const ROLE_TASK_KEYWORDS: Record<string, string[]> = {
  programmer: ['kode', 'code', 'coding', 'web', 'aplikasi', 'app', 'website', 'fungsi', 'bug', 'error', 'javascript', 'typescript', 'react', 'python', 'api', 'html', 'css', 'script', 'program'],
  developer: ['kode', 'code', 'coding', 'web', 'aplikasi', 'app', 'website', 'fungsi', 'bug', 'error', 'javascript', 'typescript', 'react', 'python', 'api', 'html', 'css', 'script', 'program'],
  frontend: ['ui', 'web', 'react', 'html', 'css', 'javascript', 'tampilan', 'landing'],
  backend: ['api', 'server', 'database', 'database', 'python', 'kode'],
  desainer: ['desain', 'design', 'logo', 'ui', 'ux', 'gambar', 'foto', 'visual', 'poster', 'slide', 'presentasi', 'ppt', 'ptt', 'video'],
  designer: ['desain', 'design', 'logo', 'ui', 'ux', 'gambar', 'foto', 'visual', 'poster', 'slide', 'presentasi', 'ppt', 'ptt', 'video'],
  'analis data': ['data', 'excel', 'spreadsheet', 'grafik', 'chart', 'laporan', 'statistik', 'analisis', 'analisa', 'presentasi', 'ppt', 'ptt', 'slide', 'csv', 'olah'],
  'data analyst': ['data', 'excel', 'spreadsheet', 'grafik', 'chart', 'laporan', 'statistik', 'analisis', 'analisa', 'presentasi', 'ppt', 'ptt', 'slide', 'csv', 'olah'],
  penulis: ['tulis', 'menulis', 'artikel', 'blog', 'seo', 'konten', 'copywriting', 'narasi', 'caption'],
  peneliti: ['riset', 'research', 'cari', 'bandingkan', 'banding', 'produk', 'harga', 'review', 'analisis', 'sumber'],
  koordinator: ['semua', 'tim', 'bantu', 'bantuan'],
  reviewer: ['review', 'periksa', 'cek', 'koreksi', 'evaluasi'],
  'qa tester': ['test', 'uji', 'testing', 'cek', 'bug', 'kualitas'],
  qa: ['test', 'uji', 'testing', 'cek', 'bug', 'kualitas'],
  penerjemah: ['terjemah', 'translate', 'bahasa', 'inggris'],
  devops: ['deploy', 'server', 'hosting', 'domain', 'ssl', 'pipeline'],
}

function expandRoleHaystack(roleText: string, baseHaystack: string): string {
  const extra: string[] = []
  for (const [keyword, words] of Object.entries(ROLE_TASK_KEYWORDS)) {
    if (roleText.includes(keyword)) extra.push(...words)
  }
  return extra.length ? `${baseHaystack} ${extra.join(' ')}` : baseHaystack
}

/** Maksimal anggota yang dipanggil satu perintah mode Route (guard biaya). */
export const MAKS_ROUTE_ANGGOTA = 3

export interface RoutePick {
  member: { account: MaamAccount; role: string; instructions: string }
  reason: string
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Anggota yang perannya disebut eksplisit lewat `@peran` (prioritas tertinggi). */
function mentionedByRole(
  prompt: string,
  members: { account: MaamAccount; role: string; instructions: string }[],
): typeof members {
  const p = prompt.toLowerCase()
  if (!p.includes('@')) return []
  return members.filter((m) => {
    // Sebutan nama akun juga sah ("@rio", "@nyx") — roster memang mengajarkannya.
    const alias = String(m.account.alias || '').trim().toLowerCase()
    if (alias && p.includes(`@${alias}`)) return true
    const role = `${m.role} ${m.account.role}`.trim().toLowerCase()
    if (!role) return false
    if (p.includes(`@${role}`)) return true
    // `@frontend` cukup mencocokkan kata pertama peran "Frontend Engineer".
    const tokens = role.split(/[^a-z0-9]+/).filter((t) => t.length > 2)
    return tokens.some((t) => new RegExp(`@${escapeRegExp(t)}\\b`).test(p))
  })
}

/**
 * Pilih anggota untuk mode Route. Urutan keputusan:
 *  1. `@peran` eksplisit → hanya peran itu (dibatasi MAKS_ROUTE_ANGGOTA).
 *  2. Skor kata kunci peran/tugas/instruksi → urut skor tertinggi, lalu
 *     diversifikasi provider (kalau ada provider lain) supaya satu provider
 *     mati tidak mematikan seluruh tugas.
 *  3. Tidak ada yang cocok → tim kecil dipanggil semua, tim besar cukup
 *     koordinator (anggota pertama).
 * Setiap pilihan membawa `reason` yang ditampilkan di chat.
 */
/**
 * Penerima handoff yang EKSPLISIT: @nama/@peran, atau anggota dengan skor kata
 * kunci tertinggi (>0). Berbeda dari routeMembers yang punya fallback "tim
 * kecil panggil semua" — rantai otomatis tidak boleh lanjut hanya karena
 * fallback itu, kalau tidak setiap run akan memicu run berikutnya tanpa akhir.
 */
export function handoffTarget(
  prompt: string,
  members: { account: MaamAccount; role: string; instructions: string }[],
): { account: MaamAccount; role: string; instructions: string } | null {
  if (members.length === 0) return null
  const mentions = mentionedByRole(prompt, members)
  if (mentions.length > 0) return mentions[0]
  const words = new Set(prompt.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2))
  let terbaik: { account: MaamAccount; role: string; instructions: string } | null = null
  let skorTerbaik = 0
  for (const m of members) {
    const roleText = `${m.role} ${m.account.role}`.toLowerCase()
    const haystack = expandRoleHaystack(roleText, `${roleText} ${m.instructions} ${m.account.instructions}`.toLowerCase())
    let skor = 0
    for (const w of words) if (haystack.includes(w)) skor++
    if (skor > skorTerbaik) { skorTerbaik = skor; terbaik = m }
  }
  return terbaik
}

/** Anggota berikutnya sesuai urutan tim setelah `lastAccountId` (pipeline). */
export function pipelineBerikutnya<T extends { account: { id: number } }>(
  members: T[],
  lastAccountId: number,
  usedIds: ReadonlySet<number> = new Set(),
): T | null {
  const idx = members.findIndex((x) => x.account.id === lastAccountId)
  for (let i = idx + 1; i < members.length; i++) {
    if (!usedIds.has(members[i].account.id)) return members[i]
  }
  return null
}

export function routeMembers(
  prompt: string,
  members: { account: MaamAccount; role: string; instructions: string }[],
): RoutePick[] {
  if (members.length === 0) return []

  const mentions = mentionedByRole(prompt, members)
  if (mentions.length > 0) {
    return mentions.slice(0, MAKS_ROUTE_ANGGOTA).map((member) => ({ member, reason: 'disebut @peran' }))
  }

  const words = new Set(prompt.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2))
  const scored = members
    .map((member) => {
      const roleText = `${member.role} ${member.account.role}`.toLowerCase()
      const base = `${roleText} ${member.instructions} ${member.account.instructions}`.toLowerCase()
      const haystack = expandRoleHaystack(roleText, base)
      const matched: string[] = []
      for (const w of words) if (haystack.includes(w)) matched.push(w)
      return { member, score: matched.length, matched }
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)

  if (scored.length > 0) {
    // Diversifikasi provider: ambil skor tertinggi, lalu utamakan provider
    // yang belum terpakai di pemilihan ini (bila ada).
    const picked: typeof scored = []
    const usedProviders = new Set<string>()
    const rest = [...scored]
    while (picked.length < MAKS_ROUTE_ANGGOTA && rest.length > 0) {
      let idx = rest.findIndex((s) => !usedProviders.has(s.member.account.provider))
      if (idx < 0) idx = 0
      const [s] = rest.splice(idx, 1)
      picked.push(s!)
      usedProviders.add(s!.member.account.provider)
    }
    return picked.map((s) => ({
      member: s.member,
      reason: `cocok: ${s.matched.slice(0, 4).join(', ')}`,
    }))
  }

  const fallback = members.length <= 3 ? members : [members[0]!]
  return fallback.map((member) => ({ member, reason: 'tidak ada kata kunci cocok — fallback' }))
}

/**
 * Alasan sebuah approval dianggap BERBAHAYA (auto-approve harus ditahan).
 * Approval tanpa teks tidak dinyatakan berbahaya (perilaku lama), tetapi
 * teks yang menyebut aksi destruktif/uang/produksi/kredensial selalu ditahan.
 */
export function dangerousApprovalReason(text?: string): string | null {
  const t = String(text || '').toLowerCase()
  if (!t.trim()) return null
  const patterns: [RegExp, string][] = [
    [/\b(hapus|delete|remove|drop|truncate|rm -rf|rm -r|format|wipe|destroy)\b/, 'menghapus data'],
    [/\b(transfer|kirim uang|bayar|purchase|beli|top ?up|withdraw|tarik|refund)\b/, 'transaksi uang'],
    [/\b(deploy|restart|reboot|shutdown|publish|push|merge|release|migrate|rollback)\b/, 'mengubah produksi'],
    [/\b(password|reset password|revoke|rotate|secret|api key|token)\b/, 'kredensial'],
    [/\b(kirim|send|email|post|tweet|broadcast|broadcast)\b/, 'mengirim ke pihak luar'],
  ]
  for (const [re, label] of patterns) if (re.test(t)) return label
  return null
}

/**
 * Kelayakan anggota untuk dipanggil router berdasarkan data yang SUDAH ada:
 * sesi yang logout dan kuota yang sudah 100% terpakai dilewati. Status
 * 'unknown' tetap dipertimbangkan (akun baru belum pernah diuji). Tidak ada
 * tebakan angka kuota palsu.
 */
function memberUnusableReason(account: MaamAccount, ambangGrup = 0): string | null {
  if (account.status_auth === 'logged_out') return 'sesi akun sudah logout'
  try {
    const q = account.quota_json ? JSON.parse(account.quota_json) : null
    if (q && typeof q.plan_used_percent === 'number') {
      // Ambang akun menang; kalau kosong pakai ambang tim; kalau dua-duanya
      // kosong tetap 100% (perilaku lama).
      const ambang = Math.min(100, Math.max(1,
        Number(account.quota_pause_percent) || Number(ambangGrup) || 100))
      if (q.plan_used_percent >= ambang) return `kuota akun ${q.plan_used_percent}% (batas jeda ${ambang}%)`
    }
  } catch { /* quota_detail rusak -> anggap layak */ }
  const limit = Math.max(0, Number(account.daily_limit) || 0)
  if (limit > 0) {
    try {
      const n = (db.prepare(
        `SELECT COUNT(*) AS n FROM maam_messages
         WHERE account_id = ? AND role = 'agent'
           AND date(created_at, '+7 hours') = date('now', '+7 hours')`,
      ).get(account.id) as { n: number }).n
      if (n >= limit) return `batas harian akun tercapai (${n}/${limit})`
    } catch { /* hitung gagal -> jangan blokir */ }
  }
  return null
}

async function memberTurn(
  userId: number,
  account: MaamAccount,
  prompt: string,
  deps: OrchestratorDeps,
  runId: string,
  member?: { role: string; instructions: string },
  attachments?: OrchestratorAttachment[],
  maxChars = 0,
  memory = '',
): Promise<string> {
  prompt = memberPrompt(prompt, account, member, memory)
  const protocol = (deps.protocolFor || defaultProtocolFor)(account.provider)
  const creds = deps.getCredentials
    ? await deps.getCredentials(userId, account.id)
    : await getMaamCredentials(userId, account.id)
  let text = ''
  let currentPrompt = prompt
  const tag = (event: MaamEvent): MaamEvent => ({
    ...event, accountId: account.id, alias: account.alias, provider: account.provider,
  })
  // Status awal yang eksplisit: tanpa ini chat terlihat diam dari pesan
  // dikirim sampai provider membalas event pertamanya (bisa bermenit-menit
  // saat agent membuat video/storyboard), sehingga pengguna mengira
  // agent berhenti dan mengirim pesan ulang.
  emit(runId, tag({ type: 'status', text: `${account.alias} sedang berpikir…`, at: Date.now() }))
  // Heartbeat per-turn: provider bisa diam bermenit-menit saat agent
  // menjalankan perintah/render di lingkungannya (tidak ada event masuk)
  // — tanpa ini chat terlihat berhenti dan pengguna bertanya ulang.
  // Hanya dikirim bila 15 detik terakhir tidak ada event apa pun yang
  // diteruskan, supaya tidak menimpa narasi aktivitas provider.
  const turnStartedAt = Date.now()
  let lastForwardedAt = turnStartedAt
  const heartbeat = setInterval(() => {
    if (Date.now() - lastForwardedAt >= 15_000) {
      const detik = Math.round((Date.now() - turnStartedAt) / 1000)
      emit(runId, tag({ type: 'status', text: `${account.alias} sedang bekerja… (${detik} dtk)`, at: Date.now() }))
    }
  }, 5000)
  if (typeof heartbeat.unref === 'function') heartbeat.unref()
  try {
  for (let round = 0; round < 5; round++) {
    let sawApproval = false
    let lastDecision: 'approve' | 'reject' = 'reject'
    for await (const event of protocol.send(account, creds, { prompt: currentPrompt, attachments })) {
      if (event.type === 'approval' && event.approvalId) {
        const approvalId = event.approvalId
        sawApproval = true
        // Auto-Approve per akun (default MATI): setujui seketika tanpa
        // menunggu owner, dan WAJIB meninggalkan jejak audit per akun.
        // Guardrail: aksi berbahaya (hapus/uang/produksi/kredensial/kirim)
        // TIDAK pernah di-auto-approve — tetap minta persetujuan manual.
        if (account.auto_approve) {
          const danger = dangerousApprovalReason(event.text)
          if (!danger) {
            try { await protocol.resolveApproval(account, creds, approvalId, 'approve') } catch { /* upstream bisa menolak */ }
            try { maamAudit(userId, account.id, 'approval.auto', '') } catch { /* audit best-effort */ }
            lastDecision = 'approve'
            emit(runId, tag({ type: 'status', text: 'Auto-approve aktif — permintaan disetujui otomatis', at: Date.now() }))
            continue
          }
          try { maamAudit(userId, account.id, 'approval.auto_blocked', '') } catch { /* audit best-effort */ }
          emit(runId, tag({
            type: 'status',
            text: `Auto-approve DITAHAN: aksi berisiko (${danger}) butuh persetujuan manual`,
            at: Date.now(),
          }))
        }
        // Daftarkan approval SEBELUM emit agar resolve dari subscriber tidak race.
        // Tunggu keputusan DI DALAM loop: generator provider tetap hidup
        // (stream yang sama dilanjutkan) — tidak ditutup lalu dibuka baru.
        const approvalDecision = new Promise<'approve' | 'reject'>((resolve) => {
          pendingApprovals.set(`${runId}:${approvalId}`, { account, creds, protocol, resolve })
        })
        emit(runId, tag(event))
        let timeoutTimer: NodeJS.Timeout | undefined
        const timedOut = new Promise<'timeout'>((resolve) => {
          timeoutTimer = setTimeout(() => resolve('timeout'), APPROVAL_TIMEOUT_MS)
        })
        const outcome = await Promise.race([approvalDecision, timedOut])
        if (timeoutTimer) clearTimeout(timeoutTimer)
        pendingApprovals.delete(`${runId}:${approvalId}`)
        if (outcome === 'timeout') {
          lastDecision = 'reject'
          try { await protocol.resolveApproval(account, creds, approvalId, 'reject') } catch { /* abaikan */ }
          emit(runId, tag({ type: 'status', text: 'Approval tidak dijawab — ditolak otomatis', at: Date.now() }))
        } else {
          lastDecision = outcome
        }
        continue
      }
      // `done` dari adapter menandai satu member, bukan akhir run — jangan diteruskan.
      if (event.type !== 'done') { lastForwardedAt = Date.now(); emit(runId, tag(event)) }
      if (event.type === 'text' && event.text) {
        text += event.text
        // Guard biaya: hentikan turn yang melewati sisa anggaran run.
        if (maxChars > 0 && text.length > maxChars) {
          throw new Error(`Batas keluaran run tercapai (${maxChars.toLocaleString('id-ID')} karakter) — naikkan batas di Edit Tim bila perlu.`)
        }
      }
    }
    if (!sawApproval) { emit(runId, tag({ type: 'member-done', at: Date.now() })); return text }
    // Generator provider berakhir setelah approval (tidak bisa resume
    // stream yang sama): ronde berikutnya mengirim prompt lanjutan baru.
    currentPrompt = `${prompt}\n[Lanjutkan setelah approval: ${lastDecision}]`
  }
  emit(runId, tag({ type: 'member-done', at: Date.now() }))
  return text
  } finally {
    clearInterval(heartbeat)
  }
}

export async function startGroupRun(
  userId: number,
  groupId: number,
  prompt: string,
  options: GroupRunOptions = {},
): Promise<{ runId: string }> {
  const group = groupOf(userId, groupId)
  if (options.targetAccountId !== undefined && !group.members.includes(options.targetAccountId)) {
    throw new Error('not found')
  }
  // Anggaran harian tim: hitung run yang sudah dimulai hari ini (WIB) sebelum
  // membuat run baru, supaya jadwal otomatis pun berhenti saat batas tercapai.
  const limitGrup = Math.max(0, Number(group.daily_run_limit) || 0)
  if (limitGrup > 0) {
    const dipakai = (db.prepare(
      `SELECT COUNT(*) AS n FROM maam_group_runs
       WHERE group_id = ? AND user_id = ?
         AND date(created_at, '+7 hours') = date('now', '+7 hours')`,
    ).get(groupId, userId) as { n: number }).n
    if (dipakai >= limitGrup) {
      throw new Error(`Batas run harian tim tercapai (${dipakai}/${limitGrup}) — naikkan di Edit Tim atau tunggu besok.`)
    }
  }
  const runId = randomUUID()
  runOwners.set(runId, userId)
  const deps = options.deps || {}
  const workflow = options.workflow || group.workflow
  const maxHops = Math.max(1, Math.min(3, options.maxRelayHops ?? group.max_relay_hops))
  // Tugas papan (opsional): wajib milik user & grup ini. Statusnya diperbarui
  // server di sini juga, jadi tetap sinkron walau tab klien ditutup.
  const taskId = options.taskId ? Number(options.taskId) : null
  if (taskId) {
    const task = db.prepare('SELECT id FROM maam_group_tasks WHERE id = ? AND user_id = ? AND group_id = ?')
      .get(taskId, userId, groupId)
    if (!task) throw new Error('not found')
  }
  // Diisi alur review setelah semua anggota menjawab (best-of-N).
  let bestPick = ''
  /** Ringkasan riwayat: status · agen yang menjawab · total karakter. */
  const ringkasanRun = (status: string): string => {
    try {
      const rows = db.prepare(
        'SELECT account_id, SUM(chars) AS chars FROM maam_run_usage WHERE user_id = ? AND run_id = ? GROUP BY account_id',
      ).all(userId, runDbId) as Array<{ account_id: number; chars: number }>
      const total = rows.reduce((n, r) => n + (Number(r.chars) || 0), 0)
      return `${status} · ${rows.length} agen · ${total.toLocaleString('id-ID')} karakter${bestPick ? ` · pilihan: ${bestPick}` : ''}`
    } catch {
      return status
    }
  }
  const setTaskStatus = (status: string) => {
    if (!taskId) return
    try {
      db.prepare('UPDATE maam_group_tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?')
        .run(status, taskId, userId)
    } catch { /* status tugas best-effort, tidak menutupi hasil run */ }
  }
  // Riwayat run bisa dibaca kembali dari UI: workflow + cuplikan perintah.
  const chainDepth = Math.max(0, Number(options.chainDepth) || 0)
  const runDbId = Number(db.prepare(
    'INSERT INTO maam_group_runs (user_id, group_id, status, workflow, prompt_preview, task_id, chain_depth) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(userId, groupId, 'running', workflow, String(prompt || '').slice(0, 300), taskId, chainDepth).lastInsertRowid)
  const append = deps.appendMessage || appendMaamMessage
  const tenggat = Date.now() + (options.runTimeoutMs ?? RUN_TIMEOUT_MS)
  const cekTenggat = () => {
    if (Date.now() > tenggat) throw new Error('Batas waktu run habis — stream provider tidak selesai tepat waktu')
  }
  const turnTerbatas = (janji: Promise<string>) => denganBatasWaktu(janji, Math.max(0, tenggat - Date.now()))

  // Anggaran keluaran per run (guard biaya/token). 0 = tanpa batas.
  const maxRunChars = Math.max(0, Number(group.max_run_chars ?? 60000) || 0)
  let charsUsed = 0
  const sisaAnggaran = () => (maxRunChars > 0 ? Math.max(0, maxRunChars - charsUsed) : 0)
  const catatKeluaran = (out: string, accountId: number) => {
    charsUsed += out.length
    // Laporan biaya per agen per run (dibaca di Riwayat tim).
    try {
      db.prepare('INSERT INTO maam_run_usage (user_id, group_id, run_id, account_id, chars) VALUES (?, ?, ?, ?, ?)')
        .run(userId, groupId, runDbId, accountId, out.length)
    } catch { /* pencatatan pemakaian best-effort */ }
    if (maxRunChars > 0 && charsUsed > maxRunChars) {
      throw new Error(`Batas keluaran run tercapai (${maxRunChars.toLocaleString('id-ID')} karakter) — naikkan batas di Edit Tim bila perlu.`)
    }
  }

  // Memori tim otomatis ikut sebagai konteks agen (bukan diketik ulang),
  // tetapi chat tetap menyimpan perintah asli owner agar mudah dibaca.
  const memoriTim = groupMemoryForPrompt(userId, groupId)
  const berkasTim = groupFilesForPrompt(userId, groupId)
  const taskPrompt = withAttachments(prompt, options.attachments)
  const konteksTim = [
    memoriTim ? `Memori tim (keputusan/konvensi sebelumnya):\n${memoriTim}` : '',
    infoRepoUntukPrompt(groupId),
    berkasTim ? `File workspace tim (bisa dirujuk lewat URL):\n${berkasTim}` : '',
  ].filter(Boolean).join('\n\n')
  const fullPrompt = konteksTim ? `${konteksTim}\n\n${taskPrompt}` : taskPrompt
  setImmediate(async () => {
    try {
      setTaskStatus('doing')
      await append(userId, groupId, null, 'user', taskPrompt)
      const allMembers = group.members.map((id, idx) => ({
        account: accountOf(userId, id),
        role: group.memberDetails[idx]?.role || '',
        instructions: group.memberDetails[idx]?.instructions || '',
      }))
      // Jeda otomatis: akun logout, kuota melewati ambang, atau batas harian
      // akun tercapai tidak dipanggil sama sekali.
      const ambangGrup = Number(group.quota_pause_percent) || 0
      const dijeda = allMembers
        .map((m) => ({ m, alasan: memberUnusableReason(m.account, ambangGrup) }))
        .filter((x): x is { m: typeof allMembers[number]; alasan: string } => !!x.alasan)
      const dijedaIds = new Set(dijeda.map((x) => x.m.account.id))
      const sehat = allMembers.filter((m) => !dijedaIds.has(m.account.id))
      let members = options.targetAccountId
        ? sehat.filter((m) => m.account.id === options.targetAccountId)
        : sehat
      if (options.chainUsedIds?.length) {
        const sudahJalan = new Set(options.chainUsedIds)
        const sisaRantai = members.filter((m) => !sudahJalan.has(m.account.id))
        if (sisaRantai.length > 0) members = sisaRantai
      }
      for (const x of dijeda) {
        emit(runId, {
          type: 'status', accountId: x.m.account.id, alias: x.m.account.alias, provider: x.m.account.provider,
          text: `Dilewati: ${x.alasan}`, at: Date.now(),
        })
      }
      if (members.length === 0) {
        throw new Error(
          dijeda.length
            ? `Semua anggota sedang dijeda: ${dijeda.map((x) => `${x.m.account.alias} (${x.alasan})`).join(', ')}`
            : 'Grup tidak punya anggota yang bisa dipanggil',
        )
      }
      // Roster: setiap agen tahu siapa saja di tim dan bagiannya, jadi bisa
      // menyapa/melempar tugas ke bagian lain (@nama atau @peran).
      const roster = members
        .map((x) => `- ${x.account.alias}: ${x.role || x.account.role || 'tanpa peran khusus'}`)
        .join('\n')
      const denganRoster = (akun: { alias: string }, teks: string) =>
        `Tim kamu (sebut @nama atau @peran hanya bila ingin melompat urutan, mis. "@design lanjutkan"):\n${roster}\nKamu: ${akun.alias}.\nKerjakan HANYA bagian sesuai peranmu. Bila tidak menyebut tujuan, sistem mengoper otomatis ke anggota berikutnya sesuai urutan tim.\n\n${teks}`
      if (workflow === 'route') {
        // Lewati akun yang jelas tidak bisa dipanggil (logout / kuota habis).
        // Bila SEMUA tidak layak, tetap coba semua agar tidak diam total.
        const pool = members
        const picks = routeMembers(prompt, pool)
        for (const pick of picks) {
          const m = pick.member
          cekTenggat()
          emit(runId, {
            type: 'status',
            accountId: m.account.id,
            alias: m.account.alias,
            provider: m.account.provider,
            text: `${m.role ? `Dipilih untuk peran: ${m.role}` : 'Dipilih oleh router'} (${pick.reason})`,
            at: Date.now(),
          })
          try {
            const out = await turnTerbatas(memberTurn(userId, m.account, denganRoster(m.account, fullPrompt), deps, runId, m, options.attachments, sisaAnggaran(), memberMemoryForPrompt(userId, groupId, m.account.id)))
            cekTenggat()
            if (out) {
              catatKeluaran(out, m.account.id)
              await append(userId, groupId, m.account.id, 'agent', out)
              simpanHasilAgen({ groupId, urutan: picks.indexOf(pick), alias: m.account.alias, peran: m.role || m.account.role, tugas: fullPrompt, hasil: out })
            }
          } catch (e) {
            // Batas anggaran bukan kegagalan provider: fallback tidak menolong.
            if (e instanceof Error && e.message.startsWith('Batas keluaran')) throw e
            // Diversifikasi provider: satu akun gagal, tugas diambil anggota
            // sehat lain yang belum dipilih pada perintah ini.
            const cadangan = pool.find(
              (x) => x.account.id !== m.account.id && !picks.some((p) => p.member.account.id === x.account.id),
            )
            if (!cadangan) throw e
            emit(runId, {
              type: 'status',
              accountId: cadangan.account.id,
              alias: cadangan.account.alias,
              provider: cadangan.account.provider,
              text: `Fallback dari ${m.account.alias} yang gagal (${e instanceof Error ? e.message.slice(0, 80) : 'error'})`,
              at: Date.now(),
            })
            const out = await turnTerbatas(memberTurn(userId, cadangan.account, denganRoster(cadangan.account, fullPrompt), deps, runId, cadangan, options.attachments, sisaAnggaran(), memberMemoryForPrompt(userId, groupId, cadangan.account.id)))
            cekTenggat()
            if (out) {
              catatKeluaran(out, cadangan.account.id)
              await append(userId, groupId, cadangan.account.id, 'agent', out)
              simpanHasilAgen({ groupId, urutan: picks.indexOf(pick), alias: cadangan.account.alias, peran: cadangan.role || cadangan.account.role, tugas: fullPrompt, hasil: out })
            }
          }
        }
      } else if (workflow === 'parallel') {
        // Batch MAKS_PARALLEL_ANGGOTA — grup besar tidak lagi menembaki
        // semua akun provider dalam satu Promise.all raksasa.
        for (let i = 0; i < members.length; i += MAKS_PARALLEL_ANGGOTA) {
          cekTenggat()
          // allSettled: satu agen gagal tidak menghapus hasil agen lain yang
          // sudah selesai (dulu Promise.all membatalkan seluruh batch).
          const batch = members.slice(i, i + MAKS_PARALLEL_ANGGOTA)
          const hasil = await Promise.allSettled(batch.map(async (m) => {
            const out = await turnTerbatas(memberTurn(userId, m.account, denganRoster(m.account, fullPrompt), deps, runId, m, options.attachments, sisaAnggaran(), memberMemoryForPrompt(userId, groupId, m.account.id)))
            cekTenggat()
            if (out) {
              catatKeluaran(out, m.account.id)
              await append(userId, groupId, m.account.id, 'agent', out)
              simpanHasilAgen({ groupId, urutan: i, alias: m.account.alias, peran: m.role || m.account.role, tugas: fullPrompt, hasil: out })
            }
          }))
          const gagal = hasil.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
          for (const g of gagal) {
            emit(runId, {
              type: 'status',
              text: `Anggota gagal: ${(g.reason as Error)?.message?.slice(0, 120) || 'error'}`,
              at: Date.now(),
            })
          }
          if (gagal.length === hasil.length) throw gagal[0].reason
        }
      } else {
        // Failover berurutan: anggota gagal diganti anggota sehat yang belum ikut.
        const dipakai = new Set<number>()
        const jalankanSatu = async (awal: typeof members[number], prompt: string) => {
          let m = awal
          try {
            const out = await turnTerbatas(memberTurn(userId, m.account, denganRoster(m.account, prompt), deps, runId, m, options.attachments, sisaAnggaran(), memberMemoryForPrompt(userId, groupId, m.account.id)))
            return { m, out }
          } catch (e) {
            if (e instanceof Error && e.message.startsWith('Batas keluaran')) throw e
            const cadangan = members.find((x) => x.account.id !== m.account.id && !dipakai.has(x.account.id))
            if (!cadangan) throw e
            emit(runId, {
              type: 'status', accountId: cadangan.account.id, alias: cadangan.account.alias, provider: cadangan.account.provider,
              text: `Failover dari ${m.account.alias} yang gagal (${(e as Error)?.message?.slice(0, 80) || 'error'})`,
              at: Date.now(),
            })
            m = cadangan
            const out = await turnTerbatas(memberTurn(userId, m.account, denganRoster(m.account, prompt), deps, runId, m, options.attachments, sisaAnggaran(), memberMemoryForPrompt(userId, groupId, m.account.id)))
            return { m, out }
          }
        }

        if (workflow === 'a2a_relay') {
          // Estafet dinamis: penerima berikut ditentukan dari jawaban agen
          // (@nama/@peran atau kata kunci tugas), fallback ke anggota berikut.
          let current = fullPrompt
          let indeks = Math.max(0, members.findIndex((x) => x.account.id === options.mulaiDariAccountId))
          let terakhir: { m: typeof members[number]; out: string } | null = null
          let berikutTerakhir: typeof members[number] | null = null
          const batasHop = Math.min(maxHops, members.length)
          for (let hop = 0; hop < batasHop; hop++) {
            const awal = members[indeks]
            if (!awal || dipakai.has(awal.account.id)) break
            cekTenggat()
            const { m, out } = await jalankanSatu(awal, current)
            dipakai.add(m.account.id)
            cekTenggat()
            if (!out) break
            catatKeluaran(out, m.account.id)
            await append(userId, groupId, m.account.id, 'agent', out)
            simpanHasilAgen({ groupId, urutan: chainDepth, alias: m.account.alias, peran: m.role || m.account.role, tugas: current, hasil: out })
            void simpanArtefakAgen({
              userId,
              groupId,
              urutan: chainDepth,
              alias: m.account.alias,
              hasil: out,
              fallbackAccountId: m.account.id,
            }).then((a) => {
              if (a.tersimpan.length) {
                emit(runId, { type: 'status', text: `Artefak masuk repo: ${a.tersimpan.join(', ')}`, at: Date.now() })
              }
              if (a.gagal.length) {
                emit(runId, { type: 'status', text: `Artefak gagal ditarik (${a.gagal.length} file) — tetap cek workspace asal`, at: Date.now() })
              }
              if (a.tersimpan.length) {
                const staging = pasangStaging(groupId)
                if (staging) {
                  emit(runId, { type: 'status', text: `Web staging siap dilihat: ${staging.url} (${staging.file} file)`, at: Date.now() })
                  try {
                    createNotification({
                      userId,
                      type: 'info',
                      title: 'Web proyek siap dilihat',
                      message: `${group.name}: ${staging.url}`,
                      link: staging.url,
                    })
                  } catch { /* notifikasi best-effort */ }
                }
              }
            }).catch(() => { /* best-effort */ })
            terakhir = { m, out }
            const sisa = members.filter((x) => !dipakai.has(x.account.id))
            if (sisa.length === 0) break
            // URUTAN DIKUNCI: penerima berikut selalu anggota pertama yang
            // belum jalan di daftar tim. Isi jawaban agen tidak mengubahnya.
            const berikut = sisa[0]
            emit(runId, {
              type: 'status', accountId: berikut.account.id, alias: berikut.account.alias, provider: berikut.account.provider,
              text: `Handoff: ${m.account.alias} → ${berikut.account.alias}${(berikut.role || berikut.account.role) ? ` (${berikut.role || berikut.account.role})` : ''}`,
              at: Date.now(),
            })
            indeks = members.indexOf(berikut)
            berikutTerakhir = berikut
            current = `${fullPrompt}\n\nKonteks sebelumnya dari ${m.account.alias}:\n${out}`
          }

          const tugasAsli = options.chainTask || String(prompt || '')
          // ── Rantai otomatis penuh (pipeline) ───────────────────────────
          // Sistem yang mengoper, bukan agen: bila jawaban terakhir menyebut
          // tujuan eksplisit (@nama/@peran) itu dipakai untuk melompat urutan;
          // bila tidak, penerima diteruskan ke anggota berikutnya sesuai
          // urutan tim. Tugas lanjutan dibuat lalu run berikutnya dijalankan
          // (atau menunggu approval). Dibatasi kedalaman, anggaran run
          // harian, dan bisa dimatikan per tim.
          if (terakhir && group.auto_chain) {
            const maks = Math.max(0, Math.min(10, Number(group.auto_chain_max) || 3))
            if (chainDepth < maks) {
              const kandidat = members.filter((x) => !dipakai.has(x.account.id))
              // URUTAN DIKUNCI: @peran/@nama dari jawaban agen TIDAK mengubah
              // urutan; sistem lanjut ke anggota berikutnya di daftar tim.
              const target = kandidat.includes(berikutTerakhir as never)
                ? berikutTerakhir
                : pipelineBerikutnya(members, terakhir.m.account.id, dipakai)
              if (target) {
                const jabatan = target.role || target.account.role
                const promptLanjutan =
                  `Tugas proyek (dari owner, sekali saja):\n${tugasAsli.slice(0, 1500)}\n\n` +
                  `Tahapmu sekarang: ${jabatan || 'bagianmu'} setelah ${terakhir.m.account.alias}.\n` +
                  `Hasil tahap sebelumnya (ringkasan):\n${terakhir.out.slice(0, 3000)}\n\n` +
                  `INI PERINTAH BARU — jangan menganggap selesai hanya karena riwayat chat berisi laporan lama.\n` +
                  `Kerjakan HANYA bagianmu${jabatan ? ` sebagai ${jabatan}` : ''}. ` +
                  `Karena tiap akun punya workspace terpisah, sertakan kode/artefak yang dihasilkan LANGSUNG di jawabanmu ` +
                  `(bukan hanya path lokal atau tautan ke workspace-mu) agar agen berikutnya bisa melanjutkan. ` +
                  `Setelah selesai, sistem mengoper otomatis ke tahap berikutnya.`
                // Dependensi opsional: tugas induk bisa saja sudah dihapus
                // owner di tengah rantai. Jangan biarkan itu mematikan
                // otomasi — buat tugas tanpa dependsOn bila induknya hilang.
                let dependsOn: number | null = taskId
                if (dependsOn != null) {
                  const indukAda = db.prepare(
                    'SELECT 1 FROM maam_group_tasks WHERE id = ? AND user_id = ? AND group_id = ?',
                  ).get(dependsOn, userId, groupId)
                  if (!indukAda) dependsOn = null
                }
                const tugas = await createGroupTask(userId, groupId, {
                  title: `Lanjutan: ${target.account.alias}`,
                  detail: promptLanjutan.slice(0, 2000),
                  assigneeAccountId: target.account.id,
                  dependsOn,
                })
                if (group.auto_chain_approval) {
                  createNotification({
                    userId,
                    type: 'info',
                    title: `Lanjutan menunggu persetujuan: ${group.name}`,
                    message: `Tugas #${tugas.id} untuk ${target.account.alias} siap dijalankan dari papan tugas.`,
                    link: '/generate/multi-agent',
                  })
                  emit(runId, { type: 'status', text: `Auto-lanjut menunggu approval: tugas #${tugas.id} untuk ${target.account.alias}`, at: Date.now() })
                } else {
                  emit(runId, { type: 'status', text: `Auto-lanjut: ${target.account.alias}${jabatan ? ` (${jabatan})` : ''}`, at: Date.now() })
                  void startGroupRun(userId, groupId, promptLanjutan, {
                    deps,
                    taskId: tugas.id,
                    chainDepth: chainDepth + 1,
                    mulaiDariAccountId: target.account.id,
                    chainUsedIds: [...new Set([...(options.chainUsedIds || []), ...dipakai])],
                    chainTask: tugasAsli,
                  }).catch((err) => console.error('[maam] rantai otomatis gagal:', (err as Error)?.message || err))
                }
              }
            }
          }
        } else {
          // Review: semua anggota menjawab berurutan, lalu best-of-N dipilih.
          let current = fullPrompt
          const skorReview: { alias: string; skor: number }[] = []
          for (let i = 0; i < members.length; i++) {
            if (dipakai.has(members[i]!.account.id)) continue
            cekTenggat()
            const { m, out } = await jalankanSatu(members[i]!, current)
            dipakai.add(m.account.id)
            cekTenggat()
            if (out) {
              catatKeluaran(out, m.account.id)
              await append(userId, groupId, m.account.id, 'agent', out)
              simpanHasilAgen({ groupId, urutan: i, alias: m.account.alias, peran: m.role || m.account.role, tugas: fullPrompt, hasil: out })
              current = `${fullPrompt}\n\nKonteks sebelumnya:\n${out}`
              skorReview.push({ alias: m.account.alias, skor: scoreOutput(out) })
            }
          }
          if (skorReview.length > 1) {
            const urut = [...skorReview].sort((a, b) => b.skor - a.skor)
            bestPick = urut[0].alias
            emit(runId, {
              type: 'status',
              text: `Skor review (best-of-${skorReview.length}): ${urut.map((x) => `${x.alias} ${x.skor}`).join(' · ')} → pilihan: ${bestPick}`,
              at: Date.now(),
            })
          }
        }
      }
      db.prepare(`UPDATE maam_group_runs SET status = 'done', summary = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(ringkasanRun('selesai'), runDbId)
      // Hasil run siap diperiksa owner.
      setTaskStatus('review')
      beritahuRunGrup({ userId, groupId, groupName: group.name, status: 'done', prompt })
    } catch (e) {
      try {
        db.prepare(`UPDATE maam_group_runs SET status = 'error', error = ?, summary = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
          .run(e instanceof Error ? e.message.slice(0, 500) : 'Error', ringkasanRun('gagal'), runDbId)
      } catch { /* status DB tidak boleh menutupi error asli */ }
      // Run gagal: tugas kembali ke antrean, bukan tertahan "dikerjakan".
      setTaskStatus('todo')
      const pesanError = e instanceof Error ? e.message : 'Error'
      beritahuRunGrup({ userId, groupId, groupName: group.name, status: 'error', prompt, error: pesanError })
      emit(runId, { type: 'error', text: pesanError.slice(0, 160), at: Date.now() })
    } finally {
      emit(runId, { type: 'done', at: Date.now() })
    }
  })
  return { runId }
}

export async function startDirectRun(
  userId: number,
  accountId: number,
  prompt: string,
  attachments?: OrchestratorAttachment[],
  options?: { runTimeoutMs?: number; deps?: OrchestratorDeps },
): Promise<{ runId: string }> {
  const account = accountOf(userId, accountId)
  const runId = randomUUID()
  runOwners.set(runId, userId)
  const fullPrompt = withAttachments(prompt, attachments)
  setImmediate(async () => {
    try {
      await appendMaamMessage(userId, null, accountId, 'user', fullPrompt)
      const out = await denganBatasWaktu(
        memberTurn(userId, account, fullPrompt, options?.deps || {}, runId, undefined, attachments),
        options?.runTimeoutMs ?? RUN_TIMEOUT_MS,
      )
      if (out) await appendMaamMessage(userId, null, accountId, 'agent', out)
    } catch (e) {
      emit(runId, { type: 'error', text: e instanceof Error ? e.message.slice(0, 160) : 'Error', at: Date.now() })
    } finally {
      emit(runId, { type: 'done', at: Date.now() })
    }
  })
  return { runId }
}

export async function resolveMaamApproval(
  userId: number,
  runId: string,
  approvalId: string,
  decision: 'approve' | 'reject',
): Promise<void> {
  const owner = runOwners.get(runId)
  if (owner !== undefined && owner !== userId) throw new Error('forbidden')
  const key = `${runId}:${approvalId}`
  const pending = pendingApprovals.get(key)
  if (!pending) throw new Error('not found')
  pendingApprovals.delete(key)
  // Keputusan lokal SELALU diteruskan ke memberTurn yang menunggu — dulu
  // resolveApproval upstream yang gagal membuat turn menggantung sampai
  // timeout approval 5 menit. Kegagalan upstream hanya dicatat.
  try {
    await pending.protocol.resolveApproval(pending.account, pending.creds, approvalId, decision)
  } catch (e) {
    console.warn('[maam] resolve approval upstream gagal:', (e as Error)?.message || e)
  } finally {
    pending.resolve(decision)
  }
}
