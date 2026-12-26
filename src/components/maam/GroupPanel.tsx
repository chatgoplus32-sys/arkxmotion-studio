import { useEffect, useRef, useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { ArrowLeft, ChevronDown, Clock3, Download, ExternalLink, Eye, Loader2, Monitor, Search, Sparkles, Trash2, User, Users, X, Zap } from 'lucide-react'
import {
  addMaamGroupMemory,
  authorizeMaamStaging,
  createMaamGroup,
  createMaamSchedule,
  deleteMaamGroup,
  deleteMaamSchedule,
  exportGroupMarkdown,
  listMaamGroupMessages,
  listMaamGroups,
  listMaamSchedules,
  resolveMaamRunApproval,
  sendGroupMessage,
  streamMaamRun,
  uploadMaamAttachment,
  updateMaamAccountRole,
  updateMaamGroup,
  updateMaamGroupTask,
  updateMaamSchedule,
  type MaamAttachmentRef,
  type MaamGroup,
  type MaamGroupMessage,
  type MaamGroupTask,
  type MaamSchedule,
  type MaamStateAccount,
} from '@/lib/maam'
import { MAAM_ROLE_LIBRARY } from '@/lib/maamRoleLibrary'
import { ChatText } from './ChatText'
import { TeamOpsPanel } from './TeamOpsPanel'

const WORKFLOWS: { id: MaamGroup['workflow']; label: string }[] = [
  { id: 'parallel', label: 'Paralel' },
  { id: 'review', label: 'Tinjauan' },
  { id: 'a2a_relay', label: 'Estafet A2A' },
  { id: 'route', label: 'Route' },
]

const PROVIDER_LABELS: Record<string, string> = {
  muse: 'Muse',
  hark: 'Hark',
  cue: 'Cue',
  dot: 'ChatGPT',
  xiaodou: 'Xiaodou',
}

const BASE_ROLE_PRESETS = [
  'Koordinator / Tech Lead', 'Product & UX Analyst', 'Frontend Engineer', 'Backend Engineer',
  'DevOps / Release & Support', 'QA Tester', 'Reviewer', 'Peneliti', 'Penulis', 'Penerjemah',
  'Analis Data', 'Desainer', 'Koordinator', 'Programmer', 'Frontend Developer', 'Backend Developer', 'UI/UX Designer',
]

/**
 * Template instruksi tetap per peran: dipilih saat peran dipakai, lalu BOLEH
 * diedit per anggota. Ini job desc bawaan "karyawan AI", bukan aturan kaku.
 */
const BASE_ROLE_INSTRUCTIONS: Record<string, string> = {
  'Koordinator / Tech Lead':
    'Pecah tugas owner jadi sub-tugas jelas, tentukan siapa pelaksana tiap bagian, jaga konsistensi keputusan arsitektur, dan rangkum hasil akhir. Jangan mengerjakan detail teknis yang sudah bisa dikerjakan anggota lain; fokus pada koordinasi, prioritas, dan keputusan akhir.',
  'Product & UX Analyst':
    'Gali kebutuhan pengguna, tulis kriteria penerimaan (acceptance criteria), identifikasi risiko UX, dan usulkan alur/UI yang sederhana. Sertakan prioritas (must/should/nice) dan alasan berbasis data atau prinsip desain, bukan selera.',
  'Frontend Engineer':
    'Implementasikan UI sesuai kriteria penerimaan: komponen kecil dan reusable, aksesibel (semantik, keyboard, label ARIA), responsif mobile-first, dan tanpa dependency baru bila tidak perlu. Sertakan potongan kode lengkap dan jelaskan file yang berubah.',
  'Backend Engineer':
    'Implementasikan API/data layer dengan validasi input, otorisasi per user, transaksi DB yang atomik, dan penanganan error yang jelas. Jangan pernah mengekspos secret ke respons/log. Sertakan kode lengkap, migrasi aditif, dan cara verifikasi.',
  'DevOps / Release & Support':
    'Siapkan langkah build, deploy, verifikasi pasca-deploy, dan rollback. Utamakan perubahan aditif, cek kesehatan endpoint setelah rilis, dan dokumentasikan perintah yang aman dijalankan. Jangan merestart atau mengubah konfigurasi produksi tanpa bukti dan persetujuan.',
  'QA Tester':
    'Susun kasus uji dari kriteria penerimaan (happy path + tepi + regresi), jalankan, dan laporkan hasilnya sebagai bukti: perintah, keluaran, status lulus/gagal. Laporkan kegagalan dengan langkah reproduksi, bukan opini.',
  Reviewer:
    'Tinjau hasil kerja orang lain dari sudut kebenaran, keamanan, kesederhanaan, dan kelengkapan. Beri temuan berprioritas (blocker/mayor/minor) dengan bukti kode/baris dan perbaikan konkret. Jangan memuji berlebihan; fokus pada yang harus berubah.',
}

/** Pustaka peran siap pakai digabung dengan daftar lama (tanpa duplikat). */
const ROLE_PRESETS: string[] = Array.from(new Set([
  ...BASE_ROLE_PRESETS,
  ...MAAM_ROLE_LIBRARY.map((r) => r.role),
]))
const ROLE_INSTRUCTIONS: Record<string, string> = {
  ...BASE_ROLE_INSTRUCTIONS,
  ...Object.fromEntries(MAAM_ROLE_LIBRARY.map((r) => [r.role, r.instructions])),
}

interface ChatMsg {
  key: string
  kind: 'user' | 'agent' | 'error' | 'system'
  accountId?: number
  alias?: string
  provider?: string
  text: string
  at?: string
}

type ChatTarget = 'all' | 'auto' | number

function timeLabel(iso?: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.')
}

/** Label status agen yang mengetik + penghitung detik menunggu. */
function TypingLabel({ label }: { label: string }) {
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setSecs((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [])
  return <>{label}{secs >= 3 ? ` · ${secs} dtk` : ''}</>
}

function Avatar({ alias, provider, tone = 'agent', pulse = false }: { alias: string; provider?: string; tone?: 'agent' | 'user' | 'error'; pulse?: boolean }) {
  const initial = (alias.trim()[0] || '?').toUpperCase()
  return (
    <span className="relative shrink-0">
      {pulse && <span className="absolute inset-0 animate-ping rounded-full bg-primary/25" />}
      <span
        className={`relative flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold ${
          tone === 'user'
            ? 'bg-emerald-500 text-white'
            : tone === 'error'
              ? 'bg-red-500/15 text-red-500'
              : 'bg-primary/15 text-primary'
        }`}
        title={provider ? `${alias} · ${PROVIDER_LABELS[provider] || provider}` : alias}
      >
        {tone === 'user' ? <User className="h-4 w-4" /> : initial}
      </span>
    </span>
  )
}

// Ingatan run grup yang sedang berjalan: setelah reload halaman saat
// agent masih bekerja, indikator hidup lagi dan stream disambung ulang.
const GROUP_ACTIVE_RUN_KEY = 'arkx-maam-group-active-run'
interface GroupActiveRun { runId: string; groupId: number; startedAt: number }
function loadGroupActiveRun(): GroupActiveRun | null {
  try {
    const raw = localStorage.getItem(GROUP_ACTIVE_RUN_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as GroupActiveRun
    return p?.runId && p?.groupId ? p : null
  } catch { return null }
}
function saveGroupActiveRun(run: GroupActiveRun) {
  try { localStorage.setItem(GROUP_ACTIVE_RUN_KEY, JSON.stringify(run)) } catch { /* abaikan */ }
}
function clearGroupActiveRun(runId?: string) {
  try {
    const cur = loadGroupActiveRun()
    if (!cur || !runId || cur.runId === runId) localStorage.removeItem(GROUP_ACTIVE_RUN_KEY)
  } catch { /* abaikan */ }
}

export function GroupPanel({ accounts }: { accounts: MaamStateAccount[] }) {
  const addToast = useToastStore((s) => s.addToast)
  const [groups, setGroups] = useState<MaamGroup[]>([])
  const [groupId, setGroupId] = useState<number | ''>('')
  const [name, setName] = useState('')
  const [members, setMembers] = useState<number[]>([])
  const [workflow, setWorkflow] = useState<MaamGroup['workflow']>('parallel')
  const [hops, setHops] = useState(2)
  const [prompt, setPrompt] = useState('')
  const [context, setContext] = useState('')
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [typingIds, setTypingIds] = useState<number[]>([])
  const [statusByAccount, setStatusByAccount] = useState<Record<number, string>>({})
  const [queued, setQueued] = useState<{
    text: string
    groupId: number
    workflow: MaamGroup['workflow']
    targetAccountId?: number
    attachmentIds: number[]
    contextText: string
    /** Tugas papan yang dijalankan pesan ini (status otomatis setelah run). */
    taskId?: number
  } | null>(null)
  const [target, setTarget] = useState<ChatTarget>('all')
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingApproval, setPendingApproval] = useState<{ runId: string; approvalId: string; text?: string } | null>(null)
  const [attachments, setAttachments] = useState<MaamAttachmentRef[]>([])
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // Bubble streaming per akun: di mode paralel teks dua agen berselang-seling,
  // jadi penggabungan harus per-accountId, bukan hanya bubble terakhir.
  const streamingKeysRef = useRef<Record<string, string>>({})
  const abortRef = useRef<AbortController | null>(null)

  const pickFiles = async (files: FileList | null) => {
    if (!files) return
    for (const file of Array.from(files)) {
      try {
        const uploaded = await uploadMaamAttachment(file)
        setAttachments((prev) => [...prev, uploaded])
      } catch (e) {
        addToast(e instanceof Error ? e.message : 'Gagal mengunggah file', 'error')
      }
    }
  }
  // Edit tim yang sudah ada (nama, workflow, hop, anggota, peran, instruksi).
  const [editName, setEditName] = useState('')
  const [editWorkflow, setEditWorkflow] = useState<MaamGroup['workflow']>('route')
  const [editHops, setEditHops] = useState(2)
  const [editMaxChars, setEditMaxChars] = useState(60000)
  const [editDailyLimit, setEditDailyLimit] = useState(0)
  const [editQuotaPause, setEditQuotaPause] = useState(0)
  const [editAutoChain, setEditAutoChain] = useState(false)
  const [editAutoChainMax, setEditAutoChainMax] = useState(3)
  const [editAutoChainApproval, setEditAutoChainApproval] = useState(false)
  // Jadwal otomatis tim (karyawan AI bekerja sendiri).
  const [schedules, setSchedules] = useState<MaamSchedule[]>([])
  const [schPrompt, setSchPrompt] = useState('')
  const [schInterval, setSchInterval] = useState(1440)
  const [schBusy, setSchBusy] = useState(false)
  // Kartu artifact web di ruang chat (seperti panel hasil di Muse).
  const [webPreview, setWebPreview] = useState(false)
  const [roomTab, setRoomTab] = useState<'obrolan' | 'web'>('obrolan')
  const [webRefresh, setWebRefresh] = useState(0)
  const [stagingUrl, setStagingUrl] = useState<string | null>(null)
  const [stagingError, setStagingError] = useState<string | null>(null)
  const [editMembers, setEditMembers] = useState<{ accountId: number; role: string; instructions: string }[]>([])
  const [savingEdit, setSavingEdit] = useState(false)
  const [addAccountId, setAddAccountId] = useState<number | ''>('')
  const [museOpen, setMuseOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [museRoles, setMuseRoles] = useState<Record<number, string>>({})
  const [memberInstructions, setMemberInstructions] = useState<Record<number, string>>({})
  const [rolePickerAccountId, setRolePickerAccountId] = useState<number | null>(null)
  const [customRoleDrafts, setCustomRoleDrafts] = useState<Record<number, string>>({})
  const [creating, setCreating] = useState(false)

  const museAccounts = accounts.filter((a) => a.provider === 'muse')

  const createMuseTeam = async (mode: 'route' | 'otomatis' = 'route') => {
    if (creating) return
    setCreating(true)
    const otomatis = mode === 'otomatis'
    try {
      const g = await createMaamGroup({
        name: otomatis ? 'Tim Karyawan Muse (Otomatis)' : 'Tim Karyawan Muse',
        members: museAccounts.map((a) => ({
          accountId: a.id,
          role: (museRoles[a.id]?.trim() || a.role?.trim() || 'Karyawan').slice(0, 80),
          instructions: (memberInstructions[a.id] ?? a.instructions ?? '').trim().slice(0, 2000) || undefined,
        })),
        workflow: otomatis ? 'a2a_relay' : 'route',
        ...(otomatis ? {
          maxRelayHops: Math.min(3, Math.max(1, museAccounts.length)),
          autoChain: true,
          autoChainMax: Math.min(10, Math.max(2, museAccounts.length)),
          autoChainApproval: false,
        } : {}),
      })
      if (otomatis) {
        // Aturan estafet ikut di setiap run lewat memori tim, supaya agen
        // benar-benar mengoper ke bagian berikutnya saat selesai.
        try {
          await addMaamGroupMemory(
            g.id,
            'Aturan estafet tim: kerjakan bagianmu sesuai peran, lalu oper ke anggota berikutnya dengan menulis @peran di jawaban (mis. "@design lanjutkan"). Jangan berhenti selama masih ada bagian yang belum selesai.',
          )
        } catch { /* memori best-effort, grup tetap dibuat */ }
      }
      // Simpan peran buatan sendiri ke akunnya agar tidak perlu diketik ulang
      // saat tim dibuat ulang. Kegagalan simpan peran tidak membatalkan grup.
      const roleSaveResults = await Promise.allSettled(
        museAccounts
          .filter((a) => {
            const r = museRoles[a.id]?.trim()
            return r && r !== (a.role || '').trim()
          })
          .map((a) => updateMaamAccountRole(a.id, museRoles[a.id].trim())),
      )
      const failedRoleSaves = roleSaveResults.filter((r) => r.status === 'rejected').length
      addToast(
        failedRoleSaves > 0
          ? `Tim Muse dibuat, tetapi ${failedRoleSaves} peran akun gagal disimpan permanen`
          : otomatis
            ? 'Tim Muse otomatis dibuat — agen bekerja berestafet sesuai peran'
            : 'Tim Muse dibuat — tugas akan diarahkan per peran',
        failedRoleSaves > 0 ? 'error' : 'success',
      )
      setWorkflow(otomatis ? 'a2a_relay' : 'route')
      setGroupId(g.id)
      load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal membuat tim Muse', 'error')
    } finally {
      setCreating(false)
    }
  }

  const load = async () => {
    try { setGroups(await listMaamGroups()) }
    catch (e) { addToast(e instanceof Error ? `Gagal memuat daftar tim: ${e.message}` : 'Gagal memuat daftar tim', 'error') }
  }
  useEffect(() => { load() }, [])

  const selectedGroup = groups.find((g) => g.id === groupId)

  // Muat isi editor dari grup terpilih (termasuk setelah daftar dimuat ulang).
  useEffect(() => {
    if (!selectedGroup) return
    setEditName(selectedGroup.name)
    setEditWorkflow(selectedGroup.workflow)
    setEditHops(selectedGroup.max_relay_hops)
    setEditMaxChars(selectedGroup.max_run_chars ?? 60000)
    setEditDailyLimit(selectedGroup.daily_run_limit ?? 0)
    setEditQuotaPause(selectedGroup.quota_pause_percent ?? 0)
    setEditAutoChain(!!selectedGroup.auto_chain)
    setEditAutoChainMax(selectedGroup.auto_chain_max ?? 3)
    setEditAutoChainApproval(!!selectedGroup.auto_chain_approval)
    setEditMembers(
      (selectedGroup.memberDetails?.length
        ? selectedGroup.memberDetails
        : selectedGroup.members.map((id) => ({ accountId: id, role: '', instructions: '' }))
      ).map((m) => ({ accountId: m.accountId, role: m.role || '', instructions: m.instructions || '' })),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroup?.id, groups])

  const muatJadwal = async (gid: number | '') => {
    if (!gid) { setSchedules([]); return }
    try { setSchedules(await listMaamSchedules(Number(gid))) } catch { setSchedules([]) }
  }
  useEffect(() => { void muatJadwal(groupId) }, [groupId])

  const tambahJadwal = async () => {
    if (!groupId || !schPrompt.trim() || schBusy) return
    setSchBusy(true)
    try {
      await createMaamSchedule(Number(groupId), { prompt: schPrompt.trim(), intervalMinutes: schInterval })
      setSchPrompt('')
      await muatJadwal(groupId)
      addToast('Jadwal otomatis dibuat', 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal membuat jadwal', 'error')
    } finally { setSchBusy(false) }
  }
  const toggleJadwal = async (s: MaamSchedule) => {
    try { await updateMaamSchedule(s.id, { enabled: !s.enabled }); await muatJadwal(groupId) }
    catch (e) { addToast(e instanceof Error ? e.message : 'Gagal mengubah jadwal', 'error') }
  }
  const hapusJadwal = async (id: number) => {
    try { await deleteMaamSchedule(id); await muatJadwal(groupId) }
    catch (e) { addToast(e instanceof Error ? e.message : 'Gagal menghapus jadwal', 'error') }
  }

  const simpanEditTim = async () => {
    if (!groupId || savingEdit) return
    if (editMembers.length === 0) { addToast('Tim harus punya minimal satu anggota', 'error'); return }
    setSavingEdit(true)
    try {
      await updateMaamGroup(Number(groupId), {
        name: editName.trim() || selectedGroup?.name,
        workflow: editWorkflow,
        maxRelayHops: editHops,
        maxRunChars: Number(editMaxChars) || 0,
        dailyRunLimit: Number(editDailyLimit) || 0,
        quotaPausePercent: Number(editQuotaPause) || 0,
        autoChain: editAutoChain,
        autoChainMax: Number(editAutoChainMax) || 3,
        autoChainApproval: editAutoChainApproval,
        members: editMembers.map((m) => ({
          accountId: m.accountId,
          role: m.role.trim().slice(0, 80),
          instructions: m.instructions.trim().slice(0, 2000),
        })),
      })
      addToast('Tim diperbarui', 'success')
      await load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menyimpan tim', 'error')
    } finally {
      setSavingEdit(false)
    }
  }
  const memberAccounts = (selectedGroup?.members ?? [])
    .map((id) => accounts.find((a) => a.id === id))
    .filter((a): a is MaamStateAccount => Boolean(a))
  const accountOf = (accountId?: number, alias?: string, provider?: string) => {
    const acct = accountId !== undefined ? accounts.find((a) => a.id === accountId) : undefined
    return {
      alias: alias || acct?.alias || (accountId !== undefined ? `Akun #${accountId}` : 'Sistem'),
      provider: provider || acct?.provider,
    }
  }

  const toChatMsgs = (msgs: MaamGroupMessage[]): ChatMsg[] => msgs.map((m) => {
    if (m.role === 'user') return { key: `h${m.id}`, kind: 'user' as const, text: m.text, at: m.createdAt }
    const who = accountOf(m.accountId ?? undefined)
    return {
      key: `h${m.id}`, kind: 'agent' as const, accountId: m.accountId ?? undefined,
      alias: who.alias, provider: who.provider, text: m.text, at: m.createdAt,
    }
  })

  // Riwayat grup dimuat dari server setiap kali grup dipilih. Bila ada
  // ingatan run grup yang masih berjalan, sambungkan ulang stream-nya:
  // replay event server memunculkan lagi status/typing tiap agent, dan
  // riwayat dimuat ulang begitu run selesai.
  useEffect(() => {
    if (!groupId) { setMessages([]); setTypingIds([]); return }
    let alive = true
    let stoppedByCleanup = false
    const controller = new AbortController()
    const gid = Number(groupId)
    listMaamGroupMessages(gid)
      .then((msgs) => { if (alive) setMessages(toChatMsgs(msgs)) })
      .catch(() => { /* riwayat gagal dimuat — percakapan live tetap jalan */ })
    const mem = loadGroupActiveRun()
    if (mem && mem.groupId === gid) {
      abortRef.current = controller
      setBusy(true)
      streamMaamRun(mem.runId, (e) => {
        if (!alive || stoppedByCleanup) return
        const accId = e.accountId
        if (e.type === 'status' && accId !== undefined) {
          setTypingIds((prev) => (prev.includes(accId) ? prev : [...prev, accId]))
          if (e.text) setStatusByAccount((prev) => ({ ...prev, [accId]: e.text! }))
        }
        if ((e.type === 'member-done' || e.type === 'error') && accId !== undefined) {
          setTypingIds((prev) => prev.filter((x) => x !== accId))
          setStatusByAccount((prev) => {
            const next = { ...prev }
            delete next[accId]
            return next
          })
        }
        if (e.type === 'approval' && e.approvalId) setPendingApproval({ runId: mem.runId, approvalId: e.approvalId, text: e.text })
      }, { signal: controller.signal })
        .then(async () => {
          if (stoppedByCleanup) return
          clearGroupActiveRun(mem.runId)
          try {
            const hist = await listMaamGroupMessages(gid)
            if (!stoppedByCleanup && hist.length > 0) setMessages(toChatMsgs(hist))
          } catch { /* tampilkan versi live apa adanya */ }
        })
        .catch(() => {
          if (!stoppedByCleanup) clearGroupActiveRun(mem.runId)
        })
        .finally(() => {
          if (stoppedByCleanup) return
          abortRef.current = null
          setPendingApproval(null)
          setTypingIds([])
          setStatusByAccount({})
          setBusy(false)
        })
    }
    return () => {
      alive = false
      stoppedByCleanup = true
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, typingIds])

  // Pratinjau web: pasang cookie staging lewat fetch ber-Bearer dulu —
  // iframe/href langsung ke endpoint API selalu 401 (tanpa header auth).
  useEffect(() => {
    if (!groupId || !(webPreview || roomTab === 'web')) return
    let alive = true
    setStagingError(null)
    authorizeMaamStaging(Number(groupId))
      .then((url) => { if (alive) setStagingUrl(url) })
      .catch((e) => { if (alive) setStagingError(e instanceof Error ? e.message : 'Web proyek belum bisa dibuka') })
    return () => { alive = false }
  }, [groupId, webPreview, roomTab, webRefresh])

  const create = async () => {
    if (creating) return
    setCreating(true)
    try {
      const g = await createMaamGroup({ name: name || 'Grup Baru', memberAccountIds: members, workflow, maxRelayHops: hops })
      addToast('Grup dibuat', 'success')
      setName('')
      setGroupId(g.id)
      load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal membuat grup', 'error')
    } finally {
      setCreating(false)
    }
  }

  const removeGroup = async () => {
    if (!groupId || !selectedGroup) return
    if (!window.confirm(`Hapus grup "${selectedGroup.name}"? Anggota dan riwayat chat grup ini ikut terhapus permanen.`)) return
    try {
      await deleteMaamGroup(Number(groupId))
      addToast('Grup dihapus', 'success')
      setGroupId('')
      setMessages([])
      setTypingIds([])
      setTarget('all')
      setPrompt('')
      setContext('')
      setAttachments([])
      load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menghapus grup', 'error')
    }
  }

  const selectTarget = (t: ChatTarget) => {
    setTarget(t)
    if (t === 'auto') setWorkflow('route')
    if (typeof t === 'number') {
      const acct = accounts.find((a) => a.id === t)
      if (acct && !prompt.trimStart().startsWith(`@${acct.alias}`)) {
        setPrompt((prev) => `@${acct.alias} ${prev}`.trimEnd())
      }
    }
  }

  type QueuedGroupMessage = NonNullable<typeof queued>
  const send = async (snapshot?: QueuedGroupMessage) => {
    const text = (snapshot?.text ?? prompt).trim()
    const gid = snapshot?.groupId ?? (groupId ? Number(groupId) : 0)
    if (!gid || !text) return
    const effWorkflow = snapshot?.workflow ?? (target === 'auto' ? 'route' : workflow)
    const targetAccountId = snapshot ? snapshot.targetAccountId : (typeof target === 'number' ? target : undefined)
    const attachmentIds = snapshot?.attachmentIds ?? attachments.map((a) => a.id)
    const contextText = snapshot?.contextText ?? context
    if (busy && !snapshot) {
      setQueued({ text, groupId: gid, workflow: effWorkflow, targetAccountId, attachmentIds, contextText })
      setPrompt('')
      addToast('Pesan diantre — akan terkirim otomatis setelah balasan selesai', 'info')
      return
    }
    const targetMembers = targetAccountId !== undefined
      ? [targetAccountId]
      : memberAccounts.map((a) => a.id)
    let sentRunId: string | null = null
    setBusy(true)
    setTypingIds(targetMembers)
    setStatusByAccount({})
    const runKey = `run-${Date.now()}`
    setMessages((prev) => [...prev, { key: `u-${Date.now()}`, kind: 'user', text, at: new Date().toISOString() }])
    if (!snapshot) setPrompt('')
    const fullPrompt = contextText.trim() ? `Konteks Bersama:\n${contextText.trim()}\n\n${text}` : text
    streamingKeysRef.current = {}
    try {
      const { runId } = await sendGroupMessage(
        gid, fullPrompt, effWorkflow, hops,
        attachmentIds, targetAccountId, snapshot?.taskId,
      )
      sentRunId = runId
      saveGroupActiveRun({ runId, groupId: gid, startedAt: Date.now() })
      const controller = new AbortController()
      abortRef.current = controller
      await streamMaamRun(runId, (e) => {
        const accId = e.accountId
        if (e.type === 'status' && !accId && e.text && /Web staging siap dilihat/i.test(e.text)) {
          setWebPreview(true)
          setMessages((prev) => [...prev, {
            key: `web-${Date.now()}-${prev.length}`,
            kind: 'system' as const,
            text: e.text!,
            at: new Date().toISOString(),
          }])
          return
        }
        if (e.type === 'status' && accId !== undefined) {
          setTypingIds((prev) => (prev.includes(accId) ? prev : [...prev, accId]))
          if (e.text) setStatusByAccount((prev) => ({ ...prev, [accId]: e.text! }))
        }
        // Teks pertama BUKAN tanda agent selesai — agent bisa lanjut
        // menjalankan perintah/render bermenit-menit sesudahnya tanpa
        // event apa pun. Indikator bekerja hanya dilepas pada error atau
        // sinyal member-done eksplisit dari server.
        if (e.type === 'member-done' && accId !== undefined) {
          setTypingIds((prev) => prev.filter((x) => x !== accId))
          setStatusByAccount((prev) => {
            const next = { ...prev }
            delete next[accId]
            return next
          })
        }
        if (e.type === 'error' && accId !== undefined) {
          setTypingIds((prev) => prev.filter((x) => x !== accId))
          setStatusByAccount((prev) => {
            const next = { ...prev }
            delete next[accId]
            return next
          })
        }
        if (e.type === 'text' && accId !== undefined) {
          setTypingIds((prev) => (prev.includes(accId) ? prev : [...prev, accId]))
          setStatusByAccount((prev) => (prev[accId] ? prev : { ...prev, [accId]: `${e.alias || 'Agen'} sedang bekerja…` }))
        }
        if (e.type === 'text' && e.text) {
          const streamId = String(accId ?? 'x')
          setMessages((prev) => {
            const existingKey = streamingKeysRef.current[streamId]
            const existingIdx = existingKey ? prev.findIndex((m) => m.key === existingKey) : -1
            if (existingIdx >= 0 && prev[existingIdx]?.kind === 'agent') {
              const copy = [...prev]
              copy[existingIdx] = { ...copy[existingIdx]!, text: copy[existingIdx]!.text + e.text! }
              return copy
            }
            const key = `${runKey}-${streamId}-${prev.length}`
            streamingKeysRef.current[streamId] = key
            const who = accountOf(accId, e.alias, e.provider)
            return [...prev, {
              key, kind: 'agent' as const, accountId: accId,
              alias: who.alias, provider: who.provider, text: e.text, at: new Date().toISOString(),
            }]
          })
        }
        if (e.type === 'error' && e.text) {
          delete streamingKeysRef.current[String(accId ?? 'x')]
          const who = accountOf(accId, e.alias, e.provider)
          setMessages((prev) => [...prev, {
            key: `err-${prev.length}-${Date.now()}`, kind: 'error', accountId: accId,
            alias: who.alias, provider: who.provider, text: e.text!, at: new Date().toISOString(),
          }])
        }
        if (e.type === 'approval' && e.approvalId) setPendingApproval({ runId, approvalId: e.approvalId, text: e.text })
      }, { signal: controller.signal })
      // Selaraskan dengan riwayat tersimpan di server: menutup celah event
      // yang terlewat bila koneksi sempat putus di tengah jalan.
      try {
        const hist = await listMaamGroupMessages(gid)
        if (hist.length > 0) setMessages(toChatMsgs(hist))
      } catch { /* tampilkan versi live apa adanya */ }
      setAttachments((prev) => prev.filter((a) => !attachmentIds.includes(a.id)))
      // Status tugas (doing → review / error → todo) diperbarui SERVER pada run
      // yang sama, jadi tetap benar walau tab ditutup. UI memuat ulang papan.
    } catch (e) {
      setMessages((prev) => [...prev, {
        key: `err-local-${Date.now()}`, kind: 'error',
        text: e instanceof Error ? e.message : 'Gagal mengirim pesan grup',
      }])
    }
    abortRef.current = null
    if (sentRunId) clearGroupActiveRun(sentRunId)
    setPendingApproval(null)
    setTypingIds([])
    setStatusByAccount({})
    setBusy(false)
  }

  /**
   * Handoff papan tugas → chat: kirim tugas ke agen PIC (atau router peran
   * bila tanpa PIC) sebagai perintah run, dengan status tugas doing → review.
   */
  const kerjakanTugas = async (task: MaamGroupTask) => {
    if (!groupId) return
    if (busy) {
      addToast('Tunggu balasan sebelumnya selesai, lalu jalankan tugas ini lagi', 'info')
      return
    }
    try { await updateMaamGroupTask(task.id, { status: 'doing' }) } catch { /* best-effort */ }
    const text = [
      `Tugas papan tim #${task.id}: ${task.title}`,
      task.detail ? `Detail: ${task.detail}` : '',
      '',
      'Kerjakan tugas ini sampai tuntas. Akhiri dengan ringkasan hasil dan cara verifikasinya.',
    ].filter(Boolean).join('\n')
    await send({
      text,
      groupId: Number(groupId),
      workflow: 'route',
      targetAccountId: task.assigneeAccountId ?? undefined,
      attachmentIds: [],
      contextText: context,
      taskId: task.id,
    })
  }

  // Pesan yang diantrekan saat balasan sebelumnya masih berjalan terkirim
  // otomatis begitu run selesai — pengguna tidak perlu menunggu untuk membalas.
  useEffect(() => {
    if (!busy && queued) {
      const q = queued
      setQueued(null)
      void send(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, queued])

  const q = searchQuery.trim().toLowerCase()
  const visibleMessages = q ? messages.filter((m) => m.text.toLowerCase().includes(q)) : messages
  let lastTimeLabel: string | null = null

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={museOpen}
            onClick={() => setMuseOpen((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium"
          >
            <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${museOpen ? 'rotate-180' : ''}`} />
            Tim Karyawan Muse AI
          </button>
          <Badge variant="outline">{museAccounts.length} akun Muse</Badge>
        </div>
        {museOpen && (
          <>
        <div className="text-[11px] text-muted-foreground">
          Tambahkan puluhan akun Muse di tab Akun, tetapkan peran tiap akun, lalu buat tim di sini.
          Mode Route hanya memanggil agen yang perannya cocok dengan perintah — tugas terbagi, token hemat.
        </div>
        {museAccounts.length === 0 ? (
          <div className="text-xs text-muted-foreground">Belum ada akun Muse. Tambahkan di tab Akun (provider Muse / Meta).</div>
        ) : (
          <>
            <div className="space-y-2">
              {museAccounts.map((a) => {
                const currentRole = (museRoles[a.id] ?? a.role ?? '').trim()
                const isPresetRole = ROLE_PRESETS.includes(currentRole)
                const customRoleValue = customRoleDrafts[a.id] ?? (currentRole && !isPresetRole ? currentRole : '')
                const roleOptions = currentRole && !isPresetRole ? [currentRole, ...ROLE_PRESETS] : ROLE_PRESETS
                const pickerOpen = rolePickerAccountId === a.id
                const setRole = (role: string, draft?: string) => {
                  setMuseRoles((prev) => ({ ...prev, [a.id]: role }))
                  setCustomRoleDrafts((prev) => ({
                    ...prev,
                    [a.id]: draft ?? (role && !ROLE_PRESETS.includes(role.trim()) ? role : ''),
                  }))
                  // Isi otomatis job desc dari template peran, TANPA menimpa
                  // instruksi yang sudah diketik sendiri (hanya kosong/template lama).
                  const tpl = ROLE_INSTRUCTIONS[role.trim()]
                  if (tpl) {
                    setMemberInstructions((prev) => {
                      const cur = (prev[a.id] ?? a.instructions ?? '').trim()
                      const isOldTemplate = Object.values(ROLE_INSTRUCTIONS).includes(cur)
                      return !cur || isOldTemplate ? { ...prev, [a.id]: tpl } : prev
                    })
                  }
                }
                return (
                  <div key={a.id} className="space-y-2 rounded-xl border border-border bg-background/60 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{a.alias}</span>
                      <button
                        type="button"
                        aria-expanded={pickerOpen}
                        onClick={() => setRolePickerAccountId(pickerOpen ? null : a.id)}
                        className={`inline-flex max-w-[55%] shrink-0 touch-manipulation items-center gap-1 rounded-full border px-2.5 py-1.5 font-medium transition ${
                          currentRole ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'
                        }`}
                      >
                        <span className="truncate">{currentRole || 'Pilih / buat peran'}</span>
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                    <textarea
                      value={memberInstructions[a.id] ?? a.instructions ?? ''}
                      onChange={(e) => setMemberInstructions((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      rows={2}
                      maxLength={2000}
                      placeholder={ROLE_INSTRUCTIONS[currentRole] || 'Instruksi tetap anggota ini (opsional)…'}
                      aria-label={`Instruksi tetap ${a.alias}`}
                      className="w-full resize-none rounded-lg border border-input bg-background px-2.5 py-2 text-[11px] text-foreground placeholder:text-muted-foreground"
                    />
                    {pickerOpen && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRole('')}
                            className={`rounded-full border px-2.5 py-1.5 transition ${
                              !currentRole ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'
                            }`}
                          >
                            Tanpa peran
                          </button>
                          {roleOptions.map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setRole(r)}
                              className={`max-w-full truncate rounded-full border px-2.5 py-1.5 transition ${
                                currentRole === r ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'
                              }`}
                            >
                              {r}
                            </button>
                          ))}
                        </div>
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Buat peran sendiri yang spesifik</span>
                          <input
                            value={customRoleValue}
                            onChange={(e) => setRole(e.target.value, e.target.value)}
                            maxLength={80}
                            placeholder="mis. Frontend React untuk landing page, Penulis SEO, editor video…"
                            aria-label={`Peran khusus ${a.alias}`}
                            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => createMuseTeam('route')} disabled={museAccounts.length === 0 || creating}>
                {creating ? 'Membuat…' : 'Buat Grup Tim Muse'} (Route per Peran)
              </Button>
              <Button variant="outline" onClick={() => createMuseTeam('otomatis')} disabled={museAccounts.length === 0 || creating}>
                {creating ? 'Membuat…' : 'Buat Tim Otomatis'} (Estafet Berantai)
              </Button>
            </div>
          </>
        )}
          </>
        )}
      </div>

      <div className="rounded-xl border border-border bg-card/40 p-4 space-y-3">
        <div className="text-sm font-medium">Buat Grup Multi-Agent</div>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama grup"
          className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
        <div className="flex flex-wrap gap-2">
          {accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setMembers((prev) => prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id])}
              className={`rounded-lg border px-2.5 py-1.5 text-xs ${members.includes(a.id) ? 'border-primary bg-primary/10' : 'border-border'}`}
            >
              {a.alias}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">Maksimal oper antar-agen: {hops}×</Badge>
          <button type="button" onClick={() => setHops(Math.max(1, hops - 1))} className="rounded-lg border border-border px-2 text-xs">−</button>
          <button type="button" onClick={() => setHops(Math.min(3, hops + 1))} className="rounded-lg border border-border px-2 text-xs">+</button>
          <span className="text-[11px] text-muted-foreground">Mode chat dipilih dari pill di bawah saat mengirim.</span>
        </div>
        <Button onClick={create} disabled={members.length === 0 || creating}>{creating ? 'Membuat…' : 'Buat Grup'}</Button>
      </div>

      {/* Edit tim yang sudah dibuat: anggota, peran, dan job desc-nya. */}
      {groupId && selectedGroup && (
        <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-expanded={editOpen}
              onClick={() => setEditOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium"
            >
              <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${editOpen ? 'rotate-180' : ''}`} />
              <span className="truncate">Edit Tim · {selectedGroup.name}</span>
            </button>
            <Badge variant="outline">{editMembers.length} anggota</Badge>
          </div>
          {editOpen && (
            <>
          <input
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Nama tim"
            aria-label="Nama tim"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-1.5">
            {WORKFLOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setEditWorkflow(w.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  editWorkflow === w.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-accent'
                }`}
              >
                {w.label}
              </button>
            ))}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
              Maks hop {editHops}
              <button type="button" aria-label="Kurangi hop" onClick={() => setEditHops((h) => Math.max(1, h - 1))} className="px-1">−</button>
              <button type="button" aria-label="Tambah hop" onClick={() => setEditHops((h) => Math.min(3, h + 1))} className="px-1">+</button>
            </span>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
              Batas karakter/run
              <input
                type="number"
                min={0}
                step={5000}
                value={editMaxChars}
                onChange={(e) => setEditMaxChars(Number(e.target.value) || 0)}
                aria-label="Batas karakter keluaran per run (0 = tanpa batas)"
                className="w-24 rounded border border-input bg-background px-1.5 py-0.5 text-xs"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
              Run/hari
              <input
                type="number"
                min={0}
                max={1000}
                value={editDailyLimit}
                onChange={(e) => setEditDailyLimit(Number(e.target.value) || 0)}
                aria-label="Batas run harian tim (0 = tanpa batas)"
                className="w-14 rounded border border-input bg-background px-1.5 py-0.5 text-xs"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
              Jeda kuota %
              <input
                type="number"
                min={0}
                max={100}
                value={editQuotaPause}
                onChange={(e) => setEditQuotaPause(Number(e.target.value) || 0)}
                aria-label="Anggota dijeda bila kuota provider mencapai persen ini (0 = 100%)"
                className="w-12 rounded border border-input bg-background px-1.5 py-0.5 text-xs"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs" title="Pipeline otomatis: selesai satu tahap, sistem langsung mengoper ke agen berikutnya sesuai urutan tim">
              <input
                type="checkbox"
                checked={editAutoChain}
                onChange={(e) => setEditAutoChain(e.target.checked)}
              />
              Rantai otomatis
            </label>
            {editAutoChain && (
              <>
                <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
                  Maks lanjutan
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={editAutoChainMax}
                    onChange={(e) => setEditAutoChainMax(Number(e.target.value) || 0)}
                    aria-label="Maks kedalaman rantai otomatis"
                    className="w-12 rounded border border-input bg-background px-1.5 py-0.5 text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs" title="Lanjutan hanya dibuat sebagai tugas, menunggu owner menjalankannya">
                  <input
                    type="checkbox"
                    checked={editAutoChainApproval}
                    onChange={(e) => setEditAutoChainApproval(e.target.checked)}
                  />
                  Perlu approval
                </label>
              </>
            )}
          </div>
          <div className="space-y-2">
            {editMembers.map((m) => {
              const acct = accounts.find((a) => a.id === m.accountId)
              const tpl = ROLE_INSTRUCTIONS[m.role.trim()]
              return (
                <div key={m.accountId} className="space-y-2 rounded-lg border border-border p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-xs font-medium">{acct?.alias || `Akun #${m.accountId}`}</span>
                    <button
                      type="button"
                      onClick={() => setEditMembers((prev) => prev.filter((x) => x.accountId !== m.accountId))}
                      className="text-[11px] text-red-500 hover:underline"
                    >
                      Keluarkan
                    </button>
                  </div>
                  <input
                    value={m.role}
                    onChange={(e) => setEditMembers((prev) => prev.map((x) => x.accountId === m.accountId ? { ...x, role: e.target.value } : x))}
                    placeholder="Peran (mis. Frontend Engineer)"
                    aria-label={`Peran ${acct?.alias || m.accountId}`}
                    className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                  />
                  <textarea
                    value={m.instructions}
                    onChange={(e) => setEditMembers((prev) => prev.map((x) => x.accountId === m.accountId ? { ...x, instructions: e.target.value } : x))}
                    rows={2}
                    maxLength={2000}
                    placeholder="Instruksi tetap anggota ini…"
                    aria-label={`Instruksi ${acct?.alias || m.accountId}`}
                    className="w-full resize-none rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px]"
                  />
                  {tpl && m.instructions.trim() !== tpl && (
                    <button
                      type="button"
                      onClick={() => setEditMembers((prev) => prev.map((x) => x.accountId === m.accountId ? { ...x, instructions: tpl } : x))}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Pakai template instruksi untuk peran ini
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={addAccountId}
              onChange={(e) => setAddAccountId(e.target.value ? Number(e.target.value) : '')}
              aria-label="Pilih akun untuk ditambahkan"
              className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">Tambah anggota…</option>
              {accounts.filter((a) => !editMembers.some((m) => m.accountId === a.id)).map((a) => (
                <option key={a.id} value={a.id}>{a.alias}</option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={addAccountId === ''}
              onClick={() => {
                if (addAccountId === '') return
                setEditMembers((prev) => [...prev, { accountId: Number(addAccountId), role: '', instructions: '' }])
                setAddAccountId('')
              }}
            >
              Tambah
            </Button>
            <span className="flex-1" />
            <Button onClick={simpanEditTim} loading={savingEdit}>Simpan Tim</Button>
          </div>
            </>
          )}
        </div>
      )}

      {groupId && (
        <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Clock3 className="h-4 w-4 text-primary" />
            <span className="text-sm font-medium">Jadwal Otomatis</span>
            <Badge variant="outline">{schedules.filter((s) => s.enabled).length} aktif</Badge>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Tim berjalan sendiri sesuai interval. Ditunda 5 menit bila masih ada run berjalan; batas run harian dan jeda kuota tetap berlaku.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={schPrompt}
              onChange={(e) => setSchPrompt(e.target.value)}
              placeholder="Perintah run terjadwal…"
              aria-label="Perintah jadwal otomatis"
              className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <select
              value={schInterval}
              onChange={(e) => setSchInterval(Number(e.target.value))}
              aria-label="Interval jadwal"
              className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
            >
              <option value={60}>Tiap 1 jam</option>
              <option value={360}>Tiap 6 jam</option>
              <option value={720}>Tiap 12 jam</option>
              <option value={1440}>Harian</option>
              <option value={10080}>Mingguan</option>
            </select>
            <Button size="sm" onClick={tambahJadwal} disabled={!schPrompt.trim()} loading={schBusy}>Tambah</Button>
          </div>
          {schedules.length === 0 ? (
            <div className="text-[11px] text-muted-foreground">Belum ada jadwal untuk tim ini.</div>
          ) : (
            <div className="space-y-2">
              {schedules.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/40 p-2.5 text-xs">
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${s.enabled ? '' : 'text-muted-foreground line-through'}`}>{s.prompt}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      tiap {s.intervalMinutes >= 1440 ? `${Math.round(s.intervalMinutes / 1440)} hari` : s.intervalMinutes >= 60 ? `${Math.round(s.intervalMinutes / 60)} jam` : `${s.intervalMinutes} menit`}
                      {' · '}berikutnya {new Date(s.nextRunAt).toLocaleString('id-ID')}
                      {s.lastStatus ? ` · terakhir: ${s.lastStatus}` : ''}
                      {s.lastError ? ` (${s.lastError.slice(0, 60)})` : ''}
                    </span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => void toggleJadwal(s)}>{s.enabled ? 'Jeda' : 'Aktifkan'}</Button>
                  <Button size="sm" variant="outline" onClick={() => void hapusJadwal(s.id)} aria-label="Hapus jadwal"><Trash2 className="h-3 w-3" /></Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {groupId && (
        <TeamOpsPanel groupId={Number(groupId)} accounts={memberAccounts} onGroupChanged={load} onRunTask={kerjakanTugas} />
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-card/40">
        {/* Header chat ala MAAM: kembali, nama grup, jumlah anggota, cari, ekspor */}
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <button
            type="button"
            aria-label="Kembali ke daftar grup"
            onClick={() => { setGroupId(''); setTarget('all'); setQueued(null); setPendingApproval(null); setStatusByAccount({}) }}
            disabled={!groupId || busy}
            className="rounded-full border border-border p-2 transition hover:bg-accent disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">
            {selectedGroup?.name || 'Obrolan Grup'}
            {groupId && <span className="ml-1.5 font-normal text-muted-foreground">({memberAccounts.length})</span>}
          </div>
          <button
            type="button"
            aria-label="Cari pesan"
            onClick={() => setShowSearch((v) => !v)}
            className={`rounded-full border p-2 transition hover:bg-accent ${showSearch ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`}
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Ekspor .md"
            title="Ekspor .md"
            onClick={() => { if (groupId) exportGroupMarkdown(Number(groupId)).catch((e) => addToast(e instanceof Error ? e.message : 'Gagal mengekspor', 'error')) }}
            disabled={!groupId}
            className="rounded-full border border-border p-2 transition hover:bg-accent disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Hapus grup"
            title="Hapus grup"
            onClick={() => void removeGroup()}
            disabled={!groupId}
            className="rounded-full border border-border p-2 text-red-500 transition hover:border-red-500/50 hover:bg-red-500/10 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>

        {showSearch && (
          <div className="border-b border-border px-3 py-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari pesan…"
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
        )}

        <div className="px-3 pt-3">
          <select
            value={groupId}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.value ? Number(e.target.value) : ''
              setGroupId(next)
              setTarget('all')
              setQueued(null)
              setPendingApproval(null)
              setStatusByAccount({})
              setTypingIds([])
              const g = groups.find((x) => x.id === next)
              if (g) setWorkflow(g.workflow)
            }}
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">Pilih grup…</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} · {WORKFLOWS.find((w) => w.id === g.workflow)?.label || g.workflow}</option>)}
          </select>
        </div>

        {/* Tab ruang: obrolan / web (seperti tab di ruang Muse) */}
        {groupId && (
          <div className="mx-3 mt-3 flex gap-1.5 border-b border-border/70 pb-2">
            {(['obrolan', 'web'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setRoomTab(t)}
                aria-pressed={roomTab === t}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  roomTab === t ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent'
                }`}
              >
                {t === 'obrolan' ? 'Obrolan utama' : 'Web proyek'}
              </button>
            ))}
          </div>
        )}

        {/* Kartu hasil web tim — dibuka langsung di ruang chat */}
        {groupId && (
          <div className="mx-3 mt-3 overflow-hidden rounded-xl border border-primary/25 bg-primary/5">
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Monitor className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold">Web proyek tim</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const url = await authorizeMaamStaging(Number(groupId))
                    window.open(url, '_blank', 'noopener,noreferrer')
                  } catch (e) {
                    addToast(e instanceof Error ? e.message : 'Web proyek belum bisa dibuka', 'error')
                  }
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-primary/40 px-2.5 text-[11px] font-semibold text-primary transition hover:bg-primary/10"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Buka
              </button>
              <button
                type="button"
                onClick={() => setWebPreview((v) => !v)}
                aria-expanded={webPreview}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[11px] font-medium transition hover:bg-accent"
              >
                <Eye className="h-3.5 w-3.5" /> {webPreview ? 'Tutup' : 'Pratinjau'}
              </button>
              <button
                type="button"
                onClick={() => setWebRefresh((n) => n + 1)}
                title="Muat ulang pratinjau"
                aria-label="Muat ulang pratinjau"
                className="inline-flex min-h-9 items-center rounded-lg border border-border px-2.5 text-[11px] transition hover:bg-accent"
              >
                ↻
              </button>
            </div>
            {(webPreview || roomTab === 'web') && stagingError && (
              <div className="border-t border-border px-3 py-3 text-xs text-muted-foreground">
                Web proyek belum bisa dibuka: {stagingError}. Mungkin tim belum membuat web proyek, atau staging belum dikonfigurasi admin.
              </div>
            )}
            {(webPreview || roomTab === 'web') && stagingUrl && !stagingError && (
              <iframe
                key={`${groupId}-${webRefresh}`}
                src={`${stagingUrl}${stagingUrl.includes('?') ? '&' : '?'}v=${webRefresh}`}
                title="Pratinjau web proyek tim"
                className={`${roomTab === 'web' ? 'h-[28rem]' : 'h-72'} w-full border-0 bg-background`}
                // Tanpa allow-same-origin: artefak tim adalah kode tak
                // tepercaya — allow-scripts + allow-same-origin di origin
                // yang sama membatalkan sandbox (skrip bisa membaca token
                // login di localStorage). Router juga mengirim CSP sandbox
                // yang sama untuk pembukaan langsung di tab baru.
                sandbox="allow-scripts allow-forms allow-popups allow-modals"
              />
            )}
          </div>
        )}

        {/* Riwayat + balasan live */}
        <div ref={scrollRef} className={`${roomTab === 'web' ? 'hidden' : 'h-96'} space-y-3 overflow-y-auto px-3 py-3`}>
          {!groupId ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
              Pilih grup untuk mulai mengobrol.
            </div>
          ) : visibleMessages.length === 0 && typingIds.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
              {q ? 'Tidak ada pesan yang cocok dengan pencarian.' : 'Belum ada percakapan — kirim pesan pertama Anda.'}
            </div>
          ) : (
            <>
              {visibleMessages.map((m) => {
                const tLabel = timeLabel(m.at)
                const showTime = m.kind === 'user' && tLabel && tLabel !== lastTimeLabel
                if (tLabel) lastTimeLabel = tLabel
                if (m.kind === 'system') {
                  return (
                    <div key={m.key} className="flex justify-center">
                      <div className="max-w-[90%] rounded-xl border border-primary/25 bg-primary/10 px-3 py-2 text-center text-xs text-primary">
                        <ChatText text={m.text} />
                      </div>
                    </div>
                  )
                }
                if (m.kind === 'user') {
                  return (
                    <div key={m.key}>
                      {showTime && <div className="mb-2 text-center text-[11px] text-muted-foreground">{tLabel}</div>}
                      <div className="flex items-start justify-end gap-2">
                        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-emerald-500 px-3 py-2 text-sm text-white">
                          <ChatText text={m.text} />
                        </div>
                        <Avatar alias="Saya" tone="user" />
                      </div>
                    </div>
                  )
                }
                const who = accountOf(m.accountId, m.alias, m.provider)
                return (
                  <div key={m.key} className="flex items-start gap-2">
                    <Avatar alias={who.alias} provider={who.provider} tone={m.kind === 'error' ? 'error' : 'agent'} />
                    <div className="min-w-0 max-w-[85%]">
                      <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold">{who.alias}</span>
                        {who.provider && (
                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                            {PROVIDER_LABELS[who.provider] || who.provider}
                          </span>
                        )}
                        {m.kind === 'error' && (
                          <span className="rounded-md bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-500">gagal</span>
                        )}
                      </div>
                      <div className={`whitespace-pre-wrap rounded-2xl rounded-tl-sm px-3 py-2 text-sm ${
                        m.kind === 'error' ? 'border border-red-500/40 bg-red-500/10' : 'bg-secondary/70'
                      }`}>
                        <ChatText text={m.text} accountId={m.accountId} />
                      </div>
                    </div>
                  </div>
                )
              })}
              {!q && typingIds.map((id) => {
                const acct = accounts.find((a) => a.id === id)
                if (!acct) return null
                return (
                  <div key={`typing-${id}`} className="flex items-start gap-2">
                    <Avatar alias={acct.alias} provider={acct.provider} pulse />
                    <div className="min-w-0 max-w-[85%]">
                      <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold">{acct.alias}</span>
                        <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                          {PROVIDER_LABELS[acct.provider] || acct.provider}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-500">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <TypingLabel label={statusByAccount[id] || 'Mengetik…'} />
                        </span>
                      </div>
                      <div className="flex items-center gap-1 rounded-2xl rounded-tl-sm bg-secondary/70 px-3 py-2.5">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:150ms]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:300ms]" />
                      </div>
                    </div>
                  </div>
                )
              })}
            </>
          )}
        </div>

        <textarea
          value={context}
          onChange={(e) => setContext(e.target.value)}
          rows={1}
          placeholder="Konteks Bersama (opsional)"
          className="mx-3 w-[calc(100%-1.5rem)] rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />

        {pendingApproval && (
          <div className="mx-3 mt-2 flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <span className="flex-1">Menunggu persetujuan{pendingApproval.text ? `: ${pendingApproval.text}` : ''} untuk melanjutkan.</span>
            <Button size="sm" onClick={async () => { try { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'approve'); setPendingApproval(null) } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal menyetujui — coba lagi', 'error') } }}>
              Setujui
            </Button>
            <Button size="sm" variant="outline" onClick={async () => { try { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'reject'); setPendingApproval(null) } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal menolak — coba lagi', 'error') } }}>
              Tolak
            </Button>
          </div>
        )}

        {/* Mode + target ala MAAM */}
        <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
          <span className="text-[11px] font-medium text-muted-foreground">Mode</span>
          {WORKFLOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => { setWorkflow(w.id); if (target === 'auto') setTarget('all') }}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                workflow === w.id && target !== 'auto'
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border text-muted-foreground hover:bg-accent'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-1 pt-1.5">
          <button
            type="button"
            onClick={() => setTarget('all')}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
              target === 'all' ? 'border-blue-500 bg-blue-500/15 text-blue-500' : 'border-border text-muted-foreground hover:bg-accent'
            }`}
          >
            <Users className="h-3 w-3" /> Semua anggota
          </button>
          <button
            type="button"
            onClick={() => selectTarget('auto')}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
              target === 'auto' ? 'border-dashed border-emerald-500 text-emerald-500' : 'border-dashed border-border text-muted-foreground hover:bg-accent'
            }`}
          >
            <Sparkles className="h-3 w-3" /> Otomatis
          </button>
          {memberAccounts.map((a) => (
            <button
              key={a.id}
              type="button"
              title={a.alias}
              onClick={() => selectTarget(a.id)}
              className={`max-w-[160px] shrink-0 truncate rounded-full border px-3 py-1 text-xs font-medium transition ${
                target === a.id ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'
              }`}
            >
              @{a.alias}
            </button>
          ))}
        </div>

        {queued && (
          <div className="mx-3 mb-1 flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate">Antre: “{queued.text}” — terkirim otomatis setelah balasan selesai</span>
            <button type="button" aria-label="Batalkan pesan antrean" onClick={() => setQueued(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-3 pb-1">
            {attachments.map((a) => (
              <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px]">
                {a.name}
                <button type="button" aria-label={`Hapus ${a.name}`} onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Input ala MAAM: lampiran (Zap), teks, Kirim */}
        <div className="flex items-end gap-2 px-3 pb-3 pt-1.5">
          <label
            className="shrink-0 cursor-pointer rounded-full border border-border p-2.5 transition hover:bg-accent"
            title="Lampiran"
          >
            <Zap className="h-4 w-4" />
            <input type="file" multiple className="hidden" onChange={(e) => pickFiles(e.target.files)} />
          </label>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() }
            }}
            rows={2}
            placeholder="Ketik pesan. Pakai @ untuk menyebut anggota…"
            className="min-w-0 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!groupId || !prompt.trim()}
            className="shrink-0 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Antrekan' : 'Kirim'}
          </button>
          {busy && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="shrink-0 rounded-full border border-border px-4 py-2.5 text-sm font-medium transition hover:bg-accent"
            >
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
