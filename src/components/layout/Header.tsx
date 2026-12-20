import { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { PanelLeftClose, PanelLeft, Search, ChevronRight } from 'lucide-react'
import { BrandLogo } from './BrandLogo'
import { Button } from '@/components/ui/Button'
import { NotificationPanel } from '@/components/ui/NotificationPanel'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { GenerationIndicator } from './GenerationIndicator'
import { AccountStatus } from './AccountStatus'

interface HeaderProps {
  title?: string
  section?: string
  subtitle?: string
  actions?: ReactNode
  collapsed?: boolean
  onToggleSidebar?: () => void
}

const SHORTCUT_LABEL = /Mac|iPhone|iPad/i.test(
  typeof navigator === 'undefined' ? '' : navigator.userAgent
) ? '⌘K' : 'Ctrl K'

export function Header({ title, section, subtitle, actions, collapsed, onToggleSidebar }: HeaderProps) {
  return (
    <header className="glass-panel sticky top-0 z-30 h-16 shrink-0 border-b border-border/70 backdrop-blur-xl">
      <span className="brand-gradient absolute inset-x-0 top-0 h-px opacity-40" aria-hidden />
      <span className="pointer-events-none absolute inset-x-0 -bottom-3 h-3 bg-gradient-to-b from-background/70 to-transparent" aria-hidden />
      <div className="mx-auto flex h-full w-full max-w-[1600px] items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11 shrink-0"
          onClick={onToggleSidebar}
          aria-label={collapsed ? 'Buka menu' : 'Tutup menu'}
          aria-expanded={!collapsed}
          aria-controls="main-sidebar"
        >
          {collapsed ? <PanelLeft className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
        </Button>

        {/* Saat sidebar tersembunyi, header yang menyimpan identitas brand:
            satu logo saja — ikon A di HP sempit, wordmark utuh mulai sm. */}
        <Link
          to="/dashboard"
          aria-label="ARKXMotion Studio — ke Beranda"
          className="flex min-h-11 shrink-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden"
        >
          <BrandLogo variant="mark" className="h-7 w-7 sm:hidden" />
          <BrandLogo className="hidden h-7 sm:block" />
        </Link>

        {title ? (
          <>
            {/* Di HP judul tetap berada di PageHeader halaman masing-masing. */}
            <div className="flex-1 lg:hidden" />
            <div className="hidden min-w-0 flex-1 lg:block">
              <nav aria-label="Breadcrumb" className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <span>ARKXMOTION</span>
                {section && <><ChevronRight className="h-3 w-3" aria-hidden /><span>{section}</span></>}
                <ChevronRight className="h-3 w-3" aria-hidden />
                <span className="text-foreground/80">{title}</span>
              </nav>
              <p className="truncate text-sm font-bold" aria-hidden="true">{title}</p>
              {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
            </div>
          </>
        ) : (
          // AppHeader selalu mengirim title dari routeMeta; ini cuma fallback.
          <div className="flex-1" />
        )}

        <div className="flex items-center gap-1 sm:gap-2">
          {actions}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('arkx:open-palette'))}
            className="group flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface/70 px-3 text-[11px] text-muted-foreground transition-all hover:border-primary/40 hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:flex-none sm:w-[180px] xl:w-[250px]"
            aria-label={`Buka command palette (${SHORTCUT_LABEL})`}
          >
            <Search className="h-3.5 w-3.5 shrink-0 transition group-hover:text-primary" />
            <span className="hidden flex-1 text-left sm:inline">Cari tools, halaman, aksi…</span>
            <kbd className="hidden items-center rounded-md border border-border bg-background/60 px-1.5 py-0.5 font-mono text-[9px] sm:inline-flex">{SHORTCUT_LABEL}</kbd>
          </button>
          <span className="mx-0.5 hidden h-5 w-px bg-border sm:block" aria-hidden />
          <ThemeToggle />
          <NotificationPanel />
          <div className="flex items-center gap-0.5 rounded-xl border border-border/70 bg-surface/70 p-0.5">
            <GenerationIndicator />
            <span className="mx-0.5 h-4 w-px bg-border/80" aria-hidden />
            <AccountStatus />
          </div>
        </div>
      </div>
    </header>
  )
}
