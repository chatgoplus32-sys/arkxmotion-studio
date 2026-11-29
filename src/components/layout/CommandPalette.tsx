import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import {
  LayoutDashboard, Sparkles, Video, Image, AudioLines, Wand2, ShoppingBag,
  Music, Mic, Upload, Route, Settings, Search,
  Command as CommandIcon, X, ChevronRight, Scissors, Waves,
  BarChart3, Activity, Users, Coins, CreditCard, FileText, Rocket,
  ListOrdered, MailPlus, Share2, FileCog, Eraser, Shirt, Globe, HeartPulse,
  Clapperboard, Wallet, KeyRound, ClipboardCheck, Bell, SlidersHorizontal, Puzzle,
  type LucideIcon,
} from 'lucide-react'
import { trackCmdUse, topFrequent } from '@/lib/cmdUsage'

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
  { id: 'dashboard', label: 'Dashboard', keywords: ['dashboard','beranda','home','statistik'], route: '/dashboard', icon: LayoutDashboard, group: 'Navigasi' },
  { id: 'quick-start', label: 'Quick Start', keywords: ['start','mulai','panduan','belajar'], route: '/quick-start', icon: Rocket, group: 'Navigasi' },
  { id: 'command', label: 'Command Center', keywords: ['command','shortcut','keyboard','perintah'], route: '/command', icon: CommandIcon, group: 'Navigasi' },
  { id: 'hasil', label: 'Hasil Generate', keywords: ['hasil','gallery','assets','media','output'], route: '/hasil', icon: FileText, group: 'Navigasi' },
  { id: 'saldo', label: 'Top Up & Saldo', keywords: ['topup','saldo','kredit','token','isi'], route: '/saldo', icon: CreditCard, group: 'Navigasi' },
  { id: 'queue', label: 'Antrean Generate', keywords: ['antrean','queue','job','antrian','proses'], route: '/queue', icon: ListOrdered, group: 'Navigasi' },
  { id: 'addon', label: 'Add-on Akun', keywords: ['addon','tambah','akun','member'], route: '/addon-akun', icon: MailPlus, group: 'Navigasi' },
  { id: 'affiliate', label: 'Affiliate Tools', keywords: ['afiliasi','affiliate','referral','komisi'], route: '/tools/affiliate', icon: Share2, group: 'Navigasi' },
  { id: 'metadata', label: 'Metadata Cleaner', keywords: ['metadata','exif','hapus','bersihkan'], route: '/tools/metadata-cleaner', icon: FileCog, group: 'Navigasi' },
  { id: 'plugins', label: 'Plugins', keywords: ['plugin','ekstensi','extension'], route: '/plugins', icon: Puzzle, group: 'Navigasi' },
  { id: 'motion', label: 'Motion Control', keywords: ['motion','dance','gerakan','transfer'], route: '/generate/motion', icon: Video, group: 'Generate' },
  { id: 'image-to-video', label: 'Image to Video', keywords: ['image','gambar','animate','foto'], route: '/generate/image-to-video', icon: Image, group: 'Generate' },
  { id: 'text-to-image', label: 'Image Generator', keywords: ['text','gambar','generate','image','drawing','teks'], route: '/generate/image', icon: Scissors, group: 'Generate' },
  { id: 'video-upscale', label: 'Video Upscale', keywords: ['upscale','4k','hd','video'], route: '/generate/video-upscaler', icon: Waves, group: 'Generate' },
  { id: 'bulk-fashion', label: 'Bulk Fashion', keywords: ['bulk','fashion','outfit','katalog','clothing'], route: '/generate/bulk-fashion', icon: ShoppingBag, group: 'Generate' },
  { id: 'upscaler', label: 'AI Upscaler', keywords: ['upscale','enhance','4k','foto'], route: '/generate/upscaler', icon: Wand2, group: 'Generate' },
  { id: 'song-cover', label: 'AI Song Cover', keywords: ['song','cover','musik','lagu'], route: '/generate/song-cover', icon: Music, group: 'Generate', proOnly: true },
  { id: 'voice-over', label: 'Voice Over', keywords: ['vo','voice','tts','suara'], route: '/generate/voice-over', icon: Mic, group: 'Generate' },
  { id: 'music-generator', label: 'Music Generator', keywords: ['music','musik','lagu','score'], route: '/generate/music-generator', icon: AudioLines, group: 'Generate' },
  { id: 'music-studio', label: 'AI Music Studio', keywords: ['music','musik','lagu','suno','mureka','studio'], route: '/generate/music-studio', icon: AudioLines, group: 'Generate' },
  { id: 'upscale-video', label: 'Upscale Video (PosBot)', keywords: ['upscale','enhance','4k','video','perbesar','posbot'], route: '/generate/upscale-video', icon: Waves, group: 'Generate' },
  { id: 'image-studio', label: 'AI Image Studio', keywords: ['image','gambar','nano banana','seedream','flux','qwen','imagen','studio'], route: '/generate/image-studio', icon: Image, group: 'Generate' },
  { id: 'ugc', label: 'Product UGC', keywords: ['ugc','product','produk','iklan'], route: '/generate/ugc', icon: Sparkles, group: 'Generate' },
  { id: 'ugc-pro', label: 'UGC Pro', keywords: ['ugc','pro','produk','iklan'], route: '/generate/ugc-pro', icon: Sparkles, group: 'Generate', proOnly: true },
  { id: 'ugc-storyboard', label: 'UGC Storyboard', keywords: ['ugc','storyboard','cerita','adegan'], route: '/generate/ugc-storyboard', icon: Clapperboard, group: 'Generate' },
  { id: 'edit-image', label: 'Edit Image', keywords: ['edit','gambar','foto','retouch'], route: '/generate/edit-image', icon: Image, group: 'Generate' },
  { id: 'virtual-tryon', label: 'Virtual Try-On', keywords: ['tryon','baju','pakaian','fashion','model'], route: '/generate/virtual-tryon', icon: Shirt, group: 'Generate' },
  { id: 'travel-photo', label: 'Travel Photo', keywords: ['travel','wisata','liburan','destinasi','foto'], route: '/generate/travel-photo', icon: Globe, group: 'Generate' },
  { id: 'watermark-remover', label: 'Watermark Remover', keywords: ['watermark','hapus','tanda air','logo'], route: '/generate/watermark-remover', icon: Eraser, group: 'Generate' },
  { id: 'h3-i2v', label: 'H3 Image to Video', keywords: ['h3','i2v','gambar','video','foto'], route: '/generate/h3-i2v', icon: Video, group: 'Generate' },
  { id: 'h3-music-avatar', label: 'H3 Music Avatar', keywords: ['h3','avatar','musik','lagu'], route: '/generate/h3-music-avatar', icon: AudioLines, group: 'Generate', proOnly: true },
  { id: 'clone-voice', label: 'Clone Voice', keywords: ['clone','voice','suara','vokal'], route: '/generate/clone-voice', icon: Mic, group: 'Generate' },
  { id: 'dola-chat', label: 'Dola Chat', keywords: ['dola','chat','obrolan','tanya'], route: '/generate/dola-chat', icon: Sparkles, group: 'Generate' },
  { id: 'auto-motion', label: 'ARKX AUTO Motion', keywords: ['auto','motion','animasi','gerakan'], route: '/generate/auto-motion', icon: Wand2, group: 'Generate', proOnly: true },
  { id: 'video-edit', label: 'ARKX AUTO Studio', keywords: ['auto','studio','edit','video'], route: '/generate/video-edit', icon: Clapperboard, group: 'Generate', proOnly: true },
  { id: 'arkx-health', label: 'ARKX Health Animasi', keywords: ['health','animasi','kesehatan','video'], route: '/generate/arkx-health', icon: HeartPulse, group: 'Generate', proOnly: true },
  { id: 'topup-createpulse', label: 'Top Up CreatePulse', keywords: ['topup','createpulse','saldo'], route: '/topup/createpulse', icon: CreditCard, group: 'Top Up' },
  { id: 'topup-nexabot', label: 'Top Up NexaBot', keywords: ['topup','nexabot','saldo'], route: '/topup/nexabot', icon: Wallet, group: 'Top Up' },
  { id: 'topup-seavi', label: 'Top Up Seavi', keywords: ['topup','seavi','token','saldo'], route: '/topup/seavi', icon: Coins, group: 'Top Up' },
  { id: 'topup-posbot', label: 'Top Up PosBot', keywords: ['topup','posbot','saldo'], route: '/topup/posbot', icon: CreditCard, group: 'Top Up' },
  { id: 'topup-runninghub', label: 'Top Up RunningHub', keywords: ['topup','runninghub','saldo'], route: '/topup/runninghub', icon: Wallet, group: 'Top Up' },
  { id: 'topup-manual', label: 'Top Up Manual', keywords: ['topup','manual','transfer','qris'], route: '/topup/manual', icon: CreditCard, group: 'Top Up' },
  { id: 'providers', label: 'Providers & API Keys', keywords: ['provider','api','key','token','balance'], route: '/providers', icon: Upload, group: 'Manajemen' },
  { id: 'routing', label: 'Routing Provider', keywords: ['routing','route','auto','termurah'], route: '/manage/routing', icon: Route, group: 'Manajemen' },
  { id: 'second-brain', label: 'Second Brain', keywords: ['brain','catatan','knowledge','notebook'], route: '/tools/second-brain', icon: FileText, group: 'Manajemen' },
  { id: 'clip-genius', label: 'Clip Genius', keywords: ['clip','edit','video','genspark'], route: '/tools/clip-genius', icon: Scissors, group: 'Manajemen' },
  { id: 'settings', label: 'Settings', keywords: ['setting','pengaturan','config'], route: '/settings', icon: Settings, group: 'Manajemen' },
  { id: 'admin-users', label: 'Admin · User Management', keywords: ['admin','user','approve','member'], route: '/admin/users', icon: Users, group: 'Admin', adminOnly: true },
  { id: 'admin-analytics', label: 'Admin · Usage Analytics', keywords: ['admin','analytics','statistik','usage'], route: '/admin/analytics', icon: BarChart3, group: 'Admin', adminOnly: true },
  { id: 'admin-activity', label: 'Admin · Activity Feed', keywords: ['admin','activity','log','history'], route: '/admin/activity', icon: Activity, group: 'Admin', adminOnly: true },
  { id: 'admin-health', label: 'Admin · System Health', keywords: ['admin','health','server','cpu','ram'], route: '/admin/health', icon: Activity, group: 'Admin', adminOnly: true },
  { id: 'admin-status', label: 'Admin · Provider Status', keywords: ['admin','provider','status','maintenance'], route: '/admin/status', icon: Activity, group: 'Admin', adminOnly: true },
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
