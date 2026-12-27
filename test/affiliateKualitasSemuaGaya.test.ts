import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  buatMasterPromptAffiliate, validasiMasterPromptAffiliate,
  GAYA_MASTER_PROMPT_AFFILIATE,
} from '../shared/masterPromptAffiliate.ts'
import {
  targetKataNarasiAffiliate, deadlineUcapanAffiliate,
  KATA_PER_DETIK_NARASI_AFFILIATE, hitungKataAffiliate,
  validasiTemplateDialogAffiliate, dialogSederhanaAffiliate,
  gayaPovAffiliate, kataMinimumWajibAffiliate, ctaAffiliate,
} from '../shared/affiliatePov.ts'
import { promptKonsistensiAffiliate } from '../src/lib/affiliateAuto.ts'
import { promptKonsistensiAffiliateServer } from '../server/lib/affiliateBulkWorker.ts'
import { alasanTranskripAffiliate } from '../server/lib/affiliateNarasi.ts'

const produk = {
  varian: ['Kaos denim', 'Kaos abu abu'],
  namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
  deskripsiProduk: 'semi katun adem saku dada',
  kategoriProduk: 'fashion',
}
const DEADLINE_TULIS: Record<number, string> = { 5: '4,5', 10: '9,5', 15: '14,5' }

test('durasi: target kata muat kapasitas tempo x deadline semua durasi', () => {
  assert.equal(KATA_PER_DETIK_NARASI_AFFILIATE, 1.8)
  for (const durasi of [5, 10, 15]) {
    const { min, target, maks } = targetKataNarasiAffiliate(durasi)
    const kapasitas = deadlineUcapanAffiliate(durasi) * KATA_PER_DETIK_NARASI_AFFILIATE
    assert.ok(target <= kapasitas, `${durasi} dtk target ${target} > kapasitas ${kapasitas}`)
    assert.ok(min <= target && target <= maks)
  }
})

test('semua gaya x durasi: master 20 jadi, dialog pas durasi, lolos validator, transkrip sempurna diterima', () => {
  for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
    for (const durasi of [5, 10, 15]) {
      const hasil = buatMasterPromptAffiliate({ gaya, jumlah: 20, durasiDetik: durasi, ...produk })
      assert.equal(hasil.prompts.length, 20, `${gaya} ${durasi} dtk jumlah`)
      assert.equal(hasil.ringkasan.lolos, 20, `${gaya} ${durasi} dtk lolos master`)
      assert.equal(hasil.ringkasan.backgroundBeda, 20, `${gaya} ${durasi} dtk background beda`)
      const { maks } = targetKataNarasiAffiliate(durasi)
      for (const p of hasil.prompts) {
        const kata = hitungKataAffiliate(p.dialog)
        const kataMinimum = kataMinimumWajibAffiliate(produk.varian, durasi, p.cta)
        assert.ok(kata <= Math.max(maks, kataMinimum), `${gaya} ${durasi} dtk dialog ${kata} kata: ${p.dialog}`)
        assert.ok(p.dialog.endsWith(ctaAffiliate(durasi)), `${gaya} ${durasi} dtk CTA akhir`)
        assert.equal((p.dialog.match(/klik keranjang/gi) || []).length, 1, `${gaya} ${durasi} dtk CTA sekali`)
        assert.deepEqual(validasiMasterPromptAffiliate(p, produk.varian), [], `${gaya} ${durasi} dtk master`)
        assert.deepEqual(
          validasiTemplateDialogAffiliate({
            script: p.script, cta: p.cta, hook: p.hook, gaya,
            varian: produk.varian, durasiDetik: durasi,
            namaProduk: produk.namaProduk, deskripsiProduk: produk.deskripsiProduk,
            kategoriProduk: produk.kategoriProduk,
          }),
          [],
          `${gaya} ${durasi} dtk template: ${p.dialog}`,
        )
        assert.equal(
          alasanTranskripAffiliate(p.dialog, p.dialog, { ketat: true }),
          null,
          `${gaya} ${durasi} dtk transkrip sempurna ditolak: ${p.dialog}`,
        )
      }
    }
  }
})

test('semua gaya x durasi: prompt master/klien/bulk tempo+deadline sama, lipsync vs voiceover benar', () => {
  for (const gaya of GAYA_MASTER_PROMPT_AFFILIATE) {
    for (const durasi of [5, 10, 15]) {
      const mp = buatMasterPromptAffiliate({ gaya, jumlah: 1, durasiDetik: durasi, ...produk }).prompts[0]
      const opts = {
        videoPrompt: mp.prompt, script: mp.script, cta: mp.cta,
        durationSeconds: durasi, namaProduk: produk.namaProduk,
        deskripsiProduk: produk.deskripsiProduk, adaKarakter: true,
        adaProduk: true, jumlahFotoProduk: 2, latarSeed: 3,
        style: gaya, productVariants: produk.varian,
      }
      const klien = promptKonsistensiAffiliate(opts)
      const server = promptKonsistensiAffiliateServer(opts)
      assert.equal(klien, server, `${gaya} ${durasi} dtk paritas klien/bulk`)
      const tanpaOrang = gayaPovAffiliate(gaya) || gaya === 'Produk Saja Tanpa Tangan'
      for (const [nama, prompt] of [['master', mp.prompt], ['video', klien]] as const) {
        assert.match(prompt, /natural pace [0-9],[0-9] words\/second/, `${gaya} ${durasi} dtk ${nama} tempo`)
        assert.ok(
          prompt.includes(`last line ends at second ${DEADLINE_TULIS[durasi]}`),
          `${gaya} ${durasi} dtk ${nama} deadline`,
        )
        assert.equal(
          [...prompt.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' '), mp.dialog,
          `${gaya} ${durasi} dtk ${nama} baris dialog persis dialog`,
        )
        assert.ok(!/\bhalo\b/i.test(prompt), `${gaya} ${durasi} dtk ${nama} kata sapaan literal`)
        if (tanpaOrang) {
          assert.match(prompt, /voiceover|narator off-camera/i, `${gaya} ${durasi} dtk ${nama} voiceover`)
          assert.doesNotMatch(prompt, /bibir bergerak sinkron lip-sync|presenter mengucapkan dialog/i,
            `${gaya} ${durasi} dtk ${nama} tidak boleh menyuruh lipsync orang`)
          assert.doesNotMatch(prompt, /karakter persis foto referensi/i,
            `${gaya} ${durasi} dtk ${nama} konflik karakter`)
        } else {
          assert.match(prompt, /lip-sync/i, `${gaya} ${durasi} dtk ${nama} segel lipsync`)
          assert.match(prompt, /mulut terlihat|wajah.*besar/i, `${gaya} ${durasi} dtk ${nama} mulut terlihat`)
        }
      }
      // Staging khas gaya masuk prompt video (bukan prompt identik
      // antar gaya): gaya berorang biasa memakai kalimat staging
      // master, POV/berjalan/hanger/tanpa-tangan staging prompt-nya
      // sendiri yang setara.
      const kataStaging: Record<string, RegExp> = {
        'UGC Product': /pengguna asli/, 'Product Demo': /langkah demi langkah/,
        'Product Review': /mengulas produk/, 'Unboxing': /membuka paket/,
        'Unboxing POV': /paket tersegel/, 'Review POV': /mengangkatnya mendekati kamera/,
        'Pamer Varian Model Berjalan': /berjalan santai natural/,
        'Pamer Varian Pegang Hanger': /hanger kayu/,
        'Listicle': /gestur hitung jari/, 'Comparison': /membandingkan cara lama/,
        'Problem Solution': /masalah sehari-hari/, 'Storytelling': /bercerita pengalaman/,
        'Produk Saja Tanpa Tangan': /tanpa tangan dan tanpa orang/,
      }
      assert.match(klien, kataStaging[gaya], `${gaya} ${durasi} dtk staging gaya di prompt video`)
    }
  }
})

test('anomali contoh ditolak audit transkrip ketat dan validator script', () => {
  const script = 'Masih salah pilih Kaos denim buat harian? Bahan semi katun, terasa adem dipakai. Terus nah Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const dialog = `${script} ${cta}`
  const anomali: Array<[string, string]> = [
    ['sapaan awal', `Halo semuanya ${dialog}`],
    ['sapaan tengah', dialog.replace('Bahan', 'Halo bahan')],
    ['gibberish', dialog.replace('terasa adem', 'terasa blorple')],
    ['kata asing', dialog.replace('adem', 'checkout')],
    ['pengulangan berurutan', dialog.replace('adem dipakai', 'adem adem dipakai')],
    ['pengulangan frasa', dialog.replace('Terus nah', 'Terus nah terus nah')],
    ['CTA hilang', script],
    ['CTA dobel', `${dialog} ${cta}`],
    ['hook hilang', dialog.replace('Masih salah pilih Kaos denim buat harian? ', '')],
    ['ekor anomali', `${dialog} bahasa planet`],
    ['kata sulit', dialog.replace('terasa adem dipakai', 'merupakan pilihanmu sanggup')],
  ]
  for (const [nama, transkrip] of anomali) {
    assert.ok(alasanTranskripAffiliate(transkrip, dialog, { ketat: true }), `transkrip ${nama} harus ditolak`)
  }
  assert.equal(alasanTranskripAffiliate(dialog, dialog, { ketat: true }), null)
  // Nama varian "abu abu" sah berurutan, bukan pengulangan anomali.
  assert.equal(alasanTranskripAffiliate(dialog.replace('adem', 'adam'), dialog, { ketat: true }), null)

  const scriptAnomali: Array<[string, string]> = [
    ['kata sulit', 'Masih salah pilih Kaos denim buat harian? Merupakan pilihanmu sanggup sekali. Terus nah Kaos abu abu.'],
    ['gibberish', 'Masih salah pilih Kaos denim buat harian? Bahan blorple adem dipakai lama. Terus nah Kaos abu abu.'],
    ['sapaan tengah', 'Masih salah pilih Kaos denim buat harian? Halo bahan semi katun adem. Terus nah Kaos abu abu.'],
    ['pengulangan', 'Masih salah pilih Kaos denim buat harian? Bahan adem adem dipakai lama. Terus nah Kaos abu abu.'],
  ]
  for (const [nama, s] of scriptAnomali) {
    const salah = validasiTemplateDialogAffiliate({
      script: s, cta, varian: produk.varian, durasiDetik: 15,
      namaProduk: produk.namaProduk,
    })
    assert.ok(salah.length > 0, `script ${nama} harus ditolak validator`)
  }
})

test('retry anomali: dialog menyusut per tingkat (10/15 dtk), tidak membesar di 5 dtk', () => {
  for (const durasi of [5, 10, 15]) {
    const kata = [1, 2, 3].map((tingkat) => {
      const d = dialogSederhanaAffiliate({
        script: 'x', varian: produk.varian, durasiDetik: durasi, seed: 3,
        tingkat, namaProduk: produk.namaProduk,
        deskripsiProduk: produk.deskripsiProduk,
        kategoriProduk: produk.kategoriProduk, gaya: 'UGC Product',
      })
      assert.ok(`${d.script} ${d.cta}`.endsWith(ctaAffiliate(durasi)), `retry ${durasi} tingkat ${tingkat} CTA`)
      return hitungKataAffiliate(`${d.script} ${d.cta}`)
    })
    assert.ok(kata[1] <= kata[0] && kata[2] <= kata[1], `retry ${durasi} dtk menyusut: ${kata}`)
    if (durasi >= 10) assert.ok(kata[2] < kata[0], `retry ${durasi} dtk tingkat 3 lebih pendek: ${kata}`)
  }
})

test('CTA jalur satuan dan bulk mengikuti durasi (5 dtk CTA pendek)', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /let ctaAktif = ctaAffiliate\(durasiVideoAffiliate\(camp\?\.video_duration\)\)/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /ctaAktif = variant\.cta\?\.trim\(\) \? variant\.cta : ctaAffiliate\(durasiVarian\)/)
})
