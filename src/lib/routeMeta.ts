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
  '/dashboard': ['Dashboard', 'Utama'],
  '/admin/member-overview': ['Member & Saldo', 'Admin'],
  '/hasil': ['Hasil Saya', 'Utama'],
  '/queue': ['Antrean Generate', 'Utama'],
  '/command': ['Command Center', 'Utama'],
  '/quick-start': ['Panduan Mulai', 'Utama'],
  '/saldo': ['Saldo Layanan', 'Akun & Saldo'],
  '/providers': ['Akun Layanan AI', 'Lanjutan'],
  '/settings': ['Pengaturan', 'Lanjutan'],
  '/plugins': ['Plugin', 'Lanjutan'],
  '/addon-akun': ['Add-on Akun', 'Lainnya'],
  '/upgrade-pro': ['Upgrade Pro', 'Lainnya'],
  '/tools/affiliate': ['Affiliate Tools', 'Lainnya'],
  '/tools/gemini-keys': ['Kunci Gemini API', 'Lanjutan'],
  '/tools/metadata-cleaner': ['Metadata Cleaner', 'Sempurnakan'],
  '/tools/gemini-tools': ['Gemini Tools', 'Sempurnakan'],
  '/tools/clip-genius': ['Clip Genius', 'Lainnya'],
  '/tools/clipper': ['Clipping', 'Buat'],
  '/dashboard/clipping': ['Clipping', 'Buat'],
  '/tools/multi-agent': ['Multi Agent', 'Buat', true],
  '/tools/maam': ['Multi Agent', 'Buat', true],
  '/generate/multi-agent': ['Multi-Agent', 'Buat', true],
  '/tools/weavy-bridge': ['Weavy Bridge', 'Lainnya'],
  '/manage/routing': ['Routing Provider', 'Pengaturan'],
  '/generate/motion': ['Motion Control', 'Buat'],
  '/generate/image-to-video': ['Image to Video', 'Buat'],
  '/generate/image': ['Image Generator', 'Buat'],
  '/generate/edit-image': ['Edit Image', 'Buat'],
  '/generate/image-studio': ['AI Image Studio', 'Buat'],
  '/generate/upscaler': ['Tingkatkan Kualitas Foto', 'Sempurnakan'],
  '/generate/video-upscaler': ['Tingkatkan Kualitas Video', 'Sempurnakan'],
  '/generate/upscale-video': ['Tingkatkan Kualitas Video', 'Sempurnakan'],
  '/generate/watermark-remover': ['Menghapus Watermark', 'Sempurnakan'],
  '/generate/virtual-tryon': ['Virtual Try-On', 'Buat'],
  '/generate/travel-photo': ['Travel Photo', 'Buat'],
  '/generate/ugc-pro': ['UGC Pro', 'Buat'],
  '/generate/ugc-storyboard': ['UGC Storyboard', 'Buat'],
  '/generate/song-cover': ['AI Song Cover', 'Audio'],
  '/generate/voice-over': ['Voice Over', 'Audio'],
  '/generate/clone-voice': ['Clone Voice', 'Audio'],
  '/generate/music-generator': ['Music Generator', 'Audio'],
  '/generate/music-studio': ['AI Music Studio', 'Audio'],
  '/generate/suno-music': ['Suno Music', 'Audio'],
  '/generate/auto-content': ['Auto Content', 'Buat'],
  '/generate/h3-music-avatar': ['H3 Music Avatar', 'Audio'],
  '/generate/arkx-health': ['ARKX Animasi', 'Buat'],
  '/generate/dracin': ['Drama Cina', 'Buat'],
  '/generate/affiliate-automation': ['ARKX Affiliate Automation', 'Buat'],
  '/generate/shorts': ['Shorts Studio', 'Buat'],
  '/generate/sml': ['ARKX SML', 'Buat'],
  '/generate/lip-sync': ['Lip Sync', 'Audio'],
  '/tools/riset-tiktok': ['Riset TikTok Shop', 'Lainnya'],
  '/generate/faceless': ['Video Faceless', 'Buat'],
  '/generate/motion-grafis': ['Motion Grafis', 'Buat'],
  '/generate/video-edit': ['ARKX AUTO Studio', 'Buat'],
  '/generate/edit-video-auto-motion': ['Auto Motion (Gemini)', 'Buat'],
  '/admin/users': ['User Management', 'Admin'],
  '/admin/membership': ['Membership', 'Admin'],
  '/admin/tokens': ['Upload Token', 'Admin'],
  '/admin/orders': ['Order Token', 'Admin'],
  '/admin/topup': ['Approval TopUp', 'Admin'],
  '/admin/api-partners': ['Partner ARKX API', 'Admin'],
  '/portal/dashboard': ['Dashboard Partner ARKX API', 'Lainnya'],
  '/admin/analytics': ['Usage Analytics', 'Admin'],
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
  '/generate/arkx-music': ['ARKX Music', 'Buat'],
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
