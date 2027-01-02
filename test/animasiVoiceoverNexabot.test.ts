// Voice-over ARKX Animasi = Natural TTS NexaBot (keputusan user 2027-01-02):
// script tetap Gemini, video tetap Omni NexaBot, suara narator Narasi Bebas
// dari job mode `tts` pool NexaBot — bukan API Gemini, tanpa fallback diam.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ARKX_API_NEXABOT_TTS_VOICES } from '../shared/arkxApi.ts'
import { NARASI_VOICE_OPTIONS } from '../src/lib/omniScript.ts'
import { buatVoiceoverNexabot, konversiAudioKeWav } from '../server/lib/nexabotNaturalTts.ts'
import { parseSubmitSuccess } from '../server/lib/arkxNexabot.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const WAV_PALSU = Buffer.from('RIFFxxxxWAVEfmt ')
const tanpaTidur = async () => {}

test('daftar voice UI Animasi persis daftar Natural TTS NexaBot', () => {
  assert.deepEqual(
    NARASI_VOICE_OPTIONS.map((o) => o.id).sort(),
    [...ARKX_API_NEXABOT_TTS_VOICES].sort(),
  )
  assert.equal(NARASI_VOICE_OPTIONS.length, 30)
})

test('VO Animasi submit job tts NexaBot {mode,prompt,voice}, poll, unduh sesi', async () => {
  const payloads: any[] = []
  let statusPanggil = 0
  const wav = await buatVoiceoverNexabot('Halo dunia, ini narasi scene.', 'Achird', {
    submit: async (payload) => {
      payloads.push(payload)
      return { ok: true, upstreamTaskId: 'job-tts-1', accountId: 'akun-1', upstreamKind: 'job' }
    },
    status: async () => (++statusPanggil === 1
      ? { state: 'processing' }
      : { state: 'success', resultUrl: 'https://upstream.example/vo.mp3' }),
    unduhSesi: async () => Buffer.from('audio-mp3'),
    konversiWav: async (audio) => {
      assert.equal(audio.toString(), 'audio-mp3')
      return WAV_PALSU
    },
    tidur: tanpaTidur,
  })
  assert.equal(wav, WAV_PALSU)
  assert.deepEqual(payloads, [{ mode: 'tts', prompt: 'Halo dunia, ini narasi scene.', voice: 'Achird' }])
})

test('lane sibuk (MODEL_BUSY) ditunggu, bukan langsung gagal', async () => {
  let percobaan = 0
  const wav = await buatVoiceoverNexabot('Narasi.', 'Kore', {
    submit: async () => (++percobaan < 3
      ? { ok: false, status: 429, code: 'MODEL_BUSY', error: 'sibuk', retryAfterSeconds: 5 }
      : { ok: true, upstreamTaskId: 'job-2', accountId: 'akun-2', upstreamKind: 'job', completed: true, resultUrl: 'https://upstream.example/vo.wav' }),
    unduhSesi: async () => null,
    unduhUrl: async () => Buffer.from('dari-url'),
    konversiWav: async () => WAV_PALSU,
    tidur: tanpaTidur,
  })
  assert.equal(wav, WAV_PALSU)
  assert.equal(percobaan, 3)
})

test('gagal upstream = error jelas NexaBot, tidak ada fallback Gemini', async () => {
  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'Puck', {
      submit: async () => ({ ok: true, upstreamTaskId: 'job-3', accountId: 'akun-1', upstreamKind: 'job' }),
      status: async () => ({ state: 'failed', error: 'render gagal' }),
      tidur: tanpaTidur,
    }),
    /Voice-over NexaBot Natural TTS gagal di upstream: render gagal/,
  )
  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'SuaraNgawur', { tidur: tanpaTidur }),
    /tidak dikenal/,
  )
})

test('submit ambigu tidak diulang (kredit pool tidak dobel)', async () => {
  let percobaan = 0
  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'Zephyr', {
      submit: async () => {
        percobaan += 1
        return { ok: false, status: 502, code: 'GENERATE_REJECTED', error: 'timeout', ambiguous: true }
      },
      tidur: tanpaTidur,
    }),
    /submit tidak jelas/,
  )
  assert.equal(percobaan, 1)
})

test('konversi audio mp3 upstream menjadi WAV mono 24kHz', async () => {
  const mp3 = execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-f', 'mp3', 'pipe:1',
  ])
  const wav = await konversiAudioKeWav(mp3)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(24), 24000)
  assert.equal(wav.readUInt16LE(22), 1)
})

test('worker + route + UI Animasi tidak lagi memakai Gemini untuk voice-over', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  assert.ok(worker.includes('buatVoiceoverNexabot'), 'worker harus memakai Natural TTS NexaBot')
  assert.ok(!worker.includes('geminiTts'), 'worker tidak boleh mengimpor Gemini TTS')
  assert.ok(!worker.includes('reserveStudioUsage'), 'kuota Gemini harian tidak lagi gerbang VO Animasi')
  assert.ok(!worker.includes('mintaGeminiTts'), 'tidak ada panggilan Gemini TTS di worker')
  const route = baca('server/routes/animasi.ts')
  assert.ok(route.includes('NEXABOT_TTS_VOICE_SET'), 'validasi voice route ke daftar NexaBot')
  assert.ok(route.includes("router.post('/voice-preview'"), 'preview suara lewat endpoint Animasi NexaBot')
  assert.ok(!route.includes('geminiTts'), 'route Animasi tidak boleh mengimpor Gemini TTS')
  const page = baca('src/pages/HealthAnimPage.tsx')
  assert.ok(page.includes("fetch('/api/animasi/voice-preview'"), 'preview UI ke endpoint NexaBot')
  assert.ok(!page.includes("fetch('/api/tts'"), 'UI Animasi tidak boleh memanggil /api/tts Gemini')
  assert.ok(page.includes('Natural TTS NexaBot'), 'label UI menyebut voice-over NexaBot')
  assert.ok(page.includes('Script:</strong> API Gemini'), 'label UI menyebut script Gemini')
  assert.ok(!page.includes('omni-narasi-delivery'), 'pemilih delivery Gemini dihapus')
  assert.ok(!page.includes('kuota AI harian'), 'janji kuota Gemini untuk suara dihapus')
})

test('respons TTS sinkron tanpa job_id tetapi ber-URL hasil = completed, bukan ambigu', () => {
  const kandidat: any = { laneKey: 'lane-uji', account: { id: 'akun-uji' } }
  // Bentuk produksi nyata jalur browser VoiceOver: downloadUrl tanpa jobId.
  for (const bentuk of [
    { ok: true, downloadUrl: 'https://upstream.example/vo.mp3' },
    { ok: true, download_url: 'https://upstream.example/vo.mp3' },
    { ok: true, resultUrl: 'https://upstream.example/vo.mp3' },
    { ok: true, result_url: 'https://upstream.example/vo.mp3' },
  ]) {
    const hasil = parseSubmitSuccess('job', bentuk, kandidat)
    assert.equal(hasil?.ok, true, JSON.stringify(bentuk))
    if (hasil?.ok) {
      assert.equal(hasil.completed, true)
      assert.equal(hasil.resultUrl, 'https://upstream.example/vo.mp3')
      assert.equal(hasil.upstreamTaskId, '')
    }
  }
  // 2xx tanpa job_id DAN tanpa URL hasil tetap ambigu (null -> SUBMIT_AMBIGUOUS).
  assert.equal(parseSubmitSuccess('job', { ok: true }, kandidat), null)
  assert.equal(parseSubmitSuccess('job', { ok: true, downloadUrl: 'bukan-url' }, kandidat), null)
  assert.equal(parseSubmitSuccess('job', null, kandidat), null)
  // Job async normal tidak berubah.
  const job = parseSubmitSuccess('job', { ok: true, job_id: 'job-9' }, kandidat)
  assert.equal(job?.ok, true)
  if (job?.ok) {
    assert.equal(job.upstreamTaskId, 'job-9')
    assert.equal(job.completed, undefined)
  }
})
