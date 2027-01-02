import { useState, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { UserPlus, Mail, Lock, User, Gift, AlertCircle, CheckCircle, CheckCircle2, MessageCircle, ArrowRight, ShieldCheck, Zap, KeyRound } from 'lucide-react'
import { VelianpayCheckoutButton, QrisPanel } from '@/components/QrisPayment'
import { formatRp, buildWaPaymentUrl } from '@/lib/membership'
import { DEFAULT_LICENSE_FEE, fetchLicenseConfig } from '@/lib/license'
import { formatPublicCount, usePublicStats } from '@/lib/publicStats'

export default function RegisterPage() {
  const [searchParams] = useSearchParams()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  // Kode referral dari link afiliasi (?ref=ARKX-XXXXXX). Kalau tautannya basi,
  // server mengabaikan kodenya dan pendaftaran tetap jalan.
  const [referralCode, setReferralCode] = useState(() => (searchParams.get('ref') || '').trim().toUpperCase())
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [payNote, setPayNote] = useState('')
  // Member baru mengaktifkan akun lewat LISENSI BULANAN (Rp75.000/30 hari),
  // bukan fee join lama — harga dari server (/api/license/config).
  const [licenseFee, setLicenseFee] = useState(DEFAULT_LICENSE_FEE)
  const [isLoading, setIsLoading] = useState(false)
  const [paymentToken, setPaymentToken] = useState<string | null>(null)
  const [addonLinked, setAddonLinked] = useState(false)
  // Response pembayaran lisensi-by-token — nominal TEPAT + QR PayGateMe/VelianPay.
  const [payFlow, setPayFlow] = useState<{ amountTotal: number; fee: number; channel?: string; qrisPayload?: string | null; checkoutUrl?: string | null; qrisImage?: string | null; checkoutExpiresAt?: string | null } | null>(null)
  const [pgmQrDataUrl, setPgmQrDataUrl] = useState<string | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  // Akun berubah Pro begitu pembayaran terdeteksi → layar otomatis jadi konfirmasi.
  const [proActive, setProActive] = useState(false)
  const register = useAuthStore((state) => state.register)
  const addToast = useToastStore((state) => state.addToast)
  const stats = usePublicStats()

  useEffect(() => {
    fetchLicenseConfig()
      .then((c) => setLicenseFee(c.fee))
      .catch(() => {})
  }, [])

  // Render payload QRIS dinamis QRISGate menjadi gambar QR.
  useEffect(() => {
    const payload = payFlow?.channel === 'PAYGATEME' ? payFlow.qrisPayload : null
    if (!payload) { setPgmQrDataUrl(null); return }
    let alive = true
    QRCode.toDataURL(payload, { width: 260, margin: 2 })
      .then((url) => { if (alive) setPgmQrDataUrl(url) })
      .catch(() => { if (alive) setPgmQrDataUrl(null) })
    return () => { alive = false }
  }, [payFlow?.channel, payFlow?.qrisPayload])

  // Begitu akun jadi dibuat, langsung buat pengajuan pembayaran LISENSI +
  // QRIS-nya (PayGateMe/VelianPay sesuai konfigurasi server). Tanpa ini,
  // pembayaran tidak akan terdeteksi otomatis karena belum ada baris
  // payment yang cocok. Akun member existing/pra-lisensi (langka di halaman
  // ini) jatuh ke alur fee join lama lewat respons EXISTING_MEMBER.
  useEffect(() => {
    if (!success || !paymentToken) return
    let cancelled = false
    const applyPayment = (p: any, velianpay: any) => {
      if (cancelled || !p) return
      setPayFlow({
        amountTotal: Number(p.amountTotal) || licenseFee,
        fee: Number(p.amount) || licenseFee,
        channel: p.channel || 'VELIANPAY',
        qrisPayload: p.qrisPayload || null,
        checkoutUrl: p.checkoutUrl || velianpay?.checkout_url || null,
        qrisImage: p.qrisImage || velianpay?.qris_image || null,
        checkoutExpiresAt: p.checkoutExpiresAt || velianpay?.expires_at || null,
      })
    }
    fetch('/api/license/payment-by-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: paymentToken }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok && data?.ok && data.payment) { applyPayment(data.payment, data.velianpay); return }
        if (data?.code === 'EXISTING_MEMBER') {
          const legacy = await fetch('/api/membership/payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: paymentToken }),
          }).then((r) => r.json()).catch(() => null)
          if (cancelled || !legacy?.ok) return
          setPayFlow({
            amountTotal: Number(legacy.amountTotal) || licenseFee,
            fee: Number(legacy.amount) || licenseFee,
            channel: 'VELIANPAY',
            checkoutUrl: legacy.velianpay?.checkout_url || null,
            qrisImage: legacy.velianpay?.qris_image || null,
            checkoutExpiresAt: legacy.velianpay?.expires_at || null,
          })
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [success, paymentToken, licenseFee])

  // Setelah pembayaran terdeteksi PayGateMe, akun otomatis Pro — tampilkan
  // konfirmasi tanpa menunggu pengguna refresh manual.
  useEffect(() => {
    if (!success || proActive) return
    let stop = false
    const check = async () => {
      try {
        const res = await fetch('/api/auth/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, token: paymentToken }),
        })
        const data = await res.json().catch(() => ({}))
        if (!stop && data?.plan === 'pro') setProActive(true)
      } catch { /* coba lagi siklus berikutnya */ }
    }
    check()
    const timer = setInterval(check, 5000)
    return () => { stop = true; clearInterval(timer) }
  }, [success, email, proActive])

  // QRIS belum tampil? Minta ulang lewat endpoint lisensi-by-token — ia
  // idempoten: pengajuan pending yang sama dikembalikan (checkout-nya ikut),
  // tidak pernah membuat baris pembayaran baru.
  const retryQris = async () => {
    if (qrRetrying || !paymentToken) return
    if (payFlow?.channel === 'PAYGATEME') {
      addToast('QRISGate sudah tampil di atas', 'success')
      return
    }
    setQrRetrying(true)
    try {
      const res = await fetch('/api/license/payment-by-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: paymentToken }),
      })
      const data = await res.json().catch(() => ({}))
      setQrRetrying(false)
      const p = data?.payment
      if (res.ok && p) {
        setPayFlow({
          amountTotal: Number(p.amountTotal) || payFlow?.amountTotal || licenseFee,
          fee: Number(p.amount) || payFlow?.fee || licenseFee,
          channel: p.channel || 'VELIANPAY',
          qrisPayload: p.qrisPayload || null,
          checkoutUrl: p.checkoutUrl || data.velianpay?.checkout_url || null,
          qrisImage: p.qrisImage || data.velianpay?.qris_image || null,
          checkoutExpiresAt: p.checkoutExpiresAt || data.velianpay?.expires_at || null,
        })
        addToast('QRIS siap — bayar sesuai nominal', 'success')
      } else {
        addToast('QRIS masih gagal disiapkan — coba lagi', 'error')
      }
    } catch {
      setQrRetrying(false)
      addToast('QRIS masih gagal disiapkan — coba lagi', 'error')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (password !== confirmPassword) {
      setError('Kata sandi tidak sama')
      return
    }

    if (password.length < 8) {
      setError('Kata sandi harus terdiri dari minimal 8 karakter')
      return
    }

    setIsLoading(true)

    const result = await register(email, password, name, referralCode)

    if (result.error) {
      setError(result.error)
      setIsLoading(false)
      return
    }

    if (result.addonLinked) {
      // Email add-on: langsung aktif & tertaut ke akun utama — tidak perlu bayar.
      setAddonLinked(true)
      setSuccess(true)
      setIsLoading(false)
      addToast('Akun add-on berhasil dibuat & tertaut ke akun utama — langsung login.', 'success')
      return
    }

    if (result.paymentToken) setPaymentToken(result.paymentToken)
    setSuccess(true)
    setIsLoading(false)
    addToast('Registrasi berhasil! Bayar QRIS lisensi — akun aktif otomatis begitu pembayaran masuk.', 'success')
  }

  const handlePayConfirm = (e: React.FormEvent) => {
    e.preventDefault()
    const waUrl = buildWaPaymentUrl({ name, email, note: payNote, fee: payFlow?.amountTotal ?? licenseFee })
    window.open(waUrl, '_blank')
    addToast('Konfirmasi pembayaran dibuka di WhatsApp', 'success')
  }

  const heroLeft = (
    <div className="relative hidden overflow-hidden lg:block">
      <img src="/landing/hero-fantasy.webp" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover object-[50%_38%] opacity-80" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#050816]/20 via-[#050816]/70 to-[#050816]" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#050816] via-transparent to-[#050816]/40" />
      <div className="relative flex h-full flex-col justify-between p-10">
        <div className="flex items-center">
          <img src="/landing/arkx-logo-brand.webp" alt="ARKXMotion Studio" className="h-12 w-auto object-contain drop-shadow-[0_0_28px_rgba(0,168,255,0.5)]" />
        </div>

        <div className="max-w-[470px]">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-purple-400/30 bg-purple-500/10 px-3 py-1 text-[11px] font-bold text-purple-300"><KeyRound className="h-3.5 w-3.5" /> Lisensi Bulanan — Aktif Otomatis</div>
          <h1 className="text-[40px] font-black italic leading-[0.98] tracking-tight">
            <span className="text-white">Buka Semua</span><br />
            <span className="bg-gradient-to-r from-[#00A8FF] via-cyan-300 to-[#7B2FFF] bg-clip-text text-transparent">Fitur Premium</span>
          </h1>
          <p className="mt-4 text-[14px] leading-relaxed text-white/60">Setelah pembayaran lisensi terdeteksi, akunmu langsung aktif dan semua fitur AI terbuka selama 30 hari. Mulai dari video AI sinematik, animasi, sampai konten kreatif.</p>

          <ul className="mt-6 space-y-2.5 text-[13px] text-white/70">
            <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Lisensi bulanan — perpanjang kapan saja, saldo tidak hangus</li>
            <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Akses model premium (Kling, Wan, Sora, dsb.)</li>
            <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Prioritas server & kualitas 4K</li>
            <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Dukungan & komunitas kreator ARKX</li>
          </ul>

          <div className="mt-7 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[11px] leading-relaxed text-white/55">
            {stats?.active_users != null && stats?.videos != null
              ? <><b className="text-white">{formatPublicCount(stats.active_users)} kreator aktif</b> · <b className="text-white">{formatPublicCount(stats.videos)} video</b> berhasil dibuat.</>
              : 'Statistik komunitas mengikuti data pemakaian aktual.'}
          </div>
        </div>

        <p className="text-[11px] text-white/35">© 2026 ARKXMotion Studio · Platform pembuatan video berbasis AI</p>
      </div>
    </div>
  )

  if (success) {
    return (
      <div className="min-h-screen bg-[#050816] text-white grid lg:grid-cols-[1.1fr_1fr]">
        {heroLeft}
        <div className="relative flex items-center justify-center p-4 sm:p-8" style={{ background: 'radial-gradient(800px 500px at 70% 20%, rgba(0,168,255,0.12), transparent 60%), #050816' }}>
          <div className="w-full max-w-[420px] rounded-[24px] border border-cyan-400/15 bg-[#0B1526]/80 p-6 text-center shadow-[0_0_60px_rgba(0,168,255,0.12)] backdrop-blur-md sm:backdrop-blur-xl sm:p-8">
            <div className="flex flex-col items-center">
              <div className="mb-4 grid h-14 w-14 place-items-center rounded-full border border-emerald-400/30 bg-emerald-500/10 shadow-[0_0_30px_rgba(34,197,94,0.25)]"><CheckCircle className="h-7 w-7 text-emerald-400" /></div>
              <h2 className="text-[20px] font-black italic tracking-tight">
                {addonLinked ? (
                  <>Akun <span className="bg-gradient-to-r from-emerald-400 to-cyan-300 bg-clip-text text-transparent">Add-on Siap!</span></>
                ) : proActive ? (
                  <>Akun &amp; Lisensi <span className="bg-gradient-to-r from-emerald-400 to-cyan-300 bg-clip-text text-transparent">Aktif!</span></>
                ) : (
                  <>Pendaftaran <span className="bg-gradient-to-r from-emerald-400 to-cyan-300 bg-clip-text text-transparent">Berhasil!</span></>
                )}
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-white/60">
                {addonLinked
                  ? 'Email add-on kamu berhasil terdaftar sebagai akun Pro yang tertaut ke akun utama member. Silakan login — saldo akun utama yang dipakai secara default, bisa diubah nanti dari menu Add-on Akun.'
                  : proActive
                  ? 'Pembayaran terdeteksi — akunmu langsung aktif dan lisensi berjalan 30 hari. Silakan login.'
                  : 'Akun kamu sudah dibuat. Begitu pembayaran lisensi masuk, akun langsung aktif otomatis — tidak perlu menunggu admin.'}
              </p>
              {proActive || addonLinked ? (
                <>
              <Link to="/login" className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0066FF] via-[#00C6FF] to-[#8B5CF6] px-4 py-3 text-sm font-bold text-white shadow-[0_0_28px_rgba(0,102,255,0.45)] transition hover:-translate-y-0.5">Masuk <ArrowRight className="h-4 w-4" /></Link>
                </>
              ) : (
              <form onSubmit={handlePayConfirm} className="mb-4 mt-5 w-full rounded-2xl border border-emerald-400/20 bg-emerald-500/5 p-4 text-left">
                <div className="mb-2 flex items-center gap-2"><MessageCircle className="h-4 w-4 text-emerald-400" /><span className="text-sm font-semibold">Pembayaran Lisensi Aktivasi (QRIS)</span></div>
                <p className="mb-3 text-[11px] text-white/50">
                  Bayar <b className="text-white">{payFlow ? formatRp(payFlow.amountTotal) : formatRp(licenseFee)}</b> via QRIS —
                  <b className="text-emerald-300"> akun aktif + lisensi 30 hari begitu pembayaran masuk</b>, tidak perlu konfirmasi admin.
                </p>
                {payFlow?.channel === 'PAYGATEME' ? (
                  <div className="mb-3 flex flex-col items-center gap-2">
                    {pgmQrDataUrl ? (
                      <img src={pgmQrDataUrl} alt="QRISGate" className="rounded-xl bg-white p-2" width={220} height={220} />
                    ) : payFlow.qrisPayload ? (
                      <code className="block max-w-full break-all rounded-lg bg-white/[0.04] p-2 text-[10px] text-white/60">{payFlow.qrisPayload}</code>
                    ) : null}
                    <p className="text-center text-[10px] text-white/40">QRIS PayGateMe — bayar TEPAT nominal di atas dengan GoPay/ShopeePay/aplikasi QRIS apa pun.</p>
                  </div>
                ) : (
                  <>
                    <VelianpayCheckoutButton url={payFlow?.checkoutUrl} payable={payFlow?.amountTotal ?? null} image={payFlow?.qrisImage} expiresAt={payFlow?.checkoutExpiresAt} />
                    {!payFlow?.qrisImage && (
                      <QrisPanel amountLabel={`Lisensi Aktivasi — ${formatRp(payFlow ? payFlow.amountTotal : licenseFee)}`} exactAmount={payFlow?.amountTotal} onRetry={retryQris} retrying={qrRetrying} />
                    )}
                  </>
                )}
                <div className="mb-3 flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
                  <span className="text-xs text-white/50">Biaya lisensi (30 hari)</span>
                  <span className="text-sm font-bold text-emerald-300">{payFlow ? formatRp(payFlow.amountTotal) : formatRp(licenseFee)}</span>
                </div>
                <label className="mb-1 block text-[11px] text-white/50">Catatan (opsional)</label>
                <textarea value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="mis. Pembayaran atas nama Koko, jam 14:30" rows={2} className="mb-3 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white placeholder:text-white/25 outline-none focus:border-emerald-400/50 focus:ring-2 focus:ring-emerald-400/20" />
                <p className="mb-2 text-center text-[10px] text-white/35">Cadangan saja — akun sudah otomatis aktif tanpa konfirmasi WA.</p>
                <button type="submit" className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#25D366] to-[#128C7E] py-2 text-xs font-semibold text-white/80 transition hover:-translate-y-0.5">
                  <MessageCircle className="h-3.5 w-3.5" /> Konfirmasi via WhatsApp (cadangan)
                </button>
              </form>
              )}

              {proActive || addonLinked ? null : (
                <>
                  <Link to="/register-status" className="mb-2 block w-full rounded-xl border border-white/12 bg-white/[0.04] px-4 py-2.5 text-center text-sm font-semibold text-white/85 transition hover:bg-white/[0.08]">Cek Status Pendaftaran</Link>
                  <Link to="/login" className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0066FF] via-[#00C6FF] to-[#8B5CF6] px-4 py-2.5 text-sm font-bold text-white shadow-[0_0_28px_rgba(0,102,255,0.45)] transition hover:-translate-y-0.5">Masuk <ArrowRight className="h-4 w-4" /></Link>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#050816] text-white grid lg:grid-cols-[1.1fr_1fr]">
      {heroLeft}
      <div className="relative flex items-center justify-center p-4 sm:p-8" style={{ background: 'radial-gradient(800px 500px at 70% 20%, rgba(0,168,255,0.12), transparent 60%), #050816' }}>
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center justify-center lg:hidden">
            <img src="/landing/arkx-logo-brand.webp" alt="ARKXMotion Studio" className="h-10 w-auto object-contain drop-shadow-[0_0_18px_rgba(0,168,255,0.45)]" />
          </div>

          <div className="rounded-[24px] border border-cyan-400/15 bg-[#0B1526]/80 p-6 shadow-[0_0_60px_rgba(0,168,255,0.12)] backdrop-blur-md sm:backdrop-blur-xl sm:p-8">
            <div className="mb-5">
              <h2 className="flex items-center gap-2 text-[22px] font-black italic tracking-tight"><UserPlus className="h-5 w-5 text-cyan-300" /> Buat <span className="bg-gradient-to-r from-[#00A8FF] to-cyan-300 bg-clip-text text-transparent">Akun</span></h2>
              <p className="mt-1 text-[13px] leading-relaxed text-white/50">Pembuatan akun gratis. Aktivasi lewat lisensi bulanan {formatRp(licenseFee)} per 30 hari; token generate dibeli terpisah sesuai pemakaian. Setelah membuat akun, lanjutkan pembayaran lisensi.</p>
            </div>

            <div className="mb-5 flex items-center gap-3 rounded-2xl border border-purple-400/25 bg-gradient-to-br from-[#7B2FFF]/15 to-[#8B5CF6]/10 p-3.5">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#7B2FFF] to-[#B44DFF] shadow-[0_0_20px_rgba(123,47,255,0.4)]"><KeyRound className="h-5 w-5 text-white" /></div>
              <div className="min-w-0 flex-1">
                <div className="text-[9px] font-black uppercase tracking-[0.22em] text-purple-300">Lisensi Bulanan — Member Baru</div>
                <div className="mt-0.5 text-[22px] font-black text-white leading-none">{formatRp(licenseFee)}<span className="text-[12px] font-bold text-white/50"> /30 hari</span></div>
                <div className="mt-1 text-[11px] leading-tight text-white/50">Pembayaran pertama mengaktifkan akun + semua fitur AI selama 30 hari. Perpanjang bulanan untuk tetap aktif.</div>
              </div>
            </div>

            {error && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/10 p-3 text-[13px] text-red-300"><AlertCircle className="h-4 w-4 flex-shrink-0" /> {error}</div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="name" className="mb-1.5 block text-[13px] font-semibold text-white/70">Nama</label>
                <div className="relative"><User className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" /><input id="name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama kamu" required className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-3 pl-10 pr-4 text-sm text-white placeholder:text-white/25 outline-none backdrop-blur transition focus:border-cyan-400/50 focus:bg-white/[0.07] focus:ring-2 focus:ring-cyan-400/25" /></div>
              </div>
              <div>
                <label htmlFor="email" className="mb-1.5 block text-[13px] font-semibold text-white/70">Email</label>
                <div className="relative"><Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" /><input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-3 pl-10 pr-4 text-sm text-white placeholder:text-white/25 outline-none backdrop-blur transition focus:border-cyan-400/50 focus:bg-white/[0.07] focus:ring-2 focus:ring-cyan-400/25" /></div>
              </div>
              <div>
                <label htmlFor="password" className="mb-1.5 block text-[13px] font-semibold text-white/70">Kata sandi</label>
                <div className="relative"><Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" /><input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 8 karakter" required minLength={8} className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-3 pl-10 pr-4 text-sm text-white placeholder:text-white/25 outline-none backdrop-blur transition focus:border-cyan-400/50 focus:bg-white/[0.07] focus:ring-2 focus:ring-cyan-400/25" /></div>
              </div>
              <div>
                <label htmlFor="confirmPassword" className="mb-1.5 block text-[13px] font-semibold text-white/70">Ulangi kata sandi</label>
                <div className="relative"><Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" /><input id="confirmPassword" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Ulangi kata sandi" required minLength={8} className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-3 pl-10 pr-4 text-sm text-white placeholder:text-white/25 outline-none backdrop-blur transition focus:border-cyan-400/50 focus:bg-white/[0.07] focus:ring-2 focus:ring-cyan-400/25" /></div>
              </div>
              <div>
                <label htmlFor="referralCode" className="mb-1.5 block text-[13px] font-semibold text-white/70">Kode Referral <span className="font-normal text-white/35">(opsional)</span></label>
                <div className="relative"><Gift className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" /><input id="referralCode" type="text" value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} placeholder="ARKX-XXXXXX" maxLength={32} autoComplete="off" className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-3 pl-10 pr-4 text-sm uppercase tracking-wider text-white placeholder:text-white/25 placeholder:normal-case placeholder:tracking-normal outline-none backdrop-blur transition focus:border-cyan-400/50 focus:bg-white/[0.07] focus:ring-2 focus:ring-cyan-400/25" /></div>
                <p className="mt-1.5 text-[11px] text-white/35">Diisi otomatis kalau kamu membuka link afiliasi teman.</p>
              </div>
              <button type="submit" disabled={isLoading} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0066FF] via-[#00C6FF] to-[#8B5CF6] py-3 text-sm font-bold text-white shadow-[0_0_28px_rgba(0,102,255,0.45)] transition-all hover:-translate-y-0.5 hover:shadow-[0_0_44px_rgba(0,198,255,0.6)] disabled:opacity-50">
                <UserPlus className="h-4 w-4" /> {isLoading ? 'Membuat akun…' : 'Buat akun & lanjut ke Lisensi'}
              </button>
            </form>

            <div className="mt-5 border-t border-white/5 pt-4 text-center text-[13px] text-white/50">
              Sudah punya akun? <Link to="/login" className="font-semibold text-cyan-300 hover:text-cyan-200">Masuk</Link>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-center gap-5 text-[10px] text-white/35">
            <span className="flex items-center gap-1"><ShieldCheck className="h-3 w-3 text-emerald-400" /> Aman & Terenkripsi</span>
            <span className="flex items-center gap-1"><Zap className="h-3 w-3 text-amber-400" /> Siap dalam 2 menit</span>
          </div>
        </div>
      </div>
    </div>
  )
}
