import { ReactNode } from 'react'
import { PanelLeftClose, PanelLeft, Search, Sparkles, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui'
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
    <header className="app-header sticky top-0 z-30 flex h-14 items-center border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/60 sm:px-6 lg:px-8">
      <div className="mx-auto flex h-full w-full max-w-[1520px] items-center gap-2 sm:gap-4">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          onClick={onToggleSidebar}
          aria-label={collapsed ? 'Buka menu' : 'Tutup menu'}
          aria-expanded={!collapsed}
          aria-controls="main-sidebar"
        >
          {collapsed ? <PanelLeft className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
        </Button>

        {/* Saat sidebar tersembunyi di layar kecil, header yang menyimpan identitas brand. */}
        <span className="flex items-center gap-2 lg:hidden">
          <span className="arkx-brand-mark grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-[#050510]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="brand-text brand-wordmark hidden text-[11px] font-black text-white/90 sm:inline">ARKXMOTION</span>
        </span>

        {title ? (
          <>
            {/* Di HP judul tetap berada di PageHeader halaman masing-masing. */}
            <div className="flex-1 lg:hidden" />
            <div className="hidden min-w-0 flex-1 lg:block">
              {section && (
                <nav aria-label="Breadcrumb" className="mb-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                  <span>{section}</span>
                  <ChevronRight className="h-3 w-3" aria-hidden />
                  <span className="text-foreground/70">{title}</span>
                </nav>
              )}
              <div className="truncate text-sm font-semibold">{title}</div>
              {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
            </div>
          </>
        ) : (
          <div className="flex-1" />
        )}

        <div className="flex items-center gap-1 sm:gap-2">
          {actions}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('arkx:open-palette'))}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-white/40 transition hover:border-cyan-400/30 hover:text-cyan-300 sm:px-3"
            aria-label={`Buka command palette (${SHORTCUT_LABEL})`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Cari tools…</span>
            <kbd className="hidden rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] md:inline">{SHORTCUT_LABEL}</kbd>
          </button>
          <ThemeToggle />
          <NotificationPanel />
          <div className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-secondary/25 p-0.5">
            <GenerationIndicator />
            <span className="mx-0.5 h-4 w-px bg-border/80" aria-hidden />
            <AccountStatus />
          </div>
        </div>
      </div>
    </header>
  )
}
