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

function clampPercent(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)))
}

/**
 * Persen terpakai dari berbagai bentuk kuota provider:
 * Muse memakai plan_used_percent; Hark/Cue/Xiaodou menyimpan bentuk
 * mentah upstream ({daily:{used,limit}}, {total,used}, dst) yang sebelumnya
 * tampil kosong di daftar akun.
 */
export function quotaUsedPercent(quota: MaamQuotaDetail | null | undefined): number | null {
  if (!quota || typeof quota !== 'object') return null
  const q = quota as unknown as Record<string, any>
  if (typeof q.plan_used_percent === 'number' && Number.isFinite(q.plan_used_percent)) {
    return clampPercent(q.plan_used_percent)
  }
  const pairs: Array<[unknown, unknown]> = [
    [q.daily?.used, q.daily?.limit],
    [q.pool?.used, q.pool?.limit],
    [q.monthly?.used, q.monthly?.limit],
    [q.quota?.used, q.quota?.total],
    [q.usage?.used, q.usage?.limit],
    [q.used, q.total],
    [q.used, q.limit],
  ]
  for (const [used, limit] of pairs) {
    if (typeof used === 'number' && typeof limit === 'number' && Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
      return clampPercent((used / limit) * 100)
    }
  }
  if (typeof q.percent_used === 'number' && Number.isFinite(q.percent_used)) return clampPercent(q.percent_used)
  if (typeof q.percentUsed === 'number' && Number.isFinite(q.percentUsed)) return clampPercent(q.percentUsed)
  return null
}

/** Sisa kuota paket dalam persen (100 - terpakai), atau null bila tak diketahui. */
export function quotaRemainingPercent(quota: MaamQuotaDetail | null | undefined): number | null {
  const used = quotaUsedPercent(quota)
  return used === null ? null : Math.max(0, Math.min(100, 100 - used))
}

/** Konversi satuan label EN ke singkatan ID: B(billion) -> M(miliar), M(million) -> jt, K -> rb. */
function convertAmountUnit(amount: string, unit: string | undefined): string {
  const u = (unit || '').toUpperCase()
  if (u === 'B') return `${amount} M`
  if (u === 'M') return `${amount} jt`
  if (u === 'K') return `${amount} rb`
  return amount
}

/**
 * Teks sisa token ekstra dari label upstream, mis.
 * "0% used (11B tokens left)" / "0% digunakan (sisa 11 M token)" -> "sisa 11 M".
 * Angka mentah topup_balance upstream BUKAN dalam token (440 juta di akun
 * yang labelnya "11B tokens left") — jangan pernah ditampilkan apa adanya;
 * nominal absolut hanya diambil dari label resmi Muse.
 */
function extraSisaText(quota: MaamQuotaDetail): string | null {
  const label = quota.extra_value?.trim() || null
  if (label) {
    const paren = label.match(/\(([^)]+)\)/)?.[1]?.trim()
    if (paren) {
      const idMatch = paren.match(/sisa\s+(.+)$/i)
      if (idMatch) return `sisa ${idMatch[1].replace(/\s*tokens?$/i, '').trim()}`
      const enMatch = paren.match(/([\d.,]+)\s*([BMK])?\s*tokens?\s*left/i)
      if (enMatch) return `sisa ${convertAmountUnit(enMatch[1], enMatch[2])}`
      const amountMatch = paren.match(/([\d.,]+)\s*([BMK])?/i)
      if (amountMatch) return `sisa ${convertAmountUnit(amountMatch[1], amountMatch[2])}`
      const cleaned = paren.replace(/\s*tokens?$/i, '').trim()
      if (cleaned) return cleaned
    }
  }
  if (typeof quota.extra_used_percent === 'number') {
    return `sisa ${Math.max(0, Math.min(100, 100 - quota.extra_used_percent))}%`
  }
  return label
}

/**
 * Baris ekstra ala MAAM: "Ekstra 0% · sisa 11 M".
 * Nominal sisa diambil dari label upstream (extra_value); bila tidak ada,
 * diturunkan dari persen ekstra terpakai. Hanya bila server mengirim
 * data topup (extra_label).
 */
export function formatQuotaExtra(quota: MaamQuotaDetail | null | undefined): string | null {
  if (!quota || !quota.extra_label) return null
  const extraUsed = typeof quota.extra_used_percent === 'number' ? `Ekstra ${quota.extra_used_percent}%` : 'Ekstra'
  return [extraUsed, extraSisaText(quota)].filter(Boolean).join(' · ')
}
