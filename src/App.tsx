import { useEffect, useRef, useState } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom'
import { LayoutDashboard, Images, Menu, Clapperboard, Sparkles, type LucideIcon } from 'lucide-react'
import { BOTTOM_NAV } from '@/lib/navMenu'
import { Sidebar, Header } from '@/components/layout'
import { KeepAliveRoutes } from '@/components/layout/KeepAliveRoutes'
import CommandPalette from '@/components/layout/CommandPalette'
import { useAppStore, useAuthStore } from '@/stores'
import { cn } from '@/lib/utils'
import { getRouteInfo } from '@/lib/routeMeta'
import ProtectedRoute from '@/components/auth/ProtectedRoute'
import ProRoute from '@/components/auth/ProRoute'
import { ToastContainer } from '@/components/ui/Toast'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { lazyWithRetry } from '@/lib/lazyWithRetry'
import { AFFILIATE_AUTOMATION_ENABLED, ANIMATION_GENERATOR_ENABLED, CLONE_VOICE_ENABLED, GENERATE_MOVIE_MUSE2_ENABLED } from '@/lib/featureFlags'
import { initChunkErrorInterceptor } from '@/lib/chunkInterceptor'
import { useProviderManager } from '@/stores/providerManager'
import { useToastStore } from '@/stores/toastStore'
// Riverside / tokenAutoSync / nexabotSessionMonitor TIDAK di-import statis:
// ketiganya menarik klien provider (nexabot, riverside, dsb.) ke bundle awal.
// Masing-masing di-import dinamis di dalam useEffect di bawah, setelah mount.

import LandingPage from '@/pages/LandingPage'
import AffiliatorLandingPage from '@/pages/AffiliatorLandingPage'
import LoginPage from '@/pages/Login'
import RegisterPage from '@/pages/Register'
import RegisterStatusPage from '@/pages/RegisterStatus'
import ForgotPasswordPage from '@/pages/ForgotPassword'
import ResetPasswordPage from '@/pages/ResetPassword'
import TermsPage from '@/pages/TermsPage'
import PrivacyPage from '@/pages/PrivacyPage'
import PublicStatusPage from '@/pages/PublicStatusPage'
import RouteMeta from '@/components/seo/RouteMeta'
import NotFoundPage from '@/pages/NotFound'


/** Navigasi bawah khusus HP (<lg): pintasan 4 halaman utama + Menu (drawer).
 *  Menggantikan ketergantungan penuh pada drawer 45 item di layar kecil. */
function MobileBottomNav() {
  const { pathname } = useLocation()
  const { mobileNavOpen, toggleMobileNav } = useAppStore()
  const bottomIcons: Record<string, LucideIcon> = { LayoutDashboard, Clapperboard, Sparkles, Images }
  const items = BOTTOM_NAV.map((i) => ({ to: i.href, label: i.label, icon: bottomIcons[i.icon] ?? LayoutDashboard }))
  return (
    <nav aria-label="Navigasi bawah" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border/80 bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" aria-hidden />
      {items.map((it) => {
        const active = pathname === it.to || pathname.startsWith(it.to + '/')
        return (
          <Link
            key={it.to}
            to={it.to}
            aria-current={active ? 'page' : undefined}
            className={cn('group flex min-h-[56px] flex-col items-center justify-center gap-1 text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary', active ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
          >
            <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-all duration-200', active ? 'bg-primary/15 shadow-[0_0_18px_-6px_rgba(34,167,240,0.85)]' : 'group-hover:bg-accent/60')}>
              <it.icon className="h-[18px] w-[18px]" />
            </span>
            {it.label}
          </Link>
        )
      })}
      <button type="button" onClick={toggleMobileNav} aria-expanded={mobileNavOpen} aria-controls="main-sidebar" className={cn('group flex min-h-[56px] flex-col items-center justify-center gap-1 text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary', mobileNavOpen ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}>
        <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-all duration-200', mobileNavOpen ? 'bg-primary/15 shadow-[0_0_18px_-6px_rgba(34,167,240,0.85)]' : 'group-hover:bg-accent/60')}>
          <Menu className="h-[18px] w-[18px]" />
        </span>
        Semua Menu
      </button>
    </nav>
  )
}

/** Header sadar-route — harus dirender di dalam <Router>. */
function AppHeader() {
  const { sidebarCollapsed, mobileNavOpen, toggleSidebar, toggleMobileNav } = useAppStore()
  const { pathname } = useLocation()
  const info = getRouteInfo(pathname)
  const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches
  return (
    <Header
      collapsed={isMobile ? !mobileNavOpen : sidebarCollapsed}
      onToggleSidebar={isMobile ? toggleMobileNav : toggleSidebar}
      title={info.label}
      section={info.section}
    />
  )
}

const DashboardPage = lazyWithRetry(() => import('@/pages/Dashboard'))
const AssetsPage = lazyWithRetry(() => import('@/pages/Assets'))
const CommandPage = lazyWithRetry(() => import('@/pages/Command'))
const QuickStartPage = lazyWithRetry(() => import('@/pages/QuickStart'))
const TravelPhotoPage = lazyWithRetry(() => import('@/pages/TravelPhoto'))
const MotionPage = lazyWithRetry(() => import('@/pages/Motion'))
const ImageToVideoPage = lazyWithRetry(() => import('@/pages/ImageToVideo'))
const UpscalerPage = lazyWithRetry(() => import('@/pages/Upscaler'))
const UGCStoryboardPage = lazyWithRetry(() => import('@/pages/UGCStoryboard'))
const TextToVideoPage = lazyWithRetry(() => import('@/pages/TextToVideo'))
const EditImagePage = lazyWithRetry(() => import('@/pages/EditImage'))
const ProvidersPage = lazyWithRetry(() => import('@/pages/Providers'))
const RoutingProviderPage = lazyWithRetry(() => import('@/pages/RoutingProvider'))
const SettingsPage = lazyWithRetry(() => import('@/pages/Settings'))
const AdminUsersPage = lazyWithRetry(() => import('@/pages/AdminUsers'))
const AdminMemberOverviewPage = lazyWithRetry(() => import('@/pages/AdminMemberOverview'))
const AdminMembershipPage = lazyWithRetry(() => import('@/pages/AdminMembership'))
const AdminTokensPage = lazyWithRetry(() => import('@/pages/AdminTokens'))
const AdminOrderTokensPage = lazyWithRetry(() => import('@/pages/AdminOrderTokens'))
const AdminProviderStatusPage = lazyWithRetry(() => import('@/pages/AdminProviderStatus'))
const AdminTopupPage = lazyWithRetry(() => import('@/pages/AdminTopup'))
const AdminMigrasiSaldoPage = lazyWithRetry(() => import('@/pages/AdminMigrasiSaldo'))
const AdminPromoTopupPage = lazyWithRetry(() => import('@/pages/AdminPromoTopup'))
const AdminBackupRestorePage = lazyWithRetry(() => import('@/pages/AdminBackupRestore'))
const AdminAnalyticsPage = lazyWithRetry(() => import('@/pages/AdminAnalytics'))
const AdminActivityPage = lazyWithRetry(() => import('@/pages/AdminActivity'))
const AdminCreditManagementPage = lazyWithRetry(() => import('@/pages/AdminCreditManagement'))
const AdminAffiliatePage = lazyWithRetry(() => import('@/pages/AdminAffiliate'))
const AdminSystemSettingsPage = lazyWithRetry(() => import('@/pages/AdminSystemSettings'))
const AdminSystemHealthPage = lazyWithRetry(() => import('@/pages/AdminSystemHealth'))
const ClipGeniusPage = lazyWithRetry(() => import('@/pages/ClipGenius'))
const StudioRedirectPage = lazyWithRetry(() => import('@/pages/StudioRedirect'))
const HealthAnimPage = lazyWithRetry(() => import('@/pages/HealthAnimPage'))
const AnimationGeneratorPage = lazyWithRetry(() => import('@/pages/AnimationGeneratorPage'))
const ProductShowcasePage = lazyWithRetry(() => import('@/pages/ProductShowcasePage'))
const DracinPage = lazyWithRetry(() => import('@/pages/DracinPage'))
const GenerateMoviePage = lazyWithRetry(() => import('@/pages/GenerateMoviePage'))
const AffiliateAutomationPage = lazyWithRetry(() => import('@/pages/AffiliateAutomation'))
const ShortsStudioPage = lazyWithRetry(() => import('@/pages/ShortsStudio'))
const FeaturePausedPage = lazyWithRetry(() => import('@/pages/FeaturePaused'))
const GeminiKeysPage = lazyWithRetry(() => import('@/pages/GeminiKeys'))
const SmlStudioPage = lazyWithRetry(() => import('@/pages/SmlStudio'))
const LipSyncPage = lazyWithRetry(() => import('@/pages/LipSync'))
const RisetTiktokPage = lazyWithRetry(() => import('@/pages/RisetTiktok'))
const MultiAgentPage = lazyWithRetry(() => import('@/pages/MultiAgent'))
const GeminiToolsPage = lazyWithRetry(() => import('@/pages/GeminiTools'))
const UpgradeProPage = lazyWithRetry(() => import('@/pages/UpgradePro'))
const MetadataCleanerPage = lazyWithRetry(() => import('@/pages/MetadataCleaner'))
const AdminNotificationsPage = lazyWithRetry(() => import('@/pages/AdminNotifications'))
const QueuePage = lazyWithRetry(() => import('@/pages/Queue'))
const MyGenerationActivityPage = lazyWithRetry(() => import('@/pages/MyGenerationActivity'))
const AdminNexabotSessionsPage = lazyWithRetry(() => import('@/pages/AdminNexabotSessions'))
const CreatePulseTopupPage = lazyWithRetry(() => import('@/pages/CreatePulseTopup'))
const NexaBotTopupPage = lazyWithRetry(() => import('@/pages/NexaBotTopup'))
const AddonAkunPage = lazyWithRetry(() => import('@/pages/AddonAkun'))
const LicensePage = lazyWithRetry(() => import('@/pages/License'))
const AdminLicensePage = lazyWithRetry(() => import('@/pages/AdminLicense'))
const AffiliateToolsPage = lazyWithRetry(() => import('@/pages/AffiliateTools'))
const SeaviTopupPage = lazyWithRetry(() => import('@/pages/SeaviTopup'))
const PosBotTopupPage = lazyWithRetry(() => import('@/pages/PosBotTopup'))
const RunningHubTopupPage = lazyWithRetry(() => import('@/pages/RunningHubTopup'))
const KieTopupPage = lazyWithRetry(() => import('@/pages/KieTopup'))
const DirghiTopupPage = lazyWithRetry(() => import('@/pages/DirghiTopup'))
const SmlTopupPage = lazyWithRetry(() => import('@/pages/SmlTopup'))
const MullerTopupPage = lazyWithRetry(() => import('@/pages/MullerTopup'))
const UniverseAiTopupPage = lazyWithRetry(() => import('@/pages/UniverseAiTopup'))
const ArkxMusicPage = lazyWithRetry(() => import('@/pages/ArkxMusic'))
const MullerFacelessMotionPage = lazyWithRetry(() => import('@/pages/MullerFacelessMotion'))
const PortalPage = lazyWithRetry(() => import('@/pages/Portal'))
const PortalDocsPage = lazyWithRetry(() => import('@/pages/PortalDocs'))
const PortalDashboardPage = lazyWithRetry(() => import('@/pages/PortalDashboard'))
const PortalLoginPage = lazyWithRetry(() => import('@/pages/PortalLogin'))
const PortalRegisterPage = lazyWithRetry(() => import('@/pages/PortalRegister'))
const PortalForgotPasswordPage = lazyWithRetry(() => import('@/pages/PortalForgotPassword'))
const PortalResetPasswordPage = lazyWithRetry(() => import('@/pages/PortalResetPassword'))
const AdminApiPartnersPage = lazyWithRetry(() => import('@/pages/AdminApiPartners'))
const ManualTopupPage = lazyWithRetry(() => import('@/pages/ManualTopup'))
const SaldoLayananPage = lazyWithRetry(() => import('@/pages/SaldoLayanan'))
const PluginsPage = lazyWithRetry(() => import('@/pages/Plugins'))
const VirtualTryOnPage = lazyWithRetry(() => import('@/pages/VirtualTryOn'))
const WatermarkRemoverPage = lazyWithRetry(() => import('@/pages/WatermarkRemover'))
const VideoUpscalerPage = lazyWithRetry(() => import('@/pages/VideoUpscaler'))
const SongCoverPage = lazyWithRetry(() => import('@/pages/SongCover'))
const VoiceOverPage = lazyWithRetry(() => import('@/pages/VoiceOver'))
const CloneVoicePage = lazyWithRetry(() => import('@/pages/CloneVoice'))
const MusicGeneratorPage = lazyWithRetry(() => import('@/pages/MusicGenerator'))
const UpscaleVideoPage = lazyWithRetry(() => import('@/pages/UpscaleVideo'))
const MusicStudioPage = lazyWithRetry(() => import('@/pages/MusicStudio'))
const SunoMusicPage = lazyWithRetry(() => import('@/pages/SunoMusic'))
const AutoContentPage = lazyWithRetry(() => import('@/pages/AutoContent'))
const ImageStudioPage = lazyWithRetry(() => import('@/pages/ImageStudio'))
const H3MusicAvatarPage = lazyWithRetry(() => import('@/pages/H3MusicAvatar'))

// Initialize chunk error interceptor immediately
initChunkErrorInterceptor()

export default function App() {
  const { sidebarCollapsed, mobileNavOpen, toggleSidebar, toggleMobileNav, setMobileNavOpen } = useAppStore()
  const closeMobileSidebar = () => {
    if (window.matchMedia('(max-width: 1023px)').matches) setMobileNavOpen(false)
  }
  const addToast = useToastStore((s) => s.addToast)
  const startX = useRef(0)
  const sidebarWrapperRef = useRef<HTMLDivElement>(null)
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches
  )

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)')
    const onChange = () => {
      setIsMobileViewport(mq.matches)
      // Resize hanya mengubah mode viewport; preferensi mini-rail desktop
      // TIDAK lagi ditimpa (state drawer mobile terpisah).
      if (!mq.matches) useAppStore.getState().setMobileNavOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Prefetch chunk dua fitur utama (Image to Video + Edit Image) saat
  // browser idle sesudah login — klik menu terasa instan tanpa membebani
  // muatan awal. Koneksi lambat/hemat data dilewati.
  useEffect(() => {
    const conn = (navigator as any).connection
    if (conn?.saveData || /2g/.test(String(conn?.effectiveType || ''))) return
    const idle = (window as any).requestIdleCallback as ((cb: () => void, opts?: any) => number) | undefined
    const run = () => {
      void import('@/pages/ImageToVideo').catch(() => {})
      void import('@/pages/EditImage').catch(() => {})
    }
    if (idle) { const id = idle(run, { timeout: 4000 }); return () => (window as any).cancelIdleCallback?.(id) }
    const t = setTimeout(run, 2500)
    return () => clearTimeout(t)
  }, [])

  // Drawer mobile: pindahkan fokus ke menu saat dibuka, kembalikan ke tombol
  // toggle saat ditutup. Di desktop sidebar tetap interaktif walau "collapsed".
  useEffect(() => {
    if (!isMobileViewport) return
    const wrapper = sidebarWrapperRef.current
    if (mobileNavOpen) {
      wrapper?.querySelector<HTMLElement>('a[href], button:not([disabled])')?.focus()
      return
    }
    if (wrapper?.contains(document.activeElement)) {
      document.querySelector<HTMLElement>('button[aria-controls="main-sidebar"]')?.focus()
    }
  }, [mobileNavOpen, isMobileViewport])

  // Riverside: auto-refresh JWT session yang mendekati expired (hanya untuk
  // key bertipe refresh-token / AMf-; JWT session murni di-refresh oleh
  // extension keep-alive lewat auto-sync di bawah, jadi di sini dilewati).
  // Modul riverside di-import dinamis dan HANYA bila ada key Riverside yang
  // punya refreshToken — tanpa itu chunk-nya tidak pernah diunduh.
  useEffect(() => {
    let cancelled = false
    const refreshExpiring = async () => {
      const pm = useProviderManager.getState()
      const keys = pm.keys.riverside || []
      const refreshable = keys.filter(
        (k) => k.refreshToken && k.status !== 'invalid' && k.status !== 'expired'
      )
      if (refreshable.length === 0) return
      const { isRiversideJwtNearExpiry, refreshRiversideJwt } = await import('@/lib/riverside')
      if (cancelled) return
      for (const k of refreshable) {
        if (!isRiversideJwtNearExpiry(k.key)) continue
        // Tanpa refresh token tersimpan, serahkan ke auto-sync extension
        // (token baru masuk antrian tiap ±4 menit) — jangan warn spam.
        if (!k.refreshToken) continue
        const result = await refreshRiversideJwt(k.key, k.refreshToken)
        if (cancelled) return
        if (result.ok && result.token) {
          pm.replaceKey('riverside', k.id, result.token, k.refreshToken)
          addToast('🔄 Token Riverside auto-refresh berhasil', 'success')
        } else {
          pm.updateKeyStatus('riverside', k.id, 'expired')
          addToast(`Token Riverside expired — grab ulang: ${result.error || ''}`, 'warning')
        }
      }
    }
    // Jalankan sekali saat app load, lalu tiap 30 detik (lebih cepat dari 60)
    refreshExpiring()
    const timer = setInterval(refreshExpiring, 30000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [addToast])

  // Auto-sync extension→app untuk provider token pendek (Riverside, Roboneo,
  // Leonardo). Extension mengirim token terbaru ke /api/sync-tokens —
  // app polling tiap 10 detik: token baru otomatis mengganti key yang expired,
  // LALU LANGSUNG menjalankan Cek Limit & Status untuk key tsb (balance &
  // pool summary segar), plus toast + badge sidebar + riwayat pergantian.
  // Modul tokenAutoSync di-import dinamis setelah mount (dan dilewati bila
  // belum login — poller-nya memang langsung return tanpa token).
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (cancelled) return
      if (!useAuthStore.getState().token) return
      const { pollAutoSyncQueues } = await import('@/lib/tokenAutoSync')
      if (cancelled) return
      await pollAutoSyncQueues()
    }
    run()
    const timer = setInterval(run, 10000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [])

  // Sesi app: access token cuma hidup 15 menit, dan poller auto-sync di atas
  // memakai token yang sama tiap 10 detik. Tanpa perpanjangan di latar
  // belakang, sesi yang masih bisa di-refresh mati di tengah jalan dan semua
  // permintaan sesudahnya jadi 401/403 (dulu 403 untuk 7 provider sekaligus).
  // Diperiksa tiap menit dan setiap kali tab kembali aktif — kasus paling
  // sering: tab lama dibuka lagi setelah lebih dari 15 menit.
  useEffect(() => {
    const tick = () => { void useAuthStore.getState().refreshIfExpiring() }
    tick()
    const timer = setInterval(tick, 60000)
    const onActive = () => { if (!document.hidden) tick() }
    document.addEventListener('visibilitychange', onActive)
    window.addEventListener('focus', onActive)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onActive)
      window.removeEventListener('focus', onActive)
    }
  }, [])

  // ARKX Nxbot: pantau sesi cookie (paket Unlimited) di latar belakang supaya user
  // diberi tahu SEBELUM generate kalau sesi sudah/mendekati kedaluwarsa — job
  // ARKX Nxbot bisa berjalan menit-an, dan sesi yang mati di tengah job memaksa
  // fallback ke API key pay-as-you-go (0,3 cr/video Omni Flash 1.2). Probe tiap
  // 5 menit + langsung saat cookie baru masuk dari extension (`aatools:keys-changed`).
  // Modul monitor (+ klien nexabot di baliknya) di-import dinamis setelah mount.
  useEffect(() => {
    let cancelled = false
    let stop: (() => void) | undefined
    void import('@/lib/nexabotSessionMonitor')
      .then((m) => {
        if (cancelled) return
        stop = m.startNexabotSessionMonitor()
      })
      .catch(() => {})
    return () => { cancelled = true; stop?.() }
  }, [])
  useEffect(() => {
    const onStart = (e: TouchEvent) => { startX.current = e.touches[0].clientX }
    const onMove = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - startX.current
      if (startX.current < 28 && dx > 72 && !mobileNavOpen) setMobileNavOpen(true)
      if (mobileNavOpen && dx < -72 && startX.current < 300) setMobileNavOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      // Ctrl/⌘+K ditangani CommandPalette saja. Handler lama di sini juga
      // mengarahkan ke /command → palette terbuka + full reload sekaligus.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (isMobileViewport) toggleMobileNav(); else toggleSidebar()
      }
      // Drawer mobile: Escape menutup, Tab tidak boleh keluar ke halaman di baliknya.
      if (isMobileViewport && mobileNavOpen) {
        if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
          e.preventDefault()
          setMobileNavOpen(false)
        }
        if (e.key === 'Tab') {
          const nodes = sidebarWrapperRef.current?.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
          if (nodes?.length) {
            const first = nodes[0]
            const last = nodes[nodes.length - 1]
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
          }
        }
      }
    }
    window.addEventListener('touchstart', onStart as any, { passive: true })
    window.addEventListener('touchmove', onMove as any, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('touchstart', onStart as any); window.removeEventListener('touchmove', onMove as any); window.removeEventListener('keydown', onKey) }
  }, [mobileNavOpen, toggleSidebar, toggleMobileNav, setMobileNavOpen, isMobileViewport])

  return (
    <ErrorBoundary>
      <Router>
        <ToastContainer />
        <RouteMeta />
        <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/affiliator" element={<AffiliatorLandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/register-status" element={<RegisterStatusPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        {/* Portal API reseller berdiri sendiri: register/login/dashboard
            portal di luar shell member, siap diarahkan ke domain sendiri. */}
        <Route path="/portal" element={<PortalPage />} />
        <Route path="/portal/docs" element={<PortalDocsPage />} />
        <Route path="/portal/login" element={<PortalLoginPage />} />
        <Route path="/portal/register" element={<PortalRegisterPage />} />
        <Route path="/portal/forgot-password" element={<PortalForgotPasswordPage />} />
        <Route path="/portal/reset-password" element={<PortalResetPasswordPage />} />
        <Route path="/portal/dashboard" element={<PortalDashboardPage />} />
        <Route path="/docs" element={<PortalDocsPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/status" element={<PublicStatusPage />} />
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <div className="relative flex min-h-screen bg-background">
                <div className="grid-glow pointer-events-none fixed inset-0 opacity-70" aria-hidden />
                {mobileNavOpen && (
                  <div
                    className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] lg:hidden"
                    onClick={closeMobileSidebar}
                  />
                )}
                <div
                  id="main-sidebar"
                  ref={sidebarWrapperRef}
                  aria-hidden={isMobileViewport && !mobileNavOpen ? true : undefined}
                  inert={isMobileViewport && !mobileNavOpen}
                  className={cn(
                    'fixed lg:sticky top-0 z-50 h-screen transition-transform duration-300 lg:translate-x-0',
                    mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
                  )}
                >
                  <Sidebar collapsed={isMobileViewport ? false : sidebarCollapsed} onToggleMini={toggleSidebar} onClose={closeMobileSidebar} />
                </div>
                <div className="relative z-10 flex min-w-0 flex-1 flex-col">
                  <AppHeader />
                  <CommandPalette />
                  <main className="relative flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
                    <div className="mx-auto w-full max-w-[1600px]">
                    <KeepAliveRoutes>
                        <Route path="/dashboard" element={<DashboardPage />} />
                        <Route path="/hasil" element={<AssetsPage />} />
                        <Route path="/queue" element={<QueuePage />} />
                        <Route path="/my-generation-activity" element={<MyGenerationActivityPage />} />
                        <Route path="/saldo" element={<SaldoLayananPage />} />
                        <Route path="/quick-start" element={<QuickStartPage />} />
                        <Route path="/command" element={<ProRoute><CommandPage /></ProRoute>} />
                        <Route path="/generate/motion" element={<ProRoute><MotionPage /></ProRoute>} />
                        <Route path="/generate/virtual-tryon" element={<ProRoute><VirtualTryOnPage /></ProRoute>} />
                        <Route path="/generate/travel-photo" element={<ProRoute><TravelPhotoPage /></ProRoute>} />
                        <Route path="/generate/h3-music-avatar" element={<ProRoute><H3MusicAvatarPage /></ProRoute>} />
                        <Route path="/generate/watermark-remover" element={<ProRoute><WatermarkRemoverPage /></ProRoute>} />
                        <Route path="/generate/video-upscaler" element={<ProRoute><VideoUpscalerPage /></ProRoute>} />
                        <Route path="/generate/edit-video-auto-motion" element={<ProRoute><GeminiToolsPage initialTab="auto-motion" /></ProRoute>} />
                        <Route path="/generate/ugc-pro" element={<ProRoute><GeminiToolsPage initialTab="ugc-pro" /></ProRoute>} />
                        <Route path="/tools/gemini-tools" element={<ProRoute><GeminiToolsPage /></ProRoute>} />
                        <Route path="/upgrade-pro" element={<UpgradeProPage />} />
                        <Route path="/tools/metadata-cleaner" element={<ProRoute><MetadataCleanerPage /></ProRoute>} />
                        <Route path="/generate/song-cover" element={<ProRoute><SongCoverPage /></ProRoute>} />
                        <Route path="/generate/voice-over" element={<ProRoute><VoiceOverPage /></ProRoute>} />
                        {/* Clone Voice disembunyikan sementara: tautan lama tidak 404,
                            tapi member tidak menabrak error engine. Kode tetap disimpan. */}
                        <Route path="/generate/clone-voice" element={CLONE_VOICE_ENABLED ? <ProRoute><CloneVoicePage /></ProRoute> : <FeaturePausedPage title="Clone Voice sedang dinonaktifkan sementara" description="Fitur Clone Voice ditutup sementara. Voice yang sudah pernah kamu buat dan hasil generate sebelumnya tetap tersimpan." />} />
                        <Route path="/generate/music-generator" element={<ProRoute><MusicGeneratorPage /></ProRoute>} />
                        <Route path="/generate/arkx-music" element={<ProRoute><ArkxMusicPage /></ProRoute>} />
                        <Route path="/generate/music-studio" element={<ProRoute><MusicStudioPage /></ProRoute>} />
                        <Route path="/generate/suno-music" element={<ProRoute><SunoMusicPage /></ProRoute>} />
                        <Route path="/generate/auto-content" element={<ProRoute><AutoContentPage /></ProRoute>} />
                        <Route path="/generate/upscale-video" element={<ProRoute><UpscaleVideoPage /></ProRoute>} />
                        <Route path="/generate/image-studio" element={<ProRoute><ImageStudioPage /></ProRoute>} />
                        <Route path="/generate/ugc-storyboard" element={<ProRoute><UGCStoryboardPage /></ProRoute>} />
                        <Route path="/generate/upscaler" element={<ProRoute><UpscalerPage /></ProRoute>} />
                        <Route path="/generate/image-to-video" element={<ImageToVideoPage />} />
                        <Route path="/generate/video-edit" element={<ProRoute><StudioRedirectPage /></ProRoute>} />
                         <Route path="/generate/dracin" element={<ProRoute><DracinPage /></ProRoute>} />
                        <Route path="/generate/movie-muse2" element={GENERATE_MOVIE_MUSE2_ENABLED ? <ProRoute><GenerateMoviePage /></ProRoute> : <FeaturePausedPage title="Generate Movie Muse 2.0 belum dibuka" description="Tools series movie ini masih disiapkan. Project dan hasil generate kamu yang lain tetap tersimpan aman." />} />
                         <Route path="/generate/arkx-health" element={<ProRoute><HealthAnimPage /></ProRoute>} />
                         <Route path="/generate/product-showcase" element={<ProRoute><ProductShowcasePage /></ProRoute>} />
                         <Route path="/generate/animation-generator" element={ANIMATION_GENERATOR_ENABLED ? <ProRoute><AnimationGeneratorPage /></ProRoute> : <FeaturePausedPage title="Animation Generator sedang dinonaktifkan sementara" description="Fitur Animation Generator ditutup sementara. Hasil yang sudah pernah kamu buat tetap tersimpan, dan fitur Animasi lain tetap berjalan seperti biasa." />} />
                        <Route path="/generate/affiliate-automation" element={AFFILIATE_AUTOMATION_ENABLED ? <ProRoute><AffiliateAutomationPage /></ProRoute> : <FeaturePausedPage title="Affiliate Automation sedang dinonaktifkan sementara" description="Fitur Affiliate Automation ditutup sementara untuk dikembangkan terpisah. Campaign, hasil video, riwayat, dan saldo kamu tetap tersimpan aman." />} />
                        {/* Affiliate Automation V2 di balik flag mati (Paket 8): menu/tautan tidak tampil,
                            rute langsung menampilkan halaman dinonaktifkan, API tetap 503 sebelum auth. */}
                        <Route path="/generate/shorts" element={<ProRoute><ShortsStudioPage /></ProRoute>} />
                        <Route path="/tools/gemini-keys" element={<GeminiKeysPage />} />
                        <Route path="/generate/sml" element={<ProRoute><SmlStudioPage /></ProRoute>} />
                        <Route path="/generate/muller" element={<Navigate to="/generate/image-to-video" replace />} />
                        <Route path="/generate/faceless" element={<ProRoute><MullerFacelessMotionPage service="faceless" /></ProRoute>} />
                        <Route path="/generate/motion-grafis" element={<ProRoute><MullerFacelessMotionPage service="motion" /></ProRoute>} />
                        <Route path="/generate/lip-sync" element={<ProRoute><LipSyncPage /></ProRoute>} />
                        <Route path="/tools/riset-tiktok" element={<ProRoute><RisetTiktokPage /></ProRoute>} />
                        <Route path="/generate/multi-agent" element={<ProRoute><MultiAgentPage /></ProRoute>} />
                        <Route path="/generate/image" element={<ProRoute><TextToVideoPage /></ProRoute>} />
                        <Route path="/generate/edit-image" element={<EditImagePage />} />
                        <Route path="/providers" element={<ProvidersPage />} />
                        <Route path="/manage/routing" element={<RoutingProviderPage />} />
                        <Route path="/settings" element={<SettingsPage />} />
                        <Route path="/topup/createpulse" element={<CreatePulseTopupPage />} />
                        {/* MuseAI disembunyikan sementara — backend/page tetap disimpan. */}
                        <Route path="/generate/muse" element={<Navigate to="/dashboard" replace />} />
                        <Route path="/topup/muse" element={<Navigate to="/saldo" replace />} />
                        <Route path="/topup/nexabot" element={<NexaBotTopupPage />} />
                        <Route path="/addon-akun" element={<ProRoute><AddonAkunPage /></ProRoute>} />
                        <Route path="/license" element={<LicensePage />} />
                        <Route path="/tools/affiliate" element={<ProRoute><AffiliateToolsPage /></ProRoute>} />
                        <Route path="/topup/seavi" element={<SeaviTopupPage />} />
                        <Route path="/topup/posbot" element={<PosBotTopupPage />} />
                        <Route path="/topup/runninghub" element={<RunningHubTopupPage />} />
                        <Route path="/topup/kie" element={<KieTopupPage />} />
                        <Route path="/topup/dirghi" element={<DirghiTopupPage />} />
                        <Route path="/topup/sml" element={<SmlTopupPage />} />
                        <Route path="/topup/muller" element={<MullerTopupPage />} />
                        <Route path="/topup/universeai" element={<UniverseAiTopupPage />} />
                        <Route path="/tools/clipper" element={<FeaturePausedPage />} />
                        <Route path="/tools/multi-agent" element={<ProRoute><MultiAgentPage /></ProRoute>} />
                        <Route path="/tools/maam" element={<ProRoute><MultiAgentPage /></ProRoute>} />
                        <Route path="/dashboard/clipping" element={<FeaturePausedPage />} />
                        <Route path="/topup/clipper" element={<FeaturePausedPage />} />
                        <Route path="/topup/manual" element={<ManualTopupPage />} />
                        {/* Token Bank belum aktif: tautan lama diarahkan ke Saldo Layanan. */}
                        <Route path="/plugins" element={<ProRoute><PluginsPage /></ProRoute>} />

                        <Route path="/tools/clip-genius" element={<ProRoute><ClipGeniusPage /></ProRoute>} />
                        <Route path="/admin/users" element={<AdminUsersPage />} />
                        <Route path="/admin/member-overview" element={<AdminMemberOverviewPage />} />
                        <Route path="/admin/membership" element={<AdminMembershipPage />} />
                        <Route path="/admin/license" element={<AdminLicensePage />} />
                        <Route path="/admin/tokens" element={<AdminTokensPage />} />
                        <Route path="/admin/orders" element={<AdminOrderTokensPage />} />
                        <Route path="/admin/status" element={<AdminProviderStatusPage />} />
                        <Route path="/admin/topup" element={<AdminTopupPage />} />
                        <Route path="/admin/migrasi-saldo" element={<AdminMigrasiSaldoPage />} />
                        <Route path="/admin/promo-topup" element={<AdminPromoTopupPage />} />
                        <Route path="/admin/backup-restore" element={<AdminBackupRestorePage />} />
                        <Route path="/admin/api-partners" element={<AdminApiPartnersPage />} />
                        <Route path="/admin/analytics" element={<AdminAnalyticsPage />} />
                        <Route path="/admin/activity" element={<AdminActivityPage />} />
                        <Route path="/admin/credits" element={<AdminCreditManagementPage />} />
                        <Route path="/admin/affiliate" element={<AdminAffiliatePage />} />
                        <Route path="/admin/nexabot-sessions" element={<AdminNexabotSessionsPage />} />
                        <Route path="/admin/settings" element={<AdminSystemSettingsPage />} />
                        <Route path="/admin/health" element={<AdminSystemHealthPage />} />
                        <Route path="/admin/notifications" element={<AdminNotificationsPage />} />
                        <Route path="*" element={<ProRoute><NotFoundPage /></ProRoute>} />
                    </KeepAliveRoutes>
                    </div>
                  <div className="h-[calc(56px+env(safe-area-inset-bottom)+12px)] lg:hidden" aria-hidden />
                  </main>
                <MobileBottomNav />
                </div>
              </div>
            </ProtectedRoute>
          }
        />
      </Routes>
      </Router>
    </ErrorBoundary>
  )
}
