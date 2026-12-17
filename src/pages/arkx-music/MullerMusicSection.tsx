// ─── Musik ARKX Muller (Lyria) ──────────────────────────────────────────────
// Model musik Muller (kind=audio, billing=per_song, sejak 2026-12-14) tinggal
// di halaman musik ini sebagai tab provider terpisah: katalog & harga per
// lagu dibaca live dari Muller, saldo yang dipotong wallet ARKX Muller
// (1 Kredit = Rp1), hasil MP3 lewat alur task Muller yang sama dengan
// halaman Muller lain. Prompt = gaya/suasana/bahasa/vokal; lirik sendiri,
// instrumental, dan 1 foto acuan suasana bersifat opsional.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Section, Button, Label, Select, Textarea, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { uploadBlobToCdn } from '@/lib/cdn'
import { addResult, persistResultToR2 } from '@/lib/backgroundTasks'
import {
  normalizeMullerModels, mullerKategori, mullerTersedia, mullerModeMeta,
  mullerHargaMulai, mullerTaskId, mullerBiaya,
  mullerModels, mullerCreateTask, pollMullerTask, mullerWallet, mullerDeduct, mullerRefund,
  MULLER_PROMPT_MAX, MULLER_LYRICS_MAX, type MullerModel,
} from '@/lib/muller'
import { Sparkles, Loader2, Download, Music, AlertTriangle, RefreshCw } from 'lucide-react'

interface TaskState {
  id: string
  status: 'processing' | 'success' | 'failed'
  url?: string
  error?: string
  progress?: string
  cost?: number
}

export default function MullerMusicSection() {
  const token = useAuthStore((s) => s.token)
  const [catalog, setCatalog] = useState<MullerModel[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [modelId, setModelId] = useState('')
  const model = useMemo(() => catalog.find((m) => m.id === modelId) || null, [catalog, modelId])
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [foto, setFoto] = useState<{ file: File; url: string } | null>(null)
  const [saldo, setSaldo] = useState<number | null>(null)
  const [dipotong, setDipotong] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [task, setTask] = useState<TaskState | null>(null)

  const muatKatalog = useCallback(async () => {
    if (!token) return
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      const data = await mullerModels('')
      const list = normalizeMullerModels(data).filter((m) => mullerTersedia(m) && mullerKategori(m) === 'musik')
      setCatalog(list)
      setModelId((prev) => (list.some((m) => m.id === prev) ? prev : list[0]?.id || ''))
    } catch (e: any) {
      setCatalogError(e?.message || 'Gagal memuat model musik Muller')
    } finally {
      setCatalogLoading(false)
    }
  }, [token])

  useEffect(() => { void muatKatalog() }, [muatKatalog])

  useEffect(() => {
    if (!token) return
    void mullerWallet(token).then((w) => setSaldo(Number(w.balance) || 0)).catch(() => setSaldo(null))
  }, [token])

  const harga = model ? mullerHargaMulai(model) : 0
  const durasiVarian = Number(model?.raw?.default_duration) || undefined

  const mulai = async () => {
    if (!token || busy || !model) return
    if (!prompt.trim()) { setError('Isi gaya lagu dulu (genre, suasana, bahasa, jenis vokal).'); return }
    if (prompt.trim().length > MULLER_PROMPT_MAX) { setError(`Gaya lagu maksimal ${MULLER_PROMPT_MAX.toLocaleString('id-ID')} karakter.`); return }
    if (!instrumental && lyrics.trim().length > MULLER_LYRICS_MAX) {
      setError(`Lirik maksimal ${MULLER_LYRICS_MAX.toLocaleString('id-ID')} karakter.`)
      return
    }
    setBusy(true)
    setError(null)
    setTask(null)
    let usageId: number | null = null
    try {
      let fotoUrl: string | undefined
      if (foto) {
        const up = await uploadBlobToCdn(foto.file, foto.file.name)
        if (!up?.ok || !up.url) throw new Error(up?.error || 'Upload foto gagal')
        fotoUrl = up.url
      }
      const mode = mullerModeMeta(model)?.mode || 'default'
      const body: Record<string, unknown> = {
        model: model.id,
        mode,
        prompt: prompt.trim(),
        send_to_telegram: false,
      }
      if (instrumental) body.instrumental = true
      else if (lyrics.trim()) body.lyrics = lyrics.trim()
      if (fotoUrl) body.images = [fotoUrl]

      const potong = await mullerDeduct(token, { model: model.id, mode, duration: durasiVarian })
      usageId = potong.usage_id
      setSaldo(potong.balance)
      setDipotong(potong.deducted)

      const data = await mullerCreateTask('', body, potong.usage_id)
      const id = mullerTaskId(data)
      if (!id) throw new Error('Muller tidak mengembalikan ID task')
      const biaya = mullerBiaya(data)
      setTask({ id, status: 'processing', cost: biaya.cost || potong.deducted || undefined })
      const { url } = await pollMullerTask(id, {
        timeoutMs: 25 * 60_000,
        onStatus: (text) => setTask((t) => (t ? { ...t, progress: text } : t)),
      })
      setTask({ id, status: 'success', url, cost: biaya.cost || potong.deducted || undefined })
      addResult({
        id: `arkx-music-muller-${id}`, url, prompt: prompt.trim().slice(0, 500),
        date: new Date().toISOString(), page: 'arkx-music', kind: 'audio',
        provider: 'muller', model: model.name || model.id,
      }, { notify: false })
      persistResultToR2(`arkx-music-muller-${id}`, url)
    } catch (e: any) {
      const gagalTerminal = !!(e as any)?.mullerRaw
      setTask((t) => (t ? { ...t, status: 'failed', error: e?.message || 'Gagal' } : { id: '-', status: 'failed', error: e?.message || 'Gagal' }))
      setError(gagalTerminal ? null : (e?.message || 'Gagal membuat lagu'))
      if (usageId) await mullerRefund(token, usageId)
    } finally {
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <Section>
        <EmptyState
          icon={<Music className="h-8 w-8" />}
          title="Masuk untuk memakai Musik ARKX Muller"
          description="Generate memakai saldo wallet ARKX Muller (harga live Muller per lagu). Masuk dulu, top up saldo, lalu kembali ke sini."
        />
      </Section>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      <div className="space-y-4 xl:col-span-5">
        <Section title="🎵 Lagu ARKX Muller (Lyria)" icon={<Sparkles className="h-4 w-4" />}>
          <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-surface/50 p-3 text-sm">
            <span className="text-muted-foreground">Saldo Muller (Kredit) <Link to="/topup/muller" className="ml-1 font-semibold text-primary hover:underline">Top Up</Link></span>
            <span className="text-right">
              <span className="block font-black tabular-nums">{saldo == null ? '—' : saldo.toLocaleString('id-ID')}</span>
              {dipotong != null && <span className="block text-[10px] font-medium text-muted-foreground">terakhir dipotong {dipotong.toLocaleString('id-ID')}</span>}
            </span>
          </div>

          {catalogLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat model musik…</p>}
          {catalogError && (
            <div className="flex items-center gap-2 text-xs text-destructive">
              <AlertTriangle className="h-3.5 w-3.5" /> {catalogError}
              <button type="button" onClick={() => void muatKatalog()} className="font-bold underline">Coba lagi</button>
            </div>
          )}
          {!catalogLoading && !catalogError && catalog.length === 0 && (
            <p className="text-sm text-muted-foreground">Model musik ARKX Muller sedang tidak tersedia — coba lagi nanti.</p>
          )}

          {catalog.length > 0 && (
            <>
              <Label htmlFor="muller-music-model">Model ({catalog.length} tersedia)</Label>
              <Select
                id="muller-music-model" className="mt-1.5" value={modelId} onChange={(e) => setModelId(e.target.value)}
                options={catalog.map((m) => {
                  const r = mullerHargaMulai(m)
                  return { value: m.id, label: `${m.name || m.id}${r ? ` — Rp ${r.toLocaleString('id-ID')}/lagu` : ''}` }
                })}
                disabled={busy}
              />
              {model?.raw?.description && (
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{String(model.raw.description)}</p>
              )}

              <div className="mt-4">
                <Label htmlFor="muller-music-prompt">Gaya lagu (wajib)</Label>
                <Textarea
                  id="muller-music-prompt" className="mt-1.5" rows={3} value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Contoh: pop akustik Indonesia, suasana hujan sore, vokal perempuan lembut, tempo pelan"
                  disabled={busy}
                />
                <div className="mt-1 text-[11px] text-muted-foreground">{prompt.trim().length.toLocaleString('id-ID')} / {MULLER_PROMPT_MAX.toLocaleString('id-ID')} karakter</div>
              </div>

              <div className="mt-3">
                <Label htmlFor="muller-music-lyrics">Lirik sendiri <span className="font-normal text-muted-foreground">(opsional — kosongkan agar AI menulis lirik)</span></Label>
                <Textarea
                  id="muller-music-lyrics" className="mt-1.5" rows={4} value={lyrics}
                  onChange={(e) => setLyrics(e.target.value)}
                  placeholder="Tempel lirik di sini, mis. dengan penanda [Verse] / [Chorus]..."
                  disabled={busy || instrumental}
                />
                <div className="mt-1 text-[11px] text-muted-foreground">{lyrics.trim().length.toLocaleString('id-ID')} / {MULLER_LYRICS_MAX.toLocaleString('id-ID')} karakter</div>
              </div>

              <label className="mt-3 flex items-center gap-2 text-sm cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={instrumental}
                  onChange={(e) => setInstrumental(e.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface-secondary"
                  disabled={busy}
                />
                Instrumental saja (tanpa vokal)
              </label>

              <div className="mt-4">
                <Label>Foto acuan suasana <span className="font-normal text-muted-foreground">(opsional, 1 foto)</span></Label>
                {foto ? (
                  <div className="relative mt-1.5 max-w-[240px] overflow-hidden rounded-xl border border-border">
                    <img src={foto.url} alt="Foto acuan suasana lagu" className="w-full" />
                    <div className="flex items-center gap-2 p-2 text-[11px] text-muted-foreground">
                      <span className="flex-1 truncate">{foto.file.name}</span>
                      <button type="button" onClick={() => setFoto(null)} className="font-semibold text-destructive hover:underline" disabled={busy}>Hapus</button>
                    </div>
                  </div>
                ) : (
                  <label className="mt-1.5 grid cursor-pointer place-items-center rounded-xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center transition hover:border-primary/60">
                    <div>
                      <div className="text-2xl">🖼️</div>
                      <div className="mt-1 text-sm">Tap untuk upload foto</div>
                      <div className="text-[11px] text-muted-foreground">Musik mengikuti suasana foto — JPG / PNG / WEBP</div>
                    </div>
                    <input
                      type="file" accept="image/*" hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) setFoto({ file: f, url: URL.createObjectURL(f) })
                        e.target.value = ''
                      }}
                    />
                  </label>
                )}
              </div>

              {error && (
                <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
                </div>
              )}

              <Button className="mt-4 w-full" onClick={() => void mulai()} disabled={busy || !model} loading={busy}>
                {busy ? 'Memproses di ARKX Muller…' : `Buat Lagu${harga ? ` — Rp ${harga.toLocaleString('id-ID')}/lagu` : ''}`}
              </Button>
            </>
          )}
        </Section>
      </div>

      <div className="xl:col-span-7">
        <Section title="Hasil" icon={<Music className="h-4 w-4" />}>
          {!task && (
            <EmptyState icon={<Music className="h-8 w-8" />} title="Belum ada hasil" description="Pilih model Lyria, tulis gaya lagu (lirik/instrumental/foto opsional), lalu Buat Lagu. Hasil MP3 dipantau otomatis di sini." />
          )}
          {task?.status === 'processing' && (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> {task.progress || 'Sedang diproses Muller…'}</p>
              <p className="text-[11px]">Task {task.id}</p>
              {task.cost != null && task.cost > 0 && <p className="text-[11px]">Biaya: {task.cost.toLocaleString('id-ID')} Kredit</p>}
            </div>
          )}
          {task?.status === 'failed' && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{task.error || 'Lagu gagal di provider. Saldo direfund otomatis bila sudah terpotong.'}</span>
            </div>
          )}
          {task?.status === 'success' && task.url && (
            <div className="space-y-3">
              <audio src={task.url} controls className="w-full" />
              <div className="flex flex-wrap items-center gap-2">
                <a href={task.url} target="_blank" rel="noreferrer" download className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:opacity-90">
                  <Download className="h-3.5 w-3.5" /> Unduh MP3
                </a>
                {task.cost != null && task.cost > 0 && <span className="text-[11px] text-muted-foreground">{task.cost.toLocaleString('id-ID')} Kredit</span>}
                <span className="text-[11px] text-muted-foreground">URL hasil Muller berlaku 7 hari — unduh sekarang. Hasil juga tersimpan di Hasil Saya.</span>
              </div>
            </div>
          )}
        </Section>
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <RefreshCw className="h-3 w-3" /> Jangan tutup halaman ini selama proses berjalan (lagu penuh bisa ±15 menit).
        </p>
      </div>
    </div>
  )
}
