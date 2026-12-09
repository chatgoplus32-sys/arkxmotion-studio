import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import { arkxFetch, createIdempotencyKey } from '@/lib/arkxApi'

interface PartnerRow {
  id: number
  source: 'portal' | 'member'
  user_email: string | null
  user_name: string | null
  account_username: string | null
  account_email: string | null
  account_name: string | null
  platform_type: string
  estimated_renders_per_day: string
  platform_name: string
  platform_url: string
  pic_contact: string
  integration_plan: string
  status: string
  admin_note: string
  concurrent_limit: number
  balance: number
  nexabot_package_expires_at: string | null
  created_at: string
}

const FILTERS = ['', 'pending', 'approved', 'rejected', 'suspended']

interface AdminSummary {
  partnersByStatus: Record<string, number>
  partnersTotal: number
  activePackages: number
  topupRevenue: number
  topupCredited: number
  topupsApproved: number
  packageRevenue: number
  packagePurchases: number
  walletOutstanding: number
  usageSummary: Record<'today' | 'last7Days' | 'last30Days', { tasks: number; spend: number; success: number; failed: number }>
  tasksTotal: number
  spendTotal: number
  failuresTotal: number
  refundsTotal: number
  refundAmountTotal: number
}

interface PartnerDetail {
  partner: PartnerRow & Record<string, any>
  nexabotPackage: { active: boolean; expiresAt: string | null; price: number; days: number }
  activeTasks: number
  usageSummary: AdminSummary['usageSummary']
  usageByModel: { model: string; tasks: number; spend: number }[]
  keys: { id: number; name: string; prefix: string; last4: string; revoked_at: string | null; last_used_at: string | null }[]
  tasks: any[]
  topups: any[]
  ledger: any[]
}

export default function AdminApiPartnersPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [partners, setPartners] = useState<PartnerRow[]>([])
  const [filter, setFilter] = useState('')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [limits, setLimits] = useState<Record<number, string>>({})
  const [summary, setSummary] = useState<AdminSummary | null>(null)
  const [search, setSearch] = useState('')
  const [detail, setDetail] = useState<PartnerDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState<number | null>(null)
  const [adjust, setAdjust] = useState<Record<number, { amount: string; reason: string }>>({})
  // Guard in-flight sinkron (ref) + state untuk disabled/loading. Klik ganda
  // sebelum render berikutnya pun tidak mengirim request kedua.
  const inFlightRef = useRef<Set<string>>(new Set())
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const runGuarded = useCallback(async (group: string, busyKey: string, fn: () => Promise<void>) => {
    if (inFlightRef.current.has(group)) return
    inFlightRef.current.add(group)
    setBusy((prev) => ({ ...prev, [busyKey]: true }))
    try {
      await fn()
    } finally {
      inFlightRef.current.delete(group)
      setBusy((prev) => ({ ...prev, [busyKey]: false }))
    }
  }, [])

  const load = useCallback(async () => {
    if (!token) return
    try {
      const params = new URLSearchParams()
      if (filter) params.set('status', filter)
      if (search.trim()) params.set('q', search.trim())
      const [data, summaryData] = await Promise.all([
        arkxFetch(token, `/admin/partners${params.toString() ? `?${params}` : ''}`),
        arkxFetch(token, '/admin/summary'),
      ])
      const rows: PartnerRow[] = data.partners || []
      setPartners(rows)
      // Inisialisasi catatan dari admin_note sekali; editan admin yang belum
      // dikirim tidak ditimpa reload berikutnya.
      setNotes((prev) => {
        const next = { ...prev }
        for (const row of rows) if (!(row.id in next)) next[row.id] = row.admin_note || ''
        return next
      })
      setSummary(summaryData)
    } catch (e: any) {
      addToast(e?.message || 'Daftar partner gagal dimuat.', 'error')
    }
  }, [token, filter, search, addToast])

  useEffect(() => {
    const timer = setTimeout(load, search ? 350 : 0)
    return () => clearTimeout(timer)
  }, [load, search])

  const act = (id: number, action: 'approve' | 'reject' | 'suspend') =>
    runGuarded(`status:${id}`, `status:${id}:${action}`, async () => {
      if (!token) return
      try {
        await arkxFetch(token, `/admin/partners/${id}/${action}`, {
          method: 'POST',
          body: JSON.stringify({
            adminNote: notes[id] || '',
            concurrentLimit: limits[id] ? parseInt(limits[id], 10) : undefined,
          }),
        })
        addToast(`Partner ${action === 'approve' ? 'disetujui' : action === 'reject' ? 'ditolak' : 'ditangguhkan'}.`, 'success')
        load()
      } catch (e: any) {
        addToast(e?.message || 'Aksi gagal.', 'error')
      }
    })

  const loadDetail = async (id: number) => {
    if (!token) return
    if (detail?.partner.id === id) {
      setDetail(null)
      return
    }
    setDetailLoading(id)
    try {
      setDetail(await arkxFetch(token, `/admin/partners/${id}`))
    } catch (e: any) {
      addToast(e?.message || 'Detail partner gagal dimuat.', 'error')
    } finally {
      setDetailLoading(null)
    }
  }

  const adjustBalance = (id: number) =>
    runGuarded(`balance:${id}`, `balance:${id}`, async () => {
      if (!token) return
      const form = adjust[id] || { amount: '', reason: '' }
      const amount = parseInt(form.amount, 10)
      if (!Number.isInteger(amount) || amount === 0 || form.reason.trim().length < 3) {
        addToast('Isi nominal penyesuaian (boleh negatif) dan alasan audit.', 'error')
        return
      }
      try {
        // Kunci baru per niat; klik ganda saat in-flight tidak mengirim lagi.
        const data = await arkxFetch(token, `/admin/partners/${id}/balance-adjust`, {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey() },
          body: JSON.stringify({ amount, reason: form.reason.trim() }),
        })
        addToast(`Saldo disesuaikan. Saldo sekarang ${formatRp(data.balance)}.`, 'success')
        setAdjust((prev) => ({ ...prev, [id]: { amount: '', reason: '' } }))
        load()
        if (detail?.partner.id === id) setDetail(await arkxFetch(token, `/admin/partners/${id}`))
      } catch (e: any) {
        addToast(e?.message || 'Penyesuaian saldo gagal.', 'error')
      }
    })

  const packageAction = (id: number, action: 'grant' | 'revoke') =>
    runGuarded(`package:${id}`, `package:${id}:${action}`, async () => {
      if (!token) return
      try {
        await arkxFetch(token, `/admin/partners/${id}/package`, {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey() },
          body: JSON.stringify(action === 'grant' ? { action, days: 7 } : { action }),
        })
        addToast(action === 'grant' ? 'Paket unlimited ARKX Nxbot diberikan/diperpanjang 7 hari.' : 'Paket unlimited ARKX Nxbot dicabut.', 'success')
        load()
        if (detail?.partner.id === id) setDetail(await arkxFetch(token, `/admin/partners/${id}`))
      } catch (e: any) {
        addToast(e?.message || 'Aksi paket gagal.', 'error')
      }
    })

  const revokeKey = (partnerId: number, keyId: number) =>
    runGuarded(`revoke-key:${keyId}`, `revoke-key:${keyId}`, async () => {
      if (!token) return
      try {
        await arkxFetch(token, `/admin/partners/${partnerId}/keys/${keyId}/revoke`, { method: 'POST', body: '{}' })
        addToast('API key partner dicabut.', 'success')
        setDetail(await arkxFetch(token, `/admin/partners/${partnerId}`))
      } catch (e: any) {
        addToast(e?.message || 'Cabut key gagal.', 'error')
      }
    })

  return (
    <>
      <PageHeader eyebrow="Admin" title="Partner ARKX API" desc="Overview reseller, tinjau pengajuan, atur slot, saldo, dan paket unlimited ARKX Nxbot." />
      <PageContent>
        {summary && (
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ['Partner', `${summary.partnersTotal} (pending ${summary.partnersByStatus.pending || 0} · approved ${summary.partnersByStatus.approved || 0} · rejected ${summary.partnersByStatus.rejected || 0} · suspended ${summary.partnersByStatus.suspended || 0})`],
              ['Paket unlimited aktif', String(summary.activePackages)],
              ['Pendapatan top up', `${formatRp(summary.topupRevenue)} (${summary.topupsApproved} approved, kredit ${formatRp(summary.topupCredited)})`],
              ['Pendapatan paket', `${formatRp(summary.packageRevenue)} (${summary.packagePurchases} pembelian)`],
              ['Saldo wallet outstanding', formatRp(summary.walletOutstanding)],
              ['Task hari ini / 7d / 30d', `${summary.usageSummary.today.tasks} / ${summary.usageSummary.last7Days.tasks} / ${summary.usageSummary.last30Days.tasks}`],
              ['Belanja total', `${formatRp(summary.spendTotal)} dari ${summary.tasksTotal} task`],
              ['Gagal / refund', `${summary.failuresTotal} gagal · ${summary.refundsTotal} refund (${formatRp(summary.refundAmountTotal)})`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-border bg-card p-4">
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="mt-1 font-bold">{value}</div>
              </div>
            ))}
          </div>
        )}
        <div className="mb-4">
          <Input placeholder="Cari platform, username, email, PIC…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f || 'all'}
              onClick={() => setFilter(f)}
              className={`rounded-lg border px-3 py-2 text-sm capitalize ${filter === f ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
            >
              {f || 'Semua'}
            </button>
          ))}
        </div>
        <div className="space-y-4">
          {partners.map((p) => (
            <Section key={p.id} title={p.platform_name} sub={`${p.platform_type} · estimasi ${p.estimated_renders_per_day} render/hari`}>
              <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">{p.source === 'portal' ? 'Akun portal:' : 'Member:'}</span>{' '}
                  {p.source === 'portal'
                    ? `${p.account_name || p.account_username} (@${p.account_username}, ${p.account_email})`
                    : `${p.user_name} (${p.user_email})`}
                </div>
                <div><span className="text-muted-foreground">Status:</span> <Badge>{p.status}</Badge></div>
                <div className="break-all"><span className="text-muted-foreground">Platform:</span> {p.platform_url}</div>
                <div><span className="text-muted-foreground">PIC:</span> {p.pic_contact}</div>
                <div><span className="text-muted-foreground">Saldo API:</span> {formatRp(p.balance)}</div>
                <div><span className="text-muted-foreground">Slot bersamaan:</span> {p.concurrent_limit}</div>
                <div>
                  <span className="text-muted-foreground">Paket unlimited ARKX Nxbot:</span>{' '}
                  {p.nexabot_package_expires_at && new Date(p.nexabot_package_expires_at).getTime() > Date.now()
                    ? <>aktif sampai {new Date(p.nexabot_package_expires_at).toLocaleString('id-ID')}</>
                    : p.nexabot_package_expires_at
                      ? <>kedaluwarsa {new Date(p.nexabot_package_expires_at).toLocaleString('id-ID')}</>
                      : 'belum pernah beli'}
                </div>
                {p.integration_plan && <div className="sm:col-span-2"><span className="text-muted-foreground">Rencana integrasi:</span> {p.integration_plan}</div>}
                {p.admin_note && <div className="sm:col-span-2"><span className="text-muted-foreground">Catatan admin:</span> {p.admin_note}</div>}
              </div>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input placeholder="Catatan admin (opsional)" value={notes[p.id] ?? p.admin_note ?? ''} onChange={(e) => setNotes({ ...notes, [p.id]: e.target.value })} />
                </div>
                <div className="w-full sm:w-40">
                  <Input inputMode="numeric" placeholder={`Slot min 12 (skrg ${p.concurrent_limit})`} value={limits[p.id] || ''} onChange={(e) => setLimits({ ...limits, [p.id]: e.target.value.replace(/[^0-9]/g, '') })} />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.status !== 'approved' && <Button size="sm" loading={!!busy[`status:${p.id}:approve`]} disabled={!!busy[`status:${p.id}:reject`] || !!busy[`status:${p.id}:suspend`]} onClick={() => act(p.id, 'approve')}>Setujui</Button>}
                {p.status === 'pending' && <Button size="sm" variant="destructive" loading={!!busy[`status:${p.id}:reject`]} disabled={!!busy[`status:${p.id}:approve`]} onClick={() => act(p.id, 'reject')}>Tolak</Button>}
                {p.status === 'approved' && <Button size="sm" variant="destructive" loading={!!busy[`status:${p.id}:suspend`]} disabled={!!busy[`status:${p.id}:approve`]} onClick={() => act(p.id, 'suspend')}>Tangguhkan</Button>}
                <Button size="sm" variant="outline" loading={detailLoading === p.id} onClick={() => loadDetail(p.id)}>
                  {detail?.partner.id === p.id ? 'Tutup Detail' : 'Lihat Detail'}
                </Button>
              </div>
              {detail?.partner.id === p.id && (
                <div className="mt-5 space-y-5 border-t border-border pt-5">
                  <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                    <div>Task aktif: <b>{detail.activeTasks} / {p.concurrent_limit}</b></div>
                    <div>Usage 30 hari: <b>{detail.usageSummary.last30Days.tasks} task · {formatRp(detail.usageSummary.last30Days.spend)}</b></div>
                    <div>Paket: <b>{detail.nexabotPackage.active ? `aktif s/d ${detail.nexabotPackage.expiresAt ? new Date(detail.nexabotPackage.expiresAt).toLocaleString('id-ID') : '-'}` : 'tidak aktif'}</b></div>
                  </div>
                  {!!detail.usageByModel.length && (
                    <p className="text-xs text-muted-foreground">
                      Per model 30 hari: {detail.usageByModel.map((row) => `${row.model} ${row.tasks} task/${formatRp(row.spend)}`).join(' · ')}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" loading={!!busy[`package:${p.id}:grant`]} disabled={!!busy[`package:${p.id}:revoke`]} onClick={() => packageAction(p.id, 'grant')}>Grant/Perpanjang Paket 7 Hari</Button>
                    <Button size="sm" variant="destructive" loading={!!busy[`package:${p.id}:revoke`]} disabled={!!busy[`package:${p.id}:grant`]} onClick={() => packageAction(p.id, 'revoke')}>Cabut Paket</Button>
                  </div>
                  <div>
                    <h3 className="mb-2 font-bold">Penyesuaian Saldo Manual</h3>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="sm:w-44">
                        <Input
                          placeholder="Nominal (+/-)"
                          value={adjust[p.id]?.amount || ''}
                          onChange={(e) => setAdjust({ ...adjust, [p.id]: { amount: e.target.value.replace(/[^0-9-]/g, ''), reason: adjust[p.id]?.reason || '' } })}
                        />
                      </div>
                      <div className="flex-1">
                        <Input
                          placeholder="Alasan audit (wajib)"
                          value={adjust[p.id]?.reason || ''}
                          onChange={(e) => setAdjust({ ...adjust, [p.id]: { amount: adjust[p.id]?.amount || '', reason: e.target.value } })}
                        />
                      </div>
                      <Button size="sm" loading={!!busy[`balance:${p.id}`]} onClick={() => adjustBalance(p.id)}>Terapkan</Button>
                    </div>
                  </div>
                  <div>
                    <h3 className="mb-2 font-bold">API Key (masked)</h3>
                    <ul className="space-y-1 text-sm">
                      {detail.keys.map((k) => (
                        <li key={k.id} className="flex flex-wrap items-center gap-2">
                          <code>{k.prefix}…{k.last4}</code><span className="text-muted-foreground">{k.name || 'tanpa nama'}</span>
                          {k.revoked_at ? <Badge variant="destructive">dicabut</Badge> : <Badge variant="success">aktif</Badge>}
                          {!k.revoked_at && <Button size="sm" variant="destructive" loading={!!busy[`revoke-key:${k.id}`]} onClick={() => revokeKey(p.id, k.id)}>Cabut</Button>}
                        </li>
                      ))}
                      {detail.keys.length === 0 && <li className="text-muted-foreground">Belum ada API key.</li>}
                    </ul>
                  </div>
                  <div className="overflow-x-auto">
                    <h3 className="mb-2 font-bold">Task Terakhir</h3>
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead><tr className="text-muted-foreground"><th className="p-2">Task</th><th className="p-2">Model</th><th className="p-2">Status</th><th className="p-2">Biaya</th><th className="p-2">Waktu</th></tr></thead>
                      <tbody>
                        {detail.tasks.map((t) => (
                          <tr key={t.task_id} className="border-t border-border">
                            <td className="max-w-[180px] truncate p-2"><code className="text-xs">{t.task_id}</code></td>
                            <td className="p-2">{t.model}</td>
                            <td className="p-2">{t.status}{t.package_covered ? ' · paket' : ''}{t.refunded ? ' · refund' : ''}</td>
                            <td className="p-2">{formatRp(t.charge_amount)}</td>
                            <td className="p-2 text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</td>
                          </tr>
                        ))}
                        {detail.tasks.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Belum ada task.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div>
                      <h3 className="mb-2 font-bold">Top Up Terakhir</h3>
                      <ul className="space-y-1 text-sm">
                        {detail.topups.map((t) => (
                          <li key={t.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                            <span>{formatRp(t.amount_total || t.amount)} · {t.status}</span>
                            <span className="text-xs text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</span>
                          </li>
                        ))}
                        {detail.topups.length === 0 && <li className="text-muted-foreground">Belum ada top up.</li>}
                      </ul>
                    </div>
                    <div>
                      <h3 className="mb-2 font-bold">Ledger Terakhir</h3>
                      <ul className="space-y-1 text-sm">
                        {detail.ledger.map((row) => (
                          <li key={row.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                            <span>{String(row.reason).replaceAll('_', ' ')}{row.note ? <span className="ml-2 text-xs text-muted-foreground">{row.note}</span> : null}</span>
                            <span>{row.delta >= 0 ? '+' : ''}{formatRp(row.delta)}</span>
                          </li>
                        ))}
                        {detail.ledger.length === 0 && <li className="text-muted-foreground">Belum ada ledger.</li>}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </Section>
          ))}
          {partners.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada partner dengan status ini.</p>}
        </div>
      </PageContent>
    </>
  )
}
