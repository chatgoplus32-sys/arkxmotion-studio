import { useState, useRef, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import RunninghubPriceNote from '@/components/RunninghubPriceNote'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import { Loader2, Upload, Download, X, User, Sparkles, CheckCircle2, AlertCircle, Clock, Globe, Copy, Trash2 } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, nexabotPreferServerKey, nexabotFreeForModel, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { formatRp } from '@/lib/payment'
import { submitRunningHubTravelPhoto, pollRunningHubTask, queryRunningHubTaskFull } from '@/lib/runninghub'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import { persistResultToR2, addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'
import { filterDuplicateImages } from '@/lib/imageSim'
import { useRunninghubServerReady } from '@/lib/runninghubWallet'
import { fetchKieWallet, chargeKieWallet, refundKieWallet, type KieWallet } from '@/lib/kieWallet'
import { KIE_SEEDREAM_PRO_MODEL, kieImageModelCharge } from '@/lib/kieImage'

interface HistoryItem {
  time: string
  taskId: string
  status: string
  url?: string
}

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success'
}

function getStoredProviderKey(provider: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('arkxmotion.providers')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const keys = parsed[provider] || []
    const active = keys.find((k: any) => k.status === 'active' || k.status === 'unknown')
    return active?.key || keys[0]?.key || null
  } catch { return null }
}

// `en` = nama destinasi Inggris bersih (tanpa emoji) yang dipakai di prompt —
// label ber-emoji pernah merusak prompt ("walking in the city of 🗼 Tokyo...").
const DESTINATIONS = [
  { id: 'tokyo', label: '🗼 Tokyo, Jepang', en: 'Tokyo, Japan' },
  { id: 'paris', label: '🗼 Paris, Prancis', en: 'Paris, France' },
  { id: 'newyork', label: '🗽 New York, AS', en: 'New York City, USA' },
  { id: 'bali', label: '🏝️ Bali, Indonesia', en: 'Bali, Indonesia' },
  { id: 'dubai', label: '🏙️ Dubai, UAE', en: 'Dubai, UAE' },
  { id: 'rome', label: '🏛️ Roma, Italia', en: 'Rome, Italy' },
  { id: 'london', label: '🎡 London, Inggris', en: 'London, UK' },
  { id: 'sydney', label: '🌊 Sydney, Australia', en: 'Sydney, Australia' },
  { id: 'custom', label: '✏️ Lokasi Lain...', en: '' },
]

export default function TravelPhotoPage() {
  const addToast = useToastStore((s) => s.addToast)

  const [characterFile, setCharacterFile] = useState<File | null>(null)
  const [characterPreview, setCharacterPreview] = useState<string | null>(null)
  const [destination, setDestination] = useState('tokyo')
  const [aspectRatio, setAspectRatio] = useState('9:16')
  const [customDestination, setCustomDestination] = useState('')
  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'uploading' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [taskId, setTaskId] = useState<string | null>(null)
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [resultImages, setResultImages] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [provider, setProvider] = useState<'runninghub' | 'nexabot' | 'kie'>('kie')
  const { token: authToken, user } = useAuthStore()
  const [nbWallet, setNbWallet] = useState<NexabotWallet | null>(null)
  const [kieWallet, setKieWallet] = useState<KieWallet | null>(null)
  const nbChargeRef = useRef<number | null>(null)
  const nbCoveredRef = useRef(false)

  const characterPickerRef = useRef<HTMLInputElement | null>(null)
  const apiKey = getStoredProviderKey('runninghub')
  // Jalur token master server: member top up (atau admin) bisa generate tanpa
  // key sendiri — kelayakan diputuskan relay lewat wallet.
  const rhServerReady = useRunninghubServerReady()
  const nexabotServerReady = !!nbWallet?.server_key?.available
  const nbFreeForModel = nexabotFreeForModel(nbWallet, 'gpt-image')

  useEffect(() => {
    if (!authToken) { setNbWallet(null); return }
    fetchNexabotWallet(authToken).then((w) => { if (w) setNbWallet(w) }).catch(() => {})
  }, [authToken])

  useEffect(() => {
    if (!authToken) { setKieWallet(null); return }
    fetchKieWallet(authToken).then((w) => { if (w) setKieWallet(w) }).catch(() => {})
  }, [authToken])

  // Tarif Seedream 5.0 Pro dari wallet Kie (default Rp 1.500/gambar).
  const kieChargeNow = kieImageModelCharge(kieWallet, KIE_SEEDREAM_PRO_MODEL)

  /** Kredensial ARKX Nxbot untuk satu job gpt-image (mengikuti pola EditImage). */
  const buildNexabotAuth = async (): Promise<any> => {
    const mod = await import('@/lib/nexabot')
    const nbApiKey = mod.getNexabotApiKey()
    const nbCookies = mod.getNexabotCookies()
    const ticket = nbChargeRef.current
    let serverReady = nexabotServerReady
    if (authToken) {
      const fresh = await fetchNexabotWallet(authToken).catch(() => null)
      if (fresh) {
        setNbWallet(fresh)
        serverReady = !!fresh.server_key?.available
      }
    }
    if (nexabotPreferServerKey({
      hasOwnKey: !!(nbApiKey || nbCookies),
      serverReady,
      coveredByPackage: nbCoveredRef.current,
      isAdmin: user?.role === 'admin',
    })) return { master: true, ticket }
    if (nbApiKey || nbCookies) return { apiKey: nbApiKey, cookies: nbCookies, ticket }
    throw new Error('ARKX Nxbot: tidak ada API key aktif dan kunci server belum tersedia — tambahkan API key di halaman Providers atau top up / ambil paket dulu.')
  }

  const fileToDataUrl = async (file: File): Promise<string> => {
    const { compressForApi } = await import('@/lib/nexabot')
    const small = await compressForApi(file, 1024, 0.72)
    return new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(new Error('Gagal membaca file gambar'))
      r.readAsDataURL(small)
    })
  }

  /** '9:16'/'16:9'/'1:1' dll → enum ARKX Nxbot (1 = 1:1, 2 = 16:9, 5 = 9:16). */
  const toGptAspect = (ar: string): 1 | 2 | 5 => {
    if (ar === '1:1') return 1
    if (ar === '16:9' || ar === '4:3' || ar === '3:2') return 2
    return 5
  }

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }

  const clearLogs = () => setLogs([])

  const handleFileSelect = (file: File) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      setCharacterFile(file)
      setCharacterPreview(e.target?.result as string)
    }
    reader.readAsDataURL(file)
  }

  const removeFile = () => {
    setCharacterFile(null)
    setCharacterPreview(null)
  }

  const runWorkflow = async () => {
    if (provider === 'runninghub' && !apiKey && !rhServerReady) {
      addToast('⚠️ Provider RunningHub sudah tidak aktif — top up saldo Kie AI dulu, atau tambahkan RunningHub API key di Providers.', 'warning')
      return
    }
    if (provider === 'nexabot' && !authToken && !getStoredProviderKey('nexabot')) {
      addToast('⚠️ Untuk ARKX Nxbot perlu login (saldo/paket) atau API key ARKX Nxbot di Providers.', 'warning')
    }
    if (!characterFile) {
      addToast('⚠️ Upload foto karakter terlebih dahulu!', 'warning')
      return
    }

    // Prompt pakai nama Inggris bersih (tanpa emoji) — label UI hanya untuk tampilan.
    const dest = destination === 'custom'
      ? customDestination.trim()
      : DESTINATIONS.find(d => d.id === destination)?.en || destination
    if (destination === 'custom' && !customDestination.trim()) {
      addToast('⚠️ Masukkan nama lokasi tujuan!', 'warning')
      return
    }
    // ── Keputusan jalur Kie SEBELUM charge apa pun ──
    // Default fitur ini Seedream 5.0 Pro via Kie AI. Bila Kie belum siap
    // (token pool server belum diisi admin, tidak ada API key Kie sendiri,
    // atau saldo Kie kosong/kurang), generate ini dialihkan otomatis ke
    // ARKX Nxbot supaya fitur tidak mati total — user diberi tahu lewat
    // toast + log, dan pilihan provider ikut berpindah.
    let effectiveProvider: 'runninghub' | 'nexabot' | 'kie' = provider
    let kieRoute: 'own-key' | 'server' | null = null
    let kieOwnKey = ''
    let kieServerFallbackReady = false
    let fallbackNote = ''
    if (provider === 'kie') {
      const [{ getEmixKieKey }, { decideKieSeedreamRoute, KIE_SEEDREAM_PRO_MODEL: seedreamModel, kieImageModelCharge: chargeFor }] = await Promise.all([
        import('@/lib/emixKie'),
        import('@/lib/kieImage'),
      ])
      kieOwnKey = getEmixKieKey('kie')
      let wallet = kieWallet
      if (authToken) {
        const fresh = await fetchKieWallet(authToken).catch(() => null)
        if (fresh) { wallet = fresh; setKieWallet(fresh) }
      }
      const decision = decideKieSeedreamRoute({
        wallet,
        hasOwnKey: !!kieOwnKey,
        isAdmin: user?.role === 'admin',
        charge: chargeFor(wallet, seedreamModel),
      })
      kieServerFallbackReady = !!wallet?.server_key?.available &&
        (user?.role === 'admin' || (wallet?.balance ?? 0) >= chargeFor(wallet, seedreamModel))
      if (decision.route === 'fallback-nexabot') {
        effectiveProvider = 'nexabot'
        setProvider('nexabot')
        fallbackNote = `⚠️ Kie AI belum siap (${decision.reason}) — generate ini dialihkan otomatis ke ARKX Nxbot (Nano Banana Pro 2.1, ±Rp 150). Top up saldo Kie AI / isi token pool untuk memakai Seedream 5.0 Pro.`
        addToast(fallbackNote, 'warning')
      } else {
        kieRoute = decision.route
      }
    }
    if (effectiveProvider === 'nexabot' && authToken && user?.role !== 'admin' && nbWallet && !nbFreeForModel && (nbWallet.balance < (nbWallet.price ?? NEXABOT_PRICE_FALLBACK))) {
      addToast(`Saldo ARKX Nxbot tidak cukup (${formatRp(nbWallet.balance)}). Top up dulu di halaman ARKX Nxbot.`, 'error')
      return
    }

    const isNb = effectiveProvider === 'nexabot'
    const isKie = effectiveProvider === 'kie'
    const modelLabel = isKie
      ? 'Travel Photo (Seedream 5.0 Pro via Kie AI)'
      : isNb ? 'Travel Photo (ARKX Nxbot Nano Banana Pro 2.1)' : 'Qwen AI Travel Photo'
    const fullPrompt = `Keep the exact same person's face, identity, skin tone, hairstyle and outfit from the reference photo. Show this same person traveling in ${dest}, with natural pose and realistic cinematic travel photography, consistent lighting and proportions.${prompt.trim() ? ` Additional: ${prompt.trim()}` : ''}`

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setResultImages([])
    setProgress(0)
    setTaskStatus('submitting')
    setLogs([])
    const trackId = startGenerationTask({
      page: 'travel-photo',
      model: modelLabel,
      prompt: `${dest}${prompt.trim() ? ` · ${prompt.trim()}` : ''}`.slice(0, 500),
      provider: effectiveProvider,
    })
    if (fallbackNote) addLog(fallbackNote, 'warn')
    addLog(`Mulai Travel Photo via ${isKie ? 'Seedream 5.0 Pro via Kie AI' : isNb ? 'ARKX Nxbot Nano Banana Pro 2.1' : 'RunningHub'}: ${(characterFile.size / 1024).toFixed(0)}KB ${characterFile.name}`)
    addLog(`Destinasi: ${dest}`)
    if (prompt.trim()) addLog(`Prompt: ${prompt.trim().slice(0, 120)}`)

    try {
      // ── Jalur Kie AI: Seedream 5.0 Pro image-to-image (default) ──
      // quality basic (1K, 7 kredit upstream $0,035): cukup untuk foto
      // travel dan margin tarif member Rp 1.500 tetap sehat; high (2K)
      // menggandakan biaya upstream tanpa tarif member berbeda.
      // aspectRatio halaman ini ('9:16'/'16:9'/'1:1'/'3:4'/'4:3'/'3:2'/'2:3')
      // semuanya enum resmi Seedream, jadi diteruskan apa adanya.
      if (isKie && kieRoute) {
        const { generateKieSeedreamImage } = await import('@/lib/kieImage')
        setTaskStatus('running')
        const hasil = await generateKieSeedreamImage({
          files: [characterFile],
          prompt: fullPrompt,
          aspectRatio,
          quality: 'basic',
          route: kieRoute,
          ownKey: kieOwnKey,
          serverFallbackReady: kieServerFallbackReady,
          billing: authToken && user?.role !== 'admin'
            ? {
                charge: (model) => chargeKieWallet(authToken, model),
                refund: (usageId) => refundKieWallet(authToken, { usage_id: usageId }),
              }
            : undefined,
          onLog: (msg) => addLog(msg, 'info'),
          onBalance: (balance) => setKieWallet((w) => (w ? { ...w, balance } : w)),
        })
        const tid = `travel-kie-${hasil.taskId.slice(0, 24)}`
        setTaskId(hasil.taskId)
        setResultUrl(hasil.url)
        setResultImages([hasil.url])
        setTaskStatus('success')
        setProgress(100)
        addLog('Selesai: 1 foto', 'success')
        persistResultToR2(tid, hasil.url)
        addResult({
          id: tid,
          url: hasil.url,
          prompt: `${dest}${prompt.trim() ? ` · ${prompt.trim()}` : ''}`.slice(0, 500),
          date: new Date().toISOString(),
          page: 'travel-photo',
          kind: 'image',
          provider: 'kie',
          model: modelLabel,
        })
        setHistory((prev) => [
          { time: new Date().toLocaleTimeString('id-ID'), taskId: tid, status: '✅ Selesai', url: hasil.url },
          ...prev,
        ])
        addToast('✅ Travel Photo selesai! (Seedream 5.0 Pro via Kie AI)', 'success')
        return
      }
      // ── Jalur ARKX Nxbot: Nano Banana Pro 2.1 (prompt + gambar referensi) ──
      if (isNb) {
        const { generateNexabotReferenceImage, runWithNexabotThrottleRetry } = await import('@/lib/nexabot')
        if (authToken && user?.role !== 'admin') {
          const charge = await chargeNexabotWallet(authToken, 'gpt-image')
          nbChargeRef.current = charge.usageId
          nbCoveredRef.current = charge.unlimited
          setNbWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(charge.unlimited ? '🎟️ Paket aktif — generate ini gratis' : `💰 Saldo terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
        } else if (user?.role === 'admin') {
          addLog('⚡ Admin mode — skip saldo', 'info')
        }
        const auth = await buildNexabotAuth()
        const references = [await fileToDataUrl(characterFile)]
        setTaskStatus('running')
        // Orchestrator 4 session untuk jalur kunci server (fallback otomatis).
        if (auth.master && (nbChargeRef.current || user?.role === 'admin') && authToken) {
          const { runOrchestratedNexabotJob } = await import('@/lib/nexabotOrchestrator')
          const url = await runOrchestratedNexabotJob({
            token: authToken,
            model: 'nano_banana_pro_2_1',
            payload: { prompt: fullPrompt, refs: references, aspect: aspectRatio, use_unlimited: true },
            chargeUsageId: nbChargeRef.current,
            isAdmin: user?.role === 'admin',
            onEnqueued: (jobId) => {
              nbChargeRef.current = null
              setTaskId(`orc-${jobId}`)
              addLog(`🧵 Masuk antrean server #${jobId}...`)
            },
            onProgress: (job) => addLog(`Antrean server: ${job.queueStatus}...`, 'info'),
          })
          if (url) {
            setResultUrl(url)
            setResultImages([url])
            setTaskStatus('success')
            setProgress(100)
            addResult({
              id: `orc-${Date.now()}`,
              url,
              prompt: `${dest}${prompt.trim() ? ` · ${prompt.trim()}` : ''}`.slice(0, 500),
              date: new Date().toISOString(),
              page: 'travel-photo',
              kind: 'image',
              provider: 'nexabot',
              model: modelLabel,
            })
            addToast('✅ Travel Photo selesai! (ARKX Nxbot)', 'success')
            return
          }
        }
        // Jalur job /api/v1/gpt-image sudah mati upstream (404 HTML) —
        // gambar ber-referensi kini lewat /image sinkron / generator web
        // (Nano Banana Pro 2.1), sama seperti Edit Image.
        addLog('Mengirim ke ARKX Nxbot (Nano Banana Pro 2.1)...')
        const hasil = await runWithNexabotThrottleRetry(() => generateNexabotReferenceImage({
          prompt: fullPrompt,
          aspect: toGptAspect(aspectRatio),
          references,
        }, auth, { onLog: (msg) => addLog(msg, 'info') }), {
          onThrottle: (waitSeconds) => addLog(`⏳ Server gambar ARKX Nxbot dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn'),
        })
        if (!hasil.url) throw new Error('Tidak ada gambar yang dihasilkan')
        const allUrls: string[] = [hasil.url]
        const tid = `travel-${Date.now()}`
        setResultUrl(allUrls[0])
        setResultImages(allUrls)
        setTaskStatus('success')
        setProgress(100)
        addLog(`Selesai: ${allUrls.length} foto`, 'success')
        addResult({
          id: tid,
          url: allUrls[0],
          prompt: `${dest}${prompt.trim() ? ` · ${prompt.trim()}` : ''}`.slice(0, 500),
          date: new Date().toISOString(),
          page: 'travel-photo',
          kind: 'image',
          provider: 'nexabot',
          model: modelLabel,
        })
        setHistory((prev) => [
          { time: new Date().toLocaleTimeString('id-ID'), taskId: tid, status: '✅ Selesai', url: allUrls[0] },
          ...prev,
        ])
        addToast('✅ Travel Photo selesai! (ARKX Nxbot)', 'success')
        return
      }

      let submittedTaskId = ''
      let allImages: string[] = []
      const rotation = await withTokenRotation<string>(
        'runninghub',
        async (key, keyInfo) => {
          addLog(`🔑 Key: ${keyInfo?.name || keyInfo?.id || 'default'}`)
          const submit = await submitRunningHubTravelPhoto({
            characterFile,
            destination: dest,
            prompt: prompt.trim() || undefined,
            aspectRatio,
            apiKey: key,
          })
          submittedTaskId = submit.taskId
          setTaskId(submit.taskId)
          setTaskStatus('running')
          addLog(`TaskId: ${submit.taskId} (status: ${submit.status})`, 'success')
          const url = await pollRunningHubTask(submit.taskId, (status, pct) => {
            setTaskStatus('running')
            setProgress(pct)
            addLog(`Poll: ${status} ${pct}%`)
          }, 600000, key, 'Travel Photo (RunningHub)')
          // Workflow menghasilkan beberapa foto (3 variasi) — ambil semuanya,
          // lalu buang hasil yang ternyata "echo" foto input / duplikat.
          try {
            const full = await queryRunningHubTaskFull(submit.taskId, key)
            if (full.imageUrls.length > 0) {
              const { kept, dropped } = await filterDuplicateImages(characterFile, full.imageUrls)
              allImages = kept
              for (const d of dropped) addLog(`Filter: buang foto duplikat (${d.reason})`)
            } else {
              allImages = []
            }
            addLog(`Hasil: ${allImages.length} foto (dari ${full.imageUrls.length})`, 'success')
          } catch { /* fallback: pakai url utama saja */ }
          return url
        },
        {
          onKeySwitch: (from, to, attempt) => {
            const msg = `🔄 Key "${from.name}" gagal, pindah ke key #${attempt}: "${to.name}"`
            addLog(msg, 'warn')
            addToast(msg, 'info')
          },
          onError: (err, key) => {
            if (detectTokenError('runninghub', err)) {
              const msg = `⚠️ Key "${key.name}" bermasalah: ${err.message}`
              addLog(msg, 'warn')
              addToast(msg, 'warning')
            }
          },
        },
      )

      if (!rotation.ok || !rotation.result) {
        throw new Error(rotation.error || 'Generation failed')
      }

      const url = rotation.result
      const tid = submittedTaskId || `travel-${Date.now()}`
      // Primary = hasil generate pertama yang lolos filter (bukan echo input).
      const primaryUrl = allImages[0] || url
      setResultUrl(primaryUrl)
      setResultImages(allImages.length > 0 ? allImages : [primaryUrl])
      setTaskStatus('success')
      setProgress(100)
      addLog(`Selesai: ${primaryUrl.slice(0, 100)}...`, 'success')
      if ((rotation.triedKeys || 1) > 1) {
        addLog(`Dipakai key "${rotation.usedKey?.name}" setelah ${rotation.triedKeys} percobaan`)
      }
      persistResultToR2(tid, primaryUrl)
      addResult({
        id: tid,
        url: primaryUrl,
        prompt: `${dest}${prompt.trim() ? ` · ${prompt.trim()}` : ''}`.slice(0, 500),
        date: new Date().toISOString(),
        page: 'travel-photo',
        kind: 'image',
        provider: 'runninghub',
        model: 'Qwen AI Travel Photo',
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), taskId: tid, status: '✅ Selesai', url: primaryUrl },
        ...prev,
      ])
      addToast('✅ Travel Photo selesai!', 'success')
    } catch (e: any) {
      if (effectiveProvider === 'nexabot' && nbChargeRef.current && authToken) {
        const refundedBalance = await refundNexabotWallet(authToken, nbChargeRef.current)
        nbChargeRef.current = null
        if (refundedBalance != null) {
          addLog(`💸 Saldo ARKX Nxbot dikembalikan ✓ sisa ${formatRp(refundedBalance)}`, 'warn')
          setNbWallet((w) => (w ? { ...w, balance: refundedBalance } : w))
        }
      }
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`Gagal: ${e.message || e}`, 'error')
      addToast(`❌ ${e.message}`, 'error')
    } finally {
      nbChargeRef.current = null
      nbCoveredRef.current = false
      removeActiveTask(trackId)
      setLoading(false)
    }
  }

  const canRun = (provider === 'runninghub' ? (!!apiKey || rhServerReady) : true) && !!characterFile && !loading && !(destination === 'custom' && !customDestination.trim())

  const pageActive = usePageActive()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageActive) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRun) {
        e.preventDefault()
        void runWorkflow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <PageContent>
      <PageHeader
        title="🌍 Qwen AI Travel Photography"
        desc="Ubah 1 foto karakter menjadi foto perjalanan realistis di beragam destinasi via Seedream 5.0 Pro (Kie AI), atau ARKX Nxbot Nano Banana Pro 2.1."
      />

      {/* Feature badges */}
      <div className="flex flex-wrap gap-2 mb-6">
        {['✨ 1 Foto → Banyak Destinasi', '🎭 Wajah Konsisten', '📸 Multi-Angle', '🌍 Lokasi Bebas', '⚡ Prompt Otomatis', '🔥 Hasil Cinematic'].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      <div className="mb-4">
        <Label className="mb-2 block">Provider</Label>
        <div className="flex gap-2 max-w-2xl flex-wrap">
          {/* Tombol RunningHub disembunyikan sementara: provider KOID. */}
          <button
            onClick={() => setProvider('kie')}
            className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${provider === 'kie' ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'}`}
          >✨ Kie AI — Seedream 5.0 Pro ({formatRp(kieChargeNow)}/gambar)</button>
          <button
            onClick={() => setProvider('nexabot')}
            className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${provider === 'nexabot' ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'}`}
          >🔮 ARKX Nxbot (Nano Banana, ±Rp 150)</button>
        </div>
      </div>

      {provider === 'runninghub' && !apiKey && !rhServerReady && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Provider RunningHub sudah tidak aktif — top up saldo Kie AI dulu (halaman <strong>Top Up Kie AI</strong>), atau tambahkan RunningHub API key di <strong>Providers</strong> untuk menggunakan fitur ini.
        </div>
      )}
      {provider === 'kie' && (
        <div className="mb-6 p-4 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300 text-sm">
          ✨ Mode Kie AI memakai <strong>Seedream 5.0 Pro</strong> (image-to-image, quality basic 1K) — tarif <strong>saldo Kie AI {formatRp(kieChargeNow)}/gambar</strong> (jauh di atas ARKX Nxbot ±Rp 150), atau gratis di ARKX bila memakai API key Kie AI sendiri.
          {kieWallet && user?.role !== 'admin' ? <> Saldo Kie AI kamu: <strong>{formatRp(kieWallet.balance)}</strong>.</> : null}
          {' '}Bila token pool Kie server belum tersedia dan saldo/API key Kie kosong, generate otomatis dialihkan ke ARKX Nxbot agar fitur tetap jalan.
        </div>
      )}
      {provider === 'nexabot' && (
        <div className="mb-6 p-4 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300 text-sm">
          🔮 Mode ARKX Nxbot memakai <strong>Nano Banana Pro 2.1</strong> — foto karakter jadi referensi, wajah dipertahankan lewat prompt. Butuh login saldo/paket atau API key ARKX Nxbot di Providers.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Input */}
        <Section title="📸 Input" className="!p-6">
          {/* Character Upload */}
          <div className="mb-4">
            <Label className="mb-2 block">🧑 Foto Karakter / Model</Label>
            {characterPreview ? (
              <div className="relative rounded-lg border border-border overflow-hidden">
                <img src={characterPreview} alt="Karakter" className="w-full max-h-64 object-contain bg-surface-secondary" />
                <button onClick={removeFile} className="absolute top-2 right-2 p-1 rounded-full bg-background/80 hover:bg-red-500/80 transition-colors">
                  <X className="h-4 w-4" />
                </button>
                <div className="p-2 text-xs text-muted-foreground truncate">{characterFile?.name}</div>
              </div>
            ) : (
              <div onClick={() => characterPickerRef.current?.click()} className="border-2 border-dashed border-border rounded-lg p-8 text-center cursor-pointer hover:border-primary/50 transition-colors">
                <div className="flex justify-center text-muted-foreground mb-2"><User className="h-8 w-8" /></div>
                <div className="text-sm text-muted-foreground">Klik atau seret foto di sini</div>
                <div className="text-xs text-muted-foreground mt-1">JPG, PNG, WEBP — max 50MB</div>
              </div>
            )}
            <input ref={characterPickerRef} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])} />
          </div>

          {/* Destination */}
          <div className="mb-4">
            <Label className="mb-2 block">🌍 Destinasi Tujuan</Label>
            <div className="grid grid-cols-3 gap-2">
              {DESTINATIONS.map((d) => (
                <button
                  key={d.id}
                  onClick={() => setDestination(d.id)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                    destination === d.id
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            {destination === 'custom' && (
              <input
                type="text"
                value={customDestination}
                onChange={(e) => setCustomDestination(e.target.value)}
                className="mt-2 w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                placeholder="Contoh: Pantai Maldives, Gunung Fuji, etc."
              />
            )}
          </div>

          {/* Aspect Ratio */}
          <div className="mb-4">
            <Label className="mb-2 block">📐 Aspect Ratio</Label>
            <div className="flex gap-2 flex-wrap">
              {['9:16', '16:9', '1:1', '3:4', '4:3', '3:2', '2:3'].map((ar) => (
                <button
                  key={ar}
                  onClick={() => setAspectRatio(ar)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    aspectRatio === ar
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>

          {/* Prompt */}
          <div className="mb-4">
            <Label className="mb-2 block">✏️ Prompt Tambahan (opsional)</Label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full h-20 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder="Tambahkan detail: pose, ekspresi, pencahayaan, waktu hari..."
            />
          </div>

          {provider === 'runninghub' && <RunninghubPriceNote action="submit-travel-photo" className="mb-2" />}
          <Button
            onClick={runWorkflow}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Submitting...' : taskStatus === 'running' ? `⏳ Running... ${progress}%` : '🚀 Generate Travel Photo'}
          </Button>
        </Section>

        {/* Right: Output */}
        <Section title="📤 Hasil" className="!p-6">
          <div className="mb-4">
            {taskStatus === 'idle' && (
              <span className="text-sm text-muted-foreground">Belum ada task yang dijalankan.</span>
            )}
            {taskStatus === 'submitting' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Upload className="h-4 w-4 animate-pulse" /> Mengunggah & submit...
              </span>
            )}
            {taskStatus === 'running' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Clock className="h-4 w-4 animate-spin" /> {taskId?.slice(0, 20)}... — {progress}%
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
                {characterFile && (
                  <button
                    type="button"
                    onClick={runWorkflow}
                    disabled={loading}
                    className="ml-2 px-2 py-0.5 rounded border border-red-400/40 text-xs hover:bg-red-500/20"
                  >
                    Coba lagi
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="min-h-[200px]">
            {resultUrl ? (
              <div className="rounded-lg border border-border overflow-hidden">
                {resultImages.length > 1 ? (
                  <div className="p-2">
                    <div className="text-xs text-muted-foreground mb-2">{resultImages.length} variasi hasil:</div>
                    <div className="grid grid-cols-2 gap-2">
                      {resultImages.map((img, i) => (
                        <a key={img} href={img} target="_blank" rel="noopener noreferrer" className="block rounded border border-border overflow-hidden hover:opacity-80">
                          <img src={img} alt={`Travel Photo variasi ${i + 1}`} className="w-full" />
                        </a>
                      ))}
                    </div>
                  </div>
                ) : (
                  <img src={resultUrl} alt="Travel Photo result" className="w-full" />
                )}
                <div className="p-2 flex flex-wrap items-center justify-center gap-4">
                  <a href={resultUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">🔗 Buka Full Size</a>
                  {resultImages.map((img, i) => (
                    <a key={img} href={img} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                      <Download className="h-3 w-3" /> Download{resultImages.length > 1 ? ` #${i + 1}` : ''}
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyState icon={<Globe className="h-12 w-12" />} title="Belum ada hasil" description="Upload foto karakter dan pilih destinasi, lalu klik Generate." />
            )}
          </div>

          {/* History */}
          {history.length > 0 && (
            <div className="mt-6 pt-4 border-t border-border">
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">Riwayat</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {history.map((h, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/50">
                    {h.url && <img src={h.url} alt={`Riwayat travel ${i + 1}`} className="h-8 w-8 rounded object-cover shrink-0" />}
                    <span className="text-muted-foreground">{h.time}</span>
                    <span className="text-muted-foreground font-mono truncate">{h.taskId?.slice(0, 15)}...</span>
                    <span className="shrink-0">{h.status}</span>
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
              const text = logs.map(l => `[${l.time}] ${l.msg}`).join('\n')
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
