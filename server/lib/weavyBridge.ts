/**
 * Antrean jembatan Weavy — callback lewat browser member di app.weavy.ai.
 *
 * Kenapa: semua egress server (VPS, proxy residential, Cloudflare Worker)
 * diblok WAF api.weavy.ai (403 HTML). Browser member yang sudah login
 * app.weavy.ai bisa fetch same-origin dan lolos, jadi ARKX mengantre request
 * di sini, bookmarklet di tab Weavy mengambilnya, menjalankan fetch, lalu
 * mengirim hasilnya kembali.
 *
 * Request disimpan di memori proses (bukan DB): umur pendek, tidak perlu
 * bertahan restart. Tiap request terikat user ARKX (X-App-Token), jadi user
 * lain tidak bisa mengambil/menjawab antrean orang lain.
 */
export interface WeavyBridgeRequest {
  id: string
  path: string
  method: string
  body: Record<string, unknown> | null
  /** Access token Weavy (sudah berupa JWT, refresh AMf- dilakukan server). */
  token: string
}

interface Pending extends WeavyBridgeRequest {
  userId: number | null
  resolve: (value: { ok: boolean; status: number; data: unknown; error?: string }) => void
  timer: NodeJS.Timeout
}

const antrean = new Map<string, Pending>()

let counter = 0
function nextId(): string {
  counter += 1
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function enqueueBridge(opts: {
  userId: number | null
  path: string
  method: string
  body: Record<string, unknown> | null
  token: string
  timeoutMs?: number
}): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const id = nextId()
  const timeoutMs = opts.timeoutMs ?? 120_000
  return new Promise((resolve) => {
    const selesai = (nilai: { ok: boolean; status: number; data: unknown; error?: string }) => {
      clearTimeout(pending.timer)
      antrean.delete(id)
      resolve(nilai)
    }
    const timer = setTimeout(() => {
      selesai({
        ok: false,
        status: 504,
        data: null,
        error: 'Jembatan Weavy tidak merespons — pastikan tab app.weavy.ai terbuka dan bookmarklet ARKX aktif.',
      })
    }, timeoutMs)
    const pending: Pending = {
      id,
      userId: opts.userId,
      path: opts.path,
      method: opts.method,
      body: opts.body,
      token: opts.token,
      resolve: selesai,
      timer,
    }
    antrean.set(id, pending)
  })
}

/** Ambil satu antrean milik user (FIFO). */
export function pendingFor(userId: number | null): WeavyBridgeRequest | null {
  for (const p of antrean.values()) {
    if (p.userId === userId) {
      return { id: p.id, path: p.path, method: p.method, body: p.body, token: p.token }
    }
  }
  return null
}

/** Jawaban dari bookmarklet → selesaikan promise yang menunggu. */
export function submitBridgeResult(
  id: string,
  userId: number | null,
  hasil: { status: number; data: unknown; error?: string },
): boolean {
  const p = antrean.get(id)
  if (!p || p.userId !== userId) return false
  const status = Number(hasil.status) || 0
  if (!status) {
    p.resolve({ ok: false, status: 502, data: hasil.data ?? null, error: String(hasil.error || 'Browser gagal menghubungi Weavy') })
    return true
  }
  const data = hasil.data
  const pesan = data && typeof data === 'object'
    ? String((data as any).error || (data as any).message || '')
    : ''
  p.resolve({
    ok: status >= 200 && status < 300,
    status,
    data,
    ...(status >= 300 && status < 600 ? { error: pesan || `Weavy membalas HTTP ${status}` } : {}),
  })
  return true
}

/** Dipakai test: kosongkan antrean. */
export function clearBridgeQueue(): void {
  for (const p of antrean.values()) clearTimeout(p.timer)
  antrean.clear()
}
