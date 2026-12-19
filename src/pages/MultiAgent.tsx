import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Button, Section } from '@/components/ui'
import { fetchMaamState, type MaamStateAccount } from '@/lib/maam'
import { AccountForm } from '@/components/maam/AccountForm'
import { AccountList } from '@/components/maam/AccountList'
import { ChatPanel } from '@/components/maam/ChatPanel'
import { GroupPanel } from '@/components/maam/GroupPanel'
import { ProxyPanel } from '@/components/maam/ProxyPanel'
import { VpnPanel } from '@/components/maam/VpnPanel'
import { SyncPanel } from '@/components/maam/SyncPanel'
import { AlertCircle, Globe, Loader2, MessageSquare, RefreshCw, Shield, User, Users } from 'lucide-react'

const TABS = [
  { id: 'Akun', icon: User },
  { id: 'Chat', icon: MessageSquare },
  { id: 'Grup', icon: Users },
  { id: 'VPN', icon: Shield },
  { id: 'Proxy', icon: Globe },
  { id: 'Sync', icon: RefreshCw },
] as const
type Tab = (typeof TABS)[number]['id']

export default function MultiAgentPage() {
  const [enabled, setEnabled] = useState(false)
  const [accounts, setAccounts] = useState<MaamStateAccount[]>([])
  const [tab, setTab] = useState<Tab>('Akun')
  const [loading, setLoading] = useState(true)
  // Error jaringan/server dibedakan dari "fitur memang dimatikan" — dulu
  // keduanya jatuh ke pesan MAAM_ENABLED yang menyesatkan.
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const state = await fetchMaamState()
      setEnabled(state.enabled)
      setAccounts(state.accounts)
      setError(null)
    } catch (e) {
      setEnabled(false)
      setError(e instanceof Error ? e.message : 'Gagal menghubungi server Multi-Agent')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="Multi Agent"
        title="Account"
        highlight="Manager"
        desc="Satu dashboard untuk banyak akun AI (Muse, Hark, Cue, ChatGPT, Xiaodou): chat per akun atau sebagai tim, atur peran & job desc, VPN WireGuard dan proxy per akun, serta sinkronisasi. Kredensial dienkripsi di server dan tidak pernah ditampilkan ulang."
      />

      {loading ? (
        <Section title="Memuat…">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Menghubungi server Multi-Agent…
          </div>
        </Section>
      ) : error ? (
        <Section title="Gagal memuat Multi-Agent">
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm">
            <div className="flex items-start gap-2 text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium">Server tidak bisa dihubungi</div>
                <div className="mt-1 break-words text-muted-foreground">{error}</div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={load} className="mt-3">
              <RefreshCw className="h-3.5 w-3.5" /> Coba lagi
            </Button>
          </div>
        </Section>
      ) : !enabled ? (
        <Section title="Fitur belum aktif">
          <div className="rounded-xl border border-border bg-card/40 p-6 text-sm text-muted-foreground">
            Set <code className="rounded bg-secondary px-1.5 py-0.5">MAAM_ENABLED=1</code> di environment server, lalu restart aplikasi untuk mengaktifkan Multi Agent Manager.
          </div>
        </Section>
      ) : (
        <>
          {/* Tab bar satu wadah: role tab + bisa di-scroll horizontal di HP. */}
          <div
            role="tablist"
            aria-label="Menu Multi-Agent"
            className="mb-4 flex gap-1.5 overflow-x-auto rounded-xl border border-border bg-card/40 p-1"
          >
            {TABS.map(({ id, icon: Icon }) => {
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
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {id}
                  {id === 'Akun' && accounts.length > 0 && (
                    <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${active ? 'bg-primary/15' : 'bg-secondary'}`}>
                      {accounts.length}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'Akun' && (
              <div className="space-y-4">
                <AccountForm onCreated={load} />
                <Section title="Daftar Akun" sub={`${accounts.length} akun terdaftar`}>
                  <AccountList accounts={accounts} onRefresh={load} />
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
