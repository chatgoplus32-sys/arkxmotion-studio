import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { Trash2 } from 'lucide-react'
import {
  addMaamProxyNode,
  bindMaamAccountProxy,
  ringkasLokasiProxy,
  testMaamProxyNode,
  createMaamProxyPool,
  deleteMaamProxyNode,
  deleteMaamProxyPool,
  listMaamProxyPoolNodes,
  listMaamProxyPools,
  type MaamProxyNode,
  type MaamProxyPool,
  type MaamStateAccount,
} from '@/lib/maam'
import { maskProxyUrl } from '@/lib/maamSummary'

export function ProxyPanel({ accounts, onRefresh }: { accounts: MaamStateAccount[]; onRefresh?: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [pools, setPools] = useState<MaamProxyPool[]>([])
  const [nodes, setNodes] = useState<MaamProxyNode[]>([])
  const [uji, setUji] = useState<Record<number, { loading?: boolean; hasil?: string; negara?: string }>>({})
  const [name, setName] = useState('')
  const [poolId, setPoolId] = useState<number | ''>('')
  const [url, setUrl] = useState('')
  const [accountId, setAccountId] = useState<number | ''>('')
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = async () => {
    try { setPools(await listMaamProxyPools()); setLoadError(null) }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Gagal memuat pool proxy') }
  }
  useEffect(() => { load() }, [])

  const loadNodes = async (id: number | '') => {
    if (!id) { setNodes([]); return }
    try { setNodes(await listMaamProxyPoolNodes(Number(id))) } catch { setNodes([]) }
  }
  useEffect(() => { loadNodes(poolId) }, [poolId])

  const create = async () => {
    try {
      const p = await createMaamProxyPool(name || 'Pool')
      setPoolId(p.id)
      setName('')
      addToast('Pool dibuat', 'success')
      load()
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  // Pool preset per negara: hanya wadah bernama — endpoint VPN/proxy negara
  // tersebut tetap ditambahkan manual sebagai node (format http/socks5).
  const buatAtauPilihPreset = async (presetName: string) => {
    const existing = pools.find((p) => p.name === presetName)
    if (existing) {
      setPoolId(existing.id)
      addToast(`Pool ${presetName} dipilih`, 'success')
      return
    }
    try {
      const p = await createMaamProxyPool(presetName)
      setPoolId(p.id)
      addToast(`Pool ${presetName} dibuat — tambahkan node VPN/proxy-nya`, 'success')
      load()
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const addNode = async () => {
    if (!poolId || !url.trim()) return
    try {
      await addMaamProxyNode(Number(poolId), url.trim())
      setUrl('')
      addToast('Node ditambahkan', 'success')
      loadNodes(poolId)
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const hapusPool = async (p: MaamProxyPool) => {
    if (!window.confirm(`Hapus pool "${p.name}"? Semua node di dalamnya ikut terhapus, dan akun yang menunjuk ke pool ini menjadi direct (tanpa proxy).`)) return
    try {
      await deleteMaamProxyPool(p.id)
      if (poolId === p.id) setPoolId('')
      addToast('Pool dihapus', 'success')
      load()
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const hapusNode = async (n: MaamProxyNode) => {
    if (!window.confirm('Hapus node proxy ini dari pool?')) return
    try {
      await deleteMaamProxyNode(n.id)
      addToast('Node dihapus', 'success')
      loadNodes(poolId)
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const bind = async () => {
    if (!accountId) return
    try {
      await bindMaamAccountProxy(Number(accountId), poolId ? Number(poolId) : null)
      addToast(poolId ? 'Akun diarahkan ke pool proxy' : 'Binding proxy akun dilepas (direct)', 'success')
      onRefresh?.()
    } catch (e) { addToast(e instanceof Error ? e.message : 'Gagal', 'error') }
  }

  const akunTerpilih = accounts.find((a) => a.id === accountId)
  const bindingSekarang = akunTerpilih?.vpn_profile_id
    ? 'VPN WireGuard (tab VPN)'
    : akunTerpilih?.proxy_pool_id
      ? pools.find((p) => p.id === akunTerpilih.proxy_pool_id)?.name || `Pool #${akunTerpilih.proxy_pool_id}`
      : 'direct (tanpa proxy)'

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Proxy Pool per Akun</div>
      {loadError && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs">
          <span className="min-w-0 flex-1">Gagal memuat pool proxy: {loadError}. Daftar di bawah mungkin tidak lengkap — jangan buat pool baru dulu.</span>
          <Button size="sm" variant="outline" onClick={load}>Coba lagi</Button>
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">Mendukung http:// saja. Format socks5/VMess/Trojan/Hysteria tidak didukung di web.</div>
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama pool" className="rounded-xl border border-input bg-background px-3 py-2 text-sm" />
        <Button onClick={create}>Buat Pool</Button>
        <Button variant="outline" onClick={() => buatAtauPilihPreset('VPN USA')}>Pool VPN USA</Button>
        <Button variant="outline" onClick={() => buatAtauPilihPreset('VPN Canada')}>Pool VPN Canada</Button>
        <Button variant="outline" onClick={() => buatAtauPilihPreset('VPN Singapore')}>Pool VPN Singapore</Button>
      </div>
      <div className="text-[11px] text-muted-foreground">Pool preset hanya wadah kelompok — isi node-nya dengan endpoint VPN/proxy negara itu (http://), klik <b>Tes</b> untuk memastikan IP keluar negara yang benar (mis. SG untuk Muse), lalu Bind akun ke pool tersebut.</div>
      {pools.length > 0 && (
        <div className="space-y-1">
          {pools.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-sm">
              <span className="flex-1 truncate">{p.name}</span>
              <Button size="sm" variant="ghost" onClick={() => hapusPool(p)} title="Hapus pool">
                <Trash2 className="h-3.5 w-3.5" /> Hapus
              </Button>
            </div>
          ))}
        </div>
      )}
      {pools.length === 0 && !loadError && <div className="text-xs text-muted-foreground">Belum ada pool proxy. Buat pool dulu (atau pakai preset negara).</div>}
      <select
        value={poolId}
        onChange={(e) => setPoolId(e.target.value ? Number(e.target.value) : '')}
        aria-label="Pilih pool proxy"
        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
      >
        <option value="">Pilih pool…</option>
        {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <div className="flex flex-wrap gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://user:pass@host:port" className="flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm" />
        <Button onClick={addNode} disabled={!poolId}>Tambah Node</Button>
      </div>
      {poolId !== '' && (
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Node di pool terpilih ({nodes.length})</div>
          {nodes.length === 0 && <div className="text-xs text-muted-foreground">Belum ada node.</div>}
          {nodes.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{maskProxyUrl(n.url)}</span>
              {uji[n.id]?.hasil && (
                <span className={`text-[10px] font-semibold ${uji[n.id]?.negara === 'SG' ? 'text-success' : uji[n.id]?.negara ? 'text-warning' : 'text-muted-foreground'}`}>
                  {uji[n.id].hasil}{uji[n.id]?.negara === 'SG' ? ' · Singapura ✓' : ''}
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={uji[n.id]?.loading}
                onClick={async () => {
                  setUji((x) => ({ ...x, [n.id]: { loading: true } }))
                  try {
                    const r = await testMaamProxyNode(n.id)
                    setUji((x) => ({ ...x, [n.id]: { hasil: ringkasLokasiProxy(r), negara: r.countryCode } }))
                  } catch (e: any) {
                    setUji((x) => ({ ...x, [n.id]: { hasil: `Gagal: ${e?.message || e}` } }))
                  }
                }}
                title="Uji koneksi dari server: IP keluar, negara, latensi"
              >
                {uji[n.id]?.loading ? 'Menguji…' : 'Tes'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => hapusNode(n)} title="Hapus node">
                <Trash2 className="h-3.5 w-3.5" /> Hapus
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}
          aria-label="Pilih akun untuk binding proxy"
          className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
        >
          <option value="">Pilih akun…</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.alias}</option>)}
        </select>
        <Button onClick={bind} disabled={!accountId}>Simpan Binding (kosong = direct)</Button>
        {akunTerpilih && (
          <span className="text-[11px] text-muted-foreground">Sekarang: <b className="text-foreground">{bindingSekarang}</b></span>
        )}
      </div>
    </div>
  )
}
