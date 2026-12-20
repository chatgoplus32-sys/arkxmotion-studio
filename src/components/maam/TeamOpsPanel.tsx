import { useCallback, useEffect, useState } from 'react'
import { Badge, Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  addMaamGroupFile,
  addMaamGroupMemory,
  createMaamGroupTask,
  deleteMaamGroupFile,
  deleteMaamGroupMemory,
  deleteMaamGroupTask,
  deleteMaamGroupTemplate,
  instantiateMaamGroupTemplate,
  listMaamApprovalLog,
  listMaamGroupFiles,
  listMaamGroupMemory,
  listMaamGroupRuns,
  listMaamGroupTasks,
  listMaamGroupTemplates,
  saveMaamGroupTemplate,
  updateMaamGroupTask,
  uploadMaamAttachment,
  type MaamAuditEntry,
  type MaamGroupFile,
  type MaamGroupMemory,
  type MaamGroupRun,
  type MaamGroupTask,
  type MaamGroupTemplate,
  type MaamStateAccount,
  type MaamTaskStatus,
} from '@/lib/maam'
import { ClipboardList, FileText, History, Loader2, Plus, Trash2, Users } from 'lucide-react'

const OPS_TABS = ['Tugas', 'Memori', 'File', 'Riwayat', 'Template'] as const
type OpsTab = typeof OPS_TABS[number]

const NEXT_STATUS: Record<MaamTaskStatus, MaamTaskStatus> = { todo: 'doing', doing: 'review', review: 'done', done: 'todo' }
const STATUS_LABEL: Record<MaamTaskStatus, string> = { todo: 'Antre', doing: 'Dikerjakan', review: 'Review', done: 'Selesai' }

/** Durasi run dari created_at → updated_at ('' bila timestamp tidak sah). */
function durasiRun(r: MaamGroupRun): string {
  const parse = (v: string) => {
    const d = new Date(v.includes('T') ? v : v.replace(' ', 'T') + 'Z')
    return d.getTime()
  }
  const ms = parse(r.updatedAt) - parse(r.createdAt)
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const dtk = Math.round(ms / 1000)
  return dtk < 60 ? `${dtk} dtk` : dtk < 3600 ? `${Math.round(dtk / 60)} mnt` : `${(dtk / 3600).toFixed(1)} jam`
}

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
  onRunTask,
}: {
  groupId: number
  accounts: MaamStateAccount[]
  onGroupChanged?: () => void
  /** Handoff: kirim tugas ini ke agen PIC lewat chat grup. */
  onRunTask?: (task: MaamGroupTask) => Promise<void> | void
}) {
  const addToast = useToastStore((s) => s.addToast)
  const [tab, setTab] = useState<OpsTab>('Tugas')
  const [tasks, setTasks] = useState<MaamGroupTask[]>([])
  const [runs, setRuns] = useState<MaamGroupRun[]>([])
  const [memory, setMemory] = useState<MaamGroupMemory[]>([])
  const [groupFiles, setGroupFiles] = useState<MaamGroupFile[]>([])
  const [fileBusy, setFileBusy] = useState(false)
  const [templates, setTemplates] = useState<MaamGroupTemplate[]>([])
  const [audit, setAudit] = useState<MaamAuditEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [taskTitle, setTaskTitle] = useState('')
  const [taskAssignee, setTaskAssignee] = useState<number | ''>('')
  const [taskDepends, setTaskDepends] = useState<number | ''>('')
  const [memoryDraft, setMemoryDraft] = useState('')
  // Cakupan memori: tim (semua agen) atau pribadi satu anggota.
  const [memoryScope, setMemoryScope] = useState<'team' | number>('team')

  const [loadFailed, setLoadFailed] = useState(0)
  const load = useCallback(async () => {
    setLoading(true)
    let failed = 0
    const guard = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
      try { return await p } catch { failed += 1; return fallback }
    }
    try {
      const [t, r, m, f, tp, a] = await Promise.all([
        guard(listMaamGroupTasks(groupId), []),
        guard(listMaamGroupRuns(groupId), []),
        guard(listMaamGroupMemory(groupId), []),
        guard(listMaamGroupFiles(groupId), []),
        guard(listMaamGroupTemplates(), []),
        guard(listMaamApprovalLog(), []),
      ])
      setTasks(t); setRuns(r); setMemory(m); setGroupFiles(f); setTemplates(tp); setAudit(a)
      setLoadFailed(failed)
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => { void load() }, [load])

  const unggahFile = async (daftar: FileList | null) => {
    if (!daftar || daftar.length === 0 || fileBusy) return
    setFileBusy(true)
    let gagal = 0
    try {
      for (const file of Array.from(daftar)) {
        try {
          const ref = await uploadMaamAttachment(file)
          await addMaamGroupFile(groupId, ref.id)
        } catch {
          gagal += 1
        }
      }
      await load()
      addToast(gagal > 0 ? `${gagal} file gagal diunggah` : 'File dibagikan ke tim', gagal > 0 ? 'error' : 'success')
    } finally {
      setFileBusy(false)
    }
  }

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
      {loadFailed > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs">
          <span className="min-w-0 flex-1">Sebagian data operasional gagal dimuat ({loadFailed} bagian) — daftar kosong di bawah belum tentu benar-benar kosong.</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>Coba lagi</Button>
        </div>
      )}

      {/* Bar hasil project tim: proporsi tugas per status + persentase selesai. */}
      {(() => {
        const total = tasks.length
        const done = tasks.filter((t) => t.status === 'done').length
        const review = tasks.filter((t) => t.status === 'review').length
        const doing = tasks.filter((t) => t.status === 'doing').length
        const todo = tasks.filter((t) => t.status === 'todo').length
        const pct = total > 0 ? Math.round((done / total) * 100) : 0
        const seg = (n: number) => (total > 0 ? (n / total) * 100 : 0)
        return (
          <div className="mb-3 rounded-lg border border-border/70 bg-background/40 p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium">Progres project</span>
              <span className="tabular-nums text-muted-foreground">
                {total > 0 ? `${done}/${total} selesai · ${pct}%` : 'Belum ada tugas'}
              </span>
            </div>
            <div
              className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-secondary"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progres hasil project tim"
            >
              <span className="bg-emerald-500 transition-[width]" style={{ width: `${seg(done)}%` }} />
              <span className="bg-amber-500 transition-[width]" style={{ width: `${seg(review)}%` }} />
              <span className="bg-sky-500 transition-[width]" style={{ width: `${seg(doing)}%` }} />
              <span className="bg-muted-foreground/40 transition-[width]" style={{ width: `${seg(todo)}%` }} />
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Selesai {done}</span>
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Review {review}</span>
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-sky-500" /> Dikerjakan {doing}</span>
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" /> Antre {todo}</span>
            </div>
          </div>
        )
      })()}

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
              <option value="">PIC otomatis (peran)</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
            </select>
            <select
              value={taskDepends}
              onChange={(e) => setTaskDepends(e.target.value ? Number(e.target.value) : '')}
              aria-label="Menunggu tugas"
              className="rounded-xl border border-input bg-background px-2 py-2 text-xs"
            >
              <option value="">Tanpa ketergantungan</option>
              {tasks.filter((t) => t.status !== 'done').map((t) => <option key={t.id} value={t.id}>Menunggu #{t.id} {t.title.slice(0, 24)}</option>)}
            </select>
            <Button
              size="sm"
              disabled={busy || !taskTitle.trim()}
              onClick={() => run(async () => {
                await createMaamGroupTask(groupId, {
                  title: taskTitle,
                  assigneeAccountId: taskAssignee || null,
                  dependsOn: taskDepends || null,
                })
                setTaskTitle('')
                setTaskAssignee('')
                setTaskDepends('')
              }, 'Tugas ditambahkan')}
            >
              <Plus className="h-3.5 w-3.5" /> Tambah
            </Button>
          </div>
          {/* Kanban: satu kolom per status; kartu bisa di-handoff ke chat. */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(['todo', 'doing', 'review', 'done'] as MaamTaskStatus[]).map((col) => {
              const colTasks = tasks.filter((t) => t.status === col)
              return (
                <div key={col} className="min-w-[190px] flex-1 rounded-lg border border-border/70 bg-background/40 p-2">
                  <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <span>{STATUS_LABEL[col]}</span>
                    <span>{colTasks.length}</span>
                  </div>
                  <div className="space-y-1.5">
                    {colTasks.length === 0 && <div className="text-[10px] text-muted-foreground/60">Kosong</div>}
                    {colTasks.map((t) => (
                      <div key={t.id} className="rounded-lg border border-border/60 bg-card/60 p-2 text-[11px]">
                        <div className={t.status === 'done' ? 'line-through opacity-60' : ''}>{t.title}</div>
                        {t.detail && <div className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">{t.detail}</div>}
                        {t.dependsOn != null && (() => {
                          const dep = tasks.find((x) => x.id === t.dependsOn)
                          const siap = dep?.status === 'done'
                          return (
                            <div className={`mt-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-[9px] font-semibold ${siap ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}`}>
                              {siap ? 'Siap' : 'Menunggu'} #{t.dependsOn}{dep ? ` · ${dep.title.slice(0, 18)}` : ''}
                            </div>
                          )
                        })()}
                        <select
                          value={t.assigneeAccountId ?? ''}
                          aria-label={`PIC ${t.title}`}
                          onChange={(e) => run(async () => { await updateMaamGroupTask(t.id, { assigneeAccountId: e.target.value ? Number(e.target.value) : null }) })}
                          className="mt-1 w-full rounded border border-input bg-background px-1 py-0.5 text-[10px]"
                        >
                          <option value="">Tanpa PIC</option>
                          {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
                        </select>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {onRunTask && t.status !== 'done' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => { await onRunTask(t); await load() }}
                              className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary transition hover:bg-primary/20 disabled:opacity-40"
                            >
                              Kerjakan
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy || (NEXT_STATUS[t.status] !== 'todo' && t.dependsOn != null && tasks.find((x) => x.id === t.dependsOn)?.status !== 'done')}
                            title={t.dependsOn != null && tasks.find((x) => x.id === t.dependsOn)?.status !== 'done' ? `Menunggu tugas #${t.dependsOn} selesai` : undefined}
                            onClick={() => run(async () => { await updateMaamGroupTask(t.id, { status: NEXT_STATUS[t.status] }) })}
                            className="rounded border border-border px-1.5 py-0.5 text-[10px] transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {NEXT_STATUS[t.status] === 'done' ? 'Selesai' : `→ ${STATUS_LABEL[NEXT_STATUS[t.status]]}`}
                          </button>
                          <button
                            type="button"
                            aria-label="Hapus tugas"
                            disabled={busy}
                            onClick={() => run(async () => { await deleteMaamGroupTask(t.id) })}
                            className="rounded border border-border px-1 py-0.5 text-red-500 transition hover:bg-red-500/10"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {tab === 'Memori' && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">Memori tim dikirim ke semua agen; memori pribadi hanya ke agen yang dipilih.</p>
          <div className="flex flex-wrap gap-2">
            <select
              value={memoryScope}
              onChange={(e) => setMemoryScope(e.target.value === 'team' ? 'team' : Number(e.target.value))}
              aria-label="Cakupan memori"
              className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="team">Memori tim</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>Pribadi: {a.alias}</option>)}
            </select>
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
              onClick={() => run(async () => {
                await addMaamGroupMemory(groupId, memoryDraft, memoryScope === 'team' ? null : memoryScope)
                setMemoryDraft('')
              }, memoryScope === 'team' ? 'Memori tim disimpan' : 'Memori agen disimpan')}
            >
              <Plus className="h-3.5 w-3.5" /> Simpan
            </Button>
          </div>
          {memory.length === 0 ? (
            <div className="text-xs text-muted-foreground">Memori tim masih kosong.</div>
          ) : memory.map((m) => (
            <div key={m.id} className="flex items-start gap-2 rounded-lg border border-border/70 p-2.5 text-xs">
              <Badge variant="outline" className="shrink-0">{m.accountId ? aliasOf(m.accountId) : 'Tim'}</Badge>
              <span className="min-w-0 flex-1">{m.note}</span>
              <button type="button" aria-label="Hapus memori" disabled={busy} onClick={() => run(async () => { await deleteMaamGroupMemory(m.id) })}>
                <Trash2 className="h-3.5 w-3.5 text-red-500" />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'File' && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">
            File yang dibagikan di sini otomatis disebut (nama + URL) sebagai konteks di setiap run tim.
          </p>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-input bg-background px-3 py-2 text-sm">
            <FileText className="h-4 w-4 text-primary" />
            {fileBusy ? 'Mengunggah…' : 'Unggah file ke workspace'}
            <input type="file" multiple className="hidden" disabled={fileBusy} onChange={(e) => { void unggahFile(e.target.files); e.target.value = '' }} />
          </label>
          {groupFiles.length === 0 ? (
            <div className="text-xs text-muted-foreground">Workspace masih kosong.</div>
          ) : groupFiles.map((f) => (
            <div key={f.id} className="flex items-center gap-2 rounded-lg border border-border/70 p-2.5 text-xs">
              <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium hover:underline">
                {f.name}
              </a>
              <span className="shrink-0 text-[10px] text-muted-foreground">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              <button type="button" aria-label={`Hapus ${f.name} dari workspace`} disabled={busy} onClick={() => run(async () => { await deleteMaamGroupFile(f.id) })}>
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
              <div key={r.id} className="border-b border-border/50 py-1.5 text-[11px] last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={r.status === 'done' ? 'success' : r.status === 'running' ? 'outline' : 'warning'}>{r.status}</Badge>
                  {r.taskId && <span className="rounded bg-secondary px-1.5 py-0.5">Tugas #{r.taskId}</span>}
                  <span className="text-muted-foreground">{r.workflow || 'grup'} · {formatDateTime(r.createdAt)}</span>
                  <span className="min-w-0 flex-1 truncate">{r.promptPreview || (r.error ? `Error: ${r.error}` : '')}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-muted-foreground">
                  <span>
                    {r.usage.length > 0
                      ? `Biaya: ${r.totalChars.toLocaleString('id-ID')} karakter — ${r.usage.map((u) => `${aliasOf(u.accountId)} ${u.chars.toLocaleString('id-ID')}`).join(' · ')}`
                      : 'Belum ada pemakaian tercatat'}
                  </span>
                  {r.summary && <span className="text-primary/80">· {r.summary}</span>}
                  <span>· durasi {durasiRun(r)}</span>
                </div>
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
