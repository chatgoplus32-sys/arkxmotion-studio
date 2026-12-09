import { useState, useRef, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import { Loader2, Download, Music, Sparkles, CheckCircle2, AlertCircle, Clock, Copy, Trash2 } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { submitNexabot, pollNexabotJob, downloadNexabotResult, saveNexabotResult, runWithNexabotThrottleRetry, NexabotResultError } from '@/lib/nexabot'
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { useProviderManager } from '@/stores/providerManager'
import { uploadToCatbox } from '@/lib/roboneo'
import {
  buildUniverseAiPayload, getUniverseAiParsed,
  submitUniverseAiGeneration, pollUniverseAiStatus,
  UniverseAiJobFailed, UniverseAiSubmitError, formatUniverseAiRupiah,
  universeAiCatalogEntriesByKind,
} from '@/lib/universeai'
import { fetchUniverseAiWallet, chargeUniverseAiWallet, refundUniverseAiWallet, type UniverseAiWallet } from '@/lib/universeaiWallet'
import { uploadBlobToCdn } from '@/lib/cdn'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'

interface HistoryItem {
  time: string
  jobId: string
  prompt: string
  url: string
}

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

export default function MusicGeneratorPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()

  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])

  const nbChargeRef = useRef<{ usageId: number | null } | null>(null)

  // ── Provider ARKX Studio (UniverseAI): Suno + cover, wallet combo ──
  const UA_MODELS = universeAiCatalogEntriesByKind('audio')
  const [providerTab, setProviderTab] = useState<'nexabot' | 'universeai'>('nexabot')
  const [uaModel, setUaModel] = useState(UA_MODELS[0]?.value ?? '')
  const [uaLyrics, setUaLyrics] = useState('')
  const [uaInstrumental, setUaInstrumental] = useState(false)
  const [uaTitle, setUaTitle] = useState('')
  const [uaAudioFile, setUaAudioFile] = useState<File | null>(null)
  const uaAudioInputRef = useRef<HTMLInputElement>(null)
  const [universeAiWallet, setUniverseAiWallet] = useState<UniverseAiWallet | null>(null)
  const uaChargeRef = useRef<{ batchId: string; usageId: number | null } | null>(null)
  const isUa = providerTab === 'universeai'
  const uaParsed = isUa ? getUniverseAiParsed(uaModel) : null
  const uaIsCover = uaParsed?.mode.value === 'cover'
  const uaPriceNow = uaParsed?.spec.prices[0]?.price ?? 900

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }
  const clearLogs = () => setLogs([])

  useEffect(() => {
    if (!authToken) return
    fetchNexabotWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
    fetchUniverseAiWallet(authToken).then((w) => { if (w) setUniverseAiWallet(w) }).catch(() => {})
  }, [authToken])

  const isAdmin = user?.role === 'admin'
  const canRun = isUa
    ? !!authToken && !loading && (uaIsCover ? !!uaAudioFile : !!prompt.trim()) &&
      (isAdmin || !universeAiWallet || (universeAiWallet.balance ?? 0) >= uaPriceNow)
    : !!prompt.trim() && !!authToken && !loading &&
      (isAdmin || !!wallet?.unlimited.active || (wallet?.balance ?? 0) >= (wallet?.price ?? NEXABOT_PRICE_FALLBACK))

  const runUniverseAiMusic = async (trackId: string, startTime: number) => {
    if (!uaParsed) {
      addToast('⚠️ Model ARKX Studio tidak dikenal.', 'warning')
      removeActiveTask(trackId)
      setLoading(false)
      return
    }
    const promptText = prompt.trim()
    const uaLogId = await logGenerationStart({
      page: 'music-generator',
      provider: 'universeai',
      model: uaParsed.spec.id,
      prompt: (promptText || (uaIsCover ? 'Nonax Cover' : '')).slice(0, 500),
      credits: 0,
      slot_count: 1,
    })
    try {
      let audioUrl: string | undefined
      if (uaIsCover && uaAudioFile) {
        setStatusText('Upload musik...')
        audioUrl = await uploadToCatbox(uaAudioFile, 'audio', (msg, pct) => {
          setStatusText(pct != null ? `Upload musik ${Math.round(pct)}%` : `Upload musik ${msg}`)
        })
        addLog(`✅ Musik terupload: ${audioUrl.slice(0, 60)}`, 'success')
      }
      const built = buildUniverseAiPayload(uaParsed, {
        prompt: promptText || undefined,
        audioUrl,
        lyrics: uaLyrics.trim() || undefined,
        instrumental: uaParsed.spec.music?.lyrics ? uaInstrumental : undefined,
        title: uaTitle.trim() || undefined,
      })
      if (!isAdmin && authToken) {
        if ((universeAiWallet?.balance ?? 0) < built.price) {
          throw new Error(`Saldo ARKX Studio tidak cukup (${formatUniverseAiRupiah(universeAiWallet?.balance ?? 0)}, butuh ${formatUniverseAiRupiah(built.price)}). Top up di halaman Top Up ARKX Studio.`)
        }
        const charge = await chargeUniverseAiWallet(authToken, built.comboKey, 1)
        uaChargeRef.current = { batchId: charge.batchId, usageId: charge.usageId ?? null }
        setUniverseAiWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(`💰 Saldo ARKX Studio terpotong ${formatUniverseAiRupiah(charge.deducted)} ✓ sisa ${formatUniverseAiRupiah(charge.balance)}`, 'success')
      } else if (isAdmin) {
        addLog(`⚡ Admin mode — skip saldo`, 'info')
      }
      setTaskStatus('running')
      setStatusText('Submit ke ARKX Studio...')
      addLog(`🎵 Music Generator ARKX Studio — ${uaParsed.spec.name} (${formatUniverseAiRupiah(built.price)})`, 'info')
      const submitted = await submitUniverseAiGeneration(built.payload, uaChargeRef.current?.usageId ?? null)
      const { url } = await pollUniverseAiStatus(submitted.taskId, {
        onLog: (msg, level) => addLog(msg, level as any),
        onStatus: (text, pct) => setStatusText(`${text} ${Math.round(pct || 0)}%`),
      })
      setResultUrl(url)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
      const tid = `music-generator-universeai-${Date.now()}`
      addResult({
        id: tid, url,
        prompt: (promptText || 'Nonax Cover').slice(0, 500),
        date: new Date().toISOString(), page: 'music-generator', kind: 'audio',
        provider: 'universeai', model: uaParsed.spec.name,
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), jobId: tid, prompt: promptText || 'Nonax Cover', url },
        ...prev,
      ])
      if (uaLogId) logGenerationComplete(uaLogId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
      addToast('✅ Music Generator selesai!', 'success')
    } catch (e: any) {
      if (uaChargeRef.current && authToken &&
        (e instanceof UniverseAiJobFailed || (e instanceof UniverseAiSubmitError && e.beforeTask))) {
        const refunded = await refundUniverseAiWallet(authToken, { batch_id: uaChargeRef.current.batchId })
        if (refunded != null) {
          setUniverseAiWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`↩️ Saldo ARKX Studio dikembalikan (refund) ✓ sisa ${formatUniverseAiRupiah(refunded)}`, 'warn')
        }
      }
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      if (uaLogId) logGenerationFailed(uaLogId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'Music Generator gagal'}`, 'error')
    } finally {
      uaChargeRef.current = null
      removeActiveTask(trackId)
      setLoading(false)
    }
  }

  const runMusic = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai Music Generator.', 'warning')
      return
    }
    if (!uaIsCover && !prompt.trim()) {
      addToast('⚠️ Tulis deskripsi musik yang mau dibuat dulu!', 'warning')
      return
    }
    if (isUa && uaIsCover && !uaAudioFile) {
      addToast('⚠️ Upload file musik yang mau di-cover dulu!', 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])
    nbChargeRef.current = null
    const trackId = startGenerationTask({
      page: 'music-generator',
      model: 'Music Generator',
      prompt: prompt.trim().slice(0, 500),
      provider: 'nexabot',
    })

    const startTime = Date.now()
    const promptText = prompt.trim()

    if (isUa) {
      await runUniverseAiMusic(trackId, startTime)
      return
    }

    addLog(`🎵 Music Generator NexaBot — ${promptText.length} karakter prompt`)

    const logId = await logGenerationStart({
      page: 'music-generator',
      provider: 'nexabot',
      model: 'music',
      prompt: promptText.slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    try {
      // [1/3] Potong saldo (gratis kalau admin / paket Unlimited aktif).
      if (authToken && !isAdmin) {
        const charge = await chargeNexabotWallet(authToken, 'music')
        nbChargeRef.current = { usageId: charge.usageId }
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? `[1/3] 🎟️ Paket Unlimited aktif — generate ini gratis`
          : `[1/3] 💰 Saldo terpotong ${new Intl.NumberFormat('id-ID').format(charge.deducted)} ✓`, 'success')
      } else if (isAdmin) {
        addLog(`[1/3] ⚡ Admin mode — skip saldo`, 'info')
      }

      // Satu job music untuk auth tertentu; jalur kunci server memakai alur
      // submit/poll/download yang sama tanpa API key pribadi.
      const runJob = async (
        apiKey: string | null,
        keyInfo: { id: string; name?: string; cookies?: string } | null,
        viaMaster = false
      ): Promise<string> => {
          return await runNexabotJobWithSessionFallback<string>(
            async (auth, via) => {
              addLog(`[2/3] 🚀 Submit music via ${via}...`, 'info')
              setTaskStatus('running')
              setStatusText('Submit ke NexaBot...')

              const submit = await runWithNexabotThrottleRetry(() => submitNexabot({
                mode: 'music',
                prompt: promptText,
              }, auth, {
                onRetry: ({ status, delayMs, message }) => {
                  addLog(`⏳ ${message} (HTTP ${status}) — submit diulang dalam ${Math.ceil(delayMs / 1000)}s...`, 'warn')
                },
              }), {
                onThrottle: (waitSeconds) => {
                  addLog(`⏳ Server NexaBot sedang dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn')
                  setStatusText(`Server sibuk — menunggu ${waitSeconds}s (otomatis)...`)
                },
              })
              if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'NexaBot submit gagal')

              addLog(`✅ Task created ✓ id=${submit.jobId.slice(0, 20)}...`, 'success')
              setStatusText('Membuat musik di NexaBot (±25 detik)...')

              await pollNexabotJob(submit.jobId, auth, (msg) => {
                addLog(msg, 'debug')
                setStatusText(msg)
              }, {
                onRetry: ({ status, delayMs, message }) => {
                  addLog(`⏳ NexaBot ${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s...`, 'warn')
                },
              })

              setStatusText('Menyimpan hasil...')
              addLog(`[3/3] 📤 Menyimpan hasil permanen ke CDN...`, 'info')
              const saved = await saveNexabotResult(submit.jobId, auth, `nexabot-music-${submit.jobId}.wav`)
              if (saved.ok && saved.url) {
                addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success')
                return saved.url
              }
              addLog(`[3/3] ⚠️ Simpan di server gagal (${saved.error}) — fallback unduh + unggah...`, 'warn')

              const dl = await downloadNexabotResult(submit.jobId, auth)
              if (!dl.ok || !dl.url) throw new NexabotResultError(dl.error || 'NexaBot download gagal')

              let finalUrl = dl.url
              if (dl.url.startsWith('blob:')) {
                try {
                  const blobRes = await fetch(dl.url)
                  const blob = await blobRes.blob()
                  const up = await uploadBlobToCdn(blob, `nexabot-music-${submit.jobId}.wav`, (pct) => {
                    setStatusText(`Upload CDN ${pct}%...`)
                  })
                  if (up.ok && up.url) {
                    finalUrl = up.url
                    addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success')
                  } else {
                    addLog(`[3/3] ⚠️ Simpan permanen gagal (${up.error}), pakai URL sementara`, 'warn')
                  }
                } catch (e: any) {
                  addLog(`[3/3] ⚠️ Simpan permanen gagal (${e.message}), pakai URL sementara`, 'warn')
                }
              }
              return finalUrl
            },
            {
              sessionCookies: keyInfo?.cookies,
              apiKey,
              master: viaMaster,
              // Bukti potong saldo: relay menolak kredensial server tanpa ini.
              ticket: nbChargeRef.current?.usageId ?? null,
              keyId: keyInfo?.id,
              hooks: { log: addLog, notify: addToast },
            }
          )
      }

      let url: string | null = null
      const hasProviderKeys = (useProviderManager.getState().keys.nexabot || []).length > 0
      if (hasProviderKeys) {
        const rotation = await withTokenRotation<string>(
          'nexabot',
          (apiKey, keyInfo) => runJob(apiKey, keyInfo),
          {
            onKeySwitch: (from, to, attempt) => {
              const msg = `🔄 Key "${from.name}" gagal, pindah ke key #${attempt}: "${to.name}"`
              addLog(msg, 'warn')
            },
            onError: (err, key) => {
              if (detectTokenError('nexabot', err)) {
                addLog(`⚠️ Key "${key.name}" bermasalah: ${err.message}`, 'warn')
              }
            },
          },
        )
        url = rotation.ok && rotation.result ? rotation.result : null
        if (!url && !wallet?.server_key?.available) throw new Error(rotation.error || 'Generation failed')
        if (!url) addLog(`⚠️ API key tidak bisa dipakai (${rotation.error}) — beralih ke kunci server`, 'warn')
      }
      if (!url) {
        if (!wallet?.server_key?.available) {
          throw new Error('NexaBot: tidak ada API key dan kunci server belum tersedia — top up NexaBot dulu atau tambahkan API key di halaman Providers.')
        }
        addLog('🏦 Memakai kunci NexaBot milik server — tanpa API key pribadi', 'info')
        url = await runJob(null, null, true)
      }

      setResultUrl(url)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
      const tid = `music-${Date.now()}`
      addResult({
        id: tid,
        url,
        prompt: promptText.slice(0, 500),
        date: new Date().toISOString(),
        page: 'music-generator',
        kind: 'audio',
        provider: 'nexabot',
        model: 'Music Generator',
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), jobId: tid, prompt: promptText, url },
        ...prev,
      ])
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
      addToast('✅ Music Generator selesai!', 'success')
    } catch (e: any) {
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      // Generate gagal → kembalikan saldo yang sudah terpotong.
      if (authToken && nbChargeRef.current?.usageId && !isAdmin) {
        const refunded = await refundNexabotWallet(authToken, nbChargeRef.current.usageId)
        if (refunded !== null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`↩️ Saldo dikembalikan (refund) ✓`, 'success')
        }
      }
      if (logId) logGenerationFailed(logId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'Music Generator gagal'}`, 'error')
    } finally {
      removeActiveTask(trackId)
      setLoading(false)
    }
  }

  const pageActive = usePageActive()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageActive) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRun) {
        e.preventDefault()
        void runMusic()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <PageContent>
      <PageHeader
        title="🎵 Music Generator"
        desc="Buat musik orisinal dari deskripsi teks — NexaBot, atau ARKX Studio (Suno v6 Studio/Mini/Wild & Nonax Cover dengan lirik kustom). Tulis vibe-nya lalu generate."
      />

      {/* Feature badges */}
      <div className="flex flex-wrap gap-2 mb-6">
        {['🎼 Musik Orisinal dari Prompt', '⚡ ±25 Detik/Generate', '🔗 Hasil Permanen (CDN)', isUa ? `💠 ${formatUniverseAiRupiah(uaPriceNow)}/generate` : `💠 ${new Intl.NumberFormat('id-ID').format(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate`].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && !isUa && wallet && !wallet.unlimited.active && wallet.balance < wallet.price && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo NexaBot tidak cukup ({new Intl.NumberFormat('id-ID').format(wallet.balance)}). Top up atau ambil Paket Unlimited di halaman <strong>Top Up NexaBot</strong>.
        </div>
      )}
      {authToken && !isAdmin && isUa && universeAiWallet && universeAiWallet.balance < uaPriceNow && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo ARKX Studio tidak cukup ({formatUniverseAiRupiah(universeAiWallet.balance)}). Top up di halaman <strong>Top Up ARKX Studio</strong>.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Input */}
        <Section title="📝 Input" className="!p-6">
          {/* Provider */}
          <div className="mb-4">
            <Label className="mb-2 block">🗂️ Provider</Label>
            <div className="flex flex-wrap gap-1.5">
              {([
                { id: 'nexabot' as const, label: 'NexaBot' },
                { id: 'universeai' as const, label: 'ARKX Studio' },
              ]).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setProviderTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${providerTab === t.id ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {isUa && (
            <>
              <div className="mb-4">
                <Label className="mb-2 block">🎚️ Model ARKX Studio</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {UA_MODELS.map((m) => (
                    <button
                      key={m.value}
                      onClick={() => setUaModel(m.value)}
                      className={`flex flex-col items-start px-2.5 py-2 rounded-lg text-left transition-colors ${
                        uaModel === m.value
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span className="text-[12px] font-medium leading-tight truncate w-full">{m.label}</span>
                      <span className={`text-[10px] ${uaModel === m.value ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                        {formatUniverseAiRupiah(m.minPrice)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {uaIsCover && (
                <div className="mb-4">
                  <Label className="mb-2 block">🎵 File Musik yang Mau Di-cover</Label>
                  {uaAudioFile ? (
                    <div className="rounded-lg border border-border bg-surface-secondary p-3">
                      <div className="flex items-center gap-2">
                        <Music className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="text-xs text-muted-foreground truncate flex-1">{uaAudioFile.name} ({(uaAudioFile.size / 1024 / 1024).toFixed(1)}MB)</span>
                        <button type="button" onClick={() => setUaAudioFile(null)} className="p-1 rounded-full hover:bg-red-500/80 transition-colors" aria-label="Hapus audio">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <audio src={URL.createObjectURL(uaAudioFile)} controls className="w-full mt-2" />
                    </div>
                  ) : (
                    <div onClick={() => uaAudioInputRef.current?.click()} className="border-2 border-dashed border-border rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors">
                      <div className="flex justify-center text-muted-foreground mb-2"><Music className="h-8 w-8" /></div>
                      <div className="text-sm text-muted-foreground">Klik untuk upload musik</div>
                      <div className="text-xs text-muted-foreground mt-1">MP3 / WAV / M4A</div>
                    </div>
                  )}
                  <input ref={uaAudioInputRef} type="file" accept="audio/*" className="hidden" onChange={(e) => e.target.files?.[0] && setUaAudioFile(e.target.files[0])} />
                </div>
              )}

              {!!uaParsed?.spec.music?.lyrics && (
                <>
                  <div className="mb-4">
                    <Label className="mb-2 block">🎤 Lirik <span className="text-muted-foreground font-normal">(opsional — kosongkan agar AI menulis lirik)</span></Label>
                    <textarea
                      value={uaLyrics}
                      onChange={(e) => setUaLyrics(e.target.value)}
                      className="w-full h-28 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
                      placeholder="Tempel lirik di sini, mis. dengan penanda [Verse] / [Chorus]..."
                    />
                  </div>
                  <label className="mb-4 flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={uaInstrumental}
                      onChange={(e) => setUaInstrumental(e.target.checked)}
                      className="h-4 w-4 rounded border-border bg-surface-secondary"
                    />
                    Instrumen saja (tanpa vokal)
                  </label>
                </>
              )}

              <div className="mb-4">
                <Label className="mb-2 block">📝 Judul <span className="text-muted-foreground font-normal">(opsional)</span></Label>
                <input
                  value={uaTitle}
                  onChange={(e) => setUaTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                  placeholder="mis. Hujan di Kota"
                />
              </div>
            </>
          )}

          {/* Prompt */}
          <div className="mb-4">
            <Label className="mb-2 block">{isUa && uaIsCover ? '🎼 Gaya / Arah Cover (opsional)' : '🎼 Deskripsi Musik'}</Label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full h-40 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder="Jelaskan musik yang mau dibuat. Contoh: lo-fi chill beat santai dengan piano lembut, untuk video healing pagi hari..."
            />
            <div className="mt-1 text-[11px] text-muted-foreground">{prompt.trim().length} / {isUa ? (uaParsed?.spec.promptMax ?? 5000) : '∞'} karakter</div>
          </div>

          <Button
            onClick={runMusic}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Submitting...' : taskStatus === 'running' ? `⏳ ${statusText || 'Running...'}` : '🚀 Buat Musik'}
          </Button>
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
                <CheckCircle2 className="h-4 w-4" /> Selesai!
              </span>
            )}
            {taskStatus === 'error' && (
              <span className="text-sm text-red-400 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> Error: {error || 'Unknown error'}
                <button
                  type="button"
                  onClick={runMusic}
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
              <EmptyState icon={<Music className="h-12 w-12" />} title="Belum ada hasil" description="Tulis deskripsi musik, lalu klik Buat Musik." />
            )}
          </div>

          {/* History */}
          {history.length > 0 && (
            <div className="mt-6 pt-4 border-t border-border">
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">Riwayat</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {history.map((h, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/50">
                    <Music className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="text-muted-foreground">{h.time}</span>
                    <span className="text-muted-foreground truncate flex-1">{h.prompt}</span>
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
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary text-xs text-muted-foreground hover:text-red-400 disabled:opacity-40 transition-colors"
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
