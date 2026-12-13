/**
 * Deteksi EMAIL akun agent secara otomatis dari sumber yang sudah ada:
 * respons API provider saat cek status (Uji / refresh latar), claim JWT di
 * cookie sesi atau OAuth access token, dan nilai cookie bernama email.
 *
 * Prinsip: tidak pernah menyimpan, mencetak, atau mengembalikan secret.
 * Fungsi di sini hanya membaca payload yang sudah diterima server dan
 * mengembalikan satu alamat email (atau null). Tidak ada tebakan: kalau
 * provider tidak mengekspos email, hasilnya null dan UI menampilkan apa
 * adanya.
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function isEmailLike(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim())
}

/** Kunci objek yang biasanya berisi email (email, user_email, mail, …). */
function isEmailKey(key: string): boolean {
  return /(^|_)(email|mail|e-mail)($|_)/i.test(key) || /^(email|mail)$/i.test(key)
}

/**
 * Telusuri struktur JSON (objek/array) secara terbatas dan ambil email
 * pertama. Prioritas: nilai di bawah kunci ber-email; baru kemudian string
 * apa pun yang berbentuk email (mis. `username: "a@b.com"`).
 */
export function extractEmailFromUnknown(value: unknown, maxDepth = 6): string | null {
  const fallback: string[] = []
  const walk = (node: unknown, depth: number, keyHint: boolean): string | null => {
    if (node == null || depth > maxDepth) return null
    if (typeof node === 'string') {
      if (!isEmailLike(node)) return null
      if (keyHint) return node.trim()
      fallback.push(node.trim())
      return null
    }
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 50)) {
        const found = walk(item, depth + 1, keyHint)
        if (found) return found
      }
      return null
    }
    if (typeof node === 'object') {
      for (const [key, child] of Object.entries(node as Record<string, unknown>).slice(0, 100)) {
        const found = walk(child, depth + 1, keyHint || isEmailKey(key))
        if (found) return found
      }
    }
    return null
  }
  return walk(value, 0, false) || fallback[0] || null
}

/** Decode payload JWT (base64url) tanpa verifikasi tanda tangan. */
function jwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const parsed = JSON.parse(json)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** Email dari claim JWT (email, mail, user.email, upn, preferred_username, …). */
export function emailFromJwt(token: string): string | null {
  const payload = jwtPayload(String(token || '').trim())
  if (!payload) return null
  return extractEmailFromUnknown(payload)
}

/**
 * Email dari header cookie: coba tiap nilai sebagai JWT, lalu nilai yang
 * memang berbentuk email pada cookie bernama email/mail/user.
 */
export function emailFromCookieHeader(cookieHeader: string): string | null {
  const raw = String(cookieHeader || '')
  if (!raw.trim()) return null
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const name = part.slice(0, idx).trim()
    let value = part.slice(idx + 1).trim()
    if (!value) continue
    try { value = decodeURIComponent(value) } catch { /* biarkan mentah */ }
    const fromJwt = emailFromJwt(value)
    if (fromJwt) return fromJwt
    if (/(email|mail|user|account)/i.test(name) && isEmailLike(value)) return value.trim()
  }
  return null
}

/** Email dari kredensial akun yang tersimpan (cookie sesi / token / OAuth). */
export function emailFromCredential(creds: { cookies?: string; token?: string; oauth?: { accessToken?: string } }): string | null {
  return (
    emailFromCookieHeader(creds.cookies || '') ||
    emailFromJwt(creds.token || '') ||
    emailFromJwt(creds.oauth?.accessToken || '')
  )
}
