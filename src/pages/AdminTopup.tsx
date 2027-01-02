import { useState, useEffect, useCallback, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Select, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { CheckCircle, XCircle, Clock, Wallet, Sparkles } from 'lucide-react'
import { fetchNexabotWallet, NEXABOT_PACKAGE_FALLBACKS, nexabotPackageName, type NexabotPackage } from '@/lib/nexabotWallet'
import { manualProviderLabel } from '@/lib/manualTopup'

interface Topup {
  id: number
  user_id: number
  amount: number
  /** Token ARKX SV labs yang dikreditkan (hanya provider seavi). */
  tokens?: number
  status: 'pending' | 'approved' | 'rejected'
  /** 'unlimited' = pembelian Paket Unlimited (approve → aktifkan masa berlaku, bukan tambah saldo). */
  kind?: 'balance' | 'unlimited'
  days?: number
  /** Varian paket ARKX Nxbot yang dibeli (mis. unlimited_monthly) / paket ARKX SV labs (mis. seavi_5). */
  package_slug?: string
  /** Hanya top-up manual: provider yang diajukan member. */
  provider?: string
  expires_at?: string | null
  proof_note: string
  admin_note: string
  created_at: string
  user_name: string
  email: string
  /** Kode unik + nominal bayar tepat (diisi server saat pengajuan). */
  unique_code?: number | null
  amount_total?: number | null
  paid_amount?: number | null
  paid_at?: string | null
  pay_ref?: string
}

interface PaymentVerifyQueue {
  table: string
  label: string
  pending: number
  awaiting_admin: number
  verified_24h: number
}
interface PaymentStatus {
  email: {
    ready: boolean
    enabled: boolean
    host: string
    user: string
    last_check_at: string
    last_error: string
    last_result: string
    processed_total: number
  }
  ready: boolean
  velianpay?: {
    ready: boolean
    provider?: string
    pending: number
    paid_24h: number
    last_created_at: string | null
    last_webhook_at?: string | null
    last_webhook_detail?: string | null
    last_signature_invalid_at?: string | null
    last_poll_at?: string | null
    last_poll_detail?: string | null
    last_poll_errors?: number
    last_poll_rate_limited?: boolean
    last_poll_backoff_until?: string | null
    oldest_pending?: {
      order_id: string
      ref_table: string
      ref_id: number
      payable_amount: number
      created_at: string
      age_seconds: number
    } | null
    paid_late?: number
  }
  queues: PaymentVerifyQueue[]
  unmatched_24h: number
}
interface PaymentLogEntry {
  id: number
  ref_table: string
  ref_id: number | null
  amount: number
  action: string
  email_from: string
  email_subject: string
  detail: string
  created_at: string
}

interface KieMigrationPreview {
  toMigrateCount: number
  toMigrateTotal: number
  alreadyMigratedCount: number
  zeroBalanceCount: number
  remainingRunninghubTotal: number
}
interface KieMigrationSummary {
  migratedCount: number
  totalMigrated: number
  skippedAlready: number
  skippedZero: number
  errors: Array<{ userId: number; error: string }>
  processedCount: number
  remainingCount: number
  hasMore: boolean
}
interface KieMigrationAuditRow {
  user_id: number
  runninghub_amount: number
  kie_amount: number
  rate: string
  status: string
  created_at: string
  email?: string | null
  user_name?: string | null
}

export default function AdminTopupPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [topups, setTopups] = useState<Topup[]>([])
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState<number | null>(null)
  // Wallet mana yang sedang dibuka: CreatePulse (Rp), ARKX Nxbot (Rp), ARKX SV labs (token),
  // atau manual untuk provider tanpa dompet (Roboneo/Framia, dll.).
  const [provider, setProvider] = useState<'createpulse' | 'nexabot' | 'seavi' | 'posbot' | 'runninghub' | 'clipper' | 'kie' | 'dirghi' | 'universeai' | 'sml' | 'muller' | 'manual'>('createpulse')

  // Inject saldo langsung (promo) — hanya dompet member yang punya saldo.
  const [users, setUsers] = useState<{ id: number; email: string; name: string | null }[]>([])
  const [injUserFilter, setInjUserFilter] = useState('')
  const [injUserId, setInjUserId] = useState('')
  const [injProvider, setInjProvider] = useState<'createpulse' | 'nexabot' | 'seavi' | 'posbot' | 'runninghub' | 'clipper' | 'kie' | 'dirghi' | 'universeai' | 'sml' | 'muller'>('createpulse')
  const [injAmount, setInjAmount] = useState('')
  const [injNote, setInjNote] = useState('')
  const [injBalance, setInjBalance] = useState<number | null>(null)
  const [injBusy, setInjBusy] = useState(false)
  // Jenis inject: saldo (semua provider) atau Paket Unlimited (khusus ARKX Nxbot).
  const [injKind, setInjKind] = useState<'saldo' | 'unlimited'>('saldo')
  const [injPackages, setInjPackages] = useState<NexabotPackage[]>(NEXABOT_PACKAGE_FALLBACKS)
  const [injPackageSlug, setInjPackageSlug] = useState('unlimited_monthly')

  // Panel verifikasi otomatis pembayaran QRIS manual (kode unik + email).
  const [payStatus, setPayStatus] = useState<PaymentStatus | null>(null)
  const [payLog, setPayLog] = useState<PaymentLogEntry[]>([])
  const [payChecking, setPayChecking] = useState(false)

  const API = '/api/admin/topup'
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token])

  const fetchTopups = useCallback(async () => {
    setLoading(true)
    try {
      const url = provider === 'manual' ? '/api/provider-topup/admin/pending' : `${API}/pending?provider=${provider}`
      const res = await fetch(url, { headers })
      const data = await res.json()
      // Endpoint manual memakai nama `requests` dan kolom `note`.
      setTopups((data.topups || data.requests || []).map((t: Topup & { note?: string }) =>
        t.note !== undefined ? { ...t, proof_note: t.note ?? '' } : t,
      ))
    } catch (e) { console.error('[AdminTopup] Failed to fetch pending topups:', e) }
    setLoading(false)
  }, [headers, provider])

  useEffect(() => { fetchTopups() }, [fetchTopups])

  const fetchPayStatus = useCallback(async () => {
    try {
      const [statusRes, logRes] = await Promise.all([
        fetch('/api/payments/status', { headers }),
        fetch('/api/payments/log?limit=12', { headers }),
      ])
      if (statusRes.ok) setPayStatus(await statusRes.json())
      if (logRes.ok) setPayLog(((await logRes.json()).log as PaymentLogEntry[]) || [])
    } catch (e) { console.error('[AdminTopup] Gagal memuat status verifikasi:', e) }
  }, [headers])

  useEffect(() => { fetchPayStatus() }, [fetchPayStatus])

  // Migrasi semua saldo RunningHub → Kie AI (hanya tab Kie). Pratinjau dihitung
  // server (GET /api/kie-wallet/migrate-preview) supaya admin melihat angka
  // sebelum menekan tombol; migrasi jalan per batch 100 member sampai habis.
  const [kiePreview, setKiePreview] = useState<KieMigrationPreview | null>(null)
  const [kiePreviewLoading, setKiePreviewLoading] = useState(false)
  const [kieMigrating, setKieMigrating] = useState(false)
  const [kieMigrateResult, setKieMigrateResult] = useState<KieMigrationSummary | null>(null)
  const [kieMigrations, setKieMigrations] = useState<KieMigrationAuditRow[]>([])

  const fetchKieMigrationPreview = useCallback(async () => {
    setKiePreviewLoading(true)
    try {
      const [prevRes, histRes] = await Promise.all([
        fetch('/api/kie-wallet/migrate-preview', { headers }),
        fetch('/api/kie-wallet/migrations?limit=5', { headers }),
      ])
      if (prevRes.ok) {
        const data = await prevRes.json()
        if (data.preview) setKiePreview(data.preview as KieMigrationPreview)
      }
      if (histRes.ok) {
        const data = await histRes.json()
        if (Array.isArray(data.migrations)) setKieMigrations(data.migrations as KieMigrationAuditRow[])
      }
    } catch (e) { console.error('[AdminTopup] Gagal memuat pratinjau migrasi Kie:', e) }
    setKiePreviewLoading(false)
  }, [headers])

  useEffect(() => {
    if (provider === 'kie') {
      setKieMigrateResult(null)
      fetchKieMigrationPreview()
    }
  }, [provider, fetchKieMigrationPreview])

  const handleMigrateAllKie = async () => {
    if (!token || kieMigrating || !kiePreview || kiePreview.toMigrateCount === 0) return
    // Konfirmasi ganda seperti Hapus Semua Token di pool — migrasi tidak
    // bisa dibatalkan (saldo RunningHub di-nol-kan).
    if (!window.confirm(
      `Migrasi SEMUA saldo RunningHub ke Kie AI?\n\n${kiePreview.toMigrateCount} member · total ${formatRp(kiePreview.toMigrateTotal)} (1:1 Rupiah).\nSaldo RunningHub member yang dimigrasi akan di-nol-kan.`,
    )) return
    if (!window.confirm(
      'Konfirmasi terakhir: migrasi tidak bisa dibatalkan dan saldo RunningHub yang sudah pindah tidak kembali. Lanjutkan?',
    )) return
    setKieMigrating(true)
    setKieMigrateResult(null)
    // Satu panggilan memproses maks 100 member — ulang sampai tidak ada sisa.
    const total: KieMigrationSummary = {
      migratedCount: 0, totalMigrated: 0, skippedAlready: 0, skippedZero: 0,
      errors: [], processedCount: 0, remainingCount: kiePreview.toMigrateCount, hasMore: true,
    }
    try {
      for (let batch = 0; batch < 100; batch++) {
        const res = await fetch('/api/kie-wallet/migrate-all', {
          method: 'POST',
          headers,
          body: JSON.stringify({ note: 'Migrasi semua saldo RunningHub (KOID) ke Kie AI 1:1 Rupiah' }),
        })
        const data = await res.json().catch(() => ({} as any))
        if (!res.ok) {
          addToast(data.error || 'Migrasi semua gagal', 'error')
          break
        }
        total.migratedCount += data.migratedCount ?? 0
        total.totalMigrated += data.totalMigrated ?? 0
        total.skippedAlready = data.skippedAlready ?? total.skippedAlready
        total.skippedZero = data.skippedZero ?? total.skippedZero
        total.processedCount += data.processedCount ?? 0
        total.errors.push(...(data.errors ?? []))
        total.remainingCount = data.remainingCount ?? 0
        total.hasMore = data.hasMore ?? false
        if (!total.hasMore) break
      }
      if (total.hasMore) {
        addToast('Migrasi dihentikan setelah 100 batch — masih ada sisa, tekan lagi untuk melanjutkan', 'warning')
      } else {
        addToast(`${total.migratedCount} member dimigrasi · total ${formatRp(total.totalMigrated)}`, 'success')
      }
      setKieMigrateResult(total)
      fetchKieMigrationPreview()
      fetchTopups()
    } catch {
      addToast('Network error', 'error')
    }
    setKieMigrating(false)
  }

  const handleCheckNow = async () => {
    setPayChecking(true)
    try {
      const res = await fetch('/api/payments/check-now', { method: 'POST', headers })
      const data = await res.json().catch(() => ({} as any))
      if (res.ok) {
        const parts: string[] = []
        if (data.velianpay) parts.push(`Gateway: ${data.velianpay.checked ?? 0} dicek, ${data.velianpay.paid ?? 0} lunas`)
        if (data.velianpay?.backoff_until) parts.push(`polling jeda (backoff) sampai ${formatWaktuPanel(data.velianpay.backoff_until)}`)
        else if (data.velianpay?.errors) parts.push(`${data.velianpay.errors} error gateway`)
        if (data.email) parts.push(`Email: ${data.email.checked ?? 0} email, ${data.email.matched ?? 0} cocok`)
        addToast(
          parts.join(' · ') || 'Cek selesai',
          data.email?.error ? 'error' : data.velianpay?.backoff_until || data.velianpay?.errors ? 'warning' : 'success',
        )
        fetchPayStatus()
        fetchTopups()
      } else {
        addToast(data.error || 'Gagal cek pembayaran', 'error')
      }
    } catch {
      addToast('Network error', 'error')
    }
    setPayChecking(false)
  }

  // Paste mutasi: admin salin/tempel riwayat transaksi dari app bank —
  // semua nominal terdeteksi dicocokkan ke pengajuan pending.
  const [mutasiText, setMutasiText] = useState('')
  const [mutasiBusy, setMutasiBusy] = useState(false)
  const [mutasiResult, setMutasiResult] = useState<{
    ok: boolean
    note?: string
    amounts?: number[]
    matched?: Array<{ amount: number; action: string; table?: string; id?: number; detail: string }>
  } | null>(null)

  const handleMatchText = async () => {
    if (mutasiText.trim().length < 8) {
      addToast('Paste dulu isi mutasinya', 'error')
      return
    }
    setMutasiBusy(true)
    try {
      const res = await fetch('/api/payments/match-text', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: mutasiText }),
      })
      const data = await res.json().catch(() => ({} as any))
      setMutasiResult(data)
      if (res.ok) {
        addToast(data.note || (data.matched?.length ? `${data.matched.length} pembayaran cocok` : 'Selesai'), data.matched?.length ? 'success' : 'info')
        if (data.matched?.length) {
          fetchTopups()
          fetchPayStatus()
        }
      } else {
        addToast(data.error || 'Gagal mencocokkan', 'error')
      }
    } catch {
      addToast('Network error', 'error')
    }
    setMutasiBusy(false)
  }

  const fetchAll = async () => {
    setLoading(true)
    try {
      const url = provider === 'manual' ? '/api/provider-topup/admin/all' : `${API}/all?provider=${provider}`
      const res = await fetch(url, { headers })
      const data = await res.json()
      setTopups((data.topups || data.requests || []).map((t: Topup & { note?: string }) =>
        t.note !== undefined ? { ...t, proof_note: t.note ?? '' } : t,
      ))
    } catch (e) { console.error('[AdminTopup] Failed to fetch all topups:', e) }
    setLoading(false)
  }

  const handleApprove = async (id: number) => {
    setActionLoading(id)
    if (provider === 'manual') {
      try {
        const res = await fetch(`/api/provider-topup/admin/${id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ status: 'approved', admin_note: 'Approved' }),
        })
        const data = await res.json()
        if (res.ok) {
          addToast('Topup manual disetujui', 'success')
          fetchTopups()
        } else {
          addToast(data.error || 'Gagal', 'error')
        }
      } catch { addToast('Network error', 'error') }
      setActionLoading(null)
      return
    }
    try {
      const res = await fetch(`${API}/approve`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ id, admin_note: 'Approved', provider }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(
          data.unlimited
            ? (data.message || 'Paket Unlimited diaktifkan')
            : provider === 'seavi'
              ? (data.message || `Topup approved — ${data.tokens ?? data.balance ?? 0} token`)
              : `Topup approved — saldo ${data.balance?.toLocaleString('id-ID')}`,
          'success',
        )
        fetchTopups()
      } else {
        addToast(data.error || 'Gagal', 'error')
      }
    } catch { addToast('Network error', 'error') }
    setActionLoading(null)
  }

  const handleReject = async (id: number) => {
    setActionLoading(id)
    if (provider === 'manual') {
      try {
        const res = await fetch(`/api/provider-topup/admin/${id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ status: 'rejected', admin_note: 'Rejected' }),
        })
        if (res.ok) {
          addToast('Topup manual ditolak', 'info')
          fetchTopups()
        } else {
          const data = await res.json()
          addToast(data.error || 'Gagal', 'error')
        }
      } catch { addToast('Network error', 'error') }
      setActionLoading(null)
      return
    }
    try {
      const res = await fetch(`${API}/reject`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ id, admin_note: 'Rejected', provider }),
      })
      if (res.ok) {
        addToast('Topup ditolak', 'info')
        fetchTopups()
      } else {
        const data = await res.json()
        addToast(data.error || 'Gagal', 'error')
      }
    } catch { addToast('Network error', 'error') }
    setActionLoading(null)
  }

  const formatRp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`
  // Waktu panel gateway: SQLite CURRENT_TIMESTAMP (UTC, tanpa zona) dan ISO
  // heartbeat poll — keduanya ditampilkan WIB.
  const formatWaktuPanel = (v?: string | null) => {
    if (!v) return 'belum ada'
    const iso = v.includes('T') ? v : `${v.replace(' ', 'T')}Z`
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? v : d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
  }
  const formatUmur = (detik: number) => {
    if (detik < 3600) return `${Math.max(0, Math.floor(detik / 60))} mnt`
    if (detik < 86400) return `${Math.floor(detik / 3600)} jam ${Math.floor((detik % 3600) / 60)} mnt`
    return `${Math.floor(detik / 86400)} hari ${Math.floor((detik % 86400) / 3600)} jam`
  }

  useEffect(() => {
    fetch('/api/admin/users', { headers })
      .then((r) => r.json())
      .then((d) => setUsers(Array.isArray(d.users) ? d.users : []))
      .catch((e) => console.error('[AdminTopup] Failed to load members:', e))
  }, [headers])

  // Katalog paket Unlimited efektif (harga/hari dari setelan server) untuk pilihan inject.
  useEffect(() => {
    if (!token) return
    fetchNexabotWallet(token).then((w) => {
      if (w.packages?.length) {
        setInjPackages(w.packages)
        setInjPackageSlug((prev) => (w.packages.some((pk) => pk.slug === prev) ? prev : w.packages[0].slug))
      }
    }).catch(() => { /* katalog fallback tetap dipakai */ })
  }, [token])

  // Pratinjau saldo target setiap member/provider berubah.
  useEffect(() => {
    if (!injUserId) { setInjBalance(null); return }
    fetch(`${API}/balance/${injUserId}?provider=${injProvider}`, { headers })
      .then((r) => r.json())
      .then((d) => setInjBalance(Number(d.balance) || 0))
      .catch(() => setInjBalance(null))
  }, [injUserId, injProvider, headers, API])

  const filteredUsers = useMemo(() => {
    const q = injUserFilter.toLowerCase().trim()
    const list = q ? users.filter((u) => `${u.email} ${u.name || ''}`.toLowerCase().includes(q)) : users
    return list.slice(0, 80)
  }, [users, injUserFilter])

  const handleInject = async () => {
    if (injKind === 'unlimited') {
      if (!injUserId) { addToast('Pilih member dulu', 'warning'); return }
      const plan = injPackages.find((pk) => pk.slug === injPackageSlug)
      if (!plan) { addToast('Pilih paket Unlimited dulu', 'warning'); return }
      const memberLabel = users.find((u) => String(u.id) === injUserId)
      if (!window.confirm(`Aktifkan Paket Unlimited ${plan.label} (${plan.days} hari) untuk ${memberLabel?.name || memberLabel?.email || 'member ini'}? Masa berlaku menumpuk di atas paket aktif sekelas.`)) return
      setInjBusy(true)
      try {
        const res = await fetch(`${API}/inject`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ user_id: Number(injUserId), provider: 'nexabot', kind: 'unlimited', package_slug: injPackageSlug, note: injNote }),
        })
        const data = await res.json()
        if (res.ok) {
          addToast(data.message || 'Paket Unlimited diaktifkan', 'success')
          setInjBalance(Number(data.balance) || 0)
          setInjNote('')
          fetchTopups()
        } else {
          addToast(data.error || 'Gagal inject paket Unlimited', 'error')
        }
      } catch { addToast('Network error', 'error') }
      setInjBusy(false)
      return
    }
    const amount = Math.round(Number(injAmount))
    if (!injUserId) { addToast('Pilih member dulu', 'warning'); return }
    if (!Number.isFinite(amount) || amount <= 0) { addToast('Nominal tidak valid', 'warning'); return }
    setInjBusy(true)
    try {
      const res = await fetch(`${API}/inject`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ user_id: Number(injUserId), provider: injProvider, amount, note: injNote }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Berhasil inject saldo', 'success')
        setInjBalance(Number(data.balance) || 0)
        setInjAmount('')
        setInjNote('')
        fetchTopups()
      } else {
        addToast(data.error || 'Gagal inject saldo', 'error')
      }
    } catch {
      addToast('Network error', 'error')
    }
    setInjBusy(false)
  }

  const injIsToken = injProvider === 'seavi'
  const injUnit = injIsToken ? 'token' : 'Rp'
  const injBalanceLabel = injBalance == null ? '—' : (injIsToken ? `${injBalance.toLocaleString('id-ID')} token` : formatRp(injBalance))

  /** Nominal utama tiap baris: token untuk ARKX SV labs, Rupiah untuk lainnya. */
  const formatCredit = (t: Topup) =>
    provider === 'seavi' ? `${Number(t.tokens) || 0} token (${formatRp(t.amount)})` : formatRp(t.amount)
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved': return <Badge variant="success"><CheckCircle className="h-3 w-3 mr-1" /> Approved</Badge>
      case 'rejected': return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Rejected</Badge>
      default: return <Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Pending</Badge>
    }
  }

  const pending = topups.filter((t) => t.status === 'pending')

  return (
    <PageContent>
      <PageHeader
        eyebrow="Admin"
        title="Approval Top Up"
        highlight={provider === 'manual' ? 'Manual' : provider === 'nexabot' ? 'ARKX Nxbot' : provider === 'seavi' ? 'ARKX SV labs' : provider === 'posbot' ? 'ARKX PSbot' : provider === 'runninghub' ? 'RunningHub' : provider === 'clipper' ? 'Clipper' : provider === 'kie' ? 'Kie AI' : provider === 'dirghi' ? 'ARKX Drghi' : provider === 'universeai' ? 'ARKX Studio' : provider === 'sml' ? 'ARKX SML' : provider === 'muller' ? 'ARKX Muller' : 'CreatePulse'}
        desc="Setujui atau tolak topup saldo member"
      />

      <Section title="Inject Promo (Saldo / Paket Unlimited)" sub="Kredit saldo atau aktifkan Paket Unlimited ARKX Nxbot untuk member langsung di luar alur top-up. Hanya CreatePulse / ARKX Nxbot / ARKX PSbot / RunningHub / Clipper / Kie AI / ARKX Drghi / ARKX Studio (Rp) & ARKX SV labs (token) yang punya dompet member.">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <Label className="mb-1 block">Cari member</Label>
            <input
              value={injUserFilter}
              onChange={(e) => setInjUserFilter(e.target.value)}
              placeholder="nama / email"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <Label className="mb-1 block">Member</Label>
            <Select
              value={injUserId}
              onChange={(e) => setInjUserId(e.target.value)}
              options={[
                { value: '', label: '— pilih member —' },
                ...filteredUsers.map((u) => ({ value: String(u.id), label: `${u.name || '(tanpa nama)'} — ${u.email}` })),
              ]}
            />
          </div>
          <div>
            <Label className="mb-1 block">Provider</Label>
            <Select
              value={injProvider}
              onChange={(e) => { const v = e.target.value as typeof injProvider; setInjProvider(v); if (v !== 'nexabot') setInjKind('saldo') }}
              options={[
                { value: 'createpulse', label: 'CreatePulse (Rp)' },
                { value: 'nexabot', label: 'ARKX Nxbot (Rp)' },
                { value: 'seavi', label: 'ARKX SV labs (token)' },
                { value: 'posbot', label: 'ARKX PSbot (Rp)' },
                { value: 'runninghub', label: 'RunningHub (Rp)' },
                { value: 'clipper', label: 'Clipper (Rp)' },
                { value: 'kie', label: 'Kie AI (Rp)' },
                { value: 'dirghi', label: 'ARKX Drghi (Rp)' },
                { value: 'universeai', label: 'ARKX Studio (Rp)' },
                { value: 'sml', label: 'ARKX SML (Rp)' },
                { value: 'muller', label: 'ARKX Muller (Rp)' },
              ]}
            />
          </div>
          {injProvider === 'nexabot' && (
            <div>
              <Label className="mb-1 block">Jenis inject</Label>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis inject">
                {([['saldo', 'Saldo (Rp)'], ['unlimited', 'Paket Unlimited']] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={injKind === v}
                    onClick={() => setInjKind(v)}
                    disabled={injBusy}
                    className={`min-h-[40px] rounded-full border px-3.5 text-xs font-bold transition disabled:opacity-50 ${injKind === v ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-card hover:border-orange-500/60'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {injKind === 'unlimited' && injProvider === 'nexabot' ? (
            <div>
              <Label className="mb-1 block">Paket Unlimited</Label>
              <Select
                value={injPackageSlug}
                onChange={(e) => setInjPackageSlug(e.target.value)}
                options={injPackages.map((pk) => ({ value: pk.slug, label: `${pk.label} — ${pk.days} hari · ${formatRp(pk.price)}` }))}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">Masa berlaku menumpuk di atas paket sekelas yang masih aktif.</p>
            </div>
          ) : (
          <div>
            <Label className="mb-1 block">Jumlah ({injUnit})</Label>
            <input
              type="number"
              min={1}
              value={injAmount}
              onChange={(e) => setInjAmount(e.target.value)}
              placeholder={injIsToken ? 'mis. 50' : 'mis. 100000'}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          )}
          <div className="md:col-span-2">
            <Label className="mb-1 block">Catatan (opsional)</Label>
            <input
              value={injNote}
              onChange={(e) => setInjNote(e.target.value)}
              placeholder="mis. promo bulan ini / ganti rugi / hadiah event"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
          <div className="text-sm text-muted-foreground">
            {injUserId ? (
              <>Saldo {injIsToken ? 'ARKX SV labs' : injProvider === 'nexabot' ? 'ARKX Nxbot' : injProvider === 'posbot' ? 'ARKX PSbot' : injProvider === 'runninghub' ? 'RunningHub' : injProvider === 'clipper' ? 'Clipper' : injProvider === 'kie' ? 'Kie AI' : injProvider === 'dirghi' ? 'ARKX Drghi' : injProvider === 'universeai' ? 'ARKX Studio' : injProvider === 'sml' ? 'ARKX SML' : injProvider === 'muller' ? 'ARKX Muller' : 'CreatePulse'} saat ini: <b className="text-foreground">{injBalanceLabel}</b></>
            ) : (
              'Pilih member untuk melihat saldo saat ini.'
            )}
          </div>
          <Button onClick={handleInject} disabled={injBusy || !injUserId || (injKind === 'unlimited' ? !injPackageSlug : !injAmount)}>
            <Sparkles className="h-4 w-4 mr-1" />
            {injBusy ? 'Memproses…' : injKind === 'unlimited' ? 'Inject Paket Unlimited' : 'Kredit Saldo'}
          </Button>
        </div>
      </Section>

      <Section
        title="🤖 Verifikasi Otomatis QRIS"
        sub={`Pembayaran QRIS disetujui otomatis lewat ${payStatus?.velianpay?.provider || 'QRISGate'}; email notifikasi bank/e-wallet jadi jalur cadangan`}
        right={
          <Button size="sm" onClick={handleCheckNow} disabled={payChecking || !(payStatus?.ready || payStatus?.velianpay?.ready)}>
            {payChecking ? 'Mengecek…' : 'Cek Pembayaran Sekarang'}
          </Button>
        }
      >
        {payStatus ? (
          <div className="space-y-3">
            <div className="text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
              {payStatus.velianpay?.ready ? (
                <>
                  <span className="text-emerald-400 font-semibold">✅ {payStatus.velianpay.provider || 'QRISGate'} aktif</span>
                  <span className="text-muted-foreground">
                    {payStatus.velianpay.paid_24h} lunas otomatis 24j · {payStatus.velianpay.pending} menunggu bayar
                  </span>
                </>
              ) : (
                <span className="text-amber-400">
                  ⚠️ Gateway pembayaran utama nonaktif — set <code>QRISGATE_API_KEY</code> (utama) atau <code>PAYGATEME_API_KEY</code> di .env server lalu restart. Tanpa itu checkout QRIS otomatis tidak dibuat (fallback QRIS manual/pencocok nominal). VelianPay sudah mati, jangan dipakai lagi.
                </span>
              )}
            </div>
            <div className="text-[11px] space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-muted-foreground">
                  Webhook terakhir: <b className="text-foreground">{formatWaktuPanel(payStatus.velianpay?.last_webhook_at)}</b>
                  {payStatus.velianpay?.last_webhook_detail ? ` · ${payStatus.velianpay.last_webhook_detail}` : ''}
                </span>
                {payStatus.velianpay?.last_signature_invalid_at && (
                  <span className="text-amber-400">
                    Signature invalid terakhir: {formatWaktuPanel(payStatus.velianpay.last_signature_invalid_at)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-muted-foreground">
                  Poll terakhir: <b className="text-foreground">{formatWaktuPanel(payStatus.velianpay?.last_poll_at)}</b>
                  {payStatus.velianpay?.last_poll_detail ? ` · ${payStatus.velianpay.last_poll_detail}` : ''}
                </span>
                <span className="text-muted-foreground">
                  Pending tertua:{' '}
                  {payStatus.velianpay?.oldest_pending ? (
                    <b className="text-foreground">
                      {payStatus.velianpay.oldest_pending.ref_table} #{payStatus.velianpay.oldest_pending.ref_id} · {formatRp(payStatus.velianpay.oldest_pending.payable_amount)} · umur {formatUmur(payStatus.velianpay.oldest_pending.age_seconds)} (sejak {formatWaktuPanel(payStatus.velianpay.oldest_pending.created_at)})
                    </b>
                  ) : 'tidak ada'}
                </span>
                {(payStatus.velianpay?.paid_late ?? 0) > 0 && (
                  <span className="text-red-400 font-semibold">
                    ⚠️ {payStatus.velianpay?.paid_late} paid_late menunggu rekonsiliasi manual
                  </span>
                )}
              </div>
              {(() => {
                const backoffUntil = payStatus.velianpay?.last_poll_backoff_until
                const backoffAktif = !!backoffUntil && Date.parse(backoffUntil) > Date.now()
                const errors = payStatus.velianpay?.last_poll_errors ?? 0
                if (!backoffAktif && !payStatus.velianpay?.last_poll_rate_limited && errors === 0) return null
                return (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-amber-400">
                      ⚠️ Polling gateway
                      {backoffAktif ? <> jeda (backoff) sampai <b>{formatWaktuPanel(backoffUntil)}</b></> : ''}
                      {payStatus.velianpay?.last_poll_rate_limited ? ' · rate-limited (429)' : ''}
                      {errors > 0 ? ` · ${errors} error pada poll terakhir` : ''}
                      {' '}— deteksi lunas lewat polling tertunda, webhook tetap jalan.
                    </span>
                  </div>
                )
              })()}
            </div>
            <div className="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1">
              {payStatus.ready ? (
                <>
                  <span className="text-emerald-400 font-semibold">✅ Email cadangan terhubung</span>
                  <span className="text-muted-foreground">{payStatus.email.user} · {payStatus.email.host}</span>
                  <span className="text-muted-foreground">{payStatus.email.last_result || 'belum ada cek'}</span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  Email cadangan (opsional): belum diaktifkan. Isi <code>PAYMENT_IMAP_*</code> di .env kalau ingin pencocokan dari email bank/e-wallet juga.
                </span>
              )}
            </div>
            {payStatus.email.last_error && (
              <div className="text-[11px] text-red-400">Error terakhir: {payStatus.email.last_error}</div>
            )}
            <div className="flex flex-wrap gap-2">
              {payStatus.queues.map((q) => (
                <div key={q.table} className="rounded-lg border border-border bg-background/40 px-2.5 py-1.5 text-[11px]">
                  <div className="font-semibold">{q.label}</div>
                  <div className="text-muted-foreground">
                    {q.pending} pending · {q.awaiting_admin} lunas perlu approve · {q.verified_24h} auto 24j
                  </div>
                </div>
              ))}
              {payStatus.unmatched_24h > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-400">
                  ⚠️ {payStatus.unmatched_24h} notifikasi 24j terakhir tanpa pasangan (no_match)
                </div>
              )}
            </div>
            {payLog.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-muted-foreground mb-1">Aktivitas terakhir</div>
                <ul className="space-y-1">
                  {payLog.slice(0, 6).map((l) => (
                    <li key={l.id} className="text-[11px] text-muted-foreground flex flex-wrap gap-x-2">
                      <span className={l.action === 'auto_approved' ? 'text-emerald-400' : l.action === 'no_match' ? 'text-amber-400' : 'text-foreground/80'}>
                        {l.action}
                      </span>
                      <span>Rp {l.amount.toLocaleString('id-ID')}</span>
                      {l.ref_table && <span>→ {l.ref_table}{l.ref_id ? ` #${l.ref_id}` : ''}</span>}
                      <span>· {new Date(l.created_at.replace(' ', 'T') + 'Z').toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">Memuat status…</div>
        )}
      </Section>

      <Section
        title="📋 Paste Mutasi Manual"
        sub="Salin seluruh teks riwayat mutasi dari app bank/e-wallet — semua nominal terdeteksi dicocokkan ke pengajuan pending"
      >
        <textarea
          value={mutasiText}
          onChange={(e) => setMutasiText(e.target.value)}
          rows={5}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs font-mono"
          placeholder={'Tempel mutasi di sini…\nContoh:\n14/11 10:42 Transfer masuk Rp 50.137 dari A. MADHI\n14/11 09:15 QRIS debit Rp 12.000\n…'}
        />
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <Button size="sm" onClick={handleMatchText} disabled={mutasiBusy || mutasiText.trim().length < 8}>
            {mutasiBusy ? 'Mencocokkan…' : '⚡ Cocokkan ke Pengajuan Pending'}
          </Button>
          <span className="text-[11px] text-muted-foreground">
            Hanya nominal yang sama persis dengan kode unik pengajuan yang cocok. Teks tidak disimpan.
          </span>
        </div>
        {mutasiResult && (
          <div className="mt-3 rounded-xl border border-border bg-background/40 p-3 text-[11px]">
            <div className={mutasiResult.matched?.length ? 'text-emerald-400 font-semibold' : 'text-muted-foreground'}>
              {mutasiResult.note || 'Selesai'}
            </div>
            {mutasiResult.matched && mutasiResult.matched.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {mutasiResult.matched.map((m, i) => (
                  <li key={i} className="text-emerald-400">
                    ✓ Rp {m.amount.toLocaleString('id-ID')} → {m.table} #{m.id} ({m.action})
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Section>

      <div className="flex gap-2 mb-4">
        <Button
          size="sm"
          variant={provider === 'createpulse' ? 'default' : 'outline'}
          onClick={() => setProvider('createpulse')}
        >
          CreatePulse
        </Button>
        <Button
          size="sm"
          variant={provider === 'nexabot' ? 'default' : 'outline'}
          onClick={() => setProvider('nexabot')}
        >
          ARKX Nxbot
        </Button>
        <Button
          size="sm"
          variant={provider === 'seavi' ? 'default' : 'outline'}
          onClick={() => setProvider('seavi')}
        >
          ARKX SV labs
        </Button>
        <Button
          size="sm"
          variant={provider === 'posbot' ? 'default' : 'outline'}
          onClick={() => setProvider('posbot')}
        >
          ARKX PSbot
        </Button>
        <Button
          size="sm"
          variant={provider === 'runninghub' ? 'default' : 'outline'}
          onClick={() => setProvider('runninghub')}
        >
          RunningHub
        </Button>
        <Button
          size="sm"
          variant={provider === 'clipper' ? 'default' : 'outline'}
          onClick={() => setProvider('clipper')}
        >
          Clipper
        </Button>
        <Button
          size="sm"
          variant={provider === 'kie' ? 'default' : 'outline'}
          onClick={() => setProvider('kie')}
        >
          Kie AI
        </Button>
        <Button
          size="sm"
          variant={provider === 'dirghi' ? 'default' : 'outline'}
          onClick={() => setProvider('dirghi')}
        >
          ARKX Drghi
        </Button>
        <Button           variant={provider === 'sml' ? 'default' : 'outline'}
          onClick={() => setProvider('sml')}
        >
          ARKX SML
        </Button>
        <Button           variant={provider === 'muller' ? 'default' : 'outline'}
          onClick={() => setProvider('muller')}
        >
          ARKX Muller
        </Button>
        <Button
          size="sm"
          variant={provider === 'universeai' ? 'default' : 'outline'}
          onClick={() => setProvider('universeai')}
        >
          ARKX Studio
        </Button>
        <Button
          size="sm"
          variant={provider === 'manual' ? 'default' : 'outline'}
          onClick={() => setProvider('manual')}
        >
          Manual
        </Button>
      </div>

      {provider === 'kie' && (
        <Section
          title="Migrasi Saldo RunningHub → Kie AI"
          sub="Pindahkan semua saldo RunningHub member (1:1 Rupiah) ke saldo Kie AI. Saldo RunningHub yang dimigrasi di-nol-kan. Satu member hanya dimigrasi sekali — pemanggilan ulang tidak mendobel."
        >
          {kiePreviewLoading && !kiePreview ? (
            <div className="text-sm text-muted-foreground">Memuat pratinjau migrasi...</div>
          ) : kiePreview ? (
            <div className="space-y-3">
              <div className="text-sm space-y-1">
                <div>
                  Akan dimigrasi: <b className="text-foreground">{kiePreview.toMigrateCount} member</b>
                  {' · '}total <b className="text-foreground">{formatRp(kiePreview.toMigrateTotal)}</b>
                </div>
                <div className="text-muted-foreground">
                  Sudah dimigrasi: {kiePreview.alreadyMigratedCount} member
                  {' · '}Saldo 0 (dilewati): {kiePreview.zeroBalanceCount} member
                  {' · '}Saldo RunningHub tersisa: {formatRp(kiePreview.remainingRunninghubTotal)}
                </div>
              </div>
              <Button
                size="sm"
                onClick={handleMigrateAllKie}
                disabled={kiePreview.toMigrateCount === 0 || kieMigrating || kiePreviewLoading}
                className="bg-emerald-600 hover:bg-emerald-700"
              >
                {kieMigrating ? 'Memigrasi...' : 'Migrasi Semua Saldo RunningHub → Kie AI'}
              </Button>
              {kiePreview.toMigrateCount === 0 && (
                <div className="text-[11px] text-muted-foreground">
                  Tidak ada saldo RunningHub yang perlu dimigrasi.
                </div>
              )}
              {kieMigrateResult && (
                <div className="rounded-xl border border-border bg-background/40 p-3 text-[11px] space-y-1">
                  <div className="text-emerald-400 font-semibold">
                    ✓ {kieMigrateResult.migratedCount} member dimigrasi · total {formatRp(kieMigrateResult.totalMigrated)}
                  </div>
                  <div className="text-muted-foreground">
                    Dilewati: {kieMigrateResult.skippedAlready} sudah dimigrasi · {kieMigrateResult.skippedZero} saldo 0
                    {' · '}Sisa menunggu: {kieMigrateResult.remainingCount} member
                  </div>
                  {kieMigrateResult.errors.length > 0 && (
                    <ul className="text-red-400 space-y-0.5">
                      {kieMigrateResult.errors.map((e, i) => (
                        <li key={i}>Member #{e.userId}: {e.error}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {kieMigrations.length > 0 && (
                <div className="text-[11px] text-muted-foreground space-y-1">
                  <div className="font-semibold text-foreground">Migrasi terakhir:</div>
                  {kieMigrations.map((m, i) => (
                    <div key={i}>
                      {m.user_name || m.email || `Member #${m.user_id}`} · {formatRp(m.runninghub_amount)} → Kie AI
                      {' · '}{new Date(m.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">Pratinjau migrasi tidak tersedia.</div>
          )}
        </Section>
      )}

      <div className="flex gap-3 mb-5">
        <Button size="sm" variant="outline" onClick={fetchTopups}>
          Pending ({pending.length})
        </Button>
        <Button size="sm" variant="outline" onClick={fetchAll}>
          Semua Riwayat
        </Button>
      </div>

      {loading ? (
        <div className="text-center py-8 text-muted-foreground">Loading...</div>
      ) : topups.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground">Tidak ada topup</div>
      ) : (
        <Section title={`Pending Approval (${pending.length})`} sub="Topup yang perlu diverifikasi">
          <div className="space-y-3">
            {topups.map((t) => (
              <div key={t.id} className="p-4 rounded-xl border border-border bg-card/30">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      {t.kind === 'unlimited'
                        ? <Sparkles className="h-4 w-4 text-primary" />
                        : <Wallet className="h-4 w-4 text-primary" />}
                      <span className="font-bold text-lg">{formatCredit(t)}</span>
                      {t.kind === 'unlimited' && (
                        <Badge variant="default">Paket {nexabotPackageName(t.package_slug, t.days || 7)}</Badge>
                      )}
                      {provider === 'seavi' && Number(t.tokens) > 0 && (
                        <Badge variant="default">Paket {t.tokens} Token</Badge>
                      )}
                      {provider === 'manual' && t.provider && (
                        <Badge variant="outline">{manualProviderLabel(t.provider)}</Badge>
                      )}
                    </div>
                    <div className="text-sm">{t.user_name} ({t.email})</div>
                    <div className="text-[11px] text-muted-foreground">
                      {new Date(t.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                    </div>
                    {t.amount_total && t.amount_total !== t.amount && (
                      <div className="text-[11px] text-amber-400 mt-1">
                        💰 Nominal bayar: <b>{formatRp(t.amount_total)}</b>
                        {t.unique_code ? ` (kode unik ${t.unique_code})` : ''}
                        {t.paid_at && <span className="text-emerald-400"> · lunas {new Date(t.paid_at.replace(' ', 'T') + 'Z').toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</span>}
                      </div>
                    )}
                    {t.proof_note && (
                      <div className="text-[11px] text-muted-foreground mt-1 italic">
                        Catatan: {t.proof_note}
                      </div>
                    )}
                  </div>
                  {getStatusBadge(t.status)}
                </div>
                {t.status === 'pending' && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => handleApprove(t.id)}
                      disabled={actionLoading === t.id}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700"
                    >
                      <CheckCircle className="h-4 w-4 mr-1" />
                      {actionLoading === t.id ? '...' : 'Approve'}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleReject(t.id)}
                      disabled={actionLoading === t.id}
                      className="flex-1"
                    >
                      <XCircle className="h-4 w-4 mr-1" />
                      {actionLoading === t.id ? '...' : 'Reject'}
                    </Button>
                  </div>
                )}
                {t.admin_note && t.status !== 'pending' && (
                  <div className="text-[11px] text-muted-foreground mt-2">Admin: {t.admin_note}</div>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}
    </PageContent>
  )
}
