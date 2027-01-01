/**
 * Animation Generator — halaman/menu sendiri (provider ARKX Nxbot),
 * alur satu halaman mengikuti NexaBot Animation Generator: satu prompt,
 * gaya, durasi, voice-over, subtitle, musik, lalu SATU tombol
 * "Generate Animation" langsung jalan sampai hasil (tanpa langkah
 * buat-scene terpisah) dan tanpa istilah batch/scene menghadap
 * user: prompt → opsi → Generate → progres → hasil. Di belakang
 * layar pipeline batch Animasi yang
 * sama dipakai ulang: Gemini menyusun scene 15 detik, batch Omni per
 * scene, narator TTS tetap, subtitle ASS, gabung otomatis, watermark
 * bersih, potong saldo + refund bagian gagal.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BAHASA_ANIMATION,
  BAHASA_ANIMATION_DEFAULT,
  DURASI_ANIMATION,
  DURASI_ANIMATION_DEFAULT,
  GAYA_ANIMATION,
  GAYA_ANIMATION_DEFAULT,
  MAKS_PROMPT_ANIMATION,
  RASIO_ANIMATION,
  RASIO_ANIMATION_DEFAULT,
  SUBTITLE_ANIMATION,
  SUBTITLE_ANIMATION_DEFAULT,
  bahasaAnimation,
  durasiAnimationValid,
  estimasiBiayaAnimation,
  keadaanBatchAnimation,
  labelTahapAnimation,
  rasioAnimation,
  terapkanRasioAnimation,
  gayaAnimation,
  jumlahSceneAnimation,
  subtitleAnimation,
  terapkanGayaAnimation,
  validasiPromptAnimation,
  type DurasiAnimation,
} from '@/lib/animationGenerator'
import { callGeminiRelay, muatStatusAiServer, tanganiErrorApi, Type } from '@/lib/geminiRelay'
import { DEFAULT_NARASI_VOICE, MAKS_KATA_VOICEOVER, pastikanKarakterKonsisten, potongVoiceoverOmni, susunPromptVideoNarasiBebas } from '@/lib/omniScript'
import { uploadBlobToCdn } from '@/lib/cdn'
import { NEXABOT_PRICE_FALLBACK } from '@/lib/nexabotWallet'
import { useAuthStore } from '@/stores/authStore'
import { AlertCircle, Download, ImagePlus, Loader2, PlayCircle, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react'

interface SceneHasil {
  scene: number
  role: string
  status: 'idle' | 'running' | 'done' | 'error'
  url?: string
  error?: string
}

const KUNCI_BATCH = 'arkx-animation-generator.batchId'

export default function AnimationGeneratorPage() {
  const authToken = useAuthStore((state) => state.token)
  const [prompt, setPrompt] = useState('')
  const [gaya, setGaya] = useState(GAYA_ANIMATION_DEFAULT)
  const [gayaHasil, setGayaHasil] = useState(GAYA_ANIMATION_DEFAULT)
  const [durasi, setDurasi] = useState<DurasiAnimation>(DURASI_ANIMATION_DEFAULT)
  const [rasio, setRasio] = useState(RASIO_ANIMATION_DEFAULT)
  const [rasioHasil, setRasioHasil] = useState(RASIO_ANIMATION_DEFAULT)
  const [bahasa, setBahasa] = useState(BAHASA_ANIMATION_DEFAULT)
  const [voiceOn, setVoiceOn] = useState(true)
  const [subtitle, setSubtitle] = useState(SUBTITLE_ANIMATION_DEFAULT)
  const [musikOn, setMusikOn] = useState(true)
  const [musik, setMusik] = useState<File | null>(null)
  const [gambar, setGambar] = useState<File | null>(null)
  const [gambarPreview, setGambarPreview] = useState('')
  const [enhancing, setEnhancing] = useState(false)
  const [promptHasil, setPromptHasil] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [berjalan, setBerjalan] = useState(false)
  const [menggabung, setMenggabung] = useState(false)
  const [scenes, setScenes] = useState<SceneHasil[]>([])
  const [hasil, setHasil] = useState<{ url: string; durasi: number } | null>(null)
  const [progres, setProgres] = useState(0)
  const [aiSiap, setAiSiap] = useState<boolean | null>(null)
  const batchIdRef = useRef<number | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const mergeDimintaRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    void muatStatusAiServer(authToken).then((s) => setAiSiap(s.configured))
  }, [authToken])
  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])

  const petakan = (batch: any): SceneHasil[] =>
    (batch.scenes || []).map((x: any, i: number) => ({
      scene: batch.input?.scenes?.[i]?.scene ?? i + 1,
      role: batch.input?.scenes?.[i]?.role ?? '',
      status: x.status === 'done' ? 'done' : x.status === 'error' || x.status === 'stopped' ? 'error' : x.status === 'generating' ? 'running' : 'idle',
      url: x.final_url || undefined,
      error: x.error || undefined,
    }))

  /** Antrekan gabungan di server (idempoten); polling yang menuntaskan. */
  const antreGabung = useCallback(async (batchId: number): Promise<boolean> => {
    try {
      const res = await fetch(`/api/animasi/batches/${batchId}/merge`, {
        method: 'POST', headers: { Authorization: `Bearer ${authToken}` },
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      setMenggabung(true)
      setStatus(labelTahapAnimation('finishing'))
      return true
    } catch (e: any) {
      mergeDimintaRef.current.delete(batchId)
      setMenggabung(false)
      setBerjalan(false)
      setError(`Animasimu selesai dibuat, tetapi hasil akhir gagal disiapkan: ${e?.message || e}. Tekan Selesaikan Hasil untuk mencoba lagi.`)
      return false
    }
  }, [authToken])

  const pantau = useCallback((batchId: number) => {
    if (pollRef.current) clearInterval(pollRef.current)
    const tick = async () => {
      try {
        const res = await fetch(`/api/animasi/batches/${batchId}`, { headers: { Authorization: `Bearer ${authToken}` } })
        const data = await res.json().catch(() => null)
        const batch = data?.batch
        if (res.status === 404) {
          // Batch tersimpan sudah tidak ada: lepas kunci, form bersih.
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setBerjalan(false)
          setScenes([])
          setHasil(null)
          batchIdRef.current = null
          try { localStorage.removeItem(KUNCI_BATCH) } catch {}
          return
        }
        if (!res.ok || !batch) throw new Error(data?.error || `HTTP ${res.status}`)
        setScenes(petakan(batch))
        const { keadaan, selesai, total } = keadaanBatchAnimation(batch)
        if (total) setProgres(Math.round((selesai / total) * 100))
        if (batch.input?.aspectRatio) setRasioHasil(rasioAnimation(batch.input.aspectRatio).id)
        if (keadaan === 'menggabung') {
          setBerjalan(true)
          setMenggabung(true)
          setStatus(labelTahapAnimation('finishing'))
          return
        }
        if (keadaan === 'berjalan') {
          setBerjalan(true)
          setMenggabung(false)
          setStatus(batch.status === 'stopping' ? 'Menghentikan…' : labelTahapAnimation('generating', selesai, total))
          return
        }
        if (keadaan === 'antre-gabung') {
          // Semua scene berhasil tetapi gabungan belum ada: antrekan
          // sekali lalu terus pantau — bukan vonis gagal.
          setBerjalan(true)
          if (!mergeDimintaRef.current.has(batchId)) {
            mergeDimintaRef.current.add(batchId)
            setStatus(labelTahapAnimation('finishing'))
            if (!(await antreGabung(batchId))) {
              if (pollRef.current) clearInterval(pollRef.current)
              pollRef.current = null
            }
          } else if (batch.merge_status === 'done') {
            // Merge mengaku selesai tetapi merged_url tidak tampil:
            // berhenti memutar, beri jalan manual yang jujur.
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setBerjalan(false)
            setMenggabung(false)
            setError('Animasimu selesai dibuat, tetapi hasil akhir belum tampil. Tekan Selesaikan Hasil untuk mencoba lagi.')
            setStatus('')
          } else {
            setStatus(labelTahapAnimation('finishing'))
          }
          return
        }
        if (pollRef.current) clearInterval(pollRef.current)
        pollRef.current = null
        setBerjalan(false)
        setMenggabung(false)
        if (keadaan === 'sukses') {
          setHasil({ url: batch.merged_url, durasi: total * 15 })
          setProgres(100)
          setError('')
          setStatus(`Animasi siap — ${total * 15} detik.`)
          // Kunci batch SENGAJA dipertahankan: hasil harus tetap tampil
          // sesudah reload; hanya DELETE ALL/generate baru yang melepas.
        } else if (keadaan === 'dihentikan') {
          setStatus('Dihentikan. Bagian yang belum jalan tidak ditagih.')
        } else {
          setError(batch.merge_error || batch.error || 'Generate belum berhasil. Tekan Coba Lagi — tanpa potong ulang.')
          setStatus('')
        }
      } catch (e: any) {
        setStatus(`Memantau server… (${e?.message || 'jaringan'})`)
      }
    }
    void tick()
    pollRef.current = setInterval(tick, 3000)
  }, [authToken, antreGabung])

  // Sambung batch terakhir setelah reload — termasuk batch yang sudah
  // selesai: hasil gabungan dan scene harus tetap tampil, bukan form
  // kosong. Meta lokal memulihkan prompt/gaya/durasi; kunci lama berupa
  // id polos tetap diterima.
  useEffect(() => {
    if (!authToken) return
    let tersimpan = ''
    try { tersimpan = localStorage.getItem(KUNCI_BATCH) || '' } catch {}
    if (!tersimpan) return
    let id = Number(tersimpan)
    try {
      const meta = JSON.parse(tersimpan)
      if (meta && typeof meta === 'object') {
        id = Number(meta.batchId)
        if (typeof meta.prompt === 'string') { setPrompt(meta.prompt); setPromptHasil(meta.prompt) }
        if (meta.gaya) { setGaya(gayaAnimation(meta.gaya).id); setGayaHasil(gayaAnimation(meta.gaya).id) }
        if (meta.durasi) setDurasi(durasiAnimationValid(meta.durasi))
        if (meta.rasio) { setRasio(rasioAnimation(meta.rasio).id); setRasioHasil(rasioAnimation(meta.rasio).id) }
      }
    } catch { /* kunci lama: id polos */ }
    if (!id) return
    batchIdRef.current = id
    setBerjalan(true)
    pantau(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken])

  const pilihMusik = (file: File | null) => {
    if (file && !file.type.startsWith('audio/')) { setError('Musik latar harus berupa file audio (mp3/wav/m4a).'); return }
    if (file && file.size > 20 * 1024 * 1024) { setError('Musik latar maksimal 20MB.'); return }
    setMusik(file)
  }

  const pilihGambar = (file: File | null) => {
    if (gambarPreview) URL.revokeObjectURL(gambarPreview)
    if (!file) { setGambar(null); setGambarPreview(''); return }
    if (!file.type.startsWith('image/')) { setError('Add image harus berupa file gambar.'); return }
    if (file.size > 10 * 1024 * 1024) { setError('Add image maksimal 10MB.'); return }
    setGambar(file)
    setGambarPreview(URL.createObjectURL(file))
  }

  /** Enhance prompt ala NexaBot: Gemini memperkaya prompt, gratis tanpa
   *  potong saldo; gagal = prompt user tetap utuh. */
  const enhancePrompt = async () => {
    const dasar = prompt.trim()
    if (!dasar || enhancing || berjalan) return
    if (!authToken) { setError('Login dulu untuk memakai Enhance prompt.'); return }
    if (aiSiap === false) { setError('Kunci Gemini server belum diisi admin. Promptmu tetap bisa dipakai apa adanya.'); return }
    setEnhancing(true)
    setError('')
    try {
      const model = (() => { try { return localStorage.getItem('arkxHealthModel') || 'gemini-3.1-flash-lite' } catch { return 'gemini-3.1-flash-lite' } })()
      const schema = { type: Type.OBJECT, properties: { prompt: { type: Type.STRING } }, required: ['prompt'] }
      const parsed = await callGeminiRelay(
        `Perkaya prompt animasi berikut menjadi prompt yang lebih hidup dan jelas: sebutkan scene, karakter, aksi, dan gerakan kamera. Pertahankan maksud, karakter, dan bahasa aslinya. Maksimal 600 karakter, satu paragraf, tanpa penjelasan tambahan.\n\nPrompt asli:\n${dasar}`,
        'Anda penulis prompt animasi pendek. Output JSON sesuai skema, hanya prompt hasil perkaya.',
        schema,
        { model, authToken },
      )
      const hasil = String(parsed?.prompt || '').trim().slice(0, MAKS_PROMPT_ANIMATION)
      if (!hasil) throw new Error('kosong')
      setPrompt(hasil)
    } catch {
      setError('Enhance prompt belum berhasil — promptmu tetap dipakai apa adanya.')
    } finally {
      setEnhancing(false)
    }
  }

  /** Satu tombol Generate: susun scene → batch → gabung, tanpa klik kedua. */
  const generate = async () => {
    const validasi = validasiPromptAnimation(prompt)
    if (!validasi.ok) { setError('error' in validasi ? validasi.error : 'Prompt tidak valid.'); return }
    if (berjalan) return
    if (!authToken) { setError('Login dulu untuk membuat animasi.'); return }
    if (aiSiap === false) { setError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur belum bisa dipakai.'); return }
    setBerjalan(true)
    setError('')
    setHasil(null)
    setScenes([])
    const jumlahScene = jumlahSceneAnimation(durasi)
    const gayaPilih = gayaAnimation(gaya)
    const bahasaPilih = bahasaAnimation(bahasa)
    setGayaHasil(gaya)
    setRasioHasil(rasio)
    setPromptHasil(validasi.prompt)
    setProgres(0)
    try {
      setStatus(labelTahapAnimation('storyboard'))
      const model = (() => { try { return localStorage.getItem('arkxHealthModel') || 'gemini-3.1-flash-lite' } catch { return 'gemini-3.1-flash-lite' } })()
      const schema = {
        type: Type.OBJECT,
        properties: {
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING },
              },
              required: ['scene', 'role', 'voiceover', 'visual', 'video_prompt'],
            },
          },
        },
        required: ['scenes'],
      }
      const parsed = await callGeminiRelay(
        `Buat animasi berdurasi total ${durasi} detik dari prompt berikut, dipecah menjadi TEPAT ${jumlahScene} scene berurutan, masing-masing 15 detik.\nPrompt animasi (scene, karakter, dan aksi):\n${validasi.prompt}\nGaya animasi: ${gayaPilih.label} — ${gayaPilih.desc}\nRasio frame: ${rasio} (${rasioAnimation(rasio).desc}) — komposisi visual dan video_prompt harus cocok untuk frame ${rasio}.\n\nATURAN MUTLAK:\n1. Tepat ${jumlahScene} scene, bernomor 1 sampai ${jumlahScene}, membentuk satu cerita animasi yang berkesinambungan dengan karakter yang sama di semua scene.\n2. voiceover: ${voiceOn ? `narasi dalam ${bahasaPilih.namaNarasi}, 20-${MAKS_KATA_VOICEOVER} kata, maksimal 2 kalimat pendek — harus muat dibacakan dalam 15 detik dengan jeda natural` : 'kosongkan (string kosong), video tanpa narasi'}.\n3. visual: deskripsi visual scene dalam Bahasa Indonesia.\n4. video_prompt: prompt animasi BAHASA INGGRIS, satu paragraf, menyebut aksi karakter, kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog — suara ditangani sistem secara terpisah.`,
        `Anda penulis skrip animasi pendek. Output JSON sesuai skema. Narasi ${voiceOn ? `HANYA dalam ${bahasaPilih.namaNarasi}, maksimal ${MAKS_KATA_VOICEOVER} kata per scene agar pas 15 detik` : 'dikosongkan'}. Prompt video Bahasa Inggris. JANGAN menulis instruksi voiceover atau dialog di video_prompt.`,
        schema,
        { model, authToken },
      )
      const mentah = Array.isArray(parsed?.scenes) ? parsed.scenes : []
      if (!mentah.length) throw new Error('AI belum bisa menyusun animasi dari prompt itu. Coba prompt yang lebih jelas.')
      const scenesKirim = mentah.slice(0, jumlahScene).map((scene: any, index: number) => ({
        scene: Number(scene?.scene) || index + 1,
        role: String(scene?.role || (index === 0 ? 'Pembuka' : index === jumlahScene - 1 ? 'Penutup' : 'Scene')),
        voiceover: voiceOn ? potongVoiceoverOmni(String(scene?.voiceover || '')) : '',
        video_prompt: gambar ? pastikanKarakterKonsisten(susunPromptVideoNarasiBebas(terapkanRasioAnimation(terapkanGayaAnimation(String(scene?.video_prompt || ''), gaya), rasio))) : susunPromptVideoNarasiBebas(terapkanRasioAnimation(terapkanGayaAnimation(String(scene?.video_prompt || ''), gaya), rasio)),
      }))
      setScenes(scenesKirim.map((s) => ({ scene: s.scene, role: s.role, status: 'idle' as const })))

      let karakterUrl = ''
      if (gambar) {
        setStatus('Mengunggah gambar referensi…')
        const up = await uploadBlobToCdn(gambar, gambar.name)
        if (!up.ok || !up.url) throw new Error(up.error || 'Gambar referensi gagal diunggah.')
        karakterUrl = up.url
      }
      let musicUrl = ''
      if (musikOn && musik) {
        setStatus('Mengunggah musik latar…')
        const up = await uploadBlobToCdn(musik, musik.name)
        if (!up.ok || !up.url) throw new Error(up.error || 'Musik latar gagal diunggah.')
        musicUrl = up.url
      }
      setStatus(labelTahapAnimation('generating', 0, jumlahScene))
      const sub = subtitleAnimation(subtitle)
      const res = await fetch('/api/animasi/batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: scenesKirim,
          aspectRatio: rasio,
          model: 'omni_flash',
          useFixedVoice: voiceOn,
          voice: voiceOn ? DEFAULT_NARASI_VOICE : '',
          delivery: 'natural',
          subtitle: voiceOn && sub.subStyle !== 'none',
          subStyle: sub.subStyle,
          subPosition: 'bottom',
          subColor: '#FFD400',
          musicUrl,
          musicVolume: 0.15,
          karakterUrl,
          duration: 15,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.batch) throw new Error(data?.error || `Gagal membuat animasi (HTTP ${res.status})`)
      batchIdRef.current = data.batch.id
      try { localStorage.setItem(KUNCI_BATCH, JSON.stringify({ batchId: data.batch.id, prompt: validasi.prompt, gaya, durasi, rasio })) } catch {}
      pantau(data.batch.id)
    } catch (e: any) {
      tanganiErrorApi(e, 'Gagal membuat animasi dari promptmu.', setError)
      setBerjalan(false)
      setStatus('')
    }
  }

  const batalkan = async () => {
    const id = batchIdRef.current
    if (!id || !authToken) return
    setStatus('Menghentikan…')
    try { await fetch(`/api/animasi/batches/${id}/stop`, { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }) } catch { /* polling menangkap status */ }
  }

  const ulangSceneGagal = async () => {
    const id = batchIdRef.current
    if (!id || !authToken || berjalan) return
    const gagal = scenes.map((s, i) => (s.status === 'error' ? i : -1)).filter((i) => i >= 0)
    if (!gagal.length) return
    setBerjalan(true)
    setError('')
    try {
      for (const idx of gagal) {
        const res = await fetch(`/api/animasi/batches/${id}/retry-scene`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idx }),
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) throw new Error(data?.error || `Gagal mencoba lagi (HTTP ${res.status})`)
      }
      pantau(id)
    } catch (e: any) {
      setError(e?.message || 'Gagal mencoba lagi')
      setBerjalan(false)
    }
  }

  const gabungManual = async () => {
    const id = batchIdRef.current
    if (!id || !authToken || berjalan) return
    mergeDimintaRef.current.delete(id)
    setError('')
    setBerjalan(true)
    mergeDimintaRef.current.add(id)
    if (await antreGabung(id)) pantau(id)
  }

  // Generate Lagi = form baru: prompt + gambar referensi dikosongkan
  // (gaya/rasio/durasi tetap), hasil sebelumnya tetap di server/Hasil Saya.
  const generateLagiFormBaru = () => {
    if (berjalan) return
    pilihGambar(null)
    setPrompt(''); setPromptHasil(''); setMusik(null); setError('')
    hapusHasil()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const hapusHasil = () => {
    setHasil(null)
    setScenes([])
    setStatus('')
    setProgres(0)
    batchIdRef.current = null
    try { localStorage.removeItem(KUNCI_BATCH) } catch {}
  }

  const estimasi = estimasiBiayaAnimation(durasi, NEXABOT_PRICE_FALLBACK)
  const adaGagal = scenes.some((s) => s.status === 'error')
  const semuaSelesai = scenes.length >= 2 && scenes.every((s) => s.status === 'done')

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8 space-y-6">
        <div className="bg-card border border-border rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold mb-4"><Sparkles className="w-4 h-4" /> ANIMATION GENERATOR</div>
              <h1 className="text-2xl font-bold text-foreground mb-2">Satu prompt jadi animasi.</h1>
              <p className="text-sm font-medium text-muted-foreground leading-relaxed">Ceritakan scene, karakter, dan aksinya. Pilih gaya, durasi, bahasa voice-over, dan subtitle — lalu tekan Generate, animasi dibuat dan digabung otomatis.</p>
            </div>
            <div className="shrink-0 rounded-xl bg-primary/10 border border-primary/20 px-5 py-3 text-center">
              <div className="text-3xl font-extrabold text-primary">{durasi}<span className="text-sm ml-1">detik</span></div>
              <div className="text-xs font-semibold text-primary/80 mt-1">total · {rasio}</div>
            </div>
          </div>

          {error && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-500">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><span>{error}</span>
            </div>
          )}

          <label htmlFor="anim-prompt" className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Animation Prompt</label>
          <textarea id="anim-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={berjalan} maxLength={MAKS_PROMPT_ANIMATION} placeholder="Describe your animation — scene, characters, action, camera…" className="w-full bg-background border border-border rounded-xl px-4 py-3.5 text-foreground font-medium placeholder:text-muted-foreground/70 focus:outline-none focus:ring-4 focus:ring-primary/20 focus:border-primary resize-y min-h-[110px]" />
          <div className="flex items-center justify-between gap-3 mt-2">
            <button type="button" onClick={() => void enhancePrompt()} disabled={berjalan || enhancing || !prompt.trim()} className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-extrabold text-primary hover:bg-primary/20 disabled:opacity-50">
              {enhancing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} Enhance prompt
            </button>
            <span className="text-[11px] font-bold text-muted-foreground/70">{prompt.length}/{MAKS_PROMPT_ANIMATION}</span>
            {gambar ? (
              <span className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5">
                {gambarPreview && <img src={gambarPreview} alt="Gambar referensi karakter" className="h-8 w-8 shrink-0 rounded-md object-cover" />}
                <span className="max-w-[120px] truncate text-xs font-bold text-foreground">{gambar.name}</span>
                <button type="button" onClick={() => pilihGambar(null)} disabled={berjalan} aria-label="Hapus gambar referensi" className="shrink-0 rounded-md border border-border bg-card p-1 text-muted-foreground hover:bg-accent disabled:opacity-50"><X className="h-3.5 w-3.5" /></button>
              </span>
            ) : (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-extrabold text-muted-foreground hover:border-primary/50">
                <ImagePlus className="h-4 w-4" /> Add image
                <input type="file" accept="image/*" className="hidden" disabled={berjalan} onChange={(e) => pilihGambar(e.target.files?.[0] || null)} />
              </label>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground/70 mt-1.5 leading-relaxed">Enhance prompt gratis, tanpa potong saldo. Add image opsional: gambar referensi karakter yang sama dipakai di seluruh animasi.</p>

          <span className="block text-xs font-bold text-muted-foreground mt-5 mb-2 uppercase tracking-wider">Style · voxel 3D by default</span>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya Animation Generator">
            {GAYA_ANIMATION.map((g) => (
              <button key={g.id} type="button" role="radio" aria-checked={gaya === g.id} onClick={() => setGaya(g.id)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${gaya === g.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                <span className="block text-sm font-extrabold leading-none">{g.label}</span>
                <span className={`mt-1 block text-[11px] font-bold ${gaya === g.id ? 'text-primary/80' : 'text-muted-foreground/70'}`}>{g.desc}</span>
              </button>
            ))}
          </div>

          <span className="block text-xs font-bold text-muted-foreground mt-5 mb-2 uppercase tracking-wider">Duration</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Durasi Animation Generator">
            {DURASI_ANIMATION.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={durasi === d} onClick={() => setDurasi(d)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${durasi === d ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                <span className="block text-lg font-extrabold leading-none">{d}s</span>
                <span className={`mt-1 block text-[11px] font-bold ${durasi === d ? 'text-primary/80' : 'text-muted-foreground/70'}`}>estimasi Rp{estimasiBiayaAnimation(d, NEXABOT_PRICE_FALLBACK).total.toLocaleString('id-ID')}</span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground/70 mt-1.5 leading-relaxed">Bagian yang gagal direfund otomatis. Paket Unlimited/admin gratis.</p>

          <span className="block text-xs font-bold text-muted-foreground mt-5 mb-2 uppercase tracking-wider">Aspect Ratio</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Rasio Animation Generator">
            {RASIO_ANIMATION.map((r) => (
              <button key={r.id} type="button" role="radio" aria-checked={rasio === r.id} onClick={() => setRasio(r.id)} disabled={berjalan} className={`flex items-center justify-center gap-3 rounded-xl border px-3 py-3 transition-all disabled:opacity-60 ${rasio === r.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                <span aria-hidden className={`block rounded-[4px] border-2 ${rasio === r.id ? 'border-primary bg-primary/20' : 'border-muted-foreground bg-card'} ${r.id === '16:9' ? 'h-5 w-9' : 'h-9 w-5'}`} />
                <span className="text-left">
                  <span className="block text-base font-extrabold leading-none">{r.label}</span>
                  <span className={`mt-1 block text-[11px] font-bold ${rasio === r.id ? 'text-primary/80' : 'text-muted-foreground/70'}`}>{r.desc}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
            <div>
              <label className="flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-foreground">Voice-over</span>
                  <span className="block text-[11px] text-muted-foreground leading-relaxed mt-0.5">Natural TTS voice-over — the voice matches the chosen language.</span>
                </span>
              </label>
              <label htmlFor="anim-bahasa" className="block text-xs font-bold text-muted-foreground mt-4 mb-2 uppercase tracking-wider">Language</label>
              <select id="anim-bahasa" value={bahasa} onChange={(e) => setBahasa(e.target.value)} disabled={!voiceOn || berjalan} className="w-full bg-background border border-border rounded-xl px-4 py-3.5 text-foreground font-bold focus:outline-none focus:ring-4 focus:ring-primary/20 focus:border-primary cursor-pointer disabled:opacity-50">
                {BAHASA_ANIMATION.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
            </div>
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Subtitles · synced to the voice</span>
              <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya subtitle Animation Generator">
                {SUBTITLE_ANIMATION.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={subtitle === s.id} onClick={() => setSubtitle(s.id)} disabled={!voiceOn || berjalan} className={`rounded-xl border px-2 py-3 text-center transition-all disabled:opacity-50 ${subtitle === s.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                    <span className="block text-xs font-extrabold leading-none">{s.label}</span>
                  </button>
                ))}
              </div>
              <label className="mt-4 flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={musikOn} onChange={(e) => setMusikOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-foreground">Background music</span>
                  <span className="block text-[11px] text-muted-foreground leading-relaxed mt-0.5">Dicampur pelan di bawah narator. Upload file musikmu; tanpa file, video memakai audio ambient bawaan model.</span>
                </span>
              </label>
              {musikOn && (musik ? (
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">{musik.name}</p>
                  <button type="button" onClick={() => pilihMusik(null)} disabled={berjalan} className="shrink-0 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-accent disabled:opacity-50">Hapus</button>
                </div>
              ) : (
                <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border bg-background px-4 py-3 hover:border-primary/50">
                  <Upload className="h-5 w-5 shrink-0 text-muted-foreground/70" />
                  <span className="text-sm font-bold text-foreground">Upload musik latar (opsional)</span>
                  <input type="file" accept="audio/*" className="hidden" disabled={berjalan} onChange={(e) => pilihMusik(e.target.files?.[0] || null)} />
                </label>
              ))}
            </div>
          </div>

          <button type="button" onClick={() => void generate()} disabled={berjalan || !prompt.trim()} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-4 text-base font-extrabold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            {berjalan ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
            {berjalan ? 'Generating…' : `Generate Animation · ${durasi}s · estimasi Rp${estimasi.total.toLocaleString('id-ID')}`}
          </button>
          {status && <p className="mt-3 text-center text-sm font-semibold text-muted-foreground">{status}</p>}
          {berjalan && (
            <button type="button" onClick={() => void batalkan()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-3 text-sm font-extrabold text-red-500 hover:bg-red-100">
              <X className="h-4 w-4" /> CANCEL
            </button>
          )}
        </div>

        {(berjalan || hasil || adaGagal || semuaSelesai) && (
          <div className="bg-card border border-border rounded-2xl p-6 sm:p-8 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-extrabold text-foreground">Hasil · {gayaAnimation(gayaHasil).label} · {rasioHasil}</h2>
              <button type="button" onClick={hapusHasil} disabled={berjalan} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-accent disabled:opacity-50">
                <Trash2 className="h-4 w-4" /> DELETE ALL
              </button>
            </div>
            {berjalan && !hasil && (
              <div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progres} aria-valuemin={0} aria-valuemax={100} aria-label="Progres generate animasi">
                  <div className="h-full rounded-full bg-primary/100 transition-all duration-700" style={{ width: `${Math.max(progres, 4)}%` }} />
                </div>
                <p className="mt-2 text-center text-sm font-bold text-muted-foreground">{menggabung ? 'Adding voice, subtitles & finishing render…' : `Generating voice, music & animation… ${progres}%`}</p>
              </div>
            )}
            {hasil && (
              <div>
                {promptHasil && <p className="mb-3 line-clamp-2 text-sm font-semibold text-muted-foreground">{promptHasil}</p>}
                <video src={hasil.url} controls playsInline className={`mx-auto w-full rounded-xl bg-black ${rasioHasil === '9:16' ? 'aspect-[9/16] max-w-sm' : 'aspect-video'}`} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-500"><PlayCircle className="h-5 w-5" /> Animasi siap — {hasil.durasi} detik · {rasioHasil}</span>
                  <a href={hasil.url} download={`animation-generator-${hasil.durasi}detik.mp4`} className="ml-auto inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"><Download className="h-4 w-4" /> DOWNLOAD</a>
                  <button type="button" onClick={generateLagiFormBaru} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700"><Sparkles className="h-4 w-4" /> Generate Lagi</button>
                  <button type="button" onClick={hapusHasil} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold text-muted-foreground hover:bg-accent"><Trash2 className="h-4 w-4" /> Delete</button>
                </div>
              </div>
            )}
            {semuaSelesai && !hasil && !berjalan && (
              <button type="button" onClick={() => void gabungManual()} className="mt-4 w-full rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-emerald-700">Selesaikan Hasil</button>
            )}
            {adaGagal && !berjalan && (
              <button type="button" onClick={() => void ulangSceneGagal()} className="mt-4 w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-indigo-700">Coba Lagi (tanpa potong ulang)</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
