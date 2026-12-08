// Format tampilan kuota akun MAAM (murni, tanpa DOM — bisa diuji unit).
import type { MaamQuotaDetail } from './maam'

/** "America/New_York" -> "New_York", "Asia/Singapore" -> "Singapore". */
export function timezoneShort(timezone: string | null | undefined): string | null {
  if (!timezone) return null
  const trimmed = timezone.trim()
  if (!trimmed) return null
  const parts = trimmed.split('/')
  return parts[parts.length - 1] || trimmed
}

/**
 * Teks reset batas: utamakan tanggal absolut dari resets_at_ms
 * ("Batas mingguan diatur ulang pada 11 Des"), fallback ke plan_subtext
 * dari server ("Diatur ulang sekitar 3 hari lagi").
 */
export function formatQuotaReset(
  quota: MaamQuotaDetail | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!quota) return null
  if (typeof quota.resets_at_ms === 'number' && Number.isFinite(quota.resets_at_ms)) {
    const reset = new Date(quota.resets_at_ms)
    if (reset.getTime() > now.getTime()) {
      const tanggal = reset.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
      return `Batas mingguan diatur ulang pada ${tanggal}`
    }
  }
  return quota.plan_subtext?.trim() ? quota.plan_subtext.trim() : null
}

/** Sisa kuota paket dalam persen (100 - terpakai), atau null bila tak diketahui. */
export function quotaRemainingPercent(quota: MaamQuotaDetail | null | undefined): number | null {
  if (!quota || typeof quota.plan_used_percent !== 'number') return null
  return Math.max(0, Math.min(100, 100 - quota.plan_used_percent))
}

/** 11_000_000 -> "11 M", 2_500_000_000 -> "2.5 B", 45_000 -> "45 rb". */
export function formatCompactTokens(value: number): string {
  const trim = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, ''))
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${trim(value / 1e9)} B`
  if (abs >= 1e6) return `${trim(value / 1e6)} M`
  if (abs >= 1e3) return `${trim(value / 1e3)} rb`
  return String(Math.round(value))
}

/**
 * Baris ekstra ala MAAM: "Ekstra 0% · sisa 11 M".
 * Sisa diutamakan dari saldo token absolut (topup_balance dari server);
 * bila tidak ada, turunan dari persen ekstra terpakai. Hanya bila server
 * mengirim data topup (extra_label).
 */
export function formatQuotaExtra(quota: MaamQuotaDetail | null | undefined): string | null {
  if (!quota || !quota.extra_label) return null
  const extraUsed = typeof quota.extra_used_percent === 'number' ? `Ekstra ${quota.extra_used_percent}%` : 'Ekstra'
  let sisa: string | null = null
  if (typeof quota.topup_balance === 'number' && Number.isFinite(quota.topup_balance)) {
    sisa = `sisa ${formatCompactTokens(quota.topup_balance)}`
  } else if (typeof quota.extra_used_percent === 'number') {
    sisa = `sisa ${Math.max(0, Math.min(100, 100 - quota.extra_used_percent))}%`
  } else if (quota.extra_value) {
    sisa = quota.extra_value
  }
  return [extraUsed, sisa].filter(Boolean).join(' · ')
}
