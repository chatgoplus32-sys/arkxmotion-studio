import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useProviderManager, ProviderId } from '@/stores/providerManager'
import { checkAllProviderHealth, ProviderHealth } from '@/lib/providerHealth'

const PROVIDER_COLORS: Record<string, string> = {
  brain: '#f472b6', wavespeed: '#38bdf8',
  roboneo: '#34d399', runninghub: '#f97316', framia: '#fb923c',
  galleri5: '#e879f9', leonardo: '#facc15', createpulse: '#c084fc',
  oneover: '#a78bfa', firefly: '#FF6A00',
  nexabot: '#00D4AA', seavi: '#7C6FE8',
  posbot: '#14b8a6', dirghi: '#e879f9', universeai: '#06b6d4',
}

const STATUS_PROVIDERS: Array<{ id: ProviderId; label: string }> = [
  { id: 'runninghub', label: 'RunningHub' },
  { id: 'createpulse', label: 'CreatePulse' },
  { id: 'galleri5', label: 'G5 AI Studio' },
  { id: 'seavi', label: 'ARKX SV labs' },
  { id: 'nexabot', label: 'ARKX Nxbot' },
  { id: 'posbot', label: 'ARKX PSbot' },
  { id: 'dirghi', label: 'ARKX Drghi' },
  { id: 'universeai', label: 'ARKX Studio' },
]

interface Props {
  selectedProvider: string
  onSelect: (provider: string) => void
}

export default function ProviderStatusBar({ selectedProvider, onSelect }: Props) {
  const { keys, isProviderMaintenance } = useProviderManager()
  const [health, setHealth] = useState<Record<string, ProviderHealth>>({})
  const [loading, setLoading] = useState(false)

  const refresh = async () => {
    setLoading(true)
    try {
      const h = await checkAllProviderHealth()
      setHealth(h)
    } catch { /* silent */ }
    setLoading(false)
  }

  useEffect(() => {
    refresh()
    const interval = setInterval(refresh, 120000)
    return () => clearInterval(interval)
  }, [])

  // Compute status from keys + health
  const providerStatuses = STATUS_PROVIDERS.map(({ id: provider, label }) => {
    const h = health[provider]
    const k = keys[provider] || []
    const activeKeys = k.filter(k => k.status === 'active' || k.status === 'unknown').length
    const totalCredits = k.reduce((sum, k) => sum + (k.balance || 0), 0)
    const isMaint = isProviderMaintenance(provider)
    const color = PROVIDER_COLORS[provider] || '#94a3b8'

    // Status HANYA dari hasil probe (checkAllProviderHealth) — jangan
    // menebak 'online' dari ada-tidaknya key. 'nokey' dari probe berarti
    // key tidak valid/kosong, jadi jangan ditimpa. Sebelum probe pertama
    // selesai, tampilkan 'checking' (bukan online, bukan nokey).
    let status: 'online' | 'busy' | 'down' | 'maintenance' | 'nokey' | 'checking' = 'nokey'
    if (isMaint) status = 'maintenance'
    else if (!h) status = k.length > 0 ? 'checking' : 'nokey'
    else if (h.status === 'online') status = 'online'
    else if (h.status === 'busy') status = 'busy'
    else if (h.status === 'down') status = 'down'
    else status = 'nokey'

    return { provider, label, status, color, activeKeys, totalKeys: k.length, totalCredits, latencyMs: h?.latencyMs, creditsLabel: h?.creditsLabel, detail: h?.detail }
  })

  const online = providerStatuses.filter(p => p.status === 'online').length
  const busy = providerStatuses.filter(p => p.status === 'busy').length
  const down = providerStatuses.filter(p => p.status === 'down' || p.status === 'maintenance').length

  return (
    <div className="mb-4 p-3 rounded-xl border border-border/50 bg-card/30">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-mono uppercase tracking-widest text-muted-foreground">Provider Status</span>
          <button onClick={refresh} className="p-1 rounded-md hover:bg-accent transition" title="Refresh status">
            <RefreshCw className={`h-3 w-3 text-muted-foreground ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-400" /><span className="text-[12px] text-muted-foreground">{online}</span></div>
          <div className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" /><span className="text-[12px] text-muted-foreground">{busy}</span></div>
          <div className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-400" /><span className="text-[12px] text-muted-foreground">{down}</span></div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {providerStatuses.map(({ provider, label, status, color, activeKeys, totalKeys, totalCredits, latencyMs, creditsLabel, detail }) => {
          const isActive = selectedProvider === provider
          const dotColor = status === 'maintenance' ? 'bg-orange-400'
            : status === 'online' ? 'bg-emerald-400'
            : status === 'busy' ? 'bg-amber-400'
            : status === 'down' ? 'bg-red-400'
            : status === 'checking' ? 'bg-sky-400 animate-pulse'
            : totalKeys > 0 ? 'bg-gray-400' : 'bg-gray-600'
          return (
            <button
              key={provider}
              onClick={() => onSelect(provider)}
              title={detail}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[12px] font-medium transition border ${isActive ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border/50 hover:bg-accent/50 text-muted-foreground hover:text-foreground'}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotColor}`} style={{ boxShadow: `0 0 4px ${color}66` }} />
              <span className="truncate">{label}</span>
              {latencyMs != null && <span className="text-[11px] opacity-60">{latencyMs}ms</span>}
              {totalKeys > 0 && <span className="text-[11px] opacity-50">{activeKeys}/{totalKeys}</span>}
              {creditsLabel && <span className="text-[11px] font-mono text-emerald-400/80">{creditsLabel}</span>}
              {totalCredits > 0 && !creditsLabel && (
                <span className="text-[11px] text-emerald-400/70">
                  {provider === 'posbot' ? `Rp ${totalCredits.toLocaleString('id-ID')}` : `${totalCredits}cr`}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
