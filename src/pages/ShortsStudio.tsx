import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, ProgressBar, EmptyState, Textarea } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { formatRp } from '@/lib/payment'
import {
  createShortsJob, downloadShortsVideo, getShortsJob, listShortsJobs, listShortsVoices,
  type ShortsJob, type ShortsVoice,
} from '@/lib/shorts'
import {
  Sparkles, Loader2, Download, Play, RefreshCw, History, Video, Mic,
  Image as ImageIcon, CheckCircle2, AlertTriangle, Wand2, Film,
} from 'lucide-react'

const DURASI = [15, 30, 45, 60] as const
const TONES = [
  { value: 'edukasi', label: 'Edukasi' },
  { value: 'lucu', label: 'Lucu' },
  { value: 'cerita', label: 'Cerita' },
  { value: 'fakta', label: 'Fakta menarik' },
]
const BAHASA = [
  { value: 'Indonesia', label: 'Indonesia' },
  { value: 'English', label: 'English' },
]
const HARGA_SHORT = 500

function statusBadge(j: ShortsJob) {
  if (j.status === 'done') return <Badge variant="success">Selesai</Badge>
  if (j.status === 'failed') return <Badge variant="destructive">Gagal</Badge>
  if (j.status === 'running') return <Badge variant="warning">Diproses</Badge>
  return <Badge variant="secondary">Antre</Badge>
}

export default function ShortsStudioPage() {
  const token = useAuthStore((s) => s.token)
  const [topic, setTopic] = useState('')
  const [seconds, setSeconds] = useState<number>(30)
  const [tone, setTone] = useState('edukasi')
  const [language, setLanguage] = useState('Indonesia')
  const [voiceId, setVoiceId] = useState('')

  const [voices, setVoices] = useState<ShortsVoice[]>([])
  const [voicesLoading, setVoicesLoading] = useState(false)
  const [voicesError, setVoicesError] = useState<string | null>(null)

  const [job, setJob] = useState<ShortsJob | null>(null)
  const [history, setHistory] = useState<ShortsJob[]>([])
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [unduhan, setUnduhan] = useState<{ url: string; filename: string } | null>(null)
  const unduhanRef = useRef<{ url: string } | null>(null)

  const muatRiwayat = useCallback(async () => {
    if (!token) return
    try {
      const { jobs } = await listShortsJobs(token)
      setHistory(jobs)
    } catch { /* riwayat gagal tidak mengganggu form */ }
  }, [token])

  const muatVoices = useCallback(async () => {
    if (!token) return
    setVoicesLoading(true)
    setVoicesError(null)
    try {
      const list = await listShortsVoices(token)
      setVoices(list)
      const el = list.filter((v) => v.provider === 'elevenlabs')
      const pilih = (el.length ? el : list)[0]
      if (pilih) setVoiceId((prev) => prev || pilih.id)
    } catch (e: any) {
      setVoicesError(e?.message || 'Gagal memuat voice')
    } finally {
      setVoicesLoading(false)
    }
  }, [token])

  useEffect(() => { void muatVoices(); void muatRiwayat() }, [muatVoices, muatRiwayat])
  useEffect(() => () => { if (unduhanRef.current) URL.revokeObjectURL(unduhanRef.current.url) }, [])

  // Poll job aktif di server sampai selesai/gagal.
  const jobId = job?.id
  const jobStatus = job?.status
  useEffect(() => {
    if (!token || !jobId || (jobStatus !== 'queued' && jobStatus !== 'running')) return
    let alive = true
    const t = setInterval(async () => {
      try {
        const { job: fresh } = await getShortsJob(token, jobId)
        if (!alive) return
        setJob(fresh)
        if (fresh.status === 'done' || fresh.status === 'failed') void muatRiwayat()
      } catch { /* jaringan sesaat — coba lagi tick berikutnya */ }
    }, 3000)
    return () => { alive = false; clearInterval(t) }
  }, [token, jobId, jobStatus, muatRiwayat])

  const voiceOptions = useMemo(() => {
    const el = voices.filter((v) => v.provider === 'elevenlabs')
    return (el.length ? el : voices).map((v) => ({
      value: v.id,
      label: `${v.name}${v.gender ? ` · ${v.gender}` : ''}${v.languages?.[0] ? ` · ${v.languages[0]}` : ''}`,
    }))
  }, [voices])

  const mulai = async () => {
    if (!token || creating) return
    if (topic.trim().length < 3) { setError('Tulis ide/topik short dulu (minimal 3 karakter).'); return }
    if (!voiceId) { setError('Pilih voice ElevenLabs dulu.'); return }
    setCreating(true)
    setError(null)
    setInfo(null)
    setUnduhan(null)
    try {
      const res = await createShortsJob(token, { topic: topic.trim(), seconds, voiceId, language, tone })
      setJob(res.job)
      setInfo(res.unlimited ? 'Paket Unlimited aktif — short ini gratis.' : `${formatRp(res.deducted)} dipotong dari saldo ARKX Nxbot · sisa ${formatRp(res.balance)}.`)
      void muatRiwayat()
    } catch (e: any) {
      setError(e?.message || 'Gagal memulai short')
    } finally {
      setCreating(false)
    }
  }

  const bukaJob = async (id: number) => {
    if (!token) return
    setError(null); setInfo(null); setUnduhan(null)
    try {
      const { job: j } = await getShortsJob(token, id)
      setJob(j)
    } catch (e: any) { setError(e?.message || 'Gagal memuat short') }
  }

  const unduh = async () => {
    if (!token || !job) return
    setDownloading(true)
    setError(null)
    try {
      const hasil = await downloadShortsVideo(token, job.id)
      if (unduhanRef.current) URL.revokeObjectURL(unduhanRef.current.url)
      unduhanRef.current = hasil
      setUnduhan(hasil)
    } catch (e: any) {
      setError(e?.message || 'Unduhan gagal')
    } finally {
      setDownloading(false)
    }
  }

  const berjalan = job && (job.status === 'queued' || job.status === 'running')

  return (
    <PageContent>
      <PageHeader
        eyebrow="ARKX NXBOT"
        title="Shorts"
        highlight="Studio"
        desc="Satu ide jadi YouTube Short 9:16 utuh: AI menulis script, ElevenLabs merekam suara, gambar per scene, subtitle, lalu video digabung."
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Form */}
        <div className="space-y-4 xl:col-span-5">
          <Section title="01 · Ide & durasi" icon={<Wand2 className="h-4 w-4" />}>
            <Label htmlFor="shorts-topic">Ide / topik short</Label>
            <Textarea
              id="shorts-topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="mis. 3 kebiasaan kecil yang bikin fokus kerja naik"
              className="mt-1.5"
              disabled={creating || !!berjalan}
            />
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <Label>Durasi</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Durasi short">
                  {DURASI.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={seconds === d}
                      onClick={() => setSeconds(d)}
                      disabled={creating || !!berjalan}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-bold transition disabled:opacity-50 ${seconds === d ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {d} dtk
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label htmlFor="shorts-language">Bahasa</Label>
                <Select id="shorts-language" className="mt-1.5" value={language} onChange={(e) => setLanguage(e.target.value)} options={BAHASA} disabled={creating || !!berjalan} />
              </div>
              <div className="col-span-2">
                <Label>Tone</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Tone">
                  {TONES.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={tone === o.value}
                      onClick={() => setTone(o.value)}
                      disabled={creating || !!berjalan}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${tone === o.value ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Section>

          <Section title="02 · Voice & biaya" icon={<Mic className="h-4 w-4" />}>
            {voicesError && (
              <div className="mb-2 flex items-center gap-2 text-xs text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" /> {voicesError}
                <button type="button" onClick={() => void muatVoices()} className="font-bold underline">Coba lagi</button>
              </div>
            )}
            {voicesLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat voice ElevenLabs…</p>}
            {!voicesLoading && voiceOptions.length > 0 && (
              <>
                <Label htmlFor="shorts-voice">Voice ElevenLabs</Label>
                <Select id="shorts-voice" className="mt-1.5" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} options={voiceOptions} disabled={creating || !!berjalan} />
              </>
            )}
            {!voicesLoading && voiceOptions.length === 0 && !voicesError && (
              <p className="text-sm text-muted-foreground">Belum ada voice tersedia di akun ARKX Nxbot.</p>
            )}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Biaya generate</span>
                <span className="font-black tabular-nums text-orange-400">{formatRp(HARGA_SHORT)}</span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Dipotong dari saldo ARKX Nxbot. Paket Unlimited aktif → gratis. Satu short berjalan per member.
              </p>
            </div>
            <Button onClick={mulai} disabled={creating || !!berjalan || voicesLoading} loading={creating} className="mt-3 min-h-[44px] w-full">
              <Sparkles className="h-4 w-4" /> {berjalan ? 'Short sedang diproses…' : 'Buat Short'}
            </Button>
            {error && <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
            {info && <p role="status" className="mt-2 text-xs text-muted-foreground">{info}</p>}
          </Section>

          <Section
            title="Riwayat"
            icon={<History className="h-4 w-4" />}
            right={<Button size="sm" variant="outline" onClick={() => void muatRiwayat()} className="min-h-[36px]"><RefreshCw className="h-3.5 w-3.5" /> Muat</Button>}
          >
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada short. Riwayat tersimpan per akun.</p>
            ) : (
              <div className="space-y-2">
                {history.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => void bukaJob(h.id)}
                    className={`flex w-full items-center gap-2 rounded-lg border p-2.5 text-left transition hover:border-orange-500/60 ${job?.id === h.id ? 'border-orange-500/60 bg-orange-500/5' : 'border-border'}`}
                  >
                    <Film className="h-4 w-4 shrink-0 text-orange-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{h.script?.title || h.input?.topic || `Short #${h.id}`}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{new Date(h.created_at.replace(' ', 'T') + 'Z').toLocaleString('id-ID')} · {h.input?.seconds || '?'} dtk</span>
                    </span>
                    {statusBadge(h)}
                  </button>
                ))}
              </div>
            )}
          </Section>
        </div>

        {/* Progres & hasil */}
        <div className="space-y-4 xl:col-span-7">
          {!job && (
            <Section>
              <EmptyState
                icon={<Video className="h-8 w-8" />}
                title="Belum ada short"
                description="Isi ide di kiri lalu klik Buat Short. Prosesnya jalan di server — boleh pindah halaman dan kembali lagi."
              />
            </Section>
          )}

          {job && (
            <Section
              title={`Short #${job.id}`}
              icon={<Video className="h-4 w-4" />}
              right={statusBadge(job)}
            >
              {(job.status === 'queued' || job.status === 'running') && (
                <div aria-live="polite">
                  <ProgressBar value={job.progress} label={job.stage || 'Mengantre…'} hint="Script → voice-over ElevenLabs → gambar → rakit video. Boleh tutup tab; progres tersimpan." />
                  <p className="mt-2 text-[11px] text-muted-foreground">Kalau kamu menutup halaman, short tetap diproses dan muncul lagi di Riwayat.</p>
                </div>
              )}

              {job.status === 'failed' && (
                <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
                  <p className="font-semibold">Short gagal dibuat.</p>
                  <p className="mt-1 text-xs opacity-90">{job.error || 'Coba lagi.'}</p>
                  <p className="mt-1 text-xs opacity-90">Saldo otomatis dikembalikan.</p>
                  <Button size="sm" variant="outline" onClick={() => void bukaJob(job.id)} className="mt-2 min-h-[36px]"><RefreshCw className="h-3.5 w-3.5" /> Muat ulang status</Button>
                </div>
              )}

              {job.script && (
                <div className="mt-4 space-y-3">
                  <div>
                    <p className="text-lg font-black leading-tight">{job.script.title}</p>
                    {job.script.hook && <p className="mt-1 text-sm font-semibold text-orange-400">“{job.script.hook}”</p>}
                  </div>
                  <div className="space-y-2">
                    {job.script.scenes.map((sc, i) => (
                      <div key={i} className="rounded-xl border border-border bg-card p-3">
                        <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                          <span className="grid h-5 w-5 place-items-center rounded-full bg-orange-500/15 text-orange-400">{i + 1}</span>
                          Scene {i + 1}
                        </div>
                        <p className="mt-1.5 text-sm">{sc.narration}</p>
                        <p className="mt-1 flex items-start gap-1.5 text-[11px] italic text-muted-foreground">
                          <ImageIcon className="mt-0.5 h-3 w-3 shrink-0" /> {sc.imagePrompt}
                        </p>
                      </div>
                    ))}
                  </div>
                  {(job.script.caption || job.script.hashtags) && (
                    <div className="rounded-xl bg-surface p-3 text-sm">
                      <p>{job.script.caption}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{job.script.hashtags}</p>
                    </div>
                  )}
                </div>
              )}

              {job.status === 'done' && job.result_url && (
                <div className="mt-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" /> Video siap
                  </div>
                  <video src={job.result_url} controls playsInline className="mx-auto max-h-[520px] w-full max-w-[360px] rounded-xl bg-black" />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => void unduh()} disabled={downloading} className="min-h-[40px]">
                      {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Unduh MP4
                    </Button>
                    {unduhan && (
                      <a href={unduhan.url} download={unduhan.filename} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
                        <Download className="h-3.5 w-3.5" /> Simpan {unduhan.filename}
                      </a>
                    )}
                    <a href={job.result_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                      <Play className="h-3.5 w-3.5" /> Buka di tab baru
                    </a>
                  </div>
                  <p className="text-[11px] text-muted-foreground">File mengikuti kebijakan retensi server — unduh sebelum kedaluwarsa.</p>
                </div>
              )}
            </Section>
          )}

          <Section title="Cara kerja" icon={<Sparkles className="h-4 w-4" />}>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
              <li>AI menulis script per scene sesuai durasi (tidak ada kata terpotong).</li>
              <li>ElevenLabs merekam voice-over tiap scene.</li>
              <li>ARKX Nxbot membuat gambar 9:16 untuk tiap scene.</li>
              <li>ffmpeg menggabungkan: gerakan halus, subtitle dibakar, audio sinkron.</li>
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">
              Butuh saldo ARKX Nxbot? <Link to="/topup/nexabot" className="font-semibold text-primary underline">Top up di sini</Link>.
            </p>
          </Section>
        </div>
      </div>
    </PageContent>
  )
}
