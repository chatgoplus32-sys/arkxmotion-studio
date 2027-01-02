// Penanda hapus Hasil Saya untuk hasil server (Drama Cina + Animasi/
// Showcase + antrean/Premium Beta). Tanpa ini hapus hanya menyentuh
// localStorage dan item server tampil lagi sesudah refresh.
import { useAuthStore } from '../stores/authStore'

export interface RefHasilServer {
  sumber: 'nexabot-server' | 'dracin-server' | 'animasi-server'
  refId: string
}

async function panggil(path: string, init?: RequestInit): Promise<Response | null> {
  await useAuthStore.getState().refreshIfExpiring()
  const ambil = () => {
    const token = useAuthStore.getState().token || localStorage.getItem('arkxmotion_token')
    if (!token) return null
    return fetch(path, {
      ...init,
      headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    })
  }
  let res = await ambil()
  if (res && (res.status === 401 || res.status === 403)) {
    if (await useAuthStore.getState().refresh()) res = await ambil()
  }
  return res
}

/** Kunci "sumber:refId" yang sudah dihapus user dari Hasil Saya. */
export async function fetchHasilDihapus(): Promise<Set<string>> {
  try {
    const res = await panggil('/api/hasil/dihapus')
    if (!res?.ok) return new Set()
    const data = await res.json().catch(() => null)
    return new Set(Array.isArray(data?.dihapus) ? data.dihapus.filter((x: unknown) => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/**
 * Tandai ref server terhapus di server. Melempar bila server tidak
 * mengonfirmasi, supaya UI tidak pura-pura berhasil.
 */
export async function hapusHasilServer(refs: RefHasilServer[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set()
  const res = await panggil('/api/hasil/hapus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refs }),
  })
  if (!res?.ok) throw new Error(`Server menolak penghapusan (HTTP ${res?.status || '?'})`)
  const data = await res.json().catch(() => null)
  const diterima = Array.isArray(data?.diterima) ? data.diterima : []
  return new Set(diterima.map((r: RefHasilServer) => `${r.sumber}:${r.refId}`))
}
