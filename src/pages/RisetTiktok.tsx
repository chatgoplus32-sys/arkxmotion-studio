// ─── Riset TikTok Shop (ARKX Muller × Kalodata) ─────────────────────────────
// Data penjualan TikTok Shop Indonesia lewat Open API Muller (/research/*):
// produk, kreator, video, live, toko, dan peringkat kategori. Berbayar
// 300 Kredit per ambil data baru (wallet ARKX Muller, harga live Muller);
// permintaan sama di hari yang sama gratis dari Muller — potongan dikembalikan
// otomatis bila jawaban dinyatakan gratis/kosong/gagal.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select, EmptyState } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { mullerResearch, mullerResearchDeduct, mullerWallet, mullerRefund } from '@/lib/muller'
import { Search, Loader2, AlertTriangle, ExternalLink, ChevronLeft, ChevronRight, TrendingUp, X } from 'lucide-react'
import { AFFILIATE_AUTOMATION_ENABLED } from '@/lib/featureFlags'

type TabId = 'produk' | 'kreator' | 'video' | 'live' | 'toko' | 'kategori'

const TAB_LABEL: Record<TabId, string> = {
  produk: 'Produk', kreator: 'Kreator', video: 'Video', live: 'Live', toko: 'Toko', kategori: 'Kategori',
}
const SEARCH_PATH: Partial<Record<TabId, string>> = {
  produk: '/products', kreator: '/creators', video: '/videos', live: '/lives',
}
const SORTS: Partial<Record<TabId, { value: string; label: string }[]>> = {
  produk: [
    { value: 'revenue', label: 'Omset tertinggi' },
    { value: 'sales_volumn', label: 'Terjual terbanyak' },
    { value: 'revenue_growth_rate', label: 'Pertumbuhan omset' },
    { value: 'commission_rate', label: 'Komisi tertinggi' },
    { value: 'unit_price_asc', label: 'Harga termurah' },
  ],
  kreator: [
    { value: 'revenue', label: 'Omset tertinggi' },
    { value: 'sales_volumn', label: 'Terjual terbanyak' },
    { value: 'revenue_growth_rate', label: 'Pertumbuhan omset' },
  ],
  video: [
    { value: 'revenue', label: 'Omset tertinggi' },
    { value: 'sales_volumn', label: 'Terjual terbanyak' },
    { value: 'revenue_growth_rate', label: 'Pertumbuhan omset' },
  ],
  live: [
    { value: 'revenue', label: 'Omset tertinggi' },
    { value: 'sales_volumn', label: 'Terjual terbanyak' },
    { value: 'revenue_growth_rate', label: 'Pertumbuhan omset' },
  ],
  toko: [
    { value: 'revenue', label: 'Omset tertinggi' },
    { value: 'sales_volumn', label: 'Terjual terbanyak' },
    { value: 'revenue_growth_rate', label: 'Pertumbuhan omset' },
    { value: 'affiliate_revenue', label: 'Omset afiliasi' },
    { value: 'on_sell_product_count', label: 'Produk terjual terbanyak' },
  ],
}
const DATE_RANGES: Record<string, { value: string; label: string }[]> = {
  umum: [
    { value: 'last7Day', label: '7 hari terakhir' },
    { value: 'yesterday', label: 'Kemarin' },
    { value: 'last30Day', label: '30 hari terakhir' },
    { value: 'last60Day', label: '60 hari terakhir' },
    { value: 'last90Day', label: '90 hari terakhir' },
  ],
  video: [
    { value: 'last7Day', label: '7 hari terakhir' },
    { value: 'yesterday', label: 'Kemarin' },
    { value: 'last30Day', label: '30 hari terakhir' },
  ],
  toko: [
    { value: 'last7Day', label: '7 hari terakhir' },
    { value: 'yesterday', label: 'Kemarin' },
    { value: 'last30Day', label: '30 hari terakhir' },
  ],
}

function ambilList(data: any): any[] {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.data)) return data.data
  if (Array.isArray(data?.categories)) return data.categories
  if (Array.isArray(data?.items)) return data.items
  return []
}

function pick(row: any, keys: string[]): any {
  for (const k of keys) {
    const v = row?.[k]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

function compact(n: number): string {
  const abs = Math.abs(n)
  const unit = (v: number, u: string) => `${v.toFixed(2).replace('.', ',').replace(/,?0+$/, '').replace(/,$/, '')} ${u}`
  if (abs >= 1e12) return unit(n / 1e12, 'T')
  if (abs >= 1e9) return unit(n / 1e9, 'M')
  if (abs >= 1e6) return unit(n / 1e6, 'JT')
  if (abs >= 1e3) return unit(n / 1e3, 'RB')
  return String(Math.round(n))
}

function fmtRupiah(v: any): string {
  if (v == null || v === '') return '—'
  if (typeof v === 'string') return v
  if (typeof v === 'number') return `Rp ${compact(v)}`
  return '—'
}

function fmtAngka(v: any): string {
  if (v == null || v === '') return '—'
  if (typeof v === 'string') return v
  if (typeof v === 'number') return compact(v)
  return '—'
}

function fmtPersen(v: any, positif?: any): string {
  if (v == null || v === '') return '—'
  if (typeof v === 'string') return v
  if (typeof v === 'number') {
    const tanda = positif === false ? '-' : v > 0 ? '+' : ''
    return `${tanda}${String(v).replace('.', ',')}%`
  }
  return '—'
}

function labelKolom(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

interface DetailState { type: string; id: string; data: any | null; loading: boolean; error: string | null }
interface RelatedState { kind: string; label: string; rows: any[]; loading: boolean; error: string | null }

export default function RisetTiktokPage() {
  const token = useAuthStore((s) => s.token)
  const [saldo, setSaldo] = useState<number | null>(null)
  const [tab, setTab] = useState<TabId>('produk')
  const [keyword, setKeyword] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [dateRange, setDateRange] = useState('last7Day')
  const [sort, setSort] = useState('revenue')
  const [page, setPage] = useState(1)
  const [commissionRange, setCommissionRange] = useState('')
  const [isAffiliate, setIsAffiliate] = useState('')
  const [launchDays, setLaunchDays] = useState('')
  const [priceRange, setPriceRange] = useState('')
  const [creatorType, setCreatorType] = useState('')
  const [followersRange, setFollowersRange] = useState('')
  const [engagement, setEngagement] = useState('')
  const [production, setProduction] = useState('')
  const [shopType, setShopType] = useState('')
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [rows, setRows] = useState<any[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailState | null>(null)
  const [related, setRelated] = useState<RelatedState | null>(null)
  const [analysis, setAnalysis] = useState<{ loading: boolean; data: any | null; error: string | null }>({ loading: false, data: null, error: null })
  const [resolveUrl, setResolveUrl] = useState('')
  const [resolving, setResolving] = useState(false)
  const [katLevel, setKatLevel] = useState('1')
  const [katParent, setKatParent] = useState('')
  const [katSubs, setKatSubs] = useState<Array<{ id: string; name: string }>>([])
  const [katSort, setKatSort] = useState('revenue')
  const [katDate, setKatDate] = useState('last30Day')
  const [katRows, setKatRows] = useState<any[]>([])
  const [katSearched, setKatSearched] = useState(false)
  const [katLoading, setKatLoading] = useState(false)
  const [katError, setKatError] = useState<string | null>(null)

  const muatSaldo = useCallback(async () => {
    if (!token) return
    const w = await mullerWallet(token).catch(() => null)
    if (w) setSaldo(w.balance)
  }, [token])

  useEffect(() => { void muatSaldo() }, [muatSaldo])

  useEffect(() => {
    if (!token) return
    void mullerResearch('', '/categories')
      .then((d) => setCategories(ambilList(d).map((c: any) => ({ id: String(c.id || ''), name: String(c.name || '') })).filter((c) => c.id)))
      .catch(() => {})
  }, [token])

  useEffect(() => {
    if (!token || !katParent) { setKatSubs([]); return }
    void mullerResearch('', '/categories', { params: { parent: katParent, level: katLevel } })
      .then((d) => setKatSubs(ambilList(d).map((c: any) => ({ id: String(c.id || ''), name: String(c.name || '') })).filter((c) => c.id)))
      .catch(() => setKatSubs([]))
  }, [token, katParent, katLevel])

  /** Ambil data berbayar: potong 300 Kredit dulu, kembalikan bila gratis/gagal. */
  const risetBerbayar = useCallback(async (path: string, opts?: { method?: string; params?: Record<string, string | number | undefined>; body?: unknown }) => {
    if (!token) throw new Error('Login dulu untuk memakai Riset TikTok Shop.')
    const potong = await mullerResearchDeduct(token, 300)
    setSaldo(potong.balance)
    const usageId = potong.usage_id
    try {
      const data = await mullerResearch('', path, { ...opts, chargeId: usageId })
      const cost = Number(data?.cost)
      if (cost === 0) {
        await mullerRefund(token, usageId)
        void muatSaldo()
        setInfo('Data ini gratis dari Muller (sudah pernah diambil hari ini / kosong) — saldo tidak terpotong.')
      } else if (Number.isFinite(cost) && cost > 300) {
        const extra = Math.ceil(cost / 300) * 300 - 300
        if (extra > 0) {
          const p2 = await mullerResearchDeduct(token, extra).catch(() => null)
          if (p2) setSaldo(p2.balance)
        }
        setInfo(`Pengambilan ini ${cost.toLocaleString('id-ID')} Kredit (${Math.ceil(cost / 300)}× ambil data).`)
      }
      return data
    } catch (e: any) {
      await mullerRefund(token, usageId).catch(() => undefined)
      void muatSaldo()
      throw e
    }
  }, [token, muatSaldo])

  const jalankan = useCallback(async (tabTarget: TabId, pageTarget: number) => {
    if (!token || tabTarget === 'kategori') return
    setLoading(true)
    setError(null)
    setInfo(null)
    setDetail(null)
    setRelated(null)
    setAnalysis({ loading: false, data: null, error: null })
    try {
      let data: any
      if (tabTarget === 'toko') {
        data = await risetBerbayar('/shops', {
          method: 'POST',
          body: {
            keyword: keyword || undefined,
            category_id: categoryId || undefined,
            date_range: dateRange,
            sort,
            page: pageTarget,
            shop_type: shopType || undefined,
            price_range: priceRange || undefined,
          },
        })
      } else {
        const params: Record<string, string | number | undefined> = {
          keyword: keyword || undefined,
          category_id: categoryId || undefined,
          date_range: dateRange,
          sort,
          page: pageTarget,
        }
        if (tabTarget === 'produk') {
          params.commission_range = commissionRange || undefined
          params.is_affiliate = isAffiliate || undefined
          params.launch_days = launchDays || undefined
          params.price_range = priceRange || undefined
        }
        if (tabTarget === 'kreator') {
          params.creator_type = creatorType || undefined
          params.followers_range = followersRange || undefined
          params.engagement_rate = engagement || undefined
        }
        if (tabTarget === 'video') {
          params.production = production || undefined
        }
        if (tabTarget === 'live') {
          params.followers_range = followersRange || undefined
        }
        data = await risetBerbayar(SEARCH_PATH[tabTarget]!, { params })
      }
      setRows(ambilList(data))
      setHasMore(!!data?.has_more)
      setPage(pageTarget)
      setSearched(true)
    } catch (e: any) {
      setError(e?.message || 'Pencarian riset gagal')
      setRows([])
      setSearched(true)
    } finally {
      setLoading(false)
    }
  }, [token, keyword, categoryId, dateRange, sort, commissionRange, isAffiliate, launchDays, priceRange, creatorType, followersRange, engagement, production, shopType, risetBerbayar])

  const bukaDetail = useCallback(async (type: string, id: string) => {
    setDetail({ type, id, data: null, loading: true, error: null })
    setRelated(null)
    setAnalysis({ loading: false, data: null, error: null })
    try {
      const params: Record<string, string | number | undefined> = { type, id }
      if (type === 'product' || type === 'creator') params.date_range = dateRange
      const data = await risetBerbayar('/detail', { params })
      setDetail({ type, id, data: data?.data ?? data, loading: false, error: null })
    } catch (e: any) {
      setDetail({ type, id, data: null, loading: false, error: e?.message || 'Gagal memuat rincian' })
    }
  }, [dateRange, risetBerbayar])

  const bukaRelated = useCallback(async (kind: string, label: string, id: string) => {
    setRelated({ kind, label, rows: [], loading: true, error: null })
    try {
      const data = await risetBerbayar('/related', { params: { kind, id, page: 1 } })
      setRelated({ kind, label, rows: ambilList(data), loading: false, error: null })
    } catch (e: any) {
      setRelated({ kind, label, rows: [], loading: false, error: e?.message || 'Gagal memuat data terkait' })
    }
  }, [risetBerbayar])

  const bukaAnalisis = useCallback(async (id: string) => {
    setAnalysis({ loading: true, data: null, error: null })
    try {
      const data = await risetBerbayar('/product-analysis', { params: { id } })
      setAnalysis({ loading: false, data: data?.data ?? data, error: null })
    } catch (e: any) {
      setAnalysis({ loading: false, data: null, error: e?.message || 'Analisis belum tersedia — coba lagi beberapa menit' })
    }
  }, [risetBerbayar])

  const resolveLink = useCallback(async () => {
    if (!token || !resolveUrl.trim()) return
    setResolving(true)
    setError(null)
    try {
      const data = await mullerResearch('', '/resolve', { params: { url: resolveUrl.trim() } })
      const pid = pick(data?.data ?? data, ['product_id', 'id'])
      if (!pid) throw new Error('Link tidak dikenali sebagai produk TikTok Shop')
      setTab('produk')
      void bukaDetail('product', String(pid))
    } catch (e: any) {
      setError(e?.message || 'Gagal membaca link produk')
    } finally {
      setResolving(false)
    }
  }, [token, resolveUrl, bukaDetail])

  const jalankanKategori = useCallback(async () => {
    if (!token) return
    setKatLoading(true)
    setKatError(null)
    try {
      const data = await mullerResearch('', '/category-rank', {
        method: 'POST',
        body: { level: Number(katLevel), parent: katParent || undefined, sort: katSort, date_range: katDate },
      })
      setKatRows(ambilList(data))
      setKatSearched(true)
    } catch (e: any) {
      setKatError(e?.message || 'Gagal memuat peringkat kategori')
      setKatSearched(true)
    } finally {
      setKatLoading(false)
    }
  }, [token, katLevel, katParent, katSort, katDate])

  const gantiTab = (t: TabId) => {
    setTab(t)
    setRows([])
    setHasMore(false)
    setPage(1)
    setSearched(false)
    setError(null)
    setInfo(null)
    setDetail(null)
    setRelated(null)
    setAnalysis({ loading: false, data: null, error: null })
    const sorts = SORTS[t]
    if (sorts?.length) setSort(sorts[0].value)
    if (t === 'video') setDateRange('last7Day')
  }

  const kartuProduk = (row: any, i: number) => {
    const id = String(pick(row, ['product_id', 'id']) || '')
    const judul = pick(row, ['title', 'name', 'product_name']) || '(tanpa nama)'
    const img = pick(row, ['image', 'image_url', 'thumbnail', 'product_image'])
    const url = pick(row, ['tiktok_url', 'product_url', 'url'])
    return (
      <div key={id || i} className="overflow-hidden rounded-2xl border border-border bg-card/40">
        {img && <img src={String(img)} alt="" className="h-36 w-full object-cover" loading="lazy" />}
        <div className="space-y-1.5 p-3">
          <p className="line-clamp-2 text-sm font-semibold leading-snug">{String(judul)}</p>
          <p className="text-[11px] text-muted-foreground">{String(pick(row, ['shop_name', 'store_name', 'seller_name', 'shop']) || '—')}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span>Harga <b>{fmtRupiah(pick(row, ['unit_price', 'price', 'unit_price_raw', 'price_raw']))}</b></span>
            <span>Omset <b>{fmtRupiah(pick(row, ['revenue']))}</b></span>
            <span>Terjual <b>{fmtAngka(pick(row, ['sales_volumn', 'sales', 'sales_raw']))}</b></span>
            <span className="inline-flex items-center gap-1 text-emerald-400"><TrendingUp className="h-3 w-3" />{fmtPersen(pick(row, ['revenue_growth_rate', 'growth']), pick(row, ['growth_is_positive']))}</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Komisi {fmtPersen(pick(row, ['commission_rate', 'commission']))} · {String(pick(row, ['category_name', 'category']) || '—')}
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaDetail('product', id)}>Rincian</Button>}
            {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('product_videos', 'Video produk ini', id)}>Video terkait</Button>}
            {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('product_creators', 'Kreator produk ini', id)}>Kreator terkait</Button>}
            {url && <a href={String(url)} target="_blank" rel="noreferrer" className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium hover:bg-accent">TikTok <ExternalLink className="h-3 w-3" /></a>}
          </div>
        </div>
      </div>
    )
  }

  const kartuKreator = (row: any, i: number) => {
    const id = String(pick(row, ['creator_id', 'id', 'unique_id', 'handle', 'username']) || '')
    const nama = pick(row, ['nickname', 'name', 'display_name']) || '(tanpa nama)'
    const handle = pick(row, ['unique_id', 'handle', 'username'])
    const avatar = pick(row, ['avatar', 'avatar_url', 'profile_picture', 'image'])
    return (
      <div key={id || i} className="rounded-2xl border border-border bg-card/40 p-3">
        <div className="flex items-center gap-2.5">
          {avatar && <img src={String(avatar)} alt="" className="h-11 w-11 rounded-full object-cover" loading="lazy" />}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{String(nama)}</p>
            <p className="truncate text-[11px] text-muted-foreground">{handle ? `@${String(handle).replace(/^@/, '')}` : '—'}</p>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          <span>Pengikut <b>{fmtAngka(pick(row, ['followers', 'follower_count', 'followers_raw']))}</b></span>
          <span>Omset <b>{fmtRupiah(pick(row, ['revenue']))}</b></span>
          <span>Terjual <b>{fmtAngka(pick(row, ['sales_volumn', 'sales']))}</b></span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {String(pick(row, ['creator_type']) || '—')} · Engagement {String(pick(row, ['engagement_rate', 'engagement']) || '—')}
        </p>
        <div className="flex flex-wrap gap-1.5 pt-2">
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaDetail('creator', id)}>Rincian</Button>}
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('creator_videos', 'Video kreator ini', id)}>Videony</Button>}
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('creator_products', 'Produk kreator ini', id)}>Produkny</Button>}
        </div>
      </div>
    )
  }

  const kartuVideo = (row: any, i: number) => {
    const id = String(pick(row, ['video_id', 'id']) || '')
    const judul = pick(row, ['title', 'desc', 'caption', 'description']) || '(tanpa judul)'
    const cover = pick(row, ['cover', 'cover_url', 'thumbnail', 'image'])
    const url = pick(row, ['tiktok_url', 'video_url', 'url'])
    const isAd = pick(row, ['is_ad', 'ads']) === true || pick(row, ['is_ad']) === 1
    const isAi = pick(row, ['is_ai']) === true || pick(row, ['is_ai']) === 1
    return (
      <div key={id || i} className="overflow-hidden rounded-2xl border border-border bg-card/40">
        {cover && <img src={String(cover)} alt="" className="h-36 w-full object-cover" loading="lazy" />}
        <div className="space-y-1.5 p-3">
          <p className="line-clamp-2 text-sm font-semibold leading-snug">{String(judul)}</p>
          <p className="text-[11px] text-muted-foreground">{String(pick(row, ['creator_name', 'nickname', 'author']) || '—')}</p>
          <div className="flex flex-wrap gap-1.5">
            <span className="text-xs">Views <b>{fmtAngka(pick(row, ['views', 'view_count', 'play_count']))}</b></span>
            <span className="text-xs">Omset <b>{fmtRupiah(pick(row, ['revenue']))}</b></span>
            {isAd && <Badge>Iklan</Badge>}
            {isAi && <Badge>AI</Badge>}
            {pick(row, ['roas']) != null && <Badge>ROAS {fmtAngka(pick(row, ['roas']))}</Badge>}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {url && <a href={String(url)} target="_blank" rel="noreferrer" className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium hover:bg-accent">Buka TikTok <ExternalLink className="h-3 w-3" /></a>}
            {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaDetail('video', id)}>Rincian</Button>}
          </div>
        </div>
      </div>
    )
  }

  const kartuLive = (row: any, i: number) => {
    const id = String(pick(row, ['live_id', 'id']) || '')
    const judul = pick(row, ['title', 'name']) || '(tanpa judul)'
    const host = pick(row, ['host_name', 'nickname', 'creator_name', 'name'])
    const avatar = pick(row, ['avatar', 'avatar_url', 'image', 'cover'])
    const url = pick(row, ['tiktok_url', 'live_url', 'url'])
    return (
      <div key={id || i} className="overflow-hidden rounded-2xl border border-border bg-card/40">
        {avatar && <img src={String(avatar)} alt="" className="h-32 w-full object-cover" loading="lazy" />}
        <div className="space-y-1.5 p-3">
          <p className="line-clamp-2 text-sm font-semibold leading-snug">{String(judul)}</p>
          <p className="text-[11px] text-muted-foreground">{host ? String(host) : '—'}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span>Omset <b>{fmtRupiah(pick(row, ['revenue']))}</b></span>
            <span>Penonton <b>{fmtAngka(pick(row, ['viewers', 'viewer_count', 'live_viewers']))}</b></span>
            <span>Terjual <b>{fmtAngka(pick(row, ['sales_volumn', 'sales']))}</b></span>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {url && <a href={String(url)} target="_blank" rel="noreferrer" className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium hover:bg-accent">Buka TikTok <ExternalLink className="h-3 w-3" /></a>}
            {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaDetail('live', id)}>Rincian</Button>}
          </div>
        </div>
      </div>
    )
  }

  const kartuToko = (row: any, i: number) => {
    const id = String(pick(row, ['shop_id', 'id']) || '')
    const nama = pick(row, ['name', 'shop_name']) || '(tanpa nama)'
    const img = pick(row, ['image', 'image_url', 'logo'])
    const cats = pick(row, ['categories'])
    return (
      <div key={id || i} className="rounded-2xl border border-border bg-card/40 p-3">
        <div className="flex items-center gap-2.5">
          {img && <img src={String(img)} alt="" className="h-11 w-11 rounded-lg object-cover" loading="lazy" />}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{String(nama)}</p>
            <p className="text-[11px] text-muted-foreground">{String(pick(row, ['shop_type']) || '—')}{cats ? ` · ${Array.isArray(cats) ? cats.join(', ') : String(cats)}` : ''}</p>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          <span>Omset <b>{fmtRupiah(pick(row, ['revenue']))}</b></span>
          <span>Terjual <b>{fmtAngka(pick(row, ['sales']))}</b></span>
          <span className="inline-flex items-center gap-1 text-emerald-400"><TrendingUp className="h-3 w-3" />{fmtPersen(pick(row, ['growth', 'revenue_growth_rate']), pick(row, ['growth_is_positive']))}</span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Afiliasi {fmtPersen(pick(row, ['affiliate_pct']))} · Produk {fmtAngka(pick(row, ['product_count_raw', 'product_count']))} · Harga rata-rata {fmtRupiah(pick(row, ['unit_price', 'avg_price']))}
        </p>
        <div className="flex flex-wrap gap-1.5 pt-2">
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaDetail('shop', id)}>Rincian</Button>}
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('shop_products', 'Produk toko ini', id)}>Produkny</Button>}
          {id && <Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => void bukaRelated('shop_creators', 'Kreator toko ini', id)}>Kreatorny</Button>}
        </div>
      </div>
    )
  }

  const renderKartu = (kind: string, row: any, i: number) => {
    if (kind === 'produk' || kind.includes('product')) return kartuProduk(row, i)
    if (kind === 'kreator' || kind.includes('creator')) return kartuKreator(row, i)
    if (kind === 'video' || kind.includes('video')) return kartuVideo(row, i)
    if (kind === 'live' || kind.includes('live')) return kartuLive(row, i)
    if (kind === 'toko' || kind.includes('shop')) return kartuToko(row, i)
    return kartuProduk(row, i)
  }

  const renderDetailData = (d: any) => {
    if (!d || typeof d !== 'object') return <p className="text-sm text-muted-foreground">Data rincian kosong.</p>
    const gallery: string[] = Array.isArray(d.gallery)
      ? d.gallery.map((g: any) => String(typeof g === 'string' ? g : g?.url || g?.image || '')).filter(Boolean)
      : []
    const deskripsi = typeof d.description === 'string' ? d.description : (typeof d.description?.text === 'string' ? d.description.text : '')
    const reviews = d.reviews && typeof d.reviews === 'object' ? d.reviews : null
    const trend: any[] = Array.isArray(d.trend) ? d.trend : Array.isArray(d.daily_trend) ? d.daily_trend : Array.isArray(d.revenue_trend) ? d.revenue_trend : []
    const kontak = (d.business_contact && typeof d.business_contact === 'object' ? d.business_contact : null) || (d.contact && typeof d.contact === 'object' ? d.contact : null)
    const skipKeys = new Set(['gallery', 'description', 'reviews', 'trend', 'daily_trend', 'revenue_trend', 'business_contact', 'contact', 'highlights', 'attributes'])
    const kvPrimitif = Object.entries(d).filter(([k, v]) => !skipKeys.has(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
    return (
      <div className="space-y-4">
        {gallery.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Galeri produk</p>
            <div className="flex flex-wrap gap-2">
              {gallery.slice(0, 8).map((g, i) => <img key={i} src={g} alt="" className="h-20 w-20 rounded-lg object-cover" loading="lazy" />)}
            </div>
          </div>
        )}
        {deskripsi && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Deskripsi</p>
            <p className="whitespace-pre-line text-sm leading-relaxed">{deskripsi}</p>
          </div>
        )}
        {kvPrimitif.length > 0 && (
          <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {kvPrimitif.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-border/50 pb-1 text-xs">
                <span className="text-muted-foreground">{labelKolom(k)}</span>
                <span className="text-right font-medium">{typeof v === 'boolean' ? (v ? 'Ya' : 'Tidak') : String(v)}</span>
              </div>
            ))}
          </div>
        )}
        {trend.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tren harian</p>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-border/60">
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-border/60 bg-card/60"><th className="px-2 py-1.5">Tanggal</th><th className="px-2 py-1.5">Omset</th><th className="px-2 py-1.5">Terjual</th></tr></thead>
                <tbody>
                  {trend.slice(0, 14).map((t: any, i: number) => (
                    <tr key={i} className="border-b border-border/40 last:border-0">
                      <td className="px-2 py-1.5">{String(pick(t, ['date', 'day', 'tanggal']) || '—')}</td>
                      <td className="px-2 py-1.5">{fmtRupiah(pick(t, ['revenue', 'omset', 'revenue_raw']))}</td>
                      <td className="px-2 py-1.5">{fmtAngka(pick(t, ['sales', 'sales_volumn', 'terjual']))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {reviews && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Ulasan pembeli — rata-rata {String(reviews.avg ?? '—')} dari {fmtAngka(reviews.count)} ulasan
            </p>
            {reviews.dist && typeof reviews.dist === 'object' && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {Object.entries(reviews.dist).map(([bintang, jml]) => (
                  <Badge key={bintang}>★ {bintang}: {fmtAngka(jml)}</Badge>
                ))}
              </div>
            )}
            {Array.isArray(reviews.items) && reviews.items.length > 0 && (
              <ul className="space-y-2">
                {reviews.items.slice(0, 5).map((r: any, i: number) => (
                  <li key={i} className="rounded-lg border border-border/60 bg-card/40 px-3 py-2 text-xs leading-relaxed">
                    <span className="font-semibold">★ {String(pick(r, ['rating', 'star', 'score']) || '—')}</span>{' '}
                    {String(pick(r, ['text', 'content', 'comment', 'review']) || '')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {kontak && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Kontak bisnis</p>
            <div className="space-y-1 text-sm">
              {Object.entries(kontak).filter(([, v]) => v != null && v !== '').map(([k, v]) => (
                <p key={k}><span className="text-muted-foreground">{labelKolom(k)}:</span> <span className="font-medium">{String(v)}</span></p>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  const renderAnalisis = () => {
    if (analysis.loading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Membaca analisis produk…</p>
    if (analysis.error) return <p className="text-xs text-destructive">{analysis.error}</p>
    if (!analysis.data) return null
    const d = analysis.data
    const highlights: any[] = Array.isArray(d.highlights) ? d.highlights : []
    const attrs: any[] = Array.isArray(d.attributes) ? d.attributes : (d.attributes && typeof d.attributes === 'object' ? Object.entries(d.attributes).map(([key, value]) => ({ key, value })) : [])
    return (
      <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card/30 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Analisis produk (AI Muller)</p>
        {highlights.length > 0 && (
          <ul className="space-y-1.5">
            {highlights.map((h: any, i: number) => (
              <li key={i} className="text-sm leading-relaxed"><span className="font-semibold">{String(h?.title || pick(h, ['key']) || '')}</span>{h?.text ? ` — ${String(h.text)}` : ''}</li>
            ))}
          </ul>
        )}
        {attrs.length > 0 && (
          <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {attrs.map((a: any, i: number) => (
              <div key={i} className="flex items-baseline justify-between gap-3 border-b border-border/50 pb-1 text-xs">
                <span className="text-muted-foreground">{String(a?.key || '')}</span>
                <span className="text-right font-medium">{String(a?.value ?? '—')}</span>
              </div>
            ))}
          </div>
        )}
        {highlights.length === 0 && attrs.length === 0 && <p className="text-sm text-muted-foreground">Belum ada hasil analisis untuk produk ini.</p>}
      </div>
    )
  }

  if (!token) {
    return (
      <PageContent>
        <PageHeader eyebrow="ARKX PROVIDER" title="Riset TikTok" highlight="Shop" desc="Produk, kreator, video, live, dan toko TikTok Shop yang sedang laku — data live Muller × Kalodata." />
        <Section>
          <EmptyState icon={<Search className="h-8 w-8" />} title="Masuk untuk memakai Riset TikTok Shop" description="Riset memakai saldo wallet ARKX Muller (300 Kredit per ambil data baru). Masuk dulu, top up saldo, lalu kembali ke sini." />
        </Section>
      </PageContent>
    )
  }

  const dateOptions = DATE_RANGES[tab === 'video' ? 'video' : tab === 'toko' ? 'toko' : 'umum']
  const relatedKinds: Array<{ kind: string; label: string }> = detail?.type === 'product'
    ? [{ kind: 'product_videos', label: 'Video produk ini' }, { kind: 'product_creators', label: 'Kreator produk ini' }, { kind: 'product_lives', label: 'Live produk ini' }]
    : detail?.type === 'creator'
      ? [{ kind: 'creator_products', label: 'Produk kreator ini' }, { kind: 'creator_videos', label: 'Video kreator ini' }, { kind: 'creator_lives', label: 'Live kreator ini' }]
      : detail?.type === 'shop'
        ? [{ kind: 'shop_products', label: 'Produk toko ini' }, { kind: 'shop_creators', label: 'Kreator toko ini' }, { kind: 'shop_videos', label: 'Video toko ini' }, { kind: 'shop_lives', label: 'Live toko ini' }]
        : []

  return (
    <PageContent>
      <PageHeader
        eyebrow="ARKX PROVIDER"
        title="Riset TikTok"
        highlight="Shop"
        desc="Produk paling laku, kreator, video jualan, live, dan peta pasar kategori TikTok Shop Indonesia — data live Muller × Kalodata. Berbayar 300 Kredit per ambil data baru; permintaan yang sama di hari yang sama gratis."
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/50 px-3 py-2.5 text-sm">
        <span className="text-muted-foreground">
          Saldo ARKX Muller: <b className="text-foreground tabular-nums">{saldo == null ? '—' : saldo.toLocaleString('id-ID')}</b> Kredit
          <span className="ml-2 text-[11px]">1 Kredit = Rp1 · sama dengan harga live Muller</span>
        </span>
        <Link to="/topup/muller" className="font-semibold text-primary hover:underline">Top Up ARKX Muller →</Link>
      </div>

      <Section title="Dari link produk (gratis)" icon={<Search className="h-4 w-4" />}>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={resolveUrl} onChange={(e) => setResolveUrl(e.target.value)}
            placeholder="Tempel link produk TikTok Shop…"
            className="flex-1"
            onKeyDown={(e) => { if (e.key === 'Enter') void resolveLink() }}
          />
          <Button onClick={() => void resolveLink()} disabled={resolving || !resolveUrl.trim()} loading={resolving}>
            Muat rinciannya
          </Button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">Link dibaca gratis oleh Muller, lalu rincian produknya terbuka di bawah (rincian berbayar 300 Kredit per ambil data baru).</p>
      </Section>

      <div className="mt-5 flex flex-wrap gap-1.5">
        {(Object.keys(TAB_LABEL) as TabId[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => gantiTab(t)}
            className={`min-h-[36px] rounded-lg px-3.5 text-sm font-medium transition-colors ${tab === t ? 'bg-primary text-primary-foreground' : 'border border-border bg-card/40 hover:bg-accent'}`}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>

      {tab === 'kategori' ? (
        <Section title="Peringkat kategori (gratis)" sub="Peta pasar kategori TikTok Shop — omset, pertumbuhan, dan konsentrasi top-3 toko per kategori.">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label>Level kategori</Label>
              <Select className="mt-1.5" value={katLevel} onChange={(e) => { setKatLevel(e.target.value); setKatParent('') }} options={[{ value: '1', label: 'Utama (Level 1)' }, { value: '2', label: 'Sub (Level 2)' }, { value: '3', label: 'Sub-sub (Level 3)' }]} />
            </div>
            {katLevel !== '1' && (
              <div>
                <Label>Kategori induk</Label>
                <Select className="mt-1.5" value={katParent} onChange={(e) => setKatParent(e.target.value)} options={[{ value: '', label: 'Pilih induk…' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
              </div>
            )}
            <div>
              <Label>Urutkan</Label>
              <Select className="mt-1.5" value={katSort} onChange={(e) => setKatSort(e.target.value)} options={[
                { value: 'revenue', label: 'Omset tertinggi' },
                { value: 'revenue_growth_rate', label: 'Pertumbuhan tertinggi' },
                { value: 'average_revenue', label: 'Omset rata-rata per toko' },
                { value: 'top3_shop_revenue_ratio', label: 'Top-3 share tertinggi' },
                { value: 'top3_shop_revenue_ratio_asc', label: 'Top-3 share terendah' },
              ]} />
            </div>
            <div>
              <Label>Periode</Label>
              <Select className="mt-1.5" value={katDate} onChange={(e) => setKatDate(e.target.value)} options={[
                { value: 'last30Day', label: '30 hari terakhir' },
                { value: 'last7Day', label: '7 hari terakhir' },
                { value: 'last90Day', label: '90 hari terakhir' },
                { value: 'last365Day', label: '365 hari terakhir' },
              ]} />
            </div>
          </div>
          {katLevel !== '1' && katParent && katSubs.length > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground">Sub-kategori terpilih di bawah induk: {katSubs.slice(0, 6).map((c) => c.name).join(' · ')}{katSubs.length > 6 ? ` (+${katSubs.length - 6} lainnya)` : ''}</p>
          )}
          <Button className="mt-3" onClick={() => void jalankanKategori()} disabled={katLoading || (katLevel !== '1' && !katParent)} loading={katLoading}>
            Lihat peringkat
          </Button>
          {katError && <p className="mt-3 flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {katError}</p>}
          {katSearched && !katLoading && katRows.length === 0 && !katError && <p className="mt-3 text-sm text-muted-foreground">Tidak ada data kategori untuk pilihan ini.</p>}
          {katRows.length > 0 && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-border/60">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border/60 bg-card/60">
                    <th className="px-2 py-2">#</th><th className="px-2 py-2">Kategori</th><th className="px-2 py-2">Omset</th><th className="px-2 py-2">Terjual</th><th className="px-2 py-2">Growth</th><th className="px-2 py-2">Rata-rata/toko</th><th className="px-2 py-2">Harga rata-rata</th><th className="px-2 py-2">Top-3 share</th>
                  </tr>
                </thead>
                <tbody>
                  {katRows.map((r: any, i: number) => (
                    <tr key={i} className="border-b border-border/40 last:border-0">
                      <td className="px-2 py-1.5 tabular-nums">{String(pick(r, ['rank']) || i + 1)}</td>
                      <td className="px-2 py-1.5 font-medium">{String(pick(r, ['name']) || '—')}</td>
                      <td className="px-2 py-1.5">{fmtRupiah(pick(r, ['revenue']))}</td>
                      <td className="px-2 py-1.5">{fmtAngka(pick(r, ['sales']))}</td>
                      <td className="px-2 py-1.5">{fmtPersen(pick(r, ['growth']), pick(r, ['growth_is_positive']))}</td>
                      <td className="px-2 py-1.5">{fmtRupiah(pick(r, ['avg_per_shop']))}</td>
                      <td className="px-2 py-1.5">{fmtRupiah(pick(r, ['avg_price']))}</td>
                      <td className="px-2 py-1.5">{fmtPersen(pick(r, ['top3_share']))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      ) : (
        <>
          <Section title={`Cari ${TAB_LABEL[tab].toLowerCase()} (300 Kredit / ambil data baru)`}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <Label>Keyword</Label>
                <Input className="mt-1.5" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={tab === 'produk' ? 'mis. skincare, hijab…' : 'Nama / kata kunci…'} onKeyDown={(e) => { if (e.key === 'Enter') void jalankan(tab, 1) }} />
              </div>
              <div>
                <Label>Kategori utama</Label>
                <Select className="mt-1.5" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} options={[{ value: '', label: 'Semua kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
              </div>
              <div>
                <Label>Periode</Label>
                <Select className="mt-1.5" value={dateRange} onChange={(e) => setDateRange(e.target.value)} options={dateOptions} />
              </div>
              <div>
                <Label>Urutkan</Label>
                <Select className="mt-1.5" value={sort} onChange={(e) => setSort(e.target.value)} options={(SORTS[tab] || []).map((s) => ({ value: s.value, label: s.label }))} />
              </div>
              {tab === 'produk' && (
                <>
                  <div>
                    <Label>Komisi afiliator</Label>
                    <Select className="mt-1.5" value={commissionRange} onChange={(e) => setCommissionRange(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: '<5', label: '< 5%' }, { value: '5-10', label: '5–10%' }, { value: '10-20', label: '10–20%' }, { value: '20-30', label: '20–30%' }, { value: '>30', label: '> 30%' }]} />
                  </div>
                  <div>
                    <Label>Program afiliator</Label>
                    <Select className="mt-1.5" value={isAffiliate} onChange={(e) => setIsAffiliate(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: '1', label: 'Hanya afiliator' }, { value: '0', label: 'Bukan afiliator' }]} />
                  </div>
                  <div>
                    <Label>Baru diluncurkan</Label>
                    <Select className="mt-1.5" value={launchDays} onChange={(e) => setLaunchDays(e.target.value)} options={[{ value: '', label: 'Semua umur' }, { value: '<7', label: '< 7 hari' }, { value: '<30', label: '< 30 hari' }, { value: '>30', label: '> 30 hari' }]} />
                  </div>
                  <div>
                    <Label>Rentang harga (Rp)</Label>
                    <Input className="mt-1.5 tabular-nums" value={priceRange} onChange={(e) => setPriceRange(e.target.value)} placeholder="mis. 10000-50000" />
                  </div>
                </>
              )}
              {tab === 'kreator' && (
                <>
                  <div>
                    <Label>Tipe kreator</Label>
                    <Select className="mt-1.5" value={creatorType} onChange={(e) => setCreatorType(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: 'INDEPENDENT', label: 'Independen' }, { value: 'BELONGED_TO_SELLER', label: 'Milik seller' }]} />
                  </div>
                  <div>
                    <Label>Rentang pengikut</Label>
                    <Select className="mt-1.5" value={followersRange} onChange={(e) => setFollowersRange(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: '<1000', label: '< 1 rb' }, { value: '1000-10000', label: '1–10 rb' }, { value: '10000-100000', label: '10–100 rb' }, { value: '>100000', label: '> 100 rb' }]} />
                  </div>
                  <div>
                    <Label>Engagement</Label>
                    <Select className="mt-1.5" value={engagement} onChange={(e) => setEngagement(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: 'LOW', label: 'Rendah' }, { value: 'MEDIUM', label: 'Sedang' }, { value: 'HIGH', label: 'Tinggi' }]} />
                  </div>
                </>
              )}
              {tab === 'video' && (
                <div>
                  <Label>Sumber video</Label>
                  <Select className="mt-1.5" value={production} onChange={(e) => setProduction(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: 'ai', label: 'AI' }, { value: 'human', label: 'Manusia' }]} />
                </div>
              )}
              {tab === 'live' && (
                <div>
                  <Label>Pengikut host</Label>
                  <Select className="mt-1.5" value={followersRange} onChange={(e) => setFollowersRange(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: '<1000', label: '< 1 rb' }, { value: '1000-10000', label: '1–10 rb' }, { value: '10000-100000', label: '10–100 rb' }, { value: '>100000', label: '> 100 rb' }]} />
                </div>
              )}
              {tab === 'toko' && (
                <>
                  <div>
                    <Label>Tipe toko</Label>
                    <Select className="mt-1.5" value={shopType} onChange={(e) => setShopType(e.target.value)} options={[{ value: '', label: 'Semua' }, { value: 'BRAND', label: 'Brand' }, { value: 'RETAILER', label: 'Retailer' }]} />
                  </div>
                  <div>
                    <Label>Rentang harga (Rp)</Label>
                    <Input className="mt-1.5 tabular-nums" value={priceRange} onChange={(e) => setPriceRange(e.target.value)} placeholder="mis. 10000-50000" />
                  </div>
                </>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button onClick={() => void jalankan(tab, 1)} disabled={loading} loading={loading}>
                <Search className="mr-1.5 h-4 w-4" /> Cari (300 Kredit)
              </Button>
              <span className="text-[11px] text-muted-foreground">Saldo terpotong hanya bila data baru benar-benar terambil dari Muller.</span>
            </div>
            {info && <p className="mt-2 text-xs text-muted-foreground">{info}</p>}
            {error && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
              </div>
            )}
          </Section>

          {searched && !loading && rows.length === 0 && !error && (
            <p className="mt-4 text-sm text-muted-foreground">Tidak ada data untuk pencarian ini.</p>
          )}
          {rows.length > 0 && (
            <>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {rows.map((row, i) => renderKartu(tab, row, i))}
              </div>
              <div className="mt-4 flex items-center justify-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void jalankan(tab, Math.max(1, page - 1))} disabled={loading || page <= 1}>
                  <ChevronLeft className="h-4 w-4" /> Sebelumnya
                </Button>
                <span className="text-xs text-muted-foreground tabular-nums">Halaman {page}</span>
                <Button size="sm" variant="outline" onClick={() => void jalankan(tab, page + 1)} disabled={loading || !hasMore}>
                  Berikutnya <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </>
          )}

          {detail && (
            <Section
              title={`Rincian ${labelKolom(detail.type)} — ${detail.id}`}
              right={<Button size="sm" variant="outline" className="min-h-[32px] px-2 text-[11px]" onClick={() => setDetail(null)}><X className="mr-1 h-3.5 w-3.5" /> Tutup</Button>}
            >
              {detail.loading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat rincian…</p>}
              {detail.error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {detail.error}</p>}
              {!detail.loading && !detail.error && detail.data && renderDetailData(detail.data)}
              {detail.type === 'product' && !detail.loading && !detail.error && (
                <div className="mt-4">
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" className="min-h-[32px]" onClick={() => void bukaAnalisis(detail.id)} disabled={analysis.loading}>
                      {analysis.loading ? 'Menganalisis…' : 'Analisis produk (300 Kredit)'}
                    </Button>
                    {AFFILIATE_AUTOMATION_ENABLED && (
                      <Link to="/generate/affiliate-automation" className="inline-flex min-h-[32px] items-center rounded-lg border border-border px-3 text-xs font-medium hover:bg-accent">
                        Buat video affiliate →
                      </Link>
                    )}
                  </div>
                  {renderAnalisis()}
                </div>
              )}
              {relatedKinds.length > 0 && !detail.loading && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {relatedKinds.map((r) => (
                    <Button key={r.kind} size="sm" variant="outline" className="min-h-[32px]" onClick={() => void bukaRelated(r.kind, r.label, detail.id)} disabled={related?.loading}>
                      {r.label} (300 Kredit)
                    </Button>
                  ))}
                </div>
              )}
            </Section>
          )}

          {related && (
            <Section title={related.label}>
              {related.loading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Memuat data terkait…</p>}
              {related.error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {related.error}</p>}
              {!related.loading && !related.error && related.rows.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada data terkait.</p>}
              {related.rows.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {related.rows.map((row, i) => renderKartu(related.kind, row, i))}
                </div>
              )}
            </Section>
          )}
        </>
      )}
    </PageContent>
  )
}
