import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buatMasterPromptAffiliate, validasiMasterPromptAffiliate,
  GAYA_MASTER_PROMPT_AFFILIATE,
} from '../shared/masterPromptAffiliate.ts'
import {
  validasiTemplateDialogAffiliate, hitungKataAffiliate,
  targetKataNarasiAffiliate, ctaAffiliate, labelVarianPendekAffiliate,
} from '../shared/affiliatePov.ts'
import { promptKonsistensiAffiliate } from '../src/lib/affiliateAuto.ts'
import { promptKonsistensiAffiliateServer } from '../server/lib/affiliateBulkWorker.ts'
import fs from 'node:fs'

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

test('batch 5 dtk nama varian multi-kata: label pendek pembeda, hook/narasi unik 20/20 pas tempo', () => {
  // Uji live 27 Des 2026 10:31 WIB: varian nyata user "Kaos denim" ->
  // "Kaos abu abu" menghasilkan hook unik hanya 2/20 di 5 dtk karena
  // nama utuh memakan anggaran kata. Dialog memakai label pendek
  // pembeda (token yang membedakan antar nama: denim vs abu abu),
  // prompt visual tetap menyebut varian utuh berurutan.
  assert.deepEqual(labelVarianPendekAffiliate(['Kaos denim', 'Kaos abu abu']), ['denim', 'abu abu'])
  assert.deepEqual(labelVarianPendekAffiliate(['Kaos Hitam', 'Kaos Putih']), ['Hitam', 'Putih'])
  assert.deepEqual(labelVarianPendekAffiliate(['Kemeja Biru Muda', 'Kemeja Biru Tua']), ['Muda', 'Tua'])
  assert.equal(labelVarianPendekAffiliate(['Kaos Hitam', 'Kaos Hitam']), null, 'nama sama = tidak ada pembeda, fallback aman')
  const pasangan: Array<[string, string]> = [
    ['Kaos denim', 'Kaos abu abu'],
    ['Kaos Hitam', 'Kaos Putih'],
    ['Kemeja Biru Muda', 'Kemeja Biru Tua'],
    ['Hoodie Abu Muda', 'Hoodie Abu Tua'],
  ]
  for (const varian of pasangan) {
    for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
      const hasil = buatMasterPromptAffiliate({
        gaya, jumlah: 20, durasiDetik: 5, seed: 0, varian,
        namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
        deskripsiProduk: 'bahan semi katun adem saku depan',
        kategoriProduk: 'fashion',
      })
      const label = `${varian.join('/')} ${gaya}`
      assert.equal(hasil.ringkasan.hookUnik, 20, `${label} hook unik`)
      assert.equal(hasil.ringkasan.narasiBeda, 20, `${label} narasi beda`)
      assert.equal(hasil.ringkasan.backgroundBeda, 20, `${label} background beda`)
      const labelPendek = labelVarianPendekAffiliate(varian)!
      for (const p of hasil.prompts) {
        const kata = hitungKataAffiliate(p.dialog)
        assert.ok(kata >= 7 && kata <= 9, `${label} dialog ${kata} kata: ${p.dialog}`)
        assert.ok(p.dialog.toLowerCase().includes(labelPendek[0].toLowerCase()), `${label} label pertama disebut: ${p.dialog}`)
        assert.ok(p.dialog.toLowerCase().includes(labelPendek[1].toLowerCase()), `${label} label terakhir disebut: ${p.dialog}`)
        assert.equal((p.dialog.match(/klik keranjang/gi) || []).length, 1, `${label} CTA sekali`)
        assert.deepEqual(validasiMasterPromptAffiliate(p, varian), [], `${label} validator master: ${p.dialog}`)
        assert.deepEqual(
          validasiTemplateDialogAffiliate({
            script: p.script, cta: p.cta, hook: p.hook, gaya, varian,
            durasiDetik: 5, namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
          }),
          [],
          `${label} validator template: ${p.dialog}`,
        )
        // Prompt visual tetap varian utuh berurutan, bukan label pendek.
        assert.ok(p.prompt.indexOf(varian[0]) >= 0 && p.prompt.indexOf(varian[0]) < p.prompt.indexOf(varian[1]),
          `${label} prompt visual varian utuh berurutan`)
      }
    }
  }
})

test('uji live 27 Des: badan narasi 10/15 dtk batch 20 bervariasi, bukan cuma hook', () => {
  // Campaign "UJI Script 15dtk 27Des": hook unik 20/20 tetapi badan
  // sesudah hook identik 20/20 ("Bahan semi katun, saku jelas. Terus
  // nah Kaos abu abu."). Badan (detail + transisi varian) wajib ikut
  // berputar per varian dan frasa janggal "Terus nah" hilang.
  for (const durasi of [15, 10]) {
    for (const gaya of ['UGC Product', 'Product Review', 'Unboxing POV', 'Pamer Varian Model Berjalan']) {
      const hasil = buatMasterPromptAffiliate({
        gaya, jumlah: 20, durasiDetik: durasi, seed: 0,
        varian: ['Kaos denim', 'Kaos abu abu'],
        namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
        deskripsiProduk: 'bahan semi katun adem saku depan',
        kategoriProduk: 'fashion',
      })
      const badan = hasil.prompts.map((p) => p.dialog.replace(p.hook, '').trim().toLowerCase())
      const badanUnik = new Set(badan).size
      assert.ok(badanUnik >= 18, `${gaya} ${durasi} dtk badan unik ${badanUnik}/20: ${[...new Set(badan)].slice(0, 3).join(' | ')}`)
      for (const p of hasil.prompts) {
        assert.doesNotMatch(p.dialog, /terus nah/i, `${gaya} ${durasi} dtk tanpa frasa janggal: ${p.dialog}`)
        assert.deepEqual(
          validasiTemplateDialogAffiliate({
            script: p.script, cta: p.cta, hook: p.hook, gaya,
            varian: ['Kaos denim', 'Kaos abu abu'], durasiDetik: durasi,
            namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
            deskripsiProduk: 'bahan semi katun adem saku depan',
          }),
          [],
          `${gaya} ${durasi} dtk validator: ${p.dialog}`,
        )
      }
    }
  }
})

test('background master per varian tersimpan di outfit dan masuk prompt video klien+server', () => {
  // Uji live: field "Outfit & nuansa" kosong di 40 varian, background
  // master hanya ada di video_prompt yang diabaikan builder prompt
  // gaya berorang/POV. Background wajib tersimpan (outfit "Latar: ...",
  // terlihat di UI) dan benar-benar masuk prompt video; varian lama
  // yang background-nya hanya di video_prompt ikut terbaca.
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /outfit:\s*`Latar: \$\{mp\.background\}`/, 'UI menyimpan background master ke outfit varian')
  const dasar = {
    videoPrompt: 'Video vertikal 9:16 tepat 15 detik, gaya UGC Product, background kafe sore hangat. Presenter berbicara. "Masih salah pilih Kaos denim buat harian? Bahan semi katun, saku jelas. Nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis."',
    script: 'Masih salah pilih Kaos denim buat harian? Bahan semi katun, saku jelas. Nah Kaos abu abu.',
    cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 15,
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    adaKarakter: true, adaProduk: true, latarSeed: 3,
    style: 'UGC Product', productVariants: ['Kaos denim', 'Kaos abu abu'],
  }
  for (const [nama, buat] of [['klien', promptKonsistensiAffiliate], ['server', promptKonsistensiAffiliateServer]] as const) {
    const dariOutfit = buat({ ...dasar, outfit: 'Latar: kafe sore hangat' })
    assert.ok(dariOutfit.includes('kafe sore hangat'), `${nama}: background dari outfit masuk prompt`)
    const dariVideoPrompt = buat({ ...dasar, outfit: '' })
    assert.ok(dariVideoPrompt.includes('kafe sore hangat'), `${nama}: background varian lama dari video_prompt masuk prompt`)
    const pov = buat({ ...dasar, style: 'Review POV', outfit: 'Latar: kafe sore hangat' })
    assert.ok(pov.includes('kafe sore hangat'), `${nama}: background POV masuk prompt`)
  }
})
