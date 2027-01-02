import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { validasiSceneNarasiBebas, MIN_KATA_NARASI_BEBAS } from '../src/lib/omniScript.js'
import { durasiWavDetik, filterMusikGabungan, rencanaSuaraScene } from '../server/lib/ffmpegServer.js'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const { buatAss } = await import('../server/lib/shortsWorker.js')
const { validateNexabotPayload } = await import('../server/lib/arkxNexabot.js')

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const PAGE = baca('src/pages/HealthAnimPage.tsx')
const WORKER = baca('server/lib/animasiWorker.ts')
const ROUTE = baca('server/routes/animasi.ts')

const kata = (n: number) => Array.from({ length: n }, (_, i) => `kata${i}`).join(' ')
const sceneSah = (n = 20) => ({ voiceover: kata(n), video_prompt: 'A cinematic scene.' })

test('P1 validasi scene Gemini: jumlah persis + voiceover 15-33 kata + prompt terisi', () => {
  assert.equal(validasiSceneNarasiBebas([sceneSah(), sceneSah(), sceneSah()], 3), null)
  assert.match(validasiSceneNarasiBebas([sceneSah(), sceneSah()], 3) || '', /2 scene, diminta tepat 3/)
  assert.match(validasiSceneNarasiBebas([sceneSah(5), sceneSah(), sceneSah()], 3) || '', /scene 1 5 kata/)
  assert.match(validasiSceneNarasiBebas([sceneSah(40), sceneSah(), sceneSah()], 3) || '', /40 kata/)
  assert.match(validasiSceneNarasiBebas([{ voiceover: kata(20), video_prompt: '' }, sceneSah(), sceneSah()], 3) || '', /Prompt video scene 1 kosong/)
  assert.ok(MIN_KATA_NARASI_BEBAS >= 15)
  assert.ok(PAGE.includes('hitungKataOmni(narasi) < MIN_KATA_NARASI_BEBAS'), 'narasi minimum harus dicek sebelum AI')
})

test('P0 Omni Lama: payload upstream benar-benar omni_lama sfv/t2v tanpa duration', () => {
  const t2v = validateNexabotPayload('omni_lama', { mode: 't2v', prompt: 'x', aspect_ratio: '9:16', resolution: 720 })
  assert.equal(t2v.ok, true)
  if (t2v.ok) {
    assert.equal(t2v.value.payload._upstreamModel, 'omni_lama')
    assert.equal(t2v.value.payload.duration, undefined)
  }
  const sfv = validateNexabotPayload('omni_lama', { mode: 'sfv', prompt: 'x', media: ['data:image/jpeg;base64,AAAA'] })
  assert.equal(sfv.ok, true)
  assert.ok(WORKER.includes("validateNexabotPayload('omni_lama'"), 'worker harus memvalidasi omni_lama sebagai model sungguhan')
  assert.ok(!WORKER.includes("model: 'omni_lama' }"), 'field model yang dibuang validator lama harus hilang')
})

test('P0 batas server = UI: scene 3/4/6, durasi 15 terkunci, voiceover maks 250/33', () => {
  assert.ok(ROUTE.includes('JUMLAH_SCENE_SAH = [3, 4, 6]'))
  assert.ok(ROUTE.includes('Jumlah scene harus 3, 4, atau 6'))
  assert.ok(ROUTE.includes('Durasi tiap scene terkunci'))
  assert.ok(ROUTE.includes('MAKS_KARAKTER_VOICEOVER = 250'))
  assert.ok(!ROUTE.includes('MAKS_SCENE = 12'))
  assert.ok(WORKER.includes('duration: 15,'), 'worker mengunci durasi batch tersimpan')
})

test('P0 cek saldo total di muka + modal menampilkan total Rp450/600/900', () => {
  assert.ok(ROUTE.includes('cekSaldoUntukGenerate(userId'))
  assert.ok(ROUTE.includes('status(402)'))
  assert.ok(PAGE.includes('omniScenes.length * 150'), 'modal harus menampilkan total rupiah')
  assert.ok(PAGE.includes('Total biaya'))
})

test('P0 voice-over worker = Natural TTS NexaBot, bukan kuota Gemini', () => {
  // Keputusan user 2027-01-02: VO dari provider NexaBot; script tetap Gemini.
  assert.ok(WORKER.includes('buatVoiceoverNexabot'))
  assert.ok(!WORKER.includes('geminiTts'), 'worker tidak boleh mengimpor Gemini TTS')
  assert.ok(!WORKER.includes('reserveStudioUsage'), 'kuota harian Gemini tidak lagi gerbang VO')
})

test('P1 musik sekali di gabungan: fade + ducking + normalize=0, gagal unduh dilaporkan', () => {
  const filter = filterMusikGabungan(60, 0.16)
  assert.ok(filter.includes('afade=t=in'))
  assert.ok(filter.includes('afade=t=out'))
  assert.ok(filter.includes('sidechaincompress'))
  assert.ok(filter.includes('normalize=0'))
  assert.ok(WORKER.includes('gabungAnimasiDenganMusik'))
  assert.ok(WORKER.includes('Musik latar gagal diunduh untuk hasil gabungan'))
  assert.ok(!WORKER.includes(".catch(() => undefined)"), 'kegagalan unduh musik tidak boleh ditelan diam')
  assert.ok(ROUTE.includes('musicDiGabungan: true'))
})

test('P1 subtitle sinkron TTS asli + atempo/freeze, kanvas ASS ikut rasio + warna', () => {
  // WAV 24kHz mono 16-bit 2 detik
  const wav = Buffer.alloc(44 + 24000 * 2 * 2)
  wav.write('RIFF', 0); wav.write('WAVE', 8); wav.write('fmt ', 12)
  wav.writeUInt32LE(24000 * 2, 28); wav.write('data', 36); wav.writeUInt32LE(24000 * 2 * 2, 40)
  assert.ok(Math.abs(durasiWavDetik(wav) - 2) < 0.01)
  const pas = rencanaSuaraScene(15, 10)
  assert.equal(pas.tempo, 1); assert.equal(pas.durasiAkhir, 15); assert.equal(pas.durasiSuara, 10)
  const cepat = rencanaSuaraScene(15, 18)
  assert.ok(cepat.tempo > 1 && cepat.tempo <= 1.3)
  assert.ok(Math.abs(cepat.durasiSuara - 15) < 0.01)
  const freeze = rencanaSuaraScene(10, 20)
  assert.equal(freeze.tempo, 1.3)
  assert.ok(freeze.freezeDetik > 5, 'sisa overflow di-freeze, bukan dipotong')
  const assLandscape = buatAss([{ narration: 'satu dua tiga', seconds: 2 }], 'karaoke', 'bottom', { aspectRatio: '16:9', subColor: '#00E5FF' })
  assert.ok(assLandscape.includes('PlayResX: 1280') && assLandscape.includes('PlayResY: 720'))
  assert.ok(assLandscape.includes('&H00FFE500'), 'warna cyan #00E5FF -> ASS &H00FFE500')
  const assPortrait = buatAss([{ narration: 'satu dua tiga', seconds: 2 }], 'karaoke', 'bottom')
  assert.ok(assPortrait.includes('PlayResX: 720') && assPortrait.includes('PlayResY: 1280'))
  assert.ok(WORKER.includes('rencana.durasiSuara'), 'timing subtitle dari durasi TTS asli')
})

test('P1 batas foto sama 8MB + scene bisa diedit + gaya subtitle dibuka', () => {
  assert.ok(PAGE.includes('file.size > 8 * 1024 * 1024'))
  assert.ok(PAGE.includes("setAppError('Foto karakter maksimal 8MB.')"))
  assert.ok(WORKER.includes('MAKS_MEDIA_KARAKTER_BYTES = 8 * 1024 * 1024'))
  assert.ok(PAGE.includes('aria-label={`Voiceover scene ${scene.scene}`}'), 'voiceover scene harus bisa diedit')
  assert.ok(PAGE.includes('aria-label={`Prompt video scene ${scene.scene}`}'), 'prompt scene harus bisa diedit')
  for (const id of ['omni-sub-style', 'omni-sub-position', 'omni-sub-color']) {
    assert.ok(PAGE.includes(`id="${id}"`), `pemilih ${id} tidak ada`)
  }
  assert.ok(!PAGE.includes('omni-narasi-delivery'), 'delivery Gemini TTS dihapus (Natural TTS NexaBot tidak menerimanya)')
  assert.ok(PAGE.includes('subStyle: omniSubStyle'))
  assert.ok(PAGE.includes('subPosition: omniSubPosition'))
  assert.ok(PAGE.includes('subColor: omniSubColor'))
})

test('Omni Lama disembunyikan dari batch Animasi/Narasi Bebas, konsisten 15 detik', () => {
  // Pilihan audit Paket 1: sembunyikan, bukan selaraskan — VO 33 kata
  // dirancang untuk 15 detik dan harga sama Rp150/scene.
  assert.ok(!PAGE.includes('omniBatchModel'), 'UI tidak menawarkan pilihan model batch')
  assert.ok(!PAGE.includes("value=\"omni_lama\""), 'tidak ada opsi Omni Lama di UI')
  assert.ok(PAGE.includes("model: 'omni_flash'"), 'payload batch selalu omni_flash')
  assert.ok(PAGE.includes('omniScenes.length * 15'), 'tombol/modal/daftar konsisten x15 detik')
  assert.ok(!PAGE.includes('? 10 : 15'), 'tidak ada hitungan durasi 10 detik tersisa')
  assert.ok(ROUTE.includes("req.body.model !== 'omni_flash'"), 'server menolak model batch selain omni_flash')
  assert.ok(ROUTE.includes("model: 'omni_flash'"), 'batch baru selalu tersimpan omni_flash')
  assert.ok(ROUTE.includes('MAKS_KATA_VOICEOVER = 33'), 'batas VO 33 kata untuk 15 detik tetap')
})
