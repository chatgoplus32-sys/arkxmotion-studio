/** Label & grup navigasi untuk header/breadcrumb (sumber tunggal dengan menu). */
export interface RouteInfo {
  label: string
  section: string
}

const SECTIONS: Record<string, string> = {
  generate: 'Buat',
  tools: 'Tools',
  admin: 'Admin',
  topup: 'Top Up',
  manage: 'Pengaturan',
}

const LABELS: Record<string, [string, string]> = {
  '/dashboard': ['Dashboard', 'Utama'],
  '/hasil': ['Hasil Saya', 'Utama'],
  '/queue': ['Antrean Generate', 'Utama'],
  '/command': ['Command Center', 'Utama'],
  '/quick-start': ['Panduan Mulai', 'Utama'],
  '/saldo': ['Saldo Layanan', 'Lainnya'],
  '/providers': ['Providers', 'Lainnya'],
  '/settings': ['Settings', 'Lainnya'],
  '/plugins': ['Plugins', 'Lainnya'],
  '/addon-akun': ['Add-on Akun', 'Lainnya'],
  '/upgrade-pro': ['Upgrade Pro', 'Lainnya'],
  '/tools/affiliate': ['Affiliate Tools', 'Tools'],
  '/tools/metadata-cleaner': ['Metadata Cleaner', 'Tools'],
  '/tools/gemini-tools': ['Gemini Tools', 'Tools'],
  '/manage/routing': ['Routing Provider', 'Pengaturan'],
  '/generate/motion': ['Motion Control', 'Buat'],
  '/generate/image-to-video': ['Image to Video', 'Buat'],
  '/generate/image': ['Image Generator', 'Buat'],
  '/generate/edit-image': ['Edit Image', 'Buat'],
  '/generate/image-studio': ['AI Image Studio', 'Buat'],
  '/generate/upscaler': ['AI Upscaler', 'Buat'],
  '/generate/video-upscaler': ['Video Upscaler', 'Buat'],
  '/generate/upscale-video': ['Upscale Video', 'Buat'],
  '/generate/watermark-remover': ['Watermark Remover', 'Buat'],
  '/generate/bulk-fashion': ['Bulk Fashion', 'Buat'],
  '/generate/virtual-tryon': ['Virtual Try-On', 'Buat'],
  '/generate/travel-photo': ['Travel Photo', 'Buat'],
  '/generate/ugc': ['Product UGC', 'Buat'],
  '/generate/ugc-pro': ['UGC Pro', 'Buat'],
  '/generate/ugc-storyboard': ['UGC Storyboard', 'Buat'],
  '/generate/song-cover': ['AI Song Cover', 'Buat'],
  '/generate/voice-over': ['Voice Over', 'Buat'],
  '/generate/clone-voice': ['Clone Voice', 'Buat'],
  '/generate/music-generator': ['Music Generator', 'Buat'],
  '/generate/music-studio': ['AI Music Studio', 'Buat'],
  '/generate/h3-i2v': ['H3 Image to Video', 'Buat'],
  '/generate/h3-music-avatar': ['H3 Music Avatar', 'Buat'],
  '/generate/arkx-health': ['ARKX Health Animasi', 'Buat'],
  '/generate/video-edit': ['ARKX AUTO Studio', 'Buat'],
  '/generate/auto-motion': ['ARKX AUTO Motion', 'Buat'],
  '/generate/dola-chat': ['Dola Chat', 'Buat'],
  '/topup/createpulse': ['Top Up CreatePulse', 'Top Up'],
  '/topup/nexabot': ['Top Up NexaBot', 'Top Up'],
  '/topup/seavi': ['Top Up Seavi', 'Top Up'],
  '/topup/posbot': ['Top Up PosBot', 'Top Up'],
  '/topup/runninghub': ['Top Up RunningHub', 'Top Up'],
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
  if (exact) return { label: exact[0], section: exact[1] }

  const parts = pathname.split('/').filter(Boolean)
  const first = parts[0] ?? ''
  const section = SECTIONS[first] ?? 'ARKXMotion'
  const last = prettify(parts[parts.length - 1] ?? 'Dashboard')
  return { label: last, section }
}
