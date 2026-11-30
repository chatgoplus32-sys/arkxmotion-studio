import { Wrench, AlertTriangle } from 'lucide-react'
import { PROVIDER_CONFIGS, useProviderManager } from '@/stores/providerManager'

interface MaintenanceBannerProps {
  /** Tanpa providerId = tampilkan semua provider yang sedang maintenance. */
  providerId?: string
  compact?: boolean
}

export function MaintenanceBanner({ providerId, compact = false }: MaintenanceBannerProps) {
  const { maintenance, isProviderMaintenance, getMaintenanceMessage } = useProviderManager()

  const entries = providerId
    ? (isProviderMaintenance(providerId as any)
        ? [{ id: providerId, label: PROVIDER_CONFIGS[providerId as keyof typeof PROVIDER_CONFIGS]?.name ?? providerId, message: getMaintenanceMessage(providerId as any) }]
        : [])
    : Object.entries(maintenance)
        .filter(([, info]) => info?.isMaintenance)
        .map(([id, info]) => ({
          id,
          label: PROVIDER_CONFIGS[id as keyof typeof PROVIDER_CONFIGS]?.name ?? id,
          message: info.message,
        }))

  if (entries.length === 0) return null

  if (compact) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-orange-500/10 border border-orange-500/30 text-xs text-orange-300" title={entries.map((e) => `${e.label}: ${e.message}`).join('\n')}>
        <Wrench className="h-3 w-3" />
        <span>Maintenance{entries.length > 1 ? ` (${entries.length})` : ''}</span>
      </div>
    )
  }

  return (
    <div className="space-y-2" role="status" aria-live="polite">
      {entries.map((entry) => (
        <div key={entry.id} className="p-3 rounded-xl border border-orange-500/50 bg-orange-500/10">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-orange-400 mt-0.5 shrink-0" aria-hidden />
            <div className="text-sm text-orange-200/80 leading-relaxed">
              <strong>{entry.label} sedang dalam maintenance</strong>
              {entry.message && <span className="block mt-1">{entry.message}</span>}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
