import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  addMaamProxyNode,
  bindMaamAccountProxy,
  createMaamProxyPool,
  listMaamProxyPools,
  type MaamProxyPool,
  type MaamStateAccount,
} from '@/lib/maam'

export function ProxyPanel({ accounts }: { accounts: MaamStateAccount[] }) {
  const addToast = useToastStore((s) => s.addToast)
  const [pools, setPools] = useState<MaamProxyPool[]>([])
  const [name, setName] = useState('')
  const [poolId, setPoolId] = useState<number | ''>('')
  const [url, setUrl] = useState('')
  const [accountId, setAccountId] = useState<number | ''>('')

  const load = async () => {
    try { setPools(await listMaamProxyPools()) } catch { /* kosong */ }
  }
  useEffect(() => { load() }, [])

  const create = async () => {
    try {
      const p = await createMaamProxyPool(name || 'Pool')
      setPoolId(p.id)
      setName('')
      addToast('Pool dibuat', 'success')
      load()
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const addNode = async () => {
    if (!poolId || !url.trim()) return
    try {
      await addMaamProxyNode(Number(poolId), url.trim())
      setUrl('')
      addToast('Node ditambahkan', 'success')
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const bind = async () => {
    if (!accountId) return
    try {
      await bindMaamAccountProxy(Number(accountId), poolId ? Number(poolId) : null)
      addToast('Proxy akun diperbarui', 'success')
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Proxy Pool per Akun</div>
      <div className="text-[11px] text-muted-foreground">Mendukung http:// dan socks5://. Format VMess/Trojan/Hysteria tidak didukung di web.</div>
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama pool" className="rounded-xl border border-input bg-background px-3 py-2 text-sm" />
        <Button onClick={create}>Buat Pool</Button>
      </div>
      <select value={poolId} onChange={(e) => setPoolId(e.target.value ? Number(e.target.value) : '')} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm">
        <option value="">Pilih pool…</option>
        {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <div className="flex flex-wrap gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://user:pass@host:port atau socks5://…" className="flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm" />
        <Button onClick={addNode} disabled={!poolId}>Tambah Node</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <select value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} className="rounded-xl border border-input bg-background px-3 py-2 text-sm">
          <option value="">Pilih akun…</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
        </select>
        <Button onClick={bind} disabled={!accountId}>Bind ke Pool</Button>
      </div>
    </div>
  )
}
