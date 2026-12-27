import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import {
  downloadNexabotResult, pollNexabotJob, runWithNexabotThrottleRetry,
  saveNexabotResult, submitNexabot, compressForApi,
} from '@/lib/nexabot'
import { refundNexabotWallet, fetchNexabotWallet, nexabotFreeForModel, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { rememberPendingCharge } from '@/lib/pendingCharges'
import { uploadBlobToCdn } from '@/lib/cdn'
import { promptKonsistensiAffiliate, urutanMediaAffiliate, varianAntrean, sanitasiNamaFile, namaFileVideoAffiliate, varianScriptTidakLengkap, DURASI_VIDEO_AFFILIATE, durasiVideoAffiliate, maksKataScriptAffiliate, targetKataNarasiAffiliate, panduanNarasiAffiliate, aturanAntiOverclaim, deteksiOverclaim, deteksiOverclaimDenganProduk, narasiKepanjangan, rapikanNarasiAffiliate, sanitasiCaptionVarianAffiliate, tampilanKuotaAffiliate, type KuotaAiStudioAffiliate, estimasiDetikBaca, outfitUntukUrutan, gayaPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, parseVarianProdukAffiliate, MAKS_VARIAN_PRODUK_AFFILIATE, parseFotoProdukAffiliate, MAKS_FOTO_PRODUK_AFFILIATE, tandaDuplikatScriptAffiliate, scriptMiripAffiliate, POLA_HOOK_AFFILIATE, validasiTemplateDialogAffiliate, templateDialogAffiliate, normalisasiTemplateDialogAffiliate, dialogSederhanaAffiliate, kataMinimumWajibAffiliate } from '@/lib/affiliateAuto'
import { startGenerationTask, removeActiveTask, throwIfGenerationStopped, GenerationStoppedError } from '@/lib/backgroundTasks'
import { putarGemini, kunciGeminiPribadi } from '@/lib/geminiRotation'
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback'
import { Copy, Download, ImagePlus, ListVideo, Loader2, Megaphone, Plus, RotateCcw, Sparkles, Trash2, Video, X, Share2, CalendarClock } from 'lucide-react'

// ARKX Affiliate Automation (MVP): link produk -> campaign -> varian script
// (Gemini via relay studio-ai, pola HealthAnimPage) -> generate video per
// varian lewat jalur ARKX Nxbot existing (charge/poll/save sama seperti
// ARKX Animasi). Tanpa scraping marketplace; data produk diisi manual.

interface Product { id: number; url: string; marketplace: string; name: string; description: string; price: string; image_url: string; image_urls?: string; storyboard_url?: string; category: string; affiliate_url: string }
interface Campaign { id: number; product_id: number; name: string; audience: string; language: string; style: string; character_note: string; character_image_url: string; product_variants?: string; video_duration?: number; audio_mode?: string; product_name?: string; product_image_url?: string; variant_count?: number }
interface Variant { id: number; campaign_id: number; hook: string; script: string; cta: string; outfit: string; caption: string; hashtags: string; video_prompt: string; status: string; result_url: string; error: string; updated_at?: string }
interface SocialConnection { id: number; platform: string; label: string; external_id: string; created_at: string }
interface ScheduledPost { id: number; variant_id: number; platform: string; caption: string; scheduled_at: string; status: string; posted_url: string; error: string; attempts: number }
interface BulkRun { id: number; status: string; total: number; selesai: number; berhasil: number; gagal: number; log_lines: string[]; error: string }
interface Summary { products: number; campaigns: number; variants: number; done: number; failed: number; generating: number; scriptHariIni?: number; scriptCap?: number | null; videoHariIni?: number; videoCap?: number | null; kuotaBebas?: boolean; aiStudio?: KuotaAiStudioAffiliate }

/** Satu panggilan Gemini maksimal sekian varian — massal dipecah per chunk ini. */
const VARIAN_PER_PANGGILAN_SCRIPT = 5
/** Bebas kuota harian; ini hanya batas teknis sekali klik Generate
 *  (anti-abuse antrean/payload) — selesai satu batch boleh langsung
 *  generate lagi, tidak ada batas per hari. */
const MAKS_VARIAN_PER_GENERATE = 500

const STYLES = ['UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling']
/** Label ramah pemula (Bahasa Indonesia): nilai gaya ke server tetap sama,
 *  yang diterjemahkan hanya tampilannya — bedakan ada-orang vs POV. */
const LABEL_GAYA: Record<string, string> = {
  'UGC Product': 'Review Santai ala Pengguna (ada orangnya)',
  'Product Demo': 'Demo Cara Pakai Produk (ada orangnya)',
  'Product Review': 'Ulasan Produk (ada orangnya)',
  'Unboxing': 'Buka Paket / Unboxing (ada orangnya)',
  'Unboxing POV': 'Buka Paket POV (tangan saja, tanpa wajah)',
  'Review POV': 'Ulasan POV (tangan saja, tanpa wajah)',
  'Pamer Varian Model Berjalan': 'Pamer Varian Model Berjalan (catwalk ganti outfit)',
  'Pamer Varian Pegang Hanger': 'Pamer Varian Pegang Hanger (angkat pakaian di hanger)',
  'Listicle': 'Daftar Keunggulan (poin-poin)',
  'Comparison': 'Perbandingan (sebelum vs sesudah / vs pilihan lain)',
  'Problem Solution': 'Masalah & Solusi',
  'Storytelling': 'Bercerita (pengalaman memakai produk)',
}
/** Penjelasan singkat tiap gaya, ditampilkan di bawah pilihan gaya. */
const PENJELASAN_GAYA: Record<string, string> = {
  'UGC Product': 'Presenter bicara santai ke kamera seperti pengguna asli yang merekomendasikan produk — gaya paling umum untuk affiliate.',
  'Product Demo': 'Presenter menunjukkan cara memakai produk langkah demi langkah sambil menjelaskan manfaatnya.',
  'Product Review': 'Presenter mengulas kelebihan produk dari dekat: bahan, detail, dan kesan saat dipakai.',
  'Unboxing': 'Presenter membuka paket di depan kamera dan menunjukkan isi serta kesan pertamanya.',
  'Unboxing POV': 'POV = kamera seperti mata penonton melihat ke bawah: hanya tangan yang membuka paket, tanpa wajah dan tanpa orang. Foto karakter tidak dipakai untuk gaya ini.',
  'Review POV': 'POV = kamera seperti mata penonton melihat ke bawah: hanya tangan yang memegang/menunjukkan produk, tanpa wajah dan tanpa orang. Foto karakter tidak dipakai untuk gaya ini.',
  'Pamer Varian Model Berjalan': 'Model berjalan catwalk santai ke arah kamera sambil outfit berganti tiap varian warna/tipe di menu pamer varian di bawah — isi minimal 2 varian agar ganti outfitnya terlihat. Wajah model tetap sama, suasana berganti mengikuti varian.',
  'Pamer Varian Pegang Hanger': 'Presenter bicara ke kamera sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada, menukar hanger per varian, lalu memegang dua hanger kiri-kanan untuk membandingkan — isi varian warna/tipe di menu pamer varian di bawah (minimal 2 agar bisa ganti dan dibandingkan; tanpa varian, satu produk saja yang dipegang di hanger). Outfit presenter sendiri tidak ikut berganti.',
  'Listicle': 'Presenter menyebut keunggulan produk satu per satu dalam daftar poin yang mudah diikuti penonton.',
  'Comparison': 'Presenter membandingkan keadaan sebelum/sesudah memakai produk, atau produk ini dengan pilihan lain, supaya bedanya terasa.',
  'Problem Solution': 'Dibuka dengan masalah sehari-hari penonton, lalu produk ditunjukkan sebagai solusinya.',
  'Storytelling': 'Presenter bercerita pengalaman memakai produk dari awal sampai hasil akhirnya, seperti testimoni yang mengalir.',
}
const labelGaya = (style: string | undefined | null) => LABEL_GAYA[String(style || '')] || String(style || '-')
const formatRp = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`
const urlHttpValid = (u: string) => { try { const x = new URL(u.trim()); return x.protocol === 'http:' || x.protocol === 'https:' } catch { return false } }
const urlHttpsValid = (u: string) => { try { return new URL(u.trim()).protocol === 'https:' } catch { return false } }

/**
 * Peringatan varian produk untuk satu campaign/form: pamer varian butuh
 * minimal 2 varian, dan varian terlalu banyak untuk durasinya jadi padat
 * (tiap varian < 2,5 detik tidak terbaca). Dipakai panel campaign terpilih,
 * saat ganti durasi, dan sebelum generate satuan/bulk — satu redaksi.
 */
function peringatanVarianProduk(style: string | undefined, productVariants: string | string[] | undefined, durasiDetik: number): string[] {
  const daftar = parseVarianProdukAffiliate(productVariants)
  const hasil: string[] = []
  if (daftar.length === 1) {
    hasil.push(`Baru 1 varian produk (“${daftar[0]}”) — pamer varian belum aktif. Tambahkan minimal 1 varian lagi (total minimal 2) agar video menampilkan ganti warna/tipe, atau kosongkan daftarnya.`)
  } else if (daftar.length < 2 && gayaBerjalanAffiliate(style)) {
    hasil.push('Gaya model berjalan paling bagus dengan minimal 2 varian produk — tanpa varian, model berjalan dengan satu outfit saja dan tidak ada ganti warna/tipe yang dipamerkan.')
  } else if (daftar.length < 2 && gayaHangerAffiliate(style)) {
    hasil.push('Gaya pegang hanger paling bagus dengan minimal 2 varian produk agar hanger bisa ditukar dan dua varian dibandingkan — tanpa varian, presenter memegang satu produk saja di hanger.')
  }
  if (daftar.length > Math.floor(durasiDetik / 2.5)) {
    hasil.push(`${daftar.length} varian dalam video ${durasiDetik} detik itu padat (tiap varian kurang dari 2,5 detik) — kurangi varian atau pakai durasi 15 detik agar tiap varian terbaca.`)
  }
  return hasil
}
const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm'

export default function AffiliateAutomationPage() {
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  const toast = useToastStore((s) => s.addToast)
  const [summary, setSummary] = useState<Summary | null>(null)
  // Wallet untuk harga generate yang jujur di label/tombol: harga per video
  // versi server (wallet.price) + status Unlimited, bukan angka hardcode.
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [campaignId, setCampaignId] = useState<number | null>(null)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  // Teks mentah input jumlah: boleh kosong/0 sementara diketik, dirapikan
  // (clamp 1..maks) saat blur. Number('') di onChange membuat field menghapus
  // jadi "0" lalu ketikan nempel ("010") — itu bug yang diperbaiki di sini.
  const [countText, setCountText] = useState('5')
  // Anti Overclaim: prompt script diberi aturan bahasa hati-hati + varian
  // yang mengandung klaim berlebihan ditandai peringatan (bisa diedit).
  const [antiOverclaim, setAntiOverclaim] = useState(() => { try { return localStorage.getItem('arkx-anti-overclaim') !== 'off' } catch { return true } })
  const [produk, setProduk] = useState({ url: '', name: '', description: '', price: '', image_url: '', category: '', affiliate_url: '' })
  const [campaign, setCampaign] = useState({ product_id: '', name: '', audience: '', language: 'Indonesia', style: 'UGC Product', character_note: '', character_image_url: '', video_duration: 15, audio_mode: 'voiceover' })
  // Menu pamer varian: baris warna/tipe produk (mis. Kaos Hitam, Kemeja Biru).
  const [varianProduk, setVarianProduk] = useState<string[]>([''])
  // Foto produk form (maks 3, urut varian warna): slot 1 = foto utama.
  const [fotoProduk, setFotoProduk] = useState<string[]>([''])
  // Storyboard produk: satu gambar berisi panel-panel foto varian produk (form produk).
  const [storyboardProduk, setStoryboardProduk] = useState('')
  const [antrean, setAntrean] = useState<{ selesai: number; total: number } | null>(null)
  const [logAntrean, setLogAntrean] = useState<string[]>([])
  const [bulkRun, setBulkRun] = useState<BulkRun | null>(null)
  const [socialConnections, setSocialConnections] = useState<SocialConnection[]>([])
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPost[]>([])
  const [connForm, setConnForm] = useState({ platform: 'youtube', label: '', externalId: '', accessToken: '' })
  const [scheduleForm, setScheduleForm] = useState({ connectionId: '', scheduledAt: '' })
  const [selectedVariants, setSelectedVariants] = useState<Set<number>>(new Set())
  const [pippitAccounts, setPippitAccounts] = useState<Array<{ platform_name: string; platform_user_id: string; platform_nick_name: string }>>([])
  // Poll status antrean server (3 detik). Interval disimpan di ref supaya
  // bisa dihentikan saat ganti campaign / unmount; guard cegah dua cek
  // bersamaan kalau request sebelumnya belum kembali.
  const bulkPollRef = useRef<number | null>(null)
  const bulkCekJalan = useRef(false)
  const hentikanPollBulk = useCallback(() => {
    if (bulkPollRef.current !== null) { window.clearInterval(bulkPollRef.current); bulkPollRef.current = null }
  }, [])
  useEffect(() => () => hentikanPollBulk(), [hentikanPollBulk])

  // URL blob: sementara per varian — HANYA untuk unduh manual di sesi ini.
  // Terisi kalau video berhasil digenerate tapi gagal disimpan ke server
  // (saveNexabotResult gagal): varian ditandai `failed`, bukan `done`,
  // dan user masih bisa menyimpan videonya sendiri sebelum menutup tab.
  const [unduhanSementara, setUnduhanSementara] = useState<Record<number, { url: string; nama: string }>>({})
  const hapusUnduhanSementara = useCallback((varianId: number) => {
    setUnduhanSementara((prev) => {
      if (!prev[varianId]) return prev
      URL.revokeObjectURL(prev[varianId].url)
      const sisa = { ...prev }
      delete sisa[varianId]
      return sisa
    })
  }, [])

  // P0-1: satu sumber kebenaran untuk "sedang sibuk" yang tidak bisa basi.
  // `busy` (state) hanya untuk render tombol; semua guard memakai busyRef
  // supaya finally dari satu aksi tidak bisa menghapus flag aksi lain yang
  // sudah jalan (dulu: upload/simpan bisa menutup flag antrean).
  const busyRef = useRef('')
  const aturBusy = useCallback((v: string) => { busyRef.current = v; setBusy(v) }, [])

  // Modal konfirmasi DALAM halaman (pengganti dialog confirm bawaan
  // browser): dialog JavaScript bawaan bisa dibatalkan otomatis oleh
  // browser otomatis/embedded sehingga generate tidak pernah mulai.
  // Modal ini selalu tampil dan bisa diklik: judul, ringkasan, Batal/Ya.
  const [konfirmasi, setKonfirmasi] = useState<{ judul: string; ringkasan: string[]; peringatan?: string[]; tombolYa: string; bahaya?: boolean } | null>(null)
  const konfirmasiResolverRef = useRef<((lanjut: boolean) => void) | null>(null)
  const mintaKonfirmasi = useCallback((isi: { judul: string; ringkasan: string[]; peringatan?: string[]; tombolYa: string; bahaya?: boolean }) => {
    if (konfirmasiResolverRef.current) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      konfirmasiResolverRef.current = resolve
      setKonfirmasi(isi)
    })
  }, [])
  const jawabKonfirmasi = useCallback((lanjut: boolean) => {
    const resolve = konfirmasiResolverRef.current
    konfirmasiResolverRef.current = null
    setKonfirmasi(null)
    resolve?.(lanjut)
  }, [])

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

  useEffect(() => {
    if (!token) return
    let hidup = true
    void fetchNexabotWallet(token).then((w) => { if (hidup && w) setWallet(w) }).catch(() => {})
    return () => { hidup = false }
  }, [token])

  const muatSocial = useCallback(async () => {
    if (!token) return
    try {
      const [c, p] = await Promise.all([api('/social/connections'), api('/social/posts')])
      setSocialConnections(c.connections || [])
      setScheduledPosts(p.posts || [])
      if (!scheduleForm.connectionId && c.connections?.[0]) setScheduleForm((f) => ({ ...f, connectionId: String(c.connections[0].id) }))
    } catch (e: any) { toast(e.message, 'error') }
  }, [api, token, toast]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void muatSocial() }, [muatSocial])

  const simpanKoneksi = async () => {
    if (busy) return
    aturBusy('social-conn')
    try {
      await api('/social/connections', { method: 'POST', body: JSON.stringify(connForm) })
      toast('Koneksi platform tersimpan (token terenkripsi di server)', 'success')
      setConnForm({ platform: 'youtube', label: '', externalId: '', accessToken: '' })
      await muatSocial()
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  const hapusKoneksi = async (id: number) => {
    if (busy) return
    aturBusy('social-del')
    try {
      await api(`/social/connections/${id}`, { method: 'DELETE' })
      toast('Koneksi dihapus. Jadwal yang belum jalan ikut dibatalkan.', 'success')
      await muatSocial()
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  const jadwalkanTerpilih = async () => {
    if (busy) return
    aturBusy('social-sched')
    try {
      const data = await api('/social/schedule', {
        method: 'POST',
        body: JSON.stringify({
          connectionId: Number(scheduleForm.connectionId),
          variantIds: [...selectedVariants],
          scheduledAt: scheduleForm.scheduledAt,
        }),
      })
      toast(`${data.created} video dijadwalkan${data.skipped ? `, ${data.skipped} dilewati (belum selesai)` : ''}`, 'success')
      setSelectedVariants(new Set())
      await muatSocial()
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  const hapusJadwal = async (id: number) => {
    if (busy) return
    aturBusy('social-post-del')
    try {
      await api(`/social/posts/${id}`, { method: 'DELETE' })
      toast('Jadwal dibatalkan', 'success')
      await muatSocial()
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  // Poll status antrean server tiap 3 detik sampai terminal (done/stopped/
  // failed). Satu cek yang gagal (mis. jaringan putus sebentar) tidak
  // menghentikan polling — tick berikut mencoba lagi.
  const mulaiPollBulk = useCallback((id: number) => {
    hentikanPollBulk()
    const cek = async () => {
      if (bulkCekJalan.current) return
      bulkCekJalan.current = true
      try {
        const data = await api(`/campaigns/${id}/bulk`)
        const run = (data.run ?? null) as BulkRun | null
        if (!run) { hentikanPollBulk(); setBulkRun(null); return }
        setBulkRun(run)
        setAntrean({ selesai: run.selesai, total: run.total })
        setLogAntrean(run.log_lines)
        if (run.status === 'done' || run.status === 'stopped' || run.status === 'failed') {
          hentikanPollBulk()
          aturBusy(''); setStatus('')
          if (run.status === 'done') toast(`Antrean selesai: ${run.berhasil}/${run.total} video berhasil${run.error ? ` — ${run.error}` : ''}`, run.berhasil ? 'success' : 'error')
          else if (run.status === 'stopped') toast('Antrean dihentikan', 'success')
          else toast(run.error || 'Antrean gagal', 'error')
          await muat()
          try { setVariants((await api(`/campaigns/${id}/variants`)).variants) } catch { /* abaikan */ }
        }
      } catch { /* coba lagi tick berikut */ }
      finally { bulkCekJalan.current = false }
    }
    void cek()
    bulkPollRef.current = window.setInterval(() => { void cek() }, 3000)
  }, [api, aturBusy, hentikanPollBulk, muat, toast])

  const muatVarian = useCallback(async (id: number) => {
    setCampaignId(id)
    hentikanPollBulk()
    try { setVariants((await api(`/campaigns/${id}/variants`)).variants) }
    catch (e: any) { toast(e.message, 'error') }
    // Antrean server yang masih jalan: lanjutkan tampilan progresnya —
    // tab di-refresh pun progres tidak hilang.
    try {
      const data = await api(`/campaigns/${id}/bulk`)
      const run = (data.run ?? null) as BulkRun | null
      setBulkRun(run)
      if (run) { setAntrean({ selesai: run.selesai, total: run.total }); setLogAntrean(run.log_lines) }
      if (run && (run.status === 'running' || run.status === 'stopping')) {
        aturBusy('antrean')
        mulaiPollBulk(id)
      } else if (busyRef.current === 'antrean') {
        // Pindah dari campaign yang antreannya sudah selesai di tempat lain.
        aturBusy('')
      }
    } catch { /* status antrean gagal dibaca — varian tetap tampil */ }
  }, [api, toast, aturBusy, hentikanPollBulk, mulaiPollBulk])

  // Upload foto (produk/karakter) ke storage permanen ARKX; URL hasilnya
  // disimpan di form. Upload file lebih akurat daripada URL eksternal yang
  // bisa gagal diambil browser (CORS/hotlink) saat generate.
  const uploadFoto = async (file: File | undefined, terapkan: (url: string) => void) => {
    if (!file) return
    if (busyRef.current) { toast('Tunggu proses yang sedang berjalan selesai dulu', 'error'); return }
    if (!file.type.startsWith('image/')) { toast('File harus gambar', 'error'); return }
    if (file.size > 10 * 1024 * 1024) { toast('Foto maksimal 10MB', 'error'); return }
    aturBusy('upload')
    try {
      // Kompres dulu (maks 768px) supaya upload ke R2 lebih cepat; kalau
      // kompres gagal, pakai file aslinya.
      const untukUpload = await compressForApi(file).catch(() => file)
      const namaAman = sanitasiNamaFile(untukUpload.name)
      const hasil = await uploadBlobToCdn(untukUpload, `affiliate-${Date.now()}-${namaAman}`, (pct) => {
        setStatus(`Upload foto… ${pct}%`)
      })
      if (!hasil.ok || !hasil.url) throw new Error(hasil.error || 'Upload foto gagal')
      terapkan(hasil.url)
      toast('Foto terupload', 'success')
    } catch (e: any) { toast(e.message || 'Upload foto gagal', 'error') } finally { aturBusy(''); setStatus('') }
  }

  const simpanProduk = async () => {
    if (busyRef.current) return
    // Validasi klien field wajib sebelum POST (selaras aturan server):
    // member langsung tahu yang kurang, tanpa round-trip error.
    if (!produk.url.trim()) { toast('URL produk wajib diisi', 'error'); return }
    if (!urlHttpValid(produk.url)) { toast('URL produk harus http/https yang valid (mis. https://shopee.co.id/…)', 'error'); return }
    if (!produk.name.trim()) { toast('Nama produk wajib diisi', 'error'); return }
    if (produk.affiliate_url.trim() && !urlHttpValid(produk.affiliate_url)) { toast('URL affiliate harus http/https yang valid, atau kosongkan', 'error'); return }
    const fotoTidakValid = parseFotoProdukAffiliate(fotoProduk).findIndex((u) => !urlHttpsValid(u))
    if (fotoTidakValid >= 0) { toast(`URL foto produk ke-${fotoTidakValid + 1} harus https yang valid — upload fotonya atau perbaiki URL-nya`, 'error'); return }
    if (storyboardProduk.trim() && !urlHttpsValid(storyboardProduk)) { toast('URL storyboard produk harus https yang valid, atau kosongkan', 'error'); return }
    aturBusy('produk')
    try {
      await api('/products', { method: 'POST', body: JSON.stringify({ ...produk, image_url: '', image_urls: parseFotoProdukAffiliate(fotoProduk), storyboard_url: storyboardProduk.trim() }) })
      setProduk({ url: '', name: '', description: '', price: '', image_url: '', category: '', affiliate_url: '' })
      setFotoProduk([''])
      setStoryboardProduk('')
      toast('Produk tersimpan', 'success'); await muat()
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  const simpanCampaign = async () => {
    if (busyRef.current) return
    // Validasi klien field wajib sebelum POST (selaras aturan server).
    if (!campaign.product_id || !products.some((p) => p.id === Number(campaign.product_id))) { toast('Pilih produk dulu untuk campaign ini', 'error'); return }
    if (!campaign.name.trim()) { toast('Nama campaign wajib diisi', 'error'); return }
    if (campaign.character_image_url.trim() && !urlHttpsValid(campaign.character_image_url)) { toast('URL foto karakter harus https yang valid — upload fotonya atau hapus dulu', 'error'); return }
    aturBusy('campaign')
    try {
      const data = await api('/campaigns', { method: 'POST', body: JSON.stringify({ ...campaign, product_id: Number(campaign.product_id), product_variants: parseVarianProdukAffiliate(varianProduk) }) })
      toast('Campaign tersimpan', 'success'); await muat(); await muatVarian(data.campaign.id)
    } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
  }

  // Hapus produk + konfirmasi: cascade DB menghapus semua campaign dan
  // variannya, jadi jumlah yang ikut terhapus harus disebut dulu.
  const hapusProduk = async (p: Product) => {
    if (busyRef.current) return
    const camps = campaigns.filter((c) => c.product_id === p.id)
    const jumlahVarian = camps.reduce((s, c) => s + (c.variant_count ?? 0), 0)
    const lanjut = await mintaKonfirmasi({
      judul: `Hapus produk "${p.name}"?`,
      ringkasan: [`Ini juga menghapus ${camps.length} campaign dan ${jumlahVarian} varian di dalamnya.`, 'Tindakan ini tidak bisa dikembalikan.'],
      tombolYa: 'Ya, Hapus',
      bahaya: true,
    })
    if (!lanjut) return
    try {
      await api(`/products/${p.id}`, { method: 'DELETE' })
      if (campaignId && camps.some((c) => c.id === campaignId)) { setCampaignId(null); setVariants([]) }
      toast('Produk dihapus', 'success'); await muat()
    } catch (e: any) { toast(e.message || 'Gagal menghapus produk', 'error') }
  }

  const hapusCampaign = async (c: Campaign) => {
    if (busyRef.current) return
    const lanjut = await mintaKonfirmasi({
      judul: `Hapus campaign "${c.name}"?`,
      ringkasan: [`Ini juga menghapus ${c.variant_count ?? 0} varian di dalamnya.`, 'Tindakan ini tidak bisa dikembalikan.'],
      tombolYa: 'Ya, Hapus',
      bahaya: true,
    })
    if (!lanjut) return
    try {
      await api(`/campaigns/${c.id}`, { method: 'DELETE' })
      if (campaignId === c.id) { setCampaignId(null); setVariants([]) }
      toast('Campaign dihapus', 'success'); await muat()
    } catch (e: any) { toast(e.message || 'Gagal menghapus campaign', 'error') }
  }

  const hapusVarian = async (v: Variant) => {
    if (busyRef.current) return
    const lanjut = await mintaKonfirmasi({
      judul: `Hapus varian "${v.hook || `#${v.id}`}"?`,
      ringkasan: ['Tindakan ini tidak bisa dikembalikan.'],
      tombolYa: 'Ya, Hapus',
      bahaya: true,
    })
    if (!lanjut) return
    try {
      await api(`/variants/${v.id}`, { method: 'DELETE' })
      hapusUnduhanSementara(v.id)
      setVariants((rows) => rows.filter((r) => r.id !== v.id))
      toast('Varian dihapus', 'success'); await muat()
    } catch (e: any) { toast(e.message || 'Gagal menghapus varian', 'error') }
  }

  // Campaign/produk yang sudah ada (mis. parfum yang kemarin dites) bisa
  // diganti fotonya langsung dari campaign terpilih, tanpa membuat ulang
  // produk/campaign/script yang sudah jadi.
  const gantiFotoTerpilih = async (jenis: 'produk' | 'karakter', url: string) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp) return
    try {
      if (jenis === 'produk') {
        await api(`/products/${camp.product_id}`, { method: 'PATCH', body: JSON.stringify({ image_url: url }) })
      } else {
        await api(`/campaigns/${camp.id}`, { method: 'PATCH', body: JSON.stringify({ character_image_url: url }) })
      }
      toast(jenis === 'produk' ? 'Foto produk campaign diperbarui' : url ? 'Foto karakter campaign diperbarui' : 'Foto karakter campaign dihapus', 'success')
      await muat()
    } catch (e: any) { toast(e.message || 'Gagal memperbarui foto', 'error') }
  }

  // Ganti daftar foto produk campaign terpilih sekaligus (maks 3, urut
  // varian warna). Dipakai tombol tambah/hapus foto di panel campaign.
  const gantiFotoProdukTerpilih = async (daftar: string[]) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp) return
    try {
      const bersih = parseFotoProdukAffiliate(daftar)
      await api(`/products/${camp.product_id}`, { method: 'PATCH', body: JSON.stringify({ image_urls: bersih }) })
      toast(bersih.length ? `${bersih.length} foto produk tersimpan — otomatis dipakai semua gaya` : 'Foto produk dihapus', 'success')
      await muat()
    } catch (e: any) { toast(e.message || 'Gagal memperbarui foto produk', 'error') }
  }

  // Ganti/hapus storyboard produk campaign terpilih (satu gambar panel).
  const gantiStoryboardTerpilih = async (url: string) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp) return
    try {
      await api(`/products/${camp.product_id}`, { method: 'PATCH', body: JSON.stringify({ storyboard_url: url }) })
      toast(url ? 'Storyboard produk tersimpan — dipakai sebagai satu referensi produk' : 'Storyboard produk dihapus', 'success')
      await muat()
    } catch (e: any) { toast(e.message || 'Gagal memperbarui storyboard produk', 'error') }
  }

  // Durasi video campaign terpilih bisa diubah tanpa membuat ulang campaign
  // atau script yang sudah ada — varian yang sudah digenerate tidak berubah,
  // yang berikutnya memakai durasi baru (dan script baru menyesuaikan).
  const gantiDurasiTerpilih = async (durasi: number) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp || durasiVideoAffiliate(camp.video_duration) === durasiVideoAffiliate(durasi)) return
    try {
      await api(`/campaigns/${camp.id}`, { method: 'PATCH', body: JSON.stringify({ video_duration: durasiVideoAffiliate(durasi) }) })
      toast(`Durasi video campaign diubah ke ${durasiVideoAffiliate(durasi)} detik`, 'success')
      // Durasi baru bisa membuat varian jadi padat / pamer varian belum
      // aktif — ingatkan langsung saat diganti, bukan saat generate gagal.
      for (const peringatan of peringatanVarianProduk(camp.style, camp.product_variants, durasiVideoAffiliate(durasi))) {
        toast(`⚠ ${peringatan}`, 'error')
      }
      await muat()
    } catch (e: any) { toast(e.message || 'Gagal mengubah durasi video', 'error') }
  }
  const gantiAudioPovTerpilih = async (mode: string) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp || (camp.audio_mode || 'voiceover') === mode) return
    try {
      await api(`/campaigns/${camp.id}`, { method: 'PATCH', body: JSON.stringify({ audio_mode: mode }) })
      setCampaigns((rows) => rows.map((c) => (c.id === camp.id ? { ...c, audio_mode: mode } : c)))
      toast(mode === 'sinematik' ? 'Audio POV: sinematik (musik saja, tanpa voiceover)' : 'Audio POV: voiceover Omni 1.2 tanpa musik')
    } catch (e: any) { toast(e?.message || 'Gagal mengganti audio POV', 'error') }
  }

  // Daftar varian produk campaign terpilih bisa diubah tanpa membuat ulang
  // campaign; script/video berikutnya memakai daftar baru.
  const gantiVarianProdukTerpilih = async (teksBaris: string) => {
    const camp = campaigns.find((c) => c.id === campaignId)
    if (!camp) return
    const daftar = parseVarianProdukAffiliate(teksBaris)
    if (daftar.join('\n') === parseVarianProdukAffiliate(camp.product_variants).join('\n')) return
    try {
      await api(`/campaigns/${camp.id}`, { method: 'PATCH', body: JSON.stringify({ product_variants: daftar }) })
      toast(daftar.length >= 2 ? `Pamer varian aktif: ${daftar.join(', ')}` : 'Daftar varian produk diperbarui', 'success')
      for (const peringatan of peringatanVarianProduk(camp.style, daftar, durasiVideoAffiliate(camp.video_duration))) {
        toast(`⚠ ${peringatan}`, 'error')
      }
      await muat()
    } catch (e: any) { toast(e.message || 'Gagal memperbarui varian produk', 'error') }
  }

  // Script massal via Gemini relay yang sama dengan ARKX Animasi.
  // Dipecah per VARIAN_PER_PANGGILAN_SCRIPT varian: satu panggilan besar
  // rawan JSON terpotong/timeout dan satu varian tidak lengkap menggagalkan
  // seluruh batch. Varian tidak lengkap per chunk dilewati (dilaporkan),
  // chunk yang valid tetap tersimpan.
  const generateScript = async () => {
    const camp = campaigns.find((c) => c.id === campaignId)
    const prod = products.find((p) => p.id === camp?.product_id)
    if (!camp || !prod || !token || busyRef.current) return
    if (summary?.aiStudio?.tercapai && kunciGeminiPribadi().length === 0) {
      toast(`Batas AI Studio hari ini tercapai (${summary.aiStudio.terpakai}/${summary.aiStudio.batas}). Coba lagi besok.`, 'error')
      return
    }
    const jumlah = Math.min(MAKS_VARIAN_PER_GENERATE, Math.max(1, Math.floor(Number(countText)) || 1))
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
    aturBusy('script')
    let tersimpan = 0
    let dilewati = 0
    // Anti-duplikat lawan varian LAMA campaign ini (bukan hanya sesama
    // batch baru): tanda pembuka script lama ditanam sejak awal, dan hook
    // lama disebut di prompt supaya Gemini tidak mengulang sudut/redaksi
    // yang sudah pernah dibuat untuk campaign yang sama.
    const varianLama = variants.filter((v) => v.campaign_id === camp.id)
    const tandaTerpakai = new Set<string>(varianLama.map((v) => tandaDuplikatScriptAffiliate(v.script || '', v.hook || '')))
    const scriptTerpakai: string[] = varianLama.map((v) => v.script || '').filter(Boolean)
    const hookLama = varianLama.map((v) => String(v.hook || '').trim()).filter(Boolean).slice(-24)
    const hookBaru: string[] = []
    try {
      // Retry parsial sampai jumlah tercapai (perbaikan 26 Des 2026:
      // generate 5 script gagal total karena satu chunk duplikat/tidak
      // lengkap langsung menyerah). Chunk kecil 5 per panggilan, yang
      // kurang diminta lagi dengan seed/sudut digeser, yang sudah
      // tersimpan tidak diulang. Maks percobaan dibatasi supaya AI
      // yang benar-benar down tidak menggantung halaman.
      const durasiScript = durasiVideoAffiliate(camp.video_duration)
      const SUDUT_VARIAN_SCRIPT = [
        'hook menantang penasaran: buka dengan pertanyaan/tantangan spesifik tentang produk yang membuat penonton penasaran dan berhenti scroll, jawabnya baru tampak lewat produknya — bukan clickbait kosong, kata mudah saja',
        'pembuka masalah atau keluhan sehari-hari yang diselesaikan produk',
        'keunggulan bahan dan kenyamanan saat dipakai',
        'cara pakai dan padu-padankan dengan outfit lain',
        'perbandingan antarwarna atau antarvarian produk',
        'detail jahitan dan kualitas dari dekat',
        'momen gaya hidup: bekerja, jalan santai, atau acara santai',
        'ajakan promo dengan urgensi halus',
        'pertanyaan langsung ke penonton',
        'kesalahan umum saat memilih produk seperti ini',
        'reaksi pertama saat melihat/mencoba produk',
        'untuk siapa produk ini paling cocok dan kenapa',
      ]
      const geserSudut = varianLama.length
      const maksPercobaan = Math.max(4, Math.ceil(jumlah / VARIAN_PER_PANGGILAN_SCRIPT) * 4)
      let percobaan = 0
      let kesalahanTerakhir = ''
      while (tersimpan < jumlah && percobaan < maksPercobaan) {
        percobaan++
        const sisa = jumlah - tersimpan
        const ukuranChunk = Math.min(VARIAN_PER_PANGGILAN_SCRIPT, sisa)
        const mulai = tersimpan
        const geserSeed = (percobaan - 1) * 7
        setStatus(`Membuat varian script ${mulai + 1}-${mulai + ukuranChunk} dari ${jumlah}${tersimpan ? ` (${tersimpan} sudah tersimpan)` : ''}…`)
        try {
          const daftarSudut = Array.from({ length: ukuranChunk }, (_, i) => `${mulai + i + 1}) ${SUDUT_VARIAN_SCRIPT[(geserSudut + mulai + geserSeed + i) % SUDUT_VARIAN_SCRIPT.length]}`).join('; ')
          const daftarPolaHook = Array.from({ length: ukuranChunk }, (_, i) => `${mulai + i + 1}) pola ${POLA_HOOK_AFFILIATE[(geserSudut + mulai + geserSeed + i) % POLA_HOOK_AFFILIATE.length]}`).join('; ')
          const prompt = [
            `Buat ${ukuranChunk} variasi konten affiliate gaya "${camp.style}" dalam bahasa ${camp.language}, untuk video vertikal ${durasiScript} detik.`,
            `Produk: ${prod.name}. Deskripsi: ${prod.description || '-'}. Harga: ${prod.price || '-'}. Kategori: ${prod.category || '-'}.`,
            `Target audiens: ${camp.audience || 'umum'}. Catatan karakter: ${camp.character_note || '-'}.`,
            panduanNarasiAffiliate(camp.style, durasiScript, camp.product_variants, { antiOverclaim, harga: prod.price || undefined, namaProduk: prod.name, deskripsiProduk: prod.description, kategoriProduk: prod.category }),
            gayaHangerAffiliate(camp.style)
              ? 'Setiap varian: hook menantang 1 kalimat (6-8 kata untuk 15 detik), script voiceover sebagai satu narasi mengalir (bukan bullet), cta wajib persis "Klik keranjang sekarang jangan sampai habis." (tidak boleh kosong/berbeda), caption siap posting, hashtags (8-12, pisah spasi), video_prompt bahasa Inggris singkat untuk video vertikal 9:16 gaya pegang hanger: presenter yang sama wajah besar menghadap kamera dan BERBICARA langsung ke kamera sejak detik 0 sampai CTA selesai (mulut bergerak jelas lip-sync) sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada, menukar hanger per varian, dan fase terakhir memegang dua hanger sekaligus kiri-kanan membandingkan dua varian terakhir; outfit presenter sendiri tetap sama sepanjang video, latar sama atau berubah ringan saja. DILARANG outfit presenter ikut berganti, pose senyum mulut tertutup diam, dan pakaian di hanger menutupi wajah/mulut.'
              : gayaPovAffiliate(camp.style)
              ? 'Setiap varian: hook menantang 1 kalimat (6-8 kata untuk 15 detik), script voiceover sebagai satu narasi mengalir (bukan bullet), cta wajib persis "Klik keranjang sekarang jangan sampai habis." (tidak boleh kosong/berbeda), caption siap posting, hashtags (8-12, pisah spasi), video_prompt bahasa Inggris untuk video vertikal 9:16 gaya POV: kamera sudut pandang orang pertama, HANYA tangan yang membuka/memegang/menunjukkan produk, tanpa wajah/orang/cermin, narasi voiceover.'
              : gayaBerjalanAffiliate(camp.style)
                ? 'Setiap varian: hook menantang 1 kalimat (6-8 kata untuk 15 detik), script voiceover sebagai satu narasi mengalir (bukan bullet), cta wajib persis "Klik keranjang sekarang jangan sampai habis." (tidak boleh kosong/berbeda), caption siap posting, hashtags (8-12, pisah spasi), video_prompt bahasa Inggris untuk video vertikal 9:16 gaya model berjalan multi-scene: model yang sama berjalan santai natural di teras rooftop modern, banyak scene dengan angle kamera berganti-ganti dari depan, samping profil, dan tiga perempat (kamera tracking/panning mengikuti langkah, pakaian terlihat jelas dari depan dan samping), BERBICARA ke kamera sejak detik 0 sampai CTA selesai (mulut terlihat lip-sync), outfit berganti tiap varian warna/tipe, wajah tetap sama. DILARANG hanya berjalan lurus dari depan satu angle, full-body jauh, pose senyum mulut tertutup diam, dan membelakangi kamera sampai mulut tidak terlihat.'
                : 'Setiap varian: hook menantang 1 kalimat (6-8 kata untuk 15 detik), script voiceover sebagai satu narasi mengalir (bukan bullet), cta wajib persis "Klik keranjang sekarang jangan sampai habis." (tidak boleh kosong/berbeda), caption siap posting, hashtags (8-12, pisah spasi), video_prompt bahasa Inggris untuk video vertikal 9:16: presenter MEDIUM SHOT pinggang ke atas (atau lebih dekat), wajah besar, SELALU menghadap kamera sambil memegang/menunjukkan produk di samping wajah/badan tanpa menutupi mulut, dan BERBICARA langsung ke kamera sejak detik 0 sampai CTA selesai dengan mulut bergerak jelas mengartikulasi narasi ( bukan adegan membelakangi/b-roll bisu/pose senyum mulut tertutup diam/full-body jauh wajah kecil).',
            'DILARANG membuat klaim produk di luar data di atas (manfaat, garansi, diskon, testimoni). Bahasa natural.',
            `WAJIB BERBEDA ANTARVARIAN — sudut tiap varian PERSIS berurutan: ${daftarSudut}. Pola hook tiap varian PERSIS berurutan dari bank 24 pola: ${daftarPolaHook}. DILARANG hook/script antarvarian yang hanya berganti sinonim, membuka dengan kata atau kalimat pertama yang sama, atau memakai struktur kalimat yang sama; kata pertama hook DAN script tiap varian wajib berbeda satu sama lain; CTA semua varian wajib persis "Klik keranjang sekarang jangan sampai habis." sekali. Hook tiap varian wajib menantang dan memancing penasaran secara spesifik tentang produk ini (pertanyaan/tantangan yang jawabnya ada di video), bukan pembuka generik, dan semua kata script wajib kata mudah pendek (maksimal 10 huruf di luar nama varian/produk, tanpa -nya panjang dan tanpa kata sulit seperti perhatikan/diremehkan/dilewatkan/mengejutkan/menentukan).`,
            ...((hookLama.length || hookBaru.length) ? [`DILARANG mengulang atau meniru hook/script varian LAMA campaign ini yang sudah pernah dibuat: ${[...hookLama, ...hookBaru].slice(-24).map((h) => `“${h}”`).join('; ')}. Sudut, kata pertama, dan redaksi varian baru wajib berbeda dari daftar lama itu.`] : []),
          ].join('\n')
          const geminiBody = {
            contents: [{ parts: [{ text: prompt }] }],
            systemInstruction: { parts: [{ text: 'Kamu penulis konten affiliate. Output JSON sesuai skema.' }] },
            generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: percobaan > 1 ? 1.1 : 1.0 },
          }
          let hasil: any = null
          const kunciPribadi = kunciGeminiPribadi()
          if (kunciPribadi.length > 0) {
            setStatus(`Membuat script dengan Gemini pribadi (${kunciPribadi.length} key)…`)
            const rotasi = await putarGemini({
              body: geminiBody,
              onSwitch: (from, to, alasan) => setStatus(`Key Gemini ${from.name || from.id} gagal (${alasan.slice(0, 60)}) → pindah ke ${to.name || to.id}…`),
            })
            if (rotasi.ok) hasil = rotasi.data
            else toast(`Semua API Gemini pribadi gagal: ${rotasi.error} — memakai AI ARKX`, 'error')
          }
          if (!hasil) {
            const res = await fetch('/api/public/studio-ai/v1beta/models/gemini-3.1-flash-lite:generateContent', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify(geminiBody),
              signal: AbortSignal.timeout(90000),
            })
            hasil = await res.json().catch(() => null)
            if (!res.ok) throw new Error(hasil?.error?.message || `Gemini HTTP ${res.status}`)
          }
          const teks = (hasil.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || '').join('')
          let parsed: any = null
          try { parsed = JSON.parse(teks) } catch {
            const cocok = teks.match(/\{[\s\S]*\}/)
            if (cocok) { try { parsed = JSON.parse(cocok[0]) } catch { parsed = null } }
          }
          if (!parsed) throw new Error('AI mengembalikan format yang tidak terbaca')
          const mentah = (Array.isArray(parsed.variants) ? parsed.variants : []).slice(0, ukuranChunk + 2)
          const varianProduk = parseVarianProdukAffiliate(camp.product_variants)
          const videoPromptBawaan = gayaHangerAffiliate(camp.style)
            ? 'Vertical 9:16 video, presenter faces camera speaking lip-sync while holding each clothing variant on a wooden hanger, swapping hangers per variant, final phase holding two hangers left and right.'
            : gayaPovAffiliate(camp.style)
              ? 'Vertical 9:16 POV video, first-person camera looking down, only hands opening and showing the product on a clean table, no face or person.'
              : gayaBerjalanAffiliate(camp.style)
                ? 'Vertical 9:16 video, same model walking naturally on a modern rooftop terrace, multi-scene front/side/three-quarter tracking angles, speaking to camera lip-sync, outfit changes per variant.'
                : 'Vertical 9:16 video, presenter medium shot facing camera speaking lip-sync while showing the product beside the face without covering the mouth.'
          const hookTerpakai = [...hookLama, ...hookBaru]
          let daftar = mentah
            .map((v: any, i: number) => {
              const seed = varianLama.length + mulai + geserSeed + i
              // Field kosong dilengkapi, bukan dibuang: script/hook/cta
              // campaign bervarian dibangun template deterministik oleh
              // rapikanNarasiAffiliate, video_prompt/caption/hashtag ada
              // bawaan aman per gaya. Satu field kosong AI tidak lagi
              // menggagalkan varian (apalagi seluruh batch).
              const scriptMentah = String(v?.script || v?.hook || '')
              const rapi = rapikanNarasiAffiliate(scriptMentah, String(v?.cta || ''), durasiScript, camp.product_variants, { harga: prod?.price, namaProduk: prod?.name, deskripsiProduk: prod?.description, kategoriProduk: prod?.category, gaya: camp.style, seed, hookTerpakai })
              let hook = rapi.hook || String(v?.hook || '').trim()
              let script = rapi.script
              let cta = rapi.cta
              if (!script && hook) script = hook
              if (!hook && script) hook = script.split(/(?<=[.!?…])\s+/)[0]
              if (!cta) cta = 'Klik keranjang sekarang jangan sampai habis.'
              // Anti Overclaim ON: klaim berlebihan di script/CTA diganti
              // template aman, di caption diganti caption netral — bukan
              // varian dibuang/generate gagal.
              if (antiOverclaim && deteksiOverclaimDenganProduk([script, cta], `${prod.name} ${prod.description || ''}`).length) {
                const tpl = templateDialogAffiliate({ gaya: camp.style, varian: varianProduk, durasiDetik: durasiScript, seed, harga: prod?.price, namaProduk: prod?.name, deskripsiProduk: prod?.description, kategoriProduk: prod?.category })
                hook = tpl.hook; script = tpl.script; cta = tpl.cta
              }
              if (hook) hookTerpakai.push(hook)
              let captionMentah = String(v?.caption || '')
              let hashtagMentah = String(v?.hashtags || '')
              if (antiOverclaim && deteksiOverclaimDenganProduk([captionMentah, hashtagMentah], `${prod.name} ${prod.description || ''}`).length) {
                captionMentah = `${prod.name} — ${hook}`
                hashtagMentah = '#affiliate #fyp #racunbelanja'
              }
              if (!captionMentah.trim()) captionMentah = `${prod.name} — ${hook}`
              if (!hashtagMentah.trim()) hashtagMentah = '#affiliate #fyp #racunbelanja'
              const cap = sanitasiCaptionVarianAffiliate(captionMentah, hashtagMentah, camp.product_variants)
              return {
                ...v, hook, script, cta,
                caption: cap.caption, hashtags: cap.hashtags,
                video_prompt: String(v?.video_prompt || '').trim() || videoPromptBawaan,
              }
            })
            .filter((v: any) => !varianScriptTidakLengkap(v || {}))
          // Dedupe cerdas: hanya duplikat persis/parafrase pola sama yang
          // dibuang. Hook beda pola dengan badan template bersama (kaos
          // 2 warna) BUKAN duplikat. Yang terbuang diminta lagi di
          // percobaan berikutnya dengan seed digeser.
          daftar = daftar.filter((v: any) => {
            const tanda = tandaDuplikatScriptAffiliate(String(v.script || ''), String(v.hook || ''))
            const duplikat = scriptTerpakai.some((lama: string) => scriptMiripAffiliate(lama, String(v.script || ''), camp.product_variants))
            if (duplikat) return false
            tandaTerpakai.add(tanda)
            scriptTerpakai.push(String(v.script || ''))
            return true
          }).slice(0, sisa)
          dilewati += Math.max(0, mentah.length - daftar.length)
          if (!daftar.length) {
            kesalahanTerakhir = 'AI mengembalikan varian duplikat/tidak lengkap'
            continue
          }
          const data = await api(`/campaigns/${camp.id}/scripts`, { method: 'POST', body: JSON.stringify({ count: daftar.length, style: camp.style, variants: daftar }) })
          const masuk = Array.isArray(data.variants) ? data.variants.length : daftar.length
          tersimpan += masuk
          for (const v of daftar.slice(0, masuk)) if (v.hook) hookBaru.push(String(v.hook))
        } catch (e: any) {
          kesalahanTerakhir = String(e?.message || 'Generate script gagal')
          // Batas AI server/auth tidak akan sembuh dengan retry — berhenti.
          if (/kuota|quota|batas .*tercapai|tercapai|401|403|429|unauthorized|forbidden/i.test(kesalahanTerakhir)) break
        }
      }
      if (!tersimpan) throw new Error(kesalahanTerakhir ? `Generate script gagal: ${kesalahanTerakhir}. Coba lagi sebentar.` : 'Generate script gagal. Coba lagi sebentar.')
      if (tersimpan < jumlah) toast(`${tersimpan} dari ${jumlah} varian script tersimpan — sisanya belum berhasil dibuat, klik Generate script AI lagi untuk menambah.`, 'error')
      if (tersimpan >= jumlah) toast(`${tersimpan} varian script tersimpan${dilewati ? ` (${dilewati} duplikat diganti variasi lain)` : ''}`, 'success')
      await muat(); await muatVarian(camp.id)
    } catch (e: any) {
      const pesanAsli = String(e.message || 'Generate script gagal')
      const pesan = /high demand|overload|UNAVAILABLE|temporar/i.test(pesanAsli)
        ? 'AI sedang sibuk (high demand). Coba lagi sebentar, atau tambah API key Gemini lain di menu Gemini API Keys supaya otomatis pindah key.'
        : pesanAsli
      toast(`${pesan}${tersimpan ? ` — ${tersimpan} varian yang sudah jadi tetap tersimpan.` : ''}`, 'error')
      await muat()
      if (campaignId) { try { await muatVarian(campaignId) } catch { /* abaikan */ } }
    }
    finally { aturBusy(''); setStatus('') }
  }

  const patchVarian = async (v: Variant, patch: Partial<Variant>) => {
    const data = await api(`/variants/${v.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    setVariants((rows) => rows.map((r) => (r.id === v.id ? data.variant : r)))
    return data.variant as Variant
  }

  // Edit varian (onBlur) dengan await + toast: sebelumnya gagal PATCH diam-diam
  // dan tampilan tetap menunjukkan teks baru sampai refresh berikutnya.
  const simpanEditVarian = async (v: Variant, patch: Partial<Variant>) => {
    try {
      await patchVarian(v, patch)
    } catch (e: any) {
      toast(`Gagal menyimpan edit varian: ${e?.message || 'coba lagi'}`, 'error')
      // Kembalikan tampilan ke data server supaya tidak menyesatkan.
      if (campaignId) await muatVarian(campaignId)
    }
  }

  // Foto referensi -> ingredient i2v (data URI). Gagal ambil (CORS/dll)
  // mengembalikan alasan gagal supaya pemanggil bisa memberi tahu user —
  // sebelumnya gagal diam-diam dan video dibuat tanpa referensi (t2v).
  const mediaFoto = async (imageUrl: string, label: string): Promise<{ media?: string; gagal?: string }> => {
    if (!imageUrl) return {}
    try {
      const res = await fetch(imageUrl, { signal: AbortSignal.timeout(15000) })
      if (!res.ok) return { gagal: `${label} gagal diambil (HTTP ${res.status})` }
      const tipe = res.headers.get('content-type') || ''
      if (tipe && !tipe.startsWith('image/')) return { gagal: `${label} bukan gambar (${tipe})` }
      const blob = await res.blob()
      if (blob.size > 10 * 1024 * 1024) return { gagal: `${label} terlalu besar (${(blob.size / 1024 / 1024).toFixed(1)}MB)` }
      const file = new File([blob], 'referensi.jpg', { type: blob.type || 'image/jpeg' })
      const kecil = await compressForApi(file)
      const buf = await kecil.arrayBuffer()
      let bin = ''
      new Uint8Array(buf).forEach((b) => { bin += String.fromCharCode(b) })
      return { media: `data:image/jpeg;base64,${btoa(bin)}` }
    } catch (e: any) {
      if (e?.name === 'TimeoutError') return { gagal: `${label} timeout saat diambil (15 detik)` }
      return { gagal: `${label} gagal diambil (${e?.message || 'CORS/URL tidak bisa diakses'})` }
    }
  }

  // Gabung beberapa data URI foto produk menjadi satu grid horizontal
  // (tiap sel 512x640 cover-crop) sebagai satu data URI. Audit live
  // 24 Des 2026: upstream i2v sesi cookie gagal render instan untuk
  // >2 media per job — grid menjaga total media terkirim <= 2.
  const gabungGridBrowser = async (daftar: string[]): Promise<string | null> => {
    try {
      const imgs = await Promise.all(daftar.map((src) => new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image()
        im.onload = () => resolve(im)
        im.onerror = () => reject(new Error('gambar grid gagal dimuat'))
        im.src = src
      })))
      const canvas = document.createElement('canvas')
      canvas.width = 512 * imgs.length
      canvas.height = 640
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      imgs.forEach((im, i) => {
        const skala = Math.max(512 / im.naturalWidth, 640 / im.naturalHeight)
        const w = im.naturalWidth * skala
        const h = im.naturalHeight * skala
        ctx.drawImage(im, i * 512 + (512 - w) / 2, (640 - h) / 2, w, h)
      })
      return canvas.toDataURL('image/jpeg', 0.85)
    } catch {
      return null
    }
  }

  // Siapkan media referensi sekali per antrean: [karakter, ...fotoProduk]
  // dengan foto produk sampai 3 mengikuti urutan varian warna. Gaya POV
  // tetap tanpa foto karakter (tangan saja).
  const siapkanMedia = async (camp?: Campaign, prod?: Product) => {
    const daftarFoto = parseFotoProdukAffiliate(prod?.image_urls || prod?.image_url || '')
    const ambilKarakter = (): Promise<{ media?: string; gagal?: string }> =>
      gayaPovAffiliate(camp?.style) ? Promise.resolve<{ media?: string; gagal?: string }>({}) : mediaFoto(camp?.character_image_url || '', 'Foto karakter')
    // Storyboard upload (satu gambar panel-panel produk) diutamakan:
    // terkirim sebagai satu media produk. Gagal -> jalur foto satuan/grid.
    const storyboardUrl = (prod?.storyboard_url || '').trim()
    let gagalStoryboard: string | undefined
    // POV: storyboard/poster tidak pernah dikirim (model menganimasikan
    // posternya utuh tanpa tangan — bukti live 25 Des 2026). Maks satu
    // foto produk bersih; tanpa itu t2v, varian dikunci teks prompt.
    if (gayaPovAffiliate(camp?.style)) {
      const satuFoto = daftarFoto.slice(0, 1)
      const produkSatu = await Promise.all(satuFoto.map((url) => mediaFoto(url, 'Foto produk')))
      if (satuFoto.length && produkSatu[0]?.gagal) {
        throw new Error(`Generate dibatalkan sebelum saldo dipotong: ${produkSatu[0].gagal}. Perbaiki/hapus foto itu di panel campaign, lalu coba lagi.`)
      }
      const produkList = produkSatu.map((x) => x.media).filter((m): m is string => !!m)
      return {
        karakter: undefined, produk: produkList[0], produkList,
        digabungFotoProduk: false, storyboard: false,
        jumlahFotoProduk: produkList.length, gagal: [] as string[],
        media: produkList,
      }
    }
    // Hanger: storyboard tidak dikirim (model memakaikan kemejanya ke
    // presenter tanpa hanger — bukti live 25 Des 2026). Karakter +
    // maks satu foto produk bersih saja.
    if (gayaHangerAffiliate(camp?.style)) {
      const [karakter, produkSatu] = await Promise.all([
        ambilKarakter(),
        daftarFoto[0] ? mediaFoto(daftarFoto[0], 'Foto produk') : Promise.resolve<{ media?: string; gagal?: string }>({}),
      ])
      if (produkSatu.gagal) throw new Error(`Generate dibatalkan sebelum saldo dipotong: ${produkSatu.gagal}. Perbaiki/hapus foto itu di panel campaign, lalu coba lagi.`)
      const produkList = produkSatu.media ? [produkSatu.media] : []
      return {
        karakter: karakter.media, produk: produkList[0], produkList,
        digabungFotoProduk: false, storyboard: false,
        jumlahFotoProduk: produkList.length,
        gagal: [karakter.gagal].filter(Boolean) as string[],
        media: urutanMediaAffiliate({ karakter: karakter.media, produk: produkList }),
      }
    }
    if (storyboardUrl) {
      const [karakter, board] = await Promise.all([
        ambilKarakter(),
        mediaFoto(storyboardUrl, 'Foto storyboard produk'),
      ])
      if (board.media) {
        const produkList = [board.media]
        return {
          karakter: karakter.media, produk: board.media, produkList,
          digabungFotoProduk: false, storyboard: true,
          // Satu media storyboard yang terkirim. Jumlah panel di dalam
          // gambarnya TIDAK diketahui UI — jangan dikarang dari jumlah
          // foto satuan/daftar varian, nanti prompt menyebut panel yang
          // mungkin tidak ada dan label variannya bergeser.
          jumlahFotoProduk: 1,
          gagal: [karakter.gagal, board.gagal].filter(Boolean) as string[],
          media: urutanMediaAffiliate({ karakter: karakter.media, produk: produkList }),
        }
      }
      gagalStoryboard = board.gagal
    }
    const [karakter, ...semuaProduk] = await Promise.all([
      ambilKarakter(),
      ...(daftarFoto.length ? daftarFoto : ['']).map((url, i) => mediaFoto(url, i === 0 ? 'Foto produk' : `Foto produk ${i + 1}`)),
    ])
    // Foto produk yang gagal diambil TIDAK boleh diam-diam dibuang dari
    // daftar: foto berikutnya akan bergeser jadi label varian sebelumnya
    // di prompt (foto varian 2 disebut varian 1). Gagal jelas sebelum
    // saldo dipotong — perbaiki/hapus foto itu dulu, lalu generate lagi.
    const gagalProduk = semuaProduk.map((p, i) => (p.gagal ? { i, pesan: p.gagal } : null)).filter(Boolean) as Array<{ i: number; pesan: string }>
    if (daftarFoto.length && gagalProduk.length) {
      const namaVarian = parseVarianProdukAffiliate(camp?.product_variants)
      throw new Error(
        `Generate dibatalkan sebelum saldo dipotong: ${gagalProduk.map(({ i, pesan }) => `${pesan}${namaVarian[i] ? ` (varian “${namaVarian[i]}”)` : ''}`).join('; ')}. ` +
        'Foto produk yang gagal tidak dibuang diam-diam supaya label varian tidak bergeser — upload ulang/perbaiki foto itu di panel campaign, atau hapus fotonya, lalu coba lagi.',
      )
    }
    const gagal = [karakter.gagal, gagalStoryboard].filter(Boolean) as string[]
    const produkList = semuaProduk.map((p) => p.media).filter((m): m is string => !!m)
    // Batas upstream 2 media/job (audit live): total >2 -> foto produk
    // digabung satu grid dengan urutan varian yang sama. Gagal menggabung
    // TIDAK boleh memotong daftar jadi 2 media pertama (varian terakhir
    // hilang tapi prompt tetap menyebutnya) — gagal jelas sebelum charge.
    let media = urutanMediaAffiliate({ karakter: karakter.media, produk: produkList })
    let digabungFotoProduk = false
    if (media.length > 2 && produkList.length > 1) {
      const grid = await gabungGridBrowser(produkList)
      if (!grid) {
        throw new Error('Generate dibatalkan sebelum saldo dipotong: foto produk gagal digabung jadi satu grid referensi. Coba lagi, atau kurangi foto produk jadi maksimal 2, supaya tidak ada varian yang hilang diam-diam dari referensi.')
      }
      media = urutanMediaAffiliate({ karakter: karakter.media, produk: grid })
      digabungFotoProduk = true
    }
    return { karakter: karakter.media, produk: produkList[0], produkList, digabungFotoProduk, storyboard: false, jumlahFotoProduk: produkList.length, gagal, media }
  }

  // Inti generate satu varian: pola charge/submit/poll/save persis ARKX
  // Animasi. Melempar error; pemanggil yang mengelola busy/task/antrean.
  // Status ditulis lewat endpoint /start dan /complete (bukan PATCH) supaya
  // server yang menegakkan transisi draft -> generating -> done.
  // P1-2: saldo dipotong SERVER di /start (dulu browser memotong sesudah
  // /start — charge gagal = status terlanjur berubah). Tiket submit diambil dari
  // respons /start (`usage_id`); kalau generate gagal di tengah jalan,
  // catch di bawah tetap me-refund tiket itu seperti sebelumnya.
  // P1-1: End Task dicek di tiap checkpoint (sebelum /start, setelah poll,
  // sebelum save) — fetch ARKX Nxbot yang sedang berjalan tidak bisa di-abort
  // dari lib bersama (src/lib/nexabot.ts), jadi stop diproses begitu tahap
  // itu selesai dan saldo di-refund lewat catch di bawah.
  const generateSatuVarian = async (
    v: Variant,
    ref: { karakter?: string; produk?: string; produkList?: string[]; digabungFotoProduk?: boolean; storyboard?: boolean; jumlahFotoProduk?: number; media: string[] },
    taskId?: string,
  ): Promise<string> => {
    if (!token) throw new Error('Sesi berakhir — login ulang')
    const camp = campaigns.find((c) => c.id === v.campaign_id)
    const prod = products.find((p) => p.id === camp?.product_id)
    const admin = user?.role === 'admin'
    const model = ref.media.length ? 'i2v' : 't2v'
    let tiket: number | null = null
    let anomaliFinal: string | null = null
    try {
      throwIfGenerationStopped(taskId)
      const mulai = await api(`/variants/${v.id}/start`, { method: 'POST', body: JSON.stringify({ model }) })
      setVariants((rows) => rows.map((r) => (r.id === v.id ? mulai.variant : r)))
      if (!admin && typeof mulai.usage_id === 'number' && mulai.usage_id > 0) {
        tiket = mulai.usage_id
        // Jaring pengaman resume (dulu didaftarkan chargeNexabotWallet):
        // kalau tab ditutup sebelum job selesai, potongan ini tetap bisa
        // di-refund saat aplikasi dibuka lagi.
        rememberPendingCharge('nexabot', { usageId: tiket, model })
      }
      const buatPromptVideo = (scriptAktif: string, ctaAktif: string, tingkatSederhana: number) => promptKonsistensiAffiliate({
        videoPrompt: v.video_prompt,
        script: scriptAktif,
        cta: ctaAktif,
        durationSeconds: durasiVideoAffiliate(camp?.video_duration),
        outfit: v.outfit,
        namaProduk: prod?.name || 'produk',
        deskripsiProduk: prod?.description,
        catatanKarakter: camp?.character_note,
        adaKarakter: !!ref.karakter,
        adaProduk: (ref.produkList?.length || 0) > 0 || !!ref.produk,
        jumlahFotoProduk: ref.jumlahFotoProduk ?? (ref.produkList?.length || (ref.produk ? 1 : 0)),
        fotoProdukDigabung: ref.digabungFotoProduk,
        fotoStoryboard: ref.storyboard,
        latarSeed: v.id,
        style: camp?.style,
        productVariants: camp?.product_variants,
        audioMode: camp?.audio_mode,
        tingkatSederhana,
      })
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth, via) => {
          // Generate ulang otomatis SEKALI bila verifikasi transkrip
          // ketat server membuktikan audio Omni anomali: submit
          // pengganti memakai tiket retry gratis dari server (saldo
          // tidak dipotong lagi, tanpa TTS). Hasil kedua diterima apa
          // adanya dengan peringatan jujur bila masih anomali.
          let authSubmit = auth
          let submit: Awaited<ReturnType<typeof submitNexabot>> | null = null
          let scriptAktif = v.script
          let ctaAktif = 'Klik keranjang sekarang jangan sampai habis.'
          for (let percobaan = 0; percobaan < 4; percobaan++) {
          setStatus(percobaan ? `Audio anomali terbukti — generate ulang otomatis ke-${percobaan} dari 3, dialog/prompt lebih sederhana…` : `Mengirim video ke ARKX Nxbot (${via})…`)
          submit = await runWithNexabotThrottleRetry(
            () => submitNexabot(
              { mode: model, prompt: buatPromptVideo(scriptAktif, ctaAktif, percobaan), ratio: 2, resolution: 720, duration: durasiVideoAffiliate(camp?.video_duration), ...(ref.media.length ? { media: ref.media } : {}) },
              authSubmit,
              { onRetry: ({ message, delayMs }) => setStatus(`${message} — submit diulang dalam ${Math.ceil(delayMs / 1000)}s…`) },
            ),
            { onThrottle: (detik) => setStatus(`Server ARKX Nxbot dibatasi upstream — menunggu ${detik}s…`) },
          )
          if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'ARKX Nxbot gagal membuat job video.')
          await pollNexabotJob(submit.jobId, authSubmit, (msg) => setStatus(msg), {
            onRetry: ({ message, delayMs }) => setStatus(`${message} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s…`),
          })
          throwIfGenerationStopped(taskId)
          setStatus('Menyimpan video ke server…')
          // Narasi script+CTA + gaya dikirim ke relay simpan: berorang =
          // dialog asli Omni 1.2 dipertahankan (lip-sync sinkron, tanpa
          // TTS overlay); POV = voiceover native Omni dipertahankan.
          const saved = await saveNexabotResult(submit.jobId, authSubmit, `affiliate-auto-${submit.jobId}.mp4`, undefined, {
            narasi: [scriptAktif.trim(), ctaAktif.trim()].filter(Boolean).join(' '),
            narasiStyle: camp?.style,
            narasiAudioMode: camp?.audio_mode,
            narasiModel: model,
          })
          if (saved.ok && saved.url) {
            if (saved.narasi?.anomali && percobaan < 3 && camp?.audio_mode !== 'sinematik' && (admin || saved.narasi.tiketRetry)) {
              authSubmit = { ...auth, ticket: saved.narasi.tiketRetry ?? auth.ticket }
              const dialogBerikut = dialogSederhanaAffiliate({
                script: v.script, cta: v.cta, varian: camp?.product_variants, gaya: camp?.style,
                namaProduk: prod?.name, deskripsiProduk: prod?.description, kategoriProduk: prod?.category,
                durasiDetik: durasiVideoAffiliate(camp?.video_duration), seed: v.id, tingkat: percobaan + 1,
              })
              scriptAktif = dialogBerikut.script
              ctaAktif = dialogBerikut.cta
              toast(`Audio Omni anomali terbukti — generate ulang otomatis ke-${percobaan + 1} dari 3 dengan dialog/prompt lebih sederhana, tanpa potong saldo lagi`, 'error')
              continue
            }
            if (saved.narasi?.anomali) {
              anomaliFinal = `Audio masih anomali sesudah ${percobaan}x generate ulang (${saved.narasi.reason || 'cek suara videonya'}) — perlu generate ulang manual, hasil ini belum bersih.`
              toast(anomaliFinal, 'error')
            } else if (saved.watermark && (!saved.watermark.applied || saved.watermark.terverifikasi === false)) {
              // Seam/blur/sisa dari remover khusus Gemini server: ditandai
              // peringatan (tersimpan di varian, dikecualikan download
              // massal, label unduh bukan "bersih") — bukan klaim bersih.
              anomaliFinal = saved.watermark.peringatan?.startsWith('Peringatan: watermark')
                ? saved.watermark.peringatan
                : 'Peringatan: watermark belum berhasil dibersihkan otomatis — periksa pojok kanan-bawah sebelum diunggah/diunduh.'
              toast(anomaliFinal, 'error')
            } else if (saved.narasi && !saved.narasi.applied) {
              toast(`Video selesai, tapi narasi gagal ditangani (${saved.narasi.reason || 'tanpa keterangan'}) — cek suara videonya`, 'error')
            } else if (saved.narasi?.sumber === 'tts-fallback') {
              toast(`Video selesai — audio asli model nyaris bisu, narasi memakai voiceover cadangan (${saved.narasi.reason || 'fallback TTS'})`, 'error')
            }
            return saved.url
          }
          break
          }
          if (!submit?.jobId) throw new Error('ARKX Nxbot gagal membuat job video.')
          const unduh = await downloadNexabotResult(submit.jobId, auth)
          if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil video tidak bisa diunduh.')
          const urlUnduh = unduh.url
          if (urlUnduh.startsWith('blob:')) {
            // Hasil hanya tersedia sebagai URL blob: lokal — tidak bisa
            // jadi result_url persisten (hilang saat tab ditutup), jadi
            // JANGAN panggil /complete dengan URL ini. Simpan di state
            // sesi supaya user masih bisa unduh manual, lalu lempar error:
            // catch di bawah menandai varian `failed` (tidak macet di
            // `generating`) dan saldo di-refund seperti kegagalan lain.
            // Blob manual ini pun dibersihkan dulu (tangga yang sama dengan
            // tombol hapus watermark) supaya salinan unduhan user juga bersih;
            // gagal bersih -> blob asli tetap disajikan apa adanya.
            let urlManual = urlUnduh
            try {
              setStatus('Membersihkan watermark video…')
              const blobAsli = await (await fetch(urlUnduh)).blob()
              const { autoRemoveWatermarkFromVideo } = await import('@/lib/auto-watermark')
              const bersih = await autoRemoveWatermarkFromVideo(
                new File([blobAsli], `affiliate-auto-${submit.jobId}.mp4`, { type: blobAsli.type || 'video/mp4' }),
                { onProgress: (stage) => setStatus(stage) },
              )
              urlManual = URL.createObjectURL(bersih.blob)
            } catch { /* pembersihan hanya bonus di jalur darurat ini */ }
            setUnduhanSementara((prev) => {
              const lama = prev[v.id]
              if (lama) URL.revokeObjectURL(lama.url)
              return { ...prev, [v.id]: { url: urlManual, nama: `affiliate-auto-${submit.jobId}.mp4` } }
            })
            throw new Error('Video berhasil digenerate tapi tidak tersimpan ke server (simpan ke R2/CDN gagal). Unduh manual lewat tautan di bawah sebelum menutup tab, lalu coba Retry.')
          }
          return urlUnduh
        },
        { master: true, ticket: tiket, hooks: { log: (m, l) => console.log('[affiliate-auto]', l || 'info', m), notify: () => {} } },
      )
      throwIfGenerationStopped(taskId)
      const urlSimpan = (() => {
        try {
          const u = new URL(url)
          if (u.pathname.startsWith('/api/public/r2-file/')) return u.pathname + u.search
        } catch { /* url relatif: pakai apa adanya */ }
        return url
      })()
      const selesai = await api(`/variants/${v.id}/complete`, { method: 'POST', body: JSON.stringify({ result_url: urlSimpan, ...(anomaliFinal ? (anomaliFinal.startsWith('Peringatan: watermark') ? { error: anomaliFinal } : { status: 'needs_retry', error: anomaliFinal }) : {}) }) })
      setVariants((rows) => rows.map((r) => (r.id === v.id ? selesai.variant : r)))
      hapusUnduhanSementara(v.id)
      if (anomaliFinal && !anomaliFinal.startsWith('Peringatan: watermark')) throw new Error(anomaliFinal)
      return url
    } catch (e: any) {
      if (anomaliFinal) throw e
      // Endpoint /fail menandai failed + refund idempoten dalam satu
      // transaksi; refund ditolak server bila tiket sudah consumed
      // (job terbentuk di upstream) supaya hasil sukses tidak bisa
      // diuangkan kembali.
      await api(`/variants/${v.id}/fail`, { method: 'POST', body: JSON.stringify({ usage_id: tiket, error: String(e?.message || e).slice(0, 500) }) }).catch(async () => {
        if (tiket != null && !admin) await refundNexabotWallet(token, tiket).catch(() => null)
      })
      throw e
    }
  }

  const generateVideo = async (v: Variant) => {
    if (!token || busyRef.current) return
    const camp = campaigns.find((c) => c.id === v.campaign_id)
    // Kunci keras: narasi (script+CTA) yang melebihi anggaran kata untuk
    // durasi video pasti terpotong di hasil — jangan generate dulu.
    const durCamp = durasiVideoAffiliate(camp?.video_duration)
    // Script lama (aturan tempo/hook lama) dinormalisasi otomatis ke
    // template terkini + disimpan — bukan ditolak (bukti 26 Des 2026:
    // 10 varian ditolak padahal script hasil generator sendiri).
    const normalSatuan = normalisasiTemplateDialogAffiliate({
      script: v.script, cta: v.cta, hook: v.hook, gaya: camp?.style,
      varian: camp?.product_variants, durasiDetik: durCamp, seed: v.id,
      harga: products.find((p) => p.id === camp?.product_id)?.price, namaProduk: products.find((p) => p.id === camp?.product_id)?.name, deskripsiProduk: products.find((p) => p.id === camp?.product_id)?.description, kategoriProduk: products.find((p) => p.id === camp?.product_id)?.category,
    })
    if (normalSatuan.salahAkhir.length) {
      toast(`Template dialog terkunci menolak generate: ${normalSatuan.salahAkhir.join('; ')} — buat ulang script AI supaya dialog dibangun template`, 'error')
      return
    }
    if (normalSatuan.dinormalisasi) {
      v = await patchVarian(v, { hook: normalSatuan.hook, script: normalSatuan.script, cta: normalSatuan.cta })
      toast('Script lama dinormalisasi otomatis ke template dialog terkini', 'success')
    }
    const lebih = narasiKepanjangan(v.script, durCamp, v.cta, kataMinimumWajibAffiliate(camp?.product_variants, durCamp, v.cta))
    if (lebih) {
      toast(`Narasi kepanjangan: ${lebih.kata} kata (maks ${lebih.maks} untuk video ${durCamp} detik) — persingkat script/CTA dulu sebelum generate`, 'error')
      return
    }
    if (antiOverclaim) {
      const prodGuard = products.find((p) => p.id === camp?.product_id)
      const konteksGuard = prodGuard ? `${prodGuard.name} ${prodGuard.description || ''} ${prodGuard.category || ''}` : ''
      const klaim = deteksiOverclaimDenganProduk([v.script, v.cta], konteksGuard)
      if (klaim.length) {
        toast(`Script mengandung klaim berlebihan (${klaim.join(', ')}) — perbaiki script/CTA dulu (atau matikan Anti Overclaim bila memang disengaja)`, 'error')
        return
      }
    }
    const prod = products.find((p) => p.id === camp?.product_id)
    // Konfirmasi sebelum saldo dipotong: harga satuan DINAMIS dari wallet
    // server (wallet.price), status Unlimited, dan peringatan varian
    // (<2/padat) disebut dulu — bukan angka hardcode di tombol saja.
    const admin = user?.role === 'admin'
    const walletSegar = admin ? null : await fetchNexabotWallet(token).catch(() => null)
    if (walletSegar) setWallet(walletSegar)
    const peringatan = peringatanVarianProduk(camp?.style, camp?.product_variants, durCamp)
    const barisBiaya = admin
      ? 'Mode admin: tanpa potong saldo.'
      : !walletSegar
        ? 'Harga mengikuti wallet server saat generate (saldo/status Unlimited gagal dibaca barusan — cek saldo dulu bila ragu).'
        : nexabotFreeForModel(walletSegar, 'i2v')
          ? 'Biaya: Rp0 (paket Unlimited aktif menanggung generate ini).'
          : `Biaya: ${formatRp(walletSegar.price)} dipotong dari saldo (saldo sekarang ${formatRp(walletSegar.balance)}${walletSegar.balance < walletSegar.price ? ' — SALDO TIDAK CUKUP, top up dulu atau aktifkan paket Unlimited' : ''}; paket Unlimited tidak aktif untuk generate ini).`
    const lanjut = await mintaKonfirmasi({
      judul: 'Generate video varian ini?',
      ringkasan: [`Durasi: ${durCamp} detik`, `Gaya: ${labelGaya(camp?.style)}`, barisBiaya],
      peringatan: peringatan.length ? peringatan : undefined,
      tombolYa: 'Ya, Generate',
    })
    if (!lanjut) return
    aturBusy(`video-${v.id}`)
    const taskId = startGenerationTask({ page: 'affiliate-automation', model: 'Omni Flash 1.2', prompt: v.hook || v.video_prompt, provider: 'nexabot' })
    try {
      const ref = await siapkanMedia(camp, prod)
      if (ref.gagal.length) toast(`Peringatan referensi: ${ref.gagal.join('; ')} — generate lanjut dengan referensi yang berhasil diambil`, 'error')
      throwIfGenerationStopped(taskId)
      await generateSatuVarian(v, ref, taskId)
      toast('Video varian selesai', 'success'); await muat()
    } catch (e: any) {
      if (e instanceof GenerationStoppedError) toast(e.message, 'error')
      else toast(e?.message || 'Generate video gagal', 'error')
      await muat()
    } finally { removeActiveTask(taskId); aturBusy(''); setStatus('') }
  }

  // Antrean bulk SERVER: browser hanya memulai + mem-poll progres. Tab boleh
  // ditutup — worker server tetap jalan sampai selesai, dan progresnya bisa
  // dilihat lagi saat halaman dibuka (muatVarian melanjutkan polling).
  const generateSemuaAntrean = async () => {
    if (!token || busyRef.current || !campaignId) return
    const antre = varianAntrean(variants)
    if (!antre.length) { toast('Tidak ada varian yang perlu digenerate', 'success'); return }
    // Kunci keras bulk: satu varian kepanjangan menghentikan start supaya
    // tidak ada saldo terpotong untuk narasi yang pasti terpotong.
    const durBulk = durasiVideoAffiliate(campaigns.find((c) => c.id === campaignId)?.video_duration)
    const campTemplateBulk = campaigns.find((c) => c.id === campaignId)
    // Script lama dinormalisasi otomatis + disimpan per varian —
    // bukan ditolak massal (bukti 26 Des 2026: 10 varian antrean
    // ditolak template padahal script hasil generator sendiri).
    let jumlahNormalBulk = 0
    const salahBulk: string[] = []
    for (let i = 0; i < antre.length; i++) {
      const normalBulk = normalisasiTemplateDialogAffiliate({
        script: antre[i]!.script, cta: antre[i]!.cta, hook: antre[i]!.hook, gaya: campTemplateBulk?.style,
        varian: campTemplateBulk?.product_variants, durasiDetik: durBulk, seed: antre[i]!.id,
        harga: products.find((p) => p.id === campTemplateBulk?.product_id)?.price, namaProduk: products.find((p) => p.id === campTemplateBulk?.product_id)?.name, deskripsiProduk: products.find((p) => p.id === campTemplateBulk?.product_id)?.description, kategoriProduk: products.find((p) => p.id === campTemplateBulk?.product_id)?.category,
      })
      if (normalBulk.salahAkhir.length) { salahBulk.push(...normalBulk.salahAkhir); continue }
      if (normalBulk.dinormalisasi) {
        antre[i] = await patchVarian(antre[i]!, { hook: normalBulk.hook, script: normalBulk.script, cta: normalBulk.cta })
        jumlahNormalBulk++
      }
    }
    if (jumlahNormalBulk) toast(`${jumlahNormalBulk} script lama dinormalisasi otomatis ke template dialog terkini`, 'success')
    if (salahBulk.length) {
      toast(`Template dialog terkunci menolak generate: ${salahBulk[0]} — buat ulang script AI dulu`, 'error')
      return
    }
    const kepanjangan = antre.filter((v) => narasiKepanjangan(v.script, durBulk, v.cta, kataMinimumWajibAffiliate(campTemplateBulk?.product_variants, durBulk, v.cta)))
    if (kepanjangan.length) {
      toast(`${kepanjangan.length} varian narasinya kepanjangan untuk video ${durBulk} detik (maks ${maksKataScriptAffiliate(durBulk)} kata script+CTA) — persingkat dulu, lalu mulai antrean`, 'error')
      return
    }
    if (antiOverclaim) {
      const campBulk = campaigns.find((c) => c.id === campaignId)
      const prodBulk = products.find((p) => p.id === campBulk?.product_id)
      const konteksBulk = prodBulk ? `${prodBulk.name} ${prodBulk.description || ''} ${prodBulk.category || ''}` : ''
      const klaimBulk = antre.filter((v) => deteksiOverclaimDenganProduk([v.script, v.cta], konteksBulk).length > 0)
      if (klaimBulk.length) {
        const contoh = deteksiOverclaimDenganProduk([klaimBulk[0]!.script, klaimBulk[0]!.cta], konteksBulk).join(', ')
        toast(`${klaimBulk.length} varian mengandung klaim berlebihan (${contoh}) — perbaiki script/CTA dulu (atau matikan Anti Overclaim bila memang disengaja)`, 'error')
        return
      }
    }
    const admin = user?.role === 'admin'
    // Estimasi jujur dari wallet server: kalau paket Unlimited menanggung
    // mode ini biayanya Rp0; member TANPA Unlimited diperingatkan eksplisit
    // sebelum konfirmasi bahwa totalnya dipotong dari saldo per varian.
    const walletBulk = admin ? null : await fetchNexabotWallet(token).catch(() => null)
    if (walletBulk) setWallet(walletBulk)
    const gratis = !!walletBulk && nexabotFreeForModel(walletBulk, 'i2v')
    const hargaSatuan = walletBulk?.price ?? NEXABOT_PRICE_FALLBACK
    const estimasi = antre.length * hargaSatuan
    const campBulkPeringatan = campaigns.find((c) => c.id === campaignId)
    const peringatanBulk = peringatanVarianProduk(campBulkPeringatan?.style, campBulkPeringatan?.product_variants, durBulk)
    const barisBiayaBulk = admin
      ? 'Mode admin: tanpa potong saldo.'
      : gratis
        ? 'Estimasi biaya: Rp0 (paket Unlimited aktif menanggung generate ini).'
        : !walletBulk
          ? '⚠ Saldo/status Unlimited gagal dibaca barusan — biaya mengikuti wallet server per varian. Cek saldo dulu bila ragu, terutama bila paket Unlimited kamu tidak aktif.'
          : `⚠ Paket Unlimited TIDAK aktif — antrean bulk wajib paket Unlimited aktif, server akan menolak. Aktifkan paket Unlimited dulu, atau generate satuan per varian (${formatRp(hargaSatuan)}/video dari saldo).`
    const lanjut = await mintaKonfirmasi({
      judul: `Generate ${antre.length} varian (antrean server)?`,
      ringkasan: [
        `Durasi per video: ${durBulk} detik`,
        `Gaya: ${labelGaya(campBulkPeringatan?.style)}`,
        'Antrean tetap jalan walau tab ditutup; progresnya bisa dilihat lagi di sini.',
        'Generate memakai sesi cookie akun NexaBot server (Unlimited) — bukan API key. Hasil video otomatis dibersihkan dari watermark sebelum tersimpan.',
        barisBiayaBulk,
      ],
      peringatan: peringatanBulk.length ? peringatanBulk : undefined,
      tombolYa: 'Ya, Generate Semua',
    })
    if (!lanjut) return
    aturBusy('antrean'); setLogAntrean([]); setAntrean({ selesai: 0, total: antre.length })
    try {
      const data = await api(`/campaigns/${campaignId}/bulk-start`, { method: 'POST' })
      setBulkRun(data.run)
      toast('Antrean bulk dimulai di server (session cookie NexaBot)', 'success')
      mulaiPollBulk(campaignId)
    } catch (e: any) {
      toast(e.message || 'Gagal memulai antrean bulk', 'error')
      aturBusy(''); setAntrean(null)
    }
  }

  // Isi outfit & nuansa berbeda (bergilir dari preset) untuk semua varian
  // antrean: karakter + produk tetap konsisten, kostum/tempat tiap video
  // berubah. User tetap bisa mengedit field Outfit per varian sesudahnya.
  const variasikanOutfitSemua = async () => {
    if (!token || busyRef.current || !campaignId) return
    const antre = varianAntrean(variants)
    if (!antre.length) { toast('Tidak ada varian yang perlu digenerate', 'info'); return }
    const lanjutOutfit = await mintaKonfirmasi({
      judul: `Isi outfit & nuansa berbeda untuk ${antre.length} varian?`,
      ringkasan: ['Bergilir dari preset. Karakter dan produk tetap sama; pakaian dan tempatnya berubah tiap video.', 'Outfit yang sudah terisi akan ditimpa.'],
      tombolYa: 'Ya, Isi Outfit',
    })
    if (!lanjutOutfit) return
    aturBusy('outfit')
    try {
      for (let i = 0; i < antre.length; i++) {
        await simpanEditVarian(antre[i]!, { outfit: outfitUntukUrutan(i) })
      }
      toast(`${antre.length} varian diberi outfit & nuansa bergilir — cek/edit per varian sebelum generate`, 'success')
      await muatVarian(campaignId)
    } finally {
      aturBusy('')
    }
  }

  // Berhenti kooperatif: server menyelesaikan administrasi varian yang
  // sedang jalan (gagal + refund), lalu antrean berhenti. Varian yang sudah
  // selesai tetap tersimpan.
  const hentikanAntrean = async () => {
    if (!campaignId) return
    try {
      const data = await api(`/campaigns/${campaignId}/bulk-stop`, { method: 'POST' })
      setBulkRun(data.run)
      toast('Antrean akan berhenti — varian yang sedang jalan dibatalkan dan saldonya direfund', 'success')
    } catch (e: any) { toast(e.message || 'Gagal menghentikan antrean', 'error') }
  }

  const tutupAntrean = () => { setAntrean(null); setLogAntrean([]); setBulkRun(null) }

  const salin = async (teks: string) => {
    await navigator.clipboard.writeText(teks).catch(() => {})
    toast('Caption tersalin', 'success')
  }

  // Download semua video sekaligus sebagai satu ZIP — varian yang sudah
  // punya video tersimpan (result_url), ditambah video sementara yang
  // belum tersimpan ke server sesinya (unduhanSementara) supaya tidak
  // hilang. File diunduh berurutan (video besar) dengan progres di status.
  const downloadSemuaVideo = async () => {
    const siap = variants.filter((v) => (v.status === 'done' && v.result_url && !String(v.error || '').startsWith('Peringatan: watermark')) || unduhanSementara[v.id])
    if (!siap.length || busyRef.current) return
    const camp = campaigns.find((c) => c.id === campaignId)
    aturBusy('download-all')
    setStatus(`Mengunduh 0/${siap.length} video ke ZIP…`)
    try {
      const { downloadFilesAsZip } = await import('@/lib/download-zip')
      const items = siap.map((v, i) => {
        const url = v.result_url || unduhanSementara[v.id].url
        return { url, filename: namaFileVideoAffiliate(i + 1, v.hook, url) }
      })
      const infoText = [
        `Campaign: ${camp?.name || '-'}`,
        `Produk: ${camp?.product_name || '-'}`,
        `${items.length} video`,
        '',
        ...siap.map((v, i) => [
          items[i].filename,
          `Hook: ${v.hook}`,
          `Script: ${v.script}`,
          `Caption: ${v.caption}`,
          `Hashtags: ${v.hashtags}`,
          '',
        ].join('\n')),
      ].join('\n')
      const namaCamp = sanitasiNamaFile(camp?.name || 'campaign').replace(/\.+$/, '') || 'campaign'
      const hasil = await downloadFilesAsZip(
        items,
        `affiliate-${namaCamp}-${new Date().toISOString().slice(0, 10)}.zip`,
        namaCamp,
        {
          sequential: true,
          infoText,
          onProgress: (selesai, total) => setStatus(`Mengunduh video ${selesai}/${total} ke ZIP…`),
          onZipStart: () => setStatus(`Membuat file ZIP dari ${siap.length} video…`),
        },
      )
      if (hasil.failed.length) {
        toast(`${hasil.success} video terunduh sebagai ZIP — ${hasil.failed.length} gagal diunduh (${hasil.failed.join(', ')}), silakan unduh manual satu-satu.`, 'error')
      } else {
        toast(`${hasil.success} video terunduh sebagai satu ZIP`, 'success')
      }
    } catch (e: any) { toast(e.message || 'Download semua video gagal', 'error') }
    finally { aturBusy(''); setStatus('') }
  }

  // Bebas kuota harian: jumlah varian tidak dibatasi sisa kuota apa pun.
  const maksJumlahVarian = MAKS_VARIAN_PER_GENERATE
  const kuotaTampil = tampilanKuotaAffiliate({
    aiStudio: summary?.aiStudio ?? null,
    adaKunciPribadi: kunciGeminiPribadi().length > 0,
  })
  const jumlahVideoSiapUnduh = variants.filter((v) => (v.status === 'done' && v.result_url && !String(v.error || '').startsWith('Peringatan: watermark')) || unduhanSementara[v.id]).length
  // Harga generate satuan dari wallet server; sebelum wallet termuat jangan
  // menampilkan angka tebakan — tulis sedang dimuat.
  const adminPage = user?.role === 'admin'
  const hargaVideo = wallet?.price ?? NEXABOT_PRICE_FALLBACK
  const gratisVideo = !!wallet && nexabotFreeForModel(wallet, 'i2v')
  const labelHargaVideo = adminPage
    ? 'admin: tanpa potong saldo'
    : !wallet
      ? 'harga dimuat dari wallet…'
      : gratisVideo
        ? 'Rp0 (paket Unlimited aktif)'
        : `${formatRp(hargaVideo)}/video`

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
          <div className="sm:col-span-2"><Label>Foto produk (maks {MAKS_FOTO_PRODUK_AFFILIATE} — urutkan sesuai varian warna)</Label>
            <p className="text-xs text-muted-foreground mt-1 mb-2">Untuk produk banyak warna/tipe, upload sampai {MAKS_FOTO_PRODUK_AFFILIATE} foto: foto ke-1 = varian pertama, ke-2 = varian kedua, dst. Semua foto otomatis dipakai sebagai referensi di gaya POV, Pamer Varian Berjalan, dan Pegang Hanger.</p>
            <div className="space-y-2">
              {fotoProduk.map((u, i) => (
                <div key={i} className="flex gap-2">
                  <Input value={u} placeholder={i === 0 ? 'URL foto produk utama…' : `URL foto produk ke-${i + 1} (varian ${i + 1})…`}
                    onChange={(e) => setFotoProduk(fotoProduk.map((x, j) => (j === i ? e.target.value : x)))} />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-primary shrink-0" aria-label={`Upload foto produk ke-${i + 1}`}>
                    <ImagePlus className="h-4 w-4" /> Upload
                    <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                      onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => setFotoProduk((prev) => prev.map((x, j) => (j === i ? url : x)))); e.target.value = '' }} />
                  </label>
                  <Button type="button" variant="ghost" size="sm" disabled={fotoProduk.length <= 1}
                    onClick={() => setFotoProduk(fotoProduk.filter((_, j) => j !== i))} aria-label={`Hapus slot foto produk ke-${i + 1}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            {fotoProduk.length < MAKS_FOTO_PRODUK_AFFILIATE && (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setFotoProduk([...fotoProduk, ''])}>
                <Plus className="h-4 w-4" /> Tambah foto produk ({fotoProduk.length}/{MAKS_FOTO_PRODUK_AFFILIATE})
              </Button>
            )}
          </div>
          <div className="sm:col-span-2"><Label>Foto Storyboard Produk (opsional — 1 gambar berisi panel-panel varian)</Label>
            <p className="text-xs text-muted-foreground mt-1 mb-2">Alternatif: upload SATU gambar storyboard yang panel-panelnya berisi foto tiap varian berjajar kiri→kanan sesuai urutan varian yang kamu isi di campaign — semua panel masuk sebagai satu foto referensi (jumlah panel mengikuti gambarmu). Bila storyboard diisi, foto satuan di atas tidak ikut dikirim; kosongkan bila ingin foto satuan yang digabung otomatis oleh sistem.</p>
            <div className="flex gap-2">
              <Input value={storyboardProduk} placeholder="URL storyboard produk (panel-panel varian kiri→kanan)…" onChange={(e) => setStoryboardProduk(e.target.value)} />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-primary shrink-0" aria-label="Upload foto storyboard produk">
                <ImagePlus className="h-4 w-4" /> Upload
                <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                  onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => setStoryboardProduk(url)); e.target.value = '' }} />
              </label>
              {storyboardProduk && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setStoryboardProduk('')} aria-label="Hapus storyboard produk">
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
            {storyboardProduk && <img src={storyboardProduk} alt="Preview storyboard produk" className="mt-2 h-28 rounded-lg object-cover" />}
          </div>
          <div><Label>URL affiliate</Label><Input value={produk.affiliate_url} onChange={(e) => setProduk({ ...produk, affiliate_url: e.target.value })} /></div>
        </div>
        {fotoProduk.some((u) => u.trim()) && (
          <div className="mt-3 flex flex-wrap gap-3">
            {fotoProduk.map((u, i) => u.trim() ? (
              <figure key={i} className="text-center">
                <img src={u} alt={`Preview foto produk ke-${i + 1}`} className="h-20 rounded-lg object-cover" />
                <figcaption className="mt-1 max-w-[7rem] truncate text-[11px] font-semibold text-muted-foreground">
                  Foto {i + 1}{parseVarianProdukAffiliate(varianProduk)[i] ? ` — ${parseVarianProdukAffiliate(varianProduk)[i]}` : ` — varian ${i + 1}`}
                </figcaption>
              </figure>
            ) : null)}
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-2">Data diisi manual — sistem tidak mengambil data dari marketplace. Marketplace terdeteksi dari domain URL.</p>
        <Button className="mt-3" onClick={simpanProduk} disabled={!!busy}><Plus className="h-4 w-4" /> Simpan produk</Button>
        <div className="mt-4 space-y-2">
          {products.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-lg border border-border p-2">
              {p.image_url && <img src={p.image_url} alt="" className="h-10 w-10 rounded object-cover" />}
              <div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{p.name}</div>
                <div className="text-xs text-muted-foreground truncate">{p.marketplace} · {p.price || '-'} · {p.url}</div></div>
              <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void hapusProduk(p)}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
      </Section>

      <Section title="2. Campaign" className="mb-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>Produk *</Label>
            <select className={inputCls} value={campaign.product_id} onChange={(e) => setCampaign({ ...campaign, product_id: e.target.value })}>
              <option value="">Pilih produk…</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
          <div><Label>Nama campaign *</Label><Input value={campaign.name} onChange={(e) => setCampaign({ ...campaign, name: e.target.value })} /></div>
          <div><Label>Target audiens</Label><Input value={campaign.audience} onChange={(e) => setCampaign({ ...campaign, audience: e.target.value })} /></div>
          <div><Label>Gaya konten</Label>
            <select className={inputCls} value={campaign.style} onChange={(e) => setCampaign({ ...campaign, style: e.target.value })}>
              {STYLES.map((s) => <option key={s} value={s}>{LABEL_GAYA[s] || s}</option>)}
            </select>
            {PENJELASAN_GAYA[campaign.style] && <p className="text-xs text-muted-foreground mt-1">{PENJELASAN_GAYA[campaign.style]}</p>}
            </div>
          <div><Label>Durasi video</Label>
            <select className={inputCls} value={campaign.video_duration} onChange={(e) => setCampaign({ ...campaign, video_duration: Number(e.target.value) })}>
              {DURASI_VIDEO_AFFILIATE.map((d) => <option key={d} value={d}>{d} detik</option>)}
            </select>
            <p className="text-xs text-muted-foreground mt-1">Biaya generate {labelHargaVideo} berapa pun durasinya (harga dari wallet server, Rp0 bila paket Unlimited aktif). Maks 15 detik — batas Omni Flash (20/30 detik ditolak). Script voiceover dibuat menyesuaikan durasi.</p></div>
          {(campaign.style === 'Unboxing POV' || campaign.style === 'Review POV') && (
            <div><Label>Audio POV</Label>
              <select className={inputCls} value={campaign.audio_mode} onChange={(e) => setCampaign({ ...campaign, audio_mode: e.target.value })}>
                <option value="voiceover">Voiceover Omni 1.2 (tanpa musik)</option>
                <option value="sinematik">Sinematik (musik saja, tanpa voiceover)</option>
              </select>
              <p className="text-xs text-muted-foreground mt-1">Voiceover tanpa musik supaya suara tidak tabrakan; sinematik hanya musik latar elegan + suara tangan menyentuh produk.</p></div>
          )}
          <div className="sm:col-span-2">
            <Label>🎨 Pamer varian produk (warna &amp; tipe) — opsional</Label>
            <p className="text-xs text-muted-foreground mt-1 mb-2">Produkmu punya banyak warna/tipe? Isi daftarnya, mis. Kaos Hitam, Kaos Putih, Kemeja Biru. Video akan menampilkan varian berganti satu per satu — bisa digabung gaya POV (tangan mengangkat tiap varian), gaya ada orangnya (model berganti outfit), atau gaya pegang hanger (presenter mengangkat tiap varian di hanger lalu membandingkan dua hanger). Isi minimal 2 varian, maks {MAKS_VARIAN_PRODUK_AFFILIATE}. Kosongkan bila tidak perlu.</p>
            <div className="space-y-2">
              {varianProduk.map((v, i) => (
                <div key={i} className="flex gap-2">
                  <Input value={v} placeholder={i === 0 ? 'mis. Kaos Hitam' : i === 1 ? 'mis. Kaos Putih' : 'mis. Kemeja Biru'}
                    onChange={(e) => setVarianProduk(varianProduk.map((x, j) => (j === i ? e.target.value : x)))} />
                  <Button type="button" variant="ghost" size="sm" disabled={varianProduk.length <= 1}
                    onClick={() => setVarianProduk(varianProduk.filter((_, j) => j !== i))} aria-label="Hapus varian ini">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            {varianProduk.length < MAKS_VARIAN_PRODUK_AFFILIATE && (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setVarianProduk([...varianProduk, ''])}>
                <Plus className="h-4 w-4" /> Tambah varian warna/tipe
              </Button>
            )}
            {parseVarianProdukAffiliate(varianProduk).length >= 2 && <p className="text-xs text-emerald-500 mt-1">✓ Pamer varian aktif: {parseVarianProdukAffiliate(varianProduk).join(' → ')}</p>}
            {peringatanVarianProduk(campaign.style, varianProduk, campaign.video_duration).map((peringatan) => (
              <p key={peringatan} className="text-xs text-amber-500 mt-1">⚠ {peringatan}</p>
            ))}
          </div>
          <div><Label>Bahasa</Label><Input value={campaign.language} onChange={(e) => setCampaign({ ...campaign, language: e.target.value })} /></div>
          {gayaHangerAffiliate(campaign.style) && (
            <div><Label>Suasana latar hanger</Label>
              <select className={inputCls} value={/rooftop/i.test(campaign.character_note) ? 'rooftop kota' : /kafe/i.test(campaign.character_note) ? 'kafe' : /jalan kota/i.test(campaign.character_note) ? 'jalan kota' : /studio foto/i.test(campaign.character_note) ? 'studio foto' : /taman/i.test(campaign.character_note) ? 'taman' : 'ruangan polos'}
                onChange={(e) => setCampaign({ ...campaign, character_note: `${campaign.character_note.replace(/\s*suasana:[^,]*/i, '').trim()}${campaign.character_note.replace(/\s*suasana:[^,]*/i, '').trim() ? ', ' : ''}suasana: ${e.target.value}` })}>
                <option value="ruangan polos">Ruangan polos</option>
                <option value="rooftop kota">Rooftop kota</option>
                <option value="kafe">Kafe</option>
                <option value="jalan kota">Jalan kota</option>
                <option value="studio foto">Studio foto</option>
                <option value="taman">Taman</option>
              </select>
              <p className="text-xs text-muted-foreground mt-1">Latar presenter pegang hanger bisa gonta-ganti; tersimpan di catatan campaign.</p></div>
          )}
          <div><Label>Catatan karakter</Label><Input value={campaign.character_note} onChange={(e) => setCampaign({ ...campaign, character_note: e.target.value })} placeholder="mis. model Yogi, pria 30an" />
            <p className="text-xs text-muted-foreground mt-1">Sebutkan jenis kelamin di sini bila tidak memakai foto karakter (mis. “pria 30an” / “wanita 25an”) — model akan mengikutinya. Bila memakai foto, jenis kelamin orang di foto yang dipertahankan.</p></div>
          <div><Label>Foto karakter (model)</Label>
            {gayaPovAffiliate(campaign.style) ? (
              <>
                <p className="mt-1 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground">
                  Tidak dipakai untuk gaya POV — video hanya menampilkan tangan yang membuka/menunjukkan produk, tanpa wajah/orang, jadi foto karakter dinonaktifkan untuk gaya ini. Pilih gaya ada orangnya bila ingin memakai foto model.
                </p>
                {campaign.character_image_url && (
                  <div className="mt-2">
                    <img src={campaign.character_image_url} alt="Preview karakter (tidak dipakai untuk POV)" className="h-28 rounded-lg object-cover opacity-60" />
                    <button type="button" disabled={!!busy} onClick={() => setCampaign((prev) => ({ ...prev, character_image_url: '' }))}
                      className="mt-1 block text-xs text-destructive" aria-label="Hapus foto karakter">
                      Hapus foto karakter
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                  <ImagePlus className="h-4 w-4" /> {campaign.character_image_url ? 'Ganti foto karakter' : 'Upload foto karakter'}
                  <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                    onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => setCampaign((prev) => ({ ...prev, character_image_url: url }))); e.target.value = '' }} />
                </label>
                {campaign.character_image_url && (
                  <div className="mt-2">
                    <img src={campaign.character_image_url} alt="Preview karakter" className="h-28 rounded-lg object-cover" />
                    <button type="button" disabled={!!busy} onClick={() => setCampaign((prev) => ({ ...prev, character_image_url: '' }))}
                      className="mt-1 block text-xs text-destructive" aria-label="Hapus foto karakter">
                      Hapus foto karakter
                    </button>
                  </div>
                )}
                <p className="text-xs text-muted-foreground mt-1">Foto karakter + foto produk dipakai sebagai referensi agar wajah dan kemasan produk konsisten di semua varian.</p>
              </>
            )}
          </div>
        </div>
        <Button className="mt-3" onClick={simpanCampaign} disabled={!!busy}><Plus className="h-4 w-4" /> Simpan campaign</Button>
        <div className="mt-4 space-y-2">
          {campaigns.map((c) => (
            <div key={c.id} className={`flex items-center gap-2 rounded-lg border p-3 ${campaignId === c.id ? 'border-primary' : 'border-border'}`}>
              <button className="flex-1 text-left min-w-0" disabled={!!busy} onClick={() => muatVarian(c.id)}>
                {c.character_image_url && <img src={c.character_image_url} alt="" className="mr-2 inline h-8 w-8 rounded object-cover align-middle" />}
                <span className="text-sm font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground"> · {c.product_name} · {labelGaya(c.style)} · {durasiVideoAffiliate(c.video_duration)} detik · {c.variant_count ?? 0} varian script{parseVarianProdukAffiliate(c.product_variants).length >= 2 ? ` · 🎨 ${parseVarianProdukAffiliate(c.product_variants).join(', ')}` : ''}</span>
              </button>
              <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void hapusCampaign(c)}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
      </Section>

      <Section title="3. Varian script & video">
        {campaignId && (() => {
          const camp = campaigns.find((c) => c.id === campaignId)
          const prod = products.find((p) => p.id === camp?.product_id)
          if (!camp) return null
          const daftarFotoTerpilih = parseFotoProdukAffiliate(prod?.image_urls || prod?.image_url || '')
          const daftarVarianTerpilih = parseVarianProdukAffiliate(camp.product_variants)
          const peringatanTerpilih = peringatanVarianProduk(camp.style, camp.product_variants, durasiVideoAffiliate(camp.video_duration))
          return (
            <div className="mb-4 grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
              <div>
                <Label>Foto produk campaign ini (maks {MAKS_FOTO_PRODUK_AFFILIATE})</Label>
                {daftarFotoTerpilih.length
                  ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {daftarFotoTerpilih.map((u, i) => (
                        <figure key={i} className="text-center">
                          <img src={u} alt={`Foto produk ke-${i + 1} terpilih`} className="h-20 rounded-lg object-cover" />
                          <figcaption className="mt-1 max-w-[7rem] truncate text-[11px] font-semibold text-muted-foreground">
                            Foto {i + 1}{daftarVarianTerpilih[i] ? ` — ${daftarVarianTerpilih[i]}` : ` — varian ${i + 1}`}
                          </figcaption>
                          <button type="button" disabled={!!busy}
                            onClick={() => void gantiFotoProdukTerpilih(daftarFotoTerpilih.filter((_, j) => j !== i))}
                            className="mt-0.5 text-[11px] text-destructive" aria-label={`Hapus foto produk ke-${i + 1}`}>
                            Hapus {i + 1}
                          </button>
                        </figure>
                      ))}
                    </div>
                  )
                  : <p className="mt-2 text-xs text-muted-foreground">Belum ada foto produk — hasil bisa kurang konsisten.</p>}
                {daftarFotoTerpilih.length < MAKS_FOTO_PRODUK_AFFILIATE && (
                  <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                    <ImagePlus className="h-4 w-4" /> {daftarFotoTerpilih.length ? `Tambah foto produk (${daftarFotoTerpilih.length}/${MAKS_FOTO_PRODUK_AFFILIATE})` : 'Upload foto produk'}
                    <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                      onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => { void gantiFotoProdukTerpilih([...daftarFotoTerpilih, url]) }); e.target.value = '' }} />
                  </label>
                )}
                <p className="mt-1 text-xs text-muted-foreground">Semua foto otomatis dipakai sebagai referensi produk pada semua gaya — urutannya mengikuti varian warna di bawah. Foto karakter di sampingnya menjaga wajah model tetap sama (gaya POV tetap tanpa orang).</p>
                <div className="mt-3 border-t border-border pt-2">
                  <Label>Foto Storyboard Produk (1 gambar panel-panel varian)</Label>
                  {prod?.storyboard_url
                    ? (
                      <div className="mt-2">
                        <img src={prod.storyboard_url} alt="Storyboard produk terpilih" className="h-24 rounded-lg object-cover" />
                        <div className="mt-1 flex gap-3">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                            <ImagePlus className="h-4 w-4" /> Ganti storyboard
                            <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                              onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => { void gantiStoryboardTerpilih(url) }); e.target.value = '' }} />
                          </label>
                          <button type="button" disabled={!!busy} onClick={() => void gantiStoryboardTerpilih('')} className="text-xs text-destructive">Hapus storyboard</button>
                        </div>
                      </div>
                    )
                    : (
                      <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                        <ImagePlus className="h-4 w-4" /> Upload storyboard (panel-panel varian produk)
                        <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                          onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => { void gantiStoryboardTerpilih(url) }); e.target.value = '' }} />
                      </label>
                    )}
                  <p className="mt-1 text-xs text-muted-foreground">Bila storyboard diisi, satu gambar ini yang dikirim sebagai referensi produk (panel kiri→kanan = urutan varian di bawah) dan foto satuan di atas tidak ikut dikirim.</p>
                </div>
              </div>
              <div>
                <Label>Foto karakter campaign ini</Label>
                {gayaPovAffiliate(camp.style) ? (
                  <>
                    <p className="mt-1 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground">
                      Tidak dipakai untuk gaya {labelGaya(camp.style)} — video hanya menampilkan tangan, tanpa wajah/orang, jadi foto karakter dinonaktifkan untuk campaign ini.
                    </p>
                    {camp.character_image_url && (
                      <div className="mt-2">
                        <img src={camp.character_image_url} alt="Foto karakter terpilih (tidak dipakai untuk POV)" className="h-28 rounded-lg object-cover opacity-60" />
                        <button type="button" disabled={!!busy} onClick={() => void gantiFotoTerpilih('karakter', '')}
                          className="mt-1 block text-xs text-destructive" aria-label="Hapus foto karakter campaign ini">
                          Hapus foto karakter
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {camp.character_image_url
                      ? <img src={camp.character_image_url} alt="Foto karakter terpilih" className="mt-2 h-28 rounded-lg object-cover" />
                      : <p className="mt-2 text-xs text-muted-foreground">Belum ada foto karakter/model.</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-primary">
                        <ImagePlus className="h-4 w-4" /> {camp.character_image_url ? 'Ganti foto karakter' : 'Upload foto karakter'}
                        <input type="file" accept="image/*" className="hidden" disabled={!!busy}
                          onChange={(e) => { void uploadFoto(e.target.files?.[0], (url) => { void gantiFotoTerpilih('karakter', url) }); e.target.value = '' }} />
                      </label>
                      {camp.character_image_url && (
                        <button type="button" disabled={!!busy} onClick={() => void gantiFotoTerpilih('karakter', '')}
                          className="text-xs text-destructive" aria-label="Hapus foto karakter campaign ini">
                          Hapus foto karakter
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
              <div className="sm:col-span-2">
                <Label>🎨 Varian produk campaign ini (satu warna/tipe per baris)</Label>
                <textarea key={camp.id} className={inputCls} rows={3} defaultValue={parseVarianProdukAffiliate(camp.product_variants).join('\n')}
                  placeholder={'Kaos Hitam\nKaos Putih\nKemeja Biru'}
                  onBlur={(e) => { void gantiVarianProdukTerpilih(e.target.value) }} />
                <p className="text-xs text-muted-foreground mt-1">Minimal 2 varian agar video menampilkan ganti warna/tipe satu per satu dengan suasana berbeda (berlaku gaya POV maupun ada orangnya). Kosongkan untuk mematikan. Tersimpan saat kursor keluar dari kotak ini.</p>
                {peringatanTerpilih.map((peringatan) => (
                  <p key={peringatan} className="mt-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">⚠ {peringatan}</p>
                ))}
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">Foto dan varian produk bisa diganti tanpa membuat ulang campaign atau script yang sudah ada.</p>
            </div>
          )
        })()}
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div><Label>Jumlah varian (bebas, tanpa kuota harian)</Label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, maksJumlahVarian)}
              value={countText}
              onChange={(e) => {
                const raw = e.target.value.replace(/^0+(?=\d)/, '')
                if (raw === '' || /^\d+$/.test(raw)) setCountText(raw)
              }}
              onBlur={() => {
                const n = parseInt(countText, 10)
                setCountText(String(Number.isFinite(n) ? Math.min(Math.max(1, n), Math.max(1, maksJumlahVarian)) : 5))
              }}
              className="w-28"
              aria-label="Jumlah varian yang dibuat"
            />
            <div className="flex gap-1.5 mt-1.5">
              {[5, 10, 20].map((n) => (
                <button key={n} type="button" disabled={n > maksJumlahVarian}
                  onClick={() => setCountText(String(n))}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold disabled:opacity-40 ${countText === String(n) ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground'}`}>
                  {n} script
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{kuotaTampil.barisKuota} · maks {maksJumlahVarian} sekali generate, boleh diulang</p>
            {kuotaTampil.barisAi && (
              <p className={`text-xs mt-0.5 ${summary?.aiStudio?.tercapai ? 'text-amber-400 font-semibold' : 'text-muted-foreground'}`}>{kuotaTampil.barisAi}</p>
            )}</div>
          {campaignId && (() => {
            const camp = campaigns.find((c) => c.id === campaignId)
            if (!camp) return null
            return (
              <>
              <div><Label>Durasi video</Label>
                <select className={inputCls} value={durasiVideoAffiliate(camp.video_duration)} disabled={!!busy}
                  onChange={(e) => { void gantiDurasiTerpilih(Number(e.target.value)) }}>
                  {DURASI_VIDEO_AFFILIATE.map((d) => <option key={d} value={d}>{d} detik</option>)}
                </select></div>
              {(camp.style === 'Unboxing POV' || camp.style === 'Review POV') && (
                <div><Label>Audio POV</Label>
                  <select className={inputCls} value={camp.audio_mode === 'sinematik' ? 'sinematik' : 'voiceover'} disabled={!!busy}
                    onChange={(e) => { void gantiAudioPovTerpilih(e.target.value) }}>
                    <option value="voiceover">Voiceover Omni 1.2 (tanpa musik)</option>
                    <option value="sinematik">Sinematik (musik saja)</option>
                  </select></div>
              )}
              </>
            )
          })()}
          {campaignId && (() => {
            const camp = campaigns.find((c) => c.id === campaignId)
            const durasi = durasiVideoAffiliate(camp?.video_duration)
            return (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-[11px] font-semibold text-muted-foreground" title="Script dibuat mengisi durasi video ini: hook di awal, CTA di akhir, narasi selesai bersama video">
                🎬 Narasi {durasi} dtk · target {targetKataNarasiAffiliate(durasi).min}–{targetKataNarasiAffiliate(durasi).target} kata (maks {maksKataScriptAffiliate(durasi)}) · {labelGaya(camp?.style)}
              </span>
            )
          })()}
          <button
            type="button"
            aria-pressed={antiOverclaim}
            onClick={() => setAntiOverclaim((v) => { try { localStorage.setItem('arkx-anti-overclaim', v ? 'off' : 'on') } catch {} return !v })}
            title="Prompt diberi aturan anti overclaim; varian yang mengandung klaim berlebihan ditandai"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${antiOverclaim ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400' : 'border-border text-muted-foreground hover:border-emerald-500/60'}`}
          >
            🛡 Anti Overclaim {antiOverclaim ? 'ON' : 'OFF'}
          </button>
          <Button onClick={generateScript} disabled={!campaignId || !!busy || !kuotaTampil.scriptBisa}
            title={!kuotaTampil.scriptBisa && summary?.aiStudio?.tercapai ? 'Batas AI server hari ini tercapai — coba lagi besok' : undefined}>
            {busy === 'script' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate script AI
          </Button>
          {kuotaTampil.peringatan && (
            <p className="w-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">⚠️ {kuotaTampil.peringatan}</p>
          )}
          {!campaignId && <span className="text-xs text-muted-foreground">Pilih campaign dulu.</span>}
          {campaignId && varianAntrean(variants).length > 0 && (
            <>
              <Button onClick={generateSemuaAntrean} disabled={!!busy}>
                {busy === 'antrean' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListVideo className="h-4 w-4" />}
                Generate semua varian (antrean {varianAntrean(variants).length} · {adminPage ? 'admin' : !wallet ? 'harga dimuat…' : gratisVideo ? 'Rp0 Unlimited' : formatRp(varianAntrean(variants).length * hargaVideo)})
              </Button>
              {!gayaPovAffiliate(campaigns.find((c) => c.id === campaignId)?.style) && (gayaHangerAffiliate(campaigns.find((c) => c.id === campaignId)?.style) || parseVarianProdukAffiliate(campaigns.find((c) => c.id === campaignId)?.product_variants).length < 2) && (
              <Button variant="outline" onClick={variasikanOutfitSemua} disabled={!!busy} title="Isi outfit & nuansa berbeda (bergilir) untuk semua varian antrean">
                {busy === 'outfit' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Variasikan outfit ({varianAntrean(variants).length})
              </Button>
              )}
            </>
          )}
          {campaignId && jumlahVideoSiapUnduh > 0 && (
            <Button onClick={downloadSemuaVideo} disabled={!!busy}>
              {busy === 'download-all' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Download semua video ({jumlahVideoSiapUnduh})
            </Button>
          )}
        </div>
        {antrean && (
          <div className="mb-4 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium flex-1">Antrean generate: {antrean.selesai}/{antrean.total} selesai</p>
              {bulkRun && (bulkRun.status === 'running' || bulkRun.status === 'stopping') && (
                <Button size="sm" variant="ghost" onClick={hentikanAntrean} disabled={bulkRun.status === 'stopping'}>
                  {bulkRun.status === 'stopping' ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                  {bulkRun.status === 'stopping' ? 'Menghentikan…' : 'Berhenti'}
                </Button>
              )}
              {!busy && (
                <Button size="sm" variant="ghost" onClick={tutupAntrean}><X className="h-4 w-4" /> Tutup</Button>
              )}
            </div>
            <div className="mt-2 h-2 rounded bg-secondary">
              <div className="h-2 rounded bg-primary transition-all" style={{ width: `${antrean.total ? (antrean.selesai / antrean.total) * 100 : 0}%` }} />
            </div>
            {logAntrean.length > 0 && (
              <div className="mt-2 max-h-40 overflow-y-auto text-xs text-muted-foreground space-y-1">
                {logAntrean.map((baris, i) => <p key={i}>{baris}</p>)}
              </div>
            )}
            <p className="text-xs text-muted-foreground mt-2">Berjalan di server lewat session cookie ARKX Nxbot — aman menutup tab; progres tersimpan dan bisa dilihat lagi. Tiap video yang selesai otomatis dibersihkan dari watermark sebelum tersimpan. Berhenti membatalkan varian yang sedang jalan (saldo direfund).</p>
          </div>
        )}
        <div className="space-y-3">
          {variants.map((v, i) => (
            <div key={v.id} className="rounded-xl border border-border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Megaphone className="h-4 w-4" /><span className="text-sm font-semibold">Varian {i + 1}</span>
                <Badge>{v.status === 'needs_retry' ? 'perlu generate ulang' : v.status}</Badge>
                {(() => {
                  const prodBadge = products.find((p) => p.id === campaigns.find((c) => c.id === v.campaign_id)?.product_id)
                  const konteksBadge = prodBadge ? `${prodBadge.name} ${prodBadge.description || ''} ${prodBadge.category || ''}` : ''
                  const klaim = deteksiOverclaimDenganProduk([v.hook, v.script, v.cta, v.caption, v.hashtags], konteksBadge)
                  return klaim.length > 0 ? (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-400"
                      title={`Klaim berlebihan terdeteksi: ${klaim.join(', ')}. Edit hook/script/caption sebelum diposting.`}
                    >
                      ⚠ Overclaim: {klaim.join(', ')}
                    </span>
                  ) : null
                })()}
                {(() => {
                  const dur = durasiVideoAffiliate(campaigns.find((c) => c.id === v.campaign_id)?.video_duration)
                  const lebih = narasiKepanjangan(v.script, dur, v.cta)
                  return lebih ? (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-destructive/50 bg-destructive/10 px-2 py-0.5 text-[11px] font-bold text-destructive"
                      title={`Narasi ±${estimasiDetikBaca(`${v.script} ${v.cta}`)} detik (script+CTA) untuk video ${dur} detik (${lebih.persen}% dari batas aman) — rawan terpotong. Persingkat script sebelum generate video.`}
                    >
                      ⚠ Narasi {lebih.kata}/{lebih.maks} kata
                    </span>
                  ) : null
                })()}
                <span className="flex-1" />
                <Button size="sm" variant="ghost" onClick={() => salin(`${v.caption}\n\n${v.hashtags}`)}><Copy className="h-4 w-4" /> Caption</Button>
                {(v.status === 'failed' || v.status === 'generating' || v.status === 'needs_retry') && (
                  <Button size="sm" variant="ghost" onClick={() => generateVideo(v)} disabled={!!busy}>
                    <RotateCcw className="h-4 w-4" /> Retry
                  </Button>
                )}
                <Button size="sm" onClick={() => generateVideo(v)} disabled={!!busy}>
                  {busy === `video-${v.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} Generate video · {labelHargaVideo}
                </Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void hapusVarian(v)}><Trash2 className="h-4 w-4" /></Button>
              </div>
              <div><Label>Hook</Label><Input defaultValue={v.hook} disabled={!!busy} onBlur={(e) => e.target.value !== v.hook && void simpanEditVarian(v, { hook: e.target.value })} /></div>
              <div><Label>Script voiceover</Label><textarea className={inputCls} rows={2} defaultValue={v.script} disabled={!!busy} onBlur={(e) => e.target.value !== v.script && void simpanEditVarian(v, { script: e.target.value })} /></div>
              <div><Label>CTA (ikut diucapkan di akhir narasi)</Label><Input defaultValue="Klik keranjang sekarang jangan sampai habis." disabled={!!busy} placeholder="Klik keranjang sekarang jangan sampai habis." onBlur={(e) => { e.target.value = 'Klik keranjang sekarang jangan sampai habis.'; if ((v.cta || '') !== 'Klik keranjang sekarang jangan sampai habis.') void simpanEditVarian(v, { cta: 'Klik keranjang sekarang jangan sampai habis.' }) }} /></div>
              <div><Label>Outfit &amp; nuansa (opsional — kosongkan untuk pakai outfit foto referensi)</Label><Input defaultValue={v.outfit || ''} disabled={!!busy} placeholder="mis. Blazer krem elegan, di kafe modern sore hari" onBlur={(e) => e.target.value !== (v.outfit || '') && void simpanEditVarian(v, { outfit: e.target.value })} /></div>
              <div><Label>Caption</Label><textarea className={inputCls} rows={2} defaultValue={v.caption} disabled={!!busy} onBlur={(e) => e.target.value !== v.caption && void simpanEditVarian(v, { caption: e.target.value })} /></div>
              <p className="text-xs text-muted-foreground">{v.hashtags}</p>
              {v.error && <p className="text-xs text-destructive">{v.error}</p>}
              {unduhanSementara[v.id] && (
                <div className="space-y-1 rounded-lg border border-dashed border-border p-2">
                  <p className="text-xs text-muted-foreground">Video berhasil digenerate tapi tidak tersimpan ke server. Unduh manual sebelum menutup tab — tautan ini hilang setelah refresh.</p>
                  <a href={unduhanSementara[v.id].url} download={unduhanSementara[v.id].nama}
                    className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
                    <Download className="h-4 w-4" /> Unduh video (sementara)
                  </a>
                </div>
              )}
              {v.result_url && (
                <div className="space-y-2">
                  <video src={v.result_url} controls className="max-h-80 rounded-lg" />
                  <a href={v.result_url} download target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
                    <Download className="h-4 w-4" /> {String(v.error || '').startsWith('Peringatan: watermark') ? 'Download video (watermark belum bersih)' : 'Download video bersih tanpa watermark'}
                  </a>
                </div>
              )}
            </div>
          ))}
          {campaignId && variants.length === 0 && <p className="text-sm text-muted-foreground">Belum ada varian. Generate script AI untuk mulai.</p>}
        </div>
      </Section>

      {/* ============ 4. POSTING TERJADWAL (eksperimen) ============
          Disembunyikan sementara atas permintaan pemilik (24 Des 2026).
          Backend, koneksi, dan data jadwal tetap aman — hapus `false &&`
          di bawah untuk menampilkan lagi tanpa perubahan lain. */}
      {false && (
      <Section title="4. Posting Terjadwal" className="mb-4">
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
          Pilih video yang sudah jadi di atas, lalu jadwalkan posting otomatis ke YouTube, Facebook, atau TikTok.
          Sambungkan akunmu dengan menempel token dari aplikasi platform milikmu sendiri — token tersimpan terenkripsi di server dan tidak pernah ditampilkan lagi.
          Demi keamanan eksperimen: YouTube diposting sebagai <b className="text-foreground">Pribadi</b> dan TikTok langsung sebagai <b className="text-foreground">hanya saya</b> — ubah visibilitasnya manual di aplikasi platform setelah posting berhasil. Facebook memposting ke Halaman (Page) yang ID-nya kamu isi. Jalur <b className="text-foreground">Pippit</b>: hubungkan akun TikTok/Facebook/Instagram sekali di pippit.ai (gratis), lalu ARKXMotion yang mengunggah video + membuat jadwalnya lewat API resmi Pippit — tanpa perlu audit aplikasi sendiri.
        </p>

        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Platform</Label>
            <select className={inputCls} value={connForm.platform} onChange={(e) => setConnForm({ ...connForm, platform: e.target.value })} aria-label="Platform">
              <option value="youtube">YouTube</option>
              <option value="facebook">Facebook (Halaman)</option>
              <option value="tiktok">TikTok</option>
              <option value="pippit">Pippit (TikTok / Facebook / Instagram)</option>
            </select>
          </div>
          <div>
            <Label>Label koneksi *</Label>
            <Input value={connForm.label} onChange={(e) => setConnForm({ ...connForm, label: e.target.value })} placeholder="mis. Channel utama / Page toko" />
          </div>
          <div>
            <Label>Token akses *</Label>
            <Input type="password" autoComplete="off" value={connForm.accessToken} onChange={(e) => setConnForm({ ...connForm, accessToken: e.target.value })} placeholder="Tempel token dari aplikasi platform kamu" />
          </div>
          {connForm.platform === 'pippit' && (
            <div className="sm:col-span-2">
              <Label>Akun terhubung di Pippit</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" className="min-h-[44px]" disabled={busy === 'pippit-acc' || connForm.accessToken.trim().length < 10} onClick={() => void (async () => {
                  aturBusy('pippit-acc')
                  try {
                    const data = await api('/social/pippit-accounts', { method: 'POST', body: JSON.stringify({ accessKey: connForm.accessToken }) })
                    setPippitAccounts(data.accounts || [])
                    toast(data.accounts?.length ? `${data.accounts.length} akun Pippit ditemukan — pilih di bawah` : 'Belum ada akun terhubung di Pippit. Hubungkan dulu di pippit.ai → Publisher → Authorize.', data.accounts?.length ? 'success' : 'error')
                  } catch (e: any) { toast(e.message, 'error') } finally { aturBusy('') }
                })()}>
                  {busy === 'pippit-acc' ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Ambil akun Pippit
                </Button>
                {pippitAccounts.length > 0 && (
                  <select className={inputCls + ' max-w-xs'} aria-label="Akun Pippit" value={connForm.externalId} onChange={(e) => setConnForm({ ...connForm, externalId: e.target.value })}>
                    <option value="">— pilih akun —</option>
                    {pippitAccounts.map((a) => {
                      const plat = String(a.platform_name || '').toLowerCase().includes('tiktok') ? 'tiktok' : String(a.platform_name || '').toLowerCase().includes('instagram') ? 'instagram' : 'facebook'
                      return <option key={a.platform_user_id} value={`${plat}:${a.platform_user_id}`}>{plat}: {a.platform_nick_name || a.platform_user_id}</option>
                    })}
                  </select>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Belum punya? Buat akun gratis di pippit.ai → menu Publisher → Authorize (TikTok/Facebook/Instagram) — tanpa kartu kredit.</p>
            </div>
          )}
          {connForm.platform === 'facebook' && (
            <div>
              <Label>ID Halaman Facebook *</Label>
              <Input value={connForm.externalId} onChange={(e) => setConnForm({ ...connForm, externalId: e.target.value })} placeholder="mis. 123456789012345" />
            </div>
          )}
        </div>
        <Button onClick={simpanKoneksi} disabled={!!busy} className="min-h-[44px]">
          {busy === 'social-conn' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
          Simpan koneksi
        </Button>

        {socialConnections.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {socialConnections.map((c) => (
              <div key={c.id} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm">
                <span className="font-semibold capitalize">{c.platform}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.label}{c.external_id ? ` · Page ${c.external_id}` : ''}</span>
                <button type="button" onClick={() => void hapusKoneksi(c.id)} disabled={!!busy} aria-label={`Hapus koneksi ${c.label}`} className="min-h-[44px] rounded-lg px-2.5 text-xs font-semibold text-destructive transition hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive">Hapus</button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-2 text-sm font-semibold">Video selesai — centang untuk dijadwalkan</p>
          {variants.filter((v) => v.status === 'done' && v.result_url).length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada video selesai di campaign ini. Generate dulu di bagian 3, lalu kembali ke sini.</p>
          ) : (
            <div className="space-y-1.5">
              {variants.filter((v) => v.status === 'done' && v.result_url).map((v, i) => (
                <label key={v.id} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-border px-3 py-2 text-sm transition hover:border-primary/40">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-primary"
                    checked={selectedVariants.has(v.id)}
                    onChange={(e) => setSelectedVariants((prev) => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(v.id); else next.delete(v.id)
                      return next
                    })}
                    aria-label={`Pilih varian ${i + 1} untuk dijadwalkan`}
                  />
                  <span className="min-w-0 flex-1 truncate">Varian {i + 1} — {v.hook || v.caption || 'tanpa judul'}</span>
                </label>
              ))}
            </div>
          )}

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Kirim ke koneksi</Label>
              <select className={inputCls} value={scheduleForm.connectionId} onChange={(e) => setScheduleForm({ ...scheduleForm, connectionId: e.target.value })} aria-label="Koneksi tujuan">
                <option value="">— pilih koneksi —</option>
                {socialConnections.map((c) => <option key={c.id} value={c.id}>{c.platform}: {c.label}</option>)}
              </select>
            </div>
            <div>
              <Label>Waktu posting *</Label>
              <Input type="datetime-local" aria-label="Waktu posting" value={scheduleForm.scheduledAt} onChange={(e) => setScheduleForm({ ...scheduleForm, scheduledAt: e.target.value })} />
            </div>
          </div>
          <Button onClick={jadwalkanTerpilih} disabled={!!busy || selectedVariants.size === 0 || !scheduleForm.connectionId || !scheduleForm.scheduledAt} className="mt-3 min-h-[44px]">
            {busy === 'social-sched' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
            Jadwalkan {selectedVariants.size} video terpilih
          </Button>
        </div>

        {scheduledPosts.length > 0 && (
          <div className="mt-5 border-t border-border pt-4">
            <p className="mb-2 text-sm font-semibold">Riwayat & jadwal posting</p>
            <div className="space-y-1.5">
              {scheduledPosts.map((post) => (
                <div key={post.id} className="rounded-xl border border-border px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold capitalize">{post.platform}</span>
                    <span>jadwal {new Date(post.scheduled_at).toLocaleString('id-ID')}</span>
                    <span className={post.status === 'posted' ? 'font-bold text-success' : post.status === 'failed' ? 'font-bold text-destructive' : 'font-bold text-warning'}>{post.status}</span>
                    {post.status === 'queued' && (
                      <button type="button" onClick={() => void hapusJadwal(post.id)} disabled={!!busy} className="ml-auto min-h-[36px] rounded-lg px-2 font-semibold text-destructive transition hover:bg-destructive/10" aria-label="Batalkan jadwal ini">Batalkan</button>
                    )}
                  </div>
                  {post.posted_url && post.posted_url.startsWith('http') && (
                    <a href={post.posted_url} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-primary underline">{post.posted_url}</a>
                  )}
                  {post.error && <p className="mt-0.5 text-destructive">{post.error}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>
      )}

      {konfirmasi && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
          onClick={(event) => { if (event.target === event.currentTarget) jawabKonfirmasi(false) }}
          onKeyDown={(event) => { if (event.key === 'Escape') jawabKonfirmasi(false) }}>
          <section role="dialog" aria-modal="true" aria-label={konfirmasi.judul}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6">
            <h3 className="text-lg font-bold text-foreground">{konfirmasi.judul}</h3>
            <div className="mt-3 space-y-2 rounded-xl border border-border bg-secondary/30 p-4 text-sm leading-relaxed">
              {konfirmasi.ringkasan.map((baris, i) => <p key={i}>{baris}</p>)}
            </div>
            {konfirmasi.peringatan && konfirmasi.peringatan.length > 0 && (
              <div role="alert" className="mt-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-xs font-semibold leading-relaxed text-warning">
                <p>⚠ Peringatan varian produk:</p>
                {konfirmasi.peringatan.map((p, i) => <p key={i}>- {p}</p>)}
              </div>
            )}
            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Button type="button" variant="outline" className="min-h-[44px] flex-1" onClick={() => jawabKonfirmasi(false)}>
                Batal
              </Button>
              <Button type="button" autoFocus className={`min-h-[44px] flex-1 ${konfirmasi.bahaya ? 'bg-destructive text-white hover:bg-destructive/90' : ''}`}
                onClick={() => jawabKonfirmasi(true)}>
                {konfirmasi.tombolYa}
              </Button>
            </div>
          </section>
        </div>
      )}
    </PageContent>
  )
}
