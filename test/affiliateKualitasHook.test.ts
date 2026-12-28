import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ctaAffiliate, detailProdukAffiliate, hookPenasaranAffiliate,
  templateDialogAffiliate, validasiTemplateDialogAffiliate,
} from '../shared/affiliatePov.ts'

const varian = ['Kaos denim', 'Kaos abu abu']
const produk = {
  varian, namaProduk: 'Kaos saku semi katun',
  deskripsiProduk: 'bahan semi katun adem saku depan', gaya: 'POV Tangan',
}

test('kualitas: bank hook tidak salah subjek/payoff, semua durasi seed', () => {
  for (const durasiDetik of [5, 10, 15]) {
    const hooks = Array.from({ length: 24 }, (_, seed) =>
      hookPenasaranAffiliate({ varian, durasiDetik, seed }))
    assert.equal(new Set(hooks).size, 24, `${durasiDetik} dtk hook unik`)
    for (const h of hooks) {
      assert.doesNotMatch(h, /Kaos denim penasaran\?/, h)
      assert.doesNotMatch(h, /atau akhir\?/, h)
      assert.doesNotMatch(h, /Terakhir Kaos denim/, h)
      assert.doesNotMatch(h, /Satu detail,/, h)
    }
  }
})

test('kualitas: script semangat, tanpa repetisi kata isi, CTA sekali', () => {
  for (const durasiDetik of [10, 15]) {
    for (let seed = 0; seed < 20; seed++) {
      const t = templateDialogAffiliate({ ...produk, durasiDetik, seed })
      assert.deepEqual(validasiTemplateDialogAffiliate({
        script: t.script, cta: t.cta, hook: t.hook, ...produk, durasiDetik,
      }), [], `${durasiDetik} seed ${seed}: ${t.script}`)
      assert.doesNotMatch(t.script, /klik keranjang/i)
      assert.doesNotMatch(t.script, /detail jelas|tampak rapi dan bersih|lihat dekat saja biar yakin/i)
    }
  }
})

test('kualitas: validator menolak anomali sebelum generate', () => {
  const cta = ctaAffiliate(15)
  const kasus: Array<[string, RegExp]> = [
    ['Kenapa Kaos denim penasaran? Semi katun enak dipakai. Nah Kaos abu abu.', /salah subjek/],
    ['Berani tebak Kaos denim? Rapi bersih, rapi santai. Nah Kaos abu abu.', /mengulang kata isi/],
    ['Berani tebak Kaos denim? {produk} langsung pede. Nah Kaos abu abu.', /placeholder/],
    ['Berani tebak Kaos denim? Bestie langsung pede. Nah Kaos abu abu.', /sapaan/],
    ['Berani tebak Kaos denim? Klik keranjang sekarang. Nah Kaos abu abu.', /CTA dobel/],
    ['Berani tebak Kaos denim? Langsung pede banget. Nah Kaos abu abu dengan.', /kata gantung/],
    ['Masih pilih Kaos denim? Detail produk. Nah Kaos abu abu.', /kurang semangat|hook/],
  ]
  for (const [script, pola] of kasus) {
    const salah = validasiTemplateDialogAffiliate({ script, cta, ...produk, durasiDetik: 15 })
    assert.ok(salah.some((x) => pola.test(x)), `${script} -> ${salah.join('; ')}`)
  }
})

test('kualitas: varian warna denim bukan bukti bahan denim, fallback tidak mengarang bentuk', () => {
  const detail = detailProdukAffiliate({ varian, namaProduk: 'Kaos saku', deskripsiProduk: 'saku depan' })
  assert.ok(!detail.some((d) => /bahan denim|denim mantap/.test(d)), detail.join('|'))
  const minim = detailProdukAffiliate({ varian, namaProduk: 'Kaos polos' })
  assert.ok(!minim.some((d) => /kerah bulat|lengan pendek/.test(d)), minim.join('|'))
})
