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
  RASIO_ANIMATION,
  SUBTITLE_ANIMATION,
  SUBTITLE_ANIMATION_DEFAULT,
  bahasaAnimation,
  durasiAnimationValid,
  estimasiBiayaAnimation,
  gayaAnimation,
  jumlahSceneAnimation,
  keadaanBatchAnimation,
  labelTahapAnimation,
  labelGayaTampil,
  rasioAnimation,
  terapkanRasioAnimation,
  subtitleAnimation,
  terapkanGayaAnimation,
  validasiPromptAnimation,
} from '../src/lib/animationGenerator.js'

test('5 gaya NexaBot persis, default Voxel 3D, preset unik', () => {
  assert.deepEqual(
    GAYA_ANIMATION.map((g) => g.label),
    ['Voxel 3D', 'Flat 2D', 'Cartoon', 'Cinematic', 'Isometric'],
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
  const sekali = terapkanGayaAnimation('A cat crosses a bridge.', 'cartoon')
  assert.ok(sekali.startsWith(gayaAnimation('cartoon').preset))
  assert.ok(sekali.endsWith('A cat crosses a bridge.'))
  assert.equal(terapkanGayaAnimation(sekali, 'cartoon'), sekali)
  assert.equal(terapkanGayaAnimation('', 'isometric'), gayaAnimation('isometric').preset)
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

test('20 bahasa voice-over NexaBot, default Indonesian', () => {
  assert.deepEqual(
    BAHASA_ANIMATION.map((b) => b.label),
    ['Indonesian', 'English', 'Malay', 'Spanish', 'Portuguese', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Chinese', 'Hindi', 'Arabic', 'Russian', 'Dutch', 'Polish', 'Turkish', 'Vietnamese', 'Thai', 'Filipino'],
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

test('keadaan batch: semua scene done tanpa merged_url = antre-gabung, bukan gagal', () => {
  const done2 = [{ status: 'done' }, { status: 'done' }]
  // Regresi tes live 31 Des: 2/2 scene berhasil tetapi banner gagal dan
  // tidak ada gabungan — keadaan ini harus mengantrekan merge.
  assert.equal(keadaanBatchAnimation({ status: 'done', merge_status: '', merged_url: '', scenes: done2 }).keadaan, 'antre-gabung')
  assert.equal(keadaanBatchAnimation({ status: 'failed', merge_status: '', merged_url: '', scenes: done2 }).keadaan, 'antre-gabung')
  assert.equal(keadaanBatchAnimation({ status: 'done', merge_status: 'done', merged_url: 'https://cdn/g.mp4', scenes: done2 }).keadaan, 'sukses')
  assert.equal(keadaanBatchAnimation({ status: 'done', merge_status: 'queued', merged_url: '', scenes: done2 }).keadaan, 'menggabung')
  assert.equal(keadaanBatchAnimation({ status: 'running', merge_status: '', merged_url: '', scenes: [{ status: 'done' }, { status: 'generating' }] }).keadaan, 'berjalan')
  assert.equal(keadaanBatchAnimation({ status: 'failed', merge_status: '', merged_url: '', scenes: [{ status: 'done' }, { status: 'error' }] }).keadaan, 'gagal')
  assert.equal(keadaanBatchAnimation({ status: 'done', merge_status: 'failed', merged_url: '', scenes: done2 }).keadaan, 'gagal')
  assert.equal(keadaanBatchAnimation({ status: 'stopped', merge_status: '', merged_url: '', scenes: [{ status: 'done' }, { status: 'stopped' }] }).keadaan, 'dihentikan')
  const hitung = keadaanBatchAnimation({ status: 'failed', scenes: [{ status: 'done' }, { status: 'error' }] })
  assert.deepEqual([hitung.selesai, hitung.total, hitung.gagal], [1, 2, 1])
})

test('rasio: hanya 16:9/9:16, instruksi komposisi idempoten', () => {
  assert.deepEqual(RASIO_ANIMATION.map((r) => r.id), ['16:9', '9:16'])
  assert.equal(rasioAnimation('9:16').desc, 'Portrait')
  assert.equal(rasioAnimation('1:1').id, '16:9', 'rasio tak didukung jatuh ke default')
  const sekali = terapkanRasioAnimation('A cat runs.', '9:16')
  assert.ok(sekali.includes('9:16 portrait'))
  assert.equal(terapkanRasioAnimation(sekali, '9:16'), sekali, 'tidak dobel')
  assert.ok(terapkanRasioAnimation('A cat runs.', '16:9').includes('16:9 landscape'))
})

test('label tahap proses mirip NexaBot, tanpa istilah scene/batch', () => {
  assert.equal(labelTahapAnimation('storyboard'), 'Writing the storyboard…')
  assert.ok(labelTahapAnimation('generating', 2, 4).startsWith('Generating voice, music & animation 2/4'))
  assert.ok(labelTahapAnimation('finishing').startsWith('Adding voice, subtitles & finishing render'))
  for (const l of [labelTahapAnimation('storyboard'), labelTahapAnimation('generating', 1, 2), labelTahapAnimation('finishing')])
    assert.ok(!/scene|batch/i.test(l), l)
})
