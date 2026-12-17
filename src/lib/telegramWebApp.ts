// Dukungan Telegram Mini App (@ARKXMOTIONStdio_bot).
// Skrip telegram-web-app.js dimuat di index.html; di luar Telegram semua
// fungsi ini tidak melakukan apa pun sehingga situs web biasa tetap aman.

export interface TelegramWebAppLike {
  initData?: string
  initDataUnsafe?: { user?: { id?: number; username?: string; first_name?: string } }
  colorScheme?: string
  themeParams?: Record<string, string>
  ready?: () => void
  expand?: () => void
  setHeaderColor?: (color: string) => void
  onEvent?: (event: string, callback: () => void) => void
}

export function getTelegramWebApp(): TelegramWebAppLike | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { Telegram?: { WebApp?: TelegramWebAppLike } }).Telegram?.WebApp ?? null
}

/**
 * Siapkan Mini App (ready + expand). Mengembalikan initData yang bisa
 * divalidasi server kalau login via Telegram diaktifkan.
 */
export function initTelegramWebApp(): { inTelegram: boolean; initData: string } {
  const app = getTelegramWebApp()
  if (!app) return { inTelegram: false, initData: '' }
  try {
    app.ready?.()
    app.expand?.()
  } catch { /* versi Telegram lama tanpa method ini */ }
  return { inTelegram: true, initData: String(app.initData || '') }
}
