import { useEffect, useMemo, useRef, useState } from 'react'
import { PageContent, PageHeader } from '@/components/layout'
import { Button, Label, Section } from '@/components/ui'
import { AlertCircle, CheckCircle2, Download, Loader2, Music, Sparkles, Trash2 } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { useProviderManager } from '@/stores/providerManager'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import { uploadFileToKie, type EmixKieProvider } from '@/lib/emixKie'
import { fetchKieWallet, chargeKieWallet, refundKieWallet, type KieWallet } from '@/lib/kieWallet'
import { isServerKey } from '@/lib/providerServerKey'
import { formatRp } from '@/lib/payment'
import { uploadToCatbox } from '@/lib/roboneo'
import {
  SUNO_MIN_CREDITS,
  SUNO_MODELS,
  pollSunoMusic,
  submitSunoMusic,
  sunoUpstreamModel,
  type SunoMode,
  type SunoModel,
  type SunoTrack,
} from '@/lib/emixKieMusic'
import { logGenerationComplete, logGenerationFailed, logGenerationStart } from '@/lib/generationLog'
import { addResult, removeActiveTask, startGenerationTask } from '@/lib/backgroundTasks'

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

const PRESETS = [
  {
    key: 'pop',
    label: '🎼 Pop Akustik',
    prompt: 'Lagu pop akustik Indonesia yang emosional tentang rindu rumah saat merantau, diiringi petikan gitar lembut dan piano hangat.',
    style: 'Indonesian Acoustic Pop, Warm Emotional Vocals, Soft Guitar, Gentle Piano, 88 BPM',
  },
  {
    key: 'koplo',
    label: '🪘 Dangdut Koplo',
    prompt: 'Lagu dangdut koplo modern yang ceria dan asyik buat joget TikTok, beat kendang kempul energik, lirik santai berbahasa Indonesia.',
    style: 'Modern Dangdut Koplo, Energetic Kendang, Catchy Synth Hook, Upbeat Indonesian Vocals, 138 BPM',
  },
  {
    key: 'lofi',
    label: '☕ Lo-Fi Chill',
    prompt: 'Musik lo-fi chill instrumental untuk menemani kerja malam dan santai, suara hujan halus, rhodes piano lembut, drum pelan.',
    style: 'Lo-Fi Chillhop, Warm Rhodes Piano, Vinyl Crackle, Soft Rain Ambience, Relaxing Beat, 78 BPM',
    instrumental: true,
  },
  {
    key: 'drama',
    label: '🎬 Soundtrack Drama',
    prompt: 'Soundtrack sinematik untuk mini drama YouTube tentang perjuangan keluarga, diawali piano sedih lalu naik dramatis dengan orkestra strings.',
    style: 'Cinematic Emotional Soundtrack, Dramatic Strings, Expressive Piano, Hopeful Climax, 95 BPM',
  },
] as const

function maskKey(key: string): string {
  const clean = String(key || '')
  if (clean.length <= 9) return clean
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export default function SunoMusicPage() {
  const addToast = useToastStore((s) => s.addToast)
  const providerKeys = useProviderManager((s) => s.keys)
  const audioInputRef = useRef<HTMLInputElement>(null)
  const authToken = useAuthStore((s) => s.token)
  const authRole = useAuthStore((s) => s.user?.role)

  // Provider Emix dihapus 2026-12-08 — Suno kini hanya memakai Kie AI.
  const [provider] = useState<EmixKieProvider>('kie')
  const [kieWallet, setKieWallet] = useState<KieWallet | null>(null)
  const [model, setModel] = useState<SunoModel>('V6')
  const [mode, setMode] = useState<SunoMode>('simple')
  const [instrumental, setInstrumental] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [style, setStyle] = useState('')
  const [title, setTitle] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [negativeTags, setNegativeTags] = useState('')
  const [vocalGender, setVocalGender] = useState('')
  const [coverAudioFile, setCoverAudioFile] = useState<File | null>(null)
  const [coverAudioUrl, setCoverAudioUrl] = useState('')
  const [audioWeight, setAudioWeight] = useState(0.65)
  const [styleWeight, setStyleWeight] = useState(0.65)

  const [loading, setLoading] = useState(false)
  const [errorState, setErrorState] = useState<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [taskId, setTaskId] = useState<string | null>(null)
  const [tracks, setTracks] = useState<SunoTrack[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [usedKey, setUsedKey] = useState<string>('')

  const keyCount = (providerKeys[provider] || []).length
  // Token pool server siap dipakai sebagai fallback bila semua kunci member
  // habis kredit (rotasi pool, Des 2026) — sama seperti Motion/Edit Image.
  const kieServerReady = !!kieWallet?.server_key?.available
  const kieChargeNow = kieWallet?.models?.[sunoUpstreamModel(mode)] ?? kieWallet?.charge ?? 1500

  useEffect(() => {
    if (!authToken) return
    let alive = true
    fetchKieWallet(authToken)
      .then((w) => { if (alive && w) setKieWallet(w) })
      .catch(() => {})
    return () => { alive = false }
  }, [authToken])

  const inputClass = useMemo(
    () => 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50',
    [],
  )

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    setMode('simple')
    setPrompt(preset.prompt)
    setStyle(preset.style)
    setInstrumental('instrumental' in preset ? !!preset.instrumental : false)
  }

  const validate = (): string | null => {
    if (keyCount === 0 && !kieServerReady) {
      return 'Belum ada API key Kie AI. Tambahkan dulu di menu Kelola Token, atau top up saldo Kie AI supaya bisa memakai token server.'
    }
    if (mode === 'cover') {
      if (!coverAudioFile && !coverAudioUrl.trim()) return 'Mode Cover butuh file audio atau URL audio sumber.'
      if (!style.trim() && !lyrics.trim()) return 'Isi Gaya aransemen atau Lirik cover.'
      return null
    }
    if (mode === 'simple') {
      if (!prompt.trim() && !style.trim()) return 'Isi ide lagu atau gaya musik.'
      return null
    }
    if (!title.trim()) return 'Judul wajib diisi pada mode Kustom.'
    if (!style.trim() && !lyrics.trim() && !negativeTags.trim()) return 'Isi minimal gaya musik atau lirik.'
    return null
  }

  const run = async () => {
    const invalid = validate()
    if (invalid) {
      addToast(`⚠️ ${invalid}`, 'warning')
      return
    }

    setLoading(true)
    setStatus('submitting')
    setStatusText('Menyiapkan...')
    setErrorState(null)
    setTracks([])
    setTaskId(null)
    setUsedKey('')
    setLogs([])
    addLog(`🎵 Suno ${model.replace(/_/g, '.')} · ${mode} · Kie AI`, 'info')

    const localTaskId = startGenerationTask({
      page: 'suno-music',
      model: `Suno ${model.replace(/_/g, '.')}`,
      prompt: (mode === 'cover' ? style : prompt || style).trim().slice(0, 500),
      provider,
    })
    const startedAt = Date.now()
    const logId = await logGenerationStart({
      page: 'suno-music',
      provider,
      model,
      prompt: (mode === 'cover' ? style : prompt || style).trim().slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    try {
      // Tiket /deduct untuk percobaan token pool server (diisi di dalam
      // callback rotasi saat apiKey adalah sentinel server; refund bila
      // rotasi akhirnya gagal — pola yang sama seperti Motion Control).
      let sunoChargeUsageId: number | null = null
      const rotation = await withTokenRotation<SunoTrack[]>(
        provider,
        async (apiKey, key) => {
          setUsedKey(key.name)
          // Jalur token server Kie: potong saldo Rupiah DULU (member non-admin),
          // lalu kirim usage_id sebagai tiket ke relay. Gagal → refund.
          // Tamu tanpa login tidak bisa memakai token server (relay butuh JWT).
          if (isServerKey(apiKey)) {
            if (!authToken) throw new Error('Login dulu untuk memakai token server Kie AI')
            if (authRole !== 'admin') {
              const charge = await chargeKieWallet(authToken, sunoUpstreamModel(mode))
              sunoChargeUsageId = charge.usageId ?? null
              setKieWallet((w) => (w ? { ...w, balance: charge.balance } : w))
              addLog(`💰 ${formatRp(charge.deducted)} dipotong dari saldo Kie AI · sisa ${formatRp(charge.balance)}`, 'info')
            } else {
              addLog('⚡ Admin mode — token server Kie AI, tanpa potongan saldo', 'info')
            }
          }
          let uploadUrl = coverAudioUrl.trim()
          if (mode === 'cover' && coverAudioFile && !uploadUrl) {
            setStatusText('Upload audio sumber...')
            addLog(`Upload audio sumber ke ${provider === 'kie' ? 'Kie AI' : 'host publik'}...`)
            uploadUrl = provider === 'kie'
              ? await uploadFileToKie(coverAudioFile, apiKey, 'arkxmotion/suno/audio', sunoChargeUsageId)
              : await uploadToCatbox(coverAudioFile, 'audio')
            addLog(`✅ Audio: ${uploadUrl.slice(0, 80)}...`, 'success')
          }

          setStatusText('Mengirim tugas lagu...')
          addLog(`Submit ke Suno ${model.replace(/_/g, '.')} dengan kunci "${key.name}" (${maskKey(key.key)})`)
          const id = await submitSunoMusic({
            provider,
            apiKey,
            model,
            mode,
            instrumental,
            prompt,
            style,
            title,
            lyrics,
            negativeTags,
            vocalGender,
            uploadUrl,
            audioWeight,
            styleWeight,
          }, sunoChargeUsageId)
          addLog(`Task ID: ${id.slice(0, 32)}...`, 'success')
          setTaskId(id)
          setStatus('running')

          const deadline = Date.now() + 8 * 60 * 1000
          let poll = 0
          while (Date.now() < deadline) {
            await wait(poll === 0 ? 3000 : 5000)
            poll += 1
            const result = await pollSunoMusic(provider, apiKey, id, sunoChargeUsageId)
            setStatusText(`Memproses lagu · ${poll}× cek`)
            addLog(`Cek #${poll}: ${result.state}${result.tracks.length ? ` · ${result.tracks.length} trek` : ''}`, 'debug')
            if (result.state === 'success') return result.tracks
            if (result.state === 'fail') throw new Error(result.error || 'Tugas musik gagal di penyedia')
          }
          throw new Error('Timeout menunggu lagu selesai')
        },
        {
          requiredCredits: SUNO_MIN_CREDITS,
          onKeyChecked: (key, balance) => addLog(
            `Saldo "${key.name}" (${maskKey(key.key)}): ${balance == null ? 'tidak terbaca' : `${balance} kredit`}`,
          ),
          onKeySwitch: (from, to, attempt) => addLog(
            `🔄 Ganti kunci #${attempt}: "${from.name}" → "${to.name}"`,
            'warn',
          ),
          onError: (err, key) => {
            if (detectTokenError(provider, err)) addLog(`Kunci "${key.name}" gagal: ${err?.message || err}`, 'warn')
          },
        },
      )

      if (!rotation.ok || !rotation.result?.length) {
        if (sunoChargeUsageId && authToken) {
          const refunded = await refundKieWallet(authToken, { usage_id: sunoChargeUsageId })
          if (refunded != null) {
            setKieWallet((w) => (w ? { ...w, balance: refunded } : w))
            addLog(`💸 Saldo Kie AI dikembalikan ✓ sisa ${formatRp(refunded)}`, 'warn')
          }
        }
        throw new Error(rotation.error || 'Lagu selesai tapi tidak ada URL audio')
      }
      const finalTracks = rotation.result
      setTracks(finalTracks)
      setStatus('success')
      setStatusText(`${finalTracks.length} variasi lagu siap`)
      addLog(`✅ Selesai — ${finalTracks.length} variasi lagu`, 'success')
      addToast(`✅ ${finalTracks.length} lagu siap diputar & diunduh`, 'success')
      removeActiveTask(localTaskId)
      if (logId != null) {
        await logGenerationComplete(logId, {
          status: 'completed',
          result_url: finalTracks[0]?.audioUrl,
          duration_ms: Date.now() - startedAt,
        })
      }
      addResult({
        id: localTaskId,
        url: finalTracks[0]?.audioUrl || '',
        prompt: (mode === 'cover' ? style : prompt || style).trim().slice(0, 500),
        date: new Date().toISOString(),
        page: 'suno-music',
        kind: 'audio',
        provider,
        model: `Suno ${model.replace(/_/g, '.')}`,
      }, { notify: true })
    } catch (err: any) {
      const message = err?.message || 'Gagal membuat lagu'
      setErrorState(message)
      setStatus('error')
      setStatusText(message)
      addLog(`❌ ${message}`, 'error')
      addToast(`⚠️ ${message}`, 'error')
      removeActiveTask(localTaskId)
      if (logId != null) await logGenerationFailed(logId, message, Date.now() - startedAt)
    } finally {
      setLoading(false)
    }
  }

  const isCover = mode === 'cover'
  const canRun = !loading && (keyCount > 0 || kieServerReady)

  return (
    <PageContent>
      <PageHeader
        title="🎵 Suno Music"
        desc="Buat lagu AI memakai kunci Kie AI dari menu Kelola Token — atau token server bila kunci sendiri habis kredit (dipotong dari saldo Kie AI). Mode Simpel, Kustom, atau Cover — hasil 2 variasi MP3 siap diputar dan diunduh."
      />

      <div className="flex flex-wrap gap-2 mb-6">
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">8 versi Suno V6–V4</span>
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">Vokal & Instrumental</span>
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">Cover dari audio sendiri</span>
      </div>

      {keyCount === 0 && kieServerReady && (
        <div className="mb-6 p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-sm flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Tidak ada API key sendiri — generate memakai token server Kie AI, {formatRp(kieChargeNow)}/lagu dari saldo Kie AI (sisa {formatRp(kieWallet?.balance ?? 0)}).</span>
        </div>
      )}

      {keyCount === 0 && !kieServerReady && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm flex items-start gap-2">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Belum ada API key untuk provider ini. Tambahkan di menu <strong>Kelola Token</strong> (/providers), atau top up saldo Kie AI supaya bisa memakai token server, lalu kembali ke halaman ini.</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="🎚️ Pengaturan Lagu" className="!p-6">
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div>
              <Label className="mb-2 block">Penyedia</Label>
              <div className={inputClass}>Kie AI</div>
              <p className="text-[11px] text-muted-foreground mt-1">{keyCount} key tersedia · saldo dicek otomatis{kieServerReady ? ` · token server siap (${formatRp(kieChargeNow)}/lagu)` : ''}</p>
            </div>
            <div>
              <Label className="mb-2 block">Model Suno</Label>
              <select value={model} onChange={(e) => setModel(e.target.value as SunoModel)} className={inputClass}>
                {SUNO_MODELS.map((m) => (
                  <option key={m} value={m}>Suno {m.replace(/_/g, '.')}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="mb-4">
            <Label className="mb-2 block">Mode</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['simple', 'custom', 'cover'] as SunoMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-2 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    mode === m ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m === 'simple' ? 'Simpel' : m === 'custom' ? 'Kustom' : 'Cover'}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 mb-4 text-sm text-foreground cursor-pointer">
            <input type="checkbox" checked={instrumental} onChange={(e) => setInstrumental(e.target.checked)} className="accent-primary" />
            Instrumental (tanpa vokal)
          </label>

          {isCover && (
            <div className="mb-4">
              <Label className="mb-2 block">Audio Sumber Cover</Label>
              <div className="flex gap-2 mb-2">
                <button type="button" onClick={() => audioInputRef.current?.click()} className="px-3 py-2 rounded-lg bg-surface-secondary border border-border text-xs">
                  {coverAudioFile ? coverAudioFile.name.slice(0, 28) : '📁 Pilih file audio'}
                </button>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) { setCoverAudioFile(f); setCoverAudioUrl('') } }}
                />
              </div>
              <input
                value={coverAudioUrl}
                onChange={(e) => { setCoverAudioUrl(e.target.value); if (e.target.value) setCoverAudioFile(null) }}
                placeholder="Atau tempel URL audio (https://...)"
                className={inputClass}
              />
              {coverAudioFile && (
                <audio src={URL.createObjectURL(coverAudioFile)} controls className="w-full mt-2" />
              )}
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div>
                  <Label className="mb-1 block text-[11px]">Bobot audio ({audioWeight})</Label>
                  <input type="number" min={0} max={1} step={0.05} value={audioWeight} onChange={(e) => setAudioWeight(Number(e.target.value))} className={inputClass} />
                </div>
                <div>
                  <Label className="mb-1 block text-[11px]">Bobot gaya ({styleWeight})</Label>
                  <input type="number" min={0} max={1} step={0.05} value={styleWeight} onChange={(e) => setStyleWeight(Number(e.target.value))} className={inputClass} />
                </div>
              </div>
            </div>
          )}

          {mode === 'simple' && (
            <>
              <div className="mb-4">
                <Label className="mb-2 block">Ide / Tema Lagu</Label>
                <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Contoh: lagu pop akustik tentang pulang kampung..." className={`${inputClass} h-24 resize-none`} />
              </div>
              <div className="mb-4">
                <Label className="mb-2 block">Gaya Musik</Label>
                <input value={style} onChange={(e) => setStyle(e.target.value)} placeholder="Indonesian Acoustic Pop, 88 BPM..." className={inputClass} />
              </div>
              <div className="mb-4">
                <Label className="mb-2 block">Contoh Prompt Siap Pakai</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRESETS.map((p) => (
                    <button key={p.key} type="button" onClick={() => applyPreset(p)} className="px-2 py-2 rounded-lg bg-surface-secondary text-xs hover:text-primary transition-colors">
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {mode === 'custom' && (
            <>
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div>
                  <Label className="mb-1 block">Judul</Label>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <Label className="mb-1 block">Vokal</Label>
                  <select value={vocalGender} onChange={(e) => setVocalGender(e.target.value)} className={inputClass} disabled={instrumental}>
                    <option value="">Otomatis</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                </div>
              </div>
              <div className="mb-3">
                <Label className="mb-1 block">Gaya Musik</Label>
                <input value={style} onChange={(e) => setStyle(e.target.value)} className={inputClass} />
              </div>
              <div className="mb-3">
                <Label className="mb-1 block">Lirik</Label>
                <textarea value={lyrics} onChange={(e) => setLyrics(e.target.value)} placeholder="[Verse 1]..." className={`${inputClass} h-32 resize-none`} />
              </div>
              <div className="mb-4">
                <Label className="mb-1 block">Tag Negatif (opsional)</Label>
                <input value={negativeTags} onChange={(e) => setNegativeTags(e.target.value)} className={inputClass} />
              </div>
            </>
          )}

          {mode === 'cover' && (
            <div className="grid grid-cols-2 gap-2 mb-4">
              <div>
                <Label className="mb-1 block">Judul Cover</Label>
                <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
              </div>
              <div>
                <Label className="mb-1 block">Vokal</Label>
                <select value={vocalGender} onChange={(e) => setVocalGender(e.target.value)} className={inputClass} disabled={instrumental}>
                  <option value="">Otomatis</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </select>
              </div>
              <div className="col-span-2">
                <Label className="mb-1 block">Gaya / Aransemen Baru</Label>
                <input value={style} onChange={(e) => setStyle(e.target.value)} className={inputClass} />
              </div>
              <div className="col-span-2">
                <Label className="mb-1 block">Lirik Baru (opsional)</Label>
                <textarea value={lyrics} onChange={(e) => setLyrics(e.target.value)} className={`${inputClass} h-24 resize-none`} />
              </div>
            </div>
          )}

          <Button onClick={() => void run()} disabled={!canRun} className="w-full">
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {loading ? 'Memproses...' : mode === 'cover' ? 'Cover lagu AI sekarang' : 'Generate lagu AI'}
          </Button>
          {usedKey && <p className="text-[11px] text-muted-foreground mt-2">Key dipakai: {usedKey}</p>}
        </Section>

        <Section title="🎧 Hasil & Proses" className="!p-6">
          {!loading && tracks.length === 0 && status === 'idle' && (
            <div className="text-center py-12 text-muted-foreground">
              <Music className="h-10 w-10 mx-auto mb-3 opacity-50" />
              <p className="text-sm">Belum ada lagu. Isi prompt lalu klik Generate.</p>
            </div>
          )}

          {status === 'submitting' || status === 'running' ? (
            <div className="mb-4 p-3 rounded-lg bg-primary/10 border border-primary/20 text-sm flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{statusText || 'Memproses...'}</span>
            </div>
          ) : null}

          {status === 'success' && tracks.length > 0 && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-sm flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              <span>{statusText}</span>
            </div>
          )}

          {errorState && (
            <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-500 text-sm flex items-start gap-2">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{errorState}</span>
            </div>
          )}

          {tracks.length > 0 && (
            <div className="space-y-3 mb-4">
              {tracks.map((track, i) => (
                <div key={`${track.audioUrl}-${i}`} className="p-3 rounded-lg bg-surface-secondary border border-border">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{track.title}</p>
                      <p className="text-[11px] text-muted-foreground truncate">{track.tags}</p>
                    </div>
                    <a href={track.audioUrl} download={`${track.title.replace(/[^\w-]+/g, '_')}.mp3`} target="_blank" rel="noreferrer" className="p-2 rounded-lg hover:bg-primary/10 text-primary shrink-0" title="Unduh MP3">
                      <Download className="h-4 w-4" />
                    </a>
                  </div>
                  <audio src={track.audioUrl} controls preload="none" className="w-full" />
                </div>
              ))}
            </div>
          )}

          {taskId && (
            <p className="text-[11px] text-muted-foreground break-all mb-4">Task ID: {taskId}</p>
          )}

          <div className="border-t border-border pt-3">
            <div className="flex items-center justify-between mb-2">
              <Label>Log Proses</Label>
              <button type="button" onClick={() => setLogs([])} className="p-1 rounded hover:bg-surface-secondary text-muted-foreground" title="Bersihkan log">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="h-64 overflow-y-auto rounded-lg bg-surface-secondary/60 p-2 font-mono text-[11px] space-y-0.5">
              {logs.length === 0 ? (
                <p className="text-muted-foreground">Log akan muncul di sini.</p>
              ) : logs.map((log, i) => (
                <div key={`${log.time}-${i}`} className={
                  log.level === 'error' ? 'text-red-500'
                    : log.level === 'warn' ? 'text-yellow-500'
                      : log.level === 'success' ? 'text-emerald-500'
                        : 'text-muted-foreground'
                }>
                  <span className="opacity-60">[{log.time}]</span> {log.msg}
                </div>
              ))}
            </div>
          </div>
        </Section>
      </div>
    </PageContent>
  )
}
