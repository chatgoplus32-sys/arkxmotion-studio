import { useState } from 'react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { sendDirectMessage, streamMaamRun, type MaamStateAccount } from '@/lib/maam'

export function ChatPanel({ accounts }: { accounts: MaamStateAccount[] }) {
  const addToast = useToastStore((s) => s.addToast)
  const [accountId, setAccountId] = useState<number | ''>('')
  const [prompt, setPrompt] = useState('')
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const send = async () => {
    if (!accountId || !prompt.trim()) return
    setBusy(true)
    setLines((prev) => [...prev, `> ${prompt}`])
    try {
      const { runId } = await sendDirectMessage(Number(accountId), prompt)
      await streamMaamRun(runId, (e) => {
        if (e.type === 'text' && e.text) setLines((prev) => [...prev, e.text!])
        if (e.type === 'error' && e.text) setLines((prev) => [...prev, `Error: ${e.text}`])
      })
      setPrompt('')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengirim pesan', 'error')
    }
    setBusy(false)
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Chat Langsung per Akun</div>
      <select
        value={accountId}
        onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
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
      <Button onClick={send} disabled={busy || !accountId}>{busy ? 'Mengirim…' : 'Kirim'}</Button>
      <div className="max-h-80 space-y-1 overflow-auto rounded-xl bg-secondary/40 p-3 text-sm">
        {lines.length === 0 ? <div className="text-muted-foreground">Belum ada percakapan.</div> : lines.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
    </div>
  )
}
