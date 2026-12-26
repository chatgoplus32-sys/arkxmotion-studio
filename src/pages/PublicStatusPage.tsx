import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Drama,
  Globe2,
  Megaphone,
  Mic2,
  RefreshCw,
  Sparkles,
  Volume2,
  type LucideIcon,
} from 'lucide-react'

type Status = 'normal' | 'terbatas' | 'gangguan'

interface ServiceStatus {
  id: string
  label: string
  status: Status
  message: string
  lastSuccessAt: string | null
}

interface PublicStatusResponse {
  ok: boolean
  overall: Status
  updatedAt: string
  windowHours: number
  services: ServiceStatus[]
}

const ICONS: Record<string, LucideIcon> = {
  web: Globe2,
  nexabot: Sparkles,
  elevenlabs: Volume2,
  clone: Mic2,
  shorts: Clapperboard,
  affiliate: Megaphone,
  dracin: Drama,
}

const STATUS_UI: Record<Status, { label: string; badge: string; dot: string; panel: string }> = {
  normal: {
    label: 'Normal',
    badge: 'border-emerald-300/25 bg-emerald-400/10 text-emerald-200',
    dot: 'bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.9)]',
    panel: 'border-emerald-300/20 bg-emerald-400/[0.06]',
  },
  terbatas: {
    label: 'Terbatas',
    badge: 'border-amber-300/25 bg-amber-400/10 text-amber-200',
    dot: 'bg-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.9)]',
    panel: 'border-amber-300/20 bg-amber-400/[0.06]',
  },
  gangguan: {
    label: 'Gangguan',
    badge: 'border-rose-300/25 bg-rose-400/10 text-rose-200',
    dot: 'bg-rose-300 shadow-[0_0_12px_rgba(253,164,175,0.9)]',
    panel: 'border-rose-300/20 bg-rose-400/[0.06]',
  },
}

function formatWaktu(iso: string | null): string {
  if (!iso) return 'Belum tercatat'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Belum tercatat'
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date) + ' WIB'
}

export default function PublicStatusPage() {
  const [data, setData] = useState<PublicStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/public/status', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json() as PublicStatusResponse
      if (!json?.ok || !Array.isArray(json.services)) throw new Error('respons tidak valid')
      setData(json)
    } catch {
      setError('Status belum bisa dimuat. Periksa koneksi lalu coba lagi.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 60_000)
    return () => window.clearInterval(timer)
  }, [load])

  const overall = data?.overall ?? 'terbatas'
  const overallUi = STATUS_UI[overall]
  const overallText = !data
    ? 'Memeriksa layanan…'
    : overall === 'normal'
      ? 'Semua layanan normal'
      : overall === 'terbatas'
        ? 'Sebagian layanan terbatas'
        : 'Sebagian layanan gangguan'

  return (
    <div className="min-h-screen bg-[#050816] text-white">
      <header className="sticky top-0 z-50 border-b border-white/5 bg-[#050816]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[980px] items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <Link to="/" className="flex min-w-0 items-center" aria-label="ARKXMotion Studio">
            <img src="/landing/arkx-logo-brand.webp" alt="ARKX Motion Studio" width={640} height={214} className="h-8 w-auto object-contain" />
          </Link>
          <Link to="/dashboard" className="shrink-0 text-[13px] font-semibold text-white/65 transition hover:text-white">
            Buka Dashboard →
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[980px] px-5 py-8 sm:px-6 sm:py-12">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-cyan-300">
              <Activity className="h-4 w-4" /> Status Layanan
            </p>
            <h1 className="mt-2 text-[30px] font-black italic leading-tight tracking-tight sm:text-[40px]">
              Lagi normal atau gangguan?
            </h1>
            <p className="mt-2 max-w-[620px] text-[14px] leading-relaxed text-white/55">
              Cek kondisi web dan fitur generate sebelum mulai. Status dihitung dari
              hasil generate dan health layanan terbaru, tanpa perlu login.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 text-[13px] font-bold text-white/80 transition hover:border-cyan-300/30 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Perbarui
          </button>
        </div>

        <section className={`mt-7 rounded-3xl border p-5 sm:p-6 ${overallUi.panel}`} aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className={`h-3 w-3 shrink-0 rounded-full ${overallUi.dot}`} aria-hidden />
              <div>
                <h2 className="text-[20px] font-black leading-tight sm:text-[24px]">{overallText}</h2>
                <p className="mt-1 text-[12px] text-white/50">
                  {data
                    ? `Diperbarui ${formatWaktu(data.updatedAt)} · berdasarkan ${data.windowHours} jam terakhir`
                    : 'Menghubungi server ARKXMotion Studio…'}
                </p>
              </div>
            </div>
            <span className={`rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-wider ${overallUi.badge}`}>
              {data ? overallUi.label : 'Memeriksa'}
            </span>
          </div>
          {error && (
            <p className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-300/20 bg-rose-400/10 p-3 text-[13px] text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
            </p>
          )}
        </section>

        <section className="mt-5 grid gap-3 sm:grid-cols-2" aria-label="Status tiap layanan">
          {(data?.services ?? []).map((service) => {
            const ui = STATUS_UI[service.status]
            const Icon = ICONS[service.id] ?? Activity
            return (
              <article key={service.id} className="rounded-3xl border border-white/[0.07] bg-white/[0.025] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-cyan-300/15 bg-cyan-400/[0.07] text-cyan-200">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="text-[16px] font-black leading-tight">{service.label}</h3>
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${ui.badge}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${ui.dot}`} aria-hidden />
                    {ui.label}
                  </span>
                </div>
                <p className="mt-4 min-h-[42px] text-[13px] leading-relaxed text-white/60">{service.message}</p>
                <p className="mt-3 flex items-center gap-1.5 border-t border-white/[0.06] pt-3 text-[11px] text-white/40">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300/70" />
                  Sukses terakhir: {formatWaktu(service.lastSuccessAt)}
                </p>
              </article>
            )
          })}

          {!data && !error && Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-[168px] animate-pulse rounded-3xl border border-white/[0.06] bg-white/[0.025]" aria-hidden />
          ))}
        </section>

        <section className="mt-6 rounded-3xl border border-white/[0.07] bg-white/[0.025] p-5 text-[13px] leading-relaxed text-white/55 sm:p-6">
          <h2 className="text-[15px] font-black text-white">Cara membaca status</h2>
          <ul className="mt-3 space-y-2">
            <li><strong className="text-emerald-200">Normal</strong> — generate terakhir berhasil atau jalur layanan terhubung.</li>
            <li><strong className="text-amber-200">Terbatas</strong> — ada kegagalan terbaru atau belum ada data cukup; generate masih bisa dicoba.</li>
            <li><strong className="text-rose-200">Gangguan</strong> — maintenance atau kegagalan beruntun; tunggu beberapa saat sebelum generate lagi.</li>
          </ul>
          <p className="mt-4">
            Halaman ini otomatis diperbarui tiap menit. Kalau status normal tapi generate
            kamu tetap gagal, simpan pesan errornya lalu hubungi admin.
          </p>
        </section>
      </main>
    </div>
  )
}
