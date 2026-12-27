// Hasil job antrean global Nexabot untuk Hasil Saya + panel Aktivitas.
//
// Akar celah 27 Des 2026: /hasil dan panel Aktivitas hanya membaca
// localStorage (+ batch Drama Cina dari server), jadi job antrean global
// yang selesai — Admin maupun member, semua model — tidak pernah tampil
// di sana walau Riwayat Generate menampilkannya. Modul ini satu-satunya
// jalur ambil+petakan hasil antrean server supaya kedua permukaan tidak
// drift lagi.
//
// Gate watermark tidak dilonggarkan di sini: server hanya mengisi
// resultUrl sesudah finalisasi (termasuk pembersihan watermark Omni)
// berhasil dan file tersimpan. Job belum COMPLETED / tanpa resultUrl
// tidak pernah dipetakan jadi hasil yang bisa diunduh.
import { useAuthStore } from '../stores/authStore'

export interface NexabotActivityJob {
  id: number
  model: string
  queueStatus: string
  resultUrl: string
  errorMessage?: string
  createdAt: number
  completedAt: number | null
}

export interface NexabotServerResult {
  id: string
  jobId: number
  url: string
  model: string
  kind: 'video' | 'image' | 'audio'
  createdAt: string
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(?:$|[?#])/i
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)(?:$|[?#])/i
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a)(?:$|[?#])/i

function kindFromJob(job: NexabotActivityJob): NexabotServerResult['kind'] {
  if (VIDEO_EXT.test(job.resultUrl)) return 'video'
  if (AUDIO_EXT.test(job.resultUrl)) return 'audio'
  if (IMAGE_EXT.test(job.resultUrl)) return 'image'
  // Model gambar antrean global; sisanya video.
  return /^(nano_banana|gpt_image|mai_image)/i.test(job.model || '') ? 'image' : 'video'
}

/** Petakan job antrean selesai jadi hasil. Murni, gampang diuji. */
export function mapNexabotActivityResults(jobs: unknown): NexabotServerResult[] {
  if (!Array.isArray(jobs)) return []
  const hasil: NexabotServerResult[] = []
  for (const raw of jobs as NexabotActivityJob[]) {
    if (!raw || raw.queueStatus !== 'COMPLETED') continue
    const url = typeof raw.resultUrl === 'string' ? raw.resultUrl.trim() : ''
    if (!url || !/^(https?:\/\/|\/)/i.test(url)) continue
    const waktu = Number(raw.completedAt || raw.createdAt)
    hasil.push({
      id: `nexabot-job-${raw.id}`,
      jobId: raw.id,
      url,
      model: String(raw.model || 'Nexabot'),
      kind: kindFromJob(raw),
      createdAt: Number.isFinite(waktu) && waktu > 0 ? new Date(waktu).toISOString() : new Date().toISOString(),
    })
  }
  return hasil.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

/**
 * Ambil hasil antrean server milik user yang login (Admin/member jalur
 * sama). Token berotasi: segarkan bila mepet, ulangi sekali sesudah
 * refresh bila 401/403 — pola yang sama dengan fetch batch dracin.
 * Gagal ambil = array kosong, permukaan lokal tetap tampil.
 */
export async function fetchNexabotActivityResults(): Promise<NexabotServerResult[]> {
  try {
    await useAuthStore.getState().refreshIfExpiring()
    const ambil = () => {
      const token = useAuthStore.getState().token || localStorage.getItem('arkxmotion_token')
      if (!token) return null
      return fetch('/api/nexabot/activity', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      })
    }
    let res = await ambil()
    if (!res) return []
    if (res.status === 401 || res.status === 403) {
      if (await useAuthStore.getState().refresh()) res = await ambil()
      if (!res) return []
    }
    if (!res.ok) return []
    const data = await res.json().catch(() => null)
    return mapNexabotActivityResults(data?.jobs)
  } catch {
    return []
  }
}
