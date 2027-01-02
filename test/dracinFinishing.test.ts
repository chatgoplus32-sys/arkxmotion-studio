// ─── Finishing Drama Cina 10/10 ──────────────────────────────────────────────
// Submit dracin 1080 (animasi lain tetap 720), merge dracin selalu re-encode
// canvas 1080×1920 / 1920×1080 lanczos+pad tanpa distorsi, fps 24, CRF 19
// preset veryfast + VBV (90 dtk jauh di bawah 52 MB), AAC 160k, loudnorm,
// audio detik 0 sinkron (aresample/apad/atrim), faststart, hard cut concat
// filter (bukan xfade), scene tanpa audio via anullsrc. Helper murni diuji
// tanpa ffmpeg berat; satu integrasi kecil membuktikan hasil probe nyata.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import {
  argsFinishingDracin,
  buatAssSubtitleDracin,
  dimensiFinishingDracin,
  filterFinishingDracin,
  gabungVideoDracin,
} from '../server/lib/ffmpegServer.js'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const workerSource = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'animasiWorker.ts'), 'utf8')

test('submit dracin resolution 1080, mode animasi lain tetap 720', () => {
  assert.match(workerSource, /resolution: input\.mode === 'dracin' \? 1080 : 720/)
  // 720 polos hanya cabang Omni Lama (mode != dracin); dracin selalu 1080.
  assert.match(workerSource, /pakaiOmniLama = input\.mode !== 'dracin'/)
  assert.equal((workerSource.match(/resolution: 720,/g) ?? []).length, 1)
})

test('merge otomatis worker + gabungBatchSelesai memakai finishing dracin; animasi lama tetap gabungVideo', () => {
  // Satu antrean merge global dari disk untuk merge otomatis +
  // manual: cabang dracin → gabungVideoDracinDariFile aspek batch,
  // animasi → gabungVideoDariFile (musik sekali di gabungan).
  assert.match(workerSource, /await gabungVideoDracinDariFile\(inputPaths, outPath, input\.aspectRatio/)
  assert.match(workerSource, /await gabungVideoDariFile\(inputPaths, outPath/)
  assert.match(workerSource, /gabungkanSceneDanSimpan\(semua, input, batch\.id\)/)
  assert.match(workerSource, /gabungkanSceneDanSimpan\(selesai, input, batchId\)/)
})

test('dimensi finishing: 9:16 → 1080×1920, 16:9 → 1920×1080', () => {
  assert.deepEqual(dimensiFinishingDracin('9:16'), { width: 1080, height: 1920 })
  assert.deepEqual(dimensiFinishingDracin('16:9'), { width: 1920, height: 1080 })
})

test('filter: lanczos+pad tanpa distorsi, fps 24, hard cut concat, anullsrc, loudnorm sinkron detik 0', () => {
  const filter = filterFinishingDracin(
    [{ durasiDetik: 15, adaAudio: true }, { durasiDetik: 15, adaAudio: false }],
    '9:16',
  )
  assert.match(filter, /scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos/)
  assert.match(filter, /pad=1080:1920:\(ow-iw\)\/2:\(oh-ih\)\/2/)
  assert.match(filter, /setsar=1/)
  assert.match(filter, /fps=24/)
  // Hard cut antar-scene: concat filter, tidak ada transisi xfade.
  assert.match(filter, /\[v0\]\[a0\]\[v1\]\[a1\]concat=n=2:v=1:a=1\[vcat\]\[acat\]/)
  assert.doesNotMatch(filter, /xfade|acrossfade/)
  // Scene ber-audio dikunci detik 0 + persis durasi scene.
  assert.match(filter, /\[0:a\]atrim=0:15\.000,asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0/)
  assert.match(filter, /apad=whole_dur=15\.000,atrim=0:15\.000\[a0\]/)
  // Scene tanpa audio diisi hening sepanjang scene, bukan menggagalkan merge.
  assert.match(filter, /anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:15\.000/)
  // Dialog jelas + total durasi dikunci ulang sesudah loudnorm.
  assert.match(filter, /loudnorm=I=-14:TP=-1\.5:LRA=11/)
  assert.match(filter, /apad=whole_dur=30\.000,atrim=0:30\.000\[aout\]/)

  const landscape = filterFinishingDracin([{ durasiDetik: 15, adaAudio: true }], '16:9')
  assert.match(landscape, /scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos/)
  assert.match(landscape, /pad=1920:1080:/)
  assert.match(landscape, /concat=n=1:v=1:a=1/)
})

test('args: re-encode medium CRF 19, VBV jauh di bawah 52MB/90dtk, AAC 160k, faststart', () => {
  const args = argsFinishingDracin(
    ['scene_0.mp4', 'scene_1.mp4'],
    'out.mp4',
    [{ durasiDetik: 15, adaAudio: true }, { durasiDetik: 15, adaAudio: true }],
    '9:16',
  )
  const gabung = args.join(' ')
  assert.match(gabung, /-c:v libx264 -preset veryfast -crf 19/)
  assert.match(gabung, /-maxrate 3200k -bufsize 6400k/)
  assert.match(gabung, /-pix_fmt yuv420p/)
  assert.match(gabung, /-r 24/)
  assert.match(gabung, /-c:a aac -b:a 160k -ar 48000 -ac 2/)
  assert.match(gabung, /-movflags \+faststart/)
  assert.doesNotMatch(gabung, /-c copy/)
  assert.equal(args.filter((a) => a === '-i').length, 2)
  assert.equal(args[args.length - 1], 'out.mp4')
  // Batas atas ukuran 90 detik dari VBV+audio: (3200+160)kbit/s × 90 / 8.
  const maksMB = ((3200 + 160) * 1000 * 90) / 8 / 1_000_000
  assert.ok(maksMB < 40, `batas atas ${maksMB}MB harus jauh di bawah 52MB`)
  assert.throws(() => argsFinishingDracin(['a.mp4'], 'o.mp4', [], '9:16'), /tidak sama/)
  assert.throws(() => filterFinishingDracin([], '9:16'), /minimal 1 scene/)
})

test('integrasi ffmpeg kecil: 2 scene 720×1280 (satu mono, satu tanpa audio) → 1080×1920 fps24 AAC sinkron', async (t) => {
  try {
    await execFileAsync('ffmpeg', ['-version'])
  } catch {
    t.skip('ffmpeg tidak tersedia')
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-dracin-finishing-test-'))
  try {
    const sceneA = path.join(dir, 'a.mp4')
    const sceneB = path.join(dir, 'b.mp4')
    // Scene A 30fps + audio mono 44,1kHz; scene B tanpa audio sama sekali.
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=1',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '1', '-shortest', sceneA,
    ])
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:size=720x1280:rate=24:duration=1',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', sceneB,
    ])

    const hasil = await gabungVideoDracin([fs.readFileSync(sceneA), fs.readFileSync(sceneB)], '9:16')
    const outPath = path.join(dir, 'out.mp4')
    fs.writeFileSync(outPath, hasil)

    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels,start_time:format=duration',
      '-of', 'json', outPath,
    ])
    const probe = JSON.parse(String(stdout)) as any
    const video = probe.streams.find((s: any) => s.codec_type === 'video')
    const audio = probe.streams.find((s: any) => s.codec_type === 'audio')
    assert.equal(video.codec_name, 'h264')
    assert.equal(video.width, 1080)
    assert.equal(video.height, 1920)
    assert.equal(video.avg_frame_rate, '24/1')
    assert.equal(audio.codec_name, 'aac')
    assert.equal(audio.sample_rate, '48000')
    assert.equal(audio.channels, 2)
    // Audio mulai detik 0 (toleransi priming AAC) dan total ±2 detik.
    assert.ok(Math.abs(Number(audio.start_time)) < 0.05, `start_time audio ${audio.start_time}`)
    const durasi = Number(probe.format.duration)
    assert.ok(durasi > 1.9 && durasi < 2.1, `durasi ${durasi}`)
    // faststart: moov sebelum mdat.
    assert.ok(hasil.indexOf('moov') < hasil.indexOf('mdat'), 'moov harus sebelum mdat (faststart)')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('watermark dracin: remover khusus Gemini, gagal = gerbang keras tanpa final_url', () => {
  // Scene dracin dibersihkan mode bergerak (statis+bergerak), bukan plan tetap.
  assert.match(workerSource, /cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true, signal \}\)/, 'Animasi + Drama Cina remover khusus Gemini')
  // Live 27Des hasil masih berwatermark: applied=false/tidak
  // terverifikasi tidak lagi jadi peringatan + simpan apa adanya.
  assert.match(workerSource, /!bersihWatermark \|\| !bersihWatermark\.applied \|\| \(bersihWatermark\.terverifikasi !== true && !seamDiblur\)/)
  assert.match(workerSource, /video berwatermark tidak disimpan untuk diunduh/)
  assert.match(workerSource, /status: 'error',\s+final_url: '',/)
  assert.doesNotMatch(workerSource, /Video tetap disimpan apa adanya/)
  // Merge hanya dari final_url bersih (bukan video_url mentah upstream).
  assert.match(workerSource, /ambilBufferInternal\(scenes\[i\]\.final_url, Math\.min\(180_000, sisa\), MAKS_BUFFER_VIDEO_BYTES\)/)
  assert.doesNotMatch(workerSource, /ambilBuffer\(x\.video_url\)/)
})

test('download dracin hanya final bersih: route tidak menyerahkan video_url mentah, UI tanpa fallback mentah', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'dracin.ts'), 'utf8')
  assert.match(route, /video_url: '',/)
  assert.doesNotMatch(route, /video_url: x\.video_url/)
  const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'DracinPage.tsx'), 'utf8')
  assert.match(page, /url: x\.final_url \|\| undefined,/)
  assert.doesNotMatch(page, /x\.final_url \|\| x\.video_url/)
  // Peringatan scene done tampil (amber), termasuk peringatan gabungan.
  assert.match(page, /b\.status === 'done' && b\.error/)
  assert.match(page, /ada scene yang watermark-nya belum berhasil dibersihkan/)
  assert.match(page, /bersih tanpa watermark · audio native \+ subtitle Indonesia terbakar/)
})

test('cleaner bergerak punya verifikasi akhir: sisa terdeteksi ditutup blur, dicatat seam-area', () => {
  const cleaner = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'watermarkCleaner.ts'), 'utf8')
  assert.match(cleaner, /sampelPlanBergerak\(sumber, info, 12\)/)
  assert.match(cleaner, /sisa watermark terdeteksi di \$\{sisa\.length\} sampel verifikasi akhir/)
  assert.match(cleaner, /verifikasi akhir bersih/)
})


test('subtitle dracin: ASS dari timestamp dialog+narasi, offset durasi probe, filter ass terbakar', () => {
  const ass = buatAssSubtitleDracin(
    [
      [{ start: 0, end: 2, text: 'Tiga tahun ia dihina.', narasi: true }, { start: 2.4, end: 5, text: 'Kamu bukan siapa-siapa di rumah ini!' }],
      [{ start: 0, end: 3, text: 'Surat ini membuktikan aku pewarisnya!' }],
    ],
    [15, 14.5],
    '9:16',
  )
  assert.match(ass, /PlayResX: 1080/)
  assert.match(ass, /Style: Dialog,Arial,56/)
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:02\.00,Narasi/)
  assert.match(ass, /Kamu bukan siapa-siapa/)
  // Scene 2 mulai sesudah durasi probe scene 1 (15 dtk), bukan asumsi lain.
  assert.match(ass, /Dialogue: 0,0:00:15\.00,0:00:18\.00,Dialog.*pewarisnya/)
  const filter = filterFinishingDracin(
    [{ durasiDetik: 15, adaAudio: true }, { durasiDetik: 14.5, adaAudio: true }],
    '9:16',
    '/tmp/subtitle-dracin.ass',
  )
  assert.match(filter, /\[vcat\]ass='\/tmp\/subtitle-dracin\.ass'\[vout\]/)
  const args = argsFinishingDracin(['a.mp4', 'b.mp4'], 'out.mp4',
    [{ durasiDetik: 15, adaAudio: true }, { durasiDetik: 14.5, adaAudio: true }], '9:16', '/tmp/subtitle-dracin.ass')
  assert.ok(args.includes('[vout]'), 'map video harus hasil subtitle')
})


test('subtitle dracin: dialog 12 kata tampil utuh 3 baris, ekor tidak terpotong', () => {
  const teks = 'Kamu itu cuma menantu miskin yang tidak pantas di keluarga ini!'
  const ass = buatAssSubtitleDracin([[{ start: 0, end: 5, text: teks }]], [15], '9:16')
  const baris = ass.split('\n').find((l) => l.includes('menantu')) || ''
  assert.ok(baris.includes('keluarga') && baris.includes('ini!'), `ekor subtitle harus utuh, dapat: ${baris}`)
  assert.ok((baris.match(/\\\\N/g) || []).length <= 2, 'maks 3 baris subtitle')
})
