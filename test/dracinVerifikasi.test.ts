// Verifikasi dialog/narasi audio native scene Drama Cina: penilaian
// transkrip murni (cakupan, anomali ekor, kosong) + verifikasi scene
// yang tidak pernah melempar (gagal transkripsi = lolos tanpa bukti
// dengan alasan tercatat, bukan retry scene berbayar).
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

after(() => bersihkanTempDb())

const { nilaiTranskripDracin, verifikasiAudioSceneDracin, teksDiharapkanDariVoiceoverDracin } =
  await import('../server/lib/dracinVerifikasi.ts')

const DIALOG = 'Kamu pikir aku masih istri miskin yang bisa kamu hina? Lihat siapa pemilik perusahaan ini sebenarnya.'

test('nilai transkrip dracin: dialog cocok persis = ok, cakupan penuh', () => {
  const hasil = nilaiTranskripDracin(DIALOG, DIALOG)
  assert.equal(hasil.ok, true)
  assert.equal(hasil.cakupan, 1)
  assert.equal(hasil.alasan, null)
})

test('nilai transkrip dracin: salah dengar wajar masih lolos ambang cakupan', () => {
  // Kata penutup meleset dari 16 kata diharapkan -> cakupan >= 60%.
  const hasil = nilaiTranskripDracin(
    'Kamu pikir aku masih istri miskin yang bisa kamu hina lihat siapa pemilik perusahaan ini sesungguhnya',
    DIALOG,
  )
  assert.equal(hasil.ok, true)
  assert.ok(hasil.cakupan >= 0.6)
  assert.equal(hasil.alasan, null)
})

test('nilai transkrip dracin: transkrip kosong padahal ada dialog = gagal', () => {
  for (const transkrip of ['', '   ']) {
    const hasil = nilaiTranskripDracin(transkrip, DIALOG)
    assert.equal(hasil.ok, false)
    assert.equal(hasil.cakupan, 0)
    assert.match(hasil.alasan!, /kosong/)
  }
  // Satu kata tak berhubungan juga gagal (kosong/cakupan, bukan lolos).
  const satuKata = nilaiTranskripDracin('musik', DIALOG)
  assert.equal(satuKata.ok, false)
  assert.match(satuKata.alasan!, /kosong|tidak cocok/)
})

test('nilai transkrip dracin: cakupan rendah = dialog menyimpang', () => {
  const hasil = nilaiTranskripDracin('la la la musik latar saja tanpa dialog', DIALOG)
  assert.equal(hasil.ok, false)
  assert.ok(hasil.cakupan < 0.6)
  assert.match(hasil.alasan!, /tidak cocok dialog\/narasi \(cakupan \d+%\)/)
})

test('nilai transkrip dracin: kata anomali ekor sesudah dialog terakhir = gagal', () => {
  const hasil = nilaiTranskripDracin(`${DIALOG} bahasa planet aneh sekali muncul`, DIALOG)
  assert.equal(hasil.ok, false)
  assert.match(hasil.alasan!, /anomali ekor sesudah dialog terakhir/)
  // Ekor pendek (<=3 kata, mis. napas/sapaan) masih ditoleransi.
  assert.equal(nilaiTranskripDracin(`${DIALOG} ya ampun`, DIALOG).ok, true)
})

test('nilai transkrip dracin: teks diharapkan kosong = ok tanpa bukti yang dituntut', () => {
  assert.deepEqual(nilaiTranskripDracin('', ''), { ok: true, cakupan: 1, alasan: null })
  assert.equal(nilaiTranskripDracin('suara hujan saja', '  ').ok, true)
})

test('nilai transkrip dracin: dialog sangat pendek cukup terdengar persis', () => {
  assert.equal(nilaiTranskripDracin('Pergi!', 'Pergi!').ok, true)
  assert.equal(nilaiTranskripDracin('pergi sekarang', 'Pergi sekarang!').ok, true)
  const meleset = nilaiTranskripDracin('diam', 'Pergi!')
  assert.equal(meleset.ok, false)
  assert.match(meleset.alasan!, /tidak cocok/)
  const ekor = nilaiTranskripDracin('pergi bahasa planet aneh sekali', 'Pergi!')
  assert.equal(ekor.ok, false)
  assert.match(ekor.alasan!, /anomali ekor/)
})

test('verifikasi scene dracin: transkrip cocok = ok + transkrip dikembalikan', async () => {
  const hasil = await verifikasiAudioSceneDracin(Buffer.from([1, 2, 3]), 7, DIALOG, {
    transkripAudioAsli: async (video, userId) => {
      assert.equal(video.length, 3)
      assert.equal(userId, 7)
      return DIALOG
    },
  })
  assert.deepEqual(hasil, { ok: true, transkrip: DIALOG, alasan: null })
})

test('verifikasi scene dracin: dialog hilang = ok false + alasan, tidak melempar', async () => {
  const hasil = await verifikasiAudioSceneDracin(Buffer.from([1]), 7, DIALOG, {
    transkripAudioAsli: async () => '',
  })
  assert.equal(hasil.ok, false)
  assert.equal(hasil.transkrip, '')
  assert.match(hasil.alasan!, /kosong/)
})

test('verifikasi scene dracin: gagal transkripsi = lolos tanpa bukti + alasan tercatat', async () => {
  const hasil = await verifikasiAudioSceneDracin(Buffer.from([1]), 7, DIALOG, {
    transkripAudioAsli: async () => { throw new Error('transkripsi gagal (HTTP 503)') },
  })
  assert.equal(hasil.ok, true)
  assert.equal(hasil.transkrip, '')
  assert.match(hasil.alasan!, /verifikasi transkrip gagal \(transkripsi gagal \(HTTP 503\)\)/)
})

test('verifikasi scene dracin: teks kosong tidak memanggil transkripsi', async () => {
  let dipanggil = false
  const hasil = await verifikasiAudioSceneDracin(Buffer.from([1]), 7, '  ', {
    transkripAudioAsli: async () => { dipanggil = true; return 'apa pun' },
  })
  assert.deepEqual(hasil, { ok: true, transkrip: '', alasan: null })
  assert.equal(dipanggil, false)
})

test('verifikasi scene dracin: buffer video kosong = ok false, tidak melempar', async () => {
  const hasil = await verifikasiAudioSceneDracin(Buffer.alloc(0), 7, DIALOG, {
    transkripAudioAsli: async () => DIALOG,
  })
  assert.equal(hasil.ok, false)
  assert.match(hasil.alasan!, /video scene kosong/)
})

test('teks diharapkan dari voiceover: label pembicara dibuang, kutipan persis diambil', () => {
  assert.equal(
    teksDiharapkanDariVoiceoverDracin('Narator: "Tiga tahun ia dihina." Sari: "Kamu pikir aku masih miskin?"'),
    'Tiga tahun ia dihina. Kamu pikir aku masih miskin?',
  )
  assert.equal(teksDiharapkanDariVoiceoverDracin(''), '')
})

test('bersihkan ekor dracin: ekor sesudah dialog utuh dibisukan + verifikasi, tanpa generate ulang', async () => {
  const { bersihkanEkorSceneDracin } = await import('../server/lib/dracinVerifikasi.ts')
  const hasil = await bersihkanEkorSceneDracin(
    Buffer.from('video'), 1, DIALOG,
    `${DIALOG} Sini yang pertama gibberish ekor`,
    {
      durasiDetik: 15,
      bisukanEkor: async (v: Buffer) => Buffer.concat([v, Buffer.from('-mute')]),
      transkripAudioAsli: async () => DIALOG,
    },
  )
  assert.equal(hasil.ok, true)
  assert.match(hasil.catatan, /dibisukan di finishing/)
  assert.equal(hasil.buffer.toString(), 'video-mute')
})

test('bersihkan ekor dracin: improvisasi/loop tengah bukan kandidat, buffer asli utuh', async () => {
  const { bersihkanEkorSceneDracin } = await import('../server/lib/dracinVerifikasi.ts')
  for (const transkrip of [
    'Halo semuanya selamat datang di drama ini saksikan terus ya',
    'Kamu pikir aku masih istri miskin yang bisa kamu hina hina hina lihat siapa pemilik perusahaan ini sebenarnya',
  ]) {
    const hasil = await bersihkanEkorSceneDracin(Buffer.from('video'), 1, DIALOG, transkrip, {
      durasiDetik: 15,
      bisukanEkor: async () => { throw new Error('tidak boleh dipanggil') },
      transkripAudioAsli: async () => DIALOG,
    })
    assert.equal(hasil.ok, false)
    assert.equal(hasil.buffer.toString(), 'video')
  }
})

test('bersihkan ekor dracin: verifikasi ulang gagal = gagal aman buffer asli', async () => {
  const { bersihkanEkorSceneDracin } = await import('../server/lib/dracinVerifikasi.ts')
  const hasil = await bersihkanEkorSceneDracin(
    Buffer.from('video'), 1, DIALOG,
    `${DIALOG} ekor gibberish panjang sekali`,
    {
      durasiDetik: 15,
      bisukanEkor: async (v: Buffer) => v,
      transkripAudioAsli: async () => 'transkrip rusak total tidak cocok',
    },
  )
  assert.equal(hasil.ok, false)
  assert.equal(hasil.buffer.toString(), 'video')
})


test('audit dracin toleran: narator penutup + imbuhan + placeholder bukan anomali', async () => {
  const { nilaiTranskripDracin, teksDiharapkanDariVoiceoverDracin } = await import('../server/lib/dracinVerifikasi.ts')
  const diharapkan = teksDiharapkanDariVoiceoverDracin(
    'Su Qingyue: "Jangan asal tuduh, {c3}! Dia tidak bersalah." Narator: "Tekanan memuncak di sidang sekte ini."',
  )
  assert.ok(!diharapkan.includes('{c3}'), 'placeholder dibuang dari teks diharapkan')
  const hasil = nilaiTranskripDracin(
    'jangan asal tuduh dia tidak bersalah tekanan memuncak di sidang sektenya ini',
    diharapkan,
  )
  assert.equal(hasil.ok, true, hasil.alasan || '')
  const ekor = nilaiTranskripDracin(
    'jangan asal tuduh dia tidak bersalah tekanan memuncak di sidang sekte ini gibberish asing panjang sekali lagi',
    diharapkan,
  )
  assert.equal(ekor.ok, false, 'ekor asing panjang tetap anomali nyata')
})
