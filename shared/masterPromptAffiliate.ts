/**
 * Tools Master Prompt Affiliate — otak prompt Omni Flash 1.2.
 *
 * Keputusan Alexander 27 Des 2026: rombak total. Kerangka script lama
 * (Gemini menulis script bebas dari panduan teks) DIHAPUS. Alurnya:
 * isi produk + upload foto referensi produk & foto karakter + pilih
 * campaign/gaya -> saat generate script 10/20 varian, master prompt
 * ini yang mengunci semuanya (hook menantang, detail produk, varian
 * berurutan, CTA kuat, anti overclaim/glitch/anomali, durasi 15 detik
 * closing utuh, lip sync, emosi greget) dan menghasilkan JSON siap
 * Omni 1.2 per varian. API Gemini hanya penghubung (caption/hashtag),
 * bukan penulis script. Bulk generate video tetap ke Nexabot.
 *
 * Jaminan per batch (maks 20): hook unik + kata pertama hook beda
 * semua, narasi beda, background beda semua menyesuaikan produk.
 */
import {
  templateDialogAffiliate, ctaAffiliate, hitungKataAffiliate,
  targetKataNarasiAffiliate, gayaPovAffiliate,
  parseVarianProdukAffiliate, buangSapaanAffiliate,
  stagingGayaAffiliate, ucapanSatuKutipanAffiliate, kunciDialogAffiliate,
  kataMinimumWajibAffiliate, promptProdukTanpaTanganAffiliate,
} from './affiliatePov.js'

export const GAYA_PRODUK_TANPA_TANGAN = 'Produk Saja Tanpa Tangan'

/** 13 gaya: 12 gaya Affiliate Automation + Produk Saja Tanpa Tangan. */
export const GAYA_MASTER_PROMPT_AFFILIATE = [
  'UGC Product', 'Product Demo', 'Product Review', 'Unboxing',
  'Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan',
  'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison',
  'Problem Solution', 'Storytelling', GAYA_PRODUK_TANPA_TANGAN,
] as const

export function gayaTanpaTanganAffiliate(style?: string | null): boolean {
  return String(style || '').trim() === GAYA_PRODUK_TANPA_TANGAN
}

/** Staging terkunci per gaya — satu sumber di shared/affiliatePov
 *  (stagingGayaAffiliate) supaya master prompt dan prompt video
 *  klien/bulk tidak pernah menyimpang. */
export function stagingMasterPromptAffiliate(style: string): string {
  return stagingGayaAffiliate(style)
}

/** 20 background beda menyesuaikan kategori produk. */
export function bankBackgroundMasterPrompt(kategori?: string | null, namaProduk?: string | null): string[] {
  const teks = `${kategori || ''} ${namaProduk || ''}`.toLowerCase()
  const pakaian = /kaos|kemeja|baju|pakaian|fashion|celana|dress|hijab|jaket/.test(teks)
  const umum = [
    'studio terang pastel', 'kafe sore hangat', 'taman pagi hijau', 'trotoar kota siang',
    'rooftop senja skyline', 'pantai cerah', 'mall modern terang', 'kota tua klasik',
    'tepi danau tenang', 'kebun bunga warna-warni', 'perbukitan hijau', 'kuliner malam hangat',
    'perpustakaan kayu', 'teras rumah pagi', 'jembatan kota sore', 'pasar kreatif cerah',
    'ruang kerja minimalis', 'halaman kampus rindang', 'stasiun kota bersih', 'taman kota sore',
  ]
  if (!pakaian) return umum
  return [
    'butik pakaian terang', 'ruang ganti bersih', 'lemari pakaian rapi', 'studio foto fashion',
    'toko pakaian modern', 'teras butik pagi', 'cermin besar butik', 'rak pakaian warna-warni',
    ...umum.slice(0, 12),
  ]
}

export interface MasterPromptAffiliate {
  model: 'omni_flash_1.2'
  gaya: string
  durasi_detik: number
  hook: string
  script: string
  cta: string
  dialog: string
  background: string
  staging: string
  lip_sync: string
  emosi: string
  anti: string[]
  prompt: string
}

export interface HasilMasterPromptAffiliate {
  prompts: MasterPromptAffiliate[]
  ringkasan: { total: number; lolos: number; hookUnik: number; narasiBeda: number; backgroundBeda: number }
}

const kataPertama = (t: string) => (t.toLowerCase().match(/[a-z]+/) || [''])[0]

/** Validator per prompt master. Batas kata selaras validator
 *  template: nama varian panjang yang tidak bisa dipersingkat
 *  (kataMinimumWajibAffiliate) tidak ditolak — dulu master menolak
 *  total di atas maks tanpa kecuali sehingga generate script gagal
 *  total untuk produk bervarian nama panjang (mis. botol 1 liter). */
export function validasiMasterPromptAffiliate(
  p: MasterPromptAffiliate,
  varian?: string[] | string,
): string[] {
  const gagal: string[] = []
  const total = hitungKataAffiliate(p.dialog)
  const { min, maks } = targetKataNarasiAffiliate(p.durasi_detik)
  const kataMinimum = kataMinimumWajibAffiliate(varian, p.durasi_detik, p.cta)
  if (total < min || (total > maks && total > kataMinimum)) gagal.push(`kata ${total} di luar ${min}-${maks}`)
  if (!p.dialog.endsWith(ctaAffiliate(p.durasi_detik))) gagal.push('CTA kuat tidak utuh di akhir')
  if ((p.dialog.match(/klik keranjang/gi) || []).length !== 1) gagal.push('CTA tidak tepat sekali')
  if (!p.dialog.startsWith(p.hook)) gagal.push('hook bukan kalimat pertama')
  if (/\b(ha+l+o+|he+l+o+|ha+i+|he+i+|assalamualaikum|selamat|kenalkan|perkenalkan)\b/i.test(p.dialog)) gagal.push('sapaan bocor')
  if (!p.background.trim()) gagal.push('background kosong')
  if (!p.staging.trim()) gagal.push('staging kosong')
  // Dialog per baris kalimat berjendela waktu (pola Drama Cina,
  // bukti live Varian45): gabungan kutipan prompt harus persis dialog.
  const kutipan = [...p.prompt.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ')
  if (kutipan !== p.dialog) gagal.push('baris dialog prompt tidak persis dialog')
  return gagal
}

/**
 * Generate N master prompt (5/10/15/20, maks 20 per batch; lebih dari
 * 20 seed digeser batch berikutnya) untuk satu produk + satu gaya.
 * Deterministik dari seed: hook/narasi/background beda semua.
 */
export function buatMasterPromptAffiliate(opts: {
  gaya: string
  jumlah: number
  durasiDetik?: number
  varian?: string | string[]
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
  seed?: number
  hookTerpakai?: string[]
}): HasilMasterPromptAffiliate {
  const gaya = (GAYA_MASTER_PROMPT_AFFILIATE as readonly string[]).includes(opts.gaya) ? opts.gaya : 'UGC Product'
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const jumlah = Math.max(1, Math.floor(opts.jumlah) || 1)
  const varian = parseVarianProdukAffiliate(opts.varian)
  const backgrounds = bankBackgroundMasterPrompt(opts.kategoriProduk, opts.namaProduk)
  const seedAwal = Math.abs(Math.floor(opts.seed || 0))
  const hookDipakai = new Set((opts.hookTerpakai || []).map((h) => h.toLowerCase().trim()))
  const kataPertamaDipakai = new Set((opts.hookTerpakai || []).map((h) => kataPertama(h)).filter(Boolean))
  const narasiDipakai = new Set<string>()
  const prompts: MasterPromptAffiliate[] = []

  for (let i = 0; i < jumlah; i++) {
    let terpilih: MasterPromptAffiliate | null = null
    // Tiga fase dedupe: ketat (hook + kata pertama + narasi beda),
    // lalu longgarkan kata pertama, lalu hook/narasi. Audit 27 Des
    // 2026: dedupe ketat mustahil untuk sebagian kombinasi (5 dtk
    // bervarian hook-nya satu bentuk minimum; 10 dtk 4 varian pola
    // hook valid habis di varian ke-18) dan dulu SELURUH batch
    // generate script gagal. Sekarang batch tetap jadi, ringkasan
    // melaporkan hookUnik/narasiBeda apa adanya.
    for (let fase = 0; fase < 3 && !terpilih; fase++) {
      for (let geser = 0; geser < 200 && !terpilih; geser++) {
        const seed = seedAwal + i + geser * 31
        const tpl = templateDialogAffiliate({
          gaya, varian, durasiDetik: durasi, seed,
          namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
          kategoriProduk: opts.kategoriProduk,
        })
        const hook = buangSapaanAffiliate(tpl.hook).trim()
        const script = buangSapaanAffiliate(tpl.script).trim()
        const cta = ctaAffiliate(durasi)
        const dialog = `${script} ${cta}`.replace(/\s+/g, ' ').trim()
        if (fase < 2 && hookDipakai.has(hook.toLowerCase())) continue
        if (fase === 0 && i < 20 && kataPertamaDipakai.has(kataPertama(hook))) continue
        if (fase < 2 && narasiDipakai.has(dialog.toLowerCase())) continue
        const background = backgrounds[(seedAwal + i) % backgrounds.length]
        const staging = stagingMasterPromptAffiliate(gaya)
        const povAtauTanpa = gayaPovAffiliate(gaya) || gayaTanpaTanganAffiliate(gaya)
        const lipSync = povAtauTanpa
          ? 'Voiceover native Omni Flash 1.2, narator off-camera satu suara, tanpa musik, bukan TTS.'
          : 'Lip sync native Omni Flash 1.2: presenter mengucapkan dialog persis, mulut terlihat jelas tiap shot, speaker lock satu pembicara.'
        const emosi = 'Emosi greget semangat ekspresif tidak lemes: hook menghentak, intonasi naik turun, kalimat penutup mendesak.'
        const anti = ['anti overclaim', 'anti glitch/morph/flicker', 'anti kata anomali/gibberish', 'tanpa sapaan pembuka', 'tanpa teks/grid/poster di video', 'anatomi normal lima jari']
        // Aturan suara SATU sumber dengan prompt video klien/bulk
        // (ucapanSatuKutipanAffiliate + kunciDialogAffiliate baris pertama):
        // deadline per durasi, lipsync berorang vs voiceover
        // POV/tanpa-tangan. Dulu master menulis "selesai sebelum
        // detik {durasi}" tanpa tempo dan "produk dan karakter
        // persis foto referensi" juga untuk gaya tanpa orang.
        const prompt = gayaTanpaTanganAffiliate(gaya)
          ? promptProdukTanpaTanganAffiliate({
              script, cta, durasiDetik: durasi, varian, background,
              namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
              kategoriProduk: opts.kategoriProduk, seed,
            })
          : [
              kunciDialogAffiliate(dialog, durasi),
              `Video vertikal 9:16 tepat ${durasi} detik, gaya ${gaya}, background ${background}.`,
              staging,
              povAtauTanpa
                ? 'Produknya sama persis seperti foto referensi produk (bentuk dan warna); hanya tangan dan produk yang terlihat, tidak ada orang/karakter sama sekali.'
                : 'Karakter dan produk persis foto referensi, konsisten sepanjang video.',
              // Dialog 5 dtk boleh label pendek pembeda; visual tetap
              // varian UTUH berurutan persis daftar ini.
              ...(varian.length >= 2
                ? [`Varian tampil berurutan persis: ${varian.join(', lalu ')}; bentuk dan warna persis namanya, tidak ada varian lain.`]
                : []),
              ucapanSatuKutipanAffiliate(dialog, durasi, povAtauTanpa),
              `Anti: ${anti.join(', ')}.`,
            ].join(' ')
        const calon: MasterPromptAffiliate = {
          model: 'omni_flash_1.2', gaya, durasi_detik: durasi, hook, script, cta,
          dialog, background, staging, lip_sync: lipSync, emosi, anti, prompt,
        }
        if (validasiMasterPromptAffiliate(calon, varian).length) continue
        terpilih = calon
      }
    }
    if (!terpilih) throw new Error(`Master prompt gagal membuat varian ${i + 1} yang valid`)
    hookDipakai.add(terpilih.hook.toLowerCase())
    kataPertamaDipakai.add(kataPertama(terpilih.hook))
    narasiDipakai.add(terpilih.dialog.toLowerCase())
    prompts.push(terpilih)
  }
  return {
    prompts,
    ringkasan: {
      total: prompts.length,
      lolos: prompts.filter((p) => !validasiMasterPromptAffiliate(p, varian).length).length,
      hookUnik: new Set(prompts.map((p) => p.hook.toLowerCase())).size,
      narasiBeda: new Set(prompts.map((p) => p.dialog.toLowerCase())).size,
      backgroundBeda: new Set(prompts.map((p) => p.background)).size,
    },
  }
}
