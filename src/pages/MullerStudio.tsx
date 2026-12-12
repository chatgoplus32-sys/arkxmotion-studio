import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, Textarea, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import {
  normalizeMullerModels, mullerModelMeta, mullerTaskId, mullerOutputUrl, mullerStatus, mullerError,
  mullerModels, mullerCreateTask, mullerTask, mullerWallet, mullerDeduct, mullerRefund, mullerProgress, mullerBiaya, type MullerModel,
} from '@/lib/muller'
import { Sparkles, Loader2, Download, Play, Video, Image as ImageIcon, Music, AlertTriangle, KeyRound, RefreshCw } from 'lucide-react'

const ASPEK = ['9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2', '21:9']
const RESOLUSI = ['720p', '1080p', '1k', '2k', '4k']

interface TaskState { id: string; status: string; url?: string; error?: string; progress?: string; cost?: number; refunded?: number }

export default function MullerStudioPage() {
  const token = useAuthStore((s) => s.token)

  const [models, setModels] = useState<MullerModel[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [modelId, setModelId] = useState('')

  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState('')
  const [duration, setDuration] = useState('')
  const [mediaSeconds, setMediaSeconds] = useState('')
  const [resolution, setResolution] = useState('')
  const [aspect, setAspect] = useState('9:16')
  const [images, setImages] = useState('')
  const [videos, setVideos] = useState('')
  const [audios, setAudios] = useState('')

  const [task, setTask] = useState<TaskState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saldo, setSaldo] = useState<number | null>(null)
  const [dipotong, setDipotong] = useState<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const model = useMemo(() => models.find((m) => m.id === modelId) || null, [models, modelId])
  const meta = useMemo(() => mullerModelMeta(model), [model])

  const muatModels = useCallback(async () => {
    if (!token) return
    setModelsLoading(true); setModelsError(null)
    try {
      const data = await mullerModels('')
      const list = normalizeMullerModels(data)
      setModels(list)
      setModelId((prev) => (list.some((m) => m.id === prev) ? prev : list[0]?.id || ''))
    } catch (e: any) { setModelsError(e?.message || 'Gagal memuat model') } finally { setModelsLoading(false) }
  }, [token])

  useEffect(() => { void muatModels() }, [muatModels])
  useEffect(() => {
    if (!token) return
    void mullerWallet(token).then((w) => setSaldo(Number(w.balance) || 0)).catch(() => setSaldo(null))
  }, [token])
  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current) }, [])

  // Opsi mengikuti model yang dipilih.
  useEffect(() => {
    setMode((m) => (meta.modes.includes(m) ? m : meta.modes[0] || ''))
    setDuration((d) => (meta.durations.length === 0 ? d : meta.durations.includes(Number(d)) ? d : String(meta.durations[0])))
    setResolution((r) => (meta.resolutions.length === 0 ? r : meta.resolutions.includes(r) ? r : meta.resolutions[0]))
    setAspect((a) => (meta.aspects.length === 0 ? a : meta.aspects.includes(a) ? a : meta.aspects[0]))
  }, [meta])

  const barisUrl = (v: string) => v.split('\n').map((x) => x.trim()).filter((x) => /^https?:\/\//i.test(x))

  const mulai = async () => {
    if (!token || busy || !model) return
    // Aturan media per model dari GET /models (foto min/maks, video/suara wajib).
    const imCount = barisUrl(images).length, viCount = barisUrl(videos).length, auCount = barisUrl(audios).length
    if (meta.images.min > 0 && imCount < meta.images.min) { setError(`Model ini wajib minimal ${meta.images.min} foto.`); return }
    if (meta.images.max > 0 && imCount > meta.images.max) { setError(`Model ini maksimal ${meta.images.max} foto (sekarang ${imCount}).`); return }
    if (meta.video.required && viCount === 0) { setError('Model ini wajib video referensi.'); return }
    if (meta.audio.required && auCount === 0) { setError('Model ini wajib audio referensi.'); return }
    setBusy(true); setError(null); setTask(null)
    let usageId: number | null = null
    try {
      const body: Record<string, unknown> = { model: model.id, prompt: prompt.trim() }
      if (mode) body.mode = mode
      if (duration) body.duration = Number(duration)
      if (resolution) body.resolution = resolution
      if (aspect) body.aspect_ratio = aspect
      const im = barisUrl(images); if (im.length) body.images = im
      // API Muller menerima SATU video dan SATU audio (string), bukan array.
      const vi = barisUrl(videos); if (vi.length) body.video = vi[0]
      const au = barisUrl(audios); if (au.length) body.audio = au[0]
      // Hasil jangan dikirim ke Telegram pemilik key (privasi member).
      body.send_to_telegram = false
      // Potong wallet DULU dari harga live Muller (1 Kredit = Rp1), lalu order
      // membawa tiketnya. Kalau order ditolak pasti, relay mengembalikan saldo.
      const potong = await mullerDeduct(token, {
        model: model.id,
        mode: mode || undefined,
        duration: duration ? Number(duration) : undefined,
        resolution: resolution || undefined,
        mediaSeconds: mediaSeconds ? Number(mediaSeconds) : undefined,
      })
      usageId = potong.usage_id
      setSaldo(potong.balance)
      setDipotong(potong.deducted)
      const data = await mullerCreateTask('', body, potong.usage_id)
      const id = mullerTaskId(data)
      if (!id) throw new Error('Muller tidak mengembalikan ID task')
      const biaya = mullerBiaya(data)
      setTask({ id, status: 'processing', cost: biaya.cost || undefined })
      if (typeof data?.balance_after === 'number') setSaldo(data.balance_after)
      let n = 0
      if (timerRef.current) clearInterval(timerRef.current)
      timerRef.current = setInterval(async () => {
        n += 1
        try {
          const st = await mullerTask('', id)
          const status = mullerStatus(st)
          const biaya = mullerBiaya(st)
          setTask({ id, status, url: mullerOutputUrl(st) || undefined, error: status === 'failed' ? mullerError(st) : undefined,
            progress: mullerProgress(st), cost: biaya.cost || undefined, refunded: biaya.refunded || undefined })
          if (status !== 'processing' || n >= 450) { if (timerRef.current) clearInterval(timerRef.current); setBusy(false) }
        } catch (e: any) {
          setError(e?.message || 'Gagal cek status')
        }
      }, 4000)
    } catch (e: any) {
      setError(e?.message || 'Gagal membuat task')
      // Order belum tentu terbentuk → kembalikan tiket supaya saldo tidak hangus.
      if (usageId) await mullerRefund(token, usageId)
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <PageContent>
        <PageHeader eyebrow="ARKX PROVIDER" title="ARKX" highlight="Muller" desc="Video, gambar & alat foto dari Muller AI Open API." />
        <Section>
          <EmptyState
            icon={<KeyRound className="h-8 w-8" />}
            title="Masuk untuk memakai ARKX Muller"
            description="Generate memakai saldo wallet ARKX Muller (harga live Muller, 1 Kredit = Rp1). Masuk dulu, top up saldo di Top Up ARKX Muller, lalu kembali ke sini."
          />
        </Section>
      </PageContent>
    )
  }

  const isVideo = !!task?.url && (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(task.url) || task.url.includes('/video'))

  return (
    <PageContent>
      <PageHeader eyebrow="ARKX PROVIDER" title="ARKX" highlight="Muller"
        desc="Katalog model live Muller AI: video, gambar, dan alat foto. Saldo dipotong dari wallet ARKX Muller sebesar harga live Muller (1 Kredit = Rp1)." />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Section title="Model & prompt" icon={<Sparkles className="h-4 w-4" />}>
            <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
              <span className="text-muted-foreground">Saldo Muller (Kredit) <Link to="/topup/muller" className="ml-1 font-semibold text-primary hover:underline">Top Up</Link></span>
              <span className="text-right">
                <span className="block font-black tabular-nums">{saldo == null ? '—' : saldo.toLocaleString('id-ID')}</span>
                {dipotong != null && <span className="block text-[10px] font-medium text-muted-foreground">terakhir dipotong {dipotong.toLocaleString('id-ID')}</span>}
              </span>
            </div>
            {modelsLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat katalog Muller…</p>}
            {modelsError && (
              <div className="flex items-center gap-2 text-xs text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" /> {modelsError}
                <button type="button" onClick={() => void muatModels()} className="font-bold underline">Coba lagi</button>
              </div>
            )}
            {models.length > 0 && (
              <>
                <Label htmlFor="muller-model">Model ({models.length} tersedia)</Label>
                <Select id="muller-model" className="mt-1.5" value={modelId} onChange={(e) => setModelId(e.target.value)}
                  options={models.map((m) => ({ value: m.id, label: `${m.name || m.id}${m.kind ? ` · ${m.kind}` : ''}` }))} disabled={busy} />
                {model?.kind && <p className="mt-1 text-[11px] text-muted-foreground">Jenis: {model.kind}</p>}
              </>
            )}
            <Label htmlFor="muller-prompt" className="mt-3 block">Prompt</Label>
            <Textarea id="muller-prompt" className="mt-1.5" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Deskripsikan video/gambar yang mau dibuat" disabled={busy} />

            <div className="mt-3 grid grid-cols-2 gap-2">
              {meta.modes.length > 0 && (
                <div className="col-span-2">
                  <Label htmlFor="muller-mode">Mode</Label>
                  <Select id="muller-mode" className="mt-1.5" value={mode} onChange={(e) => setMode(e.target.value)} options={meta.modes.map((m) => ({ value: m, label: m }))} disabled={busy} />
                </div>
              )}
              <div>
                <Label htmlFor="muller-aspect">Rasio</Label>
                <Select id="muller-aspect" className="mt-1.5" value={aspect} onChange={(e) => setAspect(e.target.value)} options={(meta.aspects.length ? meta.aspects : ASPEK).map((a) => ({ value: a, label: a }))} disabled={busy} />
              </div>
              <div>
                <Label htmlFor="muller-res">Resolusi</Label>
                <Select id="muller-res" className="mt-1.5" value={resolution} onChange={(e) => setResolution(e.target.value)} options={[{ value: '', label: 'Bawaan' }, ...(meta.resolutions.length ? meta.resolutions : RESOLUSI).map((r) => ({ value: r, label: r }))]} disabled={busy} />
              </div>
              <div className="col-span-2">
                <Label htmlFor="muller-media-sec" hint="Untuk model per detik (Muller Motion/Lipsync)">Durasi media acuan (detik)</Label>
                <Input id="muller-media-sec" type="number" min={1} max={600} value={mediaSeconds} onChange={(e) => setMediaSeconds(e.target.value)} placeholder="mis. 12" className="mt-1.5 tabular-nums" disabled={busy} />
              </div>
              <div className="col-span-2">
                <Label htmlFor="muller-duration">Durasi (detik)</Label>
                {meta.durations.length ? (
                  <Select id="muller-duration" className="mt-1.5" value={duration} onChange={(e) => setDuration(e.target.value)} options={meta.durations.map((d) => ({ value: String(d), label: `${d} dtk` }))} disabled={busy} />
                ) : (
                  <Input id="muller-duration" type="number" min={1} max={60} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="Bawaan model" className="mt-1.5 tabular-nums" disabled={busy} />
                )}
              </div>
            </div>
          </Section>

          <Section title="Media referensi (URL)" icon={<ImageIcon className="h-4 w-4" />}>
            <p className="mb-2 text-[11px] text-muted-foreground">Satu URL publik per baris. Kosongkan kalau model tidak butuh media.</p>
            <Label htmlFor="muller-images" className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" /> Foto</Label>
            <Textarea id="muller-images" className="mt-1" rows={2} value={images} onChange={(e) => setImages(e.target.value)} placeholder="https://…/foto.jpg" disabled={busy} />
            <Label htmlFor="muller-videos" className="mt-2 flex items-center gap-1.5"><Video className="h-3.5 w-3.5" /> Video</Label>
            <Textarea id="muller-videos" className="mt-1" rows={2} value={videos} onChange={(e) => setVideos(e.target.value)} placeholder="https://…/video.mp4" disabled={busy} />
            <Label htmlFor="muller-audios" className="mt-2 flex items-center gap-1.5"><Music className="h-3.5 w-3.5" /> Audio</Label>
            <Textarea id="muller-audios" className="mt-1" rows={2} value={audios} onChange={(e) => setAudios(e.target.value)} placeholder="https://…/suara.mp3" disabled={busy} />
          </Section>

          <Button onClick={() => void mulai()} disabled={busy || !model} loading={busy} className="min-h-[44px] w-full">
            <Sparkles className="h-4 w-4" /> {busy ? 'Memproses…' : 'Generate'}
          </Button>
          {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
        </div>

        <div className="xl:col-span-7">
          <Section title="Hasil" icon={<Video className="h-4 w-4" />}>
            {!task ? (
              <EmptyState icon={<Video className="h-8 w-8" />} title="Belum ada hasil" description="Pilih model, isi prompt, lalu Generate. Proses berjalan di server Muller dan status dicek otomatis." />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={task.status === 'success' ? 'success' : task.status === 'failed' ? 'destructive' : 'warning'}>{task.status}</Badge>
                  <span className="font-mono text-[11px] text-muted-foreground">{task.id}</span>
                  {task.status === 'processing' && <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><RefreshCw className="h-3 w-3 animate-spin" /> {task.progress || 'dicek tiap 4 dtk'}</span>}
                </div>
                {(task.cost != null || task.refunded != null) && (
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    Biaya: {task.cost?.toLocaleString('id-ID') ?? '0'} Kredit{task.refunded ? ` · dikembalikan ${task.refunded.toLocaleString('id-ID')} Kredit` : ''}
                  </p>
                )}
                {task.url && (isVideo ? (
                  <video src={task.url} controls playsInline className="max-h-[520px] w-full rounded-xl bg-black" />
                ) : (
                  <img src={task.url} alt="Hasil Muller" className="max-h-[520px] w-full rounded-xl object-contain" />
                ))}
                {task.url && (
                  <div className="flex flex-wrap gap-2">
                    <a href={task.url} download target="_blank" rel="noreferrer"><Button size="sm" className="min-h-[40px]"><Download className="h-4 w-4" /> Unduh hasil</Button></a>
                    <a href={task.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><Play className="h-3.5 w-3.5" /> Buka tab baru</a>
                  </div>
                )}
                {task.error && <p className="text-xs text-destructive">{task.error}</p>}
                {task.status === 'processing' && !task.url && <p className="text-sm text-muted-foreground">Sedang diproses Muller AI. Hasil muncul otomatis saat selesai; URL hasil Muller berlaku 7 hari.</p>}
              </div>
            )}
          </Section>
        </div>
      </div>
    </PageContent>
  )
}
