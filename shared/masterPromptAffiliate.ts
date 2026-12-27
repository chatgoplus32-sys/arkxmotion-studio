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
  targetKataNarasiAffiliate, gayaPovAffiliate, gayaBerjalanAffiliate,
  gayaHangerAffiliate, parseVarianProdukAffiliate, buangSapaanAffiliate,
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

/** Staging terkunci per gaya — visual produk/karakter referensi. */
export function stagingMasterPromptAffiliate(style: string): string {
  if (gayaTanpaTanganAffiliate(style)) return 'Produk saja tanpa tangan dan tanpa orang: produk dari foto referensi tampil besar di tengah, kamera bergerak pelan mengelilingi produk, varian berganti satu per satu di tempat yang sama, tidak ada tangan, wajah, atau badan sama sekali.'
  if (gayaPovAffiliate(style)) return 'POV tangan saja tanpa wajah: kamera mata pemilik tangan melihat ke bawah, hanya dua tangan dan produk dari foto referensi, tanpa orang/wajah/badan/grid/poster.'
  if (gayaHangerAffiliate(style)) return 'Presenter dari foto karakter berjalan sambil mengangkat pakaian tiap varian di hanger kayu, pakaian tergantung bukan dipakai, fase CTA dua hanger kiri-kanan sampai frame terakhir, outfit presenter tetap.'
  if (gayaBerjalanAffiliate(style)) return 'Model dari foto karakter berjalan natural multi-scene angle depan/samping/tiga perempat, outfit berganti persis per varian, mulut terlihat berbicara, tidak membelakangi kamera.'
  const peta: Record<string, string> = {
    'UGC Product': 'Presenter dari foto karakter bicara santai ala pengguna asli ke kamera sambil memegang produk di samping wajah.',
    'Product Demo': 'Presenter memperagakan cara pakai produk langkah demi langkah, produk besar terbaca, wajah tetap terlihat berbicara.',
    'Product Review': 'Presenter mengulas produk dari dekat, memutar produk menunjukkan detail, wajah besar berbicara ke kamera.',
    'Unboxing': 'Presenter membuka paket di depan kamera, reaksi pertama, lalu menunjukkan produk dari foto referensi.',
    'Listicle': 'Presenter menyebut poin keunggulan satu per satu dengan gestur hitung jari, produk ditunjukkan tiap poin.',
    'Comparison': 'Presenter membandingkan cara lama vs produk ini, produk selalu jadi fokus akhir tiap beat.',
    'Problem Solution': 'Presenter menunjukkan masalah sehari-hari lalu produk sebagai solusi, ekspresi berubah lega semangat.',
    'Storytelling': 'Presenter bercerita pengalaman memakai produk, adegan mengalir situasi-konflik-produk-akhir senang.',
  }
  return peta[style] || 'Presenter dari foto karakter berbicara ke kamera sambil menunjukkan produk dari foto referensi tanpa menutupi mulut.'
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

/** Validator 8 cek per prompt master. */
export function validasiMasterPromptAffiliate(p: MasterPromptAffiliate): string[] {
  const gagal: string[] = []
  const total = hitungKataAffiliate(p.dialog)
  const { min, maks } = targetKataNarasiAffiliate(p.durasi_detik)
  if (total < min || total > maks) gagal.push(`kata ${total} di luar ${min}-${maks}`)
  if (!p.dialog.endsWith(ctaAffiliate(p.durasi_detik))) gagal.push('CTA kuat tidak utuh di akhir')
  if ((p.dialog.match(/klik keranjang/gi) || []).length !== 1) gagal.push('CTA tidak tepat sekali')
  if (!p.dialog.startsWith(p.hook)) gagal.push('hook bukan kalimat pertama')
  if (/\b(halo|hallo|helo|hello|hai)\b/i.test(p.dialog)) gagal.push('sapaan bocor')
  if (!p.background.trim()) gagal.push('background kosong')
  if (!p.staging.trim()) gagal.push('staging kosong')
  if (!p.prompt.includes(`"${p.dialog}"`)) gagal.push('dialog bukan satu kutipan utuh di prompt')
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
  const kataPertamaDipakai = new Set<string>()
  const narasiDipakai = new Set<string>()
  const prompts: MasterPromptAffiliate[] = []

  for (let i = 0; i < jumlah; i++) {
    let terpilih: MasterPromptAffiliate | null = null
    // Geser seed sampai hook/kata pertama/narasi benar-benar beda.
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
      if (hookDipakai.has(hook.toLowerCase())) continue
      if (i < 20 && kataPertamaDipakai.has(kataPertama(hook))) continue
      if (narasiDipakai.has(dialog.toLowerCase())) continue
      const background = backgrounds[(seedAwal + i) % backgrounds.length]
      const staging = stagingMasterPromptAffiliate(gaya)
      const povAtauTanpa = gayaPovAffiliate(gaya) || gayaTanpaTanganAffiliate(gaya)
      const lipSync = povAtauTanpa
        ? 'Voiceover native Omni Flash 1.2, narator off-camera satu suara, tanpa musik, bukan TTS.'
        : 'Lip sync native Omni Flash 1.2: presenter mengucapkan dialog persis, mulut terlihat jelas tiap shot, speaker lock satu pembicara.'
      const emosi = 'Emosi greget semangat ekspresif tidak lemes: hook menghentak, intonasi naik turun, CTA mendesak.'
      const anti = ['anti overclaim', 'anti glitch/morph/flicker', 'anti kata anomali/gibberish', 'tanpa sapaan pembuka', 'tanpa teks/grid/poster di video', 'anatomi normal lima jari']
      const prompt = [
        `Video vertikal 9:16 tepat ${durasi} detik, gaya ${gaya}, background ${background}.`,
        staging,
        `Produk dan karakter persis foto referensi, konsisten sepanjang video.`,
        `ATURAN SUARA PALING KERAS: dilarang sapaan pembuka apa pun; suara pertama wajib langsung kata pertama hook. ${lipSync} ${emosi}`,
        `Dialog persis satu kutipan utuh, mulai detik 0, selesai sebelum detik ${durasi} lalu hening, closing utuh tidak terpotong: "${dialog}"`,
        `Anti: ${anti.join(', ')}.`,
      ].join(' ')
      const calon: MasterPromptAffiliate = {
        model: 'omni_flash_1.2', gaya, durasi_detik: durasi, hook, script, cta,
        dialog, background, staging, lip_sync: lipSync, emosi, anti, prompt,
      }
      if (validasiMasterPromptAffiliate(calon).length) continue
      terpilih = calon
    }
    if (!terpilih) throw new Error(`Master prompt gagal membuat varian ${i + 1} yang valid dan beda`)
    hookDipakai.add(terpilih.hook.toLowerCase())
    kataPertamaDipakai.add(kataPertama(terpilih.hook))
    narasiDipakai.add(terpilih.dialog.toLowerCase())
    prompts.push(terpilih)
  }
  return {
    prompts,
    ringkasan: {
      total: prompts.length,
      lolos: prompts.filter((p) => !validasiMasterPromptAffiliate(p).length).length,
      hookUnik: new Set(prompts.map((p) => p.hook.toLowerCase())).size,
      narasiBeda: new Set(prompts.map((p) => p.dialog.toLowerCase())).size,
      backgroundBeda: new Set(prompts.map((p) => p.background)).size,
    },
  }
}
