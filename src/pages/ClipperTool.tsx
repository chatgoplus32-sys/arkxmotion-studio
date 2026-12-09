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
  CAPTION_PRESETS, CAPTION_EFFECTS, CaptionSample, ClipperPhonePreview,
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
  { value: 'auto', label: 'Auto' },
  { value: 'boom', label: 'Boom' },
  { value: 'stamp', label: 'Stamp' },
  { value: 'bw', label: 'Hitam-putih (BW)' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'glitch', label: 'Glitch' },
  { value: 'rewind', label: 'Rewind' },
]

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
  candidate, selected, clipPrice, freeUnlimited, disabled, renderState, sourceUrl, onToggle, onRender, onPreview, isPreview,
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
          <button
            type="button"
            onClick={() => onPreview(candidate.id)}
            aria-pressed={isPreview}
            className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium hover:underline ${isPreview ? 'text-primary' : 'text-muted-foreground'}`}
          >
            <Play className="h-3 w-3" /> {isPreview ? 'Sedang dipratinjau' : 'Pratinjau tampilan'}
          </button>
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
    captionStyle: (captionEffect || captionAlignment)
      ? {
          preset: captionStyle || 'default',
          ...(captionEffect ? { effect: captionEffect } : {}),
          ...(captionAlignment ? { alignment: captionAlignment } : {}),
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
  }), [framing, aspect, captionsOn, captionStyle, captionEffect, captionAlignment, hookOn, hookStyle, hookSeconds, effectsMode, effectsIntensity, effectsAnimation, bgMode, bgColor, bgPrompt, contentType])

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

      {serverKeyBlocked && (
        <div className="mb-5">
          <Banner tone="warning">Layanan Clipper sedang belum siap (kunci server belum diatur admin). Analisis & render dinonaktifkan.</Banner>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Panel kiri: input & opsi */}
        <div className="space-y-4 lg:col-span-5 xl:col-span-4">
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

          <Section title="Tampilan & Render" icon={<Video className="h-4 w-4" />}>
            <p className="mb-3 text-[11px] text-muted-foreground">
              Pilih gayanya seperti di dashboard Cuplik — pratinjau di panel kanan langsung berubah mengikuti pilihanmu. Baru setelah cocok, klik Render.
            </p>

            {/* ── Subtitle ── */}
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
              <div className={`mt-3 ${captionsOn ? '' : 'opacity-40 pointer-events-none'}`}>
                <Label>Posisi Subtitle</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Posisi subtitle">
                  {[{ value: '', label: 'Auto' }, { value: 'top', label: 'Atas' }, { value: 'middle', label: 'Tengah' }, { value: 'bottom', label: 'Bawah' }].map((o) => (
                    <button
                      key={o.value || 'auto'}
                      type="button"
                      aria-pressed={captionAlignment === o.value}
                      disabled={analyzing}
                      onClick={() => setCaptionAlignment(o.value)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${captionAlignment === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>

                <Label className="mt-4 block">Gaya Subtitle — contohnya bisa diklik</Label>
                <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Gaya subtitle">
                  {CAPTION_PRESETS.map((o) => {
                    const on = captionStyle === o.value
                    return (
                      <button
                        key={o.value || 'auto'}
                        type="button"
                        aria-pressed={on}
                        aria-label={`Gaya subtitle ${o.label}`}
                        disabled={analyzing}
                        onClick={() => setCaptionStyle(o.value)}
                        className={`rounded-xl border p-1.5 text-left transition disabled:opacity-50 ${on ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                      >
                        <span className="grid h-14 place-items-center overflow-hidden rounded-lg bg-gradient-to-b from-[#3a2a24] to-[#17100e] px-1">
                          <CaptionSample preset={o.value} effect="" text="dapet 1M views" size="sm" loopKey={`tile-${o.value}`} />
                        </span>
                        <span className="mt-1 block truncate text-center text-[11px] font-semibold">{o.label}</span>
                      </button>
                    )
                  })}
                </div>

                <Label className="mt-4 block">Animasi Subtitle — geraknya bisa dilihat</Label>
                <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Animasi subtitle">
                  {CAPTION_EFFECTS.map((o) => {
                    const on = captionEffect === o.value
                    return (
                      <button
                        key={o.value || 'follow'}
                        type="button"
                        aria-pressed={on}
                        aria-label={`Animasi subtitle ${o.label}`}
                        disabled={analyzing}
                        onClick={() => setCaptionEffect(o.value)}
                        className={`rounded-xl border p-1.5 text-left transition disabled:opacity-50 ${on ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                      >
                        <span className="grid h-12 place-items-center overflow-hidden rounded-lg bg-gradient-to-b from-[#3a2a24] to-[#17100e] px-1">
                          <CaptionSample preset={captionStyle} effect={o.value} text={o.value ? o.label : 'Timbul'} size="sm" loopKey={`fx-${o.value}-${captionStyle}`} />
                        </span>
                        <span className="mt-1 block truncate text-center text-[11px] font-semibold">{o.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* ── Hook ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">Hook Pembuka</p>
                  <p className="text-[11px] text-muted-foreground">Potongan paling seru diputar duluan di awal klip — penonton berhenti scroll.</p>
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
                <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Gaya hook">
                  {HOOK_STYLE_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={hookStyle === o.value}
                      disabled={analyzing || !hookOn}
                      onClick={() => setHookStyle(o.value)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${hookStyle === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <Label htmlFor="clipper-hook-seconds" className="mt-3 block">Durasi Hook — {hookSeconds} detik</Label>
                <input
                  id="clipper-hook-seconds"
                  type="range"
                  min={2}
                  max={5}
                  step={1}
                  value={hookSeconds}
                  onChange={(e) => setHookSeconds(Number(e.target.value))}
                  disabled={analyzing || !hookOn}
                  className="mt-1 w-full accent-primary"
                  aria-label="Durasi hook dalam detik"
                />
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

            {/* ── Rasio & Layout ── */}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3">
              <p className="text-sm font-bold">Rasio Aspek &amp; Layout</p>
              <Label className="mt-2 block">Rasio Aspek</Label>
              <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Rasio aspek">
                {[
                  { value: '9:16', label: '9:16 Vertikal', box: 'aspect-[9/16] h-12' },
                  { value: '1:1', label: '1:1 Kotak', box: 'aspect-square h-12' },
                  { value: '16:9', label: '16:9 Lanskap', box: 'aspect-video h-12' },
                ].map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={aspect === o.value}
                    disabled={analyzing}
                    onClick={() => setAspect(o.value)}
                    className={`rounded-xl border p-2 text-center transition disabled:opacity-50 ${aspect === o.value ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                  >
                    <span className="mx-auto block w-fit">
                      <span className={`block rounded border-2 ${aspect === o.value ? 'border-primary bg-primary/25' : 'border-muted-foreground/50 bg-surface'} ${o.box}`} style={{ width: o.value === '9:16' ? 28 : o.value === '1:1' ? 44 : 56 }} aria-hidden="true" />
                    </span>
                    <span className="mt-1 block text-[11px] font-semibold">{o.label}</span>
                  </button>
                ))}
              </div>
              <Label className="mt-3 block">Layout</Label>
              <div className="mt-1.5 grid grid-cols-4 gap-2" role="group" aria-label="Layout render">
                {[
                  { value: '', label: 'Auto' },
                  { value: 'face', label: 'Wajah' },
                  { value: 'split', label: 'Split' },
                  { value: 'screencast', label: 'Screencast' },
                ].map((o) => (
                  <button
                    key={o.value || 'auto'}
                    type="button"
                    aria-pressed={framing === o.value}
                    disabled={analyzing}
                    onClick={() => setFraming(o.value)}
                    className={`rounded-xl border p-2 text-center transition disabled:opacity-50 ${framing === o.value ? 'border-primary ring-2 ring-primary/50 bg-primary/10' : 'border-border bg-card hover:border-primary/60'}`}
                  >
                    <span className="relative mx-auto block h-10 w-9 overflow-hidden rounded border border-muted-foreground/50 bg-gradient-to-b from-zinc-700 to-zinc-900" aria-hidden="true">
                      {(o.value === 'face' || o.value === '') && <span className="absolute left-1/2 top-2 h-4 w-4 -translate-x-1/2 rounded-full border border-dashed border-white/70" />}
                      {o.value === 'split' && <><span className="absolute inset-y-0 left-0 w-1/2 bg-sky-500/40" /><span className="absolute inset-y-0 right-0 w-1/2 bg-amber-500/40" /></>}
                      {o.value === 'screencast' && <span className="absolute inset-x-1.5 top-2 bottom-3 rounded-sm border border-cyan-300 bg-cyan-400/20" />}
                    </span>
                    <span className="mt-1 block text-[11px] font-semibold">{o.label}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">Tipe konten render mengikuti pilihan di Langkah 1: <span className="font-semibold text-foreground">{contentTypeLabel(contentType)}</span>.</p>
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
            <Section title="Pratinjau Render" icon={<Play className="h-4 w-4" />}>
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
                />
                <div className="mt-3 flex flex-wrap justify-center gap-1.5" aria-live="polite">
                  <Badge variant="secondary">{aspect} · {framing ? ({ face: 'Wajah', split: 'Split', screencast: 'Screencast', auto: 'Auto' } as Record<string, string>)[framing] || framing : 'Layout Auto'}</Badge>
                  <Badge variant="outline">{presetLabel}{captionEffect ? ` + ${effectLabel}` : ''}</Badge>
                  <Badge variant="outline">{contentTypeLabel(contentType)}</Badge>
                  {hookOn && <Badge variant="warning">Hook {hookSeconds}s · {hookStyle}</Badge>}
                  {effectsMode !== 'off' && <Badge variant="secondary">Efek AI {effectsMode} · {effectsIntensity}</Badge>}
                  {bgMode !== 'original' && <Badge variant="outline">Background {bgMode}</Badge>}
                </div>
                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                  {candidates.length > 0
                    ? 'Klik “Pratinjau tampilan” pada kandidat untuk melihat teks & gambarnya di sini.'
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
            <Section title="Hasil Render" icon={<Video className="h-4 w-4" />}>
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
    </PageContent>
  )
}
