import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import {
  LayoutDashboard, Video, Image, AudioLines, Wand2,
  LayoutGrid,
  Mic, Upload, Settings, Search,
  Command as CommandIcon, X, ChevronRight, Waves,
  BarChart3, Activity, Users, Coins, CreditCard, FileText,
  ListOrdered, MailPlus, Share2, FileCog, Eraser, Shirt, Globe, HeartPulse, Megaphone, Drama,
  Clapperboard, Wallet, KeyRound, ClipboardCheck, Bell, SlidersHorizontal, Puzzle, Scissors,
  type LucideIcon,
} from 'lucide-react'
import { trackCmdUse, topFrequent } from '@/lib/cmdUsage'
import { AFFILIATE_AUTOMATION_ENABLED, AFFILIATE_V2_ENABLED, ANIMATION_GENERATOR_ENABLED, CLONE_VOICE_ENABLED } from '@/lib/featureFlags'

interface CmdItem {
  id: string
  label: string
  keywords: string[]
  route: string
  icon: LucideIcon
  group: string
  hint?: string
  adminOnly?: boolean
  proOnly?: boolean
}

const COMMANDS: CmdItem[] = [
  { id: 'dashboard', label: 'Beranda', keywords: ['dashboard','beranda','home','statistik'], route: '/dashboard', icon: LayoutDashboard, group: 'Navigasi' },
  { id: 'command', label: 'Command Center', keywords: ['command','shortcut','keyboard','perintah'], route: '/command', icon: CommandIcon, group: 'Navigasi' },
  { id: 'hasil', label: 'Hasil Saya', keywords: ['hasil','gallery','assets','media','output'], route: '/hasil', icon: FileText, group: 'Navigasi' },
  { id: 'saldo', label: 'Saldo & Top Up', keywords: ['topup','saldo','kredit','token','isi'], route: '/saldo', icon: CreditCard, group: 'Navigasi' },
  { id: 'queue', label: 'Proses Berjalan', keywords: ['antrean','queue','job','antrian','proses'], route: '/queue', icon: ListOrdered, group: 'Navigasi' },
  { id: 'addon', label: 'Add-on Akun', keywords: ['addon','tambah','akun','member'], route: '/addon-akun', icon: MailPlus, group: 'Navigasi' },
  { id: 'affiliate', label: 'Affiliate Tools', keywords: ['afiliasi','affiliate','referral','komisi'], route: '/tools/affiliate', icon: Share2, group: 'Navigasi' },
  { id: 'metadata', label: 'Bersihkan Metadata', keywords: ['metadata','exif','hapus','bersihkan'], route: '/tools/metadata-cleaner', icon: FileCog, group: 'Navigasi' },
  { id: 'multi-agent', label: 'Multi Agent', keywords: ['multi','agent','akun','muse','hark','cue','dot','xiaodou','maam'], route: '/tools/multi-agent', icon: Users, group: 'Navigasi', proOnly: true },
  { id: 'clipper-topup', label: 'Top Up Clipper', keywords: ['topup','clipper','cuplik','saldo','unlimited','isi'], route: '/topup/clipper', icon: Wallet, group: 'Navigasi' },
  { id: 'plugins', label: 'Plugin', keywords: ['plugin','ekstensi','extension'], route: '/plugins', icon: Puzzle, group: 'Navigasi' },
  { id: 'motion', label: 'Motion Control', keywords: ['motion','dance','gerakan','transfer','karakter ikuti gerakan'], route: '/generate/motion', icon: Video, group: 'Generate' },
  { id: 'gemini-keys', label: 'Kunci Gemini API', keywords: ['gemini','api key','google','ai studio','rotasi'], route: '/tools/gemini-keys', icon: KeyRound, group: 'Navigasi' },
  { id: 'shorts', label: 'Video Pendek (Shorts)', keywords: ['shorts','yt short','youtube','short','studio','nxbot'], route: '/generate/shorts', icon: Clapperboard, group: 'Generate' },
  { id: 'image-to-video', label: 'Gambar Jadi Video (Image to Video)', keywords: ['image','gambar','animate','foto'], route: '/generate/image-to-video', icon: Image, group: 'Generate' },
  { id: 'upscaler', label: 'Foto Lebih Tajam', keywords: ['upscale','enhance','4k','foto'], route: '/generate/upscaler', icon: Wand2, group: 'Generate' },
  { id: 'voice-over', label: 'Suara Narasi (Voice Over)', keywords: ['vo','voice','tts','suara'], route: '/generate/voice-over', icon: Mic, group: 'Generate' },
  { id: 'music-generator', label: 'Buat Musik', keywords: ['music','musik','lagu','score'], route: '/generate/music-generator', icon: AudioLines, group: 'Generate' },
  { id: 'music-studio', label: 'Studio Musik AI', keywords: ['music','musik','lagu','suno','mureka','studio'], route: '/generate/music-studio', icon: AudioLines, group: 'Generate' },
  { id: 'suno-music', label: 'Lagu Suno', keywords: ['suno','music','musik','lagu','kie'], route: '/generate/suno-music', icon: AudioLines, group: 'Generate' },
  { id: 'arkx-music', label: 'Musik ARKX', keywords: ['arkx','studio','music','musik','lagu','suno','cover','muller','lyria'], route: '/generate/arkx-music', icon: AudioLines, group: 'Generate' },
  { id: 'auto-content', label: 'Konten Otomatis', keywords: ['auto','content','template','iklan','ads','ugc','brief'], route: '/generate/auto-content', icon: LayoutGrid, group: 'Generate' },
  { id: 'upscale-video', label: 'Video Lebih Tajam', keywords: ['upscale','enhance','4k','video','perbesar','posbot'], route: '/generate/upscale-video', icon: Waves, group: 'Generate' },
  { id: 'image-studio', label: 'Buat Gambar AI', keywords: ['image','gambar','nano banana','seedream','flux','qwen','imagen','studio'], route: '/generate/image-studio', icon: Image, group: 'Generate' },
  { id: 'edit-image', label: 'Edit Gambar', keywords: ['edit','gambar','foto','retouch'], route: '/generate/edit-image', icon: Image, group: 'Generate' },
  { id: 'virtual-tryon', label: 'Coba Baju Virtual', keywords: ['tryon','baju','pakaian','fashion','model'], route: '/generate/virtual-tryon', icon: Shirt, group: 'Generate' },
  { id: 'travel-photo', label: 'Foto Jalan-Jalan', keywords: ['travel','wisata','liburan','destinasi','foto'], route: '/generate/travel-photo', icon: Globe, group: 'Generate' },
  { id: 'watermark-remover', label: 'Hapus Watermark', keywords: ['watermark','hapus','tanda air','logo'], route: '/generate/watermark-remover', icon: Eraser, group: 'Generate' },
  // Clone Voice disembunyikan sementara (CLONE_VOICE_ENABLED di lib/featureFlags).
  ...(CLONE_VOICE_ENABLED
    ? [{ id: 'clone-voice', label: 'Clone Voice', keywords: ['clone','voice','suara','vokal'], route: '/generate/clone-voice', icon: Mic, group: 'Generate' }]
    : []),
  { id: 'video-edit', label: 'ARKX AUTO Studio', keywords: ['auto','studio','edit','video'], route: '/generate/video-edit', icon: Clapperboard, group: 'Generate', proOnly: true },
  { id: 'arkx-health', label: 'ARKX Animasi', keywords: ['health','animasi','kesehatan','video'], route: '/generate/arkx-health', icon: HeartPulse, group: 'Generate', proOnly: true },
  // Animation Generator disembunyikan sementara (ANIMATION_GENERATOR_ENABLED).
  ...(ANIMATION_GENERATOR_ENABLED
    ? [{ id: 'animation-generator', label: 'Animation Generator', keywords: ['animation generator','animasi','voxel','flat vector','paper cutout','low poly','retro game'], route: '/generate/animation-generator', icon: Clapperboard, group: 'Generate', proOnly: true }]
    : []),
  { id: 'product-showcase', label: 'Product Showcase 360', keywords: ['product showcase','showcase 360','video produk','iklan produk','affiliate','keranjang kuning'], route: '/generate/product-showcase', icon: Clapperboard, group: 'Generate', proOnly: true },
  { id: 'dracin', label: 'Drama Cina', keywords: ['dracin','drama cina','cina','drama'], route: '/generate/dracin', icon: Drama, group: 'Generate', proOnly: true },
  ...(AFFILIATE_AUTOMATION_ENABLED
    ? [{ id: 'affiliate-automation', label: 'ARKX Affiliate Automation', keywords: ['affiliate','produk','campaign','shopee','tokopedia','tiktok','video promosi'], route: '/generate/affiliate-automation', icon: Megaphone, group: 'Generate', proOnly: true }]
    : []),
  ...(AFFILIATE_V2_ENABLED
    ? [{ id: 'affiliate-v2', label: 'Video Produk Massal V2', keywords: ['affiliate v2','produk massal','tiktok shop','shopee','keranjang kuning','keranjang oranye'], route: '/generate/affiliate-v2', icon: Megaphone, group: 'Generate', proOnly: true }]
    : []),
  { id: 'sml-studio', label: 'ARKX SML', keywords: ['sml','wan','seedance','foto','video','audio','referensi'], route: '/generate/sml', icon: Clapperboard, group: 'Generate' },
  { id: 'lip-sync', label: 'Lip Sync (ARKX Muller)', keywords: ['lipsync','lip sync','bibir','bicara','audio','muller','wajah'], route: '/generate/lip-sync', icon: Clapperboard, group: 'Generate' },
  { id: 'riset-tiktok', label: 'Riset TikTok Shop (ARKX Muller)', keywords: ['riset','tiktok','tiktok shop','produk laris','kreator','kalodata','affiliate','muller'], route: '/tools/riset-tiktok', icon: Clapperboard, group: 'Generate' },
  { id: 'faceless', label: 'Video Faceless (ARKX Muller)', keywords: ['faceless','narasi','naskah','tema','muller','motivasi','fakta'], route: '/generate/faceless', icon: Clapperboard, group: 'Generate' },
  { id: 'motion-grafis', label: 'Motion Grafis (ARKX Muller)', keywords: ['motion grafis','animasi','tulisan','grafik','naskah','tema','muller','edukasi'], route: '/generate/motion-grafis', icon: Clapperboard, group: 'Generate' },
  { id: 'topup-createpulse', label: 'Top Up CreatePulse', keywords: ['topup','createpulse','saldo'], route: '/topup/createpulse', icon: Wallet, group: 'Top Up' },
  { id: 'topup-sml', label: 'Top Up ARKX SML', keywords: ['topup','sml','saldo','token'], route: '/topup/sml', icon: Wallet, group: 'Top Up' },
  { id: 'topup-muller', label: 'Top Up ARKX Muller', keywords: ['topup','muller','saldo','kredit'], route: '/topup/muller', icon: Wallet, group: 'Top Up' },
  { id: 'topup-nexabot', label: 'Top Up ARKX Nxbot', keywords: ['topup','nexabot','saldo'], route: '/topup/nexabot', icon: Wallet, group: 'Top Up' },
  { id: 'topup-seavi', label: 'Top Up ARKX SV labs', keywords: ['topup','seavi','token','saldo'], route: '/topup/seavi', icon: Coins, group: 'Top Up' },
  { id: 'topup-posbot', label: 'Top Up ARKX PSbot', keywords: ['topup','posbot','saldo'], route: '/topup/posbot', icon: CreditCard, group: 'Top Up' },
  { id: 'topup-kie', label: 'Top Up Kie AI', keywords: ['topup','kie','saldo','runninghub'], route: '/topup/kie', icon: Wallet, group: 'Top Up' },
  { id: 'topup-dirghi', label: 'Top Up ARKX Drghi', keywords: ['topup','dirghi','saldo','kling','wan','minimax'], route: '/topup/dirghi', icon: Wallet, group: 'Top Up' },
  { id: 'topup-universeai', label: 'Top Up ARKX Studio', keywords: ['topup','universeai','saldo','seedance','wan','kling','omni'], route: '/topup/universeai', icon: Wallet, group: 'Top Up' },
  { id: 'topup-manual', label: 'Top Up Manual', keywords: ['topup','manual','transfer','qris'], route: '/topup/manual', icon: CreditCard, group: 'Top Up' },
  { id: 'providers', label: 'Akun Layanan AI', keywords: ['provider','api','key','token','balance'], route: '/providers', icon: Upload, group: 'Manajemen' },
  { id: 'settings', label: 'Pengaturan Akun', keywords: ['setting','pengaturan','config'], route: '/settings', icon: Settings, group: 'Manajemen' },
  { id: 'admin-users', label: 'Admin · User Management', keywords: ['admin','user','approve','member'], route: '/admin/users', icon: Users, group: 'Admin', adminOnly: true },
  { id: 'admin-analytics', label: 'Admin · Analitik Funnel', keywords: ['admin','analytics','statistik','usage','funnel','konversi','topup'], route: '/admin/analytics', icon: BarChart3, group: 'Admin', adminOnly: true },
  { id: 'admin-activity', label: 'Admin · Activity Feed', keywords: ['admin','activity','log','history'], route: '/admin/activity', icon: Activity, group: 'Admin', adminOnly: true },
  { id: 'admin-health', label: 'Admin · System Health', keywords: ['admin','health','server','cpu','ram'], route: '/admin/health', icon: Activity, group: 'Admin', adminOnly: true },
  { id: 'admin-credits', label: 'Admin · Credit Management', keywords: ['admin','credit','token','balance'], route: '/admin/credits', icon: Coins, group: 'Admin', adminOnly: true },
  { id: 'admin-membership', label: 'Admin · Membership', keywords: ['admin','membership','pro','paket'], route: '/admin/membership', icon: Users, group: 'Admin', adminOnly: true },
  { id: 'admin-tokens', label: 'Admin · Upload Token', keywords: ['admin','token','upload','key'], route: '/admin/tokens', icon: KeyRound, group: 'Admin', adminOnly: true },
  { id: 'admin-orders', label: 'Admin · Order Token', keywords: ['admin','order','pesanan','token'], route: '/admin/orders', icon: ClipboardCheck, group: 'Admin', adminOnly: true },
  { id: 'admin-topup', label: 'Admin · Approval TopUp', keywords: ['admin','topup','approve','pembayaran'], route: '/admin/topup', icon: Wallet, group: 'Admin', adminOnly: true },
  { id: 'admin-affiliate', label: 'Admin · Affiliate', keywords: ['admin','afiliasi','affiliate','referral'], route: '/admin/affiliate', icon: Share2, group: 'Admin', adminOnly: true },
  { id: 'admin-settings', label: 'Admin · System Settings', keywords: ['admin','setting','sistem','konfigurasi'], route: '/admin/settings', icon: SlidersHorizontal, group: 'Admin', adminOnly: true },
  { id: 'admin-notifications', label: 'Admin · Notifications', keywords: ['admin','notifikasi','pengumuman','broadcast'], route: '/admin/notifications', icon: Bell, group: 'Admin', adminOnly: true },
]

export default function CommandPalette() {
  const navigate = useNavigate()
  const location = useLocation()
  const user = useAuthStore((s) => s.user)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  const isAdmin = user?.role === 'admin'
  const isPro = isAdmin || user?.plan === 'pro'

  const commands = useMemo(() => COMMANDS.filter(c => (!c.adminOnly || isAdmin) && (!c.proOnly || isPro)), [isAdmin, isPro])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      const freq = topFrequent(100)
      const rank = new Map(freq.map((id, i) => [id, i]))
      return [...commands].sort((a, b) => (rank.get(a.route) ?? 999) - (rank.get(b.route) ?? 999))
    }
    return commands.filter(c =>
      c.label.toLowerCase().includes(q) ||
      c.keywords.some(k => k.toLowerCase().includes(q)) ||
      c.group.toLowerCase().includes(q)
    )
  }, [commands, query])

  const groups = useMemo(() => {
    const map = new Map<string, CmdItem[]>()
    for (const c of filtered) {
      if (!map.has(c.group)) map.set(c.group, [])
      map.get(c.group)!.push(c)
    }
    return [...map.entries()]
  }, [filtered])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        const el = document.activeElement as HTMLElement | null
        const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
        if (typing && !open) return
        e.preventDefault()
        setOpen(o => !o)
      } else if (e.key === 'Escape') {
        setOpen(false)
      } else if (e.key === 'Tab' && open) {
        const nodes = panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input, a[href], [tabindex]:not([tabindex="-1"])'
        )
        if (nodes?.length) {
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
        }
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('arkx:open-palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('arkx:open-palette', onOpen)
    }
  }, [open])

  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement as HTMLElement | null
      setQuery('')
      setSelected(0)
      // Kunci scroll halaman saat palette terbuka (focus trap ditangani di onKey).
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
      return () => {
        window.clearTimeout(timer)
        document.body.style.overflow = prevOverflow
      }
    }
    const prev = returnFocusRef.current
    if (prev?.isConnected) prev.focus()
    returnFocusRef.current = null
  }, [open])

  useEffect(() => { setSelected(0) }, [query])

  useEffect(() => { setOpen(false) }, [location.pathname])

  const runCommand = (cmd: CmdItem) => {
    trackCmdUse(cmd.route)
    setOpen(false)
    navigate(cmd.route)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(s => Math.min(s + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(s => Math.max(s - 1, 0)) }
    else if (e.key === 'Enter' && filtered[selected]) { e.preventDefault(); runCommand(filtered[selected]) }
  }

  // scroll selected into view
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  if (!open) return null

  let globalIndex = -1

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
      <div ref={panelRef} className="relative w-full max-w-[640px] overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#0B1526]/95 shadow-[0_0_60px_rgba(0,168,255,0.25)] backdrop-blur-xl">
        {/* Search input */}
        <div className="flex items-center gap-3 border-b border-white/5 px-4">
          <Search className="h-5 w-5 text-cyan-300" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Cari tools, halaman, atau menu… (mis. ‘motion’)"
            className="h-14 flex-1 bg-transparent text-[15px] text-white placeholder-white/30 outline-none"
            aria-label="Cari perintah"
            aria-controls="arkx-command-list"
            aria-activedescendant={filtered[selected] ? `cmd-${filtered[selected].id}` : undefined}
          />
          <kbd className="hidden rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-mono text-white/40 sm:block">ESC</kbd>
          <button onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-white/40 hover:bg-white/[0.06] hover:text-white" aria-label="Tutup">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} id="arkx-command-list" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-white/35">Tidak ada hasil untuk “{query}”</div>
          ) : (
            groups.map(([group, items]) => (
              <div key={group}>
                <div className="px-3 pb-1.5 pt-2 text-[9px] font-black uppercase tracking-[0.24em] text-cyan-300/60">{group}</div>
                {items.map((cmd) => {
                  globalIndex += 1
                  const idx = globalIndex
                  const active = idx === selected
                  const Icon = cmd.icon
                  return (
                    <button
                      key={cmd.id}
                      id={`cmd-${cmd.id}`}
                      role="option"
                      aria-selected={active}
                      data-index={idx}
                      onClick={() => runCommand(cmd)}
                      onMouseEnter={() => setSelected(idx)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${active ? 'bg-gradient-to-r from-[#00A8FF]/20 to-cyan-500/10 ring-1 ring-cyan-400/30' : ''}`}
                    >
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${active ? 'bg-gradient-to-br from-[#00A8FF] to-[#00D4FF] text-black' : 'bg-white/[0.05] text-cyan-300'}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-white/90">{cmd.label}</span>
                      </span>
                      <ChevronRight className={`h-4 w-4 ${active ? 'text-cyan-300' : 'text-white/20'}`} />
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/5 px-4 py-2 text-[10px] text-white/35">
          <span className="flex items-center gap-2"><CommandIcon className="h-3 w-3" /> <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono">↑↓</kbd> pilih <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono">Enter</kbd> buka</span>
          <span className="flex items-center gap-1.5">{filtered.length} hasil</span>
        </div>
      </div>
    </div>
  )
}
