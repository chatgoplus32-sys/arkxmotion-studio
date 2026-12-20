import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  listMaamDirectMessages,
  resolveMaamRunApproval,
  sendDirectMessage,
  streamMaamRun,
  uploadMaamAttachment,
  type MaamAttachmentRef,
  type MaamStateAccount,
} from '@/lib/maam'

interface QueuedDirectMessage {
  text: string
  accountId: number
  attachmentIds: number[]
}
import { ChatText } from './ChatText'

export function ChatPanel({ accounts }: { accounts: MaamStateAccount[] }) {
  const addToast = useToastStore((s) => s.addToast)
  const [accountId, setAccountId] = useState<number | ''>('')
  const [prompt, setPrompt] = useState('')
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState<QueuedDirectMessage | null>(null)
  const [statusText, setStatusText] = useState('')
  const [pendingApproval, setPendingApproval] = useState<{ runId: string; approvalId: string; text?: string } | null>(null)
  const [attachments, setAttachments] = useState<MaamAttachmentRef[]>([])
  const abortRef = useRef<AbortController | null>(null)

  const pickFiles = async (files: FileList | File[] | null) => {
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

  const send = async (snapshot?: QueuedDirectMessage) => {
    const text = (snapshot?.text ?? prompt).trim()
    const targetAccountId = snapshot?.accountId ?? (accountId ? Number(accountId) : 0)
    if (!targetAccountId || !text) return
    if (busy && !snapshot) {
      setQueued({ text, accountId: targetAccountId, attachmentIds: attachments.map((a) => a.id) })
      setPrompt('')
      addToast('Pesan diantre — akan terkirim otomatis setelah balasan selesai', 'info')
      return
    }
    const attachmentIds = snapshot?.attachmentIds ?? attachments.map((a) => a.id)
    setBusy(true)
    setStatusText('')
    setLines((prev) => [...prev, `> ${text}`])
    try {
      const { runId } = await sendDirectMessage(targetAccountId, text, attachmentIds)
      if (!snapshot) setPrompt('')
      const controller = new AbortController()
      abortRef.current = controller
      await streamMaamRun(runId, (e) => {
        if (e.type === 'status' && e.text) setStatusText(e.text)
        if (e.type === 'text' && e.text) setLines((prev) => [...prev, e.text!])
        if (e.type === 'error' && e.text) setLines((prev) => [...prev, `Error: ${e.text}`])
        if (e.type === 'approval' && e.approvalId) setPendingApproval({ runId, approvalId: e.approvalId, text: e.text })
      }, { signal: controller.signal })
      setAttachments((prev) => prev.filter((a) => !attachmentIds.includes(a.id)))
      // Selaraskan dengan riwayat tersimpan (menutup celah event yang terlewat).
      try {
        const hist = await listMaamDirectMessages(targetAccountId)
        if (hist.length > 0) setLines(hist.map((m) => (m.role === 'user' ? `> ${m.text}` : m.text)))
      } catch { /* tampilkan versi live apa adanya */ }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') addToast('Balasan dihentikan — agen mungkin masih bekerja di server, cek riwayat nanti.', 'info')
      else addToast(e instanceof Error ? e.message : 'Gagal mengirim pesan', 'error')
    }
    abortRef.current = null
    setPendingApproval(null)
    setBusy(false)
    setStatusText('')
  }

  useEffect(() => {
    if (!busy && queued) {
      const q = queued
      setQueued(null)
      void send(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, queued])

  // Riwayat chat langsung dimuat dari server setiap akun dipilih —
  // percakapan tidak hilang saat halaman dimuat ulang.
  useEffect(() => {
    if (!accountId) return
    let alive = true
    listMaamDirectMessages(Number(accountId))
      .then((msgs) => {
        if (alive && msgs.length) setLines(msgs.map((m) => (m.role === 'user' ? `> ${m.text}` : m.text)))
      })
      .catch(() => { /* riwayat gagal dimuat — chat live tetap jalan */ })
    return () => { alive = false }
  }, [accountId])

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Chat Langsung per Akun</div>
      {accounts.length === 0 && (
        <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          Belum ada akun agent. Tambahkan dulu di tab Akun.
        </div>
      )}
      <select
        value={accountId}
        disabled={busy}
        onChange={(e) => {
          setAccountId(e.target.value ? Number(e.target.value) : '')
          setLines([])
          setStatusText('')
          setPendingApproval(null)
          setQueued(null)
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
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() }
        }}
        rows={3}
        placeholder="Tulis pesan… (Enter kirim, Shift+Enter baris baru)"
        disabled={accounts.length === 0}
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm disabled:opacity-50"
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent">
          📎 Lampiran
          <input
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              // Salin dulu lalu reset: file yang sama bisa dipilih ulang.
              const files = Array.from(e.target.files || [])
              e.target.value = ''
              void pickFiles(files)
            }}
          />
        </label>
        {attachments.map((a) => (
          <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px]">
            {a.name}
            <button type="button" onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}>✕</button>
          </span>
        ))}
      </div>
      {busy && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span className="truncate">{statusText || 'Agen sedang bekerja…'}</span>
        </div>
      )}
      {queued && (
        <div className="flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate">Antre: “{queued.text}” — terkirim otomatis setelah balasan selesai</span>
          <button type="button" aria-label="Batalkan pesan antrean" onClick={() => setQueued(null)}>✕</button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void send()} disabled={!accountId || !prompt.trim()}>{busy ? 'Antrekan' : 'Kirim'}</Button>
        {busy && (
          <Button variant="outline" onClick={() => abortRef.current?.abort()}>Stop menunggu balasan</Button>
        )}
      </div>
      {pendingApproval && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span className="flex-1">Menunggu persetujuan{pendingApproval.text ? `: ${pendingApproval.text}` : ''} untuk melanjutkan.</span>
          <Button size="sm" onClick={async () => {
            try { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'approve'); setPendingApproval(null) }
            catch (e) { addToast(e instanceof Error ? e.message : 'Gagal menyetujui — coba lagi', 'error') }
          }}>
            Setujui
          </Button>
          <Button size="sm" variant="outline" onClick={async () => {
            try { await resolveMaamRunApproval(pendingApproval.runId, pendingApproval.approvalId, 'reject'); setPendingApproval(null) }
            catch (e) { addToast(e instanceof Error ? e.message : 'Gagal menolak — coba lagi', 'error') }
          }}>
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
