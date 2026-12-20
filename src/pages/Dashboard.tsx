import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageContent } from '@/components/layout'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { useProviderManager } from '@/stores/providerManager'
import { useAuthStore } from '@/stores/authStore'
import { calculateStats, DashboardStats } from '@/lib/stats'
import { getResults, GENERATION_PAGE_KIND, type GenerationPage } from '@/lib/backgroundTasks'
import { activityTitle } from '@/lib/activityTitle'
import { adminWhatsappLink } from '@/lib/payment'
import { checkAllProviderHealth, HEALTH_PROVIDERS, ProviderHealth } from '@/lib/providerHealth'
import { getAppAuthToken } from '@/lib/cdn'
import { useToastStore } from '@/stores/toastStore'
import { DASHBOARD_SHORTCUTS } from '@/lib/navMenu'
import {
  Video, Image, Zap, Wand2, ArrowRight, Music,
  BarChart3, Target, Clock3, Coins, RefreshCw, Loader2,
  CheckCircle2, Gauge, ChevronRight,
  Play, Crown, Sparkles, Gift, Headphones, ArrowUpRight, Scissors,
  MessageCircle, ArrowUp, BookOpen, Shield, Film,
  Send, X, Lock, Clapperboard, LayoutGrid, ChevronDown, Wallet, Images, Shirt
} from 'lucide-react'

const STATUS_META: Record<string, { dot: string; label: string; text: string }> = {
  online: { dot: 'bg-success shadow-[0_0_8px_rgba(52,211,153,0.6)]', label: 'Online', text: 'text-success' },
  busy: { dot: 'bg-warning shadow-[0_0_8px_rgba(251,191,36,0.6)]', label: 'Sibuk', text: 'text-warning' },
  down: { dot: 'bg-destructive shadow-[0_0_8px_rgba(244,63,94,0.6)]', label: 'Down', text: 'text-destructive' },
  nokey: { dot: 'bg-muted-foreground/30', label: 'Belum Terhubung', text: 'text-muted-foreground' },
}

function AnimatedCounter({ value, duration = 600 }: { value: number; duration?: number }) {
  const [display, setDisplay] = useState(0)
  const displayRef = useRef(0)
  const ref = useRef<number | null>(null)
  useEffect(() => {
    const start = displayRef.current
    const diff = value - start
    if (diff === 0) return
    const startTime = performance.now()
    const animate = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(elapsed / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = Math.round(start + diff * eased)
      displayRef.current = next
      setDisplay(next)
      if (progress < 1) ref.current = requestAnimationFrame(animate)
    }
    ref.current = requestAnimationFrame(animate)
    return () => { if (ref.current) cancelAnimationFrame(ref.current) }
  }, [value, duration])
  return <>{display.toLocaleString('id-ID')}</>
}

function MiniBarChart({ data, maxBars = 7 }: { data: Array<{ date: string; count: number }>; maxBars?: number }) {
  const bars = data.slice(-maxBars)
  const maxVal = Math.max(...bars.map((b) => b.count), 1)
  return (
    <div className="flex h-[96px] items-end gap-1.5 pt-2">
      {bars.map((bar, i) => {
        const h = Math.max((bar.count / maxVal) * 100, 6)
        const dayLabel = new Date(bar.date).toLocaleDateString('id-ID', { weekday: 'short' })
        const isToday = bar.date === new Date().toISOString().slice(0, 10)
        return (
          <div key={bar.date} className="group flex flex-1 flex-col items-center gap-1.5">
            <span className="rounded-full border border-border bg-background/80 px-1.5 py-0.5 text-[11px] font-semibold opacity-0 transition group-hover:opacity-100">{bar.count}</span>
            <div
              className={`w-full rounded-t-lg transition-all duration-700 ${isToday ? 'bg-gradient-to-t from-primary to-cyan shadow-[0_0_14px_rgba(34,167,240,0.45)]' : 'bg-gradient-to-t from-primary/20 to-primary/45 group-hover:from-primary/45 group-hover:to-cyan/60'}`}
              style={{ height: `${h}%`, minHeight: '6px', transitionDelay: `${i * 40}ms` }}
            />
            <span className={`font-mono text-[10px] ${isToday ? 'font-bold text-primary' : 'text-muted-foreground/60'}`}>{dayLabel}</span>
          </div>
        )
      })}
    </div>
  )
}

interface RecentActivity { id: string; type: string; title: string; time: string; status: 'done' | 'error'; url?: string }

/** Thumbnail dengan fallback saat URL hasil sudah mati (blob/expired). */
function HistoryThumb({ item }: { item: RecentActivity }) {
  const [failed, setFailed] = useState(false)
  const kind = GENERATION_PAGE_KIND[item.type as GenerationPage] || 'video'
  const Icon = kind === 'audio' ? Music : kind === 'image' ? Image : Video

  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gradient-to-br from-primary/20 to-violet/25">
      {item.url && !failed ? (
        <img
          src={item.url}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
      ) : (
        <div className="grid h-full w-full place-items-center px-2 text-center">
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <Icon className="h-7 w-7" aria-hidden />
            <span className="line-clamp-2 text-[10px] leading-tight">{item.title}</span>
          </div>
        </div>
      )}
      <span className={`absolute bottom-1 right-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${item.status === 'done' ? 'border-success/30 bg-success/20 text-success' : 'border-destructive/30 bg-destructive/20 text-destructive'}`}>
        {item.status === 'done' ? 'Selesai' : 'Error'}
      </span>
    </div>
  )
}

function getRecentActivity(): RecentActivity[] {
  const items: RecentActivity[] = []
  const seen = new Set<string>()

  // Sumber kanonik: sama dengan halaman /hasil dan calculateStats().
  getResults().slice(0, 8).forEach((r) => {
    const id = `result:${r.id}`
    if (seen.has(id)) return
    seen.add(id)
    items.push({
      id,
      type: r.page,
      title: activityTitle(r),
      time: r.date,
      status: 'done',
      url: r.url,
    })
  })

  try {
    const gallery = JSON.parse(localStorage.getItem('arkxmotion.upscaler.gallery') || '[]')
    gallery.slice(0, 5).forEach((g: any) => {
      const id = `upscale:${g.id || g.url || g.createdAt}`
      if (seen.has(id)) return
      seen.add(id)
      items.push({ id, type: 'upscaler', title: `Upscale: ${g.sourceName || 'image'}`, time: g.createdAt, status: 'done', url: g.url })
    })
  } catch (e) { console.warn('[Dashboard] Failed to load upscaler gallery:', e) }

  return items.sort((a, b) => {
    const ta = new Date(a.time).getTime()
    const tb = new Date(b.time).getTime()
    if (Number.isNaN(ta)) return 1
    if (Number.isNaN(tb)) return -1
    return tb - ta
  }).slice(0, 8)
}

const QUICK_TOOLS = [
  { label: 'Karakter Ikuti Gerakan', desc: 'Karakter mengikuti video contoh', icon: <Scissors className="h-6 w-6" />, href: '/generate/motion', grad: 'from-sky-500 to-primary' },
  { label: 'Coba Baju Virtual', desc: 'Lihat pakaian dipakai di foto', icon: <Shirt className="h-6 w-6" />, href: '/generate/virtual-tryon', grad: 'from-violet to-fuchsia-500' },
  { label: 'Edit Gambar', desc: 'Ubah & perbaiki gambar AI', icon: <Image className="h-6 w-6" />, href: '/generate/edit-image', grad: 'from-emerald-500 to-success' },
  { label: 'Video Lebih Tajam', desc: 'Kualitas naik HD/4K', icon: <ArrowUp className="h-6 w-6" />, href: '/generate/upscale-video', grad: 'from-primary to-cyan' },
  { label: 'Suara Narasi', desc: 'Tulisan jadi suara', icon: <Headphones className="h-6 w-6" />, href: '/generate/voice-over', grad: 'from-primary to-violet' },
  { label: 'Foto Lebih Tajam', desc: 'Foto lebih jernih & detail', icon: <Wand2 className="h-6 w-6" />, href: '/generate/upscaler', grad: 'from-violet to-purple-400' },
  { label: 'Buat Musik', desc: 'Musik dari deskripsi', icon: <Music className="h-6 w-6" />, href: '/generate/music-generator', grad: 'from-amber-500 to-warning' },
  { label: 'Video Pendek', desc: 'Vertikal untuk TikTok/Reels', icon: <Clapperboard className="h-6 w-6" />, href: '/generate/shorts', grad: 'from-pink-500 to-rose-500' },
  { label: 'Konten Otomatis', desc: 'Konten terjadwal otomatis', icon: <LayoutGrid className="h-6 w-6" />, href: '/generate/auto-content', grad: 'from-teal-500 to-emerald-500' },
]

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const s = Math.floor((Date.now() - t) / 1000)
  if (s < 60) return 'baru saja'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} mnt lalu`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} jam lalu`
  return `${Math.floor(h / 24)} hr lalu`
}

type HelpLink = { label: string; icon: React.ReactNode; href?: string; action?: 'featureRequest' }

const HELP_LINKS: HelpLink[] = [
  { label: 'Pusat Bantuan', icon: <BookOpen className="h-4 w-4" />, href: '/quick-start' },
  { label: 'Saldo & Top Up', icon: <Coins className="h-4 w-4" />, href: '/saldo' },
  { label: 'Hubungi Support', icon: <MessageCircle className="h-4 w-4" />, href: adminWhatsappLink('Halo admin ARKXMotion, saya butuh bantuan') },
  { label: 'Request Fitur', icon: <Sparkles className="h-4 w-4" />, action: 'featureRequest' },
]

export default function DashboardPage() {
  const navigate = useNavigate()
  const { keys, fetchMaintenance } = useProviderManager()
  const user = useAuthStore((s) => s.user)
  const isPro = user?.role === 'admin' || user?.plan === 'pro'
  const [activity, setActivity] = useState<RecentActivity[]>([])
  const [genStats, setGenStats] = useState<DashboardStats | null>(null)
  const [health, setHealth] = useState<Record<string, ProviderHealth>>({})
  const [healthLoading, setHealthLoading] = useState(true)
  const [healthAt, setHealthAt] = useState<number | null>(null)
  const addToast = useToastStore((s) => s.addToast)
  const [detailOpen, setDetailOpen] = useState(false)
  const [featureOpen, setFeatureOpen] = useState(false)
  const [featureText, setFeatureText] = useState('')
  const [featureSending, setFeatureSending] = useState(false)
  const featureDialogRef = useRef<HTMLDivElement>(null)
  const featureTriggerRef = useRef<HTMLButtonElement>(null)
  const sendingRef = useRef(featureSending)
  sendingRef.current = featureSending

  // Modal request fitur: Escape, focus trap, scroll lock & focus kembali.
  // Status submit dibaca lewat ref agar perubahan state tidak memicu cleanup
  // (dulu fokus lompat ke tombol pembuka saat loading).
  useEffect(() => {
    if (!featureOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sendingRef.current) { setFeatureOpen(false); return }
      if (e.key !== 'Tab') return
      const nodes = featureDialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea, a[href], input, select, [tabindex]:not([tabindex="-1"])'
      )
      if (!nodes?.length) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    const trigger = featureTriggerRef.current
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      trigger?.focus()
    }
  }, [featureOpen])

  // Sapaan harus mengikuti waktu setempat walau tab dibiarkan terbuka berjam-jam.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const greeting = useMemo(() => {
    const h = new Date(now).getHours()
    if (h < 11) return 'Selamat pagi'
    if (h < 15) return 'Selamat siang'
    if (h < 19) return 'Selamat sore'
    return 'Selamat malam'
  }, [now])

  const runHealth = useCallback(async () => {
    setHealthLoading(true)
    try {
      const h = await checkAllProviderHealth()
      setHealth(h)
      setHealthAt(Date.now())
    } finally { setHealthLoading(false) }
  }, [])

  const submitFeatureRequest = async () => {
    const text = featureText.trim()
    if (text.length < 10) { addToast('Tulis minimal 10 karakter', 'warning'); return }
    setFeatureSending(true)
    try {
      const token = await getAppAuthToken()
      if (!token) { addToast('Sesi berakhir — login ulang untuk mengirim', 'error'); return }
      const res = await fetch('/api/feature-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      addToast('Request fitur terkirim ke admin', 'success')
      setFeatureOpen(false)
      setFeatureText('')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengirim request fitur', 'error')
    } finally {
      setFeatureSending(false)
    }
  }

  useEffect(() => {
    fetchMaintenance()
    setActivity(getRecentActivity())
    setGenStats(calculateStats())
    const interval = setInterval(() => { setActivity(getRecentActivity()); setGenStats(calculateStats()) }, 10000)
    return () => clearInterval(interval)
  }, [fetchMaintenance])

  useEffect(() => {
    runHealth()
    const interval = setInterval(runHealth, 60000)
    return () => clearInterval(interval)
  }, [runHealth])

  // Ringkasan dihitung dari SATU sumber yang sama dengan daftar provider
  // di bawah (state `health` dari checkAllProviderHealth) — bukan dari
  // jumlah key. 'nokey' dihitung juga: ringkasan yang hanya menampilkan
  // Online/Sibuk/Down menyembunyikan provider tanpa kunci (dulu "3 Online,
  // 0 Sibuk, 0 Down" padahal 8 dari 11 tanpa key). `checked` false sebelum
  // probe pertama selesai — jangan tampilkan "0/11" saat masih memeriksa.
  const healthSummary = useMemo(() => {
    let online = 0, busy = 0, down = 0, nokey = 0
    // wavespeed tidak punya probe live — jangan dihitung sebagai provider online.
    const allProviders = HEALTH_PROVIDERS
    allProviders.forEach((p) => {
      const h = health[p]
      if (!h) return
      if (h.status === 'online') online++
      else if (h.status === 'busy') busy++
      else if (h.status === 'down') down++
      else if (h.status === 'nokey') nokey++
    })
    return { online, busy, down, nokey, total: allProviders.length, checked: Object.keys(health).length > 0 }
  }, [health])

  const hasData = (genStats?.totalGenerates || 0) > 0
  const planName = user?.role === 'admin' ? 'Unlimited Member Pro' : user?.plan === 'pro' ? 'Pro Plan' : 'Free Plan'

  const openActivity = (item: RecentActivity) => {
    if (!item.url) return navigate('/hasil')
    if (/^(https?:|blob:)/i.test(item.url)) {
      window.open(item.url, '_blank', 'noopener,noreferrer')
      return
    }
    if (item.url.startsWith('/')) return navigate(item.url)
    navigate('/hasil')
  }

  return (
    <PageContent className="space-y-5">

      {/* ============ HERO ============ */}
      <section className="panel relative overflow-hidden rounded-3xl border-primary/20 bg-surface">
        <div className="grid-glow pointer-events-none absolute inset-0" aria-hidden />
        <img
          src="/landing/hero-fantasy.webp"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-[-14%] hidden h-full w-[48%] object-cover object-[62%_38%] opacity-20 sm:block"
        />
        <div className="relative grid gap-4 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-center lg:gap-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.24em] text-primary">
                <Sparkles className="h-3.5 w-3.5" /> ARKXMOTION STUDIO
              </span>
              <span className="pill border-primary/20 text-primary/90">AI Creative Workspace</span>
            </div>
            <h1 className="mt-3 text-[28px] font-black italic leading-[1.05] tracking-tight sm:text-[36px]">
              <span className="brand-text">{greeting}, {(user as any)?.name || 'Kreator'}</span>
            </h1>
            <p className="mt-2 max-w-md text-[13px] leading-relaxed text-muted-foreground">
              Mau lanjut proyek terakhir, atau bikin yang baru? Semua tools AI ada di satu tempat.
            </p>
          </div>

          <div className="min-w-0 space-y-2.5">
            {activity[0] && (
              <button onClick={() => openActivity(activity[0])} className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-background/50 p-3 text-left transition-all hover:border-primary/40 hover:bg-elevated">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl brand-gradient text-white icon-glow">
                  <Play className="h-4 w-4" fill="currentColor" />
                </span>
                <span className="min-w-0">
                  <span className="eyebrow block text-primary">Lanjutkan</span>
                  <span className="block truncate text-[12px] font-semibold">{activity[0].title} · {timeAgo(activity[0].time)}</span>
                </span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-primary transition group-hover:translate-x-0.5" />
              </button>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => navigate('/saldo')} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-elevated/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary px-4 text-[12px] font-semibold transition hover:border-primary/40 hover:bg-elevated">
                <Coins className="h-4 w-4 text-warning" /> Top Up Saldo
              </button>
              <button onClick={() => navigate('/quick-start')} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-background/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary px-4 text-[12px] font-semibold transition hover:border-primary/40 hover:bg-elevated/60">
                <BookOpen className="h-4 w-4 text-primary" /> Tutorial
              </button>
              {isPro && (
                <button onClick={() => navigate('/generate/video-edit')} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-violet/40 bg-violet/10 px-4 text-[12px] font-semibold text-violet transition hover:bg-violet/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet">
                  <Film className="h-4 w-4" /> ARKX AUTO Studio
                </button>
              )}
              <span className="inline-flex w-full items-center gap-2 text-[11px] font-semibold text-muted-foreground">
                <Shield className="h-3.5 w-3.5 text-success" /> {healthLoading && !healthSummary.checked ? 'Memeriksa status provider…' : healthSummary.down > 0 ? `${healthSummary.online} layanan siap dipakai · ${healthSummary.down} sedang bermasalah` : `${healthSummary.online} layanan siap dipakai`}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ============ ONBOARDING (user baru / belum pernah generate) ============ */}
      {/* Dulu 3 kartu langkah yang menautkan ulang tool yang sama dengan
          Quick Generate di bawah — sekarang satu banner ramping yang hanya
          mengarah ke /quick-start. Isi panduannya tetap ada di sana. */}
      {!hasData && (
        <section className="panel relative overflow-hidden rounded-2xl p-5">
          <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-violet/15 blur-3xl" />
          <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="eyebrow flex items-center gap-1.5 text-primary"><Sparkles className="h-3.5 w-3.5" /> Baru di sini?</div>
              <h2 className="mt-1.5 text-[15px] font-bold leading-snug">
                Ikuti panduan 3 langkah — dari pertama buka sampai dapat <span className="brand-text">video AI kamu sendiri</span> dalam 2 menit.
              </h2>
            </div>
            <button onClick={() => navigate('/quick-start')} className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-primary/30 bg-primary/10 min-h-[44px] px-4 py-2 text-[11px] font-bold text-primary transition hover:border-primary/50 sm:self-center">
              Lihat Panduan 3 Langkah <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </section>
      )}

      {/* ============ STATS ROW (di HP naik sebelum rail kanan) ============ */}
      <div className="max-lg:order-2 max-lg:mt-5">
      {genStats === null ? (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map(i => <div key={i} className="panel h-[110px] animate-pulse sm:h-[92px]" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          {[
            { label: 'Kredit Terpakai', value: genStats.totalCredits || 0, icon: Coins, tone: 'text-warning', grad: 'from-warning/20 to-transparent' },
            { label: 'Paket Aktif', value: planName, isText: true, icon: Crown, tone: 'text-violet', grad: 'from-violet/20 to-transparent' },
            { label: 'Total Generate', value: genStats.totalGenerates || 0, icon: Video, tone: 'text-primary', grad: 'from-primary/20 to-transparent' },
            { label: 'Tingkat Berhasil', value: genStats.successRate || 0, suffix: '%', icon: Target, tone: 'text-success', grad: 'from-success/20 to-transparent' },
          ].map((c, i) => (
            <div key={c.label} className={`panel group overflow-hidden p-3 transition duration-300 hover:-translate-y-0.5 hover:border-primary/30 sm:p-4`} style={{ animationDelay: `${i * 50}ms` }}>
              <span className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${c.grad} opacity-70`} aria-hidden />
              {/* Di layar HP kartu hanya ~174px lebar; layout horizontal lama
                  (ikon 40px + gap + padding) menyisakan ~90px untuk teks,
                  sehingga label "CREDITS TERPAKAI" dan nilai "Unlimited
                  Member Pro" terpotong elipsis ("CREDITS T…", "Unlimited
                  M…"). Di bawah sm isi kartu ditumpuk vertikal agar teks
                  memakai lebar penuh kartu; mulai sm kembali horizontal
                  seperti semula. Tanpa pemotongan elipsis: label/nilai yang
                  panjang membungkus ke baris berikut, bukan hilang. */}
              <div className="relative flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-border bg-background/50 sm:h-10 sm:w-10">
                  <c.icon className={`h-4 w-4 ${c.tone}`} />
                </span>
                <span className="w-full min-w-0">
                  <span className="eyebrow block">{c.label}</span>
                  {/* Baris nilai setinggi minimal tetap (min-h-7) agar keempat
                      kartu sejajar di desktop; min-h (bukan h) supaya nilai
                      yang membungkus dua baris di HP tidak terpotong.
                      Nilai teks (nama paket) memakai ukuran lebih kecil
                      supaya muat satu baris. */}
                  <span className={`mt-0.5 flex min-h-7 items-center break-words font-black leading-tight ${c.isText ? 'text-sm sm:text-[15px]' : 'text-xl'} ${c.tone}`}>
                    {c.isText ? c.value : <><AnimatedCounter value={c.value as number} />{c.suffix || ''}</>}
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      </div>

      {/* ============ MAIN GRID ============ */}
      <div className="flex flex-col">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 xl:grid-cols-4 max-lg:contents">
        <div className="space-y-5 lg:col-span-2 xl:col-span-3 max-lg:order-1">

          {/* QUICK GENERATE */}
          <Card variant="bordered" className="panel overflow-hidden bg-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl brand-gradient text-white icon-glow"><Zap className="h-4 w-4" /></span>
                <span className="text-sm font-bold">Mau buat apa hari ini?</span>
                <button onClick={() => navigate('/quick-start')} className="ml-auto flex min-h-[44px] items-center px-2 gap-1 text-[10px] font-bold uppercase tracking-wider text-primary transition hover:text-cyan">
                  Panduan <ChevronRight className="h-3 w-3" />
                </button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {DASHBOARD_SHORTCUTS.map((sc) => {
                  const ShortcutIcon = { Video, Sparkles, Wallet, Images }[sc.icon as 'Video' | 'Sparkles' | 'Wallet' | 'Images'] ?? Video
                  return (
                    <button key={sc.href} onClick={() => navigate(sc.href)} className="flex min-h-[76px] items-center gap-3 rounded-2xl border border-primary/25 bg-primary/[0.07] p-3 text-left transition hover:border-primary/50 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl brand-gradient text-white icon-glow"><ShortcutIcon className="h-5 w-5" /></span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-bold leading-tight">{sc.label}</span>
                        <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{sc.desc}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Fitur populer lainnya</p>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {QUICK_TOOLS.map((tool) => (
                  <button key={tool.label} onClick={() => navigate(tool.href)} className="group relative overflow-hidden rounded-2xl border border-border bg-background/40 p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-elevated/70 hover:shadow-[0_14px_36px_-20px_rgba(34,167,240,0.9)]">
                    <span className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br ${tool.grad} text-white icon-glow transition-transform group-hover:scale-110`}>{tool.icon}</span>
                    <span className="mt-2.5 block text-[12px] font-bold leading-tight">{tool.label}</span>
                    <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{tool.desc}</span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* RIWAYAT GENERATE TERBARU */}
          <Card variant="bordered" className="panel overflow-hidden bg-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary"><Clock3 className="h-4 w-4" /></span>
                <span className="text-sm font-bold">Riwayat Generate Terbaru</span>
                <button onClick={() => navigate('/hasil')} className="ml-auto flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary transition hover:bg-primary/10 hover:text-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Semua <ChevronRight className="h-3 w-3" /></button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {activity.length === 0 ? (
                <div className="py-6 text-center">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-border bg-background/40"><Clock3 className="h-6 w-6 text-muted-foreground/50" /></div>
                  <p className="mt-3 text-sm font-medium">Belum ada riwayat</p>
                  <p className="mt-1 text-xs text-muted-foreground">Generate pertamamu akan muncul di sini</p>
                  <button onClick={() => navigate('/generate/image-to-video')} className="mt-3 min-h-[44px] rounded-xl brand-gradient px-4 py-2 text-xs font-bold text-white transition hover:opacity-90">Buat Video Pertamamu</button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                  {activity.slice(0, 6).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openActivity(item)}
                      title={item.title}
                      aria-label={`Buka hasil: ${item.title}`}
                      className="group relative overflow-hidden rounded-xl border border-border bg-background/40 p-1.5 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <HistoryThumb item={item} />
                      <div className="mt-1.5 px-0.5">
                        <span className="block truncate text-[10px] font-medium">{item.title}</span>
                        <span className="mt-0.5 block text-[10px] text-muted-foreground">{timeAgo(item.time)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Detail penggunaan (statistik + status layanan) — default tertutup */}
          <button type="button" onClick={() => setDetailOpen((v) => !v)} aria-expanded={detailOpen} aria-controls="detail-penggunaan" className={`flex min-h-[44px] w-full items-center gap-2 rounded-2xl border px-4 py-2.5 text-left transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${detailOpen ? 'border-primary/40 bg-elevated' : 'border-border bg-surface'}`}>
            <BarChart3 className="h-4 w-4 text-primary" />
            <span className="text-sm font-bold">Detail Penggunaan</span>
            <span className="text-[11px] text-muted-foreground">statistik generate & status layanan</span>
            <ChevronDown className={`ml-auto h-4 w-4 text-muted-foreground transition-transform ${detailOpen ? 'rotate-180' : ''}`} />
          </button>
          {detailOpen && (
          <div id="detail-penggunaan" className="grid grid-cols-1 gap-5 md:grid-cols-5">
            <Card variant="bordered" className="panel overflow-hidden bg-surface md:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-xl border border-violet/25 bg-violet/15 text-violet"><BarChart3 className="h-4 w-4" /></span>
                  <span className="text-sm font-bold">Statistik Generate</span>
                  <span className="ml-auto text-[10px] text-muted-foreground">14 hari terakhir</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {genStats && genStats.generatesByDay.length > 0 ? (
                  <>
                    <div className="flex items-end justify-between">
                      <div><div className="text-2xl font-black"><AnimatedCounter value={genStats.totalGenerates} /></div><div className="eyebrow mt-0.5">Total Generate</div></div>
                      {hasData && <div className="text-right text-success"><span className="text-sm font-black">{genStats.successRate}%</span><span className="block text-[10px] text-muted-foreground">Tingkat berhasil</span></div>}
                    </div>
                    <MiniBarChart data={genStats.generatesByDay} maxBars={10} />
                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3 text-center">
                      <div><div className="text-base font-black text-success"><AnimatedCounter value={genStats.successfulGenerates} /></div><div className="eyebrow mt-0.5">Sukses</div></div>
                      <div><div className="text-base font-black text-destructive"><AnimatedCounter value={genStats.failedGenerates} /></div><div className="eyebrow mt-0.5">Gagal</div></div>
                      <div><div className="text-base font-black">{genStats.avgDurationSec}s</div><div className="eyebrow mt-0.5">Rata-rata</div></div>
                    </div>
                  </>
                ) : (
                  <div className="py-8 text-center"><BarChart3 className="mx-auto h-8 w-8 text-muted-foreground/30" /><p className="mt-2 text-xs font-medium text-muted-foreground">Belum ada data 14 hari terakhir</p></div>
                )}
              </CardContent>
            </Card>

            <Card variant="bordered" className="panel overflow-hidden bg-surface md:col-span-3">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-xl border border-success/25 bg-success/15 text-success"><Gauge className="h-4 w-4" /></span>
                  <span className="text-sm font-bold">Status Provider AI</span>
                  {healthAt && (
                    <span className="hidden text-[10px] text-muted-foreground md:inline" title={new Date(healthAt).toLocaleString('id-ID')}>
                      · diperbarui {timeAgo(new Date(healthAt).toISOString())}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                    <span className="text-[10px] font-bold text-muted-foreground sm:hidden">{healthSummary.online} online · {healthSummary.busy} sibuk · {healthSummary.down} down · {healthSummary.nokey} belum terhubung</span>
                    <span className="hidden items-center gap-1.5 text-[10px] sm:flex" title="Online"><span className="h-2 w-2 rounded-full bg-success shadow-[0_0_6px_rgba(52,211,153,0.6)]" /><span className="font-bold text-success">{healthSummary.online}</span></span>
                    <span className="hidden items-center gap-1.5 text-[10px] sm:flex" title="Sibuk"><span className="h-2 w-2 rounded-full bg-warning" /><span className="font-bold text-warning">{healthSummary.busy}</span></span>
                    <span className="hidden items-center gap-1.5 text-[10px] sm:flex" title="Down"><span className="h-2 w-2 rounded-full bg-destructive" /><span className="font-bold text-destructive">{healthSummary.down}</span></span>
                    <span className="hidden items-center gap-1.5 text-[10px] sm:flex" title="Belum terhubung"><span className="h-2 w-2 rounded-full bg-muted-foreground/50" /><span className="font-bold text-muted-foreground">{healthSummary.nokey}</span></span>
                    <button onClick={runHealth} disabled={healthLoading} className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-background/50 transition hover:bg-elevated disabled:opacity-50" aria-label="Perbarui status provider" title="Perbarui status provider">
                      {healthLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-1.5">
                  {HEALTH_PROVIDERS.map((provider) => {
                    const h = health[provider]
                    const k = (keys as any)[provider] || []
                    const active = k.filter((x: any) => x.status === 'active' || x.status === 'unknown').length
                    const meta = h ? STATUS_META[h.status] : STATUS_META.nokey
                    const latencyColor = h?.latencyMs != null ? (h.latencyMs < 400 ? 'text-success' : h.latencyMs < 900 ? 'text-warning' : 'text-destructive') : 'text-muted-foreground/50'
                    return (
                      <a key={provider} href="/providers" title={h?.detail} className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/40 px-2 py-1.5 transition-all hover:border-primary/30 hover:bg-elevated/60">
                        <span className="min-w-0">
                          <span className="block truncate text-[10px] font-semibold">{provider}</span>
                          {h?.creditsLabel && <span className="block truncate font-mono text-[10px] text-success/90">{h.creditsLabel}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {h ? <span className={`text-[10px] font-bold ${meta.text}`}>{meta.label}</span> : <span className="font-mono text-[10px] text-muted-foreground">{k.length > 0 ? `${active}/${k.length}` : 'belum terhubung'}</span>}
                          <span className={`sr-only`}>respons {h?.latencyMs ?? '-'} milidetik</span>
                          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                        </span>
                      </a>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          </div>
          )}
        </div>

        {/* ============ RIGHT RAIL ============ */}
        <aside className="space-y-5 max-lg:order-3">
          {/* Paket Saya */}
          <div className="panel relative overflow-hidden rounded-3xl border-violet/30 bg-gradient-to-br from-violet/20 via-surface to-primary/10 p-5 shadow-[0_24px_70px_-44px_rgba(139,92,246,0.9)]">
            <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-violet/25 blur-2xl" />
            <div className="relative flex items-center justify-between">
              <div className="flex items-center gap-2"><Crown className="h-4 w-4 text-warning" fill="currentColor" /><span className="eyebrow text-warning/90">Paket Saya</span></div>
              <span className={isPro ? 'pill border-success/25 text-success' : 'pill text-muted-foreground'}>{isPro ? 'Aktif' : 'Belum Upgrade'}</span>
            </div>
            <div className="relative mt-3">
              <div className="text-xl font-black leading-tight">{planName}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">{isPro ? 'Generasi unlimited · semua fitur premium terbuka' : 'Upgrade ke Pro untuk akses tanpa batas'}</div>
              {isPro ? (
                <ul className="mt-4 space-y-2 text-[11px] text-muted-foreground">
                  {['Generate Tanpa Batas', 'Akses Semua Model Premium', 'Prioritas & Kualitas 4K', 'Prioritas Server'].map((f) => (
                    <li key={f} className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" /> {f}</li>
                  ))}
                </ul>
              ) : (
                <ul className="mt-4 space-y-2 text-[11px] text-muted-foreground">
                  {['Generate terbatas', 'Model premium terkunci', 'Kualitas standar', 'Antrean regular'].map((f) => (
                    <li key={f} className="flex items-center gap-2"><Lock className="h-3.5 w-3.5 shrink-0" /> {f}</li>
                  ))}
                </ul>
              )}
              {!isPro && (
                <button onClick={() => navigate('/upgrade-pro')} className="mt-5 w-full rounded-xl brand-gradient px-4 py-2.5 text-xs font-bold text-white shadow-[0_12px_36px_-16px_rgba(139,92,246,0.95)] transition hover:-translate-y-0.5">
                  Upgrade Sekarang
                </button>
              )}
            </div>
          </div>

          {/* Update & Informasi */}
          <Card variant="bordered" className="panel bg-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary"><Gift className="h-4 w-4" /></span>
                <span className="text-sm font-bold">Update & Informasi</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {[
                { eyebrow: 'Promo Spesial', desc: 'Paket Unlimited & top up saldo tersedia', icon: Gift, tone: 'text-fuchsia-400', border: 'border-violet/25', bg: 'bg-violet/10', href: '/saldo' },
                { eyebrow: 'Fitur Baru', desc: 'Video Upscale 2K/4K · HD · 30fps', icon: ArrowUp, tone: 'text-primary', border: 'border-primary/20', bg: 'bg-primary/10', href: '/generate/upscale-video' },
                { eyebrow: 'Panduan', desc: 'Cara generate video AI pertama kamu', icon: BookOpen, tone: 'text-warning', border: 'border-border', bg: 'bg-background/40', href: '/quick-start' },
              ].map((u) => (
                <button key={u.eyebrow} onClick={() => navigate(u.href)} className={`flex w-full items-center gap-2.5 rounded-xl border ${u.border} ${u.bg} p-2.5 text-left transition hover:border-primary/40`}>
                  <u.icon className={`h-5 w-5 shrink-0 ${u.tone}`} />
                  <span className="min-w-0">
                    <span className="eyebrow block" style={{ color: 'inherit' }}>{u.eyebrow}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">{u.desc}</span>
                  </span>
                  <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                </button>
              ))}
            </CardContent>
          </Card>

          {/* Bantuan Cepat */}
          <Card variant="bordered" className="panel bg-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-success/25 bg-success/10 text-success"><Headphones className="h-4 w-4" /></span>
                <span className="text-sm font-bold">Bantuan Cepat</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              {HELP_LINKS.map((h) => {
                const cls = 'flex items-center gap-2 rounded-xl border border-border bg-background/40 p-2.5 text-left transition-all hover:border-primary/30 hover:bg-elevated/60'
                const inner = (
                  <>
                    <span className="text-primary">{h.icon}</span>
                    <span className="text-[10px] font-semibold leading-tight">{h.label}</span>
                  </>
                )
                if (h.action === 'featureRequest') return <button key={h.label} ref={featureTriggerRef} onClick={() => setFeatureOpen(true)} className={cls}>{inner}</button>
                return h.href?.startsWith('http') ? (
                  <a key={h.label} href={h.href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>
                ) : (
                  <button key={h.label} onClick={() => h.href && navigate(h.href)} className={cls}>{inner}</button>
                )
              })}
            </CardContent>
          </Card>
        </aside>
      </div>
      </div>

      {/* Request Fitur — masukan ketik member, masuk ke Notifikasi admin */}
      {featureOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="feature-dialog-title"
          onClick={() => { if (!featureSending) setFeatureOpen(false) }}
        >
          <div ref={featureDialogRef} className="panel w-full max-w-md overflow-hidden rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3 border-b border-border p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl brand-gradient text-white icon-glow"><Sparkles className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <h3 id="feature-dialog-title" className="text-sm font-bold">Request Fitur ARKX Motion Studio</h3>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">Tulis fitur atau gaya yang kamu butuhkan. Masukan langsung masuk ke Notifikasi admin.</p>
              </div>
              <button onClick={() => { if (!featureSending) setFeatureOpen(false) }} className="rounded-lg p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label="Tutup">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                autoFocus
                aria-label="Deskripsi fitur yang diminta"
                value={featureText}
                onChange={(e) => setFeatureText(e.target.value)}
                rows={5}
                maxLength={2000}
                placeholder="Contoh: Tambahkan gaya produk 'Review Video' di ARKX AUTO Studio — durasi 30 detik, subtitle otomatis."
                className="w-full resize-none rounded-xl border border-border bg-background/60 px-3 py-2.5 text-[13px] placeholder:text-muted-foreground/50 focus:border-primary/50 focus:outline-none"
              />
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Minimal 10 karakter</span>
                <span>{featureText.length}/2000</span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border p-3">
              <button onClick={() => setFeatureOpen(false)} disabled={featureSending} className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-accent disabled:opacity-40">Batal</button>
              <button onClick={submitFeatureRequest} disabled={featureSending || featureText.trim().length < 10} className="flex items-center gap-1.5 rounded-xl brand-gradient px-4 py-2 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-40">
                {featureSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Kirim ke Admin
              </button>
            </div>
          </div>
        </div>
      )}
    </PageContent>
  )
}
