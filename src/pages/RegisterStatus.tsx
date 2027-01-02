import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { Search, Mail, Loader2, CheckCircle, Clock, XCircle, AlertCircle, MessageCircle } from 'lucide-react'
import { DEFAULT_LICENSE_FEE, fetchLicenseConfig } from '@/lib/license'
import {
  DEFAULT_MEMBERSHIP_FEE,
  formatRp,
  buildWaPaymentUrl,
  getMembershipPricing,
} from '@/lib/membership'
import { VelianpayCheckoutButton } from '@/components/QrisPayment'
import { fetchMembershipQris, adminWhatsappLink, type VelianpayCheckout } from '@/lib/payment'

interface PaymentInfo {
  amount: number
  uniqueCode?: number | null
  amountTotal?: number | null
  status: string
  proofNote: string
  adminNote: string
  createdAt: string
  // Field lisensi (hanya terisi untuk pembayaran lisensi member baru).
  id?: number
  channel?: string
  qrisPayload?: string | null
  checkoutUrl?: string | null
  qrisImage?: string | null
  checkoutExpiresAt?: string | null
}

type StatusResult =
  | { found: false }
  | {
      found: true
      approved: boolean
      isAdmin: boolean
      plan: 'free' | 'pro'
      payment: PaymentInfo | null
      licenseKind?: 'EXISTING' | 'MONTHLY_LICENSE'
      licenseStatus?: string
      licensePeriodEnd?: string | null
      licensePayment?: (PaymentInfo & { id: number }) | null
    }

export default function RegisterStatusPage() {
  const [email, setEmail] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [result, setResult] = useState<StatusResult | null>(null)
  const [error, setError] = useState('')
  const [payNote, setPayNote] = useState('')
  const [fee, setFee] = useState(DEFAULT_MEMBERSHIP_FEE)
  const [licenseFee, setLicenseFee] = useState(DEFAULT_LICENSE_FEE)
  const [licenseCreating, setLicenseCreating] = useState(false)
  const [licenseQrUrl, setLicenseQrUrl] = useState<string | null>(null)
  // QRIS gateway milik pembayaran yang sedang menunggu (bukan QRIS statis).
  const [checkout, setCheckout] = useState<VelianpayCheckout | null>(null)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutError, setCheckoutError] = useState(false)
  const checkoutFetchedFor = useRef<string | null>(null)
  // Jalur manual tetap tersedia bila checkout otomatis gagal. Nominal unik
  // (amountTotal) dipakai mesin verifikasi untuk mengaktifkan akun otomatis.
  const nominalTagihan = result?.found && result.payment
    ? Number(result.payment.amountTotal ?? result.payment.amount) || 0
    : 0
  const manualPayLink = adminWhatsappLink(
    nominalTagihan > 0
      ? `Halo admin, QRIS otomatis belum tersedia. Saya ingin bayar aktivasi Pro dengan nominal TEPAT ${formatRp(nominalTagihan)} untuk email ${email || '(lihat email di form)'}. Mohon konfirmasi setelah pembayaran masuk.`
      : 'Halo admin, QRIS otomatis belum tersedia. Mohon bantu aktivasi pembayaran Pro saya.',
  )
  // Member baru (MONTHLY_LICENSE) membayar lisensi; pendaftar lama tetap
  // menampilkan pembayaran join lama. Satu blok status, sumber data berganti.
  const isLic = !!(result?.found && result.licenseKind === 'MONTHLY_LICENSE')
  const displayPayment = isLic ? (result.licensePayment ?? null) : result?.found ? result.payment : null

  // Muat QRIS PayGateMe untuk pendaftaran ini (sekali, atau saat "coba lagi").
  const loadCheckout = useCallback(async (force = false) => {
    if (!force && checkoutFetchedFor.current === email) return
    checkoutFetchedFor.current = email
    setCheckoutLoading(true)
    setCheckoutError(false)
    const data = await fetchMembershipQris(email)
    setCheckout(data)
    setCheckoutError(!data)
    setCheckoutLoading(false)
  }, [email])

  useEffect(() => {
    getMembershipPricing()
      .then((pricing) => setFee(pricing.fee))
      .catch(() => {})
    fetchLicenseConfig()
      .then((c) => setLicenseFee(c.fee))
      .catch(() => {})
  }, [])

  // Render payload QRIS dinamis PayGateMe menjadi gambar QR.
  useEffect(() => {
    const payload = isLic && displayPayment?.channel === 'PAYGATEME' ? displayPayment.qrisPayload : null
    if (!payload) { setLicenseQrUrl(null); return }
    let alive = true
    QRCode.toDataURL(payload, { width: 240, margin: 2 })
      .then((url) => { if (alive) setLicenseQrUrl(url) })
      .catch(() => { if (alive) setLicenseQrUrl(null) })
    return () => { alive = false }
  }, [isLic, displayPayment?.channel, displayPayment?.qrisPayload])

  const handleCreateLicensePayment = async () => {
    if (licenseCreating) return
    setLicenseCreating(true)
    setError('')
    try {
      const res = await fetch('/api/license/payment-by-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.payment) {
        setError(data?.error || 'Gagal membuat QRIS lisensi')
        return
      }
      setResult((prev) => (prev?.found ? { ...prev, licensePayment: data.payment } : prev))
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLicenseCreating(false)
    }
  }

  // Auto-polling selama belum approved — begitu pembayaran terdeteksi, halaman
  // ini langsung berubah jadi "akun aktif" tanpa perlu refresh manual.
  useEffect(() => {
    if (!result || result.found && result.approved) return
    const t = setInterval(async () => {
      try {
        const res = await fetch('/api/auth/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const data = await res.json().catch(() => null)
        if (res.ok && data) setResult(data)
      } catch { /* coba lagi siklus berikutnya */ }
    }, 5000)
    return () => clearInterval(t)
  }, [result, email])

  // Begitu ada pembayaran pending, siapkan QRIS gateway sekali (detail QR
  // tidak berubah; polling hanya menyegarkan status). Khusus alur join lama —
  // member berlisensi memakai panel lisensi sendiri di bawah.
  useEffect(() => {
    if (result?.found && !result.approved && result.licenseKind !== 'MONTHLY_LICENSE') void loadCheckout()
  }, [result, loadCheckout])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setResult(null)
    setIsLoading(true)
    try {
      const res = await fetch('/api/auth/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Gagal cek status')
        return
      }
      setResult(data)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handlePayConfirm = (e: React.FormEvent) => {
    e.preventDefault()
    const waUrl = buildWaPaymentUrl({ email, note: payNote, fee })
    window.open(waUrl, '_blank')
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2.5 mb-4">
            <div className="h-12 w-12 rounded-lg overflow-hidden flex items-center justify-center">
              <img src="/arkx-icon-128.png" alt="ARKXMotion" className="w-full h-full object-contain" />
            </div>
          </div>
          <h1 className="font-display text-2xl font-bold">
            <span className="silver-text">ARK</span>
            <span className="brand-text">X</span>
            <span className="silver-text">Motion</span>
          </h1>
          <p className="text-muted-foreground text-sm mt-1">STUDIO</p>
        </div>

        <div className="bg-card border border-border rounded-xl p-6">
          <div className="flex items-center gap-2 mb-6">
            <Search className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">Cek Status Pendaftaran</h2>
          </div>

          <p className="text-sm text-muted-foreground mb-4">
            Masukkan email yang kamu pakai saat mendaftar untuk melihat status akun kamu.
          </p>

          {error && (
            <div className="flex items-center gap-2 p-3 mb-4 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive text-sm">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-muted-foreground mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  className="w-full pl-10 pr-4 py-2.5 bg-secondary border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary transition-colors"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-2.5 px-4 bg-primary text-primary-foreground font-medium rounded-lg hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:ring-offset-2 focus:ring-offset-background transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Mengecek...</span>
              ) : (
                'Cek Status'
              )}
            </button>
          </form>

          {result && (
            <div className="mt-6 p-4 rounded-xl border border-border bg-secondary/30">
              {!result.found ? (
                <div className="flex items-start gap-3">
                  <XCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-medium text-red-400">Akun tidak ditemukan</div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Email ini belum terdaftar. Pastikan email sesuai dengan yang kamu pakai saat mendaftar, atau{' '}
                      <Link to="/register" className="text-primary hover:underline">daftar dulu</Link>.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    {result.approved ? (
                      <CheckCircle className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="h-5 w-5 text-yellow-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className={`text-sm font-medium ${result.approved ? 'text-emerald-400' : 'text-yellow-400'}`}>
                        {result.approved
                          ? result.plan === 'pro'
                            ? 'Akun disetujui & Pro aktif â€” silakan login'
                            : 'Akun disetujui â€” silakan login'
                          : 'Menunggu pembayaran terdeteksi — akun Pro aktif otomatis'}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {result.approved
                          ? result.plan === 'pro'
                            ? 'Akun kamu sudah aktif sebagai Pro. Semua fitur AI terbuka â€” silakan login.'
                            : 'Akun kamu sudah aktif. Fitur AI bisa dibuka dengan upgrade Pro dari dalam aplikasi.'
                                                     : 'Pembayaran dideteksi otomatis — halaman ini ter-update sendiri begitu akun Pro aktif.'}
                      </p>
                    </div>
                  </div>
                  {/* Status pembayaran (lisensi untuk member baru, join lama selainnya) */}
                  <div className="flex items-start gap-3">
                    {displayPayment && displayPayment.status === 'approved' ? (
                      <CheckCircle className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : displayPayment && displayPayment.status === 'rejected' ? (
                      <XCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="h-5 w-5 text-yellow-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className={`text-sm font-medium ${
                        displayPayment && displayPayment.status === 'approved'
                          ? 'text-emerald-400'
                          : displayPayment && displayPayment.status === 'rejected'
                            ? 'text-red-400'
                            : 'text-yellow-400'
                      }`}>
                        {displayPayment && displayPayment.status === 'approved'
                          ? `Pembayaran disetujui (${formatRp(displayPayment.amountTotal ?? displayPayment.amount)})`
                          : displayPayment && displayPayment.status === 'rejected'
                            ? `Pembayaran ditolak (${formatRp(displayPayment.amountTotal ?? displayPayment.amount)})`
                            : displayPayment
                              ? `Menunggu pembayaran (${formatRp(displayPayment.amountTotal ?? displayPayment.amount)})`
                              : 'Belum ada konfirmasi pembayaran'}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {displayPayment && displayPayment.status === 'approved'
                          ? 'Pembayaran kamu sudah diterima admin.'
                          : displayPayment && displayPayment.status === 'rejected'
                            ? `Ditolak admin: ${displayPayment.adminNote || 'tanpa keterangan'}. Kirim ulang pembayaran atau hubungi admin.`
                            : displayPayment
                              ? 'Pembayaran diverifikasi otomatis — akun aktif begitu dana masuk.'
                              : isLic
                                ? `Bayar lisensi ${formatRp(licenseFee)} via QRIS di panel bawah — akun aktif otomatis.`
                                : 'Bayar via QRIS gateway — klik tombol Bayar, akun aktif otomatis.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Panel lisensi member baru: QRIS lisensi (PayGateMe/VelianPay) */}
              {result.found && !result.approved && isLic && displayPayment?.status !== 'approved' && (
                <div className="mt-6 p-4 rounded-xl border border-border bg-secondary/30">
                  <div className="flex items-center gap-2 mb-2">
                    <MessageCircle className="h-4 w-4 text-emerald-400" />
                    <span className="text-sm font-medium">Pembayaran Lisensi Bulanan (QRIS)</span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    Member baru mengaktifkan akun lewat lisensi {formatRp(licenseFee)} per 30 hari — bukan fee join lama.
                    {displayPayment?.status === 'pending'
                      ? ' Bayar TEPAT nominal di bawah; halaman ini ter-update sendiri begitu terdeteksi.'
                      : ' Klik tombol di bawah untuk membuat QRIS lisensi kamu.'}
                  </p>
                  {displayPayment?.status === 'pending' ? (
                    <div>
                      <div className="mb-3 text-center text-sm">
                        Bayar <b>TEPAT {formatRp(displayPayment.amountTotal ?? displayPayment.amount)}</b>
                      </div>
                      {displayPayment.channel === 'PAYGATEME' ? (
                        <div className="flex flex-col items-center gap-2">
                          {licenseQrUrl ? (
                            <img src={licenseQrUrl} alt="QRIS PayGateMe" className="rounded-xl bg-white p-2" width={210} height={210} />
                          ) : displayPayment.qrisPayload ? (
                            <code className="block max-w-full break-all rounded-lg bg-secondary/60 p-2 text-[10px] text-muted-foreground">{displayPayment.qrisPayload}</code>
                          ) : null}
                          <p className="text-center text-[11px] text-muted-foreground">QRIS PayGateMe — GoPay/ShopeePay/aplikasi QRIS apa pun, nominal wajib TEPAT.</p>
                        </div>
                      ) : (
                        <VelianpayCheckoutButton url={displayPayment.checkoutUrl} payable={displayPayment.amountTotal ?? null} image={displayPayment.qrisImage} expiresAt={displayPayment.checkoutExpiresAt} />
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCreateLicensePayment()}
                      disabled={licenseCreating}
                      className="w-full py-2 px-3 bg-emerald-500 text-white font-medium rounded-lg hover:bg-emerald-600 transition-colors text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {licenseCreating ? (
                        <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Membuat QRIS…</span>
                      ) : (
                        `Buat QRIS Lisensi · ${formatRp(licenseFee)}`
                      )}
                    </button>
                  )}
                </div>
              )}

              {/* Konfirmasi pembayaran via QRIS + WhatsApp (alur join lama) */}
              {result.found && !result.approved && !isLic && result.payment?.status !== 'approved' && (
                <form onSubmit={handlePayConfirm} className="mt-6 p-4 rounded-xl border border-border bg-secondary/30">
                  <div className="flex items-center gap-2 mb-2">
                    <MessageCircle className="h-4 w-4 text-emerald-400" />
                    <span className="text-sm font-medium">Konfirmasi Pembayaran (QRIS)</span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    Belum bayar? Klik tombol Bayar untuk membuka checkout PayGateMe — akun aktif otomatis begitu pembayaran masuk.
                  </p>
                  {checkout ? (
                    <div className="mb-3">
                      <VelianpayCheckoutButton url={checkout.checkout_url} payable={checkout.payable_amount} image={checkout.qris_image} expiresAt={checkout.expires_at} />
                    </div>
                  ) : (
                    <div className="mb-3 rounded-lg border border-dashed border-border p-4 text-center">
                      {checkoutLoading ? (
                        <Loader2 className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                      ) : (
                        <>
                          <p className="text-xs text-muted-foreground">
                            {checkoutError
                              ? 'QRIS PayGateMe belum siap — coba muat ulang.'
                              : 'QRIS PayGateMe tidak tersedia untuk email ini.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadCheckout(true)}
                            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground transition hover:bg-accent"
                          >
                            <Loader2 className="h-3 w-3" /> Muat ulang QRIS
                          </button>
                          {nominalTagihan > 0 && (
                            <a
                              href={manualPayLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-2 ml-2 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/15"
                            >
                              <MessageCircle className="h-3 w-3" /> Bayar manual via Admin · {formatRp(nominalTagihan)}
                            </a>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  <div className="mb-3 flex items-center justify-between rounded-lg bg-secondary border border-border px-3 py-2">
                    <span className="text-xs text-muted-foreground">Biaya join Pro</span>
                    <span className="text-sm font-bold text-primary">{formatRp(fee)}</span>
                  </div>
                  <div className="mb-3">
                    <label className="block text-xs text-muted-foreground mb-1">Catatan (opsional)</label>
                    <textarea
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="mis. Pembayaran atas nama Koko, jam 14:30"
                      rows={2}
                      className="w-full px-3 py-2 bg-secondary border border-border rounded-lg text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary resize-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2 px-3 bg-emerald-500 text-white font-medium rounded-lg hover:bg-emerald-600 transition-colors text-sm inline-flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Konfirmasi via WhatsApp
                  </button>
                </form>
              )}
            </div>
          )}

          <div className="mt-6 text-center text-sm text-muted-foreground">
            Sudah punya akun?{' '}
            <Link to="/login" className="text-primary hover:text-primary/80 font-medium transition-colors">
              Sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

