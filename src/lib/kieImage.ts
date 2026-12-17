/**
 * Kie AI — Edit Gambar (Seedream 5.0 image-to-image).
 *
 * Kontrak terverifikasi dari dokumentasi resmi Kie AI (Des 2026) dan
 * implementasi rujukan (situs alat-ajaib):
 *   POST https://api.kie.ai/api/v1/jobs/createTask
 *     body { model, input: { prompt, image_urls, aspect_ratio, quality,
 *       output_format, nsfw_checker: true } }
 *     → { code: 200, data: { taskId } }; error { code, msg }
 *   GET https://api.kie.ai/api/v1/jobs/recordInfo?taskId=<id>
 *     → data.state: waiting | queuing | generating | success | fail
 *     → sukses: data.resultJson (string JSON) {"resultUrls":[...]}
 *     → gagal: data.failCode / data.failMsg
 *   GET https://api.kie.ai/api/v1/chat/credit
 *
 * Model (slug persis dari docs.kie.ai):
 *   seedream/5-pro-image-to-image   — Pro, presisi tertinggi
 *   seedream/5-flash-image-to-image — Flash, cepat/hemat (contoh dokumen
 *     memakai `size: "1K"` bukan `quality`; implementasi ini mengirim
 *     `quality` untuk ketiganya mengikuti situs rujukan — tes live yang
 *     membuktikan apakah Flash menerimanya)
 *   seedream/5-lite-image-to-image  — Lite, ringan; quality basic = 2K,
 *     high = 3K; multi-image fusion sampai 14 referensi
 *
 * Harga upstream: Pro 7 kredit/gambar (Isabella, live 2026-12-08),
 * Flash mulai 3,24 (kie.ai), Lite mulai 5,5. Gambar input pertama gratis;
 * tiap gambar tambahan menambah biaya. Harga Rupiah yang dipotong di ARKX
 * mengikuti wallet Kie yang sudah ada (default Rp 1.500/generate, bisa
 * diubah admin di Harga Token & Wallet) — bukan angka di sini.
 *
 * Semua panggilan lewat proxy server yang sudah ada
 * (`/api/public/emixkie`, action submit/status/upload) supaya kunci API
 * tidak pernah keluar dari server dan tiket pembayaran /deduct dipakai
 * ulang seperti Motion Control. Referensi diunggah dulu ke R2 ARKX
 * (URL publik) — cadangan: host upload Kie bila R2 gagal (mis. tamu
 * tanpa login, karena upload R2 butuh token app).
 */
import { proxyEmixKie, uploadFileToKie, getEmixKieKey } from './emixKie.js'
import { SERVER_KEY, isServerKey } from './providerServerKey.js'
import { isKieCreditError, isKieRecordNotFoundError } from './providerErrorPatterns.js'
import { uploadBlobToCdn } from './cdn.js'

// Re-export supaya import lama (`from '@/lib/kieImage'`) tetap jalan.
export { isKieCreditError }

export type KieImageModelId =
  | 'seedream/5-pro-image-to-image'
  | 'seedream/5-flash-image-to-image'
  | 'seedream/5-lite-image-to-image'

export interface KieImageModel {
  key: string
  label: string
  model: KieImageModelId
  blurb: string
}

export const KIE_IMAGE_MODELS: KieImageModel[] = [
  { key: 'kie:seedream-5-pro', label: 'Seedream 5.0 Pro (Kie AI)', model: 'seedream/5-pro-image-to-image', blurb: 'Presisi tertinggi' },
  { key: 'kie:seedream-5-flash', label: 'Seedream 5.0 Flash (Kie AI)', model: 'seedream/5-flash-image-to-image', blurb: 'Cepat & hemat' },
  { key: 'kie:seedream-5-lite', label: 'Seedream 5.0 Lite (Kie AI)', model: 'seedream/5-lite-image-to-image', blurb: 'Ringan' },
]

export const KIE_IMAGE_MODEL_IDS: readonly string[] = KIE_IMAGE_MODELS.map((m) => m.model)

/** Tarif fallback (Rp/gambar) bila wallet belum dimuat / tidak membawa harga model. */
export const KIE_IMAGE_CHARGE_FALLBACK = 1500

/**
 * Harga (Rp) Edit Image Kie untuk satu model — urutan: harga per model dari
 * wallet (sudah menerapkan override admin di System Settings) → tarif
 * default wallet → fallback Rp 1.500. Nilai tidak valid (0/negatif/bukan
 * angka) dilewati, tidak pernah membuat harga 0 atau crash.
 */
export function kieImageModelCharge(
  wallet: { models?: Record<string, number>; charge?: number } | null | undefined,
  apiModel: string,
): number {
  const perModel = wallet?.models?.[apiModel]
  if (typeof perModel === 'number' && Number.isFinite(perModel) && perModel > 0) {
    return Math.round(perModel)
  }
  const fallback = wallet?.charge
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return Math.round(fallback)
  }
  return KIE_IMAGE_CHARGE_FALLBACK
}

/** Enum aspect_ratio resmi Seedream image-to-image (docs.kie.ai). */
export const KIE_IMAGE_ASPECTS = ['1:1', '9:16', '16:9', '3:4', '4:3', '2:3', '3:2'] as const
export type KieImageAspect = (typeof KIE_IMAGE_ASPECTS)[number]

/** quality resmi: basic (2K) / high (Ultra; 3K untuk Lite). */
export const KIE_IMAGE_QUALITIES = ['basic', 'high'] as const
export type KieImageQuality = (typeof KIE_IMAGE_QUALITIES)[number]

/**
 * Format output resmi Seedream (docs.kie.ai contoh Pro memakai "png";
 * situs referensi memakai png/jpeg). Kie TIDAK menerima "jpg" — live
 * 2026-12-08 menolak output_format di luar opsi yang diizinkan.
 */
export const KIE_IMAGE_FORMATS = ['png', 'jpeg'] as const
export type KieImageFormat = (typeof KIE_IMAGE_FORMATS)[number]

export const KIE_IMAGE_MAX_PROMPT = 4000
export const KIE_IMAGE_MAX_REFS = 10

/**
 * Penjaga identitas seperti augmentNexabotImageEditPrompt (logika yang sama,
 * ditulis ulang di sini supaya modul Kie tidak menarik seluruh lib ARKX Nxbot):
 * prompt pengguna dipertahankan apa adanya, didahului instruksi agar orang
 * di foto referensi tidak berubah menjadi orang lain. Bahasa mengikuti
 * prompt pengguna (Indonesia bila ada kata Indonesia).
 */
export function augmentKieImageEditPrompt(prompt: string, refCount = 1): string {
  const teks = prompt.trim()
  if (refCount <= 0 || !teks) return prompt
  const jamakId = refCount > 1 ? 'foto-foto referensi' : 'foto referensi'
  const jamakEn = refCount > 1 ? 'reference photos' : 'reference photo'
  const indonesia =
    /\b(pakai|tambahkan|tambah|ubah|ganti|jadikan|buatkan|bikin|dengan|seorang|pria|wanita|laki-laki|perempuan|foto|wajah|rambut|kacamata|baju|topi|senyum|berdiri|duduk|tolong|jangan|tetap|persis|aslinya|orang|anak|bayi|kakek|nenek)\b/i.test(teks)
  if (indonesia) {
    return `Pertahankan wajah, identitas, dan penampilan orang pada ${jamakId} persis seperti aslinya. Hanya ubah sesuai perintah berikut dan jangan mengubah orangnya menjadi orang lain: ${teks}`
  }
  return `Keep the face, identity, and appearance of the person in the ${jamakEn} exactly as they are. Only change what the following instruction asks for, and do not turn them into a different person: ${teks}`
}

export interface KieImageEditInput {
  model: string
  prompt: string
  imageUrls: string[]
  aspectRatio?: string
  quality?: string
  outputFormat?: string
}

export interface KieImagePayload {
  model: KieImageModelId
  input: {
    prompt: string
    image_urls: string[]
    aspect_ratio: KieImageAspect
    quality: KieImageQuality
    output_format: KieImageFormat
    nsfw_checker: true
  }
}

/**
 * Bangun payload createTask yang tervalidasi. Melempar Error berbahasa
 * Indonesia bila ada field yang tidak sah — supaya kesalahan ketahuan
 * sebelum kredit/tiket terpakai. Validasi yang sama ditegakkan lagi di
 * relay server (`server/routes/publicEmixKie.ts`).
 */
export function buildKieImagePayload(input: KieImageEditInput): KieImagePayload {
  const model = String(input?.model || '').trim()
  if (!(KIE_IMAGE_MODEL_IDS as readonly string[]).includes(model)) {
    throw new Error(`Model edit gambar Kie AI tidak dikenal: ${model || '(kosong)'}`)
  }
  const prompt = String(input?.prompt || '').trim()
  if (!prompt) throw new Error('Prompt edit gambar wajib diisi')
  if (prompt.length > KIE_IMAGE_MAX_PROMPT) {
    throw new Error(`Prompt terlalu panjang (maks ${KIE_IMAGE_MAX_PROMPT} karakter)`)
  }
  const urls = input?.imageUrls
  if (!Array.isArray(urls) || urls.length < 1) {
    throw new Error('Edit gambar Kie AI butuh minimal 1 URL referensi')
  }
  if (urls.length > KIE_IMAGE_MAX_REFS) {
    throw new Error(`Edit gambar Kie AI maksimal ${KIE_IMAGE_MAX_REFS} URL referensi`)
  }
  for (const u of urls) {
    if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) {
      throw new Error('URL referensi Kie AI harus URL publik http(s)')
    }
  }
  const aspectRatio = String(input?.aspectRatio || '1:1')
  if (!(KIE_IMAGE_ASPECTS as readonly string[]).includes(aspectRatio)) {
    throw new Error(`aspect_ratio tidak dikenal: ${aspectRatio}`)
  }
  const quality = String(input?.quality || 'basic')
  if (!(KIE_IMAGE_QUALITIES as readonly string[]).includes(quality)) {
    throw new Error(`quality tidak dikenal: ${quality}`)
  }
  // "jpg" bukan nilai resmi Kie (hanya png/jpeg) — tolak dengan pesan jelas
  // supaya tidak pernah terkirim mentah ke upstream (live 2026-12-08: Kie
  // menolak "output_format is not within the range of allowed options").
  const rawFormat = String(input?.outputFormat || 'png')
  if (rawFormat.toLowerCase() === 'jpg') {
    throw new Error('output_format "jpg" tidak diterima Kie AI — pakai "jpeg"')
  }
  const outputFormat = rawFormat
  if (!(KIE_IMAGE_FORMATS as readonly string[]).includes(outputFormat)) {
    throw new Error(`output_format tidak dikenal: ${outputFormat}`)
  }
  return {
    model: model as KieImageModelId,
    input: {
      prompt,
      image_urls: [...urls],
      aspect_ratio: aspectRatio as KieImageAspect,
      quality: quality as KieImageQuality,
      output_format: outputFormat as KieImageFormat,
      nsfw_checker: true,
    },
  }
}

/**
 * Referensi HARUS URL publik (Kie tidak terima data URI). Jalur utama: R2
 * ARKX (tersimpan di penyimpanan sendiri, URL publik). Cadangan: host
 * upload Kie lewat proxy server — ini juga yang dipakai tamu tanpa login,
 * karena upload R2 butuh token app.
 */
export async function uploadKieImageReference(
  file: File,
  apiKey: string,
  chargeId?: number | null,
): Promise<string> {
  const r2 = await uploadBlobToCdn(file, file.name || `kie-ref-${Date.now()}.jpg`).catch(() => ({
    ok: false as const,
    error: 'upload R2 gagal',
  }))
  if (r2.ok && r2.url) return r2.url
  return uploadFileToKie(file, apiKey, 'arkxmotion/edit-image', chargeId)
}

/** API key efektif: kunci server (sentinel) bila jalur server, kunci member bila ada. */
export function resolveKieImageApiKey(useServerKey: boolean): string {
  return useServerKey ? SERVER_KEY : getEmixKieKey('kie')
}

export function isKieServerKey(apiKey: string | null | undefined): boolean {
  return isServerKey(apiKey)
}

/**
 * Predikat kredit habis kini tinggal di providerErrorPatterns (dipakai juga
 * tokenRotation untuk fallback pool Motion/Suno) — di-re-export dari sini
 * supaya import lama tetap jalan.
 */
export interface KieImageSubmitFallback {
  /** Dipanggil sekali saat submit kunci member gagal karena kredit habis. */
  toServerKey: () => Promise<{ apiKey: string; chargeId?: number | null }>
}

export interface KieImageSubmitResult {
  taskId: string
  /**
   * Kunci yang BENAR-BENAR membuat task — kunci awal, atau kunci server
   * bila submit jatuh ke fallback pool. Poll HARUS memakai kunci ini:
   * recordInfo Kie bersifat per-key, jadi poll dengan kunci lain
   * menjawab "recordInfo is null" walau task-nya sehat (live 2026-12-09).
   */
  apiKey: string
  /** Tiket /deduct yang dipakai submit ini (dari fallback bila ada). */
  chargeId?: number | null
}

/**
 * Submit task edit gambar lewat proxy server. Mengembalikan taskId +
 * kunci efektif pembuat task. Bila submit memakai kunci member gagal
 * karena kredit habis dan `fallback.toServerKey` tersedia, submit diulang
 * sekali lewat token pool server (relay merotasi antar token pool) — kunci
 * member yang ditolak (401/403) TIDAK di-fallback.
 */
export async function submitKieImageTask(
  apiKey: string,
  payload: KieImagePayload,
  chargeId?: number | null,
  fallback?: KieImageSubmitFallback,
): Promise<KieImageSubmitResult> {
  const once = async (key: string, ticket?: number | null): Promise<KieImageSubmitResult> => {
    const data = await proxyEmixKie('submit', { provider: 'kie', apiKey: key, payload }, { chargeId: ticket })
    const taskId = data?.taskId || data?.task_id || data?.id
    if (!taskId) throw new Error('Kie AI tidak mengembalikan Task ID')
    return { taskId: String(taskId), apiKey: key, chargeId: ticket ?? null }
  }
  try {
    return await once(apiKey, chargeId)
  } catch (err) {
    // Hanya fallback dari jalur kunci member (bukan sentinel server) dan
    // hanya untuk kegagalan kredit — bukan auth/validasi.
    if (!fallback || isServerKey(apiKey) || !isKieCreditError(err)) throw err
    const fb = await fallback.toServerKey()
    return once(fb.apiKey, fb.chargeId ?? null)
  }
}

/**
 * Ambil URL gambar hasil dari respons recordInfo. resultJson adalah string
 * JSON ganda (`{"resultUrls":[...]}`) — di-parse dua kali seperti pola
 * pollEmixKieTask. Fallback `images[]` mengikuti extractMediaUrl situs
 * rujukan.
 */
export function extractKieImageUrl(data: any): string {
  const raw = data?.data || data || {}
  // Respons recordInfo Kie berbentuk datar ({state, resultJson}), tapi
  // terima juga bentuk bersarang ({recordInfo: {...}}) bila ada.
  const d = raw.recordInfo || raw
  let parsed: any = d.resultJson
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      parsed = null
    }
  }
  if (parsed && typeof parsed === 'object') {
    const fromResult = Array.isArray(parsed.resultUrls) ? parsed.resultUrls[0] : undefined
    if (typeof fromResult === 'string' && fromResult) return fromResult
    const imgs = Array.isArray(parsed.images) ? parsed.images : []
    const first = imgs[0]
    if (typeof first === 'string' && first) return first
    if (first && typeof first.url === 'string' && first.url) return first.url
  }
  const direct = d.resultUrls?.[0] || d.imageUrl || d.image_url || d.url
  if (typeof direct === 'string' && direct) return direct
  return ''
}

export type KieImageState = 'waiting' | 'queuing' | 'generating' | 'success' | 'fail'

export interface KieImagePollResult {
  state: KieImageState
  imageUrl?: string
  error?: string
}

function mapKieState(raw: string): KieImageState {
  const s = raw.toLowerCase()
  if (['success', 'succeeded', 'completed', 'done', 'first_success'].includes(s)) return 'success'
  if (['fail', 'failed', 'error', 'cancelled', 'canceled', 'create_task_failed'].includes(s)) return 'fail'
  if (['generating', 'processing', 'running', 'in_progress', 'text_success'].includes(s)) return 'generating'
  if (['queuing', 'queued', 'queue'].includes(s)) return 'queuing'
  return 'waiting'
}

/** Kegagalan sesaat (proxy/deploy) — boleh diulang; auth/validasi tidak. */
function isTransientKiePollError(err: unknown): boolean {
  return /proxy 5\d\d|fetch failed|failed to fetch|network|timeout|econnreset|socket hang up/i.test(
    String((err as any)?.message ?? err),
  )
}

export function sanitizeKieImageError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (/<\s*(!doctype|html|head|body)/i.test(msg)) {
    return 'Kie AI: server Kie AI timeout / tidak merespons — coba lagi sebentar lagi'
  }
  if (/401|api key.*(tidak valid|invalid)|unauthor/i.test(msg)) {
    return 'Kie AI: API key tidak valid atau kedaluwarsa'
  }
  if (/402|insufficient|not enough|saldo|credit|quota|top.?up/i.test(msg)) {
    return 'Kie AI: kredit Kie AI habis — top up dulu'
  }
  if (/422|recordInfo is null|task.*(tidak|not).*ditemukan|task not found/i.test(msg)) {
    return 'Kie AI: task tidak ditemukan — coba generate lagi'
  }
  if (/429|rate.?limit|too many/i.test(msg)) {
    return 'Kie AI: terlalu banyak permintaan — coba lagi sebentar lagi'
  }
  return msg || 'Kie AI: generate gagal'
}

/**
 * Poll recordInfo tiap 5 detik sampai sukses/gagal (maks 10 menit).
 * `onLog` dipanggil tiap perubahan state supaya halaman bisa menulis log.
 *
 * Dua hal yang diperbaiki dari kegagalan live 2026-12-09 ("recordInfo is
 * null" sedetik setelah submit):
 * - Pemanggil HARUS memberi apiKey efektif pembuat task (lihat
 *   submitKieImageTask) — record Kie bersifat per-key.
 * - Record yang belum ditemukan di awal polling ("recordInfo is null")
 *   dianggap "menunggu" selama `recordNotFoundGraceMs` pertama (record
 *   bisa saja belum tertulis sesaat setelah createTask). Lewat dari itu,
 *   gagal dengan pesan yang jelas, bukan mentahan upstream.
 */
export async function pollKieImageTask(
  apiKey: string,
  taskId: string,
  opts: {
    chargeId?: number | null
    intervalMs?: number
    maxAttempts?: number
    /** Jendela "record belum ditemukan = menunggu" sejak poll mulai. */
    recordNotFoundGraceMs?: number
    onLog?: (msg: string) => void
  } = {},
): Promise<KieImagePollResult> {
  const intervalMs = opts.intervalMs ?? 5000
  const maxAttempts = opts.maxAttempts ?? 120
  const recordNotFoundGraceMs = opts.recordNotFoundGraceMs ?? 60_000
  const pollStart = Date.now()
  let lastState: KieImageState | '' = ''
  let loggedRecordMissing = false
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let data: any
    let tries = 0
    let recordMissing = false
    for (;;) {
      try {
        data = await proxyEmixKie('status', { provider: 'kie', apiKey, taskId }, { chargeId: opts.chargeId })
        break
      } catch (err) {
        if (isKieRecordNotFoundError(err)) {
          if (Date.now() - pollStart < recordNotFoundGraceMs) {
            recordMissing = true
            break
          }
          throw new Error('Kie AI: task tidak ditemukan — coba generate lagi')
        }
        tries += 1
        if (tries >= 4 || !isTransientKiePollError(err)) throw new Error(sanitizeKieImageError(err))
        await new Promise((resolve) => setTimeout(resolve, 1000 * tries))
      }
    }
    if (recordMissing) {
      if (!loggedRecordMissing) {
        loggedRecordMissing = true
        opts.onLog?.('Status Kie AI: waiting (record belum tersedia)')
      }
      if (attempt + 1 < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
      }
      continue
    }
    const raw = data?.data || data || {}
    // Respons recordInfo Kie berbentuk datar, tapi terima juga bentuk
    // bersarang ({recordInfo: {...}}) bila ada.
    const d = raw.recordInfo || raw
    const state = mapKieState(String(d.state || d.status || ''))
    if (state !== lastState) {
      lastState = state
      opts.onLog?.(`Status Kie AI: ${state}`)
    }
    if (state === 'success') {
      const imageUrl = extractKieImageUrl(d)
      if (!imageUrl) throw new Error('Kie AI selesai tanpa URL gambar')
      return { state, imageUrl }
    }
    if (state === 'fail') {
      const reason = String(d.failMsg || d.failCode || d.error || d.msg || 'Tugas gagal')
      throw new Error(sanitizeKieImageError(reason))
    }
    if (attempt + 1 < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
  }
  throw new Error('Kie AI: polling timeout (10 menit) — task mungkin masih berjalan, cek lagi nanti')
}

// ─── Seedream 5.0 Pro untuk fitur gambar (Try-On / Travel / Upscaler) ──────
//
// Tiga fitur gambar pindah default ke Kie AI Seedream 5.0 Pro
// (`seedream/5-pro-image-to-image`, slug persis kontrak resmi Kie — sudah
// ada di whitelist relay publicEmixKie + katalog harga KIE_MODEL_PRICES
// Rp 1.500/gambar). Helper di bawah dipakai bersama ketiga halaman supaya
// alur cek kesiapan → charge wallet → upload referensi → submit → poll →
// refund saat gagal tidak diduplikasi per halaman (pola Edit Image).
//
// Harga upstream Pro: quality basic (1K) 7 kredit = $0,035, high (2K)
// 14 kredit = $0,07, referensi tambahan 0,5 kredit. Harga member tetap
// tarif wallet Kie (default Rp 1.500/gambar, bisa diubah admin) — jauh di
// atas tarif ARKX Nxbot Rp 150, jadi label UI wajib menyebutnya eksplisit.

/** Slug model Seedream 5.0 Pro image-to-image (kontrak resmi Kie AI). */
export const KIE_SEEDREAM_PRO_MODEL: KieImageModelId = 'seedream/5-pro-image-to-image'

/** Label jujur untuk UI: model + provider + harga saldo Kie default. */
export const KIE_SEEDREAM_PRO_LABEL = 'Seedream 5.0 Pro via Kie AI'

/** Enum aspect ARKX Nxbot (1 = 1:1, 2 = 16:9, 5 = 9:16) → aspect_ratio Kie. */
export function kieAspectFromGptAspect(aspect: 1 | 2 | 5): KieImageAspect {
  if (aspect === 1) return '1:1'
  if (aspect === 2) return '16:9'
  return '9:16'
}

/**
 * Rasio lebar/tinggi gambar → aspect_ratio Kie terdekat (skala log, supaya
 * potret dan lanskap simetris). Dipakai Upscaler mode auto agar rasio
 * non-standar tidak dipaksa crop ke 1:1/16:9/9:16 saja.
 */
export function kieAspectFromRatio(ratio: number): KieImageAspect {
  const r = Number.isFinite(ratio) && ratio > 0 ? ratio : 1
  let best: KieImageAspect = '1:1'
  let bestDiff = Infinity
  for (const a of KIE_IMAGE_ASPECTS) {
    const [w, h] = a.split(':').map(Number)
    const diff = Math.abs(Math.log(r) - Math.log(w / h))
    if (diff < bestDiff) {
      bestDiff = diff
      best = a
    }
  }
  return best
}

export type KieSeedreamRoute = 'own-key' | 'server' | 'fallback-nexabot'

export interface KieSeedreamDecision {
  route: KieSeedreamRoute
  /** Alasan berbahasa Indonesia untuk log/toast (terutama saat fallback). */
  reason: string
}

/**
 * Putuskan jalur generate Seedream SEBELUM ada pemotongan saldo:
 * - kunci Kie milik member sendiri → 'own-key' (ditagih akun Kie member,
 *   saldo ARKX tidak dipotong; pola Edit Image);
 * - token pool server tersedia dan (admin atau saldo Kie cukup) → 'server'
 *   (saldo Kie dipotong tarif wallet, default Rp 1.500);
 * - selain itu → 'fallback-nexabot': fitur TIDAK mati total hanya karena
 *   token pool Kie belum diisi admin / saldo Kie member kosong — halaman
 *   mengalihkan generate ini ke ARKX Nxbot (Rp 150) dan memberi tahu user.
 *   Fallback hanya di titik ini (sebelum charge); kegagalan di tengah
 *   generate Kie tidak diam-diam mengulang ke provider lain (risiko
 *   dobel charge) — saldo di-refund dan error ditampilkan apa adanya.
 */
export function decideKieSeedreamRoute(input: {
  wallet: { balance?: number; server_key?: { available?: boolean } } | null | undefined
  hasOwnKey: boolean
  isAdmin?: boolean
  /** Tarif Rp/gambar yang akan dipotong jalur server (dari wallet). */
  charge: number
}): KieSeedreamDecision {
  if (input.hasOwnKey) {
    return { route: 'own-key', reason: 'Memakai API key Kie AI milik sendiri' }
  }
  const serverAvailable = !!input.wallet?.server_key?.available
  if (serverAvailable && input.isAdmin) {
    return { route: 'server', reason: 'Admin — token pool Kie AI server, tanpa potongan saldo' }
  }
  const balance = Number(input.wallet?.balance) || 0
  if (serverAvailable && balance >= input.charge) {
    return { route: 'server', reason: 'Memakai token pool Kie AI server (saldo Kie AI dipotong)' }
  }
  if (!input.wallet) {
    return {
      route: 'fallback-nexabot',
      reason: 'Saldo/token Kie AI belum terverifikasi (belum login atau wallet gagal dimuat) dan tidak ada API key Kie AI sendiri',
    }
  }
  if (!serverAvailable) {
    return {
      route: 'fallback-nexabot',
      reason: 'Token pool Kie AI server belum tersedia (belum diisi admin) dan tidak ada API key Kie AI sendiri, atau saldo Kie AI kosong',
    }
  }
  return {
    route: 'fallback-nexabot',
    reason: `Saldo Kie AI tidak cukup untuk tarif Rp ${input.charge.toLocaleString('id-ID')}/gambar`,
  }
}

/** Dependensi billing yang disuntik halaman (dari kieWallet) — helper ini
 *  tidak mengimpor kieWallet supaya modul tetap ringan untuk test. */
export interface KieSeedreamBilling {
  charge: (model: string) => Promise<{ usageId?: number | null; deducted: number; balance: number }>
  refund: (usageId: number) => Promise<number | null>
}

export interface KieSeedreamGenerateInput {
  /** File referensi (1–10); diunggah jadi URL publik sebelum submit. */
  files: File[]
  prompt: string
  aspectRatio: string
  /** basic = 1K (7 kredit upstream), high = 2K (14 kredit). Default basic. */
  quality?: KieImageQuality
  route: 'own-key' | 'server'
  /** API key Kie member (wajib untuk route 'own-key'). */
  ownKey?: string
  /**
   * Boleh jatuh ke token pool server bila kunci member habis kredit
   * (pola Edit Image). Hanya efektif bila server memang siap; billing
   * (bila ada) dipotong saat fallback itu benar-benar dipakai.
   */
  serverFallbackReady?: boolean
  /** Wajib untuk route 'server' member berbayar; kosong = admin (gratis). */
  billing?: KieSeedreamBilling
  onLog?: (msg: string) => void
  /** Dipanggil tiap saldo Kie berubah (charge/refund) untuk update UI. */
  onBalance?: (balance: number) => void
}

export interface KieSeedreamGenerateResult {
  url: string
  taskId: string
}

/**
 * Satu generate Seedream 5.0 Pro penuh: (charge wallet bila jalur server
 * berbayar) → upload referensi jadi URL publik → submit createTask lewat
 * relay → poll recordInfo. Kegagalan di titik mana pun setelah charge
 * me-refund tiket yang sama sebelum error diteruskan ke halaman.
 */
export async function generateKieSeedreamImage(
  input: KieSeedreamGenerateInput,
): Promise<KieSeedreamGenerateResult> {
  const log = input.onLog || (() => {})
  let chargeId: number | null = null
  const doCharge = async (): Promise<number | null> => {
    if (!input.billing) return null
    const charge = await input.billing.charge(KIE_SEEDREAM_PRO_MODEL)
    chargeId = charge.usageId ?? null
    input.onBalance?.(charge.balance)
    log(`💰 Saldo Kie AI terpotong Rp ${charge.deducted.toLocaleString('id-ID')} ✓ sisa Rp ${charge.balance.toLocaleString('id-ID')}`)
    return chargeId
  }
  try {
    if (input.route === 'server') await doCharge()
    const apiKey = input.route === 'server' ? SERVER_KEY : String(input.ownKey || '')
    if (!apiKey) {
      throw new Error('Tidak ada API key Kie AI aktif dan kunci server belum tersedia — tambahkan API key di halaman Providers atau top up saldo Kie AI dulu.')
    }
    log(`[1/3] 🖼️ Mengunggah ${input.files.length} referensi...`)
    const imageUrls: string[] = []
    for (const file of input.files) {
      const url = await uploadKieImageReference(file, apiKey, chargeId)
      if (!/^https?:\/\//i.test(url)) throw new Error('URL referensi tidak valid untuk Kie AI')
      imageUrls.push(url)
    }
    const payload = buildKieImagePayload({
      model: KIE_SEEDREAM_PRO_MODEL,
      prompt: input.prompt,
      imageUrls,
      aspectRatio: input.aspectRatio,
      quality: input.quality || 'basic',
      outputFormat: 'png',
    })
    log(`[2/3] 🚀 Submit ${KIE_SEEDREAM_PRO_LABEL} (${payload.input.quality === 'high' ? 'high 2K' : 'basic 1K'}, ${payload.input.aspect_ratio})...`)
    const serverFallback = input.route === 'own-key' && input.serverFallbackReady
      ? {
          toServerKey: async () => {
            log('🔄 Kunci Kie AI sendiri habis kredit — coba token server Kie AI...')
            const ticket = await doCharge()
            return { apiKey: SERVER_KEY, chargeId: ticket }
          },
        }
      : undefined
    const submitted = await submitKieImageTask(apiKey, payload, chargeId, serverFallback)
    log(`   ✓ Task: ${submitted.taskId.slice(0, 24)}...`)
    log('[3/3] ⏳ Polling status Kie AI (maks 10 menit)...')
    const hasil = await pollKieImageTask(submitted.apiKey, submitted.taskId, {
      chargeId: submitted.chargeId ?? chargeId,
      onLog: (m) => log(`   ${m}`),
    })
    if (!hasil.imageUrl) throw new Error('Kie AI selesai tanpa URL gambar')
    log('   ✓ Selesai!')
    return { url: hasil.imageUrl, taskId: submitted.taskId }
  } catch (err) {
    if (chargeId && input.billing) {
      const refunded = await input.billing.refund(chargeId).catch(() => null)
      chargeId = null
      if (refunded != null) {
        input.onBalance?.(refunded)
        log(`💸 Saldo Kie AI dikembalikan ✓ sisa Rp ${refunded.toLocaleString('id-ID')}`)
      }
    }
    throw err
  }
}
