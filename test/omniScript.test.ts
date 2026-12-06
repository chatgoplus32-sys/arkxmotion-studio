import test from 'node:test'
import assert from 'node:assert/strict'
import {
  hitungKataOmni,
  potongVoiceoverOmni,
  susunPromptVideoOmni,
  susunPromptVideoNarasiBebas,
  MAKS_KATA_VOICEOVER,
  NARASI_VOICE_OPTIONS,
  DEFAULT_NARASI_VOICE,
  isNarasiVoiceId,
  pastikanKarakterKonsisten,
} from '../src/lib/omniScript.js'

test('hitung kata mengabaikan spasi berlebih', () => {
  assert.equal(hitungKataOmni('  Halo   teman  semua '), 3)
  assert.equal(hitungKataOmni(''), 0)
})

test('voiceover dipotong maksimal 33 kata dan diakhiri tanda baca', () => {
  const panjang = Array.from({ length: 60 }, (_, i) => `kata${i}`).join(' ')
  const hasil = potongVoiceoverOmni(panjang)
  assert.equal(hitungKataOmni(hasil), MAKS_KATA_VOICEOVER)
  assert.match(hasil, /[.,!?;:]$/)
})

test('voiceover yang sudah pendek tidak diubah', () => {
  const teks = 'Kalsium menjaga tulang tetap kuat.'
  assert.equal(potongVoiceoverOmni(teks), teks)
})

test('prompt video memuat durasi 15 detik dan satu instruksi voiceover persis', () => {
  const vo = 'Kalsium menjaga tulang tetap kuat.'
  const prompt = susunPromptVideoOmni('Close up organ, cinematic lighting.', vo)
  assert.match(prompt, /Duration: exactly 15 seconds/)
  assert.match(prompt, /saying exactly: "Kalsium menjaga tulang tetap kuat\."/)
  assert.equal(prompt.split(/voiceover narrates/i).length - 1, 1)
})

test('instruksi voiceover lama dibuang (tidak dobel) dan idempoten', () => {
  const vo = 'Narasi baru yang pas.'
  const lama = 'Close up organ.\nA voiceover narrates in Indonesian, saying exactly: "narasi lama".'
  const sekali = susunPromptVideoOmni(lama, vo)
  assert.equal(sekali.split(/voiceover narrates/i).length - 1, 1)
  assert.doesNotMatch(sekali, /narasi lama/)
  assert.equal(susunPromptVideoOmni(sekali, vo), sekali)
})

test('voiceover kosong tidak menyisipkan instruksi', () => {
  const prompt = susunPromptVideoOmni('Close up organ.', '')
  assert.doesNotMatch(prompt, /voiceover narrates/i)
  assert.match(prompt, /Duration: exactly 15 seconds/)
})

test('prompt Narasi Bebas membuang suara bawaan model dan idempoten', () => {
  const lama = [
    'A warm animated village at sunrise, cinematic camera movement.',
    'A voiceover narrates in Indonesian, saying exactly: "Suara lama yang berubah-ubah."',
  ].join('\n')
  const sekali = susunPromptVideoNarasiBebas(lama)
  assert.doesNotMatch(sekali, /Suara lama/)
  assert.match(sekali, /no spoken dialogue, no narration, no voiceover/)
  assert.match(sekali, /fixed narrator voice will be added separately/)
  assert.match(sekali, /Duration: exactly 15 seconds/)
  assert.equal(susunPromptVideoNarasiBebas(sekali), sekali)
})

test('pilihan suara Narasi Bebas valid dan default termasuk daftar', () => {
  const ids = NARASI_VOICE_OPTIONS.map((option) => option.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, 30, 'semua suara Gemini TTS tersedia agar tidak bosan')
  for (const id of ['Achernar', 'Kore', 'Zephyr', 'Fenrir', 'Sadaltager']) {
    assert.ok(isNarasiVoiceId(id), `${id} harus bisa dipilih`)
  }
  assert.ok(isNarasiVoiceId(DEFAULT_NARASI_VOICE))
  assert.equal(isNarasiVoiceId('SuaraTidakAda'), false)
})

test('karakter konsisten: instruksi ditempel sekali dan idempoten', () => {
  const sekali = pastikanKarakterKonsisten('A character walks in a garden.')
  assert.match(sekali, /Character consistency: the main character must be exactly/)
  assert.match(sekali, /same face, same hairstyle, same outfit/)
  assert.equal(pastikanKarakterKonsisten(sekali), sekali)
})
