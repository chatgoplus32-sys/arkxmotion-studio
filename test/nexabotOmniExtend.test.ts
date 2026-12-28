// ─── Extend Video Omni Flash 1.2 prompt kosong ─────────────────────────────
// Insiden 29 Des 2026: member mengosongkan prompt Extend (memang boleh di
// UI), payload estafet meneruskan prompt kosong, antrean server menolak
// "prompt wajib diisi untuk omni_flash", halaman fallback ke relay lama dan
// menyubmit prompt kosong ke upstream sampai ditolak filter keamanan.
// Perbaikan yang dikunci di sini: prompt Extend kosong diganti prompt
// kelanjutan bawaan bersama di payload estafet, validator server, dan relay
// lama; mode lain prompt kosong tetap ditolak; prompt kepanjangan tetap
// ditolak eksplisit; error validasi enqueue (400/422) tidak fallback.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  OMNI_EXTEND_DEFAULT_PROMPT,
  omniExtendPromptOrDefault,
} from '../shared/nexabotOmniExtend.ts'
import { buildOmniFlashEstafetPayload } from '../src/lib/omniflashNxbot.ts'
import { validateOmniFlashPayload } from '../server/lib/arkxNexabot.ts'
import { submitNexabot } from '../src/lib/nexabot.js'

const VID = 'data:video/mp4;base64,AAAA'
const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

test('prompt bawaan Extend: kosong/whitespace/bukan string → bawaan, isi member utuh (trim saja)', () => {
  assert.ok(OMNI_EXTEND_DEFAULT_PROMPT.length > 0)
  assert.match(OMNI_EXTEND_DEFAULT_PROMPT, /Continue this video seamlessly/)
  assert.equal(omniExtendPromptOrDefault(''), OMNI_EXTEND_DEFAULT_PROMPT)
  assert.equal(omniExtendPromptOrDefault('   '), OMNI_EXTEND_DEFAULT_PROMPT)
  assert.equal(omniExtendPromptOrDefault(undefined), OMNI_EXTEND_DEFAULT_PROMPT)
  assert.equal(omniExtendPromptOrDefault('  dia berbalik lalu melambai  '), 'dia berbalik lalu melambai')
})

test('payload estafet: extend prompt kosong berisi prompt bawaan, mode lain tidak diganti', () => {
  const extend = buildOmniFlashEstafetPayload({
    mode: 'extend', prompt: '', media: [VID], aspectRatio: '9:16', duration: 15,
  })
  assert.equal(extend.prompt, OMNI_EXTEND_DEFAULT_PROMPT)
  const extendIsi = buildOmniFlashEstafetPayload({
    mode: 'extend', prompt: '  kamera menjauh pelan  ', media: [VID], duration: 15,
  })
  assert.equal(extendIsi.prompt, 'kamera menjauh pelan', 'prompt member tidak diubah selain trim')
  const t2v = buildOmniFlashEstafetPayload({ mode: 't2v', prompt: '', duration: 15 })
  assert.equal(t2v.prompt, '', 'mode selain extend tidak diisi bawaan diam-diam')
})

test('validator server: extend prompt kosong diterima dengan prompt bawaan', () => {
  for (const prompt of ['', '   ', undefined]) {
    const hasil = validateOmniFlashPayload({
      model: 'omni_flash', mode: 'extend', prompt, media: [VID],
      aspect_ratio: '9:16', duration: 15,
    })
    assert.equal(hasil.ok, true, JSON.stringify(hasil))
    if (hasil.ok) {
      assert.equal(hasil.payload.prompt, OMNI_EXTEND_DEFAULT_PROMPT)
      assert.equal(hasil.payload.mode, 'extend')
      assert.deepEqual(hasil.payload.media, [VID])
    }
  }
  const isi = validateOmniFlashPayload({
    mode: 'extend', prompt: '  dia tersenyum ke kamera  ', media: [VID], duration: 10,
  })
  assert.equal(isi.ok, true, JSON.stringify(isi))
  if (isi.ok) assert.equal(isi.payload.prompt, 'dia tersenyum ke kamera')
})

test('validator server: mode lain prompt kosong tetap ditolak, extend kepanjangan tetap ditolak', () => {
  for (const mode of ['t2v', 'sfv', 'i2v', 'r2v']) {
    const hasil = validateOmniFlashPayload({ mode, prompt: '', media: [VID], duration: 15 })
    assert.equal(hasil.ok, false, `${mode} prompt kosong harus ditolak`)
  }
  const lewat = validateOmniFlashPayload({
    mode: 'extend', prompt: 'x'.repeat(10_001), media: [VID], duration: 15,
  })
  assert.equal(lewat.ok, false, 'prompt extend >10000 ditolak eksplisit, bukan diganti bawaan')
  if (!lewat.ok) assert.match(lewat.error, /maks 10000/)
  const pas = validateOmniFlashPayload({
    mode: 'extend', prompt: 'x'.repeat(10_000), media: [VID], duration: 15,
  })
  assert.equal(pas.ok, true, 'prompt extend tepat 10000 tetap lolos apa adanya')
})

// Relay lama: submitNexabot dengan fetch mock (pola nexabotSubmitPatient).
const originalFetch = globalThis.fetch
let calls: { url: string; body: any }[] = []

beforeEach(() => {
  calls = []
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), body: init?.body ? JSON.parse(init.body) : undefined })
    return new Response(JSON.stringify({ ok: true, job_id: 'job-extend' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

const cepat = { baseMs: 1, maxMs: 2, random: () => 0.5 }

test('relay lama: submit extend prompt kosong mengirim prompt bawaan ke upstream', async () => {
  const hasil = await submitNexabot(
    { mode: 'extend', prompt: '', media: [VID], ratio: 2, duration: 15 },
    'nxb_kunci',
    cepat,
  )
  assert.equal(hasil.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.mode, 'extend')
  assert.equal(calls[0].body.prompt, OMNI_EXTEND_DEFAULT_PROMPT)
})

test('relay lama: prompt extend isi member dan mode lain dikirim apa adanya', async () => {
  await submitNexabot(
    { mode: 'extend', prompt: 'dia berbalik lalu melambai', media: [VID], duration: 15 },
    'nxb_kunci',
    cepat,
  )
  assert.equal(calls[0].body.prompt, 'dia berbalik lalu melambai')

  await submitNexabot({ mode: 't2v', prompt: 'ombak senja', duration: 15 }, 'nxb_kunci', cepat)
  assert.equal(calls[1].body.prompt, 'ombak senja')
})

test('segel sumber: ImageToVideo tidak fallback relay lama untuk error validasi enqueue', () => {
  assert.ok(PAGE.includes('isOrchestratorEnqueueValidationError'))
  assert.ok(
    PAGE.includes('if (isOrchestratorEnqueueValidationError(e)) throw e'),
    '400/422 harus dilempar ke catch luar (refund tiket), bukan fallback',
  )
  // Fallback transient tetap ada persis untuk error lain.
  assert.ok(PAGE.includes('Antrean server gagal (${e.message}) — kembali ke relay lama'))
})
