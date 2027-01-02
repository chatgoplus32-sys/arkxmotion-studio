import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  adminApproveLicense,
  adminApproveLifetime,
  adminRejectLicense,
  adminUpdateLicenseSettings,
  fetchAdminLicensePayments,
  fetchLifetimeCandidates,
  formatRp,
  type AdminLicensePayment,
  type LifetimeCandidate,
} from '@/lib/license'
import { CheckCircle2, Clock, Loader2, RefreshCw, Save, Search, XCircle } from 'lucide-react'

function formatDateTime(value: string | null): string {
  if (!value) return '—'
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
}

function statusBadge(status: AdminLicensePayment['status']) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-emerald-500/10 text-emerald-500">
        <CheckCircle2 className="h-3 w-3" /> Aktif
      </span>
    )
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-red-500/10 text-red-500">
        <XCircle className="h-3 w-3" /> Ditolak
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-yellow-500/10 text-yellow-500">
      <Clock className="h-3 w-3" /> Pending
    </span>
  )
}

export default function AdminLicensePage() {
  const token = useAuthStore((state) => state.token)
  const addToast = useToastStore((state) => state.addToast)
  const [payments, setPayments] = useState<AdminLicensePayment[]>([])
  const [fee, setFee] = useState(75000)
  const [feeInput, setFeeInput] = useState('')
  const [guardEnabled, setGuardEnabled] = useState(true)
  const [bonusAmount, setBonusAmount] = useState(3000)
  const [bonusAmountInput, setBonusAmountInput] = useState('3000')
  const [bonusEnabled, setBonusEnabled] = useState(true)
  const [bonusSaving, setBonusSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [actionId, setActionId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [pgmEnabled, setPgmEnabled] = useState(false)
  const [pgmStatic, setPgmStatic] = useState('')
  const [pgmStaticConfigured, setPgmStaticConfigured] = useState(false)
  const [pgmMode, setPgmMode] = useState<string | null>(null)
  const [pgmSaving, setPgmSaving] = useState(false)
  const [lifetimeFee, setLifetimeFee] = useState(250000)
  const [lifetimeFeeInput, setLifetimeFeeInput] = useState('250000')
  const [ltQuery, setLtQuery] = useState('')
  const [ltCandidates, setLtCandidates] = useState<LifetimeCandidate[]>([])
  const [ltSearched, setLtSearched] = useState(false)
  const [ltSearching, setLtSearching] = useState(false)
  const [ltActionId, setLtActionId] = useState<number | null>(null)

  const load = useCallback(async () => {
    if (!token) { setLoading(false); return }
    try {
      const data = await fetchAdminLicensePayments(token)
      setPayments(data.payments)
      setFee(data.fee)
      setFeeInput(String(data.fee))
      if (data.lifetimeFee) {
        setLifetimeFee(data.lifetimeFee)
        setLifetimeFeeInput(String(data.lifetimeFee))
      }
      setGuardEnabled(data.guardEnabled)
      if (data.newMemberBonus) {
        setBonusAmount(data.newMemberBonus.amount)
        setBonusAmountInput(String(data.newMemberBonus.amount))
        setBonusEnabled(data.newMemberBonus.enabled)
      }
      setPgmEnabled(!!data.paygatemeEnabledSetting)
      setPgmStaticConfigured(!!data.paygatemeStaticConfigured)
      setPgmMode(data.paygateme?.mode || null)
    } catch (e: any) {
      addToast(e?.message || 'Gagal memuat pembayaran lisensi', 'error')
    } finally {
      setLoading(false)
    }
  }, [token, addToast])

  useEffect(() => { load() }, [load])

  const handleApprove = async (p: AdminLicensePayment) => {
    if (!token) return
    setActionId(p.id)
    try {
      await adminApproveLicense(token, p.id)
      addToast(`Lisensi ${p.name} diaktifkan manual`, 'success')
      await load()
    } catch (e: any) {
      addToast(e?.message || 'Gagal menyetujui', 'error')
    } finally {
      setActionId(null)
    }
  }

  const handleReject = async (p: AdminLicensePayment) => {
    if (!token) return
    setActionId(p.id)
    try {
      await adminRejectLicense(token, p.id, '')
      addToast(`Pembayaran lisensi ${p.name} ditolak`, 'success')
      await load()
    } catch (e: any) {
      addToast(e?.message || 'Gagal menolak', 'error')
    } finally {
      setActionId(null)
    }
  }

  const handleSaveSettings = async () => {
    if (!token) return
    const nextFee = Number(feeInput)
    if (!Number.isFinite(nextFee) || nextFee <= 0) {
      addToast('Harga lisensi tidak valid', 'error')
      return
    }
    setSaving(true)
    try {
      const saved = await adminUpdateLicenseSettings(token, { fee: nextFee, guardEnabled })
      setFee(saved.fee)
      setGuardEnabled(saved.guardEnabled)
      addToast('Pengaturan lisensi disimpan', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Gagal menyimpan pengaturan', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveLifetimeFee = async () => {
    if (!token) return
    const nextFee = Number(lifetimeFeeInput)
    if (!Number.isFinite(nextFee) || nextFee <= 0) {
      addToast('Harga lifetime tidak valid', 'error')
      return
    }
    try {
      const saved = await adminUpdateLicenseSettings(token, { lifetimeFee: nextFee })
      if (saved.lifetimeFee) setLifetimeFee(saved.lifetimeFee)
      addToast('Harga upgrade lifetime disimpan', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Gagal menyimpan harga lifetime', 'error')
    }
  }

  const handleSaveBonus = async () => {
    if (!token) return
    const nextAmount = Number(bonusAmountInput)
    if (!Number.isFinite(nextAmount) || nextAmount < 0 || nextAmount > 1000000) {
      addToast('Nominal bonus member baru tidak valid', 'error')
      return
    }
    setBonusSaving(true)
    try {
      const saved = await adminUpdateLicenseSettings(token, { newMemberBonusAmount: nextAmount, newMemberBonusEnabled: bonusEnabled })
      if (saved.newMemberBonus) {
        setBonusAmount(saved.newMemberBonus.amount)
        setBonusAmountInput(String(saved.newMemberBonus.amount))
        setBonusEnabled(saved.newMemberBonus.enabled)
      }
      addToast('Pengaturan bonus member baru disimpan', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Gagal menyimpan bonus member baru', 'error')
    } finally {
      setBonusSaving(false)
    }
  }

  const handleSearchLifetime = useCallback(async () => {
    if (!token) return
    setLtSearching(true)
    try {
      const data = await fetchLifetimeCandidates(token, ltQuery)
      setLifetimeFee(data.fee)
      setLifetimeFeeInput(String(data.fee))
      setLtCandidates(data.candidates)
      setLtSearched(true)
    } catch (e: any) {
      addToast(e?.message || 'Gagal mencari kandidat lifetime', 'error')
    } finally {
      setLtSearching(false)
    }
  }, [token, ltQuery, addToast])

  const handleApproveLifetime = async (c: LifetimeCandidate) => {
    if (!token) return
    const ok = window.confirm(
      `Aktifkan LIFETIME permanen untuk ${c.name} (${c.email})?\n\nPastikan pembayaran manual ${formatRp(lifetimeFee)} sudah diterima admin. Statusnya berubah dari lisensi bulanan menjadi lifetime selamanya dan tidak bisa dibatalkan dari sini.`,
    )
    if (!ok) return
    setLtActionId(c.userId)
    try {
      const r = await adminApproveLifetime(token, c.userId, lifetimeFee)
      addToast(r.message, 'success')
      await handleSearchLifetime()
    } catch (e: any) {
      addToast(e?.message || 'Gagal approve lifetime', 'error')
    } finally {
      setLtActionId(null)
    }
  }

  const handleSavePaygateme = async () => {
    if (!token) return
    setPgmSaving(true)
    try {
      const patch: { paygatemeEnabled: boolean; paygatemeStaticQris?: string } = { paygatemeEnabled: pgmEnabled }
      // Kosong = tidak mengubah QRIS statis yang tersimpan.
      if (pgmStatic.trim()) patch.paygatemeStaticQris = pgmStatic.trim()
      const saved = await adminUpdateLicenseSettings(token, patch)
      setPgmMode(saved.paygateme?.mode || null)
      if (patch.paygatemeStaticQris) {
        setPgmStaticConfigured(true)
        setPgmStatic('')
      }
      addToast('Pengaturan QRISGate disimpan', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Gagal menyimpan QRISGate', 'error')
    } finally {
      setPgmSaving(false)
    }
  }

  if (loading) {
    return (
      <PageContent width="narrow">
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      </PageContent>
    )
  }

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="ADMIN · LICENSE SYSTEM"
        title="Lisensi"
        highlight="Bulanan"
        desc="Khusus member baru (Rp75.000/30 hari). Pembayaran lunas teraktivasi otomatis via gateway; tombol di sini untuk rekonsiliasi manual. Member existing tidak muncul di sini dan tidak pernah ditagih."
        actions={
          <Button variant="outline" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Muat Ulang
          </Button>
        }
      />

      <div className="space-y-6">
        <Section title="⚙️ Pengaturan lisensi" sub="Saklar guard adalah jalur rollback instan tanpa deploy">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="license-fee" className="block text-xs text-muted-foreground mb-1">Harga lisensi (Rp) — saat ini {formatRp(fee)}</label>
              <input
                id="license-fee"
                type="number"
                min={1}
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
              />
            </div>
            <label className="flex items-center gap-2 text-sm pb-2">
              <input type="checkbox" checked={guardEnabled} onChange={(e) => setGuardEnabled(e.target.checked)} className="h-4 w-4" />
              License Guard aktif (member baru)
            </label>
            <Button onClick={handleSaveSettings} loading={saving}>
              <Save className="h-4 w-4" /> Simpan
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-3">
            Mematikan guard membuat semua member baru bisa generate lagi (lisensi tercatat tapi tidak memblokir) — jalur rollback darurat tanpa menyentuh gateway/provider existing.
          </p>
        </Section>

        <Section title="🎁 Bonus Member Baru" sub="Saldo ARKX Nxbot sekali seumur akun saat lisensi pertama member baru aktif. Member lama dan perpanjangan tidak dapat bonus ini.">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="new-member-bonus" className="block text-xs text-muted-foreground mb-1">Nominal bonus (Rp) — saat ini {formatRp(bonusAmount)}</label>
              <input
                id="new-member-bonus"
                type="number"
                min={0}
                value={bonusAmountInput}
                onChange={(e) => setBonusAmountInput(e.target.value)}
                className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
              />
            </div>
            <label className="flex items-center gap-2 text-sm pb-2">
              <input type="checkbox" checked={bonusEnabled} onChange={(e) => setBonusEnabled(e.target.checked)} className="h-4 w-4" />
              Bonus member baru aktif
            </label>
            <Button onClick={handleSaveBonus} loading={bonusSaving}>
              <Save className="h-4 w-4" /> Simpan Bonus
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-3">
            Default Rp3.000 = 10 video Product Showcase 15 detik pada tarif Rp300. Mematikan saklar menghentikan pemberian baru; bonus yang sudah masuk tidak ditarik. Landing affiliator mengikuti angka ini otomatis.
          </p>
        </Section>

        <Section title="♾️ Upgrade Lifetime Manual" sub="Khusus user pilihan admin — user bayar manual ke admin dulu (di luar sistem), baru approve di sini. Status berubah dari lisensi bulanan menjadi lifetime selamanya.">
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="lifetime-fee" className="block text-xs text-muted-foreground mb-1">Harga upgrade lifetime (Rp) — saat ini {formatRp(lifetimeFee)}</label>
                <input
                  id="lifetime-fee"
                  type="number"
                  min={1}
                  value={lifetimeFeeInput}
                  onChange={(e) => setLifetimeFeeInput(e.target.value)}
                  className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
                />
              </div>
              <Button variant="outline" onClick={handleSaveLifetimeFee}>
                <Save className="h-4 w-4" /> Simpan Harga
              </Button>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[220px]">
                <label htmlFor="lifetime-search" className="block text-xs text-muted-foreground mb-1">Cari member lisensi bulanan (email / nama / ID)</label>
                <input
                  id="lifetime-search"
                  type="text"
                  value={ltQuery}
                  onChange={(e) => setLtQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleSearchLifetime() }}
                  placeholder="Ketik email atau nama member…"
                  className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
                />
              </div>
              <Button variant="outline" onClick={handleSearchLifetime} loading={ltSearching}>
                <Search className="h-4 w-4" /> Cari
              </Button>
            </div>

            {ltSearched && ltCandidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">Tidak ada member lisensi bulanan yang cocok.</p>
            ) : (
              <div className="space-y-3">
                {ltCandidates.map((c) => (
                  <div key={c.userId} className="rounded-xl border border-border bg-secondary/30 p-3 flex flex-wrap items-center gap-3 justify-between">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{c.name} <span className="text-muted-foreground font-normal">({c.email})</span></div>
                      <div className="text-xs text-muted-foreground">
                        #{c.userId} · {c.status === 'ACTIVE' && c.periodEnd ? `lisensi aktif s.d. ${formatDateTime(c.periodEnd)}` : c.status === 'EXPIRED' ? 'lisensi sudah berakhir' : 'belum bayar lisensi'}
                      </div>
                    </div>
                    <Button size="sm" onClick={() => handleApproveLifetime(c)} loading={ltActionId === c.userId}>
                      Approve Lifetime {formatRp(lifetimeFee)}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Member existing dan admin tidak muncul di sini dan tidak perlu upgrade — mereka memang sudah bebas lisensi. Approve mencatat nominal + admin di riwayat upgrade.
            </p>
          </div>
        </Section>

        <Section title="📲 QRISGate (QRIS merchant owner)" sub="Channel lisensi terpisah — gateway top-up existing tidak berubah">
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={pgmEnabled} onChange={(e) => setPgmEnabled(e.target.checked)} className="h-4 w-4" />
              Aktifkan QRISGate untuk pembayaran lisensi member baru
            </label>
            <div>
              <label htmlFor="pgm-static" className="block text-xs text-muted-foreground mb-1">
                QRIS statis merchant (GoPay/ShopeePay) {pgmStaticConfigured ? '— sudah tersimpan ✓' : '— belum tersimpan'}
              </label>
              <textarea
                id="pgm-static"
                value={pgmStatic}
                onChange={(e) => setPgmStatic(e.target.value)}
                placeholder={pgmStaticConfigured ? 'Tempel QRIS baru hanya bila ingin mengganti…' : 'Tempel payload QRIS statis merchant (string EMVCo)…'}
                rows={3}
                className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary resize-y"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Mode aktif: <b className="text-foreground">{pgmMode ? pgmMode === 'sidecar' ? 'sidecar (feed merchant realtime)' : 'native (QR dinamis lokal + deteksi mutasi)' : 'belum tersedia (perlu sidecar PAYGATEME_SIDECAR_URL atau QRIS statis)'}</b>.
                Bila sidecar dijalankan, sesi merchant dibuat sekali via <span className="font-mono">paygateme-login</span> di VPS — lihat services/paygateme-sidecar/README.md.
              </p>
            </div>
            <Button onClick={handleSavePaygateme} loading={pgmSaving}>
              <Save className="h-4 w-4" /> Simpan QRISGate
            </Button>
          </div>
        </Section>

        <Section title="💳 Pembayaran lisensi" sub={payments.length ? `${payments.length} transaksi` : 'Belum ada pembayaran lisensi'}>
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada member baru yang mengajukan pembayaran lisensi.</p>
          ) : (
            <div className="space-y-3">
              {payments.map((p) => (
                <div key={p.id} className="rounded-xl border border-border bg-secondary/30 p-3 flex flex-wrap items-center gap-3 justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{p.name} <span className="text-muted-foreground font-normal">({p.email})</span></div>
                    <div className="text-xs text-muted-foreground">
                      {formatRp(p.amount)} · {p.channel === 'PAYGATEME' ? 'QRISGate merchant' : 'QRISGate gateway'} · {formatDateTime(p.createdAt)}{p.periodEnd ? ` · aktif s.d. ${formatDateTime(p.periodEnd)}` : ''}
                    </div>
                    {p.adminNote && <div className="text-xs text-muted-foreground">Catatan admin: {p.adminNote}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {statusBadge(p.status)}
                    {p.status === 'pending' && (
                      <>
                        <Button size="sm" onClick={() => handleApprove(p)} loading={actionId === p.id}>Approve manual</Button>
                        <Button size="sm" variant="outline" onClick={() => handleReject(p)} loading={actionId === p.id}>Tolak</Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </PageContent>
  )
}
