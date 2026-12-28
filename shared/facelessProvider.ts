// Pilihan provider Video Faceless & Motion Grafis.
// Muller = layanan komposit upstream lama (default, tidak berubah).
// Nexabot = API resmi YT Short (naskah+voice over+gambar+musik+caption+render),
// harga member sama dengan Shorts Studio (yt_short).
// Gemini = API key milik pengguna sendiri (BYOK): naskah+TTS+gambar Gemini,
// render ffmpeg server, tanpa potongan saldo ARKX.
export type FacelessProvider = 'muller' | 'nexabot' | 'gemini'
export type FacelessService = 'faceless' | 'motion'

export const FACELESS_NEXABOT_HARGA = 500

export const FACELESS_PROVIDERS: { value: FacelessProvider; label: string; desc: string }[] = [
  { value: 'muller', label: 'ARKX Muller', desc: 'Bawaan: stok, suara & render Muller. Potong Saldo Muller.' },
  { value: 'nexabot', label: 'ARKX Nxbot (Nexabot)', desc: 'Naskah, voice over, gambar, musik & caption Nexabot. Rp500/video dari saldo Nxbot.' },
  { value: 'gemini', label: 'Gemini API saya', desc: 'Pakai API key Gemini milikmu: naskah, suara & gambar Gemini, render di server ARKX. Tanpa potong saldo.' },
]

export function isFacelessProvider(v: unknown): v is FacelessProvider {
  return v === 'muller' || v === 'nexabot' || v === 'gemini'
}

/** Durasi yang didukung provider baru (YT Short maks 60 dtk). */
export function durasiProvider(p: FacelessProvider): number[] {
  return p === 'muller' ? [30, 60, 120] : [30, 60]
}

const TONE: Record<string, string> = {
  otomatis: 'facts', motivasi: 'motivation', fakta_unik: 'facts', daftar: 'facts',
  tips: 'education', cerita: 'story', edukasi: 'education', sejarah: 'facts',
  renungan: 'motivation', berita: 'news', flat: 'education', isometrik: 'education',
  grafik: 'education', kapur: 'education', spidol: 'education', neon: 'facts',
  piksel: 'funny', kartun: 'story', kartun_cewek: 'story', kartun_cowok: 'story',
  kartun_hijab: 'story', stickman: 'funny',
}
export function toneNexabot(jenis: string): string {
  return TONE[String(jenis || '').toLowerCase()] || 'facts'
}

const IMAGE_STYLE: Record<string, string> = {
  otomatis: 'auto', motivasi: 'cinematic', fakta_unik: 'documentary', daftar: 'flat',
  tips: 'flat', cerita: 'cinematic', edukasi: 'documentary', sejarah: 'history',
  renungan: 'cinematic', berita: 'documentary', flat: 'flat', isometrik: '3d',
  grafik: 'flat', kapur: 'flat', spidol: 'flat', neon: 'neon', piksel: 'anime',
  kartun: 'anime', kartun_cewek: 'anime', kartun_cowok: 'anime', kartun_hijab: 'anime',
  stickman: 'flat',
}
export function imageStyleNexabot(jenis: string): string {
  return IMAGE_STYLE[String(jenis || '').toLowerCase()] || 'auto'
}

// Suara Muller -> voice Gemini/Nexabot (nama voice Gemini yang sama dipakai
// YT Short Nexabot dan Gemini TTS).
const VOICE: Record<string, string> = {
  arnold: 'Charon', hendra: 'Puck', dewi: 'Kore', ayu: 'Aoede', budi: 'Fenrir',
}
export function voiceProvider(voiceMuller: string): string {
  return VOICE[String(voiceMuller || '').toLowerCase()] || 'Achernar'
}

/** Jumlah scene Gemini dari durasi (sejalan YT Short: 30=7, 60=13). */
export function jumlahSceneGemini(duration: number): number {
  return duration >= 60 ? 13 : 7
}

export interface FacelessJobInput {
  service: FacelessService
  provider: Exclude<FacelessProvider, 'muller'>
  topic: string
  duration: number
  jenis: string
  voice: string
}

export function validasiFacelessJob(raw: any): { ok: true; input: FacelessJobInput } | { ok: false; error: string } {
  const service = raw?.service === 'motion' ? 'motion' : raw?.service === 'faceless' ? 'faceless' : null
  if (!service) return { ok: false, error: 'Layanan harus faceless atau motion' }
  if (raw?.provider !== 'nexabot' && raw?.provider !== 'gemini') {
    return { ok: false, error: 'Provider harus nexabot atau gemini (Muller memakai jalur lama)' }
  }
  const topic = String(raw?.topic || '').trim()
  if (topic.length < 3) return { ok: false, error: 'Isi topik dulu (minimal 3 karakter)' }
  const duration = Number(raw?.duration)
  if (!durasiProvider(raw.provider).includes(duration)) {
    return { ok: false, error: `Durasi provider ${raw.provider} harus 30 atau 60 detik` }
  }
  return {
    ok: true,
    input: {
      service, provider: raw.provider, topic: topic.slice(0, 600), duration,
      jenis: String(raw?.jenis || 'otomatis').slice(0, 40),
      voice: String(raw?.voice || 'arnold').slice(0, 40),
    },
  }
}

/** Kunci Gemini tidak pernah ditampilkan utuh: hanya 4 karakter terakhir. */
export function hintKunciGemini(key: string): string {
  const k = String(key || '').trim()
  return k.length >= 4 ? `••••${k.slice(-4)}` : '••••'
}

export function kunciGeminiValid(key: unknown): boolean {
  const k = typeof key === 'string' ? key.trim() : ''
  return k.length >= 20 && k.length <= 200 && !/\s/.test(k)
}
