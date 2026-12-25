/**
 * Panduan top up ARKX Nxbot untuk member awam: membedakan tiga jenis
 * pembelian yang sering tertukar (Saldo Rupiah, Paket Unlimited, Premium
 * Credit) dan merangkum konfirmasi sebelum pembayaran dibuat.
 * Murni tampilan — harga/slug/endpoint tetap dari server & pricing.
 */

export type TopupKind = 'balance' | 'package' | 'premium'

/** Tarif Premium Credit per generate (cermin shared/pricing.ts premiumUnitsForModel/4). */
export const PREMIUM_MODEL_TARIFFS: Array<{ name: string; credits: number }> = [
  { name: 'ARKXVids 2.0', credits: 0.5 },
  { name: 'HappyWAN 10 detik', credits: 0.5 },
  { name: 'HappyWAN 15 detik', credits: 1.5 },
  { name: 'Kling Motion Control 3.0', credits: 1.5 },
  { name: 'Seedance 2.5 Flash 30 detik', credits: 2 },
  { name: 'HappyWan 45 detik', credits: 2.5 },
]

export function formatCredit(credits: number): string {
  return credits.toLocaleString('id-ID', { maximumFractionDigits: 2 })
}

/** Perkiraan jumlah generate dari sejumlah Premium Credit (model termurah–termahal). */
export function estimatePremiumGenerates(credits: number): { min: number; max: number; label: string } {
  const min = Math.floor(credits / 2.5)
  const max = Math.floor(credits / 0.5)
  return { min, max, label: min === max ? `±${max} kali generate` : `±${min}–${max} kali generate` }
}

export interface TopupSummaryInput {
  kind: TopupKind
  /** Nominal Rupiah yang dibayar. */
  price: number
  /** balance: nominal saldo; package: hari; premium: kredit. */
  amount?: number
  days?: number
  credits?: number
  packageLabel?: string
  booster?: boolean
  nexavids?: boolean
  /** Harga per generate reguler (Rp) untuk perkiraan saldo. */
  pricePerGenerate?: number
}

export interface TopupSummary {
  kindLabel: string
  title: string
  gets: string
  expiry: string
  warnings: string[]
}

export function buildTopupSummary(input: TopupSummaryInput): TopupSummary {
  if (input.kind === 'premium') {
    const credits = input.credits ?? 0
    return {
      kindLabel: 'Premium Credit',
      title: `${formatCredit(credits)} Premium Credit`,
      gets: `Saldo Premium Credit bertambah ${formatCredit(credits)} kredit (${estimatePremiumGenerates(credits).label} model premium).`,
      expiry: 'Berlaku 48 jam sejak pembayaran lunas — sisa yang tidak terpakai hangus.',
      warnings: [
        'Premium Credit hanya untuk model premium (ARKXVids 2.0, HappyWAN, HappyWan 45 detik, Seedance 2.5 Flash, Kling Motion Control 3.0).',
        'Ini BUKAN saldo Rupiah dan BUKAN Paket Unlimited.',
        'Beli secukupnya: kredit hangus 48 jam setelah lunas dan pembelian tidak dapat direfund.',
      ],
    }
  }
  if (input.kind === 'package') {
    const days = input.days ?? 0
    return {
      kindLabel: input.nexavids ? 'Unlimited Premium NexaVids 2.0' : input.booster ? 'Premium Booster' : 'Paket Unlimited',
      title: input.nexavids
        ? `Unlimited Premium NexaVids 2.0 · ${days} hari`
        : `${input.booster ? 'Premium Booster' : 'Paket Unlimited'} ${input.packageLabel ?? ''} · ${days} hari`.trim(),
      gets: input.nexavids
        ? 'ARKXVIDS 2.0 semua mode tanpa batas dan tanpa potongan Premium Credit/saldo selama masa aktif.'
        : input.booster
          ? 'Omni Flash 1.2 & GPT Image tanpa potong saldo selama masa aktif. Music/TTS tetap memotong saldo.'
          : 'Generate model reguler ARKX Nxbot tanpa potong saldo selama masa aktif.',
      expiry: `Masa aktif ${days} hari sejak pembayaran lunas${days > 1 ? '; beli lagi saat masih aktif, masa berlakunya ditumpuk' : ''}.`,
      warnings: [
        'Paket ini TIDAK menambah saldo Rupiah dan TIDAK menambah Premium Credit.',
        input.nexavids
          ? 'Hanya ARKXVIDS 2.0 yang gratis dari paket ini; model premium lain dan model reguler tetap berbayar.'
          : 'Model premium (ARKXVids 2.0, HappyWAN, HappyWan 45 detik, Seedance 2.5 Flash, Kling Motion Control 3.0) tetap berbayar Premium Credit/saldo — tidak gratis dari paket ini.',
      ],
    }
  }
  const amount = input.amount ?? input.price
  const per = input.pricePerGenerate && input.pricePerGenerate > 0
    ? ` (±${Math.floor(amount / input.pricePerGenerate)} kali generate reguler)`
    : ''
  return {
    kindLabel: 'Saldo Rupiah',
    title: `Saldo ARKX Nxbot`,
    gets: `Saldo bertambah sesuai nominal yang dibayar${per}. Model premium juga bisa dibayar dari saldo ini sesuai tarifnya bila Premium Credit tidak cukup.`,
    expiry: 'Saldo tidak hangus mengikuti masa paket; terpotong per generate.',
    warnings: [
      'Ini BUKAN Paket Unlimited — generate tetap memotong saldo per kali.',
      'Ini BUKAN Premium Credit — tidak ada masa hangus 48 jam, tapi model premium memotong saldo sesuai tarif Rupiahnya.',
    ],
  }
}

/** Label riwayat yang membedakan jenis pembelian dengan tegas. */
export function historyKindLabel(t: {
  kind?: string
  package_slug?: string | null
  credits?: number
  days?: number
}): string {
  const slug = String(t.package_slug || '')
  if (slug.startsWith('nexavids_')) return `Premium Credit ${t.credits || 0} kredit`
  if (t.kind === 'unlimited') return slug === 'unlimited_nexavids_daily'
    ? `Unlimited Premium NexaVids 2.0 ${t.days || 1} hari`
    : slug.includes('booster') || slug.includes('seedance_daily')
      ? `Premium Booster ${t.days || 1} hari`
      : `Paket Unlimited ${t.days || 0} hari`
  return 'Top up Saldo Rupiah'
}
