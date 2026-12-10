import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, Checkbox, ProgressBar, EmptyState, Textarea } from '@/components/ui'
import {
  Scissors, Link2, Sparkles, Download, ExternalLink, Wallet,
  CheckCircle2, AlertTriangle, Video, Loader2, Infinity as InfinityIcon,
  RefreshCw, History, Play,
} from 'lucide-react'
import { formatRp } from '@/lib/payment'
import { useAuthStore } from '@/stores/authStore'
import {
  analyzeClipperVideo, getClipperPlan, listClipperPlans, listClipperRenders,
  pollClipperPlan, renderClipperClip, renderClipperBatch, fetchClipperThumbnail,
  pollClipperRender, clipperErrorMessage, clipperDownloadUrl, ClipperApiError,
  normalizeStringList,
  type ClipperPlan, type ClipperCandidate, type ClipperRender, type ClipperRenderOptions,
} from '@/lib/clipper'
import { useClipperWallet, formatClipperWib } from '@/lib/clipperWallet'
import {
  CAPTION_PRESETS, CAPTION_EFFECTS, CAPTION_FONTS, SINGLE_WEIGHT_FONTS, FONT_STACKS,
  CaptionSample, ClipperPhonePreview,
  type CaptionCustomStyle,
} from '@/components/clipper/ClipperPreview'
import { startGenerationTask, removeActiveTask, getGenerationSignal } from '@/lib/backgroundTasks'

// Enum contentType resmi Cuplik API (docs: auto|podcast|standup|gaming|vlog|tutorial|news|music).
// Ditampilkan sebagai chip pilihan seperti langkah 1 dashboard Cuplik.
const CONTENT_TYPE_CHIPS = [
  { value: '', label: 'Otomatis' },
  { value: 'podcast', label: 'Podcast' },
  { value: 'standup', label: 'Komedi / Stand-up' },
  { value: 'gaming', label: 'Gaming' },
  { value: 'vlog', label: 'Vlog / Lifestyle' },
  { value: 'tutorial', label: 'Tutorial' },
  { value: 'news', label: 'Berita' },
  { value: 'music', label: 'Musik' },
]

const CATEGORY_PRESETS = ['Lucu', 'Kontroversial', 'Edukasi', 'Motivasi', 'Inspiratif', 'Cerita Personal', 'Drama', 'Tips Praktis']

const HOOK_STYLE_OPTIONS = [
  { value: 'auto', label: 'Otomatis', desc: 'AI pilih sesuai momen' },
  { value: 'boom', label: 'Boom', desc: 'Zoom + flash + boom' },
  { value: 'stamp', label: 'Stempel', desc: '"TUNGGU SAMPAI AKHIR"' },
  { value: 'bw', label: 'Hitam-putih', desc: 'B&W + film grain' },
  { value: 'zoom', label: 'Zoom Dramatis', desc: 'Push-in pelan + vignette' },
  { value: 'glitch', label: 'Glitch', desc: 'RGB split + glitch' },
  { value: 'rewind', label: 'Rewind VHS', desc: 'Diputar mundur ke awal' },
]

/** Palet warna teks/highlight/outline ala dashboard Cuplik. */
const TEXT_COLORS = ['#FFFFFF', '#FACC15', '#FDE047', '#22D3EE', '#C4B5FD', '#F9A8D4', '#FDBA74', '#FB923C', '#111827']
const OUTLINE_COLORS = ['#000000', '#FFFFFF', '#2563EB', '#DC2626']

const SAMPLE_CAPTION = 'Gue gapapa dapet satu juta views, gue maunya itu...'

function contentTypeLabel(v: string): string {
  return CONTENT_TYPE_CHIPS.find((c) => c.value === v)?.label || 'Otomatis'
}

function formatClock(seconds: number | undefined): string {
  if (seconds === undefined || seconds < 0) return '—'
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Preview gratis kandidat: buka video asli pada detik mulai kandidat.
 *  Hanya YouTube yang mendukung deep-link timestamp; platform lain dibuka
 *  dari awal video. Kandidat belum punya video sendiri sebelum di-render. */
function candidatePreviewUrl(sourceUrl: string, startSeconds?: number): string {
  if (!startSeconds) return sourceUrl
  const t = Math.max(0, Math.floor(startSeconds))
  try {
    const u = new URL(sourceUrl)
    if (u.hostname.includes('youtube.com') && u.searchParams.has('v')) {
      u.searchParams.set('t', `${t}s`)
      return u.toString()
    }
    if (u.hostname.includes('youtu.be')) return `${sourceUrl}${sourceUrl.includes('?') ? '&' : '?'}t=${t}s`
  } catch { /* URL tidak valid — kembalikan apa adanya */ }
  return sourceUrl
}

function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return '—'
  const s = Math.round(seconds)
  const m = Math.floor(s / 60)
  const r = s % 60
  return m > 0 ? `${m}m ${String(r).padStart(2, '0')}d` : `${r} dtk`
}

/** Banner error/info seragam (aria-live agar dibacakan screen reader). */
function Banner({ tone, children, onRetry }: { tone: 'error' | 'warning' | 'info'; children: React.ReactNode; onRetry?: () => void }) {
  const cls =
    tone === 'error'
      ? 'border-destructive/40 bg-destructive/10 text-destructive'
      : tone === 'warning'
        ? 'border-warning/40 bg-warning/10 text-foreground'
        : 'border-border bg-card/40 text-muted-foreground'
  const Icon = tone === 'error' ? AlertTriangle : tone === 'warning' ? AlertTriangle : Sparkles
  return (
    <div role="status" aria-live="polite" className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${cls}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onRetry && (
        <button onClick={onRetry} className="shrink-0 rounded-lg border border-current/30 px-2.5 py-1 text-xs font-medium hover:bg-current/10">
          Coba Lagi
        </button>
      )}
    </div>
  )
}

export interface CandidateTrim {
  startSeconds: number
  endSeconds: number
}

function CandidateCard({
  candidate, index, selected, clipPrice, freeUnlimited, disabled, renderState, sourceUrl, onToggle, onRender, onPreview, isPreview,
}: {
  candidate: ClipperCandidate
  index: number
  selected: boolean
  clipPrice: number
  freeUnlimited: boolean
  disabled: boolean
  renderState?: ClipperRender
  sourceUrl: string
  onToggle: (id: string) => void
  onRender: (c: ClipperCandidate, trim?: CandidateTrim) => void
  onPreview: (id: string) => void
  isPreview: boolean
}) {
  const [imgError, setImgError] = useState(false)
  const [trimStart, setTrimStart] = useState(() => String(candidate.startSeconds ?? ''))
  const [trimEnd, setTrimEnd] = useState(() => String(candidate.endSeconds ?? ''))
  const rendering = renderState && (renderState.status === 'queued' || renderState.status === 'running')

  /** Trim yang valid: dalam rentang kandidat, akhir > awal. Di luar itu
   *  render memakai rentang asli kandidat (bukan gagal diam-diam). */
  const trim = (): CandidateTrim | undefined => {
    const start = Number(trimStart)
    const end = Number(trimEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) return undefined
    if (candidate.endSeconds !== undefined && end > candidate.endSeconds) return undefined
    if (candidate.startSeconds !== undefined && start < candidate.startSeconds) return undefined
    return { startSeconds: start, endSeconds: end }
  }

  return (
    <div className={`overflow-hidden rounded-2xl border bg-card transition ${selected ? 'border-primary ring-2 ring-primary/50' : 'border-border'}`}>
      {/* Thumbnail dengan badge skor & durasi — seperti kartu kandidat Cuplik */}
      <div className="relative">
        {candidate.thumbnailUrl && !imgError ? (
          <img
            src={candidate.thumbnailUrl}
            alt={`Cuplikan ${candidate.title || 'klip'}`}
            loading="lazy"
            onError={() => setImgError(true)}
            className="aspect-video w-full bg-surface object-cover"
          />
        ) : (
          <div className="grid aspect-video w-full place-items-center bg-gradient-to-b from-amber-950 via-zinc-900 to-black text-zinc-500">
            <Video className="h-10 w-10" />
          </div>
        )}
        {candidate.score !== undefined && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-black text-orange-300 backdrop-blur-sm">
            🔥 {candidate.score}
          </span>
        )}
        {candidate.durationSeconds !== undefined && (
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-sm">
            ⏱ {formatDuration(candidate.durationSeconds)}
          </span>
        )}
        <button
          type="button"
          onClick={() => onPreview(candidate.id)}
          aria-label={`Pratinjau tampilan klip: ${candidate.title || candidate.id}`}
          aria-pressed={isPreview}
          className="absolute inset-0 m-auto grid h-12 w-12 place-items-center rounded-full bg-orange-500/90 text-white shadow-xl transition hover:scale-105 hover:bg-orange-500"
        >
          <Play className="ml-0.5 h-5 w-5 fill-current" />
        </button>
      </div>

      <div className="p-3">
        <div className="flex items-start gap-2">
          <span className="text-xl font-black leading-none text-orange-400">{String(index + 1).padStart(2, '0')}</span>
          <p className="line-clamp-2 min-w-0 text-sm font-bold leading-snug">{candidate.title || `Kandidat ${candidate.id}`}</p>
        </div>
        <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
          {candidate.startSeconds !== undefined
            ? `${formatClock(candidate.startSeconds)}–${formatClock(candidate.endSeconds)} · ${formatDuration(candidate.durationSeconds)}`
            : formatDuration(candidate.durationSeconds)}
          {' · '}{freeUnlimited ? 'Gratis (Unlimited)' : formatRp(clipPrice)}
        </p>
        {candidate.hook && <p className="mt-1 line-clamp-1 text-xs font-medium text-primary">“{candidate.hook}”</p>}
        {candidate.transcriptExcerpt && (
          <p className="mt-1 line-clamp-2 text-[11px] italic text-muted-foreground">“{candidate.transcriptExcerpt}”</p>
        )}
        {candidate.reason && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{candidate.reason}</p>}

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggle(candidate.id)}
            disabled={disabled}
            aria-pressed={selected}
            aria-label={`${selected ? 'Batal pilih' : 'Pilih'} klip: ${candidate.title || candidate.id}`}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition disabled:opacity-50 ${selected ? 'bg-orange-500 text-white' : 'border border-orange-500/60 text-orange-400 hover:bg-orange-500/10'}`}
          >
            {selected ? '✓ Dipilih' : '+ Pilih'}
          </button>
          <button
            type="button"
            onClick={() => onPreview(candidate.id)}
            aria-pressed={isPreview}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition ${isPreview ? 'border-primary bg-primary/15 text-primary' : 'border-border text-foreground hover:border-primary/60'}`}
          >
            <Play className="h-3.5 w-3.5" /> Preview
          </button>
          {sourceUrl && (
            <a
              href={candidatePreviewUrl(sourceUrl, candidate.startSeconds)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Momen asli
            </a>
          )}
        </div>

        {/* Trim sederhana: ubah rentang detik kandidat sebelum render.
            startSeconds/endSeconds tidak ada di skema resmi API v1, jadi
            ditandai eksperimental: penyedia bisa mengabaikannya. */}
        {candidate.startSeconds !== undefined && candidate.endSeconds !== undefined && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>Trim <span className="font-semibold text-warning">(eksperimental)</span>:</span>
            <Input
              type="number"
              min={Math.floor(candidate.startSeconds)}
              max={Math.floor(candidate.endSeconds) - 1}
              value={trimStart}
              onChange={(e) => setTrimStart(e.target.value)}
              disabled={disabled}
              aria-label={`Trim awal untuk ${candidate.title || candidate.id}`}
              className="h-8 w-[72px] tabular-nums"
            />
            <span>–</span>
            <Input
              type="number"
              min={Math.floor(candidate.startSeconds) + 1}
              max={Math.floor(candidate.endSeconds)}
              value={trimEnd}
              onChange={(e) => setTrimEnd(e.target.value)}
              disabled={disabled}
              aria-label={`Trim akhir untuk ${candidate.title || candidate.id}`}
              className="h-8 w-[72px] tabular-nums"
            />
            <span>dtk</span>
          </div>
        )}

        <Button
          size="sm"
          variant={renderState?.status === 'done' ? 'outline' : 'default'}
          disabled={disabled || rendering}
          loading={rendering}
          onClick={() => onRender(candidate, trim())}
          className="mt-2.5 min-h-[40px] w-full"
        >
          {rendering ? 'Merender…' : renderState?.status === 'done' ? 'Render Ulang · Hasil Asli' : 'Render · Lihat Hasil Asli'}
        </Button>
      </div>
    </div>
  )
}

function RenderResultCard({ render, token, onRecreate }: { render: ClipperRender; token: string | null; onRecreate: (candidateId: string) => void }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [thumbLoading, setThumbLoading] = useState(false)
  const [thumbError, setThumbError] = useState<string | null>(null)
  const buatCover = async () => {
    if (!token) return
    setThumbLoading(true)
    setThumbError(null)
    try {
      const aspect = render.width && render.height
        ? render.width > render.height ? '16:9' : render.width < render.height ? '9:16' : '1:1'
        : '9:16'
      const url = await fetchClipperThumbnail(token, render.id, {
        aspect,
        text: render.title?.slice(0, 60) || undefined,
      })
      setThumbUrl(url)
    } catch (err) {
      setThumbError(clipperErrorMessage(err))
    } finally {
      setThumbLoading(false)
    }
  }
  if (render.status === 'failed') {
    return (
      <div role="status" aria-live="polite" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
        <div className="flex items-start gap-2 text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Render gagal — saldo otomatis dikembalikan.</p>
            {render.error && <p className="mt-0.5 text-[11px] opacity-80">{render.error}</p>}
            {render.refunded && <p className="mt-0.5 text-[11px] opacity-80 tabular-nums">Refund: {formatRp(render.charged ?? 0)}</p>}
          </div>
          <button
            onClick={() => render.candidateId && onRecreate(render.candidateId)}
            className="ml-auto shrink-0 rounded-lg border border-current/30 px-2.5 py-1 text-xs font-medium hover:bg-current/10"
          >
            Coba Lagi
          </button>
        </div>
      </div>
    )
  }

  if (render.status === 'done') {
    const download = clipperDownloadUrl(render)
    return (
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          <span className="truncate">{render.title || 'Klip selesai'}</span>
          {typeof render.charged === 'number' && (
            <Badge variant={render.charged > 0 ? 'secondary' : 'success'} className="ml-auto tabular-nums">
              {render.charged > 0 ? `Dipotong ${formatRp(render.charged)}` : 'Gratis (Unlimited)'}
            </Badge>
          )}
        </div>
        {render.videoUrl && (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- video hasil render; caption dibakar ke video.
          <video controls playsInline preload="metadata" src={render.videoUrl} className="max-h-[380px] w-full rounded-xl bg-black" />
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {download && (
            <a href={download} target="_blank" rel="noopener noreferrer">
              <Button size="sm" className="min-h-[40px]">
                <Download className="h-4 w-4" /> Download Video
              </Button>
            </a>
          )}
          {render.videoUrl && (
            <a
              href={render.videoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Buka di tab baru
            </a>
          )}
          {render.expiresAt && (
            <span className="text-[11px] text-muted-foreground">Link berlaku s/d {formatClipperWib(render.expiresAt, true)} WIB</span>
          )}
          {token && (
            <Button size="sm" variant="outline" onClick={buatCover} disabled={thumbLoading} className="min-h-[40px]">
              {thumbLoading ? 'Membuat cover…' : '🖼️ Buat Cover AI'}
            </Button>
          )}
        </div>
        {thumbError && <p className="mt-2 text-[11px] text-destructive">{thumbError}</p>}
        {thumbUrl && (
          <div className="mt-3">
            <img src={thumbUrl} alt={`Cover AI ${render.title || 'klip'}`} className="max-h-[320px] w-full rounded-xl border border-border object-contain bg-black" />
            <a href={thumbUrl} download={`cover-${render.id}.jpg`} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              <Download className="h-3.5 w-3.5" /> Unduh Cover (JPG)
            </a>
          </div>
        )}
      </div>
    )
  }

  return (
    <div role="status" aria-live="polite" className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        {render.status === 'running' ? 'Merender klip…' : 'Mengantre…'}
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{render.progress ?? 0}%</span>
      </div>
      <ProgressBar value={render.progress ?? 0} label={render.title || 'Klip'} />
    </div>
  )
}

export default function ClipperToolPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const token = useAuthStore((s) => s.token)
  const { wallet, loading: walletLoading, reload: reloadWallet } = useClipperWallet()

  const [url, setUrl] = useState('')
  const [targetClips, setTargetClips] = useState(5)
  const [minSeconds, setMinSeconds] = useState('')
  const [maxSeconds, setMaxSeconds] = useState('')
  const [contentType, setContentType] = useState('')
  const [catSelected, setCatSelected] = useState<string[]>([])
  const [catCustom, setCatCustom] = useState('')
  const [topic, setTopic] = useState('')
  const [framing, setFraming] = useState('')
  const [aspect, setAspect] = useState('9:16')
  const [captionStyle, setCaptionStyle] = useState('')
  const [captionEffect, setCaptionEffect] = useState('')
  const [captionsOn, setCaptionsOn] = useState(true)
  const [hookOn, setHookOn] = useState(false)
  const [hookStyle, setHookStyle] = useState('auto')
  const [hookSeconds, setHookSeconds] = useState(3)
  const [effectsMode, setEffectsMode] = useState('off')
  const [effectsIntensity, setEffectsIntensity] = useState('medium')
  const [effectsAnimation, setEffectsAnimation] = useState('auto')
  const [bgMode, setBgMode] = useState('original')
  const [bgColor, setBgColor] = useState('#000000')
  const [bgPrompt, setBgPrompt] = useState('')
  const [captionAlignment, setCaptionAlignment] = useState('')
  const [previewCandidateId, setPreviewCandidateId] = useState('')
  // Kustomisasi editor (panel Font/Warna/Outline/Tipografi dashboard)
  const [fontName, setFontName] = useState('')
  const [fontQuery, setFontQuery] = useState('')
  const [fontCat, setFontCat] = useState('Semua')
  const [fontExpanded, setFontExpanded] = useState(false)
  const [fontColor, setFontColor] = useState('#FFFFFF')
  const [highlightColor, setHighlightColor] = useState('#FACC15')
  const [borderColor, setBorderColor] = useState('#000000')
  const [borderWidth, setBorderWidth] = useState(3)
  const [shadowOn, setShadowOn] = useState(true)
  const [shadowDepth, setShadowDepth] = useState(2)
  const [uppercaseOn, setUppercaseOn] = useState(true)
  const [letterSpacing, setLetterSpacing] = useState(0)
  const [wordSpacing, setWordSpacing] = useState(1)
  const [lineHeight, setLineHeight] = useState(1)
  const [fontWeight, setFontWeight] = useState('')
  const [fontSize, setFontSize] = useState(0)
  const [maxChars, setMaxChars] = useState(0)
  const [baseOpacity, setBaseOpacity] = useState(1)
  const [animPaused, setAnimPaused] = useState(false)
  // Gerakan kecil (pop/getar/gelombang) cepat sekali; mode lambat mempermudah
  // membandingkan animasi sebelum render.
  const [previewSlow, setPreviewSlow] = useState(false)
  const [fontSample, setFontSample] = useState('ARKX 123')
  const [sortByScore, setSortByScore] = useState(true)
  const [planSourceUrl, setPlanSourceUrl] = useState('')

  const [historyPlans, setHistoryPlans] = useState<ClipperPlan[]>([])
  const [historyRenders, setHistoryRenders] = useState<ClipperRender[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [showMoreCount, setShowMoreCount] = useState(0)

  const [analyzing, setAnalyzing] = useState(false)
  const [plan, setPlan] = useState<ClipperPlan | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [renders, setRenders] = useState<Record<string, ClipperRender>>({})
  const [candidateRender, setCandidateRender] = useState<Record<string, string>>({})
  const [batchedCandidates, setBatchedCandidates] = useState<string[]>([])
  const [renderNotice, setRenderNotice] = useState<string | null>(null)

  // TIDAK abort saat unmount/pindah menu: proses harus jalan sampai selesai.
  // Satu-satunya stop paksa adalah Settings → End Task (registry signal).

  const loadHistory = useCallback(async () => {
    if (!token) return
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const [plans, renders] = await Promise.all([
        listClipperPlans(token, 10),
        listClipperRenders(token, undefined, 10),
      ])
      setHistoryPlans(plans)
      setHistoryRenders(renders)
    } catch (err) {
      setHistoryError(clipperErrorMessage(err))
    } finally {
      setHistoryLoading(false)
    }
  }, [token])

  useEffect(() => { void loadHistory() }, [loadHistory])

  /** Opsi render global mengikuti enum API Cuplik (layout/aspect/caption/
   *  hook/effects/background/contentType). Field kosong tidak dikirim. */
  /** Kustomisasi yang dikirim sebagai bagian captionStyle (font/warna/
   *  outline/bayangan/tipografi). Field bawaan dashboard tidak dikirim. */
  const captionCustom = useCallback((): CaptionCustomStyle => ({
    ...(fontName ? { fontName } : {}),
    ...(fontColor !== '#FFFFFF' ? { fontColor } : {}),
    ...(highlightColor !== '#FACC15' ? { highlightColor } : {}),
    ...(borderColor !== '#000000' ? { borderColor } : {}),
    ...(borderWidth !== 3 ? { borderWidth } : {}),
    ...(!shadowOn ? { shadow: 0 } : shadowDepth !== 2 ? { shadow: shadowDepth } : {}),
    ...(!uppercaseOn ? { uppercase: false } : {}),
    ...(letterSpacing !== 0 ? { letterSpacing } : {}),
    ...(wordSpacing !== 1 ? { wordSpacing } : {}),
    ...(lineHeight !== 1 ? { lineHeight } : {}),
    ...(fontWeight ? { fontWeight } : {}),
    ...(fontSize > 0 ? { fontSize } : {}),
    ...(maxChars > 0 ? { maxChars } : {}),
    ...(baseOpacity < 1 ? { baseOpacity } : {}),
  }), [fontName, fontColor, highlightColor, borderColor, borderWidth, shadowOn, shadowDepth, uppercaseOn, letterSpacing, wordSpacing, lineHeight, fontWeight, fontSize, maxChars, baseOpacity])

  const baseRenderOptions = useCallback((): ClipperRenderOptions => {
    const custom = captionCustom()
    const hasObjectStyle = !!(captionEffect || captionAlignment || Object.keys(custom).length > 0)
    return {
    layout: framing || undefined,
    aspect,
    captions: captionsOn,
    captionStyle: hasObjectStyle
      ? {
          preset: captionStyle || 'default',
          ...(captionEffect ? { effect: captionEffect } : {}),
          ...(captionAlignment ? { alignment: captionAlignment } : {}),
          ...custom,
        }
      : captionStyle || undefined,
    hook: hookOn ? { enabled: true, style: hookStyle, seconds: hookSeconds } : undefined,
    effects: effectsMode !== 'off'
      ? { mode: effectsMode, intensity: effectsIntensity, animation: effectsAnimation }
      : undefined,
    background: bgMode !== 'original'
      ? {
          mode: bgMode,
          ...(bgMode === 'color' ? { color: bgColor } : {}),
          ...(bgMode === 'ai' ? { aiPrompt: bgPrompt.trim() || null } : {}),
        }
      : undefined,
    contentType: contentType || undefined,
    }
  }, [framing, aspect, captionsOn, captionStyle, captionEffect, captionAlignment, captionCustom, hookOn, hookStyle, hookSeconds, effectsMode, effectsIntensity, effectsAnimation, bgMode, bgColor, bgPrompt, contentType])

  const restorePlan = useCallback(async (id: string) => {
    if (!token) return
    setAnalyzing(true)
    setError(null)
    try {
      const p = await getClipperPlan(token, id)
      setPlan(p)
      setPlanSourceUrl('')
      setSelected(new Set())
      setRenders({})
      setCandidateRender({})
      setBatchedCandidates([])
      orderRef.current = []
    } catch (err) {
      setError(clipperErrorMessage(err))
    }
    setAnalyzing(false)
  }, [token])

  const clipPrice = wallet?.clip_price ?? 700
  const unlimited = wallet?.unlimited
  // Admin memakai saldo server (Rp200/klip) — paket Unlimited member tidak berlaku.
  const unlimitedFree = !isAdmin && !!unlimited?.active && (unlimited.remaining_today ?? 0) > 0
  const unlimitedExhausted = !!unlimited?.active && (unlimited.remaining_today ?? 0) <= 0
  const balance = wallet?.balance ?? 0
  const serverBilled = isAdmin || !!wallet?.server_billed

  // Kunci server benar-benar belum diatur admin (bukan sekadar saldo member 0).
  const serverKeyBlocked = !!wallet && !wallet.server_key.available && /belum diatur admin/i.test(wallet.server_key.reason || '')

  const selectedIds = useMemo(() => Array.from(selected), [selected])
  const selectedCount = selectedIds.length
  const renderAmount = useCallback(
    (count: number) => (unlimitedFree ? 0 : clipPrice * count),
    [unlimitedFree, clipPrice],
  )
  const totalCost = renderAmount(selectedCount)
  const saldoKurang = !serverBilled && !unlimitedFree && selectedCount > 0 && balance < totalCost
  const canRender = !serverKeyBlocked && selectedCount > 0 && !saldoKurang && !analyzing

  const candidates = plan?.candidates ?? []
  const planReady = plan?.status === 'done' && candidates.length > 0
  const orderRef = useRef<string[]>([])
  const pushRender = useCallback((render: ClipperRender) => {
    setRenders((prev) => ({ ...prev, [render.id]: render }))
    if (!orderRef.current.includes(render.id)) orderRef.current = [render.id, ...orderRef.current]
  }, [])

  const trackRender = useCallback(
    async (initial: ClipperRender, signal?: AbortSignal) => {
      pushRender(initial)
      if (initial.candidateId) setCandidateRender((prev) => ({ ...prev, [initial.candidateId!]: initial.id }))
      try {
        const final = await pollClipperRender(token!, initial.id, {
          signal,
          onUpdate: (r) => pushRender(r),
        })
        pushRender(final)
        if (final.status === 'failed') setRenderNotice('Render gagal — saldo otomatis dikembalikan.')
        reloadWallet()
        void loadHistory()
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setRenderNotice(clipperErrorMessage(err))
        pushRender({ ...initial, status: 'failed', error: clipperErrorMessage(err) })
      }
    },
    [token, pushRender, reloadWallet, loadHistory],
  )

  const runAnalysis = useCallback(async () => {
    if (!token) return
    const trimmed = url.trim()
    if (!trimmed) {
      setError('Tempel link video dulu (YouTube, TikTok, IG, FB, atau Threads).')
      return
    }
    const taskId = startGenerationTask({ page: 'clipper', model: 'Clipper analisis', provider: 'clipper' })
    setAnalyzing(true)
    setError(null)
    setPlan(null)
    setPlanSourceUrl(trimmed)
    setRenders({})
    setCandidateRender({})
    setBatchedCandidates([])
    setRenderNotice(null)
    orderRef.current = []
    setSelected(new Set())
    try {
      const created = await analyzeClipperVideo(token, {
        url: trimmed,
        targetClips: Number.isFinite(targetClips) ? targetClips : undefined,
        minSeconds: minSeconds ? Number(minSeconds) : undefined,
        maxSeconds: maxSeconds ? Number(maxSeconds) : undefined,
        contentType: contentType || undefined,
        // Kategori dipilih dari chip (atau ditambah manual) — upstream hanya
        // menerima array string (maks 10).
        categories: normalizeStringList(catSelected),
        topic: topic.trim() || undefined,
      })
      setPlan(created)
      const final = await pollClipperPlan(token, created.id, {
        signal: getGenerationSignal(taskId),
        onUpdate: (p) => setPlan(p),
      })
      setPlan(final)
      if (final.status === 'error') setError(clipperErrorMessage(new ClipperApiError(final.error || 'Analisis gagal', { status: 400, code: final.errorCode || undefined })))
      else void loadHistory()
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(clipperErrorMessage(err))
    } finally {
      removeActiveTask(taskId)
    }
    setAnalyzing(false)
  }, [token, url, targetClips, minSeconds, maxSeconds, contentType, catSelected, topic, loadHistory])

  /** Show more: analisis ulang gratis dengan pengaturan yang sama untuk
   *  meminta kandidat baru. */
  const showMoreCandidates = useCallback(() => {
    setShowMoreCount((n) => n + 1)
    void runAnalysis()
  }, [runAnalysis])

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleAll = () => {
    setSelected((prev) => (prev.size === candidates.length ? new Set() : new Set(candidates.map((c) => c.id))))
  }

  const renderOne = useCallback(
    async (candidate: ClipperCandidate, trim?: CandidateTrim) => {
      if (!token || !plan || serverKeyBlocked) return
      setRenderNotice(null)
      setError(null)
      const taskId = startGenerationTask({ page: 'clipper', model: 'Clipper render', provider: 'clipper' })
      try {
        const created = await renderClipperClip(token, plan.id, candidate.id, {
          ...baseRenderOptions(),
          ...(trim ?? {}),
        })
        await trackRender({ ...created, candidateId: candidate.id }, getGenerationSignal(taskId))
      } catch (err) {
        const message = clipperErrorMessage(err)
        setRenderNotice(message)
        if (err instanceof ClipperApiError && err.code === 'clipper_insufficient_balance') reloadWallet()
      } finally {
        removeActiveTask(taskId)
      }
    },
    [token, plan, serverKeyBlocked, trackRender, reloadWallet, baseRenderOptions],
  )

  const renderSelected = useCallback(async () => {
    if (!token || !plan || selectedIds.length === 0) return
    setRenderNotice(null)
    setError(null)
    const taskId = startGenerationTask({ page: 'clipper', model: 'Clipper render batch', provider: 'clipper' })
    const ids = selectedIds
    setBatchedCandidates(ids)
    try {
      const result = await renderClipperBatch(token, plan.id, ids, baseRenderOptions())
      const done = result.data ?? []
      if (done.length === 0) {
        const first = result.errors?.[0]?.error
        setRenderNotice(first?.message || first?.code ? clipperErrorMessage(new ClipperApiError(first?.message || '', { status: 400, code: first?.code })) : 'Tidak ada klip yang berhasil dimulai.')
        reloadWallet()
        removeActiveTask(taskId)
        return
      }
      for (const r of done) pushRender(r)
      for (const r of done) {
        if (r.candidateId) setCandidateRender((prev) => ({ ...prev, [r.candidateId!]: r.id }))
      }
      if ((result.errors?.length ?? 0) > 0) {
        setRenderNotice(`${result.errors!.length} klip gagal dimulai — saldo otomatis dikembalikan.`)
      }
      setSelected(new Set())
      await Promise.all(done.map((r) => trackRender(r, getGenerationSignal(taskId))))
    } catch (err) {
      setRenderNotice(clipperErrorMessage(err))
      if (err instanceof ClipperApiError && err.code === 'clipper_insufficient_balance') reloadWallet()
    } finally {
      removeActiveTask(taskId)
    }
  }, [token, plan, selectedIds, pushRender, trackRender, reloadWallet, baseRenderOptions])

  const renderList = orderRef.current.map((id) => renders[id]).filter(Boolean)

  const previewCandidate = candidates.find((c) => c.id === previewCandidateId) || candidates[0]
  const previewText = previewCandidate?.transcriptExcerpt?.trim() || previewCandidate?.title || SAMPLE_CAPTION
  const focusPreview = (id: string) => {
    setPreviewCandidateId(id)
    document.getElementById('clipper-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const presetLabel = CAPTION_PRESETS.find((o) => o.value === captionStyle)?.label || 'Otomatis'
  const effectLabel = CAPTION_EFFECTS.find((o) => o.value === captionEffect)?.label || 'Ikuti preset'
  const displayedCandidates = sortByScore
    ? [...candidates].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    : candidates
  const layoutLabel = framing ? ({ face: 'Fokus wajah', split: 'Split 2 orang', screencast: 'Screencast', auto: 'Otomatis' } as Record<string, string>)[framing] || framing : 'Otomatis'
  const summaryText = `Caption ${presetLabel}${fontName ? ` · ${fontName}` : ''}${captionEffect ? ` · ${effectLabel}` : ''} · ${aspect} · ${layoutLabel}${effectsMode !== 'off' ? ` · Efek ${effectsMode}` : ''} · Hook ${hookOn ? `${hookStyle} ${hookSeconds} dtk` : 'Mati'}`
  const currentStep = renderList.length > 0 ? 5 : planReady ? 3 : analyzing ? 2 : url.trim() ? 2 : 1
  const captionCustomValue: CaptionCustomStyle = {
    fontName: fontName || undefined,
    fontColor,
    highlightColor,
    borderColor,
    borderWidth,
    shadow: shadowOn ? shadowDepth : 0,
    uppercase: uppercaseOn,
    letterSpacing,
    wordSpacing,
    lineHeight,
    fontWeight: fontWeight || undefined,
    fontSize: fontSize > 0 ? fontSize : undefined,
    maxChars: maxChars > 0 ? maxChars : undefined,
    baseOpacity,
  }
  const scrollToPreview = () => document.getElementById('clipper-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <PageContent>
      <PageHeader
        eyebrow="ARKX Studio"
        title="Clipping"
        highlight="Tool"
        desc="Analisis link YouTube, TikTok, IG, FB, atau Threads jadi klip siap upload."
      />

      {/* Bar status wallet & unlimited */}
      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10">
            <Wallet className="h-5 w-5 text-primary" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{serverBilled ? 'Saldo server Cuplik' : 'Saldo Clipper'}</div>
            <div className="text-xl font-bold tabular-nums">{walletLoading ? '—' : serverBilled ? 'Server-Managed' : formatRp(balance)}</div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              {serverBilled ? `${formatRp(clipPrice)}/klip dari saldo server` : unlimitedFree ? 'Gratis (Unlimited)' : `${formatRp(clipPrice)}/klip`}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          {serverBilled ? (
            <Badge variant="secondary" className="tabular-nums">Server · {formatRp(clipPrice)}/klip</Badge>
          ) : unlimited?.active ? (
            <>
              <Badge variant="success" className="tabular-nums">
                <InfinityIcon className="mr-1 h-3 w-3" /> Unlimited Aktif · Sisa {unlimited.remaining_today}/{unlimited.daily_quota} klip hari ini
              </Badge>
              <span className="text-[11px] text-muted-foreground">Berlaku s/d {formatClipperWib(unlimited.expires_at)} WIB</span>
            </>
          ) : (
            <Badge variant="secondary" className="tabular-nums">Reguler · {formatRp(clipPrice)}/klip</Badge>
          )}
          {!serverBilled && (
            <Link to="/topup/clipper">
              <Button variant="outline" size="sm" className="min-h-[40px]">Top Up / Unlimited →</Button>
            </Link>
          )}
        </div>
      </div>

      {/* Stepper 01–05 seperti dashboard Cuplik */}
      <div className="mb-5 flex items-start gap-2" aria-label={`Langkah ${currentStep} dari 5`}>
        {['Tempel link', 'Pilih jenis momen', 'Pilih momen', 'Atur tampilan', 'Export & hasil'].map((label, i) => {
          const n = i + 1
          const done = n < currentStep
          const current = n === currentStep
          return (
            <div key={label} className="flex min-w-0 flex-1 items-center gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-black ${done ? 'border-orange-500 bg-orange-500 text-white' : current ? 'border-orange-400 bg-orange-500/15 text-orange-400 ring-2 ring-orange-500/40' : 'border-border text-muted-foreground'}`}>
                  {done ? '✓' : n}
                </span>
                <span className={`hidden truncate text-xs font-semibold sm:block ${current ? 'text-foreground' : 'text-muted-foreground'}`}>{label}</span>
              </div>
              {n < 5 && <div className={`h-0.5 min-w-3 flex-1 rounded ${done ? 'bg-orange-500' : 'bg-border'}`} aria-hidden="true" />}
            </div>
          )
        })}
      </div>

      {serverKeyBlocked && (
        <div className="mb-5">
          <Banner tone="warning">Layanan Clipper sedang belum siap (kunci server belum diatur admin). Analisis & render dinonaktifkan.</Banner>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Panel kiri: input & opsi */}
        <div className="space-y-4 lg:col-span-5 xl:col-span-4">
          <Section title="01 · Tempel Link" icon={<Link2 className="h-4 w-4" />}>
            <Label htmlFor="clipper-url">Link Video</Label>
            <Input
              id="clipper-url"
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !analyzing) runAnalysis() }}
              placeholder="https://youtube.com/watch?v=... atau TikTok/IG/FB/Threads"
              className="mt-1.5 min-h-[44px]"
              disabled={analyzing}
              leftIcon={<Link2 className="h-4 w-4" />}
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">Analisis link gratis. Mendukung YouTube, TikTok, Instagram, Facebook, Threads.</p>
          </Section>

          <Section title="02 · Pilih Jenis Momen" icon={<Sparkles className="h-4 w-4" />}>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="clipper-target">Jumlah Klip</Label>
                <Input
                  id="clipper-target"
                  type="number"
                  min={1}
                  max={15}
                  value={targetClips}
                  onChange={(e) => setTargetClips(Number(e.target.value))}
                  className="mt-1.5 tabular-nums"
                  disabled={analyzing}
                />
              </div>
              <div className="col-span-2">
                <Label>Tipe Konten (karakter video)</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Tipe konten">
                  {CONTENT_TYPE_CHIPS.map((c) => (
                    <button
                      key={c.value || 'auto'}
                      type="button"
                      aria-pressed={contentType === c.value}
                      disabled={analyzing}
                      onClick={() => setContentType(c.value)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${contentType === c.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-foreground hover:border-primary/60'}`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">Memberi tahu AI karakternya apa — podcast, gaming, vlog, atau biarkan otomatis.</p>
              </div>
              <div>
                <Label htmlFor="clipper-min">Min (detik)</Label>
                <Input
                  id="clipper-min"
                  type="number"
                  min={1}
                  value={minSeconds}
                  onChange={(e) => setMinSeconds(e.target.value)}
                  placeholder="20"
                  className="mt-1.5 tabular-nums"
                  disabled={analyzing}
                />
              </div>
              <div>
                <Label htmlFor="clipper-max">Max (detik)</Label>
                <Input
                  id="clipper-max"
                  type="number"
                  min={1}
                  value={maxSeconds}
                  onChange={(e) => setMaxSeconds(e.target.value)}
                  placeholder="60"
                  className="mt-1.5 tabular-nums"
                  disabled={analyzing}
                />
              </div>
              <div className="col-span-2">
                <Label htmlFor="clipper-categories" hint="Opsional — boleh lebih dari satu">Kategori momen yang dicari</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Kategori klip">
                  {CATEGORY_PRESETS.map((c) => {
                    const on = catSelected.includes(c)
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        disabled={analyzing}
                        onClick={() => setCatSelected((prev) => on ? prev.filter((x) => x !== c) : [...prev, c].slice(0, 10))}
                        className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-foreground hover:border-primary/60'}`}
                      >
                        {on ? '✓ ' : ''}{c}
                      </button>
                    )
                  })}
                </div>
                <Input
                  id="clipper-categories"
                  value={catCustom}
                  onChange={(e) => setCatCustom(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ',') && catCustom.trim()) {
                      e.preventDefault()
                      const v = catCustom.trim().replace(/,$/, '')
                      if (v && !catSelected.includes(v)) setCatSelected((prev) => [...prev, v].slice(0, 10))
                      setCatCustom('')
                    }
                  }}
                  placeholder="Tambah kategori sendiri… lalu Enter"
                  className="mt-2"
                  disabled={analyzing}
                />
                {catSelected.some((c) => !CATEGORY_PRESETS.includes(c)) && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {catSelected.filter((c) => !CATEGORY_PRESETS.includes(c)).map((c) => (
                      <button
                        key={c}
                        type="button"
                        disabled={analyzing}
                        onClick={() => setCatSelected((prev) => prev.filter((x) => x !== c))}
                        className="min-h-[32px] rounded-full border border-primary bg-primary/15 px-2.5 text-[11px] font-semibold text-primary"
                        aria-label={`Hapus kategori ${c}`}
                      >
                        {c} ✕
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="col-span-2">
                <Label htmlFor="clipper-topic" hint="Opsional — arahkan AI ke momen yang kamu mau">
                  Instruksi / Topik untuk AI
                </Label>
                <Textarea
                  id="clipper-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="mis. Fokus ke momen paling lucu, lewati bagian sponsor."
                  className="mt-1.5"
                  disabled={analyzing}
                />
              </div>
            </div>

            <Button onClick={runAnalysis} disabled={analyzing || serverKeyBlocked} loading={analyzing} className="mt-4 min-h-[44px] w-full">
              {analyzing ? 'Menganalisis video…' : '✨ Analisis Video (Gratis)'}
            </Button>
          </Section>

          <Section title="04 · Atur Tampilan — Caption, Layout & Efek" icon={<Video className="h-4 w-4" />}>
            <p className="mb-3 text-[11px] text-muted-foreground">
              Pilih gayanya seperti di dashboard Cuplik — pratinjau di panel kanan langsung berubah mengikuti pilihanmu. Baru setelah cocok, klik Render.
            </p>

            {/* ── Subtitle: preset, font, warna, outline, tipografi, animasi ── */}
            <div className="rounded-xl border border-border bg-surface/50 p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-bold">Subtitle</p>
                <Checkbox
                  id="clipper-captions"
                  label="Tampilkan Subtitle (Caption)"
                  checked={captionsOn}
                  onChange={() => setCaptionsOn((v) => !v)}
                  disabled={analyzing}
                />
              </div>
              <div className={captionsOn ? '' : 'opacity-40 pointer-events-none'}>
                <Label className="mt-3 block">Posisi Subtitle</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Posisi subtitle">
                  {[{ value: '', label: 'Auto' }, { value: 'top', label: 'Atas' }, { value: 'middle', label: 'Tengah' }, { value: 'bottom', label: 'Bawah' }].map((o) => (
                    <button
                      key={o.value || 'auto'}
                      type="button"
                      aria-pressed={captionAlignment === o.value}
                      disabled={analyzing}
                      onClick={() => setCaptionAlignment(o.value)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${captionAlignment === o.value ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>

                <p className="mt-4 text-xs font-black uppercase tracking-wider text-muted-foreground">Preset</p>
                <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Preset subtitle">
                  {CAPTION_PRESETS.map((o) => {
                    const on = captionStyle === o.value
                    return (
                      <button
                        key={o.value || 'auto'}
                        type="button"
                        aria-pressed={on}
                        aria-label={`Preset subtitle ${o.label}`}
                        disabled={analyzing}
                        onClick={() => setCaptionStyle(o.value)}
                        className={`relative rounded-xl border p-1.5 text-left transition disabled:opacity-50 ${on ? 'border-orange-500 ring-2 ring-orange-500/50 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/60'}`}
                      >
                        {on && <span className="absolute right-1 top-1 z-10 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                        <span className="grid h-24 place-items-center overflow-hidden rounded-lg bg-gradient-to-b from-[#101926] to-black px-1.5">
                          <CaptionSample preset={o.value} effect="" text="MULAI DARI KEBIASAAN" size="md" loopKey={`preset-${o.value}`} />
                        </span>
                        <span className="mt-1 block text-[11px] font-bold leading-tight">{o.label}</span>
                        {o.desc && <span className="block truncate text-[10px] text-muted-foreground">{o.desc}</span>}
                      </button>
                    )
                  })}
                </div>

                {/* ── Font ── */}
                <p className="mt-5 text-xs font-black uppercase tracking-wider text-muted-foreground">Font</p>
                <Input
                  value={fontQuery}
                  onChange={(e) => setFontQuery(e.target.value)}
                  placeholder="🔍 Cari font…"
                  className="mt-1.5"
                  disabled={analyzing}
                  aria-label="Cari font"
                />
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Kategori font">
                  {['Semua', 'Tebal', 'Bersih', 'Lucu', 'Tulisan Tangan'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={fontCat === c}
                      disabled={analyzing}
                      onClick={() => setFontCat(c)}
                      className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${fontCat === c ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <Input
                  value={fontSample}
                  onChange={(e) => setFontSample(e.target.value.slice(0, 24))}
                  placeholder="Contoh teks font…"
                  className="mt-2"
                  disabled={analyzing}
                  aria-label="Contoh teks untuk galeri font"
                />
                <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Pilihan font">
                  {CAPTION_FONTS
                    .filter((f) => (fontCat === 'Semua' || (f.cats as string[]).includes(fontCat)) && `${f.label} ${f.value}`.toLowerCase().includes(fontQuery.trim().toLowerCase()))
                    .slice(0, fontExpanded || fontQuery.trim() ? undefined : 8)
                    .map((f) => {
                      const on = fontName === f.value
                      return (
                        <button
                          key={f.value}
                          type="button"
                          aria-pressed={on}
                          aria-label={`Font ${f.label}`}
                          disabled={analyzing}
                          onClick={() => setFontName(on ? '' : f.value)}
                          className={`relative rounded-xl border p-2.5 text-left transition disabled:opacity-50 ${on ? 'border-orange-500 ring-2 ring-orange-500/50 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/60'}`}
                        >
                          {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                          <span className="block truncate text-lg leading-tight text-white" style={{ fontFamily: FONT_STACKS[f.value], fontWeight: f.cats.includes('Tebal') ? 800 : 600 }}>{fontSample || 'ARKX 123'}</span>
                          <span className={`mt-0.5 block text-[11px] ${on ? 'font-semibold text-orange-300' : 'text-muted-foreground'}`}>{f.label} · {f.cats[0]}</span>
                        </button>
                      )
                    })}
                </div>
                {CAPTION_FONTS.filter((f) => (fontCat === 'Semua' || (f.cats as string[]).includes(fontCat))).length > 8 && !fontQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setFontExpanded((v) => !v)}
                    className="mt-2 text-xs font-bold text-orange-400 hover:underline"
                  >
                    {fontExpanded ? 'Sembunyikan font' : `Tampilkan semua ${CAPTION_FONTS.length} font`}
                  </button>
                )}
                {fontName && SINGLE_WEIGHT_FONTS.has(fontName) && (
                  <p className="mt-1 text-[11px] text-muted-foreground">Font {fontName} cuma punya satu ketebalan.</p>
                )}

                {/* ── Warna ── */}
                <p className="mt-5 text-xs font-black uppercase tracking-wider text-muted-foreground">Warna</p>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs font-bold">Warna teks</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {TEXT_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Warna teks ${c}`}
                          aria-pressed={fontColor === c}
                          disabled={analyzing}
                          onClick={() => setFontColor(c)}
                          className={`h-8 w-8 rounded-full border transition disabled:opacity-50 ${fontColor === c ? 'border-orange-400 ring-2 ring-orange-500/60' : 'border-white/25'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <Input type="color" value={fontColor} onChange={(e) => setFontColor(e.target.value.toUpperCase())} className="h-8 w-10 shrink-0 cursor-pointer px-0.5" disabled={analyzing} aria-label="Warna teks kustom" />
                    </div>
                    <p className="mt-1 font-mono text-[11px] uppercase tabular-nums text-muted-foreground">{fontColor}</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold">Warna highlight (kata aktif)</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {TEXT_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Warna highlight ${c}`}
                          aria-pressed={highlightColor === c}
                          disabled={analyzing}
                          onClick={() => setHighlightColor(c)}
                          className={`h-8 w-8 rounded-full border transition disabled:opacity-50 ${highlightColor === c ? 'border-orange-400 ring-2 ring-orange-500/60' : 'border-white/25'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <Input type="color" value={highlightColor} onChange={(e) => setHighlightColor(e.target.value.toUpperCase())} className="h-8 w-10 shrink-0 cursor-pointer px-0.5" disabled={analyzing} aria-label="Warna highlight kustom" />
                    </div>
                    <p className="mt-1 font-mono text-[11px] uppercase tabular-nums text-muted-foreground">{highlightColor}</p>
                  </div>
                </div>

                {/* ── Outline & Efek ── */}
                <p className="mt-5 text-xs font-black uppercase tracking-wider text-muted-foreground">Outline &amp; Efek</p>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="clipper-border-width">Tebal outline</Label>
                      <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-bold tabular-nums">{borderWidth}</span>
                    </div>
                    <input id="clipper-border-width" type="range" min={0} max={10} step={1} value={borderWidth} onChange={(e) => setBorderWidth(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Tebal outline" />
                  </div>
                  <div>
                    <p className="text-xs font-bold">Warna outline</p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="rounded-full border border-white/25 px-2 py-1 font-mono text-[10px] uppercase tabular-nums">{borderColor}</span>
                      {OUTLINE_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Warna outline ${c}`}
                          aria-pressed={borderColor === c}
                          disabled={analyzing}
                          onClick={() => setBorderColor(c)}
                          className={`h-8 w-8 rounded-full border transition disabled:opacity-50 ${borderColor === c ? 'border-orange-400 ring-2 ring-orange-500/60' : 'border-white/25'}`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold">Bayangan</p>
                      <p className="text-[11px] text-muted-foreground">Drop shadow di belakang teks</p>
                    </div>
                    <Checkbox id="clipper-shadow" label="Aktif" checked={shadowOn} onChange={() => setShadowOn((v) => !v)} disabled={analyzing} />
                  </div>
                  <div className={!shadowOn ? 'opacity-40 pointer-events-none' : ''}>
                    <div className="mt-2 flex items-center justify-between">
                      <Label htmlFor="clipper-shadow-depth">Kedalaman bayangan</Label>
                      <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-bold tabular-nums">{shadowDepth}</span>
                    </div>
                    <input id="clipper-shadow-depth" type="range" min={0} max={6} step={1} value={shadowDepth} onChange={(e) => setShadowDepth(Number(e.target.value))} disabled={analyzing || !shadowOn} className="mt-1 w-full accent-orange-500" aria-label="Kedalaman bayangan" />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
                    <div>
                      <p className="text-xs font-black uppercase tracking-wide">Huruf Besar</p>
                      <p className="text-[11px] text-muted-foreground">Ubah semua caption jadi kapital</p>
                    </div>
                    <Checkbox id="clipper-uppercase" label="Aktif" checked={uppercaseOn} onChange={() => setUppercaseOn((v) => !v)} disabled={analyzing} />
                  </div>
                </div>

                {/* ── Tipografi ── */}
                <p className="mt-5 text-xs font-black uppercase tracking-wider text-muted-foreground">Tipografi</p>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="clipper-letter-spacing">Jarak huruf</Label>
                      <span className="text-[11px] font-bold text-orange-300">{letterSpacing === 0 ? 'Normal' : `${letterSpacing > 0 ? '+' : ''}${letterSpacing}px`}</span>
                    </div>
                    <input id="clipper-letter-spacing" type="range" min={-4} max={20} step={1} value={letterSpacing} onChange={(e) => setLetterSpacing(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Jarak huruf" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="clipper-word-spacing">Jarak kata</Label>
                      <span className="text-[11px] font-bold tabular-nums text-orange-300">{wordSpacing.toFixed(1)}×</span>
                    </div>
                    <input id="clipper-word-spacing" type="range" min={0.4} max={2.5} step={0.1} value={wordSpacing} onChange={(e) => setWordSpacing(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Jarak kata" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="clipper-line-height">Tinggi baris</Label>
                      <span className="text-[11px] font-bold tabular-nums text-orange-300">{lineHeight.toFixed(2).replace(/0$/, '')}×</span>
                    </div>
                    <input id="clipper-line-height" type="range" min={0.7} max={1.6} step={0.05} value={lineHeight} onChange={(e) => setLineHeight(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Tinggi baris" />
                  </div>
                  <div>
                    <p className="text-xs font-bold">Ketebalan</p>
                    <div className="mt-1.5 flex gap-1" role="group" aria-label="Ketebalan font">
                      {[{ value: '', label: 'Regular' }, { value: 'bold', label: 'Bold' }, { value: 'black', label: 'Black' }].map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          aria-pressed={fontWeight === o.value}
                          disabled={analyzing}
                          onClick={() => setFontWeight(o.value)}
                          className={`min-h-[36px] flex-1 rounded-lg border px-2 text-xs font-semibold transition disabled:opacity-50 ${fontWeight === o.value ? 'border-orange-500 bg-orange-500/15 text-orange-300' : 'border-border bg-card hover:border-orange-500/60'}`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* ── Tipografi lanjutan: ukuran, batas baris, opasitas ── */}
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="clipper-font-size">Ukuran font</Label>
                      <span className="text-[11px] font-bold tabular-nums text-orange-300">{fontSize === 0 ? 'Ikuti preset' : `${fontSize}px`}</span>
                    </div>
                    <input id="clipper-font-size" type="range" min={40} max={160} step={2} value={fontSize || 84} onChange={(e) => setFontSize(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Ukuran font (px pada lebar 1080)" />
                    {fontSize > 0 && (
                      <button type="button" onClick={() => setFontSize(0)} className="mt-0.5 text-[11px] font-semibold text-muted-foreground hover:text-orange-300">↺ Ikuti preset</button>
                    )}
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="clipper-max-chars">Maks karakter / baris</Label>
                      <span className="text-[11px] font-bold tabular-nums text-orange-300">{maxChars === 0 ? 'Ikuti preset' : maxChars}</span>
                    </div>
                    <input id="clipper-max-chars" type="range" min={10} max={42} step={1} value={maxChars || 24} onChange={(e) => setMaxChars(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Maksimal karakter per baris" />
                    {maxChars > 0 && (
                      <button type="button" onClick={() => setMaxChars(0)} className="mt-0.5 text-[11px] font-semibold text-muted-foreground hover:text-orange-300">↺ Ikuti preset</button>
                    )}
                  </div>
                  <div className="col-span-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="clipper-base-opacity">Opasitas teks dasar</Label>
                      <span className="text-[11px] font-bold tabular-nums text-orange-300">{Math.round(baseOpacity * 100)}%</span>
                    </div>
                    <input id="clipper-base-opacity" type="range" min={0.3} max={1} step={0.05} value={baseOpacity} onChange={(e) => setBaseOpacity(Number(e.target.value))} disabled={analyzing} className="mt-1.5 w-full accent-orange-500" aria-label="Opasitas teks dasar caption" />
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Kata yang tidak sedang aktif meredup mengikuti nilai ini (kata aktif selalu penuh).</p>
                  </div>
                </div>

                {/* ── Animasi (dikelompokkan seperti dashboard) ── */}
                <div className="mt-5 flex items-baseline justify-between gap-2">
                  <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">Animasi</p>
                  <p className="text-[11px] italic text-muted-foreground">Preview pakai font &amp; warnamu</p>
                </div>
                {([
                  { title: 'Klasik', values: ['', 'karaoke', 'pop', 'highlight', 'glow', 'oneword', 'none'] },
                  { title: 'Animasi', values: ['reveal', 'rise', 'bounce', 'slide', 'typewriter', 'shake', 'zoom', 'wave'] },
                  { title: 'Kreatif', values: ['behind', 'kinetic', 'scatter', 'neon', 'colorpop', 'emoji'] },
                ] as const).map((group) => (
                  <div key={group.title} className="mt-3">
                    <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">{group.title}</p>
                    <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label={`Animasi subtitle ${group.title}`}>
                      {CAPTION_EFFECTS.filter((o) => (group.values as readonly string[]).includes(o.value)).map((o) => {
                        const on = captionEffect === o.value
                        return (
                          <button
                            key={o.value || 'follow'}
                            type="button"
                            aria-pressed={on}
                            aria-label={`Animasi subtitle ${o.label}`}
                            disabled={analyzing}
                            onClick={() => setCaptionEffect(o.value)}
                            className={`relative rounded-xl border p-1.5 text-left transition disabled:opacity-50 ${on ? 'border-orange-500 ring-2 ring-orange-500/50 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/60'}`}
                          >
                            {on && <span className="absolute right-1 top-1 z-10 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                            <span className="grid h-20 place-items-center overflow-hidden rounded-lg bg-gradient-to-b from-[#101926] to-black px-1.5">
                              <CaptionSample preset={captionStyle} effect={o.value} text="KECIL INI" size="md" loopKey={`fx-${o.value}-${captionStyle}-${fontName}`} custom={captionCustomValue} />
                            </span>
                            <span className="mt-1 block text-[11px] font-bold leading-tight">{o.label}</span>
                            {o.desc && <span className="block truncate text-[10px] text-muted-foreground">{o.desc}</span>}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* ── Hook Pembuka ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 text-sm font-bold">
                    Hook Pembuka
                    <Badge variant="warning">BARU</Badge>
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Putar teaser di awal klip — AI ambil 2–5 dtk paling seru (punchline / reaksi), putar duluan dengan efek, lalu klip mulai dari awal.
                  </p>
                </div>
                <Checkbox
                  id="clipper-hook"
                  label="Aktifkan"
                  checked={hookOn}
                  onChange={() => setHookOn((v) => !v)}
                  disabled={analyzing}
                />
              </div>
              <div className={!hookOn ? 'opacity-40 pointer-events-none' : ''}>
                <div className="mt-3 grid grid-cols-2 gap-2 min-[520px]:grid-cols-3" role="group" aria-label="Gaya hook">
                  {HOOK_STYLE_OPTIONS.map((o) => {
                    const on = hookStyle === o.value
                    const thumb = previewCandidate?.thumbnailUrl
                    return (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        aria-label={`Gaya hook ${o.label} — ${o.desc}`}
                        disabled={analyzing || !hookOn}
                        onClick={() => setHookStyle(o.value)}
                        className={`overflow-hidden rounded-xl border text-left transition disabled:opacity-50 ${on ? 'border-orange-500 ring-2 ring-orange-500/50' : 'border-border bg-card hover:border-orange-500/60'}`}
                      >
                        <span className="relative block h-20 overflow-hidden bg-gradient-to-b from-amber-950 via-zinc-900 to-black">
                          {thumb ? (
                            <img src={thumb} alt="" loading="lazy" className={`absolute inset-0 h-full w-full object-cover ${o.value === 'bw' ? 'grayscale contrast-125' : o.value === 'boom' ? 'scale-125' : o.value === 'zoom' ? 'scale-110' : ''}`} />
                          ) : (
                            <span className="absolute inset-0 grid place-items-center text-3xl" aria-hidden="true">🎙️</span>
                          )}
                          {o.value === 'auto' && <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-black text-amber-300">✨ AI</span>}
                          {o.value === 'boom' && <span className="absolute inset-0 bg-white/25" aria-hidden="true" />}
                          {o.value === 'stamp' && (
                            <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
                              <span className="-rotate-6 rounded border-2 border-red-500 bg-black/50 px-1.5 py-0.5 text-[9px] font-black tracking-wide text-red-400">TUNGGU SAMPAI AKHIR</span>
                            </span>
                          )}
                          {o.value === 'bw' && <span className="absolute inset-0 opacity-25" style={{ backgroundImage: 'repeating-linear-gradient(0deg, transparent 0 2px, rgba(255,255,255,.35) 2px 3px)' }} aria-hidden="true" />}
                          {o.value === 'zoom' && <span className="absolute inset-0 shadow-[inset_0_0_28px_rgba(0,0,0,.85)]" aria-hidden="true" />}
                          {o.value === 'glitch' && thumb && (
                            <>
                              <img src={thumb} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full translate-x-1 object-cover opacity-60 mix-blend-screen hue-rotate-90" />
                              <img src={thumb} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full -translate-x-1 object-cover opacity-60 mix-blend-screen hue-rotate-[-90deg]" />
                            </>
                          )}
                          {o.value === 'rewind' && (
                            <>
                              <span className="absolute left-1.5 top-1 text-sm font-black text-white [text-shadow:0_1px_4px_#000]" aria-hidden="true">◀◀</span>
                              <span className="absolute inset-0 opacity-20" style={{ backgroundImage: 'repeating-linear-gradient(0deg, transparent 0 3px, rgba(0,0,0,.8) 3px 4px)' }} aria-hidden="true" />
                            </>
                          )}
                          {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                        </span>
                        <span className="block p-2">
                          <span className="block text-xs font-bold leading-tight">{o.label}</span>
                          <span className={`block truncate text-[10px] ${on ? 'font-semibold text-orange-300' : 'text-muted-foreground'}`}>{o.desc}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <Label htmlFor="clipper-hook-seconds">Durasi hook</Label>
                  <span className="text-xs font-black tabular-nums text-orange-300">{hookSeconds} dtk</span>
                </div>
                <input
                  id="clipper-hook-seconds"
                  type="range"
                  min={2}
                  max={5}
                  step={1}
                  value={hookSeconds}
                  onChange={(e) => setHookSeconds(Number(e.target.value))}
                  disabled={analyzing || !hookOn}
                  className="mt-1 w-full accent-orange-500"
                  aria-label="Durasi hook dalam detik"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">Durasi klip bertambah ±{hookSeconds} dtk (teaser + transisi singkat). Otomatis aktif hanya untuk momen Lucu/Kontroversial.</p>
              </div>
            </div>

            {/* ── Efek AI ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <p className="text-sm font-bold">Efek AI</p>
              <p className="text-[11px] text-muted-foreground">Emoji atau gambar AI muncul mengikuti momen di klip.</p>
              <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="Mode efek AI">
                {[
                  { value: 'off', label: 'Mati', icon: '🚫' },
                  { value: 'emoji', label: 'Emoji', icon: '😂🔥' },
                  { value: 'ai_image', label: 'Gambar AI', icon: '✨' },
                  { value: 'mix', label: 'Campuran', icon: '🎲' },
                ].map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={effectsMode === o.value}
                    disabled={analyzing}
                    onClick={() => setEffectsMode(o.value)}
                    className={`rounded-xl border p-2 text-center transition disabled:opacity-50 ${effectsMode === o.value ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                  >
                    <span className="block text-base leading-none" aria-hidden="true">{o.icon}</span>
                    <span className="mt-1 block text-[11px] font-semibold">{o.label}</span>
                  </button>
                ))}
              </div>
              {effectsMode !== 'off' && (
                <>
                  <Label className="mt-3 block">Intensitas Efek</Label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Intensitas efek">
                    {[{ value: 'low', label: 'Rendah' }, { value: 'medium', label: 'Sedang' }, { value: 'high', label: 'Tinggi' }].map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={effectsIntensity === o.value}
                        disabled={analyzing}
                        onClick={() => setEffectsIntensity(o.value)}
                        className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${effectsIntensity === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/60'}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 grid h-16 place-items-center overflow-hidden rounded-xl bg-gradient-to-b from-[#101926] to-black" aria-hidden="true">
                    {effectsMode === 'ai_image' ? (
                      <span className={`inline-flex flex-col items-center rounded-lg border border-white/25 bg-black/70 px-3 py-1.5 ${effectsAnimation === 'bounce' ? 'clipfx-bounce' : effectsAnimation === 'shake' ? 'clipfx-shake' : effectsAnimation === 'fade' ? 'clipfx-reveal' : 'clipfx-pop'}`}>
                        <Sparkles className="h-4 w-4 text-fuchsia-300" />
                        <span className="text-[9px] font-bold text-white">Gambar AI muncul di momen pas</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        {['😂', '🔥', '👀'].slice(0, effectsIntensity === 'high' ? 3 : effectsIntensity === 'low' ? 1 : 2).map((e, i) => (
                          <span key={i} className={`text-2xl ${effectsAnimation === 'bounce' ? 'clipfx-bounce' : effectsAnimation === 'shake' ? 'clipfx-shake' : effectsAnimation === 'fade' ? 'clipfx-reveal' : 'clipfx-pop'} inline-block`} style={{ animationDelay: `${i * 0.3}s` }}>{e}</span>
                        ))}
                        {effectsMode === 'mix' && <span className="clipfx-pop inline-flex flex-col items-center"><Sparkles className="h-4 w-4 text-fuchsia-300" /><span className="text-[9px] font-bold text-white">+ Gambar AI</span></span>}
                      </span>
                    )}
                  </div>
                  <Label className="mt-3 block">Animasi Efek</Label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Animasi efek">
                    {['auto', 'pop', 'fade', 'bounce', 'shake'].map((v) => (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={effectsAnimation === v}
                        disabled={analyzing}
                        onClick={() => setEffectsAnimation(v)}
                        className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold capitalize transition disabled:opacity-50 ${effectsAnimation === v ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/60'}`}
                      >
                        {v === 'auto' ? 'Auto (AI memilih)' : v}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* ── Background ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <p className="text-sm font-bold">Latar Belakang (Background)</p>
              <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="Mode background">
                {[
                  { value: 'original', label: 'Original', icon: '🎬' },
                  { value: 'blur', label: 'Blur', icon: '🫧' },
                  { value: 'color', label: 'Warna', icon: '🎨' },
                  { value: 'ai', label: 'Gambar AI', icon: '✨' },
                ].map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={bgMode === o.value}
                    disabled={analyzing}
                    onClick={() => setBgMode(o.value)}
                    className={`rounded-xl border p-2 text-center transition disabled:opacity-50 ${bgMode === o.value ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                  >
                    <span className="block text-base leading-none" aria-hidden="true">{o.icon}</span>
                    <span className="mt-1 block text-[11px] font-semibold">{o.label}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {bgMode === 'blur' ? 'Wajah tetap tajam, sisi luar video diburamkan.' : bgMode === 'color' ? 'Sisi luar video diisi warna solid pilihanmu.' : bgMode === 'ai' ? 'AI membuat background dari promptmu.' : 'Video memenuhi frame tanpa tambahan background.'}
              </p>
              {bgMode === 'color' && (
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    id="clipper-bg-color"
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    className="h-10 w-16 shrink-0 cursor-pointer"
                    disabled={analyzing}
                    aria-label="Warna background"
                  />
                  <Input value={bgColor} onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && setBgColor(e.target.value)} className="tabular-nums uppercase" disabled={analyzing} aria-label="Kode warna background" />
                </div>
              )}
              {bgMode === 'ai' && (
                <div className="mt-2">
                  <Label htmlFor="clipper-bg-prompt" hint="Maks 300 karakter">Prompt Background AI</Label>
                  <Input
                    id="clipper-bg-prompt"
                    value={bgPrompt}
                    onChange={(e) => setBgPrompt(e.target.value.slice(0, 300))}
                    placeholder="mis. suasana kafe hangat, lampu bokeh"
                    className="mt-1.5"
                    disabled={analyzing}
                  />
                </div>
              )}
              <p className="mt-2 text-[11px] text-muted-foreground">Mode <span className="font-semibold text-foreground">Gambar (upload)</span> hanya tersedia di dashboard Cuplik — API v1 belum mendukung upload aset, jadi tidak ditampilkan di sini.</p>
            </div>

            {/* ── Layout & Format ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">Layout</p>
              <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Layout render">
                {[
                  { value: '', label: 'Otomatis', desc: 'AI pilih per adegan' },
                  { value: 'face', label: 'Fokus Wajah', desc: 'Crop ikut pembicara' },
                  { value: 'split', label: 'Split 2 Orang', desc: 'Podcast / wawancara' },
                  { value: 'screencast', label: 'Screencast', desc: 'Layar + wajah' },
                ].map((o) => {
                  const on = framing === o.value
                  return (
                    <button
                      key={o.value || 'auto'}
                      type="button"
                      aria-pressed={on}
                      disabled={analyzing}
                      onClick={() => setFraming(o.value)}
                      className={`relative flex flex-col items-center justify-center rounded-xl border p-3 text-center transition disabled:opacity-50 ${on ? 'border-orange-500 bg-gradient-to-b from-orange-500/25 to-orange-500/5 ring-2 ring-orange-500/40' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                      {o.value === 'split' ? (
                        <span className={`relative block h-12 w-9 overflow-hidden rounded-md border-2 ${on ? 'border-orange-300' : 'border-muted-foreground/60'}`} aria-hidden="true">
                          <span className="absolute inset-x-0 top-0 h-1/2 bg-sky-500/30"><span className="absolute left-1/2 top-1 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-white/80" /></span>
                          <span className="absolute inset-x-0 bottom-0 h-1/2 bg-amber-500/30"><span className="absolute left-1/2 top-1 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-white/80" /></span>
                        </span>
                      ) : o.value === 'screencast' ? (
                        <span className={`relative flex h-12 w-9 flex-col items-center overflow-hidden rounded-md border-2 ${on ? 'border-orange-300' : 'border-muted-foreground/60'}`} aria-hidden="true">
                          <span className="mx-1 mt-1.5 block h-6 w-6 rounded-sm border border-cyan-300/80 bg-cyan-400/20" />
                          <span className="mb-1 mt-auto h-2.5 w-2.5 rounded-full bg-white/70" />
                        </span>
                      ) : (
                        <span className={`relative block h-12 w-9 overflow-hidden rounded-md border-2 ${on ? 'border-orange-300' : 'border-muted-foreground/60'}`} aria-hidden="true">
                          {o.value === 'face' && <span className="absolute left-1/2 top-1.5 h-5 w-5 -translate-x-1/2 rounded-md border-2 border-dashed border-white/80" />}
                          {o.value === '' && <span className="absolute right-1 top-1 text-[9px] text-amber-300">✨</span>}
                          <span className={`absolute left-1/2 top-2.5 h-3 w-3 -translate-x-1/2 rounded-full ${on ? 'bg-amber-300' : 'bg-white/70'}`} />
                          <span className={`absolute bottom-1 left-1/2 h-4 w-5 -translate-x-1/2 rounded-t-full ${on ? 'bg-orange-400/80' : 'bg-white/40'}`} />
                        </span>
                      )}
                      <span className="mt-1.5 block text-sm font-bold leading-tight">{o.label}</span>
                      <span className={`block text-[11px] ${on ? 'font-semibold text-orange-300' : 'text-muted-foreground'}`}>{o.desc}</span>
                    </button>
                  )
                })}
              </div>

              <p className="mt-4 text-xs font-black uppercase tracking-wider text-muted-foreground">Format</p>
              <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Rasio aspek">
                {[
                  { value: '9:16', label: '9:16', desc: 'Shorts, TikTok, Reels', icon: '▯' },
                  { value: '1:1', label: '1:1', desc: 'Feed Instagram', icon: '▢' },
                  { value: '16:9', label: '16:9', desc: 'YouTube / landscape', icon: '▭' },
                ].map((o) => {
                  const on = aspect === o.value
                  return (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={on}
                      disabled={analyzing}
                      onClick={() => setAspect(o.value)}
                      className={`relative rounded-xl border p-2.5 text-left transition disabled:opacity-50 ${on ? 'border-orange-500 bg-gradient-to-b from-orange-500/25 to-orange-500/5 ring-2 ring-orange-500/40' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-[10px] font-black text-white" aria-hidden="true">✓</span>}
                      <span className="flex items-center gap-1.5 font-black" aria-hidden="true">
                        <span className={`text-base leading-none ${o.value === '9:16' ? '' : o.value === '1:1' ? 'scale-110' : '-rotate-0 scale-x-125'}`}>{o.icon}</span>
                        {o.label}
                      </span>
                      <span className={`mt-0.5 block text-[10px] leading-tight ${on ? 'font-semibold text-orange-300' : 'text-muted-foreground'}`}>{o.desc}</span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">Tipe konten render mengikuti pilihan di Langkah 02: <span className="font-semibold text-foreground">{contentTypeLabel(contentType)}</span>.</p>
            </div>

            {/* ── Logo (arsip dashboard, belum bisa via API) ── */}
            <div className="mt-3 rounded-xl border border-dashed border-border p-3 opacity-70" aria-disabled="true">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-bold">Logo &amp; Watermark</p>
                <Checkbox id="clipper-logo" label="Belum tersedia via API" checked={false} onChange={() => undefined} disabled />
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Di dashboard Cuplik kamu bisa unggah logo dan atur posisi/ukuran/opasitasnya. API v1 yang kami pakai belum punya endpoint upload aset, jadi panel ini hanya arsip — tidak ada logo yang dikirim dari sini.
              </p>
            </div>
          </Section>

          {(error || renderNotice) && (
            <Banner tone={error ? 'error' : 'warning'} onRetry={error ? runAnalysis : undefined}>
              {error || renderNotice}
            </Banner>
          )}
        </div>

        {/* Panel tengah: pratinjau live — sticky di layar lebar */}
        <div className="lg:col-span-7 xl:col-span-3">
          <div className="xl:sticky xl:top-20">
            <Section
              title="Live Preview"
              icon={<span className="inline-block h-2 w-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />}
              right={<Badge variant="outline">{presetLabel}{fontName ? ` · ${fontName}` : ''}</Badge>}
            >
              <div id="clipper-preview" className="scroll-mt-24">
                {candidates.length > 0 && (
                  <div className="mb-3">
                    <Label htmlFor="clipper-preview-candidate">Kandidat yang dipratinjau</Label>
                    <Select
                      id="clipper-preview-candidate"
                      className="mt-1.5"
                      value={previewCandidate?.id || ''}
                      onChange={(e) => setPreviewCandidateId(e.target.value)}
                      options={candidates.map((c) => ({ value: c.id, label: `${c.title || c.id}${c.score ? ` · Skor ${c.score}` : ''}` }))}
                    />
                  </div>
                )}
                <div className={`${animPaused ? 'clip-anim-paused' : ''} ${previewSlow ? 'clipfx-slow' : ''}`}>
                <ClipperPhonePreview
                  aspect={aspect}
                  layout={framing}
                  preset={captionStyle}
                  effect={captionEffect}
                  alignment={captionAlignment}
                  captionsOn={captionsOn}
                  hookOn={hookOn}
                  hookStyle={hookStyle}
                  hookSeconds={hookSeconds}
                  effectsMode={effectsMode}
                  effectsIntensity={effectsIntensity}
                  effectsAnimation={effectsAnimation}
                  bgMode={bgMode}
                  bgColor={bgColor}
                  bgPrompt={bgPrompt}
                  text={previewText}
                  thumbnailUrl={previewCandidate?.thumbnailUrl}
                  title={previewCandidate?.hook || previewCandidate?.title}
                  custom={captionCustomValue}
                />
                </div>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5" aria-live="polite">
                  <Badge variant="secondary">{aspect} · {framing ? ({ face: 'Wajah', split: 'Split', screencast: 'Screencast', auto: 'Auto' } as Record<string, string>)[framing] || framing : 'Layout Auto'}</Badge>
                  <Badge variant="outline">{presetLabel}{captionEffect ? ` + ${effectLabel}` : ''}</Badge>
                  <Badge variant="outline">{contentTypeLabel(contentType)}</Badge>
                  {hookOn && <Badge variant="warning">Hook {hookSeconds}s · {hookStyle}</Badge>}
                  {effectsMode !== 'off' && <Badge variant="secondary">Efek AI {effectsMode} · {effectsIntensity}</Badge>}
                  {bgMode !== 'original' && <Badge variant="outline">Background {bgMode}</Badge>}
                </div>
                <p className="mt-2 text-center text-[11px] tabular-nums text-muted-foreground">{summaryText}</p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAnimPaused((v) => !v)} aria-pressed={animPaused} className="min-h-[38px] rounded-full">
                    {animPaused ? '▶ Putar animasi' : '⏸ Jeda animasi'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setPreviewSlow((v) => !v)} aria-pressed={previewSlow} className="min-h-[38px] rounded-full">
                    {previewSlow ? '🐇 Normal' : '🐢 Lambat'}
                  </Button>
                  {planReady && previewCandidate && (
                    <Button
                      size="sm"
                      onClick={() => void renderOne(previewCandidate)}
                      disabled={serverKeyBlocked || analyzing}
                      className="min-h-[38px] rounded-full bg-orange-500 text-white hover:bg-orange-600"
                      title="Render kandidat ini dengan tampilan pilihanmu — hasilnya persis dari mesin Cuplik"
                    >
                      Render Hasil Asli · {unlimitedFree ? 'Gratis' : formatRp(clipPrice)}
                    </Button>
                  )}
                </div>
                {planReady && previewCandidate && (
                  <p className="mt-1.5 text-center text-[11px] text-muted-foreground">
                    Tombol ini me-render kandidat “{previewCandidate.title || previewCandidate.id}” dengan tampilan di atas. Hasilnya tampil di bagian 05 — itulah pratinjau persisnya, bukan perkiraan browser.
                  </p>
                )}
                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                  {candidates.length > 0
                    ? 'Klik tombol Preview pada kandidat untuk melihat teks & gambarnya di sini.'
                    : 'Tempel link & analisis dulu — pratinjau akan memakai transkrip kandidatnya.'}
                </p>
              </div>
            </Section>
          </div>
        </div>

        {/* Panel kanan: kandidat, progres & hasil */}
        <div className="space-y-4 lg:col-span-12 xl:col-span-5">
          {analyzing && !planReady && (
            <Section>
              <div aria-live="polite">
                <ProgressBar
                  value={plan?.progress ?? null}
                  label={plan?.status === 'running' ? `Menganalisis (${plan.step || 'metadata'})` : 'Mengantre analisis…'}
                  hint="Analisis biasanya 20 detik – 3 menit, tergantung panjang video."
                />
              </div>
            </Section>
          )}

          {planReady && (
            <Section
              title={`03 · Pilih Momen${candidates.length ? ` · ${candidates.length} Kandidat` : ''}`}
              sub={plan?.video?.title ? `${plan.video.title}${plan.video.author ? ` · ${plan.video.author}` : ''}` : undefined}
              right={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-[11px] tabular-nums text-muted-foreground">{selectedCount} dipilih</span>
                  <span className="text-xs font-medium tabular-nums">
                    Total: {unlimitedFree ? 'Gratis (Unlimited)' : formatRp(totalCost)}
                  </span>
                  <Button size="sm" onClick={renderSelected} disabled={!canRender} loading={batchedCandidates.length > 0 && selectedCount === 0 && renderList.some((r) => r.status !== 'done' && r.status !== 'failed')} className="min-h-[40px]">
                    Render Terpilih ({selectedCount})
                  </Button>
                </div>
              }
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <Checkbox
                  id="pilih-semua"
                  label="Pilih Semua"
                  checked={selectedCount > 0 && selectedCount === candidates.length}
                  onChange={toggleAll}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSortByScore((v) => !v)}
                    aria-pressed={sortByScore}
                    title={sortByScore ? 'Urut skor tertinggi' : 'Urutan asli AI'}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${sortByScore ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border text-muted-foreground hover:border-orange-500/60'}`}
                  >
                    🔥 Skor
                  </button>
                <Button size="sm" variant="outline" onClick={showMoreCandidates} disabled={analyzing || serverKeyBlocked} className="min-h-[36px]">
                  <RefreshCw className="h-3.5 w-3.5" />
                  {showMoreCount > 0 ? `Tampilkan kandidat lainnya (${showMoreCount}x)` : 'Tampilkan kandidat lainnya'}
                </Button>
                </div>
              </div>

              {candidates.length > 1 && (
                <div className="mb-3">
                  <Banner tone="info">
                    Tips: render <strong>1 kandidat dulu</strong> lewat tombol “Render · Lihat Hasil Asli” untuk melihat hasil persis dari Cuplik dengan tampilan pilihanmu. Setelah cocok, baru render (batch) sisanya.
                  </Banner>
                </div>
              )}

              {plan?.video?.durationSeconds !== undefined && plan.video.durationSeconds > 0 && plan.video.durationSeconds < 60 && (
                <div className="mb-3">
                  <Banner tone="info">
                    Video di bawah 1 menit ({formatDuration(plan.video.durationSeconds)}) dijadikan satu klip utuh.
                  </Banner>
                </div>
              )}

              {unlimitedExhausted && (
                <div className="mb-3">
                  <Banner tone="info">
                    Kuota unlimited hari ini habis ({unlimited!.used_today}/{unlimited!.daily_quota}). Render berikutnya memakai saldo {formatRp(clipPrice)}/klip.
                  </Banner>
                </div>
              )}

              {saldoKurang && (
                <div className="mb-3">
                  <Banner tone="warning">
                    Saldo Clipper tidak cukup untuk render ({formatRp(balance)}).{' '}
                    <Link to="/topup/clipper" className="font-medium underline">Top Up atau aktifkan Unlimited →</Link>
                  </Banner>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {displayedCandidates.map((c, idx) => (
                  <CandidateCard
                    key={c.id}
                    index={idx}
                    candidate={c}
                    selected={selected.has(c.id)}
                    clipPrice={clipPrice}
                    freeUnlimited={unlimitedFree}
                    disabled={serverKeyBlocked || saldoKurang}
                    renderState={candidateRender[c.id] ? renders[candidateRender[c.id]] : undefined}
                    sourceUrl={planSourceUrl}
                    onToggle={toggle}
                    onRender={renderOne}
                    onPreview={focusPreview}
                    isPreview={previewCandidate?.id === c.id}
                  />
                ))}
              </div>
            </Section>
          )}

          {!analyzing && !planReady && (
            <Section>
              <EmptyState
                icon={<Scissors className="h-8 w-8" />}
                title="Belum ada kandidat klip"
                description="Tempel link video di sebelah kiri lalu klik Analisis Video (Gratis)."
              />
            </Section>
          )}

          {renderList.length > 0 && (
            <Section
              title="05 · Export & Hasil"
              sub="Video di sini adalah hasil render asli Cuplik dengan tampilan pilihanmu. Belum cocok? Ubah pilihan di langkah 04, lalu Render Ulang kandidatnya."
              icon={<Video className="h-4 w-4" />}
            >
              <div className="space-y-3" aria-live="polite">
                {renderList.map((r) => (
                  <RenderResultCard key={r.id} render={r} token={token} onRecreate={(cid) => {
                    const c = candidates.find((x) => x.id === cid)
                    if (c) renderOne(c)
                  }} />
                ))}
              </div>
            </Section>
          )}
        </div>
      </div>

      {/* Riwayat: plan & render terakhir — dimuat dari server, tetap ada setelah refresh. */}
      <div className="mt-6">
        <Section
          title="Riwayat Clipping"
          icon={<History className="h-4 w-4" />}
          right={
            <Button size="sm" variant="outline" onClick={() => void loadHistory()} disabled={historyLoading} className="min-h-[36px]">
              <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} /> Muat Ulang
            </Button>
          }
        >
          {historyError && (
            <div className="mb-3">
              <Banner tone="warning">{historyError}</Banner>
            </div>
          )}
          {historyLoading && historyPlans.length === 0 && historyRenders.length === 0 && (
            <p className="text-sm text-muted-foreground">Memuat riwayat…</p>
          )}
          {!historyLoading && historyPlans.length === 0 && historyRenders.length === 0 && !historyError && (
            <EmptyState
              icon={<History className="h-8 w-8" />}
              title="Belum ada riwayat"
              description="Analisis atau render klip dulu — riwayat plan dan render akan muncul di sini."
            />
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Plan Analisis</p>
              <div className="space-y-2">
                {historyPlans.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => void restorePlan(p.id)}
                    className="w-full rounded-xl border border-border bg-card p-3 text-left hover:border-primary/50"
                  >
                    <span className="block truncate text-sm font-medium">{p.video?.title || `Plan ${p.id}`}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <Badge variant={p.status === 'done' ? 'success' : p.status === 'error' ? 'destructive' : 'secondary'}>
                        {p.status}
                      </Badge>
                      <span className="tabular-nums">{(p.candidates?.length ?? 0)} kandidat</span>
                      {p.createdAt && <span>{p.createdAt.slice(0, 10)}</span>}
                      <span className="text-primary">Buka →</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Render Terakhir</p>
              <div className="space-y-2">
                {historyRenders.map((r) => (
                  <div key={r.id} className="rounded-xl border border-border bg-card p-3">
                    <span className="block truncate text-sm font-medium">{r.title || `Render ${r.id}`}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <Badge variant={r.status === 'done' ? 'success' : r.status === 'failed' ? 'destructive' : 'secondary'}>
                        {r.status}
                      </Badge>
                      {typeof r.charged === 'number' && (
                        <span className="tabular-nums">{r.charged > 0 ? `Dipotong ${formatRp(r.charged)}` : 'Gratis (Unlimited)'}</span>
                      )}
                      {r.videoUrl && (
                        <a href={r.videoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                          <ExternalLink className="h-3 w-3" /> Lihat video
                        </a>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Section>
      </div>
      {planReady && selectedCount > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-40 mx-auto w-[min(720px,94vw)]" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-orange-500/40 bg-card/95 p-3 shadow-2xl backdrop-blur">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black tabular-nums">
                {selectedCount} KLIP · <span className="text-orange-400">{unlimitedFree ? 'GRATIS' : formatRp(totalCost)}</span>
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                Belum dibayar — atur tampilan dulu · {summaryText}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={scrollToPreview} className="min-h-[40px] shrink-0">👁 Pratinjau</Button>
            <Button size="sm" onClick={renderSelected} disabled={!canRender} className="min-h-[40px] shrink-0 bg-orange-500 text-white hover:bg-orange-600">
              Lanjut ke Export →
            </Button>
          </div>
          {saldoKurang && (
            <p className="mt-1 text-center text-[11px] font-medium text-warning">Saldo Clipper tidak cukup ({formatRp(balance)}). <Link to="/topup/clipper" className="underline">Top Up →</Link></p>
          )}
        </div>
      )}
    </PageContent>
  )
}
