import type { ProviderId } from '@/stores/providerManager'
import { LEONARDO_VIDEO_MODELS } from '@/lib/leonardo-video'
import { dirghiModelsByCategory } from '@/lib/dirghi'
import { UNIVERSEAI_MODELS, universeAiImageToVideoCatalogEntries } from '../../../shared/universeaiSpec'

export interface ModelOption {
  value: string
  label: string
  cr: number
  provider: ProviderId
  apiModel?: string // model name for API
  /**
   * Id model non-default yang harus ikut dikirim ke upstream (khusus ARKX Nxbot,
   * update 10 Nov 2026). Tanpa field ini upstream memakai default `omni_flash`
   * untuk semua mode video — jadi field ini hanya diisi 'omni_lama'.
   */
  upstreamModel?: string
}

/**
 * Model ARKX Nxbot yang disembunyikan sementara dari katalog member karena
 * upstream-nya sedang koid (keputusan operator 21–22 Des 2026): HappyWan 45s,
 * Seedance 2.5 Flash, Seedance 2.6 — semua mode t2v/i2v/r2v — Kling
 * Motion Control 3.0 (ditambahkan 22 Des 2026, endpoint premium-web
 * upstream menolak semua model magnific), dan HappyWAN 10/15 detik
 * (ditambahkan 22 Des 2026 malam; yang tersisa tampil hanya ARKXVids 2.0).
 * Entri katalog, tarif, dan jalur backend sengaja tetap ada; untuk
 * menampilkan lagi cukup kosongkan set ini.
 */
export const MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA = new Set([
  'happywan45_t2v', 'happywan45_i2v', 'happywan45_r2v',
  'seedance25flash_t2v', 'seedance25flash_i2v', 'seedance25flash_r2v',
  'seedance26flash_t2v', 'seedance26flash_i2v', 'seedance26flash_r2v',
  'klingmotion3_motion',
  'happywan_t2v', 'happywan_i2v',
])

export const PROVIDER_MODELS: Record<ProviderId, ModelOption[]> = {
  sml: [],
  muller: [],
  wavespeed: [
    { value: 'kling-2.1', label: 'Kling V2.1', cr: 26, provider: 'wavespeed' },
    { value: 'seedance', label: 'Seedance', cr: 30, provider: 'wavespeed' },
    { value: 'wan-i2v', label: 'Wan i2v', cr: 18, provider: 'wavespeed' },
  ],
  roboneo: [
    { value: 'rn:seedance-2.0', label: 'Seedance 2.0 (Roboneo)', cr: 143, provider: 'roboneo' },
    { value: 'rn:seedance-2.0-mini', label: 'Seedance 2.0 Mini (Roboneo)', cr: 140, provider: 'roboneo' },
    { value: 'rn:seedance-2.0-fast', label: 'Seedance 2.0 Fast (Roboneo)', cr: 90, provider: 'roboneo' },
    { value: 'rn:happyhorse-1.1', label: 'Happy Horse 1.1 (Roboneo)', cr: 144, provider: 'roboneo' },
    { value: 'rn:happyhorse-1.0', label: 'Happy Horse 1.0 (Roboneo)', cr: 120, provider: 'roboneo' },
    { value: 'rn:kling-v3', label: 'Kling 3.0 (Roboneo)', cr: 130, provider: 'roboneo' },
    { value: 'rn:kling-v3-turbo', label: 'Kling 3.0 Turbo (Roboneo)', cr: 90, provider: 'roboneo' },
    { value: 'rn:seedance-1.0', label: 'Seedance 1.0 / Pro (Roboneo)', cr: 100, provider: 'roboneo' },
    { value: 'rn:google-omni', label: 'Google Omni Flash (Roboneo)', cr: 45, provider: 'roboneo' },
    { value: 'rn:kling-v26:std', label: 'Kling 2.6 (Roboneo)', cr: 80, provider: 'roboneo' },
    { value: 'rn:kling-v21:std', label: 'Kling 2.1 (Roboneo)', cr: 65, provider: 'roboneo' },
    { value: 'rn:seedance-pro', label: 'Seedance Pro — legacy alias (Roboneo)', cr: 100, provider: 'roboneo' },
    { value: 'rn:wan-26', label: 'Wan 2.6 (Roboneo)', cr: 75, provider: 'roboneo' },
    { value: 'rn:wan-26-std', label: 'Wan 2.6 Standard (Roboneo)', cr: 55, provider: 'roboneo' },
    { value: 'rn:sora-2', label: 'Sora 2 (Roboneo)', cr: 150, provider: 'roboneo' },
    { value: 'rn:veo-3', label: 'VEO 3.0 (Roboneo)', cr: 160, provider: 'roboneo' },
    { value: 'rn:veo-3-fast', label: 'VEO 3.0 Fast (Roboneo)', cr: 100, provider: 'roboneo' },
  ],
  createpulse: [
    { value: 'cp:dreamina-seedance-2.0', label: 'Seedance 2.0 Fast', cr: 22, provider: 'createpulse', apiModel: 'dreamina-seedance-2.0' },
  ],
  // MuseAI disembunyikan sementara — katalog model dikosongkan (tipe tetap ada).
  muse: [],
  weavy: [],
  framia: [
    { value: 'framia:gemini-omni-flash', label: 'Gemini Omni Flash (Framia)', cr: 20, provider: 'framia' },
    { value: 'framia:seedance-2.0', label: 'Seedance 2.0 (Framia)', cr: 45, provider: 'framia' },
    { value: 'framia:seedance-2.0-fast', label: 'Seedance 2.0 Fast (Framia)', cr: 30, provider: 'framia' },
    { value: 'framia:kling-3.0-omni', label: 'Kling 3.0 Omni (Framia)', cr: 60, provider: 'framia' },
    { value: 'framia:kling-3.0', label: 'Kling 3.0 (Framia)', cr: 50, provider: 'framia' },
    { value: 'framia:veo-3.1', label: 'Veo 3.1 (Framia)', cr: 90, provider: 'framia' },
    { value: 'framia:veo-3.1-fast', label: 'Veo 3.1 Fast (Framia)', cr: 65, provider: 'framia' },
    { value: 'framia:wan-2.7', label: 'Wan 2.7 (Framia)', cr: 25, provider: 'framia' },
    { value: 'framia:happyhorse-1.1', label: 'HappyHorse 1.1 (Framia)', cr: 28, provider: 'framia' },
    { value: 'framia:kling-avatar', label: 'Kling Avatar (Framia)', cr: 40, provider: 'framia' },
  ],
  magnific: [
    { value: 'magnific:kling-v3-pro', label: 'Kling V3 Pro (Magnific)', cr: 84, provider: 'magnific' },
    { value: 'magnific:kling-v3-std', label: 'Kling V3 Standard (Magnific)', cr: 63, provider: 'magnific' },
  ],
  leonardo: LEONARDO_VIDEO_MODELS.map((m) => ({
    value: m.id,
    label: `${m.label} (Leonardo · ~${m.crPerSecond} cr/s)`,
    cr: m.crExamples[0]?.cr ?? Math.round(m.crPerSecond * 5),
    provider: 'leonardo' as ProviderId,
  })),
  gemini: [],
  openai: [],
  shotstack: [],
  creatomate: [],
  firefly: [
    { value: 'firefly:veo-3.1-fast', label: 'Veo 3.1 Fast (Firefly)', cr: 100, provider: 'firefly' },
    { value: 'firefly:veo-3.1', label: 'Veo 3.1 (Firefly)', cr: 130, provider: 'firefly' },
    { value: 'firefly:veo-3.1-ref', label: 'Veo 3.1 Reference I2V (Firefly)', cr: 130, provider: 'firefly' },
    { value: 'firefly:gemini-omni-flash', label: 'Gemini Omni Flash (Firefly)', cr: 80, provider: 'firefly' },
    { value: 'firefly:kling-3', label: 'Kling 3.0 I2V (Firefly)', cr: 100, provider: 'firefly' },
    { value: 'firefly:kling-v3-pro-i2v', label: 'Kling 3.0 Pro I2V (Firefly)', cr: 130, provider: 'firefly' },
  ],
  // Belum ada model RunningHub di halaman ini (app H3 VLOG sudah dihapus di RunningHub).
  runninghub: [],
  galleri5: [
    { value: 'g5:gemini-omni-flash-i2v', label: 'Gemini Omni Flash I2V (Galery5)', cr: 134, provider: 'galleri5' },
    { value: 'g5:wan-2.7-i2v', label: 'Wan 2.7 Image to Video (Galery5)', cr: 200, provider: 'galleri5' },
  ],
  oneover: [
    { value: 'oo:grok-imagine-video', label: 'Grok Imagine Video (OneOver)', cr: 70, provider: 'oneover', apiModel: 'grok-imagine-video' },
    { value: 'oo:seedance-2.0', label: 'Seedance 2.0 (OneOver)', cr: 70, provider: 'oneover', apiModel: 'seedance-2.0' },
    { value: 'oo:seedance-2.5', label: 'Seedance 2.5 (OneOver)', cr: 105, provider: 'oneover', apiModel: 'seedance-2.5' },
    { value: 'oo:gemini-omni-flash-preview', label: 'Gemini Omni Flash (OneOver)', cr: 80, provider: 'oneover', apiModel: 'gemini-omni-flash-preview' },
  ],
  genspark: [
    { value: 'gp:kling/v3', label: 'Kling V3 (Genspark)', cr: 130, provider: 'genspark', apiModel: 'kling/v3' },
    { value: 'gp:kling/o3', label: 'Kling O3 (Genspark)', cr: 150, provider: 'genspark', apiModel: 'kling/o3' },
    { value: 'gp:gemini/veo3.1', label: 'Gemini Veo 3.1 (Genspark)', cr: 120, provider: 'genspark', apiModel: 'gemini/veo3.1' },
    { value: 'gp:gemini/omni-flash', label: 'Gemini Omni Flash (Genspark)', cr: 100, provider: 'genspark', apiModel: 'gemini/omni-flash' },
    { value: 'gp:minimax/h3', label: 'MiniMax H3 (Genspark)', cr: 100, provider: 'genspark', apiModel: 'minimax/h3' },
    { value: 'gp:wan/v3.0', label: 'Wan 3.0 (Genspark) ⭐', cr: 70, provider: 'genspark', apiModel: 'wan/v3.0' },
    { value: 'gp:wan/v2.7', label: 'Wan v2.7 (Genspark)', cr: 60, provider: 'genspark', apiModel: 'wan/v2.7' },
    { value: 'gp:vidu/q3', label: 'Vidu Q3 (Genspark)', cr: 90, provider: 'genspark', apiModel: 'vidu/q3' },
    { value: 'gp:runway/gen4_turbo', label: 'Runway Gen4 Turbo (Genspark)', cr: 80, provider: 'genspark', apiModel: 'runway/gen4_turbo' },
    { value: 'gp:pixverse/v6', label: 'PixVerse V6 (Genspark)', cr: 70, provider: 'genspark', apiModel: 'pixverse/v6' },
    { value: 'gp:pixverse/c1', label: 'PixVerse C1 (Genspark)', cr: 80, provider: 'genspark', apiModel: 'pixverse/c1' },
    { value: 'gp:fal-ai/bytedance/seedance-2.0', label: 'Seedance 2.0 (Genspark)', cr: 100, provider: 'genspark', apiModel: 'fal-ai/bytedance/seedance-2.0' },
    { value: 'gp:fal-ai/bytedance/seedance-2.5', label: 'Seedance 2.5 (Genspark) ⭐ 30s', cr: 110, provider: 'genspark', apiModel: 'fal-ai/bytedance/seedance-2.5' },
    { value: 'gp:xai/grok-imagine-video', label: 'Grok Imagine Video (Genspark)', cr: 90, provider: 'genspark', apiModel: 'xai/grok-imagine-video' },
    { value: 'gp:bfl/flux-3-preview-high', label: 'BFL FLUX 3 (Genspark) ⭐', cr: 100, provider: 'genspark', apiModel: 'bfl/flux-3-preview-high' },
    { value: 'gp:alibaba/happy-horse', label: 'Alibaba Happy Horse (Genspark)', cr: 90, provider: 'genspark', apiModel: 'alibaba/happy-horse' },
    { value: 'gp:alibaba/happy-horse/reference-to-video', label: 'Happy Horse Ref-to-Video (Genspark)', cr: 100, provider: 'genspark', apiModel: 'alibaba/happy-horse/reference-to-video' },
  ],
  riverside: [
    { value: 'rs:veo-3.1', label: 'Veo 3.1 (Riverside)', cr: 26, provider: 'riverside', apiModel: 'veo-3.1' },
    { value: 'rs:gemini-omni-flash', label: 'Gemini Omni Flash (Riverside)', cr: 9, provider: 'riverside', apiModel: 'gemini-omni-flash' },
    { value: 'rs:gemini-omni-flash-edit', label: 'Gemini Omni Flash Edit (Riverside)', cr: 9, provider: 'riverside', apiModel: 'gemini-omni-flash-edit' },
    { value: 'rs:hailuo-2.3-pro', label: 'Hailuo 2.3 Pro (Riverside)', cr: 7, provider: 'riverside', apiModel: 'hailuo-2.3-pro' },
    { value: 'rs:happyhorse-1.1', label: 'HappyHorse 1.1 (Riverside)', cr: 12, provider: 'riverside', apiModel: 'happyhorse-1.1' },
    { value: 'rs:kling-3.0-pro', label: 'Kling 3.0 Pro (Riverside)', cr: 13, provider: 'riverside', apiModel: 'kling-3.0-pro' },
  ],
  // ARKX Nxbot: Omni Flash 1.2 (mode Google Vids t2v/sfv/i2v/r2v/extend) —
  // mengikuti nexabot.id/video-generator: mode menentukan jenis input,
  // resolusi 720/1080 dan durasi (t2v/sfv/i2v/extend, default 15 detik)
  // dipilih user. API tidak punya parameter `model`; yang dikirim adalah
  // `mode` + `resolution` + `duration` (docs nexabot.id/api-docs).
  seavi: [
    // Katalog aktif ARKX SV labs 22 Nov 2026 (probe GET /v1/models): Seedance 2.5
    // dicabut upstream — yang ada Seedance 2 (maks 15 detik). 19 model 1 token,
    // 6 model 2 token. Motion Control ada di halaman Motion Control.
    // Image to video
    { value: 'sv:kling3_server10', label: 'Kling 3 · S10 — 6/10s (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'kling3_server10' },
    { value: 'sv:kling21pro_server10', label: 'Kling 2.1 Pro · S10 — 5/10s (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'kling21pro_server10' },
    { value: 'sv:grok_imagine_s15', label: 'Grok Imagine · S15 — 5/10/15s (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'grok_imagine_s15' },
    { value: 'sv:sora2_server10', label: 'Sora 2 · S10 — i2v 10s (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'sora2_server10' },
    // BARU 11 Nov 2026: Kling 2.5 Turbo — paling cepat & hanya 1 token.
    { value: 'sv:kling25_turbo_server23', label: '⚡ Kling 2.5 Turbo · S23 — 5/10s, 1 token (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'kling25_turbo_server23' },
    // Multi-image / multimodal — Seedance 2 (Seedance 2.5 sudah dicabut 22 Nov)
    { value: 'sv:seedance2_multi_s15', label: 'Seedance 2 Multi · S15 — 1-2 img (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'seedance2_multi_s15' },
    { value: 'sv:seedance25_server10', label: 'Seedance 2.5 · S10 — 1-20 img · 5–30s (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'seedance25_server10' },
    { value: 'sv:seedance2_omni_server10', label: 'Seedance 2 Omni · S10 — gambar+video, s/d 15s, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'seedance2_omni_server10' },
    { value: 'sv:seedance2_mini_omni_server23', label: 'Seedance 2 Mini Omni · S23 — gambar+audio, s/d 15s, 1 token (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'seedance2_mini_omni_server23' },
    { value: 'sv:wan30_server19', label: 'Wan 3.0 · S19 — audio, 5/10/15s, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'wan30_server19' },
    { value: 'sv:gemini_omni_server19', label: 'Gemini Omni · S19 — multi + audio, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'gemini_omni_server19' },
    // 22 Nov 2026: Kling 4.0 S19 durasi maks 15 detik (/v1/models).
    { value: 'sv:happywan_server19', label: 'HappyWan · S19 — multi + audio, s/d 45s, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'happywan_server19' },
    { value: 'sv:gemini_omni_12_server10', label: 'Gemini Omni 1.2 · S10 — multi + audio, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'gemini_omni_12_server10' },
    // 22 Nov 2026: Wan 3.0 Prime S19 durasi maks 15 detik.
    { value: 'sv:wan30_prime_server19', label: 'Wan 3.0 Prime · S19 — multi + audio, s/d 30s, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'wan30_prime_server19' },
    // Model baru 22 Nov 2026 — 1 token.
    { value: 'sv:wan3_server23', label: 'Wan 3.0 · S23 — 1 img, 5/10/15s, 2 token (ARKX SV labs)', cr: 2, provider: 'seavi', apiModel: 'wan3_server23' },
    { value: 'sv:wan30_omni_server23', label: 'Wan 3.0 Omni · S23 — gambar multi, 5/10s, 1 token (ARKX SV labs)', cr: 1, provider: 'seavi', apiModel: 'wan30_omni_server23' },
  ],
  nexabot: ([
    // Model video: omni_flash (Omni Flash 1.2, 0,3 kredit) dan omni_lama
    // (Omni Lama 10s, 0,2 kredit). Default upstream untuk mode video
    // = omni_flash, jadi lima mode di bawah memakai model itu.
    { value: 'nb:t2v', label: '✍️ Text to Video — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, provider: 'nexabot', apiModel: 't2v' },
    { value: 'nb:sfv', label: '🖼️ Start Frame to Video — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, provider: 'nexabot', apiModel: 'sfv' },
    { value: 'nb:i2v', label: '🧩 Ingredients to Video (1-5 img) — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, provider: 'nexabot', apiModel: 'i2v' },
    { value: 'nb:r2v', label: '🎬 Reference Video to Video — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, provider: 'nexabot', apiModel: 'r2v' },
    { value: 'nb:extend', label: '⏩ Extend Video (1 video) — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, provider: 'nexabot', apiModel: 'extend' },
    // Omni Lama 10s: mode t2v/sfv saja, durasi tetap 10 detik, 720p/1080p,
    // 0,2 kredit. `upstreamModel` bikin submit mengirim `model: 'omni_lama'`
    // (tanpa field ini upstream mengira ini omni_flash).
    { value: 'nb:lama_t2v', label: '✍️ Text to Video — Omni Lama 10s (ARKX Nxbot)', cr: 0.2, provider: 'nexabot', apiModel: 't2v', upstreamModel: 'omni_lama' },
    { value: 'nb:lama_sfv', label: '🖼️ Start Frame to Video — Omni Lama 10s (ARKX Nxbot)', cr: 0.2, provider: 'nexabot', apiModel: 'sfv', upstreamModel: 'omni_lama' },
    // ARKXVids 2.0 Premium (/api/v1/nexavids): tarif member 0,5 Premium
    // Credit per generate = Rp500 (shared/pricing.ts nexavids_*; docs upstream
    // menulis 0,4, tapi billing member memotong 2 unit = 0,5), khusus
    // API key, tidak termasuk paket Unlimited. Durasi 4–30 detik.
    { value: 'nb:nvx_t2v', label: '✍️ Text to Video — ARKXVids 2.0 Premium (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'nexavids_t2v', upstreamModel: 'nexavids' },
    { value: 'nb:nvx_i2v', label: '🧩 Image to Video (1-20 img) — ARKXVids 2.0 Premium (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'nexavids_i2v', upstreamModel: 'nexavids' },
    { value: 'nb:nvx_r2v', label: '🎬 Reference Video to Video — ARKXVids 2.0 Premium (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'nexavids_r2v', upstreamModel: 'nexavids' },
    { value: 'nb:nvx_extend', label: '⏩ Extend Video (1 video) — ARKXVids 2.0 Premium (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'nexavids_extend', upstreamModel: 'nexavids' },
    // HappyWAN (/api/v1/happywan): Premium Credit 0,5 (10 dtk) / 0,75 (15 dtk);
    // member Rp500 / Rp1.500. Khusus API key, tidak termasuk paket Unlimited.
    { value: 'nb:hw_t2v', label: '✍️ Text to Video (10/15 dtk) — HappyWAN (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'happywan_t2v', upstreamModel: 'happywan' },
    { value: 'nb:hw_i2v', label: '🧩 Image to Video (1-2 img) — HappyWAN (ARKX Nxbot)', cr: 0.5, provider: 'nexabot', apiModel: 'happywan_i2v', upstreamModel: 'happywan' },
    // Model premium jalur web Premium Generator (/api/premium/generate, sesi
    // cookie): upstream 1,5 Premium Credit; tarif member HappyWAN 45s
    // Rp2.500, Seedance Rp2.000, Kling Rp1.500. Tidak termasuk paket
    // Unlimited. apiModel = nama tagih <model>_<mode> (shared/pricing.ts).
    { value: 'nb:hw45_t2v', label: '✍️ Text to Video 45 dtk — HappyWan 45s 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'happywan45_t2v', upstreamModel: 'happywan45' },
    { value: 'nb:hw45_i2v', label: '🧩 Image to Video 45 dtk (1-2 img) — HappyWan 45s 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'happywan45_i2v', upstreamModel: 'happywan45' },
    { value: 'nb:hw45_r2v', label: '🎬 Reference to Video 45 dtk — HappyWan 45s 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'happywan45_r2v', upstreamModel: 'happywan45' },
    { value: 'nb:sd25f_t2v', label: '✍️ Text to Video 30 dtk — Seedance 2.5 Flash 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance25flash_t2v', upstreamModel: 'seedance25flash' },
    { value: 'nb:sd25f_i2v', label: '🧩 Image to Video 30 dtk (1-2 img) — Seedance 2.5 Flash 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance25flash_i2v', upstreamModel: 'seedance25flash' },
    { value: 'nb:sd25f_r2v', label: '🎬 Reference to Video 30 dtk — Seedance 2.5 Flash 480p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance25flash_r2v', upstreamModel: 'seedance25flash' },
    { value: 'nb:sd26f_t2v', label: '✍️ Text to Video 25 dtk — Seedance 2.6 720p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance26flash_t2v', upstreamModel: 'seedance26flash' },
    { value: 'nb:sd26f_i2v', label: '🧩 Image to Video 25 dtk (1-2 img) — Seedance 2.6 720p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance26flash_i2v', upstreamModel: 'seedance26flash' },
    { value: 'nb:sd26f_r2v', label: '🎬 Reference to Video 25 dtk — Seedance 2.6 720p Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'seedance26flash_r2v', upstreamModel: 'seedance26flash' },
    { value: 'nb:klingmc3', label: '🎭 Motion Control (1 gambar + 1 video) — Kling Motion Control 3.0 Premium (ARKX Nxbot)', cr: 1.5, provider: 'nexabot', apiModel: 'klingmotion3_motion', upstreamModel: 'klingmotion3' },
  ] as ModelOption[]).filter((m) => !MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.has(m.apiModel || '')),
  // MarkasTools (ai.markastools.id): model Motion Control "Markasflow"
  // (MarkasFlow Motion HD/V2.5, Markas H3 Studio, Kling 2.6/V3, Seedance 2.0)
  // dipesan lewat /api/order/generate memakai session cookie — dipasang
  // lewat halaman Providers (session + token MF-…). Daftar model ditambah
  // begitu submit-nya dipasang ke halaman generate.
  markastools: [],
  freebeat: [],
  // ARKX PSbot Developer API — tarif dalam Rupiah (bukan kredit app). 29 model
  // video: T2V, I2V (1-7/1-9 gambar), SFV, F2F (Seedance 2.5), R2V/V2V
  // (video referensi + foto karakter). Model lipsync/musik/TTS ada di kategori
  // masing-masing, motion control di halaman Motion.
  posbot: [
    { value: 'pb:grok_imagine_2_15s', label: 'Grok Imagine 2 · 15 dtk 720p', cr: 2500, provider: 'posbot', apiModel: 'grok_imagine_2_15s' },
    { value: 'pb:grok_imagine_2_30s', label: 'Grok Imagine 2 · 30 dtk 720p', cr: 4000, provider: 'posbot', apiModel: 'grok_imagine_2_30s' },
    { value: 'pb:grok_imagine_15_video_720p', label: 'Grok Imagine 1.5 · 15 dtk', cr: 1500, provider: 'posbot', apiModel: 'grok_imagine_15_video_720p' },
    { value: 'pb:betagrok_15s', label: 'BetaGrok 1.5 1080p · 15 dtk', cr: 2000, provider: 'posbot', apiModel: 'betagrok_15s' },
    { value: 'pb:s2_seedance_25_30s', label: 'Seedance 2.5 · 30 dtk', cr: 6000, provider: 'posbot', apiModel: 's2_seedance_25_30s' },
    { value: 'pb:seedance_25_30s_strict', label: 'Seedance 2.5 Lite · 30 dtk', cr: 6000, provider: 'posbot', apiModel: 'seedance_25_30s_strict' },
    { value: 'pb:seedance_20_15s', label: 'Seedance 2.0 720p · 15 dtk', cr: 5000, provider: 'posbot', apiModel: 'seedance_20_15s' },
    { value: 'pb:seedance_20_mini', label: 'Seedance 2.0 Mini · 15 dtk', cr: 2500, provider: 'posbot', apiModel: 'seedance_20_mini' },
    { value: 'pb:wan_30_hd', label: 'Wan 3.0 HD · 15 dtk', cr: 3000, provider: 'posbot', apiModel: 'wan_30_hd' },
    { value: 'pb:wan3_hd_15s', label: 'Wan 3 HD · 15 dtk', cr: 3000, provider: 'posbot', apiModel: 'wan3_hd_15s' },
    { value: 'pb:wan3_hd_30s', label: 'Wan 3 HD · 30 dtk', cr: 4500, provider: 'posbot', apiModel: 'wan3_hd_30s' },
    { value: 'pb:wan_remix_720p', label: 'Wan Remix 1080p · 15 dtk', cr: 2500, provider: 'posbot', apiModel: 'wan_remix_720p' },
    { value: 'pb:minimax_h3', label: 'MiniMax H3 1080p · 15 dtk', cr: 2500, provider: 'posbot', apiModel: 'minimax_h3' },
    { value: 'pb:minimax_h3_720p', label: 'MiniMax H3 720p · 15 dtk', cr: 1500, provider: 'posbot', apiModel: 'minimax_h3_720p' },
    { value: 'pb:kling_25_turbo', label: 'Kling 2.5 Turbo 720p · 10 dtk', cr: 2500, provider: 'posbot', apiModel: 'kling_25_turbo' },
    { value: 'pb:kling_26_pro_1080p', label: 'Kling 2.6 Pro 1080p · 10 dtk', cr: 3000, provider: 'posbot', apiModel: 'kling_26_pro_1080p' },
    { value: 'pb:kling_30_turbo', label: 'Kling 3.0 Turbo · 15 dtk', cr: 3000, provider: 'posbot', apiModel: 'kling_30_turbo' },
    { value: 'pb:omni_flash_sfv', label: 'Omni Flash 720p SFV · 10 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_sfv' },
    { value: 'pb:omni_flash_i2v', label: 'Omni Flash 720p I2V · 10 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_i2v' },
    { value: 'pb:omni_flash_11_720p', label: 'Omni Flash 1.1 720p · 10 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_11_720p' },
    { value: 'pb:omni_flash_12_1080p', label: 'Omni Flash 1.2 1080p · 15 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_12_1080p' },
    { value: 'pb:omni_flash_t2v', label: 'Omni Flash 720p T2V · 10 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_t2v' },
    { value: 'pb:omni_flash_r2v', label: 'Omni Flash 720p R2V · 10 dtk', cr: 1000, provider: 'posbot', apiModel: 'omni_flash_r2v' },
    { value: 'pb:seedance_25_30s_r2v', label: 'Seedance 2.5 R2V Pro · 30 dtk', cr: 6000, provider: 'posbot', apiModel: 'seedance_25_30s_r2v' },
    { value: 'pb:seedance_25_30s_strict_r2v', label: 'Seedance 2.5 R2V Lite · 30 dtk', cr: 6000, provider: 'posbot', apiModel: 'seedance_25_30s_strict_r2v' },
    { value: 'pb:seedance_20_mini_r2v', label: 'Seedance 2.0 Mini R2V · 15 dtk', cr: 3000, provider: 'posbot', apiModel: 'seedance_20_mini_r2v' },
    { value: 'pb:kling_30_omni_r2v', label: 'Kling 3.0 Omni R2V · 15 dtk', cr: 3500, provider: 'posbot', apiModel: 'kling_30_omni_r2v' },
    { value: 'pb:wan_30_r2v', label: 'Wan 3.0 R2V HD · 15 dtk', cr: 3000, provider: 'posbot', apiModel: 'wan_30_r2v' },
    { value: 'pb:minimax_h3_r2v', label: 'MiniMax H3 R2V HD · 15 dtk', cr: 2500, provider: 'posbot', apiModel: 'minimax_h3_r2v' },
  ],
  omni: [],
  kie: [],
  clipper: [],
  dirghi: dirghiModelsByCategory('video').map((m) => ({
    value: `dg:${m.id}`,
    label: `${m.label} (ARKX Drghi)`,
    cr: m.price,
    provider: 'dirghi' as ProviderId,
    apiModel: m.id,
  })),
  // ARKX Studio: satu entri per (model, mode) dari katalog shared — harga per
  // combo durasi/resolusi ada di QUALITY_OPTIONS di bawah, cr = harga termurah.
  universeai:universeAiImageToVideoCatalogEntries().map((e) => ({
    value: e.value,
    label: `${e.label} (ARKX Studio)`,
    cr: e.minPrice,
    provider: 'universeai' as ProviderId,
    apiModel: e.apiModel,
  })),
}

export const QUALITY_OPTIONS: Record<ProviderId, Record<string, Array<{ value: string; label: string; mult: number; duration: number; cr?: number; resolution?: string; sound?: string; sizeTier?: string }>>> = {
  muller: {},
  sml: {},
  seavi: {
    'sv:kling3_server10': [
      { value: 'd6', label: '6 detik', mult: 1, duration: 6, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
    ],
    'sv:kling21pro_server10': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
    ],
    'sv:grok_imagine_s15': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 1 },
    ],
    'sv:sora2_server10': [{ value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 }],
    'sv:seedance25_server10': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
      { value: 'd25', label: '25 detik', mult: 1, duration: 25, cr: 2 },
      { value: 'd30', label: '30 detik', mult: 1, duration: 30, cr: 2 },
    ],
    'sv:seedance2_multi_s15': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 1 },
    ],
    'sv:kling25_turbo_server23': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
    ],
    'sv:seedance2_omni_server10': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
    ],
    'sv:seedance2_mini_omni_server23': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 1 },
    ],
    'sv:wan30_server19': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
    ],
    'sv:gemini_omni_server19': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
    ],
    'sv:happywan_server19': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
      { value: 'd25', label: '25 detik', mult: 1, duration: 25, cr: 2 },
      { value: 'd30', label: '30 detik', mult: 1, duration: 30, cr: 2 },
      { value: 'd40', label: '40 detik', mult: 1, duration: 40, cr: 2 },
      { value: 'd45', label: '45 detik', mult: 1, duration: 45, cr: 2 },
    ],
    'sv:gemini_omni_12_server10': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
    ],
    'sv:wan30_prime_server19': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
      { value: 'd30', label: '30 detik', mult: 1, duration: 30, cr: 2 },
    ],
    'sv:wan3_server23': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 2 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 2 },
      { value: 'd15', label: '15 detik', mult: 1, duration: 15, cr: 2 },
    ],
    'sv:wan30_omni_server23': [
      { value: 'd5', label: '5 detik', mult: 1, duration: 5, cr: 1 },
      { value: 'd10', label: '10 detik', mult: 1, duration: 10, cr: 1 },
    ],
  },
  wavespeed: {
    default: [
      { value: 'std', label: 'Standard 5s', mult: 1, duration: 5 },
      { value: 'long', label: 'Long 10s', mult: 2, duration: 10 },
    ],
  },
  roboneo: {
    'rn:seedance-2.0': [
      { value: '480p-10s-audio', label: '480p · 10s · audio', mult: 1, duration: 10, resolution: '480p', sound: 'on', cr: 143 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', sound: 'off', cr: 120 },
      { value: '480p-5s-audio', label: '480p · 5s · audio', mult: 1, duration: 5, resolution: '480p', sound: 'on', cr: 75 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', sound: 'off', cr: 60 },
    ],
    'rn:seedance-2.0-mini': [
      { value: '480p-12s-audio', label: '480p · 12s · audio', mult: 1, duration: 12, resolution: '480p', sound: 'on', cr: 140 },
      { value: '480p-10s-audio', label: '480p · 10s · audio', mult: 1, duration: 10, resolution: '480p', sound: 'on', cr: 118 },
      { value: '480p-5s-audio', label: '480p · 5s · audio', mult: 1, duration: 5, resolution: '480p', sound: 'on', cr: 60 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', sound: 'off', cr: 48 },
    ],
    'rn:seedance-2.0-fast': [
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', sound: 'off', cr: 90 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', sound: 'off', cr: 45 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', sound: 'off', cr: 65 },
    ],
    'rn:happyhorse-1.1': [
      { value: '720p-14s', label: '720p · 14s', mult: 1, duration: 14, resolution: '720p', cr: 144 },
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 100 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 50 },
      { value: '480p-14s', label: '480p · 14s', mult: 1, duration: 14, resolution: '480p', cr: 100 },
    ],
    'rn:happyhorse-1.0': [
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 120 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 60 },
    ],
    'rn:kling-v3': [
      { value: '10s-off', label: '10s · No Sound', mult: 1, duration: 10, sound: 'off', cr: 130 },
      { value: '5s-off', label: '5s · No Sound', mult: 1, duration: 5, sound: 'off', cr: 65 },
      { value: '5s-on', label: '5s · Sound', mult: 1, duration: 5, sound: 'on', cr: 85 },
    ],
    'rn:kling-v3-turbo': [
      { value: '10s-off', label: '10s · No Sound', mult: 1, duration: 10, sound: 'off', cr: 90 },
      { value: '5s-off', label: '5s · No Sound', mult: 1, duration: 5, sound: 'off', cr: 45 },
    ],
    'rn:seedance-1.0': [
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 50 },
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 100 },
      { value: '720p-12s', label: '720p · 12s', mult: 1, duration: 12, resolution: '720p', cr: 120 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', cr: 35 },
    ],
    'rn:seedance-pro': [
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 50 },
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 100 },
      { value: '720p-12s', label: '720p · 12s', mult: 1, duration: 12, resolution: '720p', cr: 120 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', cr: 35 },
    ],
    'rn:google-omni': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 25 },
      { value: '10s', label: 'Durasi 10s', mult: 1, duration: 10, cr: 45 },
    ],
    'rn:kling-v26:std': [
      { value: '5s-off', label: '5s · No Sound', mult: 1, duration: 5, sound: 'off', cr: 40 },
      { value: '5s-on', label: '5s · Sound', mult: 1, duration: 5, sound: 'on', cr: 55 },
      { value: '10s-off', label: '10s · No Sound', mult: 1, duration: 10, sound: 'off', cr: 80 },
      { value: '10s-on', label: '10s · Sound', mult: 1, duration: 10, sound: 'on', cr: 105 },
    ],
    'rn:kling-v21:std': [
      { value: '5s-off', label: '5s · No Sound', mult: 1, duration: 5, sound: 'off', cr: 30 },
      { value: '5s-on', label: '5s · Sound', mult: 1, duration: 5, sound: 'on', cr: 45 },
      { value: '10s-off', label: '10s · No Sound', mult: 1, duration: 10, sound: 'off', cr: 65 },
      { value: '10s-on', label: '10s · Sound', mult: 1, duration: 10, sound: 'on', cr: 85 },
    ],

    'rn:wan-26': [
      { value: '720p-10s-audio', label: '720p · 10s · audio', mult: 1, duration: 10, resolution: '720p', sound: 'on', cr: 75 },
      { value: '720p-5s-audio', label: '720p · 5s · audio', mult: 1, duration: 5, resolution: '720p', sound: 'on', cr: 40 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', sound: 'off', cr: 55 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', sound: 'off', cr: 30 },
    ],
    'rn:wan-26-std': [
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', sound: 'off', cr: 55 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', sound: 'off', cr: 30 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', sound: 'off', cr: 40 },
      { value: '480p-5s', label: '480p · 5s', mult: 1, duration: 5, resolution: '480p', sound: 'off', cr: 22 },
    ],
    'rn:sora-2': [
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 150 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 80 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', cr: 100 },
    ],
    'rn:veo-3': [
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 160 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 85 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', cr: 110 },
    ],
    'rn:veo-3-fast': [
      { value: '720p-10s', label: '720p · 10s', mult: 1, duration: 10, resolution: '720p', cr: 100 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 55 },
      { value: '480p-10s', label: '480p · 10s', mult: 1, duration: 10, resolution: '480p', cr: 70 },
    ],
    default: [
      { value: 'std', label: 'Standard 5s', mult: 1, duration: 5 },
    ],
  },
  createpulse: {
    'cp:dreamina-seedance-2.0': [
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
    ],
    default: [
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
    ],
  },
  weavy: {},
  muse: {},
  framia: {
    'framia:gemini-omni-flash': [
      { value: '720p-10s', label: '720p · 10s', mult: 2, duration: 10, resolution: '720p', cr: 45 },
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 25 },
    ],
    'framia:seedance-2.0': [
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 25 },
      { value: '720p-10s', label: '720p · 10s', mult: 2, duration: 10, resolution: '720p', cr: 45 },
    ],
    'framia:seedance-2.0-fast': [
      { value: '720p-5s', label: '720p · 5s', mult: 1, duration: 5, resolution: '720p', cr: 15 },
      { value: '720p-10s', label: '720p · 10s', mult: 2, duration: 10, resolution: '720p', cr: 25 },
    ],
    'framia:kling-3.0-omni': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 40 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 80 },
    ],
    'framia:kling-3.0': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 30 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 60 },
    ],
    'framia:veo-3.1': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 90 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 180 },
    ],
    'framia:veo-3.1-fast': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 65 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 130 },
    ],
    'framia:wan-2.7': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 20 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 40 },
    ],
    'framia:happyhorse-1.1': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 28 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 56 },
    ],
    'framia:kling-avatar': [
      { value: '5s', label: 'Durasi 5s', mult: 1, duration: 5, cr: 40 },
      { value: '10s', label: 'Durasi 10s', mult: 2, duration: 10, cr: 80 },
    ],
    default: [
      { value: 'std', label: 'Standard', mult: 1, duration: 10, cr: 45 },
      { value: 'long', label: 'Long 15s', mult: 1.5, duration: 15, cr: 68 },
    ],
  },
  magnific: {
    default: [
      { value: 'std', label: 'Standard 5s', mult: 1, duration: 5 },
    ],
  },
  leonardo: {},
  gemini: { default: [] },
  openai: { default: [] },
  shotstack: { default: [] },
  creatomate: { default: [] },
  firefly: {
    default: [
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
    ],

    'firefly:veo-3.1-fast': [
      { value: '4s', label: '4 detik', mult: 1, duration: 4 },
      { value: '6s', label: '6 detik', mult: 1, duration: 6 },
      { value: '8s', label: '8 detik', mult: 1, duration: 8 },
    ],
    'firefly:veo-3.1': [
      { value: '4s', label: '4 detik', mult: 1, duration: 4 },
      { value: '6s', label: '6 detik', mult: 1, duration: 6 },
      { value: '8s', label: '8 detik', mult: 1, duration: 8 },
    ],
    'firefly:veo-3.1-ref': [
      { value: '8s', label: '8 detik', mult: 1, duration: 8 },
    ],
    'firefly:gemini-omni-flash': [
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
      { value: '8s', label: '8 detik', mult: 1, duration: 8 },
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
    ],
    'firefly:kling-3': [
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
      { value: '10s', label: '10 detik', mult: 2, duration: 10 },
      { value: '15s', label: '15 detik', mult: 3, duration: 15 },
    ],
    'firefly:kling-v3-pro-i2v': [
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
      { value: '10s', label: '10 detik', mult: 2, duration: 10 },
    ],
  },
  galleri5: {
    'g5:gemini-omni-flash-i2v': [
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, cr: 134, resolution: '720p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, cr: 134, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, cr: 134, resolution: '720p' },
    ],
    'g5:wan-2.7-i2v': [
      { value: '15s-1080p', label: '15 detik · 1080p', mult: 1, duration: 15, cr: 200, resolution: '1080p' },
      { value: '15s-720p', label: '15 detik · 720p', mult: 1, duration: 15, cr: 200, resolution: '720p' },
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 200, resolution: '1080p' },
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, cr: 200, resolution: '720p' },
      { value: '5s-1080p', label: '5 detik · 1080p', mult: 1, duration: 5, cr: 200, resolution: '1080p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, cr: 200, resolution: '720p' },
    ],
  },
  oneover: {
    'oo:grok-imagine-video': [
      { value: '15s-720p', label: '15 detik · 720p', mult: 1, duration: 15, cr: 210, resolution: '720p' },
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, cr: 140, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, cr: 70, resolution: '720p' },
      { value: '15s-480p', label: '15 detik · 480p', mult: 1, duration: 15, cr: 150, resolution: '480p' },
      { value: '10s-480p', label: '10 detik · 480p', mult: 1, duration: 10, cr: 100, resolution: '480p' },
      { value: '5s-480p', label: '5 detik · 480p', mult: 1, duration: 5, cr: 50, resolution: '480p' },
    ],
    'oo:seedance-2.0': [
      { value: '10s-720p', label: '10 detik · 720p · 🔊 audio', mult: 1, duration: 10, cr: 140, resolution: '720p', sound: 'on' },
      { value: '5s-720p', label: '5 detik · 720p · 🔊 audio', mult: 1, duration: 5, cr: 70, resolution: '720p', sound: 'on' },
      { value: '10s-480p', label: '10 detik · 480p · 🔊 audio', mult: 1, duration: 10, cr: 140, resolution: '480p', sound: 'on' },
      { value: '5s-480p', label: '5 detik · 480p · 🔊 audio', mult: 1, duration: 5, cr: 70, resolution: '480p', sound: 'on' },
    ],
    'oo:seedance-2.5': [
      { value: '30s-480p', label: '30 detik · 480p · 🔊 audio', mult: 1, duration: 30, cr: 630, resolution: '480p', sound: 'on' },
      { value: '20s-480p', label: '20 detik · 480p · 🔊 audio', mult: 1, duration: 20, cr: 420, resolution: '480p', sound: 'on' },
      { value: '15s-480p', label: '15 detik · 480p · 🔊 audio', mult: 1, duration: 15, cr: 315, resolution: '480p', sound: 'on' },
      { value: '10s-480p', label: '10 detik · 480p · 🔊 audio', mult: 1, duration: 10, cr: 210, resolution: '480p', sound: 'on' },
      { value: '5s-480p', label: '5 detik · 480p · 🔊 audio', mult: 1, duration: 5, cr: 105, resolution: '480p', sound: 'on' },
      { value: '10s-720p', label: '10 detik · 720p · 🔊 audio', mult: 1, duration: 10, cr: 470, resolution: '720p', sound: 'on' },
    ],
    'oo:gemini-omni-flash-preview': [
      { value: '10s-720p', label: '10 detik · 720p · 🔊 audio', mult: 1, duration: 10, cr: 200, resolution: '720p', sound: 'on' },
      { value: '8s-720p', label: '8 detik · 720p · 🔊 audio', mult: 1, duration: 8, cr: 160, resolution: '720p', sound: 'on' },
      { value: '6s-720p', label: '6 detik · 720p · 🔊 audio', mult: 1, duration: 6, cr: 120, resolution: '720p', sound: 'on' },
      { value: '4s-720p', label: '4 detik · 720p · 🔊 audio', mult: 1, duration: 4, cr: 80, resolution: '720p', sound: 'on' },
    ],
    default: [
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
    ],
  },
  genspark: {
    'gp:kling/v3': [
      { value: '10s', label: '10 detik · 720p', mult: 1, duration: 10, resolution: '720p' },
      { value: '5s', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
    ],
    'gp:kling/o3': [
      { value: '10s', label: '10 detik · 720p', mult: 1, duration: 10, resolution: '720p' },
      { value: '5s', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
    ],
    'gp:gemini/veo3.1': [
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, resolution: '1080p' },
      { value: '6s-1080p', label: '6 detik · 1080p', mult: 1, duration: 6, resolution: '1080p' },
      { value: '4s-1080p', label: '4 detik · 1080p', mult: 1, duration: 4, resolution: '1080p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, resolution: '720p' },
      { value: '6s-720p', label: '6 detik · 720p', mult: 1, duration: 6, resolution: '720p' },
      { value: '4s-720p', label: '4 detik · 720p', mult: 1, duration: 4, resolution: '720p' },
    ],
    'gp:minimax/h3': [
      { value: '15s-2k', label: '15 detik · 2K', mult: 1, duration: 15, resolution: '2k' },
      { value: '10s-2k', label: '10 detik · 2K', mult: 1, duration: 10, resolution: '2k' },
      { value: '5s-2k', label: '5 detik · 2K', mult: 1, duration: 5, resolution: '2k' },
    ],
    'gp:wan/v2.7': [
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
      { value: '5s-480p', label: '5 detik · 480p', mult: 1, duration: 5, resolution: '480p' },
    ],
    'gp:vidu/q3': [
      { value: '16s-1080p', label: '16 detik · 1080p', mult: 1, duration: 16, resolution: '1080p' },
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, resolution: '1080p' },
      { value: '5s-1080p', label: '5 detik · 1080p', mult: 1, duration: 5, resolution: '1080p' },
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
    ],
    'gp:runway/gen4_turbo': [
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
    ],
    'gp:pixverse/v6': [
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, resolution: '1080p' },
      { value: '5s-1080p', label: '5 detik · 1080p', mult: 1, duration: 5, resolution: '1080p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
    ],
    'gp:pixverse/c1': [
      { value: '15s-1080p', label: '15 detik · 1080p · 🔊 audio', mult: 1, duration: 15, resolution: '1080p', sound: 'on' },
      { value: '10s-1080p', label: '10 detik · 1080p · 🔊 audio', mult: 1, duration: 10, resolution: '1080p', sound: 'on' },
      { value: '5s-1080p', label: '5 detik · 1080p · 🔊 audio', mult: 1, duration: 5, resolution: '1080p', sound: 'on' },
      { value: '10s-720p', label: '10 detik · 720p · 🔊 audio', mult: 1, duration: 10, resolution: '720p', sound: 'on' },
    ],
    'gp:fal-ai/bytedance/seedance-2.0': [
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, resolution: '1080p' },
      { value: '5s-1080p', label: '5 detik · 1080p', mult: 1, duration: 5, resolution: '1080p' },
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
      { value: '10s-480p', label: '10 detik · 480p', mult: 1, duration: 10, resolution: '480p' },
      { value: '5s-480p', label: '5 detik · 480p', mult: 1, duration: 5, resolution: '480p' },
    ],
    'gp:xai/grok-imagine-video': [
      { value: '15s-1080p', label: '15 detik · 1080p', mult: 1, duration: 15, resolution: '1080p' },
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, resolution: '1080p' },
      { value: '5s-1080p', label: '5 detik · 1080p', mult: 1, duration: 5, resolution: '1080p' },
      { value: '10s-720p', label: '10 detik · 720p', mult: 1, duration: 10, resolution: '720p' },
      { value: '5s-720p', label: '5 detik · 720p', mult: 1, duration: 5, resolution: '720p' },
    ],
    default: [
      { value: '10s', label: '10 detik', mult: 1, duration: 10 },
      { value: '5s', label: '5 detik', mult: 1, duration: 5 },
    ],
  },
  riverside: {
    'rs:veo-3.1': [
      { value: '10s-4k', label: '10 detik · 4K', mult: 1, duration: 10, cr: 260, resolution: '4k' },
      { value: '8s-4k', label: '8 detik · 4K', mult: 1, duration: 8, cr: 208, resolution: '4k' },
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, cr: 208, resolution: '1080p' },
      { value: '4s-1080p', label: '4 detik · 1080p', mult: 1, duration: 4, cr: 104, resolution: '1080p' },
    ],
    'rs:gemini-omni-flash': [
      { value: '10s', label: '10 detik', mult: 1, duration: 10, cr: 90 },
      { value: '8s', label: '8 detik', mult: 1, duration: 8, cr: 72 },
      { value: '4s', label: '4 detik', mult: 1, duration: 4, cr: 36 },
    ],
    'rs:gemini-omni-flash-edit': [
      { value: '10s', label: '10 detik', mult: 1, duration: 10, cr: 90 },
      { value: '8s', label: '8 detik', mult: 1, duration: 8, cr: 72 },
      { value: '4s', label: '4 detik', mult: 1, duration: 4, cr: 36 },
    ],
    'rs:hailuo-2.3-pro': [
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 70, resolution: '1080p' },
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, cr: 56, resolution: '1080p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, cr: 56, resolution: '720p' },
      { value: '4s-720p', label: '4 detik · 720p', mult: 1, duration: 4, cr: 28, resolution: '720p' },
    ],
    'rs:happyhorse-1.1': [
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 120, resolution: '1080p' },
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, cr: 96, resolution: '1080p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, cr: 96, resolution: '720p' },
      { value: '4s-720p', label: '4 detik · 720p', mult: 1, duration: 4, cr: 48, resolution: '720p' },
    ],
    'rs:kling-3.0-pro': [
      { value: '10s-1080p', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 130, resolution: '1080p' },
      { value: '8s-1080p', label: '8 detik · 1080p', mult: 1, duration: 8, cr: 104, resolution: '1080p' },
      { value: '8s-720p', label: '8 detik · 720p', mult: 1, duration: 8, cr: 104, resolution: '720p' },
      { value: '4s-720p', label: '4 detik · 720p', mult: 1, duration: 4, cr: 52, resolution: '720p' },
    ],
    default: [
      { value: '8s', label: '8 detik', mult: 1, duration: 8 },
      { value: '4s', label: '4 detik', mult: 1, duration: 4 },
    ],
  },
  nexabot: {
    // Docs nexabot.id/api-docs: mode Google Vids t2v/sfv/i2v/extend menerima
    // parameter `duration` (default 15 detik, rentang 1–60) bersama
    // `resolution` 720|1080. `duration` 15 detik adalah opsi pertama (= default
    // upstream). r2v TIDAK punya parameter durasi (mengikuti video sumber) —
    // opsinya tetap pilihan resolusi saja.
    'nb:t2v': [
      { value: '15-720', label: '15 detik · 720p — cepat', mult: 1, duration: 15, cr: 0.3, resolution: '720' },
      { value: '15-1080', label: '15 detik · 1080p — lebih tajam, proses lebih lama', mult: 1, duration: 15, cr: 0.3, resolution: '1080' },
      { value: '10-720', label: '10 detik · 720p', mult: 1, duration: 10, cr: 0.3, resolution: '720' },
      { value: '10-1080', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 0.3, resolution: '1080' },
      { value: '5-720', label: '5 detik · 720p', mult: 1, duration: 5, cr: 0.3, resolution: '720' },
      { value: '5-1080', label: '5 detik · 1080p', mult: 1, duration: 5, cr: 0.3, resolution: '1080' },
    ],
    'nb:sfv': [
      { value: '15-720', label: '15 detik · 720p — cepat', mult: 1, duration: 15, cr: 0.3, resolution: '720' },
      { value: '15-1080', label: '15 detik · 1080p — lebih tajam, proses lebih lama', mult: 1, duration: 15, cr: 0.3, resolution: '1080' },
      { value: '10-720', label: '10 detik · 720p', mult: 1, duration: 10, cr: 0.3, resolution: '720' },
      { value: '10-1080', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 0.3, resolution: '1080' },
      { value: '5-720', label: '5 detik · 720p', mult: 1, duration: 5, cr: 0.3, resolution: '720' },
      { value: '5-1080', label: '5 detik · 1080p', mult: 1, duration: 5, cr: 0.3, resolution: '1080' },
    ],
    'nb:i2v': [
      { value: '15-720', label: '15 detik · 720p — cepat', mult: 1, duration: 15, cr: 0.3, resolution: '720' },
      { value: '15-1080', label: '15 detik · 1080p — lebih tajam, proses lebih lama', mult: 1, duration: 15, cr: 0.3, resolution: '1080' },
      { value: '10-720', label: '10 detik · 720p', mult: 1, duration: 10, cr: 0.3, resolution: '720' },
      { value: '10-1080', label: '10 detik · 1080p', mult: 1, duration: 10, cr: 0.3, resolution: '1080' },
      { value: '5-720', label: '5 detik · 720p', mult: 1, duration: 5, cr: 0.3, resolution: '720' },
      { value: '5-1080', label: '5 detik · 1080p', mult: 1, duration: 5, cr: 0.3, resolution: '1080' },
    ],
    'nb:r2v': [
      { value: '720', label: '720p — cepat', mult: 1, duration: 0, cr: 0.3, resolution: '720' },
      { value: '1080', label: '1080p — lebih tajam, proses lebih lama', mult: 1, duration: 0, cr: 0.3, resolution: '1080' },
    ],
    // Extend: hasil SELALU 1080p — upstream mengabaikan `resolution`, jadi
    // opsinya hanya pilihan durasi (15 detik = default upstream).
    'nb:extend': [
      { value: '15-1080', label: '15 detik · 1080p — otomatis (hasil selalu 1080p)', mult: 1, duration: 15, cr: 0.3, resolution: '1080' },
      { value: '10-1080', label: '10 detik · 1080p — otomatis (hasil selalu 1080p)', mult: 1, duration: 10, cr: 0.3, resolution: '1080' },
      { value: '5-1080', label: '5 detik · 1080p — otomatis (hasil selalu 1080p)', mult: 1, duration: 5, cr: 0.3, resolution: '1080' },
    ],
    // Omni Lama 10s: durasi tetap 10 detik, 720p/1080p, 0,2 kredit per video.
    // Dua opsi (resolusi saja) supaya dropdown tidak menawarkan durasi yang
    // ditolak upstream; `cr` dipakai untuk label biaya upstream.
    'nb:lama_t2v': [
      { value: '10-720', label: '10 detik · 720p — model omni_lama', mult: 1, duration: 10, cr: 0.2, resolution: '720' },
      { value: '10-1080', label: '10 detik · 1080p — model omni_lama', mult: 1, duration: 10, cr: 0.2, resolution: '1080' },
    ],
    'nb:lama_sfv': [
      { value: '10-720', label: '10 detik · 720p — model omni_lama', mult: 1, duration: 10, cr: 0.2, resolution: '720' },
      { value: '10-1080', label: '10 detik · 1080p — model omni_lama', mult: 1, duration: 10, cr: 0.2, resolution: '1080' },
    ],
    // ARKXVids 2.0: durasi 4–30 detik (default 10), tanpa parameter
    // resolusi — opsi hanya pilihan durasi. r2v/extend memakai duration_sec
    // yang sama (extend = tambahan di atas video sumber).
    'nb:nvx_t2v': [
      { value: '10', label: '10 detik — ARKXVids 2.0', mult: 1, duration: 10, cr: 0.5, resolution: '720' },
      { value: '15', label: '15 detik — ARKXVids 2.0', mult: 1, duration: 15, cr: 0.5, resolution: '720' },
      { value: '30', label: '30 detik — ARKXVids 2.0', mult: 1, duration: 30, cr: 0.5, resolution: '720' },
      { value: '5', label: '5 detik — ARKXVids 2.0', mult: 1, duration: 5, cr: 0.5, resolution: '720' },
    ],
    'nb:nvx_i2v': [
      { value: '10', label: '10 detik — ARKXVids 2.0', mult: 1, duration: 10, cr: 0.5, resolution: '720' },
      { value: '15', label: '15 detik — ARKXVids 2.0', mult: 1, duration: 15, cr: 0.5, resolution: '720' },
      { value: '30', label: '30 detik — ARKXVids 2.0', mult: 1, duration: 30, cr: 0.5, resolution: '720' },
      { value: '5', label: '5 detik — ARKXVids 2.0', mult: 1, duration: 5, cr: 0.5, resolution: '720' },
    ],
    'nb:nvx_r2v': [
      { value: '10', label: '10 detik hasil — ARKXVids 2.0', mult: 1, duration: 10, cr: 0.5, resolution: '720' },
      { value: '15', label: '15 detik hasil — ARKXVids 2.0', mult: 1, duration: 15, cr: 0.5, resolution: '720' },
      { value: '30', label: '30 detik hasil — ARKXVids 2.0', mult: 1, duration: 30, cr: 0.5, resolution: '720' },
    ],
    'nb:nvx_extend': [
      { value: '10', label: '+10 detik sambungan — ARKXVids 2.0', mult: 1, duration: 10, cr: 0.5, resolution: '1080' },
      { value: '15', label: '+15 detik sambungan — ARKXVids 2.0', mult: 1, duration: 15, cr: 0.5, resolution: '1080' },
      { value: '30', label: '+30 detik sambungan — ARKXVids 2.0', mult: 1, duration: 30, cr: 0.5, resolution: '1080' },
    ],
    // HappyWAN: 10 dtk = 0,5 Premium Credit (Rp500) · 15 dtk = 0,75 upstream, tarif member Rp1.500.
    // Resolusi tetap 480p dari upstream, jadi opsinya hanya durasi.
    'nb:hw_t2v': [
      { value: '10', label: '10 detik · 480p — Rp500', mult: 1, duration: 10, cr: 0.5, resolution: '480' },
      { value: '15', label: '15 detik · 480p — Rp1.500', mult: 1, duration: 15, cr: 0.75, resolution: '480' },
    ],
    'nb:hw_i2v': [
      { value: '10', label: '10 detik · 480p — Rp500', mult: 1, duration: 10, cr: 0.5, resolution: '480' },
      { value: '15', label: '15 detik · 480p — Rp1.500', mult: 1, duration: 15, cr: 0.75, resolution: '480' },
    ],
    // Model premium jalur web: durasi/resolusi tetap per model (Kling hanya
    // pilihan resolusi, durasi mengikuti video gerakan 3-15 detik).
    'nb:hw45_t2v': [
      { value: '45', label: '45 detik · 480p — Rp2.500 (2,5 Premium Credit)', mult: 1, duration: 45, cr: 1.5, resolution: '480' },
    ],
    'nb:hw45_i2v': [
      { value: '45', label: '45 detik · 480p — Rp2.500 (2,5 Premium Credit)', mult: 1, duration: 45, cr: 1.5, resolution: '480' },
    ],
    'nb:hw45_r2v': [
      { value: '45', label: '45 detik · 480p — Rp2.500 (2,5 Premium Credit)', mult: 1, duration: 45, cr: 1.5, resolution: '480' },
    ],
    'nb:sd25f_t2v': [
      { value: '30', label: '30 detik · 480p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 30, cr: 1.5, resolution: '480' },
    ],
    'nb:sd25f_i2v': [
      { value: '30', label: '30 detik · 480p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 30, cr: 1.5, resolution: '480' },
    ],
    'nb:sd25f_r2v': [
      { value: '30', label: '30 detik · 480p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 30, cr: 1.5, resolution: '480' },
    ],
    'nb:sd26f_t2v': [
      { value: '25', label: '25 detik · 720p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 25, cr: 1.5, resolution: '720' },
    ],
    'nb:sd26f_i2v': [
      { value: '25', label: '25 detik · 720p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 25, cr: 1.5, resolution: '720' },
    ],
    'nb:sd26f_r2v': [
      { value: '25', label: '25 detik · 720p — Rp2.000 (2 Premium Credit)', mult: 1, duration: 25, cr: 1.5, resolution: '720' },
    ],
    'nb:klingmc3': [
      { value: '720p', label: '720p — lebih cepat · Rp1.500 (1,5 Premium Credit)', mult: 1, duration: 0, cr: 1.5, resolution: '720p' },
      { value: '1080p', label: '1080p — lebih tajam, proses lebih lama · Rp1.500 (1,5 Premium Credit)', mult: 1, duration: 0, cr: 1.5, resolution: '1080p' },
    ],
    // `default` = mode non-video (img/music/tts): 0,15 kredit per request.
    default: [
      { value: '720', label: '720p', mult: 1, duration: 0, cr: 0.15, resolution: '720' },
      { value: '1080', label: '1080p', mult: 1, duration: 0, cr: 0.15, resolution: '1080' },
    ],
  },
  // MarkasTools belum dipasang ke halaman Image-to-Video (submit-nya lewat
  // /api/order/generate — dipasang bersama lib markastools.ts).
  markastools: {},
  freebeat: {},
  // Durasi ARKX PSbot terkunci per model; harga = tarif developer dalam Rupiah.
  posbot: (() => {
    const rows: Array<[string, number, number]> = [
      ['grok_imagine_2_15s', 2500, 15],
      ['grok_imagine_2_30s', 4000, 30],
      ['grok_imagine_15_video_720p', 1500, 15],
      ['betagrok_15s', 2000, 15],
      ['s2_seedance_25_30s', 6000, 30],
      ['seedance_25_30s_strict', 6000, 30],
      ['seedance_20_15s', 5000, 15],
      ['seedance_20_mini', 2500, 15],
      ['wan_30_hd', 3000, 15],
      ['wan3_hd_15s', 3000, 15],
      ['wan3_hd_30s', 4500, 30],
      ['wan_remix_720p', 2500, 15],
      ['minimax_h3', 2500, 15],
      ['minimax_h3_720p', 1500, 15],
      ['kling_25_turbo', 2500, 10],
      ['kling_26_pro_1080p', 3000, 10],
      ['kling_30_turbo', 3000, 15],
      ['omni_flash_sfv', 1000, 10],
      ['omni_flash_i2v', 1000, 10],
      ['omni_flash_11_720p', 1000, 10],
      ['omni_flash_12_1080p', 1000, 15],
      ['omni_flash_t2v', 1000, 10],
      ['omni_flash_r2v', 1000, 10],
      ['seedance_25_30s_r2v', 6000, 30],
      ['seedance_25_30s_strict_r2v', 6000, 30],
      ['seedance_20_mini_r2v', 3000, 15],
      ['kling_30_omni_r2v', 3500, 15],
      ['wan_30_r2v', 3000, 15],
      ['minimax_h3_r2v', 2500, 15],
    ]
    const out: Record<string, Array<{ value: string; label: string; mult: number; duration: number; cr?: number }>> = {}
    for (const [id, price, duration] of rows) {
      out[`pb:${id}`] = [{
        value: 'fixed',
        label: `${duration} detik · Rp ${price.toLocaleString('id-ID')}`,
        mult: 1,
        duration,
        cr: price,
      }]
    }
    return out
  })(),
  // Belum ada model RunningHub di halaman ini (app H3 VLOG sudah dihapus di RunningHub).
  runninghub: {},
  omni: {},
  kie: {},
  clipper: {},
  dirghi: Object.fromEntries(dirghiModelsByCategory('video').map((m) => [
    `dg:${m.id}`,
    (m.durations?.length ? m.durations : [Number.parseInt(m.durationLabel) || 15]).map((duration) => ({
      value: m.durations?.length ? `d${duration}` : 'fixed',
      label: `${duration} detik · ${m.resolution} · Rp ${m.price.toLocaleString('id-ID')}`,
      mult: 1,
      duration,
      cr: m.price,
      resolution: m.resolution,
    })),
  ])),
  // ARKX Studio: satu opsi per combo harga live (mode|durasi|resolusi).
  // Mode edit per-detik (HappyWAN): opsi hanya per resolusi — harga final
  // dihitung dari durasi video sumber ×2 saat generate.
  universeai:Object.fromEntries(universeAiImageToVideoCatalogEntries().map((e) => {
    if (UNIVERSEAI_MODELS[e.apiModel]?.editMode === e.mode) {
      const perRes = new Map<string, number>()
      for (const c of e.combos) perRes.set(c.resolution, Math.min(perRes.get(c.resolution) ?? Infinity, c.price))
      return [e.value, [...perRes.entries()].map(([res, minPrice]) => ({
        value: `edit|${res}`,
        label: `Sesuai video sumber (2×) · ${res} · mulai Rp${minPrice.toLocaleString('id-ID')}`,
        mult: 1,
        duration: 0,
        cr: minPrice,
        resolution: res,
      }))]
    }
    return [e.value, e.combos.map((c) => ({
      value: `${c.duration}|${c.resolution}`,
      label: `${c.duration} · ${c.resolution} · Rp ${c.price.toLocaleString('id-ID')}`,
      mult: 1,
      duration: Number.parseInt(c.duration, 10) || 15,
      cr: c.price,
      resolution: c.resolution,
    }))]
  })),
}

// Cermin harga CreatePulse bawaan. UI TIDAK memakai ini secara langsung
// lagi — harga efektif dibaca dari /api/public/pricing lewat
// src/lib/createpulsePricing.ts (bisa diubah admin di System Settings).
export const CP_PRICES: Record<string, number> = {
  'dreamina-seedance-2.0': 700,
}
export const getCreatepulseCost = (apiModel?: string) => apiModel ? (CP_PRICES[apiModel] ?? 700) : 700

export const RATIOS = ['16:9', '9:16', '1:1', '4:3']

/** Model-specific ratio restrictions (empty = use all RATIOS). */
export const MODEL_RATIO_RESTRICTIONS: Record<string, string[]> = {
  kling3_server10: ['9:16', '16:9'],
  kling21pro_server10: ['9:16', '16:9'],
  grok_imagine_s15: ['9:16', '16:9', '1:1', '4:3'],
  sora2_server10: [], // Sora 2: tanpa aspect_ratio — rasio mengikuti gambar sumber
  seedance2_multi_s15: ['9:16', '16:9', '1:1', '4:3'],
  seedance2_omni_server10: ['9:16', '16:9', '1:1', '4:3'],
  gemini_omni_12_server10: ['9:16', '16:9', '1:1', '4:3'],
  happywan_server19: ['9:16', '16:9', '1:1', '4:3'],
  seedance2_mini_omni_server23: ['9:16', '16:9', '1:1', '3:4', '4:3'],
  wan30_server19: [],
  wan30_omni_server23: ['9:16', '16:9', '3:4', '4:3'],
  gemini_omni_server19: ['9:16', '16:9', '1:1', '3:4', '4:3'],
  // ARKX Nxbot Omni Flash 1.2 (docs /api/v1/modes): ratio 1=landscape, 2=portrait
  // — 1:1 & 4:3 tidak didukung upstream. Kunci memakai `apiModel` (bukan nilai
  // model `nb:*`): halaman mencari batas lewat currentModel.apiModel.
  t2v: ['16:9', '9:16'],
  sfv: ['16:9', '9:16'],
  i2v: ['16:9', '9:16'],
  r2v: ['16:9', '9:16'],
  extend: ['16:9', '9:16'],
  // Model premium jalur web: aspek upstream 21:9/16:9/4:3/1:1/3:4/9:16,
  // disaring ke RATIOS halaman. Kling Motion Control tanpa aspek (auto) —
  // pemilih rasio tidak berpengaruh untuk model itu.
  happywan45_t2v: ['16:9', '9:16', '1:1', '4:3'],
  happywan45_i2v: ['16:9', '9:16', '1:1', '4:3'],
  happywan45_r2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance25flash_t2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance25flash_i2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance25flash_r2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance26flash_t2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance26flash_i2v: ['16:9', '9:16', '1:1', '4:3'],
  seedance26flash_r2v: ['16:9', '9:16', '1:1', '4:3'],
  // ARKX PSbot: video hanya menerima 9:16 / 16:9 / 1:1 (4:3 akan di-snap upstream).
  ...Object.fromEntries([
    'grok_imagine_2_15s', 'grok_imagine_2_30s', 'grok_imagine_15_video_720p',
    'betagrok_15s', 's2_seedance_25_30s', 'seedance_25_30s_strict', 'seedance_20_15s',
    'seedance_20_mini', 'wan_30_hd', 'wan_remix_720p', 'minimax_h3', 'minimax_h3_720p',
    'kling_25_turbo', 'kling_26_pro_1080p', 'kling_30_turbo', 'omni_flash_sfv', 'omni_flash_i2v',
    'omni_flash_t2v', 'omni_flash_r2v', 'seedance_25_30s_r2v', 'seedance_25_30s_strict_r2v',
    'seedance_20_mini_r2v',
    'kling_30_omni_r2v', 'wan_30_r2v', 'minimax_h3_r2v',
  ].map((id) => [id, ['16:9', '9:16', '1:1']])),
  omni_flash_11_720p: ['16:9', '9:16'],
  omni_flash_12_1080p: ['16:9', '9:16'],
  // Wan 3 HD: hanya 9:16 / 16:9
  wan3_hd_15s: ['16:9', '9:16'],
  wan3_hd_30s: ['16:9', '9:16'],
  ...Object.fromEntries(dirghiModelsByCategory('video').map((m) => [m.id, ['9:16', '16:9']])),
  // ARKX Studio: aspek per model dari katalog shared (disaring ke RATIOS halaman).
  ...Object.fromEntries(Object.values(UNIVERSEAI_MODELS).map((m) => [m.id, m.aspects.filter((a) => RATIOS.includes(a))])),
}

export const TEMPLATES = [
  { name: 'Cinematic Slow Pan', body: 'Cinematic slow camera pan, natural lighting, subtle wind on hair, subject stays centered' },
  { name: 'Dolly Zoom', body: 'Slow dolly zoom in, subject sharp, background bokeh, moody' },
  { name: 'Gentle Parallax', body: 'Gentle parallax movement, soft bokeh background, subject in focus' },
  { name: 'Dynamic Action', body: 'Dynamic camera movement, fast paced, energetic motion' },
]

export const CREATEPULSE_API = '/api/public/createpulse'
