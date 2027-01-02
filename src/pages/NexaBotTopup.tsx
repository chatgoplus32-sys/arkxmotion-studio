import { useState, useEffect, useCallback, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { Clock, CheckCircle, XCircle, ExternalLink, Infinity as InfinityIcon, Gem, Coins, AlertTriangle, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  PREMIUM_MODEL_TARIFFS,
  estimatePremiumGenerates,
  formatCredit,
  buildTopupSummary,
  historyKindLabel,
  type TopupKind,
} from '@/pages/nexabot-topup/topupGuide'
import { adminWhatsappLink, formatRp, recreateVelianpayQris } from '@/lib/payment'
import { QrisPanel, VelianpayCheckoutButton } from '@/components/QrisPayment'
import { PromoCodeField } from '@/components/PromoCodeField'
import {
  fetchNexabotWallet,
  nexabotRemainingLabel,
  premiumCreditStatusLabel,
  nexavidsPackageStatusLabel,
  nexabotUnlimitedSuccessRemark,
  isBoosterPackage,
  isNexavidsPackage,
  NEXABOT_BOOSTER_COMING_SOON,
  NEXABOT_BOOSTER_COMING_SOON_NOTE,
  NEXABOT_PACKAGE_FALLBACKS,
  NEXABOT_PRICE_FALLBACK,
  NEXAVIDS_PREMIUM_PACK_FALLBACKS,
  type NexabotWallet,
} from '@/lib/nexabotWallet'

const NOMINALS = [10000, 15000, 20000, 25000, 50000, 100000]

interface Topup {
  id: number
  amount: number
  status: 'pending' | 'approved' | 'rejected'
  kind: 'balance' | 'unlimited'
  days: number
  /** Jumlah Premium Credit untuk baris premium (nexavids_*), 0 untuk lainnya. */
  credits?: number
  /** Varian paket yang dibeli (mist. unlimited_monthly) — kosong di data lama. */
  package_slug?: string
  expires_at: string | null
  proof_note: string
  admin_note: string
  created_at: string
  /** Nominal bayar tepat (amount + kode unik) — diisi server saat pengajuan. */
  unique_code?: number | null
  amount_total?: number | null
}

export default function NexaBotTopupPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [selectedAmount, setSelectedAmount] = useState<number>(10000)
  const [customAmount, setCustomAmount] = useState('')
  const [promoCode, setPromoCode] = useState('')
  const [proofNote, setProofNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [topups, setTopups] = useState<Topup[]>([])
  const [mode, setMode] = useState<'balance' | 'package' | 'premium'>('balance')
  // Di dalam jalur Premium: beli Premium Credit per kredit, ATAU Unlimited
  // Premium NexaVids harian. Sengaja dipisah dari Paket Unlimited ARKX
  // Nxbot (Omni Flash dll) supaya member tidak bingung campur paket.
  const [premiumChoice, setPremiumChoice] = useState<'credit' | 'unlimited'>('credit')
  const [selectedPremiumSlug, setSelectedPremiumSlug] = useState('nexavids_10')
  const [step, setStep] = useState<'select' | 'pay' | 'confirm'>('select')
  const [submitted, setSubmitted] = useState<Topup | null>(null)
  const [velianpay, setVelianpay] = useState<{ checkout_url?: string; payable_amount?: number; qris_image?: string; expires_at?: string | null } | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  // Varian paket yang sedang dipilih user (Mingguan/Bulanan/Tahunan).
  const [selectedSlug, setSelectedSlug] = useState<string>(NEXABOT_PACKAGE_FALLBACKS[0].slug)
  // Pengaman salah pilih: member harus menyatakan paham jenis yang dibeli
  // sebelum pengajuan pembayaran dibuat.
  const [paham, setPaham] = useState(false)

  const API = '/api/nexabot'
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token])

  const packages = wallet?.packages?.length ? wallet.packages : NEXABOT_PACKAGE_FALLBACKS
  // Paket Unlimited ARKX Nxbot (Omni Flash dll) — tanpa NexaVids.
  const paketNxbot = packages.filter((p) => !isNexavidsPackage(p.slug))
  const nexavidsPkg = packages.find((p) => isNexavidsPackage(p.slug))
    || NEXABOT_PACKAGE_FALLBACKS.find((p) => isNexavidsPackage(p.slug))!
  const pkg = mode === 'premium' && premiumChoice === 'unlimited'
    ? nexavidsPkg
    : paketNxbot.find((p) => p.slug === selectedSlug) || paketNxbot[0] || packages[0]
  const unlimited = wallet?.unlimited
  // Premium Booster (ber-scope) membebaskan Omni + GPT Image;
  // server yang memutus tagihan, halaman ini hanya memisahkan label & antrian
  // per kelas.
  const boosterPass = wallet?.booster_unlimited
  const nexavidsPass = wallet?.nexavids_unlimited
  const sedangBooster = isBoosterPackage(pkg.slug)
  const sedangNexavids = mode === 'premium' && premiumChoice === 'unlimited'
  const namaPaketIni = sedangNexavids
    ? `Unlimited Premium NexaVids 2.0 · ${pkg.days} hari`
    : sedangBooster
      ? `Premium Booster · ${pkg.days} hari`
      : `Unlimited ${pkg.label} · ${pkg.days} Hari`
  const premiumPacks = wallet?.premium_packs?.length ? wallet.premium_packs : NEXAVIDS_PREMIUM_PACK_FALLBACKS
  const premiumPack = premiumPacks.find((p) => p.slug === selectedPremiumSlug) || premiumPacks[0]
  const premiumCredits = wallet?.premium_credits ?? 0
  const pendingPremium = topups.some((t) => t.status === 'pending' && String(t.package_slug || '').startsWith('nexavids_'))
  const amount = mode === 'package' || sedangNexavids ? pkg.price : mode === 'premium' ? premiumPack.price : customAmount ? parseInt(customAmount, 10) || 0 : selectedAmount
  // Antrian dihitung per kelas, sama seperti aturan server: pengajuan Bulanan
  // yang belum di-approve tidak boleh menyembunyikan tombol Beli Booster.
  const ringkasan = buildTopupSummary({
    kind: sedangNexavids ? 'package' : mode,
    price: amount,
    amount,
    days: pkg.days,
    credits: premiumPack.credits,
    packageLabel: pkg.label,
    booster: sedangBooster,
    nexavids: sedangNexavids,
    pricePerGenerate: wallet?.price ?? NEXABOT_PRICE_FALLBACK,
  })
  const pendingPackage = topups.some(
    (t) => t.kind === 'unlimited' && t.status === 'pending'
      && (sedangNexavids
        ? isNexavidsPackage(t.package_slug)
        : sedangBooster
          ? isBoosterPackage(t.package_slug)
          : !isBoosterPackage(t.package_slug) && !isNexavidsPackage(t.package_slug)),
  )

  const fetchBalance = useCallback(async () => {
    if (!token) return
    const data = await fetchNexabotWallet(token)
    if (data) {
      setWallet(data)
      // Varian pilihan bisa hilang kalau admin mengganti katalog paket.
      setSelectedSlug((prev) => (data.packages.some((p) => p.slug === prev) ? prev : data.packages[0]?.slug || prev))
    }
  }, [token])

  const fetchTopups = useCallback(async () => {
    try {
      const res = await fetch(`${API}/topups/mine`, { headers })
      const data = await res.json()
      setTopups(data.topups || [])
    } catch (e) { console.warn('[NexaBotTopup] Failed to fetch topups:', e) }
  }, [headers])

  useEffect(() => {
    fetchBalance()
    fetchTopups()
  }, [fetchBalance, fetchTopups])

  // Auto-refresh: begitu pembayaran diverifikasi otomatis (PayGateMe /
  // notifikasi bank), saldo/paket & status baris berubah tanpa reload
  // halaman. Polling hanya jalan selama ada yang menunggu — begitu lunas,
  // berhenti.
  const adaPending = topups.some((t) => t.status === 'pending')
  useEffect(() => {
    if (!adaPending && step === 'select') return
    const timer = setInterval(() => {
      fetchBalance()
      fetchTopups()
    }, 3000)
    return () => clearInterval(timer)
  }, [adaPending, step, fetchBalance, fetchTopups])

  // Status baris yang sedang dibayar, dilihat ulang dari daftar terbaru
  // (di-update polling) supaya layar konfirmasi ikut berubah saat lunas.
  const statusDiajukan = submitted ? topups.find((t) => t.id === submitted.id)?.status ?? submitted.status : null
  const lunas = statusDiajukan === 'approved'
  // Begitu pembayaran lunas, tarik ulang saldo/paket supaya angka yang
  // dilihat member langsung yang terbaru (Premium Credit / paket aktif).
  useEffect(() => {
    if (lunas) { fetchBalance(); fetchTopups() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lunas])

  const submit = async (endpoint: 'topup' | 'package' | 'premium-topup') => {
    if (endpoint === 'package' && sedangBooster && NEXABOT_BOOSTER_COMING_SOON) {
      addToast(NEXABOT_BOOSTER_COMING_SOON_NOTE, 'info')
      return
    }
    if (endpoint === 'topup' && amount < (wallet?.min_topup ?? 10000)) {
      addToast(`Minimal topup ${formatRp(wallet?.min_topup ?? 10000)}`, 'error')
      return
    }
    setLoading(true)
    try {
      const res = await fetch(`${API}/${endpoint}`, {
        method: 'POST',
        headers,
        // Nominal paket ditentukan server dari varian (slug) yang dipilih —
        // klien tidak mengirim `amount` untuk pembelian paket.
        body: JSON.stringify(
          endpoint === 'package'
            ? { slug: pkg.slug, proof_note: proofNote }
            : endpoint === 'premium-topup'
              ? { slug: premiumPack.slug, proof_note: proofNote }
              : { amount, proof_note: proofNote, promo_code: promoCode },
        ),
      })
      const data = await res.json()
      if (res.ok) {
        // Simpan baris yang diajukan — amount_total (nominal + kode unik)
        // inilah yang kamu bayar dan yang dicocokkan parser email.
        setSubmitted(data.topup || data.package || null)
        setVelianpay(data.velianpay || null)
        addToast(
          endpoint === 'package'
            ? `Paket ${pkg.label} ${pkg.days} hari diajukan — ${formatRp(pkg.price)}`
            : endpoint === 'premium-topup'
              ? `${premiumPack.credits} Premium Credit diajukan — ${formatRp(premiumPack.price)}`
              : `Topup ${formatRp(amount)} diajukan`,
          'success',
        )
        setStep('confirm')
        fetchTopups()
        fetchBalance()
      } else {
        addToast(data.error || 'Gagal', 'error')
      }
    } catch {
      addToast('Network error', 'error')
    }
    setLoading(false)
  }

  const startPremium = (slug: string) => {
    setSelectedPremiumSlug(slug)
    setPremiumChoice('credit')
    setMode('premium')
    setProofNote('')
    setPaham(false)
    setStep('pay')
  }

  const startPackage = (slug: string) => {
    if (isBoosterPackage(slug) && NEXABOT_BOOSTER_COMING_SOON) {
      addToast(NEXABOT_BOOSTER_COMING_SOON_NOTE, 'info')
      return
    }
    setSelectedSlug(slug)
    if (isNexavidsPackage(slug)) {
      setPremiumChoice('unlimited')
      setMode('premium')
    } else {
      setMode('package')
    }
    setProofNote('')
    setPaham(false)
    setStep('pay')
  }

  // Checkout PayGateMe gagal dibuat (jaringan/API)? Siapkan ulang untuk baris
  // yang sama — tanpa mengajukan top up baru dan tanpa QRIS statis lama.
  const handleRetryQris = async () => {
    if (!token || !submitted || qrRetrying) return
    setQrRetrying(true)
    const bp = await recreateVelianpayQris(token, 'nexabot_topup', submitted.id)
    setQrRetrying(false)
    if (bp) {
      setVelianpay(bp)
      addToast('QRIS PayGateMe siap — bayar sesuai nominal', 'success')
    } else {
      addToast('QRIS PayGateMe masih gagal disiapkan — coba lagi', 'error')
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved': return <Badge variant="success"><CheckCircle className="h-3 w-3 mr-1" /> Berhasil</Badge>
      case 'rejected': return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Ditolak</Badge>
      default: return <Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Menunggu pembayaran</Badge>
    }
  }

  const formatDate = (value: string | null) => {
    if (!value) return '-'
    const iso = value.includes('T') ? value : value.replace(' ', 'T') + 'Z'
    const d = new Date(iso)
    if (!Number.isFinite(d.getTime())) return value
    return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })
  }

  const waLink = adminWhatsappLink(
    mode === 'package' || sedangNexavids
      ? `Halo admin, saya ingin beli ${namaPaketIni} (${formatRp(pkg.price)})`
      : mode === 'premium'
        ? `Halo admin, saya ingin beli Premium Credit ${premiumPack.credits} kredit (${formatRp(premiumPack.price)})`
        : `Halo admin, saya ingin top up saldo ARKX Nxbot ${formatRp(amount)}`,
  )

  const jenisKartu: Array<{
    kind: TopupKind
    icon: React.ReactNode
    judul: string
    untuk: string
    contoh: string
    status: string
  }> = [
    {
      kind: 'balance',
      icon: <Coins className="h-6 w-6" />,
      judul: 'Saldo Rupiah',
      untuk: 'Bayar per generate. Cocok kalau generate sesekali.',
      contoh: `Generate reguler ${formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/kali; model premium juga bisa dibayar dari saldo ini sesuai tarifnya.`,
      status: `Saldo kamu sekarang: ${formatRp(wallet?.balance ?? 0)}`,
    },
    {
      kind: 'package',
      icon: <InfinityIcon className="h-6 w-6" />,
      judul: 'Unlimited ARKX Nxbot',
      untuk: 'Khusus model reguler ARKX Nxbot (Omni Flash 1.2, GPT Image, dll) tanpa potong saldo selama masa aktif.',
      contoh: 'Tidak termasuk model premium / ARKXVIDS 2.0 — itu ada di jalur Premium di bawah.',
      status: unlimited?.active
        ? `Aktif sampai ${formatDate(unlimited.expires_at)} (sisa ${nexabotRemainingLabel(unlimited)})`
        : boosterPass?.active
          ? `Premium Booster aktif sampai ${formatDate(boosterPass.expires_at)}`
          : 'Belum ada paket ARKX Nxbot aktif',
    },
    {
      kind: 'premium',
      icon: <Gem className="h-6 w-6" />,
      judul: 'Premium Credit & Unlimited NexaVids',
      untuk: 'Khusus model premium. Di dalam jalur ini pilih: beli Premium Credit per kredit, atau Unlimited Premium NexaVids 2.0 Rp15.000/hari.',
      contoh: 'Premium Credit hangus 48 jam. Unlimited NexaVids: ARKXVIDS 2.0 semua mode gratis selama masa aktif.',
      status: nexavidsPass?.active
        ? `${nexavidsPackageStatusLabel(wallet)} · Premium Credit ${premiumCreditStatusLabel(wallet)}`
        : `Premium Credit kamu: ${premiumCreditStatusLabel(wallet)}`,
    },
  ]

  const labelDibeli = submitted
    ? historyKindLabel(submitted)
    : ringkasan.title

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="ARKX Nxbot"
        title="Top Up &"
        highlight="Paket"
        desc="Tiga jalur terpisah, jangan dicampur: Saldo Rupiah, Unlimited ARKX Nxbot (Omni Flash dll), dan Premium Credit & Unlimited NexaVids (model premium)."
      />

      {/* Saldo terpisah per jenis */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-5">
        <div className="rounded-2xl border border-border bg-card/40 p-3 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Coins className="h-3.5 w-3.5" /> Saldo Rupiah</div>
          <div className="mt-1 text-lg sm:text-2xl font-bold">{formatRp(wallet?.balance ?? 0)}</div>
          <div className="text-[11px] text-muted-foreground">{formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate reguler</div>
        </div>
        <div className="rounded-2xl border border-border bg-card/40 p-3 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><InfinityIcon className="h-3.5 w-3.5" /> Unlimited ARKX Nxbot</div>
          <div className="mt-1 text-lg sm:text-2xl font-bold">{unlimited?.active ? 'Aktif' : boosterPass?.active ? 'Booster' : 'Tidak aktif'}</div>
          <div className="text-[11px] text-muted-foreground">
            {unlimited?.active
              ? `s/d ${formatDate(unlimited.expires_at)}`
              : boosterPass?.active
                ? `Booster s/d ${formatDate(boosterPass.expires_at)}`
                : 'Model reguler memotong saldo'}
          </div>
        </div>
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Gem className="h-3.5 w-3.5" /> Premium Credit</div>
          <div className="mt-1 text-lg sm:text-2xl font-bold text-primary">{formatCredit(premiumCredits)} <span className="text-sm font-medium">kredit</span></div>
          <div className="text-[11px] text-muted-foreground">
            {nexavidsPass?.active
              ? `♾️ ${nexavidsPackageStatusLabel(wallet)}`
              : premiumCredits > 0
                ? `Berlaku s/d ${formatDate(wallet?.premium_credit_expires_at ?? null)} · sisa ${wallet?.premium_credit_hours_left ?? 0} jam`
                : 'Kredit baru berlaku 48 jam (2 hari)'}
          </div>
        </div>
      </div>
      {wallet?.server_premium_credits !== undefined && (
        <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
          <b>Admin:</b> Premium Credit akun NexaBot server (upstream):{' '}
          {wallet.server_premium_credits
            ? <>{wallet.server_premium_credits.balance} cr{wallet.server_premium_credits.active
                ? ` · aktif s/d ${wallet.server_premium_credits.until ? formatDate(new Date(wallet.server_premium_credits.until).toISOString()) : '-'}`
                : ' · TIDAK aktif'} — top up di nexabot.id/credits#premium-credit sebelum habis.</>
            : 'gagal dimuat — upstream sedang lambat, refresh lagi sebentar.'}
        </div>
      )}

      {step === 'select' && (
        <>
          <Section title="1. Mau beli apa?" sub="Ketiganya berbeda dan tidak bisa saling menggantikan. Baca keterangan tiap kartu sebelum memilih.">
            <div className="grid gap-3">
              {jenisKartu.map((j) => {
                const aktif = mode === j.kind
                return (
                  <button
                    key={j.kind}
                    type="button"
                    onClick={() => setMode(j.kind)}
                    aria-pressed={aktif}
                    className={`flex gap-3 rounded-2xl border-2 p-4 text-left transition-all min-h-[88px] ${
                      aktif ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'
                    }`}
                  >
                    <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${aktif ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'}`}>
                      {j.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold">{j.judul}</span>
                        {aktif && <Badge variant="default">✓ Dipilih</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{j.untuk}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{j.contoh}</p>
                      <p className="mt-1 text-[11px] font-medium text-foreground">{j.status}</p>
                    </div>
                  </button>
                )
              })}
            </div>
          </Section>

          {mode === 'package' && (
            <Section title="2. Pilih Unlimited ARKX Nxbot" sub="Hanya model reguler ARKX Nxbot (Omni Flash 1.2, GPT Image, dll). ARKXVIDS 2.0 / model premium tidak termasuk — pilih jalur Premium Credit & Unlimited NexaVids di langkah 1.">
              <div className="grid sm:grid-cols-2 gap-3">
                {paketNxbot.map((p) => {
                  const selected = p.slug === pkg.slug
                  const booster = isBoosterPackage(p.slug)
                  const belumDijual = booster && NEXABOT_BOOSTER_COMING_SOON
                  return (
                    <button
                      key={p.slug}
                      type="button"
                      disabled={belumDijual}
                      onClick={() => setSelectedSlug(p.slug)}
                      aria-pressed={selected}
                      className={`rounded-xl border-2 p-4 text-left transition-all min-h-[96px] ${
                        belumDijual ? 'border-border opacity-60' : selected ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{booster ? 'Premium Booster' : `Unlimited ${p.label}`}</span>
                        <span className="text-[11px] text-muted-foreground">{p.days} hari</span>
                      </div>
                      <div className="mt-2 text-2xl font-bold text-primary">{formatRp(p.price)}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {booster ? 'Omni + GPT Image saja' : 'Semua model reguler ARKX Nxbot'}
                        {' · '}≈ {formatRp(Math.round(p.price / Math.max(1, p.days)))}/hari
                      </div>
                      <div className={`mt-2 text-[11px] font-medium ${belumDijual ? 'text-amber-500' : selected ? 'text-primary' : 'text-transparent'}`}>
                        {belumDijual ? 'Coming soon · belum dijual' : '✓ Dipilih'}
                      </div>
                    </button>
                  )
                })}
              </div>
              <div className="mt-3 rounded-xl border border-border bg-card/40 p-4 text-xs leading-relaxed text-muted-foreground">
                {sedangBooster ? (
                  <>Omni Flash 1.2 &amp; GPT Image tanpa batas selama masa berlaku. Music/TTS tetap {formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate dari saldo.</>
                ) : (
                  <>Generate model reguler tanpa potong saldo selama {pkg.days} hari. Saldo Rupiah tetap utuh. Beli lagi saat masih aktif, masa berlakunya ditumpuk.</>
                )}
                {' '}Model premium / ARKXVIDS 2.0 tetap berbayar lewat jalur Premium.
              </div>
              {pendingPackage ? (
                <div className="mt-3"><Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Ada pembelian paket sejenis yang menunggu pembayaran — selesaikan dulu di Riwayat bawah</Badge></div>
              ) : (
                <Button onClick={() => startPackage(pkg.slug)} className="mt-4 w-full min-h-[48px]">
                  Lanjut: {(sedangBooster ? boosterPass?.active : unlimited?.active) ? 'Perpanjang' : 'Beli'} {namaPaketIni} · {formatRp(pkg.price)}
                  <ArrowRight className="h-4 w-4 ml-1" />
                </Button>
              )}
            </Section>
          )}

          {mode === 'premium' && (
            <Section title="2. Premium: pilih Credit atau Unlimited NexaVids" sub="Jalur ini khusus model premium, terpisah dari Unlimited ARKX Nxbot (Omni Flash dll).">
              <div className="grid sm:grid-cols-2 gap-3 mb-4">
                <button
                  type="button"
                  onClick={() => setPremiumChoice('credit')}
                  aria-pressed={premiumChoice === 'credit'}
                  className={`rounded-xl border-2 p-4 text-left transition-all min-h-[96px] ${premiumChoice === 'credit' ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'}`}
                >
                  <div className="font-bold">💎 Premium Credit</div>
                  <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Beli kredit, potong per generate model premium (ARKXVIDS 2.0, HappyWAN, Seedance, Kling). Hangus 48 jam setelah lunas.
                  </div>
                  <div className={`mt-2 text-[11px] font-medium ${premiumChoice === 'credit' ? 'text-primary' : 'text-transparent'}`}>✓ Dipilih</div>
                </button>
                <button
                  type="button"
                  onClick={() => setPremiumChoice('unlimited')}
                  aria-pressed={premiumChoice === 'unlimited'}
                  className={`rounded-xl border-2 p-4 text-left transition-all min-h-[96px] ${premiumChoice === 'unlimited' ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'}`}
                >
                  <div className="font-bold">♾️ Unlimited Premium NexaVids 2.0</div>
                  <div className="mt-1 text-2xl font-bold text-primary">{formatRp(nexavidsPkg.price)}<span className="text-xs font-medium text-muted-foreground"> / {nexavidsPkg.days} hari</span></div>
                  <div className="text-xs leading-relaxed text-muted-foreground">
                    ARKXVIDS 2.0 semua mode tanpa batas, tanpa potongan Premium Credit selama masa aktif.
                    {nexavidsPass?.active ? ` Aktif s/d ${formatDate(nexavidsPass.expires_at)}.` : ''}
                  </div>
                  <div className={`mt-2 text-[11px] font-medium ${premiumChoice === 'unlimited' ? 'text-primary' : 'text-transparent'}`}>✓ Dipilih</div>
                </button>
              </div>

              {premiumChoice === 'unlimited' ? (
                <>
                  <div className="rounded-xl border border-border bg-card/40 p-4 text-xs leading-relaxed text-muted-foreground">
                    Selama paket aktif, Generate ARKXVIDS 2.0 (Text/Image/Video Reference/Extend/Generate Image) gratis tanpa batas.
                    Model premium lain (HappyWAN, Seedance, Kling) dan model reguler ARKX Nxbot tetap berbayar seperti biasa.
                    Beli lagi saat masih aktif, masa berlakunya ditumpuk.
                  </div>
                  {pendingPackage ? (
                    <div className="mt-3"><Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Ada pembelian Unlimited NexaVids yang menunggu pembayaran — selesaikan dulu di Riwayat bawah</Badge></div>
                  ) : (
                    <Button onClick={() => startPackage(nexavidsPkg.slug)} className="mt-4 w-full min-h-[48px]">
                      Lanjut: {nexavidsPass?.active ? 'Perpanjang' : 'Beli'} Unlimited Premium NexaVids 2.0 · {formatRp(nexavidsPkg.price)}
                      <ArrowRight className="h-4 w-4 ml-1" />
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-3 rounded-xl border border-border bg-card/40 p-3 text-xs leading-relaxed text-muted-foreground">
                    <div className="font-semibold text-foreground mb-1">Tarif model premium per generate:</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {PREMIUM_MODEL_TARIFFS.map((t) => (
                        <span key={t.name}>{t.name}: <b className="text-foreground">{formatCredit(t.credits)} kredit</b></span>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {premiumPacks.map((p) => {
                      const selected = p.slug === premiumPack.slug
                      return (
                        <button
                          key={p.slug}
                          type="button"
                          onClick={() => setSelectedPremiumSlug(p.slug)}
                          aria-pressed={selected}
                          className={`rounded-xl border-2 p-4 text-left transition-all min-h-[104px] ${
                            selected ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'
                          }`}
                        >
                          <div className="font-bold">{p.credits} kredit</div>
                          <div className="mt-1 text-2xl font-bold text-primary">{formatRp(p.price)}</div>
                          <div className="text-[11px] text-muted-foreground">{estimatePremiumGenerates(p.credits).label} model premium</div>
                          <div className={`mt-2 text-[11px] font-medium ${selected ? 'text-primary' : 'text-transparent'}`}>✓ Dipilih</div>
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                    <span>Premium Credit <b>hangus 48 jam</b> setelah lunas dan pembelian tidak dapat direfund. Kredit untuk generate yang gagal otomatis kembali selama masa berlaku.</span>
                  </div>
                  {pendingPremium ? (
                    <div className="mt-3"><Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Ada pembelian Premium Credit yang menunggu pembayaran — selesaikan dulu di Riwayat bawah</Badge></div>
                  ) : (
                    <Button onClick={() => startPremium(premiumPack.slug)} className="mt-4 w-full min-h-[48px]">
                      Lanjut: Beli {premiumPack.credits} Premium Credit · {formatRp(premiumPack.price)}
                      <ArrowRight className="h-4 w-4 ml-1" />
                    </Button>
                  )}
                </>
              )}
            </Section>
          )}

          {mode === 'balance' && (
            <Section title="2. Pilih nominal Saldo Rupiah" sub={`Minimal ${formatRp(wallet?.min_topup ?? 10000)}. Saldo terpotong per generate, tidak hangus mengikuti masa paket.`}>
              <div className="grid grid-cols-3 gap-3 mb-4">
                {NOMINALS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => { setSelectedAmount(n); setCustomAmount('') }}
                    aria-pressed={selectedAmount === n && !customAmount}
                    className={`p-4 rounded-xl border-2 transition-all text-center min-h-[76px] ${
                      selectedAmount === n && !customAmount
                        ? 'border-primary bg-primary/5 shadow-sm'
                        : 'border-border hover:border-primary/30'
                    }`}
                  >
                    <div className="text-base sm:text-lg font-bold">{formatRp(n)}</div>
                    <div className="text-[11px] text-muted-foreground">±{Math.floor(n / (wallet?.price ?? NEXABOT_PRICE_FALLBACK))}× generate reguler</div>
                  </button>
                ))}
              </div>
              <div className="mb-4">
                <label className="text-sm font-medium mb-1 block">Atau nominal lain (min {formatRp(wallet?.min_topup ?? 10000)})</label>
                <input
                  type="number"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  placeholder="Masukkan nominal..."
                  className="flex h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
                {customAmount && amount < (wallet?.min_topup ?? 10000) && (
                  <p className="mt-1 text-xs text-destructive">Nominal masih di bawah minimal {formatRp(wallet?.min_topup ?? 10000)}.</p>
                )}
              </div>
              <PromoCodeField provider="nexabot" amount={amount} code={promoCode} onCodeChange={setPromoCode} />
              <Button
                onClick={() => { setPaham(false); setStep('pay') }}
                disabled={loading || amount < (wallet?.min_topup ?? 10000)}
                className="w-full min-h-[48px]"
              >
                Lanjut: Top up Saldo {formatRp(amount)}
                <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            </Section>
          )}
        </>
      )}

      {step === 'pay' && (
        <Section title="3. Periksa sebelum bayar" sub="Pastikan jenisnya sudah benar — ini yang akan kamu dapat setelah pembayaran lunas.">
          <div className="rounded-2xl border-2 border-primary/40 bg-primary/5 p-4 sm:p-5 mb-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{ringkasan.kindLabel}</div>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-lg font-bold">{ringkasan.title}</span>
              <span className="text-2xl font-bold text-primary">{formatRp(amount)}</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed">{ringkasan.gets}</p>
            <p className="mt-1 text-xs text-muted-foreground">{ringkasan.expiry}</p>
            <ul className="mt-3 space-y-1.5">
              {ringkasan.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2 text-xs leading-relaxed text-amber-500">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" /> <span>{w}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 mb-4 text-sm">
            <div className="font-semibold text-amber-400 mb-1">⚠️ Jangan transfer dulu</div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Setelah tombol <b>Buat Pengajuan</b> ditekan, kamu akan dapat <b>nominal TEPAT</b>
              (termasuk kode unik, mis. {formatRp(amount + 137)}) + QRIS yang dicocokkan otomatis.
              Bayar segitu — jangan dibulatkan, jangan transfer ke nominal lain.
            </p>
          </div>

          <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card/40 p-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              checked={paham}
              onChange={(e) => setPaham(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
            />
            <span>
              Saya paham saya membeli <b>{ringkasan.kindLabel}</b> ({ringkasan.title}) seharga <b>{formatRp(amount)}</b>,
              bukan jenis lainnya.
            </span>
          </label>

          <div className="mb-4">
            <label className="text-sm font-medium mb-1 block">Catatan (opsional)</label>
            <input
              type="text"
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Contoh: an. Ahmad"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setStep('select')} className="flex-1 min-h-[48px]">
              Kembali
            </Button>
            <Button
              onClick={() => submit(mode === 'package' || sedangNexavids ? 'package' : mode === 'premium' ? 'premium-topup' : 'topup')}
              disabled={loading || !paham}
              className="flex-1 min-h-[48px]"
            >
              {loading ? 'Membuat pengajuan...' : `Buat Pengajuan ${formatRp(amount)}`}
            </Button>
          </div>
          {!paham && <p className="mt-2 text-center text-[11px] text-muted-foreground">Centang pernyataan paham di atas untuk melanjutkan.</p>}

          <div className="mt-4 text-center">
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-sm text-emerald-500 hover:underline"
            >
              <ExternalLink className="h-4 w-4" />
              Bingung? Hubungi Admin via WhatsApp
            </a>
          </div>
        </Section>
      )}

      {step === 'confirm' && (
        <Section
          title={lunas ? 'Pembayaran Terverifikasi' : 'Selesaikan Pembayaran'}
          sub={lunas ? 'Pembayaran diterima — halaman ini memperbarui sendiri' : 'Bayar TEPAT nominal di bawah — verifikasi berjalan otomatis'}
        >
          <div className="mb-4 rounded-xl border border-border bg-card/40 px-4 py-3 text-center">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Yang kamu beli</div>
            <div className="font-bold">{labelDibeli}</div>
            {submitted && <div className="text-xs text-muted-foreground">Harga {formatRp(submitted.amount)}{submitted.amount_total ? ` · bayar tepat ${formatRp(submitted.amount_total)}` : ''}</div>}
          </div>
          {submitted && !lunas && (
            <>
              <VelianpayCheckoutButton url={velianpay?.checkout_url} payable={velianpay?.payable_amount} image={velianpay?.qris_image} expiresAt={velianpay?.expires_at} refTable="nexabot_topup" refId={submitted?.id} />
              {!(velianpay?.checkout_url || velianpay?.qris_image) && (
                <QrisPanel
                  amountLabel={`${labelDibeli} · ${formatRp(submitted.amount)}`}
                  exactAmount={submitted.amount_total ?? undefined}
                  onRetry={handleRetryQris}
                  retrying={qrRetrying}
                />
              )}
            </>
          )}
          {lunas && (mode === 'package' || sedangNexavids) && (
            <div className="mx-auto mb-2 max-w-md rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-center">
              {nexabotUnlimitedSuccessRemark(submitted?.days || pkg.days, isBoosterPackage(submitted?.package_slug || pkg.slug), isNexavidsPackage(submitted?.package_slug || pkg.slug)).map((line, i) => (
                <div
                  key={i}
                  className={
                    i === 1
                      ? 'text-base font-bold tracking-wide text-emerald-500'
                      : line.startsWith('♾️')
                        ? 'mt-2 text-sm font-semibold'
                        : line.startsWith('⚠️')
                          ? 'mt-2 text-xs leading-relaxed text-amber-500'
                          : line.startsWith('Terima kasih')
                            ? 'mt-2 text-sm font-medium'
                            : 'text-emerald-500/60'
                  }
                >
                  {line || ' '}
                </div>
              ))}
            </div>
          )}
          <div className="text-center py-4">
            <div className="text-lg font-medium mb-1">
              {lunas
                ? sedangNexavids ? 'Unlimited Premium NexaVids 2.0 aktif' : mode === 'package' ? `Paket ${pkg.label} aktif` : mode === 'premium' ? 'Premium Credit Masuk!' : 'Saldo Masuk!'
                : `${labelDibeli} menunggu pembayaran`}
            </div>
            <div className="text-sm text-muted-foreground mb-4">
              {lunas
                ? sedangNexavids
                  ? 'Pembayaran terverifikasi otomatis — ARKXVIDS 2.0 sekarang unlimited tanpa Premium Credit selama masa aktif.'
                  : mode === 'package'
                    ? 'Pembayaran terverifikasi otomatis — paket sudah aktif dan siap dipakai.'
                    : mode === 'premium'
                    ? `Pembayaran terverifikasi otomatis — Premium Credit kamu sekarang ${premiumCreditStatusLabel(wallet)} (48 jam/2 hari sejak lunas). Pakai sebelum hangus ya.`
                    : `Pembayaran terverifikasi otomatis — saldo sekarang ${formatRp(wallet?.balance ?? 0)}, siap dipakai generate.`
                : sedangNexavids
                  ? 'Unlimited Premium NexaVids 2.0 aktif setelah pembayaran terdeteksi (verifikasi otomatis).'
                  : mode === 'package'
                    ? `Paket ${namaPaketIni} aktif setelah pembayaran terdeteksi (verifikasi otomatis).${sedangBooster ? ' Omni Flash 1.2 & GPT Image gratis; music/tts tetap memotong saldo.' : ''}`
                    : mode === 'premium'
                    ? 'Premium Credit masuk otomatis setelah pembayaran terdeteksi (berlaku 48 jam sejak lunas). Halaman ini refresh otomatis — jangan buat pengajuan baru.'
                    : 'Saldo masuk otomatis beberapa menit setelah transfer kamu terdeteksi. Halaman ini refresh otomatis — jangan buat pengajuan baru.'}
              <br />Kalau sudah lebih dari 15 menit belum masuk, hubungi admin via WhatsApp.
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {lunas && (
                <Link to="/generate/image-to-video" className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition">
                  Mulai Generate Video
                </Link>
              )}
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/10 text-emerald-500 text-sm font-medium hover:bg-emerald-500/20 transition"
              >
                <ExternalLink className="h-4 w-4" />
                Konfirmasi via WhatsApp
              </a>
              <Button variant="outline" onClick={() => { setStep('select'); fetchBalance(); fetchTopups() }}>
                {lunas ? 'Lihat Saldo & Beli Lagi' : 'Kembali'}
              </Button>
            </div>
          </div>
        </Section>
      )}

      {/* Riwayat gabungan: top up saldo, paket & premium credit */}
      {topups.length > 0 && (
        <Section title="Riwayat Pembelian" sub="Saldo Rupiah, Paket Unlimited & Premium Credit — perhatikan label jenisnya">
          <div className="space-y-2">
            {topups.slice(0, 10).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card/30">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{historyKindLabel(t)}</span>
                    <span className="text-sm text-muted-foreground">{formatRp(t.amount)}</span>
                    {t.status === 'pending' && t.amount_total ? (
                      <span className="text-[11px] text-amber-500">bayar tepat {formatRp(t.amount_total)}</span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {formatDate(t.created_at)}
                    {t.status === 'approved' && t.expires_at && ` · berlaku s/d ${formatDate(t.expires_at)}`}
                  </div>
                  {t.admin_note && (
                    <div className="text-[11px] text-muted-foreground italic">{t.admin_note}</div>
                  )}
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
