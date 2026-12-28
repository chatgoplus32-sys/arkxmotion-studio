// ─── Sanitasi respons upstream ARKX SV labs (Seavi) ──────────────────────────
//
// Insiden 29 Des 2026: gateway upstream membalas POST /generate dengan
// HTTP 502 berupa halaman HTML mentah (`<!DOCTYPE html>...`), dan HTML itu
// bocor apa adanya ke log member. Helper ini dipakai bersama oleh relay
// server (server/routes/publicSeavi.ts), relay legacy Vercel
// (api/public/seavi.ts), dan klien (src/lib/seavi.ts) supaya kontraknya satu:
//
//  - JSON terstruktur (objek/array) yang sah diteruskan apa adanya — error
//    JSON upstream seperti MODEL_NOT_FOUND tidak berubah bentuknya.
//  - Body non-JSON/HTML (termasuk 200 HTML dan JSON string berisi HTML)
//    TIDAK pernah diteruskan mentah; diganti JSON terstruktur bersih.
//  - Status gateway 502/503/504 dipertahankan; 200 non-JSON menjadi 502.
//
// PENTING: 502 dari gateway itu AMBIGU untuk POST generate — job bisa saja
// sudah terbentuk di upstream walau responsnya hilang, jadi respons ini
// ditandai `ambiguous: true` dan TIDAK boleh di-retry otomatis (retry =
// risiko job/biaya ganda; lihat kebijakan di server/lib/fetchTimeout.ts).
// Pesannya pun tidak menjanjikan refund seketika.

export const SEAVI_UPSTREAM_GATEWAY_CODE = 'SEAVI_UPSTREAM_GATEWAY'

const GATEWAY_STATUSES = new Set([502, 503, 504])

export function isSeaviGatewayStatus(status: number): boolean {
  return GATEWAY_STATUSES.has(status)
}

/** Pesan bersih untuk member saat gateway/origin upstream gangguan. */
export function seaviGatewayMessage(status: number): string {
  return (
    `Server ARKX SV labs sedang gangguan (HTTP ${status}) — job belum terkonfirmasi. ` +
    'Tunggu beberapa menit sebelum mencoba lagi.'
  )
}

/**
 * Body terlihat seperti halaman HTML utuh (doctype/html/head/body), bukan
 * pesan teks biasa yang kebetulan mengandung tag inline seperti `<b>`.
 */
export function looksLikeHtml(text: string): boolean {
  const t = text.trimStart().toLowerCase()
  return (
    t.startsWith('<!doctype') ||
    t.startsWith('<html') ||
    t.startsWith('<head') ||
    t.startsWith('<body') ||
    t.includes('<!doctype') ||
    t.includes('<html')
  )
}

/**
 * Bersihkan teks error dari markup HTML supaya aman ditampilkan ke member:
 * halaman HTML utuh dibuang seluruhnya (isinya bukan pesan error), tag yang
 * terselip di teks biasa dicopot, dan sisa `<`/`>` tidak pernah lolos.
 * Mengembalikan '' bila tidak ada teks bersih yang tersisa.
 */
export function sanitizeSeaviErrorText(value: unknown, maxLength = 200): string {
  if (typeof value !== 'string') return ''
  if (looksLikeHtml(value)) return ''
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

export interface SeaviUpstreamNormalized {
  /** Status HTTP yang dikirim ke klien. */
  status: number
  /** Body JSON yang dikirim ke klien. */
  body: unknown
  /** True bila body upstream diganti (non-JSON/HTML) — untuk log server. */
  sanitized: boolean
}

/**
 * Normalisasi respons upstream Seavi sebelum diteruskan relay ke klien.
 * `consuming` menandai request yang membuat job berbayar: hanya di situ
 * `ambiguous: true` bermakna (job mungkin sudah terbentuk di upstream).
 */
export function normalizeSeaviUpstreamResponse(
  status: number,
  text: string,
  opts: { consuming?: boolean } = {},
): SeaviUpstreamNormalized {
  let data: unknown
  let parsed = true
  try {
    data = JSON.parse(text)
  } catch {
    parsed = false
  }
  // JSON terstruktur yang sah (objek/array) diteruskan apa adanya.
  if (parsed && data !== null && typeof data === 'object') {
    return { status, body: data, sanitized: false }
  }

  // Selain itu: teks mentah, HTML, JSON string/angka, atau body kosong.
  const rawText = parsed && typeof data === 'string' ? data : text
  const html = looksLikeHtml(rawText)
  const gateway = html || isSeaviGatewayStatus(status) || (status >= 200 && status < 300)
  // 2xx non-JSON bukan sukses yang bisa dipakai klien → 502. Status error
  // lain dipertahankan (mis. 403 HTML dari gateway tetap 403 supaya logika
  // auth klien tidak berubah).
  const outStatus = status >= 200 && status < 300 ? 502 : status

  if (gateway) {
    return {
      status: outStatus,
      body: {
        ok: false,
        error: { code: SEAVI_UPSTREAM_GATEWAY_CODE, message: seaviGatewayMessage(outStatus) },
        ...(opts.consuming ? { ambiguous: true } : {}),
      },
      sanitized: true,
    }
  }

  // Error teks biasa non-HTML (mis. "rate limited"): pertahankan pesannya
  // dalam bentuk terstruktur yang sudah dibersihkan.
  const message = sanitizeSeaviErrorText(rawText) || `HTTP ${status}`
  return {
    status: outStatus,
    body: { ok: false, error: { code: 'SEAVI_UPSTREAM_ERROR', message } },
    sanitized: true,
  }
}

export interface SeaviClientError {
  code: string
  message: string
}

/**
 * Ekstrak kode+pesan error bersih dari respons relay/upstream di sisi klien.
 * Defensif terhadap relay lama yang masih meneruskan HTML mentah atau error
 * berbentuk string: pesan yang dikembalikan tidak pernah mengandung markup.
 */
export function extractSeaviError(data: unknown, text: string, status: number): SeaviClientError {
  const obj = data !== null && typeof data === 'object' ? (data as Record<string, any>) : null
  const errObj =
    obj?.error !== null && typeof obj?.error === 'object' ? (obj.error as Record<string, any>) : null
  const code = sanitizeSeaviErrorText(
    typeof errObj?.code === 'string' ? errObj.code : typeof obj?.code === 'string' ? obj.code : '',
    64,
  )
  const rawMessage =
    typeof errObj?.message === 'string'
      ? errObj.message
      : typeof obj?.error === 'string'
        ? obj.error
        : typeof obj?.message === 'string'
          ? obj.message
          : typeof data === 'string'
            ? data
            : text
  const message = sanitizeSeaviErrorText(rawMessage)
  if (message) return { code, message }
  // Tidak ada pesan bersih (HTML mentah/kosong): gateway bila statusnya
  // gateway atau kodenya memang kode gateway, selain itu fallback HTTP.
  if (code === SEAVI_UPSTREAM_GATEWAY_CODE || isSeaviGatewayStatus(status) || looksLikeHtml(text)) {
    // 2xx berisi HTML dari relay lama bukan sukses — laporkan sebagai 502.
    const gatewayStatus = status >= 200 && status < 300 ? 502 : status
    return { code: code || SEAVI_UPSTREAM_GATEWAY_CODE, message: seaviGatewayMessage(gatewayStatus) }
  }
  return { code, message: `HTTP ${status}` }
}
