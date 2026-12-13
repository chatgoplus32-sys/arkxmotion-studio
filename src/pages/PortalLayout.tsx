import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { getPortalToken, portalLogout } from '@/lib/arkxApi'
import { useAuthStore } from '@/stores/authStore'

// Shell portal API reseller yang berdiri sendiri: header minimal saja
// (Portal, Docs, Masuk/Daftar atau Dashboard/Keluar), tanpa sidebar/header
// member. Struktur ini siap diarahkan ke subdomain/domain sendiri nanti.
export default function PortalLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const memberToken = useAuthStore((st) => st.token)
  const loggedIn = Boolean(getPortalToken() || memberToken)

  const logout = async () => {
    await portalLogout()
    navigate('/portal')
  }

  const linkClass = (path: string) =>
    `inline-flex min-h-[44px] items-center rounded-lg border px-3 py-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${location.pathname === path ? 'border-primary/40 bg-primary/10 font-semibold text-primary' : 'border-transparent text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground'}`

  return (
    <div className={`mx-auto w-full px-4 py-6 sm:px-6 sm:py-10 ${wide ? 'max-w-6xl' : 'max-w-4xl'}`}>
      <header className="sticky top-3 z-40 mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/85 px-3 py-2.5 shadow-[0_18px_50px_-30px_rgba(0,0,0,0.9)] backdrop-blur-md sm:top-4 sm:px-4">
        <Link to="/portal" className="text-lg font-black tracking-tight">
          ARKX MOTION <span className="text-primary">API</span>
          <span className="ml-2 align-middle text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Portal Reseller
          </span>
        </Link>
        <nav className="flex flex-wrap gap-2 text-sm">
          <Link to="/portal" className={linkClass('/portal')}>Portal</Link>
          <Link to="/portal/docs" className={linkClass('/portal/docs')}>Docs API</Link>
          {loggedIn ? (
            <>
              <Link to="/portal/dashboard" className={linkClass('/portal/dashboard')}>Dashboard</Link>
              <button onClick={logout} className="inline-flex min-h-[44px] items-center rounded-lg border border-border px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                Keluar
              </button>
            </>
          ) : (
            <>
              <Link to="/portal/login" className={linkClass('/portal/login')}>Masuk</Link>
              <Link
                to="/portal/register"
                className="inline-flex min-h-[44px] items-center rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Daftar
              </Link>
            </>
          )}
        </nav>
      </header>
      {children}
      <footer className="mt-12 flex flex-wrap gap-4 text-sm text-muted-foreground">
        <Link to="/portal/docs" className="hover:underline">Docs API</Link>
        <Link to="/terms" className="hover:underline">Syarat Layanan</Link>
        <Link to="/privacy" className="hover:underline">Kebijakan Privasi</Link>
        <span>© ARKX Motion Studio</span>
      </footer>
    </div>
  )
}
