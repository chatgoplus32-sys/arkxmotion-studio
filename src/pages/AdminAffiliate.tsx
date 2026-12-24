import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  fetchAdminWithdrawals,
  processWithdrawal,
  fetchAdminOverview,
  uploadWithdrawalProof,
  setAffiliateStatus,
  adjustAffiliateCommission,
  reverseAffiliateCommission,
  type AdminWithdrawal,
} from '@/lib/affiliate'
import { formatRp } from '@/lib/membership'
import { Share2, RefreshCw, Loader2, Check, X, ArrowDownToLine, Upload, ShieldAlert } from 'lucide-react'

const STATUS_LABEL: Record<string, string> = {
  pending: 'PENDING', approved: 'APPROVED', processing: 'PROCESSING', paid: 'PAID', rejected: 'REJECTED',
}
const STATUS_VARIANT: Record<string, 'warning' | 'default' | 'success' | 'destructive'> = {
  pending: 'warning', approved: 'default', processing: 'default', paid: 'success', rejected: 'destructive',
}
const FILTERS: Array<{ key: string; label: string }> = [
  { key: 'pending', label: 'PENDING' },
  { key: 'approved', label: 'APPROVED' },
  { key: 'processing', label: 'PROCESSING' },
  { key: 'paid', label: 'PAID' },
  { key: 'rejected', label: 'REJECTED' },
  { key: '', label: 'Semua' },
]

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default function AdminAffiliatePage() {
  const token = useAuthStore((s) => s.token)
  const addToast = useToastStore((s) => s.addToast)

  const [filter, setFilter] = useState('pending')
  const [items, setItems] = useState<AdminWithdrawal[]>([])
  const [overview, setOverview] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [noteDraft, setNoteDraft] = useState<Record<number, string>>({})
  const [proofDraft, setProofDraft] = useState<Record<number, string>>({})
  const [proofBusy, setProofBusy] = useState<number | null>(null)
  const [adjust, setAdjust] = useState({ userId: '', delta: '', reason: '' })

  const load = useCallback(async () => {
    if (!token) { setLoading(false); return }
    setError('')
    try {
      const [res, ov] = await Promise.all([fetchAdminWithdrawals(token, filter), fetchAdminOverview(token)])
      setItems(res.items)
      setOverview(ov)
    } catch (e) {
      setError((e as Error).message || 'Gagal memuat data affiliate')
    } finally {
      setLoading(false)
    }
  }, [token, filter])

  useEffect(() => { setLoading(true); void load() }, [load])

  const act = async (row: AdminWithdrawal, action: 'approved' | 'processing' | 'paid' | 'rejected') => {
    if (!token || busyId !== null) return
    if (action === 'paid' && !row.proofUrl && !proofDraft[row.id]) {
      addToast('Unggah bukti transfer dulu sebelum menandai PAID', 'error')
      return
    }
    if (!confirm(`Yakin ${action.toUpperCase()} pencairan ${formatRp(row.amount)} untuk ${row.name}?`)) return
    setBusyId(row.id)
    try {
      await processWithdrawal(token, row.id, action, noteDraft[row.id] || '', proofDraft[row.id] || row.proofUrl || '')
      addToast(`Status withdrawal → ${action.toUpperCase()}`, 'success')
      await load()
    } catch (e) {
      addToast((e as Error).message || 'Gagal memproses pengajuan', 'error')
    } finally { setBusyId(null) }
  }

  const uploadProof = async (row: AdminWithdrawal, file: File) => {
    if (!token) return
    setProofBusy(row.id)
    try {
      const r = await uploadWithdrawalProof(token, row.id, file)
      setProofDraft((p) => ({ ...p, [row.id]: r.proofUrl }))
      addToast('Bukti transfer berhasil diunggah', 'success')
      await load()
    } catch (e) {
      addToast((e as Error).message || 'Gagal mengunggah bukti', 'error')
    } finally { setProofBusy(null) }
  }

  const simpanKoreksi = async () => {
    if (!token) return
    try {
      await adjustAffiliateCommission(token, Number(adjust.userId), Number(adjust.delta), adjust.reason)
      addToast('Koreksi komisi tersimpan + audit log', 'success')
      setAdjust({ userId: '', delta: '', reason: '' })
      await load()
    } catch (e) {
      addToast((e as Error).message || 'Gagal koreksi', 'error')
    }
  }

  const toggleStatus = async (userId: number, status: 'active' | 'disabled') => {
    if (!token) return
    try {
      await setAffiliateStatus(token, userId, status)
      addToast(`Affiliate ${status}`, 'success')
      await load()
    } catch (e) { addToast((e as Error).message || 'Gagal', 'error') }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="ADMIN"
        title="Affiliate"
        highlight="Komisi 25% & Withdrawal"
        desc="Kelola affiliate, transaksi komisi 25%, pencairan manual dengan bukti transfer, koreksi komisi, dan audit log."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Total Affiliate', String(overview?.affiliates?.length ?? 0)],
          ['Total Transaksi', String(overview?.totals?.txCount ?? 0)],
          ['Total Omzet Referral', formatRp(overview?.totals?.omzet ?? 0)],
          ['Total Komisi Dihasilkan', formatRp(overview?.totals?.komisi ?? 0)],
        ].map(([label, val]) => (
          <div key={label} className="rounded-xl border border-border bg-card/50 p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 font-display text-xl font-semibold tabular-nums">{val}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Button key={f.key || 'all'} size="sm" variant={filter === f.key ? 'default' : 'secondary'} onClick={() => setFilter(f.key)}>
            {f.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => { setLoading(true); void load() }} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Muat ulang
        </Button>
      </div>

      <Section
        title="Admin Affiliate Withdrawal"
        icon={<ArrowDownToLine className="h-4 w-4" />}
        sub="Transfer manual ke rekening bank affiliate. Unggah bukti transfer lalu konfirmasi PAID."
        right={<Badge variant="default" className="gap-1.5"><Share2 className="h-3 w-3" /> Manual Transfer</Badge>}
      >
        {loading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat…</div>
        ) : error ? (
          <p className="py-6 text-sm text-destructive">{error}</p>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Tidak ada pengajuan pada filter ini.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Tanggal</th>
                  <th className="py-2 pr-3 font-medium">Affiliate (ID)</th>
                  <th className="py-2 pr-3 font-medium">Bank / No. Rek / Pemilik</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 text-right font-medium">Nominal</th>
                  <th className="py-2 text-right font-medium">Aksi & Bukti</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 align-top last:border-0">
                    <td className="py-3 pr-3 text-muted-foreground">{formatDate(row.createdAt)}</td>
                    <td className="py-3 pr-3">
                      <div className="font-medium">{row.name}</div>
                      <div className="text-[11px] text-muted-foreground">ID #{row.userId} · {row.email}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-medium">{row.bankName || '—'}</div>
                      <div>{row.accountNumber || row.destination}</div>
                      <div className="text-[11px] text-muted-foreground">a.n. {row.accountHolder || '-'}</div>
                      {row.note && <div className="mt-0.5 text-[11px] text-muted-foreground">Catatan: {row.note}</div>}
                      {row.proofUrl && <a href={row.proofUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">Lihat bukti transfer</a>}
                    </td>
                    <td className="py-3 pr-3">
                      <Badge variant={STATUS_VARIANT[row.status] || 'warning'}>{STATUS_LABEL[row.status] || row.status}</Badge>
                      {row.adminNote && <div className="mt-1 text-[11px] text-muted-foreground">Admin: {row.adminNote}</div>}
                    </td>
                    <td className="py-3 pr-3 text-right font-medium tabular-nums">{formatRp(row.amount)}</td>
                    <td className="py-3">
                      {row.status !== 'paid' && row.status !== 'rejected' ? (
                        <div className="flex flex-col items-end gap-1.5">
                          <Input value={noteDraft[row.id] || ''} onChange={(e) => setNoteDraft((p) => ({ ...p, [row.id]: e.target.value }))} placeholder="Catatan / alasan admin" className="h-8 w-44 text-xs" />
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs hover:bg-surface-secondary">
                            {proofBusy === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                            Bukti transfer
                            <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadProof(row, f); e.currentTarget.value = '' }} />
                          </label>
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {row.status === 'pending' && <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => act(row, 'approved')}>Setujui</Button>}
                            {['pending', 'approved'].includes(row.status) && <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => act(row, 'processing')}>Proses</Button>}
                            <Button size="sm" disabled={busyId !== null} onClick={() => act(row, 'paid')}><Check className="mr-1 h-3.5 w-3.5" /> PAID</Button>
                            <Button size="sm" variant="destructive" disabled={busyId !== null} onClick={() => act(row, 'rejected')}><X className="mr-1 h-3.5 w-3.5" /> Tolak</Button>
                          </div>
                        </div>
                      ) : <span className="block text-right text-xs text-muted-foreground">Selesai {formatDate(row.paidAt || row.processedAt)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Daftar Affiliate" icon={<Share2 className="h-4 w-4" />} sub="Referral, omzet, komisi, dan status akun affiliate">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Affiliate</th>
                <th className="py-2 pr-3 font-medium">Kode</th>
                <th className="py-2 pr-3 text-right font-medium">Referral</th>
                <th className="py-2 pr-3 text-right font-medium">Omzet</th>
                <th className="py-2 pr-3 text-right font-medium">Komisi</th>
                <th className="py-2 pr-3 text-right font-medium">Saldo</th>
                <th className="py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {(overview?.affiliates || []).map((a: any) => (
                <tr key={a.userId} className="border-b border-border/60 last:border-0">
                  <td className="py-2.5 pr-3"><div className="font-medium">{a.name}</div><div className="text-[11px] text-muted-foreground">{a.email} · ID #{a.userId}</div></td>
                  <td className="py-2.5 pr-3 font-mono text-xs">{a.referralCode || '—'}</td>
                  <td className="py-2.5 pr-3 text-right">{a.totalReferrals}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatRp(a.referralOmzet)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatRp(a.recurringCommission)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatRp(a.balance)}</td>
                  <td className="py-2.5 text-right">
                    <Button size="sm" variant="secondary" onClick={() => toggleStatus(a.userId, a.status === 'disabled' ? 'active' : 'disabled')}>
                      {a.status === 'disabled' ? 'Aktifkan' : 'Nonaktifkan'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Riwayat Transaksi Komisi 25%" icon={<Share2 className="h-4 w-4" />} sub="Seluruh transaksi referral yang menghasilkan komisi">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Tanggal</th>
                <th className="py-2 pr-3 font-medium">Affiliate</th>
                <th className="py-2 pr-3 font-medium">Member</th>
                <th className="py-2 pr-3 font-medium">Jenis</th>
                <th className="py-2 pr-3 text-right font-medium">Nominal</th>
                <th className="py-2 pr-3 text-right font-medium">Komisi</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {(overview?.transactions || []).map((t: any) => (
                <tr key={t.txKey} className="border-b border-border/60 last:border-0">
                  <td className="py-2 pr-3 text-muted-foreground">{formatDate(t.createdAt)}</td>
                  <td className="py-2 pr-3">{t.affiliateName} <span className="text-[11px] text-muted-foreground">#{t.affiliateUserId}</span></td>
                  <td className="py-2 pr-3">{t.referredName} <span className="text-[11px] text-muted-foreground">#{t.referredUserId}</span></td>
                  <td className="py-2 pr-3">{t.transactionType}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatRp(t.grossAmount)}</td>
                  <td className="py-2 pr-3 text-right font-medium tabular-nums">{formatRp(t.amount)}</td>
                  <td className="py-2">{t.status} <button type="button" className="ml-1 text-[11px] text-primary hover:underline" onClick={async () => { if (!token || !confirm(`Reverse komisi ${t.txKey}?`)) return; try { await reverseAffiliateCommission(token, t.txKey, 'koreksi admin'); addToast('Komisi direversal', 'success'); await load() } catch (e: any) { addToast(e.message, 'error') } }}>reverse</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Koreksi Komisi Manual (Admin)" icon={<ShieldAlert className="h-4 w-4" />} sub="Setiap koreksi tercatat di audit log">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <Input inputMode="numeric" placeholder="User ID affiliate" value={adjust.userId} onChange={(e) => setAdjust((a) => ({ ...a, userId: e.target.value.replace(/[^\d]/g, '') }))} />
          <Input inputMode="numeric" placeholder="Delta Rp (+ / -)" value={adjust.delta} onChange={(e) => setAdjust((a) => ({ ...a, delta: e.target.value.replace(/[^\d-]/g, '') }))} />
          <Input placeholder="Alasan (min 5 karakter)" value={adjust.reason} onChange={(e) => setAdjust((a) => ({ ...a, reason: e.target.value }))} />
          <Button onClick={simpanKoreksi} disabled={!adjust.userId || !adjust.delta || adjust.reason.length < 5}>Simpan Koreksi</Button>
        </div>
      </Section>

      <Section title="Audit Log Saldo Affiliate" icon={<ShieldAlert className="h-4 w-4" />}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 pr-3">Waktu</th><th className="py-2 pr-3">Affiliate</th><th className="py-2 pr-3">Aksi</th><th className="py-2 pr-3 text-right">Delta</th><th className="py-2 pr-3">Detail</th></tr></thead>
            <tbody>
              {(overview?.audit || []).map((l: any) => (
                <tr key={l.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3 text-muted-foreground">{formatDate(l.createdAt)}</td>
                  <td className="py-1.5 pr-3">{l.affiliateName} <span className="text-muted-foreground">#{l.affiliateUserId}</span></td>
                  <td className="py-1.5 pr-3">{l.action} <span className="text-muted-foreground">({l.actor})</span></td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{l.amountDelta >= 0 ? '+' : ''}{formatRp(l.amountDelta)}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">{l.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </PageContent>
  )
}
