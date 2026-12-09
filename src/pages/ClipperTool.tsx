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
import { startGenerationTask, removeActiveTask, getGenerationSignal } from '@/lib/backgroundTasks'

// Enum contentType resmi Cuplik API (docs: auto|podcast|standup|gaming|vlog|tutorial|news|music).
const CONTENT_TYPES = [
  { value: '', label: 'Otomatis (deteksi AI)' },
  { value: 'podcast', label: 'Podcast / Talkshow' },
  { value: 'standup', label: 'Stand-up Comedy' },
  { value: 'gaming', label: 'Gaming' },
  { value: 'vlog', label: 'Vlog' },
  { value: 'tutorial', label: 'Tutorial / Edukasi' },
  { value: 'news', label: 'Berita' },
  { value: 'music', label: 'Musik' },
]

/** Layout render — enum resmi Cuplik API: auto|face|split|screencast. */
const FRAMING_OPTIONS = [
  { value: '', label: 'Otomatis (AI per adegan)' },
  { value: 'face', label: 'Wajah di tengah (Face)' },
  { value: 'split', label: 'Split (dua layar)' },
  { value: 'screencast', label: 'Screencast' },
]

const ASPECT_OPTIONS = [
  { value: '9:16', label: 'Vertikal 9:16 (Shorts/TikTok/Reels)' },
  { value: '1:1', label: 'Kotak 1:1 (Feed)' },
  { value: '16:9', label: 'Lanskap 16:9 (YouTube)' },
]

// Preset captionStyle resmi API (docs): default, hormozi, pill, lime, oneword,
// cine, clean, komik, bebas, heboh, gamer, hype, ketik, gelombang, warna,
// balik, editorial, kinetik, naik.
const CAPTION_STYLE_OPTIONS = [
  { value: '', label: 'Otomatis (default)' },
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

const CAPTION_EFFECT_OPTIONS = [
  { value: '', label: 'Ikuti preset' },
  ...['karaoke', 'pop', 'highlight', 'glow', 'oneword', 'none', 'reveal', 'rise', 'bounce', 'slide', 'typewriter', 'shake', 'zoom', 'wave', 'behind', 'kinetic', 'scatter', 'neon', 'colorpop', 'emoji'].map((v) => ({ value: v, label: v })),
]

const HOOK_STYLE_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'boom', label: 'Boom' },
  { value: 'stamp', label: 'Stamp' },
  { value: 'bw', label: 'Hitam-putih (BW)' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'glitch', label: 'Glitch' },
  { value: 'rewind', label: 'Rewind' },
]

const EFFECTS_MODE_OPTIONS = [
  { value: 'off', label: 'Mati (Off)' },
  { value: 'emoji', label: 'Emoji' },
  { value: 'ai_image', label: 'Gambar AI' },
  { value: 'mix', label: 'Campuran (Mix)' },
]

const BACKGROUND_MODE_OPTIONS = [
  { value: 'original', label: 'Original' },
  { value: 'blur', label: 'Blur' },
  { value: 'color', label: 'Warna solid' },
  { value: 'ai', label: 'AI (prompt)' },
]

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
  candidate, selected, clipPrice, freeUnlimited, disabled, renderState, sourceUrl, onToggle, onRender,
}: {
  candidate: ClipperCandidate
  selected: boolean
  clipPrice: number
  freeUnlimited: boolean
  disabled: boolean
  renderState?: ClipperRender
  sourceUrl: string
  onToggle: (id: string) => void
  onRender: (c: ClipperCandidate, trim?: CandidateTrim) => void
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
    <div className="flex flex-col gap-3.5 rounded-xl border border-border bg-card p-3.5 sm:flex-row">
      <div className="flex items-start gap-3">
        <Checkbox
          id={`cand-${candidate.id}`}
          checked={selected}
          disabled={disabled}
          onChange={() => onToggle(candidate.id)}
          aria-label={`Pilih klip: ${candidate.title || candidate.id}`}
          className="mt-1"
        />
        <div className="w-full sm:w-36">
          {candidate.thumbnailUrl && !imgError ? (
            <img
              src={candidate.thumbnailUrl}
              alt={`Cuplikan ${candidate.title || 'klip'}`}
              loading="lazy"
              onError={() => setImgError(true)}
              className="aspect-video w-full rounded-lg border border-border bg-surface object-cover"
            />
          ) : (
            <div className="grid aspect-video w-full place-items-center rounded-lg border border-border bg-surface text-muted-foreground/50">
              <Video className="h-7 w-7" />
            </div>
          )}
          {sourceUrl && (
            <a
              href={candidatePreviewUrl(sourceUrl, candidate.startSeconds)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
              <Play className="h-3 w-3" /> Preview momen (gratis)
            </a>
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-semibold">{candidate.title || `Kandidat ${candidate.id}`}</p>
        {candidate.hook && <p className="mt-1 text-xs font-medium text-primary">“{candidate.hook}”</p>}
        {candidate.reason && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{candidate.reason}</p>}
        {candidate.transcriptExcerpt && (
          <p className="mt-1 line-clamp-2 text-[11px] italic text-muted-foreground">“{candidate.transcriptExcerpt}”</p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Badge variant="default" className="tabular-nums">Skor {candidate.score ?? '—'}</Badge>
          <Badge variant="secondary" className="tabular-nums">{formatDuration(candidate.durationSeconds)}</Badge>
          <Badge variant="outline" className="tabular-nums">
            {freeUnlimited ? 'Gratis (Unlimited)' : formatRp(clipPrice)}
          </Badge>
          {candidate.startSeconds !== undefined && (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {formatClock(candidate.startSeconds)} – {formatClock(candidate.endSeconds)}
            </span>
          )}
        </div>

        {/* Trim sederhana: ubah rentang detik kandidat sebelum render. */}
        {candidate.startSeconds !== undefined && candidate.endSeconds !== undefined && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span>Trim (detik):</span>
            <label className="flex items-center gap-1">
              Awal
              <Input
                type="number"
                min={Math.floor(candidate.startSeconds)}
                max={Math.floor(candidate.endSeconds) - 1}
                value={trimStart}
                onChange={(e) => setTrimStart(e.target.value)}
                disabled={disabled}
                aria-label={`Trim awal untuk ${candidate.title || candidate.id}`}
                className="h-8 w-20 tabular-nums"
              />
            </label>
            <label className="flex items-center gap-1">
              Akhir
              <Input
                type="number"
                min={Math.floor(candidate.startSeconds) + 1}
                max={Math.floor(candidate.endSeconds)}
                value={trimEnd}
                onChange={(e) => setTrimEnd(e.target.value)}
                disabled={disabled}
                aria-label={`Trim akhir untuk ${candidate.title || candidate.id}`}
                className="h-8 w-20 tabular-nums"
              />
            </label>
            <span>dari {formatClock(candidate.startSeconds)} – {formatClock(candidate.endSeconds)}</span>
          </div>
        )}
      </div>

      <div className="flex items-center sm:items-start">
        <Button
          size="sm"
          variant={renderState?.status === 'done' ? 'outline' : 'default'}
          disabled={disabled || rendering}
          loading={rendering}
          onClick={() => onRender(candidate, trim())}
          className="min-h-[40px] w-full sm:w-auto"
        >
          {rendering ? 'Merender…' : renderState?.status === 'done' ? 'Render Ulang' : 'Render Klip'}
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
  const [categories, setCategories] = useState('')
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
  const [renderContentType, setRenderContentType] = useState('')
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
  const baseRenderOptions = useCallback((): ClipperRenderOptions => ({
    layout: framing || undefined,
    aspect,
    captions: captionsOn,
    captionStyle: captionEffect
      ? { preset: captionStyle || 'default', effect: captionEffect }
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
    contentType: renderContentType || undefined,
  }), [framing, aspect, captionsOn, captionStyle, captionEffect, hookOn, hookStyle, hookSeconds, effectsMode, effectsIntensity, effectsAnimation, bgMode, bgColor, bgPrompt, renderContentType])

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
        // Kategori diketik bebas dipisah koma di UI, tapi upstream hanya
        // menerima array string (maks 10) — kirim sebagai array, bukan string.
        categories: normalizeStringList(categories),
        topic: topic.trim() || undefined,
        keywords: normalizeStringList(categories),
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
  }, [token, url, targetClips, minSeconds, maxSeconds, contentType, categories, topic, loadHistory])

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

  return (
    <PageContent>
      <PageHeader
        eyebrow="Clipper"
        title="AI Video"
        highlight="Clipper"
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

      {serverKeyBlocked && (
        <div className="mb-5">
          <Banner tone="warning">Layanan Clipper sedang belum siap (kunci server belum diatur admin). Analisis & render dinonaktifkan.</Banner>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Panel kiri: input & opsi */}
        <div className="space-y-4 lg:col-span-5">
          <Section title="Link Video" icon={<Link2 className="h-4 w-4" />}>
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

            <div className="mt-4 grid grid-cols-2 gap-3">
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
              <div>
                <Label htmlFor="clipper-type">Tipe Konten</Label>
                <Select
                  id="clipper-type"
                  className="mt-1.5"
                  value={contentType}
                  onChange={(e) => setContentType(e.target.value)}
                  options={CONTENT_TYPES}
                  disabled={analyzing}
                />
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
                <Label htmlFor="clipper-categories" hint="Opsional — pisahkan dengan koma">Kategori</Label>
                <Input
                  id="clipper-categories"
                  value={categories}
                  onChange={(e) => setCategories(e.target.value)}
                  placeholder="mis. Lucu, Edukasi, Motivasi, Kontroversial, Tips praktis"
                  className="mt-1.5"
                  disabled={analyzing}
                />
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

          <Section title="Opsi Render" icon={<Video className="h-4 w-4" />}>
            <p className="mb-3 text-[11px] text-muted-foreground">
              Sama seperti opsi render di dashboard Cuplik — dipakai saat render klip (per klip maupun batch). Dikosongkan berarti memakai bawaan Cuplik.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="clipper-aspect">Aspek</Label>
                <Select
                  id="clipper-aspect"
                  className="mt-1.5"
                  value={aspect}
                  onChange={(e) => setAspect(e.target.value)}
                  options={ASPECT_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              <div>
                <Label htmlFor="clipper-framing">Layout</Label>
                <Select
                  id="clipper-framing"
                  className="mt-1.5"
                  value={framing}
                  onChange={(e) => setFraming(e.target.value)}
                  options={FRAMING_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              <div>
                <Label htmlFor="clipper-caption-style">Gaya Subtitle</Label>
                <Select
                  id="clipper-caption-style"
                  className="mt-1.5"
                  value={captionStyle}
                  onChange={(e) => setCaptionStyle(e.target.value)}
                  options={CAPTION_STYLE_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              <div>
                <Label htmlFor="clipper-caption-effect">Animasi Subtitle</Label>
                <Select
                  id="clipper-caption-effect"
                  className="mt-1.5"
                  value={captionEffect}
                  onChange={(e) => setCaptionEffect(e.target.value)}
                  options={CAPTION_EFFECT_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              <div>
                <Label htmlFor="clipper-render-type">Tipe Konten Render</Label>
                <Select
                  id="clipper-render-type"
                  className="mt-1.5"
                  value={renderContentType}
                  onChange={(e) => setRenderContentType(e.target.value)}
                  options={CONTENT_TYPES}
                  disabled={analyzing}
                />
              </div>
              <div className="col-span-2">
                <Checkbox
                  id="clipper-captions"
                  label="Tampilkan caption/subtitle di klip"
                  checked={captionsOn}
                  onChange={() => setCaptionsOn((v) => !v)}
                  disabled={analyzing}
                />
              </div>
              <div className="col-span-2">
                <Checkbox
                  id="clipper-hook"
                  label="Hook pembuka (potongan paling seru diputar dulu)"
                  checked={hookOn}
                  onChange={() => setHookOn((v) => !v)}
                  disabled={analyzing}
                />
              </div>
              {hookOn && (
                <>
                  <div>
                    <Label htmlFor="clipper-hook-style">Gaya Hook</Label>
                    <Select
                      id="clipper-hook-style"
                      className="mt-1.5"
                      value={hookStyle}
                      onChange={(e) => setHookStyle(e.target.value)}
                      options={HOOK_STYLE_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                  <div>
                    <Label htmlFor="clipper-hook-seconds">Durasi Hook (detik)</Label>
                    <Input
                      id="clipper-hook-seconds"
                      type="number"
                      min={2}
                      max={5}
                      step={1}
                      value={hookSeconds}
                      onChange={(e) => setHookSeconds(Math.min(5, Math.max(2, Number(e.target.value) || 3)))}
                      className="mt-1.5 tabular-nums"
                      disabled={analyzing}
                    />
                  </div>
                </>
              )}
              <div>
                <Label htmlFor="clipper-effects">Efek AI</Label>
                <Select
                  id="clipper-effects"
                  className="mt-1.5"
                  value={effectsMode}
                  onChange={(e) => setEffectsMode(e.target.value)}
                  options={EFFECTS_MODE_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              {effectsMode !== 'off' && (
                <>
                  <div>
                    <Label htmlFor="clipper-effects-intensity">Intensitas Efek</Label>
                    <Select
                      id="clipper-effects-intensity"
                      className="mt-1.5"
                      value={effectsIntensity}
                      onChange={(e) => setEffectsIntensity(e.target.value)}
                      options={[
                        { value: 'low', label: 'Rendah' },
                        { value: 'medium', label: 'Sedang' },
                        { value: 'high', label: 'Tinggi' },
                      ]}
                      disabled={analyzing}
                    />
                  </div>
                  <div>
                    <Label htmlFor="clipper-effects-animation">Animasi Efek</Label>
                    <Select
                      id="clipper-effects-animation"
                      className="mt-1.5"
                      value={effectsAnimation}
                      onChange={(e) => setEffectsAnimation(e.target.value)}
                      options={['auto', 'pop', 'fade', 'bounce', 'shake'].map((v) => ({ value: v, label: v }))}
                      disabled={analyzing}
                    />
                  </div>
                </>
              )}
              <div>
                <Label htmlFor="clipper-background">Background</Label>
                <Select
                  id="clipper-background"
                  className="mt-1.5"
                  value={bgMode}
                  onChange={(e) => setBgMode(e.target.value)}
                  options={BACKGROUND_MODE_OPTIONS}
                  disabled={analyzing}
                />
              </div>
              {bgMode === 'color' && (
                <div>
                  <Label htmlFor="clipper-bg-color">Warna Background</Label>
                  <Input
                    id="clipper-bg-color"
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    className="mt-1.5 h-10 w-full cursor-pointer"
                    disabled={analyzing}
                  />
                </div>
              )}
              {bgMode === 'ai' && (
                <div className="col-span-2">
                  <Label htmlFor="clipper-bg-prompt" hint="Opsional">Prompt Background AI</Label>
                  <Input
                    id="clipper-bg-prompt"
                    value={bgPrompt}
                    onChange={(e) => setBgPrompt(e.target.value)}
                    placeholder="mis. suasana kafe hangat, lampu bokeh"
                    className="mt-1.5"
                    disabled={analyzing}
                  />
                </div>
              )}
            </div>
          </Section>

          {(error || renderNotice) && (
            <Banner tone={error ? 'error' : 'warning'} onRetry={error ? runAnalysis : undefined}>
              {error || renderNotice}
            </Banner>
          )}
        </div>

        {/* Panel kanan: kandidat, progres & hasil */}
        <div className="space-y-4 lg:col-span-7">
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
              title="Kandidat Klip"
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
              <div className="mb-3 flex items-center justify-between">
                <Checkbox
                  id="pilih-semua"
                  label="Pilih Semua"
                  checked={selectedCount > 0 && selectedCount === candidates.length}
                  onChange={toggleAll}
                />
                <Button size="sm" variant="outline" onClick={showMoreCandidates} disabled={analyzing || serverKeyBlocked} className="min-h-[36px]">
                  <RefreshCw className="h-3.5 w-3.5" />
                  {showMoreCount > 0 ? `Tampilkan kandidat lainnya (${showMoreCount}x)` : 'Tampilkan kandidat lainnya'}
                </Button>
              </div>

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

              <div className="space-y-3">
                {candidates.map((c) => (
                  <CandidateCard
                    key={c.id}
                    candidate={c}
                    selected={selected.has(c.id)}
                    clipPrice={clipPrice}
                    freeUnlimited={unlimitedFree}
                    disabled={serverKeyBlocked || saldoKurang}
                    renderState={candidateRender[c.id] ? renders[candidateRender[c.id]] : undefined}
                    sourceUrl={planSourceUrl}
                    onToggle={toggle}
                    onRender={renderOne}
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
            <Section title="Progres & Hasil Render" icon={<Video className="h-4 w-4" />}>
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
          title="Riwayat Clipper"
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
    </PageContent>
  )
}
