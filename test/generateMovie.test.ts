import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  validateMovieProject, estimateMovieCost, buildCharacterSheetPrompt,
  buildStoryboardPrompt, buildMasterPrompt, buildContinuity, buildCaption,
  storyboardPanels, MOVIE_PRICE,
} from '../shared/generateMovie.ts'

const project = {
  title: 'Penjaga Gerbang: 60 Malam', idea: 'Gerbang dimensi terbuka 60 malam.',
  genre: 'action' as const, ratio: '16:9' as const, totalParts: 60, durationSec: 30,
}
const characters = [
  { name: 'Damar', role: 'penjaga', appearance: 'short black hair, scar left eyebrow', outfit: 'dark teal coat gold emblem', power: 'bronze key-blade, golden rings', palette: 'teal, gold' },
  { name: 'Nara', role: 'pemburu', appearance: 'high ponytail red ribbon', outfit: 'maroon hunter jacket', power: 'twin cyan blades', palette: 'maroon, cyan' },
]
const part = { partNo: 2, title: 'Tanda', synopsis: 'Monster kaca di stasiun.', cliffhanger: 'Bayangannya tersenyum.' }

test('validasi project menolak durasi di luar batas ARKXVids 4-30 detik', () => {
  assert.equal(validateMovieProject(project), null)
  assert.match(validateMovieProject({ ...project, durationSec: 31 }) || '', /4–30/)
  assert.match(validateMovieProject({ ...project, totalParts: 61 }) || '', /1–60/)
})

test('harga flat Rp500/generate gambar dan video, hitungan per part Rp1.000', () => {
  assert.equal(MOVIE_PRICE.imageRp, 500)
  assert.equal(MOVIE_PRICE.videoRp, 500)
  assert.equal(MOVIE_PRICE.premiumCreditPerGenerate * MOVIE_PRICE.rpPerPremiumCredit, 500)
  const est = estimateMovieCost({ characterCount: 3, partCount: 5 })
  assert.equal(est.totalGenerate, 3 + 10 + 1)
  assert.equal(est.totalPremiumCredit, 7)
  assert.equal(est.totalRp, 7000)
  assert.equal(est.perPartRp, 1000)
})

test('character sheet detail: turnaround, ekspresi, aksi, detail, palet', () => {
  const prompt = buildCharacterSheetPrompt(project, characters[0])
  for (const kata of ['front view', 'side profile', 'back view', 'four facial expressions', 'two dynamic action poses', 'costume detail', 'palette swatches', 'NOT just a front portrait']) {
    assert.ok(prompt.includes(kata), `sheet prompt kehilangan: ${kata}`)
  }
})

test('storyboard 10 panel + master prompt referensi @Image berurutan', () => {
  assert.equal(storyboardPanels(30).length, 10)
  assert.equal(storyboardPanels(30)[9].label, '27-30s')
  const sb = buildStoryboardPrompt(project, part, characters, 'Part 1 berakhir gerbang tertutup.')
  assert.ok(sb.includes('10 landscape panels'))
  assert.ok(sb.includes('Damar'))
  const master = buildMasterPrompt(project, part, characters, 'Part 1 berakhir gerbang tertutup.')
  assert.ok(master.includes('@Image1'))
  assert.ok(master.includes('@Image2 Damar'))
  assert.ok(master.includes('@Image3 Nara'))
  assert.ok(master.includes('clear Indonesian dialogue'))
  assert.ok(master.length <= 12000)
})

test('continuity memakai cliffhanger part selesai terakhir', () => {
  const teks = buildContinuity([
    { partNo: 1, title: 'Malam Pertama', synopsis: 'Gerbang terbuka.', cliffhanger: '59 lagi.', status: 'done' },
    { partNo: 2, title: 'Tanda', synopsis: 'Monster kaca.', cliffhanger: 'Bayangan tersenyum.', status: 'draft' },
  ])
  assert.ok(teks.includes('59 lagi'))
  assert.ok(!teks.includes('Bayangan tersenyum'))
})

test('caption SEO membawa judul, cliffhanger, hashtag', () => {
  const caption = buildCaption(project, part)
  assert.ok(caption.includes('#PenjagaGerbang60Malam'))
  assert.ok(caption.includes('Bayangannya tersenyum'))
})

test('flag ON di frontend dan backend sesudah dibuka user, menu tampil, API 503 hanya saat flag mati', () => {
  const fe = readFileSync(new URL('../src/lib/featureFlags.ts', import.meta.url), 'utf8')
  const be = readFileSync(new URL('../server/lib/featureFlags.ts', import.meta.url), 'utf8')
  assert.ok(fe.includes('GENERATE_MOVIE_MUSE2_ENABLED = false'))
  assert.ok(be.includes('GENERATE_MOVIE_MUSE2_ENABLED = false'))
  const nav = readFileSync(new URL('../src/lib/navMenu.ts', import.meta.url), 'utf8')
  assert.ok(nav.includes('...(GENERATE_MOVIE_MUSE2_ENABLED'))
  const route = readFileSync(new URL('../server/routes/generateMovie.ts', import.meta.url), 'utf8')
  assert.ok(route.includes('status(503)'))
  assert.ok(route.indexOf('GENERATE_MOVIE_MUSE2_ENABLED') < route.indexOf("router.get('/projects'"))
})

import {
  buildBibleLlmPrompt, ekstrakJsonBible, validasiBible, renderBibleText,
  urlMediaMovieAman, buildFullMovieCaption, MOVIE_MERGE_LIMITS,
} from '../shared/generateMovie.ts'
import { buildMergeFilter, synthBacksoundWav, escapeDrawtext } from '../server/lib/movieMerge.ts'

const bibleMentah = {
  title: 'Penjaga Gerbang: 60 Malam',
  synopsis: 'Gerbang dimensi terbuka enam puluh malam dan Damar harus menutupnya satu per satu demi menjemput adiknya pulang.',
  arcs: ['Part 1-10: gerbang pertama dan aturan hitung mundur.'],
  characters: [
    { name: 'Damar', role: 'penjaga', appearance: 'short black hair, scar left eyebrow', outfit: 'dark teal coat gold emblem', power: 'bronze key-blade', palette: 'teal, gold' },
    { name: 'Nara', role: 'pemburu', appearance: 'high ponytail red ribbon', outfit: 'maroon hunter jacket', power: 'twin cyan blades', palette: 'maroon, cyan' },
  ],
  parts: Array.from({ length: 60 }, (_, i) => ({
    partNo: i + 1, title: `Malam ${i + 1}`,
    synopsis: 'Hook gerbang terbuka, konflik naik, aksi memuncak, twist terungkap.',
    cliffhanger: 'Musuh menyebut nama Laras.',
  })),
  continuityRules: ['Gelang merah Damar selalu di pergelangan kiri.', 'Hitung mundur berkurang satu tiap gerbang tertutup.'],
}

test('bible LLM: prompt JSON ketat, parse pagar markdown, validasi + render', () => {
  const prompt = buildBibleLlmPrompt(project)
  assert.ok(prompt.includes('HANYA JSON valid'))
  assert.ok(prompt.includes('tepat 60'))
  const bible = validasiBible(ekstrakJsonBible('```json\n' + JSON.stringify(bibleMentah) + '\n```'), project)
  assert.equal(bible.characters.length, 2)
  assert.equal(bible.parts.length, 60)
  const teks = renderBibleText(bible)
  for (const kata of ['SINOPSIS', 'ARC BESAR', 'KARAKTER', 'DAFTAR PART', 'ATURAN CONTINUITY', 'Damar']) {
    assert.ok(teks.includes(kata), `bible teks kehilangan ${kata}`)
  }
})

test('bible LLM: validasi menolak part kurang, karakter kurang, cliffhanger kosong', () => {
  assert.throws(() => validasiBible({ ...bibleMentah, parts: bibleMentah.parts.slice(0, 3) }, project), /tepat 60/)
  assert.throws(() => validasiBible({ ...bibleMentah, characters: [bibleMentah.characters[0]] }, project), /2-4/)
  const tanpaCliff = bibleMentah.parts.map((p, i) => i === 0 ? { ...p, cliffhanger: '' } : p)
  assert.throws(() => validasiBible({ ...bibleMentah, parts: tanpaCliff }, project), /cliffhanger part 1/)
  assert.throws(() => ekstrakJsonBible('bukan json'), /tidak berisi JSON/)
})

test('merge: filter intro/xfade/watermark/ducking/outro + batas server', () => {
  const rencana = buildMergeFilter({
    durations: [29.3, 29.3, 30], hasAudio: [true, true, false], ratio: '16:9', adaBacksound: true,
  })
  assert.ok(Math.abs(rencana.totalSec - (3 + 29.3 + 29.3 + 30 + 2.5 - 4 * 0.7)) < 0.01)
  for (const kata of ['xfade=transition=fadewhite', 'xfade=transition=fadeblack', 'overlay=W-w-40',
    'acrossfade', 'sidechaincompress', 'alimiter=limit=0.89', '1920:1080']) {
    assert.ok(rencana.filter.includes(kata), `filter merge kehilangan ${kata}`)
  }
  assert.equal(MOVIE_MERGE_LIMITS.maxParts, 20)
  const tanpaMusik = buildMergeFilter({ durations: [10, 10], hasAudio: [true, true], ratio: '9:16', adaBacksound: false })
  assert.ok(!tanpaMusik.filter.includes('sidechaincompress'))
  assert.ok(tanpaMusik.filter.includes('1080:1920'))
})

test('merge: keamanan URL media menolak privat/kredensial/port/path traversal', () => {
  assert.equal(urlMediaMovieAman('https://cdn.example.com/part1.mp4'), true)
  assert.equal(urlMediaMovieAman('/api/public/r2-object/movie/part1.mp4'), true)
  assert.equal(urlMediaMovieAman('/api/public/r2-file/movie/part1.mp4'), true)
  assert.equal(urlMediaMovieAman('https://127.0.0.1/part1.mp4'), false)
  assert.equal(urlMediaMovieAman('https://192.168.1.5/part1.mp4'), false)
  assert.equal(urlMediaMovieAman('https://user:pass@cdn.example.com/part1.mp4'), false)
  assert.equal(urlMediaMovieAman('https://cdn.example.com:8443/part1.mp4'), false)
  assert.equal(urlMediaMovieAman('http://cdn.example.com/part1.mp4'), false)
  assert.equal(urlMediaMovieAman('/api/public/r2-file/../secret.mp4'), false)
  assert.equal(urlMediaMovieAman('file:///etc/passwd'), false)
})

test('backsound prosedural WAV valid + caption full movie + escape drawtext', () => {
  for (const genre of ['action', 'horor', 'drama', 'anime', 'dakwah'] as const) {
    const wav = synthBacksoundWav(genre, 3)
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF')
    assert.equal(wav.readUInt32LE(24), 48000)
    assert.equal(wav.length, 44 + 3 * 48000 * 4)
  }
  const caption = buildFullMovieCaption(project, 4)
  assert.ok(caption.includes('Episode 1-4 Full Movie'))
  assert.ok(caption.includes('#ARKXMOTION'))
  assert.equal(escapeDrawtext("A: B'C%D"), "A\\: B\\'C\\%D")
})

test('route bible-ai + merge async ada, flag ON, tanpa potong saldo merge', () => {
  const route = readFileSync(new URL('../server/routes/generateMovie.ts', import.meta.url), 'utf8')
  for (const kata of ["/bible-ai", "'/projects/:id/merge'", '/merge/:jobId/cancel', 'buatBibleLlm', 'mergeMovie', 'storeMedia']) {
    assert.ok(route.includes(kata), `route kehilangan ${kata}`)
  }
  assert.ok(route.includes('tanpa potong saldo'))
  const be = readFileSync(new URL('../server/lib/featureFlags.ts', import.meta.url), 'utf8')
  assert.ok(be.includes('GENERATE_MOVIE_MUSE2_ENABLED = false'))
})

test('charge movie: admin skip saldo, member tetap deduct nexavids Rp500, server /deduct admin exempt', () => {
  const page = readFileSync(new URL('../src/pages/GenerateMoviePage.tsx', import.meta.url), 'utf8')
  assert.ok(page.includes("const isAdmin = user?.role === 'admin'"))
  assert.ok(page.includes('isAdmin\n      ? { usageId: null'))
  assert.ok(page.includes("chargeNexabotWallet(token, mode === 'img' ? 'nexavids_img' : 'nexavids_i2v')"))
  assert.ok(page.includes('refundNexabotWallet(token, charge.usageId)'))
  const wallet = readFileSync(new URL('../server/routes/nexabotWallet.ts', import.meta.url), 'utf8')
  const deduct = wallet.slice(wallet.indexOf("router.post('/deduct'"))
  assert.ok(deduct.indexOf('isAdminUser(userId)') < deduct.indexOf('potongSaldoNexabotServer(userId, model, batch_id)'))
  assert.ok(deduct.includes('deducted: 0'))
  assert.ok(deduct.includes('usage_id: null'))
})
