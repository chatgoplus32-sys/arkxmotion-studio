import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  PREMIUM_BETA_MODELS,
  premiumBetaModel,
  premiumBetaMediaSlots,
  premiumBetaCekMedia,
  premiumBetaValidasiBody,
} from '../shared/premiumBetaSpec.ts'

const IMG = 'data:image/png;base64,iVBORw0KGgo='
const VID = 'data:video/mp4;base64,AAAA'
const AUD = 'data:audio/mpeg;base64,AAAA'
const uri = (kind: string) => (kind === 'image' ? IMG : kind === 'video' ? VID : AUD)

test('slot media 54 model x mode persis roles options Nexabot', () => {
  for (const m of PREMIUM_BETA_MODELS) {
    assert.ok(Object.keys(m.roles).length > 0, `${m.id} roles kosong`)
    for (const mode of m.modes) {
      const slots = premiumBetaMediaSlots(m, mode)
      if (mode === 't2v') assert.equal(slots.length, 0, `${m.id} t2v tanpa media`)
      else assert.ok(slots.length > 0, `${m.id} ${mode} harus punya slot`)
      for (const s of slots) assert.equal(s.max, m.roles[s.role], `${m.id} ${mode} ${s.role}`)
    }
  }
  // Keluarga kunci persis keluhan member: start/end frame, multi referensi,
  // extend sumber+referensi, avatar, motion, broll.
  const kling = premiumBetaModel('kling_ai_v3')!
  assert.deepEqual(premiumBetaMediaSlots(kling, 'i2v').map((s) => [s.role, s.min, s.max]),
    [['firstFrame', 1, 1], ['lastFrame', 0, 1]])
  const seedance = premiumBetaModel('seedance_two_point_zero')!
  assert.deepEqual(premiumBetaMediaSlots(seedance, 'r2v').map((s) => [s.role, s.max]),
    [['referenceImage', 9], ['referenceVideo', 3], ['referenceAudio', 3]])
  const ext = premiumBetaModel('seedance_v2_5_video_extended')!
  assert.deepEqual(premiumBetaMediaSlots(ext, 'extend').map((s) => [s.role, s.min, s.max]),
    [['sourceVideo', 1, 1], ['referenceImage', 0, 30], ['referenceAudio', 0, 10]])
  const veed = premiumBetaModel('veed_fabric_2_0')!
  assert.deepEqual(premiumBetaMediaSlots(veed, 'avatar').map((s) => [s.role, s.min]),
    [['sourceImage', 1], ['sourceAudio', 1]])
  const motion = premiumBetaModel('kling_ai_v3_motion_control')!
  assert.deepEqual(premiumBetaMediaSlots(motion, 'motion').map((s) => s.role), ['motionImage', 'motionVideo'])
  const script = premiumBetaModel('videogen_script_to_video')!
  assert.deepEqual(premiumBetaMediaSlots(script, 'r2v').map((s) => [s.role, s.max]), [['brollImage', 10], ['brollVideo', 3]])
  const ltx = premiumBetaModel('fal_ltx_2_3')!
  assert.deepEqual(premiumBetaMediaSlots(ltx, 'i2v').map((s) => s.role), ['sourceImage', 'lastFrame', 'sourceAudio'])
})

test('body upstream field peran kanonis untuk semua keluarga slot', () => {
  // i2v start+end frame: first_frame/last_frame, bukan images generik.
  const i2v = premiumBetaValidasiBody({ model: 'kling_ai_v3', mode: 'i2v', prompt: 'x', images: [IMG, IMG] })
  assert.equal(i2v.ok, true)
  if (i2v.ok) {
    assert.equal(i2v.upstreamBody.first_frame, IMG)
    assert.equal(i2v.upstreamBody.last_frame, IMG)
    assert.equal(i2v.upstreamBody.images, undefined)
  }
  // r2v multi: reference_* array penuh.
  const r2v = premiumBetaValidasiBody({
    model: 'seedance_two_point_zero', mode: 'r2v', prompt: 'x',
    images: [IMG, IMG], reference_videos: [VID], reference_audios: [AUD, AUD],
  })
  assert.equal(r2v.ok, true)
  if (r2v.ok) {
    assert.equal((r2v.upstreamBody.reference_images as unknown[]).length, 2)
    assert.equal((r2v.upstreamBody.reference_videos as unknown[]).length, 1)
    assert.equal((r2v.upstreamBody.reference_audios as unknown[]).length, 2)
  }
  // extend: video sumber wajib + referensi gambar/audio opsional.
  const ext = premiumBetaValidasiBody({
    model: 'seedance_v2_5_video_extended', mode: 'extend', prompt: 'x',
    videos: [VID], images: [IMG], reference_audios: [AUD],
  })
  assert.equal(ext.ok, true)
  if (ext.ok) {
    assert.equal(ext.upstreamBody.source_video, VID)
    assert.equal((ext.upstreamBody.reference_images as unknown[]).length, 1)
    assert.equal((ext.upstreamBody.reference_audios as unknown[]).length, 1)
  }
  // avatar + motion + broll field sumbernya masing-masing.
  const av = premiumBetaValidasiBody({ model: 'veed_fabric_2_0', mode: 'avatar', prompt: '', images: [IMG], audios: [AUD] })
  assert.equal(av.ok, true)
  if (av.ok) { assert.equal(av.upstreamBody.source_image, IMG); assert.equal(av.upstreamBody.source_audio, AUD) }
  const mo = premiumBetaValidasiBody({ model: 'kling_ai_v3_motion_control', mode: 'motion', prompt: 'x', images: [IMG], videos: [VID] })
  assert.equal(mo.ok, true)
  if (mo.ok) { assert.equal(mo.upstreamBody.motion_image, IMG); assert.equal(mo.upstreamBody.motion_video, VID) }
  const br = premiumBetaValidasiBody({ model: 'videogen_script_to_video', mode: 'r2v', prompt: 'x', images: [IMG], videos: [VID] })
  assert.equal(br.ok, true)
  if (br.ok) {
    assert.equal((br.upstreamBody.broll_images as unknown[]).length, 1)
    assert.equal((br.upstreamBody.broll_videos as unknown[]).length, 1)
  }
})

test('validasi slot menolak kombinasi salah sebelum potong saldo', () => {
  // t2v dengan media, i2v tanpa frame awal, i2v 3 gambar (slot cuma 2),
  // extend tanpa video sumber, avatar tanpa audio, r2v kosong,
  // audio referensi tanpa visual (Seedance refAudioNeedsVisual).
  assert.equal(premiumBetaValidasiBody({ model: 'wan3-beta', mode: 't2v', prompt: 'x', images: [IMG] }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'kling_ai_v3', mode: 'i2v', prompt: 'x' }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'kling_ai_v3', mode: 'i2v', prompt: 'x', images: [IMG, IMG, IMG] }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'seedance_v2_5_video_extended', mode: 'extend', prompt: 'x', images: [IMG] }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'veed_fabric_2_0', mode: 'avatar', prompt: '', images: [IMG] }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'seedance_two_point_zero', mode: 'r2v', prompt: 'x' }).ok, false)
  assert.equal(premiumBetaValidasiBody({ model: 'seedance_two_point_zero', mode: 'r2v', prompt: 'x', reference_audios: [AUD] }).ok, false)
  // Total referensi Seedance maks 9 walau per jenis masih muat.
  assert.equal(premiumBetaValidasiBody({
    model: 'seedance_two_point_zero', mode: 'r2v', prompt: 'x',
    images: Array(9).fill(IMG), reference_videos: [VID],
  }).ok, false)
  // Cek hitungan UI sejalan.
  const kling = premiumBetaModel('kling_ai_v3')!
  assert.match(premiumBetaCekMedia(kling, 'i2v', { images: 0, videos: 0, audios: 0 }) || '', /Frame awal/)
  assert.equal(premiumBetaCekMedia(kling, 'i2v', { images: 2, videos: 0, audios: 0 }), null)
  assert.match(premiumBetaCekMedia(kling, 'i2v', { images: 3, videos: 0, audios: 0 }) || '', /maks 2/)
})

test('matriks 54 model: body slot wajib saja selalu valid', () => {
  for (const m of PREMIUM_BETA_MODELS) {
    for (const mode of m.modes) {
      const slots = premiumBetaMediaSlots(m, mode)
      const body: Record<string, unknown> = { model: m.id, mode, prompt: m.promptMode === 'required' ? 'uji' : '' }
      for (const s of slots) {
        const perlu = mode === 'r2v' && s.role === slots[0].role ? 1 : s.min
        if (perlu > 0) body[s.field] = s.array ? Array(perlu).fill(uri(s.kind)) : uri(s.kind)
      }
      const hasil = premiumBetaValidasiBody(body)
      assert.equal(hasil.ok, true, `${m.id} ${mode}: ${hasil.ok ? '' : hasil.error}`)
    }
  }
})

test('UI Beta slot per peran terkunci (label, multi, tambah)', () => {
  const ui = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(ui, /premiumBetaMediaSlots\(nbBetaSpec\.model, nbBetaMode\)/)
  assert.match(ui, /nbBetaSlotLabel/)
  assert.match(ui, /premiumBetaCekMedia\(nbBetaSpec\.model, nbBetaMode/)
  assert.match(ui, /nbLampiranTambahGambar/)
  assert.match(ui, /nbLampiranTambahMedia/)
  assert.match(ui, /nbBetaMaksKind\('video'\) > 1/)
  assert.match(ui, /nbBetaMaksKind\('audio'\) > 1/)
  const rules = fs.readFileSync(new URL('../src/lib/nexabotMediaRules.ts', import.meta.url), 'utf8')
  assert.match(rules, /premiumBetaMediaSlots\(beta\.model, beta\.mode\)/)
})
