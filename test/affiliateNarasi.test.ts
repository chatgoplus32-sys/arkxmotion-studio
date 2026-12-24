// Narasi affiliate per gaya: berorang = dialog asli Omni 1.2 dipertahankan
// (tanpa TTS overlay/ducking, fallback TTS hanya bila nyaris bisu);
// POV = voiceover TTS dicampur, audio asli di-ducking. Gagal = video
// asli + reason (bukan error, bukan diam).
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
  hitungPacingNarasi,
  segmenDariSilence,
  campurNarasiKeVideo,
  jaminNarasiAffiliate,
  modeNarasiAffiliate,
  parseInfoAudioAsliAffiliate,
  alasanFallbackTtsAffiliate,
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
  const hasil = await jaminNarasiAffiliate(asli, { userId: 1, script: 'Halo', cta: 'Beli', style: 'Review POV' }, {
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
  const hasil = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 9, script: 'Kaos hitam putih biru.', cta: 'Cek keranjang kuning.', style: 'Unboxing POV' }, {
    buatVoiceover: async (_userId, text) => { teksTerkirim = text; return Buffer.from([8]) },
    campur: async (video, wav) => Buffer.concat([video, wav]),
  })
  assert.equal(teksTerkirim, 'Kaos hitam putih biru. Cek keranjang kuning.')
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'tts')
  assert.deepEqual([...hasil.buffer], [7, 8])
})


test('mode narasi: POV = TTS overlay, berorang/berjalan = dialog Omni', () => {
  assert.equal(modeNarasiAffiliate('Review POV'), 'pov-tts')
  assert.equal(modeNarasiAffiliate('Unboxing POV'), 'pov-tts')
  assert.equal(modeNarasiAffiliate('Pamer Varian Model Berjalan'), 'berorang-omni')
  assert.equal(modeNarasiAffiliate('Product Review'), 'berorang-omni')
  assert.equal(modeNarasiAffiliate(''), 'berorang-omni')
})

test('berorang: suara asli Omni terdengar -> dipertahankan, TTS tidak dipanggil', async () => {
  const asli = Buffer.from([1, 2, 3])
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(asli, {
    userId: 1, script: 'Kaos hitam ini nyaman.', cta: 'Cek keranjang.', style: 'Pamer Varian Model Berjalan',
  }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -22, maxDb: -2, heningDetik: 2 }),
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.equal(hasil.buffer, asli, 'buffer asli tidak ditimpa/di-ducking')
  assert.equal(ttsDipanggil, false)
})

test('berorang: audio asli nyaris bisu -> fallback TTS overlay + alasan tercatat', async () => {
  let teksTerkirim = ''
  const hasil = await jaminNarasiAffiliate(Buffer.from([7]), {
    userId: 1, script: 'Kaos hitam ini nyaman.', cta: 'Cek keranjang.', style: 'Product Review',
  }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -52, maxDb: -35, heningDetik: 14.5 }),
    buatVoiceover: async (_u, text) => { teksTerkirim = text; return Buffer.from([8]) },
    campur: async (video, wav) => Buffer.concat([video, wav]),
  })
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'tts-fallback')
  assert.match(hasil.reason || '', /fallback TTS overlay: audio asli nyaris bisu/)
  assert.equal(teksTerkirim, 'Kaos hitam ini nyaman. Cek keranjang.')
  assert.deepEqual([...hasil.buffer], [7, 8])
})

test('berorang: probe gagal -> suara asli dipertahankan, bukan ditimpa TTS', async () => {
  const asli = Buffer.from([5])
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(asli, {
    userId: 1, script: 'Halo', cta: 'Beli', style: 'UGC Product',
  }, {
    probeAudioAsli: async () => { throw new Error('ffprobe mati') },
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.equal(hasil.buffer, asli)
  assert.match(hasil.reason || '', /probe audio asli gagal/)
  assert.equal(ttsDipanggil, false)
})

test('deteksi bisu konservatif: ucapan pelan lolos, tanpa audio/hening total fallback', () => {
  const dasar = { adaAudio: true, durasiDetik: 15, meanDb: -30, maxDb: -6, heningDetik: 3 }
  assert.equal(alasanFallbackTtsAffiliate(dasar), null)
  assert.match(alasanFallbackTtsAffiliate({ ...dasar, adaAudio: false })!, /tidak punya track audio/)
  assert.match(alasanFallbackTtsAffiliate({ ...dasar, meanDb: -46 })!, /nyaris bisu/)
  assert.match(alasanFallbackTtsAffiliate({ ...dasar, maxDb: -29 })!, /sangat pelan/)
  assert.match(alasanFallbackTtsAffiliate({ ...dasar, heningDetik: 13.5 })!, /hampir seluruhnya hening/)
  const info = parseInfoAudioAsliAffiliate(
    'silence_start: 1.0\nsilence_end: 2.5\nmean_volume: -24.0 dB\nmax_volume: -3.0 dB', 15, true,
  )
  assert.deepEqual(info, { adaAudio: true, durasiDetik: 15, meanDb: -24, maxDb: -3, heningDetik: 1.5 })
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

test('seal jalur satuan: halaman mengirim narasi+gaya, relay menangani per gaya + melaporkan sumber', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /narasi: \[v\.script\.trim\(\), \(v\.cta \|\| ''\)\.trim\(\)\]/)
  assert.match(halaman, /narasiStyle: camp\?\.style/)
  assert.match(halaman, /narasi gagal ditangani/)
  const relay = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(relay, /jaminNarasiAffiliate\(bufferHasil, \{ userId, script: teksNarasi, style: gayaNarasi \}\)/)
  assert.match(relay, /dialog asli Omni dipertahankan/)
  assert.match(relay, /startsWith\('affiliate-auto-'\)/)
  const klien = fs.readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  assert.match(klien, /narasi: opts\?\.narasi/)
  assert.match(klien, /narasiStyle: opts\?\.narasiStyle/)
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
    assert.match(panduan, /TARGET 17-20 kata/, gaya)
    assert.match(panduan, /HOOK MENJUAL/, gaya)
    assert.match(panduan, /MAKSIMAL 26 kata/, gaya)
    assert.match(panduan, /Jatah script = 20 dikurangi kata CTA/, gaya)
    assert.match(panduan, /KALIMAT HARUS LENGKAP/, gaya)
    assert.match(panduan, /CTA kalimat TERAKHIR di dekat akhir/, gaya)
    assert.match(panduan, /WAJIB selesai sebelum detik terakhir/, gaya)
  }
})

// retrigger deploy narasi affiliate

test('pacing: narasi pendek 17 kata di video 15 dtk tidak selesai di tengah, CTA di akhir', () => {
  // Contoh live Citra: hook+inti+CTA TTS total bicara ~6,5 dtk.
  const pacing = hitungPacingNarasi([1.6, 3.4, 1.5], 15)
  assert.ok(pacing.tempo >= 0.8 && pacing.tempo <= 1, `tempo ${pacing.tempo} harus wajar`)
  assert.ok(Math.abs(pacing.selesai - 14.6) < 0.05, `selesai ${pacing.selesai} harus ~14,6`)
  assert.ok(pacing.ctaMulai >= 12, `CTA mulai ${pacing.ctaMulai} harus di 3 detik terakhir`)
  assert.ok(pacing.jeda[0] <= 1.0, 'jeda antar kalimat biasa dibatasi 1 dtk')
  assert.ok(pacing.jeda[1] > pacing.jeda[0], 'jeda sebelum CTA paling besar')
})

test('pacing: script target 31 kata mengisi durasi dengan tempo+jeda wajar', () => {
  // 31 kata @ ~2,6 kata/dtk TTS energik = ~11,9 dtk bicara.
  const pacing = hitungPacingNarasi([2.3, 4.6, 3.1, 1.9], 15)
  assert.ok(pacing.tempo >= 0.8 && pacing.tempo <= 1)
  assert.ok(Math.abs(pacing.selesai - 14.6) < 0.05)
  assert.ok(pacing.ctaMulai >= 12 && pacing.ctaMulai <= 13.5, `CTA mulai ${pacing.ctaMulai}`)
  assert.ok(pacing.jeda.every((j) => j <= 1.6), `jeda ${pacing.jeda} tidak boleh kosong lama`)
  // Durasi lain ikut mengisi: 10 kata @5 dtk, 20 kata @10 dtk.
  const p5 = hitungPacingNarasi([1.5, 1.4, 0.9], 5)
  assert.ok(Math.abs(p5.selesai - 4.6) < 0.05 && p5.ctaMulai >= 3.4)
  const p10 = hitungPacingNarasi([2.0, 3.8, 1.9], 10)
  assert.ok(Math.abs(p10.selesai - 9.6) < 0.05 && p10.ctaMulai >= 7.4)
})

test('pacing: voiceover kepanjangan dipercepat tuntas, tidak terpotong', () => {
  const pacing = hitungPacingNarasi([5, 8, 4], 15)
  assert.ok(pacing.tempo > 1)
  assert.ok(Math.abs(pacing.selesai - 14.6) < 0.05, `selesai ${pacing.selesai}`)
  const satu = hitungPacingNarasi([20], 15)
  assert.ok(Math.abs(satu.selesai - 14.6) < 0.05)
  // Satu segmen pendek: diperlambat maks 0,8x, tidak stretch ekstrem.
  const pendek = hitungPacingNarasi([6.5], 15)
  assert.equal(pendek.tempo, 0.8)
})

test('segmenDariSilence: kalimat terpisah, potongan pendek digabung, deteksi ragu ditolak', () => {
  const segmen = segmenDariSilence(
    [{ mulai: 1.6, selesai: 1.95 }, { mulai: 5.3, selesai: 5.7 }],
    7.2,
  )
  assert.equal(segmen.length, 3)
  assert.ok(Math.abs(segmen[2].selesai - 7.2) < 0.01)
  assert.deepEqual(segmenDariSilence([{ mulai: 0.2, selesai: 6.8 }], 7.2), [])
  assert.deepEqual(segmenDariSilence([], 0), [])
})

test('filter pacing tersegmentasi: jeda disisipkan, tempo lambat wajar, CTA segmen terakhir', () => {
  const pacing = hitungPacingNarasi([1.6, 3.4, 1.5], 15)
  const filter = filterCampurNarasi({
    adaAudioAsli: true,
    tempo: pacing.tempo,
    mulaiDetik: pacing.mulai,
    segmen: [
      { mulai: 0, selesai: 1.6 },
      { mulai: 1.95, selesai: 5.35 },
      { mulai: 5.7, selesai: 7.2 },
    ],
    jeda: pacing.jeda,
  })
  assert.match(filter, /asplit=3/)
  assert.match(filter, /atempo=0\.800/)
  assert.match(filter, /anullsrc=r=48000:cl=stereo/)
  assert.match(filter, /concat=n=5:v=0:a=1/)
  assert.match(filter, /adelay=150\|150/)
  assert.match(filter, /volume=0\.12/)
})

test('campuran ffmpeg pacing lokal: voiceover pendek + jeda mengisi video 15 dtk, suara ada di akhir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-pacing-test-'))
  try {
    const videoFile = path.join(dir, 'video.mp4')
    const voFile = path.join(dir, 'vo.wav')
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=144x256:r=10:d=15',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=15',
      '-filter:a', 'volume=0.03', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoFile,
    ])
    // Voiceover 3 kalimat nada berbeda dipisah hening, total ~6,5 dtk.
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1.6',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-f', 'lavfi', '-i', 'sine=frequency=770:duration=3.4',
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.5',
      '-filter_complex',
      '[1:a]atrim=0:0.35[s1];[1:a]atrim=0:0.35[s2];[0:a][s1][2:a][s2][3:a]concat=n=5:v=0:a=1[a]',
      '-map', '[a]', voFile,
    ])
    const hasil = await campurNarasiKeVideo(fs.readFileSync(videoFile), fs.readFileSync(voFile))
    const outFile = path.join(dir, 'out.mp4')
    fs.writeFileSync(outFile, hasil)
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_format', '-of', 'json', outFile,
    ])
    assert.ok(Math.abs(Number(JSON.parse(stdout).format.duration) - 15) < 0.6)
    // Potongan 12,5-14,5 dtk (wilayah CTA) harus berisi suara jelas,
    // bukan hening seperti pacing lama yang selesai di detik ~7.
    const { stderr } = await execFileAsync('ffmpeg', [
      '-i', outFile, '-ss', '12.5', '-t', '2', '-af', 'volumedetect', '-f', 'null', '-',
    ]).catch((e: any) => ({ stderr: String(e?.stderr || '') }))
    const mean = Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1])
    assert.ok(Number.isFinite(mean) && mean > -35, `CTA di akhir harus terdengar (mean ${mean} dB)`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
