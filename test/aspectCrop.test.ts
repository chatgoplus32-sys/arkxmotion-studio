// ─── Center-crop gambar ke rasio perintah (jaminan rasio i2v premium) ──────
// Upstream premium i2v mengabaikan aspect_ratio dan mengikuti rasio frame
// sumber (terbukti live 20 Des 2026). Helper server ini yang menjamin hasil
// mengikuti perintah: frame landscape -> crop tengah 9:16, frame yang
// sudah sesuai dibiarkan apa adanya, input rusak dibiarkan (generate tidak
// boleh gagal hanya karena crop).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {
  parseRasio,
  rasioSudahSesuai,
  areaCropTengah,
  cropGambarKeRasio,
  dimensiHasilRasio,
  normalisasiHasilKeRasio,
  normalisasiGambarKeJpeg,
  gabungFotoJadiGrid,
} from '../server/lib/aspectCrop.ts'

test('parseRasio: bentuk valid dan sampah ditolak', () => {
  assert.deepEqual(parseRasio('9:16'), { w: 9, h: 16 })
  assert.deepEqual(parseRasio('16:9'), { w: 16, h: 9 })
  assert.equal(parseRasio(''), null)
  assert.equal(parseRasio('9-16'), null)
  assert.equal(parseRasio('0:16'), null)
  assert.equal(parseRasio(undefined), null)
})

test('areaCropTengah: landscape ke 9:16 memotong samping tengah; sudah sesuai -> null', () => {
  assert.deepEqual(areaCropTengah(1280, 720, { w: 9, h: 16 }), { x: 438, y: 0, w: 404, h: 720 })
  assert.deepEqual(areaCropTengah(480, 854, { w: 9, h: 16 }), null)
  assert.equal(rasioSudahSesuai(405, 720, { w: 9, h: 16 }), true)
  assert.equal(rasioSudahSesuai(1280, 720, { w: 9, h: 16 }), false)
  // Portrait ke landscape: potong atas/bawah tengah.
  const p = areaCropTengah(720, 1280, { w: 16, h: 9 })
  assert.ok(p && p.w === 720 && p.y > 0)
})

function buatDataUri(w: number, h: number): string {
  const f = path.join(os.tmpdir(), `crop-uji-${w}x${h}.jpg`)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x3355aa:s=${w}x${h}:d=1`, '-frames:v', '1', f, '-q:v', '3'])
  return 'data:image/jpeg;base64,' + readFileSync(f).toString('base64')
}

function dimensiDataUri(uri: string): [number, number] {
  const m = /^data:image\/[a-z]+;base64,(.*)$/s.exec(uri)
  assert.ok(m, 'hasil harus data URI gambar')
  const f = path.join(os.tmpdir(), `crop-hasil-${Date.now()}.jpg`)
  writeFileSync(f, Buffer.from(m[1], 'base64'))
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f], { encoding: 'utf8' })
  const [w, h] = out.trim().split(',').map(Number)
  return [w, h]
}

test('cropGambarKeRasio: frame 16:9 menjadi 9:16; frame 9:16 dibiarkan; sampah dibiarkan', async () => {
  const landscape = buatDataUri(1280, 720)
  const hasil = await cropGambarKeRasio(landscape, '9:16')
  const [w, h] = dimensiDataUri(hasil)
  assert.equal(w, 404)
  assert.equal(h, 720)
  assert.ok(rasioSudahSesuai(w, h, { w: 9, h: 16 }))

  const portrait = buatDataUri(405, 720)
  const sama = await cropGambarKeRasio(portrait, '9:16')
  assert.equal(sama, portrait, 'frame yang sudah sesuai rasio tidak boleh di-encode ulang')

  assert.equal(await cropGambarKeRasio('bukan-data-uri', '9:16'), 'bukan-data-uri')
  assert.equal(await cropGambarKeRasio(landscape, ''), landscape)
  assert.equal(await cropGambarKeRasio(42 as unknown as string, '9:16'), '42')
})

test('normalisasiGambarKeJpeg: PNG menjadi JPEG; sampah tetap null (bukan throw)', async () => {
  const pngPath = path.join(os.tmpdir(), `norm-uji-${Date.now()}.png`)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xaa5522:s=320x240:d=1', '-frames:v', '1', pngPath])
  const hasil = await normalisasiGambarKeJpeg(readFileSync(pngPath))
  assert.ok(hasil && hasil.length > 0, 'PNG harus terkonversi')
  assert.equal(hasil[0], 0xff, 'output harus JPEG (magic FF D8)')
  assert.equal(hasil[1], 0xd8)
  // Sampah yang tidak dikenali ffmpeg -> null, tidak melempar (route membalas 422).
  assert.equal(await normalisasiGambarKeJpeg(Buffer.from('ini sama sekali bukan gambar', 'utf8')), null)
  assert.equal(await normalisasiGambarKeJpeg(Buffer.alloc(0)), null)
})

test('gabungFotoJadiGrid: 3 foto menjadi grid JPEG 1536x640; <2 foto / sampah -> null', async () => {
  const grid = await gabungFotoJadiGrid([buatDataUri(200, 300), buatDataUri(200, 300), buatDataUri(200, 300)])
  assert.ok(grid && grid.startsWith('data:image/jpeg;base64,'), 'hasil harus data URI JPEG')
  assert.deepEqual(dimensiDataUri(grid), [1536, 640], '3 sel x 512px, tinggi 640')
  const dua = await gabungFotoJadiGrid([buatDataUri(200, 300), buatDataUri(200, 300)])
  assert.ok(dua && dimensiDataUri(dua)[0] === 1024)
  assert.equal(await gabungFotoJadiGrid([buatDataUri(200, 300)]), null)
  assert.equal(await gabungFotoJadiGrid(['bukan data uri', 'steen']), null)
  assert.equal(await gabungFotoJadiGrid([]), null)
})

test('segel sumber: ketiga route premium meng-crop frame i2v di server', () => {
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(route.includes("(mode === 'i2v' || mode === 'img') && images.length"), 'route NexaVids harus meng-crop gambar i2v/img')
  assert.ok(route.includes('await cropGambarListKeRasio(images, aspectRatio)'), 'route NexaVids harus meng-crop gambar ke rasio')
  assert.ok(route.includes('await cropGambarKeRasio(frameAwalMentah, aspectRatio)'), 'route HappyWAN harus meng-crop frame awal i2v')
  assert.ok(route.includes("mode === 'i2v' && gambar.length ? await cropGambarListKeRasio(gambar, aspectRatio)"), 'route premium-web harus meng-crop gambar i2v')
  assert.ok(route.includes("router.post('/convert-image', authenticateToken, raw({ type: () => true, limit: '64mb' })"), 'convert-image harus menerima foto galeri besar sampai 64MB')
  assert.ok(existsSync(new URL('../server/lib/aspectCrop.ts', import.meta.url)))
})


test('normalisasiHasilKeRasio: video 16:9 diminta 9:16 menjadi 720x1280; sudah sesuai dibiarkan', async () => {
  assert.deepEqual(dimensiHasilRasio(1280, 720, { w: 9, h: 16 }), { w: 720, h: 1280 })
  assert.deepEqual(dimensiHasilRasio(720, 1280, { w: 16, h: 9 }), { w: 1280, h: 720 })
  const masuk = path.join(os.tmpdir(), `rasio-uji-${Date.now()}.mp4`)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x224466:s=1280x720:d=1:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', masuk])
  const buf = readFileSync(masuk)
  const hasil = await normalisasiHasilKeRasio(buf, '9:16', 'video')
  assert.equal(hasil.applied, true)
  assert.equal(hasil.dari, '1280x720')
  assert.equal(hasil.ke, '720x1280')
  const keluar = path.join(os.tmpdir(), `rasio-hasil-${Date.now()}.mp4`)
  writeFileSync(keluar, hasil.buffer)
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', keluar], { encoding: 'utf8' })
  assert.equal(out.trim(), '720,1280')
  const sama = await normalisasiHasilKeRasio(buf, '16:9', 'video')
  assert.equal(sama.applied, false)
  assert.equal(sama.buffer, buf)
})
