import { useCallback, useEffect, useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import {
  addMaamProxyNode,
  bindMaamAccountProxy,
  bindMaamAccountVpn,
  connectMaamVpnProfile,
  createMaamProxyPool,
  deleteMaamProxyNode,
  deleteMaamProxyPool,
  deleteMaamVpnProfile,
  disconnectMaamVpnProfile,
  listMaamProxyPoolNodes,
  listMaamProxyPools,
  listMaamVpnProfiles,
  ringkasLokasiProxy,
  saveMaamVpnProfile,
  testMaamAccountVpn,
  testMaamProxyNode,
  testMaamVpnProfile,
  type MaamProxyNode,
  type MaamProxyPool,
  type MaamStateAccount,
  type MaamVpnProfile,
} from '@/lib/maam'
import { maskProxyUrl } from '@/lib/maamSummary'
import { ChevronRight, Globe2, Loader2, PlugZap, ShieldCheck, Trash2, Upload } from 'lucide-react'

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

  // ── VPN WireGuard ──────────────────────────────────────────────────────
  const [vpnProfiles, setVpnProfiles] = useState<MaamVpnProfile[]>([])
  const [singbox, setSingbox] = useState<{ available: boolean; bin: string } | null>(null)
  const [vpnOpen, setVpnOpen] = useState(false)
  const [vpnName, setVpnName] = useState('')
  const [vpnConf, setVpnConf] = useState('')
  const [vpnFile, setVpnFile] = useState('')
  const [vpnBusy, setVpnBusy] = useState(false)
  const [vpnTest, setVpnTest] = useState<Record<number, string>>({})

  const reloadVpn = useCallback(async () => {
    try {
      const data = await listMaamVpnProfiles()
      setVpnProfiles(data.profiles)
      setSingbox(data.singbox)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal memuat VPN', 'error')
    }
  }, [addToast])

  useEffect(() => { void reloadVpn() }, [reloadVpn])

  const vpnAction = async (fn: () => Promise<unknown>, success?: string) => {
    if (vpnBusy) return
    setVpnBusy(true)
    try {
      await fn()
      if (success) addToast(success, 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Aksi VPN gagal', 'error')
    } finally {
      setVpnBusy(false)
      await reloadVpn()
    }
  }

  const simpanConf = () => vpnAction(async () => {
    await saveMaamVpnProfile(vpnName, vpnConf)
    setVpnName('')
    setVpnConf('')
    setVpnFile('')
  }, 'Konfigurasi VPN tersimpan terenkripsi')

  const unggahConf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > 20000) { addToast('File .conf terlalu besar', 'error'); return }
    const reader = new FileReader()
    reader.onload = () => {
      setVpnConf(typeof reader.result === 'string' ? reader.result : '')
      setVpnFile(f.name)
      if (!vpnName) setVpnName(f.name.replace(/\.conf$/i, '').slice(0, 60))
    }
    reader.readAsText(f)
  }

  const connectedProfile = vpnProfiles.find((p) => p.status === 'connected')
  const vpnSummary = connectedProfile
    ? `Tersambung · ${connectedProfile.exitIp || 'memeriksa IP…'}${connectedProfile.countryCode ? ` · ${connectedProfile.countryCode}` : ''}`
    : vpnProfiles.length
      ? 'Terputus · konfigurasi .conf tersimpan terenkripsi'
      : 'Belum ada konfigurasi · unggah .conf'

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

  const bindVpnAkun = (a: MaamStateAccount, profileId: number | null) => run(async () => {
    await bindMaamAccountVpn(a.id, profileId)
    onRefresh()
  }, profileId ? `Akun ${a.alias} memakai tunnel VPN` : `Akun ${a.alias} dilepas dari VPN`)

  const poolName = (id: number | null) => (id ? pools.find((p) => p.id === id)?.name || `Pool #${id}` : 'Direct (tanpa VPN)')

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck className="h-4 w-4 text-primary" /> VPN per Akun
        </div>
        <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          Satu wadah untuk jalur keluar tiap akun agent. Isi pool dengan endpoint VPN/proxy (<code>http://</code>),
          uji IP &amp; negara keluar, lalu bind akun. Bila semua node pool gagal, koneksi diblokir (tidak pernah diam-diam direct).
        </div>
      </div>

      {/* Keamanan & Jaringan — VPN WireGuard */}
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-2 text-sm font-medium">Keamanan &amp; Jaringan</div>
        <button
          type="button"
          onClick={() => setVpnOpen((v) => !v)}
          aria-expanded={vpnOpen}
          className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left transition hover:bg-secondary/40"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">VPN WireGuard</div>
            <div className="truncate text-[11px] text-muted-foreground">{vpnSummary}</div>
          </div>
          <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${vpnOpen ? 'rotate-90' : ''}`} />
        </button>

        {vpnOpen && (
          <div className="mt-2 space-y-3 border-t border-border/70 pt-3">
            {singbox && !singbox.available && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] text-muted-foreground">
                Binary <code>sing-box</code> belum tersedia di server (<code>{singbox.bin}</code>). Konfigurasi tetap bisa disimpan terenkripsi,
                tetapi tombol Sambungkan akan gagal sampai sing-box dipasang di VPS atau <code>MAAM_SINGBOX_BIN</code> diisi.
              </div>
            )}

            <div className="space-y-2">
              <input
                value={vpnName}
                onChange={(e) => setVpnName(e.target.value)}
                placeholder="Nama konfigurasi (mis. WireGuard SG)"
                className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
              <textarea
                value={vpnConf}
                onChange={(e) => setVpnConf(e.target.value)}
                rows={5}
                placeholder={'[Interface]\nPrivateKey = …\nAddress = 10.…/32\nDNS = 1.1.1.1\n\n[Peer]\nPublicKey = …\nEndpoint = host:51820\nAllowedIPs = 0.0.0.0/0, ::/0'}
                className="w-full rounded-xl border border-input bg-background px-3 py-2 font-mono text-[11px]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary/40">
                  <Upload className="h-3.5 w-3.5" /> Unggah .conf
                  <input type="file" accept=".conf,.txt,text/plain" className="hidden" onChange={unggahConf} />
                </label>
                <span className="text-[11px] text-muted-foreground">{vpnFile || (vpnConf ? `${vpnConf.split('\n').length} baris siap disimpan` : 'Tempel atau unggah file .conf WireGuard')}</span>
                <Button size="sm" onClick={simpanConf} disabled={vpnBusy || !vpnConf.trim()}>
                  {vpnBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Simpan konfigurasi
                </Button>
              </div>
            </div>

            {vpnProfiles.length === 0 ? (
              <div className="text-[11px] text-muted-foreground">Belum ada konfigurasi VPN tersimpan.</div>
            ) : (
              <div className="space-y-2">
                {vpnProfiles.map((p) => (
                  <div key={p.id} className="rounded-lg border border-border/70 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                      <Badge variant={p.status === 'connected' ? 'success' : p.status === 'error' ? 'warning' : 'outline'}>
                        {p.status === 'connected' ? 'Tersambung' : p.status === 'error' ? 'Error' : 'Terputus'}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {p.endpoint || 'endpoint tidak terbaca'} · {p.addresses[0] || 'address ?'} · .conf tersimpan terenkripsi
                      {p.status === 'connected' && p.exitIp ? ` · IP ${p.exitIp}${p.countryCode ? ` (${p.countryCode})` : ''}` : ''}
                    </div>
                    {p.lastError && <div className="mt-1 text-[11px] text-amber-500">{p.lastError}</div>}
                    {vpnTest[p.id] && <div className="mt-1 text-[11px] text-muted-foreground">{vpnTest[p.id]}</div>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {p.status === 'connected' ? (
                        <Button size="sm" variant="outline" disabled={vpnBusy} onClick={() => vpnAction(async () => { await disconnectMaamVpnProfile(p.id) }, 'VPN diputuskan')}>
                          Putuskan
                        </Button>
                      ) : (
                        <Button size="sm" disabled={vpnBusy} onClick={() => vpnAction(async () => { await connectMaamVpnProfile(p.id) }, 'VPN tersambung')}>
                          Sambungkan
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={p.status !== 'connected' || vpnBusy}
                        onClick={async () => {
                          setVpnTest((x) => ({ ...x, [p.id]: 'Menguji…' }))
                          try {
                            const r = await testMaamVpnProfile(p.id)
                            setVpnTest((x) => ({ ...x, [p.id]: r.ok ? `IP ${r.exitIp}${r.countryCode ? ` · ${r.countryCode}` : ''} · ${r.latencyMs} ms` : `Gagal: ${r.error || 'tidak diketahui'}` }))
                          } catch (e: any) {
                            setVpnTest((x) => ({ ...x, [p.id]: `Gagal: ${e?.message || e}` }))
                          }
                          await reloadVpn()
                        }}
                      >
                        Uji IP
                      </Button>
                      <Button size="sm" variant="ghost" disabled={vpnBusy} onClick={() => { if (window.confirm(`Hapus konfigurasi VPN "${p.name}"? File .conf terenkripsi ikut terhapus permanen dan akun yang memakainya kembali tanpa VPN.`)) vpnAction(async () => { await deleteMaamVpnProfile(p.id) }, 'Konfigurasi VPN dihapus') }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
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
                    <div className="text-[11px] text-muted-foreground">
                      {a.vpn_profile_id
                        ? `VPN: ${vpnProfiles.find((p) => p.id === a.vpn_profile_id)?.name || `#${a.vpn_profile_id}`}`
                        : poolName(a.proxy_pool_id)}
                    </div>
                    {uji?.text && (
                      <div className={`mt-0.5 text-[11px] ${uji.countryCode === 'SG' ? 'text-success' : 'text-muted-foreground'}`}>
                        {uji.text}{uji.countryCode === 'SG' ? ' · Singapura ✓' : ''}
                      </div>
                    )}
                  </div>
                  <select
                    value={a.vpn_profile_id ?? ''}
                    onChange={(e) => bindVpnAkun(a, e.target.value ? Number(e.target.value) : null)}
                    disabled={busy}
                    aria-label={`Pilih VPN untuk ${a.alias}`}
                    className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs"
                  >
                    <option value="">VPN: tidak dipakai</option>
                    {vpnProfiles.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}{p.status === 'connected' ? ' ✓' : ' (terputus)'}</option>
                    ))}
                  </select>
                  <select
                    value={a.proxy_pool_id ?? ''}
                    onChange={(e) => bind(a, e.target.value ? Number(e.target.value) : null)}
                    disabled={busy || !!a.vpn_profile_id}
                    title={a.vpn_profile_id ? 'Lepas VPN dulu untuk memakai proxy pool' : 'Proxy pool (dipakai bila VPN tidak aktif)'}
                    aria-label={`Pilih pool proxy untuk ${a.alias}`}
                    className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs"
                  >
                    <option value="">Proxy: direct</option>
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
          <select
            value={selectedPool}
            onChange={(e) => setSelectedPool(e.target.value ? Number(e.target.value) : '')}
            aria-label="Pilih pool VPN"
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">Pilih pool…</option>
            {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input value={nodeUrl} onChange={(e) => setNodeUrl(e.target.value)} placeholder="http://user:pass@host:port" className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm" />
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
                  <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Hapus pool "${p.name}"? Semua endpoint di dalamnya ikut terhapus, dan akun yang menunjuk ke pool ini menjadi direct (tanpa proxy/VPN pool).`)) run(async () => { await deleteMaamProxyPool(p.id) }, 'Pool VPN dihapus') }} disabled={busy}>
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
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{maskProxyUrl(n.url)}</span>
                          {uji?.text && (
                            <span className={`text-[10px] font-semibold ${uji.countryCode === 'SG' ? 'text-success' : uji.countryCode ? 'text-warning' : 'text-muted-foreground'}`}>
                              {uji.text}{uji.countryCode === 'SG' ? ' · Singapura ✓' : ''}
                            </span>
                          )}
                          <Button size="sm" variant="ghost" disabled={uji?.loading} onClick={() => void tesNode(n)}>
                            {uji?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />} Tes
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { if (window.confirm('Hapus endpoint ini dari pool?')) run(async () => { await deleteMaamProxyNode(n.id) }, 'Endpoint dihapus') }} disabled={busy}>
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
