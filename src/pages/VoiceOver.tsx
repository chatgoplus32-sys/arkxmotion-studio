import { useState, useRef, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import { Loader2, Download, Volume2, Sparkles, CheckCircle2, AlertCircle, Clock, Copy, Trash2, RefreshCw } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import {
  submitNexabotElevenLabsResult,
  fetchNexabotVoiceLibrary,
  getNexabotApiKey,
  getNexabotCookies,
  type NexabotVoiceOption,
} from '@/lib/nexabot'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, nexabotPreferServerKey, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { uploadBlobToCdn } from '@/lib/cdn'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'

// Voice Over kini memakai NexaVoice 2.0 (POST /api/v1/voice, sinkron):
// daftar suara diambil dari relay GET /voices (demo + hasil clone), hasil
// audio WAV dikembalikan langsung tanpa polling job. Tarif mengikuti jalur
// voice yang sama dengan halaman Clone Voice: model 'elevenlabs' (Rp30).
const DEMO_VOICE: NexabotVoiceOption = { id: 'demo0001', name: 'Demo Voice', provider: 'NexaVoice 2.0' }

const LANGUAGES = [
  { value: 'indonesian', label: 'Bahasa Indonesia', code: 'id-id' },
  { value: 'english', label: 'English', code: 'en-us' },
  { value: 'japanese', label: 'Japanese', code: 'ja-jp' },
  { value: 'korean', label: 'Korean', code: 'ko-kr' },
  { value: 'chinese', label: 'Chinese', code: 'zh-cn' },
  { value: 'arabic', label: 'Arabic', code: 'ar-sa' },
  { value: 'malay', label: 'Malay', code: 'ms-my' },
  { value: 'spanish', label: 'Spanish', code: 'es-es' },
  { value: 'french', label: 'French', code: 'fr-fr' },
  { value: 'german', label: 'German', code: 'de-de' },
] as const

const EFFECTS = [
  { value: 'broadcast', label: 'Broadcast' },
  { value: 'cinematic', label: 'Cinematic' },
  { value: 'podcast', label: 'Podcast' },
  { value: 'warm', label: 'Warm' },
  { value: 'bright', label: 'Bright' },
  { value: 'raw', label: 'Raw (tanpa finishing)' },
] as const

const MAX_CHARS = 5000

interface HistoryItem {
  time: string
  voice: string
  url: string
}

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

const selectCls = 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50'

export default function VoiceOverPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()

  const [prompt, setPrompt] = useState('')
  const [voices, setVoices] = useState<NexabotVoiceOption[]>([DEMO_VOICE])
  const [voiceId, setVoiceId] = useState(DEMO_VOICE.id)
  const [voicesLoading, setVoicesLoading] = useState(false)
  const [language, setLanguage] = useState<string>('indonesian')
  const [speed, setSpeed] = useState(1)
  const [effectPreset, setEffectPreset] = useState<string>('broadcast')
  const [instruct, setInstruct] = useState('')
  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [resultDuration, setResultDuration] = useState<number | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])

  const chargeRef = useRef<number | null>(null)
  const coveredRef = useRef(false)

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }
  const clearLogs = () => setLogs([])

  const isAdmin = user?.role === 'admin'
  const price = wallet?.price ?? NEXABOT_PRICE_FALLBACK
  const canRun = !!prompt.trim() && prompt.trim().length <= MAX_CHARS && !!voiceId && !!authToken && !loading &&
    (isAdmin || !!wallet?.unlimited.active || (wallet?.balance ?? 0) >= price)

  // Auth mengikuti halaman Clone Voice: kunci server bila paket menanggung
  // atau tidak ada kredensial sendiri; tiket = potongan saldo sesi ini.
  const buildAuth = async (): Promise<any> => {
    const apiKey = getNexabotApiKey()
    const cookies = getNexabotCookies()
    const ticket = chargeRef.current
    let serverReady = !!wallet?.server_key?.available
    if (authToken) {
      const fresh = await fetchNexabotWallet(authToken).catch(() => null)
      if (fresh) {
        setWallet(fresh)
        serverReady = !!fresh.server_key?.available
      }
    }
    if (nexabotPreferServerKey({
      hasOwnKey: !!(apiKey || cookies),
      serverReady,
      coveredByPackage: coveredRef.current,
      isAdmin: user?.role === 'admin',
    })) return { master: true, ticket }
    if (apiKey || cookies) return { apiKey, cookies, ticket }
    throw new Error('ARKX Nxbot: tidak ada API key/sesi sendiri dan kredensial server belum tersedia — top up ARKX Nxbot / ambil paket, atau tambahkan API key di halaman Providers.')
  }

  const loadVoices = async () => {
    if (!authToken) return
    setVoicesLoading(true)
    try {
      const auth = await buildAuth()
      const { voices: list } = await fetchNexabotVoiceLibrary(auth)
      // Voice ElevenLabs langsung (source='elevenlabs') hanya bisa lewat
      // halaman Clone Voice; di sini tampilkan voice Nexabot/NexaVoice saja.
      const nexabotVoices = list.filter((v) => v.source !== 'elevenlabs')
      const gabung = nexabotVoices.some((v) => v.id === DEMO_VOICE.id)
        ? nexabotVoices
        : [DEMO_VOICE, ...nexabotVoices]
      setVoices(gabung)
      setVoiceId((prev) => (gabung.some((v) => v.id === prev) ? prev : gabung[0]?.id || DEMO_VOICE.id))
      addLog(`🎙️ ${gabung.length} suara dimuat (termasuk hasil clone di akun yang dipakai)`, 'success')
    } catch (err: any) {
      // Daftar gagal dimuat tidak mengunci halaman: Demo Voice selalu tersedia.
      setVoices([DEMO_VOICE])
      setVoiceId(DEMO_VOICE.id)
      addLog(`⚠️ Daftar suara gagal dimuat (${err?.message || 'error'}) — memakai Demo Voice`, 'warn')
    } finally {
      setVoicesLoading(false)
    }
  }

  useEffect(() => {
    if (!authToken) return
    fetchNexabotWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
    void loadVoices()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken])

  const runTts = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai Voice Over.', 'warning')
      return
    }
    const text = prompt.trim()
    if (!text) {
      addToast('⚠️ Tulis teks yang mau dijadikan suara dulu!', 'warning')
      return
    }
    if (text.length > MAX_CHARS) {
      addToast(`⚠️ Teks maksimal ${MAX_CHARS} karakter.`, 'warning')
      return
    }
    if (!voiceId) {
      addToast('⚠️ Pilih suara dulu.', 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setResultDuration(undefined)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])
    chargeRef.current = null
    coveredRef.current = false
    const trackId = startGenerationTask({
      page: 'voice-over',
      model: `Voice Over · ${voiceId}`,
      prompt: text.slice(0, 500),
      provider: 'nexabot',
    })

    const startTime = Date.now()
    const voiceName = voices.find((v) => v.id === voiceId)?.name || voiceId
    addLog(`🎙️ NexaVoice 2.0 — voice: ${voiceName}, bahasa: ${language}, ${text.length} karakter`)

    const logId = await logGenerationStart({
      page: 'voice-over',
      provider: 'nexabot',
      model: `nexavoice · ${voiceId}`,
      prompt: text.slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    let usageId: number | null = null
    try {
      // [1/3] Potong saldo (gratis kalau admin / paket Unlimited aktif).
      if (!isAdmin) {
        const charge = await chargeNexabotWallet(authToken, 'elevenlabs')
        usageId = charge.usageId
        chargeRef.current = charge.usageId
        coveredRef.current = charge.unlimited
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? `[1/3] 🎟️ Paket Unlimited aktif — generate ini gratis`
          : `[1/3] 💰 Saldo terpotong ${new Intl.NumberFormat('id-ID').format(charge.deducted)} ✓`, 'success')
      } else {
        addLog(`[1/3] ⚡ Admin mode — skip saldo`, 'info')
      }

      // [2/3] Generate sinkron lewat relay (NexaVoice 2.0 / web generator).
      setTaskStatus('running')
      setStatusText('Membuat suara di ARKX Nxbot (NexaVoice 2.0)...')
      addLog(`[2/3] 🚀 Generate suara...`, 'info')
      const auth = await buildAuth()
      if (auth.master) addLog('🏦 Memakai kunci ARKX Nxbot milik server', 'info')
      const langCode = LANGUAGES.find((l) => l.value === language)?.code || 'id-id'
      const hasil = await submitNexabotElevenLabsResult({
        text,
        speakerId: voiceId,
        languageCode: langCode,
        language,
        speed,
        effectPreset,
        instruct: instruct.trim() || undefined,
      }, auth)
      addLog(`✅ Audio diterima dari upstream${hasil.duration ? ` (${hasil.duration.toFixed(2)} detik)` : ''}`, 'success')
      if (hasil.creditCost != null) {
        addLog(`💳 Kredit upstream: ${hasil.creditCost}${hasil.creditBalance != null ? ` · sisa ${hasil.creditBalance}` : ''}`, 'info')
      }

      // [3/3] Simpan permanen ke CDN; gagal pun URL upstream tetap dipakai.
      setStatusText('Menyimpan hasil...')
      let finalUrl = hasil.url
      try {
        addLog(`[3/3] 📤 Menyimpan hasil permanen ke CDN...`, 'info')
        const blob = await (await fetch(hasil.url)).blob()
        const up = await uploadBlobToCdn(blob, `nexavoice-${Date.now()}.wav`, (pct) => {
          setStatusText(`Upload CDN ${pct}%...`)
        })
        if (up.ok && up.url) {
          finalUrl = up.url
          addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success')
        } else {
          addLog(`[3/3] ⚠️ Simpan permanen gagal (${up.error}), pakai URL upstream`, 'warn')
        }
      } catch (e: any) {
        addLog(`[3/3] ⚠️ Simpan permanen gagal (${e.message}), pakai URL upstream`, 'warn')
      }

      setResultUrl(finalUrl)
      setResultDuration(hasil.duration)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${finalUrl.slice(0, 60)}...`, 'success')
      addResult({
        id: `nexavoice-${Date.now()}`,
        url: finalUrl,
        prompt: text.slice(0, 500),
        date: new Date().toISOString(),
        page: 'voice-over',
        kind: 'audio',
        provider: 'nexabot',
        model: `Voice Over · ${voiceName}`,
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), voice: voiceName, url: finalUrl },
        ...prev,
      ])
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: finalUrl, duration_ms: Date.now() - startTime })
      addToast('✅ Voice Over selesai!', 'success')
    } catch (e: any) {
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      // Generate gagal → kembalikan saldo yang sudah terpotong.
      if (authToken && usageId && !isAdmin && !coveredRef.current) {
        const refunded = await refundNexabotWallet(authToken, usageId)
        if (refunded !== null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`↩️ Saldo dikembalikan (refund) ✓`, 'success')
        }
      }
      if (logId) logGenerationFailed(logId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'Voice Over gagal'}`, 'error')
    } finally {
      removeActiveTask(trackId)
      chargeRef.current = null
      setLoading(false)
    }
  }

  const pageActive = usePageActive()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageActive) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRun) {
        e.preventDefault()
        void runTts()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <PageContent>
      <PageHeader
        title="🎙️ Voice Over"
        desc="Ubah teks menjadi suara natural dengan NexaVoice 2.0 (ARKX Nxbot). Pilih suara — termasuk hasil clone Anda dari halaman Clone Voice — atur bahasa dan karakternya, lalu generate. Hasil WAV siap dipakai untuk voiceover video."
      />

      {/* Feature badges */}
      <div className="flex flex-wrap gap-2 mb-6">
        {['🗣️ NexaVoice 2.0 · 658 Bahasa', '🧬 Suara Clone + Demo', '🎚️ Speed · Efek · Instruct Vokal', `💠 ${new Intl.NumberFormat('id-ID').format(price)}/generate`].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && wallet && !wallet.unlimited.active && wallet.balance < price && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo ARKX Nxbot tidak cukup ({new Intl.NumberFormat('id-ID').format(wallet.balance)}). Top up atau ambil Paket Unlimited di halaman <strong>Top Up ARKX Nxbot</strong>.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Input */}
        <Section title="📝 Input" className="!p-6">
          {/* Voice picker */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <Label>🗣️ Pilih Voice</Label>
              <button
                type="button"
                onClick={() => void loadVoices()}
                disabled={voicesLoading || loading}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-40"
              >
                <RefreshCw className={`h-3 w-3 ${voicesLoading ? 'animate-spin' : ''}`} /> Muat ulang
              </button>
            </div>
            <select
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              className={selectCls}
              disabled={loading}
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.provider}{v.isCloned ? ' (clone)' : ''}
                </option>
              ))}
            </select>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Suara hasil clone dibuat di halaman <strong>Clone Voice</strong>. Clone lewat kunci server tersimpan di akun ARKX Nxbot server.
            </div>
          </div>

          {/* Language + effect */}
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div>
              <Label className="mb-2 block">🌐 Bahasa Output</Label>
              <select value={language} onChange={(e) => setLanguage(e.target.value)} className={selectCls} disabled={loading}>
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
            </div>
            <div>
              <Label className="mb-2 block">🎚️ Effect Preset</Label>
              <select value={effectPreset} onChange={(e) => setEffectPreset(e.target.value)} className={selectCls} disabled={loading}>
                {EFFECTS.map((e) => (
                  <option key={e.value} value={e.value}>{e.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Speed + instruct */}
          <div className="mb-4">
            <Label className="mb-2 block">⏩ Kecepatan: <span className="text-primary">{speed.toFixed(2)}×</span></Label>
            <input
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full accent-primary"
              disabled={loading}
            />
          </div>
          <div className="mb-4">
            <Label className="mb-2 block">🎭 Karakter Vokal <span className="text-muted-foreground font-normal">(opsional)</span></Label>
            <input
              type="text"
              value={instruct}
              onChange={(e) => setInstruct(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder='Contoh: female, young adult, high pitch, whisper'
              disabled={loading}
            />
          </div>

          {/* Prompt */}
          <div className="mb-4">
            <Label className="mb-2 block">✏️ Teks yang Dibacakan</Label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full h-40 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder="Tulis atau tempel teks di sini (maks 5000 karakter). Tag ekspresi seperti [laughter] atau [pause 500ms] bisa diselipkan langsung di teks. Contoh: Halo, selamat datang di channel kami!"
              disabled={loading}
            />
            <div className={`mt-1 text-[11px] ${prompt.trim().length > MAX_CHARS ? 'text-red-400' : 'text-muted-foreground'}`}>
              {prompt.trim().length} / {MAX_CHARS} karakter
            </div>
          </div>

          <Button
            onClick={runTts}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Menyiapkan...' : taskStatus === 'running' ? `⏳ ${statusText || 'Membuat suara...'}` : '🚀 Buat Voice Over'}
          </Button>
          <div className="mt-2 text-[11px] text-muted-foreground text-center">Generate menunggu sampai suara jadi di upstream (biasanya beberapa detik, maks ±3 menit) — jangan tutup halaman ini.</div>
        </Section>

        {/* Right: Output */}
        <Section title="📤 Hasil" className="!p-6">
          <div className="mb-4">
            {taskStatus === 'idle' && (
              <span className="text-sm text-muted-foreground">Belum ada generate yang dijalankan.</span>
            )}
            {taskStatus === 'submitting' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Menyiapkan...
              </span>
            )}
            {taskStatus === 'running' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Clock className="h-4 w-4 animate-spin" /> {statusText || 'Memproses...'}
              </span>
            )}
            {taskStatus === 'success' && (
              <span className="text-sm text-green-400 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" /> Selesai!{resultDuration ? ` (${resultDuration.toFixed(2)} detik)` : ''}
              </span>
            )}
            {taskStatus === 'error' && (
              <span className="text-sm text-red-400 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> Error: {error || 'Unknown error'}
                <button
                  type="button"
                  onClick={runTts}
                  disabled={loading}
                  className="ml-2 px-2 py-0.5 rounded border border-red-400/40 text-xs hover:bg-red-500/20"
                >
                  Coba lagi
                </button>
              </span>
            )}
          </div>

          <div className="min-h-[140px]">
            {resultUrl ? (
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="p-4 bg-surface-secondary">
                  <audio src={resultUrl} controls className="w-full" />
                </div>
                <div className="p-2 flex items-center justify-center gap-4">
                  <a href={resultUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">🔗 Buka Full</a>
                  <a href={resultUrl} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    <Download className="h-3 w-3" /> Download
                  </a>
                </div>
              </div>
            ) : (
              <EmptyState icon={<Volume2 className="h-12 w-12" />} title="Belum ada hasil" description="Pilih voice, tulis teks, lalu klik Buat Voice Over." />
            )}
          </div>

          {/* History */}
          {history.length > 0 && (
            <div className="mt-6 pt-4 border-t border-border">
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">Riwayat</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {history.map((h, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/50">
                    <Volume2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="text-muted-foreground">{h.time}</span>
                    <span className="text-muted-foreground truncate">{h.voice}</span>
                    <a href={h.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline shrink-0">buka</a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Section>
      </div>

      {/* Log Detail */}
      <Section title="🧾 Log Detail" sub={`Total ${logs.length} entri`}>
        <LogDetailActions logs={logs} onClear={clearLogs} />
        <div className="flex gap-2 mb-2">
          <button
            onClick={() => {
              const text = logs.map((l) => `[${l.time}] ${l.msg}`).join('\n')
              navigator.clipboard.writeText(text)
              addToast('📋 Log dicopy!')
            }}
            disabled={logs.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
          >
            <Copy className="h-3 w-3" /> Copy
          </button>
          <button
            onClick={() => { setLogs([]); addToast('🗑️ Log dihapus') }}
            disabled={logs.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
          >
            <Trash2 className="h-3 w-3" /> Hapus
          </button>
        </div>
        <div className="rounded-xl border border-border/60 bg-black/40 p-2 max-h-64 overflow-y-auto overflow-x-hidden text-[11px] font-mono min-w-0">
          {logs.length === 0 ? (
            <div className="text-muted-foreground px-1 py-2">Belum ada log. Jalankan generate untuk melihat detail proses.</div>
          ) : logs.map((log, i) => (
            <div key={i} className={`break-all min-w-0 px-1 py-0.5 ${
              log.level === 'error' ? 'text-red-400' :
              log.level === 'warn' ? 'text-amber-400' :
              log.level === 'success' ? 'text-emerald-400' :
              'text-muted-foreground'
            }`}>
              [{log.time}] {log.msg}
            </div>
          ))}
        </div>
      </Section>
    </PageContent>
  )
}
