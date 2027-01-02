// Draft Drama Cina di server (lintas perangkat): baca/tulis/hapus
// draft milik sendiri lewat /api/dracin/draft. localStorage tetap
// fallback di halaman; modul ini hanya jalur servernya.
import { useAuthStore } from '../stores/authStore'
import { normalisasiDraftDracin, type DraftDracin } from '../../shared/dracinDraft'

export type { DraftDracin }
export { pilihDraftDracin, draftDracinKosong } from '../../shared/dracinDraft'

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

/**
 * Draft server milik user. `gagal: true` membedakan "server tidak
 * menjawab" dari "memang belum ada draft": saat gagal, halaman tidak
 * boleh menimpa draft server dengan keadaan lokal yang lebih lama.
 */
export async function ambilDraftDracinServer(): Promise<{ draft: DraftDracin | null; gagal: boolean }> {
  try {
    const res = await panggil('/api/dracin/draft')
    if (!res?.ok) return { draft: null, gagal: true }
    const data = await res.json().catch(() => null)
    if (!data?.draft) return { draft: null, gagal: false }
    const hasil = normalisasiDraftDracin(data.draft)
    return { draft: hasil.ok ? hasil.draft : null, gagal: !hasil.ok }
  } catch {
    return { draft: null, gagal: true }
  }
}

export type HasilSimpanDraftKlien =
  | { ok: true; draft: DraftDracin }
  | { ok: false; konflik: boolean; draftServer: DraftDracin | null }

export async function simpanDraftDracinServer(draft: DraftDracin): Promise<HasilSimpanDraftKlien> {
  try {
    const res = await panggil('/api/dracin/draft', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft }),
    })
    const data = await res?.json().catch(() => null)
    if (res?.ok && data?.draft) {
      const hasil = normalisasiDraftDracin(data.draft)
      if (hasil.ok) return { ok: true, draft: hasil.draft }
    }
    const server = data?.draft ? normalisasiDraftDracin(data.draft) : null
    return {
      ok: false,
      konflik: res?.status === 409,
      draftServer: server?.ok ? server.draft : null,
    }
  } catch {
    return { ok: false, konflik: false, draftServer: null }
  }
}

export async function hapusDraftDracinServer(): Promise<boolean> {
  try {
    const res = await panggil('/api/dracin/draft', { method: 'DELETE' })
    return Boolean(res?.ok)
  } catch {
    return false
  }
}
