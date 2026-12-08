import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section } from '@/components/ui'
import { fetchMaamState, type MaamStateAccount } from '@/lib/maam'
import { AccountForm } from '@/components/maam/AccountForm'
import { AccountList } from '@/components/maam/AccountList'
import { ChatPanel } from '@/components/maam/ChatPanel'
import { GroupPanel } from '@/components/maam/GroupPanel'
import { ProxyPanel } from '@/components/maam/ProxyPanel'

const TABS = ['Akun', 'Chat', 'Grup', 'Proxy', 'Sync'] as const
type Tab = typeof TABS[number]

export default function MultiAgentPage() {
  const [enabled, setEnabled] = useState(false)
  const [accounts, setAccounts] = useState<MaamStateAccount[]>([])
  const [tab, setTab] = useState<Tab>('Akun')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const state = await fetchMaamState()
      setEnabled(state.enabled)
      setAccounts(state.accounts)
    } catch {
      setEnabled(false)
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  return (
    <PageContent>
      <PageHeader
        eyebrow="Multi Agent"
        title="Account"
        highlight="Manager"
        desc="Kelola banyak akun AI (Muse, Hark, Cue, ChatGPT, Xiaodou) dari satu tempat. Kredensial dienkripsi di server dan tidak pernah ditampilkan ulang."
      />

      {loading ? (
        <Section title="Memuat…"><div className="text-sm text-muted-foreground">Menghubungi server MAAM…</div></Section>
      ) : !enabled ? (
        <Section title="Fitur belum aktif">
          <div className="rounded-xl border border-border bg-card/40 p-6 text-sm text-muted-foreground">
            Set <code className="rounded bg-secondary px-1.5 py-0.5">MAAM_ENABLED=1</code> di environment server, lalu restart aplikasi untuk mengaktifkan Multi Agent Manager.
          </div>
        </Section>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  tab === t ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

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
          {tab === 'Proxy' && <ProxyPanel accounts={accounts} />}
          {tab === 'Sync' && (
            <Section title="Sync" sub="Menunggu modul ini dipasang">
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                Modul Sync sedang disiapkan. Saat ini yang aktif adalah manajemen akun, chat, grup, dan proxy.
              </div>
            </Section>
          )}
        </>
      )}
    </PageContent>
  )
}
