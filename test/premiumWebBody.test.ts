// ─── Bentuk body submit premium-web meniru composer web ────────────────
// Live 20 Des 2026: happywan45 r2v dan seedance25flash t2v diterima
// upstream lalu gagal di "Preparing account", Premium Credit di-refund.
// Body relay lama berbeda dari web (resolution "480p", duration 45/30,
// use_unlimited false, tanpa media/ratio). Yang dikunci di sini: bentuk
// persis composer nexabot.id/premium-generator per model/mode.
import test from 'node:test'
import assert from 'node:assert/strict'
import { premiumWebUpstreamBody } from '../server/lib/nexabotPremiumWebBody.ts'

test('seedance25flash t2v: media array kosong, ratio 1, resolution angka 720, tanpa duration', () => {
  const body = premiumWebUpstreamBody({
    model: 'seedance25flash', mode: 't2v', prompt: 'Kucing ilmuwan',
    media: [], aspectRatio: '9:16', resolution: '480p',
  })
  assert.deepEqual(body, {
    mode: 't2v',
    prompt: 'Kucing ilmuwan',
    telegram_id: 'web',
    media: [],
    ratio: 1,
    aspect_ratio: '9:16',
    resolution: 720,
    use_unlimited: true,
    model: 'seedance25flash',
  })
  assert.equal('duration' in body, false)
  assert.equal('voice' in body, false)
  assert.equal('aspect' in body, false)
})

test('seedance26flash i2v: aspect_ratio ikut seperti 2.5 Flash, resolution angka 720, tanpa duration', () => {
  const body = premiumWebUpstreamBody({
    model: 'seedance26flash', mode: 'i2v', prompt: 'Storyboard produk',
    media: ['data:image/png;base64,AAA'], aspectRatio: '9:16',
  })
  assert.equal(body.model, 'seedance26flash')
  assert.equal(body.aspect_ratio, '9:16')
  assert.equal(body.ratio, 1)
  assert.equal(body.resolution, 720)
  assert.equal('duration' in body, false)
})

test('happywan45 r2v: media diteruskan apa adanya, aspect_ratio ikut, resolution tetap 720', () => {
  const media = ['data:video/mp4;base64,AAA', 'data:image/png;base64,BBB']
  const body = premiumWebUpstreamBody({
    model: 'happywan45', mode: 'r2v', prompt: 'Animasikan storyboard tanpa grid',
    media, aspectRatio: '9:16', resolution: '480p',
  })
  assert.deepEqual(body, {
    mode: 'r2v',
    prompt: 'Animasikan storyboard tanpa grid',
    telegram_id: 'web',
    media,
    ratio: 1,
    aspect_ratio: '9:16',
    resolution: 720,
    use_unlimited: true,
    model: 'happywan45',
  })
})

test('happywan45 i2v aspect landscape: ratio tetap 1 (toggle ratio tidak tampil di web)', () => {
  const body = premiumWebUpstreamBody({
    model: 'happywan45', mode: 'i2v', prompt: 'x',
    media: ['data:image/png;base64,AAA'], aspectRatio: '16:9',
  })
  assert.equal(body.ratio, 1)
  assert.equal(body.aspect_ratio, '16:9')
  assert.equal(body.resolution, 720)
})

test('klingmotion3 motion 720p: tanpa aspect_ratio/duration, resolution angka 720', () => {
  const media = ['data:video/mp4;base64,AAA', 'data:image/png;base64,BBB']
  const body = premiumWebUpstreamBody({
    model: 'klingmotion3', mode: 'motion', prompt: 'Motion control',
    media, aspectRatio: '16:9', resolution: '720p',
  })
  assert.deepEqual(body, {
    mode: 'motion',
    prompt: 'Motion control',
    telegram_id: 'web',
    media,
    ratio: 1,
    resolution: 720,
    use_unlimited: true,
    model: 'klingmotion3',
  })
  assert.equal('aspect_ratio' in body, false)
  assert.equal('duration' in body, false)
})

test('klingmotion3 1080p portrait: resolution 1080, ratio 2', () => {
  const body = premiumWebUpstreamBody({
    model: 'klingmotion3', mode: 'motion', prompt: 'x',
    media: ['data:video/mp4;base64,AAA', 'data:image/png;base64,BBB'],
    aspectRatio: '9:16', resolution: '1080p',
  })
  assert.equal(body.resolution, 1080)
  assert.equal(body.ratio, 2)
  assert.equal('aspect_ratio' in body, false)
})
