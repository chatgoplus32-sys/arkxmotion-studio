import { useState, useCallback, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import {
  BarChart3,
  Users,
  Zap,
  CheckCircle,
  XCircle,
  RefreshCw,
  Activity,
  Download,
  Sparkles,
  Bot,
  Radio,
  Clapperboard,
  Video,
  Palette,
  Gem,
  Flame,
  Mic,
  Circle,
  Filter,
  Wallet,
  TrendingDown,
  Trophy,
  type LucideIcon,
} from 'lucide-react'

interface AnalyticsData {
  totalUsers: number
  totalLogs: number
  totalCredits: number
  completedCount: number
  failedCount: number
  pendingCount: number
  byProvider: Array<{ provider: string; count: number; credits: number; completed: number }>
  byModel: Array<{ model: string; provider: string; count: number; credits: number }>
  byDay: Array<{ day: string; count: number; credits: number }>
}

interface FunnelData {
  days: 7 | 30
  generatedAt: string
  methodology: string
  stages: Array<{
    id: string
    label: string
    members: number
    conversionFromPrevious: number
    conversionFromRegistered: number
    lostFromPrevious: number
  }>
  cohort: {
    registered: number
    approvedMembers: number
    topupAttemptMembers: number
    topupPendingMembers: number
    generatedAnyMembers: number
    generatedBeforeTopupMembers: number
    revenue: number
    topupTransactions: number
    medianHoursRegisterToTopup: number | null
    medianHoursTopupToGenerate: number | null
  }
  biggestLeak: {
    from: string
    to: string
    lostMembers: number
    dropRate: number
    advice: string
  } | null
  activity: {
    payingMembers: number
    topupTransactions: number
    revenue: number
    activeGenerateMembers: number
    repeatGenerateMembers: number
  }
  topFeatures: Array<{
    feature: string
    attempts: number
    successes: number
    members: number
    successRate: number
  }>
  daily: Array<{ day: string; registered: number; topupMembers: number; generateMembers: number }>
}

function rupiah(value: number) {
  return `Rp${Math.round(value).toLocaleString('id-ID')}`
}

function jam(value: number | null) {
  if (value === null) return '—'
  if (value < 1) return `${Math.round(value * 60)} menit`
  if (value < 48) return `${value.toLocaleString('id-ID')} jam`
  return `${(value / 24).toLocaleString('id-ID', { maximumFractionDigits: 1 })} hari`
}

const PROVIDER_ICONS: Record<string, LucideIcon> = {
  wavespeed: Zap, magnific: Sparkles, roboneo: Bot, createpulse: Radio,
  framia: Clapperboard, galleri5: Video, leonardo: Palette, oneover: Gem, firefly: Flame,
  gemini: Gem, openai: Zap, riverside: Mic,
}

function ProviderIcon({ provider }: { provider: string }) {
  const Icon = PROVIDER_ICONS[provider] || Circle
  return <Icon className="h-5 w-5 text-cyan-300" />
}

function StatCard({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: string | number; color: string }) {
  return (
    <div className="rounded-xl border border-border bg-card/50 p-4">
      <div className="flex items-center gap-2 mb-2">
        <div className={`p-1.5 rounded-lg ${color}`}>{icon}</div>
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <div className="text-2xl font-bold">{typeof value === 'number' ? value.toLocaleString() : value}</div>
    </div>
  )
}

export default function AdminAnalyticsPage() {
  const { token } = useAuthStore()
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetch, setLastFetch] = useState('')
  const [error, setError] = useState('')
  const [funnel, setFunnel] = useState<FunnelData | null>(null)
  const [funnelDays, setFunnelDays] = useState<7 | 30>(30)
  const [funnelError, setFunnelError] = useState('')

  const fetchAnalytics = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/admin/analytics', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json && !json.error) {
        setData(json)
        setLastFetch(new Date().toLocaleTimeString('id-ID'))
      } else {
        setError(json?.error || `Gagal memuat analytics (HTTP ${res.status})`)
      }
      const funnelRes = await fetch(`/api/admin/analytics/funnel?days=${funnelDays}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      })
      const funnelJson = await funnelRes.json().catch(() => null)
      if (funnelRes.ok && funnelJson && !funnelJson.error) {
        setFunnel(funnelJson)
        setFunnelError('')
      } else {
        setFunnelError(funnelJson?.error || `Gagal memuat funnel (HTTP ${funnelRes.status})`)
      }
    } catch (err: any) {
      console.error('Failed to fetch analytics:', err)
      setError(err?.name === 'TimeoutError' ? 'Timeout — server lambat merespons' : 'Gagal terhubung ke server')
    } finally {
      setLoading(false)
    }
  }, [token, funnelDays])

  useEffect(() => { fetchAnalytics() }, [fetchAnalytics])

  // Auto-refresh every 30 seconds
  useEffect(() => {
    const interval = setInterval(fetchAnalytics, 30000)
    return () => clearInterval(interval)
  }, [fetchAnalytics])

  const successRate = data ? (data.completedCount / Math.max(data.completedCount + data.failedCount, 1) * 100).toFixed(1) : '0'

  return (
    <PageContent>
      <PageHeader
        eyebrow="Admin"
        title="Usage"
        highlight="Analytics"
        desc="Funnel daftar → top up → generate, fitur terlaris, member aktif, dan usage platform. Agregat saja, tanpa data pribadi member."
      />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Button
          onClick={fetchAnalytics}
          disabled={loading}
          variant="outline"
          className="gap-2"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
        <Button
          onClick={() => window.open('/api/admin/export/analytics', '_blank')}
          variant="outline"
          className="gap-2"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </Button>
        {lastFetch && <span className="text-[12px] text-muted-foreground">Terakhir: {lastFetch}</span>}
        {error && (
          <span className="text-[12px] text-red-400 flex items-center gap-1">
            <XCircle className="h-3.5 w-3.5" />
            {error}
          </span>
        )}
        {!loading && !data && !error && token && (
          <span className="text-[12px] text-muted-foreground">Memuat data…</span>
        )}
        {!token && (
          <span className="text-[12px] text-muted-foreground">Login sebagai admin untuk memuat data.</span>
        )}
      </div>


      {/* Funnel kohort */}
      <Section title="Funnel Member">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Filter className="h-4 w-4 text-cyan-300" />
          {[7, 30].map((days) => (
            <Button
              key={days}
              onClick={() => setFunnelDays(days as 7 | 30)}
              variant={funnelDays === days ? 'default' : 'outline'}
              className="min-h-10"
            >
              {days} hari
            </Button>
          ))}
          <span className="text-[12px] text-muted-foreground">
            Kohort member yang daftar dalam periode ini
          </span>
          {funnelError && <span className="text-[12px] text-red-400">{funnelError}</span>}
        </div>

        {!funnel ? (
          <p className="text-sm text-muted-foreground">{loading ? 'Memuat funnel…' : 'Belum ada data funnel'}</p>
        ) : (
          <>
            <div className="space-y-3">
              {funnel.stages.map((stage, index) => (
                <div key={stage.id} className="rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="font-medium">{index + 1}. {stage.label}</div>
                    <div className="text-2xl font-bold">{stage.members.toLocaleString('id-ID')}</div>
                  </div>
                  <div className="mt-2 h-3 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-primary transition-all"
                      style={{ width: `${Math.max(stage.conversionFromRegistered, stage.members ? 3 : 0)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
                    <span>Konversi tahap ini: <b className="text-foreground">{stage.conversionFromPrevious.toLocaleString('id-ID')}%</b></span>
                    <span>Dari total daftar: <b className="text-foreground">{stage.conversionFromRegistered.toLocaleString('id-ID')}%</b></span>
                    {index > 0 && <span>Bocor: <b className="text-red-400">{stage.lostFromPrevious.toLocaleString('id-ID')} member</b></span>}
                  </div>
                </div>
              ))}
            </div>

            {funnel.biggestLeak && (
              <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                <div className="flex items-center gap-2 font-medium">
                  <TrendingDown className="h-4 w-4 text-red-400" />
                  Bocor terbesar: {funnel.biggestLeak.from} → {funnel.biggestLeak.to}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {funnel.biggestLeak.lostMembers.toLocaleString('id-ID')} member hilang
                  ({funnel.biggestLeak.dropRate.toLocaleString('id-ID')}%). {funnel.biggestLeak.advice}
                </p>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard icon={<Wallet className="h-4 w-4" />} label="Revenue kohort" value={rupiah(funnel.cohort.revenue)} color="bg-emerald-500/10 text-emerald-400" />
              <StatCard icon={<Users className="h-4 w-4" />} label="Member aktif generate" value={funnel.activity.activeGenerateMembers} color="bg-blue-500/10 text-blue-400" />
              <StatCard icon={<Activity className="h-4 w-4" />} label="Generate berulang ≥2 hari" value={funnel.activity.repeatGenerateMembers} color="bg-purple-500/10 text-purple-400" />
              <StatCard icon={<Wallet className="h-4 w-4" />} label="Revenue periode" value={rupiah(funnel.activity.revenue)} color="bg-amber-500/10 text-amber-400" />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 text-sm text-muted-foreground sm:grid-cols-2">
              <p>Pengajuan top up kohort: <b className="text-foreground">{funnel.cohort.topupAttemptMembers}</b> member · pending belum top up: <b className="text-foreground">{funnel.cohort.topupPendingMembers}</b></p>
              <p>Generate sebelum top up: <b className="text-foreground">{funnel.cohort.generatedBeforeTopupMembers}</b> member</p>
              <p>Median daftar → top up: <b className="text-foreground">{jam(funnel.cohort.medianHoursRegisterToTopup)}</b></p>
              <p>Median top up → generate: <b className="text-foreground">{jam(funnel.cohort.medianHoursTopupToGenerate)}</b></p>
              <p>Member membayar periode ini: <b className="text-foreground">{funnel.activity.payingMembers}</b> · {funnel.activity.topupTransactions} transaksi</p>
              <p>Member kohort ter-approve: <b className="text-foreground">{funnel.cohort.approvedMembers}</b> dari {funnel.cohort.registered}</p>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground">{funnel.methodology}</p>
          </>
        )}
      </Section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        <Section title="Fitur Generate Terlaris">
          {funnel?.topFeatures.length ? (
            <div className="space-y-2">
              {funnel.topFeatures.map((feature, index) => (
                <div key={feature.feature} className="flex items-center gap-3 rounded-lg bg-muted/20 p-3">
                  {index === 0 ? <Trophy className="h-5 w-5 shrink-0 text-amber-400" /> : <span className="w-5 shrink-0 text-center text-xs font-mono text-muted-foreground">{index + 1}</span>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{feature.feature}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {feature.members.toLocaleString('id-ID')} member · {feature.successes.toLocaleString('id-ID')} sukses ({feature.successRate.toLocaleString('id-ID')}%)
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(feature.attempts / Math.max(funnel.topFeatures[0].attempts, 1)) * 100}%` }} />
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-bold">{feature.attempts.toLocaleString('id-ID')}</div>
                    <div className="text-[12px] text-muted-foreground">generate</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada generate dalam periode ini</p>
          )}
        </Section>

        <Section title="Tren Harian Funnel">
          {funnel?.daily.length ? (
            <div className="space-y-1">
              <div className="grid grid-cols-[6.5rem_1fr_1fr_1fr] gap-2 px-2 pb-1 text-[11px] text-muted-foreground">
                <span>Tanggal</span><span className="text-right">Daftar</span><span className="text-right">Top up</span><span className="text-right">Generate</span>
              </div>
              {[...funnel.daily].reverse().slice(0, 14).map((day) => (
                <div key={day.day} className="grid grid-cols-[6.5rem_1fr_1fr_1fr] gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/20">
                  <span className="font-mono text-xs text-muted-foreground">{day.day}</span>
                  <span className="text-right">{day.registered}</span>
                  <span className="text-right">{day.topupMembers}</span>
                  <span className="text-right">{day.generateMembers}</span>
                </div>
              ))}
              <p className="pt-2 text-[12px] text-muted-foreground">Aktivitas harian semua member; top up dihitung saat approved.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada data harian</p>
          )}
        </Section>
      </div>

      {/* Overview Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <StatCard icon={<Users className="h-4 w-4" />} label="Total Users" value={data?.totalUsers ?? '—'} color="bg-blue-500/10 text-blue-400" />
        <StatCard icon={<BarChart3 className="h-4 w-4" />} label="Total Generates" value={data?.totalLogs ?? '—'} color="bg-purple-500/10 text-purple-400" />
        <StatCard icon={<Zap className="h-4 w-4" />} label="Credits Used" value={data?.totalCredits ?? '—'} color="bg-yellow-500/10 text-yellow-400" />
        <StatCard icon={<CheckCircle className="h-4 w-4" />} label="Completed" value={data?.completedCount ?? '—'} color="bg-green-500/10 text-green-400" />
        <StatCard icon={<XCircle className="h-4 w-4" />} label="Failed" value={data?.failedCount ?? '—'} color="bg-red-500/10 text-red-400" />
        <StatCard icon={<Activity className="h-4 w-4" />} label="Success Rate" value={`${successRate}%`} color="bg-emerald-500/10 text-emerald-400" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* By Provider */}
        <Section title="Usage by Provider">
          {data?.byProvider && data.byProvider.length > 0 ? (
            <div className="space-y-2">
              {data.byProvider.map((p) => (
                <div key={p.provider} className="flex items-center gap-3 p-2 rounded-lg bg-muted/20">
                  <ProviderIcon provider={p.provider} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium capitalize">{p.provider}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {p.completed}/{p.count} completed · {p.credits.toLocaleString()} credits
                    </div>
                  </div>
                  <div className="w-24 h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${(p.count / Math.max(data!.byProvider[0].count, 1)) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada data</p>
          )}
        </Section>

        {/* Top Models */}
        <Section title="Top Models">
          {data?.byModel && data.byModel.length > 0 ? (
            <div className="space-y-2">
              {data.byModel.slice(0, 10).map((m, i) => (
                <div key={`${m.provider}-${m.model}`} className="flex items-center gap-3 p-2 rounded-lg bg-muted/20">
                  <span className="text-xs font-mono text-muted-foreground w-5">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{m.model}</div>
                    <div className="text-[12px] text-muted-foreground capitalize">{m.provider}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold">{m.count}</div>
                    <div className="text-[12px] text-muted-foreground">{m.credits} cr</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada data</p>
          )}
        </Section>

        {/* By Day */}
        <Section title="Daily Usage">
          {data?.byDay && data.byDay.length > 0 ? (
            <div className="space-y-1">
              {data.byDay.slice(0, 14).map((d) => (
                <div key={d.day} className="flex items-center gap-3 py-1.5 px-2 rounded hover:bg-muted/20 transition-colors">
                  <span className="text-xs font-mono text-muted-foreground w-24">{d.day}</span>
                  <div className="flex-1 h-4 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-primary/60 to-primary rounded-full transition-all"
                      style={{ width: `${(d.count / Math.max(data!.byDay[0].count, 1)) * 100}%` }}
                    />
                  </div>
                  <span className="text-xs font-medium w-8 text-right">{d.count}</span>
                  <span className="text-[12px] text-muted-foreground w-16 text-right">{d.credits} cr</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada data</p>
          )}
        </Section>

      </div>
    </PageContent>
  )
}
