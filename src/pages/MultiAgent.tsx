// Diadaptasi dari aryarifki/MAAM (Apache-2.0) dan
// ldjx7/multi-agent-account-manager (Apache-2.0).
// Halaman skeleton Multi-Agent (Fase 1): kelola akun placeholder + pengaturan.
// Belum ada login provider, kirim pesan, kuota, atau proxy live.
import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Input, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  callMaam,
  MaamApiError,
  type MaamAccountRecord,
  type MaamManagerSnapshot,
} from '@/lib/multiAgent'

export default function MultiAgentPage() {
  const token = useAuthStore((s) => s.token)
  const toast = useToastStore((s) => s.addToast)
  const [snapshot, setSnapshot] = useState<MaamManagerSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [alias, setAlias] = useState('')
  const [proxyUrl, setProxyUrl] = useState('')
  const [timezone, setTimezone] = useState('')
  const [renameDraft, setRenameDraft] = useState<Record<string, string>>({})
  const [stubMessage, setStubMessage] = useState('')

  const muat = useCallback(async () => {
    if (!token) return
    try {
      const snap = await callMaam<MaamManagerSnapshot>('get_manager_state', {}, token)
      setSnapshot(snap)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memuat Multi-Agent', 'error')
    } finally {
      setLoading(false)
    }
  }, [token, toast])

  useEffect(() => {
    void muat()
  }, [muat])

  const jalankan = useCallback(
    async (cmd: string, args: Record<string, unknown> = {}) => {
      if (!token) return null
      setBusy(true)
      try {
        const snap = await callMaam<MaamManagerSnapshot>(cmd, args, token)
        setSnapshot(snap)
        return snap
      } catch (e) {
        toast(e instanceof Error ? e.message : `Gagal: ${cmd}`, 'error')
        return null
      } finally {
        setBusy(false)
      }
    },
    [token, toast],
  )

  const tambahAkun = async () => {
    if (!snapshot) return
    const snap = await jalankan('add_account', {
      providerId: snapshot.selectedProviderId,
      alias: alias.trim() || undefined,
      proxyUrl: proxyUrl.trim() || undefined,
      timezone: timezone.trim() || undefined,
    })
    if (snap) {
      setAlias('')
      setProxyUrl('')
      setTimezone('')
      toast('Akun placeholder ditambahkan (belum login)', 'success')
    }
  }

  // Hapus akun selalu minta konfirmasi yang menyebut alias (P1-4, pola PR #48 P1-3).
  const hapusAkun = (account: MaamAccountRecord) => {
    if (!window.confirm(`Hapus akun "${account.alias}"? Tindakan ini tidak bisa dibatalkan.`)) return
    void jalankan('remove_account', { providerId: account.providerId, uuid: account.uuid })
  }

  const urutkan = async (accounts: MaamAccountRecord[], from: number, to: number) => {
    if (to < 0 || to >= accounts.length) return
    const next = [...accounts]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    await jalankan('reorder_accounts', {
      order: next.map((a) => ({ providerId: a.providerId, uuid: a.uuid })),
    })
  }

  const cobaKirimPesan = async () => {
    setStubMessage('')
    if (!token || !snapshot?.activeAccount) {
      setStubMessage('Pilih / aktifkan satu akun dulu.')
      return
    }
    try {
      await callMaam('send_direct_message', {
        providerId: snapshot.activeAccount.providerId,
        uuid: snapshot.activeAccount.uuid,
        text: 'Halo',
      }, token)
    } catch (e) {
      if (e instanceof MaamApiError) setStubMessage(`${e.code ?? ''} ${e.message}`.trim())
      else setStubMessage(e instanceof Error ? e.message : 'Gagal')
    }
  }

  if (loading) {
    return (
      <PageContent>
        <PageHeader eyebrow="Multi-Agent" title="Multi-Agent" highlight="Akun AI" desc="Memuat…" />
        <Section><p className="text-sm text-muted-foreground">Memuat…</p></Section>
      </PageContent>
    )
  }

  const providers = snapshot?.providers ?? []
  const selectedId = snapshot?.selectedProviderId ?? 'muse'
  const accounts = (snapshot?.accounts ?? []).filter((a) => a.providerId === selectedId)
  const allAccounts = snapshot?.accounts ?? []
  const active = snapshot?.activeAccount ?? null

  return (
    <PageContent>
      <PageHeader
        eyebrow="Multi-Agent"
        title="Multi-Agent"
        highlight="Akun AI"
        desc="Kelola banyak akun asisten AI dalam satu tempat. Fase 1: akun placeholder tanpa login — login provider, kirim pesan, dan kuota menyusul di fase berikutnya."
      />

      <Section>
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <b>Fase 1 — kerangka.</b> Akun di sini berstatus <code>unknown</code> dan tanpa cookie/token.
          Jangan tempel cookie atau token sesi apa pun — belum ada tempat penyimpanannya.
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Section>
          <h2 className="font-semibold mb-3">Provider</h2>
          <div className="flex flex-col gap-2">
            {providers.map((p) => (
              <Button
                key={p.id}
                variant={p.id === selectedId ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => void jalankan('select_provider', { providerId: p.id })}
              >
                {p.name} ({allAccounts.filter((a) => a.providerId === p.id).length})
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            {providers.find((p) => p.id === selectedId)?.statusText ?? ''}
          </p>
        </Section>

        <Section>
          <h2 className="font-semibold mb-3">Akun — {providers.find((p) => p.id === selectedId)?.name ?? selectedId}</h2>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada akun untuk provider ini.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {accounts.map((account, i) => {
                const isActive = active?.providerId === account.providerId && active?.uuid === account.uuid
                return (
                  <li key={account.uuid} className="rounded-xl border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">{account.alias}</div>
                        <div className="text-xs text-muted-foreground">
                          {account.authState} · kuota: {account.quotaText ?? 'belum tersedia'}
                          {account.proxyUrl ? ` · proxy: ${account.proxyUrl}` : ''}
                          {isActive ? ' · AKTIF' : ''}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" disabled={busy || isActive} onClick={() => void jalankan('switch_account', { providerId: account.providerId, uuid: account.uuid })}>
                          Aktifkan
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy || i === 0} onClick={() => void urutkan(accounts, i, i - 1)}>↑</Button>
                        <Button size="sm" variant="outline" disabled={busy || i === accounts.length - 1} onClick={() => void urutkan(accounts, i, i + 1)}>↓</Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => hapusAkun(account)}>
                          Hapus
                        </Button>
                      </div>
                    </div>
                    <div className="flex gap-2 mt-2">
                      <Input
                        value={renameDraft[account.uuid] ?? account.alias}
                        onChange={(e) => setRenameDraft((d) => ({ ...d, [account.uuid]: e.target.value }))}
                        placeholder="Nama baru"
                      />
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void jalankan('rename_account', {
                          providerId: account.providerId,
                          uuid: account.uuid,
                          alias: renameDraft[account.uuid] ?? account.alias,
                        })}
                      >
                        Ganti nama
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="mt-4 rounded-xl border border-border p-3">
            <h3 className="font-medium mb-2">Tambah akun placeholder</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <Label>Alias (opsional)</Label>
                <Input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="cth. Muse Utama" />
              </div>
              <div>
                <Label>Proxy URL (opsional)</Label>
                <Input value={proxyUrl} onChange={(e) => setProxyUrl(e.target.value)} placeholder="http://host:port" />
              </div>
              <div>
                <Label>Zona waktu (opsional)</Label>
                <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Jakarta" />
              </div>
            </div>
            <Button className="mt-3" disabled={busy} onClick={() => void tambahAkun()}>
              Tambah akun
            </Button>
          </div>

          <div className="mt-4 rounded-xl border border-border p-3">
            <h3 className="font-medium mb-2">Yang belum tersedia</h3>
            <Button variant="outline" disabled={busy} onClick={() => void cobaKirimPesan()}>
              Coba kirim pesan (stub)
            </Button>
            {stubMessage ? <p className="text-sm text-muted-foreground mt-2">{stubMessage}</p> : null}
          </div>
        </Section>
      </div>

      <Section>
        <h2 className="font-semibold mb-3">Pengaturan</h2>
        {snapshot ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label>Tema</Label>
              <select
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                value={snapshot.themeMode}
                disabled={busy}
                onChange={(e) => void jalankan('set_app_theme', { theme: e.target.value })}
              >
                <option value="system">Ikuti sistem</option>
                <option value="light">Terang</option>
                <option value="dark">Gelap</option>
              </select>
            </div>
            <div>
              <Label>Bahasa</Label>
              <select
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                value={snapshot.language}
                disabled={busy}
                onChange={(e) => void jalankan('set_app_language', { language: e.target.value })}
              >
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <Label>Zoom UI (%)</Label>
              <Input
                type="number"
                min={50}
                max={200}
                value={snapshot.uiZoomPercent}
                disabled={busy}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isInteger(n)) void jalankan('set_ui_zoom', { uiZoomPercent: n })
                }}
              />
            </div>
            <div className="flex items-end gap-2 pb-1">
              <input
                type="checkbox"
                id="maam-auto-approve"
                checked={snapshot.settings.autoApprove}
                disabled={busy}
                onChange={(e) => void jalankan('update_app_settings', { settings: { autoApprove: e.target.checked } })}
              />
              <Label htmlFor="maam-auto-approve">Setujui otomatis</Label>
            </div>
          </div>
        ) : null}
      </Section>
    </PageContent>
  )
}
