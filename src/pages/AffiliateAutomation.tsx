import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  downloadNexabotResult, pollNexabotJob, runWithNexabotThrottleRetry,
  saveNexabotResult, submitNexabot, compressForApi,
} from '@/lib/nexabot'
import { chargeNexabotWallet, refundNexabotWallet } from '@/lib/nexabotWallet'
import { startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback'
import { Copy, Loader2, Megaphone, Plus, Sparkles, Trash2, Video } from 'lucide-react'

// ARKX Affiliate Automation (MVP): link produk -> campaign -> varian script
// (Gemini via relay studio-ai, pola HealthAnimPage) -> generate video per
// varian lewat jalur NexaBot existing (charge/poll/save sama seperti
// ARKX Animasi). Tanpa scraping marketplace; data produk diisi manual.

interface Product { id: number; url: string; marketplace: string; name: string; description: string; price: string; image_url: string; category: string; affiliate_url: string }
interface Campaign { id: number; product_id: number; name: string; audience: string; language: string; style: string; character_note: string; voice: string; product_name?: string; product_image_url?: string; variant_count?: number }
interface Variant { id: number; campaign_id: number; hook: string; script: string; cta: string; caption: string; hashtags: string; video_prompt: string; status: string; result_url: string; error: string }
interface Summary { products: number; campaigns: number; variants: number; done: number; failed: number; generating: number }

const STYLES = ['UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling']
const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm'

export default function AffiliateAutomationPage() {
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  const toast = useToastStore((s) => s.addToast)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [campaignId, setCampaignId] = useState<number | null>(null)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [count, setCount] = useState(5)
  const [produk, setProduk] = useState({ url: '', name: '', description: '', price: '', image_url: '', category: '', affiliate_url: '' })
  const [campaign, setCampaign] = useState({ product_id: '', name: '', audience: '', language: 'Indonesia', style: 'UGC Product', character_note: '', voice: '' })

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(`/api/affiliate-auto${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
    return data
  }, [token])

  const muat = useCallback(async () => {
    if (!token) return
    try {
      const [s, p, c] = await Promise.all([api('/summary'), api('/products'), api('/campaigns')])
      setSummary(s); setProducts(p.products); setCampaigns(c.campaigns)
    } catch (e: any) { toast(e.message, 'error') }
  }, [api, token, toast])

  useEffect(() => { void muat() }, [muat])

  const muatVarian = useCallback(async (id: number) => {
    setCampaignId(id)
    try { setVariants((await api(`/campaigns/${id}/variants`)).variants) }
    catch (e: any) { toast(e.message, 'error') }
  }, [api, toast])

  const simpanProduk = async () => {
    setBusy('produk')
    try {
      await api('/products', { method: 'POST', body: JSON.stringify(produk) })
      setProduk({ url: '', name: '', description: '', price: '', image_url: '', category: '', affiliate_url: '' })
      toast('Produk tersimpan', 'success'); await muat()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy('') }
  }

  const simpanCampaign = async () => {
    setBusy('campaign')
    try {
      const data = await api('/campaigns', { method: 'POST', body: JSON.stringify({ ...campaign, product_id: Number(campaign.product_id) }) })
      toast('Campaign tersimpan', 'success'); await muat(); await muatVarian(data.campaign.id)
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy('') }
  }

  // Script bulk via Gemini relay yang sama dengan ARKX Animasi.
  const generateScript = async () => {
    const camp = campaigns.find((c) => c.id === campaignId)
    const prod = products.find((p) => p.id === camp?.product_id)
    if (!camp || !prod || !token) return
    const jumlah = Math.min(30, Math.max(1, Math.floor(count) || 1))
    setBusy('script'); setStatus(`Membuat ${jumlah} varian script…`)
    try {
      const schema = {
        type: 'OBJECT',
        properties: {
          variants: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                hook: { type: 'STRING' }, script: { type: 'STRING' }, cta: { type: 'STRING' },
                caption: { type: 'STRING' }, hashtags: { type: 'STRING' }, video_prompt: { type: 'STRING' },
              },
              required: ['hook', 'script', 'cta', 'caption', 'hashtags', 'video_prompt'],
            },
          },
        },
        required: ['variants'],
      }
      const prompt = [
        `Buat ${jumlah} variasi konten affiliate gaya "${camp.style}" dalam bahasa ${camp.language}.`,
        `Produk: ${prod.name}. Deskripsi: ${prod.description || '-'}. Harga: ${prod.price || '-'}. Kategori: ${prod.category || '-'}.`,
        `Target audiens: ${camp.audience || 'umum'}. Catatan karakter: ${camp.character_note || '-'}.`,
        'Setiap varian: hook 1 kalimat, script voiceover maksimal 33 kata, cta, caption siap posting, hashtags (8-12, pisah spasi), video_prompt bahasa Inggris untuk video vertikal 9:16 yang menampilkan produk.',
        'DILARANG membuat klaim produk di luar data di atas (manfaat, garansi, diskon, testimoni). Bahasa natural, tiap varian berbeda sudutnya.',
      ].join('\n')
      const res = await fetch('/api/public/studio-ai/v1beta/models/gemini-3.1-flash-lite:generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          systemInstruction: { parts: [{ text: 'Kamu penulis konten affiliate. Output JSON sesuai skema.' }] },
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.8 },
        }),
        signal: AbortSignal.timeout(90000),
      })
      const hasil = await res.json().catch(() => null)
      if (!res.ok) throw new Error(hasil?.error?.message || `Gemini HTTP ${res.status}`)
      const teks = (hasil.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || '').join('')
      const parsed = JSON.parse(teks)
      const daftar = (Array.isArray(parsed.variants) ? parsed.variants : []).slice(0, jumlah)
      if (!daftar.length) throw new Error('AI tidak mengembalikan varian')
      await api(`/campaigns/${camp.id}/scripts`, { method: 'POST', body: JSON.stringify({ count: jumlah, style: camp.style, variants: daftar }) })
      toast(`${daftar.length} varian script tersimpan`, 'success')
      await muat(); await muatVarian(camp.id)
    } catch (e: any) { toast(e.message || 'Generate script gagal', 'error') }
    finally { setBusy(''); setStatus('') }
  }

  const patchVarian = async (v: Variant, patch: Partial<Variant>) => {
    const data = await api(`/variants/${v.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    setVariants((rows) => rows.map((r) => (r.id === v.id ? data.variant : r)))
    return data.variant as Variant
  }

  // Foto produk -> ingredient i2v (data URI). Gagal ambil (CORS/dll) -> t2v.
  const mediaProduk = async (imageUrl: string): Promise<string | undefined> => {
    if (!imageUrl) return undefined
    try {
      const res = await fetch(imageUrl)
      if (!res.ok) return undefined
      const blob = await res.blob()
      const file = new File([blob], 'produk.jpg', { type: blob.type || 'image/jpeg' })
      const kecil = await compressForApi(file)
      const buf = await kecil.arrayBuffer()
      let bin = ''
      new Uint8Array(buf).forEach((b) => { bin += String.fromCharCode(b) })
      return `data:image/jpeg;base64,${btoa(bin)}`
    } catch { return undefined }
  }

  // Generate satu varian: pola charge/submit/poll/save persis ARKX Animasi.
  const generateVideo = async (v: Variant) => {
    if (!token || busy) return
    const camp = campaigns.find((c) => c.id === v.campaign_id)
    const prod = products.find((p) => p.id === camp?.product_id)
    const admin = user?.role === 'admin'
    setBusy(`video-${v.id}`)
    const taskId = startGenerationTask({ page: 'affiliate-automation', model: 'Omni Flash 1.2', prompt: v.hook || v.video_prompt, provider: 'nexabot' })
    let tiket: number | null = null
    try {
      await patchVarian(v, { status: 'generating', error: '' })
      const media = await mediaProduk(prod?.image_url || '')
      if (!admin) {
        setStatus('Memotong saldo NexaBot…')
        const potong = await chargeNexabotWallet(token, media ? 'i2v' : 't2v')
        tiket = potong.usageId ?? null
      }
      const promptVideo = `${v.video_prompt}\nVoiceover script (spoken naturally): "${v.script}"`
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth, via) => {
          setStatus(`Mengirim video ke NexaBot (${via})…`)
          const submit = await runWithNexabotThrottleRetry(
            () => submitNexabot(
              { mode: media ? 'i2v' : 't2v', prompt: promptVideo, ratio: 2, resolution: 720, duration: 15, ...(media ? { media: [media] } : {}) },
              auth,
              { onRetry: ({ message, delayMs }) => setStatus(`${message} — submit diulang dalam ${Math.ceil(delayMs / 1000)}s…`) },
            ),
            { onThrottle: (s) => setStatus(`Server NexaBot dibatasi upstream — menunggu ${s}s…`) },
          )
          if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'NexaBot gagal membuat job video.')
          await pollNexabotJob(submit.jobId, auth, (msg) => setStatus(msg), {
            onRetry: ({ message, delayMs }) => setStatus(`${message} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s…`),
          })
          setStatus('Menyimpan video ke server…')
          const saved = await saveNexabotResult(submit.jobId, auth, `affiliate-auto-${submit.jobId}.mp4`)
          if (saved.ok && saved.url) return saved.url
          const unduh = await downloadNexabotResult(submit.jobId, auth)
          if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil video tidak bisa diunduh.')
          return unduh.url
        },
        { master: true, ticket: tiket, hooks: { log: (m, l) => console.log('[affiliate-auto]', l || 'info', m), notify: () => {} } },
      )
      await patchVarian(v, { status: 'done', result_url: url, error: '' })
      toast('Video varian selesai', 'success'); await muat()
    } catch (e: any) {
      if (tiket != null && !admin) await refundNexabotWallet(token, tiket).catch(() => null)
      await patchVarian(v, { status: 'failed', error: String(e?.message || e).slice(0, 500) }).catch(() => {})
      toast(e?.message || 'Generate video gagal', 'error'); await muat()
    } finally { removeActiveTask(taskId); setBusy(''); setStatus('') }
  }

  const salin = async (teks: string) => {
    await navigator.clipboard.writeText(teks).catch(() => {})
    toast('Caption tersalin', 'success')
  }

  return (
    <PageContent>
      <PageHeader eyebrow="ARKX AFFILIATE AUTOMATION" title="Affiliate" highlight="Automation"
        desc="Satu link produk menjadi banyak variasi video promosi: produk → campaign → script AI → generate video per varian." />
      {summary && (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4">
          {([['Produk', summary.products], ['Campaign', summary.campaigns], ['Varian', summary.variants],
            ['Selesai', summary.done], ['Gagal', summary.failed], ['Diproses', summary.generating]] as const).map(([label, n]) => (
            <div key={label} className="rounded-xl border border-border bg-secondary/30 p-3 text-center">
              <div className="text-xl font-bold">{n}</div><div className="text-xs text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
      )}
      {status && <p className="text-sm text-muted-foreground mb-3 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />{status}</p>}

      <Section title="1. Produk" className="mb-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>URL produk *</Label><Input value={produk.url} onChange={(e) => setProduk({ ...produk, url: e.target.value })} placeholder="https://shopee.co.id/…" /></div>
          <div><Label>Nama produk *</Label><Input value={produk.name} onChange={(e) => setProduk({ ...produk, name: e.target.value })} /></div>
          <div className="sm:col-span-2"><Label>Deskripsi</Label><textarea className={inputCls} rows={2} value={produk.description} onChange={(e) => setProduk({ ...produk, description: e.target.value })} /></div>
          <div><Label>Harga</Label><Input value={produk.price} onChange={(e) => setProduk({ ...produk, price: e.target.value })} placeholder="Rp99.000" /></div>
          <div><Label>Kategori</Label><Input value={produk.category} onChange={(e) => setProduk({ ...produk, category: e.target.value })} /></div>
          <div><Label>URL gambar produk</Label><Input value={produk.image_url} onChange={(e) => setProduk({ ...produk, image_url: e.target.value })} /></div>
          <div><Label>URL affiliate</Label><Input value={produk.affiliate_url} onChange={(e) => setProduk({ ...produk, affiliate_url: e.target.value })} /></div>
        </div>
        {produk.image_url && <img src={produk.image_url} alt="Preview produk" className="mt-3 h-28 rounded-lg object-cover" />}
        <p className="text-xs text-muted-foreground mt-2">Data diisi manual — sistem tidak mengambil data dari marketplace. Marketplace terdeteksi dari domain URL.</p>
        <Button className="mt-3" onClick={simpanProduk} disabled={busy === 'produk'}><Plus className="h-4 w-4" /> Simpan produk</Button>
        <div className="mt-4 space-y-2">
          {products.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-lg border border-border p-2">
              {p.image_url && <img src={p.image_url} alt="" className="h-10 w-10 rounded object-cover" />}
              <div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{p.name}</div>
                <div className="text-xs text-muted-foreground truncate">{p.marketplace} · {p.price || '-'} · {p.url}</div></div>
              <Button variant="ghost" size="sm" onClick={async () => { await api(`/products/${p.id}`, { method: 'DELETE' }); await muat() }}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
      </Section>

      <Section title="2. Campaign" className="mb-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>Produk</Label>
            <select className={inputCls} value={campaign.product_id} onChange={(e) => setCampaign({ ...campaign, product_id: e.target.value })}>
              <option value="">Pilih produk…</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
          <div><Label>Nama campaign *</Label><Input value={campaign.name} onChange={(e) => setCampaign({ ...campaign, name: e.target.value })} /></div>
          <div><Label>Target audiens</Label><Input value={campaign.audience} onChange={(e) => setCampaign({ ...campaign, audience: e.target.value })} /></div>
          <div><Label>Gaya konten</Label>
            <select className={inputCls} value={campaign.style} onChange={(e) => setCampaign({ ...campaign, style: e.target.value })}>
              {STYLES.map((s) => <option key={s}>{s}</option>)}
            </select></div>
          <div><Label>Bahasa</Label><Input value={campaign.language} onChange={(e) => setCampaign({ ...campaign, language: e.target.value })} /></div>
          <div><Label>Catatan karakter</Label><Input value={campaign.character_note} onChange={(e) => setCampaign({ ...campaign, character_note: e.target.value })} /></div>
        </div>
        <Button className="mt-3" onClick={simpanCampaign} disabled={busy === 'campaign'}><Plus className="h-4 w-4" /> Simpan campaign</Button>
        <div className="mt-4 space-y-2">
          {campaigns.map((c) => (
            <button key={c.id} onClick={() => muatVarian(c.id)}
              className={`w-full text-left rounded-lg border p-3 ${campaignId === c.id ? 'border-primary' : 'border-border'}`}>
              <span className="text-sm font-medium">{c.name}</span>
              <span className="text-xs text-muted-foreground"> · {c.product_name} · {c.style} · {c.variant_count ?? 0} varian</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="3. Varian script & video">
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div><Label>Jumlah varian (1-30)</Label>
            <Input type="number" min={1} max={30} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-28" /></div>
          <Button onClick={generateScript} disabled={!campaignId || busy === 'script'}>
            {busy === 'script' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate script AI
          </Button>
          {!campaignId && <span className="text-xs text-muted-foreground">Pilih campaign dulu.</span>}
        </div>
        <div className="space-y-3">
          {variants.map((v, i) => (
            <div key={v.id} className="rounded-xl border border-border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Megaphone className="h-4 w-4" /><span className="text-sm font-semibold">Varian {i + 1}</span>
                <Badge>{v.status}</Badge>
                <span className="flex-1" />
                <Button size="sm" variant="ghost" onClick={() => salin(`${v.caption}\n\n${v.hashtags}`)}><Copy className="h-4 w-4" /> Caption</Button>
                <Button size="sm" onClick={() => generateVideo(v)} disabled={!!busy}>
                  {busy === `video-${v.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} Generate video
                </Button>
              </div>
              <div><Label>Hook</Label><Input defaultValue={v.hook} onBlur={(e) => e.target.value !== v.hook && patchVarian(v, { hook: e.target.value })} /></div>
              <div><Label>Script voiceover</Label><textarea className={inputCls} rows={2} defaultValue={v.script} onBlur={(e) => e.target.value !== v.script && patchVarian(v, { script: e.target.value })} /></div>
              <div><Label>Caption</Label><textarea className={inputCls} rows={2} defaultValue={v.caption} onBlur={(e) => e.target.value !== v.caption && patchVarian(v, { caption: e.target.value })} /></div>
              <p className="text-xs text-muted-foreground">{v.hashtags}</p>
              {v.error && <p className="text-xs text-destructive">{v.error}</p>}
              {v.result_url && <video src={v.result_url} controls className="max-h-80 rounded-lg" />}
            </div>
          ))}
          {campaignId && variants.length === 0 && <p className="text-sm text-muted-foreground">Belum ada varian. Generate script AI untuk mulai.</p>}
        </div>
      </Section>
    </PageContent>
  )
}
