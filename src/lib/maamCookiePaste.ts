// Parser tempelan cookie untuk form Multi-Agent.
// Pengguna menempel hasil ekspor dari berbagai sumber: header Cookie
// ("nama=nilai; nama2=nilai2"), JSON array cookie ([{name, value, ...}])
// atau Netscape cookies.txt (baris tab-separated). Yang disimpan ke server
// harus selalu format header, karena itulah yang dipakai sesi provider.
// Fungsi ini murni (tanpa DOM) supaya bisa diuji unit.
export type CookiePasteFormat = 'header' | 'json' | 'netscape' | 'token'

/** Batas ukuran file cookie yang diunggah (1 MB — file ekspor ekstensi jauh di bawah ini). */
export const MAX_COOKIE_FILE_BYTES = 1_048_576

export interface ParsedCookiePaste {
  /** Selalu format header "nama=nilai; ..." — atau token mentah bila bukan cookie. */
  header: string
  /** Jumlah cookie yang dikenali (0 bila yang ditempel token polos). */
  count: number
  format: CookiePasteFormat
}

const EMPTY: ParsedCookiePaste = { header: '', count: 0, format: 'token' }

/** Nama cookie yang sah: tanpa spasi, ';', '=', atau karakter kontrol. */
function isValidCookieName(name: string): boolean {
  return /^[^\s;=]+$/.test(name)
}

function toHeader(pairs: Array<{ name: string; value: string }>): ParsedCookiePaste {
  const valid = pairs.filter((p) => isValidCookieName(p.name))
  return {
    header: valid.map((p) => `${p.name}=${p.value}`).join('; '),
    count: valid.length,
    format: valid.length > 0 ? 'header' : 'token',
  }
}

/**
 * Coba baca sebagai JSON: array [{name, value}], objek tunggal {name, value},
 * atau kamus cookie {"nama": "nilai", ...} (hasil sebagian pengekspor).
 * Entri tidak valid dilewati — satu entri rusak tidak menggagalkan semuanya.
 */
function parseJson(raw: string): ParsedCookiePaste | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  const pairs: Array<{ name: string; value: string }> = []
  if (Array.isArray(data)) {
    for (const e of data) {
      if (typeof e !== 'object' || e === null) continue
      const rec = e as Record<string, unknown>
      if (typeof rec.name !== 'string' || (typeof rec.value !== 'string' && typeof rec.value !== 'number')) continue
      pairs.push({ name: rec.name.trim(), value: String(rec.value) })
    }
  } else if (typeof data === 'object' && data !== null) {
    const rec = data as Record<string, unknown>
    if (typeof rec.name === 'string' && (typeof rec.value === 'string' || typeof rec.value === 'number')) {
      pairs.push({ name: rec.name.trim(), value: String(rec.value) })
    } else {
      const entries = Object.entries(rec)
      const looksLikeCookieDict = entries.length > 0
        && entries.every(([k, v]) => isValidCookieName(k) && (typeof v === 'string' || typeof v === 'number'))
      if (looksLikeCookieDict) {
        for (const [k, v] of entries) pairs.push({ name: k, value: String(v) })
      }
    }
  }
  if (pairs.length === 0) return null
  const out = toHeader(pairs)
  return out.count > 0 ? { ...out, format: 'json' } : null
}

/**
 * Coba baca sebagai Netscape cookies.txt:
 * domain, flag(TRUE/FALSE), path, secure(TRUE/FALSE), expiry(angka), name, value.
 *
 * Baris header Cookie ("a=1; b=2; …") dengan ≥7 token spasi PERNAH salah
 * terbaca sebagai baris Netscape spasi — token ke-6-nya bukan nama cookie
 * yang sah, hasilnya kosong, dan cookie yang valid tampak "tidak terisi".
 * Maka varian spasi wajib berpola Netscape penuh (flag TRUE/FALSE + expiry
 * angka + nama valid), dan hasil akhir tanpa satu pun pasangan valid
 * dianggap bukan Netscape supaya pemanggil jatuh ke parser header.
 */
function looksLikeNetscapeSpaced(fields: string[]): boolean {
  return fields.length >= 7
    && /^(TRUE|FALSE)$/i.test(fields[1])
    && /^\d+$/.test(fields[4])
    && isValidCookieName(fields[5])
}

function parseNetscape(raw: string): ParsedCookiePaste | null {
  const pairs: Array<{ name: string; value: string }> = []
  let sawNetscapeLine = false
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const fields = trimmed.split('\t')
    if (fields.length < 7) {
      // Beberapa pengekspor memakai spasi, bukan tab.
      const spaced = trimmed.split(/\s+/)
      if (!looksLikeNetscapeSpaced(spaced)) return null
      sawNetscapeLine = true
      pairs.push({ name: spaced[5], value: spaced.slice(6).join(' ') })
      continue
    }
    if (!isValidCookieName(fields[5].trim())) return null
    sawNetscapeLine = true
    pairs.push({ name: fields[5].trim(), value: fields.slice(6).join('\t') })
  }
  if (!sawNetscapeLine || pairs.length === 0) return null
  const out = toHeader(pairs)
  return out.count > 0 ? { ...out, format: 'netscape' } : null
}

/** Coba baca sebagai header Cookie: "nama=nilai; nama2=nilai2". */
function parseHeader(raw: string): ParsedCookiePaste {
  let text = raw.trim().replace(/^cookie\s*:\s*/i, '')
  const pairs: Array<{ name: string; value: string }> = []
  // Pisah juga di baris baru: sebagian pengekspor menulis satu cookie per baris.
  for (const part of text.split(/[;\n]/)) {
    const piece = part.trim()
    if (!piece) continue
    const eq = piece.indexOf('=')
    if (eq <= 0) continue
    pairs.push({ name: piece.slice(0, eq).trim(), value: piece.slice(eq + 1).trim() })
  }
  if (pairs.length === 0) return { header: raw.trim(), count: 0, format: 'token' }
  return toHeader(pairs)
}

/**
 * Normalisasi input cookie dari form menjadi header satu baris.
 * Bila parser tidak mengenali formatnya tetapi pengguna jelas mengisi
 * sesuatu berbentuk `nama=nilai` satu baris, pakai apa adanya — jangan
 * sampai cookie yang sudah terisi terbuang diam-diam saat disimpan.
 */
export function normalizeCookieInput(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const parsed = parseCookiePaste(trimmed)
  if (parsed.count > 0) return parsed.header
  // Token polos satu baris diterima apa adanya; teks multi-baris yang tidak
  // terurai menjadi pasangan cookie yang valid dianggap sampah.
  if (/[\r\n]/.test(trimmed)) return ''
  return trimmed
}

export function parseCookiePaste(raw: string): ParsedCookiePaste {
  const text = raw.trim()
  if (!text) return EMPTY
  if (text.startsWith('[') || text.startsWith('{')) {
    const json = parseJson(text)
    if (json?.header) return json
  }
  const netscape = parseNetscape(text)
  if (netscape?.header) return netscape
  return parseHeader(text)
}
