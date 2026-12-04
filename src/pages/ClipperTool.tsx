import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, Checkbox, ProgressBar, EmptyState } from '@/components/ui'
import {
  Scissors, Link2, Sparkles, Download, ExternalLink, Wallet,
  CheckCircle2, AlertTriangle, Video, Loader2, Infinity as InfinityIcon,
} from 'lucide-react'
import { formatRp } from '@/lib/payment'
import { useAuthStore } from '@/stores/authStore'
import {
  analyzeClipperVideo, pollClipperPlan, renderClipperClip, renderClipperBatch,
  pollClipperRender, clipperErrorMessage, clipperDownloadUrl, ClipperApiError,
  type ClipperPlan, type ClipperCandidate, type ClipperRender,
} from '@/lib/clipper'
import { useClipperWallet, formatClipperWib } from '@/lib/clipperWallet'

const CONTENT_TYPES = [
  { value: '', label: 'Otomatis (deteksi AI)' },
  { value: 'podcast', label: 'Podcast / Talkshow' },
  { value: 'education', label: 'Edukasi' },
  { value: 'entertainment', label: 'Hiburan' },
  { value: 'vlog', label: 'Vlog' },
  { value: 'product', label: 'Produk / Review' },
]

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

function CandidateCard({
  candidate, selected, clipPrice, freeUnlimited, disabled, renderState, onToggle, onRender,
}: {
  candidate: ClipperCandidate
  selected: boolean
  clipPrice: number
  freeUnlimited: boolean
  disabled: boolean
  renderState?: ClipperRender
  onToggle: (id: string) => void
  onRender: (c: ClipperCandidate) => void
}) {
  const [imgError, setImgError] = useState(false)
  const rendering = renderState && (renderState.status === 'queued' || renderState.status === 'running')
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
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-semibold">{candidate.title || `Kandidat ${candidate.id}`}</p>
        {candidate.reason && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{candidate.reason}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Badge variant="default" className="tabular-nums">Skor {candidate.score ?? '—'}</Badge>
          <Badge variant="secondary" className="tabular-nums">{formatDuration(candidate.durationSeconds)}</Badge>
          <Badge variant="outline" className="tabular-nums">
            {freeUnlimited ? 'Gratis (Unlimited)' : formatRp(clipPrice)}
          </Badge>
          {candidate.startSeconds !== undefined && (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {Math.floor(candidate.startSeconds / 60)}:{String(Math.round(candidate.startSeconds % 60)).padStart(2, '0')}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center sm:items-start">
        <Button
          size="sm"
          variant={renderState?.status === 'done' ? 'outline' : 'default'}
          disabled={disabled || rendering}
          loading={rendering}
          onClick={() => onRender(candidate)}
          className="min-h-[40px] w-full sm:w-auto"
        >
          {rendering ? 'Merender…' : renderState?.status === 'done' ? 'Render Ulang' : 'Render Klip'}
        </Button>
      </div>
    </div>
  )
}

function RenderResultCard({ render, onRecreate }: { render: ClipperRender; onRecreate: (candidateId: string) => void }) {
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
        </div>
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

  const [analyzing, setAnalyzing] = useState(false)
  const [plan, setPlan] = useState<ClipperPlan | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [renders, setRenders] = useState<Record<string, ClipperRender>>({})
  const [candidateRender, setCandidateRender] = useState<Record<string, string>>({})
  const [batchedCandidates, setBatchedCandidates] = useState<string[]>([])
  const [renderNotice, setRenderNotice] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])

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
    async (initial: ClipperRender) => {
      pushRender(initial)
      if (initial.candidateId) setCandidateRender((prev) => ({ ...prev, [initial.candidateId!]: initial.id }))
      try {
        const final = await pollClipperRender(token!, initial.id, {
          signal: abortRef.current?.signal,
          onUpdate: (r) => pushRender(r),
        })
        pushRender(final)
        if (final.status === 'failed') setRenderNotice('Render gagal — saldo otomatis dikembalikan.')
        reloadWallet()
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setRenderNotice(clipperErrorMessage(err))
        pushRender({ ...initial, status: 'failed', error: clipperErrorMessage(err) })
      }
    },
    [token, pushRender, reloadWallet],
  )

  const runAnalysis = useCallback(async () => {
    if (!token) return
    const trimmed = url.trim()
    if (!trimmed) {
      setError('Tempel link video dulu (YouTube, TikTok, IG, FB, atau Threads).')
      return
    }
    abortRef.current?.abort()
    abortRef.current = new AbortController()
    setAnalyzing(true)
    setError(null)
    setPlan(null)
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
        categories: categories.trim() || undefined,
      })
      setPlan(created)
      const final = await pollClipperPlan(token, created.id, {
        signal: abortRef.current.signal,
        onUpdate: (p) => setPlan(p),
      })
      setPlan(final)
      if (final.status === 'error') setError(clipperErrorMessage(new ClipperApiError(final.error || 'Analisis gagal', { status: 400, code: final.errorCode || undefined })))
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(clipperErrorMessage(err))
    }
    setAnalyzing(false)
  }, [token, url, targetClips, minSeconds, maxSeconds, contentType, categories])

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
    async (candidate: ClipperCandidate) => {
      if (!token || !plan || serverKeyBlocked) return
      setRenderNotice(null)
      setError(null)
      abortRef.current = abortRef.current ?? new AbortController()
      try {
        const created = await renderClipperClip(token, plan.id, candidate.id)
        await trackRender({ ...created, candidateId: candidate.id })
      } catch (err) {
        const message = clipperErrorMessage(err)
        setRenderNotice(message)
        if (err instanceof ClipperApiError && err.code === 'clipper_insufficient_balance') reloadWallet()
      }
    },
    [token, plan, serverKeyBlocked, trackRender, reloadWallet],
  )

  const renderSelected = useCallback(async () => {
    if (!token || !plan || selectedIds.length === 0) return
    setRenderNotice(null)
    setError(null)
    abortRef.current = abortRef.current ?? new AbortController()
    const ids = selectedIds
    setBatchedCandidates(ids)
    try {
      const result = await renderClipperBatch(token, plan.id, ids)
      const done = result.data ?? []
      if (done.length === 0) {
        const first = result.errors?.[0]?.error
        setRenderNotice(first?.message || first?.code ? clipperErrorMessage(new ClipperApiError(first?.message || '', { status: 400, code: first?.code })) : 'Tidak ada klip yang berhasil dimulai.')
        reloadWallet()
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
      await Promise.all(done.map((r) => trackRender(r)))
    } catch (err) {
      setRenderNotice(clipperErrorMessage(err))
      if (err instanceof ClipperApiError && err.code === 'clipper_insufficient_balance') reloadWallet()
    }
  }, [token, plan, selectedIds, pushRender, trackRender, reloadWallet])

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
                  placeholder="mis. bisnis, motivasi, edukasi"
                  className="mt-1.5"
                  disabled={analyzing}
                />
              </div>
            </div>

            <Button onClick={runAnalysis} disabled={analyzing || serverKeyBlocked} loading={analyzing} className="mt-4 min-h-[44px] w-full">
              {analyzing ? 'Menganalisis video…' : '✨ Analisis Video (Gratis)'}
            </Button>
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
              </div>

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
                  <RenderResultCard key={r.id} render={r} onRecreate={(cid) => {
                    const c = candidates.find((x) => x.id === cid)
                    if (c) renderOne(c)
                  }} />
                ))}
              </div>
            </Section>
          )}
        </div>
      </div>
    </PageContent>
  )
}
