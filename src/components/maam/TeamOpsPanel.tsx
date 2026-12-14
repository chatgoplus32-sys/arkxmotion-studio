import { useCallback, useEffect, useState } from 'react'
import { Badge, Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  addMaamGroupMemory,
  createMaamGroupTask,
  deleteMaamGroupMemory,
  deleteMaamGroupTask,
  deleteMaamGroupTemplate,
  instantiateMaamGroupTemplate,
  listMaamApprovalLog,
  listMaamGroupMemory,
  listMaamGroupRuns,
  listMaamGroupTasks,
  listMaamGroupTemplates,
  saveMaamGroupTemplate,
  updateMaamGroupTask,
  type MaamAuditEntry,
  type MaamGroupMemory,
  type MaamGroupRun,
  type MaamGroupTask,
  type MaamGroupTemplate,
  type MaamStateAccount,
  type MaamTaskStatus,
} from '@/lib/maam'
import { Check, ClipboardList, History, Loader2, Plus, Trash2, Users } from 'lucide-react'

const OPS_TABS = ['Tugas', 'Memori', 'Riwayat', 'Template'] as const
type OpsTab = typeof OPS_TABS[number]

const NEXT_STATUS: Record<MaamTaskStatus, MaamTaskStatus> = { todo: 'doing', doing: 'review', review: 'done', done: 'todo' }
const STATUS_LABEL: Record<MaamTaskStatus, string> = { todo: 'Antre', doing: 'Dikerjakan', review: 'Review', done: 'Selesai' }

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * Panel operasional tim di dalam tab Grup (satu wadah Multi-Agent):
 * papan tugas + handoff antar anggota, memori tim yang otomatis ikut tiap run,
 * riwayat run, log auto-approve, dan template tim.
 */
export function TeamOpsPanel({
  groupId,
  accounts,
  onGroupChanged,
}: {
  groupId: number
  accounts: MaamStateAccount[]
  onGroupChanged?: () => void
}) {
  const addToast = useToastStore((s) => s.addToast)
  const [tab, setTab] = useState<OpsTab>('Tugas')
  const [tasks, setTasks] = useState<MaamGroupTask[]>([])
  const [runs, setRuns] = useState<MaamGroupRun[]>([])
  const [memory, setMemory] = useState<MaamGroupMemory[]>([])
  const [templates, setTemplates] = useState<MaamGroupTemplate[]>([])
  const [audit, setAudit] = useState<MaamAuditEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [taskTitle, setTaskTitle] = useState('')
  const [taskAssignee, setTaskAssignee] = useState<number | ''>('')
  const [memoryDraft, setMemoryDraft] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [t, r, m, tp, a] = await Promise.all([
        listMaamGroupTasks(groupId).catch(() => []),
        listMaamGroupRuns(groupId).catch(() => []),
        listMaamGroupMemory(groupId).catch(() => []),
        listMaamGroupTemplates().catch(() => []),
        listMaamApprovalLog().catch(() => []),
      ])
      setTasks(t); setRuns(r); setMemory(m); setTemplates(tp); setAudit(a)
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => { void load() }, [load])

  const run = async (fn: () => Promise<void>, success?: string) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      if (success) addToast(success, 'success')
      await load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Aksi gagal', 'error')
    } finally {
      setBusy(false)
    }
  }

  const aliasOf = (id: number | null) => (id ? accounts.find((a) => a.id === id)?.alias || `Akun #${id}` : 'tanpa penanggung jawab')

  return (
    <div className="rounded-xl border border-border bg-card/40 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium"><ClipboardList className="h-4 w-4 text-primary" /> Operasional Tim</div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {OPS_TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${tab === t ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Tugas' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Tugas baru (mis. Buat halaman login)"
              aria-label="Judul tugas"
              className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <select
              value={taskAssignee}
              onChange={(e) => setTaskAssignee(e.target.value ? Number(e.target.value) : '')}
              aria-label="Penanggung jawab"
              className="rounded-xl border border-input bg-background px-2 py-2 text-xs"
            >
              <option value="">Tanpa PIC</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
            </select>
            <Button
              size="sm"
              disabled={busy || !taskTitle.trim()}
              onClick={() => run(async () => {
                await createMaamGroupTask(groupId, { title: taskTitle, assigneeAccountId: taskAssignee || null })
                setTaskTitle('')
                setTaskAssignee('')
              }, 'Tugas ditambahkan')}
            >
              <Plus className="h-3.5 w-3.5" /> Tambah
            </Button>
          </div>
          {tasks.length === 0 ? (
            <div className="text-xs text-muted-foreground">Belum ada tugas tim.</div>
          ) : tasks.map((t) => (
            <div key={t.id} className="rounded-lg border border-border/70 p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`min-w-0 flex-1 ${t.status === 'done' ? 'line-through opacity-60' : ''}`}>{t.title}</span>
                <Badge variant={t.status === 'done' ? 'success' : t.status === 'review' ? 'warning' : 'outline'}>{STATUS_LABEL[t.status]}</Badge>
                <select
                  value={t.assigneeAccountId ?? ''}
                  aria-label={`PIC ${t.title}`}
                  onChange={(e) => run(async () => { await updateMaamGroupTask(t.id, { assigneeAccountId: e.target.value ? Number(e.target.value) : null }) })}
                  className="rounded-lg border border-input bg-background px-1.5 py-1 text-[11px]"
                >
                  <option value="">Tanpa PIC</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
                </select>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await updateMaamGroupTask(t.id, { status: NEXT_STATUS[t.status] }) })}>
                  {t.status === 'review' ? <Check className="h-3.5 w-3.5" /> : null} {NEXT_STATUS[t.status] === 'done' ? 'Selesaikan' : `→ ${STATUS_LABEL[NEXT_STATUS[t.status]]}`}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { await deleteMaamGroupTask(t.id) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">PIC: {aliasOf(t.assigneeAccountId)}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'Memori' && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">Keputusan/konvensi tim yang otomatis dikirim sebagai konteks di setiap run berikutnya.</p>
          <div className="flex flex-wrap gap-2">
            <input
              value={memoryDraft}
              onChange={(e) => setMemoryDraft(e.target.value)}
              placeholder="mis. Stack: React + Express, konvensi commit: feat/fix"
              aria-label="Catatan memori tim"
              className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <Button
              size="sm"
              disabled={busy || !memoryDraft.trim()}
              onClick={() => run(async () => { await addMaamGroupMemory(groupId, memoryDraft); setMemoryDraft('') }, 'Memori tim disimpan')}
            >
              <Plus className="h-3.5 w-3.5" /> Simpan
            </Button>
          </div>
          {memory.length === 0 ? (
            <div className="text-xs text-muted-foreground">Memori tim masih kosong.</div>
          ) : memory.map((m) => (
            <div key={m.id} className="flex items-start gap-2 rounded-lg border border-border/70 p-2.5 text-xs">
              <span className="min-w-0 flex-1">{m.note}</span>
              <button type="button" aria-label="Hapus memori" disabled={busy} onClick={() => run(async () => { await deleteMaamGroupMemory(m.id) })}>
                <Trash2 className="h-3.5 w-3.5 text-red-500" />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'Riwayat' && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-xs font-medium"><History className="h-3.5 w-3.5" /> Riwayat run</div>
            {runs.length === 0 ? (
              <div className="text-xs text-muted-foreground">Belum ada run.</div>
            ) : runs.slice(0, 15).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 border-b border-border/50 py-1.5 text-[11px] last:border-0">
                <Badge variant={r.status === 'done' ? 'success' : r.status === 'running' ? 'outline' : 'warning'}>{r.status}</Badge>
                <span className="text-muted-foreground">{r.workflow || 'grup'} · {formatDateTime(r.createdAt)}</span>
                <span className="min-w-0 flex-1 truncate">{r.promptPreview || (r.error ? `Error: ${r.error}` : '')}</span>
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-xs font-medium"><Users className="h-3.5 w-3.5" /> Log auto-approve</div>
            {audit.length === 0 ? (
              <div className="text-xs text-muted-foreground">Belum ada approval otomatis tercatat.</div>
            ) : audit.slice(0, 12).map((a) => (
              <div key={a.id} className="flex items-center gap-2 border-b border-border/50 py-1 text-[11px] last:border-0">
                <span className="rounded bg-secondary px-1.5 py-0.5 font-mono">{a.action}</span>
                <span className="text-muted-foreground">{aliasOf(a.accountId)} · {formatDateTime(a.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'Template' && (
        <div className="space-y-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(async () => { await saveMaamGroupTemplate(groupId) }, 'Tim disimpan sebagai template')}
          >
            Simpan tim ini sebagai template
          </Button>
          {templates.length === 0 ? (
            <div className="text-xs text-muted-foreground">Belum ada template tim.</div>
          ) : templates.map((tp) => (
            <div key={tp.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 p-2.5 text-xs">
              <span className="min-w-0 flex-1 truncate">{tp.name} <span className="text-muted-foreground">· {tp.config.members.length} anggota · {tp.config.workflow}</span></span>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => run(async () => {
                  const g = await instantiateMaamGroupTemplate(tp.id)
                  addToast(`Tim baru #${g.id} dibuat dari template`, 'success')
                  onGroupChanged?.()
                })}
              >
                Buat tim
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { await deleteMaamGroupTemplate(tp.id) })}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
