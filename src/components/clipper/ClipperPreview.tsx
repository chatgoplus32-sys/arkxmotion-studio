// ─── Pratinjau render Clipper ─────────────────────────────────────────────
// Member memilih gaya subtitle, animasi, hook, efek, background, layout, dan
// aspek SEBELUM render — jadi setiap pilihan harus bisa dilihat contohnya di
// sini (meniru panel "Tampilan" dashboard Cuplik). Ini pratinjau perkiraan
// di browser: subtitle dibakar server Cuplik saat render, jadi bentuk akhir
// bisa sedikit berbeda, tapi gaya/animasi/posisi yang dipilih sama persis.
import { Sparkles, Play } from 'lucide-react'

export interface PresetOption { value: string; label: string }

/** Preset captionStyle resmi Cuplik API. '' = Otomatis (default server). */
export const CAPTION_PRESETS: PresetOption[] = [
  { value: '', label: 'Otomatis' },
  { value: 'default', label: 'Default' },
  { value: 'hormozi', label: 'Hormozi' },
  { value: 'pill', label: 'Pill' },
  { value: 'lime', label: 'Lime' },
  { value: 'oneword', label: 'One Word' },
  { value: 'cine', label: 'Cine' },
  { value: 'clean', label: 'Clean' },
  { value: 'komik', label: 'Komik' },
  { value: 'bebas', label: 'Bebas' },
  { value: 'heboh', label: 'Heboh' },
  { value: 'gamer', label: 'Gamer' },
  { value: 'hype', label: 'Hype' },
  { value: 'ketik', label: 'Ketik' },
  { value: 'gelombang', label: 'Gelombang' },
  { value: 'warna', label: 'Warna' },
  { value: 'balik', label: 'Balik' },
  { value: 'editorial', label: 'Editorial' },
  { value: 'kinetik', label: 'Kinetik' },
  { value: 'naik', label: 'Naik' },
]

/** Animasi captionStyle.effect resmi Cuplik API (label Indonesia seperti dashboard). */
export const CAPTION_EFFECTS: PresetOption[] = [
  { value: '', label: 'Ikuti preset' },
  { value: 'karaoke', label: 'Karaoke' },
  { value: 'pop', label: 'Pop' },
  { value: 'highlight', label: 'Highlight' },
  { value: 'glow', label: 'Glow' },
  { value: 'oneword', label: 'Satu Kata' },
  { value: 'none', label: 'Tanpa Animasi' },
  { value: 'reveal', label: 'Muncul' },
  { value: 'rise', label: 'Naik' },
  { value: 'bounce', label: 'Melenting' },
  { value: 'slide', label: 'Geser' },
  { value: 'typewriter', label: 'Ketik' },
  { value: 'shake', label: 'Guncang' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'wave', label: 'Gelombang' },
  { value: 'behind', label: 'Di Belakang' },
  { value: 'kinetic', label: 'Kinetik' },
  { value: 'scatter', label: 'Menyebar' },
  { value: 'neon', label: 'Neon' },
  { value: 'colorpop', label: 'Ledakan Warna' },
  { value: 'emoji', label: 'Emoji' },
]

const RAINBOW = ['#f87171', '#fbbf24', '#4ade80', '#38bdf8', '#c084fc', '#fb7185']

/** Kelas + gaya per kata untuk tiap preset. Kata aktif (sorotan) = kata ke-2. */
function presetWord(preset: string, i: number, active: number): { cls: string; style?: React.CSSProperties } {
  const hot = i === active
  switch (preset || 'default') {
    case 'hormozi':
      return { cls: hot ? 'bg-yellow-300 text-black px-1 rounded-sm' : 'text-white', style: { textShadow: '2px 2px 0 #000' } }
    case 'pill':
      return { cls: 'bg-black/85 text-white px-2 py-0.5 rounded-full' }
    case 'lime':
      return { cls: hot ? 'bg-lime-300 text-black px-1' : 'bg-lime-400/90 text-black px-1' }
    case 'clean':
      return { cls: 'text-white font-medium normal-case', style: { textShadow: '0 1px 6px rgba(0,0,0,.8)' } }
    case 'cine':
      return { cls: 'font-serif italic tracking-widest text-amber-100 uppercase text-[0.85em]' }
    case 'komik':
      return { cls: '-rotate-2 inline-block bg-yellow-300 text-red-600 border-2 border-black px-1 shadow-[2px_2px_0_#000]' }
    case 'bebas':
      return { cls: 'text-violet-300', style: { fontFamily: "'Segoe Script','Comic Sans MS',cursive" } }
    case 'heboh':
      return { cls: hot ? 'bg-yellow-300 text-red-700 px-1 -rotate-1 inline-block scale-110' : 'bg-red-600 text-yellow-200 px-1' }
    case 'gamer':
      return { cls: 'font-mono uppercase text-green-400', style: { textShadow: '0 0 8px rgba(74,222,128,.9)' } }
    case 'hype':
      return { cls: 'bg-fuchsia-500 text-white px-1 italic' }
    case 'ketik':
      return { cls: 'font-mono bg-black/80 text-green-300 px-0.5' }
    case 'warna':
      return { cls: 'font-black', style: { color: RAINBOW[i % RAINBOW.length] } }
    case 'balik':
      return { cls: 'bg-white text-black px-1' }
    case 'editorial':
      return { cls: 'font-serif uppercase tracking-[0.2em] text-amber-100' }
    case 'kinetik':
      return { cls: 'uppercase leading-none', style: { textShadow: '3px 3px 0 #000' } }
    case 'gelombang':
      return { cls: 'inline-block text-cyan-200' }
    case 'naik':
      return { cls: 'inline-block text-white' }
    case 'oneword':
      return { cls: 'uppercase bg-black/70 text-white px-2 py-1' }
    default:
      return { cls: 'text-white', style: { textShadow: '0 2px 8px rgba(0,0,0,.9)' } }
  }
}

/** Kelas animasi pada container untuk effect yang bekerja segrup. */
function fxContainerCls(effect: string): string {
  switch (effect) {
    case 'pop': return 'clipfx-pop inline-block'
    case 'rise': return 'clipfx-rise inline-block'
    case 'bounce': return 'clipfx-bounce inline-block'
    case 'slide': return 'clipfx-slide inline-block'
    case 'shake': return 'clipfx-shake inline-block'
    case 'zoom': return 'clipfx-zoom inline-block'
    case 'reveal': return 'clipfx-reveal inline-block'
    case 'glow': return 'clipfx-glow inline-block'
    case 'neon': return 'clipfx-neon inline-block'
    case 'kinetic': return 'clipfx-kinetic inline-block'
    case 'scatter': return 'clipfx-scatter inline-block'
    case 'colorpop': return 'clipfx-colorpop inline-block'
    case 'behind': return 'clipfx-behind inline-block'
    case 'emoji': return 'clipfx-pop inline-block'
    default: return 'inline-block'
  }
}

const SIZE_CLS = {
  sm: 'text-[11px] leading-snug gap-x-1',
  md: 'text-sm leading-snug gap-x-1.5',
  lg: 'text-lg leading-tight gap-x-2',
} as const

/**
 * Contoh subtitle satu baris sesuai preset + animasi terpilih.
 * Animasi per-kata (karaoke/gelombang/ketik) diberi jeda antar kata.
 */
export function CaptionSample({
  preset, effect, text, size = 'md', loopKey,
}: {
  preset: string
  effect: string
  text: string
  size?: keyof typeof SIZE_CLS
  /** Berubah tiap pilihan berubah agar animasi mulai lagi dari awal. */
  loopKey?: string
}) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 14)
  if (words.length === 0) return null
  const active = Math.min(1, words.length - 1)

  if (preset === 'oneword' || effect === 'oneword') {
    const w = words[active]
    return (
      <span key={loopKey} className={`inline-flex flex-wrap justify-center ${SIZE_CLS[size]}`}>
        <span className={`clipfx-pop font-black uppercase ${size === 'lg' ? 'text-3xl' : size === 'md' ? 'text-2xl' : 'text-base'}`}>
          <span className="bg-black/80 text-white px-2 py-0.5">{w}</span>
        </span>
      </span>
    )
  }

  return (
    <span key={loopKey} className={`inline-flex flex-wrap justify-center items-baseline font-extrabold uppercase ${SIZE_CLS[size]} ${fxContainerCls(effect)}`}>
      {words.map((w, i) => {
        const pw = presetWord(preset, i, active)
        let extraCls = ''
        let extraStyle: React.CSSProperties = { ...(pw.style || {}) }
        if (effect === 'karaoke') {
          extraCls = 'clipfx-word-karaoke'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.45}s`, animationDuration: `${Math.max(2.4, words.length * 0.45)}s` }
        } else if (effect === 'wave' || preset === 'gelombang') {
          extraCls = 'clipfx-word-wave'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.12}s` }
        } else if (effect === 'highlight') {
          extraCls = i === active ? 'bg-yellow-300 text-black px-1 clipfx-word-highlight' : ''
        } else if (effect === 'typewriter' || preset === 'ketik') {
          extraCls = 'clipfx-word-type'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.18}s` }
        } else if (effect === 'behind') {
          extraStyle = { ...extraStyle, textShadow: '-2px -2px 0 rgba(0,0,0,.85), 2px 2px 0 rgba(0,0,0,.85)' }
        }
        const emoji = effect === 'emoji' && (i === active || i === words.length - 1)
          ? <span key="e" className="clipfx-emoji-pop ml-0.5 inline-block">{i === active ? '🔥' : '😂'}</span>
          : null
        return (
          <span key={i} className={`${pw.cls} ${extraCls}`} style={extraStyle}>
            {w}
            {emoji}
          </span>
        )
      })}
      {(effect === 'typewriter' || preset === 'ketik') && <span className="clipfx-caret ml-0.5 inline-block w-[2px] h-[1em] bg-current align-[-0.15em]" />}
    </span>
  )
}

export interface PhonePreviewProps {
  aspect: string
  layout: string
  preset: string
  effect: string
  alignment: string
  captionsOn: boolean
  hookOn: boolean
  hookStyle: string
  hookSeconds: number
  effectsMode: string
  effectsIntensity: string
  effectsAnimation: string
  bgMode: string
  bgColor: string
  bgPrompt: string
  /** Teks contoh subtitle — biasanya transkrip kandidat terpilih. */
  text: string
  thumbnailUrl?: string
  title?: string
}

/** Siluet dua orang podcast sebagai latar bila belum ada thumbnail kandidat. */
function SilhouetteScene() {
  return (
    <div className="absolute inset-0 bg-gradient-to-b from-amber-950 via-zinc-900 to-black" aria-hidden="true">
      <div className="absolute inset-x-6 top-[16%] flex items-end justify-between">
        <div className="flex flex-col items-center">
          <div className="h-14 w-14 rounded-full bg-black/75 ring-2 ring-amber-200/20" />
          <div className="mt-1 h-20 w-24 rounded-t-[3rem] bg-black/75" />
        </div>
        <div className="flex flex-col items-center opacity-80">
          <div className="h-12 w-12 rounded-full bg-black/70 ring-2 ring-amber-200/15" />
          <div className="mt-1 h-16 w-20 rounded-t-[3rem] bg-black/70" />
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-[30%] mx-auto h-3 w-3/4 rounded-full bg-amber-200/10 blur-md" aria-hidden="true" />
    </div>
  )
}

/**
 * Phone preview: aspek, layout, background, hook, efek AI, dan subtitle
 * mengikuti pilihan member secara live. Dipakai di panel pratinjau halaman
 * Clipping — bukan hasil render server (itu baru dibuat saat Render).
 */
export function ClipperPhonePreview(p: PhonePreviewProps) {
  const aspectCls = p.aspect === '1:1'
    ? 'aspect-square w-full max-w-[420px]'
    : p.aspect === '16:9'
      ? 'aspect-video w-full'
      : 'aspect-[9/16] w-full max-w-[300px]'
  const bw = p.hookOn && p.hookStyle === 'bw'
  const emojiCount = p.effectsMode === 'emoji' || p.effectsMode === 'mix'
    ? (p.effectsIntensity === 'high' ? 5 : p.effectsIntensity === 'low' ? 2 : 3)
    : 0
  const aiCard = p.effectsMode === 'ai_image' || p.effectsMode === 'mix'
  const emojiScale = p.effectsIntensity === 'high' ? 'text-3xl' : p.effectsIntensity === 'low' ? 'text-lg' : 'text-2xl'
  const animCls = p.effectsAnimation === 'pop' ? 'clipfx-pop' : p.effectsAnimation === 'bounce' ? 'clipfx-bounce' : p.effectsAnimation === 'shake' ? 'clipfx-shake' : p.effectsAnimation === 'fade' ? 'clipfx-reveal' : 'clipfx-pop'
  const captionPos = p.alignment === 'top' ? 'top-[12%]' : p.alignment === 'middle' ? 'top-1/2 -translate-y-1/2' : 'bottom-[16%]'
  const loopKey = `${p.preset}|${p.effect}|${p.alignment}|${p.text}|${p.hookStyle}`

  return (
    <div className="mx-auto w-full">
      <div className={`relative mx-auto overflow-hidden rounded-[1.4rem] border-2 border-zinc-700 bg-black shadow-2xl ${aspectCls}`}>
        {/* Latar sesuai mode background */}
        {p.bgMode === 'color' ? (
          <div className="absolute inset-0 flex flex-col" style={{ backgroundColor: p.bgColor }} aria-hidden="true">
            <div className="relative flex-1 mx-3 my-[16%] overflow-hidden rounded-lg">
              {p.thumbnailUrl
                ? <img src={p.thumbnailUrl} alt="" className={`h-full w-full object-cover ${bw ? 'grayscale' : ''}`} />
                : <SilhouetteScene />}
            </div>
          </div>
        ) : p.bgMode === 'ai' ? (
          <div className="absolute inset-0 bg-gradient-to-br from-violet-700 via-fuchsia-900 to-zinc-950" aria-hidden="true">
            <div className="absolute inset-x-4 top-[10%] rounded-xl border border-white/20 bg-white/10 p-2 text-[10px] text-white/80 backdrop-blur-sm">
              🎨 AI: {p.bgPrompt.trim() || 'background hasil generate AI mengikuti prompt'}
            </div>
            <div className="absolute inset-x-5 top-[30%] bottom-[26%] overflow-hidden rounded-lg opacity-90">
              {p.thumbnailUrl
                ? <img src={p.thumbnailUrl} alt="" className={`h-full w-full object-cover ${bw ? 'grayscale' : ''}`} />
                : <SilhouetteScene />}
            </div>
          </div>
        ) : p.bgMode === 'blur' ? (
          <div className="absolute inset-0" aria-hidden="true">
            {p.thumbnailUrl
              ? <img src={p.thumbnailUrl} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover blur-md brightness-50" />
              : <div className="absolute inset-0 bg-zinc-800/80 backdrop-blur-md" />}
            <div className="absolute inset-x-3 top-[18%] bottom-[20%] overflow-hidden rounded-lg shadow-xl">
              {p.thumbnailUrl
                ? <img src={p.thumbnailUrl} alt="" className={`h-full w-full object-cover ${bw ? 'grayscale' : ''}`} />
                : <SilhouetteScene />}
            </div>
          </div>
        ) : p.layout === 'split' ? (
          <div className="absolute inset-0 flex" aria-hidden="true">
            <div className="relative flex-1 overflow-hidden border-r-2 border-white/30">
              {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" className={`h-full w-full object-cover ${bw ? 'grayscale' : ''}`} /> : <SilhouetteScene />}
            </div>
            <div className="relative flex-1 overflow-hidden bg-gradient-to-b from-sky-950 to-zinc-950">
              <div className="absolute inset-0 grid place-items-center text-[10px] font-bold uppercase tracking-widest text-white/60">Screencast / layar kedua</div>
            </div>
          </div>
        ) : p.thumbnailUrl ? (
          <img src={p.thumbnailUrl} alt="" className={`absolute inset-0 h-full w-full object-cover ${bw ? 'grayscale' : ''}`} />
        ) : (
          <SilhouetteScene />
        )}

        {/* Penanda layout */}
        {(p.layout === 'face' || p.layout === 'auto') && p.bgMode === 'original' && (
          <div className="pointer-events-none absolute inset-x-0 top-[8%] mx-auto h-40 w-40 rounded-full border-2 border-dashed border-white/50" aria-hidden="true" />
        )}
        {p.layout === 'screencast' && (
          <div className="pointer-events-none absolute inset-x-6 top-[12%] bottom-[24%] rounded-xl border-2 border-cyan-300/80 bg-cyan-400/10" aria-hidden="true">
            <span className="absolute -top-2 left-3 bg-black/60 px-1.5 text-[9px] font-bold uppercase tracking-wider text-cyan-200">Screencast</span>
          </div>
        )}
        {p.hookOn && (
          <div className={`absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white shadow-lg ${p.hookStyle === 'glitch' ? 'clipfx-shake' : p.hookStyle === 'zoom' ? 'clipfx-zoom' : 'clipfx-pop'}`}>
            🔥 Hook {p.hookSeconds}s
            <span className="font-bold normal-case text-white/85">· {p.hookStyle}</span>
          </div>
        )}
        {aiCard && (
          <div className={`absolute right-3 top-12 w-24 rounded-xl border border-white/25 bg-black/70 p-1.5 text-center shadow-xl backdrop-blur-sm ${animCls}`}>
            <Sparkles className="mx-auto h-4 w-4 text-fuchsia-300" />
            <p className="mt-0.5 text-[8px] font-bold leading-tight text-white">Gambar AI</p>
          </div>
        )}
        {emojiCount > 0 && (
          <div className="pointer-events-none absolute inset-x-2 top-[22%] flex justify-between px-1" aria-hidden="true">
            {['😂', '🔥', '👀', '💯', '🎯'].slice(0, emojiCount).map((e, i) => (
              <span key={i} className={`${emojiScale} ${animCls} inline-block`} style={{ animationDelay: `${i * 0.3}s` }}>{e}</span>
            ))}
          </div>
        )}
        <div className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white" aria-hidden="true">
          <Play className="h-3.5 w-3.5 fill-current" />
        </div>

        {/* Subtitle sesuai preset + animasi + posisi */}
        <div className={`absolute inset-x-3 text-center ${captionPos}`}>
          {p.captionsOn ? (
            <CaptionSample preset={p.preset} effect={p.effect} text={p.text} size="md" loopKey={loopKey} />
          ) : (
            <span className="rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-white/80">Caption mati</span>
          )}
        </div>

        {p.title && (
          <p className="absolute inset-x-3 bottom-2 truncate text-center text-[10px] font-medium text-white/85 [text-shadow:0_1px_4px_rgba(0,0,0,.9)]">{p.title}</p>
        )}
      </div>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        Pratinjau perkiraan di browser — hasil akhir dibakar mesin Cuplik saat render.
      </p>
    </div>
  )
}
