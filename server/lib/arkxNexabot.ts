/**
 * Delegasi semua fitur ARKX Nxbot untuk ARKX API reseller.
 *
 * Reseller hanya melihat model ARKX; submit/poll/unduh berjalan server-side
 * memakai pool akun ARKX Nxbot operator (serverAccounts) dengan aturan lane
 * yang sama seperti relay member: satu akun hanya menjalankan satu job,
 * akun bebas dipilih lebih dulu, dan job dipoll lewat akun yang membuatnya
 * (afinitas disimpan di arkx_api_task.upstream_account_id).
 * Kredensial operator tidak pernah dikirim ke reseller atau dilog.
 *
 * Fitur yang didukung server ARKX dan diekspos di sini: Omni Flash,
 * Omni Lama, Image Generator premium (sinkron), GPT Image (job), Music,
 * TTS/Voice Over, ElevenLabs TTS (sinkron), Clone Voice (sinkron),
 * daftar voice, dan hapus voice clone milik partner sendiri.
 */
import {
  acquireNexabotSubmitSlot,
  fetchNexabotUpstream,
  isNexabotUpstreamBusyText,
  markNexabotJobFinished,
  markNexabotJobRunning,
  markNexabotLaneCooldown,
  nexabotSubmitLaneKey,
  nexabotWebModelId,
  touchNexabotJob,
} from '../../shared/nexabotProxy.js'
import {
  ARKX_API_ELEVENLABS_MODELS,
  ARKX_API_NEXABOT_IMAGE_MODELS,
  ARKX_API_NEXABOT_TTS_VOICES,
  ARKX_API_OMNI_FLASH_MODES,
  ARKX_API_OMNI_LAMA_MODES,
  type ArkxApiOmniFlashMode,
} from '../../shared/arkxApi.js'
import { serverAccounts, type ServerAccount } from './nexabotAccounts.js'
import { bersihkanTandaCookie, cookieSedangDitolak, tandaiCookieDitolak } from './nexabotCookieReject.js'
import { getNexabotSubmitQueueConfig } from './nexabotQueueSettings.js'
import {
  cooldownLane,
  ensureLaneRunning,
  finishLaneByJobId,
  heartbeatLaneByJobId,
  holdLaneUnknown,
  laneBusyDb,
  laneLeaseMsForAction,
  markLaneRunning,
  releaseLane,
  startLaneHeartbeat,
  tryClaimLane,
  type LaneClaim,
} from './nexabotLaneClaim.js'
import { isNexabotStockEmptyText, logNexabotAkunKosong, logNexabotKreditKosong, logNexabotSemuaSibuk } from './nexabotStock.js'
import { normalizeOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'
import { omniExtendPromptOrDefault } from '../../shared/nexabotOmniExtend.js'
import { siapkanPayloadOmniR2v } from './nexabotOmniR2vTrim.js'

function nexabotBase(): string {
  return (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
}

// Header sesi web yang sama dengan relay member (server/routes/nexabot.ts):
// endpoint web menolak request tanpa User-Agent browser.
const NEXABOT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

interface Candidate {
  account: ServerAccount
  kind: 'cookie' | 'api-key'
  secret: string
  laneKey: string
}

/**
 * Penunjuk round-robin submit: tiap submit mulai dari akun berikutnya,
 * supaya beban first-try tersebar ke semua akun pool dan submit paralel
 * tidak menumpuk antre slot di akun pertama. Urutan cadangan sesudahnya
 * tetap melingkar, jadi akun sibuk/429 dilewati ke akun sehat berikutnya.
 */
let penunjukRotasiSubmit = 0

function candidates(preferApiKey = false, opts: { cookieOnly?: boolean; skipRejectedCookies?: boolean; rotate?: boolean } = {}): Candidate[] {
  const terurut = [...serverAccounts()].sort((a, b) =>
    preferApiKey
      ? Number(!!b.apiKey) - Number(!!a.apiKey)
      : Number(!!b.cookie) - Number(!!a.cookie),
  )
  // Rotasi hanya di dalam grup kredensial yang diutamakan (cookie untuk
  // jalur web, API key untuk jalur kunci) — memutar seluruh daftar akan
  // menggeser akun API-key ke depan jalur cookie dan sebaliknya.
  const grupUtama = terurut.filter((a) => (preferApiKey ? a.apiKey : a.cookie))
  const accounts = opts.rotate && grupUtama.length > 1
    ? [
        ...grupUtama.map((_, i) => grupUtama[(penunjukRotasiSubmit + i) % grupUtama.length]),
        ...terurut.filter((a) => !grupUtama.includes(a)),
      ]
    : terurut
  if (opts.rotate && grupUtama.length > 1) penunjukRotasiSubmit = (penunjukRotasiSubmit + 1) % grupUtama.length
  const out: Candidate[] = []
  for (const account of accounts) {
    // cookieOnly: jalur session-cookie saja (bulk Affiliate Automation) —
    // kredensial API key tidak pernah dicoba, jadi tidak ada potong kredit
    // pay-as-you-go diam-diam saat cookie sibuk/ditolak.
    const ordered: Array<['cookie' | 'api-key', string | undefined]> = opts.cookieOnly
      ? [['cookie', account.cookie]]
      : preferApiKey
        ? [['api-key', account.apiKey], ['cookie', account.cookie]]
        : [['cookie', account.cookie], ['api-key', account.apiKey]]
    for (const [kind, secret] of ordered) {
      if (!secret) continue
      // Sesi cookie yang baru ditolak (401/403) dilewati 30 menit di jalur
      // submit/ketersediaan. candidateForAccount (poll/unduh afinitas job)
      // TIDAK memakai opsi ini — job yang sudah lahir tetap lewat akunnya.
      if (opts.skipRejectedCookies && kind === 'cookie' && cookieSedangDitolak(account.id, secret)) continue
      out.push({
        account,
        kind,
        secret,
        laneKey: nexabotSubmitLaneKey({ kind, source: 'master', secret }),
      })
    }
  }
  return out
}

function headersFor(candidate: Candidate): Record<string, string> {
  if (candidate.kind === 'api-key') return { 'x-api-key': candidate.secret }
  const base = nexabotBase()
  return {
    Cookie: candidate.secret,
    Origin: base,
    Referer: `${base}/`,
    'User-Agent': NEXABOT_BROWSER_UA,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  }
}

export type NexabotUpstreamKind = 'job' | 'gpt_image' | 'image_sync' | 'elevenlabs' | 'voice_clone'

/** Ada akun server yang lane-nya bebas? Dicek sebelum saldo dipotong. */
export function nexabotAvailability(kind: NexabotUpstreamKind = 'job', opts: { cookieOnly?: boolean } = {}):
  | { ok: true }
  | { ok: false; status: number; code: string; error: string; retryAfterSeconds?: number } {
  const list = candidates(kind === 'image_sync', { ...opts, skipRejectedCookies: true })
  if (list.length === 0) {
    if (opts.cookieOnly && serverAccounts().some((a) => a.cookie)) {
      return { ok: false, status: 503, code: 'SESSION_COOKIE_REJECTED', error: 'Session cookie ARKX Nxbot ditolak/kedaluwarsa — admin perlu memperbarui cookie sesi. Saldo tidak dipotong.' }
    }
    return opts.cookieOnly
      ? { ok: false, status: 503, code: 'SESSION_UNAVAILABLE', error: 'Session cookie ARKX Nxbot server belum diatur admin. Saldo tidak dipotong.' }
      : { ok: false, status: 503, code: 'MODEL_UNAVAILABLE', error: 'Fitur ARKX Nxbot sedang tidak tersedia. Saldo tidak dipotong.' }
  }
  let retryAfter = Number.POSITIVE_INFINITY
  for (const candidate of list) {
    const busy = laneBusyDb(candidate)
    if (!busy.busy) return { ok: true }
    retryAfter = Math.min(retryAfter, busy.retryAfterSeconds)
  }
  return {
    ok: false,
    status: 429,
    code: 'MODEL_BUSY',
    error: 'Semua jalur ARKX Nxbot sedang menjalankan generate lain. Coba lagi sebentar lagi; saldo tidak dipotong.',
    retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : 15,
  }
}

export function nexabotOmniAvailability() {
  return nexabotAvailability('job')
}

/** Ketersediaan khusus lane session cookie — dipakai worker bulk Affiliate
 *  Automation yang hanya boleh memakai cookie sesi akun ARKX Nxbot. */
export function nexabotOmniSessionAvailability() {
  return nexabotAvailability('job', { cookieOnly: true })
}

// ── Validasi payload reseller ───────────────────────────────────────────────
const MAX_MEDIA_CHARS = 8_500_000
const MAX_TOTAL_MEDIA_CHARS = 10_000_000

export interface ValidatedNexabot {
  kind: NexabotUpstreamKind
  payload: Record<string, unknown>
}
type Validation = { ok: true; value: ValidatedNexabot } | { ok: false; error: string }
const bad = (error: string): Validation => ({ ok: false, error })
const good = (kind: NexabotUpstreamKind, payload: Record<string, unknown>): Validation => ({
  ok: true,
  value: { kind, payload },
})

function bodyObject(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
}
function rejectUnknown(body: Record<string, unknown>, allowed: string[], modelId: string): string | null {
  const set = new Set(allowed)
  for (const key of Object.keys(body)) {
    if (!set.has(key)) return `Field ${key} tidak didukung untuk ${modelId}.`
  }
  return null
}
function promptOf(body: Record<string, unknown>, max = 10000): string | null {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  return prompt && prompt.length <= max ? prompt : null
}
function parseMedia(body: Record<string, unknown>): { images: string[]; videos: string[] } | { error: string } {
  const raw = body.media == null ? [] : body.media
  if (!Array.isArray(raw) || raw.some((m) => typeof m !== 'string')) {
    return { error: 'media harus array string base64 data URI (data:image/... atau data:video/...).' }
  }
  const images: string[] = []
  const videos: string[] = []
  let total = 0
  for (const item of raw as string[]) {
    const match = /^data:(image|video)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.exec(item.trim())
    if (!match) return { error: 'Setiap media harus base64 data URI gambar/video, bukan URL.' }
    if (item.length > MAX_MEDIA_CHARS) return { error: 'Satu media terlalu besar (maks sekitar 6 MB sebelum base64).' }
    total += item.length
    if (match[1].toLowerCase() === 'image') images.push(item)
    else videos.push(item)
  }
  if (total > MAX_TOTAL_MEDIA_CHARS) return { error: 'Total media terlalu besar.' }
  return { images, videos }
}
function aspectRatio(body: Record<string, unknown>, required = false): { ratio?: number } | { error: string } {
  if (body.aspect_ratio == null) return required ? { error: 'aspect_ratio wajib diisi.' } : {}
  const aspect = String(body.aspect_ratio)
  if (!['9:16', '16:9'].includes(aspect)) return { error: 'aspect_ratio harus 9:16 atau 16:9.' }
  return { ratio: aspect === '16:9' ? 1 : 2 }
}
function resolutionOf(body: Record<string, unknown>): { resolution?: number } | { error: string } {
  if (body.resolution == null) return {}
  const resolution = Number(String(body.resolution).replace(/p$/i, ''))
  if (![720, 1080].includes(resolution)) return { error: 'resolution harus 720 atau 1080.' }
  return { resolution }
}

const OMNI_MEDIA_RULES: Record<ArkxApiOmniFlashMode, { images: [number, number]; videos: [number, number] }> = {
  t2v: { images: [0, 0], videos: [0, 0] },
  sfv: { images: [1, 1], videos: [0, 0] },
  i2v: { images: [1, 5], videos: [0, 0] },
  r2v: { images: [0, 1], videos: [1, 1] },
  extend: { images: [0, 0], videos: [1, 1] },
}

function validateOmniFlash(body: Record<string, unknown>, maksPrompt = 10_000): Validation {
  const unknown = rejectUnknown(body, ['model', 'mode', 'prompt', 'media', 'aspect_ratio', 'resolution', 'duration'], 'omni_flash')
  if (unknown) return bad(unknown)
  const mode = String(body.mode || 't2v').trim().toLowerCase() as ArkxApiOmniFlashMode
  if (!(ARKX_API_OMNI_FLASH_MODES as readonly string[]).includes(mode)) {
    return bad(`mode harus salah satu: ${ARKX_API_OMNI_FLASH_MODES.join(', ')}.`)
  }
  // Batas umum 10.000; pemanggil internal Drama Cina boleh menaikkan
  // (scene 12.000 + sisipan worker) — prompt tidak dipotong diam-diam,
  // yang melebihi batas ditolak eksplisit. Mode r2v tetap dikunci
  // kontrak bersama 10.000 di normalizeOmniR2vPayload.
  // Pengecualian satu-satunya: prompt Extend boleh kosong dari sisi
  // member (UI menjanjikan "boleh dikosongkan"), jadi yang kosong diganti
  // prompt kelanjutan bawaan bersama — payload antrean/upstream tidak
  // pernah kosong. Prompt Extend yang kepanjangan tetap ditolak, bukan
  // diganti diam-diam; mode lain prompt kosong tetap ditolak.
  const promptMentah = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (promptMentah.length > maksPrompt) {
    return bad(`prompt wajib diisi untuk omni_flash (maks ${maksPrompt} karakter).`)
  }
  const prompt = mode === 'extend' ? omniExtendPromptOrDefault(promptMentah) : promptMentah
  if (!prompt) return bad(`prompt wajib diisi untuk omni_flash (maks ${maksPrompt} karakter).`)
  const media = parseMedia(body)
  if ('error' in media) return bad(media.error)
  const rule = OMNI_MEDIA_RULES[mode]
  if (media.images.length < rule.images[0] || media.images.length > rule.images[1]) {
    return bad(rule.images[1] === 0
      ? `Mode ${mode} tidak menerima gambar input.`
      : `Mode ${mode} butuh ${rule.images[0]}-${rule.images[1]} gambar (sekarang ${media.images.length}).`)
  }
  if (media.videos.length < rule.videos[0] || media.videos.length > rule.videos[1]) {
    return bad(rule.videos[1] === 0
      ? `Mode ${mode} tidak menerima video input.`
      : `Mode ${mode} butuh tepat ${rule.videos[0]} video (sekarang ${media.videos.length}).`)
  }
  if (mode === 'r2v') {
    // Kontrak stabil bersama: media[0] video, media[1] gambar opsional,
    // rasio 16:9/9:16, resolusi 720/1080, duration diabaikan.
    const normal = normalizeOmniR2vPayload(body)
    if ('error' in normal) return bad(normal.error)
    return good('job', normal.payload)
  }
  const payload: Record<string, unknown> = { mode, prompt }
  const ordered = mode === 'extend' ? [...media.videos, ...media.images] : media.images
  if (ordered.length) payload.media = ordered
  const aspect = aspectRatio(body)
  if ('error' in aspect) return bad(aspect.error)
  if (aspect.ratio != null) payload.ratio = aspect.ratio
  else payload.ratio = 2
  if (body.resolution != null && mode === 'extend') return bad('resolution tidak dipakai mode extend (selalu 1080p).')
  const res = resolutionOf(body)
  if ('error' in res) return bad(res.error)
  if (res.resolution != null) payload.resolution = res.resolution
  else if (mode !== 'extend') payload.resolution = 720
  if (body.duration != null) {
    const duration = Number(body.duration)
    if (!Number.isInteger(duration) || duration < 1 || duration > 60) return bad('duration harus bilangan bulat 1-60 detik.')
    payload.duration = duration
  } else payload.duration = 15
  return good('job', payload)
}

function validateOmniLama(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(body, ['model', 'mode', 'prompt', 'media', 'aspect_ratio', 'resolution'], 'omni_lama')
  if (unknown) return bad(unknown)
  const mode = String(body.mode || 't2v').trim().toLowerCase()
  if (!(ARKX_API_OMNI_LAMA_MODES as readonly string[]).includes(mode)) {
    return bad(`mode omni_lama harus salah satu: ${ARKX_API_OMNI_LAMA_MODES.join(', ')} (durasi tetap 10 detik).`)
  }
  const prompt = promptOf(body)
  if (!prompt) return bad('prompt wajib diisi untuk omni_lama (maks 10000 karakter).')
  const media = parseMedia(body)
  if ('error' in media) return bad(media.error)
  if (media.videos.length) return bad(`Mode ${mode} tidak menerima video input.`)
  if (mode === 't2v' && media.images.length) return bad('Mode t2v tidak menerima gambar input.')
  if (mode === 'sfv' && media.images.length !== 1) return bad('Mode sfv butuh tepat 1 gambar.')
  const aspect = aspectRatio(body)
  if ('error' in aspect) return bad(aspect.error)
  const res = resolutionOf(body)
  if ('error' in res) return bad(res.error)
  const payload: Record<string, unknown> = {
    mode,
    prompt,
    ratio: aspect.ratio ?? 2,
    resolution: res.resolution ?? 720,
    _upstreamModel: 'omni_lama',
  }
  if (media.images.length) payload.media = media.images
  return good('job', payload)
}

const NANO_MODELS = new Set(['nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana', 'nano_banana_pro_2_1'])
const NANO_ASPECTS = ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16']
const NANO2_ASPECTS = [...NANO_ASPECTS, '4:1', '1:4', '8:1', '1:8']
const IMAGE_SIZES = ['landscape_4_3', 'landscape_16_9', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'auto']

function validateImage(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(
    body,
    ['model', 'prompt', 'image_model', 'aspect_ratio', 'resolution', 'image_size', 'reference_images'],
    'nexabot_image',
  )
  if (unknown) return bad(unknown)
  const prompt = promptOf(body, 3000)
  if (!prompt) return bad('prompt wajib diisi untuk nexabot_image (maks 3000 karakter).')
  const imageModel = String(body.image_model || 'nano_banana_2').trim()
  if (!(ARKX_API_NEXABOT_IMAGE_MODELS as readonly string[]).includes(imageModel)) {
    return bad(`image_model harus salah satu: ${ARKX_API_NEXABOT_IMAGE_MODELS.join(', ')}.`)
  }
  const payload: Record<string, unknown> = { prompt, model: imageModel }
  if (NANO_MODELS.has(imageModel)) {
    if (body.image_size != null) return bad('image_size hanya untuk model gpt_image_*/mai_image_*.')
    const aspects = imageModel === 'nano_banana_2' ? NANO2_ASPECTS : NANO_ASPECTS
    const aspect = body.aspect_ratio == null ? (imageModel === 'nano_banana_2' ? 'auto' : '1:1') : String(body.aspect_ratio)
    if (!aspects.includes(aspect)) return bad(`aspect_ratio untuk ${imageModel} harus salah satu: ${aspects.join(', ')}.`)
    payload.aspect = aspect
    if (body.resolution != null) {
      if (!['nano_banana_2', 'nano_banana_pro'].includes(imageModel)) {
        return bad('resolution hanya untuk nano_banana_2 dan nano_banana_pro.')
      }
      const resolution = String(body.resolution)
      if (!['0.5K', '1K', '2K', '4K'].includes(resolution)) return bad('resolution harus 0.5K, 1K, 2K, atau 4K.')
      payload.resolution = resolution
    } else if (['nano_banana_2', 'nano_banana_pro'].includes(imageModel)) payload.resolution = '1K'
  } else {
    if (body.aspect_ratio != null || body.resolution != null) {
      return bad('Model gpt_image_*/mai_image_* memakai image_size, bukan aspect_ratio/resolution.')
    }
    const imageSize = body.image_size == null ? 'landscape_4_3' : String(body.image_size)
    if (!IMAGE_SIZES.includes(imageSize)) return bad(`image_size harus salah satu: ${IMAGE_SIZES.join(', ')}.`)
    payload.image_size = imageSize
  }
  const refsRaw = body.reference_images == null ? [] : body.reference_images
  if (!Array.isArray(refsRaw) || refsRaw.length > 10 || refsRaw.some((r) => typeof r !== 'string')) {
    return bad('reference_images harus array maksimal 10 string (data URI gambar atau URL https).')
  }
  const refs: string[] = []
  let total = 0
  for (const ref of refsRaw as string[]) {
    const isData = /^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(ref) && ref.length <= MAX_MEDIA_CHARS
    const isHttps = /^https:\/\/\S+$/i.test(ref) && ref.length <= 4096
    if (!isData && !isHttps) return bad('Setiap reference_images harus data URI gambar (png/jpg/webp) atau URL https.')
    total += ref.length
    refs.push(ref)
  }
  if (total > MAX_TOTAL_MEDIA_CHARS) return bad('Total reference_images terlalu besar.')
  if (refs.length) payload.reference_images = refs
  return good('image_sync', payload)
}

function validateGptImage(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(body, ['model', 'prompt', 'aspect_ratio', 'references'], 'nexabot_gpt_image')
  if (unknown) return bad(unknown)
  const prompt = promptOf(body, 3000)
  if (!prompt) return bad('prompt wajib diisi untuk nexabot_gpt_image (maks 3000 karakter).')
  const aspectText = body.aspect_ratio == null ? '16:9' : String(body.aspect_ratio)
  const aspect = { '1:1': 1, '16:9': 2, '9:16': 5 }[aspectText as '1:1' | '16:9' | '9:16']
  if (!aspect) return bad('aspect_ratio harus 1:1, 16:9, atau 9:16.')
  const refsRaw = body.references == null ? [] : body.references
  if (!Array.isArray(refsRaw) || refsRaw.length > 10 || refsRaw.some((r) => typeof r !== 'string')) {
    return bad('references harus array maksimal 10 string base64 data URI gambar.')
  }
  let total = 0
  for (const ref of refsRaw as string[]) {
    if (!/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(ref) || ref.length > MAX_MEDIA_CHARS) {
      return bad('Setiap references harus base64 data URI gambar, bukan URL.')
    }
    total += ref.length
  }
  if (total > MAX_TOTAL_MEDIA_CHARS) return bad('Total references terlalu besar.')
  return good('gpt_image', { prompt, aspect, references: refsRaw })
}

function validateMusic(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(body, ['model', 'mode', 'prompt'], 'nexabot_music')
  if (unknown) return bad(unknown)
  if (body.mode != null && String(body.mode) !== 'music') return bad('mode untuk nexabot_music adalah music.')
  const prompt = promptOf(body)
  if (!prompt) return bad('prompt wajib diisi untuk nexabot_music (maks 10000 karakter).')
  return good('job', { mode: 'music', prompt })
}

function validateTts(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(body, ['model', 'mode', 'prompt', 'voice'], 'nexabot_tts')
  if (unknown) return bad(unknown)
  if (body.mode != null && String(body.mode) !== 'tts') return bad('mode untuk nexabot_tts adalah tts.')
  const prompt = promptOf(body)
  if (!prompt) return bad('prompt (teks yang dibacakan) wajib diisi untuk nexabot_tts (maks 10000 karakter).')
  const voice = body.voice == null ? 'Achernar' : String(body.voice).trim()
  if (!(ARKX_API_NEXABOT_TTS_VOICES as readonly string[]).includes(voice)) {
    return bad(`voice harus salah satu: ${ARKX_API_NEXABOT_TTS_VOICES.join(', ')}.`)
  }
  return good('job', { mode: 'tts', prompt, voice })
}

function validateElevenLabs(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(
    body,
    // Parameter NexaVoice 2.0 (POST /api/v1/voice) yang sudah dipahami relay:
    // language/instruct/effect_preset/num_step/guidance_scale/t_shift/seed/
    // duration. Tanpa didaftarkan di sini, worker server (mis. Shorts) tidak
    // bisa meminta jalur API resmi yang mendukungnya.
    ['model', 'text', 'speaker_id', 'language_code', 'language', 'instruct', 'effect_preset',
      'num_step', 'guidance_scale', 't_shift', 'seed', 'duration',
      'elevenlabs_model', 'style', 'stability', 'similarity_boost', 'speed', 'pitch'],
    'nexabot_elevenlabs',
  )
  if (unknown) return bad(unknown)
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text || text.length > 10000) return bad('text wajib diisi untuk nexabot_elevenlabs (maks 10000 karakter).')
  const speakerId = String(body.speaker_id || '').trim()
  if (!speakerId || speakerId.length > 200) return bad('speaker_id wajib diisi (dari GET /api/v1/nexabot/voices atau hasil clone).')
  const languageCode = String(body.language_code || 'id-id').trim().toLowerCase()
  if (!/^[a-z]{2,3}-[a-z]{2}$/.test(languageCode)) return bad('language_code harus format seperti id-id atau en-us.')
  const model = String(body.elevenlabs_model || 'eleven_v4').trim()
  if (!(ARKX_API_ELEVENLABS_MODELS as readonly string[]).includes(model)) {
    return bad(`elevenlabs_model harus salah satu: ${ARKX_API_ELEVENLABS_MODELS.join(', ')}.`)
  }
  const num = (key: string, fallback: number, min: number, max: number): number | null => {
    if (body[key] == null) return fallback
    const value = Number(body[key])
    return Number.isFinite(value) && value >= min && value <= max ? value : null
  }
  const style = num('style', 0.35, 0, 1)
  const stability = num('stability', 0.5, 0, 1)
  const similarityBoost = num('similarity_boost', 0.75, 0, 1)
  const speed = num('speed', 1, 0.7, 1.2)
  const pitch = num('pitch', 0, -12, 12)
  if ([style, stability, similarityBoost, speed, pitch].some((v) => v === null)) {
    return bad('style/stability/similarity_boost harus 0-1, speed 0.7-1.2, pitch -12 sampai 12.')
  }
  return good('elevenlabs', {
    text, speaker_id: speakerId, language_code: languageCode, model,
    style, stability, similarity_boost: similarityBoost, speed, pitch,
  })
}

function validateVoiceClone(body: Record<string, unknown>): Validation {
  const unknown = rejectUnknown(body, ['model', 'name', 'gender', 'audio', 'filename'], 'nexabot_voice_clone')
  if (unknown) return bad(unknown)
  const name = String(body.name || '').trim()
  if (name.length < 2 || name.length > 80) return bad('name voice wajib diisi (2-80 karakter).')
  const gender = String(body.gender || '').trim().toLowerCase()
  if (!['female', 'male'].includes(gender)) return bad('gender harus female atau male.')
  const audio = typeof body.audio === 'string' ? body.audio.trim() : ''
  const match = /^data:(audio\/(?:wav|x-wav|mpeg|mp3|mp4|x-m4a|m4a));base64,([a-z0-9+/=\s]+)$/i.exec(audio)
  if (!match) return bad('audio harus base64 data URI wav/mp3/m4a (sample 15-60 detik, maks 10 MB).')
  if (audio.length > 14_000_000) return bad('audio terlalu besar (maks 10 MB sebelum base64).')
  const filename = String(body.filename || 'sample.wav').trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'sample.wav'
  return good('voice_clone', { name, gender, audio, filename })
}

export function validateNexabotPayload(
  modelId: string,
  raw: unknown,
  opsi: { maksPromptOmniFlash?: number } = {},
): Validation {
  const body = bodyObject(raw)
  if (!body) return bad('Body generate tidak valid.')
  switch (modelId) {
    case 'omni_flash': return validateOmniFlash(body, opsi.maksPromptOmniFlash)
    case 'omni_lama': return validateOmniLama(body)
    case 'nexabot_image': return validateImage(body)
    case 'nexabot_gpt_image': return validateGptImage(body)
    case 'nexabot_music': return validateMusic(body)
    case 'nexabot_tts': return validateTts(body)
    case 'nexabot_elevenlabs': return validateElevenLabs(body)
    case 'nexabot_voice_clone': return validateVoiceClone(body)
    default: return bad(`Model ${modelId} bukan fitur ARKX Nxbot.`)
  }
}

/** Kompatibilitas pemanggil lama. */
export function validateOmniFlashPayload(
  raw: unknown,
  opsi: { maksPrompt?: number } = {},
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const result = validateNexabotPayload('omni_flash', raw, { maksPromptOmniFlash: opsi.maksPrompt })
  if (result.ok) return { ok: true, payload: result.value.payload }
  return { ok: false, error: (result as { error: string }).error }
}

// ── Submit ──────────────────────────────────────────────────────────────────
export type NexabotSubmitResult =
  | {
      ok: true
      upstreamTaskId: string
      accountId: string
      upstreamKind: NexabotUpstreamKind
      completed?: boolean
      resultUrl?: string
      resultData?: Record<string, unknown>
    }
  | {
      ok: false
      status: number
      code: string
      error: string
      retryAfterSeconds?: number
      /**
       * True bila submit MUNGKIN sudah diterima upstream (timeout/koneksi
       * putus, 5xx/408, atau 2xx tak dikenal tanpa id/hasil): pemanggil
       * TIDAK boleh refund langsung dan tidak boleh mencoba kandidat lain,
       * task tetap processing sampai poll/reaper memutuskan.
       */
      ambiguous?: boolean
    }

function safeUpstreamMessage(data: any, fallback: string): string {
  const message = String(data?.error || data?.message || data?.job?.error?.message || data?.job?.error || '').trim()
  if (!message || /saldo|balance|api key|cookie|kredit|unauthorized|telegram/i.test(message)) return fallback
  return message.slice(0, 300)
}

interface UpstreamRequest {
  url: string
  body: string | FormData
  contentType?: string
  action: 'generate' | 'submit' | 'gpt-image' | 'image'
  kind: NexabotUpstreamKind
}

function requestFor(candidate: Candidate, validated: ValidatedNexabot): UpstreamRequest | null {
  const base = nexabotBase()
  const p = validated.payload
  if (validated.kind === 'job') {
    const body: Record<string, unknown> = { ...p }
    const upstreamModel = String(body._upstreamModel || '')
    delete body._upstreamModel
    if (upstreamModel) {
      // Jalur web memakai id internal, jalur API id API (omni_lama).
      body.model = candidate.kind === 'cookie'
        ? (nexabotWebModelId(upstreamModel) ?? upstreamModel)
        : upstreamModel
    }
    return {
      url: `${base}${candidate.kind === 'cookie' ? '/api/v1/generate' : '/api/v1/api'}`,
      body: JSON.stringify(body),
      contentType: 'application/json',
      action: candidate.kind === 'cookie' ? 'generate' : 'submit',
      kind: 'job',
    }
  }
  if (validated.kind === 'gpt_image') {
    return {
      url: `${base}/api/v1/gpt-image`,
      body: JSON.stringify(p),
      contentType: 'application/json',
      action: 'gpt-image',
      kind: 'gpt_image',
    }
  }
  if (validated.kind === 'image_sync') {
    if (candidate.kind === 'api-key') {
      const refsApi = Array.isArray(p.reference_images) ? p.reference_images : []
      const bodyApi = refsApi.length ? { ...p, images: refsApi, refs: refsApi, references: refsApi } : p
      return {
        url: `${base}/api/v1/image`,
        body: JSON.stringify(bodyApi),
        contentType: 'application/json',
        action: 'image',
        kind: 'image_sync',
      }
    }
    // Endpoint sinkron hanya menerima API key; sesi cookie memakai jalur job
    // mode=img yang sama dengan member (menghormati Unlimited). Referensi URL
    // https tidak bisa diteruskan jalur ini.
    const refs = Array.isArray(p.reference_images) ? (p.reference_images as string[]) : []
    // Edit GPT/MAI via cookie job mengabaikan referensi; hanya API key.
    if (refs.length && /^(gpt_image|mai_image)/i.test(String(p.model || ''))) return null
    if (refs.some((r) => !r.startsWith('data:'))) return null
    const aspectText = String(p.aspect || '')
    const sizeText = String(p.image_size || '')
    const aspect = /^(1:1|4:5|5:4|square|square_hd|portrait_4_3|landscape_4_3)$/.test(aspectText || sizeText)
      ? 1
      : /^(9:16|3:4|2:3|1:4|1:8|portrait_16_9)$/.test(aspectText || sizeText) ? 5 : 2
    const body: Record<string, unknown> = {
      mode: 'img',
      prompt: p.prompt,
      model: p.model,
      aspect,
    }
    if (refs.length) {
      body.media = refs
      body.images = refs
      body.refs = refs
      body.reference_images = refs
      body.references = refs
    }
    return {
      url: `${base}/api/v1/generate`,
      body: JSON.stringify(body),
      contentType: 'application/json',
      action: 'generate',
      kind: 'job',
    }
  }
  if (validated.kind === 'elevenlabs') {
    if (candidate.kind === 'api-key') {
      return {
        url: `${base}/api/v1/voice`,
        body: JSON.stringify({
          mode: 'natural',
          text: p.text,
          voice_id: p.speaker_id,
          language: String(p.language_code).split('-')[0].toLowerCase() || 'id',
          model: 'eleven_multilingual_v2',
          speed: p.speed,
        }),
        contentType: 'application/json',
        action: 'submit',
        kind: 'elevenlabs',
      }
    }
    return {
      url: `${base}/api/generators/voice`,
      body: JSON.stringify({
        text: p.text,
        speakerId: p.speaker_id,
        languageCode: p.language_code,
        model: p.model,
        style: p.style,
        stability: p.stability,
        similarityBoost: p.similarity_boost,
        speed: p.speed,
        pitch: p.pitch,
      }),
      contentType: 'application/json',
      action: 'submit',
      kind: 'elevenlabs',
    }
  }
  // voice_clone: multipart dari data URI; field file (API) vs files (web).
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(String(p.audio || ''))
  if (!match) return null
  const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64')
  const form = new FormData()
  form.append(
    candidate.kind === 'api-key' ? 'file' : 'files',
    new Blob([bytes], { type: match[1] }),
    String(p.filename || 'sample.wav'),
  )
  form.append('name', String(p.name || ''))
  form.append('gender', String(p.gender || ''))
  return {
    url: `${base}${candidate.kind === 'api-key' ? '/api/v1/voice/clone' : '/api/generators/voice/clone'}`,
    body: form,
    action: 'submit',
    kind: 'voice_clone',
  }
}

function voiceIdOf(v: any): string {
  if (!v || typeof v !== 'object') return ''
  for (const k of [v.id, v.voiceId, v.voice_id, v.speakerId, v.speaker_id, v.voice]) {
    if (k && String(k).trim()) return String(k).trim()
  }
  const name = String(v.name || '').trim()
  if (name && !name.includes(' ') && /^[A-Za-z0-9_-]{16,}$/.test(name)) return name
  return ''
}

export function parseSubmitSuccess(
  kind: NexabotUpstreamKind,
  data: any,
  candidate: Candidate,
  klaim?: LaneClaim | null,
): NexabotSubmitResult | null {
  if (kind === 'job' || kind === 'gpt_image') {
    const jobId = data?.job_id ?? data?.id ?? data?.task_id ?? data?.job?.id
    if (!jobId) {
      // Respons sinkron tanpa job_id tetapi membawa URL hasil (bentuk nyata
      // Natural TTS di jalur browser VoiceOver: downloadUrl tanpa jobId —
      // src/lib/nexabot.ts submitNexabotNaturalTtsResult). Itu hasil yang
      // sudah jadi, bukan submit ambigu: terima sebagai completed supaya
      // pemanggil (nexabotNaturalTts) langsung mengunduh URL-nya. 2xx tanpa
      // job_id DAN tanpa URL hasil tetap ambigu (return null di bawah) —
      // penerimaan job-nya memang tidak terbukti.
      const urlSinkron = String(
        data?.download_url || data?.result_url || data?.downloadUrl || data?.resultUrl ||
        data?.job?.download_url || data?.job?.result_url || data?.job?.downloadUrl || data?.job?.resultUrl ||
        data?.result?.download_url || data?.result?.result_url || data?.result?.downloadUrl || data?.result?.resultUrl ||
        '',
      ).trim()
      if (/^https?:\/\//i.test(urlSinkron)) {
        return {
          ok: true, upstreamTaskId: '', accountId: candidate.account.id, upstreamKind: kind,
          completed: true, resultUrl: urlSinkron,
        }
      }
      return null
    }
    const est = Number(data?.est_seconds ?? data?.job?.est_seconds)
    const estSeconds = Number.isFinite(est) && est > 0 ? est : null
    // DB otoritas latch antar-proses; in-memory hanya cermin proses ini.
    // Tanpa klaim (pemanggil lama/test) perilaku in-memory dipertahankan.
    if (!klaim || markLaneRunning(klaim, String(jobId), { estSeconds })) {
      markNexabotJobRunning(candidate.laneKey, String(jobId), { estSeconds })
    } else {
      console.warn(`[nexabot] klaim lane job ${String(jobId).slice(0, 16)} gagal CAS running — lease reservasi kedaluwarsa di tengah submit`)
    }
    return { ok: true, upstreamTaskId: String(jobId), accountId: candidate.account.id, upstreamKind: kind }
  }
  if (kind === 'image_sync') {
    const url = String(data?.url || '').trim()
    if (!/^https?:\/\//i.test(url)) return null
    return {
      ok: true, upstreamTaskId: '', accountId: candidate.account.id, upstreamKind: kind,
      completed: true, resultUrl: url,
      resultData: { image_model: String(data?.model || '') || undefined },
    }
  }
  if (kind === 'elevenlabs') {
    const hasil = data?.result || data
    const url = String(hasil?.audioUrl || hasil?.audio_url || hasil?.url || '').trim()
    if (!url) return null
    const rawTimestamps = hasil?.timestamps ?? data?.timestamps
    const timestamps = Array.isArray(rawTimestamps)
      ? rawTimestamps
          .filter((t: any) => t && typeof t === 'object')
          .slice(0, 2000)
          .map((t: any) => ({
            text: String(t.text ?? t.word ?? ''),
            start: Number(t.start ?? t.start_time ?? t.startTime),
            ...(t.end ?? t.end_time ?? t.endTime) != null
              ? { end: Number(t.end ?? t.end_time ?? t.endTime) }
              : {},
          }))
          .filter((t: any) => t.text && Number.isFinite(t.start))
      : []
    const absolute = /^https?:\/\//i.test(url)
    return {
      ok: true, upstreamTaskId: '', accountId: candidate.account.id, upstreamKind: kind,
      completed: true,
      resultUrl: absolute ? url : '',
      resultData: {
        voice_id: String(hasil?.voice_id || hasil?.voiceId || data?.voice_id || data?.voiceId || '') || undefined,
        timestamps,
        ...(absolute ? {} : { _internal_result_path: url.startsWith('/') ? url : `/${url}` }),
      },
    }
  }
  const voice = data?.voice || data?.data?.voice || data
  const voiceId = voiceIdOf(voice)
  if (!voiceId) return null
  return {
    ok: true, upstreamTaskId: '', accountId: candidate.account.id, upstreamKind: kind,
    completed: true, resultUrl: '',
    resultData: {
      voice_id: voiceId,
      name: String(voice?.displayName || voice?.display_name || voice?.label || '').trim() || undefined,
      provider: String(voice?.provider || 'ElevenLabs'),
    },
  }
}

export async function submitNexabotFeature(
  validatedInput: ValidatedNexabot,
  opts: { cookieOnly?: boolean } = {},
): Promise<NexabotSubmitResult> {
  let validated = validatedInput
  if (validated.kind === 'job' && validated.payload.mode === 'r2v') {
    try {
      validated = { ...validated, payload: await siapkanPayloadOmniR2v(validated.payload) }
    } catch (e: any) {
      return {
        ok: false, status: 400, code: 'INVALID_REFERENCE_VIDEO',
        error: e?.message || 'Video referensi tidak valid. Saldo direfund.',
      }
    }
  }
  const list = candidates(validated.kind === 'image_sync', { ...opts, skipRejectedCookies: true, rotate: true })
  if (list.length === 0) {
    logNexabotAkunKosong(!!opts.cookieOnly)
    if (opts.cookieOnly && serverAccounts().some((a) => a.cookie)) {
      // Ada cookie tapi semuanya sedang ditandai ditolak (30 menit).
      return { ok: false, status: 503, code: 'SESSION_COOKIE_REJECTED', error: 'Session cookie ARKX Nxbot ditolak/kedaluwarsa — login ulang di nexabot.id lalu perbarui cookie sesi di Admin. Saldo direfund.' }
    }
    return opts.cookieOnly
      ? { ok: false, status: 503, code: 'SESSION_UNAVAILABLE', error: 'Session cookie ARKX Nxbot server belum diatur admin — bulk tidak bisa jalan tanpa fallback API key. Saldo direfund.' }
      : { ok: false, status: 503, code: 'MODEL_UNAVAILABLE', error: 'Fitur ARKX Nxbot sedang tidak tersedia. Saldo direfund.' }
  }
  let lastBusyRetry = 15
  let sawBusy = false
  let sawAuthReject = false
  let sawUnsupported = false
  let sawStockEmpty = false
  let rejected: { error: string } | null = null

  for (const candidate of list) {
    const request = requestFor(candidate, validated)
    if (!request) {
      sawUnsupported = true
      continue
    }
    const sibukAwal = laneBusyDb(candidate)
    if (sibukAwal.busy) {
      sawBusy = true
      lastBusyRetry = Math.min(lastBusyRetry, sibukAwal.retryAfterSeconds)
      continue
    }
    const slot = await acquireNexabotSubmitSlot(candidate.laneKey, getNexabotSubmitQueueConfig())
    if (!slot) {
      sawBusy = true
      continue
    }
    // Klaim lane DB atomik SEBELUM submit: inilah arbiter antar-proses
    // (api relay vs worker Animasi/Dracin/TTS/bulk/ARKX-API). Kalah klaim =
    // kandidat ini sibuk, coba akun berikutnya — bukan menembak upstream.
    // Lease > timeout aksi + buffer (image 300s, submit 180s) dan
    // di-heartbeat selama submit berjalan.
    const leaseMs = laneLeaseMsForAction(request.action)
    let klaim: LaneClaim | null = null
    let klaimBeres = false
    let stopHeartbeat: (() => void) | null = null
    try {
      let hasilKlaim
      try {
        hasilKlaim = tryClaimLane(candidate, { ownerKind: 'arkx-nexabot', leaseMs })
      } catch {
        hasilKlaim = { ok: false as const, busy: laneBusyDb(candidate) }
      }
      if (!hasilKlaim.ok) {
        sawBusy = true
        lastBusyRetry = Math.min(lastBusyRetry, hasilKlaim.busy.retryAfterSeconds || 15)
        continue
      }
      klaim = hasilKlaim.claim
      stopHeartbeat = startLaneHeartbeat(klaim, leaseMs)
      const tahanAmbigu = () => {
        // Submit ambigu: tahan klaim running-unknown lease idle 2 menit,
        // jangan bebaskan lane untuk submit berikutnya.
        if (klaim) holdLaneUnknown(klaim)
        klaimBeres = true
      }
      let response: Response
      let text: string
      try {
        const result = await fetchNexabotUpstream(request.url, {
          method: 'POST',
          headers: {
            ...headersFor(candidate),
            ...(request.contentType ? { 'Content-Type': request.contentType } : {}),
            Accept: 'application/json',
          },
          body: request.body,
        }, { action: request.action })
        response = result.response
        text = await response.text()
      } catch {
        // Timeout/koneksi putus sesudah request terkirim: job mungkin sudah
        // terbentuk di upstream. Ambiguous — jangan refund, jangan coba
        // kandidat lain (bisa dobel job), task tetap processing.
        tahanAmbigu()
        return {
          ok: false, status: 502, code: 'SUBMIT_AMBIGUOUS', ambiguous: true,
          error: 'Submit ke mesin ARKX Nxbot belum terkonfirmasi (koneksi terputus). Task tetap diproses; saldo belum direfund dan akan direfund otomatis bila task tidak selesai.',
        }
      }
      let data: any = null
      try { data = JSON.parse(text) } catch { /* body bukan JSON */ }
      // Stok kredit/kuota akun ini habis → sebut jelas di log (bukan hanya
      // error upstream mentah). 429 tetap dianggap sibuk, bukan stok kosong.
      // Akun yang kosong TIDAK boleh menggagalkan submit: lanjut ke kandidat
      // berikutnya (kasus nyata batch Drama Cina 8, 16 Des 2026 — scene
      // 4–6 gagal di akun 402 padahal akun unlimited lain tersedia).
      if (response.status === 402 || isNexabotStockEmptyText(text)) {
        logNexabotKreditKosong(candidate.account.label, `${response.status} ${text}`)
        sawStockEmpty = true
        continue
      }
      if (response.status >= 200 && response.status < 300 && data?.ok !== false) {
        if (candidate.kind === 'cookie') bersihkanTandaCookie(candidate.account.id, candidate.secret)
        const parsed = parseSubmitSuccess(request.kind, data, candidate, klaim)
        if (parsed) {
          // Job async: klaim sudah jadi running di parseSubmitSuccess.
          // Hasil sinkron completed: tidak ada job yang menahan lane.
          if (parsed.ok && parsed.completed) releaseLane(klaim)
          klaimBeres = true
          return parsed
        }
        // 2xx tapi bentuk tak dikenal / tanpa id-hasil: mungkin diterima.
        tahanAmbigu()
        return {
          ok: false, status: 502, code: 'SUBMIT_AMBIGUOUS', ambiguous: true,
          error: 'Respons mesin ARKX Nxbot tidak lengkap sehingga penerimaan submit belum terkonfirmasi. Task tetap diproses; saldo belum direfund dan akan direfund otomatis bila task tidak selesai.',
        }
      }
      if (/belum dikonfigurasi|voice engine belum tersedia/i.test(text)) {
        // Penolakan konfigurasi eksplisit (mis. jalur web clone voice menjawab
        // "Clone voice belum dikonfigurasi."): pasti sebelum job dibuat walau
        // statusnya 5xx, jadi kandidat/jalur berikutnya aman dicoba — endpoint
        // API resmi clone voice bisa saja terkonfigurasi.
        rejected = {
          error: safeUpstreamMessage(data, 'Generate ARKX Nxbot ditolak mesin render. Saldo direfund.'),
        }
        continue
      }
      if (response.status >= 500 || response.status === 408) {
        // 5xx/408 bisa terjadi sesudah job dibuat: ambiguous, berhenti di sini.
        tahanAmbigu()
        return {
          ok: false, status: 502, code: 'SUBMIT_AMBIGUOUS', ambiguous: true,
          error: 'Mesin ARKX Nxbot mengembalikan error server sehingga penerimaan submit belum terkonfirmasi. Task tetap diproses; saldo belum direfund dan akan direfund otomatis bila task tidak selesai.',
        }
      }
      if (response.status === 429 || isNexabotUpstreamBusyText(text)) {
        cooldownLane(candidate, undefined, { token: klaim.token, ownerKind: 'arkx-nexabot' })
        markNexabotLaneCooldown(candidate.laneKey)
        klaimBeres = true
        sawBusy = true
        continue
      }
      if (response.status === 401 || response.status === 403) {
        sawAuthReject = true
        // Hanya cookie sesi yang ditandai kedaluwarsa; penolakan API key
        // bukan sesi mati. Tanda 30 menit + notifikasi admin sekali.
        if (candidate.kind === 'cookie') tandaiCookieDitolak(candidate.account, candidate.secret)
        continue
      }
      // Sisa 4xx / ok:false eksplisit = penolakan pasti sebelum job dibuat
      // UNTUK akun ini. Coba kandidat lain dulu — penolakan bisa spesifik
      // akun/jalur (mode, kuota, cooldown terselubung); hanya bila semua
      // kandidat menolak, vonisnya penolakan generate di bawah.
      rejected = {
        error: safeUpstreamMessage(data, 'Generate ARKX Nxbot ditolak mesin render. Saldo direfund.'),
      }
      continue
    } finally {
      stopHeartbeat?.()
      // Cabang yang belum settle = penolakan pasti sebelum job dibuat
      // (402/stok, belum dikonfigurasi, 401/403, 4xx lain): bebaskan klaim
      // supaya kandidat/proses berikutnya tidak tertahan reservasi yatim.
      if (klaim && !klaimBeres) releaseLane(klaim)
      slot.release()
    }
  }

  if (rejected) {
    return { ok: false, status: 502, code: 'GENERATE_REJECTED', error: rejected.error }
  }
  if (sawBusy) {
    logNexabotSemuaSibuk(list.length)
    return {
      ok: false, status: 429, code: 'MODEL_BUSY',
      error: 'Semua jalur ARKX Nxbot sedang menjalankan generate lain. Saldo direfund; coba lagi sebentar lagi.',
      retryAfterSeconds: lastBusyRetry,
    }
  }
  if (sawStockEmpty) {
    return {
      ok: false, status: 503, code: 'MODEL_UNAVAILABLE',
      error: 'Semua akun ARKX Nxbot server kehabisan kredit — admin perlu top up akun. Saldo direfund.',
    }
  }
  if (opts.cookieOnly && sawAuthReject) {
    return {
      ok: false, status: 503, code: 'SESSION_COOKIE_REJECTED',
      error: 'Session cookie ARKX Nxbot ditolak/kedaluwarsa — login ulang di nexabot.id lalu perbarui cookie sesi di Admin. Saldo direfund.',
    }
  }
  if (sawAuthReject || sawUnsupported) {
    return opts.cookieOnly
      ? { ok: false, status: 503, code: 'SESSION_UNAVAILABLE', error: 'Session cookie ARKX Nxbot server tidak tersedia untuk generate ini. Saldo direfund.' }
      : { ok: false, status: 503, code: 'MODEL_UNAVAILABLE', error: 'Fitur ARKX Nxbot sedang tidak tersedia. Saldo direfund.' }
  }
  return { ok: false, status: 502, code: 'GENERATE_REJECTED', error: 'Generate ARKX Nxbot ditolak mesin render. Saldo direfund.' }
}

export async function submitNexabotOmni(payload: Record<string, unknown>): Promise<NexabotSubmitResult> {
  return submitNexabotFeature({ kind: 'job', payload })
}

/**
 * Submit Omni khusus session cookie (bulk Affiliate Automation):
 * hanya kredensial cookie sesi akun ARKX Nxbot di pool server yang dicoba
 * (endpoint web /api/v1/generate, menghormati paket Unlimited). API key
 * tidak pernah dipakai sebagai fallback — kalau semua cookie ditolak,
 * hasilnya gagal eksplisit supaya antrean me-refund dan admin memperbarui
 * cookie, bukan diam-diam memotong kredit pay-as-you-go.
 */
export async function submitNexabotOmniSession(payload: Record<string, unknown>): Promise<NexabotSubmitResult> {
  return submitNexabotFeature({ kind: 'job', payload }, { cookieOnly: true })
}

function candidateForAccount(accountId: string, opts: { cookieOnly?: boolean } = {}): Candidate[] {
  const list = candidates(false, opts)
  const own = list.filter((c) => c.account.id === accountId)
  return own.length ? [...own, ...list.filter((c) => c.account.id !== accountId)] : list
}

export type NexabotStatusResult =
  | { state: 'processing' }
  | { state: 'success'; resultUrl: string }
  | { state: 'failed'; error: string }
  | { state: 'unknown'; error: string; httpStatus?: number; jobHilang?: boolean }

/**
 * Poll status job upstream dengan afinitas akun pembuat job.
 *
 * Insiden dracin 28 Des 2026 15:56 WIB Scene 1+3: "Status tidak bisa
 * dibaca 12x berturut-turut" tanpa sebab apa pun. Dulu semua kegagalan
 * poll ditelan jadi { state: 'unknown' } polos: timeout/koneksi dan
 * 429/5xx langsung menyerah pada kandidat pertama, 401/403/404 lanjut
 * kandidat lain lalu hilang tanpa jejak, body non-JSON dan ok:false
 * sama bisunya. Akibatnya tidak bisa dibedakan cookie pembuat ditolak,
 * job dibuat akun lain, job benar hilang (404/410), rate limit, atau
 * upstream 5xx — dan worker memvonis error hanya dari hitungan 12x.
 *
 * Sekarang: kandidat akun pembuat tetap pertama, kandidat lain tetap
 * dicoba (afinitas basi/salah akun masih bisa menemukan job), sebab
 * HTTP persis per kandidat dicatat dan sebab akun pembuat yang
 * dikembalikan. jobHilang hanya true bila akun pembuat menjawab
 * 404/410 (atau ok:false "tidak ditemukan") dan tidak ada kandidat
 * yang menjawab gangguan sesaat (429/5xx/timeout/non-JSON) — pemanggil
 * tetap memberi jendela tenggang sebelum vonis terminal, karena job
 * yang baru disubmit bisa belum tereplikasi di endpoint status.
 * Kredensial tidak pernah masuk pesan/log.
 */
export async function fetchNexabotStatus(
  kind: string,
  upstreamTaskId: string,
  accountId: string,
  opts: { cookieOnly?: boolean } = {},
): Promise<NexabotStatusResult> {
  const isGpt = kind === 'gpt_image'
  const daftar = candidateForAccount(accountId, opts)
  const adaAkunPembuat = daftar.some((c) => c.account.id === accountId)
  interface SebabPoll { pesan: string; httpStatus?: number; sendiri: boolean; hilang: boolean; sesaat: boolean }
  const sebab: SebabPoll[] = []
  const catat = (candidate: Candidate, pesan: string, httpStatus?: number, hilang = false, sesaat = false) => {
    sebab.push({ pesan, httpStatus, sendiri: candidate.account.id === accountId, hilang, sesaat })
  }
  for (const candidate of daftar) {
    let response: Response
    let text: string
    try {
      const result = await fetchNexabotUpstream(
        isGpt
          ? `${nexabotBase()}/api/v1/gpt-image/${encodeURIComponent(upstreamTaskId)}`
          : `${nexabotBase()}/api/v1/jobs/${encodeURIComponent(upstreamTaskId)}`,
        { method: 'GET', headers: { ...headersFor(candidate), Accept: 'application/json' } },
        { action: 'job' },
      )
      response = result.response
      text = await result.response.text()
    } catch (e: any) {
      // Timeout/koneksi kandidat pertama bukan vonis: kandidat lain
      // (atau poll berikutnya) masih bisa membaca job yang sama.
      catat(candidate, `poll status job gagal koneksi/timeout: ${String(e?.message || e).slice(0, 140)}`, undefined, false, true)
      continue
    }
    let data: any = null
    try { data = JSON.parse(text) } catch { /* ditangani per status di bawah */ }
    const pesanUpstream = safeUpstreamMessage(data, '')
    if (response.status === 404 || response.status === 410) {
      catat(candidate, `poll status job HTTP ${response.status}${pesanUpstream ? `: ${pesanUpstream}` : ' (job tidak ditemukan di akun ini)'}`, response.status, true)
      continue
    }
    if (response.status === 401 || response.status === 403) {
      // Cookie akun pembuat ditolak = sesi kedaluwarsa; tandai seperti
      // jalur submit supaya admin tahu dan submit baru tidak menembak
      // lane mati. Penolakan akun lain wajar (job bukan miliknya).
      if (candidate.account.id === accountId && candidate.kind === 'cookie') {
        tandaiCookieDitolak(candidate.account, candidate.secret)
      }
      catat(candidate, `poll status job HTTP ${response.status} (sesi/akun ini ditolak upstream)`, response.status)
      continue
    }
    if (!response.ok) {
      catat(candidate, `poll status job HTTP ${response.status}${pesanUpstream ? `: ${pesanUpstream}` : ''}`, response.status, false, true)
      continue
    }
    if (!data || typeof data !== 'object') {
      catat(candidate, `poll status job HTTP ${response.status} tetapi body bukan JSON`, response.status, false, true)
      continue
    }
    if (data?.ok === false) {
      const hilang = /tidak ditemukan|not found|kedaluwarsa|expired|\bgone\b/i.test(pesanUpstream)
      catat(candidate, `poll status job ditolak upstream${pesanUpstream ? `: ${pesanUpstream}` : ''}`, response.status, hilang, !hilang)
      continue
    }
    const job = data?.job ?? data
    const status = String(job?.status || data?.status || '').toLowerCase()
    if (['done', 'completed', 'success', 'succeeded'].includes(status)) {
      finishLaneByJobId(upstreamTaskId); markNexabotJobFinished(upstreamTaskId)
      const imageUrl = Array.isArray(job?.images) ? String(job.images[0]?.url || '') : ''
      const resultUrl = String(
        job?.download_url || job?.video_url || job?.result_url || job?.url || job?.output_url ||
        data?.download_url || data?.video_url || data?.result_url || data?.url || imageUrl || '',
      ).trim()
      return { state: 'success', resultUrl: /^https?:\/\//i.test(resultUrl) ? resultUrl : '' }
    }
    // Kuota habis saat status masih queued/processing (insiden #2187
    // PROCESSING 17m53s): gagalkan sekarang, jangan ditahan menit-menitan.
    const teksGalat = String(job?.error || job?.message || job?.detail || data?.error || data?.message || '')
    if (teksGalat && isNexabotStockEmptyText(teksGalat)) {
      finishLaneByJobId(upstreamTaskId); markNexabotJobFinished(upstreamTaskId)
      return { state: 'failed', error: teksGalat.slice(0, 200) }
    }
    if (['failed', 'error', 'cancelled', 'canceled', 'completed_with_error', 'quota_exhausted', 'exhausted'].includes(status)) {
      finishLaneByJobId(upstreamTaskId); markNexabotJobFinished(upstreamTaskId)
      return {
        state: 'failed',
        error: safeUpstreamMessage(
          typeof job?.error === 'string' ? { error: job.error } : data,
          'Render ARKX Nxbot gagal. Saldo direfund.',
        ),
      }
    }
    if (!status) {
      // 200 tanpa status: bentuk respons berubah, bukan bukti render
      // berjalan. Catat sebabnya, jangan pura-pura processing.
      catat(candidate, `poll status job HTTP ${response.status} tanpa field status`, response.status, false, true)
      continue
    }
    ensureLaneRunning(candidate, upstreamTaskId, { ownerKind: 'arkx-nexabot' })
    touchNexabotJob(upstreamTaskId)
    return { state: 'processing' }
  }
  // Job mungkin tetap hidup walau status tidak terbaca: tahan lane-nya
  // supaya submit lain tidak menembak akun yang sama di tengah render.
  heartbeatLaneByJobId(upstreamTaskId)
  touchNexabotJob(upstreamTaskId)
  const utama = sebab.find((x) => x.sendiri) ?? sebab[0]
  const jobHilang = !!utama?.hilang && !sebab.some((x) => x.sesaat)
  const pesan = !adaAkunPembuat
    ? `akun pembuat job (${accountId || 'tidak tercatat'}) tidak ada lagi di pool sesi server${utama ? `; ${utama.pesan}` : ''}`
    : utama?.pesan || 'tidak ada sesi server yang bisa membaca status job'
  return { state: 'unknown', error: pesan.slice(0, 240), httpStatus: utama?.httpStatus, jobHilang }
}

export async function fetchNexabotOmniStatus(upstreamTaskId: string, accountId: string) {
  return fetchNexabotStatus('job', upstreamTaskId, accountId)
}

/** Poll status khusus session cookie — pasangan submitNexabotOmniSession. */
export async function fetchNexabotOmniStatusSession(upstreamTaskId: string, accountId: string) {
  return fetchNexabotStatus('job', upstreamTaskId, accountId, { cookieOnly: true })
}

/** Respons unduhan upstream (streaming) untuk diteruskan ke reseller. */
export async function fetchNexabotDownload(
  kind: string,
  upstreamTaskId: string,
  accountId: string,
  internalPath = '',
  opts: { cookieOnly?: boolean; timeoutMs?: number; attempts?: number; onHttpStatus?: (status: number) => void } = {},
): Promise<Response | null> {
  for (const candidate of candidateForAccount(accountId, opts)) {
    const url = internalPath
      ? `${nexabotBase()}${internalPath.startsWith('/') ? internalPath : `/${internalPath}`}`
      : kind === 'gpt_image'
        ? `${nexabotBase()}/api/v1/gpt-image/${encodeURIComponent(upstreamTaskId)}/download?index=0`
        : kind === 'veo'
          ? `${nexabotBase()}/api/v1/veo/jobs/${encodeURIComponent(upstreamTaskId)}/download`
          : `${nexabotBase()}/api/v1/jobs/${encodeURIComponent(upstreamTaskId)}/download`
    try {
      const { response } = await fetchNexabotUpstream(
        url,
        { method: 'GET', headers: { ...headersFor(candidate), Accept: '*/*' }, redirect: 'follow' },
        // Pemanggil berbudget (finalisasi scene) boleh membatasi timeout
        // + percobaan header unduhan; default policy download 180s x3
        // terlalu longgar untuk budget finalisasi dan percobaan ulangnya
        // menelan sisa waktu sebelum body sempat dibaca.
        {
          action: 'download',
          policy: {
            ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
            ...(opts.attempts ? { attempts: opts.attempts } : {}),
          },
        },
      )
      if (response.ok) {
        if (upstreamTaskId) { finishLaneByJobId(upstreamTaskId); markNexabotJobFinished(upstreamTaskId) }
        return response
      }
      opts.onHttpStatus?.(response.status)
      try { await response.body?.cancel() } catch { /* abaikan */ }
      // Sebab unduh gagal tidak boleh hilang jadi null bisu (insiden
      // dracin Retry gagal diunduh tanpa sebab terlihat): catat statusnya.
      console.warn(`[nexabot] unduh job ${String(upstreamTaskId).slice(0, 16)} HTTP ${response.status} dari kandidat ${candidate.account.id}`)
      if (![401, 403, 404].includes(response.status)) return null
    } catch (e: any) {
      console.warn(`[nexabot] unduh job ${String(upstreamTaskId).slice(0, 16)} gagal koneksi: ${String(e?.message || e).slice(0, 120)}`)
      return null
    }
  }
  return null
}

export async function fetchNexabotOmniDownload(upstreamTaskId: string, accountId: string) {
  return fetchNexabotDownload('job', upstreamTaskId, accountId)
}

/** Unduh hasil khusus session cookie — pasangan submitNexabotOmniSession. */
export async function fetchNexabotOmniDownloadSession(
  upstreamTaskId: string,
  accountId: string,
  opts: { timeoutMs?: number; attempts?: number; onHttpStatus?: (status: number) => void } = {},
) {
  return fetchNexabotDownload('job', upstreamTaskId, accountId, '', { cookieOnly: true, ...opts })
}

/** Unduh hasil Veo 3.1 khusus session cookie — dipakai finalisasi server
 *  antrean (jalur `/api/v1/veo/jobs/:id/download` berbeda dari Omni). */
export async function fetchNexabotVeoDownloadSession(upstreamTaskId: string, accountId: string) {
  return fetchNexabotDownload('veo', upstreamTaskId, accountId, '', { cookieOnly: true })
}

// ── Daftar / hapus voice ────────────────────────────────────────────────────
export interface NexabotVoiceItem {
  id: string
  name: string
  provider: string
  gender?: string
  languages?: string[]
  isCloned?: boolean
}

export async function listNexabotVoices(): Promise<NexabotVoiceItem[] | null> {
  for (const candidate of candidates()) {
    const url = candidate.kind === 'cookie'
      ? `${nexabotBase()}/api/generators/voices`
      : `${nexabotBase()}/api/v1/voices`
    try {
      const { response } = await fetchNexabotUpstream(
        url,
        { method: 'GET', headers: { ...headersFor(candidate), Accept: 'application/json' } },
        { action: 'job' },
      )
      const text = await response.text()
      if (!response.ok) continue
      const data = JSON.parse(text)
      const list = Array.isArray(data?.voices) ? data.voices : Array.isArray(data) ? data : null
      if (!list) continue
      return list
        .map((v: any): NexabotVoiceItem => ({
          id: voiceIdOf(v),
          name: String(v?.displayName || v?.display_name || v?.label || v?.title || v?.name || '').trim(),
          provider: String(v?.provider || 'ElevenLabs'),
          ...(v?.gender ? { gender: String(v.gender) } : {}),
          ...(Array.isArray(v?.languages) ? { languages: v.languages.map(String) } : {}),
          ...(typeof v?.isCloned === 'boolean' ? { isCloned: v.isCloned } : {}),
        }))
        .filter((v: NexabotVoiceItem) => v.id && v.name)
    } catch {
      continue
    }
  }
  return null
}

export async function deleteNexabotVoiceUpstream(voiceId: string): Promise<boolean> {
  for (const candidate of candidates()) {
    try {
      const { response } = await fetchNexabotUpstream(
        `${nexabotBase()}/api/generators/voices/${encodeURIComponent(voiceId)}`,
        { method: 'DELETE', headers: { ...headersFor(candidate), Accept: 'application/json' } },
        { action: 'job' },
      )
      const text = await response.text().catch(() => '')
      if (response.ok) {
        try {
          const data = JSON.parse(text)
          if (data?.ok === false) continue
        } catch { /* body kosong/non-JSON tetap sukses */ }
        return true
      }
      if (![401, 403, 404].includes(response.status)) return false
    } catch {
      return false
    }
  }
  return false
}
