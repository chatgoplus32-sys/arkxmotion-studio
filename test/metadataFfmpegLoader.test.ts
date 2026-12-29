// Perbaikan "Scan gagal: undefined" di Metadata Cleaner (member Android/4G,
// admin & member lain lancar). Akar masalah: core FFmpeg hanya dimuat dari
// unpkg tanpa retry/fallback/timeout, dan error worker ffmpeg.wasm bukan
// objek Error standar sehingga .message-nya undefined. Test ini menguji
// penormal error + logika fallback/retry/timeout/singleton dengan injeksi
// dependensi — tanpa jaringan dan tanpa wasm asli.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createFFmpegSingleton,
  FFMPEG_CORE_SOURCES,
  formatUnknownError,
  loadFFmpegWithFallback,
  type FFmpegLike,
  type FFmpegLoaderDeps,
} from '../src/lib/ffmpeg-compress.ts'

test('formatUnknownError: tidak pernah menghasilkan "undefined"/kosong', () => {
  for (const value of [undefined, null, '', '   ', 'undefined', 'null', {}, [], Symbol('x'), () => {}]) {
    const out = formatUnknownError(value)
    assert.ok(out.length > 0, `kosong untuk ${String(value)}`)
    assert.notEqual(out, 'undefined')
    assert.notEqual(out, 'null')
  }
  assert.match(formatUnknownError(undefined), /penyebab tidak diketahui/)
})

test('formatUnknownError: mempertahankan detail asli dari berbagai bentuk error', () => {
  assert.equal(formatUnknownError(new Error('Failed to fetch')), 'Failed to fetch')
  assert.equal(formatUnknownError('worker crashed'), 'worker crashed')
  // Bentuk penolakan worker ffmpeg.wasm: objek/string tanpa .message standar.
  assert.equal(formatUnknownError({ message: 'failed to import ffmpeg-core.js' }), 'failed to import ffmpeg-core.js')
  assert.equal(
    formatUnknownError({ name: 'AbortError', message: 'The operation was aborted' }),
    'AbortError: The operation was aborted'
  )
  assert.equal(formatUnknownError({ name: 'QuotaExceededError', code: 22 }), 'QuotaExceededError (kode 22)')
  assert.equal(formatUnknownError(404), '404')
  assert.equal(formatUnknownError({ status: 503 }), '{"status":503}')
})

test('formatUnknownError: objek sirkular dan pesan sangat panjang tetap aman', () => {
  const circular: Record<string, unknown> = {}
  circular.self = circular
  assert.match(formatUnknownError(circular), /penyebab tidak diketahui/)
  const long = formatUnknownError(new Error('x'.repeat(2000)))
  assert.ok(long.length <= 501)
  assert.ok(long.endsWith('…'))
})

test('urutan sumber: unpkg utama, fallback jsDelivr, lalu unpkg sekali lagi', () => {
  assert.deepEqual(
    FFMPEG_CORE_SOURCES.map((s) => s.baseURL),
    [
      'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm',
      'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm',
      'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm',
    ]
  )
})

interface FakeFFmpeg extends FFmpegLike {
  terminated: boolean
  loadedWith: { coreURL: string; wasmURL: string } | null
}

function fakeDeps(overrides: Partial<FFmpegLoaderDeps> = {}): {
  deps: FFmpegLoaderDeps
  created: FakeFFmpeg[]
  fetched: string[]
  revoked: string[]
} {
  const created: FakeFFmpeg[] = []
  const fetched: string[] = []
  const revoked: string[] = []
  const deps: FFmpegLoaderDeps = {
    createFFmpeg: () => {
      const ff: FakeFFmpeg = {
        terminated: false,
        loadedWith: null,
        load: async (config) => {
          ff.loadedWith = config
          return true
        },
        terminate: () => {
          ff.terminated = true
        },
      }
      created.push(ff)
      return ff
    },
    fetchBlobURL: async (url) => {
      fetched.push(url)
      return `blob:fake-${fetched.length}`
    },
    revokeBlobURL: (url) => revoked.push(url),
    retryDelayMs: 0,
    ...overrides,
  }
  return { deps, created, fetched, revoked }
}

test('loadFFmpegWithFallback: sumber utama sukses, tidak menyentuh fallback', async () => {
  const { deps, created, fetched, revoked } = fakeDeps()
  const ff = await loadFFmpegWithFallback(deps)
  assert.equal(ff, created[0])
  assert.equal(created.length, 1)
  assert.deepEqual(fetched, [
    'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.js',
    'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm',
  ])
  assert.deepEqual(revoked, [])
  assert.equal(created[0].terminated, false)
})

test('loadFFmpegWithFallback: unpkg gagal → jsDelivr dipakai, instance gagal di-terminate', async () => {
  const { deps, created, fetched, revoked } = fakeDeps({
    fetchBlobURL: async (url) => {
      fetched.push(url)
      if (url.includes('unpkg.com')) throw new TypeError('Failed to fetch')
      return `blob:fake-${fetched.length}`
    },
  })
  const ff = await loadFFmpegWithFallback(deps)
  assert.equal(ff, created[1])
  assert.equal(created[0].terminated, true)
  assert.equal(created[1].terminated, false)
  assert.ok(fetched.some((u) => u.startsWith('https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/')))
  // Blob URL yang sempat dibuat pada percobaan gagal dibuang; di sini
  // unduhan pertama langsung gagal jadi tidak ada yang perlu di-revoke.
  assert.deepEqual(revoked, [])
})

test('loadFFmpegWithFallback: load() gagal setelah unduh → blob URL di-revoke, lanjut fallback', async () => {
  let loadCalls = 0
  const { deps, created, revoked } = fakeDeps({
    createFFmpeg: () => {
      const ff: FakeFFmpeg = {
        terminated: false,
        loadedWith: null,
        load: async (config) => {
          ff.loadedWith = config
          loadCalls++
          // Penolakan khas worker: bukan Error, tidak punya .message.
          if (loadCalls === 1) throw { type: 'error' }
          return true
        },
        terminate: () => {
          ff.terminated = true
        },
      }
      created.push(ff)
      return ff
    },
  })
  const ff = await loadFFmpegWithFallback(deps)
  assert.equal(ff, created[1])
  assert.equal(created[0].terminated, true)
  assert.equal(revoked.length, 2)
})

test('loadFFmpegWithFallback: semua sumber gagal → error menggabungkan penyebab + saran', async () => {
  const { deps, created } = fakeDeps({
    fetchBlobURL: async () => {
      throw undefined // persis gejala "Scan gagal: undefined"
    },
  })
  await assert.rejects(loadFFmpegWithFallback(deps), (e: Error) => {
    assert.match(e.message, /FFmpeg gagal dimuat dari semua sumber/)
    assert.match(e.message, /unpkg: penyebab tidak diketahui/)
    assert.match(e.message, /jsDelivr: penyebab tidak diketahui/)
    assert.match(e.message, /WiFi/)
    assert.match(e.message, /Chrome versi terbaru/)
    assert.ok(!e.message.includes('undefined'))
    return true
  })
  assert.equal(created.length, 3)
  assert.ok(created.every((ff) => ff.terminated))
})

const hangUntilAbort = (_url: string, _mime: string, signal: AbortSignal) =>
  new Promise<string>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('The operation was aborted')))
  })

test('loadFFmpegWithFallback: batas total menghentikan percobaan yang menggantung', async () => {
  const { deps } = fakeDeps({
    sources: [{ name: 'sumber-uji', baseURL: 'https://example.invalid/core' }],
    fetchBlobURL: hangUntilAbort,
    timeoutMs: 30,
    stallTimeoutMs: 60_000,
  })
  await assert.rejects(loadFFmpegWithFallback(deps), /sumber-uji: melewati batas waktu/)
})

test('loadFFmpegWithFallback: unduhan berhenti (stall) terdeteksi sebelum batas total', async () => {
  const { deps } = fakeDeps({
    sources: [{ name: 'sumber-uji', baseURL: 'https://example.invalid/core' }],
    fetchBlobURL: (url, mime, signal, onActivity) => {
      onActivity() // header diterima, lalu tidak ada data lagi
      return hangUntilAbort(url, mime, signal)
    },
    timeoutMs: 60_000,
    stallTimeoutMs: 30,
  })
  await assert.rejects(loadFFmpegWithFallback(deps), /sumber-uji: unduhan berhenti/)
})

test('createFFmpegSingleton: panggilan paralel berbagi satu muat, hasil di-cache', async () => {
  let loads = 0
  const get = createFFmpegSingleton(async () => {
    loads++
    await new Promise((r) => setTimeout(r, 10))
    return { id: loads }
  })
  const [a, b] = await Promise.all([get(), get()])
  assert.equal(a, b)
  assert.equal(loads, 1)
  assert.equal(await get(), a)
  assert.equal(loads, 1)
})

test('createFFmpegSingleton: kegagalan mereset state, percobaan berikutnya retry', async () => {
  let loads = 0
  const get = createFFmpegSingleton(async () => {
    loads++
    if (loads === 1) throw new Error('gagal pertama')
    return { id: loads }
  })
  await assert.rejects(get(), /gagal pertama/)
  assert.deepEqual(await get(), { id: 2 })
  assert.equal(loads, 2)
})
