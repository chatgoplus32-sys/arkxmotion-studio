import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  resolveMaamRunApproval,
  sendDirectMessage,
  streamMaamRun,
  uploadMaamAttachment,
  type MaamAttachmentRef,
  type MaamStateAccount,
} from '@/lib/maam'
import { ChatText } from './ChatText'

export function ChatPanel({ accounts }: { accounts: MaamStateAccount[] }) {
  const addToast = useToastStore((s) => s.addToast)
  const [accountId, setAccountId] = useState<number | ''>('')
  const [prompt, setPrompt] = useState('')
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState('')
  const [statusText, setStatusText] = useState('')
  const [pendingApproval, setPendingApproval] = useState<{ runId: string; approvalId: string; text?: string } | null>(null)
  const [attachments, setAttachments] = useState<MaamAttachmentRef[]>([])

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

  const send = async (override?: string) => {
    const text = (override ?? prompt).trim()
    if (!accountId || !text) return
    if (busy && override === undefined) {
      setQueued(text)
      setPrompt('')
      addToast('Pesan diantre — akan terkirim otomatis setelah balasan selesai', 'info')
      return
    }
    setBusy(true)
    setStatusText('')
    setLines((prev) => [...prev, `> ${text}`])
    try {
      const { runId } = await sendDirectMessage(Number(accountId), text, attachments.map((a) => a.id))
      await streamMaamRun(runId, (e) => {
        if (e.type === 'status' && e.text) setStatusText(e.text)
        if (e.type === 'text' && e.text) setLines((prev) => [...prev, e.text!])
        if (e.type === 'error' && e.text) setLines((prev) => [...prev, `Error: ${e.text}`])
        if (e.type === 'approval' && e.approvalId) setPendingApproval({ runId, approvalId: e.approvalId, text: e.text })
      })
      setPrompt('')
      setAttachments([])
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengirim pesan', 'error')
    }
    setBusy(false)
    setStatusText('')
  }

  useEffect(() => {
    if (!busy && queued && accountId) {
      const q = queued
      setQueued('')
      void send(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, queued, accountId])

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Chat Langsung per Akun</div>
      <select
        value={accountId}
        disabled={busy}
        onChange={(e) => {
          setAccountId(e.target.value ? Number(e.target.value) : '')
          setLines([])
          setStatusText('')
          setPendingApproval(null)
          setQueued('')
          setAttachments([])
        }}
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm disabled:opacity-50"
      >
        <option value="">Pilih akun…</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias} ({a.provider})</option>)}
      </select>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        placeholder="Tulis pesan…"
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent">
          📎 Lampiran
          <input type="file" multiple className="hidden" onChange={(e) => pickFiles(e.target.files)} />
        </label>
        {attachments.map((a) => (
          <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px]">
            {a.name}
            <button type="button" onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}>✕</button>
          </span>
        ))}
      </div>
      {busy && statusText && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span className="truncate">{statusText}</span>
        </div>
      )}
      {queued && (
        <div className="flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate">Antre: “{queued}” — terkirim otomatis setelah balasan selesai</span>
          <button type="button" aria-label="Batalkan pesan antrean" onClick={() => setQueued('')}>✕</button>
        </div>
      )}
      <Button onClick={() => void send()} disabled={!accountId || !prompt.trim()}>{busy ? 'Antrekan' : 'Kirim'}</Button>
      {pendingApproval && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span className="flex-1">Menunggu persetujuan{pendingApproval.text ? `: ${pendingApproval.text}` : ''} untuk melanjutkan.</span>
          <Button size="sm" onClick={async () => { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'approve'); setPendingApproval(null) }}>
            Setujui
          </Button>
          <Button size="sm" variant="outline" onClick={async () => { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'reject'); setPendingApproval(null) }}>
            Tolak
          </Button>
        </div>
      )}
      <div className="max-h-80 space-y-1 overflow-auto rounded-xl bg-secondary/40 p-3 text-sm">
        {lines.length === 0 ? <div className="text-muted-foreground">Belum ada percakapan.</div> : lines.map((line, i) => (
          <div key={i} className="whitespace-pre-wrap"><ChatText text={line} accountId={accountId ? Number(accountId) : undefined} /></div>
        ))}
      </div>
    </div>
  )
}
