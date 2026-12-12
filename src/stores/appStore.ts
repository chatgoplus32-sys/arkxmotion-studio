import { create } from 'zustand'

interface AppState {
  /** Preferensi rail-mini desktop saja (ikon saja di >=lg). */
  sidebarCollapsed: boolean
  /** Drawer navigasi mobile (<lg) — terpisah dari preferensi desktop. */
  mobileNavOpen: boolean
  toggleSidebar: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setMobileNavOpen: (open: boolean) => void
  toggleMobileNav: () => void
}

const MINI_KEY = 'arkx:sidebar-mini'

function initialMini(): boolean {
  try { return localStorage.getItem(MINI_KEY) === '1' } catch { return false }
}

function simpanMini(v: boolean): void {
  try { localStorage.setItem(MINI_KEY, v ? '1' : '0') } catch { /* abaikan */ }
}

export const useAppStore = create<AppState>((set) => ({
  sidebarCollapsed: initialMini(),
  mobileNavOpen: false,
  toggleSidebar: () =>
    set((state) => {
      const next = !state.sidebarCollapsed
      simpanMini(next)
      return { sidebarCollapsed: next }
    }),
  setSidebarCollapsed: (collapsed) => {
    simpanMini(collapsed)
    set({ sidebarCollapsed: collapsed })
  },
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  toggleMobileNav: () => set((state) => ({ mobileNavOpen: !state.mobileNavOpen })),
}))
