import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label } from '@/components/ui'
import {
  Loader2, Mic, Square, Upload, Copy, CheckCircle2, AlertCircle, Trash2, Volume2, RefreshCw,
  Play, SlidersHorizontal,
} from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import {
  submitNexabotVoiceClone,
  submitNexabotElevenLabsResult,
  nexabotTimestampsToSrt,
  type NexabotVoiceTimestamp,
  fetchNexabotVoiceLibrary,
  deleteNexabotVoice,
  getNexabotApiKey,
  getNexabotCookies,
  type NexabotVoiceOption,
} from '@/lib/nexabot'
import {
  VOICE_MODELS,
  DEFAULT_VOICE_SETTINGS,
  EMPTY_VOICE_FILTER,
  applyVoiceDefaults,
  filterVoices,
  languageForModel,
  voiceFacets,
  voiceLanguageLabel,
  voiceModel,
  type VoiceFacets,
  type VoiceFilter,
  type VoiceSettings,
} from '@/lib/voiceGenerator'
import {
  chargeNexabotWallet,
  refundNexabotWallet,
  fetchNexabotWallet,
  nexabotPreferServerKey,
  NEXABOT_PRICE_FALLBACK,
  type NexabotWallet,
} from '@/lib/nexabotWallet'
import {
  deleteElevenlabsVoice,
  fetchElevenlabsConfigured,
  fetchElevenlabsVoices,
  submitElevenlabsTts,
  submitElevenlabsVoiceClone,
} from '@/lib/elevenlabs'

// ── Clone Voice + ElevenLabs (nexabot.id) ───────────────────────────────────
// Kontrak halaman nexabot.id/voice-generator (bundle live 3 Des 2026):
//   POST   /api/generators/voice/clone → multipart: files, name, gender
//   POST   /api/generators/voice       → JSON: { text, speakerId, languageCode:'id-id',
//                                               model, style, stability, similarityBoost,
//                                               speed, pitch }
//   GET    /api/generators/voices      → { voices: [...metadata lengkap], facets }
//   DELETE /api/generators/voices/:id  → hapus voice hasil clone
// Clone membalas `{ ok, voice: { id, name, provider } }`; voice itu langsung
// dipakai sebagai `speakerId` untuk generate TTS. Model, bahasa, dan lima
// pengaturan ekspresi mengikuti metadata voice/defaultModel/defaults-nya.
const MAX_BYTES = 10 * 1024 * 1024
const MIN_SECONDS = 15
const MAX_SECONDS = 60

const GENDERS = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
] as const

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

const fmtSec = (s: number) => `${s.toFixed(1)} dtk`
const formatRp = (n: number) => `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(n))}`
const voiceLabel = (v: NexabotVoiceOption) => `${v.name} · ${v.provider}`

// `/api/generators/voices` hanya berisi voice stok — voice hasil clone tidak
// pernah ikut di respons itu (halaman ARKX Nxbot sendiri pun cuma menyisipkannya
// ke daftar lokal sesaat setelah clone). Supaya tidak hilang saat "Muat ulang"
// atau setelah halaman di-refresh, hasil clone disimpan di localStorage dan
// selalu digabung ke depan daftar.
const CLONED_KEY = 'arkxmotion.nexabot.clonedVoices'

function bacaClonedTersimpan(cloned: NexabotVoiceOption[]): NexabotVoiceOption[] {
  try {
    const raw = localStorage.getItem(CLONED_KEY)
    if (!raw) return cloned
    const tersimpan = JSON.parse(raw)
    if (!Array.isArray(tersimpan)) return cloned
    const sudahAda = new Set(cloned.map((v) => v.id))
    const tambahan = tersimpan
      .filter((v: any) => v && v.id && !sudahAda.has(String(v.id)))
      .map((v: any) => ({
        ...v,
        id: String(v.id),
        name: String(v.name || 'Cloned Voice'),
        provider: String(v.provider || 'elevenlabs'),
        source: v.source === 'elevenlabs' ? 'elevenlabs' : 'nexabot',
        isCloned: true,
      }))
    return [...tambahan, ...cloned]
  } catch {
    return cloned
  }
}

function simpanClonedVoice(voice: NexabotVoiceOption) {
  try {
    const lama = bacaClonedTersimpan([])
    const baru = [{ ...voice, isCloned: true }, ...lama.filter((v) => v.id !== voice.id)].slice(0, 40)
    localStorage.setItem(CLONED_KEY, JSON.stringify(baru))
  } catch {
    // localStorage penuh/diblokir: daftar tetap jalan tanpa simpanan.
  }
}

function readDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    const done = (d: number) => {
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(d) ? d : 0)
    }
    audio.onloadedmetadata = () => done(audio.duration)
    audio.onerror = () => done(0)
    audio.src = url
  })
}

/** Rekaman MediaRecorder (webm/opus) ditulis ulang sebagai WAV 16-bit PCM. */
async function toWav(blob: Blob): Promise<Blob> {
  const buf = await blob.arrayBuffer()
  const ctx = new AudioContext()
  const audio = await ctx.decodeAudioData(buf)
  const channels = audio.numberOfChannels
  const frames = audio.length
  const sampleRate = audio.sampleRate
  const blockAlign = channels * 2
  const dataSize = frames * blockAlign
  const out = new ArrayBuffer(44 + dataSize)
  const view = new DataView(out)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataSize, true)
  const data = Array.from({ length: channels }, (_, i) => audio.getChannelData(i))
  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]))
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      offset += 2
    }
  }
  await ctx.close()
  return new Blob([out], { type: 'audio/wav' })
}

export default function CloneVoicePage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()

  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [duration, setDuration] = useState(0)
  const [name, setName] = useState('')
  const [gender, setGender] = useState<string>('female')

  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)

  const [loading, setLoading] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [cloned, setCloned] = useState<{ id: string; name: string; provider: string } | null>(null)

  const [voices, setVoices] = useState<NexabotVoiceOption[]>([])
  const [voicesError, setVoicesError] = useState<string | null>(null)
  const [voicesLoading, setVoicesLoading] = useState(false)
  const [speakerId, setSpeakerId] = useState('')
  const [filter, setFilter] = useState<VoiceFilter>(EMPTY_VOICE_FILTER)
  const [facets, setFacets] = useState<VoiceFacets | null>(null)
  const [playingId, setPlayingId] = useState('')
  const [deletingId, setDeletingId] = useState('')

  const [model, setModel] = useState('eleven_v4')
  const [language, setLanguage] = useState('id-id')
  const [settings, setSettings] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS)

  const [elText, setElText] = useState('')
  const [elLoading, setElLoading] = useState(false)
  const [elUrl, setElUrl] = useState<string | null>(null)
  const [elTimestamps, setElTimestamps] = useState<NexabotVoiceTimestamp[]>([])

  const inputRef = useRef<HTMLInputElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<number | null>(null)
  const chargeRef = useRef<number | null>(null)
  const coveredRef = useRef(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const isAdmin = user?.role === 'admin'
  const inputClass = 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50'
  const price = wallet?.price ?? NEXABOT_PRICE_FALLBACK
  const covered = !!wallet?.unlimited?.active || coveredRef.current

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-120))
  }

  /**
   * Kredensial ARKX Nxbot untuk satu job (pola sama dengan Edit Image / Voice Over).
   * Job yang ditanggung paket (Unlimited) memakai kredensial milik server — API
   * key pribadi yang kosong tidak boleh menggagalkannya. Di luar itu kredensial
   * pribadi dipakai bila ada; kalau tidak, relay menyuntikkan kredensial server
   * (member wajib login + saldo/paket — diperiksa relay dengan tiket `/deduct`).
   *
   * Catatan: voice hasil clone lewat jalur server tersimpan di akun ARKX Nxbot
   * server (bukan akun member), sama seperti generate lain yang memakai kunci
   * server. Member yang ingin voice-nya terikat ke akun pribadi: tempel API
   * key/sesi sendiri di halaman Providers.
   */
  const buildAuth = async (): Promise<any> => {
    const apiKey = getNexabotApiKey()
    const cookies = getNexabotCookies()
    const ticket = chargeRef.current
    // `server_key` dari state bisa basi — baca ulang sebelum memutuskan, supaya
    // generate yang ditanggung paket tidak jatuh ke API key pribadi yang kosong.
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
    setVoicesError(null)
    try {
      const auth = await buildAuth()
      const { voices: list, facets: f } = await fetchNexabotVoiceLibrary(auth)
      // Clone ElevenLabs langsung hidup di DB server (source='elevenlabs');
      // gagal memuatnya tidak boleh menggagalkan daftar Nexabot.
      const elVoices = await fetchElevenlabsVoices().catch(() => [] as NexabotVoiceOption[])
      const gabung = bacaClonedTersimpan([...elVoices, ...list])
      setVoices(gabung)
      setFacets(voiceFacets(gabung, f))
      setSpeakerId((prev) => prev || gabung[0]?.id || '')
    } catch (err: any) {
      // Daftar suara tidak mengunci pemakaian Clone Voice: tampilkan sebabnya
      // dan tetap sisakan voice hasil clone yang tersimpan di browser.
      const tersimpan = bacaClonedTersimpan([])
      setVoices(tersimpan)
      setFacets(voiceFacets(tersimpan, null))
      if (tersimpan[0]) setSpeakerId((prev) => prev || tersimpan[0].id)
      setVoicesError(err?.message || 'Daftar suara tidak bisa dimuat')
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

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])
  useEffect(() => () => { if (timerRef.current) window.clearInterval(timerRef.current) }, [])
  useEffect(() => () => { audioRef.current?.pause() }, [])

  const opsiFilter = useMemo(() => voiceFacets(voices, facets), [voices, facets])
  const voiceOptions = useMemo(() => filterVoices(voices, filter), [voices, filter])
  const selectedVoice = voices.find((v) => v.id === speakerId)
  const modelLanguages = voiceModel(model)?.languages || []

  const setFilterField = (key: keyof VoiceFilter, value: string) => {
    setFilter((prev) => ({ ...prev, [key]: value }))
  }

  /** Sama seperti halaman ARKX Nxbot: voice membawa default model/settings/bahasa. */
  const pilihVoice = (v: NexabotVoiceOption) => {
    setSpeakerId(v.id)
    const next = applyVoiceDefaults(v, language)
    setModel(next.model)
    setSettings(next.settings)
    setLanguage(next.language)
  }

  const gantiModel = (id: string) => {
    setModel(id)
    setLanguage(languageForModel(id, language))
  }

  const putarSample = (v: NexabotVoiceOption) => {
    if (!v.sample) return
    if (playingId === v.id) {
      audioRef.current?.pause()
      setPlayingId('')
      return
    }
    if (!audioRef.current) audioRef.current = new Audio()
    audioRef.current.src = v.sample
    audioRef.current.onended = () => setPlayingId('')
    void audioRef.current.play().then(() => setPlayingId(v.id)).catch(() => setPlayingId(''))
  }

  const hapusVoice = async (v: NexabotVoiceOption) => {
    if (!window.confirm(`Hapus voice clone "${v.name}"?`)) return
    setDeletingId(v.id)
    try {
      if (v.source === 'elevenlabs') await deleteElevenlabsVoice(v.id)
      else await deleteNexabotVoice(v.id, await buildAuth())
      const tersimpan = bacaClonedTersimpan([]).filter((x) => x.id !== v.id)
      try { localStorage.setItem(CLONED_KEY, JSON.stringify(tersimpan)) } catch { /* abaikan */ }
      setVoices((prev) => prev.filter((x) => x.id !== v.id))
      if (speakerId === v.id) setSpeakerId('')
      addToast('Voice clone dihapus', 'success')
    } catch (err: any) {
      addToast(`⚠️ ${err?.message || 'Gagal menghapus voice'}`, 'error')
    } finally {
      setDeletingId('')
    }
  }

  const applyFile = async (f: File) => {
    setError(null)
    setCloned(null)
    if (f.size > MAX_BYTES) {
      setError(`Ukuran file ${(f.size / 1024 / 1024).toFixed(1)} MB melebihi batas 10 MB.`)
      return
    }
    const okType = /\.(wav|mp3|m4a)$/i.test(f.name) || /^audio\/(wav|mpeg|mp4|x-m4a)/.test(f.type)
    if (!okType) {
      setError('Format harus WAV, M4A, atau MP3.')
      return
    }
    const secs = await readDuration(f)
    setFile(f)
    setDuration(secs)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(URL.createObjectURL(f))
    if (secs && (secs < MIN_SECONDS || secs > MAX_SECONDS)) {
      setError(`Durasi ${fmtSec(secs)} — sample harus ${MIN_SECONDS}–${MAX_SECONDS} detik.`)
    }
  }

  const onPick = (files: FileList | null) => {
    const f = files?.[0]
    if (f) void applyFile(f)
  }

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null }
    setRecording(false)
  }

  const startRecording = async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      chunksRef.current = []
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null }
        setRecording(false)
        const raw = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' })
        try {
          addLog('🎙️ Rekaman selesai — mengubah ke WAV...', 'info')
          const wav = await toWav(raw)
          const f = new File([wav], `rekaman-${Date.now()}.wav`, { type: 'audio/wav' })
          await applyFile(f)
          addLog(`✅ Rekaman siap (${(wav.size / 1024).toFixed(0)} KB)`, 'success')
        } catch (e: any) {
          setError(`Gagal memproses rekaman: ${e.message}`)
        }
      }
      rec.start()
      recorderRef.current = rec
      setRecording(true)
      setRecordSeconds(0)
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          const next = s + 1
          if (next >= MAX_SECONDS) stopRecording()
          return next
        })
      }, 1000)
      addLog('🔴 Merekam... (15–60 detik, satu pembicara)', 'info')
    } catch (e: any) {
      setError(`Tidak bisa mengakses mikrofon: ${e.message}`)
    }
  }

  const canClone = !!file && !loading && !!authToken && !!name.trim() &&
    (isAdmin || covered || !!wallet?.server_key?.available || (wallet?.balance ?? 0) >= price)

  const runClone = async () => {
    if (!authToken) { addToast('⚠️ Login dulu untuk memakai Clone Voice.', 'warning'); return }
    if (!file) { addToast('⚠️ Pilih atau rekam sample audio dulu.', 'warning'); return }
    if (!name.trim()) { addToast('⚠️ Isi nama voice dulu (contoh: Suara Brand).', 'warning'); return }
    if (duration && (duration < MIN_SECONDS || duration > MAX_SECONDS)) {
      addToast(`⚠️ Durasi sample harus ${MIN_SECONDS}–${MAX_SECONDS} detik.`, 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setCloned(null)
    setLogs([])
    setStatusMsg('Menyiapkan...')
    chargeRef.current = null
    coveredRef.current = false
    // Clone suara bisa bermenit-menit: daftarkan task supaya tab tidak dibuang
    // saat user pindah menu dan progresnya tampil di header.
    const taskId = startGenerationTask({
      page: 'clone-voice',
      model: 'ARKX Nxbot Clone Voice',
      prompt: name.trim(),
      provider: 'nexabot',
    })

    try {
      if (!isAdmin) {
        addLog('[1/3] 💰 Memotong saldo ARKX Nxbot...', 'info')
        const charge = await chargeNexabotWallet(authToken, 'tts')
        chargeRef.current = charge.usageId
        coveredRef.current = charge.unlimited
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? '[1/3] 🎟️ Paket aktif — clone ini gratis'
          : `[1/3] 💰 Saldo terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
      }

      setStatusMsg('Meng-clone suara...')
      // ElevenLabs langsung didahulukan bila kunci operator terisi (engine
      // clone Nexabot mati); Nexabot jadi cadangan bila jalur langsung gagal.
      let voice: NexabotVoiceOption | null = null
      if (await fetchElevenlabsConfigured()) {
        try {
          addLog('[2/3] 🚀 Kirim sample ke ElevenLabs langsung (Clone Voice)...', 'info')
          voice = await submitElevenlabsVoiceClone(
            { file, name: name.trim(), gender },
            chargeRef.current,
          )
        } catch (elErr: any) {
          addLog(`⚠️ ElevenLabs langsung gagal (${elErr.message}) — coba jalur ARKX Nxbot...`, 'warn')
          // Tiket pertama sudah dilepas+refund server; jalur cadangan butuh
          // potongan baru supaya tidak memakai tiket yang sudah refund.
          if (!isAdmin && !coveredRef.current) {
            const charge2 = await chargeNexabotWallet(authToken, 'tts')
            chargeRef.current = charge2.usageId
            coveredRef.current = charge2.unlimited
            setWallet((w) => (w ? { ...w, balance: charge2.balance } : w))
          }
        }
      }
      if (!voice) {
        const auth = await buildAuth()
        if (auth.master) addLog('📡 Diproses lewat server', 'info')
        addLog('[2/3] 🚀 Kirim sample ke ARKX Nxbot (Clone Voice)...', 'info')
        voice = await submitNexabotVoiceClone({
          file,
          name: name.trim(),
          gender,
        }, auth)
      }

      simpanClonedVoice(voice)
      addLog(`[3/3] ✅ Voice dibuat ✓ id=${voice.id || '-'}`, 'success')
      setCloned(voice)
      setVoices((prev) => [{ ...voice, isCloned: true }, ...prev.filter((v) => v.id !== voice.id)])
      if (voice.id) {
        const next = applyVoiceDefaults(voice as NexabotVoiceOption, language)
        setSpeakerId(voice.id)
        setModel(next.model)
        setSettings(next.settings)
        setLanguage(next.language)
      }
      addToast('Clone Voice selesai!', 'success')
      setStatusMsg('')
    } catch (err: any) {
      setError(err.message)
      setStatusMsg('')
      addLog(`❌ ${err.message}`, 'error')
      if (chargeRef.current && authToken && !isAdmin && !coveredRef.current) {
        const refunded = await refundNexabotWallet(authToken, chargeRef.current)
        if (refunded != null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`💸 Saldo dikembalikan ✓ sisa ${formatRp(refunded)}`, 'warn')
        }
      }
    } finally {
      removeActiveTask(taskId)
      chargeRef.current = null
      setLoading(false)
    }
  }

  const runElevenLabs = async () => {
    if (!authToken) { addToast('⚠️ Login dulu untuk memakai ElevenLabs.', 'warning'); return }
    if (!elText.trim()) { addToast('⚠️ Tulis script yang mau dijadikan suara dulu.', 'warning'); return }
    if (!speakerId) { addToast('⚠️ Pilih suara dulu (klik "Muat ulang" kalau daftar kosong).', 'warning'); return }

    setElLoading(true)
    setError(null)
    setElUrl(null)
    setElTimestamps([])
    let usageId: number | null = null
    const taskId = startGenerationTask({
      page: 'clone-voice',
      model: 'ElevenLabs TTS',
      prompt: elText.trim().slice(0, 120),
      provider: 'nexabot',
    })
    try {
      if (!isAdmin) {
        const charge = await chargeNexabotWallet(authToken, 'elevenlabs')
        usageId = charge.usageId
        chargeRef.current = charge.usageId
        coveredRef.current = charge.unlimited
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? '🎟️ Paket aktif — generate ElevenLabs gratis'
          : `💰 Saldo terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
      }
      addLog(`🚀 Generate ElevenLabs (${selectedVoice ? voiceLabel(selectedVoice) : speakerId})...`, 'info')
      // Voice hasil clone ElevenLabs langsung hanya bisa di-TTS lewat jalur
      // yang sama; voice Nexabot tetap lewat relay Nexabot.
      const hasil = selectedVoice?.source === 'elevenlabs'
        ? await submitElevenlabsTts({
            speakerId,
            text: elText.trim(),
            model,
            stability: settings.stability,
            similarityBoost: settings.similarityBoost,
            style: settings.style,
            speed: settings.speed,
          }, usageId)
        : await (async () => {
            const auth = await buildAuth()
            if (auth.master) addLog('📡 Diproses lewat server', 'info')
            return submitNexabotElevenLabsResult({
              speakerId,
              text: elText.trim(),
              languageCode: language,
              model,
              ...settings,
            }, auth)
          })()
      setElUrl(hasil.url)
      setElTimestamps(hasil.timestamps)
      addLog('✅ Suara ElevenLabs selesai', 'success')
      if (hasil.timestamps.length > 0) {
        addLog(`🕒 ${hasil.timestamps.length} timestamp kata diterima — SRT siap disalin/diunduh`, 'info')
      }
      if (hasil.creditCost != null) {
        addLog(`💳 Kredit upstream: ${hasil.creditCost}${hasil.creditBalance != null ? ` · sisa ${hasil.creditBalance}` : ''}`, 'info')
      }
      addToast('Generate ElevenLabs selesai!', 'success')
    } catch (err: any) {
      setError(err.message)
      addLog(`❌ ${err.message}`, 'error')
      if (usageId && authToken && !isAdmin && !coveredRef.current) {
        const refunded = await refundNexabotWallet(authToken, usageId)
        if (refunded != null) setWallet((w) => (w ? { ...w, balance: refunded } : w))
      }
    } finally {
      removeActiveTask(taskId)
      chargeRef.current = null
      setElLoading(false)
    }
  }

  return (
    <PageContent>
      <PageHeader
        title="🎤 Clone Voice"
        desc="Buat voice dari sample audio lewat nexabot.id (ElevenLabs). Upload WAV/M4A/MP3 atau rekam langsung. Maks 10 MB, 15–60 detik, satu pembicara."
      />

      <div className="flex flex-wrap gap-2 mb-6">
        {['🎙️ Upload atau rekam', '⏱️ 15–60 detik · maks 10 MB', '👤 Satu pembicara', `💠 ${formatRp(price)} / generate`].map((b) => (
          <span key={b} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{b}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai Clone Voice.
        </div>
      )}
      {authToken && wallet && (
        <div className="mb-6 text-xs text-muted-foreground">
          Saldo ARKX Nxbot: <strong className="text-foreground">{formatRp(wallet.balance)}</strong>
          {wallet.unlimited?.active ? ' · paket Unlimited aktif (gratis)' : ''}
          {!getNexabotApiKey() && !getNexabotCookies() && (
            <div className="mt-1">
              {wallet.server_key?.available
                ? '📡 Pemrosesan berjalan lewat server'
                : 'Belum ada API key sendiri dan pemrosesan server belum tersedia — top up ARKX Nxbot atau tempel API key di halaman Providers'}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="🎧 Sample Audio" className="!p-6">
          <input
            ref={inputRef}
            type="file"
            accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a"
            className="hidden"
            onChange={(e) => onPick(e.target.files)}
          />

          <div className="flex flex-wrap gap-2 mb-3">
            <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={recording || loading}>
              <Upload className="h-4 w-4 mr-2" /> Pilih file audio…
            </Button>
            {recording ? (
              <Button variant="secondary" onClick={stopRecording}>
                <Square className="h-4 w-4 mr-2" /> Stop ({recordSeconds}s)
              </Button>
            ) : (
              <Button variant="secondary" onClick={startRecording} disabled={loading}>
                <Mic className="h-4 w-4 mr-2" /> Rekam suara
              </Button>
            )}
            {file && (
              <Button
                variant="ghost"
                onClick={() => { setFile(null); setDuration(0); if (previewUrl) URL.revokeObjectURL(previewUrl); setPreviewUrl(null) }}
              >
                <Trash2 className="h-4 w-4 mr-2" /> Hapus
              </Button>
            )}
          </div>

          {file && (
            <div className="p-3 rounded-lg bg-surface-secondary border border-border">
              <div className="text-sm text-foreground truncate">{file.name}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {(file.size / 1024 / 1024).toFixed(2)} MB · {duration ? fmtSec(duration) : 'durasi tidak terbaca'}
              </div>
              {previewUrl && <audio src={previewUrl} controls className="w-full mt-2" />}
            </div>
          )}

          <p className="mt-3 text-[11px] text-muted-foreground">
            Gunakan satu pembicara tanpa musik latar / noise berlebih. Durasi di luar 15–60 detik akan ditolak upstream.
            Voice hasil clone tersimpan di layanan pemrosesan, bukan di perangkat Anda — gunakan sample yang Anda bersedia simpan di sana.
          </p>
        </Section>

        <Section title="🎚️ Detail Voice" className="!p-6">
          <div className="mb-4">
            <Label className="mb-2 block">Nama voice</Label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Suara Brand"
              className="w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
          </div>

          <div className="mb-4">
            <Label className="mb-2 block">Gender</Label>
            <div className="flex gap-2">
              {GENDERS.map((g) => (
                <button
                  key={g.value}
                  onClick={() => setGender(g.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    gender === g.value ? 'bg-primary text-primary-foreground' : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <Button onClick={runClone} disabled={!canClone} className="w-full">
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mic className="h-4 w-4 mr-2" />}
            {loading ? 'Memproses...' : 'Buat voice dari sample audio'}
          </Button>
          {statusMsg && <div className="mt-2 text-[11px] text-muted-foreground">{statusMsg}</div>}
          {error && (
            <div className="mt-3 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" /> <span className="break-words">{error}</span>
            </div>
          )}
        </Section>
      </div>

      <div className="mt-6">
        <Section title="🔊 ElevenLabs · Teks jadi Suara" className="!p-6">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">
              {selectedVoice ? voiceLabel(selectedVoice) : 'belum ada suara dipilih'}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {voiceModel(model)?.label || model} · {voices.length} suara
            </span>
            <Button variant="ghost" onClick={loadVoices} disabled={voicesLoading || !authToken}>
              {voicesLoading ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-1" />}
              Muat ulang
            </Button>
          </div>

          {voicesError && (
            <div className="mb-3 p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-xs">
              Daftar suara gagal dimuat: {voicesError}
            </div>
          )}

          {/* Pustaka suara: scope, cari, filter gender/umur/karakter/skenario */}
          <div className="mb-4 rounded-lg border border-border bg-surface-secondary/40 p-3">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <div className="flex gap-1">
                {(['library', 'mine'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setFilterField('scope', s)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                      filter.scope === s
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-surface-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {s === 'library' ? 'Semua suara' : 'Voice saya'}
                  </button>
                ))}
              </div>
              <input
                value={filter.query}
                onChange={(e) => setFilterField('query', e.target.value)}
                placeholder="Cari nama, karakter, skenario…"
                className={`${inputClass} flex-1 min-w-[180px] !py-1.5 text-xs`}
              />
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2">
              {([
                ['gender', 'Gender', opsiFilter.genders],
                ['age', 'Umur', opsiFilter.ages],
                ['character', 'Karakter', opsiFilter.characters],
                ['scenario', 'Skenario', opsiFilter.scenarios],
              ] as const).map(([key, label, options]) => (
                <div key={key}>
                  <Label className="mb-1 block text-[11px]">{label}</Label>
                  <select
                    value={filter[key]}
                    onChange={(e) => setFilterField(key, e.target.value)}
                    className={`${inputClass} !py-1.5 text-xs`}
                  >
                    <option value="">Semua</option>
                    {options.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                </div>
              ))}
            </div>

            {modelLanguages.length > 0 && !modelLanguages.includes(language) && (
              <p className="mb-2 text-[11px] text-yellow-500">
                ⚠️ Model aktif tidak mendukung bahasa ini — ganti model di panel pengaturan.
              </p>
            )}

            <div className="max-h-60 overflow-auto rounded-lg border border-border bg-surface-secondary">
              {voiceOptions.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {voicesLoading
                    ? 'Memuat daftar suara...'
                    : filter.scope === 'mine'
                      ? 'Belum ada voice hasil clone.'
                      : 'Tidak ada voice yang cocok dengan filter.'}
                </div>
              ) : voiceOptions.map((v) => (
                <div
                  key={`${v.id}-${v.name}`}
                  className={`flex items-center gap-2 border-b border-border/50 px-2 py-1.5 ${
                    speakerId === v.id ? 'bg-primary/10' : ''
                  }`}
                >
                  <button type="button" onClick={() => pilihVoice(v)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-xs font-medium">{v.name}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {[
                        v.provider,
                        v.gender,
                        v.style,
                        v.ages?.[0],
                        ...(v.languages || []).slice(0, 2).map(voiceLanguageLabel),
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  {v.isCloned && (
                    <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] uppercase text-primary">cloned</span>
                  )}
                  {v.sample && (
                    <button
                      type="button"
                      onClick={() => putarSample(v)}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:text-primary"
                      title={playingId === v.id ? 'Stop sample' : 'Dengarkan sample'}
                    >
                      <Play className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {v.isCloned && (
                    <button
                      type="button"
                      onClick={() => void hapusVoice(v)}
                      disabled={deletingId === v.id}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:text-red-500 disabled:opacity-50"
                      title="Hapus voice clone"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Model & ekspresi — sama seperti panel "Model & expression" ARKX Nxbot */}
          <details className="mb-4 rounded-lg border border-border bg-surface-secondary/40">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground">
              <SlidersHorizontal className="mr-1 inline h-3.5 w-3.5" /> Model &amp; ekspresi
            </summary>
            <div className="space-y-3 px-3 pb-3">
              <div>
                <Label className="mb-1 block">Model</Label>
                <select value={model} onChange={(e) => gantiModel(e.target.value)} className={inputClass}>
                  {VOICE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>{m.label} — {m.hint}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="mb-1 block">Bahasa output</Label>
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputClass}>
                  {modelLanguages.map((code) => (
                    <option key={code} value={code}>{voiceLanguageLabel(code)}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {([
                  ['style', 'Style / expression', 0, 1, 0.05],
                  ['stability', 'Stability', 0, 1, 0.05],
                  ['similarityBoost', 'Clarity (similarity)', 0, 1, 0.05],
                  ['speed', 'Speed', 0.7, 1.2, 0.05],
                  ['pitch', 'Pitch', -12, 12, 1],
                ] as const)
                  .filter(([key]) => (selectedVoice?.features ? selectedVoice.features[key] !== false : true))
                  .map(([key, label, min, max, step]) => (
                    <label key={key} className="block">
                      <span className="mb-1 flex justify-between text-[11px] text-muted-foreground">
                        <span>{label}</span><span className="tabular-nums">{settings[key].toFixed(2)}</span>
                      </span>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={settings[key]}
                        onChange={(e) => setSettings((prev) => ({ ...prev, [key]: Number(e.target.value) } as VoiceSettings))}
                        className="h-5 w-full cursor-pointer accent-primary"
                      />
                    </label>
                  ))}
              </div>
              <p className="text-[10px] text-muted-foreground">Beberapa suara mengabaikan pengaturan yang tidak mereka dukung.</p>
            </div>
          </details>

          <textarea
            value={elText}
            onChange={(e) => setElText(e.target.value)}
            placeholder="Type the script to speak… e.g. Welcome to the future of creativity, your imagination is the only limit."
            className="w-full h-28 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <Button onClick={runElevenLabs} disabled={elLoading || !elText.trim() || !speakerId}>
              {elLoading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Volume2 className="h-4 w-4 mr-2" />}
              {elLoading ? 'Membuat suara...' : 'Generate ElevenLabs'}
            </Button>
            {elUrl && <audio src={elUrl} controls className="w-full sm:w-80" />}
          </div>
          {elTimestamps.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{elTimestamps.length} timestamp kata untuk subtitle.</span>
              <Button
                variant="ghost"
                onClick={() => {
                  navigator.clipboard?.writeText(nexabotTimestampsToSrt(elTimestamps))
                  addToast('SRT disalin', 'success')
                }}
              >
                <Copy className="h-4 w-4 mr-1" /> Salin SRT
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  const blob = new Blob([nexabotTimestampsToSrt(elTimestamps)], { type: 'text/plain;charset=utf-8' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = 'nexabot-voice.srt'
                  a.click()
                  URL.revokeObjectURL(url)
                }}
              >
                Unduh SRT
              </Button>
            </div>
          )}
        </Section>
      </div>

      {cloned && (
        <div className="mt-6">
          <Section title="✅ Voice Siap" className="!p-6">
            <div className="flex items-center gap-2 text-sm text-green-400 mb-3">
              <CheckCircle2 className="h-4 w-4" /> Voice berhasil dibuat
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="text-foreground font-medium">{cloned.name}</span>
              <span className="px-1.5 py-0.5 rounded bg-surface-secondary">{cloned.provider}</span>
              <code className="text-[10px] break-all">{cloned.id}</code>
              <Button
                variant="ghost"
                onClick={() => { navigator.clipboard?.writeText(cloned.id); addToast('Speaker ID disalin', 'success') }}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Voice ini otomatis dipilih di panel ElevenLabs — tulis script lalu klik Generate ElevenLabs.
            </p>
          </Section>
        </div>
      )}

      {logs.length > 0 && (
        <div className="mt-6">
          <Section title="📜 Log" className="!p-6">
            <div className="max-h-56 overflow-auto font-mono text-[11px] space-y-1">
              {logs.map((l, i) => (
                <div
                  key={i}
                  className={
                    l.level === 'error' ? 'text-red-400'
                      : l.level === 'success' ? 'text-green-400'
                        : l.level === 'warn' ? 'text-yellow-400'
                          : 'text-muted-foreground'
                  }
                >
                  <span className="opacity-60">{l.time}</span> {l.msg}
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}
    </PageContent>
  )
}
