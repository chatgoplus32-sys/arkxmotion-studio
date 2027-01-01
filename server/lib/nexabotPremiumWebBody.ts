// Body submit endpoint web Premium Generator (POST /api/premium/generate),
// meniru PERSIS konstruksi composer web nexabot.id/premium-generator
// (recon bundle publik 20 Des 2026, chunk 5592 + page):
//
//   {mode, prompt, telegram_id: user.telegramid || "web", media: [...],
//    voice, ratio, aspect, ...(aspect_ratio ? {aspect_ratio} : {}),
//    resolution, duration, use_unlimited, ...extraBody /* {model} */}
//
// Nilai state composer untuk happywan45/seedance25flash/klingmotion3:
// - media SELALU array (kosong saat t2v), video sebelum gambar.
// - voice undefined (showVoice tidak dipasang halaman premium) dan aspect
//   undefined (hanya mode img) — keduanya hilang saat JSON.stringify.
// - ratio: state awal 1 (Landscape); toggle Landscape/Portrait hanya tampil
//   bila model tidak punya aspectRatios (klingmotion3), model lain tetap 1.
// - aspect_ratio hanya bila model punya aspectRatios (happywan45/
//   seedance25flash); klingmotion3 tidak mengirimnya.
// - resolution: ANGKA 720/1080 (state awal 720). showResolution mati untuk
//   happywan45/seedance25flash, jadi keduanya tetap mengirim 720 walau
//   output-nya 480p tetap; klingmotion3 memilih 720/1080.
// - duration undefined: durationModes [] untuk ketiga model.
// - use_unlimited: true — state awal composer true dan toggle-nya hanya
//   tampil bila unlimitedActive, sedangkan halaman premium memasang
//   unlimitedActive=false. Jadi web selalu mengirim true di jalur ini;
//   Premium Credit tetap yang ditagih (pesan refund upstream membuktikannya).
// - telegram_id "web" bila user tidak punya telegramid tertaut.
//
// Relay sebelumnya mengirim resolution "480p"/"720p", duration 45/30,
// use_unlimited false, tanpa media/ratio — job diterima lalu gagal di tahap
// "Preparing account" (collecting) backend magnific untuk happywan45 r2v dan
// seedance25flash t2v (live 20 Des 2026), Premium Credit di-refund upstream.

export interface PremiumWebBodyInput {
  model: string
  mode: string
  prompt: string
  /** Data URI media, video sebelum gambar (urutan composer web). */
  media: unknown[]
  /** Aspect pilihan member; hanya dipakai happywan45/seedance25flash. */
  aspectRatio?: string
  /** Resolusi Kling dari klien ("720p"/"1080p"); model lain diabaikan. */
  resolution?: string
  /** Durasi detik (MiniMax H3 5-15); model lama tanpa durationModes. */
  duration?: number
}

const MODEL_DENGAN_ASPECT_RATIO = new Set(['happywan45', 'seedance25flash', 'seedance26flash', 'minimax-h3'])
const ASPECT_PORTRAIT = new Set(['9:16', '3:4'])

export function premiumWebUpstreamBody(input: PremiumWebBodyInput): Record<string, unknown> {
  const { model, mode, prompt, media } = input
  // Kling tidak punya aspectRatios: composer menampilkan toggle
  // Landscape(1)/Portrait(2). Studio tidak meneruskan aspect untuk Kling,
  // jadi turunkan dari aspect klien bila ada, selain itu default web 1.
  const ratio =
    model === 'klingmotion3' && input.aspectRatio && ASPECT_PORTRAIT.has(input.aspectRatio) ? 2 : 1
  const resolution =
    model === 'klingmotion3' && input.resolution === '1080p' ? 1080
    : model === 'minimax-h3' && input.resolution === '480p' ? 480 : 720
  return {
    mode,
    prompt,
    telegram_id: 'web',
    media,
    ratio,
    ...(MODEL_DENGAN_ASPECT_RATIO.has(model) && input.aspectRatio
      ? { aspect_ratio: input.aspectRatio }
      : {}),
    resolution,
    ...(model === 'minimax-h3' && input.duration ? { duration: input.duration } : {}),
    use_unlimited: true,
    model,
  }
}
