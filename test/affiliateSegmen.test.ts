import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import db from '../server/db.ts'
import {
  bagiDialogSegmenAffiliate,
  rencanaKlipSegmenAffiliate,
  promptKlipSegmenAffiliate,
  pakaiKlipSegmenAffiliate,
  biayaKlipSegmenAffiliate,
  PRESENTER_TETAP_SEGMEN_AFFILIATE,
} from '../shared/affiliatePov.ts'
import {
  jalankanKlipSegmenAffiliate,
  gabungKlipSegmenAffiliate,
  filterGabungSegmenAffiliate,
  SegmenTidakRetryError,
} from '../server/lib/affiliateSegmen.ts'
import {
  reserveChargeTicket,
  consumeChargeTicket,
  releaseChargeTicket,
  izinkanJobSegmen,
} from '../server/lib/nexabotChargeTicket.ts'

after(() => bersihkanTempDb())

const kata = (t: string) => t.trim().split(/\s+/).filter(Boolean).length

test('rencana segmen: 15 dtk 3 varian = 3 klip 5 dtk, dialog proporsional, CTA di klip terakhir', () => {
  const script = 'Cari kaos polos yang nyaman dipakai? Ada pilihan kaos hitam yang simpel, lanjut kaos putih untuk tampil bersih, dan kemeja biru buat acara semi formal.'
  const cta = 'Cek harga sembilan puluh sembilan ribu sekarang.'
  const rencana = rencanaKlipSegmenAffiliate({
    style: 'Pamer Varian Model Berjalan',
    varianProduk: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
    script, cta, durasiDetik: 15,
  })
  assert.equal(rencana.length, 3)
  assert.deepEqual(rencana.map((k) => [k.varian, k.mulai, k.selesai, k.durasiSegmen, k.durasiGenerate]), [
    ['Kaos Hitam', 0, 5, 5, 5],
    ['Kaos Putih', 5, 10, 5, 5],
    ['Kemeja Biru', 10, 15, 5, 5],
  ])
  // Dialog utuh tanpa kata hilang/bertambah; CTA hanya di segmen terakhir.
  const gabungan = rencana.map((k) => k.dialog).join(' ')
  assert.equal(kata(gabungan), kata(script) + kata(cta))
  assert.equal(rencana[0].ctaSegmen, '')
  assert.equal(rencana[1].ctaSegmen, '')
  assert.equal(rencana[2].ctaSegmen, cta)
  assert.ok(rencana[2].dialog.endsWith(cta))
  // Proporsional: tiap segmen dialognya seimbang (selisih maks 3 kata).
  const jumlah = rencana.map((k) => kata(k.dialog))
  assert.ok(Math.max(...jumlah) - Math.min(...jumlah) <= 3, `dialog per segmen ${jumlah}`)
  assert.ok(rencana.every((k) => k.dialog.length > 0))
  // Latar berbeda tiap segmen.
  assert.equal(new Set(rencana.map((k) => k.latar)).size, 3)
})

test('rencana segmen: durasi tak terbagi rata digenerate 5 dtk lalu dipotong; POV/tanpa varian tidak memakai segmen', () => {
  const dua = rencanaKlipSegmenAffiliate({
    style: 'Product Review', varianProduk: ['Kaos Hitam', 'Kemeja Biru'],
    script: 'Ada kaos hitam dan kemeja biru untukmu.', cta: 'Klik sekarang!', durasiDetik: 15,
  })
  assert.deepEqual(dua.map((k) => [k.durasiSegmen, k.durasiGenerate]), [[7.5, 10], [7.5, 10]])
  const empat = rencanaKlipSegmenAffiliate({
    style: 'Pamer Varian Model Berjalan', varianProduk: ['A Hitam', 'B Putih', 'C Biru', 'D Merah'],
    script: 'Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas.', cta: 'Klik!', durasiDetik: 15,
  })
  assert.deepEqual(empat.map((k) => [k.durasiSegmen, k.durasiGenerate]), [[3.75, 5], [3.75, 5], [3.75, 5], [3.75, 5]])
  assert.equal(pakaiKlipSegmenAffiliate('Review POV', ['Kaos Hitam', 'Kaos Putih']), false, 'POV tidak berubah')
  assert.equal(pakaiKlipSegmenAffiliate('Unboxing POV', ['Kaos Hitam', 'Kaos Putih']), false)
  assert.equal(pakaiKlipSegmenAffiliate('Product Review', ['Kaos Hitam']), false, 'satu varian bukan pamer')
  assert.equal(pakaiKlipSegmenAffiliate('Pamer Varian Model Berjalan', []), false)
  assert.deepEqual(rencanaKlipSegmenAffiliate({
    style: 'Review POV', varianProduk: ['Kaos Hitam', 'Kaos Putih'], script: 'Halo.', cta: 'Klik!', durasiDetik: 15,
  }), [])
})

test('bagi dialog: batas kalimat diutamakan, script satu kalimat panjang tetap terbagi', () => {
  const kalimat = bagiDialogSegmenAffiliate(
    'Cari outfit simpel? Ada kaos hitam. Ada kaos putih. Ada kemeja biru.',
    'Klik keranjang sekarang.', 3,
  )
  assert.equal(kalimat.length, 3)
  assert.equal(kalimat[2].ctaSegmen, 'Klik keranjang sekarang.')
  assert.equal(kata(kalimat.map((k) => [k.scriptSegmen, k.ctaSegmen].filter(Boolean).join(' ')).join(' ')), 15)
  const panjang = bagiDialogSegmenAffiliate(
    'kaos ini nyaman sekali dipakai untuk aktivitas harian di rumah maupun jalan santai bersama keluarga',
    'klik sekarang juga', 3,
  )
  assert.ok(panjang.every((k) => k.scriptSegmen.length > 0))
  assert.equal(kata(panjang.map((k) => [k.scriptSegmen, k.ctaSegmen].filter(Boolean).join(' ')).join(' ')), 18)
})

test('prompt klip segmen: satu outfit, satu latar, dialog potongan saja, presenter identik tanpa foto', () => {
  const rencana = rencanaKlipSegmenAffiliate({
    style: 'Pamer Varian Model Berjalan',
    varianProduk: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
    script: 'Cari kaos nyaman? Ada kaos hitam simpel, kaos putih bersih, dan kemeja biru elegan untukmu.',
    cta: 'Klik keranjang sekarang!', durasiDetik: 15,
  })
  const dasar = { berjalan: true, namaProduk: 'Kaos Polos Brand Contoh', adaKarakter: false, adaProduk: true }
  const p1 = promptKlipSegmenAffiliate(rencana[0], dasar)
  assert.match(p1, /ONLY a BLACK plain t-shirt/)
  assert.match(p1, /her whole torso BLACK/)
  assert.doesNotMatch(p1, /Kaos Putih|Kemeja Biru|WHITE plain|BLUE collared/, 'varian lain tidak disebut')
  assert.doesNotMatch(p1, /hard-cut segments|SEGMENT 2|SEGMENT 3/)
  assert.match(p1, /walks SLOWLY toward the camera/)
  assert.match(p1, /SPOKEN LANGUAGE LOCK/)
  assert.ok(p1.includes(PRESENTER_TETAP_SEGMEN_AFFILIATE), 'deskripsi presenter identik tanpa foto')
  assert.ok(p1.includes(rencana[0].scriptSegmen.split(' ').slice(0, 3).join(' ')), 'dialog potongan segmen ini saja')
  assert.doesNotMatch(p1, /Klik keranjang sekarang/, 'CTA bukan di segmen pertama')
  const p3 = promptKlipSegmenAffiliate(rencana[2], dasar)
  assert.match(p3, /ONLY a BLUE collared button-up shirt/)
  assert.match(p3, /Klik keranjang sekarang!/)
  assert.doesNotMatch(p3, /Kaos Hitam|Kaos Putih/)
  // Dengan foto karakter: referensi wajah dipakai, deskripsi tetap tidak perlu.
  const pFoto = promptKlipSegmenAffiliate(rencana[1], { ...dasar, adaKarakter: true })
  assert.match(pFoto, /FIRST reference photo = the presenter/)
  assert.doesNotMatch(pFoto, /late 20s/)
  assert.match(pFoto, /ONLY a WHITE plain t-shirt/)
})

test('biaya segmen: generate per video final + batas retry, tarif member tidak diubah di sini', () => {
  assert.deepEqual(biayaKlipSegmenAffiliate(3), {
    jumlahGenerate: 3, kreditUpstream: 0.9, maksGenerateDenganRetry: 9, maksKreditDenganRetry: 2.7,
  })
  assert.equal(biayaKlipSegmenAffiliate(2).kreditUpstream, 0.6)
  assert.equal(biayaKlipSegmenAffiliate(8).jumlahGenerate, 8)
})

test('orchestrator: retry hanya segmen gagal, segmen berhasil tidak diulang, gagal final menyebut segmen', async () => {
  const rencana = rencanaKlipSegmenAffiliate({
    style: 'Pamer Varian Model Berjalan', varianProduk: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
    script: 'Satu dua tiga. Empat lima enam. Tujuh delapan sembilan.', cta: 'Klik!', durasiDetik: 15,
  })
  const panggilan: string[] = []
  let gagalSegmen2 = 0
  const hasil = await jalankanKlipSegmenAffiliate(rencana, async (klip) => {
    panggilan.push(klip.varian)
    if (klip.indeks === 1 && gagalSegmen2++ < 2) throw new Error('render gagal')
    return Buffer.from([klip.indeks + 1])
  }, { gabung: async (buffers) => Buffer.concat(buffers) })
  assert.deepEqual(panggilan, ['Kaos Hitam', 'Kaos Putih', 'Kaos Putih', 'Kaos Putih', 'Kemeja Biru'])
  assert.deepEqual(hasil.percobaan, [1, 3, 1])
  assert.equal(hasil.totalGenerate, 5)
  assert.deepEqual([...hasil.buffer], [1, 2, 3])

  await assert.rejects(
    jalankanKlipSegmenAffiliate(rencana, async (klip) => {
      if (klip.indeks === 0) throw new Error('upstream menolak')
      return Buffer.from([1])
    }, { gabung: async (b) => Buffer.concat(b) }),
    /Segmen 1\/3 \(Kaos Hitam\) gagal setelah 3 percobaan/,
  )
  let cobaAmbigu = 0
  await assert.rejects(
    jalankanKlipSegmenAffiliate(rencana, async () => {
      cobaAmbigu++
      throw new SegmenTidakRetryError('submit ambigu')
    }, { gabung: async (b) => Buffer.concat(b) }),
    /submit ambigu/,
  )
  assert.equal(cobaAmbigu, 1, 'error tidak-retry tidak diulang')
})

test('filter gabung: trim per segmen, concat hard cut, loudnorm, audio hilang diganti hening', () => {
  const rencana = rencanaKlipSegmenAffiliate({
    style: 'Product Review', varianProduk: ['Kaos Hitam', 'Kemeja Biru'],
    script: 'Ada hitam. Ada biru.', cta: 'Klik!', durasiDetik: 15,
  })
  const filter = filterGabungSegmenAffiliate(rencana, [true, false])
  assert.match(filter, /\[0:v\]trim=start=0:end=7\.500/)
  assert.match(filter, /\[1:v\]trim=start=0:end=7\.500/)
  assert.match(filter, /anullsrc=r=48000:cl=stereo,atrim=0:7\.500/)
  assert.match(filter, /concat=n=2:v=1:a=1/)
  assert.match(filter, /loudnorm=I=-16:TP=-1\.5:LRA=11/)
})

test('gabung ffmpeg nyata: 2 klip 5 dtk dipotong jadi final 4 dtk', async () => {
  const buatKlip = (warna: string, freq: number) => execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `color=c=${warna}:s=360x640:r=24:d=5`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=5`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ], { maxBuffer: 16 * 1024 * 1024 })
  const rencana = rencanaKlipSegmenAffiliate({
    style: 'Product Review', varianProduk: ['Kaos Hitam', 'Kemeja Biru'],
    script: 'Ada hitam. Ada biru.', cta: 'Klik!', durasiDetik: 4,
  })
  // durasiDetik 4 bukan durasi campaign sah, tapi rencana membagi rata
  // 2+2 — cukup untuk membuktikan trim+concat ffmpeg.
  assert.deepEqual(rencana.map((k) => k.durasiSegmen), [2, 2])
  const final = await gabungKlipSegmenAffiliate([buatKlip('black', 440), buatKlip('blue', 660)], rencana)
  assert.ok(final.length > 1000)
  const probe = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', 'pipe:0',
  ], { input: final }).toString()
  const durasi = Number(probe.trim())
  assert.ok(durasi > 3.8 && durasi < 4.3, `durasi final ${durasi} harus ~4 detik`)
})

test('tiket segmen: satu usage sah untuk N job terbatas, lalu hangus', () => {
  const userId = Number(db.prepare("INSERT INTO users (email, password, name) VALUES ('segmen-tiket@test.local', 'x', 'U')").run().lastInsertRowid)
  const usageId = Number(db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 'i2v', 150, 'used')",
  ).run(userId).lastInsertRowid)
  izinkanJobSegmen(usageId, 3)
  for (let i = 1; i <= 3; i++) {
    const cek = reserveChargeTicket(userId, usageId, 'submit')
    assert.equal(cek.ok, true, `job segmen ${i} boleh`)
    consumeChargeTicket(usageId, `job-segmen-${i}`)
  }
  const habis = reserveChargeTicket(userId, usageId, 'submit')
  assert.equal(habis.ok, false, 'job ke-4 ditolak')
  assert.match(habis.reason || '', /sudah dipakai/)
  // Tiket biasa (tanpa izin segmen) tetap satu job.
  const usage2 = Number(db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 'i2v', 150, 'used')",
  ).run(userId).lastInsertRowid)
  assert.equal(reserveChargeTicket(userId, usage2, 'submit').ok, true)
  consumeChargeTicket(usage2, 'job-biasa')
  assert.equal(reserveChargeTicket(userId, usage2, 'submit').ok, false)
  // Release sesudah job segmen pertama tidak menghapus hitungan jatah.
  const usage3 = Number(db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 'i2v', 150, 'used')",
  ).run(userId).lastInsertRowid)
  izinkanJobSegmen(usage3, 2)
  assert.equal(reserveChargeTicket(userId, usage3, 'submit').ok, true)
  consumeChargeTicket(usage3, 'job-a')
  assert.equal(reserveChargeTicket(userId, usage3, 'submit').ok, true)
  releaseChargeTicket(usage3)
  assert.equal(reserveChargeTicket(userId, usage3, 'submit').ok, true, 'jatah kedua masih ada sesudah release')
  consumeChargeTicket(usage3, 'job-b')
  assert.equal(reserveChargeTicket(userId, usage3, 'submit').ok, false)
})

test('seal satuan+bulk: loop segmen, merge endpoint, izin tiket, POV utuh', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /rencanaKlipSegmenAffiliate\(\{/)
  assert.match(halaman, /promptKlipSegmenAffiliate\(klip/)
  assert.match(halaman, /duration: klip\.durasiGenerate/)
  assert.match(halaman, /merge-segments/)
  assert.match(halaman, /biaya member tetap Rp 150\/video final/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /jalankanKlipSegmenAffiliate\(rencanaSegmen/)
  assert.match(worker, /promptKlipSegmenAffiliate\(klip/)
  assert.match(worker, /duration: klip\.durasiGenerate/)
  const rute = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(rute, /izinkanJobSegmen\(usageId, rencana\.length \* \(1 \+ MAKS_RETRY_SEGMEN_AFFILIATE\)\)/)
  assert.match(rute, /merge-segments/)
  assert.match(rute, /gabungKlipSegmenAffiliate\(buffers, rencana\)/)
})
