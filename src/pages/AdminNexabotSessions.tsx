// Dashboard admin empat session Nexabot. Kredensial tidak pernah ditampilkan
// atau disimpan di state halaman ini.
import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { cn } from '@/lib/utils'
import {
  Activity, AlertCircle, CheckCircle2, Clock, Loader2, Pause, Play,
  Power, PowerOff, RefreshCw, ShieldCheck,
} from 'lucide-react'

type SessionAction = 'test' | 'reauthenticate' | 'enable' | 'disable' | 'pause' | 'resume'

interface SessionRow {
  id: string
  label: string
  authenticationType: string
  connectionStatus: string
  healthStatus: string
  verifiedConcurrencyLimit: number
  expirationStatus: string
  enabled: boolean
  paused: boolean
  lastAuthenticatedAt: number | null
  lastSuccessAt: number | null
  lastErrorAt: number | null
  lastErrorCode: string | null
  credentialFingerprint: string
  creditBalance?: number | null
  creditCheckedAt?: number | null
  packageExpiresAt?: number | null
  unlimitedActive?: boolean | null
  availableSlots?: number
  activeJobs?: number
  completedJobs?: number
  failedJobs?: number
}

const HEALTH_STYLE: Record<string, string> = {
  VALID: 'bg-emerald-400/10 text-emerald-400',
  DEGRADED: 'bg-amber-400/10 text-amber-400',
  UNHEALTHY: 'bg-red-400/10 text-red-400',
}

function waktu(ms: number | null): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
}

export default function AdminNexabotSessions() {
  const token = useAuthStore((s) => s.token)
  const addToast = useToastStore((s) => s.addToast)
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [reauthFor, setReauthFor] = useState<string | null>(null)
  const [reauthKind, setReauthKind] = useState<'cookie' | 'api_key'>('cookie')
  const [reauthSecret, setReauthSecret] = useState('')

  const muat = useCallback(async () => {
    if (!token) return
    setError('')
    try {
      const res = await fetch('/api/admin/nexabot/sessions', { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Gagal memuat session')
      setSessions(data.sessions || [])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { void muat() }, [muat])

  const jalankan = async (id: string, action: SessionAction, body?: unknown) => {
    if (!token) return
    setBusy(`${id}:${action}`)
    try {
      const res = await fetch(`/api/admin/nexabot/sessions/${id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body ?? {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Aksi ${action} gagal`)
      addToast(action === 'test' ? `Test ${id}: ${data.result?.classification || 'selesai'}` : `Aksi ${action} berhasil`, 'success')
      if (action === 'reauthenticate') { setReauthFor(null); setReauthSecret('') }
      await muat()
    } catch (e) {
      addToast((e as Error).message, 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <PageContent>
      <PageHeader
        title="Nexabot Sessions"
        desc="Akun pool Nexabot untuk antrean generate global — yang paling dekat kedaluwarsa dipakai dulu. Kredensial tidak pernah ditampilkan di sini."
        actions={
          <Button variant="outline" onClick={() => void muat()} disabled={loading}>
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> Muat ulang
          </Button>
        }
      />

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/10 p-3 text-sm text-red-300">
          <AlertCircle className="h-4 w-4" /> {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {sessions.map((session) => {
          const id = session.id
          const health = session.healthStatus || 'UNKNOWN'
          return (
            <div key={id} className="rounded-2xl border border-border bg-surface/60 p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-cyan-400" />
                  <h2 className="text-sm font-bold">{session?.label || id}</h2>
                </div>
                <span className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold', HEALTH_STYLE[health] || 'bg-white/5 text-muted-foreground')}>
                  {health}
                </span>
              </div>

              <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px]">
                <dt className="text-muted-foreground">Jenis auth</dt><dd className="font-semibold">{session?.authenticationType === 'cookie' ? 'Sesi web' : 'API key'}</dd>
                <dt className="text-muted-foreground">Slot tersedia</dt><dd className="font-semibold">{session?.availableSlots ?? '—'} / {session?.verifiedConcurrencyLimit ?? 1}</dd>
                <dt className="text-muted-foreground">Job aktif</dt><dd className="font-semibold">{session?.activeJobs ?? 0}</dd>
                <dt className="text-muted-foreground">Selesai / gagal</dt><dd className="font-semibold">{session?.completedJobs ?? 0} / <span className="text-red-300">{session?.failedJobs ?? 0}</span></dd>
                <dt className="text-muted-foreground">Kredit (probe)</dt>
                <dd className={cn('font-semibold', session?.creditBalance != null && session.creditBalance <= 5 && !session?.unlimitedActive && 'text-amber-300')}>
                  {session?.creditBalance == null ? 'belum terbaca' : session.creditBalance}
                  {session?.unlimitedActive ? ' · Unlimited aktif' : ''}
                </dd>
                <dt className="text-muted-foreground">Paket sampai</dt>
                <dd className={cn(session?.packageExpiresAt != null && session.packageExpiresAt - Date.now() < 48 * 60 * 60 * 1000 && 'font-semibold text-amber-300')}>
                  {session?.packageExpiresAt == null ? 'belum terbaca' : waktu(session.packageExpiresAt)}
                </dd>
                <dt className="text-muted-foreground">Sukses terakhir</dt><dd className="flex items-center gap-1"><Clock className="h-3 w-3" /> {waktu(session?.lastSuccessAt ?? null)}</dd>
                <dt className="text-muted-foreground">Error terakhir</dt><dd className="text-amber-300">{session?.lastErrorCode ? `${session.lastErrorCode}${session.lastSuccessAt && session.lastErrorAt && session.lastSuccessAt > session.lastErrorAt ? ' (sudah pulih)' : ''}` : '—'}</dd>
                <dt className="text-muted-foreground">Sidik jari akun</dt><dd className="font-mono text-[11px]">{session?.credentialFingerprint || '—'}</dd>
                <dt className="text-muted-foreground">Status sesi</dt>
                <dd className="flex items-center gap-1">
                  {session?.paused ? <><Pause className="h-3 w-3" /> Dijeda</> : session?.enabled ? <><CheckCircle2 className="h-3 w-3 text-emerald-400" /> Aktif</> : <><PowerOff className="h-3 w-3" /> Nonaktif</>}
                </dd>
              </dl>

              <div className="flex flex-wrap gap-2">
                {(['test', 'reauthenticate', 'enable', 'disable', 'pause', 'resume'] as const).map((action) => (
                  <Button
                    key={action}
                    size="sm"
                    variant={action === 'disable' ? 'destructive' : 'outline'}
                    disabled={busy !== ''}
                    onClick={() => {
                      if (action === 'reauthenticate') { setReauthFor(id); setReauthKind(session?.authenticationType === 'api_key' ? 'api_key' : 'cookie'); setReauthSecret(''); return }
                      void jalankan(id, action)
                    }}
                  >
                    {busy === `${id}:${action}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : action === 'pause' ? <Pause className="h-3.5 w-3.5" /> : action === 'resume' ? <Play className="h-3.5 w-3.5" /> : action === 'disable' ? <PowerOff className="h-3.5 w-3.5" /> : action === 'enable' ? <Power className="h-3.5 w-3.5" /> : action === 'test' ? <Activity className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    {action === 'test' ? 'Test' : action === 'reauthenticate' ? 'Reauth' : action === 'enable' ? 'Enable' : action === 'disable' ? 'Disable' : action === 'pause' ? 'Pause' : 'Resume'}
                  </Button>
                ))}
              </div>

              {reauthFor === id && (
                <form
                  className="mt-3 space-y-2 rounded-xl border border-border/70 bg-background/40 p-3"
                  onSubmit={(e) => { e.preventDefault(); void jalankan(id, 'reauthenticate', { sessionId: id, kind: reauthKind, secret: reauthSecret }) }}
                >
                  <p className="text-[11px] text-muted-foreground">Kredensial baru untuk {id}. Nilai tidak disimpan di browser.</p>
                  <select value={reauthKind} onChange={(e) => setReauthKind(e.target.value as 'cookie' | 'api_key')} className="w-full rounded-lg border border-border bg-surface px-2 py-1.5 text-xs">
                    <option value="cookie">Sesi web (cookie)</option>
                    <option value="api_key">API key</option>
                  </select>
                  <input
                    type="password"
                    value={reauthSecret}
                    onChange={(e) => setReauthSecret(e.target.value)}
                    placeholder="Tempel kredensial session ini"
                    autoComplete="off"
                    required
                    className="w-full rounded-lg border border-border bg-surface px-2 py-1.5 text-xs"
                  />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={busy !== ''}>Simpan</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setReauthFor(null)}>Batal</Button>
                  </div>
                </form>
              )}
            </div>
          )
        })}
      </div>

      {loading && (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat session…
        </div>
      )}
    </PageContent>
  )
}
