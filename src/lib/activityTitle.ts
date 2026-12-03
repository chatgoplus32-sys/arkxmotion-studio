import type { GenerationPage } from './backgroundTasks'

const PAGE_LABELS: Record<string, string> = {
  motion: 'Motion Control',
  'image-to-video': 'Image to Video',
  'text-to-image': 'Image Generator',
  'edit-image': 'Edit Image',
  'image-studio': 'AI Image Studio',
  upscaler: 'AI Upscaler',
  'video-upscaler': 'Video Upscaler',
  'song-cover': 'AI Song Cover',
  'voice-over': 'Voice Over',
  'clone-voice': 'Clone Voice',
  'music-generator': 'Music Generator',
  'music-studio': 'AI Music Studio',
  'suno-music': 'Suno Music',
  'auto-content': 'Auto Content',
  'bulk-fashion': 'Bulk Fashion',
  ugc: 'UGC Studio',
}

/** Judul kartu riwayat: prompt yang kosong tidak boleh tampil sebagai "(no prompt)". */
export function activityTitle(result: { prompt?: string; model?: string; page: GenerationPage }): string {
  const prompt = (result.prompt || '').trim()
  if (prompt && prompt.toLowerCase() !== '(no prompt)') return prompt
  return result.model || PAGE_LABELS[result.page] || result.page.replace(/[-_]/g, ' ')
}
