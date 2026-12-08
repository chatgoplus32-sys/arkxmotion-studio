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

/** Coba baca sebagai JSON: array [{name, value}] atau objek tunggal {name, value}. */
function parseJson(raw: string): ParsedCookiePaste | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  const entries = Array.isArray(data) ? data : [data]
  const pairs: Array<{ name: string; value: string }> = []
  for (const e of entries) {
    if (typeof e !== 'object' || e === null) return null
    const rec = e as Record<string, unknown>
    if (typeof rec.name !== 'string' || (typeof rec.value !== 'string' && typeof rec.value !== 'number')) return null
    pairs.push({ name: rec.name.trim(), value: String(rec.value) })
  }
  if (pairs.length === 0) return null
  const out = toHeader(pairs)
  return { ...out, format: 'json' }
}

/** Coba baca sebagai Netscape cookies.txt: domain, flag, path, secure, expiry, name, value. */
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
      if (spaced.length < 7) return null
      sawNetscapeLine = true
      pairs.push({ name: spaced[5], value: spaced.slice(6).join(' ') })
      continue
    }
    sawNetscapeLine = true
    pairs.push({ name: fields[5], value: fields.slice(6).join('\t') })
  }
  if (!sawNetscapeLine || pairs.length === 0) return null
  const out = toHeader(pairs)
  return { ...out, format: 'netscape' }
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

export function parseCookiePaste(raw: string): ParsedCookiePaste {
  const text = raw.trim()
  if (!text) return EMPTY
  if (text.startsWith('[') || text.startsWith('{')) {
    const json = parseJson(text)
    if (json) return json
  }
  const netscape = parseNetscape(text)
  if (netscape) return netscape
  return parseHeader(text)
}
