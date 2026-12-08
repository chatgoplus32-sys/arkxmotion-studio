// Error API MAAM dengan status HTTP, kode error server, dan request-id.
// Dipakai supaya kegagalan Simpan Akun bisa ditampilkan menetap di form
// (bukan hanya toast 4 detik): pengguna bisa menyalin kode + request-id
// saat melapor, dan server bisa dilacak di log tanpa membocorkan secret.
export class MaamApiError extends Error {
  status: number
  code?: string
  requestId?: string
  constructor(message: string, status: number, code?: string, requestId?: string) {
    super(message)
    this.name = 'MaamApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
  }
}

function asRecord(data: unknown): Record<string, unknown> {
  return data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {}
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/** Ubah respons error HTTP (body JSON hasil fetch) menjadi MaamApiError. Murni. */
export function maamErrorFromResponse(status: number, data: unknown): MaamApiError {
  const body = asRecord(data)
  const message = asString(body.error) ?? `HTTP ${status}`
  return new MaamApiError(message, status, asString(body.code), asString(body.requestId))
}

/**
 * Teks status yang ramah untuk ditampilkan menetap di form.
 * Selalu menyertakan HTTP + kode + request-id bila ada, supaya kegagalan
 * bisa dilaporkan dan dilacak — tanpa pernah menyertakan isi secret.
 */
export function formatMaamError(e: unknown): { title: string; detail: string; code?: string; requestId?: string } {
  if (e instanceof MaamApiError) {
    const parts = [`HTTP ${e.status}`, e.code, e.requestId ? `id ${e.requestId}` : null]
      .filter(Boolean)
      .join(' · ')
    return { title: e.message, detail: parts, code: e.code, requestId: e.requestId }
  }
  const message = e instanceof Error ? e.message : 'Terjadi kesalahan'
  return { title: message, detail: '' }
}
