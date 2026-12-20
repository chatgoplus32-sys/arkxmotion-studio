/**
 * Identitas visual tunggal tiap layanan/provider berbayar — ikon, warna,
 * dan penjelasan "dipakai untuk apa" dalam bahasa awam. Dipakai halaman
 * Saldo & Top Up dan panel saldo header agar member mengenali layanan yang
 * sama dengan ikon yang sama di mana pun, dan tidak ada dua layanan
 * berikon sama.
 */
import {
  Bot, Clapperboard, Coins, Film, Heart, MonitorPlay, Puzzle, Scissors, Sparkles, Zap,
  type LucideIcon,
} from 'lucide-react'

export interface ProviderVisual {
  icon: LucideIcon
  /** Kelas warna ikon (border/bg/teks). */
  accent: string
  /** Untuk apa saldo layanan ini dipakai — bahasa member awam. */
  dipakai: string
}

export const PROVIDER_VISUALS: Record<string, ProviderVisual> = {
  nexabot: {
    icon: Zap,
    accent: 'border-violet-500/25 bg-violet-500/10 text-violet-400',
    dipakai: 'Video & audio di Gambar Jadi Video (layanan yang disarankan untuk pemula), termasuk paket Unlimited & Premium Credit.',
  },
  seavi: {
    icon: Coins,
    accent: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
    dipakai: 'Model video ARKX SV labs di Gambar Jadi Video — dibayar pakai token, bukan Rupiah.',
  },
  posbot: {
    icon: Bot,
    accent: 'border-teal-500/25 bg-teal-500/10 text-teal-400',
    dipakai: 'Model video ARKX PSbot di Gambar Jadi Video dan Buat Gambar AI — saldo Rupiah per generate.',
  },
  kie: {
    icon: Clapperboard,
    accent: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-400',
    dipakai: 'Karakter Ikuti Gerakan (Motion Control Kling) — saldo Rupiah per generate.',
  },
  dirghi: {
    icon: Film,
    accent: 'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-400',
    dipakai: 'Model video ARKX Drghi di Gambar Jadi Video — saldo Rupiah per generate.',
  },
  sml: {
    icon: MonitorPlay,
    accent: 'border-orange-500/25 bg-orange-500/10 text-orange-400',
    dipakai: 'Model video ARKX SML (WAN 3.0, Seedance VIP) di halaman ARKX SML — saldo Rupiah per generate.',
  },
  muller: {
    icon: Puzzle,
    accent: 'border-sky-500/25 bg-sky-500/10 text-sky-400',
    dipakai: 'Katalog model video ARKX Muller di Gambar Jadi Video — saldo Rupiah, harga terlihat di tiap model.',
  },
  universeai: {
    icon: Sparkles,
    accent: 'border-indigo-500/25 bg-indigo-500/10 text-indigo-400',
    dipakai: 'Model video, gambar & musik ARKX Studio — saldo Rupiah per generate.',
  },
  clipper: {
    icon: Scissors,
    accent: 'border-rose-500/25 bg-rose-500/10 text-rose-400',
    dipakai: 'Alat potong klip (Clipper) — saldo Rupiah / paket Unlimited Clipper.',
  },
  createpulse: {
    icon: Heart,
    accent: 'border-purple-500/25 bg-purple-500/10 text-purple-400',
    dipakai: 'Model video CreatePulse — saldo Rupiah per generate.',
  },
}

export function providerVisual(key: string): ProviderVisual {
  return PROVIDER_VISUALS[key] ?? { icon: Coins, accent: 'border-border bg-secondary text-muted-foreground', dipakai: '' }
}
