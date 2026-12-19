// Aktivitas generate milik member: status antrean, progres, waktu, dan hasil.
// Session yang menangani job tidak pernah ditampilkan di sini.
import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/lib/utils'
import { AlertCircle, CheckCircle2, Clock, Download, Loader2, RefreshCw, XCircle } from 'lucide-react'

interface ActivityJob {
  id: number
  model: string
  queueStatus: 'QUEUED' | 'ASSIGNED' | 'SUBMITTING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
  resultUrl: string
  errorMessage: string
  createdAt: number
  startedAt: number | null
  completedAt: number | null
}

const STATUS_LABEL: Record<ActivityJob['queueStatus'], string> = {
  QUEUED: 'Menunggu',
  ASSIGNED: 'Disiapkan',
  SUBMITTING: 'Dikirim',
  PROCESSING: 'Diproses',
  COMPLETED: 'Selesai',
  FAILED: 'Gagal',
  CANCELLED: 'Dibatalkan',
}

const STATUS_STYLE: Record<ActivityJob['queueStatus'], string> = {
  QUEUED: 'bg-amber-400/10 text-amber-400',
  ASSIGNED: 'bg-blue-400/10 text-blue-400',
  SUBMITTING: 'bg-blue-400/10 text-blue-400',
  PROCESSING: 'bg-blue-400/10 text-blue-400',
  COMPLETED: 'bg-emerald-400/10 text-emerald-400',
  FAILED: 'bg-red-400/10 text-red-400',
  CANCELLED: 'bg-white/5 text-muted-foreground',
}

function waktu(ms: number | null): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
}

export default function MyGenerationActivity() {
  const token = useAuthStore((s) => s.token)
  const [jobs, setJobs] = useState<ActivityJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const muat = useCallback(async () => {
    if (!token) return
    setError('')
    try {
      const res = await fetch('/api/nexabot/activity', { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Gagal memuat aktivitas')
      setJobs(data.jobs || [])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    void muat()
    // Jangan membebani server saat tab tersembunyi; muat lagi saat terlihat.
    const timer = setInterval(() => { if (!document.hidden) void muat() }, 15_000)
    const onVisible = () => { if (!document.hidden) void muat() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [muat])

  return (
    <PageContent width="narrow">
      <PageHeader
        title="My Generation Activity"
        desc="Status generate Nexabot kamu: antrean, proses, dan hasil."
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

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat aktivitas…</div>
      ) : jobs.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface/60 p-8 text-center text-sm text-muted-foreground">
          Belum ada aktivitas generate. Tekan Generate di halaman mana pun untuk memulai.
        </div>
      ) : (
        <ul className="space-y-2">
          {jobs.map((job) => (
            <li key={job.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface/60 p-3">
              <span className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold', STATUS_STYLE[job.queueStatus])}>
                {STATUS_LABEL[job.queueStatus]}
              </span>
              <span className="text-sm font-semibold">Job #{job.id} · {job.model || 'Nexabot'}</span>
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><Clock className="h-3 w-3" /> Dibuat {waktu(job.createdAt)}</span>
              {job.completedAt && <span className="text-[11px] text-muted-foreground">Selesai {waktu(job.completedAt)}</span>}
              {job.queueStatus === 'PROCESSING' && <span className="text-[11px] text-blue-300">sedang diproses…</span>}
              {job.errorMessage && <span className="text-[11px] text-red-300">{job.errorMessage}</span>}
              {job.resultUrl && (
                <span className="ml-auto flex items-center gap-2">
                  {/\.(mp4|webm|mov|png|jpe?g|webp|gif|mp3|wav)(\?|$)/i.test(job.resultUrl) && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(job.resultUrl) ? (
                    <img src={job.resultUrl} alt={`Hasil job ${job.id}`} className="h-12 w-12 rounded-lg object-cover" />
                  ) : job.queueStatus === 'COMPLETED' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : null}
                  <a href={job.resultUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold hover:bg-accent">
                    <Download className="h-3 w-3" /> Unduh hasil
                  </a>
                </span>
              )}
              {job.queueStatus === 'FAILED' && !job.resultUrl && <XCircle className="ml-auto h-4 w-4 text-red-400" />}
            </li>
          ))}
        </ul>
      )}
    </PageContent>
  )
}
