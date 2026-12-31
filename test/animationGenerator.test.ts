import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BAHASA_ANIMATION,
  BAHASA_ANIMATION_DEFAULT,
  DURASI_ANIMATION,
  DURASI_ANIMATION_DEFAULT,
  GAYA_ANIMATION,
  GAYA_ANIMATION_DEFAULT,
  MAKS_PROMPT_ANIMATION,
  SUBTITLE_ANIMATION,
  SUBTITLE_ANIMATION_DEFAULT,
  bahasaAnimation,
  durasiAnimationValid,
  estimasiBiayaAnimation,
  gayaAnimation,
  jumlahSceneAnimation,
  labelGayaTampil,
  subtitleAnimation,
  terapkanGayaAnimation,
  validasiPromptAnimation,
} from '../src/lib/animationGenerator.js'

test('5 gaya NexaBot persis, default Voxel 3D, preset unik', () => {
  assert.deepEqual(
    GAYA_ANIMATION.map((g) => g.label),
    ['Voxel 3D', 'Flat Vector', 'Paper Cutout', 'Low Poly', 'Retro Game'],
  )
  assert.equal(GAYA_ANIMATION_DEFAULT, 'voxel-3d')
  assert.equal(gayaAnimation(undefined).id, 'voxel-3d')
  assert.equal(gayaAnimation('ngawur').id, 'voxel-3d')
  assert.equal(new Set(GAYA_ANIMATION.map((g) => g.preset)).size, 5)
})

test('label panel hasil: Animation Generator gaya terpilih, mode lama gaya global', () => {
  const global = 'Microscopic 3D Pixar-style'
  for (const gaya of GAYA_ANIMATION) {
    assert.equal(labelGayaTampil('animasi', gaya.id, global), gaya.label)
  }
  assert.equal(labelGayaTampil('animasi', 'ngawur', global), 'Voxel 3D')
  assert.equal(labelGayaTampil('topik', 'voxel-3d', global), global)
  assert.equal(labelGayaTampil('narasi', 'voxel-3d', global), global)
  assert.equal(labelGayaTampil(null, 'voxel-3d', global), global)
})

test('preset gaya ditempel deterministik dan idempoten', () => {
  const sekali = terapkanGayaAnimation('A cat crosses a bridge.', 'paper-cutout')
  assert.ok(sekali.startsWith(gayaAnimation('paper-cutout').preset))
  assert.ok(sekali.endsWith('A cat crosses a bridge.'))
  assert.equal(terapkanGayaAnimation(sekali, 'paper-cutout'), sekali)
  assert.equal(terapkanGayaAnimation('', 'low-poly'), gayaAnimation('low-poly').preset)
})

test('durasi 30/45/60 default 30, scene = durasi/15', () => {
  assert.deepEqual([...DURASI_ANIMATION], [30, 45, 60])
  assert.equal(DURASI_ANIMATION_DEFAULT, 30)
  assert.equal(jumlahSceneAnimation(30), 2)
  assert.equal(jumlahSceneAnimation(45), 3)
  assert.equal(jumlahSceneAnimation(60), 4)
  assert.equal(durasiAnimationValid(15), 30)
  assert.equal(durasiAnimationValid('45'), 45)
  assert.equal(jumlahSceneAnimation(undefined), 2)
})

test('11 bahasa voice-over NexaBot, default Indonesian', () => {
  assert.deepEqual(
    BAHASA_ANIMATION.map((b) => b.label),
    ['Indonesian', 'English', 'Malay', 'Spanish', 'Portuguese', 'French', 'German', 'Hindi', 'Arabic', 'Japanese', 'Korean'],
  )
  assert.equal(BAHASA_ANIMATION_DEFAULT, 'indonesian')
  assert.equal(bahasaAnimation('japanese').namaNarasi, 'Japanese')
  assert.equal(bahasaAnimation('klingon').id, 'indonesian')
})

test('subtitle Karaoke/Bold/Clean/Box/Off terpetakan ke gaya ASS kita', () => {
  assert.deepEqual(
    SUBTITLE_ANIMATION.map((s) => [s.label, s.subStyle]),
    [
      ['Karaoke', 'karaoke'],
      ['Bold', 'bold'],
      ['Clean', 'classic'],
      ['Box', 'box'],
      ['Off', 'none'],
    ],
  )
  assert.equal(SUBTITLE_ANIMATION_DEFAULT, 'karaoke')
  assert.equal(subtitleAnimation('clean').subStyle, 'classic')
  assert.equal(subtitleAnimation(undefined).id, 'karaoke')
})

test('validasi prompt: wajib isi, maks 4000 karakter', () => {
  assert.equal(MAKS_PROMPT_ANIMATION, 4000)
  assert.equal(validasiPromptAnimation('').ok, false)
  assert.equal(validasiPromptAnimation('   ').ok, false)
  assert.equal(validasiPromptAnimation(undefined).ok, false)
  const pas = validasiPromptAnimation('a'.repeat(4000))
  assert.equal(pas.ok, true)
  const lebih = validasiPromptAnimation('a'.repeat(4001))
  assert.equal(lebih.ok, false)
  if (!lebih.ok) assert.match(lebih.error, /4000/)
  const trim = validasiPromptAnimation('  voxel explorer  ')
  assert.deepEqual(trim, { ok: true, prompt: 'voxel explorer' })
})

test('estimasi biaya = scene × harga per scene yang ada', () => {
  assert.deepEqual(estimasiBiayaAnimation(30, 150), { scene: 2, total: 300 })
  assert.deepEqual(estimasiBiayaAnimation(45, 150), { scene: 3, total: 450 })
  assert.deepEqual(estimasiBiayaAnimation(60, 150), { scene: 4, total: 600 })
  assert.deepEqual(estimasiBiayaAnimation(60, 0), { scene: 4, total: 0 })
})
