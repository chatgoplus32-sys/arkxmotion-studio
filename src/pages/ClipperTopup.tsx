import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, ProgressBar } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { Wallet, Clock, CheckCircle, XCircle, ExternalLink, Infinity as InfinityIcon, Sparkles } from 'lucide-react'
import { adminWhatsappLink, formatRp, recreateVelianpayQris } from '@/lib/payment'
import { QrisPanel, VelianpayCheckoutButton } from '@/components/QrisPayment'
import { PromoCodeField } from '@/components/PromoCodeField'
import {
  fetchClipperWallet, fetchClipperTopups, submitClipperTopup, formatClipperWib,
  CLIPPER_PRESET_FALLBACKS, CLIPPER_MIN_TOPUP_FALLBACK, CLIPPER_MAX_TOPUP_FALLBACK, CLIPPER_UNLIMITED_FALLBACK,
  type ClipperCheckout, type ClipperTopup, type ClipperUnlimitedPackage,
} from '@/lib/clipperWallet'

const WHATSAPP_LINK = adminWhatsappLink('Halo saya ingin top up saldo Clipper')
const POLL_MS = 8000

export default function ClipperTopupPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)

  const [balance, setBalance] = useState(0)
  const [clipPrice, setClipPrice] = useState(700)
  const [presets, setPresets] = useState<number[]>(CLIPPER_PRESET_FALLBACKS)
  const [minTopup, setMinTopup] = useState(CLIPPER_MIN_TOPUP_FALLBACK)
  const [maxTopup, setMaxTopup] = useState(CLIPPER_MAX_TOPUP_FALLBACK)
  const [unlimited, setUnlimited] = useState({ active: false, expires_at: null as string | null, daily_quota: 0, used_today: 0, remaining_today: 0 })
  const [unlimitedPackages, setUnlimitedPackages] = useState<ClipperUnlimitedPackage[]>(CLIPPER_UNLIMITED_FALLBACK)
  const [serverKey, setServerKey] = useState<{ available: boolean; reason?: string } | null>(null)

  const [selectedAmount, setSelectedAmount] = useState<number>(CLIPPER_PRESET_FALLBACKS[0])
  const [customAmount, setCustomAmount] = useState('')
  const [promoCode, setPromoCode] = useState('')
  const [proofNote, setProofNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [topups, setTopups] = useState<ClipperTopup[]>([])
  const [submitted, setSubmitted] = useState<ClipperTopup | null>(null)
  const [velianpay, setVelianpay] = useState<ClipperCheckout | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  const [step, setStep] = useState<'select' | 'pay' | 'confirm'>('select')

  const amount = customAmount ? parseInt(customAmount, 10) : selectedAmount
  const amountValid = Number.isInteger(amount) && amount >= minTopup && amount <= maxTopup
  const unlimitedPkg = unlimitedPackages[0] || CLIPPER_UNLIMITED_FALLBACK[0]

  const fetchWallet = useCallback(async () => {
    if (!token) return
    const w = await fetchClipperWallet(token)
    if (!w) return
    setBalance(w.balance)
    setClipPrice(w.clip_price)
    setPresets(w.presets.length > 0 ? w.presets : CLIPPER_PRESET_FALLBACKS)
    setMinTopup(w.min_topup)
    setMaxTopup(w.max_topup)
    setUnlimited(w.unlimited)
    setUnlimitedPackages(w.unlimited_packages.length > 0 ? w.unlimited_packages : CLIPPER_UNLIMITED_FALLBACK)
    setServerKey(w.server_key)
  }, [token])

  const fetchTopups = useCallback(async () => {
    if (!token) return
    const data = await fetchClipperTopups(token)
    if (!data) return
    setTopups(data.topups)
    setUnlimited(data.unlimited)
  }, [token])

  useEffect(() => { void fetchWallet(); void fetchTopups() }, [fetchWallet, fetchTopups])

  const adaPending = topups.some((t) => t.status === 'pending')
  useEffect(() => {
    if (!adaPending && step === 'select') return
    const timer = setInterval(() => { void fetchWallet(); void fetchTopups() }, POLL_MS)
    return () => clearInterval(timer)
  }, [adaPending, step, fetchWallet, fetchTopups])

  const goPay = (topup: ClipperTopup, checkout: ClipperCheckout | null, message: string) => {
    setSubmitted(topup)
    setVelianpay(checkout)
    addToast(message, 'success')
    setStep('pay')
    void fetchTopups()
  }

  const handleTopupBalance = async () => {
    if (!token) return
    if (!amountValid) {
      addToast(`Nominal harus antara ${formatRp(minTopup)} dan ${formatRp(maxTopup)}`, 'error')
      return
    }
    setLoading(true)
    try {
      const { topup, velianpay: checkout } = await submitClipperTopup(token, { amount, proof_note: proofNote, promo_code: promoCode })
      goPay(topup, checkout, `Top up ${formatRp(amount)} diajukan`)
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Gagal mengajukan top up', 'error')
    }
    setLoading(false)
  }

  const handleBuyUnlimited = async () => {
    if (!token) return
    setLoading(true)
    try {
      const { topup, velianpay: checkout } = await submitClipperTopup(token, { kind: 'unlimited', package_slug: unlimitedPkg.slug, proof_note: proofNote })
      goPay(topup, checkout, unlimited.active ? 'Perpanjangan Unlimited diajukan' : 'Paket Unlimited diajukan')
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Gagal mengajukan paket', 'error')
    }
    setLoading(false)
  }

  const statusDiajukan = submitted ? topups.find((t) => t.id === submitted.id)?.status ?? submitted.status : null
  const lunas = statusDiajukan === 'approved'

  // Lunas terdeteksi polling (tanpa klik apa pun) → pindah otomatis ke layar konfirmasi.
  useEffect(() => {
    if (lunas && step === 'pay') setStep('confirm')
  }, [lunas, step])

  const handleRetryQris = async () => {
    if (!token || !submitted || qrRetrying) return
    setQrRetrying(true)
    const bp = await recreateVelianpayQris(token, 'clipper_topup', submitted.id)
    setQrRetrying(false)
    if (bp) {
      setVelianpay(bp)
      addToast('QRISGate siap — bayar sesuai nominal', 'success')
    } else {
      addToast('QRISGate masih gagal disiapkan — coba lagi', 'error')
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved': return <Badge variant="success"><CheckCircle className="mr-1 h-3 w-3" /> Disetujui</Badge>
      case 'rejected': return <Badge variant="destructive"><XCircle className="mr-1 h-3 w-3" /> Ditolak</Badge>
      default: return <Badge variant="warning"><Clock className="mr-1 h-3 w-3" /> Pending</Badge>
    }
  }

  const unlimitedQuotaPct = unlimited.daily_quota > 0 ? Math.round((unlimited.used_today / unlimited.daily_quota) * 100) : 0

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="Clipper"
        title="Top Up &"
        highlight="Unlimited"
        desc={`Isi saldo Clipper (${formatRp(clipPrice)}/klip) atau aktifkan Paket Unlimited Harian.`}
      />

      {/* Saldo & unlimited aktif */}
      <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/5 p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-primary/10">
            <Wallet className="h-6 w-6 text-primary" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Saldo Clipper</div>
            <div className="text-2xl font-bold tabular-nums">{formatRp(balance)}</div>
          </div>
          <div className="ml-auto text-right text-[11px] text-muted-foreground">
            <div>Tarif render: <b className="text-foreground tabular-nums">{formatRp(clipPrice)}/klip</b></div>
            <div>Analisis: <b className="text-foreground">Gratis</b></div>
          </div>
        </div>
        <div className="mt-3 text-[11px] leading-relaxed">
          {serverKey?.available ? (
            <span className="text-emerald-500">✓ Kunci server siap — render langsung jalan tanpa API key sendiri.</span>
          ) : (
            <span className="text-muted-foreground">{serverKey?.reason || 'Kunci server Clipper belum siap — hubungi admin.'}</span>
          )}
        </div>

        {unlimited.active && (
          <div className="mt-3 rounded-xl border border-success/30 bg-success/10 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="success"><InfinityIcon className="mr-1 h-3 w-3" /> Unlimited Harian Aktif</Badge>
              <span className="text-[11px] text-muted-foreground">s/d {formatClipperWib(unlimited.expires_at)} WIB</span>
            </div>
            <div className="mt-2 text-[11px] tabular-nums text-muted-foreground">
              Terpakai {unlimited.used_today} / {unlimited.daily_quota} klip · Sisa {unlimited.remaining_today} klip hari ini
            </div>
            <ProgressBar value={unlimitedQuotaPct} className="mt-1.5" />
          </div>
        )}
      </div>

      {step === 'select' && (
        <div className="space-y-4">
          <Section title="Paket Unlimited Harian" sub="Render gratis sampai kuota harian habis">
            <div className="flex flex-col justify-between gap-4 rounded-xl border-2 border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center">
              <div>
                <Badge variant="warning">Hemat Harian</Badge>
                <div className="mt-2 font-semibold">{unlimitedPkg.label}</div>
                <div className="text-lg font-bold tabular-nums">{formatRp(unlimitedPkg.price)}</div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Gratis hingga {unlimitedPkg.dailyQuota} klip/hari selama {unlimitedPkg.days * 24} jam. Lewat kuota kembali tarif normal.
                </p>
              </div>
              <Button onClick={handleBuyUnlimited} disabled={loading || !token} className="min-h-[44px] shrink-0">
                {loading ? 'Memproses…' : unlimited.active ? `Perpanjang Unlimited — ${formatRp(unlimitedPkg.price)}` : `Aktifkan Unlimited — ${formatRp(unlimitedPkg.price)}`}
              </Button>
            </div>
            {unlimited.active && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Paket masih aktif. Membeli lagi akan <b className="text-foreground">menumpuk</b> masa berlaku dari tanggal berakhir terjauh.
              </p>
            )}
          </Section>

          <Section title="Top Up Saldo Clipper" sub={`Minimal ${formatRp(minTopup)} · Maksimal ${formatRp(maxTopup)}`}>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {presets.map((n) => {
                const active = selectedAmount === n && !customAmount
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => { setSelectedAmount(n); setCustomAmount('') }}
                    className={`min-h-[44px] rounded-xl border-2 p-4 text-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/30'
                    }`}
                  >
                    <div className="text-lg font-bold tabular-nums">{formatRp(n)}</div>
                    <div className="mt-0.5 text-[10px] tabular-nums text-muted-foreground">≈ {Math.floor(n / clipPrice)} klip</div>
                  </button>
                )
              })}
            </div>

            <div className="mb-4">
              <Label htmlFor="clipper-nominal">Atau nominal lain</Label>
              <Input
                id="clipper-nominal"
                type="number"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder={`Min ${formatRp(minTopup)} — maks ${formatRp(maxTopup)}`}
                error={!!customAmount && !amountValid}
                className="mt-1.5 min-h-[44px] tabular-nums"
              />
              {customAmount && !amountValid && (
                <p className="mt-1 text-[11px] text-destructive">
                  {amount < minTopup ? `Minimal top up ${formatRp(minTopup)}` : `Maksimal top up ${formatRp(maxTopup)}`}
                </p>
              )}
            </div>

            <PromoCodeField provider="clipper" amount={amount} code={promoCode} onCodeChange={setPromoCode} />
          <Button onClick={handleTopupBalance} disabled={loading || !token} loading={loading} className="min-h-[44px] w-full">
              {loading ? 'Memproses…' : `Top Up Saldo — ${formatRp(Number.isInteger(amount) ? amount : 0)}`}
            </Button>
            <p className="mt-2 text-center text-[11px] text-muted-foreground">Render gagal otomatis direfund ke saldo.</p>
          </Section>
        </div>
      )}

      {step === 'pay' && (
        <Section title="Pembayaran via QRISGate" sub="Nominal TEPAT & terverifikasi otomatis">
          <VelianpayCheckoutButton url={velianpay?.checkout_url} payable={velianpay?.payable_amount} image={velianpay?.qris_image} expiresAt={velianpay?.expires_at} refTable="clipper_topup" refId={submitted?.id} />

          {!(velianpay?.checkout_url || velianpay?.qris_image) && (
            <QrisPanel
              amountLabel={submitted?.kind === 'unlimited' ? unlimitedPkg.label : formatRp(Number.isInteger(amount) ? amount : 0)}
              exactAmount={submitted?.amount_total ?? undefined}
              onRetry={handleRetryQris}
              retrying={qrRetrying}
            />
          )}

          <div className="mb-4">
            <Label htmlFor="clipper-note">Catatan (opsional)</Label>
            <Input
              id="clipper-note"
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Contoh: an. Ahmad"
              className="mt-1.5 min-h-[44px]"
            />
          </div>

          <Button variant="outline" onClick={() => setStep('select')} className="min-h-[44px] w-full">Kembali</Button>

          <div className="mt-4 text-center">
            <a href={WHATSAPP_LINK} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm text-emerald-500 hover:underline">
              <ExternalLink className="h-4 w-4" /> Hubungi Admin via WhatsApp
            </a>
          </div>
        </Section>
      )}

      {step === 'confirm' && (
        <Section
          title={lunas ? 'Pembayaran Terverifikasi' : 'Menunggu Pembayaran'}
          sub={lunas ? 'Saldo / paket Unlimited Clipper sudah aktif' : 'Verifikasi berjalan otomatis — halaman ini memperbarui sendiri'}
        >
          <div className="py-8 text-center" aria-live="polite">
            <div className="mb-4 text-5xl">{lunas ? '✅' : '⏳'}</div>
            <div className="mb-2 text-lg font-medium">{lunas ? 'Pembayaran Terverifikasi' : 'Menunggu Pembayaran Masuk'}</div>
            <div className="mb-4 text-sm text-muted-foreground">
              {lunas
                ? 'Saldo / paket Unlimited Clipper sudah aktif dan siap dipakai.'
                : 'Pembayaran diverifikasi otomatis dari QRIS/notifikasi bank — saldo masuk sendiri beberapa menit setelah bayar.'}
              <br />Kalau sudah lebih dari 15 menit belum masuk, hubungi admin via WhatsApp.
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <Link to="/tools/clipper">
                <Button className="min-h-[44px]"><Sparkles className="h-4 w-4" /> Mulai Pakai Clipper →</Button>
              </Link>
              <Button variant="outline" onClick={() => { setStep('select'); void fetchWallet(); void fetchTopups() }} className="min-h-[44px]">
                {lunas ? 'Lihat Saldo' : 'Kembali ke Top Up'}
              </Button>
            </div>
            {!lunas && (
              <div className="mt-4">
                <a href={WHATSAPP_LINK} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-emerald-500/10 px-4 py-2 text-sm font-medium text-emerald-500 transition hover:bg-emerald-500/20">
                  <ExternalLink className="h-4 w-4" /> Konfirmasi via WhatsApp
                </a>
              </div>
            )}
          </div>
        </Section>
      )}

      {topups.length > 0 && (
        <Section title="Riwayat Top Up">
          <div className="space-y-2">
            {topups.slice(0, 10).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/30 p-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {t.kind === 'unlimited' ? 'Unlimited 1 Hari' : 'Top Up Saldo'}{' '}
                    <span className="font-normal tabular-nums text-muted-foreground">· {formatRp(t.amount_total ?? t.amount)}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">{formatClipperWib(t.created_at, true)} WIB</div>
                  {t.admin_note && <div className="truncate text-[11px] italic text-muted-foreground">{t.admin_note}</div>}
                </div>
                {getStatusBadge(t.status)}
              </div>
            ))}
          </div>
        </Section>
      )}
    </PageContent>
  )
}
