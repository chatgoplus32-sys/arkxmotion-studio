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

test('LOCKED watermark: gerbang keras, tidak ada final_url berwatermark tanpa label', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  assert.match(worker, /cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true, signal \}\)/)
  // Exact tak terverifikasi DITOLAK kecuali seam-blur berlabel peringatan
  // (kontrak menu Watermark Remover, disetujui eksplisit pemilik 27 Des):
  // seam disimpan dengan watermark_bersih=0 + awalan peringatan, tidak
  // pernah diklaim bersih.
  assert.match(worker, /terverifikasi !== true && !seamDiblur/)
  assert.match(worker, /watermark_bersih: seamDiblur \? 0 : 1/)
  assert.match(worker, /peringatanWatermarkBelumBersih/)
  assert.match(worker, /video berwatermark tidak disimpan untuk diunduh/)
  assert.doesNotMatch(worker, /Video tetap disimpan apa adanya/)
})

test('LOCKED resume restart: state retry dipersist + dilanjutkan', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  const db = baca('server/db.ts')
  assert.ok(db.includes('upaya_safety') && db.includes('upaya_dialog') && db.includes('prompt_override'))
  assert.match(worker, /upaya_safety: upayaSafety \+ 1, upaya_dialog: upayaDialog, prompt_override: promptLembut/)
  assert.match(worker, /upaya_dialog: upayaDialog \+ 1, prompt_override: promptKunci/)
  assert.match(worker, /ambilAlihSceneGenerating\(scene\)/, 'resume hanya sesudah lease basi, state retry dilanjutkan prosesScene')
})

// 7. Placeholder di shot list/aksi/beat/narasi panel (live 17:33 scene
//    1-4): substitusi menyeluruh di sumber scene + semua teks tampil.
test('LOCKED placeholder shot list/aksi dibersihkan menyeluruh, panel tidak render mentah', async () => {
  const { bangunSceneDracin, bersihkanPlaceholderDracin } = await import('../src/lib/dracinBaru.ts')
  const scene = bangunSceneDracin({
    no: 4, emosi: '{c1} menahan marah', aksi: '{c3} menunjuk {c1}', turn: '{c2} maju',
    shot_en: 'wide {c1} {c2} {c3}', blocking_en: '{c3} opposite {c1}',
    beats: [{ start: 0, end: 15, en: '{c2} shields {c1} from {c3}' }],
    lines: [{ who: 'c1', start: 0, end: 4, text: 'Cukup, {c3}.' }],
    narasi: [{ start: 12, end: 14, text: 'Aula menahan napas untuk {c1}.' }],
    end_state_en: '{c3} kneels before {c1}',
  }, { no: 4, locationId: 'L1', cast: ['c1'], beat: '{c1} di aula', purpose: 'power flip', emosi: '', aksi: '', turn: '', masuk: '', infoBaru: '', keluar: '' } as any, TOKOH)
  assert.ok(scene)
  assert.doesNotMatch(JSON.stringify(scene), /\{c[123]\}/, 'tidak ada placeholder mentah di scene terbangun')
  assert.deepEqual(scene!.cast, ['c1', 'c2', 'c3'], 'cast struktural tetap id')
  assert.doesNotMatch(JSON.stringify(bersihkanPlaceholderDracin({ scenes: [{ aksi: '{c2} berlari' }] }, TOKOH)), /\{c[123]\}/)
  const panel = baca('src/pages/DracinPage.tsx')
  for (const mentah of ['>{scene.beat}<', '{scene.emosi}', '{scene.aksi}', '{scene.turn}', '{b.en}', '>{n.text}<', '>{l.text}<', '{sc.emosi}', '{sc.aksi}', '{sc.turn}']) {
    assert.ok(!panel.includes(mentah), `panel tidak render mentah ${mentah}`)
  }
})

// 8. Lease scene: generating lease segar tidak divonis hilang; lease basi
//    diambil alih + resume otomatis (live 17:33 scene 1-4+6).
test('LOCKED lease scene segar tidak diambil alih, basi diambil alih', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  assert.match(worker, /ambilAlihSceneGenerating/)
  assert.match(worker, /detakLeaseScene/)
  assert.ok(!worker.includes("simpanScene(scene.id, { status: 'error', error: 'Job sebelumnya tidak bisa dilacak setelah restart. Silakan Retry scene ini.' })"),
    'vonis hilang tanpa cek lease/job/usage tidak boleh kembali')
})

// 9. Persistensi: snapshot episode di server + pemulihan daftar batch +
//    Hasil Saya memuat scene/gabungan dracin dari server.
test('LOCKED episode persist di server dan Hasil Saya memuat dracin server', () => {
  assert.match(baca('server/routes/dracin.ts'), /episode:/)
  assert.match(baca('src/pages/DracinPage.tsx'), /episode: \{/)
  assert.match(baca('src/pages/DracinPage.tsx'), /fetchBatchDracin\('\/api\/dracin\/batches'/)
  assert.match(baca('src/pages/Assets.tsx'), /dracin-server/)
  assert.match(baca('src/pages/Assets.tsx'), /\/api\/dracin\/batches/)
})


// 10. Watermark semua jalur hasil (pengguna masih melihat watermark):
//     merge hanya dari final_url terbukti bersih, final/gabungan lama
//     tanpa bukti bersih tidak diserahkan, gerbang sama member+admin.
test('LOCKED merge/download/Hasil Saya hanya dari bersih terverifikasi, paritas member-admin', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  const merges = worker.match(/sceneLayakGabung\(x\)/g) || []
  assert.ok(merges.length >= 2, 'kedua jalur merge terdaftar')
  // Layak gabung = bersih terverifikasi ATAU seam-blur berlabel peringatan
  // (watermark_bersih=0); void klaim bersih lama tanpa skor tetap ditolak.
  assert.match(worker, /watermark_bersih === 1 \|\| String\(x\.error \|\| ''\)\.startsWith\('Peringatan: watermark'\)/, 'merge hanya dari bersih/seam berlabel')
  assert.match(worker, /watermark_bersih: seamDiblur \? 0 : 1/, 'flag bersih hanya sesudah gerbang lolos; seam tetap 0')
  // Paritas: cleaning tidak digerbang admin/member.
  const blokBersih = worker.slice(worker.indexOf('cleanVideoWatermark(videoBuf'), worker.indexOf('videoBuf = bersihWatermark.buffer'))
  assert.doesNotMatch(blokBersih, /\badmin\b/, 'gerbang watermark tidak membedakan admin/member')
  for (const rute of ['server/routes/dracin.ts', 'server/routes/animasi.ts']) {
    const isi = baca(rute)
    assert.match(isi, /watermark_bersih === 1 \|\| seamDiblur \? \(x\.final_url/, `${rute}: hanya bersih/seam berlabel yang diserahkan`)
    assert.match(isi, /video_url: ''/, `${rute}: video mentah upstream tidak diserahkan`)
    assert.match(isi, /!adaBelumBersih/, `${rute}: gabungan lama berwatermark disembunyikan`)
  }
  assert.match(baca('src/pages/Assets.tsx'), /sc\.final_url/, 'Hasil Saya hanya final_url dari API bersih')
})

// 11. Hasil Saya kosong padahal episode 6/6 bersih (live sesudah
//     bfd0546): kolom watermark_bersih lahir default 0 tanpa backfill,
//     jadi scene yang selesai sesudah gerbang keras tetapi sebelum
//     kolom ada ikut disembunyikan. Backfill hanya scene pasca-gerbang
//     tanpa peringatan watermark; scene belum bersih tampil "perlu
//     finishing", bukan hilang; daftar batch menyaring mode di SQL
//     sebelum LIMIT; fetch Hasil Saya segarkan token + bertimeout.
test('LOCKED Hasil Saya: backfill bukti bersih, perlu finishing tampil, filter mode sebelum LIMIT', () => {
  const db = baca('server/db.ts')
  assert.match(db, /UPDATE animasi_batch_scene\s+SET watermark_bersih = 1/)
  assert.match(db, /updated_at >= '2026-12-27 09:59:00'/, 'backfill hanya scene pasca gerbang keras')
  assert.match(db, /error NOT LIKE '%Peringatan: watermark%'/, 'scene berperingatan watermark tidak dinaikkan')
  const assets = baca('src/pages/Assets.tsx')
  assert.match(assets, /perluFinishing/, 'scene belum bersih tampil perlu finishing')
  assert.match(assets, /belum terbukti bersih/)
  assert.match(assets, /refreshIfExpiring\(\)/, 'token disegarkan sebelum fetch dracin')
  assert.match(assets, /AbortSignal\.timeout\(15_000\)/, 'fetch dracin bertimeout')
  assert.match(baca('server/routes/dracin.ts'), /json_extract\(input_json, '\$\.mode'\) = 'dracin' ORDER BY id DESC LIMIT 20/,
    'filter mode dracin di SQL sebelum LIMIT')
  assert.match(baca('server/routes/animasi.ts'), /json_extract\(input_json, '\$\.mode'\)/,
    'sibling animasi menyaring mode di SQL sebelum LIMIT')
})

// 12. Finishing ulang scene done (klaim bersih lama false positive
//     pra-skor-template d62f0e1): tombol per scene + bulk, endpoint
//     bersama dracin/animasi, file lama hanya diganti bila pengganti
//     terverifikasi skor template, gagal = file lama tetap, gabungan
//     lama ditandai + merge ulang otomatis sesudah semua terverifikasi.
test('LOCKED finishing ulang scene done + penanda klaim bersih lama', () => {
  const worker = baca('server/lib/animasiWorker.ts')
  assert.match(worker, /antrekanFinishingUlangScene/)
  assert.match(worker, /pulihkanFinishingUlang/, 'gagal finishing = file lama dipertahankan')
  assert.match(worker, /watermark_skor_pada: seamDiblur \? '' : new Date\(\)\.toISOString\(\)/, 'bukti skor hanya sesudah gerbang lolos; seam kosong')
  assert.match(worker, /input\.mode === 'dracin' && !finishingUlang/, 'finishing ulang tidak mengenerate ulang dialog')
  for (const rute of ['server/routes/dracin.ts', 'server/routes/animasi.ts']) {
    const isi = baca(rute)
    assert.match(isi, /finishing-ulang/, `${rute}: endpoint finishing ulang`)
    assert.match(isi, /perlu_finishing_ulang/, `${rute}: klaim lama ditandai`)
    assert.match(isi, /merged_perlu_verifikasi/, `${rute}: gabungan lama ditandai`)
  }
  assert.match(baca('src/pages/DracinPage.tsx'), /Finishing ulang watermark/)
  assert.match(baca('src/pages/HealthAnimPage.tsx'), /Finishing ulang watermark/)
  assert.match(baca('server/db.ts'), /watermark_skor_pada/)
})
