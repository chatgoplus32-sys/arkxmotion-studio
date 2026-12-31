/** Label & grup navigasi untuk header/breadcrumb (sumber tunggal dengan menu). */
export interface RouteInfo {
  label: string
  section: string
  proOnly?: boolean
}

const SECTIONS: Record<string, string> = {
  generate: 'Buat',
  tools: 'Tools',
  admin: 'Admin',
  topup: 'Top Up',
  manage: 'Pengaturan',
  'quick-start': 'Utama',
}

const LABELS: Record<string, [string, string, boolean?]> = {
  '/dashboard': ['Beranda', 'Utama'],
  '/admin/member-overview': ['Member & Saldo', 'Admin'],
  '/hasil': ['Hasil Saya', 'Utama'],
  '/queue': ['Proses Berjalan', 'Utama'],
  '/command': ['Command Center', 'Utama'],
  '/quick-start': ['Panduan Mulai', 'Utama'],
  '/license': ['Lisensi Bulanan', 'Saldo & Paket'],
  '/my-generation-activity': ['Riwayat Generate', 'Utama'],
  '/saldo': ['Saldo & Top Up', 'Saldo & Paket'],
  '/providers': ['Akun Layanan AI', 'Akun & Pengaturan Lanjutan'],
  '/settings': ['Pengaturan Akun', 'Akun & Pengaturan Lanjutan'],
  '/plugins': ['Plugin', 'Akun & Pengaturan Lanjutan'],
  '/addon-akun': ['Akun Tambahan', 'Jualan & Alat Lain'],
  '/upgrade-pro': ['Upgrade Pro', 'Lainnya'],
  '/tools/affiliate': ['Alat Afiliasi', 'Jualan & Alat Lain'],
  '/tools/gemini-keys': ['Kunci Gemini API', 'Akun & Pengaturan Lanjutan'],
  '/tools/metadata-cleaner': ['Hapus Info File', 'Jualan & Alat Lain'],
  '/tools/gemini-tools': ['Alat Gemini', 'Jualan & Alat Lain'],
  '/tools/clip-genius': ['Clip Genius', 'Lainnya'],
  '/tools/clipper': ['Clipping', 'Buat'],
  '/dashboard/clipping': ['Clipping', 'Buat'],
  '/tools/multi-agent': ['Multi Agent', 'Buat', true],
  '/tools/maam': ['Multi Agent', 'Buat', true],
  '/generate/multi-agent': ['Tim AI', 'Buat Video', true],
  '/tools/weavy-bridge': ['Weavy Bridge', 'Lainnya'],
  '/manage/routing': ['Routing Provider', 'Pengaturan'],
  '/generate/motion': ['Motion Control', 'Buat Video'],
  '/generate/image-to-video': ['Gambar Jadi Video', 'Buat Video'],
  '/generate/image': ['Image Generator', 'Buat'],
  '/generate/edit-image': ['Edit Gambar', 'Buat Gambar & Edit'],
  '/generate/image-studio': ['Buat Gambar AI', 'Buat Gambar & Edit'],
  '/generate/upscaler': ['Foto Lebih Tajam', 'Buat Gambar & Edit'],
  '/generate/video-upscaler': ['Tingkatkan Kualitas Video', 'Sempurnakan'],
  '/generate/upscale-video': ['Video Lebih Tajam', 'Buat Gambar & Edit'],
  '/generate/watermark-remover': ['Hapus Watermark', 'Buat Gambar & Edit'],
  '/generate/virtual-tryon': ['Coba Baju Virtual', 'Buat Gambar & Edit'],
  '/generate/travel-photo': ['Foto Jalan-Jalan', 'Buat Gambar & Edit'],
  '/generate/ugc-pro': ['UGC Pro', 'Buat'],
  '/generate/ugc-storyboard': ['UGC Storyboard', 'Buat'],
  '/generate/song-cover': ['AI Song Cover', 'Audio'],
  '/generate/voice-over': ['Suara Narasi', 'Suara & Musik'],
  '/generate/clone-voice': ['Tiru Suara Saya', 'Suara & Musik'],
  '/generate/music-generator': ['Buat Musik', 'Suara & Musik'],
  '/generate/music-studio': ['Studio Musik AI', 'Suara & Musik'],
  '/generate/suno-music': ['Lagu Suno', 'Suara & Musik'],
  '/generate/auto-content': ['Konten Otomatis', 'Buat Video'],
  '/generate/h3-music-avatar': ['H3 Music Avatar', 'Audio'],
  '/generate/arkx-health': ['Animasi dari Gambar', 'Buat Video'],
  '/generate/product-showcase': ['Product Showcase 360', 'Buat Video'],
  '/generate/animation-generator': ['Animation Generator', 'Buat Video'],
  '/generate/dracin': ['Drama Cina', 'Buat Video'],
  '/generate/affiliate-automation': ['Video Produk Massal', 'Buat Video'],
  '/generate/affiliate-v2': ['Video Produk Massal V2', 'Buat Video'],
  '/generate/shorts': ['Video Pendek', 'Buat Video'],
  '/generate/sml': ['ARKX SML', 'Buat'],
  '/generate/lip-sync': ['Foto Bisa Bicara', 'Suara & Musik'],
  '/tools/riset-tiktok': ['Riset TikTok Shop', 'Jualan & Alat Lain'],
  '/generate/faceless': ['Video Narasi Otomatis', 'Buat Video'],
  '/generate/motion-grafis': ['Animasi Tulisan', 'Buat Video'],
  '/generate/video-edit': ['Video Otomatis dari Ide', 'Buat Video'],
  '/generate/edit-video-auto-motion': ['Auto Motion (Gemini)', 'Buat'],
  '/admin/users': ['User Management', 'Admin'],
  '/admin/membership': ['Membership', 'Admin'],
  '/admin/tokens': ['Upload Token', 'Admin'],
  '/admin/orders': ['Order Token', 'Admin'],
  '/admin/topup': ['Approval TopUp', 'Admin'],
  '/admin/migrasi-saldo': ['Migrasi Saldo Provider', 'Admin'],
  '/admin/promo-topup': ['Promo / Kode Diskon Topup', 'Admin'],
  '/admin/backup-restore': ['Backup & Restore', 'Admin'],
  '/admin/api-partners': ['Partner ARKX API', 'Admin'],
  '/portal/dashboard': ['Dashboard Partner ARKX API', 'Lainnya'],
  '/admin/analytics': ['Analitik Funnel', 'Admin'],
  '/admin/activity': ['Activity Feed', 'Admin'],
  '/admin/credits': ['Credit Management', 'Admin'],
  '/admin/affiliate': ['Affiliate Admin', 'Admin'],
  '/admin/settings': ['System Settings', 'Admin'],
  '/admin/health': ['System Health', 'Admin'],
  '/admin/status': ['Provider Status', 'Admin'],
  '/admin/notifications': ['Notifications', 'Admin'],
  '/topup/createpulse': ['Top Up CreatePulse', 'Top Up'],
  '/topup/nexabot': ['Top Up ARKX Nxbot', 'Top Up'],
  '/topup/seavi': ['Top Up ARKX SV labs', 'Top Up'],
  '/topup/posbot': ['Top Up ARKX PSbot', 'Top Up'],
  '/topup/runninghub': ['Top Up RunningHub (Dihentikan Sementara)', 'Top Up'],
  '/topup/kie': ['Top Up Kie AI', 'Top Up'],
  '/topup/dirghi': ['Top Up ARKX Drghi', 'Top Up'],
  '/topup/universeai': ['Top Up ARKX Studio', 'Top Up'],
  '/generate/arkx-music': ['Musik ARKX', 'Suara & Musik'],
  '/topup/clipper': ['Top Up Clipper', 'Top Up'],
  '/topup/manual': ['Top Up Manual', 'Top Up'],
}

function prettify(segment: string): string {
  return segment
    .replace(/\.([a-z])/g, ' $1')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export function getRouteInfo(pathname: string): RouteInfo {
  const exact = LABELS[pathname]
  if (exact) return exact[2]
    ? { label: exact[0], section: exact[1], proOnly: true }
    : { label: exact[0], section: exact[1] }

  const parts = pathname.split('/').filter(Boolean)
  const first = parts[0] ?? ''
  const section = SECTIONS[first] ?? 'Lainnya'
  const last = prettify(parts[parts.length - 1] ?? 'Dashboard')
  return { label: last, section }
}
