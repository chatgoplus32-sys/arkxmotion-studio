import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import { QrisPanel, VelianpayCheckoutButton } from '@/components/QrisPayment'
import { arkxFetch, type ArkxMe } from '@/lib/arkxApi'
import { KeyRound, RefreshCw, Trash2, Wallet } from 'lucide-react'

export default function PortalDashboardPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [me, setMe] = useState<ArkxMe | null>(null)
  const [amount, setAmount] = useState(50000)
  const [customAmount, setCustomAmount] = useState('')
  const [topupLoading, setTopupLoading] = useState(false)
  const [qris, setQris] = useState<{ checkoutUrl?: string; payableAmount?: number; qrisImage?: string; amountTotal?: number } | null>(null)
  const [keyName, setKeyName] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [keyLoading, setKeyLoading] = useState(false)

  const load = useCallback(async () => {
    if (!token) return
    try {
      setMe(await arkxFetch(token, '/me'))
    } catch (e: any) {
      addToast(e?.message || 'Dashboard gagal dimuat.', 'error')
    }
  }, [token, addToast])

  useEffect(() => {
    load()
  }, [load])

  const adaPending = me?.topups.some((t) => t.status === 'pending')
  useEffect(() => {
    if (!adaPending) return
    const timer = setInterval(load, 8000)
    return () => clearInterval(timer)
  }, [adaPending, load])

  const partner = me?.partner
  const approved = partner?.status === 'approved'
  const effectiveAmount = customAmount ? parseInt(customAmount, 10) : amount

  const submitTopup = async () => {
    if (!token || !me) return
    if (!Number.isInteger(effectiveAmount) || effectiveAmount < me.minTopup) {
      addToast(`Minimal top up ${formatRp(me.minTopup)}`, 'error')
      return
    }
    setTopupLoading(true)
    try {
      const data = await arkxFetch(token, '/topup', {
        method: 'POST',
        body: JSON.stringify({ amount: effectiveAmount }),
      })
      setQris({
        checkoutUrl: data.qris?.checkoutUrl,
        payableAmount: data.qris?.payableAmount,
        qrisImage: data.qris?.qrisImage,
        amountTotal: data.topup?.amount_total,
      })
      addToast('Scan QRIS untuk membayar — saldo masuk otomatis setelah terverifikasi.', 'success')
      load()
    } catch (e: any) {
      addToast(e?.message || 'Top up gagal diajukan.', 'error')
    } finally {
      setTopupLoading(false)
    }
  }

  const createKey = async (rotateId?: number) => {
    if (!token) return
    setKeyLoading(true)
    try {
      const data = rotateId
        ? await arkxFetch(token, `/keys/${rotateId}/rotate`, { method: 'POST', body: '{}' })
        : await arkxFetch(token, '/keys', { method: 'POST', body: JSON.stringify({ name: keyName }) })
      setNewKey(data.key.apiKey)
      setKeyName('')
      addToast('API key dibuat. Simpan sekarang — hanya ditampilkan sekali.', 'success')
      load()
    } catch (e: any) {
      addToast(e?.message || 'API key gagal dibuat.', 'error')
    } finally {
      setKeyLoading(false)
    }
  }

  const revokeKey = async (id: number) => {
    if (!token) return
    try {
      await arkxFetch(token, `/keys/${id}/revoke`, { method: 'POST', body: '{}' })
      addToast('API key dicabut.', 'success')
      load()
    } catch (e: any) {
      addToast(e?.message || 'API key gagal dicabut.', 'error')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="ARKX API"
        title="Dashboard Partner"
        desc="Saldo Rupiah, API key, dan riwayat generate untuk bot/web kamu."
        actions={<Link to="/portal/docs" className="rounded-lg border border-border px-3 py-2 text-sm">Docs API</Link>}
      />
      <PageContent>
        {!me ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : !partner ? (
          <Section title="Belum jadi partner">
            <p className="mb-4 text-sm text-muted-foreground">
              Ajukan akun partner dulu lewat portal. Setelah disetujui admin, dashboard ini aktif.
            </p>
            <Link to="/portal" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">Ajukan di Portal</Link>
          </Section>
        ) : !approved ? (
          <Section title="Status pengajuan">
            <p className="text-sm text-muted-foreground">
              Platform <b>{partner.platformName}</b> berstatus <Badge>{partner.status}</Badge>
              {partner.adminNote ? <> — catatan admin: {partner.adminNote}</> : null}
            </p>
            {partner.status === 'pending' && (
              <p className="mt-2 text-sm text-muted-foreground">Admin sedang meninjau platform kamu. Kamu akan diberi tahu lewat notifikasi.</p>
            )}
          </Section>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Wallet className="h-4 w-4" /> Saldo ARKX API</div>
                <div className="mt-1 text-2xl font-black">{formatRp(me.balance)}</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm text-muted-foreground">Platform</div>
                <div className="mt-1 truncate font-bold">{partner.platformName}</div>
                <div className="text-xs text-muted-foreground">{partner.platformType}</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm text-muted-foreground">Slot bersamaan</div>
                <div className="mt-1 text-2xl font-black">{partner.concurrentLimit}</div>
              </div>
            </div>

            <Section title="Top Up Saldo (QRIS)" sub="Scan QRIS lalu tunggu — pembayaran terverifikasi dan saldo masuk otomatis, tanpa tombol konfirmasi.">
              <div className="mb-3 flex flex-wrap gap-2">
                {me.topupPresets.map((preset) => (
                  <button
                    key={preset}
                    onClick={() => { setAmount(preset); setCustomAmount('') }}
                    className={`rounded-lg border px-3 py-2 text-sm ${!customAmount && amount === preset ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                  >
                    {formatRp(preset)}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input
                    inputMode="numeric"
                    placeholder={`Nominal lain (min ${formatRp(me.minTopup)})`}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                </div>
                <Button loading={topupLoading} onClick={submitTopup}>Buat QRIS {formatRp(effectiveAmount || 0)}</Button>
              </div>
              {qris && (
                <div className="mt-4">
                  {qris.checkoutUrl || qris.qrisImage ? (
                    <VelianpayCheckoutButton url={qris.checkoutUrl} payable={qris.payableAmount} image={qris.qrisImage} />
                  ) : (
                    <QrisPanel exactAmount={qris.amountTotal} />
                  )}
                  <p className="text-xs text-muted-foreground">Setelah membayar, saldo bertambah otomatis. Halaman ini memperbarui sendiri.</p>
                </div>
              )}
            </Section>

            <Section title="API Key" sub="Plaintext hanya ditampilkan sekali saat dibuat. Yang tersimpan di server hanya hash-nya.">
              {newKey && (
                <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                  <div className="mb-1 text-sm font-semibold">API key baru — simpan sekarang:</div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 break-all rounded-lg bg-black/70 px-3 py-2 text-xs text-emerald-200">{newKey}</code>
                    <Button
                      size="sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(newKey)
                        addToast('API key disalin.', 'success')
                      }}
                    >
                      Salin
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setNewKey(null)}>Sudah disimpan</Button>
                  </div>
                </div>
              )}
              <div className="mb-4 flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input placeholder="Nama key (mis. bot-telegram)" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
                </div>
                <Button loading={keyLoading} onClick={() => createKey()}>
                  <KeyRound className="mr-1 h-4 w-4" /> Buat API Key
                </Button>
              </div>
              <div className="space-y-2">
                {me.keys.map((k) => (
                  <div key={k.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3 text-sm">
                    <code>{k.prefix}…{k.last4}</code>
                    <span className="text-muted-foreground">{k.name || 'tanpa nama'}</span>
                    {k.revoked_at ? <Badge variant="destructive">dicabut</Badge> : <Badge variant="success">aktif</Badge>}
                    <span className="text-xs text-muted-foreground">
                      {k.last_used_at ? `terakhir dipakai ${new Date(k.last_used_at).toLocaleString('id-ID')}` : 'belum pernah dipakai'}
                    </span>
                    {!k.revoked_at && (
                      <span className="ml-auto flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => createKey(k.id)}>
                          <RefreshCw className="mr-1 h-3 w-3" /> Rotasi
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => revokeKey(k.id)}>
                          <Trash2 className="mr-1 h-3 w-3" /> Cabut
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
                {me.keys.length === 0 && <p className="text-sm text-muted-foreground">Belum ada API key.</p>}
              </div>
            </Section>

            <Section title="Riwayat Generate">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="text-muted-foreground"><th className="p-2">Task</th><th className="p-2">Model</th><th className="p-2">Status</th><th className="p-2">Biaya</th><th className="p-2">Waktu</th></tr></thead>
                  <tbody>
                    {me.tasks.map((t) => (
                      <tr key={t.task_id} className="border-t border-border">
                        <td className="max-w-[180px] truncate p-2"><code className="text-xs">{t.task_id}</code></td>
                        <td className="p-2">{t.model}</td>
                        <td className="p-2">
                          <Badge variant={t.status === 'success' ? 'success' : t.status === 'failed' ? 'destructive' : 'warning'}>{t.status}</Badge>
                          {t.refunded && <span className="ml-1 text-xs text-muted-foreground">refund</span>}
                          {t.result_url && <a className="ml-2 text-primary underline" href={t.result_url} target="_blank" rel="noreferrer">hasil</a>}
                        </td>
                        <td className="p-2">{formatRp(t.charge_amount)}</td>
                        <td className="p-2 text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</td>
                      </tr>
                    ))}
                    {me.tasks.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Belum ada generate lewat API.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section title="Riwayat Saldo & Top Up">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-bold">Ledger</h3>
                  <ul className="space-y-1 text-sm">
                    {me.ledger.map((row) => (
                      <li key={row.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                        <span className="capitalize">{row.reason}<span className="ml-2 text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('id-ID')}</span></span>
                        <span className={row.delta >= 0 ? 'text-emerald-500' : ''}>{row.delta >= 0 ? '+' : ''}{formatRp(row.delta)}</span>
                      </li>
                    ))}
                    {me.ledger.length === 0 && <li className="text-muted-foreground">Belum ada mutasi.</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 font-bold">Top Up</h3>
                  <ul className="space-y-1 text-sm">
                    {me.topups.map((t) => (
                      <li key={t.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                        <span>{formatRp(t.amount_total || t.amount)}<span className="ml-2 text-xs text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</span></span>
                        <Badge variant={t.status === 'approved' ? 'success' : t.status === 'rejected' ? 'destructive' : 'warning'}>{t.status}</Badge>
                      </li>
                    ))}
                    {me.topups.length === 0 && <li className="text-muted-foreground">Belum ada top up.</li>}
                  </ul>
                </div>
              </div>
            </Section>
          </div>
        )}
      </PageContent>
    </>
  )
}
