import test from 'node:test'
import assert from 'node:assert/strict'
import { EMIX_KIE_MODELS, emixKieRequiredCredits, pollEmixKieTask, uploadFileToKie } from '../src/lib/emixKie.js'

test('hanya model motion control yang terverifikasi yang tersedia', () => {
  assert.deepEqual(
    EMIX_KIE_MODELS.map((m) => m.key).sort(),
    [
      'kie:kling-2.6-motion',
      'kie:kling-3.0-motion',
    ],
  )
})

test('setiap model memiliki endpoint provider dan biaya yang jelas', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.equal(m.provider, 'kie')
    assert.match(m.model, /motion-control$/)
    assert.ok(m.cr > 0)
    assert.ok(m.label.length > 0)
  }
})

test('biaya label dropdown sama dengan preflight dan rotasi (satu sumber kebenaran)', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.equal(m.cr, emixKieRequiredCredits(m.model, '720p'))
    assert.equal(emixKieRequiredCredits(m.model, '1080p') > m.cr, true)
  }
  const kie3 = EMIX_KIE_MODELS.find((m) => m.key === 'kie:kling-3.0-motion')
  assert.equal(kie3?.cr, 69)
})

test('pollEmixKieTask: 502 sesaat saat polling tidak menggagalkan job yang masih waiting', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    // Dua respons pertama = edge/proxy 502 saat server sedang restart (3 Des 2026).
    if (calls <= 2) return new Response('', { status: 502 })
    return new Response(JSON.stringify({
      ok: true,
      data: { state: 'success', resultUrls: ['https://cdn.example/hasil.mp4'] },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const result = await pollEmixKieTask('kie', 'key-test', 'task-123')
    assert.equal(result.state, 'success')
    assert.equal(result.videoUrl, 'https://cdn.example/hasil.mp4')
    assert.equal(calls, 3, '502 sesaat harus diulang, bukan langsung menggagalkan job')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pollEmixKieTask: error auth/validasi langsung dilempar tanpa retry', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(JSON.stringify({ ok: false, error: 'API key tidak valid' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  try {
    await assert.rejects(
      pollEmixKieTask('kie', 'key-buruk', 'task-123'),
      /API key tidak valid/,
    )
    assert.equal(calls, 1, 'error auth harus segera memicu rotasi key, tidak dibungkus retry')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pollEmixKieTask: "internal error, please try again later." tidak menggagalkan job (kembali waiting)', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    // Relay meneruskan error body-level Kie sebagai { ok:false, error } HTTP 200
    // (audit 10 Des 2026: "internal error, please try again later.").
    return new Response(JSON.stringify({ ok: false, error: 'internal error, please try again later.' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  try {
    const result = await pollEmixKieTask('kie', 'key-test', 'task-abc')
    assert.equal(result.state, 'waiting', 'gangguan sesaat harus waiting, bukan melempar ke rotasi token')
    assert.match(String(result.error), /internal error/i)
    assert.ok(calls >= 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ─── Retry upload proxy (insiden 30 Des 2026: upload video Motion Control
// kena 408 client_body_timeout nginx, tampil 520 via Cloudflare) ───
// Upload idempoten (kunci storage baru tiap percobaan) jadi aman diulang;
// submit generate TIDAK di-retry di modul ini.

const SERVER_KEY = '__arkxmotion_server_key__'

function pasangFileReaderMock() {
  const asli = (globalThis as any).FileReader
  ;(globalThis as any).FileReader = class {
    result: string | null = null
    error: unknown = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(file: File) {
      file.arrayBuffer().then((buf) => {
        this.result = `data:${file.type};base64,${Buffer.from(buf).toString('base64')}`
        this.onload?.()
      }, (err) => { this.error = err; this.onerror?.() })
    }
  }
  return () => { (globalThis as any).FileReader = asli }
}

const berkasVideo = () => new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], 'ref.mp4', { type: 'video/mp4' })
const responsUploadOk = () => new Response(JSON.stringify({
  ok: true, data: { downloadUrl: 'https://arkxmotion-studio.win/api/public/r2-object/kie-uploads/x.mp4' },
}), { status: 200, headers: { 'Content-Type': 'application/json' } })

test('uploadFileToKie: 520 lalu 408 diulang, percobaan ketiga sukses (kunci server)', async () => {
  const pulih = pasangFileReaderMock()
  const originalFetch = globalThis.fetch
  const statusPerPercobaan = [520, 408, 200]
  let calls = 0
  globalThis.fetch = (async () => {
    const status = statusPerPercobaan[calls]
    calls += 1
    return status === 200 ? responsUploadOk() : new Response('', { status })
  }) as typeof fetch
  try {
    const url = await uploadFileToKie(berkasVideo(), SERVER_KEY, 'motion/videos', null, 1)
    assert.match(url, /kie-uploads\/x\.mp4$/)
    assert.equal(calls, 3, 'status transien harus diulang sampai sukses')
  } finally {
    globalThis.fetch = originalFetch
    pulih()
  }
})

test('uploadFileToKie: kegagalan jaringan diulang lalu sukses', async () => {
  const pulih = pasangFileReaderMock()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    if (calls === 1) throw new TypeError('Failed to fetch')
    return responsUploadOk()
  }) as typeof fetch
  try {
    const url = await uploadFileToKie(berkasVideo(), 'key-member', 'motion/videos', null, 1)
    assert.match(url, /kie-uploads\/x\.mp4$/)
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
    pulih()
  }
})

test('uploadFileToKie: transien habis + kunci member → fallback direct redpanda', async () => {
  const pulih = pasangFileReaderMock()
  const originalFetch = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = (async (input: any) => {
    urls.push(String(input))
    if (String(input).includes('redpandaai')) {
      return new Response(JSON.stringify({ code: 200, data: { downloadUrl: 'https://cdn.example/ref.mp4' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('', { status: 520 })
  }) as typeof fetch
  try {
    const url = await uploadFileToKie(berkasVideo(), 'key-member', 'motion/videos', null, 1)
    assert.equal(url, 'https://cdn.example/ref.mp4')
    assert.equal(urls.filter((u) => u === '/api/public/emixkie').length, 3, 'proxy dicoba 3x dulu')
    assert.equal(urls.filter((u) => u.includes('redpandaai')).length, 1, 'direct hanya sesudah retry habis')
  } finally {
    globalThis.fetch = originalFetch
    pulih()
  }
})

test('uploadFileToKie: transien habis + kunci server → error, tanpa direct', async () => {
  const pulih = pasangFileReaderMock()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('', { status: 524 })
  }) as typeof fetch
  try {
    await assert.rejects(
      uploadFileToKie(berkasVideo(), SERVER_KEY, 'motion/videos', null, 1),
      /HTTP 524/,
    )
    assert.equal(calls, 3, 'sentinel kunci server tidak boleh dicoba ke redpanda')
  } finally {
    globalThis.fetch = originalFetch
    pulih()
  }
})

test('uploadFileToKie: error validasi 400 tidak di-retry (rotasi key yang menangani)', async () => {
  const pulih = pasangFileReaderMock()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(JSON.stringify({ ok: false, error: 'API key tidak valid' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    await assert.rejects(
      uploadFileToKie(berkasVideo(), 'key-buruk', 'motion/videos', null, 1),
      /API key tidak valid/,
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = originalFetch
    pulih()
  }
})
