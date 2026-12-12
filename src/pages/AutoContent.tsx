import { useEffect, useMemo, useRef, useState } from 'react'
import { PageContent, PageHeader } from '@/components/layout'
import { Button, Label, Section } from '@/components/ui'
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { useProviderManager } from '@/stores/providerManager'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import {
  compressForApi,
  downloadNexabotResult,
  NexabotResultError,
  pollNexabotJob,
  runWithNexabotThrottleRetry,
  saveNexabotResult,
  submitNexabot,
  type NexabotSubmitParams,
} from '@/lib/nexabot'
import { fileToBase64 } from '@/lib/oneover'
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback'
import {
  chargeNexabotWallet,
  fetchNexabotWallet,
  NEXABOT_PRICE_FALLBACK,
  refundNexabotWallet,
  type NexabotWallet,
} from '@/lib/nexabotWallet'
import { uploadBlobToCdn } from '@/lib/cdn'
import { logGenerationComplete, logGenerationFailed, logGenerationStart } from '@/lib/generationLog'
import { addResult, removeActiveTask, startGenerationTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'
import {
  AUTO_CONTENT_CATEGORIES,
  AUTO_CONTENT_DURATIONS,
  AUTO_CONTENT_LANGUAGES,
  AUTO_CONTENT_RESOLUTIONS,
  AUTO_CONTENT_TEMPLATES,
  autoContentCategory,
  autoContentDefaultAnswers,
  autoContentFieldsOf,
  autoContentImagesOf,
  autoContentPrompt,
  autoContentTemplateById,
  autoContentValidate,
  type AutoContentTemplate,
} from '@/lib/autoContent'

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

interface HistoryEntry {
  time: string
  name: string
  url: string
}

interface UploadEntry {
  file: File
  url: string
}

/**
 * Auto Content — pilih template iklan, isi brief, generate video.
 *
 * Port dari fitur auto-content di nexabot.id. Perbedaan: prompt disusun
 * di client (`autoContentPrompt`) karena penyusun prompt sumber ada di
 * server mereka. Backend generate memakai ARKX Nxbot (t2v / i2v) dengan
 * pola charge → submit → poll → save yang sama dengan MusicGenerator.
 */
export default function AutoContentPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()
  const providerKeys = useProviderManager((s) => s.keys)
  const pageActive = usePageActive()

  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const nbChargeRef = useRef<{ usageId: number } | null>(null)

  useEffect(() => {
    if (!authToken) return
    fetchNexabotWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
  }, [authToken])

  // ── Pustaka template ──
  const [category, setCategory] = useState<string>('all')
  const [templateId, setTemplateId] = useState<string | null>(null)
  const template = templateId ? autoContentTemplateById(templateId) ?? null : null

  // ── Form ──
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [uploads, setUploads] = useState<Record<string, UploadEntry>>({})
  const [ratio, setRatio] = useState(2)
  const [duration, setDuration] = useState(15)
  const [resolution, setResolution] = useState(720)
  const [voiceOn, setVoiceOn] = useState(true)
  const [lang, setLang] = useState('id')

  // ── Output ──
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [history, setHistory] = useState<HistoryEntry[]>([])

  const imageInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const uploadsRef = useRef<Record<string, UploadEntry>>({})
  uploadsRef.current = uploads
  useEffect(() => () => {
    Object.values(uploadsRef.current).forEach((u) => URL.revokeObjectURL(u.url))
  }, [])

  const isAdmin = user?.role === 'admin'
  const nexaKeyCount = (providerKeys.nexabot || []).length
  const inputClass = useMemo(
    () => 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50',
    [],
  )

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }

  const filtered = useMemo(
    () => (category === 'all' ? AUTO_CONTENT_TEMPLATES : AUTO_CONTENT_TEMPLATES.filter((t) => t.category === category)),
    [category],
  )
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: AUTO_CONTENT_TEMPLATES.length }
    for (const t of AUTO_CONTENT_TEMPLATES) counts[t.category] = (counts[t.category] ?? 0) + 1
    return counts
  }, [])

  const langLabel = AUTO_CONTENT_LANGUAGES.find((l) => l.value === lang)?.label
  const promptText = useMemo(() => {
    if (!template) return ''
    return autoContentPrompt(template, answers, {
      duration,
      ratio,
      languageLabel: voiceOn ? langLabel : undefined,
      voice: template.voice ? voiceOn : false,
    })
  }, [template, answers, duration, ratio, langLabel, voiceOn])

  const validationErrors = useMemo(
    () => (template ? autoContentValidate(template, answers, Object.keys(uploads)) : []),
    [template, answers, uploads],
  )

  const canRun = !!template && !loading && !!authToken && validationErrors.length === 0 &&
    (isAdmin || !!wallet?.unlimited.active || (wallet?.balance ?? 0) >= (wallet?.price ?? NEXABOT_PRICE_FALLBACK))

  const clearUploads = () => {
    Object.values(uploads).forEach((u) => URL.revokeObjectURL(u.url))
    setUploads({})
  }

  const selectTemplate = (t: AutoContentTemplate) => {
    clearUploads()
    setTemplateId(t.id)
    setAnswers(autoContentDefaultAnswers(t))
    setRatio(t.defaultRatio)
    setDuration(t.defaultDuration)
    setVoiceOn(t.voice)
    setLang('id')
    setLogs([])
    setError(null)
    setResultUrl(null)
    setTaskStatus('idle')
    setStatusText('')
  }

  const onPickImage = (slotId: string, file: File | undefined) => {
    if (!file) return
    const old = uploads[slotId]
    if (old) URL.revokeObjectURL(old.url)
    setUploads({ ...uploads, [slotId]: { file, url: URL.createObjectURL(file) } })
  }

  const clearImage = (slotId: string) => {
    const old = uploads[slotId]
    if (old) URL.revokeObjectURL(old.url)
    const next = { ...uploads }
    delete next[slotId]
    setUploads(next)
  }

  const setAnswer = (fieldId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [fieldId]: value }))
  }

  const run = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai Auto Content.', 'warning')
      return
    }
    if (!template) return
    const errs = autoContentValidate(template, answers, Object.keys(uploads))
    if (errs.length) {
      addToast(`⚠️ ${errs[0]}`, 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])
    nbChargeRef.current = null

    const templateName = template.name
    const trackId = startGenerationTask({
      page: 'auto-content',
      model: templateName,
      prompt: promptText.slice(0, 500),
      provider: 'nexabot',
    })
    const startTime = Date.now()
    addLog(`🪄 Auto Content — ${templateName} · ${autoContentCategory(template.category)?.name || template.category}`, 'info')

    const logId = await logGenerationStart({
      page: 'auto-content',
      provider: 'nexabot',
      model: 'auto-content',
      prompt: promptText.slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    try {
      // [1/3] Foto referensi → media base64 (kompres dulu di client).
      const media: string[] = []
      for (const slot of autoContentImagesOf(template)) {
        const up = uploads[slot.id]
        if (!up) continue
        setStatusText(`Memproses foto: ${slot.label}...`)
        const compressed = await compressForApi(up.file)
        media.push(await fileToBase64(compressed))
      }
      const mode: NexabotSubmitParams['mode'] = media.length > 0 ? 'i2v' : 't2v'
      addLog(
        `Mode ${mode === 'i2v' ? `i2v · ${media.length} foto referensi` : 't2v (tanpa foto)'} · ${duration}s · ${ratio === 1 ? '16:9' : '9:16'} · ${resolution}p`,
        'info',
      )

      // [1/3] Potong saldo (gratis kalau admin / paket Unlimited aktif).
      if (authToken && !isAdmin) {
        const charge = await chargeNexabotWallet(authToken, mode)
        nbChargeRef.current = { usageId: charge.usageId }
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? '[1/3] 🎟️ Paket Unlimited aktif — generate ini gratis'
          : `[1/3] 💰 Saldo terpotong ${new Intl.NumberFormat('id-ID').format(charge.deducted)} ✓`, 'success')
      } else if (isAdmin) {
        addLog('[1/3] ⚡ Admin mode — skip saldo', 'info')
      }

      // [2/3] Submit → poll → simpan (satu job untuk auth tertentu).
      const submitParams: NexabotSubmitParams = {
        mode,
        prompt: promptText,
        ratio,
        resolution,
        duration,
        ...(media.length > 0 ? { media } : {}),
      }
      const runJob = async (
        apiKey: string | null,
        keyInfo: { id: string; name?: string; cookies?: string } | null,
        viaMaster = false,
      ): Promise<string> => {
        return await runNexabotJobWithSessionFallback<string>(
          async (auth, via) => {
            addLog(`[2/3] 🚀 Submit video via ${via}...`, 'info')
            setTaskStatus('running')
            setStatusText('Submit ke ARKX Nxbot...')

            const submit = await runWithNexabotThrottleRetry(() => submitNexabot(submitParams, auth, {
              onRetry: ({ status, delayMs, message }) => {
                addLog(`⏳ ${message} (HTTP ${status}) — submit diulang dalam ${Math.ceil(delayMs / 1000)}s...`, 'warn')
              },
            }), {
              onThrottle: (waitSeconds) => {
                addLog(`⏳ Server ARKX Nxbot sedang dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn')
                setStatusText(`Server sibuk — menunggu ${waitSeconds}s (otomatis)...`)
              },
            })
            if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'ARKX Nxbot submit gagal')

            addLog(`✅ Task created ✓ id=${submit.jobId.slice(0, 20)}...`, 'success')
            setStatusText('Membuat video di ARKX Nxbot (±1 menit)...')

            await pollNexabotJob(submit.jobId, auth, (msg) => {
              addLog(msg, 'debug')
              setStatusText(msg)
            }, {
              onRetry: ({ status, delayMs, message }) => {
                addLog(`⏳ ARKX Nxbot ${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s...`, 'warn')
              },
            })

            setStatusText('Menyimpan hasil...')
            addLog('[3/3] 📤 Menyimpan hasil permanen ke CDN...', 'info')
            const saved = await saveNexabotResult(submit.jobId, auth, `nexabot-autocontent-${submit.jobId}.mp4`)
            if (saved.ok && saved.url) {
              addLog('[3/3] 📤 Hasil tersimpan permanen ✓', 'success')
              return saved.url
            }
            addLog(`[3/3] ⚠️ Simpan di server gagal (${saved.error}) — fallback unduh + unggah...`, 'warn')

            const dl = await downloadNexabotResult(submit.jobId, auth)
            if (!dl.ok || !dl.url) throw new NexabotResultError(dl.error || 'ARKX Nxbot download gagal')

            let finalUrl = dl.url
            if (dl.url.startsWith('blob:')) {
              try {
                const blobRes = await fetch(dl.url)
                const blob = await blobRes.blob()
                const up = await uploadBlobToCdn(blob, `nexabot-autocontent-${submit.jobId}.mp4`, (pct) => {
                  setStatusText(`Upload CDN ${pct}%...`)
                })
                if (up.ok && up.url) {
                  finalUrl = up.url
                  addLog('[3/3] 📤 Hasil tersimpan permanen ✓', 'success')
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
          },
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
              addLog(`🔄 Key "${from.name}" gagal, pindah ke key #${attempt}: "${to.name}"`, 'warn')
            },
            onError: (err, key) => {
              if (detectTokenError('nexabot', err)) {
                addLog(`⚠️ Key "${key.name}" bermasalah: ${err.message}`, 'warn')
              }
            },
          },
        )
        url = rotation.ok && rotation.result ? rotation.result : null
        if (!url && !wallet?.server_key?.available) throw new Error(rotation.error || 'Generate gagal')
        if (!url) addLog(`⚠️ API key tidak bisa dipakai (${rotation.error}) — beralih ke kunci server`, 'warn')
      }
      if (!url) {
        if (!wallet?.server_key?.available) {
          throw new Error('ARKX Nxbot: tidak ada API key dan kunci server belum tersedia — top up ARKX Nxbot dulu atau tambahkan API key di halaman Providers.')
        }
        addLog('🏦 Memakai kunci ARKX Nxbot milik server — tanpa API key pribadi', 'info')
        url = await runJob(null, null, true)
      }

      setResultUrl(url)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${url.slice(0, 60)}...`, 'success')
      const tid = `autocontent-${Date.now()}`
      addResult({
        id: tid,
        url,
        prompt: promptText.slice(0, 500),
        date: new Date().toISOString(),
        page: 'auto-content',
        kind: 'video',
        provider: 'nexabot',
        model: templateName,
      }, { notify: true })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), name: templateName, url },
        ...prev,
      ].slice(0, 20))
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: url, duration_ms: Date.now() - startTime })
      addToast('✅ Video Auto Content selesai!', 'success')
    } catch (e: any) {
      const message = e?.message || 'Unknown error'
      setTaskStatus('error')
      setError(message)
      addLog(`❌ Gagal: ${message}`, 'error')
      // Generate gagal → kembalikan saldo yang sudah terpotong.
      if (authToken && nbChargeRef.current?.usageId && !isAdmin) {
        const refunded = await refundNexabotWallet(authToken, nbChargeRef.current.usageId)
        if (refunded !== null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog('↩️ Saldo dikembalikan (refund) ✓', 'success')
        }
      }
      if (logId) logGenerationFailed(logId, message, Date.now() - startTime)
      addToast(`❌ ${message}`, 'error')
    } finally {
      removeActiveTask(trackId)
      setLoading(false)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageActive) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRun) {
        e.preventDefault()
        void run()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const fields = template ? autoContentFieldsOf(template) : []
  const imageSlots = template ? autoContentImagesOf(template) : []

  return (
    <PageContent>
      <PageHeader
        title="Auto Content"
        desc="Pilih template iklan, isi brief produk, unggah foto referensi — video jadi otomatis lewat ARKX Nxbot Omni Flash. Prompt disusun otomatis dari jawaban Anda."
      />

      {/* Feature badges */}
      <div className="flex flex-wrap gap-2 mb-6">
        {[
          `🧩 ${AUTO_CONTENT_TEMPLATES.length} Template Iklan`,
          '🎬 t2v / foto → i2v',
          '⚡ Omni Flash 1.2',
          `💠 ${new Intl.NumberFormat('id-ID').format(wallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate`,
        ].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && wallet && !wallet.unlimited.active && wallet.balance < wallet.price && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo ARKX Nxbot tidak cukup ({new Intl.NumberFormat('id-ID').format(wallet.balance)}). Top up atau ambil Paket Unlimited di halaman <strong>Top Up ARKX Nxbot</strong>.
        </div>
      )}
      {authToken && nexaKeyCount === 0 && !wallet?.server_key?.available && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm flex items-start gap-2">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Belum ada API key ARKX Nxbot dan kunci server belum tersedia. Tambahkan API key di menu <strong>Kelola Token</strong> (/providers) atau top up ARKX Nxbot.</span>
        </div>
      )}

      {/* ── 1. Pilih template ── */}
      <Section title="1️⃣ Pilih Template" className="!p-6 mb-6">
        <div className="flex flex-wrap gap-1.5 mb-4">
          {[{ id: 'all', name: 'Semua' }, ...AUTO_CONTENT_CATEGORIES].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                category === c.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              {c.name} <span className="opacity-70">({categoryCounts[c.id] ?? 0})</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTemplate(t)}
              className={`text-left p-3 rounded-xl border transition-colors ${
                templateId === t.id
                  ? 'border-primary bg-primary/10 ring-1 ring-primary'
                  : 'border-border bg-surface-secondary hover:border-primary/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold leading-tight">{t.name}</p>
                {t.popular && <span className="text-[10px]" title="Populer">⭐</span>}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">{t.description}</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {t.tags.slice(0, 3).map((tag) => (
                  <span key={tag} className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px]">#{tag}</span>
                ))}
                <span className="px-1.5 py-0.5 rounded bg-background text-muted-foreground text-[10px]">
                  {t.defaultRatio === 1 ? '16:9' : '9:16'} · {t.defaultDuration}s
                </span>
              </div>
            </button>
          ))}
        </div>
      </Section>

      {!template && (
        <Section className="!p-6">
          <div className="text-center py-10 text-muted-foreground">
            <Clapperboard className="h-10 w-10 mx-auto mb-3 opacity-50" />
            <p className="text-sm">Pilih salah satu template untuk mulai mengisi brief.</p>
          </div>
        </Section>
      )}

      {template && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* ── 2. Isi konten ── */}
            <Section title={`2️⃣ Isi Konten — ${template.name}`} className="!p-6">
              <p className="text-[11px] text-muted-foreground mb-4">{template.description}</p>

              {fields.map((f) => (
                <div key={f.id} className="mb-3">
                  <Label className="mb-1 block">
                    {f.label}{f.required && <span className="text-red-500"> *</span>}
                  </Label>
                  {f.type === 'textarea' ? (
                    <textarea
                      value={answers[f.id] ?? ''}
                      onChange={(e) => setAnswer(f.id, e.target.value)}
                      placeholder={f.placeholder}
                      maxLength={f.maxLength}
                      className={`${inputClass} h-20 resize-none`}
                    />
                  ) : f.type === 'select' ? (
                    <select
                      value={answers[f.id] ?? ''}
                      onChange={(e) => setAnswer(f.id, e.target.value)}
                      className={inputClass}
                    >
                      {!f.required && <option value="">(opsional)</option>}
                      {f.options?.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={answers[f.id] ?? ''}
                      onChange={(e) => setAnswer(f.id, e.target.value)}
                      placeholder={f.placeholder}
                      maxLength={f.maxLength}
                      className={inputClass}
                    />
                  )}
                  {f.help && <p className="text-[11px] text-muted-foreground mt-1">{f.help}</p>}
                </div>
              ))}

              {imageSlots.length > 0 && (
                <div className="mt-4">
                  <Label className="mb-2 block">📷 Foto Referensi {imageSlots.some((s) => s.required) && <span className="text-red-500">*</span>}</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {imageSlots.map((s) => (
                      <div key={s.id} className="rounded-lg border border-border p-2">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <p className="text-[11px] font-medium truncate">{s.label}{s.required && <span className="text-red-500"> *</span>}</p>
                          {uploads[s.id] && (
                            <button type="button" onClick={() => clearImage(s.id)} className="-m-1.5 p-2.5 text-muted-foreground hover:text-red-500 shrink-0" title="Hapus foto" aria-label="Hapus foto">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-muted-foreground mb-1.5">{s.hint}</p>
                        {uploads[s.id] ? (
                          <img src={uploads[s.id].url} alt={s.label} className="w-full h-20 object-cover rounded" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => imageInputRefs.current[s.id]?.click()}
                            className="w-full h-20 rounded bg-surface-secondary border border-dashed border-border text-muted-foreground hover:text-primary hover:border-primary/50 transition-colors flex flex-col items-center justify-center gap-1"
                          >
                            <Upload className="h-4 w-4" />
                            <span className="text-[10px]">Pilih foto</span>
                          </button>
                        )}
                        <input
                          ref={(el) => { imageInputRefs.current[s.id] = el }}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => onPickImage(s.id, e.target.files?.[0])}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1.5">Foto dipakai sebagai mode i2v (image-to-video). Tanpa foto = mode t2v.</p>
                </div>
              )}
            </Section>

            {/* ── 3. Pengaturan ── */}
            <Section title="3️⃣ Pengaturan Video" className="!p-6">
              <div className="grid grid-cols-3 gap-3 mb-4">
                <div>
                  <Label className="mb-1 block">Rasio</Label>
                  <select value={ratio} onChange={(e) => setRatio(Number(e.target.value))} className={inputClass}>
                    <option value={2}>9:16 vertikal</option>
                    <option value={1}>16:9 landscape</option>
                  </select>
                </div>
                <div>
                  <Label className="mb-1 block">Durasi</Label>
                  <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className={inputClass}>
                    {AUTO_CONTENT_DURATIONS.map((d) => (
                      <option key={d} value={d}>{d} detik</option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label className="mb-1 block">Resolusi</Label>
                  <select value={resolution} onChange={(e) => setResolution(Number(e.target.value))} className={inputClass}>
                    {AUTO_CONTENT_RESOLUTIONS.map((r) => (
                      <option key={r} value={r}>{r}p</option>
                    ))}
                  </select>
                </div>
              </div>

              {template.voice && (
                <div className="mb-4">
                  <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={voiceOn}
                      onChange={(e) => setVoiceOn(e.target.checked)}
                      className="accent-primary"
                    />
                    🔊 Voiceover (narasi suara)
                  </label>
                  {voiceOn && (
                    <div className="mt-2">
                      <Label className="mb-1 block">Bahasa Voiceover</Label>
                      <select value={lang} onChange={(e) => setLang(e.target.value)} className={inputClass}>
                        {AUTO_CONTENT_LANGUAGES.map((l) => (
                          <option key={l.value} value={l.value}>{l.label}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="mb-4">
                <Label className="mb-1 block">Prompt (otomatis)</Label>
                <pre className="text-[11px] font-mono whitespace-pre-wrap max-h-44 overflow-y-auto rounded-lg bg-surface-secondary/60 p-2 text-muted-foreground border border-border">{promptText}</pre>
              </div>

              {validationErrors.length > 0 && (
                <div className="mb-3 p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-600 text-[11px] space-y-0.5">
                  {validationErrors.map((err) => <p key={err}>• {err}</p>)}
                </div>
              )}

              <Button onClick={() => void run()} disabled={!canRun} className="w-full" size="lg" title="Ctrl+Enter untuk jalankan">
                {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                {loading ? (taskStatus === 'running' ? `⏳ ${statusText || 'Memproses...'}` : '🚀 Menyiapkan...') : '🎬 Buat Video Sekarang'}
              </Button>
              <p className="text-[11px] text-muted-foreground mt-2 text-center">
                {template.name} · {duration}s · {ratio === 1 ? '16:9' : '9:16'} · {resolution}p
              </p>
            </Section>
          </div>

          {/* ── 4. Hasil ── */}
          <Section title="4️⃣ Hasil & Proses" className="!p-6 mt-6">
            {taskStatus === 'idle' && !resultUrl && (
              <div className="text-center py-8 text-muted-foreground">
                <Clapperboard className="h-10 w-10 mx-auto mb-3 opacity-50" />
                <p className="text-sm">Belum ada video. Isi brief lalu klik Buat Video.</p>
              </div>
            )}

            {(taskStatus === 'submitting' || taskStatus === 'running') && (
              <div className="mb-4 p-3 rounded-lg bg-primary/10 border border-primary/20 text-sm flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{statusText || 'Memproses...'}</span>
              </div>
            )}

            {taskStatus === 'success' && resultUrl && (
              <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-sm flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" />
                <span>Video selesai!</span>
              </div>
            )}

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-500 text-sm flex items-start gap-2">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {resultUrl && (
              <div className="mb-4 p-3 rounded-lg bg-surface-secondary border border-border">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-sm font-semibold">Video terakhir — {history[0]?.name || template.name}</p>
                  <a href={resultUrl} download target="_blank" rel="noreferrer" className="p-2 rounded-lg hover:bg-primary/10 text-primary" title="Unduh video">
                    <Download className="h-4 w-4" />
                  </a>
                </div>
                <video src={resultUrl} controls preload="metadata" className="w-full max-h-[480px] rounded bg-black" />
              </div>
            )}

            {history.length > 1 && (
              <div className="mb-4">
                <Label className="mb-2 block">Riwayat sesi</Label>
                <div className="space-y-1">
                  {history.slice(1).map((h, i) => (
                    <div key={`${h.time}-${i}`} className="flex items-center justify-between gap-2 text-[11px] px-2 py-1.5 rounded bg-surface-secondary">
                      <span className="text-muted-foreground">{h.time} · {h.name}</span>
                      <a href={h.url} target="_blank" rel="noreferrer" className="text-primary hover:underline truncate">Putar / unduh</a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-border pt-3">
              <div className="flex items-center justify-between mb-2">
                <Label>Log Proses</Label>
                <button type="button" onClick={() => setLogs([])} className="p-1 rounded hover:bg-surface-secondary text-muted-foreground" title="Bersihkan log">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="h-56 overflow-y-auto rounded-lg bg-surface-secondary/60 p-2 font-mono text-[11px] space-y-0.5">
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
        </>
      )}
    </PageContent>
  )
}
