import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Button, Section } from '@/components/ui'
import { fetchMaamState, type MaamStateAccount } from '@/lib/maam'
import { filterMaamAccounts, summarizeMaamAccounts } from '@/lib/maamSummary'
import { AccountForm } from '@/components/maam/AccountForm'
import { AccountList } from '@/components/maam/AccountList'
import { ChatPanel } from '@/components/maam/ChatPanel'
import { GroupPanel } from '@/components/maam/GroupPanel'
import { ProxyPanel } from '@/components/maam/ProxyPanel'
import { VpnPanel } from '@/components/maam/VpnPanel'
import { SyncPanel } from '@/components/maam/SyncPanel'
import { AlertCircle, CheckCircle2, Globe, KeyRound, Loader2, MessageSquare, RefreshCw, Search, Shield, TriangleAlert, User, Users } from 'lucide-react'

const TABS = [
  { id: 'Akun', label: 'Akun', icon: User },
  { id: 'Chat', label: 'Chat', icon: MessageSquare },
  { id: 'Grup', label: 'Tim (Grup)', icon: Users },
  { id: 'VPN', label: 'VPN', icon: Shield },
  { id: 'Proxy', label: 'Proxy', icon: Globe },
  { id: 'Sync', label: 'Sinkronisasi', icon: RefreshCw },
] as const
type Tab = (typeof TABS)[number]['id']

export default function MultiAgentPage() {
  const [enabled, setEnabled] = useState(false)
  const [encryptionConfigured, setEncryptionConfigured] = useState<boolean | null>(null)
  const [accounts, setAccounts] = useState<MaamStateAccount[]>([])
  const [tab, setTab] = useState<Tab>('Akun')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [query, setQuery] = useState('')
  // Error jaringan/server dibedakan dari "fitur memang dimatikan" — dulu
  // keduanya jatuh ke pesan MAAM_ENABLED yang menyesatkan.
  const [error, setError] = useState<string | null>(null)
  const loadedOnce = useRef(false)

  const load = useCallback(async () => {
    // Refresh setelah aksi (tambah/hapus/uji akun) TIDAK boleh mengganti
    // seluruh halaman dengan spinner: panel unmount menghancurkan status
    // menetap & draft form. Spinner penuh hanya untuk muat pertama.
    if (loadedOnce.current) setRefreshing(true)
    else setLoading(true)
    try {
      const state = await fetchMaamState()
      setEnabled(state.enabled)
      setEncryptionConfigured(state.encryptionConfigured ?? null)
      setAccounts(state.accounts)
      setError(null)
      loadedOnce.current = true
    } catch (e) {
      if (!loadedOnce.current) {
        setEnabled(false)
        setError(e instanceof Error ? e.message : 'Gagal menghubungi server Tim AI')
      }
      // Refresh latar gagal: pertahankan data lama, jangan kosongkan halaman.
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const summary = useMemo(() => summarizeMaamAccounts(accounts), [accounts])
  const visibleAccounts = useMemo(() => filterMaamAccounts(accounts, query), [accounts, query])

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="Tim AI"
        title="Account"
        highlight="Manager"
        desc="Kelola banyak akun AI (Muse, Hark, Cue, ChatGPT, Xiaodou) dalam satu tempat: chat per akun atau sebagai tim, atur peran tiap agen, VPN dan proxy per akun, serta sinkronisasi. Kredensial dienkripsi di server dan tidak pernah ditampilkan ulang."
      />

      {loading ? (
        <Section title="Memuat…">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Menghubungi server Tim AI…
          </div>
        </Section>
      ) : error ? (
        <Section title="Gagal memuat Tim AI">
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm">
            <div className="flex items-start gap-2 text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium">Server tidak bisa dihubungi</div>
                <div className="mt-1 break-words text-muted-foreground">{error}</div>
                <div className="mt-1 text-muted-foreground">Periksa koneksi internetmu, lalu coba lagi. Bila terus gagal, hubungi admin.</div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={load} className="mt-3">
              <RefreshCw className="h-3.5 w-3.5" /> Coba lagi
            </Button>
          </div>
        </Section>
      ) : !enabled ? (
        <Section title="Fitur belum aktif di server">
          <div className="rounded-xl border border-border bg-card/40 p-6 text-sm text-muted-foreground">
            <p>Menu Tim AI belum diaktifkan oleh admin server, jadi akun dan tim belum bisa dipakai.</p>
            <p className="mt-2">
              Untuk admin: set <code className="rounded bg-secondary px-1.5 py-0.5">MAAM_ENABLED=1</code> dan{' '}
              <code className="rounded bg-secondary px-1.5 py-0.5">MAAM_ENCRYPTION_KEY</code> (64 karakter hex) di environment server, lalu restart aplikasi.
            </p>
            <Button variant="outline" size="sm" onClick={load} className="mt-3">
              <RefreshCw className="h-3.5 w-3.5" /> Cek lagi
            </Button>
          </div>
        </Section>
      ) : (
        <>
          {encryptionConfigured === false && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div>
                <div className="font-medium">Kunci enkripsi server belum diatur</div>
                <div className="mt-1 text-muted-foreground">
                  Kamu bisa melihat daftar akun, tetapi menyimpan cookie/token akan gagal sampai admin mengatur{' '}
                  <code className="rounded bg-secondary px-1.5 py-0.5">MAAM_ENCRYPTION_KEY</code> di server. Hubungi admin bila ini bukan servermu.
                </div>
              </div>
            </div>
          )}

          {/* Ringkasan kesehatan akun */}
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { icon: Users, label: 'Total akun', value: summary.total },
              { icon: CheckCircle2, label: 'Terhubung', value: summary.connected },
              { icon: KeyRound, label: 'Belum ada kredensial', value: summary.needsCredential },
              { icon: TriangleAlert, label: 'Perlu perhatian', value: summary.needsAttention },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label} className="rounded-xl border border-border bg-card/40 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" /> {label}
                </div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
              </div>
            ))}
          </div>

          {accounts.length === 0 && (
            <Section title="Mulai dalam 3 langkah">
              <ol className="space-y-2 text-sm text-muted-foreground">
                <li><span className="font-semibold text-foreground">1. Tambah akun</span> — isi nama akun dan pilih layanannya di formulir di bawah.</li>
                <li><span className="font-semibold text-foreground">2. Simpan kredensial</span> — tempel cookie/token akun itu, atau pakai Login via Browser. Kredensial dienkripsi dan tidak ditampilkan ulang.</li>
                <li><span className="font-semibold text-foreground">3. Uji lalu chat</span> — klik Uji untuk memastikan terhubung, lalu buka tab Chat atau buat Tim (Grup).</li>
              </ol>
            </Section>
          )}

          {/* Tab bar satu wadah: role tab + bisa di-scroll horizontal di HP. */}
          <div
            role="tablist"
            aria-label="Menu Tim AI"
            className="mb-4 flex gap-1.5 overflow-x-auto rounded-xl border border-border bg-card/40 p-1"
          >
            {TABS.map(({ id, label, icon: Icon }) => {
              const active = tab === id
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`panel-${id}`}
                  id={`tab-${id}`}
                  onClick={() => setTab(id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                    active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                  {id === 'Akun' && accounts.length > 0 && (
                    <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${active ? 'bg-primary/15' : 'bg-secondary'}`}>
                      {accounts.length}
                    </span>
                  )}
                </button>
              )
            })}
            <button
              type="button"
              onClick={load}
              disabled={refreshing}
              aria-label="Muat ulang data akun"
              className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Memuat…' : 'Refresh'}
            </button>
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'Akun' && (
              <div className="space-y-4">
                <AccountForm onCreated={load} />
                <Section title="Daftar Akun" sub={`${accounts.length} akun terdaftar`}>
                  {accounts.length > 3 && (
                    <div className="relative mb-3">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Cari akun… nama, email, layanan, atau peran"
                        aria-label="Cari akun"
                        className="w-full rounded-xl border border-border bg-card/40 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-primary"
                      />
                    </div>
                  )}
                  {query && visibleAccounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                      Tidak ada akun yang cocok dengan “{query}”. Coba kata lain atau kosongkan pencarian.
                    </div>
                  ) : (
                    <AccountList accounts={visibleAccounts} onRefresh={load} />
                  )}
                </Section>
              </div>
            )}
            {tab === 'Chat' && <ChatPanel accounts={accounts} />}
            {tab === 'Grup' && <GroupPanel accounts={accounts} />}
            {tab === 'VPN' && <VpnPanel accounts={accounts} onRefresh={load} />}
            {tab === 'Proxy' && <ProxyPanel accounts={accounts} onRefresh={load} />}
            {tab === 'Sync' && <SyncPanel />}
          </div>
        </>
      )}
    </PageContent>
  )
}
