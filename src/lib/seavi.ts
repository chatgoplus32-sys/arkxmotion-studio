// ARKX SV labs REST API client — api.seavilabs.site via relay /api/public/seavi
// Kontrak terverifikasi dari docs resmi + probe nyata (submit 202 → poll progress → result.url).
// Katalog = probe langsung GET /v1/models 22 Nov 2026 (25 model);
// diperbarui 11 Des 2026: seedance25_server10 kembali muncul di /v1/models.
// Audit 20 Des 2026 dari dashboard resmi (27 model Aktif): BARU
// gemini_omni_12_server10, happywan_server19, seedance2_omni_server10
// (masing-masing 2 token); sd2_omni_s15 & kling4_server19 sudah TIDAK
// aktif dan dicabut. Harga token model lama tidak berubah. Catatan:
// GET /v1/models saat audit membalas 524 (origin upstream timeout),
// jadi spek awal model baru dicerminkan dari saudara terdekatnya; lalu
// DIVERIFIKASI ulang dari docs resmi (docs-ai-seavi) di hari yang sama —
// spek model baru + beberapa model lama (seedance25, wan30_prime,
// grok_imagine_s15 multi 1-7, seedance2_multi maks 2, mini_omni maks 8
// video tunggal, wan30_omni video maks 2) disamakan dengan docs.
// Harga token tetap mengikuti dashboard akun (27 Aktif), bukan angka
// generik di docs.
// PERUBAHAN 22 Nov 2026 (hasil probe /v1/models — sinkronisasi penuh):
//   • Seedance 2.5 (seedance25_server19/server10) DICABUT upstream — tidak ada
//     lagi di /v1/models. Yang ada: seedance2_mini_omni_server23, sd2_omni_s15,
//     seedance2_multi_s15 — semuanya durasi maks 15 detik.
//   • TIDAK ADA model dengan durasi 30 detik di /v1/models — kling4_server19 &
//     wan30_prime_server19 durasinya [5,10,15] (bukan 30).
//   • happyhorse11_server23 juga tidak ada lagi di katalog live.
//   • BARU: motion_control_v3_server19_15dtk (1 token), wan30_omni_server23.
// Skema model & batas referensi diprobe langsung dari GET /v1/models.
// Tanpa kunci member, relay bisa memasang kunci server untuk member yang sudah
// top up — lihat providerServerKey.ts.
import { isServerKey, relayAuthHeaders } from './providerServerKey.js'
import { pairPendingCharge, clearResumeCharge } from './pendingCharges'
import { overrideFor } from './effectivePricing.js'
import {
  extractSeaviError,
  sanitizeSeaviErrorText,
  SEAVI_UPSTREAM_GATEWAY_CODE,
} from '../../shared/seaviUpstreamError.js'
const SEAVI_PROXY = '/api/public/seavi'

export interface SeaviModelSpec {
  id: string
  label: string
  category: 'video_generation' | 'image_generation' | 'motion_control' | 'upscaler'
  inputType: string
  tokens: number
  imageMode: 'none' | 'single' | 'multi'
  imageMin?: number
  imageMax?: number
  videoMode: 'none' | 'single' | 'multi'
  videoMax?: number
  /** videoMode 'single' tapi video_url opsional menurut docs (Mini Omni,
   *  HappyWan) — beda dari Motion Control yang videonya wajib. */
  videoOptional?: boolean
  audio?: boolean
  durations?: number[]
  /** Motion Control: batas durasi video referensi upstream
   *  (`max_reference_video_duration` di GET /v1/models, dicek 1 Jan 2027:
   *  S19 = 15 dtk, S10 = 30 dtk). Divalidasi sebelum upload/potong token. */
  maxReferenceVideoDuration?: number
  aspects?: string[] // kosong = parameter aspect_ratio tidak ada di model ini
  promptMax?: number
  promptRequired?: boolean
}

const mc = (id: string, label: string, tokens: number, promptMax: number, maxReferenceVideoDuration: number): SeaviModelSpec => ({
  id,
  label,
  category: 'motion_control',
  inputType: 'image_plus_video',
  tokens,
  imageMode: 'single',
  imageMin: 1,
  imageMax: 1,
  videoMode: 'single',
  videoMax: 1,
  durations: [],
  maxReferenceVideoDuration,
  aspects: [], // MC: tanpa aspect_ratio
  promptMax,
  promptRequired: false,
})

const i2v = (id: string, label: string, tokens: number, durations: number[], aspects: string[], promptMax = 2000): SeaviModelSpec => ({
  id,
  label,
  category: 'video_generation',
  inputType: 'image_to_video',
  tokens,
  imageMode: 'single',
  imageMin: 1,
  imageMax: 1,
  videoMode: 'none',
  durations,
  aspects,
  promptMax,
  promptRequired: true,
})

export const SEAVI_MODELS: Record<string, SeaviModelSpec> = {
  // ── Motion Control (gambar + video referensi) ──
  motion_control_v3_server10_30dtk: mc('motion_control_v3_server10_30dtk', 'Motion Control V3 · Server 10 (30 dtk)', 2, 0, 30),
  // Server 23 MC tidak ada lagi di /v1/models 22 Nov; yang ada versi Server 19.
  motion_control_v3_server19_15dtk: mc('motion_control_v3_server19_15dtk', 'Motion Control V3 · Server 19 (15 dtk)', 1, 0, 15),

  // ── Video generation: image to video ──
  kling3_server10: i2v('kling3_server10', 'Kling 3 · Server 10', 1, [6, 10], ['9:16', '16:9']),
  kling21pro_server10: i2v('kling21pro_server10', 'Kling 2.1 Pro · Server 10', 1, [5, 10], ['9:16', '16:9']),
  // Docs resmi: Grok Imagine S15 = images_to_video 1-7 gambar, prompt ≤5000.
  grok_imagine_s15: {
    id: 'grok_imagine_s15',
    label: 'Grok Imagine · Server 15',
    category: 'video_generation',
    inputType: 'images_to_video',
    tokens: 1,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 7,
    videoMode: 'none',
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '4:3'],
    promptMax: 5000,
    promptRequired: true,
  },
  // Sora 2: i2v — 1 gambar WAJIB (upstream menolak t2v: "Missing required
  // input: image_url") dan TANPA aspect_ratio ("Unsupported parameter:
  // aspect_ratio", terverifikasi 17 Okt 2026) — rasio mengikuti gambar sumber.
  sora2_server10: {
    id: 'sora2_server10',
    label: 'Sora 2 · Server 10',
    category: 'video_generation',
    inputType: 'image_to_video',
    tokens: 1,
    imageMode: 'single',
    videoMode: 'none',
    durations: [5, 10],
    aspects: [],
    promptMax: 2000,
    promptRequired: true,
  },

  // ── Video generation: multi-image / multimodal ──
  seedance2_multi_s15: {
    id: 'seedance2_multi_s15',
    label: 'Seedance 2 Multi · Server 15',
    category: 'video_generation',
    inputType: 'images_to_video',
    tokens: 1,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 2,
    videoMode: 'none',
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '4:3'],
    promptMax: 2000,
    promptRequired: true,
  },
  // ── Seedance 2 (live 22 Nov 2026) — durasi maks 15 detik ──
  // Seedance 2.5 (seedance25_*) sudah DICABUT upstream — tidak ada di /v1/models.
  // seedance2_omni_server10: pengganti sd2_omni_s15 (dashboard 20 Des 2026,
  // 2 token). Spek sesuai docs resmi: multimodal images(1-9)+video opsional
  // (maks 1)+audio opsional → video, prompt ≤5000, durasi 5/10/15.
  seedance2_omni_server10: {
    id: 'seedance2_omni_server10',
    label: 'Seedance 2 Omni · Server 10',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 9,
    videoMode: 'multi',
    videoMax: 1,
    audio: true,
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 5000,
    promptRequired: true,
  },
  // seedance2_mini_omni_server23: docs resmi images(1-8)+video_url opsional
  // (tunggal, tanpa audio) → video, prompt ≤7000, aspect 5 opsi, durasi
  // 5/10/15, 1 token.
  seedance2_mini_omni_server23: {
    id: 'seedance2_mini_omni_server23',
    label: 'Seedance 2 Mini Omni · S23',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 1,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 8,
    videoMode: 'single',
    videoOptional: true,
    videoMax: 1,
    audio: false,
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 7000,
    promptRequired: true,
  },
  // Kembali muncul di GET /v1/models 11 Des 2026 (sebelumnya dicabut).
  seedance25_server10: {
    id: 'seedance25_server10',
    label: 'Seedance 2.5 · Server 10',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 20,
    videoMode: 'multi',
    videoMax: 1,
    audio: true,
    durations: [5, 10, 15, 25, 30],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 20000,
    promptRequired: true,
  },
  wan30_server19: {
    id: 'wan30_server19',
    label: 'Wan 3.0 · Server 19',
    category: 'video_generation',
    inputType: 'image_to_video',
    tokens: 2,
    imageMode: 'single',
    imageMin: 1,
    imageMax: 1,
    videoMode: 'none',
    audio: true,
    durations: [5, 10, 15],
    aspects: [], // Wan 3.0: tanpa aspect_ratio
    promptMax: 1500,
    promptRequired: true,
  },
  gemini_omni_server19: {
    id: 'gemini_omni_server19',
    label: 'Gemini Omni · Server 19',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 9,
    videoMode: 'multi',
    videoMax: 3,
    audio: true,
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 20000,
    promptRequired: true,
  },
  // gemini_omni_12_server10 (dashboard + docs resmi 20 Des 2026, 2 token):
  // Gemini Omni 1.2 — images 1-9, video_urls opsional maks 1 (beda dari
  // Server 19 yang maks 3), audio opsional, durasi 5/10/15.
  gemini_omni_12_server10: {
    id: 'gemini_omni_12_server10',
    label: 'Gemini Omni 1.2 · Server 10',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 9,
    videoMode: 'multi',
    videoMax: 1,
    audio: true,
    durations: [5, 10, 15],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 20000,
    promptRequired: true,
  },

  // ── Model baru 1 Nov 2026 — dua token per generate ──
  // happywan_server19 (dashboard + docs resmi 20 Des 2026, 2 token)
  // menggantikan kling4_server19 yang tidak lagi aktif. Spek docs:
  // multimodal images 1-50 + video_url tunggal opsional + audio opsional,
  // prompt opsional ≤24000, durasi bebas 5/10/15/25/30/40/45.
  happywan_server19: {
    id: 'happywan_server19',
    label: 'HappyWan · Server 19',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 50,
    videoMode: 'single',
    videoOptional: true,
    videoMax: 1,
    audio: true,
    durations: [5, 10, 15, 25, 30, 40, 45],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 24000,
    promptRequired: false,
  },
  wan30_prime_server19: {
    id: 'wan30_prime_server19',
    label: 'Wan 3.0 Prime · Server 19',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 2,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 10,
    videoMode: 'multi',
    videoMax: 1, // upstream 5 Nov 2026: video_urls max_items 1
    audio: true,
    // Docs resmi: durasi [5,10,15,30].
    durations: [5, 10, 15, 30],
    aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
    promptMax: 17000,
    promptRequired: true,
  },
  // ── Model baru 5 Nov 2026 — dua token per generate ──
  // Skema upstream 5 Nov (diprobe langsung): satu gambar wajib, TANPA audio_url,
  // parameter hanya prompt (≤2000) + duration 5/10/15, tanpa aspect_ratio.
  wan3_server23: {
    id: 'wan3_server23',
    label: 'Wan 3.0 · Server 23',
    category: 'video_generation',
    inputType: 'image_to_video',
    tokens: 2,
    imageMode: 'single',
    imageMin: 1,
    imageMax: 1,
    videoMode: 'none',
    durations: [5, 10, 15],
    aspects: [], // keluarga Wan 3.0: tidak menerima aspect_ratio
    promptMax: 2000,
    promptRequired: true,
  },
  // ── Model baru 22 Nov 2026 (probe /v1/models) ──
  // wan30_omni_server23: docs resmi images(1-10) + video_urls opsional
  // maks 2 → video, prompt ≤8000, aspect 9:16/16:9/3:4/4:3, durasi 5/10,
  // 1 token.
  wan30_omni_server23: {
    id: 'wan30_omni_server23',
    label: 'Wan 3.0 Omni · Server 23',
    category: 'video_generation',
    inputType: 'multimodal_to_video',
    tokens: 1,
    imageMode: 'multi',
    imageMin: 1,
    imageMax: 10,
    videoMode: 'multi',
    videoMax: 2,
    audio: false,
    durations: [5, 10],
    aspects: ['9:16', '16:9', '3:4', '4:3'],
    promptMax: 8000,
    promptRequired: true,
  },
  kling25_turbo_server23: {
    id: 'kling25_turbo_server23',
    label: 'Kling 2.5 Turbo · Server 23',
    category: 'video_generation',
    inputType: 'image_to_video',
    tokens: 1,
    imageMode: 'single',
    imageMin: 1,
    imageMax: 1,
    videoMode: 'none',
    durations: [5, 10],
    aspects: [], // upstream: tidak menerima aspect_ratio
    promptMax: 2000,
    promptRequired: true,
  },
}

// ── Image generation (halaman Edit Image) ──
// Input: image_urls referensi WAJIB (semua model image upstream bertipe
// image_to_image dengan min_items 1), output png, 1 token. Generate teks-saja
// ditolak 422 VALIDATION_ERROR, jadi imageMin dikunci 1, bukan opsional.
// Daftar aspek = opsi upstream persis, minus nilai default-nya (auto /
// match_input_image) karena chip "Default" sudah berarti "param tidak dikirim,
// upstream pakai default-nya".
const seaviImage = (id: string, label: string, maxRefs: number, aspects: string[]): SeaviModelSpec => ({
  id,
  label,
  category: 'image_generation',
  inputType: 'image_to_image',
  tokens: 1,
  imageMode: 'multi',
  imageMin: 1,
  imageMax: maxRefs,
  videoMode: 'none',
  aspects,
  promptMax: 2000,
  promptRequired: true,
})

const RATIO_NANO = ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9']
const RATIO_SEEDREAM = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', '3:2', '2:3']

export const SEAVI_IMAGE_MODELS: Record<string, SeaviModelSpec> = {
  // GPT Image 2 juga menerima ukuran piksel eksplisit sampai 4K.
  gpt_image_2_server15: seaviImage('gpt_image_2_server15', 'GPT Image 2 · Server 15', 5, [
    '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16',
    '1024x1024', '1536x1024', '1024x1536', '1536x1152', '1152x1536',
    '2048x2048', '2048x1152', '1152x2048', '3840x2160', '2160x3840',
  ]),
  nano_banana_2_lite_server15: seaviImage('nano_banana_2_lite_server15', 'Nano Banana 2 Lite · Server 15', 10, [
    ...RATIO_NANO, '4:1', '1:4', '8:1', '1:8',
  ]),
  nano_banana_2_server15: seaviImage('nano_banana_2_server15', 'Nano Banana 2 · Server 15', 10, RATIO_NANO),
  nano_banana_pro_server15: seaviImage('nano_banana_pro_server15', 'Nano Banana Pro · Server 15', 10, RATIO_NANO),
  // Katalog 22 Nov 2026: 7 model image, semuanya 1 token. Model lama
  // (nano_banana, GPT Image 2.5 flare/sunburst, MAI Image 2.5/2.6) tidak ada
  // lagi di /v1/models dan sudah dicabut.
  seedream_4_server15: seaviImage('seedream_4_server15', 'Seedream 4 · Server 15', 4, RATIO_SEEDREAM),
  seedream_4_5_server15: seaviImage('seedream_4_5_server15', 'Seedream 4.5 · Server 15', 4, RATIO_SEEDREAM),
  // Referensi 1-2 gambar (max_items 2 di skema upstream), prompt wajib ≤2000.
  seavi_image_server15: seaviImage('seavi_image_server15', 'ARKX SV labs Image · Server 15', 2, [
    '1:1', '16:9', '9:16', '4:3', '3:4',
  ]),
}

// Upscaler: live /v1/models 22 Nov memuat `upscale_video_server15`, tapi ini
// tidak dipakai halaman Video Upscaler (yang pakai RunningHub) — tidak didaftar
// di katalog generasi teks/ gambar di sini.

export function getSeaviSpec(id: string): SeaviModelSpec | undefined {
  const base = SEAVI_MODELS[id] ?? SEAVI_IMAGE_MODELS[id]
  if (!base) return undefined
  const ov = overrideFor('seavi', id)
  return ov == null ? base : { ...base, tokens: ov }
}

export function listSeaviModelIds(): string[] {
  return Object.keys(SEAVI_MODELS)
}

/**
 * Opsi durasi halaman untuk satu model, diturunkan langsung dari spesifikasi
 * provider (`spec.durations`) supaya tidak ada daftar duplikat yang bisa
 * melenceng dari kemampuan model sebenarnya.
 */
export function seaviDurationOptions(spec: SeaviModelSpec): Array<{ value: string; label: string; mult: number; duration: number; cr: number }> {
  return (spec.durations ?? []).map((d) => ({
    value: `d${d}`,
    label: `${d} detik`,
    mult: 1,
    duration: d,
    cr: spec.tokens,
  }))
}

/**
 * Video referensi Motion Control yang melewati batas model akan gagal di
 * upstream (GENERATION_FAILED generik) sesudah token terpotong — tolak di
 * sini, sebelum upload & potong token, dengan pesan yang bisa ditindak.
 * Toleransi 0,5 dtk untuk pembulatan metadata kontainer. Durasi tak
 * terbaca (0/NaN) tidak ditolak: upstream yang memutuskan.
 */
export function validateSeaviReferenceVideoDuration(spec: SeaviModelSpec, durationSec: number): void {
  const maks = spec.maxReferenceVideoDuration
  if (!maks || !Number.isFinite(durationSec) || durationSec <= 0) return
  if (durationSec > maks + 0.5) {
    throw new Error(
      `Video referensi ${Math.round(durationSec)} detik melewati batas ${spec.label} (maks ${maks} detik). ` +
      (maks < 30
        ? 'Potong videonya, atau pilih Motion Control V3 · Server 10 (30 dtk). Token belum dipotong.'
        : 'Potong videonya dulu. Token belum dipotong.'),
    )
  }
}

export interface SeaviPayloadInput {
  imageUrls?: string[]
  videoUrls?: string[]
  audioUrl?: string
  prompt?: string
  aspectRatio?: string
  duration?: number
}

/** Bangun body POST /generate dengan validasi ketat per model. */
export function buildSeaviPayload(spec: SeaviModelSpec, media: SeaviPayloadInput): {
  model: string
  input: Record<string, unknown>
  params: Record<string, unknown>
} {
  const images = (media.imageUrls || []).filter(Boolean)
  const videos = (media.videoUrls || []).filter(Boolean)
  const prompt = (media.prompt || '').trim()

  // gambar
  if (spec.imageMode === 'single') {
    if (images.length !== 1) {
      throw new Error(`${spec.label} membutuhkan tepat 1 gambar (diterima: ${images.length})`)
    }
  } else if (spec.imageMode === 'multi') {
    const max = spec.imageMax ?? 0
    const min = spec.imageMin ?? 0
    if (images.length < min || images.length > max) {
      throw new Error(`${spec.label} menerima ${min}-${max} gambar (diterima: ${images.length})`)
    }
  } else if (images.length > 0) {
    throw new Error(`${spec.label} tidak menerima gambar`)
  }

  // video
  if (spec.videoMode === 'single') {
    if (spec.videoOptional ? videos.length > 1 : videos.length !== 1) {
      throw new Error(spec.videoOptional
        ? `${spec.label} maksimal 1 video referensi (diterima: ${videos.length})`
        : `${spec.label} membutuhkan tepat 1 video referensi (diterima: ${videos.length})`)
    }
  } else if (spec.videoMode === 'multi') {
    const max = spec.videoMax ?? 0
    if (videos.length > max) {
      throw new Error(`${spec.label} maksimal ${max} video referensi (diterima: ${videos.length})`)
    }
  } else if (videos.length > 0) {
    throw new Error(`${spec.label} tidak menerima video referensi`)
  }

  // audio
  const audio = media.audioUrl ? [media.audioUrl].filter(Boolean) : []
  if (!spec.audio && audio.length > 0) {
    throw new Error(`${spec.label} tidak menerima audio`)
  }
  if (spec.audio && audio.length > 1) {
    throw new Error(`${spec.label} maksimal 1 audio`)
  }

  // prompt
  // Wajib hanya bila ditandai eksplisit, atau tak ditandai tapi ada batas prompt (model teks).
  const promptRequired = spec.promptRequired === true || (spec.promptRequired === undefined && !!spec.promptMax)
  if (promptRequired && !prompt) {
    throw new Error('Prompt wajib diisi')
  }
  if (prompt && spec.promptMax && prompt.length > spec.promptMax) {
    throw new Error(`Prompt maksimal ${spec.promptMax} karakter (saat ini: ${prompt.length})`)
  }

  const input: Record<string, unknown> = {}
  if (spec.imageMode === 'single') input.image_url = images[0]
  if (spec.imageMode === 'multi' && images.length > 0) input.image_urls = images
  // MC/upscaler = video_url tunggal; multimodal (Seedance 2.5, Gemini Omni) = video_urls array.
  if (spec.videoMode === 'single' && videos.length > 0) input.video_url = videos[0]
  if (spec.videoMode === 'multi' && videos.length > 0) input.video_urls = videos
  if (spec.audio && audio.length === 1) input.audio_url = audio[0]

  const params: Record<string, unknown> = {}
  // Hanya kirim prompt kalau model memang mendaftarkannya. Motion Control V3
  // upstream (5 Nov 2026) punya supported_params kosong — mengirim prompt ke
  // sana berbalas 422 "Unsupported parameter: prompt", jadi prompt yang
  // diketik member di halaman Motion sengaja diabaikan.
  if (prompt && spec.promptMax) params.prompt = prompt
  if (spec.aspects && spec.aspects.length > 0 && media.aspectRatio && spec.aspects.includes(media.aspectRatio)) {
    params.aspect_ratio = media.aspectRatio
  }
  if (spec.durations && spec.durations.length > 0 && media.duration) {
    // Durasi yang tidak didukung model TIDAK boleh dibuang diam-diam (upstream
    // lalu memakai default-nya sendiri dan hasilnya beda dari pilihan member).
    if (!spec.durations.includes(media.duration)) {
      throw new Error(`${spec.label} hanya mendukung durasi ${spec.durations.join('/')} detik (dipilih: ${media.duration} detik)`)
    }
    params.duration = media.duration
  }

  return { model: spec.id, input, params }
}

export interface SeaviLogOpts {
  onLog?: (msg: string, level?: string) => void
  onStatus?: (text: string, pct: number) => void
  /** Interval polling (ms). Default video 5 dtk / image 4 dtk; tes memakai nilai kecil. */
  pollIntervalMs?: number
  /** Batas jumlah polling. Default video 150 / image 120. */
  maxPolls?: number
}

/**
 * Satu kali cek status job. Error jaringan (koneksi member putus sesaat,
 * tab di-background, "Failed to fetch") BUKAN kegagalan job — job tetap
 * jalan di server upstream. Kembalikan null supaya pemanggil mencoba lagi
 * pada putaran berikutnya, sama seperti error HTTP/respons tidak valid.
 * Tanpa ini, satu kedipan jaringan menyatakan job yang sudah dibuat gagal
 * total (kasus member Motion Control 1 Jan 2027).
 */
async function fetchSeaviJobStatus(
  apiKey: string,
  id: string,
  attempt: number,
  onLog?: SeaviLogOpts['onLog'],
): Promise<any | null> {
  let res: Response
  try {
    res = await fetch(`${SEAVI_PROXY}?path=generate/${encodeURIComponent(id)}/status`, {
      headers: relayAuthHeaders(apiKey),
    })
  } catch (e: any) {
    onLog?.(
      `Poll #${attempt}: koneksi putus (${e?.message || 'Failed to fetch'}) — job tetap jalan di server, dicoba ulang...`,
      'warn',
    )
    return null
  }
  if (!res.ok) {
    onLog?.(`Poll #${attempt}: HTTP ${res.status} (dicoba ulang...)`, 'warn')
    return null
  }
  const j = await res.json().catch(() => null)
  if (!j) onLog?.(`Poll #${attempt}: respons tidak valid (dicoba ulang...)`, 'warn')
  return j
}

/** Jeda polling berikutnya: interval dasar, memanjang saat gagal beruntun (maks 3x). */
function pollDelayMs(baseMs: number, consecutiveFailures: number): number {
  return baseMs * Math.min(3, 1 + consecutiveFailures)
}

/** Cek saldo kunci (token tersisa). */
export async function fetchSeaviBalance(apiKey: string): Promise<{ ok: boolean; balance?: number; used?: number; error?: string }> {
  try {
    const res = await fetch(`${SEAVI_PROXY}?path=balance`, {
      headers: relayAuthHeaders(apiKey),
    })
    const text = await res.text()
    let data: any
    try { data = JSON.parse(text) } catch { data = null }
    if (res.status === 401 || res.status === 403) {
      // extractSeaviError membersihkan HTML/error string dari relay lama —
      // pesan ke member tidak pernah mengandung markup mentah.
      const { message } = extractSeaviError(data, text, res.status)
      return { ok: false, error: isServerKey(apiKey) ? message : `Kunci tidak valid: ${message}` }
    }
    if (!res.ok || !data || typeof data !== 'object') {
      return { ok: false, error: extractSeaviError(data, text, res.status).message }
    }
    return { ok: true, balance: typeof data.token_remaining === 'number' ? data.token_remaining : undefined, used: data.token_used }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Gagal cek saldo' }
  }
}

/** POST /generate image: hasil PNG di result.url. */
export async function generateSeaviImage(
  apiKey: string,
  payload: { model: string; input: Record<string, unknown>; params: Record<string, unknown> },
  chargeId?: number | null,
  opts: SeaviLogOpts = {},
): Promise<string> {
  const id = await submitSeaviGeneration(apiKey, payload, chargeId)
  // Pasangkan potongan yang menunggu ke jobId ini (jaring tab-mati P1-1).
  pairPendingCharge('seavi', id)
  const maxPolls = opts.maxPolls ?? 120 // 4s x 120 = 8 menit (image jauh lebih cepat dari video)
  const intervalMs = opts.pollIntervalMs ?? 4000
  let gagalBeruntun = 0
  for (let i = 0; i < maxPolls; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, pollDelayMs(intervalMs, gagalBeruntun)))
    const j = await fetchSeaviJobStatus(apiKey, id, i + 1, opts.onLog)
    if (!j) {
      gagalBeruntun++
      continue
    }
    gagalBeruntun = 0
    const status = String(j.status || '').toLowerCase()
    if (status === 'completed') {
      const url = j.result?.url
      if (!url) throw new Error('ARKX SV labs: job completed tanpa URL hasil')
      clearResumeCharge('seavi', id)
      return String(url)
    }
    if (status === 'failed') {
      const code = sanitizeSeaviErrorText(j.error?.code, 64) || 'GENERATION_FAILED'
      const msg = sanitizeSeaviErrorText(j.error?.message)
      throw new Error(
        code === 'CONTENT_SAFETY_REJECTED'
          ? `Ditolak content safety ARKX SV labs — revisi prompt / ganti media referensi${msg ? ` (${msg})` : ''}`
          : code === 'MODEL_NOT_FOUND'
            ? 'Model ini sudah dimatikan ARKX SV labs — pilih model lain (token dikembalikan otomatis)'
            : `ARKX SV labs job gagal: ${code}${msg ? ` — ${msg}` : ''} (biaya direfund otomatis)`,
      )
    }
    if (status === 'cancelled') throw new Error('ARKX SV labs job dibatalkan')
  }
  throw new Error('ARKX SV labs: timeout menunggu gambar (>8 menit)')
}

export async function submitSeaviGeneration(
  apiKey: string,
  payload: { model: string; input: Record<string, unknown>; params: Record<string, unknown> },
  chargeId?: number | null,
): Promise<string> {
  const res = await fetch(`${SEAVI_PROXY}?path=generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...relayAuthHeaders(apiKey, chargeId) },
    body: JSON.stringify(payload),
  })
  const text = await res.text()
  let data: any
  try { data = JSON.parse(text) } catch { data = null }
  if (!res.ok || !data || typeof data !== 'object') {
    // Defensif terhadap relay lama/upstream yang membalas HTML mentah
    // (insiden 502 HTML 29 Des 2026): pesan error selalu bersih, tanpa
    // markup. POST ini TIDAK di-retry — 502 gateway itu ambigu, job bisa
    // sudah terbentuk di upstream dan retry berisiko biaya ganda.
    const { code, message } = extractSeaviError(data, text, res.status)
    // Model yang dipensiunkan upstream menjawab 404 MODEL_NOT_FOUND. Tanpa
    // pesan khusus ini, member hanya melihat "ARKX SV labs 404" dan mengira aplikasinya rusak.
    if (code === 'MODEL_NOT_FOUND') {
      throw new Error(`Model ${payload.model} sudah tidak tersedia di ARKX SV labs — pilih model lain (token dikembalikan otomatis)`)
    }
    if (code === SEAVI_UPSTREAM_GATEWAY_CODE) {
      throw new Error(message)
    }
    throw new Error(`ARKX SV labs ${res.status}${code ? ` ${code}` : ''}: ${message}`)
  }
  const id = data.id || data.request_id
  if (!id) {
    const snippet = sanitizeSeaviErrorText(text)
    throw new Error(`ARKX SV labs: respons tanpa id${snippet ? ` — ${snippet}` : ''}`)
  }
  return String(id)
}

export interface SeaviPollResult {
  url: string
  format: string
}

/** POST /generate → request id (202). Error upstream dilempar dengan kode + pesan. */
const SEAVI_TERMINAL = new Set(['completed', 'failed', 'cancelled'])

/** Poll /generate/{id}/status sampai selesai. Hasil gagal upstream = refund otomatis (di sisi ARKX SV labs). */
export async function pollSeaviStatus(apiKey: string, id: string, opts: SeaviLogOpts = {}): Promise<SeaviPollResult> {
  const { onLog, onStatus } = opts
  const maxPolls = opts.maxPolls ?? 150 // 5s × 150 = 12.5 menit
  const intervalMs = opts.pollIntervalMs ?? 5000
  let gagalBeruntun = 0
  for (let i = 0; i < maxPolls; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, pollDelayMs(intervalMs, gagalBeruntun)))
    const j = await fetchSeaviJobStatus(apiKey, id, i + 1, onLog)
    if (!j) {
      gagalBeruntun++
      continue
    }
    gagalBeruntun = 0
    const status = String(j.status || '').toLowerCase()
    const progress = typeof j.progress === 'number' ? j.progress : 0
    if (status === 'completed') {
      const url = j.result?.url
      if (!url) throw new Error('ARKX SV labs: job completed tanpa URL hasil')
      clearResumeCharge('seavi', id)
      return { url, format: j.result?.format || 'mp4' }
    }
    if (status === 'failed') {
      const code = sanitizeSeaviErrorText(j.error?.code, 64) || 'GENERATION_FAILED'
      const msg = sanitizeSeaviErrorText(j.error?.message)
      throw new Error(
        code === 'CONTENT_SAFETY_REJECTED'
          ? `Ditolak content safety ARKX SV labs — revisi prompt / ganti media referensi${msg ? ` (${msg})` : ''}`
          : code === 'MODEL_NOT_FOUND'
            ? 'Model ini sudah dimatikan ARKX SV labs — pilih model lain (token dikembalikan otomatis)'
            : `ARKX SV labs job gagal: ${code}${msg ? ` — ${msg}` : ''} (biaya direfund otomatis)`,
      )
    }
    if (status === 'cancelled') {
      throw new Error('ARKX SV labs job dibatalkan')
    }
    if (!SEAVI_TERMINAL.has(status)) {
      const pct = Math.max(6, Math.min(97, progress || 5))
      onStatus?.(`Memproses... ${progress}%`, pct)
      if (i % 6 === 5) onLog?.(`⏳ ARKX SV labs ${status} (${progress}%)`, 'debug')
    }
  }
  throw new Error('ARKX SV labs: timeout menunggu hasil (>12 menit)')
}

export interface SeaviGenerateOptions extends SeaviLogOpts {
  apiKey: string
  spec: SeaviModelSpec
  imageUrls?: string[]
  videoUrls?: string[]
  audioUrl?: string
  prompt?: string
  aspectRatio?: string
  duration?: number
  /** usage_id dari /api/seavi/deduct — tiket relay untuk jalur kunci server. */
  chargeId?: number | null
}

/** End-to-end: validasi → submit → poll → URL hasil. */
export async function generateWithSeavi(opts: SeaviGenerateOptions): Promise<string> {
  const { apiKey, spec, onLog, onStatus } = opts
  const payload = buildSeaviPayload(spec, {
    imageUrls: opts.imageUrls,
    videoUrls: opts.videoUrls,
    audioUrl: opts.audioUrl,
    prompt: opts.prompt,
    aspectRatio: opts.aspectRatio,
    duration: opts.duration,
  })
  onLog?.(`[2/3] 🚀 Submit ${spec.label} (${spec.tokens} token)...`, 'info')
  onStatus?.(`Submit ${spec.label}...`, 5)
  const id = await submitSeaviGeneration(apiKey, payload, opts.chargeId)
  onLog?.(`[2/3] ✅ Job dibuat ✓ id=${id}`, 'success')
  // Pasangkan potongan yang menunggu ke jobId ini (jaring tab-mati P1-1).
  pairPendingCharge('seavi', id)
  onLog?.(`[3/3] ⏳ Polling hasil...`, 'info')
  const { url } = await pollSeaviStatus(apiKey, id, { onLog, onStatus })
  onLog?.(`✅ Video selesai ✓`, 'success')
  onStatus?.('Done!', 100)
  return url
}
