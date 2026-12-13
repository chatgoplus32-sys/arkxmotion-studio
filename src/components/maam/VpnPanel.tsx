import { useCallback, useEffect, useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  addMaamProxyNode,
  bindMaamAccountProxy,
  createMaamProxyPool,
  deleteMaamProxyNode,
  deleteMaamProxyPool,
  listMaamProxyPoolNodes,
  listMaamProxyPools,
  ringkasLokasiProxy,
  testMaamAccountVpn,
  testMaamProxyNode,
  type MaamProxyNode,
  type MaamProxyPool,
  type MaamStateAccount,
} from '@/lib/maam'
import { Globe2, Loader2, PlugZap, ShieldCheck, Trash2 } from 'lucide-react'

const PRESETS = ['VPN Singapore', 'VPN USA', 'VPN Canada']

/**
 * Tab VPN Multi-Agent: satu wadah untuk mengatur "jalur keluar" tiap akun.
 * Memakai infrastruktur proxy/VPN existing (endpoint http:// atau socks5://,
 * pool per negara, pinning node stabil, failover tanpa direct). Fokus tab ini
 * adalah per-akun: akun mana lewat VPN mana, plus uji IP/negara keluar.
 */
export function VpnPanel({ accounts, onRefresh }: { accounts: MaamStateAccount[]; onRefresh: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [pools, setPools] = useState<MaamProxyPool[]>([])
  const [nodesByPool, setNodesByPool] = useState<Record<number, MaamProxyNode[]>>({})
  const [newPoolName, setNewPoolName] = useState('')
  const [selectedPool, setSelectedPool] = useState<number | ''>('')
  const [nodeUrl, setNodeUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [nodeTest, setNodeTest] = useState<Record<number, { loading?: boolean; text?: string; countryCode?: string }>>({})
  const [accountTest, setAccountTest] = useState<Record<number, { loading?: boolean; text?: string; countryCode?: string }>>({})

  const reload = useCallback(async () => {
    try {
      const list = await listMaamProxyPools()
      setPools(list)
      const entries = await Promise.all(
        list.map(async (p) => {
          try { return [p.id, await listMaamProxyPoolNodes(p.id)] as const } catch { return [p.id, []] as const }
        }),
      )
      setNodesByPool(Object.fromEntries(entries))
      setSelectedPool((prev) => (prev === '' && list.length ? list[0]!.id : prev))
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal memuat pool VPN', 'error')
    }
  }, [addToast])

  useEffect(() => { void reload() }, [reload])

  const run = async (fn: () => Promise<void>, success?: string) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      if (success) addToast(success, 'success')
      await reload()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal', 'error')
    } finally {
      setBusy(false)
    }
  }

  const buatPool = (name: string) => run(async () => {
    const existing = pools.find((p) => p.name.toLowerCase() === name.trim().toLowerCase())
    if (existing) { setSelectedPool(existing.id); return }
    const p = await createMaamProxyPool(name.trim())
    setSelectedPool(p.id)
  })

  const tambahNode = () => {
    if (!selectedPool || !nodeUrl.trim()) return
    run(async () => {
      await addMaamProxyNode(Number(selectedPool), nodeUrl.trim())
      setNodeUrl('')
    }, 'Endpoint VPN ditambahkan ke pool')
  }

  const tesNode = async (node: MaamProxyNode) => {
    setNodeTest((x) => ({ ...x, [node.id]: { loading: true } }))
    try {
      const r = await testMaamProxyNode(node.id)
      setNodeTest((x) => ({ ...x, [node.id]: { text: ringkasLokasiProxy(r), countryCode: r.countryCode } }))
    } catch (e: any) {
      setNodeTest((x) => ({ ...x, [node.id]: { text: `Gagal: ${e?.message || e}` } }))
    }
  }

  const tesAkun = async (a: MaamStateAccount) => {
    setAccountTest((x) => ({ ...x, [a.id]: { loading: true } }))
    try {
      const r = await testMaamAccountVpn(a.id)
      setAccountTest((x) => ({
        ...x,
        [a.id]: r.mode === 'direct'
          ? { text: r.note || 'Direct — belum memakai VPN' }
          : { text: ringkasLokasiProxy(r), countryCode: r.countryCode },
      }))
    } catch (e: any) {
      setAccountTest((x) => ({ ...x, [a.id]: { text: `Gagal: ${e?.message || e}` } }))
    }
  }

  const bind = (a: MaamStateAccount, poolId: number | null) => run(async () => {
    await bindMaamAccountProxy(a.id, poolId)
    onRefresh()
  }, poolId ? `Akun ${a.alias} diarahkan ke VPN pool` : `Akun ${a.alias} kembali direct`)

  const poolName = (id: number | null) => (id ? pools.find((p) => p.id === id)?.name || `Pool #${id}` : 'Direct (tanpa VPN)')

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck className="h-4 w-4 text-primary" /> VPN per Akun
        </div>
        <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          Satu wadah untuk jalur keluar tiap akun agent. Isi pool dengan endpoint VPN/proxy (<code>http://</code> atau <code>socks5://</code>),
          uji IP &amp; negara keluar, lalu bind akun. Bila semua node pool gagal, koneksi diblokir (tidak pernah diam-diam direct).
        </div>
      </div>

      {/* Akun → VPN */}
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium"><Globe2 className="h-4 w-4 text-primary" /> Akun &amp; VPN</div>
          <Badge variant="outline">{accounts.length} akun</Badge>
        </div>
        {accounts.length === 0 ? (
          <div className="text-sm text-muted-foreground">Belum ada akun agent.</div>
        ) : (
          <div className="space-y-2">
            {accounts.map((a) => {
              const uji = accountTest[a.id]
              return (
                <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{a.alias}{a.email ? <span className="text-muted-foreground"> · {a.email}</span> : null}</div>
                    <div className="text-[11px] text-muted-foreground">{poolName(a.proxy_pool_id)}</div>
                    {uji?.text && (
                      <div className={`mt-0.5 text-[11px] ${uji.countryCode === 'SG' ? 'text-success' : 'text-muted-foreground'}`}>
                        {uji.text}{uji.countryCode === 'SG' ? ' · Singapura ✓' : ''}
                      </div>
                    )}
                  </div>
                  <select
                    value={a.proxy_pool_id ?? ''}
                    onChange={(e) => bind(a, e.target.value ? Number(e.target.value) : null)}
                    disabled={busy}
                    className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs"
                  >
                    <option value="">Direct (tanpa VPN)</option>
                    {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <Button size="sm" variant="outline" disabled={uji?.loading} onClick={() => void tesAkun(a)}>
                    {uji?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />} Uji
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Pool VPN */}
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-2 text-sm font-medium">Pool VPN / Endpoint</div>
        <div className="flex flex-wrap gap-2">
          <input value={newPoolName} onChange={(e) => setNewPoolName(e.target.value)} placeholder="Nama pool baru" className="rounded-xl border border-input bg-background px-3 py-2 text-sm" />
          <Button onClick={() => newPoolName.trim() && buatPool(newPoolName)} disabled={busy || !newPoolName.trim()}>Buat Pool</Button>
          {PRESETS.map((p) => <Button key={p} variant="outline" onClick={() => buatPool(p)} disabled={busy}>{p}</Button>)}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <select value={selectedPool} onChange={(e) => setSelectedPool(e.target.value ? Number(e.target.value) : '')} className="rounded-xl border border-input bg-background px-3 py-2 text-sm">
            <option value="">Pilih pool…</option>
            {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input value={nodeUrl} onChange={(e) => setNodeUrl(e.target.value)} placeholder="http://user:pass@host:port atau socks5://…" className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm" />
          <Button onClick={tambahNode} disabled={busy || !selectedPool || !nodeUrl.trim()}>Tambah Endpoint</Button>
        </div>

        <div className="mt-3 space-y-3">
          {pools.length === 0 && <div className="text-sm text-muted-foreground">Belum ada pool VPN.</div>}
          {pools.map((p) => {
            const nodes = nodesByPool[p.id] || []
            return (
              <div key={p.id} className="rounded-lg border border-border/70 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 truncate text-sm font-medium">{p.name}</span>
                  <Badge variant="outline">{nodes.length} endpoint</Badge>
                  <Button size="sm" variant="ghost" onClick={() => run(async () => { await deleteMaamProxyPool(p.id) }, 'Pool VPN dihapus')} disabled={busy}>
                    <Trash2 className="h-3.5 w-3.5" /> Hapus
                  </Button>
                </div>
                {nodes.length === 0 ? (
                  <div className="mt-1 text-[11px] text-muted-foreground">Belum ada endpoint di pool ini.</div>
                ) : (
                  <div className="mt-2 space-y-1">
                    {nodes.map((n) => {
                      const uji = nodeTest[n.id]
                      return (
                        <div key={n.id} className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{n.url}</span>
                          {uji?.text && (
                            <span className={`text-[10px] font-semibold ${uji.countryCode === 'SG' ? 'text-success' : uji.countryCode ? 'text-warning' : 'text-muted-foreground'}`}>
                              {uji.text}{uji.countryCode === 'SG' ? ' · Singapura ✓' : ''}
                            </span>
                          )}
                          <Button size="sm" variant="ghost" disabled={uji?.loading} onClick={() => void tesNode(n)}>
                            {uji?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />} Tes
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => run(async () => { await deleteMaamProxyNode(n.id) }, 'Endpoint dihapus')} disabled={busy}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
