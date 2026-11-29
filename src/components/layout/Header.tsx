import { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { PanelLeftClose, PanelLeft, Search, ChevronRight, Sparkles } from 'lucide-react'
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

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  hasil: 'Hasil',
  queue: 'Antrean',
  saldo: 'Saldo',
  'quick-start': 'Panduan',
  command: 'Command Center',
  generate: 'Studio',
  tools: 'Tools',
  admin: 'Admin',
  settings: 'Pengaturan',
  providers: 'Providers',
  topup: 'Top Up',
  plugins: 'Plugins',
  booster: 'Booster',
  'addon-akun': 'Add-on Akun',
  upgrade: 'Upgrade',
}

function prettySegment(segment: string): string {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment]
  return segment
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

const SHORTCUT_LABEL = /Mac|iPhone|iPad/i.test(
  typeof navigator === 'undefined' ? '' : navigator.userAgent
) ? '⌘K' : 'Ctrl K'

export function Header({ title, section, subtitle, actions, collapsed, onToggleSidebar }: HeaderProps) {
  const { pathname } = useLocation()
  const segments = pathname.split('/').filter(Boolean).slice(0, 3)
  const crumbs = segments.map((segment) => ({
    label: prettySegment(segment),
    last: segment === segments[segments.length - 1],
  }))

  return (
    <header className="glass-panel sticky top-0 z-30 h-16 shrink-0 border-b border-border/70 backdrop-blur-xl">
      <span className="brand-gradient absolute inset-x-0 top-0 h-px opacity-40" aria-hidden />
      <div className="mx-auto flex h-full w-full max-w-[1600px] items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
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

        {/* Saat sidebar tersembunyi, header yang menyimpan identitas brand. */}
        <span className="flex items-center gap-2 lg:hidden">
          <span className="arkx-brand-mark grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-[#050510]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="brand-text hidden text-[11px] font-black sm:inline">ARKXMOTION</span>
        </span>

        {title ? (
          <>
            {/* Di HP judul tetap berada di PageHeader halaman masing-masing. */}
            <div className="flex-1 md:hidden" />
            <div className="hidden min-w-0 flex-1 md:block">
              <nav aria-label="Breadcrumb" className="mb-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                <span>Workspace</span>
                {section && <><ChevronRight className="h-3 w-3" aria-hidden /><span>{section}</span></>}
                <ChevronRight className="h-3 w-3" aria-hidden />
                <span className="text-foreground/80">{title}</span>
              </nav>
              <h1 className="truncate text-sm font-bold">{title}</h1>
              {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
            </div>
          </>
        ) : (
          <>
            <nav aria-label="Breadcrumb" className="hidden min-w-0 flex-1 items-center gap-1.5 text-xs md:flex">
              <span className="shrink-0 font-semibold text-muted-foreground">Workspace</span>
              {crumbs.map((crumb, index) => (
                <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/50" />
                  <span className={crumb.last ? 'truncate font-semibold text-foreground' : 'truncate text-muted-foreground'}>
                    {crumb.label}
                  </span>
                </span>
              ))}
            </nav>
            <div className="flex-1 md:hidden" />
          </>
        )}

        <div className="flex items-center gap-1 sm:gap-2">
          {actions}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('arkx:open-palette'))}
            className="group flex h-9 items-center gap-2 rounded-xl border border-border bg-surface/70 px-2.5 text-[11px] text-muted-foreground transition-all hover:border-primary/40 hover:bg-elevated hover:text-foreground sm:w-[210px] sm:px-3 lg:w-[250px]"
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
