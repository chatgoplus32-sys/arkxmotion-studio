import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Input, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { NARASI_VOICE_OPTIONS, type NarasiVoiceId } from '@/lib/omniScript'
import {
  AUTO_MOTION_DURATIONS, AUTO_MOTION_FORMATS, AUTO_MOTION_STYLES,
  buatSceneAutoMotion, formatAutoMotion, gayaAutoMotion, teksNarasiAutoMotion,
  type AutoMotionScene,
} from '@/lib/autoMotionV2'
import { startGenerationTask, removeActiveTask, throwIfGenerationStopped, GenerationStoppedError } from '@/lib/backgroundTasks'
import { Clapperboard, Download, ImagePlus, Loader2, Sparkles, Video } from 'lucide-react'

// ARKX AUTO Motion V2 (rebuild tahap 1): gaya produk + naskah AI + narator
// TTS existing + render canvas/MediaRecorder di browser member. Menu lama
// (/generate/auto-motion -> static /auto-motion/) tetap jalan berdampingan.

const DRAFT_KEY = 'arkx-auto-motion-v2-draft'
const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm'

interface Draft {
  brand: string; name: string; tagline: string; description: string
  features: string; price: string; cta: string
  styleId: string; formatId: string; duration: number
  hook: string; body: string; scriptCta: string
  voice: NarasiVoiceId; pakaiNarator: boolean
  imageDataUrl: string
}

const DRAFT_AWAL: Draft = {
  brand: '', name: '', tagline: '', description: '', features: '', price: '', cta: '',
  styleId: AUTO_MOTION_STYLES[0].id, formatId: '9:16', duration: 15,
  hook: '', body: '', scriptCta: '', voice: 'Achernar', pakaiNarator: true, imageDataUrl: '',
}

function bacaDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return DRAFT_AWAL
    return { ...DRAFT_AWAL, ...JSON.parse(raw) }
  } catch { return DRAFT_AWAL }
}

function bungkusTeks(ctx: CanvasRenderingContext2D, teks: string, maksLebar: number): string[] {
  const baris: string[] = []
  for (const paragraf of String(teks || '').split('\n')) {
    const kata = paragraf.split(/\s+/).filter(Boolean)
    if (!kata.length) continue
    let kini = kata[0]
    for (const k of kata.slice(1)) {
      if (ctx.measureText(`${kini} ${k}`).width > maksLebar) { baris.push(kini); kini = k }
      else kini = `${kini} ${k}`
    }
    baris.push(kini)
  }
  return baris
}

export default function AutoMotionV2Page() {
  const token = useAuthStore((s) => s.token)
  const toast = useToastStore((s) => s.addToast)
  const [draft, setDraft] = useState<Draft>(bacaDraft)
  const [busy, setBusy] = useState('')
  const [progres, setProgres] = useState(0)
  const [hasil, setHasil] = useState<{ url: string; format: string; ext: string } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gambarRef = useRef<HTMLImageElement | null>(null)

  const ubah = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))

  // Draf form tersimpan otomatis (foto bisa besar: gagal simpan tidak fatal).
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) }
    catch {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, imageDataUrl: '' })) } catch { /* abaikan */ }
    }
  }, [draft])

  useEffect(() => {
    if (!draft.imageDataUrl) { gambarRef.current = null; return }
    const img = new Image()
    img.onload = () => { gambarRef.current = img; gambarPratinjau() }
    img.src = draft.imageDataUrl
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.imageDataUrl])

  const produk = {
    brand: draft.brand, name: draft.name, tagline: draft.tagline,
    description: draft.description, features: draft.features, price: draft.price, cta: draft.cta,
  }
  const naskah = { hook: draft.hook, body: draft.body, cta: draft.scriptCta }

  const uploadFoto = (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { toast('File harus gambar', 'error'); return }
    if (file.size > 10 * 1024 * 1024) { toast('Foto maksimal 10MB', 'error'); return }
    const reader = new FileReader()
    reader.onload = () => ubah({ imageDataUrl: String(reader.result || '') })
    reader.onerror = () => toast('Foto gagal dibaca', 'error')
    reader.readAsDataURL(file)
  }

  // Naskah AI lewat relay Gemini existing (pola AffiliateAutomation).
  const buatNaskah = async () => {
    if (!token) { toast('Sesi berakhir — login ulang', 'error'); return }
    if (!draft.name.trim()) { toast('Isi nama produk dulu', 'error'); return }
    setBusy('naskah')
    try {
      const schema = {
        type: 'OBJECT',
        properties: { hook: { type: 'STRING' }, body: { type: 'STRING' }, cta: { type: 'STRING' } },
        required: ['hook', 'body', 'cta'],
      }
      const prompt = [
        `Buat naskah video promosi produk ${draft.duration} detik dalam Bahasa Indonesia.`,
        `Brand: ${draft.brand || '-'}. Produk: ${draft.name}. Tagline: ${draft.tagline || '-'}.`,
        `Deskripsi: ${draft.description || '-'}. Fitur:\n${draft.features || '-'}`,
        `Harga/promo: ${draft.price || '-'}. CTA yang diinginkan: ${draft.cta || '-'}.`,
        'hook 1 kalimat pendek, body maksimal 45 kata, cta 1 kalimat pendek.',
        'DILARANG membuat klaim di luar data di atas (manfaat, garansi, diskon, testimoni). Bahasa natural.',
      ].join('\n')
      const res = await fetch('/api/public/studio-ai/v1beta/models/gemini-3.1-flash-lite:generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          systemInstruction: { parts: [{ text: 'Kamu penulis naskah video promosi. Output JSON sesuai skema.' }] },
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.8 },
        }),
        signal: AbortSignal.timeout(90000),
      })
      const hasilJson = await res.json().catch(() => null)
      if (!res.ok) throw new Error(hasilJson?.error?.message || `Gemini HTTP ${res.status}`)
      const teks = (hasilJson.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || '').join('')
      const parsed = JSON.parse(teks)
      ubah({ hook: String(parsed.hook || ''), body: String(parsed.body || ''), scriptCta: String(parsed.cta || '') })
      toast('Naskah AI jadi — bisa diedit', 'success')
    } catch (e: any) { toast(e?.message || 'Buat naskah gagal', 'error') }
    finally { setBusy('') }
  }

  // Narator lewat /api/tts existing (pola HealthAnimPage).
  const buatAudioNarator = async (): Promise<Blob | null> => {
    const teks = teksNarasiAutoMotion(naskah)
    if (!draft.pakaiNarator || !teks) return null
    const res = await fetch('/api/tts', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: teks.slice(0, 2500), voice: draft.voice, delivery: 'natural' }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      const kode = String(data?.error || '')
      if (res.status === 429 || kode === 'tts_quota' || kode === 'rate_limited') throw new Error('Kuota narator sedang penuh. Tunggu sebentar lalu ulangi.')
      if (res.status === 503 || kode === 'tts_not_configured') throw new Error('Kunci Gemini server untuk narator belum diisi admin.')
      throw new Error('Narator gagal dibuat. Matikan narator atau coba lagi.')
    }
    const blob = await res.blob()
    if (!blob.size) throw new Error('Audio narator kosong.')
    return blob
  }

  const gambarScene = (ctx: CanvasRenderingContext2D, scene: AutoMotionScene, tScene: number, w: number, h: number) => {
    const gaya = gayaAutoMotion(draft.styleId)
    const grad = ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, gaya.bg); grad.addColorStop(1, gaya.bg2)
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h)
    // Dekorasi lingkaran aksen bergerak pelan.
    ctx.globalAlpha = 0.18; ctx.fillStyle = gaya.accent
    const r = Math.min(w, h) * 0.42
    ctx.beginPath(); ctx.arc(w * 0.88, h * 0.1 + Math.sin(tScene * 2) * 18, r, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(w * 0.05, h * 0.92, r * 0.7, 0, Math.PI * 2); ctx.fill()
    ctx.globalAlpha = 1

    const pad = w * 0.08
    const masuk = Math.min(1, tScene / 0.45)
    const geser = (1 - masuk) * 60
    ctx.globalAlpha = masuk

    if (draft.brand.trim()) {
      ctx.fillStyle = gaya.badge
      const label = draft.brand.trim().toUpperCase()
      ctx.font = `700 ${Math.round(w * 0.032)}px system-ui, sans-serif`
      const lebarBadge = ctx.measureText(label).width + pad * 0.7
      ctx.beginPath(); ctx.roundRect(pad, pad * 0.7, lebarBadge, w * 0.062, w * 0.031); ctx.fill()
      ctx.fillStyle = gaya.accent; ctx.textBaseline = 'middle'
      ctx.fillText(label, pad + pad * 0.35, pad * 0.7 + w * 0.032)
    }

    // Foto produk di tengah-atas dengan zoom pelan.
    const img = gambarRef.current
    const areaFotoH = h * (h > w ? 0.4 : 0.48)
    if (img && img.naturalWidth) {
      const zoom = 1 + tScene * 0.012
      const skala = Math.max((w - pad * 2) / img.naturalWidth, areaFotoH / img.naturalHeight) * zoom
      const iw = img.naturalWidth * skala, ih = img.naturalHeight * skala
      ctx.save()
      ctx.beginPath(); ctx.roundRect(pad, h * 0.14, w - pad * 2, areaFotoH, 36); ctx.clip()
      ctx.drawImage(img, (w - iw) / 2, h * 0.14 + (areaFotoH - ih) / 2, iw, ih)
      ctx.restore()
    }

    const yTeks = h * 0.14 + areaFotoH + h * 0.045 + geser
    ctx.textBaseline = 'top'
    ctx.fillStyle = gaya.accent
    ctx.font = `800 ${Math.round(w * 0.028)}px system-ui, sans-serif`
    ctx.fillText(scene.kind === 'hook' ? 'KENALAN DULU' : scene.kind === 'fitur' ? 'KEUNGGULAN' : 'JANGAN SAMPAI KEHABISAN', pad, yTeks)

    ctx.fillStyle = gaya.text
    ctx.font = `800 ${Math.round(w * (scene.kind === 'harga' ? 0.075 : 0.058))}px system-ui, sans-serif`
    let y = yTeks + w * 0.045
    for (const baris of bungkusTeks(ctx, scene.title, w - pad * 2).slice(0, 3)) {
      ctx.fillText(baris, pad, y); y += w * (scene.kind === 'harga' ? 0.088 : 0.07)
    }
    ctx.fillStyle = gaya.muted
    ctx.font = `500 ${Math.round(w * 0.034)}px system-ui, sans-serif`
    y += w * 0.015
    for (const baris of bungkusTeks(ctx, scene.body, w - pad * 2).slice(0, 7)) {
      ctx.fillText(baris, pad, y); y += w * 0.047
    }
    ctx.globalAlpha = 1
  }

  const gambarPratinjau = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const fmt = formatAutoMotion(draft.formatId)
    canvas.width = fmt.width; canvas.height = fmt.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scenes = buatSceneAutoMotion(produk, naskah, draft.duration)
    gambarScene(ctx, scenes[0], 1, fmt.width, fmt.height)
  }

  useEffect(() => { if (busy !== 'render') gambarPratinjau() })
  // Pratinjau digambar ulang tiap render form berubah (murah, satu frame).

  const renderVideo = async () => {
    if (busy) return
    if (!draft.name.trim()) { toast('Isi nama produk dulu', 'error'); return }
    if (typeof MediaRecorder === 'undefined') { toast('Browser ini tidak mendukung perekaman video (MediaRecorder)', 'error'); return }
    const canvas = canvasRef.current
    if (!canvas) return
    const fmt = formatAutoMotion(draft.formatId)
    canvas.width = fmt.width; canvas.height = fmt.height
    const ctx = canvas.getContext('2d')
    if (!ctx) { toast('Canvas tidak tersedia', 'error'); return }
    const scenes = buatSceneAutoMotion(produk, naskah, draft.duration)
    const taskId = startGenerationTask({ page: 'auto-motion-v2', model: 'AUTO Motion V2', prompt: draft.name, provider: 'browser' })
    setBusy('render'); setProgres(0); setHasil(null)
    let audioCtx: AudioContext | null = null
    try {
      const audioBlob = await buatAudioNarator()
      const stream = canvas.captureStream(30)
      let audioEl: HTMLAudioElement | null = null
      if (audioBlob) {
        audioCtx = new AudioContext()
        const tujuan = audioCtx.createMediaStreamDestination()
        audioEl = new Audio(URL.createObjectURL(audioBlob))
        await new Promise<void>((resolve) => { audioEl!.onloadedmetadata = () => resolve(); audioEl!.onerror = () => resolve() })
        if (audioEl.duration && Number.isFinite(audioEl.duration)) {
          audioEl.playbackRate = Math.min(1.4, Math.max(0.7, audioEl.duration / draft.duration))
        }
        audioCtx.createMediaElementSource(audioEl).connect(tujuan)
        tujuan.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
      }
      const kandidat = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      const mime = kandidat.find((m) => MediaRecorder.isTypeSupported(m)) || ''
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined)
      const potongan: Blob[] = []
      recorder.ondataavailable = (e) => { if (e.data.size) potongan.push(e.data) }
      const selesai = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(potongan, { type: recorder.mimeType || mime || 'video/webm' }))
      })
      recorder.start(250)
      if (audioEl) await audioEl.play().catch(() => {})
      const mulai = performance.now()
      await new Promise<void>((resolve, reject) => {
        const langkah = () => {
          try { throwIfGenerationStopped(taskId) } catch (e) { reject(e); return }
          const t = (performance.now() - mulai) / 1000
          if (t >= draft.duration) { resolve(); return }
          const scene = scenes.find((s) => t >= s.start && t < s.end) || scenes[scenes.length - 1]
          gambarScene(ctx, scene, t - scene.start, fmt.width, fmt.height)
          setProgres(Math.round((t / draft.duration) * 100))
          requestAnimationFrame(langkah)
        }
        requestAnimationFrame(langkah)
      })
      recorder.stop()
      if (audioEl) audioEl.pause()
      const blob = await selesai
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm'
      setHasil({ url: URL.createObjectURL(blob), format: ext.toUpperCase(), ext })
      setProgres(100)
      toast(`Render selesai (${ext.toUpperCase()})`, 'success')
    } catch (e: any) {
      toast(e instanceof GenerationStoppedError ? 'Render dihentikan paksa lewat Settings (End Task)' : (e?.message || 'Render gagal'), 'error')
    } finally {
      if (audioCtx) void audioCtx.close().catch(() => {})
      removeActiveTask(taskId); setBusy('')
    }
  }

  return (
    <PageContent>
      <PageHeader eyebrow="ARKX AUTO MOTION V2" title="AUTO" highlight="Motion V2"
        desc="Rebuild tahap 1: gaya produk + naskah AI + narator, render langsung di browser kamu. Versi lama tetap tersedia." />
      <p className="mb-4 text-sm">
        <Link to="/generate/auto-motion" className="text-primary underline">Buka versi lama</Link>
        <span className="text-muted-foreground"> — editor 55 gaya yang sekarang masih jadi menu utama.</span>
      </p>

      <div className="grid lg:grid-cols-2 gap-4">
        <div>
          <Section title="1. Info produk" className="mb-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div><Label>Nama brand</Label><Input value={draft.brand} onChange={(e) => ubah({ brand: e.target.value })} /></div>
              <div><Label>Nama produk *</Label><Input value={draft.name} onChange={(e) => ubah({ name: e.target.value })} /></div>
              <div className="sm:col-span-2"><Label>Tagline</Label><Input value={draft.tagline} onChange={(e) => ubah({ tagline: e.target.value })} /></div>
              <div className="sm:col-span-2"><Label>Deskripsi singkat</Label><textarea className={inputCls} rows={2} value={draft.description} onChange={(e) => ubah({ description: e.target.value })} /></div>
              <div className="sm:col-span-2"><Label>Fitur / keunggulan (1 per baris)</Label><textarea className={inputCls} rows={3} value={draft.features} onChange={(e) => ubah({ features: e.target.value })} /></div>
              <div><Label>Harga / promo</Label><Input value={draft.price} onChange={(e) => ubah({ price: e.target.value })} placeholder="Rp99.000" /></div>
              <div><Label>Ajakan / CTA</Label><Input value={draft.cta} onChange={(e) => ubah({ cta: e.target.value })} placeholder="Klik keranjang kuning" /></div>
              <div className="sm:col-span-2">
                <Label>Foto produk</Label>
                <label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                  <ImagePlus className="h-4 w-4" /> Upload foto produk
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => { uploadFoto(e.target.files?.[0]); e.target.value = '' }} />
                </label>
                {draft.imageDataUrl && <img src={draft.imageDataUrl} alt="Preview produk" className="mt-2 h-28 rounded-lg object-cover" />}
              </div>
            </div>
          </Section>

          <Section title="2. Gaya, format, durasi" className="mb-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {AUTO_MOTION_STYLES.map((s) => (
                <button key={s.id} onClick={() => ubah({ styleId: s.id })}
                  className={`rounded-lg border p-2 text-left ${draft.styleId === s.id ? 'border-primary' : 'border-border'}`}
                  style={{ background: `linear-gradient(135deg, ${s.bg}, ${s.bg2})`, color: s.text }}>
                  <span className="block h-2 w-8 rounded" style={{ background: s.accent }} />
                  <span className="mt-2 block text-xs font-semibold">{s.label}</span>
                </button>
              ))}
            </div>
            <div className="grid sm:grid-cols-2 gap-3 mt-3">
              <div><Label>Format</Label>
                <select className={inputCls} value={draft.formatId} onChange={(e) => ubah({ formatId: e.target.value })}>
                  {AUTO_MOTION_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select></div>
              <div><Label>Durasi</Label>
                <select className={inputCls} value={draft.duration} onChange={(e) => ubah({ duration: Number(e.target.value) })}>
                  {AUTO_MOTION_DURATIONS.map((d) => <option key={d} value={d}>{d} detik</option>)}
                </select></div>
            </div>
          </Section>

          <Section title="3. Naskah & narator" className="mb-4">
            <Button onClick={buatNaskah} disabled={busy === 'naskah'}>
              {busy === 'naskah' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Buat naskah AI
            </Button>
            <div className="grid gap-3 mt-3">
              <div><Label>Hook</Label><Input value={draft.hook} onChange={(e) => ubah({ hook: e.target.value })} /></div>
              <div><Label>Isi / body</Label><textarea className={inputCls} rows={3} value={draft.body} onChange={(e) => ubah({ body: e.target.value })} /></div>
              <div><Label>CTA penutup</Label><Input value={draft.scriptCta} onChange={(e) => ubah({ scriptCta: e.target.value })} /></div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.pakaiNarator} onChange={(e) => ubah({ pakaiNarator: e.target.checked })} />
                Pakai suara narator AI
              </label>
              {draft.pakaiNarator && (
                <div><Label>Suara narator</Label>
                  <select className={inputCls} value={draft.voice} onChange={(e) => ubah({ voice: e.target.value as NarasiVoiceId })}>
                    {NARASI_VOICE_OPTIONS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select></div>
              )}
            </div>
          </Section>
        </div>

        <div>
          <Section title="4. Pratinjau & render" className="mb-4">
            <canvas ref={canvasRef} className="mx-auto w-full max-w-[360px] rounded-xl border border-border bg-black"
              style={{ aspectRatio: draft.formatId.replace(':', ' / ') }} />
            <p className="text-xs text-muted-foreground mt-2">
              Render berjalan real-time selama durasi video di browser kamu (tidak membebani server).
              Format hasil mengikuti dukungan browser: MP4 bila didukung, selain itu WebM.
              Pindah menu tidak membatalkan render; stop paksa lewat Settings → End Task.
            </p>
            <Button className="mt-3" onClick={renderVideo} disabled={busy === 'render'}>
              {busy === 'render' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
              {busy === 'render' ? `Merender… ${progres}%` : 'Render Video'}
            </Button>
            {busy === 'render' && (
              <div className="mt-3 h-2 rounded bg-secondary overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${progres}%` }} />
              </div>
            )}
            {hasil && (
              <div className="mt-4">
                <video src={hasil.url} controls className="mx-auto w-full max-w-[360px] rounded-xl border border-border" />
                <a href={hasil.url} download={`arkx-auto-motion-v2.${hasil.ext}`}
                  className="mt-3 inline-flex items-center gap-2 text-sm text-primary underline">
                  <Download className="h-4 w-4" /> Download video ({hasil.format})
                </a>
              </div>
            )}
            {!hasil && busy !== 'render' && (
              <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Video className="h-4 w-4" /> Hasil render muncul di sini.</p>
            )}
          </Section>
        </div>
      </div>
    </PageContent>
  )
}
