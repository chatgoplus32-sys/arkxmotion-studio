import { ReactNode, useState, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { CLONE_VOICE_ENABLED } from '@/lib/featureFlags'
import { trackCmdUse, topFrequent } from '@/lib/cmdUsage'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { useTokenSyncStore } from '@/stores/tokenSyncStore'
import { sendNotification } from '@/lib/notify'
import {
  LayoutDashboard,
  Search,
  Video,
  Image,
  Settings,
  Zap,
  LogOut,
  Shield,
  ShieldCheck,
  Key,
  KeyRound,
  ClipboardCheck,
  Activity,
  Lock,
  Wallet,
  Wand2,
  BarChart3,
  Coins,
  SlidersHorizontal,
  Bell,
  ImagePlus,
  LayoutGrid,
  ExternalLink,
  Globe,
  Puzzle,
  Mic,
  Eraser,
  ArrowUpFromLine,
  Music,
  Volume2,
  Shirt,
  Crown,
  X,
  ArrowRight,
  Gem,
  FileCog,
  Images,
  Clapperboard,
  Drama,
  HeartPulse,
  Megaphone,
  MailPlus,
  Share2,
  Scissors,
  ListOrdered,
  ChevronsLeft,
  ChevronsRight,
  ChevronRight,
  ChevronDown,
  Banknote,
  History,
  Users,
  AudioWaveform,
  ListMusic,
  Sparkles,
  Film,
  Headphones,
  BookOpen,
  Server,
} from 'lucide-react'

interface NavItem {
  label: string
  href: string
  icon: ReactNode
  /** Penjelasan satu baris berbahasa awam — tampil di bawah label & tooltip. */
  desc?: string
  badge?: string
  comingSoon?: boolean
  pro?: boolean
}

const mainNav: NavItem[] = [
  { label: 'Dashboard', desc: 'Ringkasan aktivitas & pintasan fitur', href: '/dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
  { label: 'Hasil Saya', desc: 'Semua hasil yang sudah kamu buat', href: '/hasil', icon: <Images className="h-4 w-4" /> },
  { label: 'Antrean Generate', desc: 'Proses pembuatan yang sedang berjalan', href: '/queue', icon: <ListOrdered className="h-4 w-4" /> },
  { label: 'Aktivitas Generate', desc: 'Status job Nexabot kamu', href: '/my-generation-activity', icon: <Activity className="h-4 w-4" /> },
]

const createNav: NavItem[] = [
  { label: 'Drama Cina', desc: 'Buat video drama bersambung', href: '/generate/dracin', icon: <Drama className="h-4 w-4" />, pro: true },
  { label: 'Motion Control', desc: 'Karakter bergerak mengikuti video referensi', href: '/generate/motion', icon: <Video className="h-4 w-4" /> },
  { label: 'Shorts Studio', desc: 'Video pendek vertikal untuk Shorts/Reels', href: '/generate/shorts', icon: <Clapperboard className="h-4 w-4" /> },
  { label: 'Image to Video', desc: 'Ubah foto menjadi video', href: '/generate/image-to-video', icon: <Image className="h-4 w-4" /> },
  { label: 'Video Faceless', desc: 'Video narasi dari tema, naskah dulu baru bayar (ARKX Muller)', href: '/generate/faceless', icon: <Clapperboard className="h-4 w-4" /> },
  { label: 'Motion Grafis', desc: 'Animasi tulisan & grafik dari tema (ARKX Muller)', href: '/generate/motion-grafis', icon: <Film className="h-4 w-4" /> },
  { label: 'AI Image Studio', desc: 'Buat gambar dari teks', href: '/generate/image-studio', icon: <Sparkles className="h-4 w-4" /> },
  { label: 'ARKX AUTO Studio', desc: 'Video otomatis dari satu ide', href: '/generate/video-edit', icon: <Film className="h-4 w-4" />, pro: true },
  { label: 'ARKX Animasi', desc: 'Animasi dari gambar yang kamu unggah', href: '/generate/arkx-health', icon: <HeartPulse className="h-4 w-4" />, pro: true },
  { label: 'ARKX Affiliate Automation', desc: 'Video produk massal untuk afiliasi', href: '/generate/affiliate-automation', icon: <Megaphone className="h-4 w-4" />, pro: true },
  { label: 'Multi-Agent', desc: 'Beberapa AI bekerja bersama untuk kontenmu', href: '/generate/multi-agent', icon: <Users className="h-4 w-4" />, pro: true },
  { label: 'Edit Image', desc: 'Ubah & perbaiki gambar dengan AI', href: '/generate/edit-image', icon: <ImagePlus className="h-4 w-4" /> },
  { label: 'Virtual Try-On', desc: 'Coba pakaian secara virtual di foto', href: '/generate/virtual-tryon', icon: <Shirt className="h-4 w-4" /> },
  { label: 'Travel Photo', desc: 'Foto perjalanan sinematik dari potretmu', href: '/generate/travel-photo', icon: <Globe className="h-4 w-4" /> },
  { label: 'Auto Content', desc: 'Konten terjadwal, dibuat otomatis', href: '/generate/auto-content', icon: <LayoutGrid className="h-4 w-4" /> },
]

const audioNav: NavItem[] = [
  // AI Song Cover & H3 Music Avatar disembunyikan sementara: hanya RunningHub (KOID).
  { label: 'Voice Over', desc: 'Ubah teks menjadi suara narasi', href: '/generate/voice-over', icon: <Volume2 className="h-4 w-4" /> },
  // Clone Voice disembunyikan sementara (CLONE_VOICE_ENABLED di lib/featureFlags).
  ...(CLONE_VOICE_ENABLED
    ? [{ label: 'Clone Voice', desc: 'Duplikasi suaramu untuk dibaca AI', href: '/generate/clone-voice', icon: <Mic className="h-4 w-4" /> }]
    : []),
  { label: 'Lip Sync', desc: 'Foto wajah berbicara mengikuti audio (ARKX Muller)', href: '/generate/lip-sync', icon: <Video className="h-4 w-4" /> },
  { label: 'Music Generator', desc: 'Buat musik dari deskripsi teks', href: '/generate/music-generator', icon: <Music className="h-4 w-4" /> },
  { label: 'AI Music Studio', desc: 'Studio musik AI lengkap', href: '/generate/music-studio', icon: <ListMusic className="h-4 w-4" /> },
  { label: 'Suno Music', desc: 'Musik & lagu dengan Suno', href: '/generate/suno-music', icon: <AudioWaveform className="h-4 w-4" /> },
  { label: 'ARKX Music', desc: 'Lagu Suno (ARKX Studio) & Lyria (ARKX Muller)', href: '/generate/arkx-music', icon: <Headphones className="h-4 w-4" /> },
]

// Grup "ARKX PSbot AI" lama hanya berisi 1 item — dibubarkan. Kedua tool upscale
// video (RunningHub & ARKX PSbot) fungsinya sama tapi provider & harganya beda,
// jadi keduanya tinggal di sini dengan label yang menyebut providernya,
// bukan dua label nyaris identik ("Video Upscaler" vs "Upscale Video").
const enhanceNav: NavItem[] = [
  { label: 'Menghapus Watermark', desc: 'Bersihkan watermark dari video/gambar', href: '/generate/watermark-remover', icon: <Eraser className="h-4 w-4" /> },
  // Video Upscale (RunningHub) disembunyikan sementara: provider KOID, pakai ARKX PSbot.
  { label: 'Tingkatkan Kualitas Video', desc: 'Video jadi lebih tajam (hingga HD/4K)', href: '/generate/upscale-video', icon: <ArrowUpFromLine className="h-4 w-4" /> },
  { label: 'Tingkatkan Kualitas Foto', desc: 'Foto jadi lebih tajam & detail', href: '/generate/upscaler', icon: <Wand2 className="h-4 w-4" /> },
  { label: 'Gemini Tools', desc: 'Alat bantu AI Gemini lainnya', href: '/tools/gemini-tools', icon: <Gem className="h-4 w-4" />, pro: true },
  { label: 'Bersihkan Metadata', desc: 'Hapus info tersembunyi dari file', href: '/tools/metadata-cleaner', icon: <FileCog className="h-4 w-4" /> },
]

// Top up per layanan diakses dari panel saldo di header & halaman Saldo Layanan.
// Premium Booster dan Token Bank tidak dijual → menu mati dihapus.
// Item harian untuk semua member.
const toolsNavBase: NavItem[] = [
  { label: 'Saldo Layanan', desc: 'Saldo, paket & riwayat pembayaran', href: '/saldo', icon: <Wallet className="h-4 w-4" /> },
  { label: 'Add-on Akun', desc: 'Email siap pakai untuk akun tambahan', href: '/addon-akun', icon: <MailPlus className="h-4 w-4" /> },
  { label: 'Lisensi Bulanan', desc: 'Lisensi member baru via PayGateMe', href: '/license', icon: <KeyRound className="h-4 w-4" /> },
  { label: 'Affiliate Tools', desc: 'Alat bantu untuk affiliate', href: '/tools/affiliate', icon: <Share2 className="h-4 w-4" /> },
  { label: 'Riset TikTok Shop', desc: 'Produk, kreator, video & live TikTok Shop yang sedang laku (ARKX Muller)', href: '/tools/riset-tiktok', icon: <Search className="h-4 w-4" /> },
]

// Item teknis: digabung ke grup "Lanjutan" yang default tertutup supaya
// member awam tidak kewalahan — tetap satu klik untuk yang butuh.
const advancedNav: NavItem[] = [
  { label: 'Akun Layanan AI', desc: 'Hubungkan akun AI (token/API key) milikmu', href: '/providers', icon: <Zap className="h-4 w-4" /> },
  { label: 'Kunci Gemini API', desc: 'API key Gemini pribadi', href: '/tools/gemini-keys', icon: <Key className="h-4 w-4" /> },
  { label: 'Pengaturan', desc: 'Profil & pengaturan akun', href: '/settings', icon: <Settings className="h-4 w-4" /> },
  { label: 'Plugin', desc: 'Plugin & ekstensi tambahan', href: '/plugins', icon: <Puzzle className="h-4 w-4" /> },
]

interface SidebarProps {
  collapsed?: boolean
  onToggleMini?: () => void
  onClose?: () => void
}

export function Sidebar({ collapsed = false, onToggleMini, onClose }: SidebarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, token, logout } = useAuthStore()
  const addToast = useToastStore((state) => state.addToast)
  const syncUnread = useTokenSyncStore((s) => s.unread)
  const [pendingCount, setPendingCount] = useState(0)
  // Grup "Admin · Sistem" default tertutup; pilihan admin tersimpan.
  const [adminSystemOpen, setAdminSystemOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('arkxmotion.sidebar.adminSystemOpen') === '1' } catch { return false }
  })
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('arkxmotion.sidebar.advancedOpen') === '1' } catch { return false }
  })
  const toggleAdvanced = () => {
    setAdvancedOpen((v) => {
      const next = !v
      try { localStorage.setItem('arkxmotion.sidebar.advancedOpen', next ? '1' : '0') } catch { /* abaikan */ }
      return next
    })
  }
  const toggleAdminSystem = () => {
    setAdminSystemOpen((v) => {
      const next = !v
      try { localStorage.setItem('arkxmotion.sidebar.adminSystemOpen', next ? '1' : '0') } catch { /* abaikan */ }
      return next
    })
  }
  // Tooltip mode mini: label muncul saat hover/fokus. Tidak bisa memakai
  // tooltip CSS murni di dalam <nav> karena nav memakai overflow-y-auto
  // (tooltip absolute akan terpotong) — jadi tooltip dirender fixed di
  // level <aside>, di luar container scroll.
  const [miniTip, setMiniTip] = useState<{ label: string; top: number } | null>(null)
  const showMiniTip = (label: string) => (e: React.MouseEvent | React.FocusEvent) => {
    if (!mini) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMiniTip({ label, top: rect.top + rect.height / 2 })
  }
  const hideMiniTip = () => setMiniTip(null)
  // Satu state untuk dua tampilan: drawer tersembunyi di mobile, rail ikon
  // (mini) di desktop. Dulu ada state lokal terpisah yang tidak sinkron.
  const mini = collapsed
  const prevPendingRef = useRef<number | null>(null)
  const lastNotifiedRef = useRef(0)

  const isPro = user?.role === 'admin' || user?.plan === 'pro'

  const withSyncBadge = (item: NavItem) =>
    item.href === '/providers' && syncUnread > 0
      ? { ...item, badge: syncUnread > 99 ? '99+' : String(syncUnread) }
      : item
  const toolsNav = toolsNavBase.map(withSyncBadge)
  const advancedNavShown = advancedNav.map(withSyncBadge)

  const handleLogout = () => {
    logout()
    navigate('/', { replace: true })
    setTimeout(() => { if (window.location.pathname !== '/') window.location.replace('/') }, 100)
  }

  useEffect(() => {
    if (user?.role !== 'admin' || !token) return

    const fetchPending = () => {
      fetch('/api/admin/users/pending', {
        headers: { 'Authorization': `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.json()
        })
        .then(data => {
          const count = data.users?.length || 0
          const prev = prevPendingRef.current
          prevPendingRef.current = count
          setPendingCount(count)

          // Pendaftaran baru terdeteksi → toast + notifikasi browser (maks 1×/60 detik)
          const now = Date.now()
          if (prev !== null && count > prev && now - lastNotifiedRef.current > 60000) {
            lastNotifiedRef.current = now
            const n = count - prev
            addToast(`👤 ${n} pendaftaran baru menunggu persetujuan (${count} pending)`, 'warning')
            sendNotification('👤 Pendaftaran Member Baru', {
              body: `${n} pendaftaran baru menunggu persetujuan admin. Total ${count} pending.`,
            })
          }
        })
        .catch((e) => { if (import.meta.env.DEV) console.warn('[sidebar] fetchPending failed:', e) })
    }

    fetchPending()
    const interval = setInterval(fetchPending, 30000)
    return () => clearInterval(interval)
  }, [user, token, addToast])

  // Admin dipecah dua: 5 item harian tetap terlihat, 7 item operasional yang
  // jarang dipakai pindah ke grup "Admin · Sistem" yang bisa diciutkan
  // (default tertutup, pilihan tersimpan di localStorage).
  const adminNav: NavItem[] = [
    { label: 'User Management', href: '/admin/users', icon: <Shield className="h-4 w-4" />, badge: pendingCount > 0 ? String(pendingCount) : undefined },
    { label: 'Member & Saldo', desc: 'Saldo, paket & generate semua member', href: '/admin/member-overview', icon: <Wallet className="h-4 w-4" /> },
    { label: 'Approval TopUp', href: '/admin/topup', icon: <Banknote className="h-4 w-4" /> },
    { label: 'Partner ARKX API', href: '/admin/api-partners', icon: <Key className="h-4 w-4" /> },
    { label: 'Portal Reseller', href: 'https://arkxmotion-studio.win/portal', icon: <Globe className="h-4 w-4" /> },
    { label: 'Membership', href: '/admin/membership', icon: <Users className="h-4 w-4" /> },
    { label: 'Lisensi Member Baru', href: '/admin/license', icon: <KeyRound className="h-4 w-4" /> },
    { label: 'Upload Token', href: '/admin/tokens', icon: <Key className="h-4 w-4" /> },
    { label: 'Order Token', href: '/admin/orders', icon: <ClipboardCheck className="h-4 w-4" /> },
  ]

  const adminSystemNav: NavItem[] = [
    { label: 'Usage Analytics', href: '/admin/analytics', icon: <BarChart3 className="h-4 w-4" /> },
    { label: 'Activity Feed', href: '/admin/activity', icon: <History className="h-4 w-4" /> },
    { label: 'Credit Management', href: '/admin/credits', icon: <Coins className="h-4 w-4" /> },
    { label: 'Affiliate Admin', href: '/admin/affiliate', icon: <Share2 className="h-4 w-4" /> },
    { label: 'Nexabot Sessions', href: '/admin/nexabot-sessions', icon: <Server className="h-4 w-4" /> },
    { label: 'System Settings', href: '/admin/settings', icon: <SlidersHorizontal className="h-4 w-4" /> },
    { label: 'System Health', href: '/admin/health', icon: <Activity className="h-4 w-4" /> },
    { label: 'Notifications', href: '/admin/notifications', icon: <Bell className="h-4 w-4" /> },
  ]

  const allNavItems = [...mainNav, ...createNav, ...audioNav, ...enhanceNav, ...toolsNav, ...advancedNavShown, ...adminNav, ...adminSystemNav]
  const byHref = new Map(allNavItems.map((i) => [i.href, i]))
  const frequentItems = topFrequent(6).map((href) => byHref.get(href)).filter(Boolean) as NavItem[]

  const isActive = (href: string) => location.pathname === href || location.pathname.startsWith(href + '/')

  const renderNavGroup = (items: NavItem[], label?: string, opts?: { collapsible?: boolean; open?: boolean; onToggle?: () => void }) => (
    <div className="space-y-1">
      {label && !mini && opts?.collapsible ? (
        <button
          type="button"
          onClick={opts.onToggle}
          aria-expanded={opts.open}
          className="flex min-h-[44px] w-full items-center gap-2 px-3 pb-1 pt-3 text-left"
          title={opts.open ? 'Ciutkan grup' : 'Bentangkan grup'}
        >
          {label.startsWith('Admin') && <ShieldCheck className="h-3 w-3 text-violet" />}
          <span className={cn('eyebrow', label.startsWith('Admin') && 'text-violet/80')}>{label}</span>
          <span className="rounded-md border border-border px-1.5 py-px text-[10px] font-bold text-muted-foreground">{items.length}</span>
          <ChevronDown className={cn('ml-auto h-3.5 w-3.5 text-muted-foreground transition-transform', opts.open && 'rotate-180')} />
        </button>
      ) : label && !mini ? (
        <div className="flex items-center gap-2 px-3 pb-1 pt-3">
          {label === 'Admin' && <ShieldCheck className="h-3 w-3 text-violet" />}
          <span className={cn('eyebrow', label === 'Admin' && 'text-violet/80')}>{label}</span>
          <span className="h-px flex-1 bg-gradient-to-r from-border to-transparent" aria-hidden />
        </div>
      ) : null}
      {mini && label && <div className="mx-3 my-2.5 h-px bg-border/70" aria-hidden />}
      {(!opts?.collapsible || opts.open || mini) && items.map((item) => {
        const external = item.href.startsWith('http')
        const active = !external && isActive(item.href)
        const baseClass = cn(
          'group relative flex items-center gap-3 rounded-xl px-3 py-3 text-[13px] transition-all duration-200',
          mini && 'justify-center px-0',
          active
            ? 'border border-primary/25 bg-gradient-to-r from-primary/[0.16] to-violet/[0.08] font-semibold text-foreground shadow-[0_10px_28px_-18px_rgba(34,167,240,0.85)]'
            : external
              ? 'border border-transparent text-muted-foreground hover:border-violet/20 hover:bg-violet/[0.08] hover:text-foreground'
              : 'border border-transparent text-muted-foreground hover:bg-accent/70 hover:text-foreground'
        )
        if (item.comingSoon) {
          return (
            <div key={item.href} className={cn(baseClass, 'cursor-not-allowed opacity-45')} title={`${item.label} — Coming Soon`} onMouseEnter={showMiniTip(`${item.label} — Coming Soon`)} onMouseLeave={hideMiniTip}>
              <span className="shrink-0 text-muted-foreground">{item.icon}</span>
              {!mini && <span className="line-through">{item.label}</span>}
              {!mini && <span className="pill ml-auto border-none text-muted-foreground"><Lock className="h-2.5 w-2.5" /> Soon</span>}
            </div>
          )
        }
        if (external) {
          return (
            <a key={item.href} href={item.href} target="_blank" rel="noopener noreferrer" className={baseClass} title={mini ? item.label : `${item.label} — buka di tab baru`} onMouseEnter={showMiniTip(item.label)} onMouseLeave={hideMiniTip} onFocus={showMiniTip(item.label)} onBlur={hideMiniTip}>
              <span className="grid shrink-0 place-items-center text-muted-foreground group-hover:text-violet">{item.icon}</span>
              {!mini && (<span className="min-w-0 flex-1"><span className="block truncate">{item.label}</span>{item.desc && <span className="block truncate text-[10px] font-normal leading-tight text-muted-foreground/80">{item.desc}</span>}</span>)}
              {!mini && <ExternalLink className="ml-auto h-3.5 w-3.5 opacity-45 group-hover:opacity-90" />}
            </a>
          )
        }
        return (
          <Link
            key={item.href}
            to={item.href}
            aria-current={active ? 'page' : undefined}
            onClick={() => { onClose?.(); trackCmdUse(item.href) }}
            className={baseClass}
            title={mini ? `${item.label}${item.pro && !isPro ? ' (Pro)' : ''}` : (item.desc ? `${item.label} — ${item.desc}` : undefined)}
            onMouseEnter={showMiniTip(item.desc ? `${item.label} — ${item.desc}` : item.label)}
            onMouseLeave={hideMiniTip}
            onFocus={showMiniTip(item.desc ? `${item.label} — ${item.desc}` : item.label)}
            onBlur={hideMiniTip}
          >
            {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full brand-gradient" aria-hidden />}
            <span className={cn('relative grid shrink-0 place-items-center', active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')}>
              {item.icon}
              {mini && item.pro && !isPro && (
                <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-warning ring-2 ring-card" aria-hidden />
              )}
              {mini && item.badge && (
                <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-primary ring-2 ring-card" aria-hidden />
              )}
            </span>
            {!mini && (<span className="min-w-0 flex-1"><span className="block truncate">{item.label}</span>{item.desc && <span className="block truncate text-[10px] font-normal leading-tight text-muted-foreground/80">{item.desc}</span>}</span>)}
            {item.pro && !isPro && !mini && (
              <span className="ml-auto rounded-md border border-violet/25 bg-violet/15 px-1.5 py-px text-[9px] font-black tracking-wide text-violet">PRO</span>
            )}
            {item.badge && !mini && (
              <span className="ml-auto rounded-md border border-primary/25 bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">{item.badge}</span>
            )}
          </Link>
        )
      })}
    </div>
  )

  return (
    <aside
      className={cn(
        'glass-panel sticky top-0 flex h-screen flex-col border-r border-border/80 transition-[width] duration-300',
        mini ? 'w-[76px]' : 'w-[264px]'
      )}
    >
      {/* Brand + toggle mode mini */}
      <div className={cn('relative flex min-h-16 shrink-0 items-center border-b border-border/70 px-4 py-1', mini && 'justify-center px-2')}>
        {mini ? (
          <div className="flex w-full flex-col items-center gap-1">
            <img src="/favicon-64.png" alt="ARKXMotion" className="h-7 w-7 object-contain" />
            <button
              onClick={() => onToggleMini?.()}
              className="grid min-h-[36px] w-11 place-items-center rounded-md border border-border bg-elevated text-muted-foreground transition hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              title="Perluas menu"
              aria-label="Perluas menu"
            >
              <ChevronsRight className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 icon-glow">
              <img src="/favicon-64.png" alt="" className="h-7 w-7 object-contain" />
            </span>
            <div className="ml-2.5 min-w-0">
              <img src="/landing/arkx-logo-brand.webp" alt="ARKXMotion Studio" className="sidebar-brand-logo h-6 w-auto max-w-[132px] object-contain" />
              <div className="mt-0.5 text-[9px] font-black uppercase tracking-[0.24em] text-muted-foreground">Studio</div>
            </div>
            <button
              onClick={() => onToggleMini?.()}
              className="ml-auto hidden h-7 w-7 shrink-0 place-items-center rounded-lg border border-border/70 bg-elevated/60 text-muted-foreground transition hover:border-primary/35 hover:text-primary lg:grid"
              title="Perkecil menu"
              aria-label="Perkecil menu"
            >
              <ChevronsLeft className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        {onClose && (
          <button
            onClick={onClose}
            className={cn('grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden', mini ? 'absolute right-0 top-1' : 'ml-1')}
            title="Tutup menu"
            aria-label="Tutup menu"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-2">
        {frequentItems.length > 0 && !mini && (
          <div className="px-3 pb-1 pt-2">
            <div className="mb-1.5 flex items-center gap-2">
              <Zap className="h-3 w-3 text-warning" fill="currentColor" />
              <span className="eyebrow text-warning/80">Sering Dipakai</span>
              <span className="h-px flex-1 bg-gradient-to-r from-warning/20 to-transparent" aria-hidden />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {frequentItems.slice(0, 5).map((item) => (
                <Link
                  key={`fav-${item.href}`}
                  to={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  onClick={() => { onClose?.(); trackCmdUse(item.href) }}
                  className={cn(
                    'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                    isActive(item.href)
                      ? 'border-primary/25 bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/30 hover:text-foreground'
                  )}
                  title={item.desc ? `${item.label} — ${item.desc}` : item.label}
                >
                  <span className="shrink-0 text-primary">{item.icon}</span>
                  <span className="max-w-[110px] truncate">{item.label}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
        {renderNavGroup(mainNav)}
        {renderNavGroup(createNav, 'Buat')}
        {renderNavGroup(audioNav, 'Audio')}
        {renderNavGroup(enhanceNav, 'Sempurnakan')}
        {renderNavGroup(toolsNav, 'Akun & Saldo')}
        {renderNavGroup(advancedNavShown, 'Lanjutan', { collapsible: true, open: advancedOpen, onToggle: toggleAdvanced })}
        {user?.role === 'admin' && renderNavGroup(adminNav, 'Admin')}
        {user?.role === 'admin' && renderNavGroup(adminSystemNav, 'Admin · Sistem', { collapsible: true, open: adminSystemOpen, onToggle: toggleAdminSystem })}
      </nav>

      {/* Tooltip mode mini (fixed, di luar <nav> agar tidak terpotong scroll). */}
      {mini && miniTip && (
        <div
          className="pointer-events-none fixed left-[84px] z-[70] -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-xl"
          style={{ top: miniTip.top }}
          aria-hidden
        >
          {miniTip.label}
        </div>
      )}

      <div className="shrink-0 border-t border-border/70">
        {!isPro && (
          <div className="p-2.5 pb-0">
            <Link
              to="/upgrade-pro"
              onClick={() => { onClose?.(); trackCmdUse('/upgrade-pro') }}
              title={mini ? 'Upgrade Pro' : undefined}
              onMouseEnter={showMiniTip('Upgrade Pro')}
              onMouseLeave={hideMiniTip}
              onFocus={showMiniTip('Upgrade Pro')}
              onBlur={hideMiniTip}
              className={cn(
                'group relative overflow-hidden rounded-xl border border-violet/25 bg-gradient-to-br from-violet/20 via-primary/10 to-transparent px-3 py-2.5 transition-all hover:border-violet/45 hover:shadow-[0_10px_30px_-16px_rgba(139,92,246,0.9)]',
                mini ? 'flex justify-center px-0' : 'flex items-center gap-2.5'
              )}
            >
              <span className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-violet/20 blur-xl" aria-hidden />
              <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg brand-gradient text-white icon-glow">
                <Crown className="h-4 w-4" />
              </span>
              {!mini && (
                <span className="relative min-w-0 flex-1">
                  <span className="block text-[13px] font-bold leading-tight text-foreground">Upgrade Pro</span>
                  <span className="block text-[10px] leading-tight text-muted-foreground">Buka semua fitur premium</span>
                </span>
              )}
              {!mini && <ArrowRight className="relative h-3.5 w-3.5 shrink-0 text-violet transition group-hover:translate-x-0.5" />}
            </Link>
          </div>
        )}
        <div className="p-2.5">
          <div className={cn('glass-panel flex items-center gap-2.5 rounded-xl p-2.5', mini && 'justify-center')}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-cyan to-violet p-px">
              <span className="grid h-full w-full place-items-center rounded-full bg-card text-xs font-black text-foreground">
                {user?.name?.charAt(0).toUpperCase() || 'U'}
              </span>
            </span>
            {!mini && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{user?.name || 'User'}</span>
                  <span className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                    {user?.role === 'admin' ? (
                      <span className="pill border-violet/25 text-violet">Admin</span>
                    ) : user?.plan === 'pro' ? (
                      <span className="pill border-warning/25 text-warning"><Crown className="h-2.5 w-2.5" /> Pro</span>
                    ) : (
                      <span className="pill">Free</span>
                    )}
                  </span>
                </span>
                <button
                  onClick={handleLogout}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                  title="Keluar"
                  aria-label="Keluar"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}
