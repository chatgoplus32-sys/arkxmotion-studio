/**
 * Animation Generator — halaman/menu sendiri (provider ARKX Nxbot),
 * alur satu halaman mengikuti NexaBot Animation Generator: satu prompt,
 * gaya, durasi, voice-over, subtitle, musik, lalu SATU tombol
 * "Generate Animation" langsung jalan sampai hasil (tanpa langkah
 * buat-scene terpisah). Di belakang layar pipeline batch Animasi yang
 * sama dipakai ulang: Gemini menyusun scene 15 detik, batch Omni per
 * scene, narator TTS tetap, subtitle ASS, gabung otomatis, watermark
 * bersih, potong saldo per scene + refund scene gagal.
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
  SUBTITLE_ANIMATION,
  SUBTITLE_ANIMATION_DEFAULT,
  bahasaAnimation,
  estimasiBiayaAnimation,
  gayaAnimation,
  jumlahSceneAnimation,
  subtitleAnimation,
  terapkanGayaAnimation,
  validasiPromptAnimation,
  type DurasiAnimation,
} from '@/lib/animationGenerator'
import { callGeminiRelay, muatStatusAiServer, tanganiErrorApi, Type } from '@/lib/geminiRelay'
import { DEFAULT_NARASI_VOICE, MAKS_KATA_VOICEOVER, potongVoiceoverOmni, susunPromptVideoNarasiBebas } from '@/lib/omniScript'
import { uploadBlobToCdn } from '@/lib/cdn'
import { NEXABOT_PRICE_FALLBACK } from '@/lib/nexabotWallet'
import { useAuthStore } from '@/stores/authStore'
import { AlertCircle, Check, Download, Loader2, PlayCircle, Sparkles, Trash2, Upload, Video, X } from 'lucide-react'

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
  const [bahasa, setBahasa] = useState(BAHASA_ANIMATION_DEFAULT)
  const [voiceOn, setVoiceOn] = useState(true)
  const [subtitle, setSubtitle] = useState(SUBTITLE_ANIMATION_DEFAULT)
  const [musikOn, setMusikOn] = useState(true)
  const [musik, setMusik] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [berjalan, setBerjalan] = useState(false)
  const [menggabung, setMenggabung] = useState(false)
  const [scenes, setScenes] = useState<SceneHasil[]>([])
  const [hasil, setHasil] = useState<{ url: string; scenes: number; durasi: number } | null>(null)
  const [aiSiap, setAiSiap] = useState<boolean | null>(null)
  const batchIdRef = useRef<number | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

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

  const pantau = useCallback((batchId: number) => {
    if (pollRef.current) clearInterval(pollRef.current)
    const tick = async () => {
      try {
        const res = await fetch(`/api/animasi/batches/${batchId}`, { headers: { Authorization: `Bearer ${authToken}` } })
        const data = await res.json().catch(() => null)
        const batch = data?.batch
        if (!res.ok || !batch) throw new Error(data?.error || `HTTP ${res.status}`)
        setScenes(petakan(batch))
        const selesai = (batch.scenes || []).filter((x: any) => x.status === 'done').length
        const aktif = (batch.scenes || []).filter((x: any) => x.status === 'generating').length
        if (batch.merge_status === 'queued' || batch.merge_status === 'running') {
          setMenggabung(true)
          setStatus('Menggabungkan scene di server… halaman boleh ditinggal.')
          return
        }
        setMenggabung(false)
        if (batch.status === 'queued' || batch.status === 'running' || batch.status === 'stopping') {
          setStatus(batch.status === 'stopping' ? 'Menghentikan…' : `Membuat animasi: ${selesai}/${batch.scenes.length} scene selesai${aktif ? ` · ${aktif} sedang dibuat` : ''}. Halaman boleh ditinggal.`)
          return
        }
        if (pollRef.current) clearInterval(pollRef.current)
        pollRef.current = null
        setBerjalan(false)
        if (batch.merged_url) {
          setHasil({ url: batch.merged_url, scenes: selesai, durasi: batch.scenes.length * 15 })
          setStatus(`Animasi siap — ${batch.scenes.length * 15} detik.`)
          try { localStorage.removeItem(KUNCI_BATCH) } catch {}
        } else if (batch.status === 'stopped') {
          setStatus('Dihentikan. Scene yang belum jalan tidak ditagih.')
          try { localStorage.removeItem(KUNCI_BATCH) } catch {}
        } else {
          setError(batch.error || 'Generate selesai dengan kegagalan. Scene gagal bisa diulang tanpa potong ulang.')
          setStatus(`${selesai}/${batch.scenes.length} scene berhasil.`)
        }
      } catch (e: any) {
        setStatus(`Memantau server… (${e?.message || 'jaringan'})`)
      }
    }
    void tick()
    pollRef.current = setInterval(tick, 3000)
  }, [authToken])

  // Sambung batch terakhir setelah reload.
  useEffect(() => {
    if (!authToken) return
    let tersimpan = ''
    try { tersimpan = localStorage.getItem(KUNCI_BATCH) || '' } catch {}
    const id = Number(tersimpan)
    if (!id) return
    ;(async () => {
      try {
        const res = await fetch(`/api/animasi/batches/${id}`, { headers: { Authorization: `Bearer ${authToken}` } })
        const data = await res.json().catch(() => null)
        const batch = data?.batch
        if (!res.ok || !batch) return
        batchIdRef.current = id
        setScenes(petakan(batch))
        if (batch.status === 'queued' || batch.status === 'running' || batch.status === 'stopping') {
          setBerjalan(true)
          pantau(id)
        } else if (batch.status === 'done' && batch.merged_url) {
          setHasil({ url: batch.merged_url, scenes: batch.scenes.length, durasi: batch.scenes.length * 15 })
        }
      } catch { /* resume gagal tidak menghalangi halaman */ }
    })()
  }, [authToken, pantau])

  const pilihMusik = (file: File | null) => {
    if (file && !file.type.startsWith('audio/')) { setError('Musik latar harus berupa file audio (mp3/wav/m4a).'); return }
    if (file && file.size > 20 * 1024 * 1024) { setError('Musik latar maksimal 20MB.'); return }
    setMusik(file)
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
    try {
      setStatus('Menyusun scene dari promptmu…')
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
        `Buat animasi berdurasi total ${durasi} detik dari prompt berikut, dipecah menjadi TEPAT ${jumlahScene} scene berurutan, masing-masing 15 detik.\nPrompt animasi (scene, karakter, dan aksi):\n${validasi.prompt}\nGaya animasi: ${gayaPilih.label} — ${gayaPilih.desc}\n\nATURAN MUTLAK:\n1. Tepat ${jumlahScene} scene, bernomor 1 sampai ${jumlahScene}, membentuk satu cerita animasi yang berkesinambungan dengan karakter yang sama di semua scene.\n2. voiceover: ${voiceOn ? `narasi dalam ${bahasaPilih.namaNarasi}, 20-${MAKS_KATA_VOICEOVER} kata, maksimal 2 kalimat pendek — harus muat dibacakan dalam 15 detik dengan jeda natural` : 'kosongkan (string kosong), video tanpa narasi'}.\n3. visual: deskripsi visual scene dalam Bahasa Indonesia.\n4. video_prompt: prompt animasi BAHASA INGGRIS, satu paragraf, menyebut aksi karakter, kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog — suara ditangani sistem secara terpisah.`,
        `Anda penulis skrip animasi pendek. Output JSON sesuai skema. Narasi ${voiceOn ? `HANYA dalam ${bahasaPilih.namaNarasi}, maksimal ${MAKS_KATA_VOICEOVER} kata per scene agar pas 15 detik` : 'dikosongkan'}. Prompt video Bahasa Inggris. JANGAN menulis instruksi voiceover atau dialog di video_prompt.`,
        schema,
        { model, authToken },
      )
      const mentah = Array.isArray(parsed?.scenes) ? parsed.scenes : []
      if (!mentah.length) throw new Error('AI tidak mengembalikan scene. Coba prompt yang lebih jelas.')
      const scenesKirim = mentah.slice(0, jumlahScene).map((scene: any, index: number) => ({
        scene: Number(scene?.scene) || index + 1,
        role: String(scene?.role || (index === 0 ? 'Pembuka' : index === jumlahScene - 1 ? 'Penutup' : 'Scene')),
        voiceover: voiceOn ? potongVoiceoverOmni(String(scene?.voiceover || '')) : '',
        video_prompt: susunPromptVideoNarasiBebas(terapkanGayaAnimation(String(scene?.video_prompt || ''), gaya)),
      }))
      setScenes(scenesKirim.map((s) => ({ scene: s.scene, role: s.role, status: 'idle' as const })))

      let musicUrl = ''
      if (musikOn && musik) {
        setStatus('Mengunggah musik latar…')
        const up = await uploadBlobToCdn(musik, musik.name)
        if (!up.ok || !up.url) throw new Error(up.error || 'Musik latar gagal diunggah.')
        musicUrl = up.url
      }
      setStatus('Membuat animasi di server…')
      const sub = subtitleAnimation(subtitle)
      const res = await fetch('/api/animasi/batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: scenesKirim,
          aspectRatio: '16:9',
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
          karakterUrl: '',
          duration: 15,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.batch) throw new Error(data?.error || `Gagal membuat animasi (HTTP ${res.status})`)
      batchIdRef.current = data.batch.id
      try { localStorage.setItem(KUNCI_BATCH, String(data.batch.id)) } catch {}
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
        if (!res.ok) throw new Error(data?.error || `Gagal mengulang scene ${idx + 1} (HTTP ${res.status})`)
      }
      pantau(id)
    } catch (e: any) {
      setError(e?.message || 'Gagal mengulang scene')
      setBerjalan(false)
    }
  }

  const hapusHasil = () => {
    setHasil(null)
    setScenes([])
    setStatus('')
    batchIdRef.current = null
    try { localStorage.removeItem(KUNCI_BATCH) } catch {}
  }

  const estimasi = estimasiBiayaAnimation(durasi, NEXABOT_PRICE_FALLBACK)
  const adaGagal = scenes.some((s) => s.status === 'error')

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8 space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-100 text-xs font-bold mb-4"><Sparkles className="w-4 h-4" /> ANIMATION GENERATOR</div>
              <h1 className="text-2xl font-bold text-slate-900 mb-2">Satu prompt jadi animasi.</h1>
              <p className="text-sm font-medium text-slate-500 leading-relaxed">Ceritakan scene, karakter, dan aksinya. Pilih gaya, durasi, bahasa voice-over, dan subtitle — lalu tekan Generate, animasi dibuat dan digabung otomatis.</p>
            </div>
            <div className="shrink-0 rounded-xl bg-indigo-50 border border-indigo-100 px-5 py-3 text-center">
              <div className="text-3xl font-extrabold text-indigo-700">{durasi}<span className="text-sm ml-1">detik</span></div>
              <div className="text-xs font-semibold text-indigo-500 mt-1">total · {estimasi.scene} scene</div>
            </div>
          </div>

          {error && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><span>{error}</span>
            </div>
          )}

          <label htmlFor="anim-prompt" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Animation Prompt</label>
          <textarea id="anim-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={berjalan} maxLength={MAKS_PROMPT_ANIMATION} placeholder="Describe your animation... e.g. A voxel explorer crosses a floating island and finds a glowing crystal city" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 resize-y min-h-[110px]" />
          <div className="flex items-start justify-between gap-3 mt-1.5">
            <p className="text-[11px] text-slate-400 leading-relaxed">Scene, characters and action — karakter dideskripsikan lewat prompt, tanpa upload gambar.</p>
            <span className="shrink-0 text-[11px] font-bold text-slate-400">{prompt.length}/{MAKS_PROMPT_ANIMATION}</span>
          </div>

          <span className="block text-xs font-bold text-slate-500 mt-5 mb-2 uppercase tracking-wider">Style · voxel 3D by default</span>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya Animation Generator">
            {GAYA_ANIMATION.map((g) => (
              <button key={g.id} type="button" role="radio" aria-checked={gaya === g.id} onClick={() => setGaya(g.id)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${gaya === g.id ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                <span className="block text-sm font-extrabold leading-none">{g.label}</span>
                <span className={`mt-1 block text-[11px] font-bold ${gaya === g.id ? 'text-indigo-500' : 'text-slate-400'}`}>{g.desc}</span>
              </button>
            ))}
          </div>

          <span className="block text-xs font-bold text-slate-500 mt-5 mb-2 uppercase tracking-wider">Duration</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Durasi Animation Generator">
            {DURASI_ANIMATION.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={durasi === d} onClick={() => setDurasi(d)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${durasi === d ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                <span className="block text-lg font-extrabold leading-none">{d}s</span>
                <span className={`mt-1 block text-[11px] font-bold ${durasi === d ? 'text-indigo-500' : 'text-slate-400'}`}>{jumlahSceneAnimation(d)} scene · estimasi Rp{estimasiBiayaAnimation(d, NEXABOT_PRICE_FALLBACK).total.toLocaleString('id-ID')}</span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">Saldo dipotong per scene dan scene gagal direfund otomatis. Paket Unlimited/admin gratis.</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
            <div>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-slate-800">Voice-over</span>
                  <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Natural TTS voice-over — the voice matches the chosen language.</span>
                </span>
              </label>
              <label htmlFor="anim-bahasa" className="block text-xs font-bold text-slate-500 mt-4 mb-2 uppercase tracking-wider">Language</label>
              <select id="anim-bahasa" value={bahasa} onChange={(e) => setBahasa(e.target.value)} disabled={!voiceOn || berjalan} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer disabled:opacity-50">
                {BAHASA_ANIMATION.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
            </div>
            <div>
              <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Subtitles · synced to the voice</span>
              <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya subtitle Animation Generator">
                {SUBTITLE_ANIMATION.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={subtitle === s.id} onClick={() => setSubtitle(s.id)} disabled={!voiceOn || berjalan} className={`rounded-xl border px-2 py-3 text-center transition-all disabled:opacity-50 ${subtitle === s.id ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                    <span className="block text-xs font-extrabold leading-none">{s.label}</span>
                  </button>
                ))}
              </div>
              <label className="mt-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={musikOn} onChange={(e) => setMusikOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-slate-800">Background music</span>
                  <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Dicampur pelan di bawah narator. Upload file musikmu; tanpa file, video memakai audio ambient bawaan model.</span>
                </span>
              </label>
              {musikOn && (musik ? (
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-800">{musik.name}</p>
                  <button type="button" onClick={() => pilihMusik(null)} disabled={berjalan} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hapus</button>
                </div>
              ) : (
                <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-indigo-300">
                  <Upload className="h-5 w-5 shrink-0 text-slate-400" />
                  <span className="text-sm font-bold text-slate-800">Upload musik latar (opsional)</span>
                  <input type="file" accept="audio/*" className="hidden" disabled={berjalan} onChange={(e) => pilihMusik(e.target.files?.[0] || null)} />
                </label>
              ))}
            </div>
          </div>

          <button type="button" onClick={() => void generate()} disabled={berjalan || !prompt.trim()} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-4 text-base font-extrabold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            {berjalan ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
            {berjalan ? 'Generating…' : `Generate Animation · ${durasi}s · estimasi Rp${estimasi.total.toLocaleString('id-ID')}`}
          </button>
          {status && <p className="mt-3 text-center text-sm font-semibold text-slate-500">{status}</p>}
          {berjalan && (
            <button type="button" onClick={() => void batalkan()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-sm font-extrabold text-red-700 hover:bg-red-100">
              <X className="h-4 w-4" /> CANCEL
            </button>
          )}
        </div>

        {(scenes.length > 0 || hasil) && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-extrabold text-slate-900">Hasil · {gayaAnimation(gayaHasil).label}</h2>
              <button type="button" onClick={hapusHasil} disabled={berjalan} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                <Trash2 className="h-4 w-4" /> DELETE ALL
              </button>
            </div>
            {hasil && (
              <div className="mb-5">
                <video src={hasil.url} controls playsInline className="w-full rounded-xl bg-black aspect-video" />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-700"><PlayCircle className="h-5 w-5" /> Gabungan {hasil.scenes} scene siap — {hasil.durasi} detik</span>
                  <a href={hasil.url} download={`animation-generator-${hasil.durasi}detik.mp4`} className="ml-auto inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"><Download className="h-4 w-4" /> DOWNLOAD</a>
                  <button type="button" onClick={hapusHasil} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50"><Trash2 className="h-4 w-4" /> Delete</button>
                </div>
              </div>
            )}
            <div className="space-y-2">
              {scenes.map((s) => (
                <div key={s.scene} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  {s.status === 'done' ? <Check className="h-5 w-5 shrink-0 text-emerald-600" /> : s.status === 'error' ? <AlertCircle className="h-5 w-5 shrink-0 text-red-500" /> : <Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-500" />}
                  <p className="min-w-0 flex-1 text-sm font-bold text-slate-800">Scene {s.scene}{s.role ? ` · ${s.role}` : ''} <span className="font-semibold text-slate-500">— {s.status === 'done' ? 'selesai · bersih terverifikasi' : s.status === 'error' ? (s.error || 'gagal') : s.status === 'running' ? 'sedang dibuat…' : 'antre'}</span></p>
                  {s.status === 'done' && s.url && <a href={s.url} download={`animation-generator-scene-${s.scene}.mp4`} className="shrink-0 text-xs font-bold text-indigo-600 hover:text-indigo-800">Unduh MP4</a>}
                </div>
              ))}
            </div>
            {menggabung && <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-500"><Video className="h-4 w-4" /> Menggabungkan scene…</p>}
            {adaGagal && !berjalan && (
              <button type="button" onClick={() => void ulangSceneGagal()} className="mt-4 w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-indigo-700">Ulangi scene gagal (tanpa potong ulang)</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
