import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buatMasterPromptAffiliate, validasiMasterPromptAffiliate,
  GAYA_MASTER_PROMPT_AFFILIATE,
} from '../shared/masterPromptAffiliate.js'

const produk = {
  varian: ['Kaos denim', 'Kaos abu abu'],
  namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
  deskripsiProduk: 'semi katun adem saku dada',
  kategoriProduk: 'fashion',
}

test('master prompt: 13 gaya x 20 prompt lolos, hook/narasi/background beda semua', () => {
  assert.equal(GAYA_MASTER_PROMPT_AFFILIATE.length, 13)
  for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
    const r = buatMasterPromptAffiliate({ gaya, jumlah: 20, durasiDetik: 15, ...produk })
    assert.deepEqual(r.ringkasan, { total: 20, lolos: 20, hookUnik: 20, narasiBeda: 20, backgroundBeda: 20 }, gaya)
    const kataPertama = new Set(r.prompts.map((p) => p.hook.toLowerCase().match(/[a-z]+/)?.[0]))
    assert.equal(kataPertama.size, 20, `${gaya} kata pertama hook`)
    for (const p of r.prompts) {
      assert.equal(p.model, 'omni_flash_1.2')
      assert.ok(p.dialog.endsWith('Klik keranjang sekarang jangan sampai habis.'))
      assert.ok(!/\bhalo\b/i.test(p.dialog))
      assert.deepEqual(validasiMasterPromptAffiliate(p), [])
    }
  }
})

test('master prompt: 10 varian, hook lama tidak diulang, tanpa tangan tanpa orang', () => {
  const pertama = buatMasterPromptAffiliate({ gaya: 'Produk Saja Tanpa Tangan', jumlah: 10, ...produk })
  assert.equal(pertama.ringkasan.lolos, 10)
  assert.ok(pertama.prompts[0].staging.includes('tanpa tangan'))
  const kedua = buatMasterPromptAffiliate({
    gaya: 'Produk Saja Tanpa Tangan', jumlah: 10, seed: 10,
    hookTerpakai: pertama.prompts.map((p) => p.hook), ...produk,
  })
  for (const p of kedua.prompts) assert.ok(!pertama.prompts.some((q) => q.hook === p.hook))
})
