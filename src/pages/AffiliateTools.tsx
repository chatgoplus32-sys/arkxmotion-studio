import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  MIN_WITHDRAWAL,
  fetchAffiliate,
  redeemAffiliateBalance,
  requestWithdrawal,
  type AffiliateRedeemOption,
  type AffiliateData,
  type AffiliateWithdrawal,
  type AffiliateTransactionCommission,
} from '@/lib/affiliate'
import { formatRp } from '@/lib/membership'
import {
  Share2,
  Copy,
  Check,
  RefreshCw,
  Loader2,
  Wallet,
  Users,
  Banknote,
  ArrowDownToLine,
  Link2,
} from 'lucide-react'

const STATUS_LABEL: Record<AffiliateWithdrawal['status'], string> = {
  pending: 'PENDING',
  approved: 'APPROVED',
  processing: 'PROCESSING',
  paid: 'PAID',
  rejected: 'REJECTED',
}

const TX_STATUS_LABEL: Record<AffiliateTransactionCommission['status'], string> = {
  pending: 'Pending',
  available: 'Tersedia',
  withdrawn: 'Dicairkan',
  reversed: 'Dibatalkan / Refund',
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
}

function Stat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card/50 p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="text-primary">{icon}</span>
        {label}
      </div>
      <div className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  )
}

export default function AffiliateToolsPage() {
  const token = useAuthStore((s) => s.token)
  const addToast = useToastStore((s) => s.addToast)

  const [data, setData] = useState<AffiliateData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const [amount, setAmount] = useState('')
  const [bankName, setBankName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [accountHolder, setAccountHolder] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [redeemAmount, setRedeemAmount] = useState('')
  const [redeeming, setRedeeming] = useState('')
  // Key idempotensi dipertahankan selama satu percobaan belum jelas hasilnya
  // (mis. jaringan putus) supaya retry tidak memotong saldo dua kali.
  const redeemKeyRef = useRef('')
  // Presentasi komisi join mengikuti lisensi yang berlaku (join member baru
  // sekarang lisensi pertama Rp75.000, bukan fee join lama Rp250.000).
  const joinRate = data?.joinCommission?.rate ?? 25
  const joinBase = data?.joinCommission?.baseAmount ?? 75000
  const joinAmount = data?.joinCommission?.amount ?? Math.round((joinBase * joinRate) / 100)

  const referralLink = useMemo(() => {
    if (!data?.referralCode || typeof window === 'undefined') return ''
    return `${window.location.origin}/register?ref=${encodeURIComponent(data.referralCode)}`
  }, [data?.referralCode])

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false)
      return
    }
    setError('')
    try {
      setData(await fetchAffiliate(token))
    } catch (e) {
      setError((e as Error).message || 'Gagal memuat data afiliasi')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  const copyLink = async () => {
    if (!referralLink) return
    try {
      await navigator.clipboard.writeText(referralLink)
      setCopied(true)
      addToast('Link afiliasi disalin', 'success')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      addToast('Browser menolak akses clipboard — salin manual dari kolom link', 'error')
    }
  }

  const submitWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!token || submitting) return
    const nominal = Number(amount.replace(/[^\d]/g, ''))
    if (!Number.isFinite(nominal) || nominal < MIN_WITHDRAWAL) {
      addToast(`Minimal pencairan ${formatRp(MIN_WITHDRAWAL)}`, 'error')
      return
    }
    if (data && nominal > data.balance) {
      addToast('Nominal melebihi saldo afiliasi kamu', 'error')
      return
    }
    setSubmitting(true)
    try {
      await requestWithdrawal(token, nominal, `${bankName} ${accountNumber} a.n. ${accountHolder}`, note, {
        bankName, accountNumber, accountHolder,
      })
      addToast('Pengajuan pencairan terkirim — saldo direservasi, tunggu transfer manual admin', 'success')
      setAmount('')
      setBankName('')
      setAccountNumber('')
      setAccountHolder('')
      setNote('')
      await load()
    } catch (err) {
      addToast((err as Error).message || 'Gagal mengajukan pencairan', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const beliDariKomisi = async (kind: 'balance' | 'unlimited' | 'premium', slug = '', amount = 0, label = '') => {
    if (!token || redeeming) return
    if (!redeemKeyRef.current) {
      redeemKeyRef.current = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `redeem-${Date.now()}-${Math.random().toString(36).slice(2)}`
    }
    setRedeeming(slug || kind)
    try {
      const hasil = await redeemAffiliateBalance(token, {
        kind, slug, amount, idempotencyKey: redeemKeyRef.current,
      })
      redeemKeyRef.current = ''
      addToast(`Pengajuan ${label || hasil.purchase.label} terkirim — menunggu approval admin. Saldo komisi direservasi, paket aktif sesudah disetujui.`, 'success')
      setRedeemAmount('')
      await load()
    } catch (err) {
      addToast((err as Error).message || 'Gagal membeli dari saldo komisi', 'error')
    } finally {
      setRedeeming('')
    }
  }

  const body = () => {
    if (loading) {
      return (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat data afiliasi…
        </div>
      )
    }
    if (error || !data) {
      return (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
          <p className="text-sm text-destructive">{error || 'Data afiliasi tidak tersedia'}</p>
          <Button variant="secondary" size="sm" onClick={() => { setLoading(true); void load() }}>
            <RefreshCw className="mr-2 h-4 w-4" /> Coba lagi
          </Button>
        </div>
      )
    }

    return (
      <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={<Wallet className="h-3.5 w-3.5" />} label="Saldo komisi tersedia" value={formatRp(data.balance)} sub={`Minimal cair ${formatRp(MIN_WITHDRAWAL)}`} />
          <Stat icon={<Banknote className="h-3.5 w-3.5" />} label="Total Earnings" value={formatRp(data.totalEarned)} sub={`Komisi ${joinRate}% dari semua transaksi`} />
          <Stat icon={<ArrowDownToLine className="h-3.5 w-3.5" />} label="Dalam proses withdrawal" value={formatRp(data.balances?.reserved ?? 0)} />
          <Stat icon={<Banknote className="h-3.5 w-3.5" />} label="Sudah dibayarkan" value={formatRp(data.balances?.paid ?? data.totalWithdrawn)} />
          <Stat icon={<Wallet className="h-3.5 w-3.5" />} label="Dipakai beli paket" value={formatRp(data.balances?.spentPackages ?? 0)} />
          <Stat icon={<Users className="h-3.5 w-3.5" />} label="Total member referral" value={String(data.stats?.totalMembers ?? data.totalReferrals)} sub="Terikat permanen" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={<Banknote className="h-3.5 w-3.5" />} label="Total transaksi referral" value={String(data.stats?.totalTransactions ?? data.commissions.length)} />
          <Stat icon={<Wallet className="h-3.5 w-3.5" />} label="Total omzet referral" value={formatRp(data.stats?.totalOmzet ?? 0)} />
          <Stat icon={<Banknote className="h-3.5 w-3.5" />} label="Komisi hari ini" value={formatRp(data.stats?.commissionToday ?? 0)} />
          <Stat icon={<Banknote className="h-3.5 w-3.5" />} label="Komisi bulan ini" value={formatRp(data.stats?.commissionThisMonth ?? 0)} />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Section
            title="Link Afiliasi"
            icon={<Link2 className="h-4 w-4" />}
            sub={`Bagikan ke teman. Komisi ${joinRate}% dari join (${formatRp(joinAmount)}) DAN dari SETIAP top up / paket berbayar mereka setelah pembayaran terverifikasi.`}
            right={<Badge variant="default">{data.referralCode}</Badge>}
          >
            <div className="space-y-3">
              <Label htmlFor="affiliate-link">Link referral</Label>
              <div className="flex gap-2">
                <Input id="affiliate-link" readOnly value={referralLink} onFocus={(e) => e.currentTarget.select()} />
                <Button onClick={copyLink} className="shrink-0">
                  {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied ? 'Tersalin' : 'Salin'}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Kode <span className="font-mono">{data.referralCode}</span> bisa juga diketik manual di kolom
                “Kode Referral” saat teman mendaftar.
              </p>
            </div>
          </Section>

          <Section
            title="Cairkan Saldo"
            icon={<ArrowDownToLine className="h-4 w-4" />}
            sub="Pengajuan diproses manual oleh admin. Saldo dikunci saat diajukan."
          >
            <form onSubmit={submitWithdrawal} className="space-y-3">
              <div>
                <Label htmlFor="affiliate-amount">Nominal (Rp)</Label>
                <Input
                  id="affiliate-amount"
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={String(MIN_WITHDRAWAL)}
                />
              </div>
              <div>
                <Label htmlFor="affiliate-bank">Nama Bank</Label>
                <Input id="affiliate-bank" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="BCA / Mandiri / BNI / DANA" maxLength={100} />
              </div>
              <div>
                <Label htmlFor="affiliate-rek">Nomor Rekening</Label>
                <Input id="affiliate-rek" inputMode="numeric" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/[^\d]/g, ''))} placeholder="Nomor rekening bank" maxLength={60} />
              </div>
              <div>
                <Label htmlFor="affiliate-holder">Nama Pemilik Rekening</Label>
                <Input id="affiliate-holder" value={accountHolder} onChange={(e) => setAccountHolder(e.target.value)} placeholder="Nama sesuai buku tabungan" maxLength={120} />
              </div>
              <div>
                <Label htmlFor="affiliate-note">Catatan (opsional)</Label>
                <Input
                  id="affiliate-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Contoh: DANA 08xx a.n. Nama"
                  maxLength={300}
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting || data.balance < MIN_WITHDRAWAL}>
                {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowDownToLine className="mr-2 h-4 w-4" />}
                {data.balance < MIN_WITHDRAWAL ? `Saldo belum mencapai ${formatRp(MIN_WITHDRAWAL)}` : 'Ajukan Pencairan'}
              </Button>
            </form>
          </Section>
        </div>


        <Section
          title="Pakai Saldo Komisi: Tarik Tunai atau Beli Paket"
          icon={<Wallet className="h-4 w-4" />}
          sub="Saldo komisi terpisah dari saldo generate. Pilihan 1: tarik tunai lewat form Cairkan Saldo di atas (approve admin). Pilihan 2: ajukan beli paket/saldo generate di bawah ini — approval manual admin (tanpa payment gateway/QRIS), saldo direservasi saat menunggu, paket aktif sesudah disetujui dan saldo kembali bila ditolak. Harga sama seperti halaman Top Up."
        >
          <div className="space-y-5">
            <div>
              <Label htmlFor="affiliate-redeem-amount">Konversi ke Saldo ARKX Nxbot (Rp)</Label>
              <div className="mt-1.5 flex gap-2">
                <Input
                  id="affiliate-redeem-amount"
                  inputMode="numeric"
                  value={redeemAmount}
                  onChange={(e) => setRedeemAmount(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={String(data.redeemOptions?.minBalanceTopup ?? 10000)}
                />
                <Button
                  className="shrink-0"
                  disabled={!!redeeming || Number(redeemAmount || 0) < (data.redeemOptions?.minBalanceTopup ?? 10000) || Number(redeemAmount || 0) > data.balance}
                  onClick={() => void beliDariKomisi('balance', '', Number(redeemAmount || 0), 'Saldo ARKX Nxbot')}
                >
                  {redeeming === 'balance' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Wallet className="mr-2 h-4 w-4" />}
                  Beli Saldo
                </Button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Minimal {formatRp(data.redeemOptions?.minBalanceTopup ?? 10000)} · saldo komisi tersedia {formatRp(data.balance)}
              </p>
            </div>

            <div>
              <div className="text-sm font-medium">Paket Unlimited Provider</div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(data.redeemOptions?.packages || []).map((pkg: AffiliateRedeemOption) => (
                  <div key={pkg.slug} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/50 p-3">
                    <div>
                      <div className="text-sm font-medium">{pkg.label}</div>
                      <div className="text-[11px] text-muted-foreground">{pkg.days} hari · {formatRp(pkg.price)}</div>
                    </div>
                    <Button
                      size="sm"
                      disabled={!!redeeming || data.balance < pkg.price}
                      onClick={() => void beliDariKomisi('unlimited', pkg.slug, 0, pkg.label)}
                    >
                      {redeeming === pkg.slug ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      {data.balance < pkg.price ? 'Saldo kurang' : 'Beli'}
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="text-sm font-medium">Premium Credit NexaVids 2.0</div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(data.redeemOptions?.premiumPacks || []).map((pack: AffiliateRedeemOption) => (
                  <div key={pack.slug} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/50 p-3">
                    <div>
                      <div className="text-sm font-medium">{pack.label}</div>
                      <div className="text-[11px] text-muted-foreground">Berlaku 48 jam · {formatRp(pack.price)}</div>
                    </div>
                    <Button
                      size="sm"
                      disabled={!!redeeming || data.balance < pack.price}
                      onClick={() => void beliDariKomisi('premium', pack.slug, 0, pack.label)}
                    >
                      {redeeming === pack.slug ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      {data.balance < pack.price ? 'Saldo kurang' : 'Beli'}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Section>

        <Section title="Riwayat Beli Paket dari Saldo Komisi" icon={<Wallet className="h-4 w-4" />} sub="Pengajuan beli paket/saldo dari saldo komisi — pending menunggu approval admin, completed sudah aktif, rejected saldo kembali">
          {(data.packagePurchases || []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pembelian paket dari saldo komisi.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Tanggal</th>
                    <th className="py-2 pr-3 font-medium">Paket / Saldo</th>
                    <th className="py-2 pr-3 font-medium">Keterangan</th>
                    <th className="py-2 text-right font-medium">Dibayar dari Komisi</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.packagePurchases || []).map((buy) => (
                    <tr key={buy.id} className="border-b border-border/60 align-top last:border-0">
                      <td className="py-2.5 pr-3 text-muted-foreground">{formatDate(buy.createdAt)}</td>
                      <td className="py-2.5 pr-3">{buy.label} <Badge variant={buy.status === 'completed' ? 'success' : buy.status === 'rejected' ? 'destructive' : 'warning'}>{buy.status === 'completed' ? 'Aktif' : buy.status === 'rejected' ? 'Ditolak' : 'Menunggu approval'}</Badge></td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{buy.detail}</td>
                      <td className="py-2.5 text-right font-medium tabular-nums">{formatRp(buy.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section
          title="Riwayat Transaksi & Komisi (25%)"
          icon={<Banknote className="h-4 w-4" />}
          sub="Setiap transaksi sukses member referral — tanggal, ID member, jenis, nominal, rate, komisi, status"
        >
          {(data.transactions || []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada transaksi berkomisi. Bagikan link afiliasi kamu untuk mulai.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Tanggal</th>
                    <th className="py-2 pr-3 font-medium">ID Member</th>
                    <th className="py-2 pr-3 font-medium">Jenis Transaksi</th>
                    <th className="py-2 pr-3 text-right font-medium">Nominal</th>
                    <th className="py-2 pr-3 font-medium">Rate</th>
                    <th className="py-2 pr-3 text-right font-medium">Komisi</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.transactions || []).map((t) => (
                    <tr key={t.txKey} className="border-b border-border/60 last:border-0">
                      <td className="py-2.5 pr-3 text-muted-foreground">{formatDate(t.createdAt)}</td>
                      <td className="py-2.5 pr-3">#{t.referredUserId} {t.referredName}</td>
                      <td className="py-2.5 pr-3">{t.transactionType}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{formatRp(t.grossAmount)}</td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{t.commissionRate}%</td>
                      <td className="py-2.5 pr-3 text-right font-medium tabular-nums">{formatRp(t.amount)}</td>
                      <td className="py-2.5">{TX_STATUS_LABEL[t.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Riwayat Komisi Join" icon={<Banknote className="h-4 w-4" />} sub={`${joinRate}% dari lisensi pertama member yang kamu undang (${formatRp(joinBase)})`}>
          {data.commissions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada komisi. Bagikan link afiliasi kamu untuk mulai.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Tanggal</th>
                    <th className="py-2 pr-3 font-medium">Member</th>
                    <th className="py-2 pr-3 font-medium">Rate</th>
                    <th className="py-2 text-right font-medium">Komisi</th>
                  </tr>
                </thead>
                <tbody>
                  {data.commissions.map((c) => (
                    <tr key={`${c.source}-${c.id}-${c.createdAt}`} className="border-b border-border/60 last:border-0">
                      <td className="py-2.5 pr-3 text-muted-foreground">{formatDate(c.createdAt)}</td>
                      <td className="py-2.5 pr-3">{c.referredName}</td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{c.rate}%</td>
                      <td className="py-2.5 text-right font-medium tabular-nums">{formatRp(c.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Riwayat Pencairan" icon={<ArrowDownToLine className="h-4 w-4" />} sub="Status pengajuan saldo afiliasi kamu">
          {data.withdrawals.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pengajuan pencairan.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Tanggal</th>
                    <th className="py-2 pr-3 font-medium">Tujuan</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {data.withdrawals.map((w) => (
                    <tr key={w.id} className="border-b border-border/60 align-top last:border-0">
                      <td className="py-2.5 pr-3 text-muted-foreground">{formatDate(w.createdAt)}</td>
                      <td className="py-2.5 pr-3">
                        <div>{w.destination}</div>
                        {(w.adminNote || w.note) && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">{w.adminNote || w.note}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={w.status === 'paid' ? 'success' : w.status === 'rejected' ? 'destructive' : 'warning'}>{STATUS_LABEL[w.status]}</Badge>
                      </td>
                      <td className="py-2.5 text-right font-medium tabular-nums">{formatRp(w.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </>
    )
  }

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="AFFILIATE TOOLS"
        title="Affiliate"
        highlight="Tools"
        desc={`Undang teman lewat link kamu. Setiap member baru yang membayar lisensi pertama lewat link itu memberi komisi ${joinRate}% (${formatRp(joinAmount)}) ke saldo afiliasi — saldo terpisah yang bisa dicairkan ke DANA/bank ATAU dipakai membeli paket Unlimited, Premium Credit, dan saldo generate.`}
      />
      <div className="flex">
        <Badge variant="default" className="gap-1.5 px-3 py-1.5">
          <Share2 className="h-3.5 w-3.5" /> Komisi {joinRate}% per member baru ({formatRp(joinAmount)} dari lisensi {formatRp(joinBase)})
        </Badge>
      </div>
      {body()}
    </PageContent>
  )
}
