import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageContent } from '@/components/layout'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { useProviderManager } from '@/stores/providerManager'
import { useAuthStore } from '@/stores/authStore'
import { calculateStats, DashboardStats } from '@/lib/stats'
import { getResults, getLogs, type LogEntry } from '@/lib/backgroundTasks'
import { adminWhatsappLink } from '@/lib/payment'
import { checkAllProviderHealth, HEALTH_PROVIDERS, ProviderHealth } from '@/lib/providerHealth'
import { getAppAuthToken } from '@/lib/cdn'
import { useToastStore } from '@/stores/toastStore'
import {
  Video, Image, Zap, Wand2, ArrowRight, Music,
  BarChart3, Target, Clock3, Coins, RefreshCw, Loader2,
  CheckCircle2, XCircle, Gauge, ChevronRight,
  Play, Crown, Sparkles, Gift, Headphones, ArrowUpRight, Scissors,
  MessageCircle, ArrowUp, BookOpen, Shield, FolderOpen,
  Send, X, Lock
} from 'lucide-react'

const STATUS_META: Record<string, { dot: string; label: string; text: string }> = {
  online: { dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]', label: 'Online', text: 'text-emerald-400' },
  busy: { dot: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]', label: 'Sibuk', text: 'text-amber-400' },
  down: { dot: 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.6)]', label: 'Down', text: 'text-red-400' },
  nokey: { dot: 'bg-white/20', label: 'No key', text: 'text-white/40' },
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
    <div className="flex items-end gap-1.5 h-[88px] pt-2">
      {bars.map((bar, i) => {
        const h = Math.max((bar.count / maxVal) * 100, 6)
        const dayLabel = new Date(bar.date).toLocaleDateString('id-ID', { weekday: 'short' })
        const isToday = bar.date === new Date().toISOString().slice(0, 10)
        return (
          <div key={bar.date} className="flex-1 flex flex-col items-center gap-1.5 group">
            <span className="text-[11px] font-medium text-white/70 opacity-0 group-hover:opacity-100 transition bg-black/60 px-1.5 py-0.5 rounded-full border border-white/10">{bar.count}</span>
            <div className={`w-full rounded-t-lg transition-all duration-700 ${isToday ? 'bg-gradient-to-t from-[#00A8FF] to-cyan-300 shadow-[0_0_12px_rgba(0,168,255,0.4)]' : 'bg-gradient-to-t from-cyan-500/20 to-cyan-500/40 group-hover:from-[#00A8FF]/50 group-hover:to-cyan-400/60'}`} style={{ height: `${h}%`, minHeight: '6px', transitionDelay: `${i * 40}ms` }} />
            <span className={`text-[10px] font-mono ${isToday ? 'text-cyan-300 font-bold' : 'text-white/35'}`}>{dayLabel}</span>
          </div>
        )
      })}
    </div>
  )
}

interface RecentActivity { id: string; type: string; title: string; time: string; status: 'done' | 'error'; url?: string }

/** Format lama log adalah "HH:MM:SS", bukan tanggal yang bisa diparsing. */
function logTimeToIso(log: LogEntry): string {
  if (log.at) return new Date(log.at).toISOString()
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(log.time || '')
  if (match) {
    const d = new Date()
    d.setHours(Number(match[1]), Number(match[2]), Number(match[3]), 0)
    return d.toISOString()
  }
  return log.time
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
      title: r.prompt?.trim() || r.model || r.page,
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

  getLogs().slice(-5).reverse().forEach((l, idx) => {
    const id = `log:${l.at ?? l.time}:${idx}`
    if (seen.has(id)) return
    seen.add(id)
    items.push({ id, type: 'background', title: l.msg, time: logTimeToIso(l), status: l.level === 'error' ? 'error' : 'done' })
  })

  return items.sort((a, b) => {
    const ta = new Date(a.time).getTime()
    const tb = new Date(b.time).getTime()
    if (Number.isNaN(ta)) return 1
    if (Number.isNaN(tb)) return -1
    return tb - ta
  }).slice(0, 8)
}

const QUICK_TOOLS = [
  { label: 'Motion Control', desc: 'Video gerakan → karakter AI', icon: <Scissors className="h-6 w-6" />, href: '/generate/motion', grad: 'from-[#0066FF] to-[#00A8FF]' },
  { label: 'Image to Video', desc: 'Foto jadi video sinematik', icon: <Video className="h-6 w-6" />, href: '/generate/image-to-video', grad: 'from-[#7B2FFF] to-[#B14DFF]' },
  { label: 'Edit Image', desc: 'Edit gambar dengan AI', icon: <Image className="h-6 w-6" />, href: '/generate/edit-image', grad: 'from-[#00C853] to-[#00E676]' },
  { label: 'Video Upscale', desc: '4K / HD · 30 fps', icon: <ArrowUp className="h-6 w-6" />, href: '/generate/video-upscaler', grad: 'from-[#0066FF] to-[#00D4FF]' },
  { label: 'Voice Over', desc: 'AI voice · podcast & karaoke', icon: <Music className="h-6 w-6" />, href: '/generate/voice-over', grad: 'from-[#00A8FF] to-[#7B2FFF]' },
  { label: 'AI Upscaler', desc: 'Upscale & retouch foto', icon: <Wand2 className="h-6 w-6" />, href: '/generate/upscaler', grad: 'from-[#8B5CF6] to-[#C084FC]' },
  { label: 'Music Generator', desc: 'Buat musik dengan AI', icon: <Music className="h-6 w-6" />, href: '/generate/music-generator', grad: 'from-[#FFB020] to-[#FF8A00]' },
]

// Aksi tersering di hero — sengaja subset dari QUICK_TOOLS, bukan mengulang semuanya.
const HERO_ACTIONS = [
  { label: 'Motion Control', desc: 'Video → karakter AI', icon: <Scissors className="h-5 w-5" />, href: '/generate/motion', grad: 'from-[#0066FF] to-[#00A8FF]' },
  { label: 'Image to Video', desc: 'Foto jadi video', icon: <Video className="h-5 w-5" />, href: '/generate/image-to-video', grad: 'from-[#7B2FFF] to-[#B14DFF]' },
  { label: 'Edit Image', desc: 'Edit gambar AI', icon: <Image className="h-5 w-5" />, href: '/generate/edit-image', grad: 'from-[#00C853] to-[#00E676]' },
  { label: 'Hasil Saya', desc: 'Semua karyamu', icon: <FolderOpen className="h-5 w-5" />, href: '/hasil', grad: 'from-[#00A8FF] to-[#7B2FFF]' },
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
  { label: 'Top Up & Saldo', icon: <Coins className="h-4 w-4" />, href: '/saldo' },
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
  const [, setHealthAt] = useState<number | null>(null)
  const addToast = useToastStore((s) => s.addToast)
  const [featureOpen, setFeatureOpen] = useState(false)
  const [featureText, setFeatureText] = useState('')
  const [featureSending, setFeatureSending] = useState(false)
  const featureDialogRef = useRef<HTMLDivElement>(null)
  const featureTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!featureOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !featureSending) {
        setFeatureOpen(false)
        return
      }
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
  }, [featureOpen, featureSending])

  const greeting = useMemo(() => {
    const h = new Date().getHours()
    if (h < 11) return 'Selamat pagi'
    if (h < 15) return 'Selamat siang'
    if (h < 19) return 'Selamat sore'
    return 'Selamat malam'
  }, [])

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

  const healthSummary = useMemo(() => {
    // Hitung hanya provider yang hasil pengeceannya benar-benar tersedia —
    // memakai jumlah semua provider membuat narasi "3/9 online" saat 6
    // di antaranya belum dicek sama sekali.
    const checked = Object.values(health)
    const count = (status: string) => checked.filter((h) => h.status === status).length
    return {
      online: count('online'),
      busy: count('busy'),
      down: count('down'),
      nokey: count('nokey'),
      total: checked.length,
    }
  }, [health])

  const hasData = (genStats?.totalGenerates || 0) > 0
  const planName = user?.role === 'admin' ? 'Unlimited Member Pro' : user?.plan === 'pro' ? 'Pro Plan' : 'Free Plan'

  return (
    <PageContent className="space-y-4 sm:space-y-5">

      {/* ============ HERO — PANEL AKSI CEPAT ============ */}
      <section className="relative overflow-hidden rounded-[26px] border border-cyan-400/25 bg-[#050A15] shadow-[0_0_60px_rgba(0,102,255,0.28)]">
        <div className="brand-hairline" aria-hidden="true" />
        <img
          src="/landing/hero-fantasy.webp"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-[-12%] hidden h-full w-[50%] object-cover object-[62%_38%] opacity-25 sm:block"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050A15] via-[#050A15]/85 to-transparent" />

        <div className="relative p-5 sm:p-6 lg:p-7 max-w-[680px]">
          <div className="flex items-center gap-2.5">
            <span className="arkx-brand-mark grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-[#050510]">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="flex min-w-0 flex-col leading-none">
              <span className="brand-text brand-wordmark text-[12px] font-black">ARKXMOTION</span>
              <span className="mt-1 text-[8px] font-bold uppercase tracking-[0.34em] text-cyan-200/45">STUDIO</span>
            </span>
          </div>
          <p className="mt-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-cyan-100/40">
            Web · Image · Video — satu workspace untuk semua ide kamu.
          </p>
          <h1 className="mt-2 text-[26px] font-black italic leading-[1] tracking-tight sm:text-[32px]">
            <span className="bg-gradient-to-r from-white via-cyan-100 to-cyan-200 bg-clip-text text-transparent">{greeting}, {(user as any)?.name || 'Kreator'}</span>
          </h1>
          <p className="mt-1.5 text-[13px] text-cyan-100/55">Mau lanjut proyek terakhir, atau bikin yang baru?</p>

          {activity[0] && (
            <button onClick={() => {
              const latest = activity[0]
              if (!latest?.url) return navigate('/hasil')
              if (/^https?:\/\//i.test(latest.url)) return window.open(latest.url, '_blank', 'noopener,noreferrer')
              if (latest.url.startsWith('/')) return navigate(latest.url)
              navigate('/hasil')
            }} className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-cyan-400/20 bg-white/[0.04] p-3 text-left transition hover:border-cyan-400/40 hover:bg-white/[0.07]">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#00A8FF] to-[#00D4FF] text-black"><Play className="h-4 w-4" fill="currentColor" /></span>
              <span className="min-w-0">
                <span className="block text-[9px] font-black uppercase tracking-[0.16em] text-cyan-300">Lanjutkan</span>
                <span className="block truncate text-[12px] font-semibold text-white/85">{activity[0].title} · {timeAgo(activity[0].time)}</span>
              </span>
              <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-cyan-300" />
            </button>
          )}

          <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {HERO_ACTIONS.map((a) => (
              <button key={a.label} onClick={() => navigate(a.href)} className="group relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.05] to-transparent p-3 text-left transition-all hover:-translate-y-0.5 hover:border-cyan-400/30 hover:shadow-[0_8px_28px_rgba(0,168,255,0.18)]">
                <span className={`grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br ${a.grad} text-white shadow-[0_4px_16px_rgba(0,0,0,0.4)] transition-transform group-hover:scale-110`}>{a.icon}</span>
                <span className="mt-2.5 block text-[12px] font-bold leading-tight text-white">{a.label}</span>
                <span className="mt-0.5 block text-[9px] leading-tight text-white/45">{a.desc}</span>
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button onClick={() => navigate('/saldo')} className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-[12px] font-semibold text-white/85 backdrop-blur transition hover:border-cyan-400/40 hover:bg-white/[0.1]"><Coins className="h-4 w-4 text-amber-400" /> Cek Saldo</button>
            <button onClick={() => navigate('/quick-start')} className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-[12px] font-semibold text-white/85 backdrop-blur transition hover:border-cyan-400/40 hover:bg-white/[0.1]"><BookOpen className="h-4 w-4 text-cyan-300" /> Tutorial</button>
            <span className="ml-auto inline-flex items-center gap-2 text-[11px] font-semibold text-cyan-100/45">
              <Shield className="h-3.5 w-3.5 text-emerald-400" /> {healthSummary.online}/{healthSummary.total} provider online
            </span>
          </div>
        </div>
      </section>

      {/* ============ ONBOARDING (user baru / belum pernah generate) ============ */}
      {!hasData && (
        <section className="relative overflow-hidden rounded-2xl border border-cyan-400/20 bg-gradient-to-br from-[#0B1526] via-[#0A1128] to-[#120A2A] p-5 shadow-[0_0_30px_rgba(0,168,255,0.15)]">
          <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#00A8FF]/10 blur-3xl" />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-[380px]">
              <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.22em] text-cyan-300"><Sparkles className="h-3.5 w-3.5" /> Mulai 3 Langkah</div>
              <h2 className="mt-1.5 font-bold text-[17px] leading-snug text-white">Hanya 2 menit dari pertama kali buka hingga dapat <span className="text-cyan-300">video AI kamu sendiri</span>.</h2>
            </div>
            <div className="flex flex-wrap items-stretch gap-2 sm:gap-3">
              {[
                { n: '1', title: 'Pilih Tool', sub: 'Motion · Image · Bulk', href: '/generate/motion' },
                { n: '2', title: 'Upload & Isi', sub: 'Foto / video / teks', href: '/generate/image-to-video' },
                { n: '3', title: 'Generate!', sub: 'AI proses & hasil siap', href: '/quick-start' },
              ].map(s => (
                <button key={s.n} onClick={() => navigate(s.href)} className="group flex w-[100px] flex-col items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-3 text-center transition-all hover:border-cyan-400/40 hover:bg-white/[0.07] sm:w-[130px]">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-[#00A8FF] to-[#00D4FF] text-[13px] font-black text-black">{s.n}</span>
                  <span className="text-[11px] font-bold text-white/90">{s.title}</span>
                  <span className="text-[8px] leading-tight text-white/45">{s.sub}</span>
                </button>
              ))}
            </div>
            <button onClick={() => navigate('/quick-start')} className="hidden shrink-0 items-center gap-1.5 self-start rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-[10px] font-bold text-cyan-300 transition hover:border-cyan-400/50 lg:inline-flex">
              Panduan lengkap <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </section>
      )}

      {/* ============ STATS ROW ============ */}
      {genStats === null ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 animate-pulse">
          {[1,2,3,4].map(i => <div key={i} className="h-[88px] rounded-2xl border border-white/5 bg-white/[0.03]" />)}
        </div>
      ) : (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {[
          { label: 'Credits Terpakai', value: genStats?.totalCredits || 0, icon: Coins, text: 'text-amber-400', grad: 'from-amber-500/15 to-yellow-500/5', border: 'border-amber-400/20' },
          { label: 'Paket Aktif', value: planName, isText: true, icon: Crown, text: 'text-purple-300', grad: 'from-[#7B2FFF]/20 to-[#8B5CF6]/5', border: 'border-purple-400/25' },
          { label: 'Total Generate', value: genStats?.totalGenerates || 0, icon: Video, text: 'text-cyan-300', grad: 'from-cyan-500/15 to-blue-500/5', border: 'border-cyan-400/20' },
          { label: 'Success Rate', value: genStats?.successRate || 0, suffix: '%', icon: Target, text: 'text-emerald-400', grad: 'from-emerald-500/15 to-teal-500/5', border: 'border-emerald-400/20' },
        ].map((c, i) => (
          <div key={c.label} className={`relative overflow-hidden rounded-2xl border ${c.border} bg-gradient-to-br ${c.grad} p-3.5 sm:p-4 transition hover:-translate-y-0.5`} style={{ animationDelay: `${i * 50}ms` }}>
            <div className={`flex items-center gap-2.5 ${c.isText ? '' : ''}`}>
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.06] border border-white/10"><c.icon className={`h-4 w-4 ${c.text}`} /></div>
              <div className="min-w-0">
                <div className="text-[9px] font-black uppercase tracking-[0.18em] text-white/40">{c.label}</div>
                <div className={`text-lg font-black leading-tight ${c.text} truncate`}>
                  {c.isText ? c.value : <><AnimatedCounter value={c.value as number} />{c.suffix || ''}</>}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
      )}

      {/* ============ MAIN GRID ============ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">

          {/* QUICK GENERATE */}
          <Card variant="bordered" className="overflow-hidden border-cyan-400/15 bg-gradient-to-b from-[#0B1526] to-[#0A1128]">
            <CardHeader className="pb-2.5">
              <CardTitle className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-[#00A8FF] to-[#00D4FF] shadow-[0_0_16px_rgba(0,168,255,0.45)]"><Zap className="h-4 w-4 text-black" /></span>
                <span className="font-bold">Quick Generate</span>
                <span className="ml-auto text-[10px] font-mono uppercase tracking-wider text-cyan-300/70">Semua Mode</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {QUICK_TOOLS.map((tool) => (
                  <button key={tool.label} onClick={() => navigate(tool.href)} className="group relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.04] to-transparent p-3 text-left transition-all hover:-translate-y-0.5 hover:border-cyan-400/30 hover:shadow-[0_8px_28px_rgba(0,168,255,0.18)]">
                    <div className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br ${tool.grad} text-white shadow-[0_4px_16px_rgba(0,0,0,0.4)] transition-transform group-hover:scale-110`}>{tool.icon}</div>
                    <div className="mt-2.5 text-[12px] font-bold leading-tight text-white">{tool.label}</div>
                    <div className="mt-0.5 text-[9px] leading-tight text-white/45">{tool.desc}</div>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* RIWAYAT GENERAT TERBARU */}
          <Card variant="bordered" className="overflow-hidden border-cyan-400/15 bg-[#0B1526]/60">
            <CardHeader className="pb-2.5">
              <CardTitle className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-[#00A8FF]/25 to-cyan-400/10 text-cyan-300"><Clock3 className="h-4 w-4" /></span>
                <span className="font-bold">Riwayat Generate Terbaru</span>
                <button onClick={() => navigate('/hasil')} className="ml-auto flex items-center gap-1 text-[11px] font-semibold text-cyan-300 transition hover:text-cyan-200">Semua <ChevronRight className="h-3 w-3" /></button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {activity.length === 0 ? (
                <div className="py-6 text-center">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/[0.04]"><Clock3 className="h-6 w-6 text-white/25" /></div>
                  <p className="mt-3 text-sm font-medium">Belum ada riwayat</p>
                  <p className="mt-1 text-xs text-white/35">Generate pertamamu akan muncul di sini</p>
                  <button onClick={() => navigate('/generate/motion')} className="mt-3 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black transition hover:bg-white/90">Mulai Generate</button>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {activity.slice(0, 6).map((item) => (
                    <div key={item.id} className="group relative overflow-hidden rounded-xl border border-white/10 bg-[#0B1526] p-1.5">
                      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gradient-to-br from-cyan-500/20 to-purple-600/20">
                        {item.url ? (
                          <img src={item.url} alt={item.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                        ) : (
                          <div className="grid h-full w-full place-items-center">
                            {item.status === 'done' ? <CheckCircle2 className="h-7 w-7 text-emerald-400" /> : <XCircle className="h-7 w-7 text-red-400" />}
                          </div>
                        )}
                        <span className={`absolute bottom-1 right-1 rounded-full border px-1 py-0.5 text-[8px] font-bold ${item.status === 'done' ? 'border-emerald-400/30 bg-emerald-500/20 text-emerald-400' : 'border-red-400/30 bg-red-500/20 text-red-400'}`}>{item.status === 'done' ? 'Selesai' : 'Error'}</span>
                      </div>
                      <div className="mt-1 px-0.5">
                        <span title={item.title} className="block truncate text-[8px] font-medium text-white/55">{item.title}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* STATS CHART + PROVIDER HEALTH */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
            {/* Statistics */}
            <Card variant="bordered" className="overflow-hidden border-cyan-400/15 bg-[#0B1526]/60 md:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-[#7B2FFF]/30 to-purple-600/20 text-purple-300"><BarChart3 className="h-4 w-4" /></span>
                  <span className="font-bold text-sm">Statistik Generate</span>
                  <span className="ml-auto text-[10px] font-mono text-white/30">10 hari terakhir</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {genStats && genStats.generatesByDay.length > 0 ? (
                  <>
                    <div className="flex items-end justify-between">
                      <div><div className="text-2xl font-black text-white"><AnimatedCounter value={genStats.totalGenerates} /></div><div className="text-[9px] font-bold uppercase tracking-widest text-white/40">Total Generate</div></div>
                      {hasData && <div className="text-right text-emerald-400"><span className="block text-sm font-black">{genStats.successRate}%</span><span className="text-[9px] text-white/35">Tingkat sukses</span></div>}
                    </div>
                    <MiniBarChart data={genStats.generatesByDay} maxBars={10} />
                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/5 pt-3 text-center">
                      <div><div className="text-base font-black text-emerald-400"><AnimatedCounter value={genStats.successfulGenerates} /></div><div className="text-[9px] font-bold uppercase tracking-wider text-white/40">Sukses</div></div>
                      <div><div className="text-base font-black text-red-400"><AnimatedCounter value={genStats.failedGenerates} /></div><div className="text-[9px] font-bold uppercase tracking-wider text-white/40">Gagal</div></div>
                      <div><div className="text-base font-black text-white">{genStats.avgDurationSec}s</div><div className="text-[9px] font-bold uppercase tracking-wider text-white/40">Rata-rata</div></div>
                    </div>
                  </>
                ) : (
                  <div className="py-8 text-center"><BarChart3 className="mx-auto h-8 w-8 text-white/15" /><p className="mt-2 text-xs font-medium text-white/35">Belum ada data 10 hari terakhir</p></div>
                )}
              </CardContent>
            </Card>

            {/* Provider Health */}
            <Card variant="bordered" className="overflow-hidden border-cyan-400/15 bg-[#0B1526]/60 md:col-span-3">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-emerald-500/25 to-teal-500/15 text-emerald-400"><Gauge className="h-4 w-4" /></span>
                  <span className="font-bold text-sm">Status Provider AI</span>
                  <div className="ml-auto flex items-center gap-1.5">
                    <span className="hidden items-center gap-1.5 sm:flex text-[10px]"><span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]" /><span className="font-bold text-emerald-400">{healthSummary.online}</span></span>
                    <span className="hidden items-center gap-1.5 sm:flex text-[10px]"><span className="h-2 w-2 rounded-full bg-amber-400" /><span className="font-bold text-amber-400">{healthSummary.busy}</span></span>
                    <span className="hidden items-center gap-1.5 sm:flex text-[10px]"><span className="h-2 w-2 rounded-full bg-red-400" /><span className="font-bold text-red-400">{healthSummary.down}</span></span>
                    <span className="hidden items-center gap-1.5 sm:flex text-[10px]"><span className="h-2 w-2 rounded-full bg-white/25" /><span className="font-bold text-white/45">{healthSummary.nokey}</span></span>
                    <button onClick={runHealth} disabled={healthLoading} aria-label="Perbarui status provider" title="Perbarui status provider" className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.03] transition hover:bg-white/[0.06] disabled:opacity-50">{healthLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}</button>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-1.5">
                  {[...HEALTH_PROVIDERS, 'wavespeed'].slice(0, 11).map((provider) => {
                    const h = health[provider]
                    const k = (keys as any)[provider] || []
                    const active = k.filter((x: any) => x.status === 'active' || x.status === 'unknown').length
                    const meta = h ? STATUS_META[h.status] : STATUS_META.nokey
                    const latencyColor = h?.latencyMs != null ? (h.latencyMs < 400 ? 'text-emerald-400' : h.latencyMs < 900 ? 'text-amber-400' : 'text-red-400') : 'text-white/30'
                    return (
                      <a key={provider} href="/providers" title={h?.detail} className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2 py-1.5 transition-all hover:border-cyan-400/20 hover:bg-white/[0.04]">
                        <span className="min-w-0">
                          <span className="block text-[10px] font-semibold text-white/75 truncate">{provider}</span>
                          {h?.creditsLabel && (
                            <span className="block truncate text-[8.5px] font-mono text-emerald-400/80">{h.creditsLabel}</span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {h ? <span className={`text-[9px] font-bold ${meta.text}`}>{meta.label}</span> : <span className="text-[9px] font-mono text-white/35">{k.length > 0 ? `${active}/${k.length}` : 'no key'}</span>}
                          <span className={`hidden text-[9px] font-mono sm:inline ${latencyColor}`}>{h?.latencyMs ?? '—'}ms</span>
                          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                        </span>
                      </a>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* ============ RIGHT RAIL ============ */}
        <aside className="space-y-4">
          {/* Paket Anda */}
          <div className="relative overflow-hidden rounded-2xl border border-purple-400/25 bg-gradient-to-br from-[#1A1033] via-[#150E29] to-[#0A1128] p-5 shadow-[0_0_34px_rgba(123,47,255,0.22)]">
            <div className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-[#7B2FFF]/25 blur-2xl" />
            <div className="relative flex items-center justify-between">
              <div className="flex items-center gap-2"><Crown className="h-4 w-4 text-yellow-400" fill="currentColor" /><span className="text-[10px] font-black uppercase tracking-[0.2em] text-yellow-400/90">Paket Saya</span></div>
              <span className={isPro
                ? 'rounded-full border border-emerald-400/25 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-400'
                : 'rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[9px] font-bold text-white/50'}>{isPro ? 'Aktif' : 'Belum Upgrade'}</span>
            </div>
            <div className="relative mt-3">
              <div className="text-lg font-black leading-tight text-white">{planName}</div>
              <div className="text-[11px] text-purple-300/60">{isPro ? 'Generasi Unlimited · Akses fitur premium terbuka' : 'Upgrade ke Pro untuk akses tanpa batas'}</div>
              {isPro ? (
                <ul className="mt-3 space-y-1.5 text-[11px] text-purple-100/70">
                  <li className="flex items-center gap-1.5"><CheckCircle2 className="h-3 w-3 text-emerald-400" /> Generate Tanpa Batas</li>
                  <li className="flex items-center gap-1.5"><CheckCircle2 className="h-3 w-3 text-emerald-400" /> Akses Semua Model Premium</li>
                  <li className="flex items-center gap-1.5"><CheckCircle2 className="h-3 w-3 text-emerald-400" /> Prioritas & Kualitas 4K</li>
                  <li className="flex items-center gap-1.5"><CheckCircle2 className="h-3 w-3 text-emerald-400" /> Prioritas Server</li>
                </ul>
              ) : (
                <ul className="mt-3 space-y-1.5 text-[11px] text-white/45">
                  <li className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Generate terbatas</li>
                  <li className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Model premium terkunci</li>
                  <li className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Kualitas standar</li>
                  <li className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Antrean regular</li>
                </ul>
              )}
              {!isPro && <button onClick={() => navigate('/upgrade-pro')} className="mt-4 w-full rounded-xl bg-gradient-to-r from-[#7B2FFF] to-[#B44DFF] px-4 py-2 text-xs font-bold text-white shadow-[0_0_24px_rgba(123,47,255,0.5)] transition hover:-translate-y-0.5">Upgrade Sekarang</button>}
            </div>
          </div>

          {/* Update & Informasi */}
          <Card variant="bordered" className="border-cyan-400/15 bg-[#0B1526]/60">
            <CardHeader className="pb-2.5">
              <CardTitle className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-cyan-500/25 to-teal-500/15 text-cyan-300"><Gift className="h-4 w-4" /></span>
                <span className="font-bold text-sm">Update & Informasi</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <button onClick={() => navigate('/saldo')} className="flex w-full items-center gap-2.5 rounded-xl border border-purple-400/20 bg-gradient-to-r from-purple-500/15 to-pink-500/10 p-2.5 text-left transition hover:border-purple-400/35">
                <Gift className="h-5 w-5 shrink-0 text-pink-400" />
                <div className="min-w-0"><div className="text-[10px] font-black uppercase tracking-wider text-pink-300">Promo Spesial</div><div className="text-[10px] leading-tight text-white/60 truncate">Unlimited Mingguan — Rp 250.000an</div></div>
                <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-white/30" />
              </button>
              <button onClick={() => navigate('/generate/video-upscaler')} className="flex w-full items-center gap-2.5 rounded-xl border border-cyan-400/15 bg-cyan-500/10 p-2.5 text-left transition hover:border-cyan-400/30">
                <ArrowUp className="h-5 w-5 shrink-0 text-cyan-400" />
                <div className="min-w-0"><div className="text-[10px] font-black uppercase tracking-wider text-cyan-300">Fitur Baru</div><div className="text-[10px] leading-tight text-white/60 truncate">Video Upscale 2K/4K · HD · 30fps</div></div>
                <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-white/30" />
              </button>
              <button onClick={() => navigate('/quick-start')} className="flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-2.5 text-left transition hover:border-white/20">
                <BookOpen className="h-5 w-5 shrink-0 text-amber-400" />
                <div className="min-w-0"><div className="text-[10px] font-black uppercase tracking-wider text-amber-300">Panduan</div><div className="text-[10px] leading-tight text-white/60 truncate">Cara generate video AI pertama kamu</div></div>
                <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-white/30" />
              </button>
            </CardContent>
          </Card>

          {/* Bantuan Cepat */}
          <Card variant="bordered" className="border-cyan-400/15 bg-[#0B1526]/60">
            <CardHeader className="pb-2.5">
              <CardTitle className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-emerald-500/25 to-cyan-500/15 text-emerald-400"><Headphones className="h-4 w-4" /></span>
                <span className="font-bold text-sm">Bantuan Cepat</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              {HELP_LINKS.map((h) => {
                const cls = 'flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5 text-left transition-all hover:border-cyan-400/25 hover:bg-white/[0.04]'
                const inner = (
                  <>
                    <span className="text-cyan-300">{h.icon}</span>
                    <span className="text-[10px] font-semibold text-white/70 leading-tight">{h.label}</span>
                  </>
                )
                if (h.action === 'featureRequest') {
                  return (
                    <button key={h.label} ref={featureTriggerRef} onClick={() => setFeatureOpen(true)} className={cls}>{inner}</button>
                  )
                }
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

      {/* Request Fitur — masukan ketik member, masuk ke Notifikasi admin */}
      {featureOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="feature-dialog-title"
          onClick={() => { if (!featureSending) setFeatureOpen(false) }}
        >
          <div
            ref={featureDialogRef}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#0B1526] shadow-[0_24px_80px_rgba(0,0,0,0.6)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 border-b border-white/5 p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-cyan-500/25 to-blue-500/15 text-cyan-300">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="feature-dialog-title" className="text-sm font-bold text-white">Request Fitur ARKX Motion Studio</h3>
                <p className="mt-0.5 text-[11px] leading-snug text-white/50">Tulis fitur atau gaya yang kamu butuhkan. Masukan langsung masuk ke Notifikasi admin.</p>
              </div>
              <button
                onClick={() => { if (!featureSending) setFeatureOpen(false) }}
                className="rounded-lg p-1 text-white/40 transition hover:bg-white/5 hover:text-white"
                aria-label="Tutup"
              >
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
                className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[13px] text-white placeholder:text-white/25 focus:border-cyan-400/40 focus:outline-none"
              />
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-white/40">
                <span>Minimal 10 karakter</span>
                <span>{featureText.length}/2000</span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-white/5 p-3">
              <button
                onClick={() => setFeatureOpen(false)}
                disabled={featureSending}
                className="rounded-xl border border-white/10 px-3.5 py-2 text-xs font-semibold text-white/60 transition hover:bg-white/5 disabled:opacity-40"
              >
                Batal
              </button>
              <button
                onClick={submitFeatureRequest}
                disabled={featureSending || featureText.trim().length < 10}
                className="flex items-center gap-1.5 rounded-xl brand-gradient px-4 py-2 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-40"
              >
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
