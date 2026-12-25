// ─── Pratinjau render Clipper ─────────────────────────────────────────────
// Member memilih gaya subtitle, font, warna, outline, animasi, hook, efek,
// background, layout, dan aspek SEBELUM render — jadi setiap pilihan harus
// bisa dilihat contohnya di sini (meniru panel "04 Atur Tampilan" dashboard
// Cuplik). Ini pratinjau perkiraan di browser: subtitle dibakar server
// Cuplik saat render, jadi bentuk akhir bisa sedikit berbeda, tapi gaya/
// animasi/font/warna yang dipilih sama persis dengan yang dikirim ke API.
import { Fragment, useEffect } from 'react'
import { Sparkles, Play } from 'lucide-react'


/** 26 font caption dimuat hanya saat pratinjau Clipper dibuka — dulu
 *  @import di CSS utama memblokir render SEMUA halaman. */
const CAPTION_FONT_CSS = 'https://fonts.googleapis.com/css2?family=Anton&family=Archivo+Black&family=Bangers&family=Baloo+2:wght@800&family=Bebas+Neue&family=Bricolage+Grotesque:wght@800&family=Caveat:wght@700&family=DM+Sans:wght@900&family=Fredoka:wght@600&family=Inter:wght@900&family=Kanit:wght@800&family=Lato:wght@900&family=Luckiest+Guy&family=Montserrat:wght@800&family=Nunito:wght@900&family=Oswald:wght@700&family=Permanent+Marker&family=Plus+Jakarta+Sans:wght@800&family=Poppins:wght@800;900&family=Raleway:wght@900&family=Righteous&family=Roboto:wght@900&family=Rubik:wght@800&family=Russo+One&family=Space+Grotesk:wght@700&display=swap'
function useCaptionFonts() {
  useEffect(() => {
    if (document.querySelector('link[data-caption-fonts]')) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = CAPTION_FONT_CSS
    link.dataset.captionFonts = '1'
    document.head.appendChild(link)
  }, [])
}

export interface PresetOption { value: string; label: string; desc?: string }

/** Preset captionStyle resmi Cuplik API. '' = Otomatis (default server). */
export const CAPTION_PRESETS: PresetOption[] = [
  { value: '', label: 'Otomatis', desc: 'AI pilih gaya' },
  { value: 'default', label: 'Default', desc: 'Anton, kuning pop' },
  { value: 'hormozi', label: 'Hormozi', desc: 'Muncul per kata' },
  { value: 'pill', label: 'Pill', desc: 'Kotak ungu' },
  { value: 'lime', label: 'Lime', desc: 'Kotak hijau' },
  { value: 'oneword', label: 'One Word', desc: 'Satu kata besar' },
  { value: 'cine', label: 'Cine', desc: 'Serif sinematik' },
  { value: 'clean', label: 'Clean', desc: 'Bersih minimal' },
  { value: 'komik', label: 'Komik', desc: 'Balon komik pop' },
  { value: 'bebas', label: 'Bebas', desc: 'Tulisan tangan' },
  { value: 'heboh', label: 'Heboh', desc: 'Komedi heboh' },
  { value: 'gamer', label: 'Gamer', desc: 'Neon gamer' },
  { value: 'hype', label: 'Hype', desc: 'Hype zoom' },
  { value: 'ketik', label: 'Ketik', desc: 'Mesin ketik' },
  { value: 'gelombang', label: 'Gelombang', desc: 'Naik-turun' },
  { value: 'warna', label: 'Warna', desc: 'Warna-warni' },
  { value: 'balik', label: 'Balik', desc: 'Balik warna' },
  { value: 'editorial', label: 'Editorial', desc: 'Editorial elegan' },
  { value: 'kinetik', label: 'Kinetik', desc: 'Bertumpuk besar' },
  { value: 'naik', label: 'Naik', desc: 'Naik halus' },
]

/** Animasi captionStyle.effect resmi Cuplik API (label Indonesia seperti dashboard). */
export const CAPTION_EFFECTS: PresetOption[] = [
  { value: '', label: 'Ikuti Preset', desc: 'Dari preset terpilih' },
  { value: 'karaoke', label: 'Karaoke', desc: 'Warna kata aktif' },
  { value: 'pop', label: 'Pop', desc: 'Kata aktif membesar' },
  { value: 'highlight', label: 'Box Highlight', desc: 'Kotak di kata aktif' },
  { value: 'glow', label: 'Glow', desc: 'Kata aktif bercahaya' },
  { value: 'oneword', label: 'Satu Kata', desc: 'Satu kata besar' },
  { value: 'none', label: 'Tanpa Animasi', desc: 'Teks statis' },
  { value: 'reveal', label: 'Muncul per Kata', desc: 'Kata muncul satu-satu' },
  { value: 'rise', label: 'Naik Halus', desc: 'Kata naik & memudar masuk' },
  { value: 'bounce', label: 'Bounce', desc: 'Kata jatuh & memantul' },
  { value: 'slide', label: 'Geser Naik', desc: 'Baris meluncur ke atas' },
  { value: 'typewriter', label: 'Mesin Ketik', desc: 'Huruf diketik satu-satu' },
  { value: 'shake', label: 'Getar', desc: 'Kata aktif bergetar, lucu' },
  { value: 'zoom', label: 'Zoom Hype', desc: 'Kata aktif nge-punch' },
  { value: 'wave', label: 'Gelombang', desc: 'Kata naik-turun beriak' },
  { value: 'behind', label: 'Di Belakang Orang', desc: 'Teks muncul di belakang wajah' },
  { value: 'kinetic', label: 'Kinetik', desc: 'Tipografi bertumpuk, kata bergantian' },
  { value: 'scatter', label: 'Acak Tipografi', desc: 'Frasa tersebar gaya editor' },
  { value: 'neon', label: 'Neon', desc: 'Outline neon berdenyut' },
  { value: 'colorpop', label: 'Warna-Warni', desc: 'Tiap kata warna beda' },
  { value: 'emoji', label: 'Ada Emoji', desc: 'Emoji di kata penting' },
]

export type FontCategory = 'Tebal' | 'Bersih' | 'Lucu' | 'Tulisan Tangan'

export interface CaptionFontOption { value: string; label: string; cats: FontCategory[] }

/** 26 font captionStyle.fontName resmi Cuplik API, dengan kategori tab dashboard. */
export const CAPTION_FONTS: CaptionFontOption[] = [
  { value: 'Anton', label: 'Anton', cats: ['Tebal'] },
  { value: 'Montserrat ExtraBold', label: 'Montserrat', cats: ['Tebal'] },
  { value: 'Archivo Black', label: 'Archivo Black', cats: ['Tebal'] },
  { value: 'Bebas Neue', label: 'Bebas Neue', cats: ['Tebal'] },
  { value: 'Oswald', label: 'Oswald', cats: ['Tebal'] },
  { value: 'Roboto Black', label: 'Roboto Black', cats: ['Tebal'] },
  { value: 'Lato Black', label: 'Lato Black', cats: ['Tebal'] },
  { value: 'Raleway Black', label: 'Raleway Black', cats: ['Tebal'] },
  { value: 'Russo One', label: 'Russo One', cats: ['Tebal'] },
  { value: 'Kanit', label: 'Kanit', cats: ['Tebal'] },
  { value: 'Poppins', label: 'Poppins', cats: ['Bersih'] },
  { value: 'Inter', label: 'Inter', cats: ['Bersih'] },
  { value: 'Rubik', label: 'Rubik', cats: ['Bersih'] },
  { value: 'Nunito Black', label: 'Nunito Black', cats: ['Tebal'] },
  { value: 'Bricolage Grotesque', label: 'Bricolage Grotesque', cats: ['Tebal'] },
  { value: 'Space Grotesk', label: 'Space Grotesk', cats: ['Bersih'] },
  { value: 'DM Sans', label: 'DM Sans', cats: ['Bersih'] },
  { value: 'Plus Jakarta Sans', label: 'Plus Jakarta Sans', cats: ['Bersih'] },
  { value: 'Lexend', label: 'Lexend', cats: ['Bersih'] },
  { value: 'Bangers', label: 'Bangers', cats: ['Lucu'] },
  { value: 'Luckiest Guy', label: 'Luckiest Guy', cats: ['Tebal', 'Lucu'] },
  { value: 'Fredoka', label: 'Fredoka', cats: ['Lucu'] },
  { value: 'Baloo 2', label: 'Baloo 2', cats: ['Lucu'] },
  { value: 'Righteous', label: 'Righteous', cats: ['Lucu'] },
  { value: 'Permanent Marker', label: 'Permanent Marker', cats: ['Tulisan Tangan'] },
  { value: 'Caveat', label: 'Caveat', cats: ['Tulisan Tangan'] },
]

/** Font hanya punya satu ketebalan (catatan dashboard: "Font ini cuma punya satu ketebalan"). */
export const SINGLE_WEIGHT_FONTS = new Set([
  'Anton', 'Archivo Black', 'Bebas Neue', 'Russo One', 'Luckiest Guy', 'Permanent Marker', 'Caveat', 'Bangers', 'Righteous',
])

/** Stack CSS per fontName API — nama family Google Fonts sama, sisanya fallback wajar. */
export const FONT_STACKS: Record<string, string> = {
  'Anton': "'Anton', Impact, sans-serif",
  'Montserrat ExtraBold': "'Montserrat', sans-serif",
  'Archivo Black': "'Archivo Black', sans-serif",
  'Bebas Neue': "'Bebas Neue', Impact, sans-serif",
  'Oswald': "'Oswald', sans-serif",
  'Roboto Black': "'Roboto', sans-serif",
  'Lato Black': "'Lato', sans-serif",
  'Raleway Black': "'Raleway', sans-serif",
  'Russo One': "'Russo One', sans-serif",
  'Kanit': "'Kanit', sans-serif",
  'Poppins': "'Poppins', sans-serif",
  'Inter': "'Inter', sans-serif",
  'Rubik': "'Rubik', sans-serif",
  'Nunito Black': "'Nunito', sans-serif",
  'Bricolage Grotesque': "'Bricolage Grotesque', sans-serif",
  'Space Grotesk': "'Space Grotesk', sans-serif",
  'DM Sans': "'DM Sans', sans-serif",
  'Plus Jakarta Sans': "'Plus Jakarta Sans', sans-serif",
  'Lexend': "'Lexend', sans-serif",
  'Bangers': "'Bangers', cursive",
  'Luckiest Guy': "'Luckiest Guy', cursive",
  'Fredoka': "'Fredoka', sans-serif",
  'Baloo 2': "'Baloo 2', cursive",
  'Righteous': "'Righteous', sans-serif",
  'Permanent Marker': "'Permanent Marker', cursive",
  'Caveat': "'Caveat', cursive",
}

/** Kustomisasi captionStyle kembar panel Warna/Outline/Tipografi dashboard. */
export interface CaptionCustomStyle {
  fontName?: string
  fontColor?: string
  highlightColor?: string
  borderColor?: string
  borderWidth?: number
  shadow?: number
  uppercase?: boolean
  letterSpacing?: number
  wordSpacing?: number
  lineHeight?: number
  fontWeight?: string
  /** Ukuran font px pada lebar 1080 (skala render) — hanya dikirim bila diubah. */
  fontSize?: number
  /** Maks karakter per baris caption. */
  maxChars?: number
  /** Opasitas 0–1 teks dasar (kata aktif selalu penuh). */
  baseOpacity?: number
}

const RAINBOW = ['#f87171', '#fbbf24', '#4ade80', '#38bdf8', '#c084fc', '#fb7185']

/** Preset yang memang huruf kecil apa adanya (tidak dipaksa kapital). */
const LOWERCASE_PRESETS = new Set(['cine', 'clean', 'ketik'])

/** Kelas + gaya per kata untuk tiap preset. Kata aktif (sorotan) = kata ke-2. */
function presetWord(preset: string, i: number, active: number, custom?: CaptionCustomStyle): { cls: string; style?: React.CSSProperties } {
  const hot = i === active
  const highlight = custom?.highlightColor || '#FACC15'
  switch (preset || 'default') {
    case 'hormozi':
      return { cls: hot ? 'px-1 rounded-[3px] text-black' : 'text-white', style: { backgroundColor: hot ? highlight : undefined } }
    case 'pill':
      return { cls: hot ? 'px-2 py-0.5 rounded-md text-indigo-950' : 'text-white', style: { backgroundColor: hot ? '#c7d2fe' : undefined } }
    case 'lime':
      return { cls: hot ? 'bg-lime-300 text-black px-1 rounded-[3px]' : 'text-white' }
    case 'clean':
      return { cls: 'text-white font-medium normal-case', style: { textShadow: '0 1px 6px rgba(0,0,0,.8)' } }
    case 'cine':
      return { cls: hot ? 'font-serif italic text-orange-300 lowercase' : 'font-serif italic tracking-wide text-white/95 lowercase' }
    case 'komik':
      return { cls: '-rotate-2 inline-block bg-yellow-300 text-red-600 border-2 border-black px-1 shadow-[2px_2px_0_#000]' }
    case 'bebas':
      return { cls: 'text-violet-300', style: { fontFamily: "'Segoe Script','Comic Sans MS',cursive" } }
    case 'heboh':
      return { cls: hot ? 'bg-yellow-300 text-red-700 px-1 -rotate-1 inline-block scale-110' : 'bg-red-600 text-yellow-200 px-1' }
    case 'gamer':
      return { cls: 'uppercase text-cyan-300', style: { textShadow: '0 0 8px rgba(34,211,238,.95), 0 0 18px rgba(34,211,238,.55)' } }
    case 'hype':
      return { cls: hot ? 'px-1 italic text-white' : 'bg-fuchsia-500 text-white px-1 italic', style: { backgroundColor: hot ? highlight : '#d946ef', color: hot ? '#111' : '#fff' } }
    case 'ketik':
      return { cls: 'font-mono bg-black/80 text-green-300 px-0.5 lowercase' }
    case 'warna':
      return { cls: 'font-black', style: { color: RAINBOW[i % RAINBOW.length] } }
    case 'balik':
      return { cls: 'bg-white text-black px-1' }
    case 'editorial':
      return { cls: 'font-serif uppercase tracking-[0.18em] text-amber-100' }
    case 'kinetik':
      return { cls: 'uppercase leading-none', style: { textShadow: '3px 3px 0 #000' } }
    case 'gelombang':
      return { cls: 'inline-block text-cyan-200' }
    case 'naik':
      return { cls: 'inline-block text-white' }
    case 'oneword':
      return { cls: 'uppercase bg-black/70 text-white px-2 py-1' }
    default:
      // Default dashboard: putih, kata aktif kuning (#FACC15 bawaan).
      return { cls: hot ? undefined : 'text-white', style: { color: hot ? highlight : (custom?.fontColor || '#fff') } }
  }
}

/** Kelas animasi pada container untuk effect yang bekerja segrup. */
function fxContainerCls(effect: string): string {
  switch (effect) {
    case 'rise': return 'clipfx-rise inline-block'
    case 'slide': return 'clipfx-slide inline-block'
    case 'glow': return 'clipfx-glow inline-block'
    case 'neon': return 'clipfx-neon inline-block'
    case 'kinetic': return 'clipfx-kinetic inline-block'
    case 'scatter': return 'clipfx-scatter inline-block'
    case 'behind': return 'clipfx-behind inline-block'
    default: return 'inline-block'
  }
}

const SIZE_CLS = {
  sm: 'text-[11px] leading-snug gap-x-1',
  md: 'text-base leading-snug gap-x-1.5',
  lg: 'text-xl leading-tight gap-x-2',
} as const

const BOXED_PRESETS = new Set(['pill', 'lime', 'komik', 'heboh', 'balik', 'ketik', 'oneword'])

/**
 * Contoh subtitle sesuai preset + animasi + kustomisasi (font/warna/outline/
 * bayangan/tipografi) terpilih. Animasi untuk kata aktif (pop/box/glow/
 * getar/zoom) hanya menimpa kata aktif — sama seperti render aslinya;
 * animasi baris (naik/geser/gelombang/muncul) bekerja ke seluruh frasa.
 */
export function CaptionSample({
  preset, effect, text, size = 'md', loopKey, custom,
}: {
  preset: string
  effect: string
  text: string
  size?: keyof typeof SIZE_CLS
  /** Berubah tiap pilihan berubah agar animasi mulai lagi dari awal. */
  loopKey?: string
  custom?: CaptionCustomStyle
}) {
  useCaptionFonts()
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 14)
  if (words.length === 0) return null
  const active = Math.min(1, words.length - 1)
  const highlight = custom?.highlightColor || '#FACC15'
  const fontWeightNum = custom?.fontWeight === 'bold' ? 700 : custom?.fontWeight === 'black' ? 900 : custom?.fontWeight === 'regular' ? 400 : undefined

  const containerStyle: React.CSSProperties = {
    // Ukuran dasar pratinjau md ≈ 84px pada kanvas 1080 — skala relatifnya.
    ...(custom?.fontSize ? { fontSize: `${custom.fontSize / 84}em` } : {}),
    ...(custom?.fontName ? { fontFamily: FONT_STACKS[custom.fontName] || custom.fontName } : {}),
    ...(fontWeightNum ? { fontWeight: fontWeightNum } : {}),
    ...(custom?.letterSpacing ? { letterSpacing: `${custom.letterSpacing * 0.012}em` } : {}),
    ...(custom?.wordSpacing && custom.wordSpacing !== 1 ? { wordSpacing: `${(custom.wordSpacing - 1) * 0.4}em` } : {}),
    ...(custom?.lineHeight && custom.lineHeight !== 1 ? { lineHeight: custom.lineHeight } : {}),
  }
  const noUpper = custom?.uppercase === false || LOWERCASE_PRESETS.has(preset)
  const upperCls = noUpper ? '' : 'uppercase'
  const outlineStyle: React.CSSProperties = !BOXED_PRESETS.has(preset) && custom?.borderWidth
    ? { WebkitTextStroke: `${Math.max(0.4, custom.borderWidth * 0.32)}px ${custom.borderColor || '#000000'}` }
    : {}
  const shadowStyle: React.CSSProperties = custom?.shadow !== undefined
    ? (custom.shadow > 0 ? { textShadow: `0 ${custom.shadow}px ${custom.shadow * 2}px rgba(0,0,0,.85)` } : { textShadow: 'none' })
    : {}

  if (preset === 'oneword' || effect === 'oneword') {
    const w = words[active]
    return (
      <span key={loopKey} className="inline-flex flex-wrap justify-center" style={containerStyle}>
        <span className={`clipfx-pop font-black uppercase ${size === 'lg' ? 'text-4xl' : size === 'md' ? 'text-3xl' : 'text-xl'}`} style={shadowStyle}>
          <span className="bg-black/80 text-white px-2 py-0.5">{w}</span>
        </span>
      </span>
    )
  }

  if (effect === 'kinetic' || preset === 'kinetik') {
    // Tipografi bertumpuk: kata ditumpuk miring bergantian warna.
    return (
      <span key={loopKey} className={`inline-flex flex-col items-center ${upperCls} font-black leading-[0.95] ${size === 'lg' ? 'text-3xl' : size === 'md' ? 'text-2xl' : 'text-base'}`} style={containerStyle}>
        {words.slice(0, 4).map((w, i) => (
          <span
            key={i}
            className={`clipfx-kinetic inline-block ${i % 2 ? '-rotate-2 translate-x-3' : 'rotate-1 -translate-x-2'}`}
            style={{ color: i === active ? highlight : i % 3 === 2 ? '#fda4af' : '#fff', animationDelay: `${i * 0.35}s`, ...shadowStyle }}
          >
            {w}
          </span>
        ))}
      </span>
    )
  }

  if (effect === 'scatter') {
    const tilts = ['-rotate-3 translate-y-1', 'rotate-2 -translate-y-1', '-rotate-1 translate-x-1', 'rotate-3 translate-y-0.5']
    return (
      <span key={loopKey} className={`inline-flex flex-wrap justify-center items-baseline font-extrabold ${upperCls} ${SIZE_CLS[size]} clipfx-scatter`} style={containerStyle}>
        {words.map((w, i) => (
          <span key={i} className={`inline-block ${tilts[i % tilts.length]}`} style={{ color: i === active ? highlight : RAINBOW[i % RAINBOW.length], ...shadowStyle }}>{w}</span>
        ))}
      </span>
    )
  }

  // maxChars: potong baris persis seperti batas karakter per baris di render.
  const lineBreaks = new Set<number>()
  if (custom?.maxChars && custom.maxChars > 0) {
    let len = 0
    words.forEach((w, i) => {
      const add = (len > 0 ? 1 : 0) + w.length
      if (len > 0 && len + add > custom.maxChars!) { lineBreaks.add(i - 1); len = w.length } else { len += add }
    })
  }

  return (
    <span
      key={loopKey}
      className={`inline-flex flex-wrap justify-center items-baseline font-extrabold ${upperCls} ${SIZE_CLS[size]} ${fxContainerCls(effect)}`}
      style={containerStyle}
    >
      {words.map((w, i) => {
        const pw = presetWord(preset, i, active, custom)
        let extraCls = ''
        let extraStyle: React.CSSProperties = { ...(pw.style || {}), ...outlineStyle, ...shadowStyle }
        if (effect === 'karaoke') {
          extraCls = 'clipfx-word-karaoke'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.45}s`, animationDuration: `${Math.max(2.4, words.length * 0.45)}s` }
        } else if (effect === 'wave' || preset === 'gelombang') {
          extraCls = 'clipfx-word-wave'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.12}s` }
        } else if (effect === 'reveal') {
          extraCls = 'clipfx-word-reveal'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.32}s` }
        } else if (effect === 'bounce') {
          extraCls = 'clipfx-word-bounce'
          extraStyle = { ...extraStyle, animationDelay: `${i * 0.16}s` }
        } else if (effect === 'highlight') {
          // Box highlight: kotak warna highlight di kata aktif.
          if (i === active) { extraCls = 'px-1 rounded-[3px]'; extraStyle = { ...extraStyle, backgroundColor: highlight, color: '#111' } }
        } else if (effect === 'pop') {
          if (i === active) extraCls = 'clipfx-word-pop'
        } else if (effect === 'zoom') {
          if (i === active) extraCls = 'clipfx-word-zoom'
        } else if (effect === 'glow') {
          if (i === active) extraCls = 'clipfx-word-glow'
        } else if (effect === 'shake') {
          if (i === active) extraCls = 'clipfx-shake inline-block'
        } else if (effect === 'colorpop') {
          extraStyle = { ...extraStyle, color: BOXED_PRESETS.has(preset) ? extraStyle.color : RAINBOW[i % RAINBOW.length] }
        } else if (effect === 'neon' && !BOXED_PRESETS.has(preset)) {
          extraStyle = { ...extraStyle, color: '#a5f3fc' }
        } else if (effect === 'behind') {
          extraStyle = { ...extraStyle, textShadow: '-2px -2px 0 rgba(0,0,0,.85), 2px 2px 0 rgba(0,0,0,.85)' }
        } else if (effect === 'typewriter' || preset === 'ketik') {
          // Mesin ketik: huruf muncul satu-satu, bukan kata utuh.
          const mulai = words.slice(0, i).reduce((n, x) => n + x.length + 1, 0)
          return (
            <Fragment key={i}>
              <span className={`${pw.cls}`} style={{ ...extraStyle, ...outlineStyle, ...shadowStyle }}>
                {Array.from(w).map((ch, j) => (
                  <span key={j} className="clipfx-char-type" style={{ animationDelay: `${(mulai + j) * 0.1}s` }}>{ch}</span>
                ))}
              </span>
              {lineBreaks.has(i) && <span className="basis-full h-0" aria-hidden="true" />}
            </Fragment>
          )
        }
        // Warna teks kustom menimpa warna dasar preset non-kotak.
        if (custom?.fontColor && custom.fontColor !== '#FFFFFF' && !BOXED_PRESETS.has(preset) && effect !== 'colorpop' && effect !== 'neon' && preset !== 'warna' && preset !== 'gamer') {
          extraStyle = { ...extraStyle, color: i === active && (effect === 'karaoke' || effect === 'highlight') ? extraStyle.color : custom.fontColor }
        }
        const emoji = effect === 'emoji' && (i === active || i === words.length - 1)
          ? <span key="e" className="clipfx-emoji-pop ml-0.5 inline-block">{i === active ? '🔥' : '😂'}</span>
          : null
        if (custom?.baseOpacity !== undefined && custom.baseOpacity < 1 && i !== active) {
          extraStyle = { ...extraStyle, opacity: custom.baseOpacity }
        }
        return (
          <Fragment key={i}>
            <span className={`${pw.cls} ${extraCls}`} style={extraStyle}>
              {w}
              {emoji}
            </span>
            {lineBreaks.has(i) && <span className="basis-full h-0" aria-hidden="true" />}
          </Fragment>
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
  custom?: CaptionCustomStyle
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
 * Live preview: aspek, layout, background, hook, efek AI, dan subtitle
 * mengikuti pilihan member secara live. Dipakai panel "Live Preview"
 * halaman Clipping — bukan hasil render server (itu baru dibuat saat Export).
 */
export function ClipperPhonePreview(p: PhonePreviewProps) {
  useCaptionFonts()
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
  const loopKey = `${p.preset}|${p.effect}|${p.alignment}|${p.text}|${p.hookStyle}|${p.custom?.fontName || ''}|${p.custom?.fontColor || ''}|${p.custom?.highlightColor || ''}`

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
          <div className="absolute inset-0 flex flex-col" aria-hidden="true">
            <div className="relative flex-1 overflow-hidden border-b-2 border-white/30">
              {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" className={`h-full w-full object-cover ${bw ? 'grayscale' : ''}`} /> : <SilhouetteScene />}
            </div>
            <div className="relative flex-1 overflow-hidden bg-gradient-to-b from-sky-950 to-zinc-950">
              <div className="absolute inset-0 grid place-items-center text-[10px] font-bold uppercase tracking-widest text-white/60">Orang kedua / layar kedua</div>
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
            <CaptionSample preset={p.preset} effect={p.effect} text={p.text} size="md" loopKey={loopKey} custom={p.custom} />
          ) : (
            <span className="rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-white/80">Caption mati</span>
          )}
        </div>
        {/* Efek "di belakang orang": siluet pembicara menimpa caption */}
        {p.captionsOn && p.effect === 'behind' && (
          <div className={`pointer-events-none absolute inset-x-0 ${captionPos} flex justify-center`} aria-hidden="true">
            <div className="flex flex-col items-center opacity-90 translate-y-[38%]">
              <div className="h-9 w-9 rounded-full bg-black/85 ring-2 ring-black/60" />
              <div className="h-12 w-16 rounded-t-[2.5rem] bg-black/85" />
            </div>
          </div>
        )}

        {p.title && (
          <p className="absolute inset-x-3 bottom-2 truncate text-center text-[10px] font-medium text-white/85 [text-shadow:0_1px_4px_rgba(0,0,0,.9)]">{p.title}</p>
        )}
      </div>
      {p.captionsOn && p.text.trim() && (
        <div className="mt-2 flex flex-wrap justify-center gap-1 px-1" aria-hidden="true">
          {p.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 24).map((w, i) => (
            <span
              key={i}
              className={`rounded px-1 py-0.5 text-[10px] font-bold ${i === 1 ? 'bg-yellow-300 text-black' : 'bg-white/10 text-white/80'} ${p.effect === 'karaoke' ? 'clipfx-word-karaoke' : ''}`}
              style={p.effect === 'karaoke' ? { animationDelay: `${i * 0.45}s` } : undefined}
            >
              {w}
            </span>
          ))}
        </div>
      )}
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        Pratinjau browser (perkiraan untuk membandingkan pilihan). Hasil persisnya hanya terlihat setelah Render — digambar mesin Cuplik yang sama seperti dashboard aslinya.
      </p>
    </div>
  )
}
