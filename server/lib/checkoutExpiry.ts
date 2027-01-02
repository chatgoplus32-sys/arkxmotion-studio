/**
 * Waktu kedaluwarsa checkout dari gateway (QRISGate `expires_at`, PayGateMe
 * field sejenis) → ISO UTC, atau null bila gateway tidak memberikannya.
 *
 * Jujur itu wajib: countdown di UI member hanya boleh dihitung dari waktu
 * ini. Bila gateway tidak mengirim expiry, hasilnya null dan UI TIDAK
 * mengarang hitung mundur sendiri (mis. asumsi 15 menit) — QR yang
 * sebenarnya masih berlaku tidak boleh terlihat kedaluwarsa, dan sebaliknya.
 */
export function parseCheckoutExpiry(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  // Epoch detik/milidetik (angka atau string angka murni).
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\d{10,13}$/.test(raw.trim()))) {
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return null
    const ms = n < 1e12 ? n * 1000 : n
    const d = new Date(ms)
    return Number.isFinite(d.getTime()) ? d.toISOString() : null
  }
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  // SQLite `YYYY-MM-DD HH:MM:SS` dianggap UTC (konvensi CURRENT_TIMESTAMP).
  const ms = Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

/** Ambil expiry pertama yang valid dari beberapa nama field gateway. */
export function checkoutExpiryDariPayload(d: any): string | null {
  if (!d || typeof d !== 'object') return null
  for (const key of ['expires_at', 'expired_at', 'expiry_at', 'expiresAt', 'expiry', 'valid_until']) {
    const v = parseCheckoutExpiry(d[key])
    if (v) return v
  }
  return null
}
