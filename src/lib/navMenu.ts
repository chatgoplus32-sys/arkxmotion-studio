/**
 * Sumber tunggal menu member — dipakai sidebar/drawer, bottom nav mobile,
 * pencarian menu, dan shortcut dashboard agar label tidak drift.
 * Label Bahasa Indonesia awam; rute tidak berubah.
 */
import { AFFILIATE_AUTOMATION_ENABLED, ANIMATION_GENERATOR_ENABLED, CLONE_VOICE_ENABLED, GENERATE_MOVIE_MUSE2_ENABLED } from './featureFlags'

export type NavGroupId = 'utama' | 'video' | 'gambar' | 'suara' | 'saldo' | 'lainnya' | 'lanjutan'

export interface NavGroup {
  id: NavGroupId
  label: string
  desc: string
  defaultOpen: boolean
}

export interface NavMenuItem {
  label: string
  desc: string
  href: string
  icon: string
  group: NavGroupId
  keywords: string[]
  pro?: boolean
}

export const NAV_GROUPS: NavGroup[] = [
  { id: 'utama', label: 'Utama', desc: 'Beranda, hasil & proses kamu', defaultOpen: true },
  { id: 'video', label: 'Buat Video', desc: 'Semua cara membuat video AI', defaultOpen: true },
  { id: 'gambar', label: 'Buat Gambar & Edit', desc: 'Gambar baru, edit & perbaiki foto', defaultOpen: false },
  { id: 'suara', label: 'Suara & Musik', desc: 'Narasi, lagu & foto bicara', defaultOpen: false },
  { id: 'saldo', label: 'Saldo & Paket', desc: 'Isi saldo, beli paket & lisensi', defaultOpen: false },
  { id: 'lainnya', label: 'Jualan & Alat Lain', desc: 'Riset, afiliasi & alat bantu', defaultOpen: false },
  { id: 'lanjutan', label: 'Akun & Pengaturan Lanjutan', desc: 'Akun AI, kunci API & pengaturan', defaultOpen: false },
]

/** Fitur yang boleh dipakai member Free; sisanya khusus Pro. */
export const FREE_FEATURE_HREFS = [
  '/generate/image-to-video',
  '/generate/edit-image',
] as const

export const NAV_ITEMS: NavMenuItem[] = [
  // Utama
  { label: 'Beranda', desc: 'Ringkasan & pintasan fitur', href: '/dashboard', icon: 'LayoutDashboard', group: 'utama', keywords: ['dashboard', 'home', 'awal'] },
  { label: 'Hasil Saya', desc: 'Semua video & gambar yang sudah kamu buat', href: '/hasil', icon: 'Images', group: 'utama', keywords: ['galeri', 'gallery', 'hasil', 'unduh', 'download', 'file saya'] },
  { label: 'Proses Berjalan', desc: 'Pembuatan yang sedang antre/berjalan', href: '/queue', icon: 'ListOrdered', group: 'utama', keywords: ['antrean', 'antrian', 'queue', 'menunggu', 'proses'] },
  { label: 'Riwayat Generate', desc: 'Status pembuatan video kamu', href: '/my-generation-activity', icon: 'Activity', group: 'utama', keywords: ['aktivitas', 'riwayat', 'status', 'history'] },
  { label: 'Status Layanan', desc: 'Cek web & fitur lagi normal atau gangguan', href: '/status', icon: 'Activity', group: 'utama', keywords: ['status layanan', 'gangguan', 'maintenance', 'server down', 'provider error'] },
  // Buat Video
  { label: 'Gambar Jadi Video', desc: 'Ubah foto/gambar menjadi video (Image to Video)', href: '/generate/image-to-video', icon: 'Image', group: 'video', keywords: ['image to video', 'foto jadi video', 'gambar bergerak', 'animasi foto', 'i2v', 'teks jadi video', 'buat video'] },
  { label: 'Motion Control', desc: 'Foto karakter bergerak mengikuti video contoh', href: '/generate/motion', icon: 'Video', group: 'video', pro: true, keywords: ['motion control', 'karakter ikuti gerakan', 'joget', 'menari', 'gerakan', 'dance'] },
  { label: 'Video Pendek', desc: 'Video vertikal untuk TikTok/Reels/Shorts', href: '/generate/shorts', icon: 'Clapperboard', group: 'video', pro: true, keywords: ['shorts', 'reels', 'tiktok', 'vertikal', 'shorts studio'] },
  { label: 'Drama Cina', desc: 'Buat video drama bersambung', href: '/generate/dracin', icon: 'Drama', group: 'video', pro: true, keywords: ['dracin', 'drama', 'sinetron'] },
  ...(GENERATE_MOVIE_MUSE2_ENABLED
    ? [{ label: 'Generate Movie Muse 2.0', desc: 'Series movie: character sheet, storyboard, video per part, full movie', href: '/generate/movie-muse2', icon: 'Clapperboard', group: 'video' as NavGroupId, pro: true, keywords: ['generate movie', 'muse 2.0', 'series', 'storyboard', 'character sheet', 'full movie'] }]
    : []),
  { label: 'Video Narasi Otomatis', desc: 'Video cerita dari tema, naskah dulu baru bayar', href: '/generate/faceless', icon: 'BookOpenText', group: 'video', pro: true, keywords: ['faceless', 'narasi', 'cerita', 'tanpa wajah', 'motivasi', 'fakta'] },
  { label: 'Animasi Tulisan', desc: 'Animasi tulisan & grafik dari tema', href: '/generate/motion-grafis', icon: 'Type', group: 'video', pro: true, keywords: ['motion grafis', 'tulisan bergerak', 'grafik', 'edukasi'] },
  { label: 'Video Otomatis dari Ide', desc: 'Satu ide jadi video otomatis (AUTO Studio)', href: '/generate/video-edit', icon: 'Rocket', group: 'video', pro: true, keywords: ['auto studio', 'otomatis', 'edit video'] },
  { label: 'Product Showcase 360', desc: 'Foto produk jadi video iklan berputar 360', href: '/generate/product-showcase', icon: 'Rotate3d', group: 'video', pro: true, keywords: ['product showcase', 'showcase 360', 'video produk', 'iklan produk', 'affiliate', 'keranjang kuning', 'jualan', 'putar produk'] },
  { label: 'Animasi dari Gambar', desc: 'Animasi dari gambar yang kamu unggah', href: '/generate/arkx-health', icon: 'HeartPulse', group: 'video', pro: true, keywords: ['arkx animasi', 'kesehatan', 'health'] },
  // Animation Generator disembunyikan sementara (ANIMATION_GENERATOR_ENABLED).
  ...(ANIMATION_GENERATOR_ENABLED
    ? [{ label: 'Animation Generator', desc: 'Satu prompt jadi animasi 30–60 detik, 5 gaya', href: '/generate/animation-generator', icon: 'Clapperboard', group: 'video' as NavGroupId, pro: true, keywords: ['animation generator', 'animasi', 'voxel', 'flat vector', 'paper cutout', 'low poly', 'retro game', 'kartun'] }]
    : []),
  ...(AFFILIATE_AUTOMATION_ENABLED
    ? [{ label: 'Video Produk Massal', desc: 'Banyak video produk untuk jualan/afiliasi', href: '/generate/affiliate-automation', icon: 'Megaphone', group: 'video' as NavGroupId, pro: true, keywords: ['affiliate automation', 'produk', 'shopee', 'jualan', 'promosi'] }]
    : []),
  { label: 'Tim AI', desc: 'Beberapa AI bekerja bersama untuk kontenmu', href: '/generate/multi-agent', icon: 'Users', group: 'video', pro: true, keywords: ['multi agent', 'multi-agent', 'maam'] },
  { label: 'Konten Otomatis', desc: 'Konten terjadwal, dibuat otomatis', href: '/generate/auto-content', icon: 'LayoutGrid', group: 'video', pro: true, keywords: ['auto content', 'jadwal', 'posting otomatis'] },
  // Buat Gambar & Edit
  { label: 'Buat Gambar AI', desc: 'Buat gambar dari tulisan', href: '/generate/image-studio', icon: 'Sparkles', group: 'gambar', pro: true, keywords: ['ai image studio', 'gambar dari teks', 'lukisan', 'ilustrasi', 'foto ai'] },
  { label: 'Edit Gambar', desc: 'Ubah & perbaiki gambar dengan AI', href: '/generate/edit-image', icon: 'ImagePlus', group: 'gambar', keywords: ['edit image', 'ubah foto', 'retouch', 'ganti latar'] },
  { label: 'Coba Baju Virtual', desc: 'Lihat pakaian dipakai di foto', href: '/generate/virtual-tryon', icon: 'Shirt', group: 'gambar', pro: true, keywords: ['virtual try-on', 'tryon', 'pakaian', 'fashion'] },
  { label: 'Foto Jalan-Jalan', desc: 'Foto perjalanan sinematik dari potretmu', href: '/generate/travel-photo', icon: 'Globe', group: 'gambar', pro: true, keywords: ['travel photo', 'wisata', 'liburan'] },
  { label: 'Hapus Watermark', desc: 'Bersihkan tanda air dari video/gambar', href: '/generate/watermark-remover', icon: 'Eraser', group: 'gambar', pro: true, keywords: ['watermark', 'tanda air', 'logo'] },
  { label: 'Video Lebih Tajam', desc: 'Kualitas video naik hingga HD/4K', href: '/generate/upscale-video', icon: 'ArrowUpFromLine', group: 'gambar', pro: true, keywords: ['upscale video', '4k', 'hd', 'jernih'] },
  { label: 'Foto Lebih Tajam', desc: 'Foto jadi lebih tajam & detail', href: '/generate/upscaler', icon: 'Wand2', group: 'gambar', pro: true, keywords: ['upscaler', 'upscale foto', 'jernih', 'detail'] },
  // Suara & Musik
  { label: 'Suara Narasi', desc: 'Ubah tulisan menjadi suara (Voice Over)', href: '/generate/voice-over', icon: 'Volume2', group: 'suara', pro: true, keywords: ['voice over', 'tts', 'dubbing', 'baca teks', 'suara'] },
  ...(CLONE_VOICE_ENABLED
    ? [{ label: 'Tiru Suara Saya', desc: 'Duplikasi suaramu untuk dibaca AI (Clone Voice)', href: '/generate/clone-voice', icon: 'Mic', group: 'suara' as NavGroupId, pro: true, keywords: ['clone voice', 'kloning suara'] }]
    : []),
  { label: 'Foto Bisa Bicara', desc: 'Foto wajah berbicara mengikuti suara (Lip Sync)', href: '/generate/lip-sync', icon: 'Speech', group: 'suara', pro: true, keywords: ['lip sync', 'bibir', 'bicara', 'talking'] },
  { label: 'Buat Musik', desc: 'Musik dari deskripsi tulisan', href: '/generate/music-generator', icon: 'Music', group: 'suara', pro: true, keywords: ['music generator', 'lagu', 'musik', 'backsound'] },
  { label: 'Studio Musik AI', desc: 'Studio musik AI lengkap', href: '/generate/music-studio', icon: 'ListMusic', group: 'suara', pro: true, keywords: ['ai music studio', 'lagu', 'musik'] },
  { label: 'Lagu Suno', desc: 'Musik & lagu dengan Suno', href: '/generate/suno-music', icon: 'AudioWaveform', group: 'suara', pro: true, keywords: ['suno music', 'lagu', 'musik'] },
  { label: 'Musik ARKX', desc: 'Lagu Suno & Lyria', href: '/generate/arkx-music', icon: 'Headphones', group: 'suara', pro: true, keywords: ['arkx music', 'lyria', 'lagu', 'musik'] },
  // Saldo & Paket
  { label: 'Saldo & Top Up', desc: 'Isi saldo, beli paket Unlimited/Premium Credit', href: '/saldo', icon: 'Wallet', group: 'saldo', keywords: ['saldo layanan', 'isi saldo', 'beli paket', 'top up', 'topup', 'unlimited', 'premium credit', 'bayar', 'qris', 'kredit'] },
  { label: 'Lisensi Bulanan', desc: 'Lisensi member baru', href: '/license', icon: 'KeyRound', group: 'saldo', keywords: ['lisensi', 'license', 'member baru', 'perpanjang'] },
  // Jualan & Alat Lain
  { label: 'Akun Tambahan', desc: 'Email siap pakai untuk akun tambahan', href: '/addon-akun', icon: 'MailPlus', group: 'lainnya', pro: true, keywords: ['add-on akun', 'addon', 'email'] },
  { label: 'Alat Afiliasi', desc: 'Alat bantu untuk affiliate', href: '/tools/affiliate', icon: 'Share2', group: 'lainnya', pro: true, keywords: ['affiliate tools', 'afiliasi', 'komisi', 'referral'] },
  { label: 'Riset TikTok Shop', desc: 'Produk & kreator TikTok Shop yang sedang laku', href: '/tools/riset-tiktok', icon: 'Search', group: 'lainnya', pro: true, keywords: ['riset', 'tiktok shop', 'produk laris', 'jualan'] },
  { label: 'Alat Gemini', desc: 'Alat bantu AI Gemini lainnya', href: '/tools/gemini-tools', icon: 'Gem', group: 'lainnya', pro: true, keywords: ['gemini tools', 'alat ai'] },
  { label: 'Hapus Info File', desc: 'Hapus info tersembunyi dari file (metadata)', href: '/tools/metadata-cleaner', icon: 'FileCog', group: 'lainnya', pro: true, keywords: ['metadata cleaner', 'exif', 'bersihkan file'] },
  // Akun & Pengaturan Lanjutan
  { label: 'Akun Layanan AI', desc: 'Hubungkan akun AI (token/API key) milikmu', href: '/providers', icon: 'Zap', group: 'lanjutan', keywords: ['provider', 'token', 'api key', 'akun ai'] },
  { label: 'Kunci Gemini API', desc: 'API key Gemini pribadi', href: '/tools/gemini-keys', icon: 'Key', group: 'lanjutan', keywords: ['gemini keys', 'api key', 'google'] },
  { label: 'Pengaturan Akun', desc: 'Profil & pengaturan akun', href: '/settings', icon: 'Settings', group: 'lanjutan', keywords: ['pengaturan', 'settings', 'profil', 'password'] },
  { label: 'Plugin', desc: 'Plugin & ekstensi tambahan', href: '/plugins', icon: 'Puzzle', group: 'lanjutan', pro: true, keywords: ['plugin', 'ekstensi', 'extension'] },
]

/** Bottom nav mobile: 4 tujuan utama + tombol Semua Menu (drawer). */
export const BOTTOM_NAV: { href: string; label: string; icon: string }[] = [
  { href: '/dashboard', label: 'Beranda', icon: 'LayoutDashboard' },
  { href: '/generate/image-to-video', label: 'Buat Video', icon: 'Clapperboard' },
  { href: '/generate/edit-image', label: 'Edit Gambar', icon: 'ImagePlus' },
  { href: '/hasil', label: 'Hasil Saya', icon: 'Images' },
]

/** Kartu besar di dashboard agar awam tidak membuka menu panjang. */
export const DASHBOARD_SHORTCUTS: { href: string; label: string; desc: string; icon: string }[] = [
  { href: '/generate/image-to-video', label: 'Gambar Jadi Video', desc: 'Foto/gambar kamu jadi video', icon: 'Video' },
  { href: '/generate/edit-image', label: 'Edit Gambar', desc: 'Ubah & perbaiki gambar dengan AI', icon: 'ImagePlus' },
  { href: '/saldo', label: 'Top Up Saldo', desc: 'Isi saldo / beli paket', icon: 'Wallet' },
  { href: '/hasil', label: 'Hasil Saya', desc: 'Lihat & unduh hasilmu', icon: 'Images' },
]

export function navGroupLabel(id: NavGroupId): string {
  return NAV_GROUPS.find((g) => g.id === id)?.label ?? id
}

export function itemsInGroup(id: NavGroupId): NavMenuItem[] {
  return NAV_ITEMS.filter((i) => i.group === id)
}

function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Cari menu dari kata awam/sinonim; semua kata query harus cocok. */
export function searchNav(query: string): NavMenuItem[] {
  const q = normalize(query)
  if (!q) return []
  const words = q.split(' ')
  return NAV_ITEMS.filter((item) => {
    const hay = normalize(`${item.label} ${item.desc} ${navGroupLabel(item.group)} ${item.keywords.join(' ')}`)
    return words.every((w) => hay.includes(w))
  })
}
