// ─── Gaya MVP Affiliate Automation V2 (Fase 1 Paket 1, 28 Des 2026) ──────
// Satu sumber daftar gaya MVP dan tipe flag per gaya, dipakai frontend,
// backend, dan test agar tidak ada tiga salinan daftar gaya. Nama di sini
// kunci internal; label ramah pemula adalah urusan kartu gaya (Paket 3)
// dan UI (Paket 8).

export const AFFILIATE_V2_STYLES = [
  'review_kamera',
  'pov_pakai',
  'storytelling',
  'unboxing',
  'demo_cara_pakai',
  'racun_live',
] as const

export type AffiliateV2Style = (typeof AFFILIATE_V2_STYLES)[number]
