import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buatMasterPromptAffiliate, validasiMasterPromptAffiliate,
  GAYA_MASTER_PROMPT_AFFILIATE,
} from '../shared/masterPromptAffiliate.ts'
import {
  validasiTemplateDialogAffiliate, hitungKataAffiliate,
  targetKataNarasiAffiliate, ctaAffiliate,
} from '../shared/affiliatePov.ts'

// Audit batch 27 Des 2026: bulk 10/20 script 5 detik bervarian
// dialognya IDENTIK semua (hook 1/20, narasi 1/20, hanya background
// beda) karena hook dikunci satu bentuk "{A} atau {B}?" dan klausa
// detail pertama yang muat selalu sama. Test ini mengunci jaminan
// master prompt untuk semua gaya x durasi x batch x skenario varian:
// hook unik + kata pertama beda, narasi beda, background beda, CTA
// tepat sekali di akhir, lolos validator master + template, dan
// total kata pas anggaran tempo durasinya.
const produk = {
  namaProduk: 'Kaos Polos Premium',
  deskripsiProduk: 'bahan katun adem saku depan',
  kategoriProduk: 'fashion',
}
const SKENARIO: Array<[string, string[]]> = [
  ['tanpa varian', []],
  ['2 varian', ['Hitam', 'Putih']],
  ['4 varian', ['Hitam', 'Putih', 'Navy', 'Maroon']],
]

test('batch 10/20 semua gaya x durasi x varian: hook/narasi/background unik, CTA sekali, lolos validator', () => {
  for (const [namaSkenario, varian] of SKENARIO) {
    for (const durasi of [5, 10, 15]) {
      for (const jumlah of [10, 20]) {
        for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
          const label = `${namaSkenario} ${durasi} dtk batch ${jumlah} ${gaya}`
          const hasil = buatMasterPromptAffiliate({
            gaya, jumlah, durasiDetik: durasi, varian, seed: 7, ...produk,
          })
          assert.equal(hasil.prompts.length, jumlah, `${label} jumlah`)
          assert.equal(hasil.ringkasan.hookUnik, jumlah, `${label} hook unik`)
          assert.equal(hasil.ringkasan.narasiBeda, jumlah, `${label} narasi beda`)
          assert.equal(hasil.ringkasan.backgroundBeda, jumlah, `${label} background beda`)
          assert.equal(hasil.ringkasan.lolos, jumlah, `${label} lolos master`)
          const kataPertama = new Set(
            hasil.prompts.map((p) => (p.hook.toLowerCase().match(/[a-z]+/) || [''])[0]),
          )
          assert.equal(kataPertama.size, jumlah, `${label} kata pertama hook beda semua`)
          const { min, maks } = targetKataNarasiAffiliate(durasi)
          for (const p of hasil.prompts) {
            const kata = hitungKataAffiliate(p.dialog)
            assert.ok(kata >= min && kata <= maks, `${label} dialog ${kata} kata di luar ${min}-${maks}: ${p.dialog}`)
            assert.equal(p.cta, ctaAffiliate(durasi), `${label} CTA terkunci per durasi`)
            assert.ok(p.dialog.endsWith(p.cta), `${label} CTA di akhir: ${p.dialog}`)
            assert.equal((p.dialog.match(/klik keranjang/gi) || []).length, 1, `${label} CTA tepat sekali`)
            assert.deepEqual(validasiMasterPromptAffiliate(p, varian), [], `${label} validator master: ${p.dialog}`)
            assert.deepEqual(
              validasiTemplateDialogAffiliate({
                script: p.script, cta: p.cta, hook: p.hook, gaya,
                varian, durasiDetik: durasi,
                namaProduk: produk.namaProduk,
                deskripsiProduk: produk.deskripsiProduk,
                kategoriProduk: produk.kategoriProduk,
              }),
              [],
              `${label} validator template: ${p.dialog}`,
            )
          }
        }
      }
    }
  }
})

test('batch 5 dtk nama varian panjang: variasi maksimum jujur di dalam anggaran tempo, tidak gagal total', () => {
  // Nama 2 kata per varian menyisakan pola hook 1 kata saja di dalam
  // script 5 kata (target total 8 - CTA 3): "{A} atau {B}?" dan
  // "{A} lawan {B}?". Memaksa 20 hook unik berarti tempo di atas
  // 1,8 kata/detik (anomali/lipsync rusak) atau nama varian dipotong
  // — dua-duanya dilarang. Yang dijamin: batch tetap jadi, valid,
  // background beda semua, dan 2 narasi maksimum itu benar tercapai.
  for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
    const hasil = buatMasterPromptAffiliate({
      gaya, jumlah: 20, durasiDetik: 5, seed: 7,
      varian: ['Kaos Hitam', 'Kaos Putih'], ...produk,
    })
    assert.equal(hasil.prompts.length, 20, `${gaya} batch tetap jadi`)
    assert.equal(hasil.ringkasan.backgroundBeda, 20, `${gaya} background beda`)
    assert.equal(hasil.ringkasan.hookUnik, 2, `${gaya} hook maksimum jujur`)
    assert.equal(hasil.ringkasan.narasiBeda, 2, `${gaya} narasi maksimum jujur`)
    for (const p of hasil.prompts) {
      assert.ok(hitungKataAffiliate(p.dialog) <= 8, `${gaya} pas tempo: ${p.dialog}`)
      assert.deepEqual(validasiMasterPromptAffiliate(p, ['Kaos Hitam', 'Kaos Putih']), [], `${gaya} valid: ${p.dialog}`)
    }
  }
})
