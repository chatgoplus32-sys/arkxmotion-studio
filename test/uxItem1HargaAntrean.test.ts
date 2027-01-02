// ─── Item 1 Paket UX Member: harga/saldo/estimasi tampil sebelum bayar ─────
// Animasi berhenti hardcode harga per scene: total dari harga server
// (/api/nexabot/balance), saldo tampil, harga belum terbaca = jujur +
// tombol bayar dikunci. Antrean ImageToVideo/Motion/Animasi memakai data
// yang ada saja, estimasi berlabel perkiraan, tanpa ETA karangan.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { formatRupiahUx, hitungHargaSceneUx, labelAntreanUx } from '../src/lib/hargaAntreanUx.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const ANIMASI = baca('src/pages/HealthAnimPage.tsx')
const I2V = baca('src/pages/ImageToVideo.tsx')
const MOTION = baca('src/pages/Motion.tsx')
const WALLET_LIB = baca('src/lib/nexabotWallet.ts')
const ORCH_LIB = baca('src/lib/nexabotOrchestrator.ts')
const ANIMASI_ROUTE = baca('server/routes/animasi.ts')

test('total Animasi dihitung dari harga server, bukan angka tetap', () => {
  // Harga server berubah (mis. admin menaikkan tarif) → total ikut berubah.
  const r = hitungHargaSceneUx({ jumlahScene: 4, hargaSatuanServer: 200, saldo: 5000, gratis: false, memuat: false })
  assert.equal(r.hargaSatuan, 200)
  assert.equal(r.total, 800)
  assert.equal(r.saldo, 5000)
  assert.equal(r.kekurangan, 0)
  assert.equal(r.bisaBayar, true)
  assert.equal(r.alasanBlokir, null)
  assert.equal(formatRupiahUx(800), 'Rp800')
  assert.equal(formatRupiahUx(45000), 'Rp45.000')
})

test('saldo kurang: kekurangan tampil dan bayar dikunci', () => {
  const r = hitungHargaSceneUx({ jumlahScene: 6, hargaSatuanServer: 200, saldo: 1000, gratis: false, memuat: false })
  assert.equal(r.total, 1200)
  assert.equal(r.kekurangan, 200)
  assert.equal(r.bisaBayar, false)
  assert.match(r.alasanBlokir || '', /tidak cukup/)
  assert.match(r.alasanBlokir || '', /Rp1\.200/)
  assert.match(r.alasanBlokir || '', /saldo Anda Rp1\.000/)
  assert.match(r.alasanBlokir || '', /Belum ada potongan/)
})

test('harga server gagal dimuat: jujur, tanpa total karangan, bayar dikunci', () => {
  for (const harga of [null, undefined, 0, -5, Number.NaN]) {
    const r = hitungHargaSceneUx({ jumlahScene: 4, hargaSatuanServer: harga, saldo: 5000, gratis: false, memuat: false })
    assert.equal(r.hargaSatuan, null)
    assert.equal(r.total, null, 'total tidak boleh dikarang dari harga cermin')
    assert.equal(r.bisaBayar, false)
    assert.match(r.alasanBlokir || '', /belum terbaca dari server/)
  }
  // Saldo belum terbaca juga mengunci, walau harga ada.
  const tanpaSaldo = hitungHargaSceneUx({ jumlahScene: 3, hargaSatuanServer: 200, saldo: null, gratis: false, memuat: false })
  assert.equal(tanpaSaldo.bisaBayar, false)
  assert.equal(tanpaSaldo.total, null)
})

test('sedang memuat harga/saldo: bayar dikunci sampai server menjawab', () => {
  const r = hitungHargaSceneUx({ jumlahScene: 4, hargaSatuanServer: null, saldo: null, gratis: false, memuat: true })
  assert.equal(r.bisaBayar, false)
  assert.match(r.alasanBlokir || '', /sedang dimuat dari server/)
})

test('gratis (admin/paket penanggung): total Rp0 dan tetap bisa jalan', () => {
  const r = hitungHargaSceneUx({ jumlahScene: 6, hargaSatuanServer: null, saldo: null, gratis: true, memuat: true })
  assert.equal(r.total, 0)
  assert.equal(r.bisaBayar, true)
  assert.equal(r.alasanBlokir, null)
})

test('label antrean: posisi + ETA server berlabel perkiraan bisa berubah', () => {
  const label = labelAntreanUx({ queuePosition: 3, estimatedWaitSeconds: 420 })
  assert.match(label || '', /posisi 3/)
  assert.match(label || '', /perkiraan ±7 menit/)
  assert.match(label || '', /perkiraan, bisa berubah/)
})

test('label antrean: tanpa ETA tidak mengarang waktu tunggu', () => {
  const posisiSaja = labelAntreanUx({ queuePosition: 2 })
  assert.match(posisiSaja || '', /posisi 2/)
  assert.match(posisiSaja || '', /perkiraan waktu tunggu belum tersedia/)
  assert.ok(!(posisiSaja || '').includes('±'), 'tanpa ETA server tidak boleh ada angka perkiraan')

  const queued = labelAntreanUx({ queueStatus: 'QUEUED' })
  assert.match(queued || '', /Mengantre di server/)
  assert.match(queued || '', /belum tersedia/)
  assert.ok(!(queued || '').includes('±'))

  assert.equal(labelAntreanUx({}), null)
  assert.equal(labelAntreanUx({ queuePosition: 0, estimatedWaitSeconds: 0 }), null)
  assert.match(labelAntreanUx({ queueStatus: 'PROCESSING' }) || '', /sedang diproses/)
})

test('Animasi: tidak ada hardcode harga per scene di jalur harga', () => {
  assert.ok(!/\b150\b/.test(ANIMASI), 'HealthAnimPage tidak boleh memuat angka harga tetap 150')
  assert.ok(!ANIMASI.includes('NEXABOT_PRICE_FALLBACK'), 'Animasi tidak boleh memakai harga cermin fallback')
  assert.ok(ANIMASI.includes('fetchNexabotWallet'), 'harga/saldo diambil dari endpoint server yang ada')
  assert.ok(ANIMASI.includes('price_from_server'), 'hanya harga yang benar-benar dari server yang dijanjikan')
  assert.ok(ANIMASI.includes('hitungHargaSceneUx'), 'total dihitung ringkasan harga server bersama')
  assert.ok(ANIMASI.includes('Saldo ARKX Nxbot Anda'), 'saldo tampil sebelum bayar')
  assert.ok(ANIMASI.includes('Harga per scene'), 'harga per scene tampil di modal konfirmasi')
  assert.ok(ANIMASI.includes('Total biaya'), 'total tampil di modal konfirmasi')
  assert.ok(ANIMASI.includes('Muat ulang harga'), 'jalan keluar jujur bila harga gagal dimuat')
  assert.ok(ANIMASI.includes('disabled={!ringkasanKonfirmasi.bisaBayar}'), 'tombol bayar dikunci saat harga/saldo belum terbaca atau kurang')
  // Guard di fungsi confirm juga, bukan hanya tombol.
  assert.ok((ANIMASI.match(/ringkasanHargaAnimasi\(/g) || []).length >= 4, 'pemilih, modal, dan kedua confirm memakai ringkasan yang sama')
})

test('wallet klien menandai harga yang benar-benar dari server', () => {
  assert.ok(WALLET_LIB.includes('price_from_server'))
  assert.match(WALLET_LIB, /price_from_server: typeof data\.price === 'number'/)
})

test('antrean tampil dari data yang ada di ImageToVideo/Motion/Animasi', () => {
  // ImageToVideo: premium queue (posisi+ETA) dan orchestrator (posisi).
  assert.ok(I2V.includes('labelAntreanUx'), 'ImageToVideo memakai label antrean bersama')
  assert.ok(I2V.includes('bukan perkiraan selesai'), 'jeda retry tidak disamarkan jadi ETA')
  assert.ok(ORCH_LIB.includes('queuePosition'), 'tipe job orchestrator membawa posisi antrean server')
  // Animasi: orchestrator satuan + posisi batch dari server.
  assert.ok(ANIMASI.includes('labelAntreanUx(job)'), 'antrean satuan Animasi menampilkan posisi server')
  assert.ok(ANIMASI.includes('batch.queue_position'), 'antrean batch Animasi menampilkan posisi server')
  assert.ok(ANIMASI_ROUTE.includes('queue_position'), 'server batch mengirim posisi antrean read-only')
  // Motion: kapasitas Dirghi + jeda retry sibuk, tanpa ETA karangan.
  assert.ok(MOTION.includes('bukan posisi kamu'), 'angka kapasitas Dirghi tidak diklaim sebagai posisi member')
  assert.ok(MOTION.includes('perkiraan waktu tunggu tidak tersedia'), 'Motion jujur bila ETA tidak ada')
  assert.ok(MOTION.includes('bukan perkiraan selesai'), 'jeda retry Motion tidak disamarkan jadi ETA')
})
