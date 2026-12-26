// Video to Reference Omni Flash 1.2 (r2v) — kontrak stabil Nexabot:
// prompt wajib, media[0] video + media[1] gambar opsional, rasio 16:9/9:16,
// resolusi 720/1080, duration diabaikan, video referensi maks 10 detik
// dipotong otomatis di server.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { normalizeOmniR2vPayload } from '../shared/nexabotOmniR2v.ts'
import { siapkanPayloadOmniR2v } from '../server/lib/nexabotOmniR2vTrim.ts'
import { validateNexabotPayload } from '../server/lib/arkxNexabot.ts'

const execFileAsync = promisify(execFile)
const IMG = 'data:image/png;base64,iVBORw0KGgo='
const VID = 'data:video/mp4;base64,AAAA'

test('normalize r2v: media diurutkan video→gambar, duration/model dibuang', () => {
  const hasil = normalizeOmniR2vPayload({
    mode: 'r2v',
    model: 'omni_flash',
    prompt: '  tiru gerakannya  ',
    media: [IMG, VID],
    aspect_ratio: '9:16',
    resolution: '1080p',
    duration: 15,
    duration_sec: 15,
  })
  assert.equal(hasil.ok, true)
  if (!hasil.ok) return
  assert.deepEqual(hasil.payload, {
    mode: 'r2v',
    prompt: 'tiru gerakannya',
    media: [VID, IMG],
    resolution: 1080,
    ratio: 2,
  })
})

test('normalize r2v: prompt/video wajib, gambar maks 1, rasio/resolusi ketat', () => {
  const kasus: Array<[unknown, RegExp]> = [
    [{ mode: 'r2v', prompt: ' ', media: [VID] }, /Prompt wajib/],
    [{ mode: 'r2v', prompt: 'x', media: [IMG] }, /tepat 1 video/],
    [{ mode: 'r2v', prompt: 'x', media: [VID, VID] }, /tepat 1 video/],
    [{ mode: 'r2v', prompt: 'x', media: [VID, IMG, IMG] }, /maks 1 gambar/],
    [{ mode: 'r2v', prompt: 'x', media: ['https://example.com/v.mp4'] }, /data URI/],
    [{ mode: 'r2v', prompt: 'x', media: [VID], aspect_ratio: '1:1' }, /16:9 atau 9:16/],
    [{ mode: 'r2v', prompt: 'x', media: [VID], resolution: 480 }, /720 atau 1080/],
    [{ mode: 'r2v', prompt: 'x', media: [VID], model: 'omni_lama' }, /Omni Flash 1\.2/],
  ]
  for (const [body, pola] of kasus) {
    const hasil = normalizeOmniR2vPayload(body)
    assert.equal(hasil.ok, false, JSON.stringify(body))
    if (!hasil.ok) assert.match(hasil.error, pola)
  }
  // Tanpa rasio: upstream mengikuti orientasi video sumber; resolusi default 720.
  const polos = normalizeOmniR2vPayload({ mode: 'r2v', prompt: 'x', media: [VID] })
  assert.equal(polos.ok, true)
  if (polos.ok) {
    assert.equal(polos.payload.ratio, undefined)
    assert.equal(polos.payload.resolution, 720)
    assert.deepEqual(polos.payload.media, [VID])
  }
})

test('API partner omni_flash r2v: duration diabaikan, bukan ditolak', () => {
  const hasil = validateNexabotPayload('omni_flash', {
    model: 'omni_flash',
    mode: 'r2v',
    prompt: 'tiru gerakan ini',
    media: [IMG, VID],
    aspect_ratio: '16:9',
    resolution: 720,
    duration: 15,
  })
  assert.equal(hasil.ok, true)
  if (!hasil.ok) return
  assert.deepEqual(hasil.value.payload.media, [VID, IMG])
  assert.equal(hasil.value.payload.duration, undefined)
  assert.equal(hasil.value.payload.ratio, 1)
})

test('server memotong video referensi 12 detik menjadi maks 10 detik', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-r2v-test-'))
  try {
    const input = path.join(dir, 'ref.mp4')
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=12',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      input,
    ], { timeout: 60_000 })
    const dataUri = `data:video/mp4;base64,${(await fsp.readFile(input)).toString('base64')}`
    const payload = await siapkanPayloadOmniR2v({
      mode: 'r2v', prompt: 'tiru', media: [IMG, dataUri], aspect_ratio: '16:9', resolution: 720, duration: 15,
    })
    const media = payload.media as string[]
    assert.match(media[0], /^data:video\/mp4;base64,/)
    assert.equal(media[1], IMG)
    assert.equal(payload.duration, undefined)

    const output = path.join(dir, 'hasil.mp4')
    await fsp.writeFile(output, Buffer.from(media[0].split(',')[1], 'base64'))
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output,
    ], { timeout: 30_000 })
    const durasi = Number(String(stdout).trim())
    assert.ok(durasi > 9 && durasi <= 10.05, `durasi hasil ${durasi} harus maks 10 detik`)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('segel UI/relay/orchestrator: potong 10 detik, polling sabar, refund terminal', () => {
  const page = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  const relay = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  const activity = readFileSync(new URL('../server/routes/nexabotActivity.ts', import.meta.url), 'utf8')
  const worker = readFileSync(new URL('../server/lib/nexabotOrchestratorWorker.ts', import.meta.url), 'utf8')
  assert.ok(page.includes("kompresVideoOmni(omniVideoFiles[0], 'video referensi', 10)"))
  assert.ok(page.includes('dipotong otomatis ke 10 detik pertama'))
  assert.ok(page.includes("nbMode === 'r2v'"), 'polling r2v sabar')
  assert.ok(relay.includes('siapkanBodyOmniR2v(req.body)'))
  assert.ok(relay.includes('siapkanBodyOmniR2v(body)'))
  assert.ok(activity.includes('siapkanPayloadOmniR2v(payload)'))
  assert.ok(worker.includes('refundNexabotUsageId(Number(row.charge_usage_id))'))
  assert.ok(worker.includes('Saldo sudah dikembalikan otomatis'))
})
