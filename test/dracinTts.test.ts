import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  buatVoiceoverDracinNexabot,
  bersihkanCacheVoiceoverDracin,
  type DracinTtsDeps,
} from '../src/lib/dracinTts.ts'
import { CONTOH_DIALOG_DRACIN, PENEGASAN_LIPSYNC_NEXABOT_DRACIN } from '../src/lib/omniScript.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DRACIN_TTS_SRC = readFileSync(path.join(ROOT, 'src/lib/dracinTts.ts'), 'utf8')

/**
 * Voice over Dracin lewat NexaBot TTS (2026-12-08): Gemini HANYA untuk
 * skrip/prompt/tokoh; voice over + lip sync lewat NexaBot (mode 'tts',
 * suara tokoh 1:1) supaya kuota Google Studio (40/hari, dipakai bersama
 * skrip) tidak digerus 6 panggilan TTS per episode. TIDAK ADA fallback
 * diam-diam ke /api/tts — gagal = gagal + refund, dengan pesan jelas.
 */

const TOKEN = 'token-test'
const TEKS = 'Kamu lagi di mana? Aku sudah menunggumu dari tadi.'

function buatDepsPalsu() {
  const panggilan = {
    charge: [] as Array<{ token: string; model: string }>,
    refund: [] as number[],
    job: [] as Array<{ teks: string; voice: string; tiket: number | null }>,
    ambilAudio: [] as string[],
  }
  let jobGagal: Error | null = null
  const deps: DracinTtsDeps = {
    chargeSaldo: async (token, model) => {
      panggilan.charge.push({ token, model })
      return { balance: 1000, deducted: 150, usageId: 7, unlimited: false, expiresAt: null }
    },
    refundSaldo: async (_token, usageId) => {
      panggilan.refund.push(usageId)
      return 1000
    },
    jalankanJobTts: async (teks, voice, tiket) => {
      panggilan.job.push({ teks, voice, tiket })
      if (jobGagal) throw jobGagal
      return 'blob:audio-palsu'
    },
    ambilAudio: async (url) => {
      panggilan.ambilAudio.push(url)
      return new Blob(['audio-palsu'], { type: 'audio/mpeg' })
    },
  }
  return {
    panggilan,
    deps,
    gagalkanJob: (err: Error) => {
      jobGagal = err
    },
  }
}

beforeEach(() => {
  bersihkanCacheVoiceoverDracin()
})

// 1. Jalur bahagia: charge 'tts' sekali, job NexaBot mode tts dengan teks
// (dipotong 33 kata) + suara tokoh + tiket potongan, hasil File MP3.
test('dracin tts nexabot: charge tts + job suara tokoh + File mp3', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  const berkas = await buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, false, deps)
  assert.equal(berkas.name, 'dracin-achernar.mp3')
  assert.equal(berkas.type, 'audio/mpeg')
  assert.ok(berkas.size > 0)
  assert.deepEqual(panggilan.charge, [{ token: TOKEN, model: 'tts' }])
  assert.equal(panggilan.job.length, 1)
  assert.equal(panggilan.job[0].teks, TEKS)
  assert.equal(panggilan.job[0].voice, 'Achernar')
  assert.equal(panggilan.job[0].tiket, 7)
  assert.deepEqual(panggilan.ambilAudio, ['blob:audio-palsu'])
})

// 2. Suara tokoh diteruskan 1:1 — tidak ada pemetaan suara baru.
test('dracin tts nexabot: suara tokoh diteruskan apa adanya (1:1)', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Zephyr', TOKEN, false, deps)
  assert.equal(panggilan.job[0].voice, 'Zephyr')
})

// 3. Cache per voice + teks: teks + voice sama tidak charge + tidak job
// ulang; voice beda tetap job baru.
test('dracin tts nexabot: cache per voice+teks, voice beda job baru', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  const pertama = await buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, false, deps)
  const kedua = await buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, false, deps)
  assert.equal(kedua, pertama)
  assert.equal(panggilan.charge.length, 1)
  assert.equal(panggilan.job.length, 1)
  await buatVoiceoverDracinNexabot(TEKS, 'Puck', TOKEN, false, deps)
  assert.equal(panggilan.job.length, 2)
  assert.equal(panggilan.job[1].voice, 'Puck')
})

// 4. Teks panjang dipotong ke 45 kata (dialog Dracin) sebelum dikirim
// ke NexaBot — mitigasi lip sync opsi A (2026-12-08): dialog 35-45 kata
// mengisi ~13-14 detik dari 15 detik scene, bukan berhenti di ~10 detik.
test('dracin tts nexabot: teks dipotong 45 kata', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  const panjang = Array.from({ length: 50 }, (_, i) => `kata${i + 1}`).join(' ')
  await buatVoiceoverDracinNexabot(panjang, 'Achernar', TOKEN, false, deps)
  assert.equal(panggilan.job[0].teks.split(/\s+/).length, 45)
})

// 5. Admin: tidak ada potongan saldo, tiket null diteruskan ke job.
test('dracin tts nexabot: admin skip charge, tiket null', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, true, deps)
  assert.equal(panggilan.charge.length, 0)
  assert.equal(panggilan.job[0].tiket, null)
  assert.equal(panggilan.refund.length, 0)
})

// 6. Gagal di NexaBot: saldo dikembalikan + error jelas menyebut NexaBot,
// dan TIDAK ada cache — percobaan berikut charge + job lagi.
test('dracin tts nexabot: gagal = refund + error jelas, tanpa fallback google', async () => {
  const { panggilan, deps, gagalkanJob } = buatDepsPalsu()
  gagalkanJob(new Error('NexaBot: Kredit tidak cukup (perlu 0.15)'))
  await assert.rejects(
    buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, false, deps),
    /NexaBot: Kredit tidak cukup/,
  )
  assert.deepEqual(panggilan.refund, [7])
  // Gagal tidak boleh jatuh diam-diam ke /api/tts: job gagal sebelum
  // ambilAudio, dan helper tidak pernah memanggil endpoint TTS Google.
  assert.equal(panggilan.ambilAudio.length, 0)
  // Gagal tidak meninggalkan cache — percobaan berikut charge + job lagi.
  const { panggilan: panggilan2, deps: deps2 } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Achernar', TOKEN, false, deps2)
  assert.equal(panggilan2.charge.length, 1)
  assert.equal(panggilan2.job.length, 1)
})

// 7. Teks kosong / belum login: gagal SEBELUM ada potongan saldo.
test('dracin tts nexabot: teks kosong dan tanpa token gagal sebelum charge', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  await assert.rejects(buatVoiceoverDracinNexabot('   ', 'Achernar', TOKEN, false, deps), /kosong/)
  await assert.rejects(buatVoiceoverDracinNexabot(TEKS, 'Achernar', '', false, deps), /Login dulu/)
  assert.equal(panggilan.charge.length, 0)
  assert.equal(panggilan.job.length, 0)
})

// 8. Penegasan lip sync NexaBot masuk ke contoh dialog (satu sumber
// kebenaran untuk semua prompt Dracin: Ep 1, continue, perbaikan).
test('dracin tts nexabot: prompt menegaskan lip sync NexaBot, bukan narator google', () => {
  assert.ok(
    PENEGASAN_LIPSYNC_NEXABOT_DRACIN.includes('lip sync NexaBot'),
    'penegasan harus menyebut lip sync NexaBot',
  )
  assert.ok(
    PENEGASAN_LIPSYNC_NEXABOT_DRACIN.includes('BUKAN dibacakan narator Google'),
    'penegasan harus menegaskan bukan narator Google',
  )
  assert.ok(
    CONTOH_DIALOG_DRACIN.includes('lip sync NexaBot'),
    'contoh dialog (dipakai semua prompt Dracin) harus memuat penegasan lip sync',
  )
  assert.ok(
    CONTOH_DIALOG_DRACIN.includes('Kamu lagi di mana?'),
    'contoh dialog benar harus tetap ada',
  )
})

// 9. Guard source-level: helper tidak pernah menyentuh /api/tts (Google),
// memakai mode 'tts' NexaBot + charge/refund, dan tidak tertukar dengan
// produk Voice Generator ElevenLabs (/api/v1/voice).
test('dracin tts nexabot: source helper tanpa /api/tts dan tanpa voice generator', () => {
  // '/api/tts' hanya boleh muncul di komentar penjelas — tidak pernah
  // sebagai string literal / target fetch di kode.
  assert.ok(!DRACIN_TTS_SRC.includes("'/api/tts'"), 'helper Dracin tidak boleh memanggil /api/tts')
  assert.ok(!DRACIN_TTS_SRC.includes('"/api/tts"'), 'helper Dracin tidak boleh memanggil /api/tts')
  // Satu-satunya fetch di helper adalah mengunduh hasil audio NexaBot
  // (URL dari job), bukan memanggil endpoint TTS mana pun.
  assert.ok(DRACIN_TTS_SRC.includes('fetch(url)'), 'unduh audio harus lewat fetch(url) hasil job')
  assert.ok(!DRACIN_TTS_SRC.includes("fetch('/api"), 'helper tidak boleh fetch endpoint API apa pun')
  assert.ok(DRACIN_TTS_SRC.includes('chargeNexabotWallet'), 'helper harus memotong saldo NexaBot')
  assert.ok(DRACIN_TTS_SRC.includes('refundNexabotWallet'), 'helper harus refund bila gagal')
  assert.ok(!DRACIN_TTS_SRC.includes('/api/v1/voice'), 'helper tidak boleh memakai produk Voice Generator ElevenLabs')
  assert.ok(!DRACIN_TTS_SRC.includes('submitNexabotElevenLabs'), 'helper tidak boleh memakai ElevenLabs')
})

// 10. Suara mengikuti gender (2026-12-08): tokoh laki-laki yang
// suaranya Kore (cewek) harus diganti ke suara laki-laki SEBELUM charge
// — saldo tidak boleh terbuang untuk suara yang salah. Suara yang sudah
// cocok gender diteruskan apa adanya.
test('dracin tts nexabot: suara tidak cocok gender diganti sebelum charge', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  const hasil = await buatVoiceoverDracinNexabot(TEKS, 'Kore', TOKEN, false, deps, undefined, 'laki-laki')
  assert.equal(panggilan.job[0].voice, 'Achird', 'tokoh laki-laki bersuara Kore harus diganti ke suara laki-laki pertama')
  assert.equal(panggilan.charge.length, 1, 'charge tetap sekali, sesudah suara diganti')
  assert.equal(hasil.name, 'dracin-achird.mp3', 'nama file memakai suara akhir, bukan suara yang diganti')
})

test('dracin tts nexabot: suara cocok gender diteruskan tanpa diganti', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Puck', TOKEN, false, deps, undefined, 'laki-laki')
  assert.equal(panggilan.job[0].voice, 'Puck', 'suara laki-laki untuk tokoh laki-laki dipertahankan')
  const { panggilan: panggilan2, deps: deps2 } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Leda', TOKEN, false, deps2, undefined, 'perempuan')
  assert.equal(panggilan2.job[0].voice, 'Leda', 'suara perempuan untuk tokoh perempuan dipertahankan')
})

test('dracin tts nexabot: tanpa gender, suara diteruskan apa adanya (bible lama)', async () => {
  const { panggilan, deps } = buatDepsPalsu()
  await buatVoiceoverDracinNexabot(TEKS, 'Kore', TOKEN, false, deps)
  assert.equal(panggilan.job[0].voice, 'Kore', 'tanpa info gender, jangan menebak — pakai suara bible apa adanya')
})
