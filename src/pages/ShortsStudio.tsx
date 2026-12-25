import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, ProgressBar, EmptyState, Textarea } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { formatRp } from '@/lib/payment'
import {
  createShortsJob, deleteAllShortsJobs, deleteShortsJob, downloadShortsVideo, getShortsJob, listShortsJobs, listShortsVoices, jumlahGambarUntukDurasi, scriptKeTeks,
  type ShortsJob, type ShortsVoice,
} from '@/lib/shorts'
import { fetchNexabotWallet, type NexabotWallet } from '@/lib/nexabotWallet'
import { SHORTS_DEFAULT_VOICE_ID, SHORTS_DEFAULT_VOICES } from '../../shared/shortsVoices.js'
import {
  Sparkles, Loader2, Download, Play, RefreshCw, History, Video, Mic, Trash2,
  Image as ImageIcon, CheckCircle2, AlertTriangle, Wand2, Film, ShieldCheck,
} from 'lucide-react'

const DURASI = [15, 30, 45, 60] as const
const TONES = [
  { value: 'facts', label: 'Fakta menarik' },
  { value: 'story', label: 'Cerita' },
  { value: 'mystery', label: 'Misteri / horor' },
  { value: 'motivation', label: 'Motivasi' },
  { value: 'education', label: 'Penjelasan edukatif' },
  { value: 'news', label: 'Rekap berita' },
  { value: 'funny', label: 'Lucu' },
]

const MUSIK = [
  { value: 'auto', label: 'AI pilih (sesuai script)' },
  { value: 'epic', label: 'Epic sinematik' },
  { value: 'lofi', label: 'Lo-fi santai' },
  { value: 'upbeat', label: 'Upbeat pop' },
  { value: 'suspense', label: 'Suspense / gelap' },
  { value: 'piano', label: 'Piano emosional' },
  { value: 'corporate', label: 'Corporate / tech' },
  { value: 'none', label: 'Tanpa musik' },
]
const BAHASA = [
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'ms', label: 'Bahasa Melayu' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'pt', label: 'Português' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'hi', label: 'हिन्दी (Hindi)' },
  { value: 'ar', label: 'العربية (Arab)' },
  { value: 'ja', label: '日本語 (Jepang)' },
  { value: 'ko', label: '한국어 (Korea)' },
]
const HARGA_SHORT = 500

function statusBadge(j: ShortsJob) {
  if (j.status === 'done') return <Badge variant="success">Selesai</Badge>
  if (j.status === 'failed') return <Badge variant="destructive">Gagal</Badge>
  if (j.status === 'running') return <Badge variant="warning">Diproses</Badge>
  return <Badge variant="secondary">Antre</Badge>
}

/** Contoh visual gaya subtitle (bukan sekadar nama), mengikuti dashboard Nxbot. */
function SubSample({ style }: { style: string }) {
  if (style === 'karaoke') return <span className="text-sm font-extrabold uppercase leading-tight"><span className="text-yellow-300">this</span> <span className="rounded-sm bg-yellow-300 px-0.5 text-black">word</span></span>
  if (style === 'bold') return <span className="text-2xl font-black uppercase text-white [text-shadow:2px_2px_0_#000]">WOW</span>
  if (style === 'box') return <span className="rounded bg-black/85 px-2 py-1 text-sm font-black uppercase text-white">SO COOL</span>
  if (style === 'neon') return <span className="text-lg font-black uppercase text-cyan-300" style={{ textShadow: '0 0 8px #22d3ee, 0 0 18px #22d3ee' }}>glow on</span>
  if (style === 'classic') return <span className="text-sm font-semibold text-white">Simple line</span>
  return <span className="text-sm font-semibold text-muted-foreground">Off</span>
}

/** Gaya gambar yang diterima API YT Short ARKX Nxbot. Label mengikuti
 *  picker resmi Nxbot; value harus tetap salah satu kode yang diizinkan
 *  `IMAGE_STYLE_API` di server — kalau tidak, worker diam-diam memakai 'auto'.
 */
const IMAGE_STYLE_OPTIONS = [
  { value: 'auto', label: 'Auto (follow my idea)' },
  { value: 'cinematic', label: 'Cinematic' },
  { value: 'documentary', label: 'Dark documentary' },
  { value: 'anime', label: 'Anime' },
  { value: '3d', label: '3D cartoon' },
  { value: 'comic', label: 'Comic book' },
  { value: 'watercolor', label: 'Watercolor' },
  { value: 'neon', label: 'Cyberpunk neon' },
  { value: 'flat', label: 'Minimal flat' },
  { value: 'history', label: 'Historical painting' },
] as const

/** Opsi Editing resmi Nxbot (dibaca dari bundle /yt-short-generator). */
const FORMAT_OPTIONS = [
  { value: 'portrait', label: 'Format · Portrait 9:16' },
  { value: 'landscape', label: 'Format · Landscape 16:9' },
] as const
const MOTION_OPTIONS = [
  { value: 'auto', label: 'Motion · Auto (Ken Burns mix)' },
  { value: 'zoom_in', label: 'Motion · Slow zoom in' },
  { value: 'zoom_out', label: 'Motion · Slow zoom out' },
  { value: 'pan_left', label: 'Motion · Pan left' },
  { value: 'pan_right', label: 'Motion · Pan right' },
  { value: 'none', label: 'Motion · Static' },
  { value: 'parallax_auto', label: 'Motion · 3D Auto mix' },
  { value: 'parallax_orbit', label: 'Motion · 3D Orbit' },
  { value: 'parallax_horizontal', label: 'Motion · 3D Slide sideways' },
  { value: 'parallax_vertical', label: 'Motion · 3D Slide up/down' },
  { value: 'parallax_sway', label: 'Motion · 3D Sway' },
  { value: 'parallax_zoom', label: 'Motion · 3D Push in' },
  { value: 'parallax_dolly', label: 'Motion · 3D Pull back' },
] as const
const TRANSITION_OPTIONS = [
  { value: 'mix', label: 'Transition · Mixed (varied)' },
  { value: 'fade', label: 'Transition · Crossfade' },
  { value: 'slide', label: 'Transition · Slide' },
  { value: 'zoom', label: 'Transition · Zoom' },
  { value: 'wipe', label: 'Transition · Wipe' },
  { value: 'circle', label: 'Transition · Circle reveal' },
  { value: 'smooth', label: 'Transition · Smooth swipe' },
  { value: 'glitch', label: 'Transition · Pixelate' },
  { value: 'none', label: 'Transition · Hard cut' },
] as const
const SUB_COLORS = ['#FFD400', '#39FF14', '#00E5FF', '#FF3B6B', '#FFFFFF', '#FF8A00'] as const

export default function ShortsStudioPage() {
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [topic, setTopic] = useState('')
  const [seconds, setSeconds] = useState<number>(45)
  const [tone, setTone] = useState('facts')
  const [language, setLanguage] = useState('id')
  const [voiceId, setVoiceId] = useState<string>(SHORTS_DEFAULT_VOICE_ID)
  const [source, setSource] = useState<'topic' | 'script'>('topic')
  const [scriptText, setScriptText] = useState('')
  const [sceneCount, setSceneCount] = useState(10)
  const [imageStyle, setImageStyle] = useState('auto')
  const [voiceSpeed, setVoiceSpeed] = useState(1)
  const [subStyle, setSubStyle] = useState('karaoke')
  const [subPosition, setSubPosition] = useState('bottom')
  const [motion, setMotion] = useState('auto')
  const [transition, setTransition] = useState('mix')
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait')
  const [subColor, setSubColor] = useState('#FFD400')
  const [musicVolume, setMusicVolume] = useState(0.16)
  const [quality, setQuality] = useState(720)
  const [music, setMusic] = useState('auto')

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
      // Default bawaan Nexabot tetap terpilih; ElevenLabs hanya opsional.
      setVoiceId((prev) => prev || SHORTS_DEFAULT_VOICE_ID)
    } catch (e: any) {
      setVoicesError(e?.message || 'Gagal memuat voice')
    } finally {
      setVoicesLoading(false)
    }
  }, [token])

  useEffect(() => { void muatVoices(); void muatRiwayat() }, [muatVoices, muatRiwayat])
  useEffect(() => {
    if (!token) return
    void fetchNexabotWallet(token).then(setWallet)
  }, [token])
  const unlimitedAktif = !!wallet?.unlimited?.active
  const gratis = isAdmin || unlimitedAktif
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
    // Voice bawaan Nexabot selalu ada walau daftar server kosong/gagal.
    const bawaan = SHORTS_DEFAULT_VOICES.map((name) => ({ value: name, label: name === SHORTS_DEFAULT_VOICE_ID ? 'Voice · default' : name }))
    const tambahan = voices
      .filter((v) => !(SHORTS_DEFAULT_VOICES as readonly string[]).includes(v.id))
      .map((v) => ({
        value: v.id,
        label: `${v.name}${v.provider ? ` · ${v.provider}` : ''}${v.gender ? ` · ${v.gender}` : ''}`,
      }))
    return [...bawaan, ...tambahan]
  }, [voices])

  const mulai = async () => {
    if (!token || creating) return
    if (source === 'topic' && topic.trim().length < 3) { setError('Tulis ide/topik short dulu (minimal 3 karakter).'); return }
    if (source === 'script' && scriptText.trim().split(/\s+/).filter(Boolean).length < 8) { setError('Script sendiri minimal 8 kata.'); return }
    setCreating(true)
    setError(null)
    setInfo(null)
    setUnduhan(null)
    try {
      const res = await createShortsJob(token, {
        topic: topic.trim(), seconds, voiceId, language, tone,
        source, scriptText: source === 'script' ? scriptText.trim() : undefined,
        scenes: sceneCount, imageStyle, voiceSpeed, subStyle, subPosition, motion, quality, music,
        transition, orientation, subColor, musicVolume,
      })
      setJob(res.job)
      if (res.balance != null) setWallet((w) => (w ? { ...w, balance: res.balance! } : w))
      setInfo(
        res.admin ? 'Admin · short ini gratis.'
          : res.unlimited ? 'Paket Unlimited aktif — short ini gratis.'
            : `${formatRp(res.deducted)} dipotong dari saldo ARKX Nxbot · sisa ${formatRp(res.balance ?? 0)}.`,
      )
      void muatRiwayat()
    } catch (e: any) {
      setError(e?.message || 'Gagal memulai short')
    } finally {
      setCreating(false)
    }
  }

  const bersihkanJobTerpilih = useCallback((id: number) => {
    setJob((cur) => (cur?.id === id ? null : cur))
    if (unduhanRef.current) { URL.revokeObjectURL(unduhanRef.current.url); unduhanRef.current = null }
    setUnduhan(null)
  }, [])

  const hapusSatu = async (h: ShortsJob) => {
    if (!token) return
    const judul = h.script?.title || h.input?.topic || `Short #${h.id}`
    if (!window.confirm(`Hapus "${judul}" dari riwayat dan hapus file hasilnya? Tindakan ini tidak bisa dibatalkan.`)) return
    try {
      await deleteShortsJob(token, h.id)
      bersihkanJobTerpilih(h.id)
      setInfo('Short dihapus dari riwayat.')
      await muatRiwayat()
    } catch (e: any) { setError(e?.message || 'Gagal menghapus short') }
  }

  const hapusSemua = async () => {
    if (!token) return
    const bisaHapus = history.filter((h) => h.status === 'done' || h.status === 'failed')
    if (!bisaHapus.length) { setInfo('Tidak ada riwayat selesai/gagal yang bisa dihapus.'); return }
    if (!window.confirm(`Hapus SEMUA riwayat short yang sudah selesai/gagal (${bisaHapus.length} item)? Short yang masih diproses tidak ikut terhapus. Tindakan ini tidak bisa dibatalkan.`)) return
    try {
      const r = await deleteAllShortsJobs(token)
      if (job && (job.status === 'done' || job.status === 'failed')) bersihkanJobTerpilih(job.id)
      setInfo(`Riwayat dibersihkan: ${r.deleted} item dihapus${r.kept ? ` · ${r.kept} yang masih berjalan tetap ada` : ''}.`)
      await muatRiwayat()
    } catch (e: any) { setError(e?.message || 'Gagal menghapus riwayat') }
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
      // Auto-klik supaya satu klik benar-benar mengunduh (bukan diam saja
      // menunggu klik kedua di tautan "Simpan ..." di bawah).
      const a = document.createElement('a')
      a.href = hasil.url
      a.download = hasil.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch (e: any) {
      // Fallback terakhir: file hasil memang publik — buka langsung.
      // Dulu kegagalan fetch hanya menulis teks kecil di kolom form
      // (di luar layar hasil) sehingga klik terasa tidak berfungsi.
      if (job.result_url) {
        const a = document.createElement('a')
        a.href = job.result_url
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setInfo('Unduhan dibuka langsung dari penyimpanan hasil.')
      } else {
        setError(e?.message || 'Unduhan gagal')
      }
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
        desc="Satu ide jadi YouTube Short 9:16 utuh: kirim topik atau script kamu, NexaBot menulis script, merekam voice-over, membuat gambar per scene, musik, dan subtitle — lalu video dirender dan otomatis dibersihkan dari watermark."
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Form */}
        <div className="space-y-4 xl:col-span-5">
          <Section title="01 · Ide & durasi" icon={<Wand2 className="h-4 w-4" />}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sumber script">
              {([['topic', 'AI yang menulis'], ['script', 'Script saya sendiri']] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={source === v}
                  onClick={() => setSource(v)}
                  disabled={creating || !!berjalan}
                  className={`min-h-[36px] rounded-full border px-3 text-xs font-bold transition disabled:opacity-50 ${source === v ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-card hover:border-orange-500/60'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {source === 'topic' ? (
              <>
                <Label htmlFor="shorts-topic" className="mt-3 block">Short ini tentang apa?</Label>
                <Textarea
                  id="shorts-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value.slice(0, 600))}
                  placeholder="mis. 5 fakta gurita yang kedengaran palsu tapi benar"
                  className="mt-1.5"
                  disabled={creating || !!berjalan}
                />
                <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">{topic.length}/600</p>
              </>
            ) : (
              <>
                <Label htmlFor="shorts-script" className="mt-3 block">Script kamu</Label>
                <Textarea
                  id="shorts-script"
                  value={scriptText}
                  onChange={(e) => setScriptText(e.target.value.slice(0, 1100))}
                  placeholder="Tempel script/teks yang mau dijadikan short. AI akan membaginya ke scene dan membuat gambar per scene."
                  className="mt-1.5"
                  rows={5}
                  disabled={creating || !!berjalan}
                />
                <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">{scriptText.length}/1100</p>
              </>
            )}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <Label>Durasi</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Durasi short">
                  {DURASI.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={seconds === d}
                      onClick={() => { setSeconds(d); setSceneCount(jumlahGambarUntukDurasi(d)) }}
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

          <Section title="Tampilan, subtitle & kualitas" icon={<Film className="h-4 w-4" />}>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="shorts-scenes">Jumlah gambar / scene</Label>
                <Select
                  id="shorts-scenes"
                  className="mt-1.5"
                  value={String(sceneCount)}
                  onChange={(e) => setSceneCount(Number(e.target.value))}
                  options={Array.from({ length: 13 }, (_, i) => ({ value: String(i + 3), label: `${i + 3} gambar` }))}
                  disabled={creating || !!berjalan}
                />
              </div>
              <div>
                <Label htmlFor="shorts-style">Gaya gambar</Label>
                <Select
                  id="shorts-style"
                  className="mt-1.5"
                  value={imageStyle}
                  onChange={(e) => setImageStyle(e.target.value)}
                  options={IMAGE_STYLE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  disabled={creating || !!berjalan}
                />
              </div>
              <div className="col-span-2">
                <Label>Kecepatan voice</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Kecepatan voice">
                  {[0.9, 1, 1.1, 1.2].map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={voiceSpeed === v}
                      onClick={() => setVoiceSpeed(v)}
                      disabled={creating || !!berjalan}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${voiceSpeed === v ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {v.toFixed(1).replace('.', ',')}×
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <Label>Gaya subtitle</Label>
                <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Gaya subtitle">
                  {[
                    { value: 'karaoke', label: 'Karaoke' }, { value: 'bold', label: 'Bold Pop' },
                    { value: 'box', label: 'Boxed' }, { value: 'neon', label: 'Neon' },
                    { value: 'classic', label: 'Classic' }, { value: 'none', label: 'Tanpa subtitle' },
                  ].map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={subStyle === o.value}
                      aria-label={`Gaya subtitle ${o.label}`}
                      onClick={() => setSubStyle(o.value)}
                      disabled={creating || !!berjalan}
                      className={`rounded-xl border p-1.5 text-left transition disabled:opacity-50 ${subStyle === o.value ? 'border-orange-500 ring-2 ring-orange-500/50 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      <span className="grid h-16 place-items-center overflow-hidden rounded-lg bg-gradient-to-b from-[#1a2233] to-black px-1">
                        <SubSample style={o.value} />
                      </span>
                      <span className="mt-1 block text-center text-[11px] font-bold">{o.label}</span>
                    </button>
                  ))}
                </div>
                {subStyle !== 'none' && (
                  <>
                    <Label className="mt-2 block">Posisi subtitle</Label>
                    <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Posisi subtitle">
                      {[{ value: 'top', label: 'Atas' }, { value: 'middle', label: 'Tengah' }, { value: 'bottom', label: 'Bawah' }].map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          aria-pressed={subPosition === o.value}
                          onClick={() => setSubPosition(o.value)}
                          disabled={creating || !!berjalan}
                          className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${subPosition === o.value ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div className="col-span-2">
                <Label>Warna subtitle</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Warna subtitle">
                  {SUB_COLORS.map((warna) => (
                    <button
                      key={warna}
                      type="button"
                      aria-label={`Warna subtitle ${warna}`}
                      aria-pressed={subColor === warna}
                      onClick={() => setSubColor(warna)}
                      disabled={creating || !!berjalan || subStyle === 'none'}
                      className={`h-6 w-6 rounded-full ring-2 transition disabled:opacity-40 ${subColor === warna ? 'ring-orange-400' : 'ring-transparent hover:ring-white/30'}`}
                      style={{ background: warna }}
                    />
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <Label>Format, gerakan &amp; transisi</Label>
                <div className="mt-1.5 space-y-2">
                  <Select
                    aria-label="Format video"
                    value={orientation}
                    onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
                    options={FORMAT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    disabled={creating || !!berjalan}
                  />
                  <Select
                    aria-label="Gerakan kamera"
                    value={motion}
                    onChange={(e) => setMotion(e.target.value)}
                    options={MOTION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    disabled={creating || !!berjalan}
                  />
                  <Select
                    aria-label="Transisi antar scene"
                    value={transition}
                    onChange={(e) => setTransition(e.target.value)}
                    options={TRANSITION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    disabled={creating || !!berjalan}
                  />
                </div>
              </div>
              <div>
                <Label>Kualitas</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Kualitas video">
                  {[{ value: 720, label: '720p' }, { value: 1080, label: '1080p' }].map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={quality === o.value}
                      onClick={() => setQuality(o.value)}
                      disabled={creating || !!berjalan}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${quality === o.value ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <Label>Musik latar</Label>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Musik latar">
                  {MUSIK.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={music === o.value}
                      onClick={() => setMusic(o.value)}
                      disabled={creating || !!berjalan}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${music === o.value ? 'border-orange-500 bg-orange-500/15 text-orange-400' : 'border-border bg-card hover:border-orange-500/60'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {music !== 'none' && (
                  <div className="mt-2 flex items-center gap-2">
                    <Label htmlFor="shorts-volume" className="shrink-0 text-[11px]">Volume</Label>
                    <input
                      id="shorts-volume"
                      type="range"
                      min={0.05}
                      max={0.4}
                      step={0.01}
                      value={musicVolume}
                      onChange={(e) => setMusicVolume(Number(e.target.value))}
                      disabled={creating || !!berjalan}
                      aria-label="Volume musik latar"
                      className="h-6 min-w-0 flex-1 cursor-pointer accent-orange-500 disabled:opacity-50"
                    />
                    <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">{Math.round(250 * musicVolume)}%</span>
                  </div>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">Musik otomatis mengecil saat suara berbicara (ducking).</p>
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
            {voicesLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat voice tambahan…</p>}
            {!voicesLoading && voiceOptions.length > 0 && (
              <>
                <Label htmlFor="shorts-voice">Voice</Label>
                <Select id="shorts-voice" className="mt-1.5" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} options={voiceOptions} disabled={creating || !!berjalan} />
              </>
            )}

            <div className={`mt-3 rounded-xl border p-3 text-sm ${gratis ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-surface/50'}`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold">Biaya generate</span>
                {gratis ? (
                  <span className="inline-flex items-center gap-1 font-black text-emerald-400">
                    <ShieldCheck className="h-4 w-4" /> {isAdmin ? 'Gratis · Admin' : 'Gratis (Unlimited)'}
                  </span>
                ) : (
                  <span className="font-black tabular-nums text-orange-400">{formatRp(HARGA_SHORT)}</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isAdmin
                  ? 'Admin memakai akun server ARKX Nxbot yang sudah Unlimited.'
                  : unlimitedAktif
                    ? `Paket Unlimited aktif s/d ${wallet?.unlimited?.expires_at ? new Date(wallet.unlimited.expires_at.replace(' ', 'T') + 'Z').toLocaleString('id-ID') : 'masa aktif'} — short gratis.`
                    : `Dipotong dari saldo ARKX Nxbot${wallet ? ` (saldo ${formatRp(wallet.balance)})` : ''}. Paket Unlimited aktif → gratis.`}
                {' '}Satu short berjalan per akun.
              </p>
            </div>
            <Button onClick={mulai} disabled={creating || !!berjalan} loading={creating} className="mt-3 min-h-[44px] w-full">
              <Sparkles className="h-4 w-4" /> {berjalan ? 'Short sedang diproses…' : 'Buat Short'}
            </Button>
            {error && <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
            {info && <p role="status" className="mt-2 text-xs text-muted-foreground">{info}</p>}
          </Section>

          <Section
            title="Riwayat"
            icon={<History className="h-4 w-4" />}
            right={(
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => void hapusSemua()} disabled={!history.some((h) => h.status === 'done' || h.status === 'failed')} className="min-h-[36px] text-destructive hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" /> Hapus semua
                </Button>
                <Button size="sm" variant="outline" onClick={() => void muatRiwayat()} className="min-h-[36px]"><RefreshCw className="h-3.5 w-3.5" /> Muat</Button>
              </div>
            )}
          >
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada short. Riwayat tersimpan per akun.</p>
            ) : (
              <div className="space-y-2">
                {history.map((h) => (
                  <div
                    key={h.id}
                    className={`flex w-full items-center gap-2 rounded-lg border p-2.5 transition hover:border-orange-500/60 ${job?.id === h.id ? 'border-orange-500/60 bg-orange-500/5' : 'border-border'}`}
                  >
                    <button
                      type="button"
                      onClick={() => void bukaJob(h.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <Film className="h-4 w-4 shrink-0 text-orange-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{h.script?.title || h.input?.topic || `Short #${h.id}`}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{new Date(h.created_at.replace(' ', 'T') + 'Z').toLocaleString('id-ID')} · {h.input?.seconds || '?'} dtk</span>
                      </span>
                    </button>
                    {statusBadge(h)}
                    <button
                      type="button"
                      onClick={() => void hapusSatu(h)}
                      disabled={h.status === 'running' || h.status === 'queued'}
                      title={h.status === 'running' || h.status === 'queued' ? 'Tunggu selesai dulu untuk menghapus' : 'Hapus dari riwayat'}
                      aria-label={`Hapus ${h.script?.title || h.input?.topic || `Short ${h.id}`}`}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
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
                  <ProgressBar value={job.progress} label={job.stage || 'Mengantre…'} hint="AI menulis script → voice, musik & gambar → render video (server NexaBot). Boleh tutup tab; progres tersimpan." />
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
                    {job.script && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const blob = new Blob([scriptKeTeks(job.script)], { type: 'text/plain;charset=utf-8' })
                          const url = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `arkx-short-${job.id}-script.txt`
                          document.body.appendChild(a); a.click(); a.remove()
                          setTimeout(() => URL.revokeObjectURL(url), 1000)
                        }}
                        className="min-h-[40px]"
                      >
                        <Download className="h-4 w-4" /> Unduh Script
                      </Button>
                    )}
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
              <li>NexaBot menulis script dari topikmu (atau membaca script yang kamu tempel).</li>
              <li>Voice-over, musik latar, dan gambar per scene dibuat otomatis sesuai gaya pilihanmu.</li>
              <li>Video 9:16 dirender dengan subtitle teranimasi — lalu otomatis dibersihkan dari watermark sebelum tersimpan di riwayat.</li>
              <li>Semua proses berjalan di server: setelah selesai kamu dapat notifikasi dan bisa unduh MP4-nya.</li>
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
