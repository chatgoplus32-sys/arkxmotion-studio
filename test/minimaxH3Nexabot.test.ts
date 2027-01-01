// MiniMax H3 Premium Generator NexaBot: model minimax-h3, 0,3 Premium
// Credit upstream flat 5-15 dtk 480p/720p, t2v + i2v 1-9 gambar.
// Member ditagih Rp300 saldo Nxbot (unit lot 0), tidak gratis paket.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  NEXABOT_MODEL_PRICES,
  isPremiumCreditModelName,
  isPremiumWebModelName,
  premiumUnitsForModel,
} from '../shared/pricing.ts'
import {
  isPremiumWebModelName as isPremiumWebKlien,
  nexabotFreeForModel,
  premiumUnitsForModel as premiumUnitsKlien,
} from '../src/lib/nexabotWallet.ts'
import { NB_MEDIA_RULES, nbValidateMedia } from '../src/lib/nexabotMediaRules.ts'
import { PROVIDER_MODELS, QUALITY_OPTIONS, MODEL_RATIO_RESTRICTIONS } from '../src/pages/image-to-video/constants.ts'
import { premiumWebUpstreamBody } from '../server/lib/nexabotPremiumWebBody.ts'
import { parsePremiumAccess } from '../server/lib/nexabotPremiumWebAccess.ts'
import { nexabotPremiumWebRequestBody } from '../src/lib/nexabot.ts'

test('MiniMax H3: tarif Rp300, premium-web, unit lot 0, tidak gratis paket', () => {
  for (const model of ['minimax-h3_t2v', 'minimax-h3_i2v']) {
    assert.equal(NEXABOT_MODEL_PRICES[model], 300, model)
    assert.equal(isPremiumWebModelName(model), true, model)
    assert.equal(isPremiumCreditModelName(model), true, model)
    assert.equal(premiumUnitsForModel(model), 0, model)
    assert.equal(isPremiumWebKlien(model), true, model)
    assert.equal(premiumUnitsKlien(model), 0, model)
    assert.equal(nexabotFreeForModel({ unlimited: { active: true } } as any, model), false, model)
  }
})

test('MiniMax H3 katalog: t2v+i2v tampil, kualitas 5-15 dtk 480p/720p, rasio 6', () => {
  const katalog = PROVIDER_MODELS.nexabot.filter((m) => m.apiModel?.startsWith('minimax-h3_'))
  assert.equal(katalog.length, 2)
  assert.deepEqual(katalog.map((m) => m.upstreamModel), ['minimax-h3', 'minimax-h3'])
  for (const value of ['nb:minimaxh3_t2v', 'nb:minimaxh3_i2v']) {
    const opsi = QUALITY_OPTIONS.nexabot[value]
    assert.ok(opsi?.length, value)
    assert.equal(opsi[0].duration, 10)
    assert.deepEqual([...new Set(opsi.map((o) => o.duration))].sort((a, b) => a - b),
      [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    assert.deepEqual([...new Set(opsi.map((o) => o.resolution))].sort(), ['480p', '720p'])
  }
  assert.deepEqual(MODEL_RATIO_RESTRICTIONS['minimax-h3_i2v'],
    ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
})

test('MiniMax H3 media: t2v tanpa media, i2v 1-9 gambar', () => {
  assert.deepEqual(NB_MEDIA_RULES['minimax-h3_t2v'], { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 })
  assert.deepEqual(NB_MEDIA_RULES['minimax-h3_i2v'], { minImages: 1, maxImages: 9, minVideos: 0, maxVideos: 0 })
  assert.equal(nbValidateMedia('minimax-h3_i2v', 9, 0), null)
  assert.ok(nbValidateMedia('minimax-h3_i2v', 10, 0))
  assert.ok(nbValidateMedia('minimax-h3_i2v', 0, 0))
})

test('MiniMax H3 body upstream: model minimax-h3, duration + resolution angka + aspect_ratio', () => {
  const body = premiumWebUpstreamBody({
    model: 'minimax-h3', mode: 'i2v', prompt: 'Kucing sinematik',
    media: ['data:image/png;base64,AAA'], aspectRatio: '9:16',
    resolution: '480p', duration: 15,
  })
  assert.deepEqual(body, {
    mode: 'i2v',
    prompt: 'Kucing sinematik',
    telegram_id: 'web',
    media: ['data:image/png;base64,AAA'],
    ratio: 1,
    aspect_ratio: '9:16',
    resolution: 480,
    duration: 15,
    use_unlimited: true,
    model: 'minimax-h3',
  })
})

test('MiniMax H3 durasi pilihan terkirim persis, tanpa default 10 diam-diam', () => {
  // Regresi live 1 Jan 2027: UI/log menulis 15 detik dan hasil jadi
  // 10 detik karena durationSec tidak dimasukkan ke body relay.
  for (const durationSec of [5, 10, 15]) {
    const body = nexabotPremiumWebRequestBody({
      model: 'minimax-h3', mode: 'i2v', prompt: 'Affiliates produk',
      aspectRatio: '9:16', resolution: '720p', durationSec,
      images: ['data:image/png;base64,AAA'],
    })
    assert.equal(body.duration_sec, durationSec)
    assert.equal(
      premiumWebUpstreamBody({
        model: 'minimax-h3', mode: 'i2v', prompt: body.prompt,
        media: body.images, aspectRatio: body.aspect_ratio,
        resolution: body.resolution, duration: body.duration_sec,
      }).duration,
      durationSec,
    )
  }
  for (const durationSec of [undefined, 4, 16, 15.5]) {
    assert.throws(
      () => nexabotPremiumWebRequestBody({
        model: 'minimax-h3', mode: 't2v', prompt: 'x', durationSec,
      }),
      /durasi harus bilangan bulat 5-15 detik/,
    )
  }
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  const premiumRoute = route.slice(route.indexOf("router.post('/premium-web'"))
  assert.ok(!premiumRoute.includes('body.duration_sec ?? body.duration ?? 10'),
    'server premium-web tidak boleh menimpa durasi hilang dengan default 10')
})

test('MiniMax H3 akses premium: saldo 0,3 cukup untuk biaya 0,3, tidak untuk 1,5', () => {
  const data = { ok: true, access: { premiumBalance: 0.3, premiumActive: true } }
  assert.equal(parsePremiumAccess(data, { biaya: 0.3 }).state, 'aktif')
  assert.equal(parsePremiumAccess(data).state, 'tidak-aktif')
})

test('MiniMax H3 di grup premium di bawah ARKXVids, bukan panel Omni', () => {
  // Keputusan user 1 Jan 2027: tempat MiniMax barengan saat pilih premium
  // di bawah ARKXVids, jangan di panel Omni. Panel Omni kembali 2 kartu
  // (Omni Flash 1.2 + Omni Lama) dan picker jalur biasa tidak berisi
  // MiniMax — rumahnya hanya grup premium.
  const page = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  const premiumSection = page.slice(page.indexOf('◆ 1 · Pilih Model Premium'), page.indexOf('id="minimax-h3-premium"'))
  const idxArkxvids = premiumSection.indexOf("nama: 'ARKXVids 2.0'")
  const idxMiniMax = premiumSection.indexOf("nama: 'MiniMax H3 Premium'")
  assert.ok(idxArkxvids >= 0 && idxMiniMax > idxArkxvids, 'kartu MiniMax di bawah ARKXVids di grup premium')
  assert.ok(premiumSection.includes('Rp300'), 'harga Rp300 tampil di kartu premium')
  assert.ok(page.includes("premiumModel === 'minimax'"), 'panel mode MiniMax hidup di jalur premium')
  assert.ok(page.includes("setModel('nb:minimaxh3_i2v')") || page.includes("'nb:minimaxh3_i2v'"), 'handler pindah ke model MiniMax i2v')
  const omniSection = page.slice(page.indexOf('id="omni-nxbot"'), page.indexOf('4 · Pilih mau buat apa'))
  assert.ok(!omniSection.includes('MiniMax H3 Premium'), 'panel Omni tidak lagi berisi MiniMax')
  assert.ok(page.includes("startsWith('minimax-h3_')"), 'picker jalur biasa mengeluarkan MiniMax')
  // Tanpa gate role: kartu tidak dibungkus syarat admin.
  assert.ok(!/role === 'admin'[^}]*minimax/.test(page), 'admin+member sama')
})
