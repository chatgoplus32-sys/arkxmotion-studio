// Katalog PosBot dokumen resmi 28 Des 2026 — model baru terdaftar di spec,
// harga member, relay binding, dan katalog UI video; payload per keluarga
// benar dan input salah ditolak sebelum saldo dipotong.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { buildPosbotPayload, getPosbotSpec, POSBOT_MODELS } from '../src/lib/posbot.js'
import { getPosbotCharge } from '../shared/pricing.js'
import { POSBOT_PRICE_FALLBACK } from '../src/lib/posbotPricing.js'
import { POSBOT_PARAM_SPECS, validatePosbotSubmitParams } from '../shared/relayParamBinding.js'
import { PSBOT_CATALOG, psbotMetaOfValue, psbotValidate } from '../src/lib/psbotUx.js'

const IMG = 'https://cdn.example.com/a.jpg'
const IMG2 = 'https://cdn.example.com/b.jpg'
const VID = 'https://cdn.example.com/a.mp4'
const AUD = 'https://cdn.example.com/a.mp3'

// id -> harga member (= tarif developer dokumen untuk model baru)
const BARU: Record<string, number> = {
  gpt_image_26_economy: 500, nano_banana_3: 500, flux_3_klein: 500, kling_image_4: 500,
  image_upscale: 500, magi_2_720p: 4500, seedance_2_5_15s: 4500, seedance_2_15s: 3000,
  kling_21_pro_10s: 3000, kling_25_turbo_10s: 3000, kling_3_10s: 3000, sora_2_10s: 3000,
  wan_3_15s: 4500, wan_3_omni_10s: 3000, wan_3_prime_15s: 4500, wan_3_prime_30s: 7500,
  happywan_15s: 4500, grok_imagine_1_5_720p_15s: 2500, grok_imagine_1_5_480p_15s: 1500,
  veo_3_1_lite_720p_8s: 1500, veo_3_1_fast_720p_8s: 2000, veo_3_1_lite_1080p_8s: 1500,
  veo_3_1_fast_1080p_8s: 2000, wan_2_6_flash_720p_10s: 2500, muse_video_2_0_720p_13s: 2000,
  pixverse_v7_480p_10s: 2000, seedance_2_mini_480p_15s: 2000, seedance_2_mini_720p_12s: 2500,
  minimax_hailuo_2_3_768p_10s: 2000, wan3_480p_30s: 4500, wan3_720p_30s: 5500,
  wan30prime_480p_30s: 4500, wan30prime_720p_30s: 5500, kling4_720p_20s: 4500,
  happywan_480p_25s: 2500, happywan_480p_30s: 7000, happywan_720p_30s: 9500,
  happywan_480p_45s: 8000, happywan_720p_45s: 10000, kling4_flash_720p_15s: 4000,
  kling4_720p_10s: 3500, posbot_motion_1080p_20s: 3000, seedance_2_5_r2v_15s: 4500,
  kling4_r2v_720p_10s: 4000, wan3_ref_720p_30s: 5500, kling4_ref_720p_15s: 4500,
  h3ref_720p_15s: 4500, sd26_720p_30s: 10000, sd26_flash_720p_30s: 9000,
  sd26_std_720p_30s: 4500, happywan_ref_480p_30s: 7000, happywan_ref_720p_30s: 9500,
  happywan_ref_480p_45s: 8000, happywan_ref_720p_45s: 10000, suno_v6_1: 600,
  suno_v6_1_wild: 600, voice_v4_tts: 600,
}

test('57 model baru dokumen terdaftar: spec, harga, relay sama', () => {
  assert.equal(Object.keys(BARU).length, 57)
  for (const [id, harga] of Object.entries(BARU)) {
    const spec = POSBOT_MODELS[id]
    assert.ok(spec, `${id} tidak ada di POSBOT_MODELS`)
    assert.equal(spec.price, harga, `${id} harga spec`)
    assert.equal(getPosbotCharge(id), harga, `${id} harga potong server`)
    assert.equal(POSBOT_PRICE_FALLBACK[id], harga, `${id} harga cermin UI`)
    assert.ok(POSBOT_PARAM_SPECS[id], `${id} tidak ada di relay binding`)
    assert.equal(POSBOT_PARAM_SPECS[id].imageMax, spec.imageMax ?? 0, `${id} imageMax relay`)
  }
})

test('model video baru tampil di katalog UI + constants', () => {
  const constants = readFileSync(new URL('../src/pages/image-to-video/constants.ts', import.meta.url), 'utf8')
  const videoBaru = Object.keys(BARU).filter((id) =>
    ['video', 'r2v'].includes(POSBOT_MODELS[id].category))
  assert.equal(videoBaru.length, 48)
  for (const id of videoBaru) {
    assert.ok(PSBOT_CATALOG.some((m) => m.value === `pb:${id}`), `${id} tidak di PSBOT_CATALOG`)
    assert.ok(constants.includes(`apiModel: '${id}'`), `${id} tidak di constants`)
    assert.ok(psbotMetaOfValue(`pb:${id}`), `${id} meta UI null`)
  }
  const motion = readFileSync(new URL('../src/pages/Motion.tsx', import.meta.url), 'utf8')
  assert.ok(motion.includes("key: 'pb:posbot_motion_1080p_20s'"))
})

test('payload keluarga baru: gambar multi, f2f, r2v gambar saja, v2v, audio opsional', () => {
  // GPT Image 2.6 Economy: prompt 20k + 16 foto
  const gpt = getPosbotSpec('gpt_image_26_economy')!
  const body = buildPosbotPayload(gpt, { prompt: 'x'.repeat(20000), imageUrls: Array.from({ length: 16 }, (_, i) => `${IMG}?${i}`) })
  assert.equal((body.image_urls as string[]).length, 16)
  assert.throws(() => buildPosbotPayload(gpt, { prompt: 'halo', imageUrls: Array.from({ length: 17 }, (_, i) => `${IMG}?${i}`) }), /0-16 gambar/)
  // Wan 3.0 720p 30s f2f: 2 foto + mode terkirim
  const wan = getPosbotSpec('wan3_720p_30s')!
  assert.deepEqual(
    buildPosbotPayload(wan, { prompt: 'bergerak', imageUrls: [IMG, IMG2], mode: 'f2f', aspectRatio: '9:16' }),
    { model: 'wan3_720p_30s', notify_telegram: false, prompt: 'bergerak', image_url: IMG, image_urls: [IMG, IMG2], aspect_ratio: '9:16', mode: 'f2f' },
  )
  assert.throws(() => buildPosbotPayload(wan, { prompt: 'bergerak', mode: 'f2f' }), /f2f membutuhkan/)
  // HappyWan R2V: 50 foto referensi, tanpa video
  const hw = getPosbotSpec('happywan_ref_720p_45s')!
  assert.equal(buildPosbotPayload(hw, { prompt: 'tiru', imageUrls: [IMG, IMG2], mode: 'r2v' }).model, 'happywan_ref_720p_45s')
  assert.throws(() => buildPosbotPayload(hw, { prompt: 'tiru', imageUrls: [IMG], videoUrl: VID }), /tidak menerima video/)
  // Seedance 2.6 Flash v2v: video acuan wajib di mode v2v, foto di i2v
  const sd = getPosbotSpec('sd26_flash_720p_30s')!
  assert.equal(buildPosbotPayload(sd, { prompt: 'lanjut', videoUrl: VID, mode: 'v2v' }).mode, 'v2v')
  assert.throws(() => buildPosbotPayload(sd, { prompt: 'lanjut', mode: 'v2v' }), /v2v membutuhkan/)
  assert.equal(buildPosbotPayload(sd, { prompt: 'hidup', imageUrl: IMG, mode: 'i2v' }).mode, 'i2v')
  // Wan 3.0 Prime: audio + video opsional diteruskan
  const prime = getPosbotSpec('wan_3_prime_15s')!
  const pb = buildPosbotPayload(prime, { prompt: 'gerak', imageUrl: IMG, videoUrl: VID, audioUrl: AUD, mode: 'i2v' })
  assert.equal(pb.audio_url, AUD)
  assert.equal(pb.video_url, VID)
  // Wan 3.0 Omni: maks 2 video acuan
  const omni = getPosbotSpec('wan_3_omni_10s')!
  assert.deepEqual(
    buildPosbotPayload(omni, { prompt: 'gerak', imageUrl: IMG, videoUrls: [VID, VID + '2'] }).video_urls,
    [VID, VID + '2'],
  )
  assert.throws(
    () => buildPosbotPayload(omni, { prompt: 'gerak', imageUrl: IMG, videoUrls: [VID, VID + '2', VID + '3'] }),
    /maks 2 video/,
  )
  // Suno v6.1 instrumental tanpa lirik; Voice V4 prompt 3000
  const suno = getPosbotSpec('suno_v6_1')!
  assert.equal(buildPosbotPayload(suno, { prompt: 'pop', instrumental: true }).instrumental, true)
  const tts = getPosbotSpec('voice_v4_tts')!
  assert.equal(buildPosbotPayload(tts, { prompt: 'halo', voice: 'id-ID-Standard-A' }).voice, 'id-ID-Standard-A')
})

test('relay binding menerima payload baru sah, menolak yang mahal/asing', () => {
  assert.equal(validatePosbotSubmitParams({ model: 'sd26_720p_30s', prompt: 'x', mode: 'r2v', image_urls: [IMG, IMG2], aspect_ratio: '9:16' }), null)
  assert.equal(validatePosbotSubmitParams({ model: 'wan_3_omni_10s', prompt: 'x', image_url: IMG, video_urls: [VID, VID] }), null)
  assert.match(validatePosbotSubmitParams({ model: 'wan_3_omni_10s', prompt: 'x', image_url: IMG, video_urls: [VID, VID, VID] })!, /maks 2 video/)
  assert.match(validatePosbotSubmitParams({ model: 'happywan_ref_720p_45s', prompt: 'x', image_url: IMG, video_url: VID })!, /tidak menerima video/)
  assert.match(validatePosbotSubmitParams({ model: 'suno_v6_1', prompt: 'x', lyrics: 'la' })!, /lirik/)
  assert.equal(validatePosbotSubmitParams({ model: 'suno_v6_1', prompt: 'x', instrumental: true }), null)
  assert.match(validatePosbotSubmitParams({ model: 'model_asing', prompt: 'x' })!, /tidak ada di katalog/)
})

test('validasi UI: audio opsional lolos, video berlebih ditolak sebelum potong', () => {
  const meta = psbotMetaOfValue('pb:wan_3_prime_15s')!
  assert.equal(psbotValidate(meta, 'i2v', 'bergerak', { images: 1, videos: 1, audios: 1 }), null)
  const omni = psbotMetaOfValue('pb:wan_3_omni_10s')!
  assert.match(psbotValidate(omni, 'i2v', 'bergerak', { images: 1, videos: 3, audios: 0 })!, /maks 2 video/)
  const hw = psbotMetaOfValue('pb:happywan_ref_720p_45s')!
  assert.equal(psbotValidate(hw, 'r2v', 'tiru', { images: 2, videos: 0, audios: 0 }), null)
})
