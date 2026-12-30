import { useState, useRef, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import { Loader2, Download, Music, Sparkles, CheckCircle2, AlertCircle, Clock, Copy, Trash2 } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { uploadToCatbox } from '@/lib/roboneo'
import {
  buildUniverseAiPayload, getUniverseAiParsed,
  submitUniverseAiGeneration, pollUniverseAiStatus,
  UniverseAiJobFailed, UniverseAiSubmitError, formatUniverseAiRupiah,
  universeAiCatalogEntriesByKind,
} from '@/lib/universeai'
import { fetchUniverseAiWallet, chargeUniverseAiWallet, refundUniverseAiWallet, type UniverseAiWallet } from '@/lib/universeaiWallet'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'
import MullerMusicSection from '@/pages/arkx-music/MullerMusicSection'
import { useProviderPricing } from '@/lib/effectivePricing'

// Menu musik per provider dalam satu halaman: tab ARKX Studio (UniverseAI:
// Suno v6 Studio/Mini/Wild dan Nonax Cover) dan tab ARKX Muller (Lyria,
// harga per lagu dari katalog live Muller). Wallet tiap tab terpisah dan
// dilabeli jelas supaya member tidak salah saldo.
const UA_MODELS_AWAL = universeAiCatalogEntriesByKind('audio')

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

export default function ArkxMusicPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()
  const [providerTab, setProviderTab] = useState<'studio' | 'muller'>('studio')

  useProviderPricing() // harga efektif sinkron API; katalog dihitung ulang tiap render
  const UA_MODELS = universeAiCatalogEntriesByKind('audio')
  const [uaModel, setUaModel] = useState(UA_MODELS_AWAL[0]?.value ?? '')
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [title, setTitle] = useState('')
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const audioInputRef = useRef<HTMLInputElement>(null)

  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<UniverseAiWallet | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const uaChargeRef = useRef<{ batchId: string; usageId: number | null } | null>(null)

  const parsed = getUniverseAiParsed(uaModel)
  const isCover = parsed?.mode.value === 'cover'
  const priceNow = parsed?.spec.prices[0]?.price ?? 900

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }

  useEffect(() => {
    if (!authToken) return
    fetchUniverseAiWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
  }, [authToken])

  const isAdmin = user?.role === 'admin'
  const canRun = !!authToken && !loading &&
    (isCover ? !!audioFile : !!prompt.trim()) &&
    (isAdmin || !wallet || (wallet.balance ?? 0) >= priceNow)

  const runMusic = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai ARKX Studio Music.', 'warning')
      return
    }
    if (!parsed) {
      addToast('⚠️ Model ARKX Studio tidak dikenal.', 'warning')
      return
    }
    if (isCover && !audioFile) {
      addToast('⚠️ Upload file musik yang mau di-cover dulu!', 'warning')
      return
    }
    if (!isCover && !prompt.trim()) {
      addToast('⚠️ Tulis deskripsi/tema lagu yang mau dibuat dulu!', 'warning')
      return
    }
    if (!isAdmin && wallet && (wallet.balance ?? 0) < priceNow) {
      addToast(`⚠️ Saldo ARKX Studio tidak cukup (${formatUniverseAiRupiah(wallet.balance)}, butuh ${formatUniverseAiRupiah(priceNow)}). Top up di halaman Top Up ARKX Studio.`, 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])
    uaChargeRef.current = null

    const trackId = startGenerationTask({
      page: 'arkx-music',
      model: parsed.spec.name,
      prompt: prompt.trim().slice(0, 500) || (isCover ? 'Nonax Cover' : ''),
      provider: 'universeai',
    })
    const startTime = Date.now()
    const promptText = prompt.trim()

    const logId = await logGenerationStart({
      page: 'arkx-music',
      provider: 'universeai',
      model: parsed.spec.id,
      prompt: (promptText || (isCover ? 'Nonax Cover' : '')).slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    try {
      let audioUrl: string | undefined
      if (isCover && audioFile) {
        setStatusText('Upload musik...')
        audioUrl = await uploadToCatbox(audioFile, 'audio', (msg, pct) => {
          setStatusText(pct != null ? `Upload musik ${Math.round(pct)}%` : `Upload musik ${msg}`)
        })
        addLog(`✅ Musik terupload: ${audioUrl.slice(0, 60)}`, 'success')
      }

      const built = buildUniverseAiPayload(parsed, {
        prompt: promptText || undefined,
        audioUrl,
        lyrics: lyrics.trim() || undefined,
        instrumental: parsed.spec.music?.lyrics ? instrumental : undefined,
        title: title.trim() || undefined,
      })

      if (!isAdmin && authToken) {
        const charge = await chargeUniverseAiWallet(authToken, built.comboKey, 1)
        uaChargeRef.current = { batchId: charge.batchId, usageId: charge.usageId ?? null }
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(`💰 Saldo ARKX Studio terpotong ${formatUniverseAiRupiah(charge.deducted)} ✓ sisa ${formatUniverseAiRupiah(charge.balance)}`, 'success')
      } else if (isAdmin) {
        addLog(`⚡ Admin mode — skip saldo`, 'info')
      }

      setTaskStatus('running')
      setStatusText('Submit ke ARKX Studio...')
      addLog(`🎵 ARKX Studio Music — ${parsed.spec.name} (${formatUniverseAiRupiah(built.price)})`, 'info')
      const submitted = await submitUniverseAiGeneration(built.payload, uaChargeRef.current?.usageId ?? null)
      const { url } = await pollUniverseAiStatus(submitted.taskId, {
        onLog: (msg, level) => addLog(msg, level as any),
        onStatus: (text, pct) => setStatusText(`${text} ${Math.round(pct || 0)}%`),
      })

      setResultUrl(url)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
      const tid = `arkx-music-${Date.now()}`
      addResult({
        id: tid, url,
        prompt: (promptText || 'Nonax Cover').slice(0, 500),
        date: new Date().toISOString(), page: 'arkx-music', kind: 'audio',
        provider: 'universeai', model: parsed.spec.name,
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), jobId: tid, prompt: promptText || 'Nonax Cover', url },
        ...prev,
      ])
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
      addToast('✅ ARKX Studio Music selesai!', 'success')
    } catch (e: any) {
      if (uaChargeRef.current && authToken &&
        (e instanceof UniverseAiJobFailed || (e instanceof UniverseAiSubmitError && e.beforeTask))) {
        const refunded = await refundUniverseAiWallet(authToken, { batch_id: uaChargeRef.current.batchId })
        if (refunded != null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`↩️ Saldo ARKX Studio dikembalikan (refund) ✓ sisa ${formatUniverseAiRupiah(refunded)}`, 'warn')
        }
      }
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      if (logId) logGenerationFailed(logId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'ARKX Studio Music gagal'}`, 'error')
    } finally {
      uaChargeRef.current = null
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
        title="🎵 ARKX Music"
        desc="Buat lagu per provider: ARKX Studio (Suno v6 + Nonax Cover, saldo ARKX Studio) atau ARKX Muller (Lyria, harga live per lagu dari saldo Muller). Job gagal direfund otomatis."
      />

      <div className="flex flex-wrap gap-2 mb-6" role="tablist" aria-label="Provider musik">
        {([
          { key: 'studio', label: '🎵 ARKX Studio (Suno)' },
          { key: 'muller', label: '🎼 ARKX Muller (Lyria)' },
        ] as const).map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={providerTab === t.key}
            onClick={() => setProviderTab(t.key)}
            className={`min-h-[40px] rounded-lg border px-4 text-sm font-semibold transition ${
              providerTab === t.key
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {providerTab === 'muller' ? <MullerMusicSection /> : (<>
      <div className="flex flex-wrap gap-2 mb-6">
        {[
          '🎼 Lagu Lengkap + Vokal',
          '🎤 Lirik Kustom atau Otomatis',
          '🔗 Hasil Permanen (CDN)',
          `💠 ${formatUniverseAiRupiah(priceNow)}/generate`,
        ].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && wallet && (wallet.balance ?? 0) < priceNow && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo ARKX Studio tidak cukup ({formatUniverseAiRupiah(wallet.balance)}). Top up di halaman <strong>Top Up ARKX Studio</strong>.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="📝 Input" className="!p-6">
          <div className="mb-4">
            <Label className="mb-2 block">🎚️ Pilih Model ARKX Studio</Label>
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

          {isCover && (
            <div className="mb-4">
              <Label className="mb-2 block">🎵 File Musik yang Mau Di-cover</Label>
              {audioFile ? (
                <div className="rounded-lg border border-border bg-surface-secondary p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Music className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="text-xs text-muted-foreground truncate flex-1">{audioFile.name} ({(audioFile.size / 1024 / 1024).toFixed(1)}MB)</span>
                    <button type="button" onClick={() => setAudioFile(null)} className="p-1 rounded-full hover:bg-red-500/80 transition-colors" aria-label="Hapus audio">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <audio src={URL.createObjectURL(audioFile)} controls className="w-full" />
                </div>
              ) : (
                <div onClick={() => audioInputRef.current?.click()} className="border-2 border-dashed border-border rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors">
                  <div className="flex justify-center text-muted-foreground mb-2"><Music className="h-8 w-8" /></div>
                  <div className="text-sm text-muted-foreground">Klik untuk upload musik</div>
                  <div className="text-xs text-muted-foreground mt-1">MP3 / WAV / M4A</div>
                </div>
              )}
              <input ref={audioInputRef} type="file" accept="audio/*" className="hidden" onChange={(e) => e.target.files?.[0] && setAudioFile(e.target.files[0])} />
            </div>
          )}

          <div className="mb-4">
            <Label className="mb-2 block">{isCover ? '🎼 Gaya / Arah Cover (opsional)' : '🎼 Deskripsi / Tema Lagu'}</Label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full h-28 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder={isCover ? 'Contoh: versi bossa nova pelan, nuansa senja, vokal perempuan lembut...' : 'Contoh: pop akustik Indonesia tentang hujan di kota, nuansa hangat, vokal perempuan lembut...'}
            />
            <div className="mt-1 text-[11px] text-muted-foreground">{prompt.trim().length} / {parsed?.spec.promptMax ?? 5000} karakter</div>
          </div>

          {!!parsed?.spec.music?.lyrics && (
            <>
              <div className="mb-4">
                <Label className="mb-2 block">🎤 Lirik <span className="text-muted-foreground font-normal">(opsional — kosongkan agar AI menulis lirik)</span></Label>
                <textarea
                  value={lyrics}
                  onChange={(e) => setLyrics(e.target.value)}
                  className="w-full h-28 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
                  placeholder="Tempel lirik di sini, mis. dengan penanda [Verse] / [Chorus]..."
                />
              </div>
              <label className="mb-4 flex items-center gap-2 text-sm cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={instrumental}
                  onChange={(e) => setInstrumental(e.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface-secondary"
                />
                Instrumen saja (tanpa vokal)
              </label>
            </>
          )}

          <div className="mb-4">
            <Label className="mb-2 block">📝 Judul <span className="text-muted-foreground font-normal">(opsional)</span></Label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder="mis. Hujan di Kota"
            />
          </div>

          <Button
            onClick={runMusic}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Submitting...' : taskStatus === 'running' ? `⏳ ${statusText || 'Running...'}` : isCover ? '🎤 Buat Cover' : '🚀 Buat Lagu'}
          </Button>
        </Section>

        <Section title="📤 Hasil" className="!p-6">
          <div className="mb-4">
            {taskStatus === 'idle' && <span className="text-sm text-muted-foreground">Belum ada generate yang dijalankan.</span>}
            {taskStatus === 'submitting' && (
              <span className="text-sm text-blue-400 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Menyiapkan...</span>
            )}
            {taskStatus === 'running' && (
              <span className="text-sm text-blue-400 flex items-center gap-2"><Clock className="h-4 w-4 animate-spin" /> {statusText || 'Memproses...'}</span>
            )}
            {taskStatus === 'success' && (
              <span className="text-sm text-green-400 flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> Selesai!</span>
            )}
            {taskStatus === 'error' && (
              <span className="text-sm text-red-400 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> Error: {error || 'Unknown error'}
                <button type="button" onClick={runMusic} disabled={loading} className="ml-2 px-2 py-0.5 rounded border border-red-400/40 text-xs hover:bg-red-500/20">Coba lagi</button>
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
              <EmptyState icon={<Music className="h-12 w-12" />} title="Belum ada hasil" description={isCover ? 'Upload musik, lalu klik Buat Cover.' : 'Pilih model, tulis tema/lirik, lalu klik Buat Lagu.'} />
            )}
          </div>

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

      <Section title="🧾 Log Detail" sub={`Total ${logs.length} entri`}>
        <LogDetailActions logs={logs} onClear={() => setLogs([])} />
        <div className="flex gap-2 mb-2">
          <button
            onClick={() => {
              navigator.clipboard.writeText(logs.map((l) => `[${l.time}] ${l.msg}`).join('\n'))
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
      </>)}
    </PageContent>
  )
}
