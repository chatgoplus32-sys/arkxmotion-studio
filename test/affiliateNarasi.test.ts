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
  filterCampurNarasiDuaSuara,
  pangkasNarasiAman,
  targetKataNarasiAffiliateServer,
  buatVoiceoverAffiliate,
  alasanTranskripAffiliate,
  anomaliEkorSajaAffiliate,
  estimasiTitikPotongEkor,
} = await import('../server/lib/affiliateNarasi.ts')

test('teks narasi = script + CTA wajib Klik keranjang, CTA kosong dilengkapi', () => {
  assert.equal(teksNarasiAffiliate('Cari kaos nyaman?', 'Klik keranjang sekarang jangan sampai habis..'), 'Cari kaos nyaman? Klik keranjang sekarang jangan sampai habis.')
  assert.equal(teksNarasiAffiliate('Stop dulu Kaos denim terus nah Kaos abu abu', ''), 'Stop dulu Kaos denim terus nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.')
  assert.equal(teksNarasiAffiliate('', 'Hanya CTA'), 'Klik keranjang sekarang jangan sampai habis.')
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

test('jamin narasi: audio Omni bisu -> TANPA TTS, video asli + peringatan generate ulang', async () => {
  const asli = Buffer.from([1, 2, 3])
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(asli, { userId: 1, script: 'Halo', cta: 'Beli', style: 'Review POV' }, {
    probeAudioAsli: async () => ({ adaAudio: false, durasiDetik: 15, meanDb: null, maxDb: null, heningDetik: 15 }),
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.equal(hasil.buffer, asli)
  assert.equal(ttsDipanggil, false, 'semua voiceover Omni Flash 1.2, bukan TTS')
  assert.match(hasil.reason || '', /TANPA TTS overlay.*generate ulang/)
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

test('POV: voiceover native Omni terdengar -> dipertahankan, TTS tidak dipanggil', async () => {
  const asli = Buffer.from([7])
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(asli, { userId: 9, script: 'Kaos hitam putih biru.', cta: 'Klik keranjang sekarang jangan sampai habis..', style: 'Review POV' }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -22, maxDb: -2, heningDetik: 2 }),
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.equal(hasil.buffer, asli)
  assert.equal(ttsDipanggil, false, 'voiceover POV dari Omni 1.2, bukan TTS')
})

test('POV: audio Omni nyaris bisu -> TANPA TTS, peringatan generate ulang', async () => {
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 9, script: 'Kaos hitam putih biru.', cta: 'Klik keranjang sekarang jangan sampai habis..', style: 'Unboxing POV' }, {
    probeAudioAsli: async () => ({ adaAudio: false, durasiDetik: 15, meanDb: null, maxDb: null, heningDetik: 15 }),
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(ttsDipanggil, false)
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.deepEqual([...hasil.buffer], [7])
  assert.match(hasil.reason || '', /TANPA TTS overlay/)
})
test('mode narasi: POV = voiceover native Omni, berorang/berjalan = dialog Omni', () => {
  assert.equal(modeNarasiAffiliate('Review POV'), 'pov-omni')
  assert.equal(modeNarasiAffiliate('Unboxing POV'), 'pov-omni')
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

test('berorang: audio asli nyaris bisu -> TANPA TTS overlay, lip sync tidak dirusak', async () => {
  let ttsDipanggil = false
  const hasil = await jaminNarasiAffiliate(Buffer.from([7]), {
    userId: 1, script: 'Kaos hitam ini nyaman.', cta: 'Cek keranjang.', style: 'Product Review',
  }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -52, maxDb: -35, heningDetik: 14.5 }),
    buatVoiceover: async () => { ttsDipanggil = true; return Buffer.alloc(0) },
  })
  assert.equal(ttsDipanggil, false)
  assert.equal(hasil.applied, true)
  assert.equal(hasil.sumber, 'omni')
  assert.match(hasil.reason || '', /TANPA TTS overlay.*generate ulang/)
  assert.deepEqual([...hasil.buffer], [7])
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
  assert.match(halaman, /narasi: \[scriptAktif\.trim\(\), ctaAktif\.trim\(\)\]/)
  assert.match(halaman, /narasiStyle: camp\?\.style/)
  assert.match(halaman, /narasi gagal ditangani/)
  const relay = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(relay, /jaminNarasiAffiliate\(bufferHasil, \{ userId, script: teksNarasi, style: gayaNarasi, audioMode:/)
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
    assert.match(panduan, /ANTI OVERCLAIM|DILARANG klaim|Harga TIDAK diucapkan/, gaya)
    assert.match(panduan, /TARGET 22-24 kata/, gaya)
    assert.match(panduan, /HOOK (MENJUAL|PENASARAN)/, gaya)
    assert.match(panduan, /MAKSIMAL 25 kata/, gaya)
    assert.match(panduan, /Jatah script = 24 dikurangi kata CTA/, gaya)
    assert.match(panduan, /KALIMAT HARUS LENGKAP/, gaya)
    assert.match(panduan, /CTA persis/, gaya)
    assert.match(panduan, /hook menantang mulai detik 0|STRUKTUR WAJIB/, gaya)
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
  // Satu segmen pendek (segmentasi silence gagal): diperlambat maks
  // 0,8x DAN mulai digeser supaya tetap selesai di durasi-0,4 dengan
  // CTA di akhir — bukan selesai di tengah video.
  const pendek = hitungPacingNarasi([6.5], 15)
  assert.equal(pendek.tempo, 0.8)
  assert.ok(Math.abs(pendek.selesai - 14.6) < 0.05, `selesai ${pendek.selesai} harus 14,6`)
  assert.ok(pendek.ctaMulai > 6, `mulai digeser ke ${pendek.ctaMulai}`)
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

// ── Audit ketat 25 Des 2026 ─────────────────────────────────────────────

test('audit: batas kata server 6/10/12 target 6/10/12 + pangkas aman CTA utuh', async () => {
  assert.deepEqual(targetKataNarasiAffiliateServer(5), { target: 8, maks: 9 })
  assert.deepEqual(targetKataNarasiAffiliateServer(10), { target: 16, maks: 17 })
  assert.deepEqual(targetKataNarasiAffiliateServer(15), { target: 24, maks: 25 })
  const scriptPanjang = Array.from({ length: 30 }, (_, i) => `kata${i}`).join(' ') + ' dengan'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const hasil = pangkasNarasiAman(scriptPanjang, cta, 15)
  assert.ok(hasil)
  assert.equal(hasil.cta, cta, 'CTA utuh persis')
  assert.equal(hasil.dipangkas, true)
  assert.ok(hasil.kata <= 25, `total ${hasil.kata} <= 25`)
  assert.ok(!/\bdengan\.$/.test(hasil.script), 'kata gantung ekor dibuang')
  // CTA kosong/salah/kepanjangan dinormalisasi ke CTA wajib dua kata,
  // bukan diteruskan/ditolak: script+CTA tetap masuk anggaran.
  const ctaKosong = pangkasNarasiAman('Stop dulu Kaos denim terus nah Kaos abu abu', '', 15)
  assert.equal(ctaKosong?.cta, 'Klik keranjang sekarang jangan sampai habis.')
  assert.equal(ctaKosong?.kata, 15)
  assert.equal(pangkasNarasiAman('halo', Array.from({ length: 28 }, () => 'beli').join(' '), 15)?.cta, 'Klik keranjang sekarang jangan sampai habis.')
  // Jamin narasi: kepanjangan dipangkas, TANPA TTS, peringatan tercatat.
  const terkirim: string[] = []
  const jamin = await jaminNarasiAffiliate(Buffer.from([1]), {
    userId: 1, script: scriptPanjang, cta, style: 'Review POV', durationSeconds: 15,
  }, {
    probeAudioAsli: async () => ({ adaAudio: false, durasiDetik: 15, meanDb: null, maxDb: null, heningDetik: 15 }),
    buatVoiceover: async (_u, text) => { terkirim.push(text); return Buffer.from([2]) },
    campur: async (video, wav, wavCta) => Buffer.concat([video, wav, wavCta || Buffer.alloc(0)]),
  })
  assert.equal(jamin.applied, true)
  assert.equal(jamin.sumber, 'omni')
  assert.match(jamin.reason || '', /dipangkas aman/)
  assert.deepEqual(terkirim, [], 'TTS tidak pernah dipanggil')
  // CTA kepanjangan dinormalisasi ke CTA wajib dua kata, bukan ditolak.
  let tts = false
  const tolak = await jaminNarasiAffiliate(Buffer.from([1]), {
    userId: 1, script: 'halo', cta: Array.from({ length: 28 }, () => 'beli').join(' '),
    style: 'Review POV', durationSeconds: 15,
  }, { buatVoiceover: async () => { tts = true; return Buffer.alloc(0) } })
  assert.equal(tolak.applied, true)
  assert.doesNotMatch(tolak.reason || '', /CTA kepanjangan/)
  assert.equal(tts, false)
})

test('audit: filter dua suara menempatkan CTA sesudah jeda, loudnorm, ducking', () => {
  const pacing = hitungPacingNarasi([3, 1.5], 15)
  assert.ok(Math.abs(pacing.selesai - 14.6) < 0.05)
  assert.ok(pacing.ctaMulai >= 12.5, `CTA mulai ${pacing.ctaMulai}`)
  const filter = filterCampurNarasiDuaSuara({
    adaAudioAsli: true, tempo: pacing.tempo, mulaiDetik: pacing.mulai, jedaSebelumCta: pacing.jeda[0],
  })
  assert.match(filter, /\[1:a\]/)
  assert.match(filter, /\[2:a\]/)
  assert.match(filter, /anullsrc=r=48000:cl=stereo/)
  assert.match(filter, /concat=n=3:v=0:a=1/)
  assert.match(filter, /loudnorm=I=-16/)
  assert.match(filter, /volume=0\.12/)
})

test('audit: campuran dua voiceover ffmpeg — script di awal, CTA selesai di akhir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-narasi-dua-'))
  try {
    const videoFile = path.join(dir, 'video.mp4')
    const scriptFile = path.join(dir, 'script.wav')
    const ctaFile = path.join(dir, 'cta.wav')
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=144x256:r=10:d=10',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=10',
      '-filter:a', 'volume=0.03', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoFile,
    ])
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', scriptFile])
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', ctaFile])
    const hasil = await campurNarasiKeVideo(
      fs.readFileSync(videoFile), fs.readFileSync(scriptFile), fs.readFileSync(ctaFile),
    )
    const outFile = path.join(dir, 'out.mp4')
    fs.writeFileSync(outFile, hasil)
    const meanDi = async (ss: string, t: string) => {
      const { stderr } = await execFileAsync('ffmpeg', [
        '-i', outFile, '-ss', ss, '-t', t, '-af', 'volumedetect', '-f', 'null', '-',
      ]).catch((e: any) => ({ stderr: String(e?.stderr || '') }))
      return Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1])
    }
    assert.ok(await meanDi('0.2', '1.5') > -35, 'script terdengar di awal')
    assert.ok(await meanDi('8.4', '1.1') > -35, 'CTA terdengar di akhir (selesai ~9,6)')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit: kuota TTS reservasi atomik — cap tercapai ditolak sebelum upstream', async () => {
  const db = (await import('../server/db.ts')).default as any
  const userId = Number(db.prepare(
    "INSERT INTO users (email, password, name) VALUES ('tts-kuota@test.local', 'x', 'U')",
  ).run().lastInsertRowid)
  db.prepare(
    "INSERT INTO app_settings (key, value) VALUES ('studio_ai_daily_cap', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  ).run()
  db.prepare(
    "INSERT INTO app_settings (key, value) VALUES ('studio_gemini_key', 'kunci-test') ON CONFLICT(key) DO UPDATE SET value = 'kunci-test'",
  ).run()
  db.prepare(
    "INSERT INTO studio_ai_usage (user_id, model, method, status, ms, created_at) VALUES (?, 'm', 'tts', 200, 1, ?)",
  ).run(userId, Date.now())
  try {
    await assert.rejects(
      () => buatVoiceoverAffiliate(userId, 'halo'),
      /Batas AI Studio/,
    )
    const n = db.prepare('SELECT COUNT(*) n FROM studio_ai_usage WHERE user_id = ?').get(userId).n
    assert.equal(n, 1, 'reservasi gagal tidak menambah baris')
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key IN ('studio_ai_daily_cap', 'studio_gemini_key')").run()
  }
})

test('hanger: frame awal dipotong sebelum probe, gagal potong pakai asli + reason', async () => {
  const asli = Buffer.from([1, 2, 3])
  const terpotong = Buffer.from([9, 9])
  let probeBuffer: Buffer | null = null
  const ok = await jaminNarasiAffiliate(asli, {
    userId: 1, script: 'Kemeja navy rapi.', cta: 'Klik keranjang sekarang jangan sampai habis.', style: 'Pamer Varian Pegang Hanger', durationSeconds: 15,
  }, {
    potongAwalHanger: async () => terpotong,
    probeAudioAsli: async (b) => { probeBuffer = b; return { adaAudio: true, durasiDetik: 14.6, meanDb: -20, maxDb: -3, heningDetik: 1 } },
  })
  assert.equal(ok.buffer, terpotong)
  assert.equal(probeBuffer, terpotong, 'probe membaca video sesudah dipotong')
  assert.match(ok.reason || '', /frame awal hanger dipotong 1 detik/)
  const gagal = await jaminNarasiAffiliate(asli, {
    userId: 1, script: 'Kemeja navy rapi.', cta: 'Klik keranjang sekarang jangan sampai habis.', style: 'Pamer Varian Pegang Hanger', durationSeconds: 15,
  }, {
    potongAwalHanger: async () => { throw new Error('ffmpeg macet') },
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -20, maxDb: -3, heningDetik: 1 }),
  })
  assert.equal(gagal.buffer, asli)
  assert.match(gagal.reason || '', /potong frame awal hanger gagal.*video asli dipakai/)
  // Gaya lain tidak dipotong.
  let dipanggil = false
  await jaminNarasiAffiliate(asli, {
    userId: 1, script: 'Kemeja navy rapi.', cta: 'Klik keranjang sekarang jangan sampai habis.', style: 'Pamer Varian Model Berjalan', durationSeconds: 15,
  }, {
    potongAwalHanger: async () => { dipanggil = true; return terpotong },
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -20, maxDb: -3, heningDetik: 1 }),
  })
  assert.equal(dipanggil, false)
})


test('transkrip verifikasi: cocok dipertahankan, musik kosong/anomali ekor TANPA TTS + peringatan', async () => {
  const script = 'Kaos hitam ini nyaman dipakai.'
  const cta = 'Cek keranjang sekarang.'
  assert.equal(alasanTranskripAffiliate('kaos hitam ini nyaman dipakai cek keranjang sekarang', `${script} ${cta}`), null)
  assert.match(alasanTranskripAffiliate('', `${script} ${cta}`)!, /kosong/)
  assert.match(alasanTranskripAffiliate('la la la musik saja', `${script} ${cta}`)!, /tidak cocok/)
  assert.match(alasanTranskripAffiliate('kaos hitam ini nyaman dipakai cek keranjang sekarang bahasa planet aneh sekali', `${script} ${cta}`)!, /anomali ekor/)

  const probe = async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -18, maxDb: -1, heningDetik: 1 })
  // Musik keras tanpa ucapan: volume lolos, transkrip kosong -> tanpa TTS, peringatan.
  const musik = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 1, script, cta, style: 'Review POV' }, {
    probeAudioAsli: probe,
    transkripAudioAsli: async () => '',
    buatVoiceover: async (_u, text) => Buffer.from([text.length]),
    campur: async (v, w, c) => Buffer.concat([v, w, c || Buffer.alloc(0)]),
  })
  assert.equal(musik.sumber, 'omni')
  assert.match(musik.reason || '', /transkrip audio asli kosong.*TANPA TTS overlay/)
  // Transkrip cocok -> suara asli, TTS tidak dipanggil (lip sync utuh).
  let tts = false
  const cocok = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 1, script, cta, style: 'Pamer Varian Pegang Hanger' }, {
    probeAudioAsli: probe,
    potongAwalHanger: async (v) => v,
    transkripAudioAsli: async () => 'Kaos hitam ini nyaman dipakai, cek keranjang sekarang!',
    buatVoiceover: async () => { tts = true; return Buffer.alloc(0) },
  })
  assert.equal(cocok.sumber, 'omni')
  assert.equal(tts, false)
  // Gagal transkripsi -> perilaku lama + reason.
  const gagal = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 1, script, cta, style: 'Review POV' }, {
    probeAudioAsli: probe,
    transkripAudioAsli: async () => { throw new Error('HTTP 429') },
    buatVoiceover: async () => { tts = true; return Buffer.alloc(0) },
  })
  assert.equal(gagal.sumber, 'omni')
  assert.match(gagal.reason || '', /transkripsi verifikasi gagal/)
})

test('transkrip KETAT affiliate: anomali tengah/ekor/pengulangan/sapaan ditolak, cocok lolos', async () => {
  const script = 'Stop dulu, Kaos Hitam bukan yang terakhir! terus nah Kaos Putih terakhir, jangan salah pilih.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const utuh = `${script} ${cta}`
  const ketat = { ketat: true }
  assert.equal(alasanTranskripAffiliate(utuh, utuh, ketat), null)
  // Ekor 2 kata: longgar lolos, ketat menolak.
  assert.equal(alasanTranskripAffiliate(`${utuh} bahasa planet`, utuh), null)
  assert.match(alasanTranskripAffiliate(`${utuh} bahasa planet`, utuh, ketat)!, /anomali ekor/)
  // Kata asing di tengah + pengulangan frasa + sapaan karangan.
  assert.match(alasanTranskripAffiliate(utuh.replace('jangan salah pilih', 'checkout sekarang juga'), utuh, ketat)!, /tidak cocok|asing|CTA/)
  assert.match(alasanTranskripAffiliate(`${utuh.replace(cta, '')} klik keranjang klik keranjang tujuh puluh lima ribu saja`, utuh, ketat)!, /pengulangan|berulang|panjang/)
  assert.match(alasanTranskripAffiliate(`Halo semuanya ${utuh}`, utuh, ketat)!, /sapaan karangan/)
  // CTA hilang.
  assert.match(alasanTranskripAffiliate(script, utuh, ketat)!, /tidak cocok|CTA/)
  // Flag anomali untuk generate ulang otomatis, tanpa TTS.
  const probe = async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -18, maxDb: -1, heningDetik: 1 })
  const anomali = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 1, script, cta, style: 'Pamer Varian Model Berjalan' }, {
    probeAudioAsli: probe,
    transkripAudioAsli: async () => `${utuh} bahasa planet aneh`,
  })
  assert.equal(anomali.anomali, true)
  assert.match(anomali.reason || '', /generate ulang otomatis/)
  const gagalInfra = await jaminNarasiAffiliate(Buffer.from([7]), { userId: 1, script, cta, style: 'Review POV' }, {
    probeAudioAsli: probe,
    transkripAudioAsli: async () => { throw new Error('HTTP 503') },
  })
  assert.equal(gagalInfra.anomali, undefined, 'gagal transkripsi infrastruktur bukan bukti anomali')
})

test('tiket retry affiliate: gratis sekali per job anomali, idempoten', async () => {
  const db = (await import('../server/db.ts')).default
  const { terbitkanTiketRetryAffiliate, reserveChargeTicket, consumeChargeTicket } = await import('../server/lib/nexabotChargeTicket.ts')
  const userId = Number(db.prepare("INSERT INTO users (email, password, name, plan) VALUES (?, 'x', 'U', 'pro')")
    .run(`retry-anomali-${Date.now()}@test.local`).lastInsertRowid)
  const tiket = terbitkanTiketRetryAffiliate(userId, 'job-anomali-1', 'i2v')
  assert.ok(tiket)
  assert.equal(terbitkanTiketRetryAffiliate(userId, 'job-anomali-1', 'i2v'), tiket, 'simpan ulang job sama = tiket sama')
  const baris = db.prepare('SELECT cost, model FROM nexabot_usage WHERE id = ?').get(tiket) as any
  assert.equal(baris.cost, 0)
  assert.equal(baris.model, 'i2v')
  assert.equal(reserveChargeTicket(userId, tiket, 'test', 'i2v').ok, true)
  consumeChargeTicket(tiket!)
  assert.equal(reserveChargeTicket(userId, tiket, 'test', 'i2v').ok, false, 'tiket retry sekali pakai')
})

test('transkrip ketat menolak halo halo berulang dan sapaan sisipan', () => {
  const dialog = 'Biasa saja? Kaos denim belum yang akhir! Terus nah Kaos abu abu terakhir. Klik keranjang sekarang jangan sampai habis..'
  assert.match(alasanTranskripAffiliate(`halo halo ${dialog}`, dialog, { ketat: true })!, /sapaan karangan.*berulang/)
  assert.match(alasanTranskripAffiliate(dialog.replace('Terus nah', 'halo terus nah'), dialog, { ketat: true })!, /sapaan karangan/)
})

test('transkrip ketat menolak varian ASR sapaan hallo/helo/hello di posisi mana pun', () => {
  const dialog = 'Tahan dulu, Kaos denim! terus nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.'
  for (const varian of ['hallo', 'helo', 'hello', 'haloo', 'haii', 'halohalo']) {
    assert.match(alasanTranskripAffiliate(`${varian} ${dialog}`, dialog, { ketat: true })!, /sapaan karangan/, `${varian} di awal`)
    assert.match(alasanTranskripAffiliate(dialog.replace('terus nah', `${varian} terus nah`), dialog, { ketat: true })!, /sapaan karangan/, `${varian} di tengah`)
    assert.match(alasanTranskripAffiliate(`${dialog} ${varian}`, dialog, { ketat: true })!, /sapaan karangan/, `${varian} di akhir`)
  }
  assert.equal(alasanTranskripAffiliate(dialog, dialog, { ketat: true }), null, 'dialog bersih tetap lolos')
})

test('transkrip ketat 27 Des 2026: cakupan/asing/ekor/CTA utuh/pengulangan diperketat, ASR wajar lolos', () => {
  const dialog = 'Masih salah pilih Kaos Hitam buat harian? Bahan katun, adem saat dipakai. Terus nah Kaos Putih. Klik keranjang sekarang jangan sampai habis.'
  const ketat = { ketat: true }
  // Persis + toleransi ASR wajar: -nya/-mu, singkatan lisan, 1 kata
  // CTA hilang, filler ekor pendek, 2 kata salah dengar.
  assert.equal(alasanTranskripAffiliate(dialog, dialog, ketat), null)
  assert.equal(alasanTranskripAffiliate(dialog.replace('Bahan katun', 'Bahannya katun'), dialog, ketat), null, 'ASR -nya ditoleransi')
  assert.equal(alasanTranskripAffiliate(dialog.replace('jangan sampai habis', 'jangan habis'), dialog, ketat), null, '1 kata CTA hilang karena ASR ditoleransi')
  assert.equal(alasanTranskripAffiliate(`${dialog} ya`, dialog, ketat), null, 'filler ekor pendek ditoleransi')
  assert.equal(alasanTranskripAffiliate(dialog.replace('adem saat dipakai', 'adem banget dipakai'), dialog, ketat), null, '1 kata asing ASR ditoleransi')
  // Cakupan: 4+ kata script hilang ditolak.
  assert.match(alasanTranskripAffiliate(dialog.replace('Bahan katun, adem saat dipakai. ', ''), dialog, ketat)!, /tidak cocok/)
  // Kata asing di tengah lebih dari 2 ditolak.
  assert.match(alasanTranskripAffiliate(dialog.replace('Bahan katun', 'Bahan katun planet mars venus'), dialog, ketat)!, /asing|panjang/)
  // Kata sulit/asing karangan ditolak walau cakupan cukup.
  assert.match(alasanTranskripAffiliate(dialog.replace('adem saat dipakai', 'adem checkout dipakai'), dialog, ketat)!, /asing/)
  assert.match(alasanTranskripAffiliate(dialog.replace('Bahan katun', 'Perhatikan katun'), dialog, ketat)!, /asing|tidak cocok/)
  // Ekor 1 kata bukan filler ditolak.
  assert.match(alasanTranskripAffiliate(`${dialog} planet`, dialog, ketat)!, /anomali ekor/)
  // CTA tidak utuh: kata akhir CTA hilang / ajakan bukan klik-cek.
  assert.match(alasanTranskripAffiliate(dialog.replace(' jangan sampai habis', ''), dialog, ketat)!, /CTA|tidak cocok/)
  assert.match(alasanTranskripAffiliate(dialog.replace('Klik keranjang', 'Lihat keranjang'), dialog, ketat)!, /CTA/)
  // Pengulangan kata isi melebihi script ditolak.
  assert.match(alasanTranskripAffiliate(dialog.replace('Terus nah', 'Hitam terus nah'), dialog, ketat)!, /pengulangan/)
  // Hook tidak di awal ditolak.
  assert.match(alasanTranskripAffiliate(`Planet mars ${dialog}`, dialog, ketat)!, /hook|asing/)
})

test('regresi live Varian44: transkrip mentah terbawa hasil narasi untuk log antrean per attempt', async () => {
  const fsx = await import('node:fs')
  const script = 'Belum selesai, Kaos denim baru mulai! Gampang cocok sama gaya kamu, bahan semi katun. Lanjut nah Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const probeOk = async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -20, maxDb: -3, heningDetik: 1 })
  // Cakupan runtuh ala live: anomali + transkrip mentah ikut terbawa
  // supaya log antrean bisa membedakan ASR gagal vs audio beda dialog.
  const runtuh = await jaminNarasiAffiliate(Buffer.from([1]), {
    userId: 1, script, cta, style: 'Review Santai ala Pengguna', durationSeconds: 15,
  }, {
    probeAudioAsli: probeOk,
    transkripAudioAsli: async () => 'belum selesai kaos denim klik keranjang sekarang jangan sampai habis',
  })
  assert.equal(runtuh.anomali, true)
  assert.match(runtuh.reason || '', /cakupan urutan/)
  assert.equal(runtuh.transkrip, 'belum selesai kaos denim klik keranjang sekarang jangan sampai habis')
  // Cocok pun transkrip terbawa (bukti attempt bersih di log).
  const bersih = await jaminNarasiAffiliate(Buffer.from([1]), {
    userId: 1, script, cta, style: 'Review Santai ala Pengguna', durationSeconds: 15,
  }, {
    probeAudioAsli: probeOk,
    transkripAudioAsli: async () => `${script} ${cta}`,
  })
  assert.equal(bersih.anomali, undefined)
  assert.equal(bersih.transkrip, `${script} ${cta}`)
  // Worker melog transkrip ringkas per attempt ke antrean.
  const worker = fsx.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /Transkrip audio attempt ke-\$\{jumlahUlangAnomali \+ 1\}/)
})

test('regresi live Varian45: parafrase CTA sangat dekat diterima, improvisasi tanpa CTA tetap ditolak', () => {
  const kasus: Array<[string, string, boolean]> = [
    ['Pilihan kamu bisa kalah sama Kaos denim? Enak dilihat dari dekat, bahan semi katun. Terus Kaos abu abu. Klik keranjang sekarang jangan sampai habis.',
     'Pilihan terbaik untuk tampil kasual dan tetap stylish. Kaos denim dengan saku dada ini, bahannya semi katun premium. Adem, nggak bikin gerah, dan jahitannya super rapi.', false],
    ['Masih salah pilih Kaos denim buat harian? Saku jelas. Terus lanjut Kaos abu abu. Klik keranjang sekarang jangan sampai habis.',
     'Masih salah pilih kaos buat harian? Kaos denim ini bahannya adem dan jahitannya rapi, cocok dipakai tiap hari.', false],
    ['Coba lihat Kaos denim dari dekat! Saku jelas. Lanjut nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.',
     'Coba lihat kaos denim ini dari dekat, sakunya jelas dan bahannya premium, adem dipakai seharian.', false],
    // Attempt 4 live: isi persis, CTA parafrase sangat dekat.
    ['Awas salah Kaos denim! Saku jelas. Nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.',
     'Awas salah Kaos denim! Saku jelas. Nah Kaos abu abu. Klik keranjangnya sekarang, jangan sampai kehabisan.', true],
    // Loop CTA tetap ditolak walau parafrase.
    ['Awas salah Kaos denim! Saku jelas. Nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.',
     'Awas salah Kaos denim! Saku jelas. Nah Kaos abu abu. Klik keranjangnya sekarang, jangan sampai kehabisan. Klik keranjangnya sekarang, jangan sampai kehabisan.', false],
  ]
  for (const [script, transkrip, lolos] of kasus) {
    const alasan = alasanTranskripAffiliate(transkrip, script, { ketat: true })
    assert.equal(alasan === null, lolos, `${transkrip.slice(0, 40)} -> ${alasan}`)
  }
})

test('ekor saja: dialog+CTA utuh lalu ekor gibberish = kandidat bisukan, anomali lain bukan', () => {
  const script = 'Yakin pilih Kaos denim buat harian ini? Gampang cocok sama gaya kamu, saku jelas. Terus lanjut Kaos abu abu. Klik keranjang sekarang jangan sampai habis.'
  const ekor = anomaliEkorSajaAffiliate(
    'Yakin pilih kaos denim buat harian ini. Gampang cocok sama gaya kamu, saku jelas. Terus lanjut kaos abu-abu. Klik keranjang sekarang jangan sampai habis. Sini yang pertama.',
    script,
  )
  assert.ok(ekor, 'ekor Sini yang pertama harus kandidat trim')
  assert.equal(ekor!.ekor, 'sini yang pertama')
  assert.ok(ekor!.kataDialog < ekor!.kataTotal)
  // Pengulangan CTA sesudah CTA utuh juga ekor saja.
  assert.ok(anomaliEkorSajaAffiliate(
    'Yakin pilih kaos denim buat harian ini. Gampang cocok sama gaya kamu, saku jelas. Terus lanjut kaos abu-abu. Klik keranjang sekarang jangan sampai habis. Klik keranjang sekarang jangan sampai habis.',
    script,
  ))
  // Sapaan, improvisasi, loop tengah, CTA tidak utuh: BUKAN ekor saja.
  assert.equal(anomaliEkorSajaAffiliate(`Halo ${script}`, script), null)
  assert.equal(anomaliEkorSajaAffiliate('Pilihan terbaik tampil kasual stylish bahannya premium adem jahitannya rapi sekali pokoknya wajib punya.', script), null)
  assert.equal(anomaliEkorSajaAffiliate(
    'Yakin pilih kaos denim buat harian ini. Saku jelas, saku jelas. Terus lanjut kaos abu-abu. Klik keranjang sekarang jangan sampai habis. Sini yang pertama.',
    script,
  ), null)
  assert.equal(anomaliEkorSajaAffiliate(
    'Yakin pilih kaos denim buat harian ini. Gampang cocok sama gaya kamu, saku jelas. Terus lanjut kaos abu-abu. Sini yang pertama.',
    script,
  ), null)
})

test('estimasi titik potong ekor dari proporsi kata + segmen bicara, menolak titik tidak aman', () => {
  const segmen = [{ mulai: 0, selesai: 6 }, { mulai: 6.5, selesai: 13 }]
  const titik = estimasiTitikPotongEkor(20, 23, segmen, 15)
  assert.ok(titik !== null && titik > 10 && titik < 13.5, `titik ${titik}`)
  assert.equal(estimasiTitikPotongEkor(23, 23, segmen, 15), null)
  assert.equal(estimasiTitikPotongEkor(2, 23, segmen, 15), null)
})

test('finishing: ekor sesudah CTA dibisukan + transkrip ulang bersih = selesai tanpa retry', async () => {
  const script = 'Yakin pilih Kaos denim buat harian ini? Gampang cocok sama gaya kamu, saku jelas. Terus lanjut Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const bersih = `${script} ${cta}`
  let panggilanTranskrip = 0
  const titikDipakai: number[] = []
  const hasil = await jaminNarasiAffiliate(Buffer.from([9]), {
    userId: 1, script, cta, style: 'Review Santai ala Pengguna', durationSeconds: 15,
  }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -22, maxDb: -2, heningDetik: 1 }),
    transkripAudioAsli: async () => (++panggilanTranskrip === 1 ? `${bersih} Sini yang pertama.` : bersih),
    segmenSuara: async () => [{ mulai: 0, selesai: 13.2 }],
    bisukanEkor: async (_v: Buffer, titik: number) => { titikDipakai.push(titik); return Buffer.from([8]) },
  })
  assert.equal(hasil.anomali, undefined)
  assert.deepEqual([...hasil.buffer], [8])
  assert.equal(titikDipakai.length, 1)
  assert.match(hasil.reason || '', /ekor sesudah CTA dibisukan.*tanpa generate ulang/)
})

test('finishing: trim gagal verifikasi = gagal aman ke anomali/retry lama', async () => {
  const script = 'Yakin pilih Kaos denim buat harian ini? Gampang cocok sama gaya kamu, saku jelas. Terus lanjut Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const bersih = `${script} ${cta}`
  const hasil = await jaminNarasiAffiliate(Buffer.from([9]), {
    userId: 1, script, cta, style: 'Review Santai ala Pengguna', durationSeconds: 15,
  }, {
    probeAudioAsli: async () => ({ adaAudio: true, durasiDetik: 15, meanDb: -22, maxDb: -2, heningDetik: 1 }),
    transkripAudioAsli: async () => `${bersih} Sini yang pertama.`,
    segmenSuara: async () => [{ mulai: 0, selesai: 13.2 }],
    bisukanEkor: async () => Buffer.from([8]),
  })
  assert.equal(hasil.anomali, true)
  assert.deepEqual([...hasil.buffer], [9], 'buffer asli dipertahankan untuk retry')
})
