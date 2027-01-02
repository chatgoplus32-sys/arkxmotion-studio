import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, EmptyState, Input, Select, Button } from '@/components/ui'
import {
  AlertTriangle, AudioLines, BrainCircuit, CalendarDays, CheckCircle2, Clock3, Database, Download,
  Eraser, ExternalLink, Image as ImageIcon, Images, Layers, Loader2, Music, Play, RefreshCw,
  Search, Sparkles, Trash2, Video, X,
} from 'lucide-react'
import { getResults, removeResult, updateResult, persistResultToR2, GENERATION_PAGE_KIND, startGenerationTask, removeActiveTask, getGenerationSignal, type CompletedResult } from '@/lib/backgroundTasks'
import { downloadExternalViaProxy } from '@/lib/downloadExternal'
import { restoreMotionAudio } from '@/lib/motionAudio'
// Label jalur dari modul kecil (tanpa dependensi berat). Mesin watermark
// (chunk ~1 MB) diimpor dinamis di dalam handler klik, bukan saat halaman
// dimuat — galeri tidak butuh mesin itu sampai member menekan tombolnya.
import { cleanupPathLabel, type CleanupVia } from '@/lib/watermark-labels'
import { isLowConfidenceRejection } from '@/lib/watermark-engine'
import { fetchNexabotActivityResults } from '@/lib/nexabotActivityResults'
import { fetchHasilDihapus, hapusHasilServer, type RefHasilServer } from '@/lib/hasilSayaHapus'
import { petakanBatchAnimasiKeHasil } from '@/lib/animasiBatchHasil'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/lib/utils'

type AssetKind = 'image' | 'video' | 'audio'
type StoreId = 'results' | 'upscaler' | 'editimage' | 'createpulse' | 'dracin-server' | 'animasi-server' | 'nexabot-server'
type KindFilter = 'all' | AssetKind

interface AssetRef {
  store: StoreId
  id?: string
  url: string
}

interface AssetItem {
  key: string
  url: string
  kind: AssetKind
  title: string
  prompt: string
  source: string
  provider?: string
  model?: string
  ratio?: string
  duration?: number
  createdAt?: string
  // Scene Drama Cina yang belum terbukti bersih watermark: tampil
  // sebagai status "perlu finishing" (tanpa URL unduh), bukan hilang.
  perluFinishing?: boolean
  // Kartu status batch Animasi/Showcase (berjalan/gagal) dari server:
  // ketuk = buka/lanjutkan batch itu, bukan pratinjau file.
  statusBatch?: 'berjalan' | 'gagal'
  lanjutKe?: string
  refs: AssetRef[]
  order: number
}

interface AssetSeed extends Omit<AssetItem, 'key' | 'refs' | 'order'> {}

const RESULTS_PAGE_SOURCE: Record<CompletedResult['page'], string> = {
  motion: 'Motion Control',
  'image-to-video': 'Image to Video',
  upscaler: 'AI Upscaler',
  'edit-image': 'Edit Image',
  'song-cover': 'AI Song Cover',
  'video-upscaler': 'Video Upscaler',
  'virtual-tryon': 'Virtual Try-On',
  'travel-photo': 'Travel Photo',
  'h3-music-avatar': 'H3 Music Avatar',
  'ugc-storyboard': 'UGC Storyboard',
  'voice-over': 'Voice Over',
  'clone-voice': 'Clone Voice',
  'music-generator': 'Music Generator',
  'arkx-music': 'ARKX Music',
  'music-studio': 'AI Music Studio',
  'suno-music': 'Suno Music',
  'auto-content': 'Auto Content',
  'image-studio': 'Buat Gambar AI',
  'text-to-image': 'Image Generator',
  'clip-genius': 'Clip Genius',
  'video-edit': 'ARKX AUTO Studio',
  'upscale-video': 'Upscale Video',
  'lip-sync': 'Lip Sync',
  'arkx-health': 'ARKX Animasi',
  dracin: 'Drama Cina',
  'affiliate-automation': 'ARKX Affiliate Automation',
  clipper: 'AI Video Clipper',
  'watermark-remover': 'Watermark Remover',
  'metadata-cleaner': 'Metadata Cleaner',
  faceless: 'Video Faceless',
  'motion-grafis': 'Motion Grafis',
}

const UPSCALER_KEY = 'arkxmotion.upscaler.gallery'
const EDITIMAGE_KEY = 'arkxmotion.editimage.gallery'
const CREATEPULSE_KEY = 'createpulse.results'

const KIND_TABS: { id: KindFilter; label: string; icon: typeof Images }[] = [
  { id: 'all', label: 'Semua', icon: Layers },
  { id: 'video', label: 'Video', icon: Video },
  { id: 'image', label: 'Gambar', icon: ImageIcon },
  { id: 'audio', label: 'Audio', icon: Music },
]

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(?:$|[?#])/i
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)(?:$|[?#])/i

const KIND_ICON = { video: Video, image: ImageIcon, audio: Music }

function readArray(key: string): unknown[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isoDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const t = Date.parse(value)
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined
}

function normalizeCreatePulseUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url
  if (url.startsWith('/')) return `https://createpulse.online${url}`
  return url
}

function assetKey(url: string, id?: string): string {
  if (url.startsWith('blob:')) return `id:${id || url}`
  try {
    const parsed = new URL(url, window.location.origin)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return `url:${url}`
  }
}

function kindFromUrl(url: string): AssetKind {
  if (VIDEO_EXT.test(url)) return 'video'
  if (IMAGE_EXT.test(url)) return 'image'
  return 'image'
}

function mergeAsset(map: Map<string, AssetItem>, seed: AssetSeed, ref: AssetRef) {
  const key = assetKey(seed.url, ref.id)
  const current = map.get(key)
  if (!current) {
    map.set(key, { ...seed, key, refs: [ref], order: map.size })
    return
  }
  current.refs.push(ref)
  if (current.kind === 'image' && seed.kind === 'video') current.kind = 'video'
  if (!current.prompt && seed.prompt) current.prompt = seed.prompt
  if (!current.model && seed.model) current.model = seed.model
  if (!current.provider && seed.provider) current.provider = seed.provider
  if (!current.ratio && seed.ratio) current.ratio = seed.ratio
  if (current.duration === undefined && seed.duration !== undefined) current.duration = seed.duration
  if (!current.createdAt && seed.createdAt) current.createdAt = seed.createdAt
  if (!current.lanjutKe && seed.lanjutKe) current.lanjutKe = seed.lanjutKe
  if (!current.statusBatch && seed.statusBatch) current.statusBatch = seed.statusBatch
  if (seed.perluFinishing) current.perluFinishing = true
}

function collectAssets(): AssetItem[] {
  const map = new Map<string, AssetItem>()

  for (const result of getResults()) {
    if (!result?.url) continue
    const source = RESULTS_PAGE_SOURCE[result.page] || 'Generasi'
    const kind: AssetKind = result.kind || GENERATION_PAGE_KIND[result.page] || kindFromUrl(result.url)
    mergeAsset(map, {
      url: result.url,
      kind,
      title: str(result.model) || source,
      prompt: str(result.prompt) || '',
      source,
      provider: str(result.provider),
      model: str(result.model),
      ratio: str(result.ratio),
      duration: typeof result.duration === 'number' ? result.duration : undefined,
      createdAt: isoDate(result.date),
    }, { store: 'results', id: result.id, url: result.url })
  }

  for (const entry of readArray(UPSCALER_KEY)) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const url = str(item.url) || str(item.preview)
    if (!url || !/^https?:\/\//i.test(url)) continue
    const sourceName = str(item.sourceName)
    const provider = str(item.provider)
    const mode = str(item.mode)
    mergeAsset(map, {
      url,
      kind: 'image',
      title: sourceName || 'Upscale',
      prompt: [provider, mode].filter(Boolean).join(' · '),
      source: 'AI Upscaler',
      provider,
      model: mode,
      createdAt: isoDate(item.createdAt),
    }, { store: 'upscaler', id: str(item.id), url })
  }

  for (const entry of readArray(EDITIMAGE_KEY)) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const url = str(item.url)
    // Item blob: dari sesi lama sudah mati; hasil yang sama tetap tersedia
    // lewat arkxmotion_results yang URL-nya dipulihkan dari IndexedDB.
    if (!url || url.startsWith('blob:') || !(url.startsWith('http') || url.startsWith('/'))) continue
    mergeAsset(map, {
      url,
      kind: 'image',
      title: str(item.model) || 'Edit Image',
      prompt: str(item.prompt) || '',
      source: 'Edit Image',
      provider: str(item.provider),
      model: str(item.model),
      createdAt: isoDate(item.createdAt),
    }, { store: 'editimage', id: str(item.id), url })
  }

  for (const entry of readArray(CREATEPULSE_KEY)) {
    if (typeof entry !== 'string' || !entry) continue
    if (!(entry.startsWith('http') || entry.startsWith('/'))) continue
    const url = normalizeCreatePulseUrl(entry)
    mergeAsset(map, {
      url,
      kind: 'video',
      title: 'Image to Video',
      prompt: '',
      source: 'Image to Video',
    }, { store: 'createpulse', url: entry })
  }

  return [...map.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : NaN
    const tb = b.createdAt ? Date.parse(b.createdAt) : NaN
    const aValid = Number.isFinite(ta)
    const bValid = Number.isFinite(tb)
    if (aValid && bValid && ta !== tb) return tb - ta
    if (aValid && !bValid) return -1
    if (!aValid && bValid) return 1
    return a.order - b.order
  })
}

function timeAgo(iso?: string): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const diff = Math.max(0, Date.now() - t)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'baru saja'
  if (minutes < 60) return `${minutes}m lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}j lalu`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}h lalu`
  return new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

function fullDate(iso?: string): string {
  if (!iso) return 'Tidak tercatat'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'Tidak tercatat'
  return new Date(t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
}

function extensionFor(asset: AssetItem): string {
  try {
    const match = new URL(asset.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)
    if (match) return match[1].toLowerCase()
  } catch {}
  return asset.kind === 'video' ? 'mp4' : asset.kind === 'audio' ? 'mp3' : 'jpg'
}

function downloadName(asset: AssetItem): string {
  const slug = (asset.title || asset.source)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'hasil'
  const stamp = asset.createdAt
    ? new Date(asset.createdAt).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10)
  return `arkxmotion-${slug}-${stamp}.${extensionFor(asset)}`
}

function cleanName(asset: AssetItem): string {
  return `${downloadName(asset).replace(/\.[a-z0-9]+$/i, '')}-nowm.mp4`
}

/** Label jujur: dari jalur mana file bersih itu datang. */
function viaLabel(via: CleanupVia, frames: number): string {
  const count = frames > 0 ? ` — ${frames} frame` : ''
  return `🧽 Watermark dibersihkan lewat ${cleanupPathLabel(via)}${count}`
}

function filterStoredArray(key: string, predicate: (value: unknown) => boolean) {
  let parsed: unknown
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return
    parsed = JSON.parse(raw)
  } catch {
    return
  }
  if (!Array.isArray(parsed)) return
  try {
    localStorage.setItem(key, JSON.stringify(parsed.filter(predicate)))
  } catch {}
}

/**
 * Ambil bytes hasil. Host luar ada yang menjawab halaman HTML untuk URL
 * medianya (tmpfiles), jadi kalau response-nya bukan bytes, lewati relay
 * same-origin — proxy VPS satu-satunya host yang bisa dipakai browser.
 */
async function fetchAssetBlob(asset: AssetItem): Promise<Blob> {
  const res = await fetch(asset.url, { mode: 'cors' })
  const type = (res.headers.get('content-type') || '').toLowerCase()
  if (res.ok && !type.includes('text/html')) return res.blob()
  if (!/^https?:\/\//i.test(asset.url)) throw new Error(`HTTP ${res.status}`)
  const prox = await fetch(`/api/public/video-proxy?url=${encodeURIComponent(asset.url)}`)
  if (!prox.ok) throw new Error(`HTTP ${res.status}/${prox.status}`)
  return prox.blob()
}

function triggerDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000)
}

function StatCard({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: string; accent: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/50 p-3.5">
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', accent)}>{icon}</span>
      <div className="min-w-0">
        <div className="truncate font-display text-lg font-bold leading-tight">{value}</div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      </div>
    </div>
  )
}

export default function AssetsPage() {
  const navigate = useNavigate()
  const addToast = useToastStore((s) => s.addToast)
  const [assets, setAssets] = useState<AssetItem[]>(() => collectAssets())
  // Ref hasil server yang sudah dihapus pemiliknya (persisten di server).
  // Tanpa saringan ini item Drama Cina/antrean tampil lagi tiap refresh
  // walau tombol hapus bilang berhasil.
  const [dihapusServer, setDihapusServer] = useState<Set<string>>(() => new Set())
  const [menghapus, setMenghapus] = useState(false)
  useEffect(() => {
    let batal = false
    void fetchHasilDihapus().then((set) => { if (!batal) setDihapusServer(set) })
    return () => { batal = true }
  }, [])
  const assetsTampil = useMemo(
    () => assets.filter((a) => !(
      a.refs.length > 0
      && a.refs.every((r) => (r.store === 'nexabot-server' || r.store === 'dracin-server' || r.store === 'animasi-server')
        && r.id && dihapusServer.has(`${r.store}:${r.id}`))
    )),
    [assets, dihapusServer],
  )
  const [kind, setKind] = useState<KindFilter>('all')
  const [source, setSource] = useState('all')
  const [query, setQuery] = useState('')
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [broken, setBroken] = useState<Set<string>>(() => new Set())
  const [downloading, setDownloading] = useState<string | null>(null)
  const [fixing, setFixing] = useState<string | null>(null)
  const [fixStatus, setFixStatus] = useState('')
  const fixTargetRef = useRef<AssetItem | null>(null)
  const fixInputRef = useRef<HTMLInputElement>(null)
  // Bersih watermark video: satu job sekaligus — mesinnya satu halaman iframe
  // bersama, jadi dua video paralel akan saling menimpa.
  const [wmJob, setWmJob] = useState<{ key: string; stage: string; pct: number } | null>(null)
  const [wmRefused, setWmRefused] = useState<Set<string>>(() => new Set())
  const wmAbort = useRef<AbortController | null>(null)

  // Scene + gabungan Drama Cina hidup di server (animasi_batch), bukan
  // localStorage — dulu Hasil Saya tidak pernah memuatnya. Ambil dari
  // API batch dracin dan gabung; sync lokal tidak boleh menghapusnya.
  const sync = useCallback(() => {
    const lokal = collectAssets()
    setAssets((prev) => {
      const server = prev.filter((a) => a.refs.some((r) => r.store === 'dracin-server' || r.store === 'animasi-server' || r.store === 'nexabot-server'))
      const kunciLokal = new Set(lokal.map((a) => a.key))
      return [...server.filter((a) => !kunciLokal.has(a.key)), ...lokal]
    })
  }, [])

  // Daftar batch milik user dari server (Drama Cina / Animasi).
  // Token akses berotasi: segarkan dulu bila mepet, dan ulangi sekali
  // sesudah refresh bila server menjawab 401/403. Dulu fetch ini
  // memakai token mentah tanpa timeout dan kegagalan ditelan
  // diam-diam, jadi Hasil Saya bisa kosong tanpa sebab.
  const ambilBatchServer = useCallback(async (path: string): Promise<any[] | null> => {
    await useAuthStore.getState().refreshIfExpiring()
    const ambil = () => {
      const token = useAuthStore.getState().token || localStorage.getItem('arkxmotion_token')
      if (!token) return null
      return fetch(path, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      })
    }
    let res = await ambil()
    if (!res) return null
    if (res.status === 401 || res.status === 403) {
      if (await useAuthStore.getState().refresh()) res = await ambil()
      if (!res) return null
    }
    const data = await res.json().catch(() => null)
    if (!res.ok || !Array.isArray(data?.batches)) return null
    return data.batches
  }, [])

  useEffect(() => {
    let batal = false
    void (async () => {
      try {
        const batchesDracin = await ambilBatchServer('/api/dracin/batches')
        if (batal || !batchesDracin) return
        const data = { batches: batchesDracin }
        const map = new Map<string, AssetItem>()
        for (const batch of data.batches) {
          const judul = batch.input?.episode?.cerita?.judul || batch.input?.episode?.cerita?.title || 'Drama Cina'
          ;(batch.scenes || []).forEach((sc: any, i: number) => {
            const dibuat = isoDate(batch.updated_at?.replace(' ', 'T') + 'Z')
            if (sc.status === 'done' && sc.final_url) {
              mergeAsset(map, {
                url: sc.final_url, kind: 'video',
                title: `${judul} — Scene ${i + 1}`,
                prompt: sc.perlu_finishing_ulang ? 'Klaim bersih lama belum terverifikasi skor template — finishing ulang watermark di Drama Cina tanpa potong saldo baru.' : (batch.input?.scenes?.[i]?.voiceover || ''),
                source: 'Drama Cina', duration: 15,
                createdAt: dibuat,
              }, { store: 'dracin-server', id: `batch-${batch.id}-scene-${i}`, url: sc.final_url })
              return
            }
            // Belum terbukti bersih: server menyembunyikan final_url
            // berwatermark dan menandai scene error. Tampilkan sebagai
            // "perlu finishing" supaya member/admin tahu hasilnya ada
            // dan tinggal diselesaikan, bukan hilang diam-diam.
            if (sc.watermark_bersih === false && /belum terbukti bersih/.test(String(sc.error || ''))) {
              const pseudo = `dracin-finishing://batch-${batch.id}-scene-${i}`
              mergeAsset(map, {
                url: pseudo, kind: 'video',
                title: `${judul} — Scene ${i + 1}`,
                prompt: 'Perlu finishing — watermark belum terbukti bersih, selesaikan di Drama Cina tanpa potong saldo baru.',
                source: 'Drama Cina', duration: 15,
                createdAt: dibuat, perluFinishing: true,
              }, { store: 'dracin-server', id: `batch-${batch.id}-scene-${i}-finishing`, url: pseudo })
            }
          })
          if (batch.merged_url) {
            mergeAsset(map, {
              url: batch.merged_url, kind: 'video',
              title: `${judul} — Episode gabungan`,
              prompt: batch.merged_perlu_verifikasi ? 'Gabungan dari scene klaim-bersih lama belum terverifikasi — finishing ulang watermark di Drama Cina, gabungan dibuat ulang otomatis.' : '', source: 'Drama Cina',
              createdAt: isoDate(batch.updated_at?.replace(' ', 'T') + 'Z'),
            }, { store: 'dracin-server', id: `batch-${batch.id}-merged`, url: batch.merged_url })
          }
        }
        const server = [...map.values()]
        setAssets((prev) => {
          const kunciServer = new Set(server.map((a) => a.key))
          return [...server, ...prev.filter((a) => !kunciServer.has(a.key) && !a.refs.some((r) => r.store === 'dracin-server'))]
        })
      } catch { /* Hasil Saya lokal tetap tampil */ }
    })()
    return () => { batal = true }
  }, [])

  // Scene + gabungan + status batch ARKX Animasi/Product Showcase
  // hidup di server (API batch Animasi yang sama), bukan localStorage
  // perangkat ini — batch berjalan/gagal dan hasilnya tampil di sini
  // dan bisa dibuka/dilanjut dari perangkat lain (?batch=id).
  useEffect(() => {
    let batal = false
    void (async () => {
      try {
        const batches = await ambilBatchServer('/api/animasi/batches')
        if (batal || !batches) return
        const map = new Map<string, AssetItem>()
        for (const item of petakanBatchAnimasiKeHasil(batches)) {
          mergeAsset(map, {
            url: item.url, kind: 'video',
            title: item.title, prompt: item.prompt,
            source: item.source, duration: item.duration,
            createdAt: item.createdAt,
            perluFinishing: item.perluFinishing,
            statusBatch: item.statusBatch,
            lanjutKe: item.lanjutKe,
          }, { store: 'animasi-server', id: item.refId, url: item.url })
        }
        const server = [...map.values()]
        setAssets((prev) => {
          const kunciServer = new Set(server.map((a) => a.key))
          return [...server, ...prev.filter((a) => !kunciServer.has(a.key) && !a.refs.some((r) => r.store === 'animasi-server'))]
        })
      } catch { /* Hasil Saya lokal tetap tampil */ }
    })()
    return () => { batal = true }
  }, [ambilBatchServer])

  // Hasil job antrean global (Admin/member, semua model) hidup di server,
  // bukan localStorage — tanpa ini job selesai hanya tampil di Riwayat
  // Generate. Job lama yang sudah selesai ikut tampil karena activity
  // membaca riwayat job user dari DB, bukan data manual.
  useEffect(() => {
    let batal = false
    void (async () => {
      const hasilServer = await fetchNexabotActivityResults()
      if (batal || hasilServer.length === 0) return
      const map = new Map<string, AssetItem>()
      for (const r of hasilServer) {
        mergeAsset(map, {
          url: r.url, kind: r.kind,
          title: r.model, prompt: '',
          source: 'Antrean Server', provider: 'ARKX Nxbot', model: r.model,
          createdAt: r.createdAt,
        }, { store: 'nexabot-server', id: r.id, url: r.url })
      }
      const server = [...map.values()]
      setAssets((prev) => {
        const kunciServer = new Set(server.map((a) => a.key))
        const gabung = [...server, ...prev.filter((a) => !kunciServer.has(a.key) && !a.refs.some((r) => r.store === 'nexabot-server'))]
        return gabung.sort((a, b) => {
          const ta = a.createdAt ? Date.parse(a.createdAt) : NaN
          const tb = b.createdAt ? Date.parse(b.createdAt) : NaN
          if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
          if (Number.isFinite(ta) && !Number.isFinite(tb)) return -1
          if (!Number.isFinite(ta) && Number.isFinite(tb)) return 1
          return a.order - b.order
        })
      })
    })()
    return () => { batal = true }
  }, [])

  useEffect(() => {
    const onChange = () => sync()
    window.addEventListener('arkxmotion-tasks-changed', onChange)
    window.addEventListener('storage', onChange)
    window.addEventListener('focus', onChange)
    const interval = window.setInterval(sync, 10000)
    return () => {
      window.removeEventListener('arkxmotion-tasks-changed', onChange)
      window.removeEventListener('storage', onChange)
      window.removeEventListener('focus', onChange)
      window.clearInterval(interval)
    }
  }, [sync])

  // Job watermark TIDAK di-abort saat pindah menu/tab; halaman keep-alive dan
  // stop paksa hanya lewat Settings → End Task.

  useEffect(() => {
    if (!confirmKey) return
    const timer = window.setTimeout(() => setConfirmKey(null), 3500)
    return () => window.clearTimeout(timer)
  }, [confirmKey])

  const previewAsset = useMemo(
    () => (previewKey ? assetsTampil.find((a) => a.key === previewKey) || null : null),
    [assets, previewKey],
  )

  useEffect(() => {
    if (previewKey && !previewAsset) setPreviewKey(null)
  }, [previewAsset, previewKey])

  useEffect(() => {
    if (!previewAsset) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewKey(null)
    }
    document.addEventListener('keydown', onKeyDown)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [previewAsset])

  const counts = useMemo(() => ({
    all: assetsTampil.length,
    video: assetsTampil.filter((a) => a.kind === 'video').length,
    image: assetsTampil.filter((a) => a.kind === 'image').length,
    audio: assetsTampil.filter((a) => a.kind === 'audio').length,
  }), [assets])

  const sources = useMemo(
    () => Array.from(new Set(assetsTampil.map((a) => a.source))).sort((a, b) => a.localeCompare(b, 'id')),
    [assets],
  )

  const sourceOptions = useMemo(
    () => [{ value: 'all', label: 'Semua sumber' }, ...sources.map((s) => ({ value: s, label: s }))],
    [sources],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assetsTampil.filter((a) => {
      if (kind !== 'all' && a.kind !== kind) return false
      if (source !== 'all' && a.source !== source) return false
      if (!q) return true
      return [a.title, a.prompt, a.model, a.provider, a.source]
        .some((value) => value?.toLowerCase().includes(q))
    })
  }, [assetsTampil, kind, source, query])

  const hasFilter = kind !== 'all' || source !== 'all' || query.trim() !== ''
  const latestLabel = assetsTampil.find((a) => a.createdAt)?.createdAt

  const markBroken = useCallback((key: string) => {
    setBroken((prev) => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      return next
    })
  }, [])

  const resetFilters = () => {
    setKind('all')
    setSource('all')
    setQuery('')
  }

  const handleDownload = async (asset: AssetItem) => {
    if (downloading) return
    setDownloading(asset.key)
    try {
      // Unduhan streaming lewat proxy lebih dulu — buffer seluruh blob di
      // memori sering gagal diam-diam untuk video besar.
      if (/^https?:\/\//i.test(asset.url)) {
        const streamed = await downloadExternalViaProxy(asset.url, downloadName(asset))
        if (streamed) {
          addToast('Unduhan dimulai', 'success')
          return
        }
      }
      const blob = await fetchAssetBlob(asset)
      triggerDownload(blob, downloadName(asset))
      addToast('Unduhan dimulai', 'success')
    } catch {
      window.open(asset.url, '_blank', 'noopener,noreferrer')
      addToast('Tidak bisa unduh langsung — hasil dibuka di tab baru', 'warning')
    } finally {
      setDownloading(null)
    }
  }

  // ── Bersih watermark dari galeri ───────────────────────────────────
  // Kemampuan SAMA dengan halaman Watermark Remover (satu fungsi yang sama):
  // mesin AI resmi di iframe → fallback pipeline lokal per frame.
  const handleRemoveWatermark = async (asset: AssetItem) => {
    if (wmJob) return
    const taskId = startGenerationTask({ page: 'watermark-remover', model: 'Watermark Remover (Hasil)', provider: 'local' })
    const controller = new AbortController()
    wmAbort.current = controller
    getGenerationSignal(taskId)?.addEventListener('abort', () => controller.abort(), { once: true })
    const mark = (stage: string, pct: number) => setWmJob({ key: asset.key, stage, pct: Math.round(pct) })
    mark('Mengunduh video…', 0)
    // Unduh chunk mesin watermark paralel dengan unduhan video sumber.
    const watermarkMod = import('@/lib/auto-watermark')
    try {
      const blob = await fetchAssetBlob(asset)
      if (blob.size < 1024) throw new Error('Video sumber kosong')
      const file = new File([blob], downloadName(asset), { type: blob.type || 'video/mp4' })
      const { autoRemoveWatermarkFromVideo } = await watermarkMod
      const result = await autoRemoveWatermarkFromVideo(file, {
        onProgress: mark,
        onNotice: (message, tone) => addToast(message, tone),
        signal: controller.signal,
      })
      setWmRefused((prev) => {
        if (!result.engineRefused) {
          if (!prev.has(asset.key)) return prev
          const next = new Set(prev)
          next.delete(asset.key)
          return next
        }
        const next = new Set(prev)
        next.add(asset.key)
        return next
      })
      triggerDownload(result.blob, cleanName(asset))
      addToast(`${viaLabel(result.via, result.frames)} — video bersih diunduh`, 'success')
    } catch (err: any) {
      if (controller.signal.aborted) addToast('⏹️ Penghapusan watermark dihentikan — video tidak diubah.', 'info')
      else addToast(`Gagal hapus watermark: ${String(err?.message || err).slice(0, 120)}`, 'error')
    } finally {
      removeActiveTask(taskId)
      if (wmAbort.current === controller) wmAbort.current = null
      setWmJob(null)
    }
  }

  // Mesin menolak karena posisinya belum yakin. Ekspor paksa bisa lebih buruk
  // dari aslinya, jadi hanya jalan kalau member menekan tombolnya sendiri —
  // dan hasilnya murni mesin, tanpa diulang ke jalur lokal.
  const handleForceEngine = async (asset: AssetItem) => {
    if (wmJob) return
    const taskId = startGenerationTask({ page: 'watermark-remover', model: 'Watermark Remover (Hasil)', provider: 'local' })
    const controller = new AbortController()
    wmAbort.current = controller
    getGenerationSignal(taskId)?.addEventListener('abort', () => controller.abort(), { once: true })
    const mark = (stage: string, pct: number) => setWmJob({ key: asset.key, stage, pct: Math.round(pct) })
    mark('Mengunduh video…', 0)
    const watermarkMod = import('@/lib/auto-watermark')
    try {
      const blob = await fetchAssetBlob(asset)
      const file = new File([blob], downloadName(asset), { type: blob.type || 'video/mp4' })
      const { cleanVideoWatermarkWithEngine } = await watermarkMod
      const result = await cleanVideoWatermarkWithEngine(file, {
        allowLowConfidence: true,
        onProgress: mark,
        signal: controller.signal,
      })
      triggerDownload(result.blob, cleanName(asset))
      addToast(`🧽 Mesin AI memaksa ekspor (${result.frames ?? 0} frame) — video diunduh`, 'success')
    } catch (err: any) {
      if (controller.signal.aborted) addToast('⏹️ Mesin AI dihentikan — video tidak diubah.', 'info')
      else if (isLowConfidenceRejection(err)) addToast('Mesin AI tetap tidak yakin — tidak ada hasil dibuat.', 'warning')
      else addToast(`Mesin AI gagal: ${String(err?.message || err).slice(0, 120)}`, 'error')
    } finally {
      removeActiveTask(taskId)
      if (wmAbort.current === controller) wmAbort.current = null
      setWmJob(null)
    }
  }

  const refServerDari = (asset: AssetItem): RefHasilServer[] => asset.refs
    .filter((r): r is AssetRef & { store: RefHasilServer['sumber']; id: string } =>
      (r.store === 'nexabot-server' || r.store === 'dracin-server' || r.store === 'animasi-server') && !!r.id)
    .map((r) => ({ sumber: r.store, refId: r.id }))

  const hapusLokal = (asset: AssetItem) => {
    const removeUrls = new Set<string>([asset.url, ...asset.refs.map((r) => r.url)])

    for (const ref of asset.refs) {
      if (ref.store === 'results' && ref.id) removeResult(ref.id)
    }

    filterStoredArray(UPSCALER_KEY, (value) => {
      if (!value || typeof value !== 'object') return true
      const item = value as Record<string, unknown>
      const id = str(item.id)
      const url = str(item.url)
      const preview = str(item.preview)
      return !asset.refs.some((r) => r.store === 'upscaler' && ((r.id && id === r.id) || (url && removeUrls.has(url)) || (preview && removeUrls.has(preview))))
    })

    filterStoredArray(EDITIMAGE_KEY, (value) => {
      if (!value || typeof value !== 'object') return true
      const item = value as Record<string, unknown>
      const id = str(item.id)
      const url = str(item.url)
      return !asset.refs.some((r) => r.store === 'editimage' && ((r.id && id === r.id) || (url && removeUrls.has(url))))
    })

    filterStoredArray(CREATEPULSE_KEY, (value) => !(typeof value === 'string' && removeUrls.has(value)))

    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  }

  // Hapus satu hasil dari SEMUA sumbernya. Ref server ditandai terhapus
  // di server lebih dulu; bila server tidak mengonfirmasi, tidak ada
  // yang dihapus dan kegagalannya tampil jujur — bukan toast sukses
  // lalu hasil balik lagi sesudah refresh.
  const handleDelete = async (asset: AssetItem) => {
    if (menghapus) return
    const refs = refServerDari(asset)
    setMenghapus(true)
    try {
      const diterima = await hapusHasilServer(refs)
      if (diterima.size < refs.length) {
        addToast('Hasil server ini tidak bisa dihapus dari akunmu — tidak ada yang dihapus.', 'error')
        return
      }
      if (diterima.size > 0) {
        setDihapusServer((prev) => new Set([...prev, ...diterima]))
      }
      hapusLokal(asset)
      setPreviewKey(null)
      setConfirmKey(null)
      sync()
      addToast('Hasil dihapus', 'success')
    } catch (err: any) {
      addToast(`Gagal menghapus hasil: ${String(err?.message || err).slice(0, 120)}`, 'error')
    } finally {
      setMenghapus(false)
    }
  }

  const [confirmHapusSemua, setConfirmHapusSemua] = useState(false)
  useEffect(() => {
    if (!confirmHapusSemua) return
    const t = setTimeout(() => setConfirmHapusSemua(false), 4000)
    return () => clearTimeout(t)
  }, [confirmHapusSemua])

  const hapusSemuaFiltered = async () => {
    if (menghapus) return
    if (!confirmHapusSemua) {
      setConfirmHapusSemua(true)
      return
    }
    // Semua yang tampil sesuai filter, termasuk item server dan perlu
    // finishing — angka di tombol adalah janji yang harus ditepati.
    const targets = filtered
    const refs = targets.flatMap(refServerDari)
    setMenghapus(true)
    try {
      const diterima = await hapusHasilServer(refs)
      if (diterima.size > 0) {
        setDihapusServer((prev) => new Set([...prev, ...diterima]))
      }
      let terhapus = 0
      for (const a of targets) {
        // Item yang ref servernya ditolak tetap tampil; sisanya terhapus.
        if (!refServerDari(a).every((r) => diterima.has(`${r.sumber}:${r.refId}`))) continue
        hapusLokal(a)
        terhapus++
      }
      setPreviewKey(null)
      setConfirmKey(null)
      sync()
      if (terhapus === targets.length) {
        addToast(`${terhapus} hasil dihapus`, 'success')
      } else {
        addToast(`${terhapus} dari ${targets.length} hasil terhapus — sisanya tidak bisa dihapus dari akunmu.`, 'warning')
      }
    } catch (err: any) {
      addToast(`Gagal menghapus hasil: ${String(err?.message || err).slice(0, 120)}`, 'error')
    } finally {
      setMenghapus(false)
      setConfirmHapusSemua(false)
    }
  }

  const openInTab = (asset: AssetItem) => {
    window.open(asset.url, '_blank', 'noopener,noreferrer')
  }

  // Hasil Motion Control (ARKX SV labs S23 15 dtk) kerap keluar tanpa suara — tombol
  // ini menempel ulang audio dari video referensi yang di-upload member.
  const canFixAudio = (asset: AssetItem) =>
    asset.kind === 'video' && asset.source === 'Motion Control' && asset.refs.some((r) => r.store === 'results' && r.id)

  const triggerFixAudio = (asset: AssetItem) => {
    if (fixing) return
    fixTargetRef.current = asset
    fixInputRef.current?.click()
  }

  const handleFixAudioFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const target = fixTargetRef.current
    e.target.value = ''
    fixTargetRef.current = null
    if (!file || !target) return
    if (!/^video\//.test(file.type) && !/\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      addToast('Pilih file video referensi (mp4/mov/webm)', 'error')
      return
    }
    const resultRef = target.refs.find((r) => r.store === 'results' && r.id)
    if (!resultRef?.id) {
      addToast('Hasil ini tidak punya referensi lokal untuk diperbarui', 'error')
      return
    }
    setFixing(target.key)
    setFixStatus('Memeriksa audio video referensi...')
    try {
      const voiced = await restoreMotionAudio(target.url, file, {
        log: (msg) => setFixStatus(msg),
        status: (text) => setFixStatus(text),
      })
      if (voiced.url === target.url) {
        addToast('Tidak diubah — hasil sudah bersuara, atau video referensi tidak punya audio', 'warning')
      } else {
        updateResult(resultRef.id, { url: voiced.url })
        if (!voiced.selfHosted) persistResultToR2(resultRef.id, voiced.url)
        window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
        const next = collectAssets()
        setAssets(next)
        const updated = next.find((a) => a.refs.some((r) => r.store === 'results' && r.id === resultRef.id))
        if (updated && previewKey === target.key) setPreviewKey(updated.key)
        addToast('Audio referensi berhasil ditempel!', 'success')
      }
    } catch (err: any) {
      addToast(`Gagal menempel audio: ${err?.message || err}`, 'error')
    } finally {
      setFixing(null)
      setFixStatus('')
    }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="Utama"
        title="Hasil"
        highlight="Saya"
        desc="Semua video, gambar, dan audio yang sudah kamu buat — ketuk untuk melihat, lalu unduh dari sini."
        actions={(
          <Button onClick={() => navigate('/generate/image-to-video')}>
            <Sparkles className="h-4 w-4" />
            Buat Video Baru
          </Button>
        )}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard icon={<Layers className="h-4 w-4" />} label="Total hasil" value={String(counts.all)} accent="bg-primary/10 text-primary" />
        <StatCard icon={<Video className="h-4 w-4" />} label="Video" value={String(counts.video)} accent="bg-violet-500/10 text-violet-400" />
        <StatCard icon={<ImageIcon className="h-4 w-4" />} label="Gambar" value={String(counts.image)} accent="bg-emerald-500/10 text-emerald-400" />
        <StatCard icon={<Music className="h-4 w-4" />} label="Audio" value={String(counts.audio)} accent="bg-sky-500/10 text-sky-400" />
        <StatCard icon={<Clock3 className="h-4 w-4" />} label="Terakhir dibuat" value={timeAgo(latestLabel) || '—'} accent="bg-amber-500/10 text-amber-400" />
      </div>

      <Section>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Input
            leftIcon={<Search className="h-4 w-4" />}
            placeholder="Cari prompt, model, atau sumber..."
            aria-label="Cari hasil"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="lg:max-w-sm"
          />

          <div role="tablist" aria-label="Filter tipe hasil" className="flex items-center gap-1 self-start rounded-xl border border-border bg-background p-1">
            {KIND_TABS.map((tab) => {
              const Icon = tab.icon
              const active = kind === tab.id
              const count = tab.id === 'all' ? counts.all : counts[tab.id]
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setKind(tab.id)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                    active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  <span className={cn('rounded-full px-1 text-[10px] tabular-nums', active ? 'bg-primary/15' : 'bg-secondary')}>
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2 lg:ml-auto">
            <Select
              options={sourceOptions}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label="Filter sumber hasil"
              className="h-9 w-full sm:w-[170px]"
            />
            <Button
              variant="outline"
              onClick={hapusSemuaFiltered}
              disabled={filtered.length === 0 || menghapus}
              aria-label={confirmHapusSemua ? 'Konfirmasi hapus semua hasil sesuai filter' : 'Hapus semua hasil sesuai filter'}
              title={confirmHapusSemua ? 'Klik lagi untuk mengonfirmasi hapus semua' : 'Hapus semua hasil sesuai filter saat ini'}
              className={`min-h-[44px] shrink-0 px-3 text-xs font-semibold ${confirmHapusSemua ? 'border-destructive bg-destructive/15 text-destructive' : 'text-destructive hover:border-destructive/50'}`}
            >
              <Trash2 className="mr-1.5 h-4 w-4" />
              {menghapus ? 'Menghapus…' : confirmHapusSemua ? 'Yakin? Klik lagi' : `Hapus Semua (${filtered.length})`}
            </Button>
            <Button variant="outline" size="icon" onClick={sync} aria-label="Muat ulang hasil" title="Muat ulang" className="h-9 w-9 shrink-0">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
          <span>
            {filtered.length} dari {assetsTampil.length} hasil
            {hasFilter && ' setelah filter'}
          </span>
          {hasFilter && (
            <button type="button" onClick={resetFilters} className="font-medium text-primary hover:underline">
              Reset filter
            </button>
          )}
        </div>
      </Section>

      {assetsTampil.length === 0 ? (
        <Section>
          <EmptyState
            icon={<Database className="h-8 w-8" />}
            title="Belum ada hasil tersimpan"
            description="Kamu belum membuat apa pun. Buat video atau gambar pertamamu — hasilnya otomatis tersimpan di sini."
            action={(
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" className="min-h-[44px]" onClick={() => navigate('/generate/image-to-video')}>Gambar Jadi Video</Button>
                <Button size="sm" variant="outline" className="min-h-[44px]" onClick={() => navigate('/generate/image-studio')}>Buat Gambar AI</Button>
              </div>
            )}
          />
        </Section>
      ) : filtered.length === 0 ? (
        <Section>
          <EmptyState
            icon={<Search className="h-8 w-8" />}
            title="Tidak ada hasil yang cocok"
            description="Coba kata kunci lain atau reset filter untuk melihat semua hasil."
            action={<Button size="sm" variant="outline" onClick={resetFilters}>Reset filter</Button>}
          />
        </Section>
      ) : (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {filtered.map((asset) => {
            const KindIcon = KIND_ICON[asset.kind]
            const isBroken = broken.has(asset.key)
            const isConfirm = confirmKey === asset.key
            const wm = wmJob && wmJob.key === asset.key ? wmJob : null
            const wmNeedsForce = asset.kind === 'video' && wmRefused.has(asset.key)
            return (
              <li
                key={asset.key}
                className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card/60 transition duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/5"
              >
                <button
                  type="button"
                  onClick={() => asset.perluFinishing || asset.statusBatch
                    ? navigate(asset.lanjutKe || '/generate/dracin')
                    : setPreviewKey(asset.key)}
                  aria-label={asset.perluFinishing
                    ? `Selesaikan finishing ${asset.title} di ${asset.source}`
                    : asset.statusBatch
                      ? `Buka dan lanjutkan batch ${asset.title} di ${asset.source}`
                      : `Pratinjau ${asset.title}`}
                  className="relative block aspect-video w-full overflow-hidden bg-black/40 text-left"
                >
                  {asset.perluFinishing ? (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-amber-500/20 via-secondary to-background text-amber-500">
                      <AlertTriangle className="h-5 w-5" />
                      <span className="text-[10px] font-semibold">Perlu finishing</span>
                      <span className="px-2 text-center text-[10px] text-muted-foreground">Watermark belum terbukti bersih</span>
                    </span>
                  ) : asset.statusBatch ? (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-primary/15 via-secondary to-background text-primary">
                      {asset.statusBatch === 'berjalan'
                        ? <Loader2 className="h-5 w-5 animate-spin" />
                        : <AlertTriangle className="h-5 w-5" />}
                      <span className="text-[10px] font-semibold">
                        {asset.statusBatch === 'berjalan' ? 'Berjalan di server' : 'Belum selesai'}
                      </span>
                      <span className="px-2 text-center text-[10px] text-muted-foreground">Ketuk untuk membuka / melanjutkan</span>
                    </span>
                  ) : isBroken ? (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-secondary to-background text-muted-foreground">
                      <AlertTriangle className="h-5 w-5" />
                      <span className="text-[10px]">Media tidak tersedia</span>
                    </span>
                  ) : asset.kind === 'video' ? (
                    <video
                      src={`${asset.url}${asset.url.includes('#') ? '' : '#t=0.1'}`}
                      preload="metadata"
                      muted
                      playsInline
                      onError={() => markBroken(asset.key)}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                  ) : asset.kind === 'audio' ? (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-sky-500/20 via-secondary to-background text-sky-400">
                      <Music className="h-8 w-8" />
                      <span className="text-[10px] font-medium text-muted-foreground">Audio</span>
                    </span>
                  ) : (
                    <img
                      src={asset.url}
                      alt={asset.title}
                      loading="lazy"
                      onError={() => markBroken(asset.key)}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                  )}

                  <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
                    <KindIcon className="h-3 w-3" />
                    {asset.kind === 'video' ? 'Video' : asset.kind === 'audio' ? 'Audio' : 'Gambar'}
                  </span>
                  {asset.createdAt && (
                    <span className="absolute right-2 top-2 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white/80 backdrop-blur">
                      {timeAgo(asset.createdAt)}
                    </span>
                  )}
                  {asset.kind === 'video' && !isBroken && !asset.perluFinishing && !asset.statusBatch && (
                    <span className="pointer-events-none absolute inset-0 grid place-items-center">
                      <span className="grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm transition duration-200 group-hover:scale-110 group-hover:bg-primary group-hover:text-primary-foreground">
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      </span>
                    </span>
                  )}
                  {wm && (
                    <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-[10px] font-medium text-white backdrop-blur">
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                        <span className="truncate">{wm.stage}</span>
                        <span className="ml-auto tabular-nums">{wm.pct}%</span>
                      </span>
                      <span className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-white/20">
                        <span className="block h-full bg-primary transition-[width] duration-300" style={{ width: `${wm.pct}%` }} />
                      </span>
                    </span>
                  )}
                </button>

                <div className="flex flex-1 flex-col p-2.5">
                  <p className="truncate text-xs font-semibold" title={asset.title}>{asset.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={asset.prompt || asset.source}>
                    {asset.prompt || asset.source}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="truncate rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {asset.source}
                    </span>
                    {asset.provider && !asset.prompt && (
                      <span className="ml-auto truncate text-[10px] text-muted-foreground/70">{asset.provider}</span>
                    )}
                  </div>
                  <div className="mt-auto flex items-center justify-end gap-0.5 border-t border-border/60 pt-1.5">
                    {!asset.perluFinishing && !asset.statusBatch && canFixAudio(asset) && (
                      <button
                        type="button"
                        onClick={() => triggerFixAudio(asset)}
                        disabled={fixing !== null}
                        aria-label={`Perbaiki suara ${asset.title}`}
                        title="Perbaiki suara — upload video referensi"
                        className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60"
                      >
                        {fixing === asset.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AudioLines className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    {(asset.perluFinishing || asset.statusBatch) && (
                      <button
                        type="button"
                        onClick={() => navigate(asset.lanjutKe || '/generate/dracin')}
                        className="mr-auto min-h-[44px] rounded-lg bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-amber-500 transition hover:bg-amber-500/20"
                      >
                        {asset.perluFinishing
                          ? `Selesaikan di ${asset.source}`
                          : asset.statusBatch === 'berjalan'
                            ? `Pantau di ${asset.source}`
                            : `Lanjutkan di ${asset.source}`}
                      </button>
                    )}
                    {!asset.perluFinishing && !asset.statusBatch && asset.kind === 'video' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRemoveWatermark(asset)}
                          disabled={!!wmJob}
                          aria-label={`Hapus watermark ${asset.title} lalu unduh`}
                          title={wm ? 'Sedang membersihkan watermark…' : 'Hapus watermark lalu unduh video bersih'}
                          className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-amber-500/10 hover:text-amber-500 disabled:opacity-60"
                        >
                          {wm ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eraser className="h-3.5 w-3.5" />}
                        </button>
                        {wmNeedsForce && !wm && (
                          <button
                            type="button"
                            onClick={() => handleForceEngine(asset)}
                            aria-label={`Paksa mesin AI untuk ${asset.title}`}
                            title="Paksa mesin AI (deteksi longgar) — hasil bisa lebih buruk dari aslinya"
                            className="grid h-7 w-7 place-items-center rounded-lg text-amber-500/80 transition hover:bg-amber-500/10 hover:text-amber-500"
                          >
                            <BrainCircuit className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    )}
                    {!asset.perluFinishing && !asset.statusBatch && (<>
                    <button
                      type="button"
                      onClick={() => handleDownload(asset)}
                      disabled={downloading === asset.key}
                      aria-label={`Unduh ${asset.title}`}
                      title="Unduh"
                      className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60"
                    >
                      {downloading === asset.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openInTab(asset)}
                      aria-label={`Buka ${asset.title} di tab baru`}
                      title="Buka di tab baru"
                      className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isConfirm) handleDelete(asset)
                        else setConfirmKey(asset.key)
                      }}
                      onBlur={() => { if (isConfirm) setConfirmKey(null) }}
                      aria-label={isConfirm ? `Konfirmasi hapus ${asset.title}` : `Hapus ${asset.title}`}
                      title={isConfirm ? 'Klik lagi untuk hapus' : 'Hapus'}
                      className={cn(
                        'grid h-7 min-w-7 place-items-center rounded-lg px-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive',
                        isConfirm && 'bg-destructive/15 text-destructive',
                      )}
                    >
                      {isConfirm ? <span className="text-[10px] font-semibold">Hapus?</span> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                    </>)}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {previewAsset && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-6"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setPreviewKey(null) }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau ${previewAsset.title}`}
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl animate-fade-in sm:rounded-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                {previewAsset.kind === 'video' ? <Video className="h-4 w-4" /> : previewAsset.kind === 'audio' ? <Music className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{previewAsset.title}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {previewAsset.source} · {fullDate(previewAsset.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewKey(null)}
                aria-label="Tutup pratinjau"
                className="shrink-0 rounded-lg p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row">
              <div className="grid shrink-0 place-items-center bg-black p-2 lg:flex-1">
                {broken.has(previewAsset.key) ? (
                  <div className="flex min-h-[220px] w-full flex-col items-center justify-center gap-2 text-muted-foreground">
                    <AlertTriangle className="h-9 w-9" />
                    <p className="text-sm font-medium">Media tidak tersedia</p>
                    <p className="max-w-xs text-center text-[11px]">Tautan hasil mungkin sudah kedaluwarsa. Kamu masih bisa menghapusnya dari galeri.</p>
                  </div>
                ) : previewAsset.kind === 'video' ? (
                  <video
                    src={previewAsset.url}
                    controls
                    playsInline
                    onError={() => markBroken(previewAsset.key)}
                    className="max-h-[55vh] w-full rounded-lg bg-black object-contain lg:max-h-[70vh]"
                  />
                ) : previewAsset.kind === 'audio' ? (
                  <div className="flex w-full flex-col items-center justify-center gap-4 p-6">
                    <Music className="h-16 w-16 text-sky-400" />
                    <audio
                      src={previewAsset.url}
                      controls
                      onError={() => markBroken(previewAsset.key)}
                      className="w-full max-w-lg"
                    />
                  </div>
                ) : (
                  <img
                    src={previewAsset.url}
                    alt={previewAsset.title}
                    onError={() => markBroken(previewAsset.key)}
                    className="max-h-[55vh] w-full rounded-lg object-contain lg:max-h-[70vh]"
                  />
                )}
              </div>

              <aside className="w-full shrink-0 space-y-4 border-t border-border p-4 lg:w-80 lg:border-l lg:border-t-0">
                {previewAsset.prompt && (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Prompt</p>
                    <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-background/40 p-2.5 text-xs leading-relaxed text-foreground/90">
                      {previewAsset.prompt}
                    </p>
                  </div>
                )}

                <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-xl border border-border bg-background/40 p-3 text-[11px]">
                  <div>
                    <dt className="text-muted-foreground">Sumber</dt>
                    <dd className="mt-0.5 font-medium">{previewAsset.source}</dd>
                  </div>
                  {previewAsset.model && (
                    <div>
                      <dt className="text-muted-foreground">Model</dt>
                      <dd className="mt-0.5 truncate font-medium" title={previewAsset.model}>{previewAsset.model}</dd>
                    </div>
                  )}
                  {previewAsset.provider && (
                    <div>
                      <dt className="text-muted-foreground">Provider</dt>
                      <dd className="mt-0.5 truncate font-medium">{previewAsset.provider}</dd>
                    </div>
                  )}
                  {previewAsset.ratio && (
                    <div>
                      <dt className="text-muted-foreground">Rasio</dt>
                      <dd className="mt-0.5 font-medium">{previewAsset.ratio}</dd>
                    </div>
                  )}
                  {previewAsset.duration !== undefined && (
                    <div>
                      <dt className="text-muted-foreground">Durasi</dt>
                      <dd className="mt-0.5 font-medium">{previewAsset.duration} detik</dd>
                    </div>
                  )}
                  <div className="col-span-2 flex items-center gap-1.5 text-muted-foreground">
                    <CalendarDays className="h-3 w-3" />
                    {fullDate(previewAsset.createdAt)}
                  </div>
                </dl>

                <div className="flex flex-col gap-2">
                  {previewAsset.kind === 'video' && (
                    <>
                      <Button
                        variant="outline"
                        onClick={() => handleRemoveWatermark(previewAsset)}
                        loading={wmJob?.key === previewAsset.key}
                        disabled={!!wmJob && wmJob.key !== previewAsset.key}
                        className="border-amber-500/30 bg-amber-500/5 text-amber-500 hover:bg-amber-500/10 hover:text-amber-500"
                      >
                        {wmJob?.key !== previewAsset.key && <Eraser className="h-4 w-4" />}
                        {wmJob?.key === previewAsset.key
                          ? `${wmJob.stage} ${wmJob.pct}%`
                          : 'Hapus Watermark & Unduh'}
                      </Button>
                      {wmJob?.key === previewAsset.key && (
                        <span className="text-xs text-muted-foreground">Stop paksa: Settings → End Task</span>
                      )}
                      {wmRefused.has(previewAsset.key) && wmJob?.key !== previewAsset.key && (
                        <Button variant="outline" onClick={() => handleForceEngine(previewAsset)} title="Hasil bisa lebih buruk dari video asal">
                          <BrainCircuit className="h-4 w-4" />
                          Paksa Mesin AI (deteksi longgar)
                        </Button>
                      )}
                    </>
                  )}
                  <Button onClick={() => handleDownload(previewAsset)} loading={downloading === previewAsset.key}>
                    {downloading !== previewAsset.key && <Download className="h-4 w-4" />}
                    Unduh
                  </Button>
                  <Button variant="outline" onClick={() => openInTab(previewAsset)}>
                    <ExternalLink className="h-4 w-4" />
                    Buka di tab baru
                  </Button>
                  {canFixAudio(previewAsset) && (
                    <Button
                      variant="outline"
                      onClick={() => triggerFixAudio(previewAsset)}
                      disabled={fixing !== null}
                      loading={fixing === previewAsset.key}
                    >
                      <AudioLines className="h-4 w-4" />
                      Perbaiki Suara
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => handleDelete(previewAsset)}
                    className="border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                    Hapus hasil
                  </Button>
                </div>

                {!broken.has(previewAsset.key) && (
                  <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                    Hasil tersimpan di perangkat ini
                  </p>
                )}
              </aside>
            </div>
          </div>
        </div>
      )}

      <input
        ref={fixInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.mov,.webm,.m4v"
        className="hidden"
        onChange={handleFixAudioFile}
      />

      {fixing && (
        <div className="fixed bottom-[calc(56px+env(safe-area-inset-bottom)+16px)] left-1/2 z-[90] flex w-[min(92vw,26rem)] -translate-x-1/2 items-center gap-3 rounded-2xl border border-primary/30 bg-card/95 px-4 py-3 shadow-2xl backdrop-blur lg:bottom-4">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          <div className="min-w-0">
            <p className="text-xs font-semibold">Menempel audio referensi...</p>
            <p className="truncate text-[11px] text-muted-foreground">{fixStatus}</p>
          </div>
        </div>
      )}
    </PageContent>
  )
}
