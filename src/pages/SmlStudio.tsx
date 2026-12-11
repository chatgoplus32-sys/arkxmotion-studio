import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, Textarea, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { SML_MODEL_PRICES, isSmlModel } from '../../shared/pricing'
import { uploadBlobToCdn } from '@/lib/cdn'
import {
  Sparkles, Loader2, Download, Play, Video, Image as ImageIcon, Music, AlertTriangle, KeyRound, RefreshCw,
} from 'lucide-react'

const API = '/api/public/sml'

interface SmlMediaLimit {
  min: number
  max: number
  /** Total detik video referensi yang diizinkan (dipotong otomatis upstream). */
  totalSeconds?: number
  /** Batas detik per file video/audio (Happy WAN). */
  perFileSeconds?: number
}

interface SmlModel {
  id: string
  label: string
  durations: number[]
  defaultDuration: number
  resolutions: string[]
  aspects: string[]
  defaultAspect: string
  note: string
  promptMax: number
  limits: { images: SmlMediaLimit; videos: SmlMediaLimit; audios: SmlMediaLimit }
}

const LANGSUNG = Array.from({ length: 26 }, (_, i) => i + 5) // 5..30

const SML_MODELS: SmlModel[] = [
  {
    id: 'wan-3.0', label: 'WAN 3.0', durations: [5, 15, 25, 30], defaultDuration: 5,
    resolutions: ['720p', '1080p'],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9'], defaultAspect: '9:16',
    note: 'Foto wajib 1–10 · video maks 5 (total 15 dtk, dipotong otomatis) · audio maks 5 (2–30 dtk)',
    promptMax: 17000,
    limits: {
      images: { min: 1, max: 10 },
      videos: { min: 0, max: 5, totalSeconds: 15 },
      audios: { min: 0, max: 5 },
    },
  },
  {
    id: 'seedance-2.5-vip', label: 'Seedance 2.5 VIP', durations: LANGSUNG, defaultDuration: 30,
    resolutions: ['720p', '1080p'],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9', '4:5'], defaultAspect: '16:9',
    note: 'Prompt wajib · foto maks 30 · video maks 10 (total 30 dtk) · audio maks 10',
    promptMax: 14000,
    limits: {
      images: { min: 0, max: 30 },
      videos: { min: 0, max: 10, totalSeconds: 30 },
      audios: { min: 0, max: 10 },
    },
  },
  {
    id: 'happy-wan', label: 'Happy WAN', durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30,
    resolutions: ['480p', '720p', '1080p'],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9', '4:5', 'Adaptive'], defaultAspect: '9:16',
    note: 'Foto maks 50 · video/audio maks 10 (maks 45 dtk per file)',
    promptMax: 23000,
    limits: {
      images: { min: 0, max: 50 },
      videos: { min: 0, max: 10, perFileSeconds: 45 },
      audios: { min: 0, max: 10, perFileSeconds: 45 },
    },
  },
  {
    id: 'happy-wan-prime', label: 'Happy WAN Prime', durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30,
    resolutions: ['480p', '720p', '1080p'],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9', '4:5', 'Adaptive'], defaultAspect: '9:16',
    note: 'Varian Prime Happy WAN · foto maks 50 · video/audio maks 10 (maks 45 dtk per file)',
    promptMax: 23000,
    limits: {
      images: { min: 0, max: 50 },
      videos: { min: 0, max: 10, perFileSeconds: 45 },
      audios: { min: 0, max: 10, perFileSeconds: 45 },
    },
  },
]

interface SmlJob {
  job_id: string
  status: string
  output_url?: string
  error?: string
}

/** Panggil relay SML: jalur server memakai X-App-Token (+ tiket untuk render). */
async function smlFetch<T>(token: string, path: string, init?: { method?: string; body?: unknown; chargeId?: number }): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init?.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-App-Token': token,
      ...(init?.chargeId ? { 'X-Provider-Charge': String(init.chargeId) } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as T
}

async function walletFetch<T>(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api/sml${path}`, {
    method: init?.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as T
}

type MediaKind = 'images' | 'videos' | 'audios'
const MEDIA_LABEL: Record<MediaKind, string> = { images: 'Foto referensi', videos: 'Video referensi', audios: 'Audio referensi' }
const MEDIA_ACCEPT: Record<MediaKind, string> = { images: 'image/*', videos: 'video/*', audios: 'audio/*' }

export default function SmlStudioPage() {
  const token = useAuthStore((s) => s.token)
  const [serverKey, setServerKey] = useState<{ available: boolean; reason?: string } | null>(null)

  const [modelId, setModelId] = useState(SML_MODELS[0].id)
  const model = useMemo(() => SML_MODELS.find((m) => m.id === modelId) || SML_MODELS[0], [modelId])
  const [prompt, setPrompt] = useState('')
  const [duration, setDuration] = useState(5)
  const [resolution, setResolution] = useState('720p')
  const [aspect, setAspect] = useState(SML_MODELS[0].defaultAspect)
  const [media, setMedia] = useState<Record<MediaKind, string[]>>({ images: [], videos: [], audios: [] })
  const [unggah, setUnggah] = useState<MediaKind | ''>('')
  const [saldo, setSaldo] = useState<number | null>(null)
  const [hargaModel, setHargaModel] = useState<Record<string, number>>({})
  const [saldoError, setSaldoError] = useState(false)
  // Model yang memang terbuka untuk key server (dari GET /prices). Null = belum tahu.
  const [modelAktif, setModelAktif] = useState<string[] | null>(null)
  const [dipotong, setDipotong] = useState<number | null>(null)
  const [harga, setHarga] = useState<string>('')

  const [job, setJob] = useState<SmlJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Saat model berganti, durasi/rasio/resolusi menyesuaikan daftar yang sah.
  useEffect(() => {
    setDuration((d) => (model.durations.includes(d) ? d : model.defaultDuration))
    setResolution((r) => (model.resolutions.includes(r) ? r : model.resolutions[0]))
    setAspect((a) => (model.aspects.includes(a) ? a : model.defaultAspect))
  }, [model])

  useEffect(() => {
    if (!token) return
    void walletFetch<{ balance?: number; server_key?: { available: boolean; reason?: string } }>(token, '/balance')
      .then((d: any) => { setSaldo(Number(d?.balance) || 0); setServerKey(d?.server_key || { available: false }); setHargaModel(d?.prices || {}) })
      .catch(() => { setSaldo(null); setSaldoError(true) })
    void smlFetch<any>(token, '/prices').then((d) => {
      const daftar = d?.prices && typeof d.prices === 'object' ? Object.keys(d.prices) : []
      setModelAktif(daftar)
      if (daftar.length && !daftar.includes(modelId)) setModelId(daftar[0])
      const h = d?.prices?.[modelId]
      setHarga(h ? Object.entries(h).map(([r, v]) => `${r}: ${v}`).join(' · ') : '')
    }).catch(() => { setHarga(''); setModelAktif(null) })
  }, [token, modelId])

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current) }, [])

  const tambahFile = async (kind: MediaKind, files: FileList | null) => {
    if (!files?.length || !token) return
    const sisa = Math.max(0, model.limits[kind].max - media[kind].length)
    if (sisa <= 0) { setError(`Batas ${MEDIA_LABEL[kind].toLowerCase()} untuk ${model.label} sudah penuh (maks ${model.limits[kind].max}).`); return }
    setUnggah(kind)
    setError(null)
    try {
      const urls: string[] = []
      for (const f of Array.from(files).slice(0, sisa)) {
        const up = await uploadBlobToCdn(f, f.name)
        if (!up.ok || !up.url) throw new Error(up.error || `Gagal upload ${f.name}`)
        urls.push(up.url)
      }
      setMedia((m) => ({ ...m, [kind]: [...m[kind], ...urls] }))
    } catch (e: any) {
      setError(e?.message || 'Upload gagal')
    } finally { setUnggah('') }
  }

  const mulai = useCallback(async () => {
    if (!token || busy) return
    if (!prompt.trim()) { setError('Isi prompt dulu.'); return }
    if (prompt.length > model.promptMax) { setError(`Prompt ${model.label} maksimal ${model.promptMax.toLocaleString('id-ID')} karakter.`); return }
    for (const kind of ['images', 'videos', 'audios'] as MediaKind[]) {
      const lim = model.limits[kind]
      if (media[kind].length < lim.min) { setError(`${model.label} wajib minimal ${lim.min} ${MEDIA_LABEL[kind].toLowerCase()}.`); return }
      if (media[kind].length > lim.max) { setError(`${model.label} maksimal ${lim.max} ${MEDIA_LABEL[kind].toLowerCase()} (sekarang ${media[kind].length}).`); return }
    }
    setBusy(true)
    setError(null)
    setJob(null)
    setDipotong(null)
    let usageId: number | null = null
    try {
      // Potong wallet DULU (server menghitung harga model), lalu render dengan
      // tiket itu. Kalau render ditolak pasti, relay mengembalikan saldo.
      // Harga bisa beda per resolusi (mis. WAN 3.0 1080p): kirim kunci combo.
      const hargaKey = `${model.id}|${resolution}`
      const potong = await walletFetch<{ usage_id: number; deducted: number; balance: number }>(token, '/deduct', {
        method: 'POST', body: { model: hargaModel[hargaKey] != null ? hargaKey : model.id, quantity: 1 },
      })
      usageId = potong.usage_id
      setDipotong(potong.deducted)
      setSaldo(potong.balance)
      const body: Record<string, unknown> = {
        type: model.id, prompt: prompt.trim(), duration, resolution, aspect_ratio: aspect,
      }
      for (const k of ['images', 'videos', 'audios'] as MediaKind[]) if (media[k].length) body[k] = media[k]
      const created = await smlFetch<{ job_id: string }>(token, '/render', { method: 'POST', body, chargeId: usageId })
      const id = created.job_id
      setJob({ job_id: id, status: 'queued' })
      let n = 0
      if (timerRef.current) clearInterval(timerRef.current)
      timerRef.current = setInterval(async () => {
        n += 1
        try {
          const st = await smlFetch<SmlJob>(token, `/status/${encodeURIComponent(id)}`)
          setJob(st)
          if (st.status === 'done' || st.status === 'failed' || st.status === 'error' || n >= 180) {
            if (timerRef.current) clearInterval(timerRef.current)
            setBusy(false)
          }
        } catch (e: any) {
          setError(e?.message || 'Gagal cek status')
        }
      }, 5000)
    } catch (e: any) {
      const asli = String(e?.message || '')
      setError(/model.*(not allowed|tidak tersedia|not available|tidak diizinkan)/i.test(asli)
        ? 'Model ini belum dibuka untuk key SML server. Pilih model lain yang tersedia, atau minta admin mengaktifkannya di dashboard SML.'
        : /insufficient|saldo|balance|credit/i.test(asli)
          ? 'Saldo akun SML server habis / tidak cukup. Hubungi admin untuk top up akun SML, saldo wallet kamu aman.'
          : /member yang login|X-App-Token|unauthor|sesi/i.test(asli)
            ? 'Sesi login kedaluwarsa. Login ulang di ARKX, lalu klik Generate lagi.'
            : (asli || 'Gagal memulai render'))
      // Render belum sempat dibuat → kembalikan tiket supaya saldo tidak hangus.
      if (usageId && !job) {
        await walletFetch(token, '/refund', { method: 'POST', body: { usage_id: usageId } }).catch(() => null)
      }
      setBusy(false)
    }
  }, [token, busy, prompt, model, duration, resolution, aspect, media, job])

  if (!token) {
    return (
      <PageContent>
        <PageHeader eyebrow="ARKX PROVIDER" title="ARKX" highlight="SML" desc="WAN 3.0, Seedance 2.5 VIP, Happy WAN & Happy WAN Prime." />
        <Section>
          <EmptyState icon={<KeyRound className="h-8 w-8" />} title="Login dulu" description="Masuk ke akun ARKX untuk memakai ARKX SML dengan saldo wallet." />
        </Section>
      </PageContent>
    )
  }
  if (serverKey && !serverKey.available) {
    return (
      <PageContent>
        <PageHeader eyebrow="ARKX PROVIDER" title="ARKX" highlight="SML" desc="WAN 3.0, Seedance 2.5 VIP, Happy WAN & Happy WAN Prime." />
        <Section>
          <EmptyState icon={<KeyRound className="h-8 w-8" />} title="ARKX SML belum siap" description={serverKey.reason || 'Kunci server SML belum diatur admin di System Settings.'} />
          <div className="mt-3 text-center"><Link to="/topup/sml"><Button variant="outline" size="sm" className="min-h-[40px]">Buka Saldo Layanan</Button></Link></div>
        </Section>
      </PageContent>
    )
  }

  return (
    <PageContent>
      <PageHeader eyebrow="ARKX PROVIDER" title="ARKX" highlight="SML"
        desc="WAN 3.0, Seedance 2.5 VIP, Happy WAN & Happy WAN Prime — dibayar dari saldo wallet ARKX SML." />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Section title="Pengaturan render" icon={<Sparkles className="h-4 w-4" />}>
            <div className="flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
              <span className="text-muted-foreground">Saldo ARKX SML</span>
              <span className="font-black tabular-nums">{saldo == null ? '—' : `Rp ${saldo.toLocaleString('id-ID')}`}</span>
            </div>
            {saldoError && (
              <p className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-400">
                <AlertTriangle className="h-3 w-3" /> Saldo gagal dimuat (sesi mungkin kedaluwarsa).
                <button type="button" onClick={() => window.location.reload()} className="font-bold underline">Muat ulang</button>
              </p>
            )}
            <p className="mt-1 text-[11px] text-muted-foreground">
              Biaya model ini: <b className="text-foreground">Rp {(hargaModel[`${modelId}|${resolution}`] ?? hargaModel[modelId] ?? (isSmlModel(modelId) ? SML_MODEL_PRICES[modelId] : 0)).toLocaleString('id-ID')}</b>
              {dipotong != null ? ` · terakhir dipotong Rp ${dipotong.toLocaleString('id-ID')}` : ''}
              {' · '}<Link to="/topup/sml" className="font-semibold text-primary underline">Top up saldo</Link>
            </p>
            <Label htmlFor="sml-model" className="mt-3 block">Model</Label>
            <Select id="sml-model" className="mt-1.5" value={modelId} onChange={(e) => setModelId(e.target.value)} options={SML_MODELS.filter((m) => !modelAktif || modelAktif.includes(m.id)).map((m) => ({ value: m.id, label: m.label }))} />
            <p className="mt-1 text-[11px] text-muted-foreground">{model.note}</p>
            {harga && <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">Harga key: {harga}</p>}

            <Label htmlFor="sml-prompt" className="mt-3 block">Prompt</Label>
            <Textarea id="sml-prompt" className="mt-1.5" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, model.promptMax))} placeholder="Deskripsikan gerakan/adegan, mis. gerakan alami dan sinematik" disabled={busy} />
            <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">{prompt.length}/{model.promptMax}</p>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <Label htmlFor="sml-dur">Durasi</Label>
                <Select id="sml-dur" className="mt-1.5" value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))} options={model.durations.map((d) => ({ value: String(d), label: `${d} dtk` }))} disabled={busy} />
              </div>
              <div>
                <Label htmlFor="sml-res">Resolusi</Label>
                <Select id="sml-res" className="mt-1.5" value={resolution} onChange={(e) => setResolution(e.target.value)} options={model.resolutions.map((r) => ({ value: r, label: r }))} disabled={busy} />
              </div>
              <div>
                <Label htmlFor="sml-aspect">Rasio</Label>
                <Select id="sml-aspect" className="mt-1.5" value={aspect} onChange={(e) => setAspect(e.target.value)} options={model.aspects.map((a) => ({ value: a, label: a }))} disabled={busy} />
              </div>
            </div>
          </Section>

          {(['images', 'videos', 'audios'] as MediaKind[]).map((kind) => (
            <Section
              key={kind}
              title={`${MEDIA_LABEL[kind]} (${media[kind].length}/${model.limits[kind].max})`}
              icon={kind === 'images' ? <ImageIcon className="h-4 w-4" /> : kind === 'videos' ? <Video className="h-4 w-4" /> : <Music className="h-4 w-4" />}
            >
              <p className="mb-2 text-[11px] text-muted-foreground">
                {model.limits[kind].min > 0 ? `Wajib minimal ${model.limits[kind].min} · ` : ''}maks {model.limits[kind].max}
                {model.limits[kind].totalSeconds ? ` · total video maks ${model.limits[kind].totalSeconds} dtk` : ''}
                {model.limits[kind].perFileSeconds ? ` · maks ${model.limits[kind].perFileSeconds} dtk per file` : ''}
              </p>
              <label className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium ${media[kind].length >= model.limits[kind].max ? 'cursor-not-allowed text-muted-foreground opacity-50' : 'cursor-pointer text-primary hover:border-primary/60'}`}>
                {unggah === kind ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Upload {MEDIA_LABEL[kind].toLowerCase()}
                <input type="file" accept={MEDIA_ACCEPT[kind]} multiple className="hidden" disabled={!!unggah || busy || media[kind].length >= model.limits[kind].max}
                  onChange={(e) => { void tambahFile(kind, e.target.files); e.target.value = '' }} />
              </label>
              {media[kind].length > 0 && (
                <div className="mt-2 space-y-1">
                  {media[kind].map((u, i) => (
                    <div key={`${u}-${i}`} className="flex items-center gap-2 rounded-lg border border-border p-2 text-[11px]">
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{u}</span>
                      <button type="button" disabled={busy} onClick={() => setMedia((m) => ({ ...m, [kind]: m[kind].filter((_, j) => j !== i) }))} className="font-bold text-destructive">Hapus</button>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          ))}

          <Button onClick={() => void mulai()} disabled={busy} loading={busy} className="min-h-[44px] w-full">
            <Sparkles className="h-4 w-4" /> {busy ? 'Memproses…' : 'Generate video'}
          </Button>
          {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
        </div>

        <div className="xl:col-span-7">
          <Section title="Hasil" icon={<Video className="h-4 w-4" />}>
            {!job ? (
              <EmptyState icon={<Video className="h-8 w-8" />} title="Belum ada hasil" description="Atur media, durasi, dan prompt lalu klik Generate video. Proses biasanya 3–10 menit di server SML." />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={job.status === 'done' ? 'success' : job.status === 'failed' || job.status === 'error' ? 'destructive' : 'warning'}>{job.status}</Badge>
                  <span className="font-mono text-[11px] text-muted-foreground">{job.job_id}</span>
                  {busy && <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><RefreshCw className="h-3 w-3 animate-spin" /> dicek tiap 5 dtk</span>}
                </div>
                {job.output_url && (
                  <>
                    <video src={job.output_url} controls playsInline className="max-h-[520px] w-full rounded-xl bg-black" />
                    <div className="flex flex-wrap gap-2">
                      <a href={job.output_url} download target="_blank" rel="noreferrer"><Button size="sm" className="min-h-[40px]"><Download className="h-4 w-4" /> Download video</Button></a>
                      <a href={job.output_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><Play className="h-3.5 w-3.5" /> Buka tab baru</a>
                    </div>
                  </>
                )}
                {job.error && <p className="text-xs text-destructive">{job.error}</p>}
                {busy && !job.output_url && (
                  <p className="text-sm text-muted-foreground">Video sedang dirender di server SML. Boleh tinggal halaman ini terbuka; hasil muncul otomatis saat selesai.</p>
                )}
              </div>
            )}
          </Section>
        </div>
      </div>
    </PageContent>
  )
}
