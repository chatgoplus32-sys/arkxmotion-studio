import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToastStore, ToastType } from '@/stores/toastStore'
import { useNotificationStore } from '@/stores/notificationStore'
import { Bell, CheckCircle, XCircle, Info, AlertTriangle, X, Megaphone, RefreshCw, CheckCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

/* ─── Server notification type ─────────────────────────── */
interface ServerNotification {
  id: number
  title: string
  message: string
  type: 'info' | 'warning' | 'success' | 'error' | 'announcement'
  target: 'all' | 'users' | 'admins'
  read: number
  link?: string
  created_at: string
}

const SERVER_TYPE_ICONS: Record<string, React.ReactNode> = {
  info: <Info className="h-4 w-4 text-blue-400" />,
  warning: <AlertTriangle className="h-4 w-4 text-amber-400" />,
  success: <CheckCircle className="h-4 w-4 text-emerald-400" />,
  error: <XCircle className="h-4 w-4 text-red-400" />,
  announcement: <Megaphone className="h-4 w-4 text-purple-400" />,
}

const SERVER_TYPE_COLORS: Record<string, string> = {
  info: 'bg-blue-400/10',
  warning: 'bg-amber-400/10',
  success: 'bg-emerald-400/10',
  error: 'bg-red-400/10',
  announcement: 'bg-purple-400/10',
}

/* ─── Toast icons (local) ──────────────────────────────── */
const TOAST_ICONS: Record<ToastType, React.ReactNode> = {
  success: <CheckCircle className="h-4 w-4" />,
  error: <XCircle className="h-4 w-4" />,
  info: <Info className="h-4 w-4" />,
  warning: <AlertTriangle className="h-4 w-4" />,
}

const TOAST_COLORS: Record<ToastType, string> = {
  success: 'text-green-500',
  error: 'text-destructive',
  info: 'text-primary',
  warning: 'text-yellow-500',
}

function timeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000)
  if (seconds < 60) return 'baru saja'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}j lalu`
  const days = Math.floor(hours / 24)
  return `${days}h lalu`
}

function formatTime(dateStr: string): string {
  try {
    const d = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - d.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    if (diffMins < 1) return 'baru saja'
    if (diffMins < 60) return `${diffMins}m lalu`
    const diffHrs = Math.floor(diffMins / 60)
    if (diffHrs < 24) return `${diffHrs}j lalu`
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  } catch {
    return ''
  }
}

/* ─── Main Component ────────────────────────────────────── */
export function NotificationPanel() {
  const navigate = useNavigate()
  const [isOpen, setIsOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'server' | 'local'>('server')
  const panelRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Notifikasi server via store bersama (polling 30 detik + refresh-on-401
  // dikelola store; panel ini hanya menampilkan + menandai dibaca).
  const {
    items: serverNotifs,
    unread: serverUnread,
    loading: serverLoading,
    fetchNotifikasi: fetchServerNotifs,
    markAsRead,
    markAllRead,
  } = useNotificationStore()

  // Toast store (local)
  const {
    notifications: localNotifs,
    preferences,
    clearNotifications,
    toggleNotifications,
    toggleNotificationType,
  } = useToastStore()

  // Muat saat panel pertama kali tampil + setiap kali dibuka (store
  // menahan panggilan ganda dalam 5 detik; polling berkala milik store).
  useEffect(() => {
    void fetchServerNotifs()
  }, [fetchServerNotifs])
  useEffect(() => {
    if (isOpen) void fetchServerNotifs()
  }, [isOpen, fetchServerNotifs])

  // Klik notifikasi: tandai dibaca, lalu navigasi ke tujuannya (mis. '/queue'
  // untuk hasil generate) bila ada link.
  const bukaNotifikasi = (n: ServerNotification) => {
    if (!n.read) markAsRead(n.id)
    setIsOpen(false)
    if (n.link) navigate(n.link)
  }

  // Click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isOpen])

  // Badge count: server unread + local toasts
  const totalBadge = serverUnread + localNotifs.length

  return (
    <div className="relative" ref={panelRef}>
      {/* Bell Button */}
      <button
        ref={buttonRef}
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Notifikasi"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={cn(
          'relative flex h-11 w-11 items-center justify-center rounded-lg transition-colors',
          isOpen ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
        )}
      >
        <Bell className="h-4 w-4" />
        {totalBadge > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-4 rounded-full bg-destructive text-[10px] font-bold text-white flex items-center justify-center px-1">
            {totalBadge > 99 ? '99+' : totalBadge}
          </span>
        )}
      </button>

      {/* Dropdown Panel — di HP menempel ke tepi layar; di desktop tetap dropdown */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Notifikasi"
          className="fixed inset-x-2 top-[3.75rem] z-[70] flex max-h-[calc(100dvh-5rem)] w-auto flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl animate-fade-in sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:max-h-none sm:w-[360px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <h3 className="font-semibold text-sm">Notifikasi</h3>
            <div className="flex items-center gap-1">
              {serverUnread > 0 && (
                <button
                  onClick={() => markAllRead()}
                  className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  title="Tandai semua dibaca"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => void fetchServerNotifs()}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                title="Refresh"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', serverLoading && 'animate-spin')} />
              </button>
              <button
                onClick={() => setIsOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Tab Toggle */}
          <div className="flex border-b border-border" role="tablist" aria-label="Jenis notifikasi">
            <button
              role="tab"
              aria-selected={activeTab === 'server'}
              onClick={() => setActiveTab('server')}
              className={cn(
                'flex-1 py-2 text-xs font-medium transition relative',
                activeTab === 'server' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Server
              {serverUnread > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-destructive text-[11px] font-bold text-white">
                  {serverUnread > 99 ? '99+' : serverUnread}
                </span>
              )}
              {activeTab === 'server' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />}
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'local'}
              onClick={() => setActiveTab('local')}
              className={cn(
                'flex-1 py-2 text-xs font-medium transition relative',
                activeTab === 'local' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Aktivitas
              {localNotifs.length > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-muted text-[11px] font-bold text-muted-foreground">
                  {localNotifs.length > 99 ? '99+' : localNotifs.length}
                </span>
              )}
              {activeTab === 'local' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />}
            </button>
          </div>

          {/* Server Notifications Tab */}
          {activeTab === 'server' && (
            <div className="max-h-[calc(100dvh-14rem)] overflow-y-auto overscroll-contain sm:max-h-[400px]">
              {serverNotifs.length === 0 ? (
                <div className="px-4 py-10 text-center text-muted-foreground">
                  <Bell className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">Belum ada notifikasi</p>
                  <p className="text-[11px] mt-1">Notifikasi admin & hasil generate akan muncul di sini</p>
                </div>
              ) : (
                <div>
                  {serverNotifs.map((n) => (
                    <div
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => bukaNotifikasi(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); bukaNotifikasi(n) } }}
                      className={cn(
                        'flex items-start gap-3 px-4 py-3 border-b border-border/50 transition cursor-pointer hover:bg-accent/30',
                        !n.read && 'bg-primary/5'
                      )}
                    >
                      <div className={cn('h-8 w-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5', SERVER_TYPE_COLORS[n.type] || 'bg-muted')}>
                        {SERVER_TYPE_ICONS[n.type] || <Info className="h-4 w-4 text-muted-foreground" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span title={n.title} className={cn('text-xs font-medium truncate', !n.read ? 'text-foreground' : 'text-muted-foreground')}>
                            {n.title}
                          </span>
                          {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />}
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2">{n.message}</p>
                        <p className="text-[12px] text-muted-foreground/60 mt-1">{formatTime(n.created_at)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Local Toast Notifications Tab */}
          {activeTab === 'local' && (
            <>
              {/* Preferences */}
              <div className="px-4 py-2.5 border-b border-border/50 bg-accent/20">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[12px] font-medium text-muted-foreground">Toast Notifications</span>
                  <button
                    role="switch"
                    aria-checked={preferences.enabled}
                    aria-label="Aktifkan notifikasi"
                    onClick={toggleNotifications}
                    className={cn(
                      'relative h-6 w-11 rounded-full transition-colors',
                      preferences.enabled ? 'bg-primary' : 'bg-secondary'
                    )}
                  >
                    <span
                      className={cn(
                        'absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform',
                        preferences.enabled && 'translate-x-5'
                      )}
                    />
                  </button>
                </div>
                {preferences.enabled && (
                  <div className="flex gap-1.5">
                    {(['success', 'error', 'info', 'warning'] as const).map((type) => (
                      <button
                        key={type}
                        aria-pressed={preferences[type]}
                        onClick={() => toggleNotificationType(type)}
                        className={cn(
                          'flex min-h-8 items-center gap-0.5 rounded border px-2 py-1 text-[11px] font-medium transition',
                          preferences[type] ? 'border-current opacity-100' : 'border-transparent opacity-40'
                        )}
                      >
                        <span className={TOAST_COLORS[type]}>{TOAST_ICONS[type]}</span>
                        <span className="capitalize">{type}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Local Notifications List */}
              <div className="max-h-[calc(100dvh-18rem)] overflow-y-auto overscroll-contain sm:max-h-[300px]">
                {localNotifs.length === 0 ? (
                  <div className="px-4 py-8 text-center text-muted-foreground text-sm">
                    Tidak ada aktivitas
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between px-4 py-2">
                      <span className="text-[12px] text-muted-foreground">{localNotifs.length} notifikasi</span>
                      <button onClick={clearNotifications} className="rounded-lg px-2 py-1.5 text-[12px] font-medium text-destructive transition hover:bg-destructive/10 hover:underline">
                        Hapus semua
                      </button>
                    </div>
                    {localNotifs.slice(0, 20).map((notif) => (
                      <div key={notif.id} className="px-4 py-2.5 hover:bg-secondary/50 transition border-b border-border/30 last:border-0">
                        <div className="flex items-start gap-2.5">
                          <span className={cn('mt-0.5', TOAST_COLORS[notif.type])}>
                            {TOAST_ICONS[notif.type]}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs">{notif.message}</p>
                            <p className="text-[12px] text-muted-foreground mt-0.5">
                              {timeAgo(notif.timestamp)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
