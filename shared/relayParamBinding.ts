// ─── Binding parameter submit relay tarif rata ─────────────────────────────
//
// Tiket charge mengikat MODEL yang dibayar, tapi beberapa relay bertarif rata
// per generate meneruskan body klien apa adanya ke upstream berkunci server.
// Tanpa binding ini tiket murah bisa submit parameter mahal yang tidak pernah
// ditawarkan UI: durasi lebih panjang dari spek model, resolusi/quality di
// luar katalog, mode lain, fps tinggi, jumlah output >1, atau model asing
// yang jatuh ke tarif default murah.
//
// Validator di sini murni (tanpa DB/jaringan) dan WAJIB dipanggil rute relay
// SEBELUM klaim tiket, hanya untuk jalur kredensial server. Jalur kunci
// member sendiri tidak divalidasi: uang upstream-nya milik member, dan model
// di luar katalog ARKX adalah hak akunnya sendiri.
//
// Spek Posbot/Seavi di bawah adalah cermin server dari spek klien
// (src/lib/posbot.ts POSBOT_MODELS, src/lib/seavi.ts SEAVI_MODELS +
// SEAVI_IMAGE_MODELS) — tes kontrak silang menjaga keduanya tetap sama,
// pola yang sama dengan cermin harga di shared/pricing.ts.

export interface RelayParamSpec {
  durations?: number[]
  sendDuration?: boolean
  aspects?: string[]
  modes?: string[]
  sendMode?: boolean
  fps?: number[]
  imageMax: number
  videoMax?: number
  video?: boolean
  audio?: boolean
  swap?: boolean
  lyrics?: boolean
  cover?: boolean
  tts?: boolean
}

const A1 = ['9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2', '21:9']
const A2 = ['9:16', '16:9', '1:1']
const A3 = ['9:16', '16:9']
const A4 = ['16:9', '9:16']
const A5 = ['9:16', '16:9', '1:1', '4:3']
const A6 = ['9:16', '16:9', '1:1', '3:4', '4:3']
const A7 = ['9:16', '16:9', '3:4', '4:3']
const A8 = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '1024x1024', '1536x1024', '1024x1536', '1536x1152', '1152x1536', '2048x2048', '2048x1152', '1152x2048', '3840x2160', '2160x3840']
const A9 = ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9', '4:1', '1:4', '8:1', '1:8']
const A10 = ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9']
const A11 = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', '3:2', '2:3']
const A12 = ['1:1', '16:9', '9:16', '4:3', '3:4']

export const POSBOT_PARAM_SPECS: Record<string, RelayParamSpec> = {
  'krea2_2k': { aspects: A1, modes: ['i2i'], imageMax: 1 },
  'nano_banana_2_4k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'nano_banana_pro_4k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'gpt_image_25': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 16 },
  'gpt_image_25_sunburst': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 16 },
  'gpt_image_26_flare': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'gpt_image_26_sunburst': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'flux_2_pro': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 6 },
  'seedream_50_lite': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'seedream_50_pro': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'seedream_45': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 3 },
  'seedream_5_fast_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'seedream_5_pro_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 10 },
  'nano_banana_21_4k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'nano_banana_2_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 14 },
  'nano_banana_pro_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 8 },
  'gpt_image_2_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 16 },
  'flux_2_pro_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 8 },
  'seedream_5_flash_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'qwen_image_3_pro_2k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 3 },
  'qwen_z_image_1k': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 1 },
  'imagen4_ultra_2k': { aspects: A1, modes: ['t2i'], imageMax: 0 },
  'grok_image_2_1k': { aspects: A1, modes: ['t2i'], imageMax: 0 },
  'face_swap': { modes: ['face_swap'], imageMax: 1, swap: true },
  'upscale_4k': { modes: ['upscale'], imageMax: 1 },
  'grok_imagine_2_15s': { durations: [15], aspects: A2, modes: ['t2v', 'i2v'], imageMax: 7 },
  'grok_imagine_2_30s': { durations: [30], aspects: A2, modes: ['t2v', 'i2v'], imageMax: 7 },
  'grok_imagine_15_video_720p': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'betagrok_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 4 },
  's2_seedance_25_30s': { durations: [30], aspects: A2, modes: ['t2v', 'i2v', 'f2f'], sendMode: true, imageMax: 2 },
  'seedance_25_30s_strict': { durations: [30], aspects: A2, modes: ['t2v', 'i2v'], sendMode: true, imageMax: 6 },
  'seedance_20_15s': { durations: [15], aspects: A2, modes: ['t2v', 'i2v'], sendMode: true, imageMax: 2 },
  'seedance_20_mini': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'wan_30_hd': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'wan_remix_720p': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'wan3_hd_15s': { durations: [15], aspects: A3, modes: ['i2v'], imageMax: 9 },
  'wan3_hd_30s': { durations: [30], aspects: A3, modes: ['i2v'], imageMax: 9 },
  'minimax_h3': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'minimax_h3_720p': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'kling_25_turbo': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'kling_26_pro_1080p': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'kling_30_turbo': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'omni_flash_t2v': { durations: [10], aspects: A2, modes: ['t2v'], imageMax: 0 },
  'omni_flash_sfv': { durations: [10], aspects: A2, modes: ['sfv'], imageMax: 1 },
  'omni_flash_i2v': { durations: [10], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'omni_flash_r2v': { durations: [10], aspects: A2, modes: ['r2v', 'v2v'], imageMax: 1, video: true },
  'omni_flash_11_720p': { durations: [10], aspects: A4, modes: ['t2v', 'sfv', 'i2v', 'r2v'], sendMode: true, imageMax: 3, video: true },
  'omni_flash_12_1080p': { durations: [15], aspects: A4, modes: ['t2v', 'sfv', 'i2v', 'r2v'], sendMode: true, imageMax: 3, video: true },
  'watermark_remover': { modes: ['v2v'], imageMax: 0, video: true },
  'minimax_lipsync': { modes: ['lipsync'], imageMax: 1, audio: true },
  'ltx_lipsync': { modes: ['lipsync'], imageMax: 1, audio: true },
  'betamotion_hd': { modes: ['v2v'], imageMax: 1, video: true },
  'betamotion_1080p': { modes: ['v2v'], imageMax: 1, video: true },
  'betamotion_1080p_pro': { modes: ['v2v'], imageMax: 1, video: true },
  'betamotion_1080p_max': { modes: ['v2v'], imageMax: 1, video: true },
  'motion_control_std': { modes: ['v2v'], imageMax: 1, video: true },
  'motion_control_pro': { modes: ['v2v'], imageMax: 1, video: true },
  'kling_30_std': { durations: [10, 15, 30], sendDuration: true, modes: ['v2v'], imageMax: 1, video: true },
  'kling_30_pro': { durations: [10, 15, 30], sendDuration: true, modes: ['v2v'], imageMax: 1, video: true },
  'upscale_2k_60fps': { modes: ['v2v'], fps: [60, 30], imageMax: 0, video: true },
  'upscale_video': { modes: ['v2v'], fps: [60, 30], imageMax: 0, video: true },
  'seedance_25_30s_r2v': { durations: [30], aspects: A2, modes: ['t2v', 'i2v', 'r2v'], imageMax: 9, video: true },
  'seedance_25_30s_strict_r2v': { durations: [30], aspects: A2, modes: ['r2v'], imageMax: 6, video: true },
  'seedance_20_mini_r2v': { durations: [15], modes: ['r2v', 'v2v'], imageMax: 7, video: true },
  'kling_30_omni_r2v': { durations: [15], modes: ['r2v', 'v2v'], imageMax: 5, video: true },
  'wan_30_r2v': { durations: [15], modes: ['r2v', 'v2v'], imageMax: 10, video: true },
  'minimax_h3_r2v': { durations: [15], modes: ['r2v', 'v2v'], imageMax: 10, video: true },
  'google_tts': { modes: ['tts'], imageMax: 0, tts: true },
  'suno_cover_v6': { modes: ['music'], imageMax: 0, audio: true, cover: true },
  'suno_v6': { modes: ['music'], imageMax: 0, lyrics: true },
  'suno_v6_wild': { modes: ['music'], imageMax: 0, lyrics: true },
  'suno_v6_mini': { modes: ['music'], imageMax: 0, lyrics: true },
  'lyria_35': { modes: ['music'], imageMax: 0 },
  'minimax_music_3': { modes: ['music'], imageMax: 0 },
  'mureka_95': { modes: ['music'], imageMax: 0, lyrics: true },
  'sonauto_3': { modes: ['music'], imageMax: 0, lyrics: true },
  'acestep_15': { modes: ['music'], imageMax: 0 },
  // Dokumen PosBot 28 Des 2026
  'gpt_image_26_economy': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 16 },
  'nano_banana_3': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'flux_3_klein': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'kling_image_4': { aspects: A1, modes: ['t2i', 'i2i'], imageMax: 4 },
  'image_upscale': { modes: ['upscale'], imageMax: 1 },
  'magi_2_720p': { durations: [20], aspects: A3, modes: ['t2v', 'i2v'], imageMax: 1 },
  'seedance_2_5_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 9 },
  'seedance_2_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 2 },
  'kling_21_pro_10s': { durations: [10], aspects: A2, modes: ['i2v'], imageMax: 2 },
  'kling_25_turbo_10s': { durations: [10], modes: ['i2v'], imageMax: 2 },
  'kling_3_10s': { durations: [10], aspects: A2, modes: ['i2v'], imageMax: 2 },
  'sora_2_10s': { durations: [10], modes: ['i2v'], imageMax: 2 },
  'wan_3_15s': { durations: [15], modes: ['i2v'], imageMax: 10, audio: true },
  'wan_3_omni_10s': { durations: [10], aspects: A7, modes: ['i2v', 'r2v'], imageMax: 10, video: true, videoMax: 2 },
  'wan_3_prime_15s': { durations: [15], aspects: A6, modes: ['i2v', 'r2v'], imageMax: 10, video: true, audio: true },
  'wan_3_prime_30s': { durations: [30], aspects: A6, modes: ['i2v', 'r2v'], imageMax: 10, video: true, audio: true },
  'happywan_15s': { durations: [15], aspects: A6, modes: ['i2v', 'r2v'], imageMax: 50, video: true, audio: true },
  'grok_imagine_1_5_720p_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 7 },
  'grok_imagine_1_5_480p_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 7 },
  'veo_3_1_lite_720p_8s': { durations: [8], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'veo_3_1_fast_720p_8s': { durations: [8], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'veo_3_1_lite_1080p_8s': { durations: [8], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'veo_3_1_fast_1080p_8s': { durations: [8], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'wan_2_6_flash_720p_10s': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'muse_video_2_0_720p_13s': { durations: [13], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'pixverse_v7_480p_10s': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'seedance_2_mini_480p_15s': { durations: [15], aspects: A2, modes: ['i2v'], imageMax: 1 },
  'seedance_2_mini_720p_12s': { durations: [12], aspects: A2, modes: ['r2v', 'v2v'], imageMax: 1, video: true },
  'minimax_hailuo_2_3_768p_10s': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'wan3_480p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'wan3_720p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'wan30prime_480p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'wan30prime_720p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'kling4_720p_20s': { durations: [20], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'happywan_480p_25s': { durations: [25], aspects: A3, modes: ['i2v'], imageMax: 1 },
  'happywan_480p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'happywan_720p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'happywan_480p_45s': { durations: [45], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'happywan_720p_45s': { durations: [45], aspects: A3, modes: ['t2v', 'sfv', 'f2f'], sendMode: true, imageMax: 2 },
  'kling4_flash_720p_15s': { durations: [15], modes: ['i2v'], imageMax: 1 },
  'kling4_720p_10s': { durations: [10], modes: ['i2v'], imageMax: 1 },
  'posbot_motion_1080p_20s': { modes: ['v2v'], imageMax: 1, video: true },
  'seedance_2_5_r2v_15s': { durations: [15], aspects: A2, modes: ['r2v'], imageMax: 9, video: true },
  'kling4_r2v_720p_10s': { durations: [10], modes: ['r2v'], imageMax: 1 },
  'wan3_ref_720p_30s': { durations: [30], aspects: A3, modes: ['r2v'], sendMode: true, imageMax: 9, video: true, videoMax: 5 },
  'kling4_ref_720p_15s': { durations: [15], aspects: A3, modes: ['r2v'], sendMode: true, imageMax: 10, video: true, videoMax: 5 },
  'h3ref_720p_15s': { durations: [15], aspects: A3, modes: ['r2v'], sendMode: true, imageMax: 10 },
  'sd26_720p_30s': { durations: [30], aspects: A3, modes: ['t2v', 'i2v', 'r2v'], sendMode: true, imageMax: 10 },
  'sd26_flash_720p_30s': { durations: [30], modes: ['i2v', 'v2v'], sendMode: true, imageMax: 1, video: true },
  'sd26_std_720p_30s': { durations: [30], modes: ['i2v', 'v2v'], sendMode: true, imageMax: 1, video: true },
  'happywan_ref_480p_30s': { durations: [30], modes: ['r2v'], imageMax: 50 },
  'happywan_ref_720p_30s': { durations: [30], modes: ['r2v'], imageMax: 50 },
  'happywan_ref_480p_45s': { durations: [45], modes: ['r2v'], imageMax: 50 },
  'happywan_ref_720p_45s': { durations: [45], modes: ['r2v'], imageMax: 50 },
  'suno_v6_1': { modes: ['music'], imageMax: 0 },
  'suno_v6_1_wild': { modes: ['music'], imageMax: 0 },
  'voice_v4_tts': { modes: ['tts'], imageMax: 0, tts: true },
}

export const SEAVI_PARAM_SPECS: Record<string, RelayParamSpec> = {
  'motion_control_v3_server10_30dtk': { imageMax: 1, videoMax: 1 },
  'motion_control_v3_server19_15dtk': { imageMax: 1, videoMax: 1 },
  'kling3_server10': { durations: [6, 10], aspects: A3, imageMax: 1, videoMax: 0 },
  'kling21pro_server10': { durations: [5, 10], aspects: A3, imageMax: 1, videoMax: 0 },
  'grok_imagine_s15': { durations: [5, 10, 15], aspects: A5, imageMax: 7, videoMax: 0 },
  'sora2_server10': { durations: [5, 10], imageMax: 1, videoMax: 0 },
  'seedance2_multi_s15': { durations: [5, 10, 15], aspects: A5, imageMax: 2, videoMax: 0 },
  'seedance2_omni_server10': { durations: [5, 10, 15], aspects: A6, imageMax: 9, videoMax: 1, audio: true },
  'seedance2_mini_omni_server23': { durations: [5, 10, 15], aspects: A6, imageMax: 8, videoMax: 1 },
  'seedance25_server10': { durations: [5, 10, 15, 25, 30], aspects: A6, imageMax: 20, videoMax: 1, audio: true },
  'wan30_server19': { durations: [5, 10, 15], imageMax: 1, videoMax: 0, audio: true },
  'gemini_omni_server19': { durations: [5, 10, 15], aspects: A6, imageMax: 9, videoMax: 3, audio: true },
  'gemini_omni_12_server10': { durations: [5, 10, 15], aspects: A6, imageMax: 9, videoMax: 1, audio: true },
  'happywan_server19': { durations: [5, 10, 15, 25, 30, 40, 45], aspects: A6, imageMax: 50, videoMax: 1, audio: true },
  'wan30_prime_server19': { durations: [5, 10, 15, 30], aspects: A6, imageMax: 10, videoMax: 1, audio: true },
  'wan3_server23': { durations: [5, 10, 15], imageMax: 1, videoMax: 0 },
  'wan30_omni_server23': { durations: [5, 10], aspects: A7, imageMax: 10, videoMax: 2 },
  'kling25_turbo_server23': { durations: [5, 10], imageMax: 1, videoMax: 0 },
  'gpt_image_2_server15': { aspects: A8, imageMax: 5, videoMax: 0 },
  'nano_banana_2_lite_server15': { aspects: A9, imageMax: 10, videoMax: 0 },
  'nano_banana_2_server15': { aspects: A10, imageMax: 10, videoMax: 0 },
  'nano_banana_pro_server15': { aspects: A10, imageMax: 10, videoMax: 0 },
  'seedream_4_server15': { aspects: A11, imageMax: 4, videoMax: 0 },
  'seedream_4_5_server15': { aspects: A11, imageMax: 4, videoMax: 0 },
  'seavi_image_server15': { aspects: A12, imageMax: 2, videoMax: 0 },
}

type Body = Record<string, any>

function isBody(v: unknown): v is Body {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Field di luar whitelist = parameter yang tidak pernah dikirim klien ARKX. */
function fieldAsing(body: Body, allowed: ReadonlySet<string>, label: string): string | null {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) return `Parameter ${key} tidak didukung untuk generate ${label} kunci server.`
  }
  return null
}

function jumlahMedia(v: unknown): number | null {
  if (v == null || v === '') return 0
  if (Array.isArray(v)) return v.length
  return typeof v === 'string' ? 1 : null
}

const POSBOT_FIELDS = new Set([
  'model', 'notify_telegram', 'prompt', 'image_url', 'image_urls', 'video_url', 'video_urls',
  'audio_url', 'swap_image', 'aspect_ratio', 'mode', 'duration', 'lyrics',
  'instrumental', 'style', 'title', 'fps', 'negative_prompt', 'voice',
])

/**
 * Validasi submit Posbot berkunci server terhadap spek model yang dibayar.
 * Mengembalikan pesan penolakan, atau null bila sah. Model di luar katalog
 * ditolak: tarif default murah tidak boleh membeli model upstream asing.
 */
export function validatePosbotSubmitParams(raw: unknown): string | null {
  if (!isBody(raw)) return 'Body generate ARKX PSbot tidak valid.'
  const asing = fieldAsing(raw, POSBOT_FIELDS, 'ARKX PSbot')
  if (asing) return asing
  const model = String(raw.model || '').trim()
  const spec = POSBOT_PARAM_SPECS[model]
  if (!spec) return `Model ARKX PSbot ${model || '(kosong)'} tidak ada di katalog kunci server.`
  if (raw.aspect_ratio != null && !(spec.aspects ?? []).includes(String(raw.aspect_ratio))) {
    return `aspect_ratio ${raw.aspect_ratio} tidak didukung model ${model}.`
  }
  // Builder klien hanya mengirim mode untuk model sendMode; mode lain yang
  // diselipkan bisa mengubah jenis job upstream di balik tiket model ini.
  if (raw.mode != null && (!spec.sendMode || !(spec.modes ?? []).includes(String(raw.mode).toLowerCase()))) {
    return `mode ${raw.mode} tidak didukung model ${model}.`
  }
  if (raw.duration != null) {
    if (!spec.sendDuration || !(spec.durations ?? []).includes(Number(raw.duration))) {
      return `duration ${raw.duration} tidak didukung model ${model} (durasi model ini tetap dari katalog).`
    }
  }
  if (raw.fps != null && !(spec.fps ?? []).includes(Number(raw.fps))) {
    return `fps ${raw.fps} tidak didukung model ${model}.`
  }
  const gambar = Math.max(jumlahMedia(raw.image_url) ?? 99, jumlahMedia(raw.image_urls) ?? 99)
  if (gambar > spec.imageMax) return `Model ${model} menerima maks ${spec.imageMax} gambar referensi.`
  const videoJumlah = Math.max(jumlahMedia(raw.video_url) ?? 99, jumlahMedia(raw.video_urls) ?? 99)
  if (videoJumlah > 0 && !spec.video) {
    return `Model ${model} tidak menerima video referensi.`
  }
  if (videoJumlah > (spec.videoMax ?? 1)) {
    return `Model ${model} menerima maks ${spec.videoMax ?? 1} video referensi.`
  }
  if (raw.audio_url != null && raw.audio_url !== '' && !spec.audio) {
    return `Model ${model} tidak menerima audio.`
  }
  if (raw.swap_image != null && raw.swap_image !== '' && !spec.swap) {
    return `Model ${model} tidak menerima parameter swap.`
  }
  if ((raw.lyrics != null && !spec.lyrics && !spec.cover) || (raw.instrumental != null && !spec.lyrics && !spec.cover && !model.startsWith('suno_v6_1'))) {
    return `Model ${model} tidak menerima parameter lirik.`
  }
  if ((raw.style != null || raw.title != null) && !spec.cover) {
    return `Model ${model} tidak menerima parameter style/title.`
  }
  if (raw.voice != null && !spec.tts) return `Model ${model} tidak menerima parameter voice.`
  return null
}

const SEAVI_INPUT_FIELDS = new Set(['image_url', 'image_urls', 'video_url', 'video_urls', 'audio_url'])
const SEAVI_PARAM_FIELDS = new Set(['prompt', 'aspect_ratio', 'duration'])

/** Validasi submit Seavi berkunci server terhadap spek model yang dibayar. */
export function validateSeaviSubmitParams(raw: unknown): string | null {
  if (!isBody(raw)) return 'Body generate ARKX SV labs tidak valid.'
  const asing = fieldAsing(raw, new Set(['model', 'input', 'params']), 'ARKX SV labs')
  if (asing) return asing
  const model = String(raw.model || '').trim()
  const spec = SEAVI_PARAM_SPECS[model]
  if (!spec) return `Model ARKX SV labs ${model || '(kosong)'} tidak ada di katalog kunci server.`
  const input = raw.input == null ? {} : raw.input
  const params = raw.params == null ? {} : raw.params
  if (!isBody(input) || !isBody(params)) return 'input/params ARKX SV labs tidak valid.'
  const asingInput = fieldAsing(input, SEAVI_INPUT_FIELDS, 'ARKX SV labs')
  if (asingInput) return asingInput
  const asingParams = fieldAsing(params, SEAVI_PARAM_FIELDS, 'ARKX SV labs')
  if (asingParams) return asingParams
  if (params.duration != null && !(spec.durations ?? []).includes(Number(params.duration))) {
    return `duration ${params.duration} tidak didukung model ${model}.`
  }
  if (params.aspect_ratio != null && !(spec.aspects ?? []).includes(String(params.aspect_ratio))) {
    return `aspect_ratio ${params.aspect_ratio} tidak didukung model ${model}.`
  }
  const gambar = Math.max(jumlahMedia(input.image_url) ?? 99, jumlahMedia(input.image_urls) ?? 99)
  if (gambar > spec.imageMax) return `Model ${model} menerima maks ${spec.imageMax} gambar referensi.`
  const video = Math.max(jumlahMedia(input.video_url) ?? 99, jumlahMedia(input.video_urls) ?? 99)
  if (video > (spec.videoMax ?? 0)) return `Model ${model} menerima maks ${spec.videoMax ?? 0} video referensi.`
  if (input.audio_url != null && input.audio_url !== '' && !spec.audio) {
    return `Model ${model} tidak menerima audio.`
  }
  return null
}

const CREATEPULSE_FIELDS = new Set([
  'kind', 'model', 'prompt', 'aspect', 'duration',
  'init_image_url', 'end_frame_url', 'image_reference_urls',
])
/** Satu-satunya model CreatePulse yang dibuka (admin saja, 10/20/30 detik). */
export const CREATEPULSE_SERVER_MODEL = 'muse-2.0'
export const CREATEPULSE_SERVER_DURATIONS = [10, 20, 30] as const

/** Validasi generate CreatePulse berkunci server (model/durasi/aspek katalog). */
export function validateCreatepulseSubmitParams(raw: unknown): string | null {
  if (!isBody(raw)) return 'Body generate CreatePulse tidak valid.'
  const asing = fieldAsing(raw, CREATEPULSE_FIELDS, 'CreatePulse')
  if (asing) return asing
  if (String(raw.model || '') !== CREATEPULSE_SERVER_MODEL) {
    return `Model CreatePulse ${raw.model || '(kosong)'} tidak ada di katalog kunci server.`
  }
  if (raw.kind != null && raw.kind !== 'video') return 'kind CreatePulse hanya video.'
  if (raw.duration != null && !(CREATEPULSE_SERVER_DURATIONS as readonly number[]).includes(Number(raw.duration))) {
    return 'duration CreatePulse Muse 2.0 hanya 10, 20, atau 30 detik.'
  }
  if (raw.aspect != null && !['16:9', '9:16'].includes(String(raw.aspect))) {
    return `aspect ${raw.aspect} tidak didukung CreatePulse.`
  }
  const refs = jumlahMedia(raw.image_reference_urls)
  if (refs == null || refs > 10) return 'image_reference_urls CreatePulse maks 10 gambar.'
  return null
}

const KIE_MOTION_MODELS = new Set(['kling-2.6/motion-control', 'kling-3.0/motion-control'])
const KIE_MUSIC_MODELS = new Set(['ai-music-api/generate', 'ai-music-api/upload-and-cover-audio'])
const KIE_IMAGE_MODELS = new Set([
  'seedream/5-pro-image-to-image',
  'seedream/5-flash-image-to-image',
  'seedream/5-lite-image-to-image',
])
const KIE_SUNO_MODELS = new Set(['V6', 'V6_MINI', 'V6_WILD', 'V5_5', 'V5', 'V4_5PLUS', 'V4_5', 'V4'])
const KIE_MOTION_FIELDS = new Set([
  'prompt', 'input_urls', 'video_urls', 'mode', 'character_orientation', 'background_source',
])
const KIE_MUSIC_FIELDS = new Set([
  'custom_mode', 'instrumental', 'model', 'prompt', 'style', 'title', 'lyrics',
  'negative_tags', 'vocal_gender', 'audio_weight', 'style_weight', 'upload_url',
])
const KIE_IMAGE_FIELDS = new Set(['prompt', 'image_urls', 'aspect_ratio', 'quality', 'output_format', 'nsfw_checker'])

/**
 * Validasi submit Kie berkunci pool server. Tarif member rata per generate,
 * jadi model di luar katalog (jatuh ke tarif default), mode resolusi asing,
 * dan field pengali (duration/quantity/dll) tidak boleh lolos. Nilai yang
 * memang ditawarkan UI (720p/1080p motion, quality basic/high) tetap sah.
 */
export function validateKieSubmitParams(raw: unknown): string | null {
  if (!isBody(raw)) return 'Payload generate Kie AI tidak valid.'
  const asing = fieldAsing(raw, new Set(['model', 'input']), 'Kie AI')
  if (asing) return asing
  const model = String(raw.model || '')
  const input = raw.input
  if (!isBody(input)) return 'Input generate Kie AI tidak lengkap.'
  if (KIE_MOTION_MODELS.has(model)) {
    const f = fieldAsing(input, KIE_MOTION_FIELDS, 'Kie AI')
    if (f) return f
    if (input.mode != null && !['720p', '1080p'].includes(String(input.mode))) {
      return `mode resolusi ${input.mode} tidak didukung Motion Control Kie AI.`
    }
    if (input.character_orientation != null && !['video', 'image'].includes(String(input.character_orientation))) {
      return 'character_orientation Kie AI tidak valid.'
    }
    if (input.background_source != null) {
      if (model !== 'kling-3.0/motion-control') return 'background_source hanya untuk Kling 3.0 Motion Control.'
      if (!['input_image', 'input_video'].includes(String(input.background_source))) {
        return 'background_source Kie AI tidak valid.'
      }
    }
    if (jumlahMedia(input.input_urls) !== 1 || jumlahMedia(input.video_urls) !== 1) {
      return 'Motion Control Kie AI butuh tepat 1 gambar dan 1 video referensi.'
    }
    return null
  }
  if (KIE_MUSIC_MODELS.has(model)) {
    const f = fieldAsing(input, KIE_MUSIC_FIELDS, 'Kie AI')
    if (f) return f
    if (input.model != null && !KIE_SUNO_MODELS.has(String(input.model))) {
      return `Model Suno ${input.model} tidak ada di katalog kunci server.`
    }
    for (const key of ['audio_weight', 'style_weight'] as const) {
      if (input[key] != null && !(Number(input[key]) >= 0 && Number(input[key]) <= 1)) {
        return `${key} harus 0–1.`
      }
    }
    return null
  }
  if (KIE_IMAGE_MODELS.has(model)) {
    // Enum aspect/quality/format divalidasi validator edit gambar di rute;
    // di sini cukup kunci field-nya supaya parameter mahal asing tidak lolos.
    const f = fieldAsing(input, KIE_IMAGE_FIELDS, 'Kie AI')
    if (f) return f
    if (input.nsfw_checker != null && input.nsfw_checker !== true) {
      return 'nsfw_checker Kie AI tidak boleh dimatikan di kunci server.'
    }
    return null
  }
  return `Model Kie AI ${model || '(kosong)'} tidak ada di katalog kunci server.`
}

/** Durasi maksimum Omni reguler yang dijual UI (tarif rata per mode). */
export const NEXABOT_REGULAR_MAX_DURATION = 15

/**
 * Validasi parameter submit Nexabot reguler berkredensial server (relay
 * /submit dan antrean orchestrator). Produk UI: durasi 3–15 detik (Omni
 * Lama tetap 10), resolusi 720/1080 hanya mode video; upstream menerima
 * durasi s/d 60 detik, jadi tanpa batas ini satu tiket rata Rp150 bisa
 * membeli video 60 detik. Mode img/music/tts tidak menerima durasi/resolusi
 * video. Payload r2v dinormalisasi terpisah (video maks 10 detik).
 */
export function validateNexabotSubmitParams(raw: unknown): string | null {
  if (!isBody(raw)) return 'Payload generate ARKX Nxbot tidak valid.'
  const mode = String(raw.mode || '').trim().toLowerCase()
  const model = String(raw.model || '').trim().toLowerCase()
  if (raw.duration != null) {
    if (!['t2v', 'sfv', 'i2v', 'extend'].includes(mode)) {
      return `duration tidak dipakai mode ${mode || '(kosong)'} ARKX Nxbot.`
    }
    const duration = Number(raw.duration)
    if (!Number.isInteger(duration) || duration < 1 || duration > NEXABOT_REGULAR_MAX_DURATION) {
      return `duration ARKX Nxbot kunci server maks ${NEXABOT_REGULAR_MAX_DURATION} detik.`
    }
    if (model === 'omni_lama' && duration !== 10) {
      return 'duration Omni Lama tetap 10 detik.'
    }
  }
  if (raw.resolution != null) {
    if (!['t2v', 'sfv', 'i2v', 'r2v'].includes(mode)) {
      return `resolution tidak dipakai mode ${mode || '(kosong)'} ARKX Nxbot.`
    }
    const resolution = Number(String(raw.resolution).replace(/p$/i, ''))
    if (![720, 1080].includes(resolution)) return 'resolution ARKX Nxbot harus 720 atau 1080.'
  }
  return null
}

/**
 * Parameter mahal RunningHub yang tidak boleh dipilih pemegang tiket rata
 * pool server: kelas GPU plus/ultra, antrean pribadi, retensi instans
 * berbayar, dan webhook callback asing. Mengembalikan pesan penolakan atau
 * null. Workflow/app id klien dibuang rute (handler jatuh ke app katalog),
 * bukan ditolak, karena klien sah selalu mengirim id katalognya.
 */
export function validateRunninghubPoolParams(raw: unknown): string | null {
  if (!isBody(raw)) return null
  const instance = String(raw.instanceType ?? '').trim().toLowerCase()
  if (instance && instance !== 'default') {
    return `instanceType ${instance} tidak termasuk tarif kunci server RunningHub (hanya default).`
  }
  const queue = raw.usePersonalQueue
  if (queue === true || ['true', '1', 'yes', 'on'].includes(String(queue ?? '').trim().toLowerCase())) {
    return 'usePersonalQueue tidak termasuk tarif kunci server RunningHub.'
  }
  if (raw.retainSeconds != null && raw.retainSeconds !== '') {
    return 'retainSeconds tidak termasuk tarif kunci server RunningHub.'
  }
  if (raw.webhookUrl != null && String(raw.webhookUrl).trim() !== '') {
    return 'webhookUrl tidak didukung untuk kunci server RunningHub.'
  }
  return null
}
