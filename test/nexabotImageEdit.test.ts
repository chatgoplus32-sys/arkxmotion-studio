// ─── Edit gambar ARKX Nxbot ber-referensi ───────────────────────────────────────
// Bug: edit dengan foto referensi lewat jalur job /generate mode=img
// menghasilkan karakter BERBEDA — `media` di sana tidak terbukti dipakai
// upstream sebagai referensi, dan prompt mentah ("pakai kacamata") tidak
// memerintahkan model mempertahankan wajah di foto referensi.
//
// Yang dijaga:
//  - edit ber-referensi memakai jalur yang membawa referensi di field yang
//    benar: /image sinkron (`reference_images`) atau endpoint web
//    /generators-image (`references`) — bukan `media` milik /generate;
//    jalur job /api/v1/gpt-image sudah mati upstream (404 HTML, Des 2026);
//  - prompt edit ber-referensi mengandung instruksi jaga identitas, dalam
//    bahasa prompt pengguna, tanpa mengubah perintah aslinya;
//  - text-to-image tanpa referensi tidak berubah (jalur job lama, prompt
//    mentah, tanpa `media`);
//  - fallback mesin sinkron mati tetap membawa referensi yang sama.
//  - EKSPERIMEN Des 2026: /image timeout (524) → jalur job async mode=img
//    dengan referensi sebagai `images` (+ `media`); dokumen mode img tidak
//    mencantumkan parameter ini, jadi hasil HARUS diperiksa manusia.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  augmentNexabotImageEditPrompt,
  generateNexabotGeneratorsImage,
  generateNexabotImage,
  generateNexabotImageResilient,
  generateNexabotReferenceImage,
  isNexabotCredentialRejection,
  isNexabotUpstreamTimeout,
  nexabotImageEditEffectiveModel,
  nexabotImageEditRoute,
  NexabotAppSessionError,
  NexabotThrottleError,
  sniffImageContainer,
  sniffWebImageMime,
  submitNexabot,
} from '../src/lib/nexabot.js'

test('sniffWebImageMime: PNG/JPEG/WebP terdeteksi dari magic bytes, HEIC tidak', () => {
  assert.equal(sniffWebImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'image/png')
  assert.equal(sniffWebImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(sniffWebImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp')
  // HEIC (ftypheic) bukan format web yang bisa dilewatkan apa adanya.
  assert.equal(sniffWebImageMime(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), null)
})

test('sniffImageContainer: JXL/JP2/QOI/PDF/SVG/HEIC terdeteksi dari magic bytes (bukan tebakan ekstensi)', () => {
  const u = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)))
  // JPEG XL codestream (FF0A FF0A) — kasus file unduhan bernama .jpg yang ditolak browser.
  assert.equal(sniffImageContainer(new Uint8Array([0xff, 0x0a, 0xff, 0x0a, 0xba, 0x12])), 'JPEG XL')
  assert.equal(sniffImageContainer(new Uint8Array([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])), 'JPEG XL')
  // JPEG 2000 codestream & signature JP2.
  assert.equal(sniffImageContainer(new Uint8Array([0xff, 0x4f, 0xff, 0x51, 0x00, 0x01])), 'JPEG 2000')
  assert.equal(sniffImageContainer(new Uint8Array([0, 0, 0, 0x0c, 0x6a, 0x50, 0x20, 0x20])), 'JPEG 2000')
  assert.equal(sniffImageContainer(u('qoif')), 'QOI')
  assert.equal(sniffImageContainer(u('%PDF-1.7')), 'PDF (bukan gambar)')
  assert.equal(sniffImageContainer(u('<svg width="10">')), 'SVG')
  assert.equal(sniffImageContainer(u('<?xml version="1.0"')), 'SVG')
  // HEIC tetap terdeteksi lewat brand ftyp.
  assert.equal(sniffImageContainer(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), 'HEIC')
  // Sampah acak dan JPEG asli sama-sama null (bukan kontainer eksotik).
  assert.equal(sniffImageContainer(new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06])), null)
  assert.equal(sniffImageContainer(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), null)
})

const originalFetch = globalThis.fetch
const originalObjectURL = (URL as any).createObjectURL

let langkah: Array<{ status?: number; body?: unknown; contentType?: string }> = []
let calls: { url: string; body: any; headers: any }[] = []

const REF_1 = 'data:image/jpeg;base64,/9j/AAAA'
const REF_2 = 'data:image/png;base64,iVBORw=='

beforeEach(() => {
  langkah = []
  calls = []
  ;(URL as any).createObjectURL = (blob: Blob) => `blob:uji-${(blob as any).size}`
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), body: init?.body ? JSON.parse(init.body) : undefined, headers: init?.headers || {} })
    const next = langkah.shift()
    if (!next) throw new Error(`fetch dipanggil ke-${calls.length} tanpa langkah berikutnya`)
    const payload = next.body == null ? undefined : (typeof next.body === 'string' ? next.body : JSON.stringify(next.body))
    const headers: Record<string, string> = {}
    if (next.contentType) headers['Content-Type'] = next.contentType
    return new Response(payload, { status: next.status ?? 200, headers })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  ;(URL as any).createObjectURL = originalObjectURL
})

const pollCepat = { baseMs: 1, maxMs: 2, random: () => 0.5, maxTotalMs: 5_000 }

test('augmentasi prompt: Indonesia → instruksi jaga identitas Bahasa Indonesia', () => {
  const hasil = augmentNexabotImageEditPrompt('pakai kacamata', 1)
  assert.match(hasil, /EDIT gambar referensi terlampir, jangan membuat gambar baru dari teks saja/)
  assert.match(hasil, /Pertahankan subjek utama, wajah, identitas, penampilan, dan komposisi foto referensi persis seperti aslinya/)
  assert.match(hasil, /jangan mengubah orangnya menjadi orang lain/)
  assert.ok(hasil.endsWith('pakai kacamata'), 'perintah asli dipertahankan utuh di akhir')
})

test('augmentasi prompt: Inggris → instruksi jaga identitas Bahasa Inggris; >1 ref jamak', () => {
  const hasil = augmentNexabotImageEditPrompt('make him wear glasses', 2)
  assert.match(hasil, /EDIT the attached reference image; do not create a new image from text alone/)
  assert.match(hasil, /Keep the main subject, face, identity, appearance, and composition of the reference photos exactly as they are/)
  assert.match(hasil, /do not turn them into a different person/)
  assert.ok(hasil.endsWith('make him wear glasses'))

  const satu = augmentNexabotImageEditPrompt('make him wear glasses', 1)
  assert.match(satu, /composition of the reference photo exactly/)
})

test('augmentasi prompt: tanpa referensi prompt tidak diubah', () => {
  assert.equal(augmentNexabotImageEditPrompt('pakai kacamata', 0), 'pakai kacamata')
  assert.equal(augmentNexabotImageEditPrompt('  pakai kacamata  ', 0), '  pakai kacamata  ')
})

test('routing edit: cookie → generator web, API key/master → /image sinkron, tanpa ref → job lama', () => {
  assert.equal(nexabotImageEditRoute({ cookies: 'session=abc' }, 2), 'generators-image')
  assert.equal(nexabotImageEditRoute({ apiKey: 'nxb_kunci', cookies: 'session=abc' }, 1), 'generators-image', 'cookie menang atas API key (authHeaders juga begitu)')
  assert.equal(nexabotImageEditRoute({ apiKey: 'nxb_kunci' }, 1), 'image-sync')
  assert.equal(nexabotImageEditRoute({ master: true, ticket: 42 }, 3), 'image-sync')
  assert.equal(nexabotImageEditRoute({ apiKey: 'nxb_kunci' }, 0), 'legacy-job')
  assert.equal(nexabotImageEditRoute({ cookies: 'session=abc' }, 0), 'legacy-job')
  assert.equal(nexabotImageEditRoute({ master: true, ticket: 42 }, 0), 'legacy-job')
  assert.equal(nexabotImageEditRoute({ cookies: 'session=abc' }, 1, 'gpt_image_2_5_flare'), 'image-sync', 'GPT Image 2.5 cookie dipaksa /image sinkron, bukan job/Nano')
  assert.equal(nexabotImageEditRoute({ cookies: 'session=abc' }, 1, 'nano_banana_2'), 'generators-image')
  assert.equal(nexabotImageEditEffectiveModel('gpt_image_2_5_sunburst'), 'gpt_image_2_5_sunburst')
  assert.equal(nexabotImageEditEffectiveModel('nano_banana_2'), 'nano_banana_pro_2_1')
})

test('edit ber-referensi via /image sinkron dipetakan ke nano_banana_pro_2_1', async () => {
  langkah = [
    { status: 200, body: { ok: true, url: 'https://cdn.nexabot.id/x.png', model: 'nano_banana_pro_2_1', credit_cost: 0.5, credit_balance: 9.9 } },
  ]
  const promptEdit = augmentNexabotImageEditPrompt('pakai kacamata', 2)
  const hasil = await generateNexabotImageResilient({
    prompt: promptEdit,
    model: 'nano_banana_2',
    aspect: '9:16',
    resolution: '1K',
    references: [REF_1, REF_2],
  }, 'nxb_kunci')

  assert.equal(hasil.ok, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/x.png')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/image$/)
  assert.deepEqual(calls[0].body.reference_images, [REF_1, REF_2])
  assert.equal(calls[0].body.media, undefined)
  assert.equal(calls[0].body.prompt, promptEdit, 'prompt teraugmentasi dikirim apa adanya')
  assert.equal(calls[0].body.model, 'nano_banana_pro_2_1', 'model yang dipilih dipetakan ke Pro 2.1 (dokumen resmi)')
  assert.equal(calls[0].body.aspect, '9:16', '9:16 ada di enum dokumen Pro 2.1')
  assert.equal(calls[0].body.resolution, undefined, 'Pro 2.1 tidak memakai resolution')
})

test('edit ber-referensi GPT Image 2.5: model dipertahankan, gambar ikut sebagai reference_images', async () => {
  langkah = [
    { status: 200, body: { ok: true, url: 'https://cdn.nexabot.id/x.png', model: 'gpt_image_2_5_sunburst', credit_cost: 0.1, credit_balance: 9.9 } },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('pakai kacamata', 1),
    model: 'gpt_image_2_5_sunburst',
    aspect: '21:9',
    imageSize: 'square',
    references: [REF_1],
  }, 'nxb_kunci')

  assert.equal(hasil.ok, true)
  assert.equal(hasil.model, 'gpt_image_2_5_sunburst')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/image$/)
  assert.equal(calls[0].body.model, 'gpt_image_2_5_sunburst', 'GPT Image 2.5 tidak diganti Nano Banana')
  assert.deepEqual(calls[0].body.reference_images, [REF_1], 'gambar upload adalah input edit, bukan text-to-image')
  assert.deepEqual(calls[0].body.images, [REF_1])
  assert.deepEqual(calls[0].body.refs, [REF_1])
  assert.deepEqual(calls[0].body.references, [REF_1])
  assert.equal(calls[0].body.aspect, undefined, 'GPT Image memakai image_size, bukan aspect Nano')
  assert.equal(calls[0].body.image_size, 'square')
})

test('edit GPT Image 2.5 sesi cookie: dipaksa /image sinkron kunci server + tiket', async () => {
  langkah = [
    { status: 200, body: { ok: true, url: 'https://cdn.nexabot.id/gpt25.png', model: 'gpt_image_2_5_flare', credit_cost: 0.1 } },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('ganti latar jadi pantai', 1),
    model: 'gpt_image_2_5_flare',
    imageSize: 'portrait_16_9',
    references: ['https://cdn.example/ref.jpg'],
  }, { cookies: 'session=abc', ticket: 42 }, { poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.model, 'gpt_image_2_5_flare')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/image$/)
  assert.equal(calls[0].headers['X-Nexabot-Cookie'], undefined, 'cookie tidak dikirim ke /image')
  assert.equal(calls[0].headers['X-Nexabot-Charge'], '42')
  assert.deepEqual(calls[0].body.images, ['https://cdn.example/ref.jpg'])
  assert.deepEqual(calls[0].body.reference_images, ['https://cdn.example/ref.jpg'])
})

test('GPT Image 2.5 /image mati: gagal jelas, tidak fallback job text-to-image', async () => {
  langkah = [
    { status: 502, body: { ok: false, error: 'image engine initialization failed (401).', refunded: true } },
  ]
  await assert.rejects(() => generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('pakai kacamata', 1),
    model: 'gpt_image_2_5_flare',
    imageSize: 'square',
    references: [REF_1],
  }, 'nxb_kunci', { poll: pollCepat }), /image engine/)
  assert.equal(calls.length, 1, 'tidak ada submit job kedua yang mengabaikan referensi')
})

test('edit ber-referensi sesi cookie via generator web membawa refs + aspect', async () => {
  langkah = [
    { status: 200, body: { ok: true, image: { id: 'img-1', url: 'https://cdn.nexabot.id/y.png' }, free: false, credit_cost: 0.5 } },
  ]
  const promptEdit = augmentNexabotImageEditPrompt('pakai kacamata', 1)
  const hasil = await generateNexabotGeneratorsImage({
    prompt: promptEdit,
    model: 'nano_banana_2',
    aspect: '9:16',
    references: [REF_1],
  }, { cookies: 'session=abc' })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/y.png')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/generators-image$/)
  assert.deepEqual(calls[0].body.references, [REF_1])
  assert.equal(calls[0].body.reference_images, undefined)
  assert.equal(calls[0].body.media, undefined)
  assert.equal(calls[0].body.aspect, '9:16')
  assert.equal(calls[0].body.prompt, promptEdit)
  assert.equal(calls[0].headers['X-Nexabot-Cookie'], 'session=abc', 'cookie sesi diteruskan ke relay')
})

test('text-to-image tanpa referensi tidak berubah: job lama, prompt mentah, tanpa media', async () => {
  langkah = [
    { status: 200, body: { ok: true, job_id: 'job-1', status: 'queued', credit_cost: 0.1 } },
  ]
  const hasil = await submitNexabot({ mode: 'img', prompt: 'kucing oren petugas pajak' }, 'nxb_kunci')

  assert.equal(hasil.ok, true)
  assert.equal(hasil.jobId, 'job-1')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/submit$/)
  assert.equal(calls[0].body.mode, 'img')
  assert.equal(calls[0].body.prompt, 'kucing oren petugas pajak')
  assert.equal(calls[0].body.media, undefined)
  assert.equal(calls[0].body.reference_images, undefined)
  assert.equal(calls[0].body.references, undefined)
})

test('fallback mesin sinkron mati tetap membawa referensi + model yang sama', async () => {
  langkah = [
    { status: 502, body: { ok: false, error: 'image engine initialization failed (401).', refunded: true } },
    { status: 200, body: { ok: true, image: { id: 'img-2', url: 'https://cdn.nexabot.id/z.png' }, free: false, credit_cost: 0.5 } },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('pakai kacamata', 2),
    model: 'nano_banana_2',
    aspect: '9:16',
    references: [REF_1, REF_2],
  }, 'nxb_kunci', { poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaJobFallback, true)
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/z.png')
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /\/generators-image$/)
  assert.deepEqual(calls[1].body.references, [REF_1, REF_2], 'referensi ikut ke jalur fallback')
})

test('/image 401 kunci server → fallback generator web berhasil, tiket sama dipakai ulang', async () => {
  langkah = [
    { status: 401, body: { ok: false, error: 'Akses ARKX Nxbot milik server ditolak penyedia (bukan kredensial Anda). Saldo yang terpotong dikembalikan otomatis — hubungi admin.' } },
    { status: 200, body: { ok: true, image: { id: 'img-3', url: 'https://cdn.nexabot.id/w.png' }, free: false, credit_cost: 0.5 } },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
    model: 'nano_banana_2',
    aspect: 'auto',
    resolution: '1K',
    references: [REF_1],
  }, { master: true, ticket: 42 }, { poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaJobFallback, true)
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/w.png')
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /\/image$/)
  assert.equal(calls[0].headers['X-Nexabot-Charge'], '42')
  assert.match(calls[1].url, /\/generators-image$/)
  assert.deepEqual(calls[1].body.references, [REF_1])
  assert.equal(calls[1].body.aspect, 'auto')
  assert.equal(calls[1].headers['X-Nexabot-Charge'], '42', 'tiket sama dipakai ulang di fallback')
})

test('/image 400 tidak punya API key → fallback generator web (sesi cookie) berhasil', async () => {
  // Kejadian nyata 8 Des 2026: pool server tidak punya API key, relay menjawab
  // 400 jelas — edit harus beralih ke generator web yang memakai sesi cookie,
  // bukan gagal langsung.
  langkah = [
    { status: 400, body: { ok: false, error: 'Akun server ARKX Nxbot tidak punya API key (endpoint ini menolak sesi cookie)' } },
    { status: 200, body: { ok: true, image: { id: 'img-4', url: 'https://cdn.nexabot.id/v.png' }, free: false, credit_cost: 0.5 } },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
    model: 'nano_banana_2',
    aspect: 'auto',
    references: [REF_1],
  }, { master: true, ticket: 42 }, { poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaJobFallback, true)
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/v.png')
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /\/image$/)
  assert.match(calls[1].url, /\/generators-image$/)
  assert.deepEqual(calls[1].body.references, [REF_1])
  assert.equal(calls[1].headers['X-Nexabot-Charge'], '42', 'tiket sama dipakai ulang di fallback')
})

test('/image 401 kunci server + generator web juga 401 → error dilempar, tanpa panggilan ketiga', async () => {
  const body401 = { ok: false, error: 'Akses ARKX Nxbot milik server ditolak penyedia (bukan kredensial Anda). Saldo yang terpotong dikembalikan otomatis — hubungi admin.' }
  langkah = [
    { status: 401, body: body401 },
    { status: 401, body: body401 },
  ]
  await assert.rejects(
    generateNexabotImageResilient({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      aspect: 'auto',
      resolution: '1K',
      references: [REF_1],
    }, { master: true, ticket: 42 }, { poll: pollCepat }),
    /ditolak penyedia/,
  )
  assert.equal(calls.length, 2)
})

test('generator web menjawab halaman HTML (404) → pesan bersih, tanpa HTML mentah', async () => {
  langkah = [
    { status: 404, body: '<!DOCTYPE html><html lang="en"><head><title>404</title></head><body>Not found</body></html>', contentType: 'text/html; charset=utf-8' },
  ]
  await assert.rejects(
    generateNexabotGeneratorsImage({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      aspect: 'auto',
      references: [REF_1],
    }, { master: true, ticket: 42 }),
    (err: any) => {
      assert.match(err.message, /halaman error \(HTTP 404\)/)
      assert.doesNotMatch(err.message, /<!DOCTYPE|<html/)
      return true
    },
  )
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/generators-image$/)
})

test('generator web timeout 524 (body kosong) → pesan jelas, bukan "ARKX Nxbot HTTP 524: "', async () => {
  langkah = [
    { status: 524, body: '' },
  ]
  await assert.rejects(
    generateNexabotGeneratorsImage({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      aspect: 'auto',
      references: [REF_1],
    }, { master: true, ticket: 42 }),
    (err: any) => {
      assert.match(err.message, /server ARKX Nxbot timeout \(HTTP 524\)/)
      assert.match(err.message, /coba lagi/)
      assert.doesNotMatch(err.message, /ARKX Nxbot HTTP 524: $/)
      return true
    },
  )
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/generators-image$/)
})

test('sesi app mati → AppSessionError, tanpa fallback', async () => {
  langkah = [
    { status: 401, body: { ok: false, error: 'Login dulu untuk memakai ARKX Nxbot' } },
  ]
  await assert.rejects(
    generateNexabotImageResilient({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      references: [REF_1],
    }, { master: true, ticket: 42 }, { poll: pollCepat }),
    NexabotAppSessionError,
  )
  assert.equal(calls.length, 1)
})

test('throttle 429 → ThrottleError, tanpa fallback', async () => {
  langkah = [
    { status: 429, body: { ok: false, queued: true, retry_after_seconds: 30 } },
  ]
  await assert.rejects(
    generateNexabotImageResilient({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      references: [REF_1],
    }, { master: true, ticket: 42 }, { poll: pollCepat }),
    NexabotThrottleError,
  )
  assert.equal(calls.length, 1)
})

test('isNexabotCredentialRejection: cocok untuk kelima pola, bukan untuk 402/503/mesin', () => {
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot: kunci server ditolak (HTTP 401)'), true)
  assert.equal(isNexabotCredentialRejection('Akses ARKX Nxbot milik server ditolak penyedia (bukan kredensial Anda).'), true)
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot: API key tidak valid'), true)
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id'), true)
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot HTTP 400: {"ok":false,"error":"Akun server ARKX Nxbot tidak punya API key (endpoint ini menolak sesi cookie)"}'), true)
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)'), false)
  assert.equal(isNexabotCredentialRejection('ARKX Nxbot: mesin gambar sedang penuh'), false)
  assert.equal(isNexabotCredentialRejection('image engine initialization failed (401).'), false)
  assert.equal(isNexabotCredentialRejection(null), false)
  assert.equal(isNexabotCredentialRejection(undefined), false)
})

test('isNexabotUpstreamTimeout: cocok untuk 524/TimeoutError, bukan untuk 402/503/mesin', () => {
  assert.equal(isNexabotUpstreamTimeout('ARKX Nxbot: server ARKX Nxbot timeout (HTTP 524) — generate terlalu lama, coba lagi sebentar lagi'), true)
  assert.equal(isNexabotUpstreamTimeout('ARKX Nxbot HTTP 524: <!DOCTYPE html>'), true)
  assert.equal(isNexabotUpstreamTimeout('The signal timed out.'), true)
  assert.equal(isNexabotUpstreamTimeout('TimeoutError'), true)
  assert.equal(isNexabotUpstreamTimeout('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)'), false)
  assert.equal(isNexabotUpstreamTimeout('ARKX Nxbot: mesin gambar sedang penuh'), false)
  assert.equal(isNexabotUpstreamTimeout('image engine initialization failed (401).'), false)
  assert.equal(isNexabotUpstreamTimeout('ARKX Nxbot HTTP 500: internal error lain'), false)
  assert.equal(isNexabotUpstreamTimeout(null), false)
  assert.equal(isNexabotUpstreamTimeout(undefined), false)
})

test('/image 524 HTML Cloudflare → pesan bersih tanpa HTML mentah', async () => {
  langkah = [
    { status: 524, body: '<!DOCTYPE html><html lang="en"><head><title>524</title></head><body>timeout</body></html>', contentType: 'text/html; charset=utf-8' },
  ]
  await assert.rejects(
    generateNexabotImage({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_pro_2_1',
      aspect: 'auto',
      references: [REF_1],
    }, 'nxb_kunci'),
    (err: any) => {
      assert.match(err.message, /server ARKX Nxbot timeout \(HTTP 524\)/)
      assert.doesNotMatch(err.message, /<!DOCTYPE|<html/)
      return true
    },
  )
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/image$/)
})

test('submitNexabot: images diteruskan bersama media (mode img)', async () => {
  langkah = [
    { status: 200, body: { ok: true, job_id: 'job-2', status: 'queued', credit_cost: 0.15 } },
  ]
  const hasil = await submitNexabot({ mode: 'img', prompt: 'x', aspect: 5, media: [REF_1], images: [REF_1] }, 'nxb_kunci')

  assert.equal(hasil.ok, true)
  assert.equal(hasil.jobId, 'job-2')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/submit$/)
  assert.deepEqual(calls[0].body.media, [REF_1])
  assert.deepEqual(calls[0].body.images, [REF_1])
})

test('/image 524 → fallback job async (eksperimen images) berhasil, tiket sama dipakai ulang', async () => {
  // Kejadian nyata 8 Des 2026: /image sinkron 524 setelah ~126 detik
  // (generasi Pro 2.1 lebih lama dari batas ~100 detik Cloudflare).
  // Generator web sama-sama sinkron dan sama-sama 524 — jadi fallback-nya
  // jalur job async yang punya polling, dengan referensi sebagai `images`.
  const log: string[] = []
  langkah = [
    { status: 524, body: '' },
    { status: 200, body: { ok: true, job_id: 'job-exp', status: 'queued', credit_cost: 0.3, model: 'omni_flash' } },
    { status: 200, body: { ok: true, job: { status: 'done' } }, contentType: 'application/json' },
    { status: 200, body: 'PNGDATA', contentType: 'image/png' },
  ]
  const hasil = await generateNexabotImageResilient({
    prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata dan tato di tangan', 1),
    model: 'nano_banana_2',
    aspect: '9:16',
    references: [REF_1],
  }, { master: true, ticket: 42 }, { onLog: (m) => log.push(m), poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaJobExperiment, true)
  assert.equal(hasil.viaJobFallback, true)
  assert.equal(hasil.viaGeneratorsImage, undefined, 'bukan lewat generator web')
  assert.equal(hasil.url, 'blob:uji-7')
  assert.equal(hasil.model, 'omni_flash', 'jalur job mode img default omni_flash (tanpa model dikirim)')
  assert.equal(hasil.creditCost, 0.3)
  assert.equal(calls.length, 4)
  assert.match(calls[0].url, /\/image$/)
  assert.match(calls[1].url, /\/submit$/)
  assert.equal(calls[1].body.mode, 'img')
  assert.deepEqual(calls[1].body.media, [REF_1], 'media tetap dikirim (jalur lama)')
  assert.deepEqual(calls[1].body.images, [REF_1], 'images dikirim sebagai eksperimen')
  assert.equal(calls[1].body.model, undefined, 'tanpa model — upstream default omni_flash')
  assert.equal(calls[1].body.aspect, 5, '9:16 dipetakan ke enum angka job (5)')
  assert.equal(calls[1].headers['X-Nexabot-Charge'], '42', 'tiket sama dipakai ulang di fallback job')
  assert.match(calls[2].url, /\/job\/job-exp$/)
  assert.match(calls[3].url, /\/download\/job-exp$/)
  assert.ok(log.some((m) => m.includes('jalur job async (eksperimen images)')), 'fallback diumumkan di log')
})

test('/image 524 → job async gagal → error diteruskan, tanpa lanjut ke generator web', async () => {
  langkah = [
    { status: 524, body: '' },
    { status: 200, body: { ok: true, job_id: 'job-exp2', status: 'queued', credit_cost: 0.3 } },
    { status: 200, body: { ok: true, job: { status: 'failed', error: 'engine sibuk' } }, contentType: 'application/json' },
  ]
  await assert.rejects(
    generateNexabotImageResilient({
      prompt: augmentNexabotImageEditPrompt('Buat pakai kacamata', 1),
      model: 'nano_banana_2',
      aspect: 'auto',
      references: [REF_1],
    }, { master: true, ticket: 42 }, { poll: pollCepat }),
    /job gagal: engine sibuk/,
  )
  assert.equal(calls.length, 3, 'tidak ada panggilan keempat ke generator web')
})

test('halaman fitur (tryon/travel/upscaler): referensi via /image sinkron, BUKAN job gpt-image mati', async () => {
  // Insiden 18 Des 2026: Virtual Try-On gagal "ARKX Nxbot HTTP 404:
  // <!DOCTYPE html>..." karena halaman menembak jalur job /api/v1/gpt-image
  // yang sudah dihapus upstream. Helper pengganti harus memakai jalur hidup.
  langkah = [
    { status: 200, body: { ok: true, url: 'https://cdn.nexabot.id/tryon.png', model: 'nano_banana_pro_2_1', credit_cost: 0.5 } },
  ]
  const hasil = await generateNexabotReferenceImage({
    prompt: 'person wearing garment from second image',
    aspect: 5,
    references: [REF_1, REF_2],
  }, { master: true, ticket: 7 })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/tryon.png')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/image$/)
  assert.doesNotMatch(calls[0].url, /gpt-image/)
  assert.equal(calls[0].body.model, 'nano_banana_pro_2_1')
  assert.equal(calls[0].body.aspect, '9:16', 'enum angka 5 dipetakan ke 9:16')
  assert.deepEqual(calls[0].body.reference_images, [REF_1, REF_2])
  assert.equal(calls[0].headers['X-Nexabot-Charge'], '7')
})

test('halaman fitur sesi cookie: referensi via generator web, aspect enum dipetakan', async () => {
  langkah = [
    { status: 200, body: { ok: true, image: { id: 'img-9', url: 'https://cdn.nexabot.id/travel.png' }, credit_cost: 0.5 } },
  ]
  const hasil = await generateNexabotReferenceImage({
    prompt: 'same person traveling',
    aspect: 1,
    references: [REF_1],
  }, { cookies: 'session=abc' })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/generators-image$/)
  assert.equal(calls[0].body.aspect, '1:1', 'enum angka 1 dipetakan ke 1:1')
  assert.deepEqual(calls[0].body.references, [REF_1])
})
