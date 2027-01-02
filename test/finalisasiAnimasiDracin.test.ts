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
  hasilUpstreamHilang,
  unduhHasilScene,
} from '../server/lib/animasiWorker.ts'

after(() => bersihkanTempDb())

// User 28 Des 2026: batas finalisasi cepat Generate Omni (5b2a5d8,
// total 60 detik, terbukti cepat) diimplementasikan juga untuk ARKX
// Animasi + Drama Cina. Audit: keduanya satu worker (animasiWorker),
// tapi lapisannya masih longgar — unduh 60s x3 coba, cleaning diulang
// 2x penuh, simpan R2 120s x3 coba.
test('batas finalisasi scene Animasi+Dracin: cleaning total 600s (batch #37), simpan 15s', () => {
  assert.equal(FINALISASI_SCENE_DEADLINE_MS, 600_000)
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
  assert.match(src, /denganBatasFinalisasi\(\s*\(signal\) => cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true, signal \}\)/)
  // Unduh hasil lewat budget unduh sendiri, bukan deadline cleaning;
  // file final lama timeout percobaan unduh, musik tetap 15 detik.
  assert.match(src, /videoBuf = await unduhHasilScene\(\{/)
  assert.match(src, /ambilBufferInternal\(finalLama, UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS\)/)
  assert.match(src, /ambilBuffer\(input\.musicUrl, UNDUH_SCENE_TIMEOUT_MS, MAKS_BUFFER_MUSIK_BYTES\)/)
  // Slot finalisasi diambil SEBELUM unduh; clock deadline mulai saat
  // slot didapat dan mencakup unduh+cleaning+TTS+tempel+simpan.
  assert.ok(
    src.indexOf('if (!(await ambilSlotFinalisasiScene())) return') < src.indexOf('videoBuf = await unduhHasilScene'),
    'slot finalisasi harus diambil sebelum unduh hasil',
  )
  // Simpan scene satu percobaan berbatas, bukan 3x storeMedia 120 detik.
  assert.doesNotMatch(src, /cobaUlang\(3, \(\) => simpanVideo\(akhirBuf/)
  assert.match(src, /timeoutMs: SIMPAN_SCENE_TIMEOUT_MS/)
  // Tahap Dracin (verifikasi dialog + ekor) dan Animasi (voice-over +
  // tempel suara) ikut deadline yang sama.
  assert.match(src, /denganBatasFinalisasi\(\(\) => verifikasiAudioSceneDracin/)
  assert.match(src, /denganBatasFinalisasi\(\(\) => bersihkanEkorSceneDracin/)
  assert.match(src, /denganBatasFinalisasi\(buatVoiceover/)
  assert.match(src, /denganBatasFinalisasi\(\(signal\) => tempelSuaraVideo/)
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
      return Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypvideo-1080p')])
    },
    unduhSesi: async () => { throw new Error('sesi tidak boleh dipakai bila URL berhasil') },
  })
  assert.equal(buf.subarray(8).toString(), 'video-1080p')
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
    unduhSesi: async () => { urutan.push('sesi'); return Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypdari-sesi')]) },
  })
  assert.equal(buf.subarray(8).toString(), 'dari-sesi')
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

// Insiden dracin 28 Des 2026 15:06 WIB: Scene 2/5/6 bersih, Scene 4
// "unduhan upstream tidak tersedia", Scene 1/3 masih dibuat. Status
// sukses tiba sebelum file siap; 3 percobaan jeda 1-2 detik langsung
// vonis error dan user dipaksa Retry manual.
test('unduh hasil menunggu file siap: 404 cepat diulang otomatis + URL disegarkan, tanpa Retry user', async () => {
  const urutan: string[] = []
  const jeda: number[] = []
  let segar = 0
  const buf = await unduhHasilScene({
    hasilUrl: 'https://cdn.example/scene4.mp4',
    tidur: async (ms) => { jeda.push(ms) },
    segarkanHasilUrl: async () => { segar += 1; return 'https://cdn.example/scene4-baru.mp4' },
    unduhUrl: async (url) => { urutan.push(`url:${url}`); throw new Error('HTTP 404') },
    unduhSesi: async () => {
      urutan.push('sesi')
      if (urutan.filter((u) => u === 'sesi').length < 2) throw new Error('unduhan upstream tidak tersedia (HTTP 404)')
      return Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypscene4-siap')])
    },
  })
  assert.equal(buf.subarray(8).toString(), 'scene4-siap')
  assert.deepEqual(jeda, [2_000, 4_000, 8_000])
  assert.ok(segar >= 1, 'URL hasil disegarkan lewat poll ulang')
  assert.ok(urutan.some((u) => u.includes('scene4-baru')), 'URL segar dipakai')
})

test('unduh hasil tanpa URL awal: poll ulang mengisi URL lalu berhasil', async () => {
  let segar = 0
  const buf = await unduhHasilScene({
    hasilUrl: '',
    tidur: async () => {},
    segarkanHasilUrl: async () => { segar += 1; return segar >= 1 ? 'https://cdn.example/segar.mp4' : '' },
    unduhUrl: async () => Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypdari-url-segar')]),
    unduhSesi: async () => { throw new Error('unduhan upstream tidak tersedia (HTTP 409)') },
  })
  assert.equal(buf.subarray(8).toString(), 'dari-url-segar')
})

test('unduh hasil 404 persisten sesudah jendela tunggu: error HTTP 404 terminal untuk refund', async () => {
  let percobaan = 0
  await assert.rejects(
    unduhHasilScene({
      hasilUrl: 'https://cdn.example/hilang.mp4',
      deadlineMs: 1_200,
      percobaanTimeoutMs: 450,
      tidur: async () => {},
      unduhUrl: async () => { percobaan += 1; throw new Error('HTTP 404') },
      unduhSesi: async () => { percobaan += 1; throw new Error('unduhan upstream tidak tersedia (HTTP 404)') },
    }),
    /HTTP 404/,
  )
  assert.ok(percobaan >= 6, `jendela tunggu file siap dilewati dulu, bukan vonis 3 percobaan (${percobaan})`)
})

// Insiden dracin 28 Des 2026 15:17 WIB Scene 1/3/4 HTTP 410 berulang:
// file upstream dihapus 30 menit sesudah selesai; Retry manual sesudah
// jendela itu selalu 410, tetapi hanya 404 yang terminal sehingga
// scene terjebak "tekan Retry" selamanya.
test('unduh hasil 410 kedua sumber: terminal seketika tanpa jeda, bukan 8 percobaan', async () => {
  const urutan: string[] = []
  const jeda: number[] = []
  await assert.rejects(
    unduhHasilScene({
      hasilUrl: 'https://cdn.example/kedaluwarsa.mp4',
      tidur: async (ms) => { jeda.push(ms) },
      segarkanHasilUrl: async () => 'https://cdn.example/kedaluwarsa.mp4',
      unduhUrl: async () => { urutan.push('url'); throw new Error('Gagal mengunduh media (HTTP 410)') },
      unduhSesi: async () => { urutan.push('sesi'); throw new Error('unduhan upstream tidak tersedia (HTTP 410)') },
    }),
    /HTTP 410/,
  )
  assert.deepEqual(urutan, ['url', 'sesi'], 'sumber lain dicoba seketika, lalu terminal')
  assert.deepEqual(jeda, [], '410 tidak ditunggu seperti file belum siap')
})

test('unduh hasil URL 410 tetapi sesi sehat: berhasil dari sesi tanpa jeda', async () => {
  const jeda: number[] = []
  const buf = await unduhHasilScene({
    hasilUrl: 'https://cdn.example/mati.mp4',
    tidur: async (ms) => { jeda.push(ms) },
    unduhUrl: async () => { throw new Error('Gagal mengunduh media (HTTP 410)') },
    unduhSesi: async () => Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypdari-sesi')]),
  })
  assert.equal(buf.subarray(8).toString(), 'dari-sesi')
  assert.deepEqual(jeda, [])
})

test('klasifikasi file hilang: 404 persisten + 410 terminal, gangguan lain tidak', () => {
  assert.equal(hasilUpstreamHilang('unduhan upstream tidak tersedia (HTTP 410)'), true)
  assert.equal(hasilUpstreamHilang('unduhan upstream tidak tersedia (HTTP 404)'), true)
  assert.equal(hasilUpstreamHilang('unduh sesi melewati 45 detik'), false)
  assert.equal(hasilUpstreamHilang('unduhan upstream tidak tersedia (HTTP 409)'), false)
  assert.equal(hasilUpstreamHilang('unduhan upstream tidak tersedia (HTTP 503)'), false)
})
