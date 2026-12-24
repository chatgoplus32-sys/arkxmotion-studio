// Jaminan narasi affiliate: voiceover TTS script+CTA dicampur di finishing
// untuk SEMUA gaya (POV + berorang), audio asli di-ducking, gagal TTS =
// video asli + reason (bukan error, bukan diam).
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

after(() => bersihkanTempDb())

const execFileAsync = promisify(execFile)
const {
  teksNarasiAffiliate,
  filterCampurNarasi,
  hitungTempoNarasi,
  campurNarasiKeVideo,
  jaminNarasiAffiliate,
} = await import('../server/lib/affiliateNarasi.ts')

test('teks narasi = script + CTA persis, yang kosong dilewati', () => {
  assert.equal(teksNarasiAffiliate('Cari kaos nyaman?', 'Cek keranjang kuning.'), 'Cari kaos nyaman? Cek keranjang kuning.')
  assert.equal(teksNarasiAffiliate('Hanya script', ''), 'Hanya script')
  assert.equal(teksNarasiAffiliate('', 'Hanya CTA'), 'Hanya CTA')
  assert.equal(teksNarasiAffiliate(null, undefined), '')
  assert.equal(teksNarasiAffiliate('  ', ' '), '')
})

test('filter campuran: voiceover loudnorm di depan, audio asli di-ducking', () => {
  const denganAsli = filterCampurNarasi({ adaAudioAsli: true })
  assert.match(denganAsli, /\[0:a\]volume=0\.12\[bg\]/)
  assert.match(denganAsli, /\[1:a\]loudnorm=I=-16:TP=-1\.5:LRA=11,apad\[vo\]/)
  assert.match(denganAsli, /amix=inputs=2:duration=first/)
  const tanpaAsli = filterCampurNarasi({ adaAudioAsli: false })
  assert.doesNotMatch(tanpaAsli, /amix/)
  assert.match(tanpaAsli, /loudnorm/)
  // Voiceover kepanjangan dipercepat supaya muat, dibatasi 1,6x.
  assert.match(filterCampurNarasi({ adaAudioAsli: true, tempo: 1.25 }), /atempo=1\.250/)
  assert.match(filterCampurNarasi({ adaAudioAsli: true, tempo: 3 }), /atempo=3\.000/)
  assert.doesNotMatch(filterCampurNarasi({ adaAudioAsli: true, tempo: 1 }), /atempo/)
})

test('jamin narasi: TTS gagal -> video asli + reason, tidak melempar', async () => {
  const asli = Buffer.from([1, 2, 3])
  const hasil = await jaminNarasiAffiliate(asli, { userId: 1, script: 'Halo', cta: 'Beli' }, {
    buatVoiceover: async () => { throw new Error('TTS sibuk (HTTP 429)') },
  })
  assert.equal(hasil.applied, false)
  assert.equal(hasil.buffer, asli)
  assert.match(hasil.reason || '', /TTS sibuk/)
})

test('jamin narasi: script+CTA kosong -> dilewati aman dengan reason', async () => {
  const asli = Buffer.from([4, 5])
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(asli, { userId: 1, script: '', cta: '' }, {
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(hasil.applied, false)
  assert.equal(hasil.buffer, asli)
  assert.match(hasil.reason || '', /kosong/)
  assert.equal(ttsDipanggil, false)
})

test('jamin narasi: teks persis script+CTA yang dikirim ke TTS', async () => {
  let teksTerkirim = ''
  const hasil = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 9, script: 'Kaos hitam putih biru.', cta: 'Cek keranjang kuning.' }, {
    buatVoiceover: async (_userId, text) => { teksTerkirim = text; return Buffer.from([8]) },
    campur: async (video, wav) => Buffer.concat([video, wav]),
  })
  assert.equal(teksTerkirim, 'Kaos hitam putih biru. Cek keranjang kuning.')
  assert.equal(hasil.applied, true)
  assert.deepEqual([...hasil.buffer], [7, 8])
})

test('campuran ffmpeg lokal: hasil punya track audio narasi yang keras', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-narasi-test-'))
  try {
    const videoFile = path.join(dir, 'video.mp4')
    const voFile = path.join(dir, 'vo.wav')
    // Video 3 detik + musik latar pelan; voiceover nada 3 detik lebih keras.
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=144x256:r=10:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3',
      '-filter:a', 'volume=0.05', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoFile,
    ])
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3', voFile,
    ])
    const hasil = await campurNarasiKeVideo(fs.readFileSync(videoFile), fs.readFileSync(voFile))
    const outFile = path.join(dir, 'out.mp4')
    fs.writeFileSync(outFile, hasil)
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_streams', '-show_format', '-of', 'json', outFile,
    ])
    const j = JSON.parse(stdout)
    assert.ok((j.streams || []).some((s: any) => s.codec_type === 'audio'), 'hasil campuran harus punya track audio')
    assert.ok(Math.abs(Number(j.format.duration) - 3) < 0.6, `durasi hasil ${j.format.duration} harus ~3 detik`)
    const { stderr } = await execFileAsync('ffmpeg', ['-i', outFile, '-af', 'volumedetect', '-f', 'null', '-'])
      .catch((e: any) => ({ stderr: String(e?.stderr || '') }))
    const mean = Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1])
    assert.ok(Number.isFinite(mean) && mean > -30, `volume narasi hasil harus jelas terdengar (mean ${mean} dB)`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('seal jalur satuan: halaman mengirim narasi, relay mencampur + melaporkan status', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /narasi: \[v\.script\.trim\(\), \(v\.cta \|\| ''\)\.trim\(\)\]/)
  assert.match(halaman, /narasi voiceover gagal dicampur/)
  const relay = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(relay, /jaminNarasiAffiliate\(bufferHasil, \{ userId, script: teksNarasi \}\)/)
  assert.match(relay, /startsWith\('affiliate-auto-'\)/)
  const klien = fs.readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  assert.match(klien, /narasi: opts\?\.narasi/)
})

test('timing narasi muat durasi: tuntas 0,3 detik sebelum video berakhir, tidak terpotong', () => {
  // Voiceover pas/lebih pendek: tempo normal.
  assert.equal(hitungTempoNarasi(10, 15), 1)
  assert.equal(hitungTempoNarasi(14.7, 15), 1)
  // Voiceover kepanjangan: dipercepat persis supaya selesai di durasi-0,3.
  const tempo = hitungTempoNarasi(20, 15)
  assert.ok(Math.abs(20 / tempo - 14.7) < 0.01, `selesai di ${20 / tempo} detik`)
  const tempoEkstrem = hitungTempoNarasi(29.4, 15)
  assert.ok(Math.abs(29.4 / tempoEkstrem - 14.7) < 0.01)
  assert.equal(hitungTempoNarasi(5, 0), 1)
})

test('anti-overclaim + anggaran kata aktif di panduan gaya POV/varian/berjalan', async () => {
  const { panduanNarasiAffiliate } = await import('../src/lib/affiliateAuto.ts')
  for (const gaya of ['Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan']) {
    const panduan = panduanNarasiAffiliate(gaya, 15, ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'])
    assert.match(panduan, /ATURAN ANTI OVERCLAIM/, gaya)
    assert.match(panduan, /MAKSIMAL 22 kata/, gaya)
    assert.match(panduan, /WAJIB selesai sebelum detik terakhir/, gaya)
  }
})

// retrigger deploy narasi affiliate
