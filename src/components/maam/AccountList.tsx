import { useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { Trash2, PlugZap } from 'lucide-react'
import { deleteMaamAccount, testMaamAccount, type MaamStateAccount } from '@/lib/maam'

const LABELS: Record<string, string> = {
  muse: 'Muse / Meta',
  hark: 'Hark',
  cue: 'Cue / Manus',
  dot: 'ChatGPT / Dot',
  xiaodou: 'Xiaodou',
}

export function AccountList({ accounts, onRefresh }: { accounts: MaamStateAccount[]; onRefresh: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [testing, setTesting] = useState<number | null>(null)
  const [result, setResult] = useState<Record<number, string>>({})

  const runTest = async (id: number) => {
    setTesting(id)
    try {
      const r = await testMaamAccount(id)
      setResult((prev) => ({ ...prev, [id]: r.note || r.auth }))
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal uji akun', 'error')
    }
    setTesting(null)
  }

  const remove = async (id: number) => {
    try {
      await deleteMaamAccount(id)
      addToast('Akun dihapus', 'success')
      onRefresh()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menghapus akun', 'error')
    }
  }

  if (accounts.length === 0) {
    return <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Belum ada akun agent.</div>
  }

  return (
    <div className="space-y-2">
      {accounts.map((a) => (
        <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/40 p-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{a.alias}</div>
            <div className="text-[11px] text-muted-foreground">
              {LABELS[a.provider] || a.provider} · {a.has_secret ? 'Kredensial tersimpan' : 'Belum ada kredensial'}
              {a.role ? ` · ${a.role}` : ''}
            </div>
            {a.instructions && (
              <div className="text-[11px] text-muted-foreground italic">“{a.instructions.slice(0, 80)}”</div>
            )}
            {result[a.id] && <div className="mt-1 text-[11px] text-muted-foreground">{result[a.id]}</div>}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={a.status_auth === 'authenticated' ? 'success' : 'warning'}>{a.status_auth}</Badge>
            <Button size="sm" variant="outline" onClick={() => runTest(a.id)} disabled={testing === a.id}>
              <PlugZap className="h-3.5 w-3.5 mr-1" /> Uji
            </Button>
            <Button size="sm" variant="destructive" onClick={() => remove(a.id)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}
