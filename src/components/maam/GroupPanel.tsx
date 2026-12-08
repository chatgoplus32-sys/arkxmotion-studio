import { useEffect, useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  createMaamGroup,
  exportGroupMarkdown,
  listMaamGroups,
  resolveMaamRunApproval,
  sendGroupMessage,
  streamMaamRun,
  type MaamGroup,
  type MaamStateAccount,
} from '@/lib/maam'

const WORKFLOWS: { id: MaamGroup['workflow']; label: string }[] = [
  { id: 'parallel', label: 'Paralel' },
  { id: 'review', label: 'Review' },
  { id: 'a2a_relay', label: 'A2A' },
]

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
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingApproval, setPendingApproval] = useState<{ runId: string; approvalId: string } | null>(null)

  const load = async () => {
    try { setGroups(await listMaamGroups()) } catch { /* biarkan kosong */ }
  }
  useEffect(() => { load() }, [])

  const create = async () => {
    try {
      const g = await createMaamGroup({ name: name || 'Grup Baru', memberAccountIds: members, workflow, maxRelayHops: hops })
      addToast('Grup dibuat', 'success')
      setName('')
      setGroupId(g.id)
      load()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal membuat grup', 'error')
    }
  }

  const send = async () => {
    if (!groupId || !prompt.trim()) return
    setBusy(true)
    const fullPrompt = context.trim() ? `Konteks Bersama:\n${context.trim()}\n\n${prompt}` : prompt
    setLines((prev) => [...prev, `> ${prompt}`])
    try {
      const { runId } = await sendGroupMessage(Number(groupId), fullPrompt, workflow, hops)
      await streamMaamRun(runId, (e) => {
        if (e.type === 'text' && e.text) setLines((prev) => [...prev, e.text!])
        if (e.type === 'error' && e.text) setLines((prev) => [...prev, `Error: ${e.text}`])
        if (e.type === 'approval' && e.approvalId) setPendingApproval({ runId, approvalId: e.approvalId })
      })
      setPrompt('')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengirim pesan grup', 'error')
    }
    setBusy(false)
  }

  return (
    <div className="space-y-4">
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
        <div className="flex flex-wrap gap-2">
          {WORKFLOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setWorkflow(w.id)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs ${workflow === w.id ? 'border-primary bg-primary/10' : 'border-border'}`}
            >
              {w.label}
            </button>
          ))}
          <Badge variant="outline">Maks hop: {hops}</Badge>
          <button type="button" onClick={() => setHops(Math.max(1, hops - 1))} className="rounded-lg border border-border px-2 text-xs">−</button>
          <button type="button" onClick={() => setHops(Math.min(3, hops + 1))} className="rounded-lg border border-border px-2 text-xs">+</button>
        </div>
        <Button onClick={create} disabled={members.length === 0}>Buat Grup</Button>
      </div>

      <div className="rounded-xl border border-border bg-card/40 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium">Obrolan Grup</div>
          <select
            value={groupId}
            onChange={(e) => setGroupId(e.target.value ? Number(e.target.value) : '')}
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">Pilih grup…</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} · {g.workflow}</option>)}
          </select>
        </div>
        <textarea
          value={context}
          onChange={(e) => setContext(e.target.value)}
          rows={2}
          placeholder="Konteks Bersama (opsional)"
          className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder={`Pesan… gunakan @nama untuk menyebut anggota`}
          className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
        {pendingApproval && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <span className="flex-1">Anggota grup menunggu persetujuan untuk melanjutkan.</span>
            <Button size="sm" onClick={async () => { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'approve'); setPendingApproval(null) }}>
              Setujui
            </Button>
            <Button size="sm" variant="outline" onClick={async () => { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'reject'); setPendingApproval(null) }}>
              Tolak
            </Button>
          </div>
        )}
        <div className="flex gap-2">
          <Button onClick={send} disabled={busy || !groupId}>{busy ? 'Mengirim…' : 'Kirim ke Grup'}</Button>
          <Button variant="outline" onClick={() => groupId && exportGroupMarkdown(Number(groupId))} disabled={!groupId}>
            Ekspor .md
          </Button>
        </div>
        <div className="max-h-80 space-y-1 overflow-auto rounded-xl bg-secondary/40 p-3 text-sm">
          {lines.length === 0 ? <div className="text-muted-foreground">Belum ada percakapan.</div> : lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      </div>
    </div>
  )
}
