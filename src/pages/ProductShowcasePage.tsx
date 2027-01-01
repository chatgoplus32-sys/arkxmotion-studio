/**
 * Product Showcase 360 — menu/halaman sendiri untuk kreator & affiliate.
 * Foto produk apa pun jadi video showcase ala iklan 15/30 detik:
 * orbit 360 slow motion, zoom detail, hero shot, voice-over natural
 * gaya kreator, subtitle karaoke, musik di bawah suara. Di belakang
 * layar pipeline batch Animasi yang sama: foto produk sebagai
 * referensi (karakterUrl), scene Omni 15 detik, watermark bersih,
 * TTS tetap, gabung otomatis untuk 30 detik, potong saldo per scene
 * + refund bagian gagal. Admin+member sama di gerbang Pro yang ada.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  CTA_SHOWCASE_DEFAULT,
  DURASI_SHOWCASE,
  DURASI_SHOWCASE_DEFAULT,
  GAYA_SHOWCASE,
  GAYA_SHOWCASE_DEFAULT,
  RASIO_SHOWCASE,
  RASIO_SHOWCASE_DEFAULT,
  estimasiBiayaShowcase,
  gayaShowcase,
  naskahShowcase,
  rasioShowcase,
  susunSceneShowcase,
  teksPromoShowcase,
  validasiFormShowcase,
  type DurasiShowcase,
} from '@/lib/productShowcase'
import { BAHASA_ANIMATION, BAHASA_ANIMATION_DEFAULT, bahasaAnimation, keadaanBatchAnimation } from '@/lib/animationGenerator'
import { DEFAULT_NARASI_VOICE, pastikanKarakterKonsisten, potongVoiceoverOmni, susunPromptVideoNarasiBebas } from '@/lib/omniScript'
import { uploadBlobToCdn } from '@/lib/cdn'
import { NEXABOT_PRICE_FALLBACK } from '@/lib/nexabotWallet'
import { useAuthStore } from '@/stores/authStore'
import { AlertCircle, Download, ImagePlus, Loader2, PlayCircle, Rotate3d, Trash2, Upload, X } from 'lucide-react'

const KUNCI_BATCH = 'arkx-product-showcase.batchId'

export default function ProductShowcasePage() {
  const authToken = useAuthStore((state) => state.token)
  const [foto, setFoto] = useState<File | null>(null)
  const [fotoPreview, setFotoPreview] = useState('')
  const [nama, setNama] = useState('')
  const [hargaCoret, setHargaCoret] = useState('')
  const [hargaPromo, setHargaPromo] = useState('')
  const [keunggulan, setKeunggulan] = useState(['', '', ''])
  const [cta, setCta] = useState(CTA_SHOWCASE_DEFAULT)
  const [gaya, setGaya] = useState(GAYA_SHOWCASE_DEFAULT)
  const [rasio, setRasio] = useState(RASIO_SHOWCASE_DEFAULT)
  const [durasi, setDurasi] = useState<DurasiShowcase>(DURASI_SHOWCASE_DEFAULT)
  const [voiceOn, setVoiceOn] = useState(true)
  const [bahasa, setBahasa] = useState(BAHASA_ANIMATION_DEFAULT)
  const [musikOn, setMusikOn] = useState(true)
  const [musik, setMusik] = useState<File | null>(null)
  const [namaHasil, setNamaHasil] = useState('')
  const [rasioHasil, setRasioHasil] = useState(RASIO_SHOWCASE_DEFAULT)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [berjalan, setBerjalan] = useState(false)
  const [hasil, setHasil] = useState<{ url: string; durasi: number } | null>(null)
  const [adaGagal, setAdaGagal] = useState(false)
  const [semuaSelesai, setSemuaSelesai] = useState(false)
  const [progres, setProgres] = useState(0)
  const batchIdRef = useRef<number | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const mergeDimintaRef = useRef<Set<number>>(new Set())

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])

  const antreGabung = useCallback(async (batchId: number): Promise<boolean> => {
    try {
      const res = await fetch(`/api/animasi/batches/${batchId}/merge`, {
        method: 'POST', headers: { Authorization: `Bearer ${authToken}` },
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      setStatus('Menyiapkan hasil akhir… halaman boleh ditinggal.')
      return true
    } catch (e: any) {
      mergeDimintaRef.current.delete(batchId)
      setBerjalan(false)
      setError(`Showcase selesai dibuat, tetapi hasil akhir gagal disiapkan: ${e?.message || e}. Tekan Selesaikan Hasil untuk mencoba lagi.`)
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
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setBerjalan(false)
          setHasil(null)
          batchIdRef.current = null
          try { localStorage.removeItem(KUNCI_BATCH) } catch {}
          return
        }
        if (!res.ok || !batch) throw new Error(data?.error || `HTTP ${res.status}`)
        const scenes = Array.isArray(batch.scenes) ? batch.scenes : []
        const { keadaan, selesai, total, gagal } = keadaanBatchAnimation(batch)
        if (total) setProgres(Math.round((selesai / total) * 100))
        if (batch.input?.aspectRatio) setRasioHasil(rasioShowcase(batch.input.aspectRatio))
        setAdaGagal(gagal > 0)
        setSemuaSelesai(total >= 2 && selesai === total)
        // 15 detik = 1 scene: hasil langsung scene bersih, tanpa merge.
        if (total === 1 && scenes[0]?.status === 'done' && scenes[0]?.final_url) {
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setBerjalan(false)
          setHasil({ url: scenes[0].final_url, durasi: 15 })
          setProgres(100)
          setError('')
          setStatus('Showcase siap — 15 detik.')
          return
        }
        if (keadaan === 'menggabung' || keadaan === 'berjalan') {
          setBerjalan(true)
          setStatus(batch.status === 'stopping' ? 'Menghentikan…' : keadaan === 'menggabung' ? 'Menyiapkan hasil akhir… halaman boleh ditinggal.' : `Membuat showcase… ${selesai}/${total} bagian selesai. Halaman boleh ditinggal, hasil tetap tersimpan.`)
          return
        }
        if (keadaan === 'antre-gabung') {
          setBerjalan(true)
          if (!mergeDimintaRef.current.has(batchId)) {
            mergeDimintaRef.current.add(batchId)
            if (!(await antreGabung(batchId))) {
              if (pollRef.current) clearInterval(pollRef.current)
              pollRef.current = null
            }
          } else if (batch.merge_status === 'done') {
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setBerjalan(false)
            setError('Showcase selesai dibuat, tetapi hasil akhir belum tampil. Tekan Selesaikan Hasil untuk mencoba lagi.')
            setStatus('')
          }
          return
        }
        if (pollRef.current) clearInterval(pollRef.current)
        pollRef.current = null
        setBerjalan(false)
        if (keadaan === 'sukses') {
          setHasil({ url: batch.merged_url, durasi: total * 15 })
          setProgres(100)
          setError('')
          setStatus(`Showcase siap — ${total * 15} detik.`)
          // Kunci dipertahankan: hasil tetap tampil sesudah reload.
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

  // Resume setelah reload, termasuk hasil yang sudah selesai.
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
        if (typeof meta.nama === 'string') { setNama(meta.nama); setNamaHasil(meta.nama) }
        if (meta.gaya) setGaya(gayaShowcase(meta.gaya).id)
        if (meta.durasi) setDurasi(meta.durasi === 30 ? 30 : 15)
        if (meta.rasio) { setRasio(rasioShowcase(meta.rasio)); setRasioHasil(rasioShowcase(meta.rasio)) }
      }
    } catch { /* kunci lama: id polos */ }
    if (!id) return
    batchIdRef.current = id
    setBerjalan(true)
    pantau(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken])

  const pilihFoto = (file: File | null) => {
    if (fotoPreview) URL.revokeObjectURL(fotoPreview)
    if (!file) { setFoto(null); setFotoPreview(''); return }
    if (!file.type.startsWith('image/')) { setError('Foto produk harus berupa file gambar.'); return }
    if (file.size > 10 * 1024 * 1024) { setError('Foto produk maksimal 10MB.'); return }
    setFoto(file)
    setFotoPreview(URL.createObjectURL(file))
  }

  const pilihMusik = (file: File | null) => {
    if (file && !file.type.startsWith('audio/')) { setError('Musik latar harus berupa file audio (mp3/wav/m4a).'); return }
    if (file && file.size > 20 * 1024 * 1024) { setError('Musik latar maksimal 20MB.'); return }
    setMusik(file)
  }

  const formMentah = { nama, hargaCoret, hargaPromo, keunggulan, cta }
  const validasiPratinjau = validasiFormShowcase(formMentah, true)
  const naskahPratinjau = validasiPratinjau.ok ? naskahShowcase(validasiPratinjau.form, durasi).join(' ') : ''
  const teksPratinjau = validasiPratinjau.ok ? teksPromoShowcase(validasiPratinjau.form) : []

  const generate = async () => {
    const validasi = validasiFormShowcase(formMentah, !!foto)
    if (!validasi.ok) { setError('error' in validasi ? validasi.error : 'Form tidak valid.'); return }
    if (berjalan || !foto) return
    if (!authToken) { setError('Login dulu untuk membuat showcase.'); return }
    setBerjalan(true)
    setError('')
    setHasil(null)
    setAdaGagal(false)
    setSemuaSelesai(false)
    setProgres(0)
    setNamaHasil(validasi.form.nama)
    setRasioHasil(rasio)
    try {
      setStatus('Mengunggah foto produk…')
      const upFoto = await uploadBlobToCdn(foto, foto.name)
      if (!upFoto.ok || !upFoto.url) throw new Error(upFoto.error || 'Foto produk gagal diunggah.')
      let musicUrl = ''
      if (musikOn && musik) {
        setStatus('Mengunggah musik latar…')
        const up = await uploadBlobToCdn(musik, musik.name)
        if (!up.ok || !up.url) throw new Error(up.error || 'Musik latar gagal diunggah.')
        musicUrl = up.url
      }
      const scenesKirim = susunSceneShowcase(validasi.form, { gaya, rasio, durasi, voiceOn }).map((s) => ({
        scene: s.scene,
        role: s.role,
        voiceover: voiceOn ? potongVoiceoverOmni(s.voiceover) : '',
        video_prompt: pastikanKarakterKonsisten(susunPromptVideoNarasiBebas(s.video_prompt)),
      }))
      setStatus('Membuat showcase… halaman boleh ditinggal, hasil tetap tersimpan.')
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
          subtitle: voiceOn,
          subStyle: 'karaoke',
          subPosition: 'bottom',
          subColor: '#FFD400',
          musicUrl,
          musicVolume: 0.15,
          karakterUrl: upFoto.url,
          duration: 15,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.batch) throw new Error(data?.error || `Gagal membuat showcase (HTTP ${res.status})`)
      batchIdRef.current = data.batch.id
      try { localStorage.setItem(KUNCI_BATCH, JSON.stringify({ batchId: data.batch.id, nama: validasi.form.nama, gaya, durasi, rasio })) } catch {}
      pantau(data.batch.id)
    } catch (e: any) {
      setError(e?.message || 'Gagal membuat showcase.')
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

  const ulangGagal = async () => {
    const id = batchIdRef.current
    if (!id || !authToken || berjalan) return
    setBerjalan(true)
    setError('')
    try {
      const resBatch = await fetch(`/api/animasi/batches/${id}`, { headers: { Authorization: `Bearer ${authToken}` } })
      const batch = (await resBatch.json().catch(() => null))?.batch
      const gagal = (batch?.scenes || []).map((s: any, i: number) => (s.status === 'error' ? i : -1)).filter((i: number) => i >= 0)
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

  // Generate Lagi = form baru: foto + nama/harga/keunggulan dikosongkan
  // (gaya/rasio/durasi tetap), hasil sebelumnya tetap di server/Hasil Saya.
  const generateLagiFormBaru = () => {
    if (berjalan) return
    pilihFoto(null)
    setNama(''); setHargaCoret(''); setHargaPromo(''); setKeunggulan(['', '', ''])
    setCta(CTA_SHOWCASE_DEFAULT); setMusik(null); setError('')
    hapusHasil()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const hapusHasil = () => {
    setHasil(null)
    setStatus('')
    setProgres(0)
    setAdaGagal(false)
    setSemuaSelesai(false)
    batchIdRef.current = null
    try { localStorage.removeItem(KUNCI_BATCH) } catch {}
  }

  const estimasi = estimasiBiayaShowcase(durasi, NEXABOT_PRICE_FALLBACK)
  const inputCls = 'w-full bg-background border border-border rounded-xl px-4 py-3.5 text-foreground font-medium placeholder:text-muted-foreground/70 focus:outline-none focus:ring-4 focus:ring-primary/20 focus:border-primary'
  const labelCls = 'block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider'

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8 space-y-6">
        <div className="bg-card border border-border rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold mb-4"><Rotate3d className="w-4 h-4" /> PRODUCT SHOWCASE 360</div>
              <h1 className="text-2xl font-bold text-foreground mb-2">Foto produk jadi video iklan 360.</h1>
              <p className="text-sm font-medium text-muted-foreground leading-relaxed">Produk apa pun bisa — skincare, parfum, tas, gadget, makanan. Upload foto, isi harga dan keunggulan, produk berputar slow motion ala iklan dengan voice-over natural dan CTA.</p>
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

          <span className={labelCls}>Foto Produk</span>
          {foto ? (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
              {fotoPreview && <img src={fotoPreview} alt="Foto produk" className="h-16 w-16 shrink-0 rounded-lg object-cover" />}
              <p className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">{foto.name}</p>
              <button type="button" onClick={() => pilihFoto(null)} disabled={berjalan} aria-label="Hapus foto produk" className="shrink-0 rounded-lg border border-border bg-card p-2 text-muted-foreground hover:bg-accent disabled:opacity-50"><X className="h-4 w-4" /></button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border bg-background px-4 py-5 hover:border-primary/50">
              <ImagePlus className="h-6 w-6 shrink-0 text-muted-foreground/70" />
              <span className="text-sm font-bold text-foreground">Upload foto produk (maks 10MB)</span>
              <input type="file" accept="image/*" className="hidden" disabled={berjalan} onChange={(e) => pilihFoto(e.target.files?.[0] || null)} />
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
            <div>
              <label htmlFor="showcase-nama" className={labelCls}>Nama Produk</label>
              <input id="showcase-nama" value={nama} onChange={(e) => setNama(e.target.value)} disabled={berjalan} maxLength={80} placeholder="Contoh: Sepatu Running Ringan" className={inputCls} />
            </div>
            <div>
              <label htmlFor="showcase-cta" className={labelCls}>CTA Penutup</label>
              <input id="showcase-cta" value={cta} onChange={(e) => setCta(e.target.value)} disabled={berjalan} maxLength={80} className={inputCls} />
            </div>
            <div>
              <label htmlFor="showcase-coret" className={labelCls}>Harga Coret</label>
              <input id="showcase-coret" value={hargaCoret} onChange={(e) => setHargaCoret(e.target.value)} disabled={berjalan} placeholder="299rb" className={inputCls} />
            </div>
            <div>
              <label htmlFor="showcase-promo" className={labelCls}>Harga Promo</label>
              <input id="showcase-promo" value={hargaPromo} onChange={(e) => setHargaPromo(e.target.value)} disabled={berjalan} placeholder="149rb" className={inputCls} />
            </div>
          </div>

          <span className={`${labelCls} mt-5`}>Keunggulan (maks 3)</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {keunggulan.map((k, i) => (
              <input key={i} value={k} disabled={berjalan} maxLength={60} placeholder={['Ringan & anti slip', 'Bahan premium', 'Garansi 30 hari'][i]} aria-label={`Keunggulan ${i + 1}`}
                onChange={(e) => setKeunggulan(keunggulan.map((x, j) => (j === i ? e.target.value : x)))} className={inputCls} />
            ))}
          </div>

          <span className={`${labelCls} mt-5`}>Gaya Showcase</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Gaya Product Showcase">
            {GAYA_SHOWCASE.map((g) => (
              <button key={g.id} type="button" role="radio" aria-checked={gaya === g.id} onClick={() => setGaya(g.id)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${gaya === g.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                <span className="block text-sm font-extrabold leading-none">{g.label}</span>
                <span className={`mt-1 block text-[11px] font-bold ${gaya === g.id ? 'text-primary/80' : 'text-muted-foreground/70'}`}>{g.desc}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
            <div>
              <span className={labelCls}>Durasi</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Durasi Product Showcase">
                {DURASI_SHOWCASE.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={durasi === d} onClick={() => setDurasi(d)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${durasi === d ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                    <span className="block text-lg font-extrabold leading-none">{d}s</span>
                    <span className={`mt-1 block text-[11px] font-bold ${durasi === d ? 'text-primary/80' : 'text-muted-foreground/70'}`}>estimasi Rp{estimasiBiayaShowcase(d, NEXABOT_PRICE_FALLBACK).total.toLocaleString('id-ID')}</span>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground/70 mt-1.5 leading-relaxed">Bagian yang gagal direfund otomatis. Paket Unlimited/admin gratis.</p>
            </div>
            <div>
              <span className={labelCls}>Aspect Ratio</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Rasio Product Showcase">
                {RASIO_SHOWCASE.map((r) => (
                  <button key={r.id} type="button" role="radio" aria-checked={rasio === r.id} onClick={() => setRasio(r.id)} disabled={berjalan} className={`flex items-center justify-center gap-3 rounded-xl border px-3 py-3 transition-all disabled:opacity-60 ${rasio === r.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                    <span aria-hidden className={`block rounded-[4px] border-2 ${rasio === r.id ? 'border-primary bg-primary/20' : 'border-muted-foreground bg-card'} ${r.id === '16:9' ? 'h-5 w-9' : 'h-9 w-5'}`} />
                    <span className="text-left">
                      <span className="block text-base font-extrabold leading-none">{r.label}</span>
                      <span className={`mt-1 block text-[11px] font-bold ${rasio === r.id ? 'text-primary/80' : 'text-muted-foreground/70'}`}>{r.desc}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
            <div>
              <label className="flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-foreground">Voice-over natural</span>
                  <span className="block text-[11px] text-muted-foreground leading-relaxed mt-0.5">Gaya kreator affiliate santai, subtitle karaoke sinkron suara berisi keunggulan, harga, dan CTA.</span>
                </span>
              </label>
              <label htmlFor="showcase-bahasa" className={`${labelCls} mt-4`}>Language</label>
              <select id="showcase-bahasa" value={bahasa} onChange={(e) => setBahasa(e.target.value)} disabled={!voiceOn || berjalan} className="w-full bg-background border border-border rounded-xl px-4 py-3.5 text-foreground font-bold focus:outline-none focus:ring-4 focus:ring-primary/20 focus:border-primary cursor-pointer disabled:opacity-50">
                {BAHASA_ANIMATION.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
              {bahasa !== 'indonesian' && <p className="text-[11px] text-muted-foreground/70 mt-1.5">Naskah disusun Bahasa Indonesia; bahasa {bahasaAnimation(bahasa).label} mengikuti kemampuan suara dan belum teruji satu per satu.</p>}
            </div>
            <div>
              <label className="flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 cursor-pointer">
                <input type="checkbox" checked={musikOn} onChange={(e) => setMusikOn(e.target.checked)} disabled={berjalan} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-bold text-foreground">Background music</span>
                  <span className="block text-[11px] text-muted-foreground leading-relaxed mt-0.5">Dicampur pelan di bawah suara. Upload file musikmu; tanpa file, video memakai audio ambient bawaan model.</span>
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

          {nama.trim() && (
            <div className="mt-5 rounded-xl border border-primary/20 bg-primary/10 px-4 py-3">
              <p className="text-xs font-extrabold text-primary uppercase tracking-wider">Pratinjau naskah & teks promo</p>
              {voiceOn && <p className="mt-1.5 text-sm font-semibold text-muted-foreground">“{naskahPratinjau}”</p>}
              {teksPratinjau.length > 0 && <p className="mt-1.5 text-xs font-bold text-muted-foreground">{teksPratinjau.join('  →  ')}</p>}
            </div>
          )}

          <button type="button" onClick={() => void generate()} disabled={berjalan || !foto || !nama.trim()} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-4 text-base font-extrabold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            {berjalan ? <Loader2 className="h-5 w-5 animate-spin" /> : <Rotate3d className="h-5 w-5" />}
            {berjalan ? 'Generating…' : `Generate Showcase · ${durasi}s · estimasi Rp${estimasi.total.toLocaleString('id-ID')}`}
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
              <h2 className="text-lg font-extrabold text-foreground">Hasil{namaHasil ? ` · ${namaHasil}` : ''} · {rasioHasil}</h2>
              <button type="button" onClick={hapusHasil} disabled={berjalan} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-accent disabled:opacity-50">
                <Trash2 className="h-4 w-4" /> DELETE ALL
              </button>
            </div>
            {berjalan && !hasil && (
              <div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progres} aria-valuemin={0} aria-valuemax={100} aria-label="Progres generate showcase">
                  <div className="h-full rounded-full bg-primary/100 transition-all duration-700" style={{ width: `${Math.max(progres, 4)}%` }} />
                </div>
                <p className="mt-2 text-center text-sm font-bold text-muted-foreground">Membuat showcase 360… {progres}%</p>
              </div>
            )}
            {hasil && (
              <div>
                <video src={hasil.url} controls playsInline className={`mx-auto w-full rounded-xl bg-black ${rasioHasil === '9:16' ? 'aspect-[9/16] max-w-sm' : 'aspect-video'}`} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-500"><PlayCircle className="h-5 w-5" /> Showcase siap — {hasil.durasi} detik · {rasioHasil}</span>
                  <a href={hasil.url} download={`product-showcase-360-${hasil.durasi}detik.mp4`} className="ml-auto inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"><Download className="h-4 w-4" /> DOWNLOAD</a>
                  <button type="button" onClick={generateLagiFormBaru} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700"><Rotate3d className="h-4 w-4" /> Generate Lagi</button>
                  <button type="button" onClick={hapusHasil} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold text-muted-foreground hover:bg-accent"><Trash2 className="h-4 w-4" /> Delete</button>
                </div>
              </div>
            )}
            {semuaSelesai && !hasil && !berjalan && (
              <button type="button" onClick={() => void gabungManual()} className="mt-4 w-full rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-emerald-700">Selesaikan Hasil</button>
            )}
            {adaGagal && !berjalan && (
              <button type="button" onClick={() => void ulangGagal()} className="mt-4 w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-indigo-700">Coba Lagi (tanpa potong ulang)</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
