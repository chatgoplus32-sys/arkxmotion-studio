import { ReactNode, useState, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { NAV_GROUPS, NAV_ITEMS, itemsInGroup, searchNav, type NavGroupId } from '@/lib/navMenu'
import { BrandLogo } from './BrandLogo'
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
  ListOrdered,
  ChevronsLeft,
  ChevronsRight,
  ChevronDown,
  Banknote,
  History,
  Users,
  AudioWaveform,
  ListMusic,
  Sparkles,
  Film,
  Headphones,
  Server,
  BookOpenText,
  Type,
  Rocket,
  Speech,
  Rotate3d,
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

const ICONS: Record<string, ReactNode> = {
  LayoutDashboard: <LayoutDashboard className="h-5 w-5" />, Images: <Images className="h-5 w-5" />,
  ListOrdered: <ListOrdered className="h-5 w-5" />, Activity: <Activity className="h-5 w-5" />,
  Image: <Image className="h-5 w-5" />, Video: <Video className="h-5 w-5" />,
  Clapperboard: <Clapperboard className="h-5 w-5" />, Drama: <Drama className="h-5 w-5" />,
  Rotate3d: <Rotate3d className="h-5 w-5" />,
  Film: <Film className="h-5 w-5" />, HeartPulse: <HeartPulse className="h-5 w-5" />,
  Megaphone: <Megaphone className="h-5 w-5" />, Users: <Users className="h-5 w-5" />,
  LayoutGrid: <LayoutGrid className="h-5 w-5" />, Sparkles: <Sparkles className="h-5 w-5" />,
  ImagePlus: <ImagePlus className="h-5 w-5" />, Shirt: <Shirt className="h-5 w-5" />,
  Globe: <Globe className="h-5 w-5" />, Eraser: <Eraser className="h-5 w-5" />,
  ArrowUpFromLine: <ArrowUpFromLine className="h-5 w-5" />, Wand2: <Wand2 className="h-5 w-5" />,
  Volume2: <Volume2 className="h-5 w-5" />, Mic: <Mic className="h-5 w-5" />,
  Music: <Music className="h-5 w-5" />, ListMusic: <ListMusic className="h-5 w-5" />,
  AudioWaveform: <AudioWaveform className="h-5 w-5" />, Headphones: <Headphones className="h-5 w-5" />,
  Wallet: <Wallet className="h-5 w-5" />, KeyRound: <KeyRound className="h-5 w-5" />,
  MailPlus: <MailPlus className="h-5 w-5" />, Share2: <Share2 className="h-5 w-5" />,
  Search: <Search className="h-5 w-5" />, Gem: <Gem className="h-5 w-5" />,
  FileCog: <FileCog className="h-5 w-5" />, Zap: <Zap className="h-5 w-5" />,
  Key: <Key className="h-5 w-5" />, Settings: <Settings className="h-5 w-5" />,
  Puzzle: <Puzzle className="h-5 w-5" />,
  BookOpenText: <BookOpenText className="h-5 w-5" />, Type: <Type className="h-5 w-5" />,
  Rocket: <Rocket className="h-5 w-5" />, Speech: <Speech className="h-5 w-5" />,
}

const toNavItem = (i: (typeof NAV_ITEMS)[number]): NavItem => ({
  label: i.label, desc: i.desc, href: i.href, pro: i.pro,
  icon: ICONS[i.icon] ?? <LayoutGrid className="h-4 w-4" />,
})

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
  // Grup menu member bisa dilipat; pilihan tersimpan. Default: Utama &
  // Buat Video terbuka, sisanya tertutup agar drawer tidak terlalu panjang.
  const [groupOpen, setGroupOpen] = useState<Partial<Record<NavGroupId, boolean>>>(() => {
    try { return JSON.parse(localStorage.getItem('arkxmotion.sidebar.groupOpen') || '{}') } catch { return {} }
  })
  const isGroupOpen = (id: NavGroupId) =>
    groupOpen[id] ?? NAV_GROUPS.find((g) => g.id === id)?.defaultOpen ?? false
  const toggleGroup = (id: NavGroupId) => {
    setGroupOpen((prev) => {
      const next = { ...prev, [id]: !(prev[id] ?? NAV_GROUPS.find((g) => g.id === id)?.defaultOpen ?? false) }
      try { localStorage.setItem('arkxmotion.sidebar.groupOpen', JSON.stringify(next)) } catch { /* abaikan */ }
      return next
    })
  }
  const [menuQuery, setMenuQuery] = useState('')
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
  const memberNav = NAV_ITEMS.map(toNavItem).map(withSyncBadge)
  const searchResults = menuQuery.trim() ? searchNav(menuQuery).map(toNavItem).map(withSyncBadge) : null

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
    { label: 'Migrasi Saldo Provider', desc: 'Pindah saldo member antar provider', href: '/admin/migrasi-saldo', icon: <Wallet className="h-4 w-4" /> },
    { label: 'Promo / Kode Diskon Topup', desc: 'Diskon topup saldo untuk member', href: '/admin/promo-topup', icon: <Wallet className="h-4 w-4" /> },
    { label: 'Partner ARKX API', href: '/admin/api-partners', icon: <Key className="h-4 w-4" /> },
    { label: 'Portal Reseller', href: 'https://arkxmotion-studio.win/portal', icon: <Globe className="h-4 w-4" /> },
    { label: 'Membership', href: '/admin/membership', icon: <Users className="h-4 w-4" /> },
    { label: 'Lisensi Member Baru', href: '/admin/license', icon: <KeyRound className="h-4 w-4" /> },
    { label: 'Upload Token', href: '/admin/tokens', icon: <Key className="h-4 w-4" /> },
    { label: 'Order Token', href: '/admin/orders', icon: <ClipboardCheck className="h-4 w-4" /> },
  ]

  const adminSystemNav: NavItem[] = [
    { label: 'Analitik Funnel', href: '/admin/analytics', icon: <BarChart3 className="h-4 w-4" /> },
    { label: 'Activity Feed', href: '/admin/activity', icon: <History className="h-4 w-4" /> },
    { label: 'Credit Management', href: '/admin/credits', icon: <Coins className="h-4 w-4" /> },
    { label: 'Affiliate Admin', href: '/admin/affiliate', icon: <Share2 className="h-4 w-4" /> },
    { label: 'Nexabot Sessions', href: '/admin/nexabot-sessions', icon: <Server className="h-4 w-4" /> },
    { label: 'System Settings', href: '/admin/settings', icon: <SlidersHorizontal className="h-4 w-4" /> },
    { label: 'Backup & Restore', desc: 'Backup R2 otomatis & restore database', href: '/admin/backup-restore', icon: <Activity className="h-4 w-4" /> },
    { label: 'System Health', href: '/admin/health', icon: <Activity className="h-4 w-4" /> },
    { label: 'Notifications', href: '/admin/notifications', icon: <Bell className="h-4 w-4" /> },
  ]

  const allNavItems = [...memberNav, ...adminNav, ...adminSystemNav]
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
            <Link
              to="/dashboard"
              onClick={() => onClose?.()}
              aria-label="ARKXMotion Studio — ke Beranda"
              className="grid min-h-11 min-w-11 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <BrandLogo variant="mark" className="h-7 w-7" />
            </Link>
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
            {/* Satu logo saja: wordmark sudah memuat ikon A + ARKXMOTION + STUDIO. */}
            <Link
              to="/dashboard"
              onClick={() => onClose?.()}
              aria-label="ARKXMotion Studio — ke Beranda"
              className="flex min-h-11 min-w-0 items-center rounded-lg pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <BrandLogo className="h-9 max-w-[168px]" />
            </Link>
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
        {!mini && (
          <div className="px-1 pb-1 pt-2">
            <label className="sr-only" htmlFor="cari-menu">Cari menu</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                id="cari-menu"
                type="search"
                value={menuQuery}
                onChange={(e) => setMenuQuery(e.target.value)}
                placeholder="Cari menu… mis. isi saldo, suara"
                className="min-h-[48px] w-full rounded-xl border border-border bg-elevated/60 pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
          </div>
        )}
        {searchResults ? (
          searchResults.length > 0 ? (
            renderNavGroup(searchResults, `Hasil cari (${searchResults.length})`)
          ) : (
            <p className="px-3 py-4 text-[12px] leading-relaxed text-muted-foreground">
              Menu “{menuQuery}” tidak ketemu. Coba kata lain, mis. “video”, “gambar”, “saldo”, atau “suara”.
            </p>
          )
        ) : (
          NAV_GROUPS.map((g) => {
            const items = itemsInGroup(g.id).map(toNavItem).map(withSyncBadge)
            const hasActive = items.some((i) => isActive(i.href))
            return (
              <div key={g.id}>
                {renderNavGroup(items, g.label, { collapsible: true, open: isGroupOpen(g.id) || hasActive, onToggle: () => toggleGroup(g.id) })}
              </div>
            )
          })
        )}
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
