import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { VelianpayCheckoutButton, QrisPanel } from '@/components/QrisPayment'
import { recreateVelianpayQris } from '@/lib/payment'
import {
  DEFAULT_LICENSE_FEE,
  fetchLicenseConfig,
  fetchLicenseStatus,
  formatRp,
  submitLicensePayment,
  type LicenseStatus,
} from '@/lib/license'
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react'

function formatDate(value: string | null): string {
  if (!value) return ''
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
}

function StatusBadge({ status }: { status: LicenseStatus['status'] }) {
  if (status === 'ACTIVE') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-emerald-500/10 text-emerald-500">
        <CheckCircle2 className="h-3 w-3" /> Lisensi aktif
      </span>
    )
  }
  if (status === 'EXPIRED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-red-500/10 text-red-500">
        <XCircle className="h-3 w-3" /> Berakhir
      </span>
    )
  }
  if (status === 'EXISTING') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-sky-500/10 text-sky-400">
        <ShieldCheck className="h-3 w-3" /> Member existing
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-yellow-500/10 text-yellow-500">
      <Clock className="h-3 w-3" /> Menunggu pembayaran
    </span>
  )
}

export default function LicensePage() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const checkAuth = useAuthStore((s) => s.checkAuth)
  const addToast = useToastStore((s) => s.addToast)
  const wasActiveRef = useRef<boolean | null>(null)

  const [status, setStatus] = useState<LicenseStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [fee, setFee] = useState(DEFAULT_LICENSE_FEE)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null)
  const [checkoutImage, setCheckoutImage] = useState<string | null>(null)
  const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<string | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  const [channel, setChannel] = useState<'velianpay' | 'paygateme'>('velianpay')
  const [pgmQrDataUrl, setPgmQrDataUrl] = useState<string | null>(null)

  const pendingPayment = status?.payment?.status === 'pending' ? status.payment : null
  const paygatemeAvailable = !!status?.paygateme?.available

  // PayGateMe adalah channel utama lisensi begitu owner mengaktifkannya:
  // jadikan pilihan awal (gateway utama PayGateMe tetap bisa dipilih eksplisit).
  useEffect(() => {
    if (paygatemeAvailable) setChannel('paygateme')
  }, [paygatemeAvailable])

  // Render payload QRIS dinamis QRISGate menjadi gambar QR.
  const pgmPayload = pendingPayment?.channel === 'PAYGATEME' ? pendingPayment.qrisPayload : null
  useEffect(() => {
    if (!pgmPayload) { setPgmQrDataUrl(null); return }
    let alive = true
    QRCode.toDataURL(pgmPayload, { width: 280, margin: 2 })
      .then((url) => { if (alive) setPgmQrDataUrl(url) })
      .catch(() => { if (alive) setPgmQrDataUrl(null) })
    return () => { alive = false }
  }, [pgmPayload])

  const loadStatus = useCallback(async () => {
    if (!token) { setLoading(false); return }
    try {
      const next = await fetchLicenseStatus(token)
      setStatus(next)
      setFee(next.fee || fee)
    } catch (e: any) {
      addToast(e?.message || 'Gagal memuat status lisensi', 'error')
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, addToast])

  useEffect(() => {
    fetchLicenseConfig().then((c) => setFee(c.fee)).catch(() => {})
    loadStatus()
  }, [loadStatus])

  // Selama pembayaran pending, cek berkala — lisensi aktif otomatis begitu
  // pembayaran terdeteksi gateway, tanpa perlu muat ulang manual.
  useEffect(() => {
    if (!pendingPayment) return
    const timer = setInterval(loadStatus, 3000)
    return () => clearInterval(timer)
  }, [pendingPayment, loadStatus])

  // Begitu pembayaran terdeteksi (pertama kali / perpanjangan), segarkan
  // user dari server supaya ProRoute & sidebar langsung terbuka lagi tanpa
  // logout/login — status lisensi ikut dibawa di /api/auth/me.
  useEffect(() => {
    if (status?.isActive && wasActiveRef.current === false) void checkAuth()
    wasActiveRef.current = status?.isActive ?? null
  }, [status?.isActive, checkAuth])

  const handleRetryQris = async () => {
    const paymentId = status?.payment?.id
    if (!paymentId || qrRetrying || !token) return
    setQrRetrying(true)
    const bp = await recreateVelianpayQris(token, 'license_payments', paymentId)
    setQrRetrying(false)
    if (bp) {
      setCheckoutUrl(bp.checkout_url ?? null)
      setCheckoutImage(bp.qris_image ?? null)
      setCheckoutExpiresAt(bp.expires_at ?? null)
      addToast('QRIS siap — bayar sesuai nominal', 'success')
    } else {
      addToast('QRIS masih gagal disiapkan — coba lagi', 'error')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!token) return
    setSubmitting(true)
    try {
      const data = await submitLicensePayment(token, note, paygatemeAvailable ? channel : undefined)
      setCheckoutUrl(data.velianpay?.checkout_url ?? null)
      setCheckoutImage(data.velianpay?.qris_image ?? null)
      setCheckoutExpiresAt(data.velianpay?.expires_at ?? null)
      setStatus((prev) => (prev ? { ...prev, payment: data.payment, status: 'PENDING_PAYMENT', isActive: false } : prev))
      setNote('')
      addToast('Pembayaran lisensi tercatat — selesaikan pembayaran QRIS-nya', 'success')
    } catch (err: any) {
      addToast(err?.message || 'Gagal mengirim pembayaran lisensi', 'error')
    } finally {
      setSubmitting(false)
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

  // Lifetime (upgrade manual admin): aktif selamanya, tidak ada perpanjangan.
  if (status?.kind === 'LIFETIME') {
    return (
      <PageContent width="narrow">
        <PageHeader
          eyebrow="LICENSE SYSTEM"
          title="Lisensi"
          highlight="Lifetime"
          desc="Akun kamu sudah diupgrade admin ke Lifetime — tidak ada masa berlaku dan tidak perlu perpanjangan bulanan."
        />
        <Section className="max-w-2xl">
          <div className="flex flex-col items-center text-center py-6">
            <div className="h-16 w-16 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mb-4">
              <InfinityIcon className="h-8 w-8" />
            </div>
            <div className="text-xl font-display font-bold">Lifetime aktif — selamanya ♾️</div>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              Lisensi bulanan kamu sudah diubah admin menjadi lifetime. Semua fitur generate terbuka permanen tanpa tanggal berakhir — saldo, riwayat, dan paket kamu tetap seperti sebelumnya.
            </p>
            <div className="mt-4">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-medium bg-emerald-500/10 text-emerald-500">
                <CheckCircle2 className="h-3 w-3" /> Lifetime aktif
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
              <Link to="/dashboard">
                <Button>
                  Ke Dashboard <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </Section>
      </PageContent>
    )
  }

  // Member existing & admin: tidak ada tagihan lisensi, tidak ada yang berubah.
  if (!status?.needsLicense) {
    return (
      <PageContent width="narrow">
        <PageHeader
          eyebrow="LICENSE SYSTEM"
          title="Lisensi"
          highlight="Bulanan"
          desc="Sistem lisensi bulanan hanya berlaku untuk member baru setelah aktivasi sistem. Akun existing tetap memakai hak akses sebelumnya."
        />
        <Section className="max-w-2xl">
          <div className="flex flex-col items-center text-center py-6">
            <div className="h-16 w-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <div className="text-xl font-display font-bold">
              {status?.isAdmin || user?.role === 'admin' ? 'Admin — bebas lisensi' : 'Member existing — tidak perlu lisensi'}
            </div>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              Akun kamu terdaftar sebelum sistem lisensi bulanan aktif, jadi tidak ada pembayaran Rp75.000 per bulan
              untuk akun ini. Saldo, riwayat, paket, dan semua fitur tetap persis seperti sebelumnya.
            </p>
            <div className="mt-4"><StatusBadge status={status?.status ?? 'EXISTING'} /></div>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
              <Link to="/dashboard">
                <Button>
                  Ke Dashboard <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </Section>
      </PageContent>
    )
  }

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="LICENSE SYSTEM"
        title="Lisensi"
        highlight="Bulanan"
        desc="Member baru: Rp75.000 per 30 hari untuk membuka seluruh fitur generate. Pembayaran terdeteksi otomatis dan lisensi langsung aktif."
        actions={
          <Button variant="outline" onClick={loadStatus}>
            <RefreshCw className="h-4 w-4" /> Cek Status
          </Button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <Section title="🔑 Status lisensi kamu" sub="Diperiksa server sebelum setiap fitur generate berjalan">
            <div className="flex items-center gap-2 mb-3">
              <StatusBadge status={status.status} />
            </div>
            {status.isActive && status.periodEnd ? (
              <div className="space-y-2 text-sm">
                <div className="flex items-start gap-3">
                  <BadgeCheck className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Lisensi aktif sampai {formatDate(status.periodEnd)}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Semua fitur generate terbuka. Perpanjang kapan saja — pembayaran berikutnya menambah 30 hari dari masa aktif terakhir.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3 text-xs text-muted-foreground">
                  <CalendarClock className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>Mulai: {formatDate(status.periodStart)} · Berakhir: {formatDate(status.periodEnd)}</span>
                </div>
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                {status.status === 'EXPIRED'
                  ? 'Masa lisensi kamu sudah berakhir — fitur generate terkunci sampai diperpanjang. Saldo layanan kamu aman dan tidak hangus.'
                  : 'Lisensi belum aktif. Selesaikan pembayaran di panel sebelah — begitu terdeteksi, semua fitur generate langsung terbuka otomatis.'}
              </div>
            )}
          </Section>

          <Section title="ℹ️ Tentang pembayaran ini" sub="Terpisah tegas dari top up saldo">
            <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-5">
              <li>Pembayaran lisensi <b className="text-foreground">tidak masuk ke saldo wallet</b> provider mana pun.</li>
              <li>Top up saldo existing <b className="text-foreground">tidak</b> memperpanjang lisensi.</li>
              <li>Saldo, riwayat generate, dan riwayat transaksi kamu tidak berubah karena lisensi.</li>
            </ul>
          </Section>
        </div>

        <Section
          title="💳 Pembayaran Lisensi"
          sub="Aktif otomatis begitu pembayaran terdeteksi"
          right={<StatusBadge status={status.payment?.status === 'pending' ? 'PENDING_PAYMENT' : status.status} />}
        >
          <div className="flex items-baseline justify-between rounded-xl bg-secondary/50 border border-border px-4 py-3 mb-4">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Harga lisensi</div>
              <div className="text-2xl font-bold brand-text">{formatRp(fee)}</div>
            </div>
            <div className="text-right text-[11px] text-muted-foreground">
              per 30 hari
              <br />
              auto-aktif
            </div>
          </div>

          {status.payment && status.payment.status !== 'rejected' && (
            <div className="rounded-xl border border-border bg-secondary/30 p-3 mb-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Konfirmasi terakhir</span>
                <span className="font-mono text-xs">{formatRp(status.payment.amount)}</span>
              </div>
              {status.payment.status === 'approved' && (
                <p className="text-xs text-emerald-500 mt-2">Pembayaran diterima — lisensi aktif{status.payment.periodEnd ? ` sampai ${formatDate(status.payment.periodEnd)}` : ''}.</p>
              )}
            </div>
          )}

          {pendingPayment ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                <div className="text-sm font-semibold text-emerald-400 mb-1">
                  {pendingPayment.amountTotal ? <>Bayar <b>TEPAT {formatRp(pendingPayment.amountTotal)}</b></> : 'Bayar sesuai nominal lisensi'}
                </div>
                <p className="text-[11px] text-muted-foreground mb-2">
                  Nominal sudah termasuk kode unik. Lisensi aktif otomatis begitu pembayaran masuk — tidak perlu menunggu admin.
                </p>
                {pendingPayment.channel === 'PAYGATEME' ? (
                  <div className="flex flex-col items-center gap-2">
                    {pgmQrDataUrl ? (
                      <img src={pgmQrDataUrl} alt="QRISGate" className="rounded-xl bg-white p-2" width={240} height={240} />
                    ) : (
                      <code className="block max-w-full break-all rounded-lg bg-background/60 p-2 text-[11px] text-muted-foreground">{pendingPayment.qrisPayload}</code>
                    )}
                    <p className="text-[11px] text-muted-foreground text-center">
                      Bayar dengan GoPay / ShopeePay / aplikasi QRIS apa pun. Nominal wajib TEPAT
                      {pendingPayment.amountTotal ? <> <b className="text-emerald-400">{formatRp(pendingPayment.amountTotal)}</b></> : ''} — terdeteksi otomatis dari mutasi merchant.
                    </p>
                  </div>
                ) : (
                  <>
                    <VelianpayCheckoutButton
                      url={checkoutUrl ?? pendingPayment.checkoutUrl ?? null}
                      payable={pendingPayment.amountTotal ?? null}
                      image={checkoutImage ?? pendingPayment.qrisImage ?? null}
                      expiresAt={checkoutExpiresAt ?? pendingPayment.checkoutExpiresAt ?? null}
                      refTable="license_payments" refId={pendingPayment.id}
                    />
                    {!(checkoutImage ?? pendingPayment.qrisImage) && (
                      <QrisPanel exactAmount={pendingPayment.amountTotal ?? undefined} onRetry={handleRetryQris} retrying={qrRetrying} />
                    )}
                  </>
                )}
              </div>
              <div className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3">
                <Clock className="h-5 w-5 text-yellow-500 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-medium text-yellow-500">Menunggu pembayaran terdeteksi</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Halaman ini mengecek status otomatis tiap 3 detik — tetap di halaman ini sampai status berubah lunas. Begitu lunas, lisensi langsung aktif 30 hari.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              {status.payment?.status === 'rejected' && (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-xs">
                  <XCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                  <span className="text-muted-foreground">
                    Pembayaran sebelumnya ditolak{status.payment.adminNote ? `: ${status.payment.adminNote}` : '.'} Silakan bayar ulang lalu kirim konfirmasi baru.
                  </span>
                </div>
              )}

              {paygatemeAvailable && (
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Channel pembayaran</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={channel === 'paygateme'}
                      onClick={() => setChannel('paygateme')}
                      className={`rounded-lg border px-3 py-2 text-sm ${channel === 'paygateme' ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400' : 'border-border bg-secondary/50 text-muted-foreground'}`}
                    >
                      QRIS PayGateMe Merchant
                    </button>
                    <button
                      type="button"
                      aria-pressed={channel === 'velianpay'}
                      onClick={() => setChannel('velianpay')}
                      className={`rounded-lg border px-3 py-2 text-sm ${channel === 'velianpay' ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400' : 'border-border bg-secondary/50 text-muted-foreground'}`}
                    >
                      QRISGate (gateway utama)
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {channel === 'paygateme'
                      ? 'QR dinamis dari merchant owner (GoPay/ShopeePay) — settlement terdeteksi realtime, lisensi aktif otomatis.'
                      : 'Checkout QRISGate — settlement terdeteksi otomatis, lisensi aktif sendiri.'}
                  </p>
                </div>
              )}

              <div>
                <label htmlFor="license-note" className="block text-xs text-muted-foreground mb-1">
                  Catatan pembayaran (opsional)
                </label>
                <textarea
                  id="license-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="mis. Pembayaran atas nama Koko, jam 14:30"
                  rows={2}
                  className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary resize-none"
                />
              </div>

              <Button type="submit" className="w-full" loading={submitting}>
                <Lock className="h-4 w-4" /> {status.isActive ? 'Perpanjang Lisensi — Kirim Konfirmasi' : 'Saya sudah bayar — Kirim Konfirmasi'}
              </Button>
              <p className="text-[11px] text-muted-foreground text-center">
                Nominal mengikuti harga lisensi di server: <b className="text-foreground">{formatRp(fee)}</b> / 30 hari. QRIS dengan nominal TEPAT
                (harga + kode unik) dibuat saat konfirmasi dikirim.
              </p>
              <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                <KeyRound className="h-3.5 w-3.5" /> Pembayaran lisensi terpisah dari top up saldo layanan.
              </p>
            </form>
          )}
        </Section>
      </div>
    </PageContent>
  )
}
