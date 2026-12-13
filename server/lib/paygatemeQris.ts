/**
 * Port TypeScript dari paket `qris` + `utils.CRC16CCITT` milik
 * github.com/hirotomasato/paygateme (MIT) — QRIS dinamis ala PayGateMe:
 * payload statis EMVCo diterjemahkan menjadi dinamis dengan menyuntikkan
 * tag 54 (nominal unik) dan membalik tag 01 (11 static → 12 dynamic),
 * lalu CRC16/CCITT-FALSE dihitung ulang.
 *
 * Semantik dipertahankan persis dari sumber referensi:
 *  - checksum payload asal DIVERIFIKASI dulu; payload rusak/diedit manual
 *    ditolak (tidak pernah diterbitkan ulang sebagai QR yang bisa dibayar).
 *  - panjang TLV adalah panjang BYTE UTF-8, nilai >99 byte ditolak.
 *  - tag diterbitkan urut numerik menaik, CRC (63) selalu terakhir.
 *  - nominal harus bilangan bulat positif.
 */
const TAG_PAYLOAD_FORMAT = '00'
const TAG_POINT_OF_INITIATION = '01'
const TAG_TRANSACTION_AMOUNT = '54'
const TAG_CRC = '63'
const POI_DYNAMIC = '12'

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) — vektor standar "123456789" → "29B1". */
export function crc16Ccitt(input: string | Buffer): string {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input
  let crc = 0xffff
  for (const b of bytes) {
    crc ^= b << 8
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) : crc << 1
      crc &= 0xffff
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

function isTwoDigits(s: string): boolean {
  return s.length === 2 && s[0] >= '0' && s[0] <= '9' && s[1] >= '0' && s[1] <= '9'
}

/** Parse payload EMVCo menjadi map tag → nilai. Throw bila malformed/truncated. */
export function parseEmv(payload: string): Record<string, string> {
  const bytes = Buffer.from(payload, 'utf8')
  const m: Record<string, string> = {}
  let cursor = 0
  while (cursor < bytes.length) {
    if (cursor + 4 > bytes.length) throw new Error(`Malformed QRIS payload near byte ${cursor}`)
    const tag = bytes.subarray(cursor, cursor + 2).toString('ascii')
    cursor += 2
    const lengthText = bytes.subarray(cursor, cursor + 2).toString('ascii')
    cursor += 2
    if (!isTwoDigits(lengthText)) throw new Error(`Malformed QRIS payload near byte ${cursor}`)
    const length = Number(lengthText)
    if (cursor + length > bytes.length) throw new Error(`Malformed QRIS payload near byte ${cursor}`)
    m[tag] = bytes.subarray(cursor, cursor + length).toString('utf8')
    cursor += length
  }
  return m
}

/** Serialisasi satu TLV: `<tag><len 2 digit><value>`; panjang diukur dalam byte UTF-8. */
export function encodeTlv(tag: string, value: string): string {
  const byteLength = Buffer.byteLength(value, 'utf8')
  if (byteLength > 99) throw new Error(`QRIS tag ${tag} value is ${byteLength} bytes, exceeding the 99-byte limit`)
  return `${tag}${String(byteLength).padStart(2, '0')}${value}`
}

/** Bangun payload EMVCo dari map tag (CRC dihitung ulang & selalu terakhir). */
export function buildEmv(m: Record<string, string>): string {
  const tags = Object.keys(m)
    .filter((t) => t !== TAG_CRC)
    .sort((a, b) => Number(a) - Number(b))
  const body = tags.map((t) => encodeTlv(t, m[t])).join('')
  const withCrcHeader = body + TAG_CRC + '04'
  return withCrcHeader + crc16Ccitt(withCrcHeader)
}

/** Validasi CRC16 pada 4 karakter terakhir payload (case-insensitive). */
export function isValidQrisChecksum(payload: string): boolean {
  const bytes = Buffer.from(payload, 'utf8')
  if (bytes.length < 8) return false
  const withoutCrc = bytes.subarray(0, bytes.length - 4)
  const provided = bytes.subarray(bytes.length - 4).toString('ascii').toUpperCase()
  return crc16Ccitt(withoutCrc) === provided
}

/**
 * Validasi QRIS statis milik merchant sebelum disimpan/dipakai.
 * Mengembalikan pesan error manusiawi, atau null bila sah.
 */
export function validateStaticQris(payloadRaw: string): string | null {
  const payload = String(payloadRaw || '').trim()
  if (!payload) return 'QRIS statis kosong'
  if (!isValidQrisChecksum(payload)) return 'Checksum QRIS tidak valid — payload rusak atau bukan QRIS merchant'
  try {
    const m = parseEmv(payload)
    if (!(TAG_PAYLOAD_FORMAT in m)) return 'Payload tidak terlihat seperti QRIS (tag 00 tidak ada)'
  } catch (e: any) {
    return e?.message || 'Payload QRIS malformed'
  }
  return null
}

/**
 * Konversi QRIS statis → dinamis dengan nominal tetap (unique amount).
 * Throw pada nominal non-positif, checksum asal tidak valid, atau payload
 * bukan QRIS — sama persis dengan StaticToDynamicQris referensi.
 */
export function staticToDynamicQris(staticPayloadRaw: string, amount: number): string {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('QRIS amount must be a positive integer')
  const staticPayload = String(staticPayloadRaw || '').trim()
  if (!isValidQrisChecksum(staticPayload)) {
    throw new Error('QRIS checksum is invalid; refusing to build a payable QR from it')
  }
  const m = parseEmv(staticPayload)
  if (!(TAG_PAYLOAD_FORMAT in m)) throw new Error('Input does not look like a QRIS payload (missing tag 00)')
  m[TAG_POINT_OF_INITIATION] = POI_DYNAMIC
  m[TAG_TRANSACTION_AMOUNT] = String(amount)
  return buildEmv(m)
}
