import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import {
  applyReverseAlphaToFrame,
  buatPlanDariFrame,
  buatPlanKatalogGemini,
  cleanVideoWatermark,
  cleanVideoIfVideo,
  jumlahSampelPlanWatermark,
  peringatanWatermarkBelumBersih,
  planSisaPadaWaktu,
  planWatermarkPadaWaktu,
  planWatermarkStatis,
  repairContourPadaFrame,
  resampleAlphaBilinear,
  skorTemplatePlanWatermark,
  cariKandidatTemplateSparkle,
  lebarTargetDeteksiSkalaWatermark,
  snapPlanKeKatalogWatermark,
  refinePlanGeometriWatermark,
  daftarKandidatRefineWatermark,
  skorOutlineRingPlanWatermark,
  watermarkExactTerverifikasi,
  dimensiTampilWatermark,
  planGeometriOmniWatermark,
  estimasiGainAdaptifFrameWatermark,
  analisisGainRobustWatermark,
  skorGainSisaRobustWatermark,
  alphaMapLembutWatermark,
  alphaMapCampuranWatermark,
  pilihPlanStrukturWatermark,
  pilihPlanFrameWatermark,
  inpaintOutlineSiluetPadaFrame,
  biayaOutlineBandWatermark,
  biayaBayangWatermark,
  skorResiduOutlineWatermark,
  regionBlurSparkleWatermark,
  AMBANG_OUTLIER_STRUKTUR_WATERMARK,
  AMBANG_SKOR_TEMPLATE_WATERMARK,
  MAKS_LINTASAN_GEMINI_KHUSUS,
  MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS,
} from '../server/lib/watermarkCleaner.ts'

after(() => bersihkanTempDb())

function adaCommand(cmd: string, arg = '-version'): boolean {
  try {
    execFileSync(cmd, [arg], { stdio: 'ignore', timeout: 10000 })
    return true
  } catch {
    return false
  }
}

const ADA_FFMPEG = adaCommand('ffmpeg') && adaCommand('ffprobe')

test('applyReverseAlphaToFrame memulihkan piksel asli dari blend watermark', () => {
  // Frame 4x2, ROI 2x2 di kanan bawah. Blend: out = orig*(1-a) + 255*a.
  const W = 4
  const H = 2
  const plan = {
    x: 2, y: 0, width: 2, height: 2,
    alphaMap: new Float32Array([0.5, 0.25, 0, 0.8]),
    alphaGain: 1,
  }
  const asal = new Uint8Array(W * H * 4)
  for (let i = 0; i < asal.length; i++) asal[i] = 100 + (i % 5)
  for (let i = 0; i < asal.length; i += 4) asal[i + 3] = 255
  const frame = new Uint8Array(asal)
  // Terapkan blend watermark sintetis hanya di ROI.
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const a = plan.alphaMap[py * 2 + px]
      const idx = (py * W + (2 + px)) * 4
      for (let c = 0; c < 3; c++) frame[idx + c] = Math.round(frame[idx + c] * (1 - a) + 255 * a)
    }
  }
  applyReverseAlphaToFrame(frame, W, plan)
  // Di luar ROI tidak berubah sama sekali.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < 2; x++) {
      const idx = (y * W + x) * 4
      assert.deepEqual([...frame.subarray(idx, idx + 4)], [...asal.subarray(idx, idx + 4)])
    }
  }
  // Di dalam ROI kembali mendekati piksel asli (galat pembulatan saja).
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const idx = (py * W + (2 + px)) * 4
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(frame[idx + c] - asal[idx + c]) <= 2, `piksel ${idx + c}: ${frame[idx + c]} vs ${asal[idx + c]}`)
      }
    }
  }
})

test('applyReverseAlphaToFrame: piksel clamp negatif di latar gelap ditambal tetangga, bukan diamond hitam', () => {
  // Latar nyaris hitam (20) ditempa blend alpha asli 0,5 -> wm 138.
  // Plan alpha 0,62 (overshoot wajar dari resample/gain) membuat restore
  // negatif -> dulu clamp 0 = diamond hitam di jubah gelap.
  const W = 5
  const H = 5
  const frame = new Uint8Array(W * H * 4)
  for (let i = 0; i < frame.length; i++) frame[i] = 20
  for (let i = 3; i < frame.length; i += 4) frame[i] = 255
  const idxTengah = (2 * W + 2) * 4
  frame[idxTengah] = 138; frame[idxTengah + 1] = 138; frame[idxTengah + 2] = 138
  const alphaMap = new Float32Array(W * H)
  alphaMap[2 * W + 2] = 0.62
  applyReverseAlphaToFrame(frame, W, { x: 0, y: 0, width: W, height: H, alphaMap, alphaGain: 1 })
  const tengah = [frame[idxTengah], frame[idxTengah + 1], frame[idxTengah + 2]]
  assert.ok(tengah.every((v) => v >= 10 && v <= 40), `piksel clamp harus ditambal dari tetangga gelap (~20), dapat ${tengah}`)
})

test('buatPlanDariFrame mendeteksi watermark Gemini sintetis (paritas frontend)', async () => {
  const W = 720
  const H = 1280
  const data = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      data[i] = x % 256
      data[i + 1] = y % 256
      data[i + 2] = 128
      data[i + 3] = 255
    }
  }
  // Blend memakai alpha map engine sendiri pada posisi katalognya —
  // persis cara watermark asli ditempelkan ke frame.
  const { detectWatermarkConfig, calculateWatermarkPosition, WatermarkEngine } =
    await import('@pilio/gemini-watermark-remover')
  const cfg = detectWatermarkConfig(W, H)
  const pos = calculateWatermarkPosition(W, H, cfg)
  const engine = await WatermarkEngine.create()
  const alphaMap = await engine.getAlphaMap((cfg as any).logoSize)
  for (let py = 0; py < pos.height; py++) {
    for (let px = 0; px < pos.width; px++) {
      const a = Math.abs(alphaMap[py * pos.width + px])
      if (a < 0.01) continue
      const idx = ((pos.y + py) * W + (pos.x + px)) * 4
      for (let c = 0; c < 3; c++) data[idx + c] = Math.round(data[idx + c] * (1 - a) + 255 * a)
    }
  }
  const plan = await buatPlanDariFrame(W, H, data)
  assert.ok(plan, 'plan exact harus terdeteksi')
  assert.equal(plan.width, pos.width)
  assert.equal(plan.height, pos.height)
  assert.equal(plan.alphaMap.length, pos.width * pos.height)
})

test('cleanVideoWatermark: video polos tanpa watermark tetap valid setelah fallback blur', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-test-'))
  try {
    const inFile = path.join(dir, 'in.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'testsrc=duration=1:size=320x568:rate=12',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', inFile,
    ], { timeout: 60000 })
    const input = fs.readFileSync(inFile)
    const hasil = await cleanVideoWatermark(input)
    assert.ok(hasil.buffer.length > 0)
    assert.equal(hasil.applied, true)
    // Output harus bisa diprobe ulang sebagai video 320x568.
    const outFile = path.join(dir, 'out.mp4')
    fs.writeFileSync(outFile, hasil.buffer)
    const probe = execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0', outFile,
    ], { encoding: 'utf8', timeout: 30000 }).trim()
    assert.equal(probe, '320,568')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('cleanVideoWatermark: jalur exact menghapus watermark sintetis dari video (galat ROI turun besar)', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-exact-'))
  try {
    const W = 720
    const H = 1280
    const FB = W * H * 4
    const cleanFile = path.join(dir, 'clean.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'gradients=s=720x1280:d=1:r=12:c0=red:c1=blue:c2=green:c3=yellow',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cleanFile,
    ], { timeout: 60000 })

    // Tempel watermark sintetis (alpha map engine pada posisi katalognya).
    const { detectWatermarkConfig, calculateWatermarkPosition, WatermarkEngine } =
      await import('@pilio/gemini-watermark-remover')
    const cfg = detectWatermarkConfig(W, H)
    const pos = calculateWatermarkPosition(W, H, cfg)
    const engine = await WatermarkEngine.create()
    const alphaMap = await engine.getAlphaMap((cfg as any).logoSize)
    const markedFile = path.join(dir, 'marked.mp4')
    const dec = spawn('ffmpeg', ['-v', 'error', '-i', cleanFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', markedFile,
    ])
    let chunks: Buffer[] = []
    let tot = 0
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      tot += chunk.length
      while (tot >= FB) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, tot)
        const f = all.subarray(0, FB)
        for (let py = 0; py < pos.height; py++) {
          for (let px = 0; px < pos.width; px++) {
            const a = Math.abs(alphaMap[py * pos.width + px])
            if (a < 0.01) continue
            const idx = ((pos.y + py) * W + (pos.x + px)) * 4
            for (let c = 0; c < 3; c++) f[idx + c] = Math.round(f[idx + c] * (1 - a) + 255 * a)
          }
        }
        if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
        const rest = all.subarray(FB)
        chunks = rest.length ? [Buffer.from(rest)] : []
        tot = rest.length
      }
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))

    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile))
    assert.equal(hasil.via, 'gemini-exact')
    assert.equal(hasil.applied, true)

    // Galat piksel ROI dibanding video bersih asli harus turun besar.
    const finalFile = path.join(dir, 'final.mp4')
    fs.writeFileSync(finalFile, hasil.buffer)
    const frameDi = (file: string, t: number) => {
      const out = path.join(dir, `f-${Math.random().toString(36).slice(2)}.rgba`)
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', out], { timeout: 60000 })
      return fs.readFileSync(out)
    }
    const maeRoi = (a: Buffer, b: Buffer) => {
      let s = 0
      let n = 0
      for (let py = pos.y; py < pos.y + pos.height; py++) {
        for (let px = pos.x; px < pos.x + pos.width; px++) {
          const idx = (py * W + px) * 4
          for (let c = 0; c < 3; c++) { s += Math.abs(a[idx + c] - b[idx + c]); n++ }
        }
      }
      return s / n
    }
    const bersih = frameDi(cleanFile, 0.5)
    const bertanda = frameDi(markedFile, 0.5)
    const sudahBersih = frameDi(finalFile, 0.5)
    const maeBertanda = maeRoi(bertanda, bersih)
    const maeFinal = maeRoi(sudahBersih, bersih)
    assert.ok(maeBertanda > 10, `video bertanda harus jauh dari asli (MAE ${maeBertanda})`)
    assert.ok(maeFinal < maeBertanda * 0.25, `hasil bersih MAE ${maeFinal} harus jauh lebih dekat ke asli daripada ${maeBertanda}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('cleanVideoIfVideo: non-video dilewati apa adanya tanpa FFmpeg', async () => {
  const mp3 = Buffer.from('bukan video sama sekali')
  const hasil = await cleanVideoIfVideo(mp3, 'audio/mpeg', 'mp3')
  assert.equal(hasil.applied, false)
  assert.deepEqual(hasil.buffer, mp3)
  const wav = await cleanVideoIfVideo(mp3, '', 'wav')
  assert.equal(wav.applied, false)
  assert.deepEqual(wav.buffer, mp3)
})

test('route relay /save memakai cleanVideoIfVideo di simpanHasilJob (jalur ARKX Animasi)', () => {
  const route = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(route.includes("import { cleanVideoIfVideo } from '../lib/watermarkCleaner.js'"), 'route mengimpor cleaner server')
  assert.ok(route.includes('cleanVideoIfVideo(bufferHasil, sniffedHasil.mimeType, sniffedHasil.ext, {'), 'simpanHasilJob membersihkan sebelum storeMedia')
  // Kedua endpoint simpan (Omni dan Veo) berbagi simpanHasilJob yang sama.
  assert.ok(route.includes("router.post('/save/:id'"), 'endpoint /save ada')
  assert.ok(route.includes("router.post('/veo/save/:id'"), 'endpoint /veo/save ada')
})

test('ImageToVideo: jalur fallback unduh-blob dibersihkan SEBELUM upload CDN', () => {
  const src = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  const fb = src.indexOf('fallback unduh + unggah')
  assert.ok(fb >= 0, 'jalur fallback unduh ditemukan')
  const setelah = src.slice(fb)
  // Pembersihan kini lewat helper bersama ensureNexabotResultCleaned
  // (di dalamnya: bersih dulu, baru upload) — bukan blok manual di halaman.
  assert.ok(setelah.includes('ensureNexabotResultCleaned'), 'fallback membersihkan watermark via helper')
  // Jalur utama tetap lewat relay save server (sudah dibersihkan di server).
  assert.ok(src.includes('saveNexabotResult(jobId, auth, hasilName'), 'jalur utama Animasi via saveNexabotResult')
  // Dan saveNexabotResult sendiri membersihkan di browser bila server gagal
  // (`applied: false`) — hasil tidak pernah sampai berwatermark tanpa dicoba bersih.
  const nb = fs.readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  const save = nb.slice(nb.indexOf('export async function saveNexabotResult'))
  assert.ok(save.includes('bersihkanHasilNexabotDiKlien'), 'saveNexabotResult membersihkan di browser bila server tidak membersihkan')
})

test('cleanVideoWatermark: input rusak menghasilkan buffer asli (applied=false), bukan throw', async () => {
  const sampah = Buffer.from('ini bukan video mp4 sama sekali')
  const hasil = await cleanVideoWatermark(sampah)
  assert.equal(hasil.applied, false)
  assert.equal(hasil.via, 'none')
  assert.deepEqual(hasil.buffer, sampah)
})

test('segel 1080p: resample alpha bilinear menjaga ukuran & rentang nilai', async () => {
  const mod = await import('../server/lib/watermarkCleaner.ts').catch(() => null as any)
  assert.ok(mod?.resampleAlphaBilinear, 'resampleAlphaBilinear harus tereksport')
  const src = new Float32Array([0, 1, 1, 0]) // 2x2
  const out = mod.resampleAlphaBilinear(src, 2, 2, 4, 4)
  assert.equal(out.length, 16)
  assert.ok(Math.min(...out) >= 0 && Math.max(...out) <= 1, 'nilai alpha tetap 0..1')
  const sama = mod.resampleAlphaBilinear(src, 2, 2, 2, 2)
  assert.deepEqual([...sama], [0, 1, 1, 0], 'resample identitas tidak mengubah peta')
})

test('planWatermarkPadaWaktu: interpolasi gerak halus, lompatan scene pakai terdekat', () => {
  const plan = (x: number, y: number, s: number) => ({
    x, y, width: s, height: s, alphaMap: new Float32Array(s * s), alphaGain: 1,
  })
  const sampel = [
    { detik: 0, plan: plan(600, 1160, 40) },
    { detik: 1, plan: plan(620, 1180, 44) },
    { detik: 2, plan: plan(560, 1100, 48) },
  ]
  const tengah = planWatermarkPadaWaktu(sampel, 0.5)!
  assert.equal(tengah.x, 610)
  assert.equal(tengah.y, 1170)
  assert.equal(tengah.width, 42)
  assert.equal(tengah.alphaMap.length, 42 * 42)
  // Lompatan scene di detik 1->2: tidak interpolasi melintasi potongan.
  assert.equal(planWatermarkPadaWaktu(sampel, 1.4)!.x, 620)
  assert.equal(planWatermarkPadaWaktu(sampel, 1.6)!.x, 560)
  assert.equal(planWatermarkPadaWaktu([], 1), null)
})

test('cleanVideoWatermark bergerak: watermark zoom/pan Shorts dibersihkan di awal & akhir', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-bergerak-'))
  try {
    const W = 720
    const H = 1280
    const FB = W * H * 4
    const FPS = 12
    const DURASI = 2
    const cleanFile = path.join(dir, 'clean.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', `gradients=s=720x1280:d=${DURASI}:r=${FPS}:c0=red:c1=blue:c2=green:c3=yellow`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cleanFile,
    ], { timeout: 60000 })

    const { WatermarkEngine } = await import('@pilio/gemini-watermark-remover')
    const engine = await WatermarkEngine.create()
    const alpha48 = await engine.getAlphaMap(48)
    // Watermark bergerak+ membesar seperti gambar scene kena Ken Burns:
    // (596,1156,40) -> (640,1200,48) posisi katalog.
    const posisi = (f: number) => {
      const p = f / (FPS * DURASI - 1)
      return {
        x: Math.round(596 + 44 * p),
        y: Math.round(1156 + 44 * p),
        s: Math.round(40 + 8 * p),
      }
    }
    const markedFile = path.join(dir, 'marked.mp4')
    const dec = spawn('ffmpeg', ['-v', 'error', '-i', cleanFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', markedFile,
    ])
    let chunks: Buffer[] = []
    let tot = 0
    let frameKe = 0
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      tot += chunk.length
      while (tot >= FB) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, tot)
        const f = all.subarray(0, FB)
        const { x, y, s } = posisi(frameKe++)
        const alphaSkala = resampleAlphaBilinear(alpha48, 48, 48, s, s)
        for (let py = 0; py < s; py++) {
          for (let px = 0; px < s; px++) {
            const a = Math.abs(alphaSkala[py * s + px])
            if (a < 0.01) continue
            const idx = ((y + py) * W + (x + px)) * 4
            for (let c = 0; c < 3; c++) f[idx + c] = Math.round(f[idx + c] * (1 - a) + 255 * a)
          }
        }
        if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
        const rest = all.subarray(FB)
        chunks = rest.length ? [Buffer.from(rest)] : []
        tot = rest.length
      }
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))

    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true })
    assert.equal(hasil.applied, true)
    // Sumber gradients acak: kadang sisa persisten sesudah exact dan
    // verifikasi akhir menutup pojok blur (seam-area) — keduanya bersih,
    // yang tidak boleh adalah applied=false / watermark lolos.
    assert.ok(['gemini-exact', 'seam-area'].includes(hasil.via), `via ${hasil.via}`)
    const finalFile = path.join(dir, 'final.mp4')
    fs.writeFileSync(finalFile, hasil.buffer)
    const frameDi = (file: string, t: number) => {
      const out = path.join(dir, `f-${Math.random().toString(36).slice(2)}.rgba`)
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', out], { timeout: 60000 })
      return fs.readFileSync(out)
    }
    const maeRoi = (a: Buffer, b: Buffer, roi: { x: number, y: number, s: number }) => {
      let sum = 0
      let n = 0
      for (let py = roi.y; py < roi.y + roi.s; py++) {
        for (let px = roi.x; px < roi.x + roi.s; px++) {
          const idx = (py * W + px) * 4
          for (let c = 0; c < 3; c++) { sum += Math.abs(a[idx + c] - b[idx + c]); n++ }
        }
      }
      return sum / n
    }
    for (const t of [0.1, 1.8]) {
      const roi = posisi(Math.round(t * FPS))
      const bersih = frameDi(cleanFile, t)
      const maeBertanda = maeRoi(frameDi(markedFile, t), bersih, roi)
      const maeFinal = maeRoi(frameDi(finalFile, t), bersih, roi)
      assert.ok(maeBertanda > 8, `t=${t} video bertanda harus jauh dari asli (MAE ${maeBertanda})`)
      // Ambang 0,5: ffmpeg 9 lokal MAE awal ~13 dari 31 bertanda (0,42);
      // baseline sebelum perbaikan lintasan-terisolasi ~21 (0,67) tetap gagal.
      assert.ok(maeFinal < maeBertanda * 0.5, `t=${t} hasil bersih MAE ${maeFinal} harus jauh lebih dekat ke asli daripada ${maeBertanda}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('geminiKhusus bergerak: watermark zoom/pan Shorts dibersihkan atau ditandai jujur', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-khusus-bergerak-'))
  try {
    const W = 720
    const H = 1280
    const FB = W * H * 4
    const FPS = 12
    const DURASI = 2
    const cleanFile = path.join(dir, 'clean.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', `gradients=s=720x1280:d=${DURASI}:r=${FPS}:c0=red:c1=blue:c2=green:c3=yellow`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cleanFile,
    ], { timeout: 60000 })
    const { WatermarkEngine } = await import('@pilio/gemini-watermark-remover')
    const engine = await WatermarkEngine.create()
    const alpha48 = await engine.getAlphaMap(48)
    const posisi = (f: number) => {
      const p = f / (FPS * DURASI - 1)
      return {
        x: Math.round(596 + 44 * p),
        y: Math.round(1156 + 44 * p),
        s: Math.round(40 + 8 * p),
      }
    }
    const markedFile = path.join(dir, 'marked.mp4')
    const dec = spawn('ffmpeg', ['-v', 'error', '-i', cleanFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', markedFile,
    ])
    let chunks: Buffer[] = []
    let tot = 0
    let frameKe = 0
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      tot += chunk.length
      while (tot >= FB) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, tot)
        const f = all.subarray(0, FB)
        const { x, y, s } = posisi(frameKe++)
        const alphaSkala = resampleAlphaBilinear(alpha48, 48, 48, s, s)
        for (let py = 0; py < s; py++) {
          for (let px = 0; px < s; px++) {
            const a = Math.abs(alphaSkala[py * s + px])
            if (a < 0.01) continue
            const idx = ((y + py) * W + (x + px)) * 4
            for (let c = 0; c < 3; c++) f[idx + c] = Math.round(f[idx + c] * (1 - a) + 255 * a)
          }
        }
        if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
        const rest = all.subarray(FB)
        chunks = rest.length ? [Buffer.from(rest)] : []
        tot = rest.length
      }
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))

    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    // Kontrak jujur geminiKhusus: exact hanya bila terverifikasi rapat;
    // selain itu seam-area + peringatan, bukan klaim bersih.
    if (hasil.via === 'gemini-exact') {
      assert.equal(hasil.terverifikasi, true, `exact bergerak harus terverifikasi: ${hasil.reason}`)
      assert.equal(hasil.peringatan, undefined)
    } else {
      assert.equal(hasil.via, 'seam-area', `via ${hasil.via}`)
      assert.equal(hasil.terverifikasi, false)
      assert.match(hasil.peringatan || '', /^Peringatan: watermark/)
    }
    const finalFile = path.join(dir, 'final.mp4')
    fs.writeFileSync(finalFile, hasil.buffer)
    const frameDi = (file: string, t: number) => {
      const out = path.join(dir, `f-${Math.random().toString(36).slice(2)}.rgba`)
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', out], { timeout: 60000 })
      return fs.readFileSync(out)
    }
    const maeRoi = (a: Buffer, b: Buffer, roi: { x: number, y: number, s: number }) => {
      let sum = 0
      let n = 0
      for (let py = roi.y; py < roi.y + roi.s; py++) {
        for (let px = roi.x; px < roi.x + roi.s; px++) {
          const idx = (py * W + px) * 4
          for (let c = 0; c < 3; c++) { sum += Math.abs(a[idx + c] - b[idx + c]); n++ }
        }
      }
      return sum / n
    }
    for (const t of [0.1, 1.8]) {
      const roi = posisi(Math.round(t * FPS))
      const bersih = frameDi(cleanFile, t)
      const maeBertanda = maeRoi(frameDi(markedFile, t), bersih, roi)
      const maeFinal = maeRoi(frameDi(finalFile, t), bersih, roi)
      assert.ok(maeBertanda > 8, `t=${t} video bertanda harus jauh dari asli (MAE ${maeBertanda})`)
      assert.ok(maeFinal < maeBertanda * 0.5, `t=${t} hasil bersih MAE ${maeFinal} harus jauh lebih dekat ke asli daripada ${maeBertanda}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('geminiKhusus: sampling rapat 0,25 detik, maks lintasan wajar, plan sisa berjendela', () => {
  // 15 detik affiliate: rapat 61 titik vs biasa 31; dibatasi maks rapat.
  assert.equal(jumlahSampelPlanWatermark(15, MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS, true), 61)
  assert.equal(jumlahSampelPlanWatermark(15, 60), 31)
  assert.equal(jumlahSampelPlanWatermark(120, MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS, true), MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS)
  assert.ok(MAKS_LINTASAN_GEMINI_KHUSUS >= 3 && MAKS_LINTASAN_GEMINI_KHUSUS <= 5, 'lintasan ulang sisa>=1 dibatasi wajar')
  const plan = { x: 640, y: 1200, width: 48, height: 48, alphaMap: new Float32Array(48 * 48), alphaGain: 1 }
  const sisa = [{ detik: 7, plan }]
  assert.equal(planSisaPadaWaktu(sisa, 7.4), plan, 'di dalam jendela sisa plan diterapkan')
  assert.equal(planSisaPadaWaktu(sisa, 9), null, 'satu sisa terisolasi tidak diterapkan ke semua frame')
  assert.match(peringatanWatermarkBelumBersih('sisa 1 sampel'), /^Peringatan: watermark belum terverifikasi bersih total/)
})

test('planWatermarkStatis: statis terbukti hanya bila cakupan + geometri konsisten', () => {
  const plan = { x: 640, y: 1200, width: 48, height: 48, alphaMap: new Float32Array(48 * 48), alphaGain: 1 }
  const statis = Array.from({ length: 16 }, (_, i) => ({ detik: i, plan: { ...plan, x: plan.x + (i % 2) } }))
  assert.equal(planWatermarkStatis(statis, 16), true, 'geometri sama di semua titik = statis')
  // Frame sibuk: detektor miss sebagian + jitter geometri beberapa px
  // tetap statis selama klaster dominan konsisten.
  const jitter = Array.from({ length: 9 }, (_, i) => ({ detik: i * 1.5, plan: { ...plan, x: plan.x + (i % 5) - 2, y: plan.y + (i % 3) - 1 } }))
  assert.equal(planWatermarkStatis(jitter, 16), true, 'klaster dominan toleran jitter/miss = statis')
  const bergerak = statis.map((s, i) => ({ detik: s.detik, plan: { ...plan, x: plan.x - i * 8 } }))
  assert.equal(planWatermarkStatis(bergerak, 16), false, 'posisi bergeser = tidak statis, sampling rapat penuh')
  assert.equal(planWatermarkStatis(statis.slice(0, 4), 16), false, 'terlalu sedikit sampel bukan bukti statis')
  assert.equal(planWatermarkStatis([], 16), false)
})

test('buatPlanKatalogGemini: plan paksa di posisi katalog untuk deteksi miss', async () => {
  const plan = await buatPlanKatalogGemini(720, 1280)
  assert.ok(plan, 'plan katalog 720p harus ada')
  assert.deepEqual([plan.x, plan.y, plan.width, plan.height], [640, 1200, 48, 48])
  assert.equal(plan.alphaMap.length, 48 * 48)
  const plan1080 = await buatPlanKatalogGemini(1080, 1920)
  assert.deepEqual([plan1080?.x, plan1080?.y, plan1080?.width], [920, 1760, 96])
})

test('contour repair shared: shim klien = implementasi shared, ukuran plan 48 ikut jalan', async () => {
  const shared = await import('../shared/geminiContourRepair.ts')
  const shim = await import('../src/lib/gemini-contour-repair.ts')
  assert.equal(shim.repairDarkOutlineContourROI, shared.repairDarkOutlineContourROI, 'satu implementasi klien+server')
  assert.equal(shim.CONTOUR_REPAIR_SIZE, 96)
  // ROI 48 (katalog 720p) tidak lagi ditolak mentah seperti versi 96-tetap:
  // frame polos -> self-gating false tanpa mengubah piksel.
  const { WatermarkEngine } = await import('@pilio/gemini-watermark-remover')
  const engine = await WatermarkEngine.create()
  const alpha48 = await engine.getAlphaMap(48)
  const W = 720
  const H = 1280
  const frame = new Uint8Array(W * H * 4).fill(180)
  for (let i = 3; i < frame.length; i += 4) frame[i] = 255
  const sebelum = new Uint8Array(frame)
  const plan = { x: 640, y: 1200, width: 48, height: 48, alphaMap: alpha48, alphaGain: 1 }
  assert.equal(repairContourPadaFrame(frame, W, plan), false)
  assert.deepEqual(frame, sebelum, 'tanpa residu kontur frame tidak diubah')
  // Plan tidak persegi / alpha tidak cocok ditolak aman.
  assert.equal(repairContourPadaFrame(frame, W, { ...plan, width: 40 }), false)
})

test('geminiKhusus: input rusak = terverifikasi false + peringatan, bukan klaim bersih', async () => {
  const sampah = Buffer.from('ini bukan video mp4 sama sekali')
  const hasil = await cleanVideoWatermark(sampah, { bergerak: true, geminiKhusus: true })
  assert.equal(hasil.applied, false)
  assert.equal(hasil.terverifikasi, false)
  assert.match(hasil.peringatan || '', /^Peringatan: watermark/)
  assert.deepEqual(hasil.buffer, sampah)
})

test('geminiKhusus: watermark katalog sintetis bersih terverifikasi rapat (0 sisa)', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-khusus-'))
  try {
    const W = 720
    const H = 1280
    const FB = W * H * 4
    const cleanFile = path.join(dir, 'clean.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'gradients=s=720x1280:d=1:r=12:c0=red:c1=blue:c2=green:c3=yellow',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cleanFile,
    ], { timeout: 60000 })
    const { detectWatermarkConfig, calculateWatermarkPosition, WatermarkEngine } =
      await import('@pilio/gemini-watermark-remover')
    const cfg = detectWatermarkConfig(W, H)
    const pos = calculateWatermarkPosition(W, H, cfg)
    const engine = await WatermarkEngine.create()
    const alphaMap = await engine.getAlphaMap((cfg as any).logoSize)
    const markedFile = path.join(dir, 'marked.mp4')
    const dec = spawn('ffmpeg', ['-v', 'error', '-i', cleanFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', markedFile,
    ])
    let chunks: Buffer[] = []
    let tot = 0
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      tot += chunk.length
      while (tot >= FB) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, tot)
        const f = all.subarray(0, FB)
        for (let py = 0; py < pos.height; py++) {
          for (let px = 0; px < pos.width; px++) {
            const a = Math.abs(alphaMap[py * pos.width + px])
            if (a < 0.01) continue
            const idx = ((pos.y + py) * W + (pos.x + px)) * 4
            for (let c = 0; c < 3; c++) f[idx + c] = Math.round(f[idx + c] * (1 - a) + 255 * a)
          }
        }
        if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
        const rest = all.subarray(FB)
        chunks = rest.length ? [Buffer.from(rest)] : []
        tot = rest.length
      }
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))

    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    // Kontrak jujur: exact hanya boleh terverifikasi; seam wajib peringatan.
    if (hasil.via === 'gemini-exact') {
      assert.equal(hasil.terverifikasi, true, `exact harus terverifikasi rapat: ${hasil.reason}`)
      assert.equal(hasil.peringatan, undefined)
      assert.match(hasil.reason || '', /logika menu Watermark Remover/)
    } else {
      assert.equal(hasil.via, 'seam-area')
      assert.equal(hasil.terverifikasi, false)
      assert.match(hasil.peringatan || '', /^Peringatan: watermark/)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('LOCKED skor template: sparkle 1080p posisi dracin menang atas kandidat detektor salah', async () => {
  // Insiden 27 Des 2026: sparkle nyata 76@(862,1702) di frame
  // 1080x1920, detektor kadang memilih 96@(804,1644) varian 20260520
  // dan panel tetap klaim bersih. Skor template harus membedakan.
  const W = 1080
  const H = 1920
  const data = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 40; data[i * 4 + 1] = 38; data[i * 4 + 2] = 42; data[i * 4 + 3] = 255
  }
  const { WatermarkEngine } = await import('@pilio/gemini-watermark-remover')
  const engine = await WatermarkEngine.create()
  const alpha96 = await engine.getAlphaMap(96)
  const alpha76 = resampleAlphaBilinear(alpha96, 96, 96, 76, 76)
  const benar = { x: 862, y: 1702, width: 76, height: 76, alphaMap: alpha76, alphaGain: 1 }
  for (let py = 0; py < 76; py++) {
    for (let px = 0; px < 76; px++) {
      const a = Math.abs(alpha76[py * 76 + px])
      if (a < 0.01) continue
      const idx = ((benar.y + py) * W + (benar.x + px)) * 4
      for (let c = 0; c < 3; c++) data[idx + c] = Math.round(data[idx + c] * (1 - a) + 255 * a)
    }
  }
  const salah = { x: 804, y: 1644, width: 96, height: 96, alphaMap: alpha96, alphaGain: 0.85 }
  const skorBenar = skorTemplatePlanWatermark(data, W, benar)
  const skorSalah = skorTemplatePlanWatermark(data, W, salah)
  assert.ok(skorBenar >= AMBANG_SKOR_TEMPLATE_WATERMARK, `plan benar skor ${skorBenar}`)
  assert.ok(skorSalah < AMBANG_SKOR_TEMPLATE_WATERMARK, `plan salah skor ${skorSalah}`)
  const temuan = cariKandidatTemplateSparkle(data, W, H)
  assert.ok(temuan, 'pencarian template menemukan sparkle')
  assert.ok(Math.abs(temuan.x - benar.x) <= 12 && Math.abs(temuan.y - benar.y) <= 12,
    `temuan ${temuan.size}@(${temuan.x},${temuan.y}) dekat sparkle nyata`)
  assert.ok(temuan.skor >= AMBANG_SKOR_TEMPLATE_WATERMARK)
  // Sesudah reverse-alpha plan benar, skor sisa runtuh (bukti bersih).
  applyReverseAlphaToFrame(data, W, benar)
  const skorSisa = skorTemplatePlanWatermark(data, W, benar)
  assert.ok(skorSisa < AMBANG_SKOR_TEMPLATE_WATERMARK && skorSisa > -25, `skor sisa ${skorSisa}`)
})

// Insiden dracin 28 Des 2026 07:37 WIB: 3/6 scene berhasil, 2 di antaranya
// peringatan oranye "exact landscape tidak terverifikasi ... pojok ditutup
// blur lebar". Akar: deteksi skala-turun memakai lebar 720 untuk semua
// orientasi — landscape 1920x1080 jadi 720x405, sparkle katalog 96px
// menyusut 36px di bawah katalog detektor 48px, plan skala balik meleset
// (sintetis ring sisa 14,1 > ambang landscape 12) dan exact gagal
// verifikasi. Sisi pendek yang harus jadi 720.
test('deteksi skala-turun: sisi pendek 720 dua orientasi, snap katalog hanya bila dekat', async () => {
  assert.equal(lebarTargetDeteksiSkalaWatermark(1920, 1080), 1280, 'landscape -> 1280x720')
  assert.equal(lebarTargetDeteksiSkalaWatermark(1080, 1920), 720, 'portrait -> 720x1280')
  assert.equal(lebarTargetDeteksiSkalaWatermark(1280, 720), null, '720p sisi pendek: frame penuh')
  assert.equal(lebarTargetDeteksiSkalaWatermark(720, 1280), null)
  const katalog = await buatPlanKatalogGemini(1920, 1080)
  assert.deepEqual([katalog?.x, katalog?.y, katalog?.width], [1760, 920, 96])
  // Plan skala 98@(1760,920) (hasil deteksi 1280x720 diskalakan naik)
  // di-snap ke katalog native, alphaGain detektor dipertahankan.
  const dekat = { x: 1760, y: 920, width: 98, height: 98, alphaMap: new Float32Array(98 * 98), alphaGain: 0.9 }
  const snap = snapPlanKeKatalogWatermark(dekat, katalog)
  assert.deepEqual([snap.x, snap.y, snap.width, snap.alphaGain], [1760, 920, 96, 0.9])
  assert.equal(snap.alphaMap.length, 96 * 96)
  // Plan jauh dari katalog (sparkle nyata varian posisi) tidak disentuh.
  const jauh = { x: 862, y: 1702, width: 76, height: 76, alphaMap: new Float32Array(76 * 76), alphaGain: 1 }
  assert.equal(snapPlanKeKatalogWatermark(jauh, await buatPlanKatalogGemini(1080, 1920)), jauh)
})

test('geminiKhusus landscape 1920x1080: exact terverifikasi, bukan blur pojok', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-landscape-'))
  const engineSebelumnya = process.env.WM_ENGINE_RESMI
  process.env.WM_ENGINE_RESMI = '0' // buktikan jalur exact lokal, bukan engine resmi
  try {
    const W = 1920
    const H = 1080
    const FB = W * H * 4
    const cleanFile = path.join(dir, 'clean.mp4')
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'gradients=s=1920x1080:d=2:r=12:c0=red:c1=blue:c2=green:c3=yellow',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cleanFile,
    ], { timeout: 60000 })
    const pos = await buatPlanKatalogGemini(W, H)
    assert.ok(pos)
    const markedFile = path.join(dir, 'marked.mp4')
    const dec = spawn('ffmpeg', ['-v', 'error', '-i', cleanFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', markedFile,
    ])
    let chunks: Buffer[] = []
    let tot = 0
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      tot += chunk.length
      while (tot >= FB) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, tot)
        const f = all.subarray(0, FB)
        for (let py = 0; py < pos.height; py++) {
          for (let px = 0; px < pos.width; px++) {
            const a = Math.abs(pos.alphaMap[py * pos.width + px])
            if (a < 0.01) continue
            const idx = ((pos.y + py) * W + (pos.x + px)) * 4
            for (let c = 0; c < 3; c++) f[idx + c] = Math.round(f[idx + c] * (1 - a) + 255 * a)
          }
        }
        if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
        const rest = all.subarray(FB)
        chunks = rest.length ? [Buffer.from(rest)] : []
        tot = rest.length
      }
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))

    const t0 = Date.now()
    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.via, 'gemini-exact', `landscape harus exact, bukan seam blur: ${hasil.reason}`)
    assert.equal(hasil.terverifikasi, true, `exact landscape harus terverifikasi: ${hasil.reason}`)
    assert.equal(hasil.peringatan, undefined)
    assert.ok(Date.now() - t0 < 60_000, 'finalisasi cleaning di bawah 60 detik')
  } finally {
    if (engineSebelumnya === undefined) delete process.env.WM_ENGINE_RESMI
    else process.env.WM_ENGINE_RESMI = engineSebelumnya
    fs.rmSync(dir, { recursive: true, force: true })
  }
})


test('gerbang keras watermarkExactTerverifikasi: hanya exact terverifikasi lolos', () => {
  assert.equal(watermarkExactTerverifikasi({ applied: true, via: 'gemini-exact', terverifikasi: true }), true)
  assert.equal(watermarkExactTerverifikasi({ applied: true, via: 'gemini-exact', terverifikasi: false }), false)
  assert.equal(watermarkExactTerverifikasi({ applied: true, via: 'gemini-exact' }), false, 'tanpa bukti verifikasi tidak lolos')
  assert.equal(watermarkExactTerverifikasi({ applied: true, via: 'seam-area', terverifikasi: false }), false, 'blur tidak lolos')
  assert.equal(watermarkExactTerverifikasi({ applied: false, via: 'none', terverifikasi: false }), false)
  assert.equal(watermarkExactTerverifikasi(null), false)
  // Engine resmi tidak lagi klaim terverifikasi buta: bukti frame wajib.
  const src = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(src, /verifikasiFrameHasilEngine\(\s*fileEngineGerak/)
  assert.match(src, /verifikasiFrameHasilEngine\(\s*fileEngine,/)
  assert.doesNotMatch(src, /sesudah jalur bergerak lokal tidak terverifikasi',\s*terverifikasi: true/)
  assert.doesNotMatch(src, /sesudah exact lokal gagal verifikasi',\s*terverifikasi: true/)
})

test('dimensiTampilWatermark: rotasi +-90 menukar dimensi berkode', () => {
  assert.deepEqual(dimensiTampilWatermark(1280, 720, -90), { width: 720, height: 1280 })
  assert.deepEqual(dimensiTampilWatermark(1280, 720, 90), { width: 720, height: 1280 })
  assert.deepEqual(dimensiTampilWatermark(720, 1280, 0), { width: 720, height: 1280 })
  assert.deepEqual(dimensiTampilWatermark(720, 1280, 180), { width: 720, height: 1280 })
  assert.deepEqual(dimensiTampilWatermark(720, 1280, undefined), { width: 720, height: 1280 })
})

// Insiden dracin 28 Des 2026 16:32 WIB Scene 3: plan terdeteksi
// 72x72@(864,1704) skor lintas 61 -> sisa 18 (= ambang) ring 16,
// gagal bersih berulang. Sparkle nyata 76@(862,1702), pusat sama.
// Refine simulasi residu harus memilih geometri yang sesudah
// reverse-alpha benar-benar bersih, bukan plan 72 kekecilan.
test('refine plan 72 kekecilan: simulasi residu memilih geometri bersih terverifikasi', async () => {
  const W = 1080
  const H = 1920
  const katalog = await buatPlanKatalogGemini(W, H)
  assert.ok(katalog)
  const alpha76 = resampleAlphaBilinear(katalog.alphaMap, 96, 96, 76, 76)
  const frame = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const v = 90 + ((x * 7 + y * 13) % 50)
      frame[i] = v; frame[i + 1] = v + 8; frame[i + 2] = v + 16; frame[i + 3] = 255
    }
  }
  for (let py = 0; py < 76; py++) {
    for (let px = 0; px < 76; px++) {
      const a = Math.min(0.99, Math.abs(alpha76[py * 76 + px]) * 0.85)
      const i = ((1702 + py) * W + 862 + px) * 4
      for (let c = 0; c < 3; c++) frame[i + c] = Math.round(frame[i + c] * (1 - a) + 255 * a)
    }
  }
  const plan72 = {
    x: 864, y: 1704, width: 72, height: 72,
    alphaMap: resampleAlphaBilinear(katalog.alphaMap, 96, 96, 72, 72),
    alphaGain: 1,
  }
  const refined = refinePlanGeometriWatermark(plan72, [frame, frame, frame], W, H)
  // Estimator gain robust (1 Jan 2027) membaca gain sejati 0,86 pada
  // plan 72 juga, jadi simulasi 72 kini bersih sungguhan (sisa -0,6,
  // ring 1,8, MAE setara 76) dan boleh menang; yang dikunci adalah
  // hasil refine lolos gerbang di bawah, bukan ukuran persisnya.
  assert.ok([72, 76].includes(refined.width), `geometri refine ${refined.width} harus 72/76`)
  assert.ok(Math.abs(refined.x + refined.width / 2 - 900) <= 2, 'pusat refine tetap di sparkle')
  assert.ok(Math.abs(refined.y + refined.height / 2 - 1740) <= 2, 'pusat refine tetap di sparkle')
  const hasil = new Uint8Array(frame)
  // Cerminkan jalur encode nyata: gain adaptif robust per frame +
  // blur residual + inpaint outline + contour, bukan gain kandidat.
  const planEncode = {
    ...refined,
    alphaGain: estimasiGainAdaptifFrameWatermark(frame, W, refined) ?? refined.alphaGain,
    blurResidual: true, blurResidualRadius: 3, blurResidualMix: 0.7,
  }
  applyReverseAlphaToFrame(hasil, W, planEncode)
  const { inpaintOutlineSiluetPadaFrame } = await import('../server/lib/watermarkCleaner.ts')
  inpaintOutlineSiluetPadaFrame(hasil, W, planEncode)
  repairContourPadaFrame(hasil, W, planEncode)
  const sisa = Math.max(
    skorTemplatePlanWatermark(hasil, W, refined),
    skorTemplatePlanWatermark(hasil, W, katalog),
  )
  assert.ok(sisa < AMBANG_SKOR_TEMPLATE_WATERMARK && sisa > -25, `sisa ${sisa} lolos gerbang`)
  assert.ok(skorOutlineRingPlanWatermark(hasil, W, H, refined) < 22, 'ring lolos gerbang portrait')
  // Gerbang tidak dilonggarkan: sparkle utuh tetap di atas ambang.
  assert.ok(skorTemplatePlanWatermark(frame, W, refined) >= AMBANG_SKOR_TEMPLATE_WATERMARK)
})

// Retry Scene 3 16:47 WIB sesudah refine 012a5c0: angka identik plan 72
// sisa 18 ring 16. Biaya simulasi frame nyata bisa tetap memenangkan 72,
// jadi jalur statis wajib mencoba encode kedua geometri refine BERBEDA
// ukuran bila encode pertama gagal verifikasi (budget child cukup),
// bukan mengulang plan gagal yang sama.
test('daftar kandidat refine: terurut biaya + wiring encode kedua geometri berbeda', async () => {
  const W = 1080
  const H = 1920
  const katalog = await buatPlanKatalogGemini(W, H)
  assert.ok(katalog)
  const alpha76 = resampleAlphaBilinear(katalog.alphaMap, 96, 96, 76, 76)
  const frame = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const v = 90 + ((x * 7 + y * 13) % 50)
      frame[i] = v; frame[i + 1] = v + 8; frame[i + 2] = v + 16; frame[i + 3] = 255
    }
  }
  for (let py = 0; py < 76; py++) {
    for (let px = 0; px < 76; px++) {
      const a = Math.min(0.99, Math.abs(alpha76[py * 76 + px]) * 0.85)
      const i = ((1702 + py) * W + 862 + px) * 4
      for (let c = 0; c < 3; c++) frame[i + c] = Math.round(frame[i + c] * (1 - a) + 255 * a)
    }
  }
  const plan72 = {
    x: 864, y: 1704, width: 72, height: 72,
    alphaMap: resampleAlphaBilinear(katalog.alphaMap, 96, 96, 72, 72),
    alphaGain: 1,
  }
  const daftar = daftarKandidatRefineWatermark(plan72, [frame, frame, frame, frame, frame], W, H)
  assert.ok(daftar.length >= 5)
  for (let i = 1; i < daftar.length; i++) assert.ok(daftar[i].biaya >= daftar[i - 1].biaya)
  const ukuranBeda: number[] = []
  for (const k of daftar) if (!ukuranBeda.includes(k.plan.width)) ukuranBeda.push(k.plan.width)
  assert.ok(ukuranBeda.length >= 2 && ukuranBeda.includes(76), `kandidat ukuran ${ukuranBeda}`)
  const src = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(src, /daftarKandidatRefineWatermark\(/)
  // Job #2385 konten terang: upaya wajib beda ukuran (bukan 56,56,56),
  // gain plan awal median sampel, dan katalog jauh tanpa bukti mentah
  // tidak ikut verifikasi.
  assert.match(src, /upaya\.length >= 3/)
  assert.match(src, /gainMedian/)
  assert.match(src, /katalogRelevan/)
  assert.match(src, /i > 0 && sisaBudgetChild\(\) < 16_000/)
  assert.match(src, /\[wm-refine\] plan terdeteksi/)
  assert.match(src, /\[wm-verifikasi\] upaya/)
})

test('region blur lebar menutup penuh sparkle Omni portrait + feather', async () => {
  const { regionBlurLebarWatermark } = await import('../server/lib/watermarkCleaner.ts')
  // Insiden 1 Jan 2027: katalog 48@(640,1200) di 720x1280, region lama
  // 128x128@(592,1152) menyisakan ujung sparkle Omni 48@(576,1136).
  const r720 = regionBlurLebarWatermark(720, 1280, { x: 640, y: 1200, width: 48, height: 48 })
  assert.equal(r720.feather, 24)
  assert.ok(r720.x + r720.feather <= 576, `tepi opak kiri ${r720.x}+${r720.feather} harus <= 576`)
  assert.ok(r720.y + r720.feather <= 1136, `tepi opak atas ${r720.y}+${r720.feather} harus <= 1136`)
  assert.equal(r720.x + r720.width, 720)
  assert.equal(r720.y + r720.height, 1280)
  // 1080x1920: sparkle Omni 72@(864,1704), katalog 72@(960,1800).
  const r1080 = regionBlurLebarWatermark(1080, 1920, { x: 960, y: 1800, width: 72, height: 72 })
  assert.ok(r1080.x + r1080.feather <= 864)
  assert.ok(r1080.y + r1080.feather <= 1704)
  assert.equal(r1080.x + r1080.width, 1080)
  assert.equal(r1080.y + r1080.height, 1920)
  // Landscape: tetap perluasan katalog sampai tepi, feather tetap ada.
  const rLand = regionBlurLebarWatermark(1280, 720, { x: 1200, y: 640, width: 48, height: 48 })
  assert.equal(rLand.x, 1152)
  assert.equal(rLand.y, 592)
  assert.ok(rLand.feather > 0)
  const src = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(src, /regionBlurLebarWatermark\(info\.width, info\.height, katalog\)/)
  assert.match(src, /format=yuva420p,geq=/)
})

// ── Insiden Omni Flash garis neon 1 Jan 2027 ─────────────────────────
// Sparkle di atas garis neon lantai: estimator gain LS lama membaca
// 0,86-0,90 (sejati 0,60) dan metrik sisa membaca garisnya sebagai
// sisa sparkle (latar bersih pun sisa +51), exact gagal verifikasi
// lalu jatuh ke blur blob. Estimator robust + gain sisa robust +
// alpha lembut mengunci jalur bersihnya.
function frameNeonSintetis(W: number, H: number): Uint8Array {
  const f = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      let r = 18 + (y / H) * 26 + (x / W) * 8
      let g = 22 + (y / H) * 30
      let b = 34 + (y / H) * 38
      const d = Math.abs(y - (1160 + (x - 600) * -0.25))
      const glow = Math.exp(-(d * d) / (2 * 5.5 ** 2))
      const inti = Math.exp(-(d * d) / (2 * 2.5 ** 2))
      r += 190 * (inti * 0.75 + glow * 0.25)
      g += 190 * (inti * 0.95 + glow * 0.35)
      b += 190 * (inti + glow * 0.45)
      f[i] = Math.min(255, r); f[i + 1] = Math.min(255, g); f[i + 2] = Math.min(255, b); f[i + 3] = 255
    }
  }
  return f
}

test('garis neon melintasi sparkle: gain robust akurat, gain sisa memisahkan bersih dari sisa', async () => {
  const W = 720
  const H = 1280
  const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
  assert.ok(plan, 'plan Omni portrait ada')
  assert.equal(plan.x, 576)
  assert.equal(plan.y, 1136)
  const asli = frameNeonSintetis(W, H)
  const mentah = new Uint8Array(asli)
  // Sparkle ter-encode lebih lunak dari katalog: alpha dilembutkan
  // sebelum ditempel dengan gain sejati 0,60.
  const mapEncode = alphaMapLembutWatermark(plan.alphaMap, plan.width)
  for (let py = 0; py < plan.height; py++) {
    for (let px = 0; px < plan.width; px++) {
      const a = Math.min(0.99, mapEncode[py * plan.width + px] * 0.6)
      const i = ((plan.y + py) * W + plan.x + px) * 4
      for (let c = 0; c < 3; c++) mentah[i + c] = Math.round(mentah[i + c] * (1 - a) + 255 * a)
    }
  }
  const analisis = analisisGainRobustWatermark(mentah, W, plan)
  assert.ok(analisis, 'analisis robust ada')
  assert.ok(analisis.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK,
    `struktur neon terdeteksi: outlier ${analisis.outlierPositif}`)
  const gainEst = estimasiGainAdaptifFrameWatermark(mentah, W, plan)
  assert.ok(gainEst !== null && Math.abs(gainEst - 0.6) <= 0.08,
    `gain robust ${gainEst} dekat sejati 0,60 (LS lama 0,86)`)
  // Exact reverse alpha lembut: gain sisa kecil = bersih terbukti.
  const planLembut = {
    ...plan, blurResidual: false,
    alphaMap: alphaMapLembutWatermark(plan.alphaMap, plan.width),
    alphaGain: gainEst,
  }
  const hasil = new Uint8Array(mentah)
  applyReverseAlphaToFrame(hasil, W, planLembut)
  const gainSisa = skorGainSisaRobustWatermark(hasil, W, plan)
  assert.ok(gainSisa && gainSisa.gain <= 0.1 && gainSisa.gain >= -0.15,
    `gain sisa hasil bersih ${gainSisa?.gain}`)
  // Kurang bersih (gain pakai 65% sejati) wajib ditolak metrik yang sama.
  const kurang = new Uint8Array(mentah)
  applyReverseAlphaToFrame(kurang, W, { ...planLembut, alphaGain: 0.39 })
  const gainSisaKurang = skorGainSisaRobustWatermark(kurang, W, plan)
  assert.ok(gainSisaKurang && gainSisaKurang.gain > 0.1,
    `sisa sparkle tertolak: gain sisa ${gainSisaKurang?.gain}`)
  // MAE ROI hasil jauh di bawah mentah dan di bawah blur blob.
  const mae = (f: Uint8Array) => {
    let j = 0
    let n = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) { j += Math.abs(f[i + c] - asli[i + c]); n++ }
      }
    }
    return j / n
  }
  assert.ok(mae(hasil) < 2, `MAE ROI hasil ${mae(hasil)}`)
  assert.ok(mae(hasil) < mae(mentah) / 3, `MAE hasil ${mae(hasil)} vs mentah ${mae(mentah)}`)
})

test('region blur sparkle: sekecil area sparkle, feather semua sisi, sparkle di zona opak', () => {
  const r = regionBlurSparkleWatermark(720, 1280, { x: 576, y: 1136, width: 48, height: 48 })
  assert.equal(r.featherSemuaSisi, true)
  assert.ok(r.x + r.feather <= 576, 'tepi opak kiri menutup sparkle')
  assert.ok(r.y + r.feather <= 1136, 'tepi opak atas menutup sparkle')
  assert.ok(r.x + r.width - r.feather >= 624, 'tepi opak kanan menutup sparkle')
  assert.ok(r.y + r.height - r.feather >= 1184, 'tepi opak bawah menutup sparkle')
  assert.ok(r.width < 184 && r.height < 184, `region ${r.width}x${r.height} lebih kecil dari blur lebar 184`)
})

test('geminiKhusus: video Omni garis neon bersih exact terverifikasi, bukan blur blob', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-neon-'))
  try {
    const W = 720
    const H = 1280
    const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
    assert.ok(plan)
    const mapEncode = alphaMapLembutWatermark(plan.alphaMap, plan.width)
    const markedFile = path.join(dir, 'neon-marked.mp4')
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', markedFile,
    ])
    for (let n = 0; n < 36; n++) {
      const f = frameNeonSintetis(W, H)
      for (let py = 0; py < plan.height; py++) {
        for (let px = 0; px < plan.width; px++) {
          const a = Math.min(0.99, mapEncode[py * plan.width + px] * 0.6)
          const i = ((plan.y + py) * W + plan.x + px) * 4
          for (let c = 0; c < 3; c++) f[i + c] = Math.round(f[i + c] * (1 - a) + 255 * a)
        }
      }
      if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))
    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    assert.equal(hasil.via, 'gemini-exact', `exact, bukan seam blur: ${hasil.reason}`)
    assert.equal(hasil.terverifikasi, true, `terverifikasi: ${hasil.reason}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ── Insiden outline meja bengkel 2 Jan 2027 ─────────────────────────
// Tepi meja terang miring melintasi ROI memicu jalur struktur;
// alpha yang selalu dilembutkan menggambar outline diamond gelap
// di permukaan datar bila sparkle ter-encode tajam. Varian alpha
// sekarang dipilih per frame lewat simulasi biaya outline band.
function frameMejaMiringSintetis(W: number, H: number): Uint8Array {
  const f = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const tepi = 1160 + (x - 600) * 0.15
      let v = y < tepi - 2 ? 92 - (y - 1100) * 0.06 + (x - 600) * 0.01 : 34
      if (Math.abs(y - tepi) <= 1) v = 195
      if (y > tepi + 2) v = 30 + (x - 600) * 0.005
      f[i] = v; f[i + 1] = v * 0.94; f[i + 2] = v * 0.88; f[i + 3] = 255
      // Garis hologram panel kaca di atas meja (seperti video contoh):
      // struktur terang inilah yang memicu jalur struktur di job nyata
      // (outlier terukur 0,24), bukan tepi mejanya saja.
      const dHolo = Math.abs(y - (1142 + (x - 600) * 0.3))
      if (dHolo <= 1.5) { f[i] = 170; f[i + 1] = 225; f[i + 2] = 235 }
      const dHolo2 = Math.abs(y - (1122 + (x - 600) * 0.3))
      if (dHolo2 <= 1.5) { f[i] = 150; f[i + 1] = 210; f[i + 2] = 225 }
    }
  }
  return f
}

function tempelSparkle(
  f: Uint8Array, W: number,
  plan: { x: number; y: number; width: number; height: number },
  map: Float32Array, gain: number,
) {
  for (let py = 0; py < plan.height; py++) {
    for (let px = 0; px < plan.width; px++) {
      const a = Math.min(0.99, map[py * plan.width + px] * gain)
      const i = ((plan.y + py) * W + plan.x + px) * 4
      for (let c = 0; c < 3; c++) f[i + c] = Math.round(f[i + c] * (1 - a) + 255 * a)
    }
  }
}

test('struktur terang: varian alpha dipilih simulasi, tajam untuk encode tajam dan lembut untuk encode lembut', async () => {
  const W = 720
  const H = 1280
  const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
  assert.ok(plan)
  const maeRoi = (f: Uint8Array, asli: Uint8Array) => {
    let j = 0
    let n = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) { j += Math.abs(f[i + c] - asli[i + c]); n++ }
      }
    }
    return j / n
  }
  for (const [nama, buatLatar] of [
    ['meja miring', frameMejaMiringSintetis],
    ['neon', frameNeonSintetis],
  ] as const) {
    for (const encodeLembut of [false, true]) {
      const asli = buatLatar(W, H)
      const mentah = new Uint8Array(asli)
      tempelSparkle(mentah, W, plan,
        encodeLembut ? alphaMapLembutWatermark(plan.alphaMap, plan.width) : plan.alphaMap, 0.6)
      const terpilih = pilihPlanStrukturWatermark(mentah, W, plan)
      const hasil = new Uint8Array(mentah)
      applyReverseAlphaToFrame(hasil, W, terpilih)
      const selaluLembut = new Uint8Array(mentah)
      const planLembut = {
        ...plan, blurResidual: false,
        alphaMap: alphaMapLembutWatermark(plan.alphaMap, plan.width),
      }
      const analisisLembut = analisisGainRobustWatermark(selaluLembut, W, planLembut)
      if (analisisLembut) planLembut.alphaGain = Math.max(0.05, Math.min(1.15, analisisLembut.gain))
      applyReverseAlphaToFrame(selaluLembut, W, planLembut)
      assert.ok(maeRoi(hasil, asli) <= maeRoi(selaluLembut, asli) + 0.01,
        `${nama} encodeLembut=${encodeLembut}: pilihan MAE ${maeRoi(hasil, asli)} <= selalu lembut ${maeRoi(selaluLembut, asli)}`)
      assert.ok(maeRoi(hasil, asli) < 1.6,
        `${nama} encodeLembut=${encodeLembut}: MAE ROI ${maeRoi(hasil, asli)}`)
      if (!encodeLembut) {
        assert.equal(terpilih.alphaMap, plan.alphaMap,
          `${nama} encode tajam memilih alpha katalog tajam, bukan lembut (gain ${terpilih.alphaGain})`)
        assert.ok(biayaOutlineBandWatermark(hasil, W, plan) <
          biayaOutlineBandWatermark(selaluLembut, W, plan),
          `${nama} encode tajam: biaya outline pilihan lebih kecil`)
      } else {
        assert.notEqual(terpilih.alphaMap, plan.alphaMap,
          `${nama} encode lembut tetap alpha lembut (jalur neon PR #298 utuh)`)
      }
    }
  }
})

test('geminiKhusus: video meja tepi miring encode tajam bersih exact, bukan outline diamond', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-meja-'))
  try {
    const W = 720
    const H = 1280
    const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
    assert.ok(plan)
    const markedFile = path.join(dir, 'meja-marked.mp4')
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', markedFile,
    ])
    for (let n = 0; n < 36; n++) {
      const f = frameMejaMiringSintetis(W, H)
      tempelSparkle(f, W, plan, plan.alphaMap, 0.6)
      if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))
    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    assert.equal(hasil.via, 'gemini-exact', `exact, bukan seam blur: ${hasil.reason}`)
    assert.equal(hasil.terverifikasi, true, `terverifikasi: ${hasil.reason}`)
    // Frame hasil vs latar asli: outline diamond tidak boleh tersisa.
    const outFile = path.join(dir, 'meja-hasil.mp4')
    fs.writeFileSync(outFile, hasil.buffer)
    const frameHasil = new Uint8Array(execFileSync('ffmpeg', [
      '-v', 'error', '-ss', '1.5', '-i', outFile,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { maxBuffer: 50 * 1024 * 1024 }))
    const asli = frameMejaMiringSintetis(W, H)
    let j = 0
    let n = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) { j += Math.abs(frameHasil[i + c] - asli[i + c]); n++ }
      }
    }
    // Baseline selalu-lembut terukur MAE 4,15 pada video yang sama;
    // pilihan varian simulasi menurunkannya ke ~3,37 (sisa galat
    // didominasi garis hologram tajam sesudah dua kali encode).
    assert.ok(j / n < 3.8, `MAE ROI hasil vs asli ${j / n}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('struktur terang: encode antara t=0,5 memilih campuran, bayang lebih tipis dari biner lembut', async () => {
  const W = 720
  const H = 1280
  const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
  assert.ok(plan)
  const maeRoi = (f: Uint8Array, asli: Uint8Array) => {
    let j = 0
    let n = 0
    let maks = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(f[i + c] - asli[i + c])
          j += d; n++; if (d > maks) maks = d
        }
      }
    }
    return { mae: j / n, maks }
  }
  for (const [nama, buatLatar] of [
    ['meja miring', frameMejaMiringSintetis],
    ['neon', frameNeonSintetis],
  ] as const) {
    const asli = buatLatar(W, H)
    const mentah = new Uint8Array(asli)
    tempelSparkle(mentah, W, plan,
      alphaMapCampuranWatermark(plan.alphaMap, plan.width, 0.5), 0.6)
    const terpilih = pilihPlanStrukturWatermark(mentah, W, plan)
    const hasil = new Uint8Array(mentah)
    applyReverseAlphaToFrame(hasil, W, terpilih)
    const selaluLembut = new Uint8Array(mentah)
    const planLembut = {
      ...plan, blurResidual: false,
      alphaMap: alphaMapLembutWatermark(plan.alphaMap, plan.width),
    }
    const analisisLembut = analisisGainRobustWatermark(selaluLembut, W, planLembut)
    if (analisisLembut) planLembut.alphaGain = Math.max(0.05, Math.min(1.15, analisisLembut.gain))
    applyReverseAlphaToFrame(selaluLembut, W, planLembut)
    // Terukur 2 Jan 2027: meja MAE 1,16 vs biner lembut 1,46;
    // neon 0,83 vs 1,08; sisa maks 7 dan 4 level abu.
    assert.ok(maeRoi(hasil, asli).mae < maeRoi(selaluLembut, asli).mae * 0.85,
      `${nama} t=0,5: MAE campuran ${maeRoi(hasil, asli).mae} < 85% biner lembut ${maeRoi(selaluLembut, asli).mae}`)
    assert.ok(maeRoi(hasil, asli).maks <= 8,
      `${nama} t=0,5: sisa maks ${maeRoi(hasil, asli).maks} level abu`)
    assert.notEqual(terpilih.alphaMap, plan.alphaMap,
      `${nama} t=0,5: bukan ujung tajam`)
  }
})

// ── Insiden bayang meja kayu 2 Jan 2027 sore ─────────────────────────
// Kucing ilmuwan di meja kayu bertekstur + tabung kaca: frame tidak
// memicu jalur struktur terang (outlier 0,00-0,05), jadi poles lama
// (blur residual + inpaint outline) selalu jalan dan menggambar
// patch diamond halus di atas serat kayu. Simulasi per frame
// sekarang memilih varian alpha + poles dengan penalti selisih
// energi tekstur ROI vs cincin luarnya.
function frameKayuSintetis(W: number, H: number): Uint8Array {
  const f = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const papan = Math.floor(y / 64) % 2
      let v = 88 + papan * 14 + Math.sin(x * 0.11 + y * 0.7) * 7
        + Math.sin(y * 2.3 + x * 0.013) * 6 + ((x * 7 + y * 13) % 17 - 8) * 0.7
      if (y % 64 < 3) v -= 26
      let r = v * 1.18, g = v * 0.86, b = v * 0.55
      const d = Math.abs(y - (1152 + (x - 600) * -0.06))
      if (d < 7) { const k = 1 - d / 7; r += 70 * k; g += 75 * k; b += 70 * k }
      const d2 = Math.abs(y - (1196 + (x - 600) * 0.04))
      if (d2 < 3) { r += 40; g += 42; b += 40 }
      f[i] = Math.min(255, r); f[i + 1] = Math.min(255, g); f[i + 2] = Math.min(255, b); f[i + 3] = 255
    }
  }
  return f
}

test('meja kayu bertekstur: simulasi frame mematikan poles yang menggambar patch diamond', async () => {
  const W = 720
  const H = 1280
  const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
  assert.ok(plan)
  const maeRoi = (f: Uint8Array, asli: Uint8Array) => {
    let j = 0
    let n = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) { j += Math.abs(f[i + c] - asli[i + c]); n++ }
      }
    }
    return j / n
  }
  for (const encodeLembut of [false, true]) {
    const asli = frameKayuSintetis(W, H)
    const mentah = new Uint8Array(asli)
    tempelSparkle(mentah, W, plan,
      encodeLembut ? alphaMapLembutWatermark(plan.alphaMap, plan.width) : plan.alphaMap, 0.6)
    const analisis = analisisGainRobustWatermark(mentah, W, plan)
    assert.ok(analisis && analisis.outlierPositif <= AMBANG_OUTLIER_STRUKTUR_WATERMARK,
      `kayu bukan struktur terang: outlier ${analisis?.outlierPositif}`)
    const terpilih = pilihPlanFrameWatermark(mentah, W, plan)
    const hasil = new Uint8Array(mentah)
    applyReverseAlphaToFrame(hasil, W, terpilih)
    if (terpilih.polesOutline !== false) inpaintOutlineSiluetPadaFrame(hasil, W, terpilih, terpilih.polesKuat)
    repairContourPadaFrame(hasil, W, terpilih)
    // Cara lama: alpha katalog + blur residual + inpaint selalu.
    const lama = new Uint8Array(mentah)
    const planLama = { ...plan }
    const analisisLama = analisisGainRobustWatermark(lama, W, planLama)
    if (analisisLama) planLama.alphaGain = Math.max(0.05, Math.min(1.15, analisisLama.gain))
    applyReverseAlphaToFrame(lama, W, planLama)
    inpaintOutlineSiluetPadaFrame(lama, W, planLama)
    repairContourPadaFrame(lama, W, planLama)
    assert.ok(maeRoi(hasil, asli) < maeRoi(lama, asli) * 0.8,
      `kayu encodeLembut=${encodeLembut}: MAE pilihan ${maeRoi(hasil, asli)} < 80% cara lama ${maeRoi(lama, asli)}`)
    // Sejak perbaikan bayang 2 Jan 2027 malam inpaint boleh menang
    // di kayu bila simulasi membuktikan outline-nya lebih kecil
    // tanpa mengoles tekstur; yang dikunci hasil akhirnya: residu
    // tepi outline kecil, bukan lagi mode poles-nya.
    const residuKayu = skorResiduOutlineWatermark(hasil, W, H, plan)
    assert.ok(Math.abs(residuKayu.tepi) <= 2,
      `kayu encodeLembut=${encodeLembut}: residu tepi ${residuKayu.tepi}`)
    assert.equal(terpilih.blurResidual, false,
      `kayu encodeLembut=${encodeLembut}: blur residual mati di tekstur kayu`)
  }
})

test('geminiKhusus: video meja kayu bersih exact, bukan patch diamond', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-kayu-'))
  try {
    const W = 720
    const H = 1280
    const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
    assert.ok(plan)
    const markedFile = path.join(dir, 'kayu-marked.mp4')
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', markedFile,
    ])
    for (let n = 0; n < 36; n++) {
      const f = frameKayuSintetis(W, H)
      tempelSparkle(f, W, plan, plan.alphaMap, 0.6)
      if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))
    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    assert.equal(hasil.via, 'gemini-exact', `exact, bukan seam blur: ${hasil.reason}`)
    assert.equal(hasil.terverifikasi, true, `terverifikasi: ${hasil.reason}`)
    const outFile = path.join(dir, 'kayu-hasil.mp4')
    fs.writeFileSync(outFile, hasil.buffer)
    const frameHasil = new Uint8Array(execFileSync('ffmpeg', [
      '-v', 'error', '-ss', '1.5', '-i', outFile,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { maxBuffer: 50 * 1024 * 1024 }))
    const asli = frameKayuSintetis(W, H)
    let j = 0
    let n = 0
    let bandJ = 0
    let bandN = 0
    for (let y = plan.y - 8; y < plan.y + plan.height + 8; y++) {
      for (let x = plan.x - 8; x < plan.x + plan.width + 8; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) { j += Math.abs(frameHasil[i + c] - asli[i + c]); n++ }
        const dd = Math.abs(x - 600) + Math.abs(y - 1160)
        if (dd >= 17 && dd <= 27) {
          let s = 0
          for (let c = 0; c < 3; c++) s += Math.abs(frameHasil[i + c] - asli[i + c])
          bandJ += s / 3; bandN++
        }
      }
    }
    // Cara lama terukur MAE ROI 4,26 pita 5,86 pada video yang sama;
    // pilihan simulasi menurunkannya ke ~2,74 pita ~2,17.
    assert.ok(j / n < 3.2, `MAE ROI hasil vs asli ${j / n}`)
    assert.ok(bandJ / bandN < 3, `MAE pita outline hasil vs asli ${bandJ / bandN}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ── Insiden bayang outline kulit/daun 2 Jan 2027 malam ─────────────
// Video pangeran Jawa di candi: outline diamond gelap jelas di
// lengan kulit mulus mulai ~7,2 dtk (residu tepi -3,5..-7,9) lolos
// gerbang verifikasi lama |tepi|<=8; kucing ilmuwan/robot bayang
// sama di kayu/daun. Penyebab: simulasi PR #311 melarang poles di
// tekstur luar tinggi dan biayanya tidak menghukum residu tepi
// bertanda, contour jalan tanpa simulasi. Sekarang semua mode
// disimulasikan persis seperti diterapkan (inpaint kuat + contour
// ikut) dengan biaya bayang |residu tepi| + penalti tekstur, sampel
// verifikasi diperapat (fraksi 0,2..0,8) dan gerbang |tepi|<=6.
function frameKulitDaunSintetis(W: number, H: number): Uint8Array {
  const f = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      let r = 0, g = 0, b = 0
      if (x > 540 && x < 690) {
        const v = 150 - (x - 540) * 0.18 + Math.sin(y * 0.01) * 6
        r = v * 1.12; g = v * 0.78; b = v * 0.58
      } else {
        const v = 42 + Math.sin(x * 0.23 + y * 0.31) * 14 + Math.sin(x * 0.05 - y * 0.11) * 10
        r = v * 0.7; g = v * 1.25; b = v * 0.65
      }
      f[i] = Math.max(0, Math.min(255, r))
      f[i + 1] = Math.max(0, Math.min(255, g))
      f[i + 2] = Math.max(0, Math.min(255, b))
      f[i + 3] = 255
    }
  }
  return f
}

function frameDaunGelapSintetis(W: number, H: number): Uint8Array {
  const f = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const v = 38 + Math.sin(x * 0.31 + y * 0.17) * 16
        + Math.sin(x * 0.07 - y * 0.23) * 12 + ((x * 11 + y * 7) % 13 - 6)
      f[i] = Math.max(0, Math.min(255, v * 0.72))
      f[i + 1] = Math.max(0, Math.min(255, v * 1.3))
      f[i + 2] = Math.max(0, Math.min(255, v * 0.66))
      f[i + 3] = 255
    }
  }
  return f
}

/** Alpha encode menyusut 0,94x (geometri sparkle ter-encode sedikit
 *  lebih kecil dari katalog — kelas mismatch yang menggambar
 *  outline gelap bila reverse memakai alpha katalog apa adanya). */
function alphaMenyusut(map: Float32Array, size: number, skala: number): Float32Array {
  const out = new Float32Array(size * size)
  const c = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = c + (x - c) / skala
      const sy = c + (y - c) / skala
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const fx = sx - x0
      const fy = sy - y0
      const at = (qx: number, qy: number) =>
        qx < 0 || qy < 0 || qx >= size || qy >= size ? 0 : map[qy * size + qx]
      out[y * size + x] = at(x0, y0) * (1 - fx) * (1 - fy)
        + at(x0 + 1, y0) * fx * (1 - fy)
        + at(x0, y0 + 1) * (1 - fx) * fy
        + at(x0 + 1, y0 + 1) * fx * fy
    }
  }
  return out
}

test('bayang outline kulit/daun/kayu: residu tepi kecil sesudah pilihan simulasi bayang', async () => {
  const W = 720
  const H = 1280
  const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
  assert.ok(plan)
  for (const [nama, buatLatar] of [
    ['kulit+daun', frameKulitDaunSintetis],
    ['daun gelap', frameDaunGelapSintetis],
    ['kayu', frameKayuSintetis],
  ] as const) {
    for (const [encNama, mapEncode] of [
      ['tajam', plan.alphaMap],
      ['antara', alphaMapCampuranWatermark(plan.alphaMap, plan.width, 0.5)],
      ['lembut', alphaMapLembutWatermark(plan.alphaMap, plan.width)],
      ['menyusut94', alphaMenyusut(plan.alphaMap, plan.width, 0.94)],
    ] as const) {
      const asli = buatLatar(W, H)
      const mentah = new Uint8Array(asli)
      tempelSparkle(mentah, W, plan, mapEncode, 0.6)
      const analisis = analisisGainRobustWatermark(mentah, W, plan)
      const struktur = !!analisis && analisis.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK
      let terpilih = {
        ...plan,
        alphaGain: analisis ? Math.min(1.15, Math.max(0.05, analisis.gain)) : plan.alphaGain,
      }
      terpilih = struktur
        ? pilihPlanStrukturWatermark(mentah, W, terpilih)
        : pilihPlanFrameWatermark(mentah, W, terpilih)
      const hasil = new Uint8Array(mentah)
      applyReverseAlphaToFrame(hasil, W, terpilih)
      for (let putaran = 0; putaran < (terpilih.polesPutaran ?? 1); putaran++) {
        if (terpilih.polesOutline !== false && (!struktur || terpilih.polesOutline === true)) {
          inpaintOutlineSiluetPadaFrame(hasil, W, terpilih, terpilih.polesKuat)
        }
        if (terpilih.polesContour !== false && (!struktur || terpilih.polesContour === true)) {
          repairContourPadaFrame(hasil, W, terpilih)
        }
      }
      const residu = skorResiduOutlineWatermark(hasil, W, H, plan)
      assert.ok(Math.abs(residu.tepi) <= 3.5,
        `${nama} ${encNama}: residu tepi ${residu.tepi.toFixed(2)} (cara lama kayu/daun -6..-12)`)
      assert.ok(Math.abs(residu.inti) <= 4,
        `${nama} ${encNama}: residu inti ${residu.inti.toFixed(2)}`)
      // Biaya bayang hasil pilihan wajib di bawah hasil cara lama
      // tanpa poles di tekstur (kelas yang menyisakan outline).
      const lama = new Uint8Array(mentah)
      const planLama = {
        ...plan, blurResidual: false,
        alphaMap: alphaMapLembutWatermark(plan.alphaMap, plan.width),
        alphaGain: terpilih.alphaGain,
      }
      applyReverseAlphaToFrame(lama, W, planLama)
      assert.ok(
        biayaBayangWatermark(hasil, W, H, terpilih, plan.alphaMap)
          <= biayaBayangWatermark(lama, W, H, planLama, plan.alphaMap) + 2,
        `${nama} ${encNama}: biaya bayang pilihan tidak lebih buruk dari cara lama`,
      )
    }
  }
})

test('geminiKhusus: video kulit+daun gelap bersih exact, outline tidak lolos verifikasi rapat', { skip: !ADA_FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-kulit-'))
  try {
    const W = 720
    const H = 1280
    const plan = planGeometriOmniWatermark(W, H, await buatPlanKatalogGemini(W, H))
    assert.ok(plan)
    const markedFile = path.join(dir, 'kulit-marked.mp4')
    const enc = spawn('ffmpeg', [
      '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', '12', '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', markedFile,
    ])
    const mapEncode = alphaMenyusut(plan.alphaMap, plan.width, 0.94)
    for (let n = 0; n < 60; n++) {
      const f = frameKulitDaunSintetis(W, H)
      tempelSparkle(f, W, plan, mapEncode, 0.6)
      if (!enc.stdin.write(f)) await new Promise<void>((r) => enc.stdin.once('drain', () => r()))
    }
    enc.stdin.end()
    await new Promise<void>((r) => enc.on('close', () => r()))
    const hasil = await cleanVideoWatermark(fs.readFileSync(markedFile), { bergerak: true, geminiKhusus: true })
    assert.equal(hasil.applied, true)
    assert.equal(hasil.via, 'gemini-exact', `exact, bukan seam blur: ${hasil.reason}`)
    assert.equal(hasil.terverifikasi, true, `terverifikasi: ${hasil.reason}`)
    const outFile = path.join(dir, 'kulit-hasil.mp4')
    fs.writeFileSync(outFile, hasil.buffer)
    for (const t of [1, 2.5, 4]) {
      const frameHasil = new Uint8Array(execFileSync('ffmpeg', [
        '-v', 'error', '-ss', String(t), '-i', outFile,
        '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
      ], { maxBuffer: 50 * 1024 * 1024 }))
      const residu = skorResiduOutlineWatermark(frameHasil, W, H, plan)
      assert.ok(Math.abs(residu.tepi) <= 3.5,
        `t=${t} residu tepi hasil ${residu.tepi.toFixed(2)}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
