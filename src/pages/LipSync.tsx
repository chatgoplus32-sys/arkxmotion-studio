// ─── Lip Sync (ARKX Muller) ─────────────────────────────────────────────────
// Halaman khusus menu Lip Sync: foto wajah + audio → video berbicara.
// Model & tarif dibaca live dari katalog Muller (kategori lipsync); saldo
// wallet ARKX Muller dipotong per detik audio sebesar harga live Muller.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, Textarea, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { uploadBlobToCdn } from '@/lib/cdn'
import { addResult, persistResultToR2 } from '@/lib/backgroundTasks'
import {
  normalizeMullerModels, mullerKategori, mullerTersedia, mullerModes, mullerModeMeta,
  mullerModelMeta, mullerVariantPrice, mullerTaskId, mullerBiaya,
  mullerModels, mullerCreateTask, pollMullerTask, mullerWallet, mullerDeduct, mullerRefund,
  deteksiDurasiMedia, type MullerModel,
} from '@/lib/muller'
import { Sparkles, Loader2, Download, Video, Music, AlertTriangle, RefreshCw } from 'lucide-react'
import {
  buildUniverseAiPayload, formatUniverseAiRupiah, getUniverseAiParsed, pollUniverseAiStatus,
  submitUniverseAiGeneration, universeAiComboPrice, UniverseAiJobFailed, UniverseAiSubmitError,
} from '@/lib/universeai'
import { chargeUniverseAiWallet, fetchUniverseAiWallet, refundUniverseAiWallet } from '@/lib/universeaiWallet'
import { useProviderPricing } from '@/lib/effectivePricing'

interface TaskState {
  id: string
  status: 'processing' | 'success' | 'failed'
  url?: string
  error?: string
  progress?: string
  cost?: number
  refunded?: number
}

export default function LipSyncPage() {
  const token = useAuthStore((s) => s.token)
  useProviderPricing() // harga efektif LipSync V2 mengikuti sinkron API
  const [providerTab, setProviderTab] = useState<'muller' | 'universeai'>('muller')
  const [uaSaldo, setUaSaldo] = useState<number | null>(null)
  const uaParsed = getUniverseAiParsed('ua:lipsync_v2:lipsync')
  const uaPrice = universeAiComboPrice('lipsync_v2', 'lipsync', 'Ikut audio (maks 30 detik)', '1080p') ?? 5400
  const [catalog, setCatalog] = useState<MullerModel[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [modelId, setModelId] = useState('')
  const model = useMemo(() => catalog.find((m) => m.id === modelId) || null, [catalog, modelId])
  const meta = useMemo(() => mullerModelMeta(model), [model])
  const [mode, setMode] = useState('')
  const modeMeta = useMemo(() => mullerModeMeta(model, mode || undefined), [model, mode])
  const modes = useMemo(() => mullerModes(model), [model])
  const [aspect, setAspect] = useState('')
  const [prompt, setPrompt] = useState('')
  const [foto, setFoto] = useState<{ file: File; url: string } | null>(null)
  const [audio, setAudio] = useState<{ file: File; url: string } | null>(null)
  const [audioDetik, setAudioDetik] = useState('')
  const [saldo, setSaldo] = useState<number | null>(null)
  const [dipotong, setDipotong] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [task, setTask] = useState<TaskState | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const muatKatalog = useCallback(async () => {
    if (!token) return
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      const data = await mullerModels('')
      const list = normalizeMullerModels(data).filter((m) => mullerTersedia(m) && mullerKategori(m) === 'lipsync')
      setCatalog(list)
      setModelId((prev) => (list.some((m) => m.id === prev) ? prev : list[0]?.id || ''))
    } catch (e: any) {
      setCatalogError(e?.message || 'Gagal memuat model lip-sync')
    } finally {
      setCatalogLoading(false)
    }
  }, [token])

  useEffect(() => { void muatKatalog() }, [muatKatalog])

  useEffect(() => {
    if (!token) return
    void mullerWallet(token).then((w) => setSaldo(Number(w.balance) || 0)).catch(() => setSaldo(null))
    void fetchUniverseAiWallet(token).then((w) => setUaSaldo(w?.balance ?? null)).catch(() => setUaSaldo(null))
  }, [token])

  // Ganti model: mode/aspek ikut default katalog, media dikosongkan.
  useEffect(() => {
    if (!model) return
    const ms = mullerModes(model)
    const want = typeof model.raw.default_mode === 'string' ? model.raw.default_mode : ms[0]?.mode || ''
    setMode((prev) => (ms.some((x) => x.mode === prev) ? prev : want))
    setAspect((prev) => (meta.aspects.includes(prev) ? prev : ''))
    setFoto(null)
    setAudio(null)
    setAudioDetik('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.id])

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current) }, [])

  const perDetik = String(model?.raw?.billing || '') === 'per_second'
  const tarif = model ? mullerVariantPrice(model, modeMeta?.mode) : 0
  const detik = Math.floor(Number(audioDetik) || 0)
  const estimasi = perDetik && tarif > 0 ? tarif * Math.max(detik, Number(model?.raw?.min_billable_seconds) || 5) : tarif
  const maxAudioDetik = modeMeta?.audio.maxSeconds || 0

  const pilihFoto = (file: File | undefined) => {
    if (!file) return
    setFoto({ file, url: URL.createObjectURL(file) })
  }
  const pilihAudio = async (file: File | undefined) => {
    if (!file) return
    setAudio({ file, url: URL.createObjectURL(file) })
    // Durasi terbaca otomatis dari file — tarif per detik tidak perlu diketik.
    const d = await deteksiDurasiMedia(file)
    if (d != null && Number.isFinite(d)) setAudioDetik(String(Math.floor(d)))
  }

  const mulaiUniverseAi = async () => {
    if (!token || busy || !uaParsed) return
    if (!foto) { setError('Upload foto wajah dulu.'); return }
    if (!audio) { setError('Upload audio (suara/nyanyian) dulu.'); return }
    if (detik > 30) { setError('Audio maksimal 30 detik untuk LipSync V2.'); return }
    setBusy(true)
    setError(null)
    setTask(null)
    let batchId: string | null = null
    try {
      const upFoto = await uploadBlobToCdn(foto.file, foto.file.name)
      if (!upFoto?.ok || !upFoto.url) throw new Error(upFoto?.error || 'Upload foto gagal')
      const upAudio = await uploadBlobToCdn(audio.file, audio.file.name)
      if (!upAudio?.ok || !upAudio.url) throw new Error(upAudio?.error || 'Upload audio gagal')
      const built = buildUniverseAiPayload(uaParsed, {
        prompt: prompt.trim() || undefined,
        imageUrls: [upFoto.url],
        audioUrl: upAudio.url,
        aspectRatio: aspect || undefined,
      })
      const charge = await chargeUniverseAiWallet(token, built.comboKey, 1, undefined, built.price)
      batchId = charge.batchId
      setUaSaldo(charge.balance)
      setDipotong(charge.deducted)
      const submitted = await submitUniverseAiGeneration(built.payload, charge.usageId ?? null)
      setTask({ id: submitted.taskId, status: 'processing', cost: charge.deducted })
      const { url } = await pollUniverseAiStatus(submitted.taskId, {
        onStatus: (text) => setTask((t) => (t ? { ...t, progress: text } : t)),
      })
      setTask({ id: submitted.taskId, status: 'success', url, cost: charge.deducted })
      addResult({
        id: `lipsync-universeai-${submitted.taskId}`, url, prompt: prompt.trim() || '(lip sync)',
        date: new Date().toISOString(), page: 'lip-sync', provider: 'universeai', model: 'LipSync V2 (ARKX Studio)',
      }, { notify: false })
      persistResultToR2(`lipsync-universeai-${submitted.taskId}`, url)
    } catch (e: any) {
      if (batchId && (e instanceof UniverseAiJobFailed || (e instanceof UniverseAiSubmitError && e.beforeTask))) {
        const refunded = await refundUniverseAiWallet(token, { batch_id: batchId })
        if (refunded != null) setUaSaldo(refunded)
      }
      setTask((t) => (t ? { ...t, status: 'failed', error: e?.message || 'Gagal' } : { id: '-', status: 'failed', error: e?.message || 'Gagal' }))
      setError(e?.message || 'Gagal membuat lip sync')
    } finally {
      setBusy(false)
    }
  }

  // Generate Lagi = form baru: prompt + foto + audio dikosongkan
  // (provider/model tetap), hasil sebelumnya tetap di Hasil Saya.
  const generateLagiFormBaru = () => {
    if (busy) return
    if (foto?.url.startsWith('blob:')) URL.revokeObjectURL(foto.url)
    if (audio?.url.startsWith('blob:')) URL.revokeObjectURL(audio.url)
    setPrompt(''); setFoto(null); setAudio(null); setAudioDetik('')
    setTask(null); setError(null); setDipotong(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const mulai = async () => {
    if (!token || busy || !model || !modeMeta) return
    if (modeMeta.images.min > 0 && !foto) { setError('Upload foto wajah dulu.'); return }
    if (modeMeta.audio.required && !audio) { setError('Upload audio (suara/nyanyian) dulu.'); return }
    if (modeMeta.prompt === 'required' && !prompt.trim()) { setError('Isi prompt dulu.'); return }
    if (perDetik && !audio) { setError('Upload audio dulu — model ini ditagih per detik audio dan durasinya dibaca server dari file yang diunggah.'); return }
    if (maxAudioDetik > 0 && detik > maxAudioDetik) { setError(`Audio maksimal ${maxAudioDetik} detik untuk mode ini.`); return }
    setBusy(true)
    setError(null)
    setTask(null)
    let usageId: number | null = null
    try {
      const upFoto = foto ? await uploadBlobToCdn(foto.file, foto.file.name) : null
      if (foto && (!upFoto?.ok || !upFoto.url)) throw new Error(upFoto?.error || 'Upload foto gagal')
      const upAudio = audio ? await uploadBlobToCdn(audio.file, audio.file.name) : null
      if (audio && (!upAudio?.ok || !upAudio.url)) throw new Error(upAudio?.error || 'Upload audio gagal')

      const body: Record<string, unknown> = { model: model.id, mode: modeMeta.mode, send_to_telegram: false }
      if (upFoto?.url) body.images = [upFoto.url]
      if (upAudio?.url) body.audio = upAudio.url
      if (aspect) body.aspect_ratio = aspect
      if (modeMeta.prompt !== 'not_used' && prompt.trim()) body.prompt = prompt.trim()

      // Per detik: server mengukur durasi dari URL audio terunggah ini;
      // angka detik lokal hanya estimasi tampilan, tidak ikut ditagih.
      const potong = await mullerDeduct(token, { model: model.id, mode: modeMeta.mode, mediaUrl: perDetik ? upAudio?.url : undefined })
      usageId = potong.usage_id
      setSaldo(potong.balance)
      setDipotong(potong.deducted)

      const data = await mullerCreateTask('', body, potong.usage_id)
      const id = mullerTaskId(data)
      if (!id) throw new Error('Muller tidak mengembalikan ID task')
      const biaya = mullerBiaya(data)
      setTask({ id, status: 'processing', cost: biaya.cost || undefined })
      const { url } = await pollMullerTask(id, {
        timeoutMs: 100 * 60_000,
        onStatus: (text) => setTask((t) => (t ? { ...t, progress: text } : t)),
      })
      const selesai = { id, status: 'success' as const, url }
      setTask(selesai)
      addResult({
        id: `lipsync-muller-${id}`, url, prompt: prompt.trim() || '(lip sync)', date: new Date().toISOString(),
        page: 'lip-sync', provider: 'muller', model: model.name || model.id,
      }, { notify: false })
      persistResultToR2(`lipsync-muller-${id}`, url)
    } catch (e: any) {
      const gagalTerminal = !!(e as any)?.mullerRaw
      setTask((t) => (t ? { ...t, status: 'failed', error: e?.message || 'Gagal' } : { id: '-', status: 'failed', error: e?.message || 'Gagal' }))
      setError(gagalTerminal ? null : (e?.message || 'Gagal membuat lip sync'))
      if (usageId) await mullerRefund(token, usageId)
    } finally {
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <PageContent>
        <PageHeader eyebrow="ARKX PROVIDER" title="Lip Sync" highlight="ARKX Muller" desc="Foto wajah berbicara mengikuti audio — model & harga live dari katalog ARKX Muller." />
        <Section>
          <EmptyState
            icon={<Video className="h-8 w-8" />}
            title="Masuk untuk memakai Lip Sync"
            description="Generate memakai saldo wallet ARKX Muller (harga live Muller per detik audio). Masuk dulu, top up saldo, lalu kembali ke sini."
          />
        </Section>
      </PageContent>
    )
  }

  return (
    <PageContent>
      <PageHeader eyebrow="ARKX PROVIDER" title="Lip Sync" highlight={providerTab === 'universeai' ? 'ARKX Studio' : 'ARKX Muller'}
        desc="Upload foto wajah dan audio — gerak bibir disinkronkan ke suara. Pilih provider: ARKX Muller (per detik audio) atau ARKX Studio LipSync V2 (flat per generate, maks 30 detik)." />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Section title="Foto & audio" icon={<Sparkles className="h-4 w-4" />}>
            <div className="mb-3 grid grid-cols-2 gap-2">
              {([['muller', 'ARKX Muller'], ['universeai', 'ARKX Studio']] as const).map(([id, label]) => (
                <button key={id} type="button" disabled={busy} onClick={() => { setProviderTab(id); setError(null) }}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${providerTab === id ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/50'}`}>
                  {label}
                </button>
              ))}
            </div>
            {providerTab === 'universeai' ? (
              <>
                <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
                  <span className="text-muted-foreground">Saldo ARKX Studio <Link to="/topup/universeai" className="ml-1 font-semibold text-primary hover:underline">Top Up</Link></span>
                  <span className="text-right">
                    <span className="block font-black tabular-nums">{uaSaldo == null ? '—' : formatUniverseAiRupiah(uaSaldo)}</span>
                    <span className="block text-[10px] font-medium text-muted-foreground">LipSync V2 1080p · {formatUniverseAiRupiah(uaPrice)}/generate · maks 30 dtk</span>
                  </span>
                </div>
                <Label htmlFor="lipsync-ua-aspect">Aspek Rasio</Label>
                <Select id="lipsync-ua-aspect" className="mt-1.5" value={aspect || '9:16'} onChange={(e) => setAspect(e.target.value)} options={[{ value: '9:16', label: '9:16' }, { value: '16:9', label: '16:9' }]} disabled={busy} />
                <div className="mt-4">
                  <Label className="flex items-center gap-1.5"><Video className="h-3.5 w-3.5" /> Foto wajah (wajib)</Label>
                  {foto ? (
                    <div className="relative mt-1.5 max-w-[240px] overflow-hidden rounded-xl border border-border">
                      <img src={foto.url} alt="Foto wajah" className="w-full" />
                      <div className="flex items-center gap-2 p-2 text-[11px] text-muted-foreground">
                        <span className="flex-1 truncate">{foto.file.name}</span>
                        <button type="button" onClick={() => setFoto(null)} className="font-semibold text-destructive hover:underline" disabled={busy}>Hapus</button>
                      </div>
                    </div>
                  ) : (
                    <label className="mt-1.5 grid cursor-pointer place-items-center rounded-xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center transition hover:border-primary/60">
                      <div><div className="text-2xl">🖼️</div><div className="mt-1 text-sm">Tap untuk upload foto wajah</div></div>
                      <input type="file" accept="image/*" hidden onChange={(e) => { void pilihFoto(e.target.files?.[0]); e.target.value = '' }} />
                    </label>
                  )}
                </div>
                <div className="mt-4">
                  <Label className="flex items-center gap-1.5"><Music className="h-3.5 w-3.5" /> Audio (wajib) — maks 30 detik</Label>
                  {audio ? (
                    <div className="mt-1.5 rounded-xl border border-border bg-card/40 px-3 py-2.5">
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="flex-1 truncate">{audio.file.name}</span>
                        <button type="button" onClick={() => { setAudio(null); setAudioDetik('') }} className="font-semibold text-destructive hover:underline" disabled={busy}>Hapus</button>
                      </div>
                      <audio src={audio.url} controls className="mt-1.5 w-full" />
                    </div>
                  ) : (
                    <label className="mt-1.5 grid cursor-pointer place-items-center rounded-xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center transition hover:border-primary/60">
                      <div><div className="text-2xl">🎵</div><div className="mt-1 text-sm">Tap untuk upload audio</div></div>
                      <input type="file" accept="audio/*" hidden onChange={(e) => { void pilihAudio(e.target.files?.[0]); e.target.value = '' }} />
                    </label>
                  )}
                </div>
                <div className="mt-3">
                  <Label htmlFor="lipsync-ua-prompt">Prompt (opsional)</Label>
                  <Textarea id="lipsync-ua-prompt" className="mt-1.5" rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Catatan tambahan untuk model (bila perlu)" disabled={busy} />
                </div>
                {error && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
                  </div>
                )}
                <Button className="mt-4 w-full" onClick={() => void mulaiUniverseAi()} disabled={busy} loading={busy}>
                  {busy ? 'Memproses di ARKX Studio…' : `Generate Lip Sync · ${formatUniverseAiRupiah(uaPrice)}`}
                </Button>
              </>
            ) : (
            <>
            <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
              <span className="text-muted-foreground">Saldo Muller (Kredit) <Link to="/topup/muller" className="ml-1 font-semibold text-primary hover:underline">Top Up</Link></span>
              <span className="text-right">
                <span className="block font-black tabular-nums">{saldo == null ? '—' : saldo.toLocaleString('id-ID')}</span>
                {dipotong != null && <span className="block text-[10px] font-medium text-muted-foreground">terakhir dipotong {dipotong.toLocaleString('id-ID')}</span>}
              </span>
            </div>

            {catalogLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat model lip-sync…</p>}
            {catalogError && (
              <div className="flex items-center gap-2 text-xs text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" /> {catalogError}
                <button type="button" onClick={() => void muatKatalog()} className="font-bold underline">Coba lagi</button>
              </div>
            )}
            {!catalogLoading && !catalogError && catalog.length === 0 && (
              <p className="text-sm text-muted-foreground">Model lip-sync ARKX Muller sedang tidak tersedia — coba lagi nanti.</p>
            )}

            {catalog.length > 0 && (
              <>
                <Label htmlFor="lipsync-model">Model ({catalog.length} tersedia)</Label>
                <Select
                  id="lipsync-model" className="mt-1.5" value={modelId} onChange={(e) => setModelId(e.target.value)}
                  options={catalog.map((m) => {
                    const r = mullerVariantPrice(m, mullerModeMeta(m)?.mode)
                    return { value: m.id, label: `${m.name || m.id}${r ? ` — ${String(m.raw.billing || '') === 'per_second' ? `${r.toLocaleString('id-ID')}/detik` : `${r.toLocaleString('id-ID')}/video`}` : ''}` }
                  })}
                  disabled={busy}
                />

                {modes.length > 1 && (
                  <>
                    <Label htmlFor="lipsync-mode" className="mt-3 block">Mode</Label>
                    <Select id="lipsync-mode" className="mt-1.5" value={modeMeta?.mode || ''} onChange={(e) => setMode(e.target.value)} options={modes.map((m) => ({ value: m.mode, label: m.label }))} disabled={busy} />
                  </>
                )}

                {meta.aspects.length > 1 && (
                  <>
                    <Label htmlFor="lipsync-aspect" className="mt-3 block">Aspek Rasio</Label>
                    <Select id="lipsync-aspect" className="mt-1.5" value={aspect} onChange={(e) => setAspect(e.target.value)} options={[{ value: '', label: 'Original (ikut foto)' }, ...meta.aspects.filter((a) => a !== 'original').map((a) => ({ value: a, label: a }))]} disabled={busy} />
                  </>
                )}

                <div className="mt-4">
                  <Label className="flex items-center gap-1.5"><Video className="h-3.5 w-3.5" /> Foto wajah{modeMeta && modeMeta.images.min > 0 ? ' (wajib)' : ''}</Label>
                  {foto ? (
                    <div className="relative mt-1.5 max-w-[240px] overflow-hidden rounded-xl border border-border">
                      <img src={foto.url} alt="Foto wajah" className="w-full" />
                      <div className="flex items-center gap-2 p-2 text-[11px] text-muted-foreground">
                        <span className="flex-1 truncate">{foto.file.name}</span>
                        <button type="button" onClick={() => setFoto(null)} className="font-semibold text-destructive hover:underline" disabled={busy}>Hapus</button>
                      </div>
                    </div>
                  ) : (
                    <label className="mt-1.5 grid cursor-pointer place-items-center rounded-xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center transition hover:border-primary/60">
                      <div>
                        <div className="text-2xl">🖼️</div>
                        <div className="mt-1 text-sm">Tap untuk upload foto wajah</div>
                        <div className="text-[11px] text-muted-foreground">Wajah jelas menghadap kamera — JPG / PNG / WEBP</div>
                      </div>
                      <input type="file" accept="image/*" hidden onChange={(e) => { void pilihFoto(e.target.files?.[0]); e.target.value = '' }} />
                    </label>
                  )}
                </div>

                <div className="mt-4">
                  <Label className="flex items-center gap-1.5"><Music className="h-3.5 w-3.5" /> Audio{modeMeta?.audio.required ? ' (wajib)' : ''}{maxAudioDetik > 0 ? ` — maks ${maxAudioDetik} detik` : ''}</Label>
                  {audio ? (
                    <div className="mt-1.5 rounded-xl border border-border bg-card/40 px-3 py-2.5">
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="flex-1 truncate">{audio.file.name}</span>
                        <button type="button" onClick={() => { setAudio(null); setAudioDetik('') }} className="font-semibold text-destructive hover:underline" disabled={busy}>Hapus</button>
                      </div>
                      <audio src={audio.url} controls className="mt-1.5 w-full" />
                    </div>
                  ) : (
                    <label className="mt-1.5 grid cursor-pointer place-items-center rounded-xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center transition hover:border-primary/60">
                      <div>
                        <div className="text-2xl">🎵</div>
                        <div className="mt-1 text-sm">Tap untuk upload audio</div>
                        <div className="text-[11px] text-muted-foreground">Suara / nyanyian — MP3 / WAV{maxAudioDetik > 0 ? `, maks ${maxAudioDetik} detik` : ''}</div>
                      </div>
                      <input type="file" accept="audio/*" hidden onChange={(e) => { void pilihAudio(e.target.files?.[0]); e.target.value = '' }} />
                    </label>
                  )}
                </div>

                {perDetik && (
                  <div className="mt-3">
                    <Label htmlFor="lipsync-detik" hint="Estimasi saja — potongan dihitung server dari durasi file audio yang diunggah">Durasi audio (detik)</Label>
                    <Input id="lipsync-detik" type="number" min={1} value={audioDetik} onChange={(e) => setAudioDetik(e.target.value)} placeholder="mis. 12" className="mt-1.5 tabular-nums" disabled={busy} />
                    {tarif > 0 && detik > 0 && (
                      <p className="mt-1 text-[11px] text-muted-foreground">Estimasi potongan: ~{estimasi.toLocaleString('id-ID')} Kredit ({tarif.toLocaleString('id-ID')}/detik × {Math.max(detik, Number(model?.raw?.min_billable_seconds) || 5)} dtk)</p>
                    )}
                  </div>
                )}

                {modeMeta && modeMeta.prompt !== 'not_used' && (
                  <div className="mt-3">
                    <Label htmlFor="lipsync-prompt">Prompt{modeMeta.prompt === 'required' ? ' (wajib)' : ' (opsional)'}</Label>
                    <Textarea id="lipsync-prompt" className="mt-1.5" rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Catatan tambahan untuk model (bila perlu)" disabled={busy} />
                  </div>
                )}

                {model?.raw?.notes && Array.isArray(model.raw.notes) && model.raw.notes.length > 0 && (
                  <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">{String(model.raw.notes[0])}</p>
                )}

                {error && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
                  </div>
                )}

                <Button className="mt-4 w-full" onClick={() => void mulai()} disabled={busy || !model} loading={busy}>
                  {busy ? 'Memproses di ARKX Muller…' : 'Generate Lip Sync'}
                </Button>
              </>
            )}
            </>
            )}
          </Section>
        </div>

        <div className="xl:col-span-7">
          <Section title="Hasil" icon={<Video className="h-4 w-4" />}>
            {!task && (
              <EmptyState icon={<Video className="h-8 w-8" />} title="Belum ada hasil" description="Upload foto wajah dan audio, lalu Generate. Proses berjalan di server Muller dan status dicek otomatis di sini." />
            )}
            {task?.status === 'processing' && (
              <div className="space-y-2 text-sm text-muted-foreground">
                <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> {task.progress || 'Sedang diproses Muller…'}</p>
                <p className="text-[11px]">Task {task.id}</p>
                {task.cost != null && task.cost > 0 && <p className="text-[11px]">Biaya terdeteksi: {task.cost.toLocaleString('id-ID')} Kredit</p>}
              </div>
            )}
            {task?.status === 'failed' && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{task.error || 'Lip sync gagal di provider. Saldo direfund otomatis bila sudah terpotong.'}</span>
              </div>
            )}
            {task?.status === 'success' && task.url && (
              <div className="space-y-3">
                <video src={task.url} controls className="max-h-[520px] w-full rounded-xl bg-black" />
                <div className="flex flex-wrap items-center gap-2">
                  <a href={task.url} target="_blank" rel="noreferrer" download className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90">
                    <Download className="h-3.5 w-3.5" /> Unduh video
                  </a>
                  <button type="button" onClick={generateLagiFormBaru} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700">
                    <Sparkles className="h-3.5 w-3.5" /> Generate Lagi
                  </button>
                  {task.cost != null && task.cost > 0 && <Badge>{task.cost.toLocaleString('id-ID')} Kredit</Badge>}
                  {task.refunded != null && task.refunded > 0 && <Badge>Refund {task.refunded.toLocaleString('id-ID')}</Badge>}
                  <span className="text-[11px] text-muted-foreground">URL hasil Muller berlaku 7 hari — unduh sekarang. Hasil juga tersimpan di Hasil Saya.</span>
                </div>
              </div>
            )}
          </Section>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <RefreshCw className="h-3 w-3" /> Jangan tutup halaman ini selama proses berjalan.
          </p>
        </div>
      </div>
    </PageContent>
  )
}
