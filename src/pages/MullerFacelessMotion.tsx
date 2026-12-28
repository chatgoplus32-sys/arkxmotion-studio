// ─── Video Faceless & Motion Grafis (ARKX Muller) ──────────────────────────
// Layanan komposit Muller dari TEMA, alur naskah dulu bayar kemudian:
// isi topik → Buat Naskah (gratis, saldo belum dipotong) → baca/ubah naskah
// → Setujui & Buat Video (saldo wallet ARKX Muller dipotong sebesar price
// draft, 1 Kredit = Rp1) → render ±2–4 menit → video + caption/hashtags.
// Gagal render = Kredit kembali otomatis (wallet ikut direfund server).
// Harga pilihan dibaca dari options live Muller; harga yang ditagih selalu
// price pada draft naskah.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, Select, Textarea, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { addResult, persistResultToR2 } from '@/lib/backgroundTasks'
import {
  normalizeMullerScriptOptions, normalizeMullerScript, mullerScriptHargaOptions,
  mullerScriptOptions, mullerCreateScript, mullerReviseScript, mullerApproveScript,
  mullerScriptStatus, mullerScriptDeduct, mullerWallet, mullerRefund,
  MULLER_FACELESS_HARGA,
  type MullerScriptService, type MullerScriptOptions, type MullerScriptDraft, type MullerScriptChoice,
} from '@/lib/muller'
import { Clapperboard, Loader2, Download, AlertTriangle, RefreshCw, Copy, Check, FileText, KeyRound, Trash2 } from 'lucide-react'
import {
  facelessProviderStatus, simpanKunciGeminiFaceless, hapusKunciGeminiFaceless,
  buatJobFacelessProvider, statusJobFacelessProvider,
  type FacelessProvider, type FacelessProviderJob, type FacelessProviderStatus,
} from '@/lib/facelessProvider'
import { FACELESS_PROVIDERS, durasiProvider } from '../../shared/facelessProvider'

const LABEL: Record<MullerScriptService, { judul: string; route: string; desc: string }> = {
  faceless: {
    judul: 'Video Faceless',
    route: '/generate/faceless',
    desc: 'Video narasi tanpa wajah dari satu tema: gambar & video stok, suara narasi, teks per kata, dan musik.',
  },
  motion: {
    judul: 'Motion Grafis',
    route: '/generate/motion-grafis',
    desc: 'Animasi tulisan besar, kartu banding, grafik & angka, dan ikon dari satu tema — cocok untuk edukasi dan penjelasan.',
  },
}

// Cadangan pilihan terverifikasi (18 Des 2026) bila options live gagal
// dimuat; options live selalu diutamakan begitu berhasil dibaca.
const CADANGAN: Record<MullerScriptService, { jenis: string[]; voices: string[] }> = {
  faceless: {
    jenis: ['otomatis', 'motivasi', 'fakta_unik', 'daftar', 'tips', 'cerita', 'edukasi', 'sejarah', 'renungan'],
    voices: ['arnold', 'hendra', 'dewi', 'ayu'],
  },
  motion: {
    jenis: ['otomatis', 'flat', 'isometrik', 'grafik', 'kapur', 'spidol', 'berita', 'neon', 'piksel', 'kartun', 'kartun_cewek', 'kartun_cowok', 'kartun_hijab', 'cerita', 'stickman'],
    voices: ['arnold', 'hendra', 'dewi', 'ayu'],
  },
}
const AI_CADANGAN = ['gemini', 'haiku', 'sonnet', 'opus']

const cantik = (v: string) => v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
// Status render yang belum terminal — restore draft harus lanjut polling
// untuk semuanya, bukan hanya 'processing'.
const STATUS_RENDER_BERJALAN = ['processing', 'queued', 'rendering', 'pending']
const pesanGagal = (d: MullerScriptDraft) => {
  const dasar = d.error || 'Video gagal dibuat. Saldo Muller dikembalikan otomatis.'
  return d.errorCode && !dasar.includes(d.errorCode) ? `${dasar} (kode: ${d.errorCode})` : dasar
}
const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`
const kePilihan = (list: string[]): MullerScriptChoice[] => list.map((v) => ({ value: v, label: cantik(v) }))

export default function MullerFacelessMotionPage({ service }: { service: MullerScriptService }) {
  const navigate = useNavigate()
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  // Admin bypass: langsung API server tanpa potongan saldo (seperti provider
  // lain) — member tetap dipotong sesuai saldo wallet Muller miliknya.
  const isAdmin = user?.role === 'admin'
  const info = LABEL[service]

  const [options, setOptions] = useState<MullerScriptOptions | null>(null)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
  const [duration, setDuration] = useState(60)
  const [ai, setAi] = useState('haiku')
  const [voice, setVoice] = useState('arnold')
  const [jenis, setJenis] = useState('otomatis')
  const [mediaMode, setMediaMode] = useState('mix')
  const [newsContext, setNewsContext] = useState(false)
  const [saldo, setSaldo] = useState<number | null>(null)
  const [draft, setDraft] = useState<MullerScriptDraft | null>(null)
  const [instruction, setInstruction] = useState('')
  const [fase, setFase] = useState<'idle' | 'menulis' | 'merevisi' | 'menyetujui' | 'render'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [tersalin, setTersalin] = useState(false)
  const [provider, setProvider] = useState<FacelessProvider>('muller')
  const [providerStatus, setProviderStatus] = useState<FacelessProviderStatus | null>(null)
  const [geminiKeyInput, setGeminiKeyInput] = useState('')
  const [altJob, setAltJob] = useState<FacelessProviderJob | null>(null)
  const altPollRef = useRef<number | null>(null)
  const pollRef = useRef<number | null>(null)

  const busy = fase !== 'idle'
  const jenisList = useMemo(() => {
    const dariOptions = service === 'faceless' ? options?.types : options?.styles
    return dariOptions?.length ? dariOptions : kePilihan(CADANGAN[service].jenis)
  }, [options, service])
  const aiList = options?.ais.length ? options.ais : kePilihan(AI_CADANGAN)
  const jenisTerpilih = jenisList.find((j) => j.value === jenis)
  const voiceList = useMemo(() => {
    let list = options?.voices.length ? options.voices : kePilihan(CADANGAN[service].voices)
    // Gaya cerita Motion hanya suara budi/ayu (voices_for_style options).
    const khusus = jenisTerpilih?.voices?.length
      ? jenisTerpilih.voices
      : service === 'motion' && jenis === 'cerita' ? ['budi', 'ayu'] : null
    if (khusus) {
      list = khusus.map((v) => list.find((x) => x.value === v) || { value: v, label: cantik(v) })
    }
    return list
  }, [options, service, jenis, jenisTerpilih])
  const voiceTerpilih = voiceList.find((v) => v.value === voice)

  const hargaPerkiraan = useMemo(() => {
    const dariOptions = options ? mullerScriptHargaOptions(options, duration, ai) : 0
    const dasar = dariOptions || (service === 'faceless' ? MULLER_FACELESS_HARGA[duration]?.[ai] || 0 : 0)
    if (!dasar) return 0
    let total = dasar + (jenisTerpilih?.extraPrice || 0)
    if (newsContext && options?.newsContext) {
      total += options.newsContext.extraPrice[ai] ?? options.newsContext.extraPrice['*'] ?? 0
    }
    return total
  }, [options, duration, ai, service, jenisTerpilih, newsContext])

  const muatSaldo = useCallback(async () => {
    if (!token) return
    try {
      const w = await mullerWallet(token)
      setSaldo(Number(w.balance) || 0)
    } catch { setSaldo(null) }
  }, [token])

  const muatOptions = useCallback(async () => {
    setOptionsError(null)
    try {
      setOptions(normalizeMullerScriptOptions(await mullerScriptOptions(service)))
    } catch (e: any) {
      setOptionsError(e?.message || 'Gagal memuat pilihan dari Muller')
    }
  }, [service])

  useEffect(() => { void muatOptions(); void muatSaldo() }, [muatOptions, muatSaldo])
  useEffect(() => {
    facelessProviderStatus().then(setProviderStatus).catch(() => setProviderStatus(null))
  }, [])
  useEffect(() => () => { if (altPollRef.current) window.clearInterval(altPollRef.current) }, [])
  useEffect(() => {
    if (!durasiProvider(provider).includes(duration)) setDuration(60)
  }, [provider, duration])
  useEffect(() => {
    if (voiceList.length && !voiceList.some((v) => v.value === voice)) setVoice(voiceList[0].value)
  }, [voiceList, voice])
  useEffect(() => () => { if (pollRef.current) window.clearInterval(pollRef.current) }, [])

  const pantau = useCallback((id: string) => {
    if (pollRef.current) window.clearInterval(pollRef.current)
    setFase('render')
    const mulai = Date.now()
    const cek = async () => {
      try {
        const d = normalizeMullerScript(await mullerScriptStatus(service, id))
        setDraft((prev) => ({ ...(prev || d), ...d, lines: d.lines.length ? d.lines : prev?.lines || [] }))
        if (d.status === 'completed' && d.videoUrl) {
          if (pollRef.current) window.clearInterval(pollRef.current)
          setFase('idle')
          addResult({
            id: `arkx-muller-${service}-${id}`, url: d.videoUrl, prompt: topic.slice(0, 500),
            date: new Date().toISOString(), page: service === 'faceless' ? 'faceless' : 'motion-grafis',
            kind: 'video', provider: 'muller', model: info.judul,
          }, { notify: false })
          persistResultToR2(`arkx-muller-${service}-${id}`, d.videoUrl)
          void muatSaldo()
        } else if (['failed', 'error', 'rejected'].includes(d.status)) {
          if (pollRef.current) window.clearInterval(pollRef.current)
          setFase('idle')
          setError(pesanGagal(d))
          void muatSaldo()
        } else if (Date.now() - mulai > 15 * 60_000) {
          if (pollRef.current) window.clearInterval(pollRef.current)
          setFase('idle')
          setError('Render lebih lama dari biasanya — buka lagi halaman ini nanti, status terakhir tersimpan.')
        }
      } catch {
        // Gangguan sesaat saat polling tidak menggagalkan render.
      }
    }
    void cek()
    pollRef.current = window.setInterval(() => void cek(), 10_000)
  }, [service, topic, info.judul, muatSaldo])

  // Pulihkan draft/render terakhir layanan ini (kepemilikan dicek server).
  useEffect(() => {
    const id = localStorage.getItem(`arkx-muller-script-${service}`)
    if (!id || !token) return
    void mullerScriptStatus(service, id)
      .then((data) => {
        const d = normalizeMullerScript(data)
        if (d.id) {
          setDraft(d)
          if (STATUS_RENDER_BERJALAN.includes(d.status)) pantau(d.id)
        }
      })
      .catch(() => localStorage.removeItem(`arkx-muller-script-${service}`))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, token])

  const pantauAlt = useCallback((id: string) => {
    if (altPollRef.current) window.clearInterval(altPollRef.current)
    setFase('render')
    const mulai = Date.now()
    const cek = async () => {
      try {
        const job = await statusJobFacelessProvider(id)
        setAltJob(job)
        if (job.status === 'completed' && job.videoUrl) {
          if (altPollRef.current) window.clearInterval(altPollRef.current)
          setFase('idle')
          addResult({
            id: `arkx-faceless-${job.provider}-${job.id}`, url: job.videoUrl, prompt: topic.slice(0, 500),
            date: new Date().toISOString(), page: service === 'faceless' ? 'faceless' : 'motion-grafis',
            kind: 'video', provider: job.provider, model: `${info.judul} (${job.provider === 'nexabot' ? 'ARKX Nxbot' : 'Gemini API saya'})`,
          }, { notify: false })
          persistResultToR2(`arkx-faceless-${job.provider}-${job.id}`, job.videoUrl)
        } else if (['failed', 'error', 'rejected'].includes(job.status)) {
          if (altPollRef.current) window.clearInterval(altPollRef.current)
          setFase('idle')
          setError(job.error || 'Video gagal dibuat')
        } else if (Date.now() - mulai > 20 * 60_000) {
          if (altPollRef.current) window.clearInterval(altPollRef.current)
          setFase('idle')
          setError('Render lebih lama dari biasanya — status terakhir tersimpan di Hasil Saya bila selesai.')
        }
      } catch { /* gangguan polling sesaat */ }
    }
    void cek()
    altPollRef.current = window.setInterval(() => void cek(), 8_000)
  }, [service, topic, info.judul])

  const simpanKunci = async () => {
    if (!geminiKeyInput.trim()) { setError('Tempel API key Gemini dulu.'); return }
    setError(null)
    try {
      const r = await simpanKunciGeminiFaceless(geminiKeyInput.trim())
      setGeminiKeyInput('')
      setProviderStatus((prev) => prev ? { ...prev, gemini: { tersimpan: r.tersimpan, hint: r.hint, harga: 0 } } : prev)
    } catch (e: any) { setError(e?.message || 'Gagal menyimpan API key') }
  }

  const hapusKunci = async () => {
    try {
      await hapusKunciGeminiFaceless()
      setProviderStatus((prev) => prev ? { ...prev, gemini: { tersimpan: false, hint: '', harga: 0 } } : prev)
    } catch (e: any) { setError(e?.message || 'Gagal menghapus API key') }
  }

  const buatVideoProvider = async () => {
    if (busy || provider === 'muller') return
    if (!topic.trim()) { setError('Isi topik dulu.'); return }
    if (provider === 'gemini' && !providerStatus?.gemini.tersimpan) {
      setError('Simpan API key Gemini dulu di pilihan provider.'); return
    }
    setFase('menulis')
    setError(null)
    setAltJob(null)
    setDraft(null)
    try {
      const r = await buatJobFacelessProvider({
        service, provider, topic: topic.trim(), duration, jenis, voice,
      })
      setAltJob(r.job)
      pantauAlt(r.job.id)
    } catch (e: any) {
      setFase('idle')
      setError(e?.message || 'Gagal membuat video')
    }
  }

  const buatNaskah = async () => {
    if (busy) return
    if (!topic.trim()) { setError('Isi topik dulu.'); return }
    setFase('menulis')
    setError(null)
    setDraft(null)
    try {
      const body: Record<string, unknown> = { topic: topic.trim(), duration, ai, voice }
      if (service === 'faceless') { body.type = jenis; body.media_mode = mediaMode === 'only_mine' ? 'mix' : mediaMode }
      else {
        body.style = jenis
        if (newsContext) body.news_context = true
      }
      const d = normalizeMullerScript(await mullerCreateScript(service, body))
      if (!d.id) throw new Error('Muller tidak mengembalikan ID naskah')
      setDraft(d)
      localStorage.setItem(`arkx-muller-script-${service}`, d.id)
    } catch (e: any) {
      setError(e?.message || 'Gagal menulis naskah')
    } finally {
      setFase('idle')
    }
  }

  const revisi = async () => {
    if (busy || !draft) return
    if (!instruction.trim()) { setError('Isi instruksi perubahan dulu.'); return }
    setFase('merevisi')
    setError(null)
    try {
      const d = normalizeMullerScript(await mullerReviseScript(service, draft.id, instruction.trim()))
      setDraft((prev) => ({ ...(prev || d), ...d, lines: d.lines.length ? d.lines : prev?.lines || [] }))
      setInstruction('')
    } catch (e: any) {
      setError(e?.message || 'Gagal mengubah naskah')
    } finally {
      setFase('idle')
    }
  }

  const setujui = async () => {
    if (busy || !draft || !token) return
    setFase('menyetujui')
    setError(null)
    let usageId: number | null = null
    try {
      const potong = await mullerScriptDeduct(token, service, draft.id)
      usageId = potong.usage_id
      setSaldo(potong.balance)
      const d = normalizeMullerScript(await mullerApproveScript(service, draft.id, potong.usage_id))
      setDraft((prev) => ({ ...(prev || d), ...d, status: d.status || 'processing', lines: prev?.lines || d.lines }))
      pantau(draft.id)
    } catch (e: any) {
      // Approve bisa saja sudah diterima upstream walau jawaban hilang:
      // cek status dulu sebelum refund, supaya tidak refund video yang jalan.
      let jalan = false
      try {
        const d = normalizeMullerScript(await mullerScriptStatus(service, draft.id))
        if ([...STATUS_RENDER_BERJALAN, 'completed'].includes(d.status)) {
          jalan = true
          setDraft((prev) => ({ ...(prev || d), ...d, lines: prev?.lines || d.lines }))
          pantau(draft.id)
        }
      } catch { /* status tidak terbaca */ }
      if (!jalan) {
        setFase('idle')
        setError(e?.message || 'Gagal menyetujui naskah')
        if (usageId) await mullerRefund(token, usageId)
        void muatSaldo()
      }
    }
  }

  const salinCaption = async () => {
    if (!draft) return
    const teks = [draft.caption, draft.hashtags.join(' ')].filter(Boolean).join('\n')
    try {
      await navigator.clipboard.writeText(teks)
      setTersalin(true)
      window.setTimeout(() => setTersalin(false), 2000)
    } catch { /* clipboard tidak tersedia */ }
  }

  if (!token) {
    return (
      <PageContent width="narrow">
        <PageHeader title={info.judul} desc={info.desc} />
        <Section>
          <EmptyState
            icon={<Clapperboard className="h-8 w-8" />}
            title={`Masuk untuk memakai ${info.judul}`}
            description="Naskah ditulis gratis, saldo wallet ARKX Muller baru dipotong setelah kamu menyetujui naskahnya. Masuk dulu, top up saldo, lalu kembali ke sini."
          />
        </Section>
      </PageContent>
    )
  }

  const saldoKurang = !isAdmin && draft != null && draft.price > 0 && saldo != null && saldo < draft.price
  const newsTidakBisa = ai === 'gemini' || jenis === 'stickman'
    || (options?.newsContext?.stylesNotSupported || []).includes(jenis)

  return (
    <PageContent width="narrow">
      <PageHeader title={info.judul} desc={info.desc} />

      <div className="mb-5 flex gap-2">
        {(Object.keys(LABEL) as MullerScriptService[]).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => navigate(LABEL[s].route)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${s === service ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:text-foreground'}`}
          >
            {LABEL[s].judul}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Section title={`🎬 ${info.judul}`} icon={<Clapperboard className="h-4 w-4" />}>
            <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
              <span className="text-muted-foreground">Saldo Muller (Kredit) <Link to="/topup/muller" className="ml-1 font-semibold text-primary hover:underline">Top Up</Link></span>
              <span className="font-black tabular-nums">{isAdmin ? 'Admin · tanpa potongan' : saldo == null ? '—' : saldo.toLocaleString('id-ID')}</span>
            </div>

            <Label>Provider</Label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {FACELESS_PROVIDERS.map((p) => (
                <button
                  key={p.value} type="button" disabled={busy}
                  onClick={() => setProvider(p.value)}
                  className={`rounded-xl border px-2 py-2 text-left text-xs font-semibold transition ${provider === p.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {FACELESS_PROVIDERS.find((p) => p.value === provider)?.desc}
            </p>
            {provider === 'gemini' && (
              <div className="mt-2 rounded-xl border border-border bg-surface/50 p-3">
                <Label htmlFor="faceless-gemini-key">
                  <KeyRound className="mr-1 inline h-3.5 w-3.5" /> API key Gemini saya
                  {providerStatus?.gemini.tersimpan ? ` (tersimpan ${providerStatus.gemini.hint})` : ''}
                </Label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="faceless-gemini-key" type="password" autoComplete="off"
                    value={geminiKeyInput} onChange={(e) => setGeminiKeyInput(e.target.value)}
                    placeholder={providerStatus?.gemini.tersimpan ? 'Tempel kunci baru untuk mengganti' : 'Tempel API key dari Google AI Studio'}
                    disabled={busy}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                  <Button type="button" onClick={() => void simpanKunci()} disabled={busy || !geminiKeyInput.trim()}>Simpan</Button>
                  {providerStatus?.gemini.tersimpan && (
                    <Button type="button" variant="outline" onClick={() => void hapusKunci()} disabled={busy} aria-label="Hapus API key Gemini">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Kunci disimpan terenkripsi di server, tidak ditampilkan lagi, dan hanya dipakai untuk generate kamu. Kuota/biaya mengikuti akun Gemini kamu; saldo ARKX tidak dipotong.
                </p>
              </div>
            )}
            {provider === 'nexabot' && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Nexabot mengerjakan naskah, voice over, gambar, musik, caption per kata, dan render sekaligus.
                {isAdmin ? ' Admin tanpa potongan.' : ` Potong saldo Nxbot ${rp(providerStatus?.nexabot.harga || 500)} per video; gagal total saldo kembali otomatis.`}
              </p>
            )}

            {optionsError && provider === 'muller' && (
              <div className="mb-3 flex items-center gap-2 text-xs text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" /> Pilihan live gagal dimuat ({optionsError}) — memakai pilihan cadangan.
                <button type="button" onClick={() => void muatOptions()} className="font-bold underline">Coba lagi</button>
              </div>
            )}

            <Label htmlFor="script-topic">Topik (wajib)</Label>
            <Textarea
              id="script-topic" className="mt-1.5" rows={3} value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={service === 'faceless'
                ? 'Contoh: fakta unik tentang gunung berapi di Indonesia'
                : 'Contoh: perbandingan tabungan vs investasi untuk pemula'}
              disabled={busy}
            />

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="script-jenis">{service === 'faceless' ? 'Jenis' : 'Gaya'}</Label>
                <Select
                  id="script-jenis" className="mt-1.5" value={jenis} disabled={busy}
                  onChange={(e) => setJenis(e.target.value)}
                  options={jenisList.map((j) => ({
                    value: j.value,
                    label: `${cantik(j.label)}${j.extraPrice ? ` (+${rp(j.extraPrice)})` : ''}`,
                  }))}
                />
              </div>
              <div>
                <Label htmlFor="script-durasi">Durasi</Label>
                <Select
                  id="script-durasi" className="mt-1.5" value={String(duration)} disabled={busy}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  options={(provider === 'muller' ? (options?.durations || [30, 60, 120]) : durasiProvider(provider)).map((d) => ({ value: String(d), label: `${d} detik` }))}
                />
              </div>
              <div>
                <Label htmlFor="script-ai">AI penulis</Label>
                <Select
                  id="script-ai" className="mt-1.5" value={ai} disabled={busy}
                  onChange={(e) => setAi(e.target.value)}
                  options={aiList.map((a) => ({ value: a.value, label: cantik(a.label) }))}
                />
              </div>
              <div>
                <Label htmlFor="script-voice">Suara narasi</Label>
                <Select
                  id="script-voice" className="mt-1.5" value={voice} disabled={busy}
                  onChange={(e) => setVoice(e.target.value)}
                  options={voiceList.map((v) => ({ value: v.value, label: cantik(v.label) }))}
                />
              </div>
            </div>

            {voiceTerpilih?.sample && (
              <audio src={voiceTerpilih.sample} controls className="mt-2 h-9 w-full" />
            )}
            {jenisTerpilih?.sample && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Contoh gaya ini: <a href={jenisTerpilih.sample} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">tonton video contoh</a>
              </p>
            )}

            {service === 'faceless' && (
              <div className="mt-3">
                <Label htmlFor="script-media-mode">Media visual</Label>
                <Select
                  id="script-media-mode" className="mt-1.5" value={mediaMode} disabled={busy}
                  onChange={(e) => setMediaMode(e.target.value)}
                  options={[
                    { value: 'mix', label: 'Campuran stok Muller' },
                    // 'only_mine' (Hanya media saya) sengaja tidak ditawarkan
                    // sampai upload media sendiri tersedia: tanpa media,
                    // render pasti gagal upstream. Server juga menolaknya.
                  ]}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Upload media sendiri belum tersedia di ARKX — untuk sekarang pakai “Campuran stok Muller”.
                </p>
              </div>
            )}

            {service === 'motion' && options?.newsContext && (
              <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm select-none">
                <input
                  type="checkbox" checked={newsContext && !newsTidakBisa}
                  onChange={(e) => setNewsContext(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border bg-surface-secondary"
                  disabled={busy || newsTidakBisa}
                />
                <span>
                  Konteks Terbaru (berita/peristiwa terkini)
                  <span className="block text-[11px] text-muted-foreground">
                    {newsTidakBisa
                      ? 'Tidak didukung untuk AI Gemini / gaya ini — ganti AI atau gaya dulu.'
                      : `Riset sumber tepercaya + cek fakta, menulis naskah ±1–3 menit${options.newsContext.extraPrice[ai] ?? options.newsContext.extraPrice['*'] ? `, tambahan ${rp(options.newsContext.extraPrice[ai] ?? options.newsContext.extraPrice['*'])}` : ''}.`}
                  </span>
                </span>
              </label>
            )}
            {service === 'motion' && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Upload logo/screenshot/foto sendiri belum tersedia di ARKX — video dibuat penuh dari tema.
              </p>
            )}

            {error && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
              </div>
            )}

            {provider === 'muller' ? (
              <>
                <Button className="mt-4 w-full" onClick={() => void buatNaskah()} disabled={busy} loading={fase === 'menulis'}>
                  {fase === 'menulis'
                    ? 'Menulis naskah… (bisa 1–3 menit)'
                    : `Buat Naskah — Gratis${hargaPerkiraan ? ` · video ${rp(hargaPerkiraan)}` : ''}`}
                </Button>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Naskah gratis dan saldo belum dipotong. Harga pasti tampil pada naskah;
                  saldo baru dipotong saat kamu menekan Setujui.
                </p>
              </>
            ) : (
              <>
                <Button className="mt-4 w-full" onClick={() => void buatVideoProvider()} disabled={busy} loading={busy}>
                  {busy
                    ? 'Video sedang dibuat…'
                    : provider === 'nexabot'
                      ? `Buat Video Nexabot${isAdmin ? ' (Admin — tanpa potongan)' : ` — ${rp(providerStatus?.nexabot.harga || 500)}`}`
                      : 'Buat Video — Gemini API saya (tanpa potong saldo)'}
                </Button>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {provider === 'nexabot'
                    ? 'Satu kali generate langsung jadi video (naskah + voice over + visual + musik + caption). Gagal total saldo Nxbot kembali otomatis.'
                    : 'Naskah, suara, dan gambar memakai API key Gemini kamu; render + caption per kata di server ARKX. Tanpa musik latar.'}
                </p>
              </>
            )}
          </Section>
        </div>

        <div className="xl:col-span-7">
          <Section title="Naskah & Hasil" icon={<FileText className="h-4 w-4" />}>
            {!draft && !altJob && fase !== 'menulis' && (
              <EmptyState
                icon={<FileText className="h-8 w-8" />}
                title="Belum ada naskah"
                description={`Isi topik, lalu Buat Naskah. Kamu bisa membaca dan mengubah naskahnya dulu sebelum membayar.`}
              />
            )}
            {fase === 'menulis' && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> AI sedang menulis naskah (topik berfakta didahului riset, bisa 1–3 menit)…
              </p>
            )}

            {altJob && (
              <div className="space-y-4">
                {altJob.lines.length > 0 && (
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed">
                    {altJob.lines.map((line, i) => <li key={i}>{line}</li>)}
                  </ol>
                )}
                {altJob.status !== 'completed' && !['failed', 'error'].includes(altJob.status) && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> {altJob.stage || 'Video sedang dibuat'} ({altJob.progress}%)…
                  </p>
                )}
                {altJob.status === 'completed' && altJob.videoUrl && (
                  <div className="space-y-3">
                    <video src={altJob.videoUrl} controls playsInline className="mx-auto max-h-[560px] w-full rounded-xl bg-black" />
                    <div className="flex flex-wrap items-center gap-2">
                      <a href={altJob.videoUrl} target="_blank" rel="noreferrer" download
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90">
                        <Download className="h-3.5 w-3.5" /> Unduh Video
                      </a>
                      <span className="text-[11px] text-muted-foreground">Hasil juga tersimpan di Hasil Saya.</span>
                    </div>
                    {(altJob.caption || altJob.hashtags.length > 0) && (
                      <div className="rounded-xl border border-border bg-surface/50 p-3 text-sm">
                        {altJob.caption && <p className="whitespace-pre-wrap">{altJob.caption}</p>}
                        {altJob.hashtags.length > 0 && <p className="mt-1 text-primary">{altJob.hashtags.join(' ')}</p>}
                      </div>
                    )}
                  </div>
                )}
                {['failed', 'error'].includes(altJob.status) && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{altJob.error || 'Video gagal dibuat'}</span>
                  </div>
                )}
              </div>
            )}

            {draft && (
              <div className="space-y-4">
                {draft.lines.length > 0 && (
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed">
                    {draft.lines.map((line, i) => <li key={i}>{line}</li>)}
                  </ol>
                )}

                {draft.status === 'draft' && (
                  <>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-black">{draft.price ? `Harga video: ${rp(draft.price)}` : 'Harga belum terbaca dari Muller'}</span>
                      {draft.freeRevisionsLeft != null && (
                        <span className="text-[11px] text-muted-foreground">sisa ubah gratis: {draft.freeRevisionsLeft}</span>
                      )}
                    </div>
                    {saldoKurang && (
                      <p className="text-xs text-destructive">
                        Saldo Muller tidak cukup ({saldo?.toLocaleString('id-ID')} dari {draft.price.toLocaleString('id-ID')}).
                        {' '}<Link to="/topup/muller" className="font-bold underline">Top up dulu</Link>
                      </p>
                    )}
                    <div>
                      <Label htmlFor="script-revisi">Ubah naskah (opsional, gratis terbatas)</Label>
                      <Textarea
                        id="script-revisi" className="mt-1.5" rows={2} value={instruction}
                        onChange={(e) => setInstruction(e.target.value)}
                        placeholder="Contoh: buat pembuka lebih mengejutkan, bahasa lebih santai"
                        disabled={busy}
                      />
                      <Button
                        variant="outline" className="mt-2" onClick={() => void revisi()}
                        disabled={busy || !instruction.trim()} loading={fase === 'merevisi'}
                      >
                        {fase === 'merevisi' ? 'Mengubah naskah…' : 'Ubah Naskah'}
                      </Button>
                    </div>
                    <Button
                      className="w-full" onClick={() => void setujui()}
                      disabled={busy || saldoKurang || !draft.price} loading={fase === 'menyetujui'}
                    >
                      {fase === 'menyetujui'
                        ? 'Menyetujui…'
                        : isAdmin
                          ? 'Setujui & Buat Video (Admin — API server)'
                          : `Setujui & Buat Video${draft.price ? ` — ${rp(draft.price)}` : ''}`}
                    </Button>
                  </>
                )}

                {STATUS_RENDER_BERJALAN.includes(draft.status) && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Video sedang dibuat (±2–4 menit)…
                  </p>
                )}

                {draft.status === 'completed' && draft.videoUrl && (
                  <div className="space-y-3">
                    <video src={draft.videoUrl} controls playsInline className="mx-auto max-h-[560px] w-full rounded-xl bg-black" />
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={draft.videoUrl} target="_blank" rel="noreferrer" download
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
                      >
                        <Download className="h-3.5 w-3.5" /> Unduh Video
                      </a>
                      {(draft.caption || draft.hashtags.length > 0) && (
                        <button
                          type="button" onClick={() => void salinCaption()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-surface/60"
                        >
                          {tersalin ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {tersalin ? 'Tersalin' : 'Salin Caption'}
                        </button>
                      )}
                      <span className="text-[11px] text-muted-foreground">Hasil juga tersimpan di Hasil Saya.</span>
                    </div>
                    {(draft.caption || draft.hashtags.length > 0) && (
                      <div className="rounded-xl border border-border bg-surface/50 p-3 text-sm">
                        {draft.caption && <p className="whitespace-pre-wrap">{draft.caption}</p>}
                        {draft.hashtags.length > 0 && <p className="mt-1 text-primary">{draft.hashtags.join(' ')}</p>}
                      </div>
                    )}
                  </div>
                )}

                {['failed', 'error', 'rejected'].includes(draft.status) && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{pesanGagal(draft)}</span>
                  </div>
                )}
              </div>
            )}
          </Section>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <RefreshCw className="h-3 w-3" /> Jangan tutup halaman ini selama naskah ditulis / video dirender.
          </p>
        </div>
      </div>
    </PageContent>
  )
}
