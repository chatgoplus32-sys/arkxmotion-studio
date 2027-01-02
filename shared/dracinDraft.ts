// ─── Draft Drama Cina lintas perangkat ─────────────────────────────────────
// Draft (judul/konsep/tokoh/rencana/scene + character sheet berbayar)
// dulu hanya hidup di localStorage satu browser: pindah HP = mulai dari
// nol dan sheet yang sudah dibayar hilang dari form. Modul murni ini
// adalah kontrak draft yang disimpan server per user (endpoint
// /api/dracin/draft) dan dipakai UI untuk memutuskan draft mana yang
// menang (server vs lokal). localStorage tetap fallback offline.

export interface DraftDracin {
  versi: 1
  /** Epoch ms kapan draft ini terakhir diubah di perangkat asal. */
  tersimpanPada: number
  kataKunci: string
  judul: string
  konsep: string
  latar: string
  cerita: unknown
  tokoh: unknown[]
  lokasi: unknown[]
  episode: number
  rencana: unknown
  scenes: unknown[]
  /** Character sheet berbayar: URL https per tokoh + sidik identitasnya. */
  sheets: { images: Record<string, string>; nonaktif: string[]; sidik: Record<string, string> }
  referensiWajah: { images: Record<string, string>; sidik: Record<string, string> }
  rasio: '9:16' | '16:9'
  subtitle: boolean
}

/** Plafon ukuran draft tersimpan (karakter JSON). Snapshot episode
 *  server dibatasi 300 ribu; draft memberi ruang sheet/sidik di atasnya,
 *  tetapi tetap menolak payload raksasa yang bukan draft manusia. */
export const MAKS_KARAKTER_DRAFT_DRACIN = 600_000

const teks = (v: unknown, maks: number): string =>
  typeof v === 'string' ? v.slice(0, maks) : ''

const KUNCI_BERBAHAYA = new Set(['__proto__', 'constructor', 'prototype'])

/** Salin JSON dalam-dalam dengan plafon kedalaman/panjang string dan
 *  tanpa kunci prototipe. Nilai bukan-JSON (fungsi/undefined) dibuang. */
function salinJson(v: unknown, kedalaman: number): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return v
  if (typeof v === 'string') return v.slice(0, 30_000)
  if (kedalaman <= 0) return null
  if (Array.isArray(v)) return v.slice(0, 100).map((x) => salinJson(x, kedalaman - 1))
  if (typeof v === 'object') {
    const hasil: Record<string, unknown> = {}
    for (const [k, isi] of Object.entries(v as Record<string, unknown>)) {
      if (KUNCI_BERBAHAYA.has(k)) continue
      const bersih = salinJson(isi, kedalaman - 1)
      if (bersih !== undefined) hasil[k.slice(0, 80)] = bersih
    }
    return hasil
  }
  return undefined
}

function petaUrlHttps(v: unknown): Record<string, string> {
  const hasil: Record<string, string> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return hasil
  for (const [k, url] of Object.entries(v as Record<string, unknown>)) {
    // Hanya https yang persisten lintas perangkat. blob:/data:/http
    // adalah pratinjau lokal yang mati di perangkat lain — dibuang,
    // bukan disimpan seolah sheet berbayar masih ada.
    if (/^[A-Za-z0-9_-]{1,40}$/.test(k) && typeof url === 'string' && /^https:\/\//i.test(url)) {
      hasil[k] = url.slice(0, 2000)
    }
  }
  return hasil
}

function petaTeks(v: unknown, kunciSah: Record<string, string>): Record<string, string> {
  const hasil: Record<string, string> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return hasil
  for (const k of Object.keys(kunciSah)) {
    const isi = (v as Record<string, unknown>)[k]
    if (typeof isi === 'string' && isi) hasil[k] = isi.slice(0, 4000)
  }
  return hasil
}

export type HasilNormalisasiDraft =
  | { ok: true; draft: DraftDracin }
  | { ok: false; error: string }

/** Validasi + sanitasi draft dari klien. Field asing dibuang (allowlist),
 *  bukan disimpan apa adanya ke DB. */
export function normalisasiDraftDracin(mentah: unknown): HasilNormalisasiDraft {
  if (!mentah || typeof mentah !== 'object' || Array.isArray(mentah)) {
    return { ok: false, error: 'Draft tidak valid.' }
  }
  const d = mentah as Record<string, any>
  const tokoh = Array.isArray(d.tokoh) ? d.tokoh : []
  const scenes = Array.isArray(d.scenes) ? d.scenes : []
  const lokasi = Array.isArray(d.lokasi) ? d.lokasi : []
  if (tokoh.length > 20 || scenes.length > 12 || lokasi.length > 20) {
    return { ok: false, error: 'Draft terlalu besar (tokoh/scene/lokasi melebihi batas).' }
  }
  const sheetImages = petaUrlHttps(d.sheets?.images)
  const refImages = petaUrlHttps(d.referensiWajah?.images)
  const sekarang = Date.now()
  const padaMentah = Number(d.tersimpanPada)
  const draft: DraftDracin = {
    versi: 1,
    // Timestamp masa depan jauh (jam perangkat kacau) tidak boleh
    // mengunci draft selamanya mengalahkan semua perangkat lain.
    tersimpanPada: Number.isFinite(padaMentah) && padaMentah > 0 && padaMentah <= sekarang + 5 * 60_000
      ? Math.floor(padaMentah)
      : sekarang,
    kataKunci: teks(d.kataKunci, 200),
    judul: teks(d.judul, 200),
    konsep: teks(d.konsep, 4000),
    latar: teks(d.latar, 300),
    cerita: d.cerita && typeof d.cerita === 'object' && !Array.isArray(d.cerita)
      ? salinJson(d.cerita, 6)
      : null,
    tokoh: tokoh.map((t) => salinJson(t, 6)),
    lokasi: lokasi.map((l) => salinJson(l, 6)),
    episode: Math.min(999, Math.max(1, Math.floor(Number(d.episode)) || 1)),
    rencana: d.rencana && typeof d.rencana === 'object' && !Array.isArray(d.rencana)
      ? salinJson(d.rencana, 8)
      : null,
    scenes: scenes.map((s) => salinJson(s, 8)),
    sheets: {
      images: sheetImages,
      nonaktif: (Array.isArray(d.sheets?.nonaktif) ? d.sheets.nonaktif : [])
        .filter((id: unknown): id is string => typeof id === 'string' && Boolean(sheetImages[id])),
      sidik: petaTeks(d.sheets?.sidik, sheetImages),
    },
    referensiWajah: {
      images: refImages,
      sidik: petaTeks(d.referensiWajah?.sidik, refImages),
    },
    rasio: d.rasio === '16:9' ? '16:9' : '9:16',
    subtitle: d.subtitle !== false,
  }
  if (JSON.stringify(draft).length > MAKS_KARAKTER_DRAFT_DRACIN) {
    return { ok: false, error: 'Draft terlalu besar untuk disimpan di server.' }
  }
  return { ok: true, draft }
}

/** Draft kosong = belum ada apa pun yang layak dilanjutkan. */
export function draftDracinKosong(draft: DraftDracin): boolean {
  return !draft.judul.trim()
    && !draft.konsep.trim()
    && !draft.kataKunci.trim()
    && !draft.cerita
    && draft.tokoh.length === 0
    && Object.keys(draft.sheets.images).length === 0
}

/** Draft mana yang dipakai saat halaman dibuka. Server hanya menang
 *  bila benar-benar lebih baru dari draft lokal perangkat ini; seri /
 *  lokal lebih baru = lokal dipertahankan (lalu didorong ke server). */
export function pilihDraftDracin(
  lokalTersimpanPada: number,
  server: DraftDracin | null,
): 'server' | 'lokal' | 'tidak-ada' {
  if (server && server.tersimpanPada > lokalTersimpanPada) return 'server'
  if (lokalTersimpanPada > 0) return 'lokal'
  if (server) return 'server'
  return 'tidak-ada'
}
