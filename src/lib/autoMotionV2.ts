// Helper murni ARKX AUTO Motion V2 (tahap 1 rebuild): definisi gaya produk
// dan pembagian scene dari data produk + naskah. Tanpa DOM supaya teruji.

export interface AutoMotionStyle {
  id: string
  label: string
  bg: string
  bg2: string
  accent: string
  text: string
  muted: string
  badge: string
}

export const AUTO_MOTION_STYLES: AutoMotionStyle[] = [
  { id: 'clean-studio', label: 'Clean Studio', bg: '#f8fafc', bg2: '#e2e8f0', accent: '#0f766e', text: '#0f172a', muted: '#475569', badge: '#ccfbf1' },
  { id: 'glass-premium', label: 'Glass Premium', bg: '#0f172a', bg2: '#1e3a5f', accent: '#38bdf8', text: '#f8fafc', muted: '#cbd5e1', badge: '#164e63' },
  { id: 'keranjang-kuning', label: 'Keranjang Kuning', bg: '#fef08a', bg2: '#facc15', accent: '#dc2626', text: '#1c1917', muted: '#57534e', badge: '#ffffff' },
  { id: 'gebyar-diskon', label: 'Gebyar Diskon', bg: '#7f1d1d', bg2: '#dc2626', accent: '#fde047', text: '#ffffff', muted: '#fecaca', badge: '#991b1b' },
  { id: 'royal-gold', label: 'Royal Gold Luxury', bg: '#17120a', bg2: '#3b2c12', accent: '#d4af37', text: '#fff7e0', muted: '#e7d8ae', badge: '#2a2110' },
  { id: 'aura-parfum', label: 'Aura Parfum & Mist', bg: '#2e1065', bg2: '#701a75', accent: '#f0abfc', text: '#fdf4ff', muted: '#e9d5ff', badge: '#4a044e' },
  { id: 'kuliner', label: 'Kuliner Menggoda', bg: '#431407', bg2: '#9a3412', accent: '#fdba74', text: '#fff7ed', muted: '#fed7aa', badge: '#7c2d12' },
  { id: 'neon-malam', label: 'Neon Malam Viral', bg: '#030712', bg2: '#111827', accent: '#22d3ee', text: '#f9fafb', muted: '#d1d5db', badge: '#083344' },
]

export const AUTO_MOTION_FORMATS = [
  { id: '9:16', label: '9:16 Vertikal', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Kotak', width: 1080, height: 1080 },
  { id: '16:9', label: '16:9 Landscape', width: 1920, height: 1080 },
] as const
export type AutoMotionFormatId = (typeof AUTO_MOTION_FORMATS)[number]['id']

export const AUTO_MOTION_DURATIONS = [15, 20, 30] as const

export interface AutoMotionProductInput {
  brand: string
  name: string
  tagline: string
  description: string
  features: string
  price: string
  cta: string
}

export interface AutoMotionScript {
  hook: string
  body: string
  cta: string
}

export interface AutoMotionScene {
  kind: 'hook' | 'fitur' | 'harga'
  title: string
  body: string
  start: number
  end: number
}

export function daftarFitur(features: string): string[] {
  return String(features || '')
    .split('\n')
    .map((s) => s.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5)
}

/**
 * Bagi video jadi 3 scene: hook -> fitur -> harga/CTA.
 * Proporsi 30% / 45% / 25% dari durasi total; selalu menutup tepat durasi.
 */
export function buatSceneAutoMotion(
  produk: AutoMotionProductInput,
  naskah: AutoMotionScript,
  durasiDetik: number,
): AutoMotionScene[] {
  const durasi = Math.max(3, Number(durasiDetik) || 15)
  const fitur = daftarFitur(produk.features)
  const hook = (naskah.hook || produk.tagline || produk.name || 'Produk pilihan').trim()
  const body = (naskah.body || produk.description || '').trim()
  const cta = (naskah.cta || produk.cta || 'Cek sekarang').trim()
  const batas1 = Math.round(durasi * 0.3 * 10) / 10
  const batas2 = Math.round(durasi * 0.75 * 10) / 10
  return [
    { kind: 'hook', title: hook, body: produk.name.trim(), start: 0, end: batas1 },
    {
      kind: 'fitur',
      title: produk.name.trim() || 'Keunggulan produk',
      body: [body, ...fitur.map((f) => `• ${f}`)].filter(Boolean).join('\n'),
      start: batas1,
      end: batas2,
    },
    {
      kind: 'harga',
      title: produk.price.trim() || cta,
      body: produk.price.trim() ? cta : produk.tagline.trim(),
      start: batas2,
      end: durasi,
    },
  ]
}

export function gayaAutoMotion(id: string): AutoMotionStyle {
  return AUTO_MOTION_STYLES.find((s) => s.id === id) || AUTO_MOTION_STYLES[0]
}

export function formatAutoMotion(id: string) {
  return AUTO_MOTION_FORMATS.find((f) => f.id === id) || AUTO_MOTION_FORMATS[0]
}

/** Teks narasi utuh dari naskah (hook + body + CTA). */
export function teksNarasiAutoMotion(naskah: AutoMotionScript): string {
  return [naskah.hook, naskah.body, naskah.cta].map((s) => String(s || '').trim()).filter(Boolean).join(' ')
}
