import { useState, useEffect, useCallback, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { Wallet, Clock, CheckCircle, XCircle, ExternalLink, Sparkles, Zap } from 'lucide-react'
import { adminWhatsappLink, formatRp, recreateVelianpayQris } from '@/lib/payment'
import { QrisPanel, VelianpayCheckoutButton } from '@/components/QrisPayment'
import {
  fetchNexabotWallet,
  nexabotPackageName,
  nexabotRemainingLabel,
  nexabotUnlimitedSuccessRemark,
  isBoosterPackage,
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
  const [proofNote, setProofNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [topups, setTopups] = useState<Topup[]>([])
  const [mode, setMode] = useState<'balance' | 'package' | 'premium'>('balance')
  const [selectedPremiumSlug, setSelectedPremiumSlug] = useState('nexavids_10')
  const [step, setStep] = useState<'select' | 'pay' | 'confirm'>('select')
  const [submitted, setSubmitted] = useState<Topup | null>(null)
  const [velianpay, setVelianpay] = useState<{ checkout_url?: string; payable_amount?: number; qris_image?: string } | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  // Varian paket yang sedang dipilih user (Mingguan/Bulanan/Tahunan).
  const [selectedSlug, setSelectedSlug] = useState<string>(NEXABOT_PACKAGE_FALLBACKS[0].slug)

  const API = '/api/nexabot'
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token])

  const packages = wallet?.packages?.length ? wallet.packages : NEXABOT_PACKAGE_FALLBACKS
  const pkg = packages.find((p) => p.slug === selectedSlug) || packages[0]
  const unlimited = wallet?.unlimited
  // Premium Booster (ber-scope) membebaskan Omni + GPT Image;
  // server yang memutus tagihan, halaman ini hanya memisahkan label & antrian
  // per kelas.
  const paketSemuaMode = packages.filter((p) => !isBoosterPackage(p.slug))
  const paketBooster = packages.filter((p) => isBoosterPackage(p.slug))
  const hargaUnlimitedMulai = Math.min(...paketSemuaMode.map((p) => p.price))
  const boosterPass = wallet?.booster_unlimited
  const sedangBooster = isBoosterPackage(pkg.slug)
  const namaPaketIni = sedangBooster ? `Premium Booster · ${pkg.days} hari` : `Unlimited ${pkg.label} · ${pkg.days} Hari`
  const premiumPacks = wallet?.premium_packs?.length ? wallet.premium_packs : NEXAVIDS_PREMIUM_PACK_FALLBACKS
  const premiumPack = premiumPacks.find((p) => p.slug === selectedPremiumSlug) || premiumPacks[0]
  const premiumCredits = wallet?.premium_credits ?? 0
  const pendingPremium = topups.some((t) => t.status === 'pending' && String(t.package_slug || '').startsWith('nexavids_'))
  const amount = mode === 'package' ? pkg.price : mode === 'premium' ? premiumPack.price : customAmount ? parseInt(customAmount, 10) || 0 : selectedAmount
  // Antrian dihitung per kelas, sama seperti aturan server: pengajuan Bulanan
  // yang belum di-approve tidak boleh menyembunyikan tombol Beli Booster.
  const pendingPackage = topups.some(
    (t) => t.kind === 'unlimited' && t.status === 'pending'
      && isBoosterPackage(t.package_slug) === sedangBooster,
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
              : { amount, proof_note: proofNote },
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
    setMode('premium')
    setProofNote('')
    setStep('pay')
  }

  const startPackage = (slug: string) => {
    if (isBoosterPackage(slug) && NEXABOT_BOOSTER_COMING_SOON) {
      addToast(NEXABOT_BOOSTER_COMING_SOON_NOTE, 'info')
      return
    }
    setSelectedSlug(slug)
    setMode('package')
    setProofNote('')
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
      case 'approved': return <Badge variant="success"><CheckCircle className="h-3 w-3 mr-1" /> Disetujui</Badge>
      case 'rejected': return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Ditolak</Badge>
      default: return <Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Pending</Badge>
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
    mode === 'package'
      ? `Halo admin, saya ingin beli Paket ARKX Nxbot ${namaPaketIni} (${formatRp(pkg.price)})`
      : mode === 'premium'
        ? `Halo admin, saya ingin beli Premium Credit ${premiumPack.credits} kredit (${formatRp(premiumPack.price)})`
        : `Halo admin, saya ingin top up saldo ARKX Nxbot ${formatRp(amount)}`,
  )

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="ARKX Nxbot"
        title="Top Up &"
        highlight="Paket"
        desc={`Saldo ${formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate, Unlimited semua mode mulai ${formatRp(hargaUnlimitedMulai)}${paketBooster.length ? ` — Premium Booster (Omni + GPT Image) ${formatRp(paketBooster[0].price)}/hari` : ''} — Premium Credit model premium Rp500–Rp1.500/generate (0,5–1,5 kredit)`}
      />

      {/* Saldo + status paket */}
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-5 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-primary/10 grid place-items-center">
            <Wallet className="h-6 w-6 text-primary" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Saldo ARKX Nxbot</div>
            <div className="text-2xl font-bold">{formatRp(wallet?.balance ?? 0)}</div>
          </div>
          <div className="ml-auto text-right">
            <div className="text-xs text-muted-foreground">Premium Credit (kamu)</div>
            <div className="text-2xl font-bold text-primary">{premiumCredits.toLocaleString('id-ID')} <span className="text-sm font-medium">kredit</span></div>
            <div className="text-[11px] text-muted-foreground">≈ {Math.floor(premiumCredits * 2)} generate · 48 jam per topup</div>
          </div>
        </div>
        {wallet?.server_premium_credits && (
          <div className="mt-2 text-[11px] text-amber-500">
            Akun NexaBot server (upstream): <b>{wallet.server_premium_credits.balance} cr</b>
            {wallet.server_premium_credits.active
              ? ` · aktif s/d ${wallet.server_premium_credits.until ? formatDate(new Date(wallet.server_premium_credits.until).toISOString()) : '-'}`
              : ' · TIDAK aktif'}
            {' '}— top up di nexabot.id/credits#premium-credit sebelum habis/kedaluwarsa.
          </div>
        )}
        {wallet?.server_premium_credits === null && (
          <div className="mt-2 text-[11px] text-amber-500">
            Akun NexaBot server (upstream): saldo premium gagal dimuat — upstream sedang lambat, refresh lagi sebentar.
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span>Semua mode (t2v, sfv, i2v, r2v, extend, img, music, tts): <b className="text-foreground">{formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate</b></span>
          <span>Premium Credit: <b className="text-foreground">{premiumCredits.toLocaleString('id-ID')} kredit</b> (model premium 0,5–1,5 kredit/generate)</span>
          {unlimited?.active && (
            <Badge variant="success">
              <Zap className="h-3 w-3 mr-1" />
              Unlimited aktif · sisa {nexabotRemainingLabel(unlimited)}
            </Badge>
          )}
          {!unlimited?.active && boosterPass?.active && (
            <Badge variant="success">
              <Zap className="h-3 w-3 mr-1" />
              Premium Booster aktif · sisa {nexabotRemainingLabel(boosterPass)}
            </Badge>
          )}
        </div>
        {unlimited?.active && (
          <div className="mt-2 text-[11px] text-emerald-500">
            Paket Unlimited berlaku sampai {formatDate(unlimited.expires_at)} — generate tidak memotong saldo sampai waktu itu.
          </div>
        )}
        {!unlimited?.active && boosterPass?.active && (
          <div className="mt-2 text-[11px] text-emerald-500">
            Premium Booster berlaku sampai {formatDate(boosterPass.expires_at)} — Omni Flash 1.2 &amp; GPT Image gratis,
            music/tts tetap memotong {formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate.
          </div>
        )}
      </div>

      {/* Paket Unlimited — semua varian dari server, bisa dipilih user */}
      <Section title="Paket Unlimited" sub="Pilih masa berlaku — paket reguler membebaskan semua mode, Premium Booster membebaskan Omni + GPT Image">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {packages.map((p) => {
            const selected = p.slug === pkg.slug
            const booster = isBoosterPackage(p.slug)
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => setSelectedSlug(p.slug)}
                className={`rounded-xl border-2 p-4 text-left transition-all ${
                  selected ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{p.label}</span>
                  <span className="text-[11px] text-muted-foreground">{p.days} hari</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-primary">{formatRp(p.price)}</div>
                <div className="text-[11px] text-muted-foreground">
                  {booster ? 'Omni + GPT Image' : 'Semua mode ARKX Nxbot'}
                  {' · '}≈ {formatRp(Math.round(p.price / Math.max(1, p.days)))}/hari
                </div>
                <div className={`mt-2 text-[11px] font-medium ${booster && NEXABOT_BOOSTER_COMING_SOON ? 'text-amber-500' : selected ? 'text-primary' : 'text-transparent'}`}>
                  {booster && NEXABOT_BOOSTER_COMING_SOON ? 'Coming soon' : '✓ Dipilih'}
                </div>
              </button>
            )
          })}
        </div>

        <div className="mt-3 rounded-xl border-2 border-primary/40 bg-card/40 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Sparkles className="h-5 w-5 text-primary" />
                <span className="font-bold text-lg">{namaPaketIni}</span>
              </div>
              <div className="text-3xl font-bold text-primary">{formatRp(pkg.price)}</div>
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                {sedangBooster ? (
                  <>
                    <li>• Omni Flash 1.2 &amp; GPT Image tanpa batas selama masa berlaku</li>
                    <li>• Music dan TTS tetap {formatRp(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate dari saldo</li>
                    <li>• Bisa dipakai bersamaan dengan Paket Unlimited reguler</li>
                  </>
                ) : (
                  <>
                    <li>• Semua mode & model ARKX Nxbot tanpa batas</li>
                    <li>• Saldo Rp tetap utuh (tidak terpotong) selama paket aktif</li>
                    <li>• Beli lagi saat masih aktif? Masa berlakunya ditumpuk</li>
                  </>
                )}
              </ul>
            </div>
            <div className="text-right">
              {pendingPackage ? (
                <Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Menunggu approval</Badge>
              ) : sedangBooster && NEXABOT_BOOSTER_COMING_SOON ? (
                <Button disabled title={NEXABOT_BOOSTER_COMING_SOON_NOTE}>Coming soon · belum dijual</Button>
              ) : (
                <Button onClick={() => startPackage(pkg.slug)}>
                  {(sedangBooster ? boosterPass?.active : unlimited?.active) ? `Perpanjang ${pkg.label}` : `Beli Paket ${pkg.label}`}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Section>

      {/* Premium Credit — model premium (NexaVids/HappyWAN/jalur web) */}
      <Section title="Premium Credit — Model Premium" sub="Untuk NexaVids 2.0 & HappyWAN (0,5–0,75 kredit/generate) serta HappyWan 45s, Seedance 2.5 Flash & Kling Motion Control 3.0 (1,5 kredit/generate) — kedaluwarsa 48 jam setelah topup lunas">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span>Saldo Premium Credit kamu: <b className="text-foreground">{premiumCredits.toLocaleString('id-ID')} kredit</b></span>
          <span>1 kredit = Rp1.000 · topup kelipatan Rp2.000 · terpisah dari saldo reguler</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {premiumPacks.map((p) => {
            const selected = p.slug === premiumPack.slug
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => setSelectedPremiumSlug(p.slug)}
                className={`rounded-xl border-2 p-4 text-left transition-all ${
                  selected ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{p.credits} kredit</span>
                  <span className="text-[11px] text-muted-foreground">0,5–1,5 kredit/generate</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-primary">{formatRp(p.price)}</div>
                <div className={`mt-2 text-[11px] font-medium ${selected ? 'text-primary' : 'text-transparent'}`}>✓ Dipilih</div>
              </button>
            )
          })}
        </div>

        <div className="mt-3 rounded-xl border-2 border-primary/40 bg-card/40 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Sparkles className="h-5 w-5 text-primary" />
                <span className="font-bold text-lg">{premiumPack.credits} Premium Credit — Model Premium</span>
              </div>
              <div className="text-3xl font-bold text-primary">{formatRp(premiumPack.price)}</div>
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                <li>• 1 kredit = Rp1.000 — NexaVids 2.0/HappyWAN 0,5–0,75 kredit/generate, HappyWan 45s/Seedance 2.5 Flash/Kling Motion Control 3.0 1,5 kredit/generate</li>
                <li>• Kedaluwarsa 48 jam setelah pembayaran lunas — pakai sebelum hangus</li>
                <li>• Khusus model premium di atas; tidak bisa dipakai generator reguler dan tidak termasuk Paket Unlimited</li>
                <li>• Pembelian tidak dapat direfund; kredit untuk generate yang gagal otomatis kembali selama masa berlaku</li>
              </ul>
            </div>
            <div className="text-right">
              {pendingPremium ? (
                <Badge variant="warning"><Clock className="h-3 w-3 mr-1" /> Menunggu pembayaran</Badge>
              ) : (
                <Button onClick={() => startPremium(premiumPack.slug)}>
                  Beli {premiumPack.credits} Premium Credit
                </Button>
              )}
            </div>
          </div>
        </div>
      </Section>

      {step === 'select' && (
        <Section title="Top Up Saldo" sub={`Minimal ${formatRp(wallet?.min_topup ?? 10000)}`}>
          <div className="grid grid-cols-3 gap-3 mb-4">
            {NOMINALS.map((n) => (
              <button
                key={n}
                onClick={() => { setMode('balance'); setSelectedAmount(n); setCustomAmount('') }}
                className={`p-4 rounded-xl border-2 transition-all text-center ${
                  mode === 'balance' && selectedAmount === n && !customAmount
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border hover:border-primary/30'
                }`}
              >
                <div className="text-lg font-bold">{formatRp(n)}</div>
              </button>
            ))}
          </div>
          <div className="mb-4">
            <label className="text-sm font-medium mb-1 block">Atau nominal lain (min {formatRp(wallet?.min_topup ?? 10000)})</label>
            <input
              type="number"
              value={customAmount}
              onChange={(e) => { setMode('balance'); setCustomAmount(e.target.value) }}
              placeholder="Masukkan nominal..."
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="mb-4">
            <label className="text-sm font-medium mb-1 block">Catatan (opsional)</label>
            <input
              type="text"
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Contoh: an. Ahmad"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <Button onClick={() => setStep('pay')} disabled={loading} className="w-full">
            Lanjut Bayar {formatRp(amount)}
          </Button>
        </Section>
      )}

      {step === 'pay' && (
        <Section
          title="Buat Pengajuan"
          sub="QRIS PayGateMe — nominal tepat (termasuk kode unik) muncul di langkah berikutnya"
        >
          {/* Nominal TEPAT (dengan kode unik) baru diketahui setelah pengajuan
              dibuat di server, jadi QRIS PayGateMe tampil di langkah berikutnya.
              Membayar nominal bulat di langkah ini tidak akan cocok dengan
              notifikasi bank dan verifikasi otomatisnya gagal. */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 mb-4 text-sm">
            <div className="font-semibold text-amber-400 mb-1">⚠️ Jangan transfer dulu</div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Setelah tombol <b>Buat Pengajuan</b> ditekan, kamu akan dapat <b>nominal TEPAT</b>
              (termasuk kode unik, mis. {formatRp(amount + 137)}) yang dicocokkan otomatis dengan
              notifikasi transfer dari bank/e-wallet kamu. Bayar segitu — jangan dibulatkan.
            </p>
          </div>

          <div className="mb-4">
            <label className="text-sm font-medium mb-1 block">Catatan (opsional)</label>
            <input
              type="text"
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Contoh: an. Ahmad"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="flex gap-3">
            <Button variant="outline" onClick={() => { setStep('select'); setMode('balance') }} className="flex-1">
              Kembali
            </Button>
            <Button onClick={() => submit(mode === 'package' ? 'package' : mode === 'premium' ? 'premium-topup' : 'topup')} disabled={loading} className="flex-1">
              {loading ? 'Membuat pengajuan...' : 'Buat Pengajuan & Lanjut'}
            </Button>
          </div>

          <div className="mt-4 text-center">
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-sm text-emerald-500 hover:underline"
            >
              <ExternalLink className="h-4 w-4" />
              Hubungi Admin via WhatsApp
            </a>
          </div>
        </Section>
      )}

      {step === 'confirm' && (
        <Section
          title={lunas ? 'Pembayaran Terverifikasi' : 'Selesaikan Pembayaran'}
          sub={lunas ? 'Pembayaran diterima — halaman ini memperbarui sendiri' : 'Bayar TEPAT nominal di bawah — verifikasi berjalan otomatis'}
        >
          {submitted && !lunas && (
            <>
              <VelianpayCheckoutButton url={velianpay?.checkout_url} payable={velianpay?.payable_amount} image={velianpay?.qris_image} />
              {!(velianpay?.checkout_url || velianpay?.qris_image) && (
                <QrisPanel
                  amountLabel={`${mode === 'package' ? `${pkg.label}` : mode === 'premium' ? `Premium Credit ${submitted.credits || premiumPack.credits} kredit` : 'Top up saldo'} · ${formatRp(submitted.amount)}`}
                  exactAmount={submitted.amount_total ?? undefined}
                  onRetry={handleRetryQris}
                  retrying={qrRetrying}
                />
              )}
            </>
          )}
          {lunas && mode === 'package' && (
            <div className="mx-auto mb-2 max-w-md rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-center">
              {nexabotUnlimitedSuccessRemark(submitted?.days || pkg.days, isBoosterPackage(submitted?.package_slug || pkg.slug)).map((line, i) => (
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
                  {line || ' '}
                </div>
              ))}
            </div>
          )}
          <div className="text-center py-4">
            <div className="text-lg font-medium mb-1">
              {lunas
                ? mode === 'package' ? `Paket ${pkg.label} aktif` : mode === 'premium' ? 'Premium Credit Masuk!' : 'Saldo Masuk!'
                : mode === 'package' ? `Paket ${pkg.label} menunggu pembayaran` : mode === 'premium' ? 'Premium Credit menunggu pembayaran' : 'Topup menunggu pembayaran'}
            </div>
            <div className="text-sm text-muted-foreground mb-4">
              {lunas
                ? mode === 'package'
                  ? 'Pembayaran terverifikasi otomatis — paket sudah aktif dan siap dipakai.'
                  : mode === 'premium'
                    ? 'Pembayaran terverifikasi otomatis — Premium Credit sudah masuk dan berlaku 48 jam. Siap dipakai generate model premium (NexaVids 2.0, HappyWAN, HappyWan 45s, Seedance 2.5 Flash, Kling Motion Control 3.0).'
                    : 'Pembayaran terverifikasi otomatis dan saldo sudah ditambahkan — siap dipakai generate.'
                : mode === 'package'
                  ? `Paket ${namaPaketIni} aktif setelah pembayaran terdeteksi (verifikasi otomatis).${sedangBooster ? ' Omni Flash 1.2 & GPT Image gratis; music/tts tetap memotong saldo.' : ''}`
                  : mode === 'premium'
                    ? 'Premium Credit masuk otomatis setelah pembayaran terdeteksi (berlaku 48 jam sejak lunas). Halaman ini refresh otomatis.'
                    : 'Saldo masuk otomatis beberapa menit setelah transfer kamu terdeteksi. Halaman ini refresh otomatis.'}
              <br />Kalau sudah lebih dari 15 menit belum masuk, hubungi admin via WhatsApp.
            </div>
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/10 text-emerald-500 text-sm font-medium hover:bg-emerald-500/20 transition"
            >
              <ExternalLink className="h-4 w-4" />
              Konfirmasi via WhatsApp
            </a>
            <div className="mt-4">
              <Button variant="outline" onClick={() => { setStep('select'); setMode('balance'); fetchBalance(); fetchTopups() }}>
                {lunas ? 'Lihat Saldo' : 'Kembali'}
              </Button>
            </div>
          </div>
        </Section>
      )}

      {/* Riwayat gabungan: top up saldo & paket */}
      {topups.length > 0 && (
        <Section title="Riwayat" sub="Top up saldo & pembelian paket">
          <div className="space-y-2">
            {topups.slice(0, 10).map((t) => (
              <div key={t.id} className="flex items-center justify-between p-3 rounded-xl border border-border bg-card/30">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{formatRp(t.amount)}</span>
                    {t.kind === 'unlimited' && (
                      <Badge variant="default">
                        <Sparkles className="h-3 w-3 mr-1" /> Paket {nexabotPackageName(t.package_slug, t.days || pkg.days)}
                      </Badge>
                    )}
                    {String(t.package_slug || '').startsWith('nexavids_') && (
                      <Badge variant="default">
                        <Sparkles className="h-3 w-3 mr-1" /> Premium Credit {t.credits || 0} kredit
                      </Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {formatDate(t.created_at)}
                    {t.kind === 'unlimited' && t.status === 'approved' && t.expires_at && ` · berlaku s/d ${formatDate(t.expires_at)}`}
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
