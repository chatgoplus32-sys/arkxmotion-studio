// Motion Control Seavi (server23 / 15 dtk) menjawab dengan mp4 tanpa stream audio.
// Pemulihannya: deteksi track audio dari log `ffmpeg -i`, lalu mux audio video
// referensi ke hasil. Kedua bagian itu pure — diuji tanpa ffmpeg & tanpa jaringan.

import test from 'node:test'
import assert from 'node:assert/strict'

import { hasAudioStream, jadwalSubtitle, muxAudioArgs, parseDurationSeconds, pecahSubtitle, replaceAudioArgs, replaceAudioSubtitleArgs } from '../src/lib/ffmpeg-compress.ts'

const VIDEO_ONLY = [
  'Input #0, mov,mp4,m4a,3gp,3g2,mj2, from "motion_result.mp4":',
  '  Duration: 00:00:15.04, start: 0.000000, bitrate: 1832 kb/s',
  '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x637661), yuv420p(progressive), 1080x1920, 1800 kb/s, 24 fps',
  '    handler_name    : VideoHandler',
]

const WITH_AUDIO = [
  ...VIDEO_ONLY,
  '  Stream #0:1(und): Audio: aac (LC) (mp4a / 0x61346D70), 44100 Hz, stereo, fltp, 128 kb/s (default)',
  '    handler_name    : SoundHandler',
]

test('hasAudioStream: true hanya bila ada stream Audio, bukan teks lain', () => {
  assert.equal(hasAudioStream(WITH_AUDIO), true)
  assert.equal(hasAudioStream(VIDEO_ONLY), false)
  assert.equal(hasAudioStream([]), false)
  // Baris metadata/encoder bukan stream — jangan dianggap suara.
  assert.equal(hasAudioStream(['    handler_name    : SoundHandler', '    vendor_id     : [0][0][0][0]']), false)
  // Format tanpa kurung codec juga harus dikenali.
  assert.equal(hasAudioStream(['  Stream #0:1: Audio: aac, 44100 Hz, stereo, 128 kb/s']), true)
})

test('parseDurationSeconds: ambil durasi dari baris Duration log ffmpeg', () => {
  assert.equal(parseDurationSeconds(VIDEO_ONLY), 15.04)
  assert.equal(parseDurationSeconds(['  Duration: 00:01:05.50, start: 0.000000, bitrate: 1832 kb/s']), 65.5)
  assert.equal(parseDurationSeconds(['tidak ada baris duration']), null)
  // 00:00:00.00 bukan durasi yang berguna → jangan dipakai jadi batas -t
  assert.equal(parseDurationSeconds(['  Duration: 00:00:00.00, start: 0.0']), null)
})

test('muxAudioArgs: audio dipotong sepanjang video hasil, bukan -shortest', () => {
  const args = muxAudioArgs('v.mp4', 'a.mp4', 'out.mp4', 15.04)
  assert.deepEqual(args, [
    '-i', 'v.mp4',
    '-i', 'a.mp4',
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', '15.040',
    '-movflags', '+faststart',
    'out.mp4',
  ])
  // -shortest akan memotong VIDEO bila audio referensi lebih pendek — jangan ada.
  assert.equal(args.includes('-shortest'), false)
  assert.equal(args[args.length - 1], 'out.mp4')
})

test('muxAudioArgs: tanpa durasi hasil tetap valid (tanpa -t)', () => {
  const args = muxAudioArgs('v.mp4', 'a.mp4', 'out.mp4', null)
  assert.equal(args.includes('-t'), false)
  assert.equal(args.includes('-shortest'), false)
  assert.deepEqual(args.slice(0, 6), ['-i', 'v.mp4', '-i', 'a.mp4', '-map', '0:v:0'])
})

test('replaceAudioArgs: voice-over pendek diberi silence sampai tepat 15 detik', () => {
  const args = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 11.5)
  assert.deepEqual(args.slice(0, 6), ['-i', 'scene.mp4', '-i', 'voice.wav', '-map', '0:v:0'])
  assert.ok(args.includes('aresample=48000,apad=whole_dur=15.000,atrim=0:15.000,asetpts=N/SR/TB'))
  assert.equal(args.some((arg) => arg.includes('atempo=')), false)
  assert.deepEqual(args.slice(-4), ['-t', '15.000', '-movflags', '+faststart', 'out.mp4'].slice(-4))
})

test('replaceAudioArgs: voice-over kepanjangan dipercepat seperlunya, bukan dipotong kasar', () => {
  const args = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 18)
  assert.ok(args.includes('aresample=48000,atempo=1.2000,apad=whole_dur=15.000,atrim=0:15.000,asetpts=N/SR/TB'))
})

test('subtitle: voiceover dipecah pendek dan dijadwalkan proporsional', () => {
  const teks = 'Air kotor disaring berlapis lapis sampai akhirnya jernih dan aman untuk diminum setiap hari'
  const potongan = pecahSubtitle(teks)
  assert.ok(potongan.length >= 2)
  assert.ok(potongan.every((t) => t.split(' ').length <= 6))
  const jadwal = jadwalSubtitle(teks, 12)
  assert.equal(jadwal[0].mulai, 0)
  assert.equal(jadwal[jadwal.length - 1].selesai, 12)
  for (let i = 1; i < jadwal.length; i++) assert.equal(jadwal[i].mulai, jadwal[i - 1].selesai)
  assert.deepEqual(jadwalSubtitle('', 12), [])
})

test('replaceAudioSubtitleArgs: overlay PNG per potongan + audio tetap 15 detik', () => {
  const jadwal = jadwalSubtitle('Halo dunia ini contoh subtitle otomatis untuk video', 10)
  const nama = jadwal.map((_, i) => `sub_${i}.png`)
  const args = replaceAudioSubtitleArgs('scene.mp4', 'voice.wav', nama, jadwal, 'out.mp4', 15, 10)
  assert.deepEqual(args.slice(0, 4), ['-i', 'scene.mp4', '-i', 'voice.wav'])
  for (const n of nama) assert.ok(args.includes(n))
  const filter = args[args.indexOf('-filter_complex') + 1]
  assert.ok(filter.includes("overlay=0:H-h:enable='between(t,0.000,"))
  assert.ok(filter.includes('[vout]'))
  assert.ok(filter.includes('apad=whole_dur=15.000'))
  assert.ok(args.includes('libx264'))
})

test('musik latar: dicampur pelan di bawah narator dengan fade', () => {
  const args = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 11, { name: 'musik.mp3', volume: 0.15 })
  assert.ok(args.includes('-stream_loop'))
  assert.ok(args.includes('musik.mp3'))
  const filter = args[args.indexOf('-filter_complex') + 1]
  assert.ok(filter.includes('volume=0.150'))
  assert.ok(filter.includes('afade=t=in'))
  assert.ok(filter.includes('afade=t=out'))
  assert.ok(filter.includes('amix=inputs=2:duration=first'))
  assert.ok(args.includes('copy'), 'video tetap di-copy tanpa subtitle')
})

test('musik latar + subtitle: input musik setelah PNG subtitle', () => {
  const jadwal = jadwalSubtitle('Halo dunia ini contoh subtitle', 8)
  const nama = jadwal.map((_, i) => `sub_${i}.png`)
  const args = replaceAudioSubtitleArgs('scene.mp4', 'voice.wav', nama, jadwal, 'out.mp4', 15, 8, { name: 'musik.mp3', volume: 0.2 })
  const filter = args[args.indexOf('-filter_complex') + 1]
  assert.ok(filter.includes(`[${2 + nama.length}:a]`), 'index input musik harus setelah subtitle')
  assert.ok(filter.includes('amix=inputs=2'))
  assert.ok(args.indexOf('musik.mp3') > args.indexOf(nama[nama.length - 1]))
})

test('replaceAudioArgs: renggangkanSuara — audio pendek diperlambat ringan, bukan diisi hening panjang (Dracin)', () => {
  // Audio 14 detik untuk scene 15 detik: diperlambat atempo 14/15 = 0,9333.
  const args = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 14, null, { renggangkanSuara: true })
  assert.ok(args.includes('aresample=48000,atempo=0.9333,apad=whole_dur=15.000,atrim=0:15.000,asetpts=N/SR/TB'))
  // Audio 11,5 detik (kasus video Isabella: suara ~9,6 detik lalu hening):
  // atempo dibatasi 0,85 — tidak boleh melambat sampai suara tidak natural.
  const pendek = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 11.5, null, { renggangkanSuara: true })
  assert.ok(pendek.some((a) => a.includes('atempo=0.8500')), 'perlambatan dibatasi atempo 0,85')
})

test('replaceAudioArgs: tanpa renggangkanSuara, perilaku lama dipertahankan (Narasi Bebas)', () => {
  const args = replaceAudioArgs('scene.mp4', 'voice.wav', 'out.mp4', 15, 14)
  assert.equal(args.some((arg) => arg.includes('atempo=')), false, 'tanpa opsi, audio pendek tidak diperlambat')
  assert.ok(args.includes('aresample=48000,apad=whole_dur=15.000,atrim=0:15.000,asetpts=N/SR/TB'))
})
