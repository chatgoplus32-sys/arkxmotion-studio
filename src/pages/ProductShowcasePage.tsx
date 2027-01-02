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
  HOOK_SHOWCASE,
  HOOK_SHOWCASE_DEFAULT,
  hookShowcase,
  labelBiayaShowcase,
  RASIO_SHOWCASE,
  RASIO_SHOWCASE_DEFAULT,
  captionShowcase,
  estimasiBiayaShowcase,
  gayaShowcase,
  namaFileShowcase,
  naskahShowcase,
  overlayPromoShowcase,
  parseTemplateShowcase,
  rasioShowcase,
  serialisasiTemplateShowcase,
  susunSceneShowcase,
  teksPromoShowcase,
  validasiFormShowcase,
  type FormShowcase,
  type OverlayPromoShowcase,
  type DurasiShowcase,
} from '@/lib/productShowcase'
import { keadaanBatchAnimation } from '@/lib/animationGenerator'
import { DEFAULT_NARASI_VOICE, NARASI_VOICE_OPTIONS, isNarasiVoiceId, potongVoiceoverOmni, susunPromptVideoNarasiBebas, type NarasiVoiceId } from '@/lib/omniScript'
import { getFFmpeg } from '@/lib/ffmpeg-compress'
import { fetchFile } from '@ffmpeg/util'
import { uploadBlobToCdn } from '@/lib/cdn'
import { NEXABOT_PRICE_FALLBACK, fetchNexabotWallet, nexabotFreeForModel } from '@/lib/nexabotWallet'
import { useAuthStore } from '@/stores/authStore'
import { batchAnimasiUntukResume } from '@/lib/animasiBatchHasil'
import { AlertCircle, Copy, Download, ImagePlus, Loader2, PlayCircle, Rotate3d, Trash2, Upload, X } from 'lucide-react'

const KUNCI_BATCH = 'arkx-product-showcase.batchId'
const KUNCI_TEMPLATE = 'arkx-product-showcase.template'

export default function ProductShowcasePage() {
  const authToken = useAuthStore((state) => state.token)
  const userRole = useAuthStore((state) => state.user?.role)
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
  const [hook, setHook] = useState(HOOK_SHOWCASE_DEFAULT)
  const [voice, setVoice] = useState<NarasiVoiceId>(DEFAULT_NARASI_VOICE)
  const [previewVoiceUrl, setPreviewVoiceUrl] = useState('')
  const [memuatPreview, setMemuatPreview] = useState(false)
  const [hasilServerOverlay, setHasilServerOverlay] = useState(false)
  const videoHasilRef = useRef<HTMLVideoElement | null>(null)
  const [musikOn, setMusikOn] = useState(true)
  const [musik, setMusik] = useState<File | null>(null)
  const [namaHasil, setNamaHasil] = useState('')
  const [formHasil, setFormHasil] = useState<FormShowcase | null>(null)
  const [wallet, setWallet] = useState<{ balance: number; price: number; gratis: boolean } | null>(null)
  const [mengunduh, setMengunduh] = useState(false)
  const [captionTersalin, setCaptionTersalin] = useState(false)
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
        if (res.status === 401 || res.status === 403) {
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setBerjalan(false)
          setError(res.status === 401
            ? 'Sesi login berakhir — login lagi untuk melihat hasil showcase.'
            : 'Product Showcase hanya untuk member Pro / lisensi aktif.')
          setStatus('')
          return
        }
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
        // Progres tahap: generate video -> suara/subtitle/musik -> siap.
        if (total) setProgres(selesai >= total ? 85 : Math.round(15 + (selesai / total) * 55))
        if (batch.input?.aspectRatio) setRasioHasil(rasioShowcase(batch.input.aspectRatio))
        setAdaGagal(gagal > 0)
        setSemuaSelesai(total >= 1 && selesai === total)
        // 15 detik = 1 scene. Tanpa musik & tanpa overlay: hasil
        // langsung scene bersih. Dengan musik/overlay promo: tunggu
        // hasil gabungan server (musik + overlay dibakar di sana).
        if (total === 1 && scenes[0]?.status === 'done' && scenes[0]?.final_url) {
          const perluGabung = !!batch.input?.musicUrl || !!batch.input?.overlayPromo
          if (!perluGabung || batch.merged_url) {
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setBerjalan(false)
            setHasilServerOverlay(!!batch.merged_url && !!batch.input?.overlayPromo)
            setHasil({ url: batch.merged_url || scenes[0].final_url, durasi: 15 })
            setProgres(100)
            setError('')
            setStatus('Showcase siap — 15 detik.')
            return
          }
          if (keadaan === 'berjalan' || keadaan === 'menggabung') {
            setBerjalan(true)
            setStatus('Menambah suara, subtitle & musik… halaman boleh ditinggal.')
            return
          }
          // Batch terminal tapi gabungan belum ada: antrekan merge 1 scene.
          setBerjalan(true)
          if (!mergeDimintaRef.current.has(batchId)) {
            mergeDimintaRef.current.add(batchId)
            if (!(await antreGabung(batchId))) {
              if (pollRef.current) clearInterval(pollRef.current)
              pollRef.current = null
            }
          } else if (batch.merge_status === 'done' || batch.merge_status === 'failed') {
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setBerjalan(false)
            setError(batch.merge_error || 'Showcase selesai dibuat, tetapi musik/overlay belum terpasang. Tekan Selesaikan Hasil untuk mencoba lagi.')
            setStatus('')
          } else {
            setStatus('Menambah suara, subtitle & musik… halaman boleh ditinggal.')
          }
          return
        }
        if (keadaan === 'menggabung' || keadaan === 'berjalan') {
          setBerjalan(true)
          setStatus(batch.status === 'stopping' ? 'Menghentikan…' : keadaan === 'menggabung' ? 'Menambah suara, subtitle & musik… halaman boleh ditinggal.' : selesai > 0 ? `Membuat video produk… ${selesai}/${total} bagian selesai. Halaman boleh ditinggal, hasil tetap tersimpan.` : 'Membuat video produk 360… halaman boleh ditinggal, hasil tetap tersimpan.')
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
          setHasilServerOverlay(!!batch.input?.overlayPromo)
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

  // Template produk terakhir: form tidak kosong lagi saat kembali /
  // Generate Lagi. Foto tidak bisa disimpan, unggah ulang sekali klik.
  useEffect(() => {
    try {
      const t = parseTemplateShowcase(localStorage.getItem(KUNCI_TEMPLATE))
      if (t) {
        setNama(t.form.nama); setHargaCoret(t.form.hargaCoret); setHargaPromo(t.form.hargaPromo)
        setKeunggulan([t.form.keunggulan[0] || '', t.form.keunggulan[1] || '', t.form.keunggulan[2] || ''])
        setCta(t.form.cta); setGaya(t.gaya); setRasio(t.rasio); setDurasi(t.durasi); setHook(hookShowcase(t.hook)); if (isNarasiVoiceId(t.voice)) setVoice(t.voice)
      }
    } catch { /* template opsional */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Harga + saldo asli dari wallet server (fallback Rp150 bila gagal).
  useEffect(() => {
    if (!authToken) return
    let hidup = true
    void fetchNexabotWallet(authToken).then((w) => {
      if (hidup && w) setWallet({ balance: w.balance, price: w.price || NEXABOT_PRICE_FALLBACK, gratis: nexabotFreeForModel(w, 'i2v') })
    })
    return () => { hidup = false }
  }, [authToken])

  // Resume setelah reload / pindah perangkat, termasuk hasil yang
  // sudah selesai. Sumber id: ?batch=id (dari Hasil Saya) →
  // localStorage perangkat ini → daftar batch server milik user
  // (showcase aktif/gagal terbaru), bukan hanya localStorage.
  useEffect(() => {
    if (!authToken) return
    const idQuery = Number(new URLSearchParams(window.location.search).get('batch')) || 0
    if (idQuery) {
      batchIdRef.current = idQuery
      setBerjalan(true)
      pantau(idQuery)
      return
    }
    let tersimpan = ''
    try { tersimpan = localStorage.getItem(KUNCI_BATCH) || '' } catch {}
    if (!tersimpan) {
      void (async () => {
        try {
          const res = await fetch('/api/animasi/batches', {
            headers: { Authorization: `Bearer ${authToken}` },
            signal: AbortSignal.timeout(15_000),
          })
          const data = await res.json().catch(() => null)
          if (!res.ok) return
          const batch = batchAnimasiUntukResume(data?.batches, 'showcase')
          if (!batch) return
          batchIdRef.current = batch.id
          try { localStorage.setItem(KUNCI_BATCH, JSON.stringify({ batchId: batch.id })) } catch {}
          setBerjalan(true)
          pantau(batch.id)
        } catch { /* resume server opsional, form tetap bisa dipakai */ }
      })()
      return
    }
    let id = Number(tersimpan)
    try {
      const meta = JSON.parse(tersimpan)
      if (meta && typeof meta === 'object') {
        id = Number(meta.batchId)
        if (typeof meta.nama === 'string') { setNama(meta.nama); setNamaHasil(meta.nama) }
        const tMeta = parseTemplateShowcase(meta.template)
        if (tMeta) setFormHasil(tMeta.form)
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
  const naskahPratinjau = validasiPratinjau.ok ? naskahShowcase(validasiPratinjau.form, durasi, hook).join(' ') : ''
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
    setFormHasil(validasi.form)
    setRasioHasil(rasio)
    try { localStorage.setItem(KUNCI_TEMPLATE, serialisasiTemplateShowcase({ form: validasi.form, gaya, rasio, durasi, hook, voice })) } catch {}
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
      const scenesKirim = susunSceneShowcase(validasi.form, { gaya, rasio, durasi, voiceOn, hook }).map((s) => ({
        scene: s.scene,
        role: s.role,
        voiceover: voiceOn ? potongVoiceoverOmni(s.voiceover) : '',
        // Prompt produk murni: TANPA instruksi konsistensi wajah/rambut/
        // outfit orang — yang dikunci bentuk+logo+label produknya.
        video_prompt: susunPromptVideoNarasiBebas(s.video_prompt),
      }))
      setStatus('Membuat showcase… halaman boleh ditinggal, hasil tetap tersimpan.')
      const res = await fetch('/api/animasi/batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'showcase',
          scenes: scenesKirim,
          aspectRatio: rasio,
          model: 'omni_flash',
          useFixedVoice: voiceOn,
          voice: voiceOn ? voice : '',
          delivery: 'natural',
          subtitle: voiceOn,
          subStyle: 'karaoke',
          subPosition: 'bottom',
          subColor: '#FFD400',
          musicUrl,
          musicVolume: 0.15,
          karakterUrl: upFoto.url,
          duration: 15,
          // Kontrak overlay promo untuk worker server: bakar badge
          // diskon + harga coret/promo + CTA ke hasil akhir. Klien juga
          // membakarnya saat unduh, jadi tampil walau server belum.
          overlayPromo: overlayPromoShowcase(validasi.form),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.batch) throw new Error(data?.error || `Gagal membuat showcase (HTTP ${res.status})`)
      batchIdRef.current = data.batch.id
      try { localStorage.setItem(KUNCI_BATCH, JSON.stringify({ batchId: data.batch.id, nama: validasi.form.nama, gaya, durasi, rasio, template: serialisasiTemplateShowcase({ form: validasi.form, gaya, rasio, durasi, hook, voice }) })) } catch {}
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

  // Generate Lagi: template produk TETAP terisi (nama/harga/keunggulan/
  // CTA/gaya), tinggal unggah foto lagi atau ganti seperlunya. Hasil
  // sebelumnya tetap di server/Hasil Saya.
  const generateLagiFormBaru = () => {
    if (berjalan) return
    pilihFoto(null)
    setMusik(null); setError('')
    hapusHasil()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const overlayHasil: OverlayPromoShowcase | null = formHasil ? overlayPromoShowcase(formHasil) : null
  const captionHasil = formHasil ? captionShowcase(formHasil) : ''

  const salinCaption = async () => {
    try { await navigator.clipboard.writeText(captionHasil); setCaptionTersalin(true); setTimeout(() => setCaptionTersalin(false), 2000) }
    catch { setError('Caption gagal disalin otomatis — blok teksnya lalu salin manual.') }
  }

  // Unduh dengan overlay harga/badge/CTA DIBAKAR ke video di browser:
  // gambar overlay PNG via canvas, tempel ffmpeg.wasm, re-encode.
  // Gagal di tengah jalan = unduh file asli + status jujur.
  const unduhHasilUtama = async () => {
    if (!hasil || mengunduh) return
    // Hasil server (merged_url) sudah ber-overlay terbakar: unduh apa
    // adanya, jangan bakar ulang di browser yang bisa gagal.
    if (hasilServerOverlay) {
      setMengunduh(true)
      try {
        const blob = await (await fetch(hasil.url)).blob()
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = namaFileShowcase(namaHasil || formHasil?.nama || 'produk', hasil.durasi)
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
        setStatus('Terunduh — overlay harga & CTA sudah terbakar dari server.')
      } catch (e: any) { setError(`Unduhan gagal: ${e?.message || e}`) }
      finally { setMengunduh(false) }
      return
    }
    await unduhDenganOverlay()
  }

  const unduhCover = () => {
    const video = videoHasilRef.current
    if (!video || !hasil) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 1080; canvas.height = video.videoHeight || 1920
    const ctx = canvas.getContext('2d'); if (!ctx) return
    try { ctx.drawImage(video, 0, 0, canvas.width, canvas.height) } catch { setError('Cover gagal diambil dari frame video (CORS). Putar videonya lalu coba lagi.'); return }
    canvas.toBlob((blob) => {
      if (!blob) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = namaFileShowcase(namaHasil || formHasil?.nama || 'produk', hasil.durasi).replace(/\.mp4$/, '-cover.png')
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
      setStatus('Cover PNG terunduh dari frame yang sedang tampil.')
    }, 'image/png')
  }

  const dengarPreviewVoice = async () => {
    if (!authToken || memuatPreview) return
    setMemuatPreview(true); setError('')
    try {
      const res = await fetch('/api/animasi/voice-preview', {
        method: 'POST', headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice }),
      })
      if (!res.ok) { const d = await res.json().catch(() => null); throw new Error(d?.message || d?.error || `Preview gagal (HTTP ${res.status})`) }
      const blob = await res.blob()
      if (previewVoiceUrl) URL.revokeObjectURL(previewVoiceUrl)
      setPreviewVoiceUrl(URL.createObjectURL(blob))
    } catch (e: any) { setError(e?.message || 'Preview suara gagal.') }
    finally { setMemuatPreview(false) }
  }

  const unduhDenganOverlay = async () => {
    if (!hasil || mengunduh) return
    const namaFile = namaFileShowcase(namaHasil || formHasil?.nama || 'produk', hasil.durasi)
    const unduhBlob = (blob: Blob) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = namaFile; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    }
    if (!overlayHasil || (!overlayHasil.hargaPromo && !overlayHasil.badgeDiskon)) {
      const blob = await (await fetch(hasil.url)).blob(); unduhBlob(blob); return
    }
    setMengunduh(true)
    setStatus('Membakar overlay harga & CTA ke video…')
    try {
      const vertikal = rasioHasil !== '16:9'
      const W = vertikal ? 1080 : 1920
      const H = vertikal ? 1920 : 1080
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H
      const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('canvas tidak tersedia')
      const bulat = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath()
      }
      ctx.textAlign = 'center'
      if (overlayHasil.badgeDiskon) {
        ctx.fillStyle = '#dc2626'; bulat(W - 330, 56, 274, 104, 52); ctx.fill()
        ctx.fillStyle = '#fff'; ctx.font = '900 64px Arial, sans-serif'
        ctx.fillText(overlayHasil.badgeDiskon, W - 193, 128)
      }
      const barH = vertikal ? 300 : 240
      ctx.fillStyle = 'rgba(0,0,0,0.62)'; bulat(48, H - barH - 120, W - 96, barH, 36); ctx.fill()
      if (overlayHasil.hargaCoret) {
        ctx.fillStyle = '#fca5a5'; ctx.font = '700 54px Arial, sans-serif'
        const teks = overlayHasil.hargaCoret
        ctx.fillText(teks, W / 2, H - barH - 28)
        const lebar = ctx.measureText(teks).width
        ctx.strokeStyle = '#fca5a5'; ctx.lineWidth = 6
        ctx.beginPath(); ctx.moveTo(W / 2 - lebar / 2, H - barH - 46); ctx.lineTo(W / 2 + lebar / 2, H - barH - 46); ctx.stroke()
      }
      if (overlayHasil.hargaPromo) {
        ctx.fillStyle = '#facc15'; ctx.font = '900 104px Arial, sans-serif'
        ctx.fillText(overlayHasil.hargaPromo, W / 2, H - barH + 96)
      }
      ctx.fillStyle = '#fff'; ctx.font = '800 50px Arial, sans-serif'
      ctx.fillText(overlayHasil.cta.slice(0, 44), W / 2, H - 168)
      const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
      if (!png) throw new Error('overlay gagal digambar')
      const ffmpeg = await getFFmpeg()
      const stamp = Date.now()
      const namaVideo = `showcase_${stamp}.mp4`
      const namaPng = `overlay_${stamp}.png`
      const namaOut = `showcase_out_${stamp}.mp4`
      const fileVideo = new File([await (await fetch(hasil.url)).blob()], namaVideo, { type: 'video/mp4' })
      await ffmpeg.writeFile(namaVideo, await fetchFile(fileVideo))
      await ffmpeg.writeFile(namaPng, new Uint8Array(await png.arrayBuffer()))
      try {
        const kode = await ffmpeg.exec([
          '-i', namaVideo, '-i', namaPng,
          '-filter_complex', `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2[base];[base][1:v]overlay=0:0[v]`,
          '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
          '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', namaOut,
        ])
        if (kode !== 0) throw new Error(`ffmpeg overlay gagal (kode ${kode})`)
        const data = await ffmpeg.readFile(namaOut)
        const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
        const buf = new ArrayBuffer(bytes.byteLength); new Uint8Array(buf).set(bytes)
        unduhBlob(new Blob([buf], { type: 'video/mp4' }))
        setStatus('Terunduh dengan overlay harga & CTA terbakar.')
      } finally {
        await ffmpeg.deleteFile(namaVideo).catch(() => {})
        await ffmpeg.deleteFile(namaPng).catch(() => {})
        await ffmpeg.deleteFile(namaOut).catch(() => {})
      }
    } catch (e: any) {
      setStatus(`Overlay gagal dibakar (${e?.message || e}) — mengunduh video aslinya.`)
      const blob = await (await fetch(hasil.url)).blob(); unduhBlob(blob)
    } finally { setMengunduh(false) }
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

  const hargaPerScene = wallet?.price || NEXABOT_PRICE_FALLBACK
  const gratisShowcase = !!wallet?.gratis || userRole === 'admin'
  const labelBiaya = labelBiayaShowcase({ durasi, hargaPerScene, saldo: wallet ? wallet.balance : null, gratis: gratisShowcase, walletTermuat: !!wallet })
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
          <p className="mb-2 text-[11px] font-semibold text-muted-foreground leading-relaxed">Foto terbaik: produk besar memenuhi frame, latar polos terang, label/logo menghadap kamera dan terbaca, tanpa tangan dan tanpa produk lain. Foto buram/miring bikin logo di video ikut berubah.</p>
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
                    <span className={`mt-1 block text-[11px] font-bold ${durasi === d ? 'text-primary/80' : 'text-muted-foreground/70'}`}>{labelBiaya.estimasiPerDurasi(d)}</span>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground/70 mt-1.5 leading-relaxed">{labelBiaya.keterangan}</p>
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

          <span className={`${labelCls} mt-5`}>Gaya Hook Naskah</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Gaya hook showcase">
            {HOOK_SHOWCASE.map((h) => (
              <button key={h.id} type="button" role="radio" aria-checked={hook === h.id} onClick={() => setHook(h.id)} disabled={berjalan} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${hook === h.id ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20' : 'border-border bg-background text-muted-foreground hover:border-primary/50'}`}>
                <span className="block text-sm font-extrabold leading-none">{h.label}</span>
                <span className="mt-1 block text-[11px] font-bold opacity-80">{h.desc}</span>
              </button>
            ))}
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
              {voiceOn && (
                <div className="mt-3 flex items-center gap-2">
                  <select value={voice} onChange={(e) => { if (isNarasiVoiceId(e.target.value)) setVoice(e.target.value) }} disabled={berjalan} aria-label="Pilihan suara voice-over" className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm font-bold text-foreground">
                    {NARASI_VOICE_OPTIONS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select>
                  <button type="button" onClick={() => void dengarPreviewVoice()} disabled={memuatPreview || berjalan} className="shrink-0 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-bold text-foreground hover:bg-accent disabled:opacity-50">{memuatPreview ? 'Memuat…' : '▶ Contoh'}</button>
                </div>
              )}
              {voiceOn && previewVoiceUrl && <audio src={previewVoiceUrl} controls autoPlay className="mt-2 w-full" />}
              <p className="text-[11px] text-muted-foreground/70 mt-2">Naskah voice-over Bahasa Indonesia gaya kreator affiliate.</p>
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
            {berjalan ? 'Generating…' : `Generate Showcase · ${durasi}s · ${labelBiaya.tombol}`}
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
                <div className={`relative mx-auto w-full ${rasioHasil === '9:16' ? 'max-w-sm' : ''}`}>
                  <video ref={videoHasilRef} src={hasil.url} controls playsInline crossOrigin="anonymous" className={`w-full rounded-xl bg-black ${rasioHasil === '9:16' ? 'aspect-[9/16]' : 'aspect-video'}`} />
                  {!hasilServerOverlay && overlayHasil && (overlayHasil.badgeDiskon || overlayHasil.hargaPromo) && (
                    <div className="pointer-events-none absolute inset-0">
                      {overlayHasil.badgeDiskon && <span className="absolute right-3 top-3 rounded-full bg-red-600 px-3 py-1 text-sm font-black text-white shadow">{overlayHasil.badgeDiskon}</span>}
                      <div className="absolute inset-x-3 bottom-14 rounded-2xl bg-black/60 px-4 py-2.5 text-center">
                        {overlayHasil.hargaCoret && <span className="block text-sm font-bold text-red-300 line-through">{overlayHasil.hargaCoret}</span>}
                        {overlayHasil.hargaPromo && <span className="block text-2xl font-black text-yellow-400">{overlayHasil.hargaPromo}</span>}
                        <span className="block truncate text-xs font-extrabold text-white">{overlayHasil.cta}</span>
                      </div>
                    </div>
                  )}
                </div>
                {captionHasil && (
                  <div className="mt-3 rounded-xl border border-border bg-background px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">Caption siap posting</p>
                      <button type="button" onClick={() => void salinCaption()} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"><Copy className="h-3.5 w-3.5" /> {captionTersalin ? 'Tersalin!' : 'Salin Caption'}</button>
                    </div>
                    <pre className="mt-2 whitespace-pre-wrap text-sm font-medium text-foreground">{captionHasil}</pre>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-500"><PlayCircle className="h-5 w-5" /> Showcase siap — {hasil.durasi} detik · {rasioHasil}</span>
                  <button type="button" onClick={() => void unduhHasilUtama()} disabled={mengunduh} className="ml-auto inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">{mengunduh ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {hasilServerOverlay ? 'DOWNLOAD (OVERLAY SERVER)' : 'DOWNLOAD + OVERLAY'}</button>
                  <button type="button" onClick={unduhCover} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold text-foreground hover:bg-accent"><ImagePlus className="h-4 w-4" /> COVER PNG</button>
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
