import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  FINALISASI_SCENE_DEADLINE_MS,
  SIMPAN_SCENE_TIMEOUT_MS,
  UNDUH_HASIL_SCENE_DEADLINE_MS,
  UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS,
  UNDUH_SCENE_TIMEOUT_MS,
  buatBatasFinalisasiScene,
  unduhHasilScene,
} from '../server/lib/animasiWorker.ts'

after(() => bersihkanTempDb())

// User 28 Des 2026: batas finalisasi cepat Generate Omni (5b2a5d8,
// total 60 detik, terbukti cepat) diimplementasikan juga untuk ARKX
// Animasi + Drama Cina. Audit: keduanya satu worker (animasiWorker),
// tapi lapisannya masih longgar — unduh 60s x3 coba, cleaning diulang
// 2x penuh, simpan R2 120s x3 coba.
test('batas finalisasi scene Animasi+Dracin sama dengan Generate: cleaning total 60s, simpan 15s', () => {
  assert.equal(FINALISASI_SCENE_DEADLINE_MS, 60_000)
  assert.ok(UNDUH_SCENE_TIMEOUT_MS <= 15_000, `unduh musik ${UNDUH_SCENE_TIMEOUT_MS}ms`)
  assert.ok(SIMPAN_SCENE_TIMEOUT_MS <= 15_000, `simpan ${SIMPAN_SCENE_TIMEOUT_MS}ms`)
  // Unduh hasil budget sendiri di luar cleaning: total 120s, per
  // percobaan 45s (insiden dracin 08:08 WIB gagal diunduh 15s).
  assert.equal(UNDUH_HASIL_SCENE_DEADLINE_MS, 120_000)
  assert.equal(UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS, 45_000)
})

test('deadline finalisasi memutus tahap lambat dan tidak bisa diulang cobaUlang', async () => {
  const denganBatas = buatBatasFinalisasiScene(30)
  await assert.rejects(
    denganBatas(new Promise((r) => setTimeout(r, 500)), 'bersihkan watermark'),
    (e: any) => /melewati batas/.test(e.message) && e.nonRetryable === true,
  )
  // Tahap cepat lolos apa adanya.
  assert.equal(await buatBatasFinalisasiScene(1_000)(Promise.resolve('ok'), 'unduh hasil'), 'ok')
  // Deadline yang sudah habis langsung terminal, tahap tidak dijalankan diam-diam.
  await assert.rejects(
    buatBatasFinalisasiScene(10, Date.now() - 100)(Promise.resolve('telat'), 'simpan hasil'),
    /melewati batas/,
  )
})

test('jalur scene: satu lintasan cleaning, semua tahap finalisasi berbatas, gerbang watermark utuh', () => {
  const src = fs.readFileSync(new URL('../server/lib/animasiWorker.ts', import.meta.url), 'utf8')
  // Cleaning tidak lagi diulang penuh 2x.
  assert.doesNotMatch(src, /upayaBersih < 2/)
  assert.match(src, /denganBatasFinalisasi\(\s*cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true \}\)/)
  // Unduh hasil lewat budget unduh sendiri, bukan deadline cleaning;
  // file final lama timeout percobaan unduh, musik tetap 15 detik.
  assert.match(src, /videoBuf = await unduhHasilScene\(\{/)
  assert.match(src, /ambilBuffer\(finalLama, UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS\)/)
  assert.match(src, /ambilBuffer\(input\.musicUrl, UNDUH_SCENE_TIMEOUT_MS\)/)
  // Clock finalisasi mulai sesudah unduh selesai.
  assert.ok(
    src.indexOf('videoBuf = await unduhHasilScene') < src.indexOf('const tMulaiFinalisasiScene = Date.now()'),
    'clock finalisasi harus mulai sesudah unduh hasil',
  )
  // Simpan scene satu percobaan berbatas, bukan 3x storeMedia 120 detik.
  assert.doesNotMatch(src, /cobaUlang\(3, \(\) => simpanVideo\(akhirBuf/)
  assert.match(src, /timeoutMs: SIMPAN_SCENE_TIMEOUT_MS/)
  // Tahap Dracin (verifikasi dialog + ekor) dan Animasi (voice-over +
  // tempel suara) ikut deadline yang sama.
  assert.match(src, /denganBatasFinalisasi\(verifikasiAudioSceneDracin/)
  assert.match(src, /denganBatasFinalisasi\(bersihkanEkorSceneDracin/)
  assert.match(src, /denganBatasFinalisasi\(buatVoiceover/)
  assert.match(src, /denganBatasFinalisasi\(tempelSuaraVideo/)
  // Gerbang keras watermark + retry finishing tanpa potong baru tetap.
  assert.match(src, /video berwatermark tidak disimpan untuk diunduh\. Saldo belum direfund — tekan Retry untuk mengulang finishing job yang sama tanpa potong saldo baru/)
  assert.match(src, /timing finalisasi scene/)
})

// Insiden dracin 28 Des 2026 07:13 WIB: Scene 1-5 semua
// "child pembersih gagal: child pembersih keluar null". Reproduksi
// lokal scene 1080x1920 15 detik: deteksi 5 frame penuh sekuensial
// 26,6 detik + encode strip 12 detik melewati batas child 40 detik,
// child dibunuh SIGKILL (code null) dan hasil lokal ikut hilang.
test('deteksi sampel geminiKhusus paralel + skala-turun 720, engine dibatasi sisa budget child', () => {
  const src = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(src, /const hasilSampel = await Promise\.all\(titikSampel\.map/)
  // Sisi pendek jadi 720 (landscape 1280x720), bukan lebar 720 yang
  // membuat exact landscape gagal verifikasi -> blur (07:37 WIB).
  assert.match(src, /lebarTargetDeteksiSkalaWatermark\(info\.width, info\.height\)/)
  assert.match(src, /turunkanFrame\(rgba, info\.width, info\.height, targetSkala\)/)
  assert.match(src, /snapPlanKeKatalogWatermark/)
  assert.match(src, /hasilSampel\.every\(\(h\) => !h\?\.kandidat\)/)
  assert.match(src, /sisaBudgetChild\(\)/)
  assert.match(src, /if \(sisaBudgetMs < 8_000\) return null/)
  // Error child menyebut sinyal, bukan "keluar null" membingungkan.
  assert.match(src, /child\.on\('close', \(code, signal\)/)
  assert.doesNotMatch(src, /child pembersih keluar \$\{code\}:/)
})

// Insiden dracin 28 Des 2026 08:08 WIB: Scene 1,2,4,5 "hasil sudah
// jadi di ARKX Nxbot tetapi gagal diunduh". Scene 1080p 15 detik
// belasan MB selesai bersamaan, timeout unduh 15 detik per percobaan
// di dalam budget finalisasi 60 detik membunuh unduhan sehat.
// Skala test 1:100 (deadline 1200ms, per percobaan 450ms).
test('unduh hasil lambat tapi sehat (>timeout lama) berhasil di budget unduh sendiri', async () => {
  const timeouts: number[] = []
  const buf = await unduhHasilScene({
    hasilUrl: 'https://cdn.example/scene.mp4',
    deadlineMs: 1_200,
    percobaanTimeoutMs: 450,
    tidur: async () => {},
    unduhUrl: async (_url, timeoutMs) => {
      timeouts.push(timeoutMs)
      // 300ms di skala test = 30 detik nyata: lewat timeout lama 15s,
      // muat di timeout percobaan baru 45s.
      await new Promise((r) => setTimeout(r, 300))
      return Buffer.from('video-1080p')
    },
    unduhSesi: async () => { throw new Error('sesi tidak boleh dipakai bila URL berhasil') },
  })
  assert.equal(buf.toString(), 'video-1080p')
  assert.deepEqual(timeouts, [450])
})

test('unduh hasil retry bergantian sumber: URL gagal cepat, sesi berhasil', async () => {
  const urutan: string[] = []
  const buf = await unduhHasilScene({
    hasilUrl: 'https://cdn.example/scene.mp4',
    deadlineMs: 1_200,
    percobaanTimeoutMs: 450,
    tidur: async () => {},
    unduhUrl: async () => { urutan.push('url'); throw new Error('HTTP 502') },
    unduhSesi: async () => { urutan.push('sesi'); return Buffer.from('dari-sesi') },
  })
  assert.equal(buf.toString(), 'dari-sesi')
  assert.deepEqual(urutan, ['url', 'sesi'])
})

test('unduh hasil terminal di budgetnya: percobaan dibatasi sisa waktu, tidak menggantung', async () => {
  const timeouts: number[] = []
  const mulai = Date.now()
  await assert.rejects(
    unduhHasilScene({
      hasilUrl: 'https://cdn.example/scene.mp4',
      deadlineMs: 1_200,
      percobaanTimeoutMs: 450,
      tidur: async () => {},
      unduhUrl: async (_url, timeoutMs) => {
        timeouts.push(timeoutMs)
        await new Promise((r) => setTimeout(r, timeoutMs))
        throw new Error('timeout unduh')
      },
      unduhSesi: async (timeoutMs) => {
        timeouts.push(timeoutMs)
        await new Promise((r) => setTimeout(r, timeoutMs))
        throw new Error('timeout sesi')
      },
    }),
    /timeout/,
  )
  const berlalu = Date.now() - mulai
  assert.ok(berlalu < 1_600, `terminal di budget unduh, bukan menggantung (${berlalu}ms)`)
  assert.ok(timeouts.length >= 2 && timeouts.every((t) => t <= 450), `timeout per percobaan dibatasi: ${timeouts}`)
})
