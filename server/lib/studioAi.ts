import db from '../db.js'
import { hasActiveUnlimited } from './nexabotMasterKey.js'
import { getLicenseState } from './license.js'

/**
 * AI ARKX AUTO Studio memakai kunci Gemini milik server.
 *
 * Kunci disimpan admin di app_settings ('studio_gemini_key'), dengan
 * GEMINI_API_KEY sebagai cadangan untuk server yang belum punya dashboard.
 * Biaya transkripsi/plan/TTS ditanggung operator, jadi akses digerbangi
 * paket Pro/Unlimited dan dibatasi per hari.
 */

export const STUDIO_KEY_SETTING = 'studio_gemini_key'
export const STUDIO_CAP_SETTING = 'studio_ai_daily_cap'
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com'

/** Batas panggilan per member per hari bila admin belum menyetel apa pun. */
export const DEFAULT_DAILY_CAP = 40

/** Hanya method Gemini yang dipakai Studio; selain ini ditolak (bukan proxy bebas). */
const ALLOWED_METHODS = new Set([
  'generateContent',
  'streamGenerateContent',
  'countTokens',
])

/**
 * Hanya model Gemini yang benar-benar dipakai produk lewat relay ini;
 * selain ini ditolak (relay bukan proxy bebas ke model mahal/asing).
 * Sumber pemakaian: Studio memaku gemini-3-flash-preview; cadangan relay
 * gemini-3.5-flash / gemini-3.1-flash-lite / gemini-3.5-flash-lite;
 * relay klien (src/lib/geminiRelay.ts) memakai gemini-flash-lite-latest /
 * gemini-flash-latest; gemini-2.5-flash-preview-tts dipakai jalur TTS lama.
 * TTS server (gemini-3.8-flash-tts) memanggil Gemini langsung, bukan relay,
 * jadi sengaja TIDAK masuk daftar ini.
 */
export const STUDIO_ALLOWED_MODELS = new Set([
  'gemini-3-flash-preview',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-2.5-flash-preview-tts',
])

export interface StudioTarget {
  model: string
  method: string
}

export function parseStudioTarget(raw: string): StudioTarget | null {
  const target = String(raw || '').trim()
  const sep = target.lastIndexOf(':')
  if (sep <= 0) return null
  const model = target.slice(0, sep)
  const method = target.slice(sep + 1)
  if (!STUDIO_ALLOWED_MODELS.has(model)) return null
  if (!ALLOWED_METHODS.has(method)) return null
  return { model, method }
}

function setting(key: string): string {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return (row?.value || '').trim()
  } catch {
    return ''
  }
}

export function studioGeminiKey(): string {
  return setting(STUDIO_KEY_SETTING) || (process.env.GEMINI_API_KEY || '').trim()
}

export function studioDailyCap(): number {
  const n = Number(setting(STUDIO_CAP_SETTING))
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_CAP
}

/**
 * Model cadangan bila model yang diminta Studio ditolak kunci server.
 *
 * Studio memaku `gemini-3-flash-preview`. Pada kunci server 2026-11-07 model itu
 * dibalas 429 (kuota), `gemini-3.5-flash` bisa teks tetapi 429 untuk audio,
 * sedangkan `gemini-3.1-flash-lite` / `gemini-3.5-flash-lite` lolos untuk teks
 * maupun audio inline. Relay mencoba urutan ini supaya kegagalan satu model
 * tidak mematikan seluruh Studio.
 */
export const STUDIO_FALLBACK_MODELS = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']

/** Model yang baru ditolak kuota/404 dilewati sementara agar tidak dua kali lambat. */
const unavailableUntil = new Map<string, number>()
const MODEL_COOLDOWN_MS = 10 * 60 * 1000

export function studioModelOrder(requested: string): string[] {
  if (!STUDIO_ALLOWED_MODELS.has(requested)) return []
  const now = Date.now()
  // Cadangan pun hanya dari whitelist — model di luar daftar tidak pernah
  // dihubungi walau somehow lolos parseStudioTarget.
  const ordered = [requested, ...STUDIO_FALLBACK_MODELS.filter((m) => m !== requested)]
    .filter((m) => STUDIO_ALLOWED_MODELS.has(m))
  const fresh = ordered.filter((m) => (unavailableUntil.get(m) || 0) <= now)
  // Semua sedang cooldown: tetap coba model yang diminta, jangan menyerah tanpa
  // satu panggilan pun (selama modelnya memang di whitelist).
  return fresh.length > 0 ? fresh : ordered.slice(0, 1)
}

export function markStudioModelUnavailable(model: string): void {
  unavailableUntil.set(model, Date.now() + MODEL_COOLDOWN_MS)
}

export function resetStudioModelCooldown(): void {
  unavailableUntil.clear()
}

export type StudioEntitlement =
  | { ok: true; reason: 'admin' | 'pro' | 'unlimited' }
  | { ok: false; reason: 'login' | 'pro' | 'license' }

export function studioEntitlement(userId: number | undefined): StudioEntitlement {
  if (!userId) return { ok: false, reason: 'login' }

  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(userId) as
    | { role?: string; plan?: string }
    | undefined
  if (!row) return { ok: false, reason: 'login' }
  if (row.role === 'admin') return { ok: true, reason: 'admin' }
  // Member baru memakai lisensi: plan tetap 'pro' setelah bayar pertama, tapi
  // akses Studio mengikuti masa aktif lisensi. Member existing fail-open.
  const lic = getLicenseState(userId)
  if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) return { ok: false, reason: 'license' }
  if (row.plan === 'pro') return { ok: true, reason: 'pro' }
  if (hasActiveUnlimited(userId)) return { ok: true, reason: 'unlimited' }
  return { ok: false, reason: 'pro' }
}

/** Jumlah panggilan AI Studio yang sudah tercatat hari ini (UTC, pola SQLite). */
export function studioUsageToday(userId: number): number {
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM studio_ai_usage WHERE user_id = ? AND created_at >= ?')
    .get(userId, dayAgo) as { n: number } | undefined
  return Number(row?.n) || 0
}

export interface StudioQuotaStatus {
  /** Panggilan AI server yang sudah tercatat untuk member ini (rolling 24 jam). */
  terpakai: number
  /** Batas harian AI Studio per member (app_settings, bukan kuota affiliate). */
  batas: number
  sisa: number
  tercapai: boolean
  /** Admin bebas batas harian (kunci server milik operator sendiri);
   *  pemakaiannya tetap tercatat untuk audit biaya. */
  bebas?: boolean
  /** Epoch ms kapan slot tertua keluar dari jendela rolling 24 jam. */
  resetAt?: number | null
}

/** Admin memakai kunci server miliknya sendiri — cap harian member tidak
 *  boleh mengunci operator (bukti live 2026-12-27: admin mentok 500/500
 *  di tengah uji Drama Cina, semua fallback ikut berhenti). */
export function studioBebasKuota(userId: number): boolean {
  try {
    const row = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      | { role?: string }
      | undefined
    return row?.role === 'admin'
  } catch {
    return false
  }
}

/** Kapan satu slot kuota bebas lagi: pemakaian tertua dalam jendela + 24 jam. */
export function studioKuotaResetAt(userId: number): number | null {
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000
  const row = db
    .prepare('SELECT MIN(created_at) AS tertua FROM studio_ai_usage WHERE user_id = ? AND created_at >= ?')
    .get(userId, dayAgo) as { tertua: number | null } | undefined
  return row?.tertua ? Number(row.tertua) + 24 * 60 * 60 * 1000 : null
}

/**
 * Status batas harian AI Studio milik member ini saja. Ini sumber kuota
 * KEDUA yang terpisah dari kuota affiliate (script/video per hari): script
 * Gemini lewat relay server dan TTS narasi sama-sama memotong batas ini,
 * jadi UI harus menampilkannya terpisah supaya tidak mengklaim sisa kuota
 * affiliate yang sebenarnya tidak bisa dipakai.
 */
export function studioQuotaStatus(userId: number): StudioQuotaStatus {
  const batas = studioDailyCap()
  const terpakai = studioUsageToday(userId)
  if (studioBebasKuota(userId)) {
    return { terpakai, batas, sisa: batas, tercapai: false, bebas: true, resetAt: null }
  }
  return {
    terpakai, batas,
    sisa: Math.max(0, batas - terpakai),
    tercapai: terpakai >= batas,
    resetAt: terpakai >= batas ? studioKuotaResetAt(userId) : null,
  }
}

/** Pesan batas tercapai yang sama di semua jalur (relay, narasi, UI).
 *  Jendela kuota rolling 24 jam, bukan reset tengah malam — sebut jam
 *  bebasnya (WIB) supaya member tidak menebak "besok". */
export function pesanBatasStudioAi(terpakai: number, batas: number, resetAt?: number | null): string {
  const dasar = `Batas AI Studio hari ini tercapai (${terpakai}/${batas}).`
  if (!resetAt) return `${dasar} Coba lagi besok.`
  const jam = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(resetAt))
  return `${dasar} Kuota bebas lagi mulai ${jam} WIB (jendela bergulir 24 jam).`
}

export type ReservasiStudio =
  | { ok: true; id: number; terpakai: number; batas: number; resetAt?: undefined }
  | { ok: false; terpakai: number; batas: number; resetAt: number | null }

/**
 * Reservasi satu slot kuota harian SEBELUM memanggil upstream, atomik:
 * hitung pemakaian rolling 24 jam + insert baris reservasi dalam satu
 * transaksi IMMEDIATE, jadi request paralel tidak bisa sama-sama lolos
 * melewati cap (dulu: cek count → upstream → catat, celah balapan).
 * Baris reservasi langsung terhitung kuota; status/ms/model final diisi
 * finalizeStudioUsage sesudah upstream menjawab. Pemanggil yang gagal
 * sebelum hasil didapat mengembalikan slot lewat refundStudioUsage;
 * tanpa refund (mis. proses mati di tengah) baris tetap memakan slot —
 * konservatif untuk kunci server operator.
 */
export function reserveStudioUsage(userId: number, model: string, method: string): ReservasiStudio {
  const batas = studioDailyCap()
  const bebas = studioBebasKuota(userId)
  const reservasi = db.transaction((): ReservasiStudio => {
    const terpakai = studioUsageToday(userId)
    if (!bebas && terpakai >= batas) {
      return { ok: false, terpakai, batas, resetAt: studioKuotaResetAt(userId) }
    }
    const info = db.prepare(
      'INSERT INTO studio_ai_usage (user_id, model, method, status, ms, created_at) VALUES (?, ?, ?, 0, 0, ?)',
    ).run(userId, model, method, Date.now())
    return { ok: true, id: Number(info.lastInsertRowid), terpakai: terpakai + 1, batas }
  })
  return reservasi.immediate()
}

/**
 * Kembalikan slot kuota reservasi yang gagal (upstream non-2xx sesudah
 * fallback habis, exception, tidak ada upstream): baris reservasi dihapus
 * supaya tidak terhitung pemakaian harian. Idempoten dan aman diulang —
 * baris yang sudah terhapus tidak terhapus lagi, dan baris yang sudah
 * terfinalisasi sukses (status 2xx) tidak pernah dihapus, jadi refund
 * yang terlambat/terduplikasi tidak bisa menghapus pemakaian yang sah.
 * Mengembalikan true hanya bila baris benar-benar terhapus kali ini.
 */
export function refundStudioUsage(id: number): boolean {
  try {
    const info = db.prepare(
      'DELETE FROM studio_ai_usage WHERE id = ? AND NOT (status BETWEEN 200 AND 299)',
    ).run(id)
    return info.changes > 0
  } catch (err) {
    console.error('[studio-ai] gagal mengembalikan reservasi pemakaian:', (err as Error)?.message)
    return false
  }
}

/** Isi hasil akhir baris reservasi (model yang benar-benar menjawab, status, durasi). */
export function finalizeStudioUsage(id: number, model: string, status: number, ms: number): void {
  try {
    db.prepare('UPDATE studio_ai_usage SET model = ?, status = ?, ms = ? WHERE id = ?')
      .run(model, status, ms, id)
  } catch (err) {
    console.error('[studio-ai] gagal memfinalkan reservasi pemakaian:', (err as Error)?.message)
  }
}

export function recordStudioUsage(
  userId: number,
  model: string,
  method: string,
  status: number,
  ms: number,
): void {
  try {
    db.prepare(
      'INSERT INTO studio_ai_usage (user_id, model, method, status, ms, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(userId, model, method, status, ms, Date.now())
  } catch (err) {
    console.error('[studio-ai] gagal mencatat pemakaian:', (err as Error)?.message)
  }
}
