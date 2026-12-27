// LOCKED 2026-12-27 — perilaku Drama Cina terkunci (member + admin).
// Tiap test di sini adalah akar bug live; mengubah perilaku yang
// dikunci WAJIB membuat test ini gagal dan dibahas ulang, bukan
// dilonggarkan diam-diam. Aturan main final:
// 1. Placeholder {c1}/{c2}/{c3} tidak pernah terkirim/tampil mentah.
// 2. Prompt dialog-sentris: DIALOG LOCK pertama, dialog berjendela
//    waktu sebelum visual (cakupan transkrip word-for-word).
// 3. Audit transkrip toleran ASR; peringatan hanya anomali nyata.
// 4. Watermark: cleaning gagal/tidak terverifikasi = tanpa final_url.
// 5. Filter: pelembutan sejak prompt pertama + progresif, kosakata
//    cultivator/hukuman tercakup, boilerplate bebas kata pemicu.
// 6. Resume restart: state retry safety/dialog dipersist, scene di
//    tengah retry dilanjutkan, bukan divonis tidak bisa dilacak.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { susunPromptVideoDracinBaru, type DracinLokasi, type DracinScene, type DracinTokoh } from '../src/lib/dracinBaru.ts'
import { amankanPromptAwalDracin, lembutkanPromptSafetyDracin } from '../shared/dracinSafety.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

const TOKOH: DracinTokoh[] = [
  { id: 'c1', nama: 'Lin Feng', namaZh: '', umur: 24, penampilanEn: 'young man', outfitEn: 'white robe' } as DracinTokoh,
  { id: 'c2', nama: 'Su Qingyue', namaZh: '', umur: 22, penampilanEn: 'young woman', outfitEn: 'blue dress' } as DracinTokoh,
  { id: 'c3', nama: 'Zhao Tianba', namaZh: '', umur: 30, penampilanEn: 'stern man', outfitEn: 'dark robe' } as DracinTokoh,
]
const LOKASI: DracinLokasi = { id: 'L1', nama: 'Aula Sekte', descriptionEn: 'ancient sect hall' }
const SCENE: DracinScene = {
  no: 2, locationId: 'L1', cast: ['c1', 'c2', 'c3'], beat: 'sidang', purpose: 'tekanan naik',
  emosi: 'tegang', aksi: '{c3} menunjuk {c1} di aula', turn: 'bukti muncul',
  shotEn: 'wide shot {c1} center', blockingEn: '{c2} beside {c1}, {c3} opposite',
  beats: [{ start: 0, end: 15, en: '{c2} defends {c1} before {c3}.' }],
  lines: [
    { who: 'c2', start: 0, end: 4, text: 'Jangan asal tuduh, {c3}! Dia tidak bersalah.' },
    { who: 'c3', start: 4.5, end: 9, text: 'Mundur, atau kau akan ikut dihukum bersamanya.' },
  ],
  narasi: [{ start: 12.5, end: 14.5, text: 'Tekanan memuncak di sidang {c1}.' }],
  endStateEn: '{c1} stands firm',
} as DracinScene

test('LOCKED placeholder+dialog-sentris: prompt bersih, lock pertama', () => {
  const prompt = susunPromptVideoDracinBaru(SCENE, LOKASI, TOKOH, '9:16')
  assert.ok(!/\{c[123]\}/.test(prompt))
  assert.ok(prompt.startsWith('DIALOG LOCK'))
  assert.ok(prompt.indexOf('DIALOGUE') < prompt.indexOf('SCENE STAGE'))
  assert.ok(prompt.includes('Zhao Tianba! Dia tidak bersalah'))
  assert.ok(!/dihukum|confrontation|humiliation/i.test(prompt), 'boilerplate+dialog bebas pemicu semantik')
})

test('LOCKED filter: pelembutan cultivator/hukuman sejak awal + progresif', () => {
  const awal = amankanPromptAwalDracin('pedang duel racun, dia dihukum, ampun belas kasih, sampah sekte berlutut')
  assert.ok(!/pedang|duel|racun|dihukum|ampun|belas kasih|sampah sekte|berlutut/.test(awal))
  for (const level of [1, 2, 3, 4, 5] as const) {
    const lembut = lembutkanPromptSafetyDracin('scene confrontation humiliation dihukum', level)
    assert.ok(!/confrontation|humiliation|dihukum/.test(lembut), `level ${level}`)
  }
})

test('LOCKED audit transkrip: toleran ASR, anomali nyata tetap gagal', async () => {
  const { nilaiTranskripDracin } = await import('../server/lib/dracinVerifikasi.ts')
  const naskah = 'Jangan asal tuduh dia tidak bersalah tekanan memuncak di sidang sekte'
  assert.equal(nilaiTranskripDracin('jangan asal tuduh dia tidak bersalah tekanan memuncak di sidang sektenya', naskah).ok, true)
  assert.equal(nilaiTranskripDracin('suara lain sama sekali berbeda jauh dari naskah aslinya', naskah).ok, false)
  assert.equal(nilaiTranskripDracin(`${naskah} gibberish asing panjang sekali lagi terus`, naskah).ok, false)
})

test('LOCKED watermark: gerbang keras, tidak ada final_url berwatermark', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  assert.match(worker, /cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true \}\)/)
  assert.match(worker, /!bersihWatermark\.applied \|\| bersihWatermark\.terverifikasi === false/)
  assert.match(worker, /video berwatermark tidak disimpan untuk diunduh/)
  assert.doesNotMatch(worker, /Video tetap disimpan apa adanya/)
})

test('LOCKED resume restart: state retry dipersist + dilanjutkan', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  const db = baca('server/db.ts')
  assert.ok(db.includes('upaya_safety') && db.includes('upaya_dialog') && db.includes('prompt_override'))
  assert.match(worker, /upaya_safety: upayaSafety \+ 1, prompt_override: promptLembut/)
  assert.match(worker, /upaya_dialog: upayaDialog \+ 1, prompt_override: promptKunci/)
  assert.match(worker, /scene\.prompt_override \|\| \(scene\.upaya_safety/)
})
