import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import { Loader2, Download, Sparkles, CheckCircle2, AlertCircle, Clock, ArrowUpFromLine, Video as VideoIcon, X } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import {
  getPosbotSpec,
  buildPosbotPayload,
  generateWithPosbot,
  formatPosbotRupiah,
} from '@/lib/posbot'
import { fetchPosbotWallet, chargePosbotWallet, refundPosbotWallet, type PosbotWallet } from '@/lib/posbotWallet'
import {
  buildUniverseAiPayload, getUniverseAiParsed,
  submitUniverseAiGeneration, pollUniverseAiStatus,
  UniverseAiJobFailed, UniverseAiSubmitError, formatUniverseAiRupiah,
} from '@/lib/universeai'
import { fetchUniverseAiWallet, chargeUniverseAiWallet, refundUniverseAiWallet, type UniverseAiWallet } from '@/lib/universeaiWallet'
import { normalizeMullerModels, mullerKategori, mullerTersedia, mullerModeMeta, mullerModeOptions, mullerVariantPrice, mullerTaskId, mullerModels, mullerCreateTask, pollMullerTask, mullerDeduct, mullerRefund, mullerWallet, type MullerModel } from '@/lib/muller'
import { formatRp } from '@/lib/payment'
import { useProviderPricing } from '@/lib/effectivePricing'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'
import { uploadToCatbox, compressVideo } from '@/lib/roboneo'

const MAX_VIDEO_MB = 30

export default function UpscaleVideoPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()
  const isAdmin = user?.role === 'admin'
  const priceTick = useProviderPricing()
  // Harga efektif dari System Settings (cache /api/public/pricing) — dihitung ulang
  // tiap data masuk supaya bukan nilai bawaan kode.
  const SPEC = useMemo(() => {
    void priceTick // memicu recompute begitu data effective pricing masuk
    return getPosbotSpec('upscale_video')!
  }, [priceTick])

  const [videoFile, setVideoFile] = useState<File | null>(null)
  const [videoDuration, setVideoDuration] = useState<number | null>(null)
  const [fps, setFps] = useState<60 | 30>(60)

  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<PosbotWallet | null>(null)
  const [providerTab, setProviderTab] = useState<'posbot' | 'universeai' | 'muller'>('posbot')
  const [mullerCatalog, setMullerCatalog] = useState<MullerModel[]>([])
  const [mullerModelId, setMullerModelId] = useState('video-upscaler-v13')
  const [mullerResolution, setMullerResolution] = useState('1080p')
  const [mullerSaldo, setMullerSaldo] = useState<{ balance: number } | null>(null)
  const mullerChargeRef = useRef<number | null>(null)
  const [uaResolution, setUaResolution] = useState('1080p')
  const [universeAiWallet, setUniverseAiWallet] = useState<UniverseAiWallet | null>(null)
  const uaChargeRef = useRef<{ batchId: string; usageId: number | null } | null>(null)
  const [logs, setLogs] = useState<Array<{ time: string; msg: string; level?: string }>>([])

  const videoInputRef = useRef<HTMLInputElement>(null)

  const addLog = useCallback((msg: string, level?: string) => {
    setLogs((prev) => [...prev, { time: new Date().toLocaleTimeString('id-ID'), msg, level }].slice(-200))
  }, [])
  const clearLogs = () => setLogs([])

  useEffect(() => {
    if (!authToken) return
    fetchPosbotWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
    fetchUniverseAiWallet(authToken).then((w) => { if (w) setUniverseAiWallet(w) }).catch(() => {})
    mullerWallet(authToken).then((w) => { if (w) setMullerSaldo(w) }).catch(() => {})
    mullerModels('').then((d) => {
      const list = normalizeMullerModels(d).filter((m) => mullerTersedia(m) && mullerKategori(m) === 'upscale-video')
      setMullerCatalog(list)
      setMullerModelId((prev) => (list.some((m) => m.id === prev) ? prev : list[0]?.id || prev))
    }).catch(() => {})
  }, [authToken])

  const handleVideoSelect = (file: File) => {
    const url = URL.createObjectURL(file)
    const el = document.createElement('video')
    el.onloadedmetadata = () => {
      setVideoDuration(el.duration)
      URL.revokeObjectURL(url)
      const batasDetik = providerTab === 'muller' ? 60 : 30
      if (el.duration > batasDetik) {
        addToast(`⚠️ Video ${el.duration.toFixed(1)} detik melebihi batas ${batasDetik} detik.`, 'warning')
      }
    }
    el.onerror = () => URL.revokeObjectURL(url)
    el.src = url
    setVideoFile(file)
  }

  const isUa = providerTab === 'universeai'
  const isMuller = providerTab === 'muller'
  const mullerObj = mullerCatalog.find((m) => m.id === mullerModelId) || null
  const mullerMode0 = mullerObj ? mullerModeMeta(mullerObj) : null
  const mullerResOptions = mullerObj ? mullerModeOptions(mullerObj, mullerMode0?.mode).resolutions : []
  const mullerRate = mullerObj ? mullerVariantPrice(mullerObj, mullerMode0?.mode, undefined, mullerResolution) : 0
  const mullerDetik = videoDuration != null ? Math.max(1, Math.floor(videoDuration)) : 1
  const mullerPriceNow = mullerRate > 0 ? mullerRate * mullerDetik : 0
  const uaParsed = isUa ? getUniverseAiParsed('ua:video_upscale:upscale') : null
  const uaCombo = uaParsed?.spec.prices.find((c) => c.resolution === uaResolution) ?? uaParsed?.spec.prices[0]
  const uaPriceNow = uaCombo?.price ?? 1800
  const activePrice = isMuller ? mullerPriceNow : isUa ? uaPriceNow : SPEC.price
  const activeWallet = isMuller ? mullerSaldo : isUa ? universeAiWallet : wallet
  const enough = isAdmin || !activeWallet || (activeWallet.balance ?? 0) >= activePrice
  const videoOk = !!videoFile && (videoDuration == null || videoDuration <= (isMuller ? 60 : 30)) && videoFile.size <= MAX_VIDEO_MB * 1024 * 1024
  const canRun = videoOk && !!authToken && !loading && enough

  const runUpscale = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai Upscale Video.', 'warning')
      return
    }
    if (!videoFile) {
      addToast('⚠️ Upload video dulu!', 'warning')
      return
    }
    if (videoDuration != null && videoDuration > (isMuller ? 60 : 30)) {
      addToast(`⚠️ Video maksimal ${isMuller ? 60 : 30} detik.`, 'warning')
      return
    }
    if (videoFile.size > MAX_VIDEO_MB * 1024 * 1024) {
      addToast(`⚠️ Video terlalu besar (maks ${MAX_VIDEO_MB}MB).`, 'warning')
      return
    }
    if (!isAdmin && activeWallet && (activeWallet.balance ?? 0) < activePrice) {
      const msg = isMuller
        ? `Saldo ARKX Muller tidak cukup (${formatRp(activeWallet.balance ?? 0)}, butuh ~${formatRp(activePrice)}). Top up di halaman Top Up ARKX Muller.`
        : isUa
        ? `Saldo ARKX Studio tidak cukup (${formatUniverseAiRupiah(activeWallet.balance ?? 0)}, butuh ${formatUniverseAiRupiah(activePrice)}). Top up di halaman Top Up ARKX Studio.`
        : `Saldo ARKX PSbot tidak cukup (${formatPosbotRupiah(activeWallet.balance ?? 0)}, butuh ${formatPosbotRupiah(activePrice)}). Top up di halaman Top Up ARKX PSbot.`
      addToast(`⚠️ ${msg}`, 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])

    const trackId = startGenerationTask({
      page: 'upscale-video',
      model: isUa ? 'Upscale Video (ARKX Studio)' : isMuller ? 'Upscale Video (ARKX Muller)' : SPEC.label,
      prompt: 'Upscale Video',
      provider: isUa ? 'universeai' : isMuller ? 'muller' : 'posbot',
    })
    const startTime = Date.now()

    addLog(isMuller
      ? `⏫ Upscale Video — ARKX Muller (~${formatRp(mullerPriceNow)} · ${mullerRate}/detik × ${mullerDetik} dtk) · ${mullerResolution}`
      : isUa
      ? `⏫ Upscale Video — ARKX Studio (${formatUniverseAiRupiah(uaPriceNow)}) · ${uaResolution}`
      : `⏫ Upscale Video — ${SPEC.label} (${formatPosbotRupiah(SPEC.price)}) · fps ${fps}`, 'info')

    // Upload dulu — ARKX PSbot butuh URL publik; saldo baru dipotong setelahnya.
    // Video besar dikompres otomatis (quality dipertahankan sebisa mungkin).
    let uploadFile = videoFile
    try {
      if (videoFile.size > 6 * 1024 * 1024) {
        const ok = window.confirm(`Video berukuran ${(videoFile.size / 1024 / 1024).toFixed(1)}MB.\n\nKlik OK untuk mengompres video otomatis sebelum diupload.`)
        if (!ok) {
          removeActiveTask(trackId)
          setLoading(false)
          return
        }
        addLog('🗜️ Mengompres video…', 'info')
        uploadFile = await compressVideo(videoFile, 6, (msg, pct) => {
          setStatusText(`Kompres video ${pct != null ? Math.round(pct) + '%' : msg}`)
        })
        addLog(`✅ Kompres selesai: ${(uploadFile.size / 1024 / 1024).toFixed(1)}MB`, 'success')
      }

      setStatusText('Upload video...')
      var videoUrl = await uploadToCatbox(uploadFile, 'video', (msg, pct) => {
        setStatusText(pct != null ? `Upload video ${Math.round(pct)}%` : `Upload video ${msg}`)
      })
      addLog(`✅ Video terupload: ${videoUrl.slice(0, 60)}`, 'success')
    } catch (e: any) {
      setError(e?.message || 'Gagal upload video')
      setTaskStatus('error')
      addLog(`❌ Upload gagal: ${e?.message || e}`, 'error')
      removeActiveTask(trackId)
      setLoading(false)
      return
    }

    if (isMuller) {
      // ── Jalur ARKX Muller: video terunggah → potong wallet harga live
      // (per detik × durasi video) → submit+poll via relay kunci server.
      if (!mullerObj) {
        setError('Model Upscale ARKX Muller sedang tidak tersedia — coba provider lain.')
        setTaskStatus('error')
        removeActiveTask(trackId)
        setLoading(false)
        return
      }
      if (videoDuration == null) {
        setError('Durasi video belum terbaca — tunggu sebentar, lalu coba lagi.')
        setTaskStatus('error')
        removeActiveTask(trackId)
        setLoading(false)
        return
      }
      const muLogId = await logGenerationStart({
        page: 'upscale-video', provider: 'muller', model: mullerObj.id,
        prompt: `Upscale Video ${mullerResolution}`, credits: 0, slot_count: 1,
      })
      let muUsageId: number | undefined
      try {
        const potong = await mullerDeduct(authToken, {
          model: mullerObj.id, mode: mullerMode0?.mode, resolution: mullerResolution, mediaSeconds: mullerDetik,
        })
        muUsageId = potong.usage_id
        mullerChargeRef.current = muUsageId
        setMullerSaldo((w) => (w ? { ...w, balance: potong.balance } : w))
        if (!isAdmin) addLog(`💰 ${formatRp(potong.deducted)} dipotong · sisa ${formatRp(potong.balance)}`, 'info')
        setTaskStatus('running')
        setStatusText('Submit ke ARKX Muller...')
        const muBody: Record<string, unknown> = { model: mullerObj.id, video: videoUrl, resolution: mullerResolution, send_to_telegram: false }
        if (mullerMode0?.mode) muBody.mode = mullerMode0.mode
        const muData = await mullerCreateTask('', muBody, muUsageId)
        const muTaskId = mullerTaskId(muData)
        if (!muTaskId) throw new Error('Muller tidak mengembalikan ID task')
        const { url } = await pollMullerTask(muTaskId, {
          timeoutMs: 70 * 60_000,
          onStatus: (text, pct) => setStatusText(`${text} ${Math.round(pct || 0)}%`),
        })
        setResultUrl(url)
        setTaskStatus('success')
        setStatusText('')
        addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
        addResult({
          id: `upscale-video-muller-${muTaskId}`, url,
          prompt: `Upscale Video ${mullerResolution}`,
          date: new Date().toISOString(), page: 'upscale-video', kind: 'video',
          provider: 'muller', model: 'Upscale Video (ARKX Muller)',
        })
        if (muLogId) logGenerationComplete(muLogId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
        addToast('✅ Upscale Video ARKX Muller selesai!', 'success')
      } catch (muErr: any) {
        if (muUsageId) await mullerRefund(authToken, muUsageId)
        setTaskStatus('error')
        setError(muErr.message || 'Unknown error')
        addLog(`❌ Gagal: ${muErr.message || muErr}`, 'error')
        if (muLogId) logGenerationFailed(muLogId, muErr.message || 'Unknown error', Date.now() - startTime)
        addToast(`❌ ${muErr.message || 'Upscale Video gagal'}`, 'error')
      } finally {
        mullerChargeRef.current = null
        removeActiveTask(trackId)
        setLoading(false)
      }
      return
    }

    if (isUa) {
      // ── Jalur ARKX Studio (UniverseAI): build → potong wallet combo →
      // submit+poll via relay kunci server. Refund hanya bila job gagal /
      // submit ditolak sebelum task dibuat.
      if (!uaParsed) {
        setError('Model ARKX Studio tidak dikenal')
        setTaskStatus('error')
        removeActiveTask(trackId)
        setLoading(false)
        return
      }
      let built: ReturnType<typeof buildUniverseAiPayload>
      try {
        built = buildUniverseAiPayload(uaParsed, { videoUrl, resolution: uaResolution })
      } catch (e: any) {
        setError(e.message || 'Input tidak valid')
        setTaskStatus('error')
        addLog(`❌ ${e.message || 'Input tidak valid'}`, 'error')
        removeActiveTask(trackId)
        setLoading(false)
        return
      }
      const uaLogId = await logGenerationStart({
        page: 'upscale-video', provider: 'universeai', model: uaParsed.spec.id,
        prompt: `Upscale Video ${uaResolution}`, credits: 0, slot_count: 1,
      })
      try {
        if (!isAdmin && authToken) {
          const charge = await chargeUniverseAiWallet(authToken, built.comboKey, 1)
          uaChargeRef.current = { batchId: charge.batchId, usageId: charge.usageId ?? null }
          setUniverseAiWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(`💰 ${formatUniverseAiRupiah(charge.deducted)} dipotong · sisa ${formatUniverseAiRupiah(charge.balance)}`, 'info')
        }
        setTaskStatus('running')
        setStatusText('Submit ke ARKX Studio...')
        const submitted = await submitUniverseAiGeneration(built.payload, uaChargeRef.current?.usageId ?? null)
        const { url } = await pollUniverseAiStatus(submitted.taskId, {
          onLog: (msg, level) => addLog(msg, level as any),
          onStatus: (text, pct) => setStatusText(`${text} ${Math.round(pct || 0)}%`),
        })
        setResultUrl(url)
        setTaskStatus('success')
        setStatusText('')
        addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
        addResult({
          id: `upscale-video-universeai-${Date.now()}`, url,
          prompt: `Upscale Video ${uaResolution}`,
          date: new Date().toISOString(), page: 'upscale-video', kind: 'video',
          provider: 'universeai', model: 'Upscale Video (ARKX Studio)',
        })
        if (uaLogId) logGenerationComplete(uaLogId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
        addToast('✅ Upscale Video selesai!', 'success')
      } catch (uaErr: any) {
        if (uaChargeRef.current && authToken &&
          (uaErr instanceof UniverseAiJobFailed || (uaErr instanceof UniverseAiSubmitError && uaErr.beforeTask))) {
          const refunded = await refundUniverseAiWallet(authToken, { batch_id: uaChargeRef.current.batchId })
          if (refunded != null) {
            setUniverseAiWallet((w) => (w ? { ...w, balance: refunded } : w))
            addLog(`↩️ Saldo ARKX Studio dikembalikan (refund) ✓ sisa ${formatUniverseAiRupiah(refunded)}`, 'warn')
          }
        }
        setTaskStatus('error')
        setError(uaErr.message || 'Unknown error')
        addLog(`❌ Gagal: ${uaErr.message || uaErr}`, 'error')
        if (uaLogId) logGenerationFailed(uaLogId, uaErr.message || 'Unknown error', Date.now() - startTime)
        addToast(`❌ ${uaErr.message || 'Upscale Video gagal'}`, 'error')
      } finally {
        uaChargeRef.current = null
        removeActiveTask(trackId)
        setLoading(false)
      }
      return
    }

    // Validasi kontrak model SEBELUM saldo dipotong.
    try {
      buildPosbotPayload(SPEC, { videoUrl, fps })
    } catch (e: any) {
      setError(e.message || 'Input tidak valid')
      setTaskStatus('error')
      addLog(`❌ ${e.message || 'Input tidak valid'}`, 'error')
      removeActiveTask(trackId)
      setLoading(false)
      return
    }

    const logId = await logGenerationStart({
      page: 'upscale-video',
      provider: 'posbot',
      model: SPEC.id,
      prompt: `Upscale Video fps=${fps}`,
      credits: 0,
      slot_count: 1,
    })

    try {
      const rotation = await withTokenRotation<{ url?: string; error?: string }>(
        'posbot',
        async (apiKey) => {
          let batchId: string | null = null
          let chargeId: number | null = null
          if (!isAdmin && authToken) {
            const charge = await chargePosbotWallet(authToken, SPEC.id, 1)
            batchId = charge.batchId
            chargeId = charge.usageId ?? null
            setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
            addLog(`💰 ${formatPosbotRupiah(charge.deducted)} dipotong · sisa ${formatPosbotRupiah(charge.balance)}`, 'info')
          }

          try {
            setTaskStatus('running')
            setStatusText('Submit ke ARKX PSbot...')
            const url = await generateWithPosbot({
              apiKey,
              chargeId,
              spec: SPEC,
              videoUrl,
              fps,
              onLog: addLog,
              onStatus: (text, pct) => setStatusText(`${text} ${Math.round(pct || 0)}%`),
            })
            return { url }
          } catch (slotErr: any) {
            if (batchId && authToken) {
              const refunded = await refundPosbotWallet(authToken, { batch_id: batchId })
              if (refunded != null) {
                setWallet((w) => (w ? { ...w, balance: refunded } : w))
                addLog(`↩️ Saldo dikembalikan (refund) ✓ sisa ${formatPosbotRupiah(refunded)}`, 'warn')
              }
            }
            if (detectTokenError('posbot', slotErr)) throw slotErr
            return { error: slotErr?.message || 'Upscale Video gagal' }
          }
        },
        {
          allowServerKey: true,
          onKeySwitch: (from, to, attempt) => {
            addLog(`🔄 Kunci "${from.name || from.id}" gagal, pindah ke key #${attempt}: "${to.name || to.id}"`, 'warn')
          },
          onError: (err, key) => {
            if (detectTokenError('posbot', err)) addLog(`⚠️ Key "${key.name || key.id}" bermasalah: ${err.message}`, 'warn')
          },
        },
      )

      const outcome = rotation.ok ? rotation.result : undefined
      if (!outcome?.url) throw new Error(outcome?.error || rotation.error || 'Upscale Video gagal')

      const url = outcome.url
      setResultUrl(url)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
      addResult({
        id: `upscale-video-${Date.now()}`,
        url,
        prompt: `Upscale Video fps=${fps}`,
        date: new Date().toISOString(),
        page: 'upscale-video',
        kind: 'video',
        provider: 'posbot',
        model: SPEC.label,
      })
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
      addToast('✅ Upscale Video selesai!', 'success')
    } catch (e: any) {
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      if (logId) logGenerationFailed(logId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'Upscale Video gagal'}`, 'error')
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
        void runUpscale()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <PageContent>
      <PageHeader
        title="⏫ Upscale Video"
        desc="Perbesar video otomatis hingga 4K — ARKX PSbot (pilih FPS), ARKX Studio (1080p/4K), atau ARKX Muller (per detik video, hingga 4K). Saldo dipotong sesuai provider terpilih."
      />

      <div className="flex flex-wrap gap-2 mb-6">
        {[
          '🔍 Auto 2x/4x Upscale',
          '🎥 Hingga 4K',
          '⏱️ Maks 30 Detik',
          isMuller ? `💠 ~${formatRp(mullerPriceNow)} (per detik)` : isUa ? `💠 ${formatUniverseAiRupiah(uaPriceNow)}/generate` : `💠 ${formatPosbotRupiah(SPEC.price)}/generate`,
        ].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && activeWallet && (activeWallet.balance ?? 0) < activePrice && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          {isMuller ? (
            <>⚠️ Saldo ARKX Muller tidak cukup ({formatRp(activeWallet.balance ?? 0)}, butuh ~{formatRp(activePrice)}). Top up di halaman <strong>Top Up ARKX Muller</strong>.</>
          ) : isUa ? (
            <>⚠️ Saldo ARKX Studio tidak cukup ({formatUniverseAiRupiah(activeWallet.balance ?? 0)}, butuh {formatUniverseAiRupiah(activePrice)}). Top up di halaman <strong>Top Up ARKX Studio</strong>.</>
          ) : (
            <>⚠️ Saldo ARKX PSbot tidak cukup ({formatPosbotRupiah(activeWallet.balance ?? 0)}, butuh {formatPosbotRupiah(activePrice)}). Top up di halaman <strong>Top Up ARKX PSbot</strong>.</>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Input */}
        <Section title="📝 Input" className="!p-6">
          <div className="mb-4">
            <Label className="mb-2 block">🗂️ Provider</Label>
            <div className="flex flex-wrap gap-1.5">
              {([
                { id: 'posbot' as const, label: 'ARKX PSbot' },
                { id: 'universeai' as const, label: 'ARKX Studio' },
                { id: 'muller' as const, label: 'ARKX Muller' },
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

          {/* Video */}
          <div className="mb-4">
            <Label className="mb-2 block">🎬 Video Sumber</Label>
            {videoFile ? (
              <div className="relative rounded-lg border border-border overflow-hidden bg-surface-secondary p-3">
                <video src={URL.createObjectURL(videoFile)} controls className="w-full rounded-md max-h-64 bg-black" />
                <div className="flex items-center gap-2 mt-2">
                  <VideoIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="text-xs text-muted-foreground truncate flex-1">{videoFile.name} ({(videoFile.size / 1024 / 1024).toFixed(1)}MB){videoDuration != null ? ` · ${videoDuration.toFixed(1)} dtk` : ''}</span>
                  <button onClick={() => { setVideoFile(null); setVideoDuration(null) }} className="p-1 rounded-full hover:bg-red-500/80 transition-colors">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div onClick={() => videoInputRef.current?.click()} className="border-2 border-dashed border-border rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors">
                <div className="flex justify-center text-muted-foreground mb-2"><ArrowUpFromLine className="h-8 w-8" /></div>
                <div className="text-sm text-muted-foreground">Klik untuk upload video</div>
                <div className="text-xs text-muted-foreground mt-1">MP4 / WEBM — maksimal {isMuller ? 60 : 30} detik, {MAX_VIDEO_MB}MB</div>
              </div>
            )}
            <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/*" className="hidden" onChange={(e) => e.target.files?.[0] && handleVideoSelect(e.target.files[0])} />
            {videoDuration != null && videoDuration > (isMuller ? 60 : 30) && (
              <div className="mt-2 text-xs text-red-400">⚠️ Video {videoDuration.toFixed(1)} detik melebihi batas {isMuller ? 60 : 30} detik.</div>
            )}
          </div>

          {isMuller ? (
            <div className="mb-4">
              <Label className="mb-2 block">🎨 Model & Resolusi Output (ARKX Muller)</Label>
              {mullerCatalog.length > 1 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {mullerCatalog.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setMullerModelId(m.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${mullerModelId === m.id ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'}`}
                    >
                      {m.name || m.id}
                    </button>
                  ))}
                </div>
              )}
              {mullerObj ? (
                <div className="grid grid-cols-3 gap-2">
                  {mullerResOptions.map((r) => {
                    const rate = mullerVariantPrice(mullerObj, mullerMode0?.mode, undefined, r)
                    const selected = mullerResolution === r
                    return (
                      <button
                        key={r}
                        onClick={() => setMullerResolution(r)}
                        className={`flex flex-col items-start px-3 py-2 rounded-lg text-left transition-colors ${selected ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'}`}
                      >
                        <span className="text-sm font-semibold">{r}</span>
                        <span className={`text-[10px] ${selected ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                          {rate ? `${formatRp(rate)}/detik` : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Model Upscale ARKX Muller sedang tidak tersedia.</p>
              )}
              <p className="text-[11px] text-muted-foreground mt-2">
                Ditagih per detik video ({mullerDetik} dtk terbaca) — saldo {formatRp(mullerSaldo?.balance ?? 0)}. Top up di <a href="/topup/muller" className="text-primary hover:underline">Top Up ARKX Muller</a>.
              </p>
            </div>
          ) : isUa ? (
            <div className="mb-4">
              <Label className="mb-2 block">🎨 Resolusi Output</Label>
              <div className="grid grid-cols-2 gap-2">
                {(uaParsed?.spec.resolutions ?? ['1080p', '4K']).map((r) => {
                  const combo = uaParsed?.spec.prices.find((c) => c.resolution === r)
                  const selected = uaResolution === r
                  return (
                    <button
                      key={r}
                      onClick={() => setUaResolution(r)}
                      className={`flex flex-col items-start px-3 py-2 rounded-lg text-left transition-colors ${
                        selected
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span className="text-sm font-semibold">{r}</span>
                      <span className={`text-[10px] ${selected ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                        {combo ? formatUniverseAiRupiah(combo.price) : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
          <div className="mb-4">
            <Label className="mb-2 block">🎞️ Frame Rate (FPS)</Label>
            <div className="grid grid-cols-2 gap-2">
              {([60, 30] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => setFps(value)}
                  className={`flex flex-col items-start px-3 py-2 rounded-lg text-left transition-colors ${
                    fps === value
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span className="text-sm font-semibold">{value} FPS{value === 60 ? ' (default)' : ''}</span>
                  <span className={`text-[10px] ${fps === value ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                    {value === 60 ? 'Gerak lebih halus — disarankan' : 'Lebih ringan & hemat'}
                  </span>
                </button>
              ))}
            </div>
          </div>
          )}

          <Button
            onClick={runUpscale}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Submitting...' : taskStatus === 'running' ? `⏳ ${statusText || 'Running...'}` : '🚀 Upscale Video'}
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
                <button type="button" onClick={runUpscale} disabled={loading} className="ml-2 px-2 py-0.5 rounded border border-red-400/40 text-xs hover:bg-red-500/20">Coba lagi</button>
              </span>
            )}
          </div>

          <div className="min-h-[140px]">
            {resultUrl ? (
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="p-2 bg-black">
                  <video src={resultUrl} controls playsInline className="w-full rounded" />
                </div>
                <div className="p-2 flex items-center justify-center gap-4">
                  <a href={resultUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">🔗 Buka Full</a>
                  <a href={resultUrl} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    <Download className="h-3 w-3" /> Download
                  </a>
                </div>
              </div>
            ) : (
              <EmptyState icon={<ArrowUpFromLine className="h-12 w-12" />} title="Belum ada hasil" description="Upload video, pilih FPS, lalu klik Upscale Video." />
            )}
          </div>
        </Section>
      </div>

      {/* Log Detail */}
      <Section title="🧾 Log Detail" sub={`Total ${logs.length} entri`}>
        <LogDetailActions logs={logs} onClear={clearLogs} />
        <div className="max-h-56 overflow-y-auto space-y-0.5 font-mono text-[11px] bg-surface-secondary/50 rounded-lg p-3 border border-border">
          {logs.length === 0 ? (
            <div className="text-muted-foreground">Log akan muncul saat proses berjalan…</div>
          ) : (
            logs.map((l, i) => (
              <div key={i} className="flex gap-2">
                <span className="text-muted-foreground/60 shrink-0">[{l.time}]</span>
                <span className={l.level === 'error' ? 'text-red-400' : l.level === 'success' ? 'text-green-400' : l.level === 'warn' ? 'text-yellow-400' : 'text-foreground'}>{l.msg}</span>
              </div>
            ))
          )}
        </div>
      </Section>
    </PageContent>
  )
}
