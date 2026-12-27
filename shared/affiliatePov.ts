// Gaya konten POV Affiliate Automation: unboxing/review sudut pandang orang
// pertama — hanya tangan yang terlihat, tanpa wajah/orang. Dipakai bersama
// client (src/lib/affiliateAuto.ts) dan server (affiliateBulkWorker) supaya
// prompt satuan dan bulk tidak pernah meleset.

/**
 * CTA wajib semua gaya affiliate. Bukti uji live Hanger 27 Des 2026:
 * script 9 kata tersimpan dengan CTA kosong (UI hanya placeholder),
 * sehingga dialog prompt tidak memuat CTA. CTA tidak boleh bergantung
 * field AI/manual: kosong/salah selalu dinormalisasi ke frasa ini.
 */
export const CTA_WAJIB_AFFILIATE = 'Klik keranjang sekarang jangan sampai habis.'
/** CTA per durasi: 5 detik dipadatkan supaya tempo tetap natural. */
export function ctaAffiliate(durasiDetik?: number): string {
  return Number(durasiDetik) === 5 ? 'Klik keranjang sekarang!' : CTA_WAJIB_AFFILIATE
}

export const GAYA_UNBOXING_POV = 'Unboxing POV'
export const GAYA_REVIEW_POV = 'Review POV'
export const GAYA_POV_AFFILIATE = [GAYA_UNBOXING_POV, GAYA_REVIEW_POV] as const

/** Apakah gaya campaign adalah POV (tangan saja, tanpa orang terlihat)? */
export function gayaPovAffiliate(style?: string | null): boolean {
  return (GAYA_POV_AFFILIATE as readonly string[]).includes(String(style || '').trim())
}

/** Gaya model berjalan (catwalk santai) sambil outfit berganti tiap varian. */
export const GAYA_PAMER_VARIAN_BERJALAN = 'Pamer Varian Model Berjalan'

export function gayaBerjalanAffiliate(style?: string | null): boolean {
  return String(style || '').trim() === GAYA_PAMER_VARIAN_BERJALAN
}

/**
 * Gaya pamer varian pegang hanger (contoh video Citra 24 Des 2026):
 * presenter yang sama bicara ke kamera sambil mengangkat pakaian tiap
 * varian di hanger kayu ke depan dada, menukar hanger per varian, lalu
 * memegang dua hanger kiri-kanan untuk membandingkan sambil CTA.
 * Outfit presenter sendiri tidak ikut berganti.
 */
export const GAYA_PAMER_VARIAN_HANGER = 'Pamer Varian Pegang Hanger'

export function gayaHangerAffiliate(style?: string | null): boolean {
  return String(style || '').trim() === GAYA_PAMER_VARIAN_HANGER
}

/**
 * Blok lip-sync PEMBUKA prompt gaya berorang — ditaruh paling awal supaya
 * mengalahkan staging apa pun sesudahnya (termasuk video_prompt dari AI
 * penulis script). Bukti live 24 Des 2026: model berjalan full-body
 * catwalk + pose senyum membuat mulut diam tertutup di semua frame,
 * narasi terdengar voiceover. Wajah harus BESAR di frame dan model
 * BERBICARA ke kamera, bukan berpose.
 */
export function stagingLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean; hanger?: boolean }): string {
  const inti = 'She SPEAKS directly to the camera for the WHOLE video: her mouth opens and closes clearly, articulating every syllable in natural lip-sync from the very first second until the final spoken word ends. '
    + 'Her face stays turned toward the camera and her mouth stays clearly visible and uncovered the whole time. '
    + 'STRICTLY NO silent posing: never a closed-mouth smile, never a still/frozen mouth, never looking away from the camera for more than a brief glance, never turning her back to the camera. '
    // Bukti live 24 Des 2026 (15:12 WIB): blok lip-sync yang "mengalahkan
    // staging lain" membuat lip-sync lulus TAPI outfit tidak berganti,
    // latar tetap, jalan tidak terbukti. Saat pamer varian, semua unsur
    // setara wajib — tidak ada yang boleh menenggelamkan yang lain.
    + (opts?.pamerVarian
      ? 'EQUAL PRIORITY, NOTHING CANCELS ANYTHING: lip-sync talking, '
        + (opts?.berjalan ? 'slow walking toward the camera, ' : '')
        + 'the outfit/product variant changing at every segment hard cut, and the background changing at every segment are ALL mandatory at the same time. She keeps talking with moving lips WHILE wearing each segment\'s exact variant outfit in that segment\'s different background — never sacrifice the variant outfit/background changes for the talking, and never sacrifice the talking for the outfit changes.'
      : 'This talking-to-camera lip-sync framing overrides any conflicting staging described later in this prompt.')
  return opts?.berjalan
    ? 'TALKING WALKING MODEL — LIP-SYNC FIRST: MEDIUM SHOT framed from the waist up, her face LARGE and clearly visible in the upper half of the frame. '
      + 'She walks SLOWLY toward the camera while talking, like a creator filming herself presenting outfits — NOT a distant fashion runway. '
      + inti + ' '
      + 'NEVER a full-body head-to-toe shot, never a far/wide shot where her face is small, never a runway pose or spin that hides her mouth. '
      + 'The outfit from the waist up stays large, sharp, and clearly readable while she walks and talks.'
    : 'TALKING PRESENTER — LIP-SYNC FIRST: MEDIUM SHOT framed from the waist up (or closer), her face LARGE and clearly visible in the frame. '
      + 'She presents the product beside her face/body without ever covering her mouth, like a creator filming a talking review. '
      + inti + ' '
      + 'NEVER a far full-body shot where her face is small, never silent b-roll of the product while she is off-screen, never a beauty pose instead of talking.'
}

/**
 * Aturan lip-sync PENUTUP prompt (pengulangan di akhir, paling diingat
 * model bersama SAY EXACTLY THIS). Pasangan stagingLipSyncAffiliate.
 */
export function aturanLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean; hanger?: boolean }): string {
  return 'LIP-SYNC IS MANDATORY: '
    + (opts?.berjalan
      ? 'in the waist-up medium shot she keeps walking slowly toward the camera, face large and facing the camera, '
      : 'in the waist-up medium shot she keeps facing the camera holding/showing the product, ')
    + 'and her mouth opens and closes clearly articulating every syllable of these lines in natural lip-sync from the first second until the final sentence finishes — never a closed-mouth smile, never a still mouth while the narration plays, never turning away from the camera. '
    + (opts?.pamerVarian
      ? 'AND THE SEGMENT TIMELINE IS EQUALLY MANDATORY: at every segment hard cut her outfit/product variant AND her background visibly change to that segment\'s exact variant and setting while she keeps talking'
        + (opts?.berjalan ? ' and walking' : '')
        + ' — never one same neutral outfit or one same background for the whole video. '
      : '')
}

/**
 * Blok staging model berjalan: jalan pelan ke arah kamera medium shot
 * pinggang ke atas sambil BERBICARA (lip-sync), outfit berganti tiap
 * varian, wajah sama konsisten, suasana berganti. Bukan catwalk
 * full-body: bukti live 24 Des 2026 framing jauh + pose senyum membuat
 * mulut diam, narasi terdengar voiceover.
 */
export function stagingBerjalanAffiliate(adaVarian = true): string {
  return [
    'WALKING MODEL SHOWCASE: the same model walks SLOWLY toward the camera in a MEDIUM SHOT framed from the waist up — her face large and clearly visible, facing the camera and TALKING to the camera the whole time, with at most a brief slight shoulder angle that still keeps her face and moving mouth fully visible. '
    + 'The walking must be VISIBLE in the waist-up framing: natural slow steps with a gentle body/shoulder sway, arms swinging slightly, and the background scenery clearly moving past her as she advances — never standing still talking in one spot. '
    + 'Her face, hairstyle, and identity stay EXACTLY the same in every segment'
    + (adaVarian
      ? '; only the outfit/product variant and the setting change. '
        + 'Follow the MANDATORY SEGMENT TIMELINE below exactly: each variant gets its own timed walking-and-talking segment, then a clean hard cut to the next segment where BOTH the outfit and the setting/background visibly change. Walking, lip-sync talking, outfit change, and background change are all equally mandatory — none may be dropped. '
      : '; she wears the same outfit for the whole walk in one consistent setting. ')
    + 'The outfit/product stays large, sharp, and clearly readable while she walks; the camera tracks backward smoothly keeping the waist-up framing — never a distant full-body runway shot, never a spin/turn that hides her face or mouth, never a closed-mouth smile pose.',
  ].join('\n')
}

/**
 * Blok staging POV untuk prompt video (bahasa Inggris, seperti prompt lain).
 * Kamera orang pertama melihat ke bawah; hanya tangan + lengan bawah yang
 * masuk frame; produk fokus utama. Aksi menyesuaikan unboxing vs review.
 */
// 12 latar POV beda KATEGORI lokasi+suasana/cahaya (bukan hanya ganti
// warna meja): seed berurutan = kategori latar selalu beda, jadi 10
// generate berurutan background-nya tidak mirip satu sama lain.
const LATAR_POV_AFFILIATE = [
  'meja kayu terang dekat jendela cahaya pagi',
  'meja marmer putih kafe siang hari',
  'permukaan beton abu studio cahaya dingin',
  'tikar anyaman di teras taman hijau',
  'meja dapur ubin hijau mint terang',
  'permukaan linen krem ruang tamu hangat',
  'meja kerja biru pastel berlatar rak buram',
  'alas terakota balkon cahaya senja keemasan',
  'meja kaca dek pantai berlatar laut buram',
  'permukaan hitam elegan sorot cahaya hangat',
  'meja merah muda pastel studio cahaya lembut',
  'meja bambu pondok tepi danau pagi berkabut tipis',
]

export function stagingPovAffiliate(style?: string | null, latarSeed?: number): string {
  const latarPov = LATAR_POV_AFFILIATE[Math.abs(Math.floor(latarSeed || 0)) % LATAR_POV_AFFILIATE.length]
  const review = String(style || '').trim() === GAYA_REVIEW_POV
  // Revisi 25 Des 2026 (hasil POV user): frame pertama menampilkan
  // grid/poster referensi dan kamera statis top-down monoton. Pola
  // baru: frame pertama langsung adegan nyata tangan+produk, kamera
  // dinamis multi-angle dengan potongan shot tiap 2-3 detik.
  const urutan = review
    ? 'SHOT SEQUENCE (cut every 2-3 seconds, new angle and distance each shot): '
      + '(1) 45-degree side angle, camera dollies in as both hands slide the product into frame and lift it toward the lens; '
      + '(2) top-down flat lay, hands unfold/open the product fully and smooth it out; '
      + '(3) low side close-up, camera arcs slowly left-to-right while one hand rotates the product showing its side profile and thickness; '
      + '(4) macro push-in on the key detail (texture, stitching, buttons, pocket, cuff or label area) as a fingertip traces and taps it, then pinches and gently stretches the material; '
      + '(5) three-quarter angle from the opposite side, hands flip the product over and demonstrate its use; '
      + '(6) final hero shot, camera pulls back and tilts slightly as both hands present the product centered and give it a light tap. '
    : 'SHOT SEQUENCE (cut every 2-3 seconds, new angle and distance each shot): '
      + '(1) 45-degree side angle, camera dollies in as both hands place the sealed package into frame and tap it; '
      + '(2) top-down flat lay, hands peel the seal and open the package step by step; '
      + '(3) low side close-up, camera arcs slowly while the hands lift the product out for the first reveal toward the lens; '
      + '(4) macro push-in on the key detail (texture, stitching, buttons, pocket, cuff or label area) as a fingertip traces it and pinches the material; '
      + '(5) three-quarter angle from the opposite side, hands rotate and flip the product showing every side; '
      + '(6) final hero shot, camera pulls back as both hands present the product centered beside its opened packaging. '
  return [
    'VISUAL LOCK — HANDS AND PRODUCT ONLY: every frame contains ONLY a tabletop surface, two hands, and the product. There is NO person in this video: no face, no head, no body, no presenter, no model wearing the product. The garment lies flat on the table or is held up by the hands with empty sleeves — it is never worn by anyone. The camera is the hands owner\'s own eyes looking down. '    + 'FIRST FRAME RULE: the video opens directly on the real scene — hands and the real product on the surface, already moving. '
    + 'STRICTLY NEVER show the reference image itself: no grid, panel, storyboard, poster, banner, collage, split-screen, infographic, icons, or headline text at the start or anywhere in the video. '
    + 'Reference images are ONLY for the product shape and color; never reproduce their layout, background, text, or graphics.\n'
    + `POV SHOT (first-person view): the camera is the creator's own eyes looking at ${latarPov} where the product sits. `
    + 'ONLY the creator\'s two hands (and forearms if needed) enter the frame, with natural relaxed hand movements. '
    + urutan
    + 'Camera work is dynamic and alive the whole time: smooth handheld micro-movement, dolly-in, arc/orbit, pan, tilt, macro push-in and pull-back — NEVER one static top-down shot for the whole video, never a frozen product on a table. The hands are visible holding or touching the product in EVERY shot; the product never floats by itself, never sits on a display podium, and there is never a shopping-cart icon, price tag, headline, or advertising poster layout. '
    + 'The product is the main focus and stays large, sharp, and clearly readable in the center of the frame the whole time. '
    + 'Bright clean lighting typical of affiliate product videos, tidy uncluttered background.',
    'STRICTLY NO person visible: no face, no head, no body, no torso, no legs, no other people, and no mirror or reflective surface showing a face. '
    + 'Nobody looks at or talks to the camera — the hands and the product are the only subjects. The Indonesian voiceover quoted once above is generated by you directly in this video\'s audio track, starting at second 0 — a music-only or silent audio track is a failure. '
    + 'The video itself is ONE full-screen scene at a time from the first frame: strictly NO grid, panel, storyboard, collage, or split-screen layout visible in the video (any reference grid/panels are only a reference, never shown).',
  ].join('\n')
}

/** Maks varian produk per campaign (warna/tipe) — cukup terbaca dalam 15 dtk. */
export const MAKS_VARIAN_PRODUK_AFFILIATE = 8

/**
 * Rapikan daftar varian produk dari input apa pun (array baris UI, teks
 * per-baris/koma dari DB/API): trim, buang kosong, dedupe (case-insensitive),
 * tiap varian maks 60 karakter, total maks MAKS_VARIAN_PRODUK_AFFILIATE.
 * Kosong = tidak ada menu varian (perilaku lama).
 */
export function parseVarianProdukAffiliate(input?: string | string[] | null): string[] {
  const mentah = Array.isArray(input) ? input : String(input || '').split(/[\n,;]+/)
  const hasil: string[] = []
  const terlihat = new Set<string>()
  for (const item of mentah) {
    const nama = String(item || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!nama || terlihat.has(nama.toLowerCase())) continue
    terlihat.add(nama.toLowerCase())
    hasil.push(nama)
    if (hasil.length >= MAKS_VARIAN_PRODUK_AFFILIATE) break
  }
  return hasil
}

/**
 * Label pendek pembeda varian untuk dialog 5 detik: token yang
 * MEMBEDAKAN antar nama varian, membuang awalan/akhiran kata yang
 * sama persis di semua nama ("Kaos denim"/"Kaos abu abu" -> "denim"/
 * "abu abu"; "Kemeja Biru Muda"/"Kemeja Biru Tua" -> "Muda"/"Tua").
 * Uji live 27 Des 2026: nama utuh multi-kata memakan anggaran 5 dtk
 * sehingga hook unik hanya 2/20; label pendek mengembalikan ruang
 * pola hook tanpa menaikkan tempo. Prompt visual tetap menyebut
 * varian utuh berurutan — label hanya untuk ucapan.
 * Null bila pembeda tidak ada/ambigu (nama sama, label kosong,
 * label tidak unik, atau satu label awalan label lain) — pemanggil
 * fallback nama utuh, tidak menebak.
 */
export function labelVarianPendekAffiliate(varianInput?: string[] | string | null): string[] | null {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return null
  const token = varian.map((v) => v.split(/\s+/).filter(Boolean))
  if (token.some((t) => !t.length)) return null
  let awalan = 0
  while (token.every((t) => t.length - awalan > 1)
    && token.every((t) => t[awalan].toLowerCase() === token[0][awalan].toLowerCase())) awalan++
  let akhiran = 0
  while (token.every((t) => t.length - awalan - akhiran > 1)
    && token.every((t) => t[t.length - 1 - akhiran].toLowerCase() === token[0][token[0].length - 1 - akhiran].toLowerCase())) akhiran++
  const label = token.map((t) => {
    let potong = t.slice(awalan, t.length - akhiran)
    // Label angka polos ("1"/"2" dari "Botol 1 liter"/"Botol 2
    // liter") rawan bunyi anomali diucapkan: kembalikan satu kata
    // akhiran bersama supaya labelnya kata utuh ("1 liter").
    if (potong.every((k) => /^\d+$/.test(k)) && akhiran > 0) {
      potong = [...potong, t[t.length - akhiran]]
    }
    return potong.join(' ')
  })
  const rendah = label.map((l) => l.toLowerCase())
  if (rendah.some((l) => !l)) return null
  if (new Set(rendah).size !== rendah.length) return null
  // Ambigu: label satu adalah awalan kata label lain ("abu" vs
  // "abu abu") membuat sebutan tidak membedakan secara tegas.
  for (let i = 0; i < rendah.length; i++) {
    for (let j = 0; j < rendah.length; j++) {
      if (i !== j && rendah[j].startsWith(`${rendah[i]} `)) return null
    }
  }
  return label
}

/**
 * Background master per varian disimpan di field outfit dengan awalan
 * "Latar: " (terlihat di UI, tanpa kolom DB baru). Helper ini membaca
 * kembali background itu; outfit pakaian biasa mengembalikan null.
 */
export function backgroundDariOutfitAffiliate(outfit?: string | null): string | null {
  const cocok = String(outfit || '').trim().match(/^latar\s*:\s*(.+)$/i)
  const latar = cocok ? bersihkanKutipanAffiliate(cocok[1]).slice(0, 120).trim() : ''
  return latar || null
}

/**
 * Background varian lama yang hanya tersimpan di dalam video_prompt
 * master ("..., background kafe sore hangat. ..."): dibaca kembali
 * supaya prompt video benar-benar memakainya, bukan mengabaikannya.
 */
export function backgroundDariVideoPromptAffiliate(videoPrompt?: string | null): string | null {
  const cocok = String(videoPrompt || '').match(/background\s+([^.,"]{3,80})[.,]/i)
  const latar = cocok ? bersihkanKutipanAffiliate(cocok[1]).trim() : ''
  return latar || null
}

/** Maks foto produk referensi per produk (di luar foto karakter): foto
 *  ke-1..3 mengikuti urutan varian warna/tipe untuk gaya pamer varian dan
 *  POV. Karakter + 3 foto produk = 4 media, masih di bawah batas
 *  Ingredients to Video (5 gambar). */
export const MAKS_FOTO_PRODUK_AFFILIATE = 3

/**
 * Rapikan daftar URL foto produk dari input apa pun (array dari UI/API,
 * string JSON array dari kolom DB, atau satu URL tunggal lama): trim,
 * buang kosong, dedupe persis, total maks MAKS_FOTO_PRODUK_AFFILIATE.
 * Validasi skema URL (https) adalah tugas route; helper ini hanya
 * menormalisasi bentuknya supaya jalur klien & worker selalu membaca
 * daftar yang sama.
 */
export function parseFotoProdukAffiliate(input?: string | string[] | null): string[] {
  let mentah: unknown[] = []
  if (Array.isArray(input)) {
    mentah = input
  } else if (typeof input === 'string' && input.trim()) {
    const teks = input.trim()
    let jsonValid = false
    if (teks.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(teks)
        if (Array.isArray(parsed)) { mentah = parsed; jsonValid = true }
      } catch { /* bukan JSON valid — diperlakukan sebagai satu URL di bawah */ }
    }
    // String JSON array kosong ('[]' dari produk tanpa foto) adalah daftar
    // kosong yang sah — jangan diperlakukan sebagai URL harfiah.
    if (!jsonValid && !mentah.length) mentah = [teks]
  }
  const hasil: string[] = []
  const terlihat = new Set<string>()
  for (const item of mentah) {
    const url = String(item || '').trim()
    if (!url || terlihat.has(url)) continue
    terlihat.add(url)
    hasil.push(url)
    if (hasil.length >= MAKS_FOTO_PRODUK_AFFILIATE) break
  }
  return hasil
}

/**
 * Tempo ucapan affiliate NYATA Omni terukur dari bukti live 25 Des 2026
 * (bahan storyboard Rivilla navy/maroon/mint): script 15 kata total
 * memberi ruang improvisasi — Omni mengucapkan ±30 kata (Berjalan) dan
 * ±33 kata (Hanger) dalam 15 dtk, mulai sapaan generik "Halo...",
 * hook tidak terucap, CTA script hilang, selesai mepet akhir. Jadi
 * tempo bicara natural Omni ±2 kata/detik, BUKAN 1,3 (asumsi lama
 * membuat script terlalu pendek dan model mengisi sendiri).
 * SATU sumber tempo untuk semua jalur (master prompt, prompt klien,
 * bulk server, panduan, estimasi UI): tempo efektif 1,8 kata/detik
 * (termasuk jeda antar kalimat), deadline ucapan 4,5/9/14 detik.
 * Kapasitas deadline x 1,8 = 8,1/16,2/25,2 kata — target kata di
 * bawah TIDAK boleh melebihi kapasitas itu. Audit 27 Des 2026:
 * target lama 5 dtk 10 kata + prompt "tempo 1,7 selesai detik 4,5"
 * mustahil dipenuhi bersamaan (10 kata @1,7 = 5,9 dtk > video 5 dtk)
 * sehingga model ngebut (anomali/lipsync rusak) atau CTA terpotong.
 */
export const KATA_PER_DETIK_NARASI_AFFILIATE = 1.8

export function deadlineUcapanAffiliate(durasiDetik?: number): number {
  const d = Number(durasiDetik)
  if (d === 5) return 4.5
  if (d === 10) return 9
  return 14
}

export interface TargetKataNarasiAffiliate {
  min: number
  target: number
  maks: number
}

export function targetKataNarasiAffiliate(durasiDetik: number): TargetKataNarasiAffiliate {
  const d = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const peta: Record<number, TargetKataNarasiAffiliate> = {
    // Selaras kapasitas deadline x tempo 1,8 kata/detik (lihat
    // KATA_PER_DETIK_NARASI_AFFILIATE): 5 dtk target 8 (maks 9 hanya
    // untuk nama varian yang tidak bisa dipersingkat), 10 dtk target
    // 16, 15 dtk target 24 — struktur hook+detail+varian+CTA tetap,
    // tanpa memaksa tempo di atas yang terukur.
    5: { min: 7, target: 8, maks: 9 },
    10: { min: 14, target: 16, maks: 17 },
    15: { min: 22, target: 24, maks: 25 },
  }
  return peta[d]
}

/** Jatah kata hook menantang per durasi: 15 dtk = 6-8 kata. */
export function jatahKataHookAffiliate(durasiDetik: number): { min: number; maks: number } {
  const d = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  return d === 5 ? { min: 4, maks: 6 } : d === 10 ? { min: 5, maks: 7 } : { min: 6, maks: 8 }
}

/** Jatah kata CTA kuat: "Klik keranjang sekarang jangan sampai habis." */
export function jatahKataCtaAffiliate(durasiDetik: number): number {
  return Number(durasiDetik) === 5 ? 3 : 6
}

export function hitungKataAffiliate(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

export interface VarianEfektifAffiliate {
  /** Varian yang benar-benar tampil + disebut: pertama, tengah berurutan, terakhir. */
  efektif: string[]
  /** Varian yang tidak tampil di video ini (wajib diungkap jujur di script). */
  terlewat: string[]
  /** Peringatan jujur bila ada varian terlewat / anggaran mustahil, else null. */
  peringatan: string | null
}

/**
 * Batasi varian efektif per durasi secara jujur. Anggaran script =
 * target kata dikurangi kata CTA; kebutuhan minimal per varian tampil =
 * hook (jatah maks, memuat nama varian pertama) + kalimat pengungkap
 * "Baru k/n tampil." bila terpotong + "Lalu {varian}." tiap varian tengah
 * + "Terakhir {varian terakhir}." Varian terakhir SELALU ikut (payoff
 * hook), varian tengah diambil berurutan sampai anggaran habis. Minimal
 * 2 varian tampil walau anggaran mustahil (mis. 5 dtk + CTA panjang) —
 * kelebihannya dilaporkan lewat peringatan, bukan dengan membuang nama
 * varian diam-diam.
 */
export function varianEfektifAffiliate(
  varianInput?: string | string[] | null,
  durasiDetik = 15,
  kataCta?: number,
): VarianEfektifAffiliate {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return { efektif: varian, terlewat: [], peringatan: null }
  const { target } = targetKataNarasiAffiliate(durasiDetik)
  const jatahScript = target - (kataCta ?? jatahKataCtaAffiliate(durasiDetik))
  const kebutuhan = (k: number) => {
    const tengah = varian.slice(1, k - 1)
    const detail = durasiDetik === 15 ? 6 : durasiDetik === 10 ? 3 : 0
    return jatahKataHookAffiliate(durasiDetik).min + detail
      + (k < varian.length ? 3 : 0)
      + tengah.reduce((a, v) => a + 1 + hitungKataAffiliate(v), 0)
      + 1 + hitungKataAffiliate(varian[varian.length - 1])
  }
  let k = 2
  for (let calon = varian.length; calon >= 2; calon--) {
    if (kebutuhan(calon) <= jatahScript) { k = calon; break }
  }
  const efektif = k >= varian.length
    ? varian
    : [varian[0], ...varian.slice(1, k - 1), varian[varian.length - 1]]
  const terlewat = varian.filter((v) => !efektif.includes(v))
  const peringatan = terlewat.length
    ? `Hanya ${efektif.length} dari ${varian.length} varian tampil di video ${[5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15} detik ini (${efektif.join(', ')}); sisanya (${terlewat.join(', ')}) tidak ditampilkan — script wajib mengungkapkannya, jangan menjanjikan semua varian.`
    : kebutuhan(2) > jatahScript
      ? `Anggaran kata terlalu sempit untuk hook + 2 varian + CTA pada durasi ini; nama varian dan CTA tetap dipertahankan utuh sehingga total kata bisa melebihi target.`
      : null
  return { efektif, terlewat, peringatan }
}

/** Buang tanda kutip dari teks bebas agar tidak bisa menyisipkan dialog. */
export function bersihkanKutipanAffiliate(teks?: string | null): string {
  return String(teks || '')
    .replace(/"[^"]*"/g, ' ')
    .replace(/[\u201c\u201d][^\u201c\u201d]*[\u201c\u201d]/g, ' ')
    .replace(/["\u201c\u201d]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Nama pola hook bank affiliate — dipakai panduan script + penetapan
 * pola per nomor varian di halaman supaya 5-10 varian tidak membuka
 * dengan pola/kata pertama yang sama (keluhan Citra 25 Des 2026:
 * generate 5-10 varian hook-nya basi dan kebanyakan sama; bank lama
 * hanya 3 pola + seed acak sehingga tabrakan pola sangat sering).
 */
export const POLA_HOOK_AFFILIATE = [
  'masih salah pilih', 'berani tebak beda', 'jangan pilih sebelum', 'kenapa bisa penasaran',
  'salah warna kalah', 'tunggu belum tentu', 'yakin pilih harian', 'coba lihat dekat',
  'yang ini beda', 'sabar ada saingan', 'pilih atau tunggu', 'kuat lihat akhir',
  'eits jangan enteng', 'penasaran sama ini', 'awas salah ambil', 'nanti nyesel lewati',
  'belum selesai mulai', 'pilihan kamu kalah', 'ragu buktikan sendiri', 'satu detail menang',
  'eh ada saingan', 'tahan pilihan kamu', 'terakhir menang duluan', 'buktikan beda sendiri',
] as const

/** Label produk pendek bersih untuk hook tanpa varian. */
export function labelProdukAffiliate(namaProduk?: string | null): string {
  const kata = bersihkanKutipanAffiliate(namaProduk).split(/\s+/).filter(Boolean)
  const tipe = kata.find((k) => /^(kaos|kemeja|hoodie|polo|jaket|blazer|outer|sweater|cardigan|blus|gamis|dress|gaun|rok|celana|hijab|sepatu|sandal|tas|topi|parfum|serum|botol)$/i.test(k))
  if (tipe) {
    const sesudah = kata.slice(kata.indexOf(tipe) + 1).find((k) => /^(saku|polos|panjang|pendek|rajut|denim|katun)$/i.test(k))
    return sesudah ? `${tipe} ${sesudah.toLowerCase()}` : tipe
  }
  const bersih = kata.filter((k) => !/^(premium|oversize|pocket|original|terbaru|best|seller)$/i.test(k)).slice(0, 2)
  return bersih.join(' ') || 'produk ini'
}

/**
 * Hook MENANTANG penasaran (rombak 27 Des 2026): bukan "Stop dulu, X!"
 * kosong, tapi tantangan/masalah/pertanyaan yang jawabannya dibayar
 * detail + varian terakhir. 24 pola, kata pertama semua beda, subjek =
 * varian pertama (atau label produk), kata mudah semua.
 */
export function hookPenasaranAffiliate(opts: {
  varian?: string[]
  durasiDetik?: number
  seed?: number
  totalVarian?: number
  namaProduk?: string
  harga?: string
}): string {
  const varian = parseVarianProdukAffiliate(opts.varian)
  const d = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const subjek = varian[0] || labelProdukAffiliate(opts.namaProduk)
  const pola: string[] = d === 5
    ? [
        `Masih salah pilih ${subjek}?`, `Berani tebak ${subjek}?`, `Jangan pilih ${subjek} dulu!`,
        `Kenapa ${subjek} penasaran?`, `Salah warna, ${subjek} kalah?`, `Tunggu, ${subjek} belum tentu!`,
        `Yakin pilih ${subjek}?`, `Coba lihat ${subjek} dekat!`, `Yang beda ${subjek} ini!`,
        `Sabar, ${subjek} ada saingan!`, `Pilih ${subjek} atau akhir?`, `Kuat lihat ${subjek} selesai?`,
        `Eits, jangan enteng ${subjek}!`, `Penasaran sama ${subjek}?`, `Awas salah ${subjek}!`,
        `Nanti nyesel, ${subjek}!`, `Belum selesai, ${subjek}!`, `Pilihan kamu kalah ${subjek}?`,
        `Ragu? Buktikan ${subjek}!`, `Satu detail, ${subjek} menang!`, `Eh, ada saingan ${subjek}!`,
        `Tahan pilihan kamu, ${subjek}!`, `Terakhir ${subjek} menang?`, `Buktikan beda ${subjek}!`,
      ]
    : d === 10
    ? [
        `Masih salah pilih ${subjek}?`, `Berani tebak beda ${subjek}?`, `Jangan pilih ${subjek} dulu!`,
        `Kenapa ${subjek} bikin penasaran?`, `Salah warna, ${subjek} kalah gaya?`, `Tunggu, ${subjek} belum tentu!`,
        `Yakin pilih ${subjek} hari ini?`, `Coba lihat ${subjek} dari dekat!`, `Yang beda, ${subjek} awal!`,
        `Sabar dulu, ${subjek} ada saingan!`, `Pilih ${subjek} atau akhir?`, `Kuat lihat ${subjek} selesai?`,
        `Eits, ${subjek} jangan anggap enteng!`, `Penasaran sama ${subjek} ini?`, `Awas salah ambil ${subjek}!`,
        `Nanti nyesel lewati ${subjek}!`, `Belum selesai, ${subjek} baru mulai!`, `Pilihan kamu kalah ${subjek}?`,
        `Ragu? Buktikan ${subjek} ini!`, `Satu detail bikin ${subjek} menang!`, `Eh, ada saingan ${subjek}!`,
        `Tahan pilihan kamu, ${subjek}!`, `Terakhir ${subjek} menang duluan!`, `Buktikan beda ${subjek} ini!`,
      ]
    : [
        `Masih salah pilih ${subjek} buat harian?`,
        `Berani tebak beda ${subjek} ini?`,
        `Jangan pilih ${subjek} sebelum lihat dekat!`,
        `Kenapa ${subjek} bisa bikin penasaran?`,
        `Salah warna bisa bikin ${subjek} kalah gaya?`,
        `Tunggu, ${subjek} belum tentu paling pas!`,
        `Yakin pilih ${subjek} buat harian ini?`,
        `Coba lihat ${subjek} dari dekat dulu!`,
        `Yang ini beda, ${subjek} cuma awal!`,
        `Sabar dulu, ${subjek} punya saingan!`,
        `Pilih ${subjek} atau tunggu yang akhir?`,
        `Kuat lihat ${subjek} sampai akhir?`,
        `Eits, ${subjek} jangan anggap enteng!`,
        `Penasaran sama ${subjek} yang ini?`,
        `Awas salah ambil ${subjek} ini!`,
        `Nanti nyesel kalau ${subjek} kamu lewati!`,
        `Belum selesai, ${subjek} baru mulai!`,
        `Pilihan kamu bisa kalah sama ${subjek}?`,
        `Ragu? Buktikan sendiri ${subjek} ini!`,
        `Satu detail bisa bikin ${subjek} menang!`,
        `Eh, ada saingan buat ${subjek} ini!`,
        `Tahan pilihan kamu, lihat ${subjek}!`,
        `Terakhir ${subjek} bisa menang duluan!`,
        `Buktikan beda ${subjek} ini sendiri!`,
      ]
  const seed = Math.abs(Math.floor(opts.seed || 0)) % pola.length
  return pola[seed]
}

export function hookMiripAffiliate(a: string, b: string, varianInput?: string | string[] | null): boolean {
  const buang = new Set(parseVarianProdukAffiliate(varianInput)
    .flatMap((v) => v.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)))
  const token = (teks: string) => String(teks || '').toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
    .filter((k) => !buang.has(k) && !/^\d+$/.test(k))
  const ta = token(a)
  const tb = token(b)
  if (!ta.length || !tb.length) return false
  if (ta.join(' ') === tb.join(' ')) return true
  const setA = new Set(ta)
  const setB = new Set(tb)
  const irisan = [...setA].filter((k) => setB.has(k)).length
  const jaccard = irisan / new Set([...setA, ...setB]).size
  if (jaccard >= 0.5) return true
  // Kata pembuka sama + kata kedua sama = pola sama walau ekor beda.
  return ta[0] === tb[0] && ta.length > 1 && tb.length > 1 && ta[1] === tb[1]
}


/**
 * Pola sapaan pembuka yang DILARANG di dialog affiliate mana pun
 * (bukti live 27 Des 2026: gaya Pamer Berjalan masih bocor kata
 * sapaan walau prompt melarangnya — kata terlarang yang ditulis
 * literal di prompt justru memicu Omni mengucapkannya, jadi prompt
 * sekarang TIDAK menulis kata itu sama sekali). Varian ejaan ASR
 * (hallo/helo/hello/haloo) ikut tertangkap.
 */
export const POLA_SAPAAN_AFFILIATE = '(?:ha+l+o+|he+l+o+|ha+i+|he+i+|assalamualaikum|selamat\\s+(?:datang|pagi|siang|sore|malam)|kenalkan|perkenalkan)'

/** Buang sapaan dari dialog: awalan sapaan + sisipan di tengah. */
export function buangSapaanAffiliate(teks: string): string {
  let t = String(teks || '').replace(/\s+/g, ' ').trim()
  const awal = new RegExp(`^${POLA_SAPAAN_AFFILIATE}(\\s+(?:semuanya|semua|guys|teman-teman|kak|kakak|bunda|sis|bro))?[,.!\\s]+`, 'i')
  // Sapaan berulang di awal ("halo halo ...") dibuang semua.
  while (awal.test(t)) t = t.replace(awal, '').trim()
  // Sisipan sapaan di tengah/akhir dialog juga dibuang.
  t = t.replace(new RegExp(`\\b${POLA_SAPAAN_AFFILIATE}\\b[,.!]?\\s*`, 'gi'), ' ')
    .replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim()
  if (t) t = t.charAt(0).toUpperCase() + t.slice(1)
  return t
}

/**
 * Apakah hook generik (bisa ditempel ke produk apa saja, tanpa detail
 * spesifik varian/angka/harga/produk)? Hook generik wajib diganti hook
 * penasaran, bukan diteruskan ke video.
 */
export function hookGenerikAffiliate(hook: string, varianInput?: string | string[] | null, namaProduk?: string): boolean {
  const h = String(hook || '').replace(/\s+/g, ' ').trim()
  if (!h) return true
  const rendah = h.toLowerCase()
  // Sapaan generik di awal = hook gagal (bukti live 25 Des 2026: Omni
  // membuka "Halo, kenalkan..." / "Halo semuanya, selamat datang
  // kembali..." dan hook tidak terucap) — wajib diganti hook bank.
  if (new RegExp(`^${POLA_SAPAAN_AFFILIATE}\\b`).test(rendah)) return true
  // Hook angka polos "3 varian: Kemeja Navy!" terlalu biasa untuk
  // jualan (bukti live Rivilla) — wajib diganti hook tajam bank.
  if (/^\d+\s+varian\b/.test(rendah)) return true
  const varian = parseVarianProdukAffiliate(varianInput)
  const labelPendek = labelVarianPendekAffiliate(varian) || []
  const spesifik = varian.some((v) => rendah.includes(v.toLowerCase()))
    || labelPendek.some((l) => rendah.includes(l.toLowerCase()))
    || /\d/.test(h)
    || /\brp\b|ribu|harga/.test(rendah)
    || (!!namaProduk && (rendah.includes(String(namaProduk).toLowerCase().split(/\s+/).slice(0, 2).join(' ')) || rendah.includes(labelProdukAffiliate(namaProduk).toLowerCase())))
  if (spesifik) return false
  return /^(bosan|bingung|cari|mau|sudah|pernah|siapa|kenapa|gimana|bagaimana|cek|lihat|ini dia|buat kamu|untuk kamu|wajib|racun|spill|stop|jangan)\b/.test(rendah)
    || /produk ini (bagus|keren|mantap|recommended)/.test(rendah)
    || /tampil beda|bingung cari|bosan dengan|sudah coba/.test(rendah)
}

/**
 * Naturalisasi dialog jualan satu napas. Audit stokastik 25 Des 2026:
 * hook Rahasia/Jangan pernah terucap persis saat dialog mengalir,
 * tetapi kalimat katalog kaku terpisah ("Setelah itu ada X.", "Lalu
 * lihat X.", "Simpel dipakai untuk aktivitas harian.", daftar
 * "Ada X, Y, dan Z.") memicu Omni kembali ke iklan generik/Halo.
 * Kalimat kaku dibangun ulang jadi percakapan: hook tetap kata
 * pertama, varian tengah/last disebut dengan penghubung lisan
 * (terus/nah) + klausa manfaat menempel, bukan katalog.
 */
// Kata sederhana yang gampang diucapkan Omni apa adanya — hindari
// kata sulit/singkatan ("nggak monoton", "dipadukan") yang rawan
// berubah jadi bunyi anomali di mulut model (audit live 25 Des 2026).
const KLAUSA_NATURAL_AFFILIATE = [
  'enak dipakai tiap hari',
  'gampang cocok sama gaya kamu',
  'tampak rapi dan bersih',
  'cocok buat santai',
  'nyaman dipakai lama',
  'warna enak dilihat',
]

/**
 * Detail produk dari DATA produk (nama+deskripsi+kategori+varian):
 * bahan, sifat, fit/potongan, detail fungsi (saku/kancing/kerah/dll),
 * dan fungsi pakai — hanya yang tertulis di data, diterjemahkan ke
 * kata lisan mudah. Tanpa data detail, fallback bentuk tipe produk +
 * manfaat umum aman (tanpa klaim bahan/kualitas karangan).
 */
/** Klausa manfaat umum aman (tanpa klaim bahan/kualitas karangan). */
export const MANFAAT_UMUM_AFFILIATE = [
  'gampang cocok sama gaya kamu',
  'tampak rapi dan bersih',
  'enak dipakai tiap hari',
  'cocok buat santai',
  'warna enak dilihat',
  'tampil rapi tanpa ribet',
  'cocok buat jalan santai',
  'tampak bersih dan rapi',
  'enak dilihat dari dekat',
  'gampang dipilih tiap hari',
] as const

/** Klausa khas gaya (bukan data produk) di pool detail, 4 redaksi
 *  per gaya dirotasi seed supaya badan batch tidak identik. */
export const KLAUSA_GAYA_PER_GAYA_AFFILIATE: Record<string, string[]> = {
  POV: ['lihat dekat saja biar yakin', 'lihat dekat biar yakin', 'intip dekat biar yakin', 'cek dekat saja dulu'],
  Demo: ['cara pakai gampang banget', 'pakai gampang tanpa ribet', 'coba pakai langsung gampang', 'cara pakai enak banget'],
  Review: ['kesan awal rapi', 'kesan pertama rapi', 'detail tampak rapi', 'cek detail tampak rapi'],
  Problem: ['buat harian tidak ribet', 'harian jadi tidak ribet', 'pakai harian tanpa ribet', 'buat santai tidak ribet'],
  Listicle: ['alasan pilih jelas', 'alasan pertama jelas', 'poin pilih jelas', 'alasan kuat jelas'],
  Comparison: ['beda terasa jelas', 'beda tampak jelas', 'banding terasa jelas', 'selisih terasa jelas'],
  Storytelling: ['cerita enak diikuti', 'cerita santai diikuti', 'kisah enak diikuti', 'cerita ringan diikuti'],
  Unboxing: ['dibuka langsung tampak rapi', 'buka paket tampak rapi', 'isi paket tampak rapi', 'dibuka isinya rapi'],
}
export const KLAUSA_GAYA_AFFILIATE = new Set(
  Object.values(KLAUSA_GAYA_PER_GAYA_AFFILIATE).flat(),
)

export function detailProdukAffiliate(opts: {
  namaProduk?: string | null
  deskripsiProduk?: string | null
  kategoriProduk?: string | null
  varian?: string[] | string | null
  gaya?: string | null
  seed?: number
}): string[] {
  const teks = ` ${[opts.namaProduk, opts.deskripsiProduk, opts.kategoriProduk, ...(parseVarianProdukAffiliate(opts.varian))].filter(Boolean).join(' ').toLowerCase()} `
  const ada = (re: RegExp) => re.test(teks)
  const klausa: string[] = []
  // Bahan persis data.
  if (ada(/semi\s*katun/)) klausa.push('bahan semi katun')
  else if (ada(/\bkatun\b|cotton/)) klausa.push('bahan katun')
  else if (ada(/\blinen\b/)) klausa.push('bahan linen')
  else if (ada(/\brayon\b/)) klausa.push('bahan rayon')
  else if (ada(/\bsatin\b/)) klausa.push('bahan satin')
  else if (ada(/\bdenim\b/)) klausa.push('bahan denim')
  else if (ada(/rajut|knit/)) klausa.push('bahan rajut')
  else if (ada(/\bkulit\b/)) klausa.push('bahan kulit')
  // Sifat/manfaat hanya bila tertulis.
  if (ada(/\badem\b|sejuk|dingin dipakai/)) klausa.push('terasa adem dipakai')
  if (ada(/\blembut\b|halus/)) klausa.push('lembut di kulit')
  if (ada(/\bringan\b/)) klausa.push('ringan dipakai lama')
  if (ada(/\btebal\b/)) klausa.push('bahan terasa tebal')
  if (ada(/tidak mudah kusut|anti kusut|tidak gampang kusut/)) klausa.push('tidak gampang kusut')
  if (ada(/\bmelar\b|stretch|elastis/)) klausa.push('bahan bisa melar')
  if (ada(/\bnyaman\b/)) klausa.push('nyaman buat harian')
  // Fit/potongan.
  if (ada(/longgar|oversize|loose/)) klausa.push('potongan longgar')
  else if (ada(/slim|pas badan|fit body/)) klausa.push('potongan pas badan')
  else if (ada(/regular|reguler/)) klausa.push('potongan pas rapi')
  // Detail fungsi persis data.
  // BUKAN 'ada saku': kalimat detail "Ada saku." ditolak validator
  // template sendiri sebagai dialog katalog kaku (pola kalimat
  // berawalan "ada"), sehingga script master 10 dtk gagal generate
  // di bulk/satuan. Klausa detail tidak boleh berawalan ada/lalu.
  if (ada(/\bsaku\b|pocket|kantong/)) klausa.push(ada(/saku depan|pocket.*depan/) ? 'saku depan jelas' : 'saku jelas')
  if (ada(/\bkancing\b/)) klausa.push('kancing depan rapi')
  if (ada(/\bkerah\b/)) klausa.push('kerah tampak rapi')
  if (ada(/lengan panjang/)) klausa.push('lengan panjang')
  else if (ada(/lengan pendek/)) klausa.push('lengan pendek')
  if (ada(/resleting|ritsleting|zipper/)) klausa.push('resleting di depan')
  if (ada(/tudung|hoodie/)) klausa.push('tudung jelas')
  if (ada(/karet pinggang/)) klausa.push('pinggang karet')
  if (ada(/\btali\b/)) klausa.push('tali bisa diatur')
  // Fungsi pakai persis data/kategori.
  if (ada(/kantor|kerja/)) klausa.push('enak buat kerja')
  else if (ada(/olahraga|sport|lari|gym/)) klausa.push('enak buat olahraga')
  else if (ada(/sekolah|kuliah/)) klausa.push('enak buat sekolah')
  else if (ada(/\bharian\b|sehari-hari|daily/)) klausa.push('enak buat harian')
  else if (ada(/santai|jalan-jalan|liburan/)) klausa.push('enak buat santai')
  // Fallback bentuk tipe (bukan klaim bahan) bila data minim.
  if (klausa.length < 2) {
    if (ada(/\bkaos\b/)) klausa.push('kerah bulat lengan pendek')
    else if (ada(/\bkemeja\b/)) klausa.push('kerah dan kancing depan')
    else if (ada(/\bhoodie\b/)) klausa.push('tudung dan saku depan')
    else if (ada(/\bcelana\b/)) klausa.push('potongan kaki rapi')
    else if (ada(/gamis|dress|gaun/)) klausa.push('tampak jatuh rapi')
    else if (ada(/\btas\b/)) klausa.push('ruang simpan rapi')
    else if (ada(/sepatu|sandal/)) klausa.push('bentuk rapi dipakai')
    else klausa.push('detail produk tampak jelas')
  }
  // Manfaat umum aman + rasa gaya, dirotasi seed supaya narasi beda.
  const manfaat = [...MANFAAT_UMUM_AFFILIATE]
  const gaya = String(opts.gaya || '')
  // Klausa khas gaya ditaruh PALING DEPAN pool: audit 27 Des 2026
  // dialog semua gaya identik persis karena klausa data selalu
  // mengisi jatah detail duluan dan klausa gaya tidak pernah terpilih.
  const seed = Math.abs(Math.floor(opts.seed || 0))
  const kunciGaya = Object.keys(KLAUSA_GAYA_PER_GAYA_AFFILIATE).find((k) => gaya.includes(k))
  const bankGaya = kunciGaya ? KLAUSA_GAYA_PER_GAYA_AFFILIATE[kunciGaya] : []
  const klausaGaya = bankGaya.length ? bankGaya[seed % bankGaya.length] : ''
  const manfaatRotasi = manfaat.map((_, i) => manfaat[(i + seed) % manfaat.length])
  return [...new Set([...(klausaGaya ? [klausaGaya] : []), ...klausa, ...manfaatRotasi, 'detail jelas'])]
}

export function naturalisasiDialogAffiliate(
  script: string,
  varianInput?: string | string[] | null,
  opts?: { seed?: number; totalVarian?: number; durasiDetik?: number; namaProduk?: string; deskripsiProduk?: string; kategoriProduk?: string; gaya?: string },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  const teks = String(script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  if (varian.length < 2 || !teks) return teks
  const kaku = /(?:^|[.!?]\s+)(?:setelah itu ada|lalu(?: lihat)?|terakhir|ada)\s+[^.!?]*[.!?]/i.test(teks)
    || /\bsimpel dipakai untuk aktivitas harian\b/i.test(teks)
    || /\bpilih yang paling pas dengan gaya kamu\b/i.test(teks)
    || /\blihat detailnya dari dekat dulu ya\b/i.test(teks)
    || /\bcocok untuk santai maupun acara rapi\b/i.test(teks)
    || /\bgampang dipadukan untuk gaya harian\b/i.test(teks)
    || /\b(kelihatan|simpan|kejutan|pasangan|pasangannya|bandingkan|kaget|perhatikan|diremehkan|remehkan|dilewatkan|lewatkan|mengejutkan|menentukan|sentuhannya|potongannya|resletingnya|jawabannya|pilihanmu|sanggup|tenggelam|ternyata|akhirnya|pembuka|bedanya|detailnya|bahannya|sakunya|kerahnya|lengannya|tudungnya|pinggangnya|talinya|jatuhnya|bentuknya|ceritanya|terlihat|favorit|checkout|outfit|styling)\b/i.test(teks)
    || (teks.toLowerCase().match(/\bterakhir\b/g) || []).length > 1
    || new RegExp(`\\b${POLA_SAPAAN_AFFILIATE}\\b`, 'i').test(teks)
  if (!kaku) return teks
  // Bangun ulang TERSTRUKTUR: hook menantang + detail produk + varian.
  return templateDialogAffiliate({
    gaya: opts?.gaya, varian, durasiDetik: opts?.durasiDetik, seed: opts?.seed,
    namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk,
  }).script
}

/**
 * TEMPLATE DIALOG TERKUNCI (audit Citra 25 Des 2026 08:36: hasil
 * berubah-ubah). Sumber variasi: (1) script AI bebas, (2) prompt
 * panjang berulang, (3) model stokastik. Yang bisa dikunci sistem
 * dikunci: dialog dibangun template deterministik per gaya/varian/
 * durasi/seed — AI hanya mengisi slot aman (caption/hashtag), bukan
 * dialog. Hook = bank 24 pola menegangkan, badan = klausa whitelist,
 * CTA = template tetap + harga data. Seed sama = dialog sama persis.
 */
// CTA dikunci persis dua kata: variasi sekarang/kuning/ya terbukti
// memicu loop pengulangan frasa klik keranjang pada uji live kedua.
export const CTA_TEMPLATE_AFFILIATE = [
  CTA_WAJIB_AFFILIATE,
] as const

/**
 * Eja harga jadi kata Indonesia untuk DIUCAPKAN model: "Rp75.000"
 * dibaca Omni rawan jadi bunyi anomali di ekor CTA (audit live
 * 25 Des 2026: kata-kata seperti bahasa planet di akhir video),
 * sedangkan "tujuh puluh lima ribu" diucapkan persis. Harga yang
 * sudah berbentuk kata dikembalikan apa adanya.
 */
export function ejaHargaAffiliate(harga?: string | null): string {
  const teks = String(harga || '').trim()
  let angka = Number(teks.replace(/[^\d]/g, ''))
  if (!teks || !Number.isFinite(angka) || angka <= 0) return teks
  // "Rp75 ribu" / "75rb" / "1,5 juta": pengali kata ikut dihitung.
  if (/\b(ribu|rb)\b/i.test(teks) && angka < 1000) angka *= 1000
  else if (/\b(juta|jt)\b/i.test(teks) && angka < 1000) angka *= 1000000
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan']
  const eja = (n: number): string => {
    if (n < 10) return satuan[n]
    if (n < 20) return n === 10 ? 'sepuluh' : n === 11 ? 'sebelas' : `${satuan[n - 10]} belas`
    if (n < 100) return `${satuan[Math.floor(n / 10)]} puluh${n % 10 ? ` ${satuan[n % 10]}` : ''}`
    if (n < 200) return `seratus${n % 100 ? ` ${eja(n % 100)}` : ''}`
    if (n < 1000) return `${satuan[Math.floor(n / 100)]} ratus${n % 100 ? ` ${eja(n % 100)}` : ''}`
    if (n < 2000) return `seribu${n % 1000 ? ` ${eja(n % 1000)}` : ''}`
    if (n < 1000000) return `${eja(Math.floor(n / 1000))} ribu${n % 1000 ? ` ${eja(n % 1000)}` : ''}`
    if (n < 1000000000) return `${eja(Math.floor(n / 1000000))} juta${n % 1000000 ? ` ${eja(n % 1000000)}` : ''}`
    return teks
  }
  return eja(Math.floor(angka))
}

/** Klausa pengisi tidak boleh mengulang kata isi yang sudah diucapkan
 *  (hook "Jangan buru-buru..." + pengisi "jangan buru-buru memilih"
 *  = pengulangan yang terdengar anomali). */
function klausaMengulangAffiliate(teks: string, calon: string): boolean {
  const ada = new Set(teks.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean))
  return calon.toLowerCase().split(/[\s-]+/).some((k) => k.length >= 4 && ada.has(k))
}

/**
 * Bank pola hook PENDEK 5 detik bervarian (audit batch 27 Des 2026):
 * dulu hook 5 dtk bervarian dikunci satu bentuk "{A} atau {B}?" dan
 * klausa detail pertama yang muat selalu sama, sehingga bulk 10/20
 * script dialognya IDENTIK semua (hook 1/20, narasi 1/20) — hanya
 * background yang beda. Anggaran fisik 5 dtk: total target 8 kata,
 * CTA 3 kata, script 5 kata; nama varian pertama+terakhir wajib
 * disebut utuh berurutan. Sisa 3 kata di luar nama+CTA dipakai
 * bergantian: pola tantang pendek (1-3 kata pola) dan, bila hook
 * hanya 3 kata, klausa detail 2 kata dari data produk yang dirotasi
 * seed. 26 pola = cukup untuk batch 20 hook beda + kata pertama
 * beda (20 kata pertama unik) tanpa menaikkan tempo di atas
 * 1,8 kata/detik. Nama varian multi-kata memakai label pendek
 * pembeda (labelVarianPendekAffiliate) supaya pola 1 kata tetap
 * muat: uji live 27 Des 2026 "Kaos denim"/"Kaos abu abu" hook unik
 * hanya 2/20 dengan nama utuh, padahal label "denim"/"abu abu"
 * menyisakan ruang pola penuh di total 8 kata.
 */
const POLA_HOOK_LIMA_DETIK_BERVARIAN: Array<(a: string, b: string) => string> = [
  (a, b) => `${a} atau ${b}?`,
  (a, b) => `Pilih ${a} atau ${b}?`,
  (a, b) => `Berani ${a} atau ${b}?`,
  (a, b) => `Yakin ${a} atau ${b}?`,
  (a, b) => `Awas, ${a} atau ${b}?`,
  (a, b) => `Tunggu, ${a} atau ${b}?`,
  (a, b) => `Sabar, ${a} atau ${b}?`,
  (a, b) => `Eits, ${a} atau ${b}?`,
  (a, b) => `Ragu ${a} atau ${b}?`,
  (a, b) => `Penasaran ${a} atau ${b}?`,
  (a, b) => `Coba ${a} atau ${b}?`,
  (a, b) => `Lihat ${a} atau ${b}?`,
  (a, b) => `Kuat ${a} atau ${b}?`,
  (a, b) => `Nah, ${a} atau ${b}?`,
  (a, b) => `${a} lawan ${b}?`,
  (a, b) => `Buktikan ${a} lawan ${b}!`,
  (a, b) => `${a} atau ${b}, pilih mana?`,
  (a, b) => `${a} atau ${b}, menang mana?`,
  (a, b) => `Masih pilih ${a} atau ${b}?`,
  (a, b) => `Jangan salah, ${a} atau ${b}!`,
  (a, b) => `Satu menang, ${a} atau ${b}?`,
  (a, b) => `Eh, ${a} atau ${b}?`,
  (a, b) => `Tahan dulu, ${a} atau ${b}?`,
  (a, b) => `Sabar dulu, ${a} atau ${b}?`,
  (a, b) => `Berani tebak, ${a} atau ${b}?`,
  (a, b) => `Pilih mana, ${a} atau ${b}?`,
  // Pola awalan 1 kata tambahan: label pendek multi-kata (mis.
  // denim/abu abu = 3 kata label) hanya menyisakan 1 kata pola di
  // jatah script 5 kata, jadi bank pola 1 kata harus >=20 sendiri.
  (a, b) => `Ayo, ${a} atau ${b}?`,
  (a, b) => `Yuk, ${a} atau ${b}?`,
  (a, b) => `Cek ${a} atau ${b}?`,
  (a, b) => `Intip ${a} atau ${b}?`,
  (a, b) => `Wah, ${a} atau ${b}?`,
  (a, b) => `Serius, ${a} atau ${b}?`,
  (a, b) => `Jujur, ${a} atau ${b}?`,
  (a, b) => `Fokus, ${a} atau ${b}?`,
  (a, b) => `Sini, ${a} atau ${b}?`,
  (a, b) => `Duh, ${a} atau ${b}?`,
]

function dialogLimaDetikBervarianAffiliate(opts: {
  gaya?: string
  efektif: string[]
  seed: number
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
}): { hook: string; script: string } {
  // Dialog menyebut label pendek pembeda bila tersedia; varian utuh
  // tetap disebut berurutan di staging/prompt visual.
  const label = labelVarianPendekAffiliate(opts.efektif)
  const [a, b] = label
    ? [label[0], label[label.length - 1]]
    : [opts.efektif[0], opts.efektif[opts.efektif.length - 1]]
  const { target } = targetKataNarasiAffiliate(5)
  const jatahScript = target - hitungKataAffiliate(ctaAffiliate(5))
  const bank = POLA_HOOK_LIMA_DETIK_BERVARIAN
  // Pola dipilih berputar dari seed; pola yang membuat script
  // melebihi jatah tempo dilewati (nama varian panjang menyisakan
  // pola terpendek saja). Bila tidak ada pola yang muat (nama sangat
  // panjang), pola terpendek dipakai apa adanya — nama varian utuh
  // tidak pernah dipotong, kelebihannya ditoleransi kataMinimumWajib.
  let hook = bank[opts.seed % bank.length](a, b)
  for (let geser = 0; geser < bank.length; geser++) {
    const calon = bank[(opts.seed + geser) % bank.length](a, b)
    if (hitungKataAffiliate(calon) <= jatahScript) { hook = calon; break }
    if (hitungKataAffiliate(calon) < hitungKataAffiliate(hook)) hook = calon
  }
  // Klausa detail 2 kata hanya bila hook menyisakan tepat 2 kata
  // jatah (total tetap 8 kata = pas tempo): dirotasi seed dari pool
  // detail data produk supaya narasi batch beda-beda, bukan klausa
  // pertama yang sama untuk semua script.
  let detail = ''
  if (hitungKataAffiliate(hook) + 2 === jatahScript) {
    const poolData = detailProdukAffiliate({
      namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
      kategoriProduk: opts.kategoriProduk, varian: opts.efektif, gaya: opts.gaya, seed: opts.seed,
    }).filter((k) => hitungKataAffiliate(k) === 2)
    const pool = [...new Set([...poolData, 'lihat dekat', 'lihat warna', 'cek dulu', 'tampil rapi', 'enak dilihat'])]
    const tokenHook = new Set(hook.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean))
    for (let geser = 0; geser < pool.length; geser++) {
      const calon = pool[(opts.seed + geser) % pool.length]
      const tokenCalon = calon.toLowerCase().split(/[\s-]+/).filter(Boolean)
      if (tokenCalon.some((k) => k.length >= 4 && tokenHook.has(k))) continue
      detail = `${calon.charAt(0).toUpperCase()}${calon.slice(1)}.`
      break
    }
  }
  return { hook, script: [hook, detail].filter(Boolean).join(' ') }
}

export function templateDialogAffiliate(opts: {
  gaya?: string
  varian?: string[]
  durasiDetik?: number
  seed?: number
  harga?: string
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
}): { hook: string; script: string; cta: string } {
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const seed = Math.abs(Math.floor(opts.seed || 0))
  const varian = parseVarianProdukAffiliate(opts.varian)
  void opts.harga // harga tidak diucapkan, cukup caption
  const cta = ctaAffiliate(durasi)
  const kataCta = hitungKataAffiliate(cta)
  const { efektif } = varian.length >= 2
    ? varianEfektifAffiliate(varian, durasi, kataCta)
    : { efektif: varian }
  const { min, target, maks } = targetKataNarasiAffiliate(durasi)
  const jatahScript = target - kataCta
  const minScript = min - kataCta
  // 5 detik bervarian: builder khusus bank pola pendek berputar seed
  // (lihat POLA_HOOK_LIMA_DETIK_BERVARIAN) supaya bulk 10/20 hook +
  // narasinya beda semua di dalam anggaran tempo yang sama.
  if (durasi === 5 && efektif.length === 2) {
    const lima = dialogLimaDetikBervarianAffiliate({
      gaya: opts.gaya, efektif, seed,
      namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
      kategoriProduk: opts.kategoriProduk,
    })
    return { hook: lima.hook, script: lima.script, cta }
  }
  let hook = hookPenasaranAffiliate({
    varian: efektif, durasiDetik: durasi, seed, totalVarian: varian.length, namaProduk: opts.namaProduk,
  })
  // Ekor varian berurutan (varian pertama sudah di hook). Transisi
  // dirotasi seed dengan frasa lisan natural — frasa lama "terus nah"
  // janggal dan identik di semua script batch (uji live 27 Des 2026).
  const TRANSISI_AKHIR = durasi === 10
    ? ['nah', 'terus']
    : ['nah', 'terus lanjut', 'nah sekarang', 'lanjut nah', 'terus']
  const TRANSISI_TENGAH = ['terus', 'lanjut', 'nah']
  const ekorVarian = durasi === 5 && efektif.length >= 2 ? '' : efektif.length >= 2
    ? [...efektif.slice(1, -1).map((v, i) => `${TRANSISI_TENGAH[(seed + i) % TRANSISI_TENGAH.length]} ${v}`),
       `${TRANSISI_AKHIR[seed % TRANSISI_AKHIR.length]} ${efektif[efektif.length - 1]}`].join(', ')
      + (varian.length > efektif.length ? ', sebagian tampil' : '')
    : ''
  const kalimatEkor = ekorVarian ? `${ekorVarian.charAt(0).toUpperCase()}${ekorVarian.slice(1)}.` : ''
  const poolMentah = detailProdukAffiliate({
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
    kategoriProduk: opts.kategoriProduk, varian: efektif, gaya: opts.gaya, seed,
  })
  // Badan narasi dirotasi seed: dulu klausa detail selalu dipilih
  // dari depan pool sehingga badan batch 20 identik semua, keunikan
  // narasi hanya dari hook (uji live 27 Des 2026). Klausa gaya tetap
  // depan; sisa pool (data + manfaat) berputar dari seed supaya
  // kombinasi klausa beda per varian script.
  const klausaGayaPool = poolMentah.find((k) => KLAUSA_GAYA_AFFILIATE.has(k))
  const sisaPool = poolMentah.filter((k) => k !== klausaGayaPool && k !== 'detail jelas')
  // Permutasi langkah (stride) per seed, bukan sekadar geser: pasangan
  // klausa yang terpilih benar-benar beda kombinasi antar script.
  const permutasi = (daftar: string[], langkah: number): string[] => {
    if (daftar.length < 3) return daftar.map((_, i) => daftar[(i + seed) % daftar.length])
    let langkahAman = langkah % daftar.length
    const fpb = (a: number, b: number): number => (b ? fpb(b, a % b) : a)
    while (langkahAman > 1 && fpb(daftar.length, langkahAman) > 1) langkahAman--
    if (langkahAman < 1) langkahAman = 1
    // Offset seed*7: pool manfaat sudah dirotasi seed di
    // detailProdukAffiliate; offset seed polos saling meniadakan
    // rotasi itu dan badan berulang periodik tiap 5 script.
    return daftar.map((_, i) => daftar[(seed * 7 + i * langkahAman) % daftar.length])
  }
  const sisaRotasi = permutasi(sisaPool, 5)
  const poolRotasi = [...(klausaGayaPool ? [klausaGayaPool] : []), ...sisaRotasi]
  // 10 dtk ruang detail hanya ~2 kata (hook + ekor varian + CTA
  // sudah 15-16 kata): klausa dipendekkan jadi 2 kata dari data/
  // manfaat yang sama lalu dirotasi, bukan klausa panjang yang
  // selalu gagal muat dan jatuh ke "detail jelas" yang sama.
  const klausaPendek = (k: string): string => {
    const kata = k.split(/\s+/).filter(Boolean)
    if (kata.length <= 2) return k
    if (kata[0] === 'saku') return 'saku jelas'
    if ((MANFAAT_UMUM_AFFILIATE as readonly string[]).includes(k)) return kata.slice(0, 2).join(' ')
    return kata.slice(-2).join(' ')
  }
  const poolPendek = permutasi([...new Set([
    ...sisaPool.map(klausaPendek),
    'lihat dekat', 'warna cerah', 'tampil bersih', 'enak santai', 'rapi bersih', 'cocok harian',
    'warna bersih', 'tampil cerah', 'enak harian', 'rapi santai', 'cocok santai', 'tampak cerah',
    'gampang santai', 'enak bersih',
  ])], 5)
  const pool = durasi === 10 ? [...poolPendek, 'detail jelas'] : poolRotasi
  // Klausa fungsi pakai ("enak buat harian") generik: tidak dihitung
  // detail konkret bahan/sifat/fit/fungsi yang wajib ada di 15 dtk.
  const KLAUSA_FUNGSI = new Set(['enak buat kerja', 'enak buat olahraga', 'enak buat sekolah', 'enak buat harian', 'enak buat santai'])
  const klausaData = new Set(sisaPool.filter((k) => !(MANFAAT_UMUM_AFFILIATE as readonly string[]).includes(k) && !KLAUSA_FUNGSI.has(k)))
  const amanKlausa = (teksAda: string, calon: string): boolean => {
    const tokenAda = `${teksAda} ${cta}`.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
    const hitung = new Map<string, number>()
    for (const k of tokenAda) hitung.set(k, (hitung.get(k) || 0) + 1)
    const tokenCalon = calon.toLowerCase().split(/[\s-]+/).filter(Boolean)
    if (tokenCalon.some((k) => k.length >= 4 && (hitung.get(k) || 0) >= 2)) return false
    // Frasa dua kata tidak boleh berulang (mis. "terlihat rapi" dua
    // kali) — validator menolaknya sebagai pengulangan anomali.
    const bigramAda = new Set(tokenAda.slice(0, -1).map((k, i) => `${k} ${tokenAda[i + 1]}`))
    return !tokenCalon.slice(0, -1).some((k, i) => bigramAda.has(`${k} ${tokenCalon[i + 1]}`))
  }
  const susun = (hookPakai: string, detail: string[]): string => {
    const kalimatDetail = detail.length
      ? `${detail.join(', ').charAt(0).toUpperCase()}${detail.join(', ').slice(1)}.`
      : ''
    return [hookPakai, kalimatDetail, kalimatEkor].filter(Boolean).join(' ')
  }
  // Pilih klausa detail/manfaat sampai total masuk [min, target]:
  // struktur hook -> detail bahan/fit/fungsi -> varian -> CTA kuat.
  let detail: string[] = []
  let script = susun(hook, detail)
  for (let putaran = 0; putaran < 3; putaran++) {
    for (const calon of pool) {
      // 15 dtk wajib dua klausa detail: klausa khas gaya (pool depan)
      // DAN detail data produk — klausa gaya tidak boleh menggeser
      // penjelasan bahan/fit/fungsi dari data.
      // 15 dtk isi sampai target script (bukan hanya minimum):
      // klausa ketiga yang berputar membuat badan batch beda-beda,
      // bukan berhenti di pasangan klausa yang sama.
      const ambangDetail = durasi >= 15 ? jatahScript : minScript
      const dataSudahAda = !klausaData.size || detail.some((k) => klausaData.has(k))
      if (hitungKataAffiliate(script) >= ambangDetail && (durasi < 10 || detail.length >= (durasi >= 15 ? 2 : 1)) && (durasi < 15 || dataSudahAda)) break
      if (detail.includes(calon) || !amanKlausa(script, calon)) continue
      // Rotasi badan tidak boleh menggeser detail data produk: slot
      // klausa terakhir 15 dtk wajib klausa data bila belum ada.
      if (durasi >= 15 && detail.length >= 1 && klausaData.size
        && !detail.some((k) => klausaData.has(k)) && !klausaData.has(calon)) continue
      const batas = durasi === 10 ? maks + 1 - kataCta : durasi > 10 ? maks - kataCta : jatahScript
      if (hitungKataAffiliate(script) + hitungKataAffiliate(calon) > batas) continue
      detail = [...detail, calon]
      script = susun(hook, detail)
    }
    if (hitungKataAffiliate(script) >= minScript) break
    // Masih kurang: klausa pendek penutup aman.
    const pendek = ['lihat dekat', 'lihat warna', 'cek dulu', 'santai saja', 'tampil rapi', 'enak dilihat']
    let maju = false
    for (const calon of pendek) {
      if (detail.includes(calon) || !amanKlausa(script, calon)) continue
      if (hitungKataAffiliate(script) + hitungKataAffiliate(calon) > jatahScript) continue
      detail = [...detail, calon]; script = susun(hook, detail); maju = true; break
    }
    if (!maju) break
  }
  // Kepanjangan (nama varian panjang / banyak varian): hook versi
  // 5 detik yang lebih pendek, detail dipangkas dari belakang —
  // hook menantang + sebutan varian + CTA tidak pernah dibuang.
  if (hitungKataAffiliate(script) + kataCta > maks) {
    // Pengecualian 5 dtk bervarian: hook "{A} atau {B}?" adalah
    // SATU-SATUNYA sebutan varian terakhir (ekor kosong di 5 dtk).
    // Menggantinya hook pola pendek membuang varian terakhir dan
    // validator menolak script hasil builder sendiri; nama varian
    // panjang dibiarkan melebihi maks (kataMinimumWajib).
    if (!(durasi === 5 && efektif.length >= 2)) {
      hook = hookPenasaranAffiliate({
        varian: efektif, durasiDetik: 5, seed, totalVarian: varian.length, namaProduk: opts.namaProduk,
      })
    }
    script = susun(hook, detail)
    while (detail.length > 1 && hitungKataAffiliate(script) + kataCta > maks) {
      detail = detail.slice(0, -1)
      script = susun(hook, detail)
    }
    if (durasi >= 10 && hitungKataAffiliate(script) + kataCta > maks) {
      detail = ['detail jelas']
      script = susun(hook, detail)
    }
  }
  if (durasi >= 10 && detail.length === 0) {
    detail = ['detail jelas']
    script = susun(hook, detail)
  }
  const hookFinal = script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || script
  return { hook: hookFinal, script, cta }
}

/**
 * Validasi template sebelum generate: menolak hook/CTA/tempo salah
 * SEBELUM saldo dipotong. Mengembalikan daftar kesalahan (kosong =
 * lolos). Berlaku semua gaya: berorang lip-sync maupun POV voiceover
 * memakai dialog template yang sama, hanya sumber suaranya beda.
 */
export function validasiTemplateDialogAffiliate(opts: {
  script: string
  cta: string
  hook?: string
  gaya?: string
  varian?: string[] | string
  durasiDetik?: number
  harga?: string
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
}): string[] {
  const salah: string[] = []
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const script = String(opts.script || '').replace(/\s+/g, ' ').trim()
  const cta = String(opts.cta || '').replace(/\s+/g, ' ').trim()
  const varian = parseVarianProdukAffiliate(opts.varian)
  const { efektif } = varian.length >= 2 ? varianEfektifAffiliate(varian, durasi, hitungKataAffiliate(cta) || undefined) : { efektif: varian }
  const { min, target } = targetKataNarasiAffiliate(durasi)
  const totalKata = hitungKataAffiliate(`${script} ${cta}`)
  if (!script) salah.push('script kosong')
  if (!cta) salah.push('CTA kosong')
  if (totalKata < min) salah.push(`tempo terlalu pendek: ${totalKata} kata (min ${min} untuk ${durasi} detik)`)
  // Minimum yang tidak bisa dihindari: nama varian efektif utuh +
  // penghubung terus/nah + pengungkapan sebagian + CTA apa adanya.
  // Nama varian panjang di 5 detik (mis. "Kaos hitam, terus nah Kaos
  // abu abu!" + CTA = 9 kata > maks 8) tidak bisa dipersingkat tanpa
  // membuang nama varian — builder ringkas ultra yang persis di
  // minimum ini tidak boleh ditolak validatornya sendiri.
  const kataMinimumWajib = kataMinimumWajibAffiliate(varian, durasi, cta)
  if (totalKata > targetKataNarasiAffiliate(durasi).maks && totalKata > kataMinimumWajib) salah.push(`tempo kepanjangan: ${totalKata} kata (target maks ${target} untuk ${durasi} detik, CTA bisa terpotong)`)
  const kalimatPertama = script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || ''
  if (opts.hook && opts.hook.trim() && opts.hook.trim() !== kalimatPertama) {
    salah.push('hook tidak sama dengan kalimat pertama script')
  }
  if (new RegExp(`^${POLA_SAPAAN_AFFILIATE}\\b`, 'i').test(script)) {
    salah.push('hook diawali sapaan, bukan hook menegangkan')
  } else if (hookGenerikAffiliate(kalimatPertama, efektif, opts.namaProduk)) {
    salah.push('hook generik/tidak menegangkan')
  }
  if (/(?:^|[.!?]\s+)(?:setelah itu ada|lalu(?: lihat)?|ada)\s/i.test(script)
    || /\bsimpel dipakai untuk aktivitas harian\b/i.test(script)) {
    salah.push('dialog katalog kaku, bukan percakapan satu napas')
  }
  if (efektif.length >= 2) {
    // 5 detik dialog boleh menyebut label pendek pembeda varian
    // (denim/abu abu); varian utuh tetap wajib di prompt visual.
    const labelPendek = durasi === 5 ? labelVarianPendekAffiliate(efektif) : null
    let posisi = -1
    for (let i = 0; i < efektif.length; i++) {
      const sebutan = [efektif[i], ...(labelPendek ? [labelPendek[i]] : [])]
      const idx = Math.min(...sebutan
        .map((s) => script.toLowerCase().indexOf(s.toLowerCase(), posisi + 1))
        .filter((x) => x >= 0))
      if (!Number.isFinite(idx)) { salah.push(`varian ${efektif[i]} tidak disebut berurutan`); break }
      posisi = idx
    }
    if (durasi >= 10 && !/\b(terus|nah)\b/i.test(script)) {
      salah.push('dialog varian wajib penghubung lisan terus/nah')
    }
  }
  // Anti kata anomali KETAT (audit Alexander 26 Des 2026 malam: lip
  // sync masih ada kata anomali walau validator lama lolos). Nama
  // varian/produk dikecualikan (data produk boleh asing/berangka,
  // mis. "Kaos Oversize 3D"); sisanya wajib kata lisan sederhana:
  // tanpa angka/simbol mentah, kata asing/formal/berbelit, kata
  // sangat panjang, gugus konsonan karangan, filler, dan pengulangan
  // kata/frasa. Script yang kena dibangun ulang template oleh
  // normalisasi — bukan diteruskan ke Omni untuk diimprovisasi.
  const ucapan = `${script} ${cta}`
  let ucapanBebas = ` ${ucapan.toLowerCase()} `
  // Penanda unik per nama: membuang nama begitu saja membuat
  // "terus <varian>, terus <varian>" terbaca pengulangan "terus terus".
  // Word-boundary + dedupe: nama produk satu kata = labelnya
  // ("Produk") tidak boleh diganti dua kali secara substring sampai
  // penandanya sendiri terbaca frasa berulang.
  const namaUnik = [...new Set([...varian, ...(labelVarianPendekAffiliate(efektif) || []), String(opts.namaProduk || ''), labelProdukAffiliate(opts.namaProduk)]
    .map((nama) => nama.trim().toLowerCase()).filter(Boolean))]
  namaUnik.forEach((n, i) => {
    const polaNama = new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g')
    ucapanBebas = ucapanBebas.replace(polaNama, ` produk${'abcdefghij'[i] || 'z'} `)
  })
  // Token nama varian/produk yang disebut sendiri (mis. "oversize"
  // dari varian "Kaos Oversize 3D", "dress" dari nama produk) ikut
  // dikecualikan — yang dinilai ketat hanya kata di luar data produk.
  const tokenProduk = new Set([...varian, String(opts.namaProduk || ''), labelProdukAffiliate(opts.namaProduk)]
    .flatMap((nama) => nama.toLowerCase().split(/[^a-z0-9]+/).filter((k) => k.length >= 3)))
  // Penanda unik per token: "semi katun" dari nama produk tidak
  // terbaca pengulangan kata yang sama berurutan.
  ;[...tokenProduk].forEach((token, i) => {
    const penanda = `produk${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 26) % 26]}`
    ucapanBebas = ucapanBebas.replace(new RegExp(`\\b${token}\\b`, 'g'), ` ${penanda} `)
  })
  if (/\d|%|#|@|https?:|www\.|[_=+*\\/|<>]/.test(ucapanBebas)) {
    salah.push('ucapan mengandung angka/simbol mentah rawan anomali (eja jadi kata)')
  }
  const KATA_SULIT_ASING = /\b(perhatikan|diremehkan|remehkan|dilewatkan|lewatkan|mengejutkan|menentukan|sentuhannya|potongannya|resletingnya|jawabannya|pilihanmu|sanggup|tenggelam|ternyata|akhirnya|pembuka|bedanya|bahannya|sakunya|kerahnya|lengannya|tudungnya|pinggangnya|talinya|jatuhnya|bentuknya|ceritanya|terlihat|favorit|fashion|style|order|cart|shop|buy|wear|daily|cozy|trendy|bandingkan|kaget|simpan|kejutan|pasangan|pasangannya|kelihatan|checkout|pamungkasnya|pembandingnya|jagoannya|cocokkan|monoton|dipadukan|pembukanya|penutupnya|terakhirnya|nyeselnya|kagetnya|lawannya|pemanasan|juaranya|terakhirku|detailnya|milihnya|kelewatan|scrolling|swipe|tapping|link|bio|worth|must|ready|stock|limited|exclusive|eksklusif|essential|aesthetic|estetik|styling|outfit|look|vibe|recommended|recommend|trending|viral|best|seller|flash|sale|live|streaming|unboxing|review|oversize|premium|basic|casual|simple|simpel|aktivitas|merupakan|terdapat|dilakukan|menggunakan|berdasarkan|dikarenakan|sehubungan|adalah|ialah|yakni|yaitu|tersebut|berikut|selanjutnya|kemudian|sehingga|namun|tetapi|walaupun|meskipun|apabila|jikalau|bahwasanya|sesungguhnya|sebenarnya|pokoknya|intinya|ehm|emm|erm|anu)\b/i
  if (KATA_SULIT_ASING.test(ucapanBebas) || /\bsalah kunci\b/i.test(ucapanBebas)) {
    salah.push('ucapan mengandung kata sulit/asing/berbelit rawan anomali')
  }
  if (new RegExp(`\\b${POLA_SAPAAN_AFFILIATE}\\b`, 'i').test(ucapanBebas)) {
    salah.push('ucapan mengandung sapaan di tengah/akhir dialog, bukan hook menegangkan')
  }
  const tokenBebas = ucapanBebas.replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
  // Kata mudah saja (keluhan Alexander 27 Des 2026: kata-kata masih
  // salah/kacau): di luar nama varian/produk, kata >=11 huruf,
  // berimbuhan -nya/-mu/-ku panjang, atau >=5 suku kata ditolak dan
  // dibangun ulang template kata mudah — bukan diteruskan ke Omni.
  if (tokenBebas.some((k) => k.length >= 11
    || (k.length >= 7 && /(nya|mu|ku)$/.test(k) && !/^(hanya|punya)$/.test(k))
    || (k.match(/[aiueo]+/g) || []).length >= 5)) {
    salah.push('ucapan mengandung kata panjang/sulit rawan anomali (pakai kata mudah)')
  }
  if (tokenBebas.some((k) => k.length >= 3 && (!/[aiueo]/.test(k) || /[^aiueo]{3,}/.test(k.replace(/ng|ny|kh|sy/g, 'x'))))) {
    salah.push('ucapan mengandung bunyi karangan rawan anomali')
  }
  if (/(\b\w+\b)\s+\1\b/i.test(ucapanBebas)) {
    salah.push('ucapan mengulang kata yang sama berurutan')
  }
  const hitungToken = new Map<string, number>()
  for (const k of tokenBebas) hitungToken.set(k, (hitungToken.get(k) || 0) + 1)
  const STOP_ULANG = new Set(['yang', 'ini', 'itu', 'terus', 'nah', 'klik', 'keranjang', 'sekarang', 'jangan', 'sampai', 'habis', 'buat', 'sama', 'dari', 'dengan', 'untuk', 'kamu', 'ya', 'dulu', 'lagi', 'saja', 'juga', 'ada', 'bisa'])
  if ([...hitungToken].some(([k, n]) => n >= 3 && k.length >= 4 && !STOP_ULANG.has(k))) {
    salah.push('ucapan mengulang kata isi tiga kali')
  }
  const bigram = new Set<string>()
  let frasaUlang = false
  for (let i = 0; i + 1 < tokenBebas.length; i++) {
    const b = `${tokenBebas[i]} ${tokenBebas[i + 1]}`
    if (bigram.has(b)) { frasaUlang = true; break }
    bigram.add(b)
  }
  if (frasaUlang) salah.push('ucapan mengulang frasa yang sama')
  if ((ucapanBebas.match(/\bterakhir\b/g) || []).length > 1) {
    salah.push('ucapan mengulang kata terakhir')
  }
  if (cta && cta !== ctaAffiliate(durasi)) {
    salah.push('CTA wajib persis Klik keranjang sekarang jangan sampai habis sekali')
  }
  // Struktur wajib (rombak 27 Des 2026): hook menantang + detail/
  // manfaat produk + varian + CTA kuat. Script pendek tanpa detail
  // ditolak dan dibangun ulang template oleh normalisasi.
  if (durasi >= 10 && script) {
    const kalimat = script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/g)?.map((x) => x.trim()).filter(Boolean) || []
    if (kalimat.length < 2) salah.push('struktur script wajib hook + detail/manfaat + varian, bukan satu kalimat pendek')
    if (!/[?!]$/.test(kalimatPertama) || !/\b(masih|berani|jangan|kenapa|salah|tunggu|yakin|coba|yang|sabar|pilih|kuat|eits|penasaran|awas|nanti|belum|pilihan|ragu|satu|eh|tahan|terakhir|buktikan)\b/i.test(kalimatPertama)) {
      salah.push('hook wajib menantang penasaran, bukan pembuka datar')
    }
    if (!/\b(bahan|katun|linen|rayon|satin|denim|rajut|kulit|adem|lembut|ringan|tebal|kusut|melar|nyaman|potongan|longgar|saku|kancing|kerah|lengan|resleting|tudung|pinggang|tali|rapi|bersih|enak|cocok|gampang|detail|warna|jatuh|ruang|bentuk|cara|kesan|alasan|beda|cerita|kisah|tampak|yakin|dibuka|buka|paket|isi|ribet|harian|poin|banding|selisih|cek|intip|dekat|lihat dekat)\b/i.test(script)) {
      salah.push('script wajib penjelasan detail bahan/fit/fungsi atau manfaat produk')
    }
  }
  // Harga tidak boleh diucapkan: ejaan harga terbukti memicu anomali.
  if (cta && /\b(rp|rupiah|ribu|juta|harga)\b/i.test(cta)) {
    salah.push('CTA memuat harga yang diucapkan rawan anomali (harga cukup di caption)')
  }
  return salah
}

/**
 * Minimum kata script+CTA yang tidak bisa dihindari campaign bervarian:
 * nama varian efektif utuh + penghubung terus/nah + pengungkapan
 * sebagian + CTA apa adanya. Dipakai validator template DAN cek
 * narasi kepanjangan client/server supaya keduanya selaras dengan
 * builder ringkas ultra (nama varian panjang di 5 detik tidak bisa
 * dipersingkat tanpa membuang nama varian).
 */
export function kataMinimumWajibAffiliate(
  varianInput?: string[] | string | null,
  durasiDetik?: number,
  cta?: string,
): number {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return 0
  const durasi = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const { efektif } = varianEfektifAffiliate(varian, durasi, hitungKataAffiliate(cta || '') || undefined)
  // 5 detik sebutan dialog = label pendek pembeda bila tersedia.
  const sebutan = durasi === 5 ? (labelVarianPendekAffiliate(efektif) || efektif) : efektif
  return sebutan.reduce((a, v) => a + hitungKataAffiliate(v), 0)
    + efektif.length
    + (durasi === 15 ? 10 : durasi === 10 ? 7 : 2)
    + (varian.length > efektif.length ? 3 : 0)
    + hitungKataAffiliate(cta || '')
}

export interface HasilNormalisasiTemplateAffiliate {
  hook: string
  script: string
  cta: string
  /** True bila script lama dibangun ulang template (wajib disimpan). */
  dinormalisasi: boolean
  /** Kesalahan script lama sebelum normalisasi. */
  salahAwal: string[]
  /** Kesalahan sesudah normalisasi (kosong = siap generate). */
  salahAkhir: string[]
}

/**
 * Normalisasi script lama sebelum generate — BUKAN penolakan. Bukti
 * live 26 Des 2026 22:03 WIB: 10 varian Pamer Berjalan 15 detik
 * ditolak "template dialog terkunci (hook/CTA/tempo salah)" karena
 * script dibuat aturan lama (26-27 kata) lalu maks diketatkan jadi
 * 25 — generator menolak hasil generator sendiri dan user disuruh
 * buat ulang script AI. Script yang tidak lolos validator dibangun
 * ulang deterministik templateDialogAffiliate (harga/varian/durasi
 * terkini), pola hook lama dipertahankan bila dikenali supaya 10
 * varian tetap beda hook, seed pemanggil (id varian) jadi cadangan.
 * Script yang sudah lolos dikembalikan apa adanya.
 */
export function normalisasiTemplateDialogAffiliate(opts: {
  script: string
  cta: string
  hook?: string
  gaya?: string
  varian?: string[] | string
  durasiDetik?: number
  harga?: string
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
  seed?: number
}): HasilNormalisasiTemplateAffiliate {
  // CTA kosong/salah diisi frasa wajib DULU sebelum validasi: CTA tidak
  // boleh bergantung field AI/manual, dan script yang sebenarnya valid
  // tidak boleh dibangun ulang template hanya karena CTA-nya kosong
  // (bangun ulang bisa gagal validasi sendiri, mis. varian "abu abu").
  const ctaAwal = String(opts.cta || '').replace(/\s+/g, ' ').trim()
  const ctaWajib = ctaAffiliate(opts.durasiDetik)
  const salahAwal = validasiTemplateDialogAffiliate({ ...opts, cta: ctaWajib })
  const awal = {
    hook: String(opts.hook || '').replace(/\s+/g, ' ').trim(),
    script: String(opts.script || '').replace(/\s+/g, ' ').trim(),
    cta: ctaWajib,
  }
  if (!salahAwal.length) return { ...awal, dinormalisasi: ctaAwal !== ctaWajib, salahAwal, salahAkhir: [] }
  const varian = parseVarianProdukAffiliate(opts.varian)
  const kalimatPertama = awal.script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || ''
  const hookLama = awal.hook || kalimatPertama
  const bangun = (seed: number) => templateDialogAffiliate({
    gaya: opts.gaya, varian, durasiDetik: opts.durasiDetik, seed,
    harga: opts.harga || undefined, namaProduk: opts.namaProduk,
    deskripsiProduk: opts.deskripsiProduk, kategoriProduk: opts.kategoriProduk,
  })
  // Seed pola hook lama: hook template yang sama persis dengan hook
  // lama mempertahankan keragaman 10 varian yang sudah digenerate.
  let seedHook = -1
  if (hookLama) {
    for (let s = 0; s < POLA_HOOK_AFFILIATE.length; s++) {
      if (bangun(s).hook === hookLama) { seedHook = s; break }
    }
  }
  let hash = 0
  const bahanHash = `${awal.script}|${awal.cta}|${varian.join(',')}`
  for (let i = 0; i < bahanHash.length; i++) hash = (hash * 31 + bahanHash.charCodeAt(i)) >>> 0
  const kandidatSeed = [
    ...(seedHook >= 0 ? [seedHook] : []),
    ...(opts.seed !== undefined ? [Math.abs(Math.floor(opts.seed))] : []),
    hash,
    ...Array.from({ length: POLA_HOOK_AFFILIATE.length }, (_, i) => i),
  ]
  let terbaik: { hook: string; script: string; cta: string } | null = null
  let salahTerbaik: string[] | null = null
  const seedDicoba = new Set<number>()
  for (const seed of kandidatSeed) {
    if (seedDicoba.has(seed)) continue
    seedDicoba.add(seed)
    const tpl = bangun(seed)
    const salah = validasiTemplateDialogAffiliate({ ...opts, ...tpl })
    if (!salah.length) { terbaik = tpl; salahTerbaik = salah; break }
    if (!salahTerbaik || salah.length < salahTerbaik.length) { terbaik = tpl; salahTerbaik = salah }
  }
  const hasil = terbaik || bangun(0)
  return {
    ...hasil,
    dinormalisasi: hasil.script !== awal.script || hasil.cta !== awal.cta || hasil.hook !== awal.hook,
    salahAwal,
    salahAkhir: salahTerbaik || validasiTemplateDialogAffiliate({ ...opts, ...hasil }),
  }
}


/**
 * Dialog retry anomali makin sederhana TAPI tetap terstruktur
 * (rombak 27 Des 2026): tingkat 1 template penuh hook menantang +
 * detail + varian + CTA kuat, tingkat 2 hook lebih pendek + dua
 * klausa detail terpendek + varian, tingkat 3 hook 5 detik + satu
 * klausa detail terpendek + varian. Kata makin mudah tiap tingkat,
 * struktur tidak dibuang, tidak ultra pendek tanpa isi.
 */
export function dialogSederhanaAffiliate(opts: {
  script: string
  cta?: string
  varian?: string[] | string
  durasiDetik?: number
  seed?: number
  tingkat: number
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
  gaya?: string
}): { hook: string; script: string; cta: string } {
  const tingkat = Math.max(1, Math.min(3, Math.floor(opts.tingkat || 1)))
  const varian = parseVarianProdukAffiliate(opts.varian)
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const cta = ctaAffiliate(durasi)
  // Tingkat 1 WAJIB beda + lebih sederhana dari attempt awal. Bukti live
  // 27 Des 2026: tingkat 1 lama = normalisasi script yang sudah valid,
  // jadi dialog/prompt/tempo identik persis attempt awal dan sapaan
  // karangan "halo" berulang di regen 1. Sekarang tingkat 1 dibangun
  // ulang seperti tingkat 2/3 (hook baru + klausa detail terpendek),
  // hanya hook-nya versi durasi penuh dan anggarannya paling longgar.
  const tpl = templateDialogAffiliate({
    gaya: opts.gaya, varian, durasiDetik: durasi, seed: (opts.seed || 0) + tingkat * 7,
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk, kategoriProduk: opts.kategoriProduk,
  })
  if (durasi === 5) return { hook: tpl.hook, script: buangSapaanAffiliate(tpl.script), cta }
  // Retry makin MUDAH kata-katanya tapi tetap terstruktur (keluhan
  // Alexander 27 Des 2026: kata masih salah/kacau): tingkat 2 hook
  // versi durasi di bawahnya + dua klausa detail terpendek, tingkat 3
  // hook 5 detik + satu klausa detail terpendek. Ekor varian berurutan
  // + CTA kuat tidak pernah dibuang, total tidak melebihi template
  // penuh tingkat 1 dan tidak ultra pendek tanpa isi.
  const kalimat = tpl.script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/g)?.map((x) => x.trim()).filter(Boolean) || []
  const ekor = varian.length >= 2 && kalimat.length > 1 ? kalimat[kalimat.length - 1] : ''
  const hook = hookPenasaranAffiliate({
    varian, durasiDetik: tingkat === 1 ? durasi : tingkat === 2 ? durasi - 5 : 5,
    seed: (opts.seed || 0) + tingkat * 7, namaProduk: opts.namaProduk,
  })
  const pool = detailProdukAffiliate({
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
    kategoriProduk: opts.kategoriProduk, varian, gaya: opts.gaya, seed: (opts.seed || 0) + tingkat,
  }).filter((k) => k !== 'detail jelas')
    .sort((a, b) => hitungKataAffiliate(a) - hitungKataAffiliate(b))
  const tokenAda = new Set(`${hook} ${ekor} ${cta}`.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean))
  const detail: string[] = []
  for (const calon of pool) {
    if (detail.length >= 1) break
    const tokenCalon = calon.toLowerCase().split(/[\s-]+/).filter(Boolean)
    if (tokenCalon.some((k) => k.length >= 4 && tokenAda.has(k))) continue
    detail.push(calon)
    tokenCalon.forEach((k) => tokenAda.add(k))
  }
  if (!detail.length) detail.push('detail jelas')
  let hookPakai = hook
  let ekorPakai = ekor
  const susunRetry = (d: string[]) => buangSapaanAffiliate([
    hookPakai,
    d.length ? `${d.join(', ').charAt(0).toUpperCase()}${d.join(', ').slice(1)}.` : '',
    ekorPakai,
  ].filter(Boolean).join(' '))
  let script = susunRetry(detail)
  // Anggaran kata retry MENYUSUT nyata per tingkat. Bukti live
  // 27 Des 2026 (Varian42+43): attempt 24 kata, retry 1-2 masih
  // 22 kata — sapaan karangan + cakupan 76-81% berulang karena
  // dialog retry praktis sama padatnya. Sekarang 15 dtk:
  // 21/19/17 kata; 10 dtk: 15/14/13; 5 dtk: 9/8/8. Klausa detail
  // dibuang dari belakang sampai muat — hook, sebutan varian, dan
  // CTA tidak pernah dibuang. Nama varian panjang yang memang tidak
  // muat dibiarkan di minimum wajibnya (tidak dipotong diam-diam).
  const potongRetry = durasi === 15 ? [4, 6, 8][tingkat - 1] : durasi === 10 ? [2, 3, 4][tingkat - 1] : [0, 1, 1][tingkat - 1]
  const anggaranRetry = targetKataNarasiAffiliate(durasi).maks - potongRetry
  while (detail.length && hitungKataAffiliate(`${script} ${cta}`) > anggaranRetry) {
    detail.pop()
    script = susunRetry(detail)
  }
  // Masih di atas anggaran tanpa detail (10 dtk: hook+ekor+CTA saja
  // sudah 15 kata): sebutan varian dipendekkan ke label pembeda —
  // ekor di tingkat 2, hook juga di tingkat 3 — supaya retry benar-
  // benar menyusut, bukan tiga tingkat sama panjang.
  const labelPendek = labelVarianPendekAffiliate(varian)
  if (labelPendek && tingkat >= 2 && hitungKataAffiliate(`${script} ${cta}`) > anggaranRetry) {
    varian.forEach((v, i) => { ekorPakai = ekorPakai.split(v).join(labelPendek[i]) })
    script = susunRetry(detail)
  }
  if (labelPendek && tingkat >= 3 && hitungKataAffiliate(`${script} ${cta}`) > anggaranRetry) {
    varian.forEach((v, i) => { hookPakai = hookPakai.split(v).join(labelPendek[i]) })
    script = susunRetry(detail)
  }
  return { hook: hookPakai, script, cta }
}

/**
 * Script dialog varian terstruktur (tanpa CTA): hook menantang +
 * detail/manfaat produk + varian berurutan — selaras fase tampil.
 */
export function dialogVarianAffiliate(
  varianEfektif: string[],
  opts?: { durasiDetik?: number; seed?: number; totalVarian?: number; kataCta?: number; ringkas?: boolean; namaProduk?: string; deskripsiProduk?: string; kategoriProduk?: string; gaya?: string },
): string {
  const varian = parseVarianProdukAffiliate(varianEfektif)
  if (!varian.length) return ''
  return templateDialogAffiliate({
    gaya: opts?.gaya, varian, durasiDetik: opts?.ringkas ? 10 : opts?.durasiDetik,
    seed: opts?.seed, namaProduk: opts?.namaProduk,
    deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk,
  }).script
}

/**
 * Ciri bentuk wajib dari kata tipe di nama varian. Bukti live 24 Des 2026:
 * "Kemeja Biru" tampil tetap seperti kaos biru karena prompt lama hanya
 * bilang warna/tipe berubah — model mengganti warna saja. Ciri bentuk
 * disebut eksplisit per varian supaya potongannya ikut berubah.
 */
const CIRI_BENTUK_VARIAN: Array<[RegExp, string]> = [
  [/\bkemeja\b|button[- ]?up shirt/i, 'a collared button-up shirt — pointed shirt collar, a visible row of buttons down the front placket, and shirt sleeves with cuffs; NOT a plain t-shirt'],
  [/\bpolo\b/i, 'a polo shirt — knitted polo collar with a short button placket at the neck'],
  [/\bhoodie\b/i, 'a hoodie — a visible hood resting behind the neck and a front kangaroo pocket'],
  [/\bkaos\b|t-?shirt|tee\b/i, 'a plain t-shirt — round crew neckline, short sleeves, and NO collar and NO buttons'],
  [/\bblazer\b/i, 'a blazer — structured lapels, front button opening, and tailored blazer sleeves; NOT a plain t-shirt or cardigan'],
  [/\bouter\b/i, 'an outer layer — an open-front outer garment worn over a top, with its outer silhouette clearly visible'],
  [/\bdenim\b/i, 'denim fabric — visible denim weave, stitching, and jeans-style pockets/seams'],
  [/\bjaket\b|jacket|bomber|parka/i, 'a jacket — front zipper or snap opening, jacket collar/hood, and long jacket sleeves'],
  [/\bsweater\b|rajut|knit|cardigan/i, 'a knitted sweater/cardigan — visible knit texture and ribbed cuffs and hem'],
  [/\bblus\b|blouse/i, 'a blouse — soft feminine cut with its blouse neckline and sleeves'],
  [/\bgamis\b|dress|gaun/i, 'a long dress/gamis — a flowing full-length garment shape, not a top'],
  [/\brok\b|skirt/i, 'a skirt — waistband at the top and a flared skirt silhouette'],
  [/\bcelana\b|pants|trousers|jeans|legging|shorts/i, 'pants — waistband, two separate leg openings, and full trouser legs'],
  [/\bhijab\b|kerudung|pashmina/i, 'a hijab/scarf — draped flowing fabric folds, shown as a headscarf piece'],
  [/\bsepatu\b|shoes|sneakers|sandal/i, 'a pair of shoes/sandals — both left and right shoe shown together'],
  [/\btas\b|bag|ransel|backpack|dompet|wallet/i, 'a bag — bag body with its strap/handle and zipper clearly visible'],
  [/\btopi\b|cap|hat/i, 'a cap/hat — crown and brim/visor clearly visible'],
]

function ciriBentukVarian(nama: string): string {
  for (const [pola, ciri] of CIRI_BENTUK_VARIAN) {
    if (pola.test(nama)) return ciri
  }
  return 'the exact product type named in the variant, with that type\'s characteristic shape and details clearly visible'
}

export interface SegmenVarianAffiliate {
  varian: string
  /** Detik mulai segmen (0 = awal video). */
  mulai: number
  /** Detik selesai segmen (= mulai segmen berikutnya / akhir video). */
  selesai: number
}

/** Format detik untuk prompt Inggris: 5, 2.5, 7.5 (tanpa .0 berlebih). */
function formatDetikPrompt(n: number): string {
  return String(Math.round(n * 10) / 10)
}

/**
 * Timeline segmen pamer varian: durasi video dibagi rata per varian
 * (15 dtk 3 varian → 0-5, 5-10, 10-15; 10 dtk 4 varian → 0-2.5 dst).
 * Durasi kosong/tidak valid = 15 (default affiliate). Bukti live
 * 24 Des 2026: tanpa timeline eksplisit, blok lip-sync menenggelamkan
 * ganti outfit/latar — model memakai satu atasan rajut krem sepanjang
 * video. Segmen berwaktu membuat tiap varian punya jatah tampil tegas.
 */
export function segmenVarianAffiliate(
  varianInput?: string | string[] | null,
  durasiDetik?: number,
): SegmenVarianAffiliate[] {
  const varian = parseVarianProdukAffiliate(varianInput)
  const d = Number(durasiDetik)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  if (!varian.length) return []
  const per = durasi / varian.length
  return varian.map((v, i) => ({
    varian: v,
    mulai: Math.round(i * per * 10) / 10,
    selesai: i === varian.length - 1 ? durasi : Math.round((i + 1) * per * 10) / 10,
  }))
}

/** Warna Indonesia di nama varian -> Inggris tegas untuk prompt pendek. */
const WARNA_VARIAN_EN: Array<[RegExp, string]> = [
  [/merah[- ]muda/i, 'PINK'], [/abu[- ]abu/i, 'GREY'],
  [/\bhitam\b/i, 'BLACK'], [/\bputih\b/i, 'WHITE'], [/\bbiru\b/i, 'BLUE'],
  [/\bmerah\b/i, 'RED'], [/\bhijau\b/i, 'GREEN'], [/\bkuning\b/i, 'YELLOW'],
  [/\bpink\b|merah muda/i, 'PINK'], [/\bungu\b/i, 'PURPLE'],
  [/\bcokelat\b|coklat/i, 'BROWN'], [/\babu\b|abu-abu/i, 'GREY'],
  [/\bkrem\b|cream/i, 'CREAM'], [/\bbeige\b/i, 'BEIGE'],
  [/\boranye\b|orange|jingga/i, 'ORANGE'], [/\bmarun\b|maroon/i, 'MAROON'],
  [/\bnavy\b/i, 'NAVY'], [/\btoska\b/i, 'TEAL'], [/\blilac\b/i, 'LILAC'],
  [/\bgold\b|emas/i, 'GOLD'], [/\bsilver\b|perak/i, 'SILVER'],
  [/\bterracotta\b|terakota/i, 'TERRACOTTA'], [/\bdenim\b/i, 'DENIM BLUE'],
]

function warnaVarianEn(nama: string): string {
  for (const [pola, warna] of WARNA_VARIAN_EN) if (pola.test(nama)) return warna
  return ''
}

/** Ciri bentuk versi pendek untuk prompt inti (satu frasa, bukan paragraf). */
function ciriSingkatVarian(nama: string): string {
  if (/\bkemeja\b|button[- ]?up/i.test(nama)) return 'collared button-up shirt, buttons down the front, NOT a t-shirt'
  if (/\bpolo\b/i.test(nama)) return 'polo shirt with knitted collar'
  if (/\bhoodie\b/i.test(nama)) return 'hoodie with hood and kangaroo pocket'
  if (/\bkaos\b|t-?shirt/i.test(nama)) return 'plain t-shirt, round neck, short sleeves, no collar, no buttons'
  if (/\bblazer\b/i.test(nama)) return 'blazer with lapels and front button'
  if (/\bouter\b/i.test(nama)) return 'open-front outer layer'
  if (/\bdenim\b/i.test(nama)) return 'denim garment with visible denim stitching'
  if (/\bjaket\b|jacket/i.test(nama)) return 'jacket with front zipper'
  if (/\bsweater\b|rajut|knit|cardigan/i.test(nama)) return 'knitted sweater'
  if (/\bblus\b|blouse/i.test(nama)) return 'blouse'
  if (/\bgamis\b|dress|gaun/i.test(nama)) return 'long flowing dress'
  if (/\brok\b|skirt/i.test(nama)) return 'skirt'
  if (/\bcelana\b|pants|jeans/i.test(nama)) return 'pants with two legs'
  if (/\bhijab\b|kerudung/i.test(nama)) return 'draped hijab'
  return 'exactly the product type named in the variant'
}

/** Latar segmen versi pendek — beda jelas, satu frasa. */
const LATAR_SINGKAT_VARIAN = [
  'warm cream studio', 'green city park in morning light', 'pastel-blue book room',
  'sunny cafe terrace', 'red-brick industrial cafe', 'bright sandy beach by blue sea',
  'city sidewalk with glass buildings', 'warm living room with fabric sofa',
  'soft pink pastel wall', 'mint-tiled bright kitchen',
  'terracotta porch at golden hour', 'navy backdrop with night rim light',
]

/**
 * Prompt INTI PENDEK pamer varian berorang/berjalan — satu blok tegas
 * menggantikan tumpukan blok lip-sync + staging berjalan + timeline
 * panjang + video_prompt AI. Bukti live 24 Des 2026 15:38 WIB: prompt
 * final 8.618 karakter/7 blok berlapis membuat outfit ketiga segmen
 * meleset total (sweater krem, blazer, coat, jaket kulit/denim — bukan
 * Kaos Hitam/Putih/Kemeja Biru) walau script/narasi/lip-sync/latar
 * lulus. Model video mengabaikan outfit di tengah lautan instruksi.
 * Di sini outfit segmen adalah pakaian SATU-SATUNYA yang boleh dipakai,
 * disebut dengan warna Inggris tegas + larangan atasan lain, jalan
 * terlihat lewat framing paha-ke-atas (langkah + latar bergerak) dengan
 * wajah tetap besar untuk lip-sync. Builder TIDAK lagi menyertakan
 * video_prompt AI untuk gaya ini.
 */
export function promptIntiVarianBerorangAffiliate(
  varianInput: string | string[],
  opts?: { berjalan?: boolean; durasiDetik?: number; latarSeed?: number; kataCta?: number },
): string {
  const varian = varianEfektifAffiliate(varianInput, opts?.durasiDetik ?? 15, opts?.kataCta).efektif
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen.length ? segmen[segmen.length - 1].selesai : 15
  const aksi = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible steps, gentle sway, background moving past her; camera tracks backward)'
    : 'she faces the camera'
  const barisSegmen = segmen.map((sg, i) => {
    const warna = warnaVarianEn(sg.varian)
    return `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksi}, TALKING with clearly moving lips in lip-sync, wearing EXACTLY variant ${i + 1} ${sg.varian}: ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(sg.varian)}${warna ? `, her whole torso ${warna}` : ''}; background: ${LATAR_SINGKAT_VARIAN[(i + Math.abs(Math.floor(opts?.latarSeed || 0))) % LATAR_SINGKAT_VARIAN.length]}.`
  }).join('\n')
  return [
    (opts?.berjalan ? 'TALKING WALKING MODEL — LIP-SYNC FIRST: ' : 'TALKING PRESENTER — LIP-SYNC FIRST: ')
    + `vertical 9:16, ${formatDetikPrompt(durasi)} seconds, exactly ${segmen.length} hard-cut segments. `
    + 'One Indonesian woman, same face and hairstyle in every segment, '
    + (opts?.berjalan
      ? 'MEDIUM SHOT framed from mid-thigh up so her walking steps are visible, her face LARGE in the upper frame, '
      : 'MEDIUM SHOT framed from the waist up, her face LARGE, ')
    + 'talking directly to the camera the WHOLE video: mouth opens and closes articulating every syllable in lip-sync from the first second until the final sentence ends, never a closed-mouth smile, never looking away. '
    + 'EQUAL PRIORITY, NOTHING CANCELS ANYTHING: lip-sync talking, '
    + (opts?.berjalan ? 'slow walking toward the camera, ' : '')
    + 'outfit change and background change at every hard cut are ALL mandatory.',
    barisSegmen,
    'OUTFIT RULE: in each segment the listed variant is the ONLY top she may wear — no sweater, blazer, coat, jacket, knit top, or any other top outside the segment variant, and never the same outfit across segments. '
    + 'STRICTLY NEVER one neutral cream/beige/grey knit top for the whole video. '
    + 'At each hard cut BOTH outfit and background visibly change; she keeps talking'
    + (opts?.berjalan ? ' and walking' : '')
    + ' across the cuts. No text burned into the video.',
  ].join('\n')
}

/** Latar berbeda per segmen berorang — bergilir, tidak pernah sama berurutan. */
const LATAR_BERORANG_VARIAN = [
  'a bright cream studio wall with window light',
  'a green open park under blue sky',
  'a pastel-blue room with bookshelves',
  'a cheerful sunny outdoor cafe terrace',
  'a red-brick industrial cafe wall',
  'a bright sandy beach by blue sea',
  'a city sidewalk with glass buildings at midday',
  'a warm living room with a fabric sofa',
  'a soft pink pastel wall with gentle light',
  'a bright mint-tiled kitchen',
  'a terracotta house porch at golden hour',
  'a navy backdrop with night rim light',
]

/** Suasana/latar berbeda per varian — bergilir, tidak pernah sama berurutan. */
const SUASANA_VARIAN = [
  'a warm wooden table by a morning window',
  'a white marble cafe table at midday',
  'a grey concrete studio surface in cool light',
  'a woven mat on a green garden terrace',
  'a mint-tiled bright kitchen counter',
  'a beige linen surface in a warm living room',
  'a pastel-blue desk with blurred shelves behind',
  'a terracotta balcony surface at golden hour',
  'a glass table on a beach deck with blurred sea',
  'an elegant black surface under warm spotlight',
  'a soft pink pastel studio table',
  'a bamboo table in a lakeside hut on a misty morning',
]

/**
 * Blok staging "pamer varian" untuk prompt video: produk berganti varian
 * (warna/tipe) satu per satu, tiap varian terbaca, BENTUK mengikuti tipe
 * varian, dan suasana/latar berganti jelas tiap varian. POV = tangan
 * mengangkat/menunjukkan tiap varian (tidak berubah). Berorang/berjalan =
 * TIMELINE SEGMEN berwaktu eksplisit per varian: bukti live 24 Des 2026
 * 15:12 WIB, tanpa segmen tegas blok lip-sync menenggelamkan staging
 * varian — lip-sync lulus tapi outfit rajut krem yang sama sepanjang
 * video, latar tidak berganti, jalan tidak terbukti. Tiap segmen wajib
 * memuat SEMUA unsur sekaligus: (jalan pelan) + wajah besar bicara
 * lip-sync + outfit persis varian segmen itu + latar berbeda, hard cut
 * antar segmen. Kosong bila <2 varian (satu varian bukan pamer).
 */
export function stagingVarianProdukAffiliate(
  varianInput?: string | string[] | null,
  opts?: { pov?: boolean; berjalan?: boolean; durasiDetik?: number; latarSeed?: number; kataCta?: number },
): string {
  const semuaVarian = parseVarianProdukAffiliate(varianInput)
  if (semuaVarian.length < 2) return ''
  // Hanya varian efektif per durasi yang tampil; sisanya tidak dijanjikan.
  const varian = varianEfektifAffiliate(semuaVarian, opts?.durasiDetik ?? 15, opts?.kataCta).efektif
  const geserLatar = Math.abs(Math.floor(opts?.latarSeed || 0))
  const daftar = varian.map((v, i) => `${i + 1}) ${v}`).join(', ')
  if (opts?.pov) {
    const rincian = varian.map((v, i) =>
      `Variant ${i + 1} ${v}: show ${ciriBentukVarian(v)}, in the color named in the variant, presented on ${SUASANA_VARIAN[(i + geserLatar) % SUASANA_VARIAN.length]}.`,
    ).join(' ')
    return [
      `VARIANT SHOWCASE: this product comes in ${varian.length} variants and ALL of them must be shown one by one, in this order: ${daftar}. `
      + 'Each variant lies flat on the table or is held up by the hands with empty sleeves — never worn by a person, no presenter or model appears. The hands lift and show each variant one by one close to the camera — hold it up so its shape details are clearly visible, rotate and flip it, pinch the material, then a clear hard cut to the next variant in its new setting. Camera angle and distance CHANGE with every variant (45-degree side dolly-in, top-down flat lay, low side arc, macro detail push-in, three-quarter opposite side) — never the same static top-down framing twice. Still ONLY hands visible, no face or person. '
      + rincian + ' '
      + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
      + 'SCENE MUST CHANGE WITH EVERY VARIANT: the background, surface, and lighting are clearly different for each variant as described above, with a clean hard cut between variants — never keep the same table/background for the whole video. '
      + 'Give each variant enough screen time to be clearly seen and recognized before moving to the next; never show two variants morphing into each other, and never skip a variant. '
      + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across variants — only the color, the type/shape, and the scene change as listed. '
      + 'The product stays large, sharp, and the main focus in every variant. '
      + 'Each variant stays on screen while the voiceover names that exact variant (first variant with the hook, last variant with the final sentence) — never show a variant while another variant is being named. '
      + (semuaVarian.length > varian.length ? `Only these ${varian.length} of ${semuaVarian.length} variants appear in this video; do not show any other variant. ` : '')
      + 'Do not burn variant names as text into the video; the narration names them. '
      + 'ONE full-screen scene at a time: strictly NO grid, panel, storyboard, collage, or split-screen visible in the video.',
    ].join('\n')
  }
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen[segmen.length - 1].selesai
  const aksiSegmen = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible slow steps, gentle body sway, background scenery moving past her) in a waist-up MEDIUM SHOT, face LARGE facing the camera, TALKING with clearly moving lips in lip-sync the whole segment'
    : 'she faces the camera in a waist-up MEDIUM SHOT, face LARGE, TALKING with clearly moving lips in lip-sync the whole segment while wearing/showing the variant'
  const barisSegmen = segmen.map((sg, i) =>
    `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksiSegmen}, wearing EXACTLY variant ${i + 1} ${sg.varian}: ${ciriBentukVarian(sg.varian)}, in the exact color named in the variant, the outfit filling her torso large, sharp, and clearly readable; background: ${LATAR_BERORANG_VARIAN[(i + geserLatar) % LATAR_BERORANG_VARIAN.length]}, clearly different from every other segment.`,
  ).join(' ')
  return [
    `VARIANT SHOWCASE — MANDATORY SEGMENT TIMELINE: this ${formatDetikPrompt(durasi)}-second video has exactly ${varian.length} segments, one per variant, in this order: ${daftar}. `
    + 'Lip-sync talking'
    + (opts?.berjalan ? ', slow walking, ' : ', ')
    + 'the outfit change, and the background change are ALL equally mandatory in EVERY segment — none may be dropped or traded for another. '
    + barisSegmen + ' '
    + 'At every segment hard cut BOTH the outfit AND the background visibly change to the next segment exactly as listed; the same person, same face, and same hairstyle continue across all segments, and she never stops talking with moving lips at the cuts. '
    + 'OUTFIT MUST BE EXACTLY THE SEGMENT VARIANT: the color and type named in the variant are what she wears in that segment (a black t-shirt segment is truly black, a white t-shirt segment is truly white, a blue shirt segment is a blue collared button-up shirt). '
    + 'STRICTLY NEVER one neutral cream/beige/grey knit top or any same outfit for the whole video, never a plain top that hides which variant is being shown. '
    + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
    + 'SCENE MUST CHANGE WITH EVERY SEGMENT: background and lighting are clearly different in each segment as listed — never keep the same background for the whole video. '
    + 'Never show two variants morphing into each other, never skip or merge a segment, and never a distant full-body shot, turning her back, or a silent closed-mouth smile. '
    + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across segments — only the outfit color/type and the background change as listed. '
    + 'Do not burn variant names as text into the video; the narration names them.',
  ].join('\n')
}

/**
 * Panduan script (Indonesia) agar narasi menyebut pilihan varian + CTA.
 * Berorang/berjalan: VIDEO_PROMPT wajib struktur segmen berwaktu per
 * varian (outfit + latar per segmen + bicara lip-sync), selaras timeline
 * stagingVarianProdukAffiliate supaya video_prompt AI tidak menenggelamkan
 * ganti outfit/latar. POV tetap panduan lama.
 */
export function panduanVarianProdukAffiliate(
  varianInput?: string | string[] | null,
  opts?: { pov?: boolean; berjalan?: boolean; hanger?: boolean; durasiDetik?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  const durasi = opts?.durasiDetik ?? 15
  // Varian efektif per durasi: hanya ini yang tampil + disebut. Bila
  // terpotong, script wajib mengungkap jujur "Baru k/n tampil." dan
  // dilarang menjanjikan semua varian.
  const { efektif, terlewat } = varianEfektifAffiliate(varian, durasi)
  const jujur = terlewat.length
    ? ` VIDEO ${durasi} DETIK INI HANYA MENAMPILKAN ${efektif.length} DARI ${varian.length} VARIAN: ${efektif.join(' → ')} (pertama, tengah berurutan, terakhir sebagai payoff). Narasi WAJIB mengungkap jujur dengan kalimat "Baru sebagian tampil." dan DILARANG menyebut/menjanjikan varian yang tidak tampil (${terlewat.join(', ')}).`
    : ''
  const strukturDialog = ` URUTAN DIALOG SATU KUTIPAN UTUH (selaras varian tampil): kalimat pertama = hook penasaran + nama ${efektif[0]}; sebutan berikutnya ${efektif.length > 2 ? efektif.slice(1, -1).join(', ') : 'varian berikutnya'} saat varian itu tampil; kalimat terakhir menyebut ${efektif[efektif.length - 1]} lalu CTA persis "Klik keranjang sekarang jangan sampai habis." sekali — payoff hook dibayar di varian terakhir. Di antara hook dan sebutan varian berikutnya WAJIB ada kalimat penjelasan detail bahan/fit/fungsi atau manfaat dari data produk. Dialog final di prompt hanya SATU kutipan utuh, tidak dipecah per fase dan CTA tidak dikutip ulang.`
  if (opts?.hanger) {
    return `PAMER VARIAN PEGANG HANGER: produk ini punya ${varian.length} varian: ${varian.join(', ')}.${jujur} Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${efektif.join(' → ')}), sejalan urutan hanger yang diangkat presenter, lalu tutup CTA persis "Klik keranjang sekarang jangan sampai habis." sekali saat dua varian terakhir dibandingkan kiri-kanan.${strukturDialog} DILARANG menyebut warna atau tipe apa pun di luar daftar varian tampil itu — jangan mengarang warna/tipe contoh lain. BENTUK pakaian di hanger mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, blazer berlapel, outer terbuka, denim berjahitan denim, dst — bukan pakaian sama ganti warna). VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural presenter BERJALAN santai multi-scene sambil mengangkat tiap varian tampil di hanger kayu ke depan dada, menukar hanger tanpa berhenti berjalan, berbicara sejak detik 0 sampai CTA selesai, fase terakhir memegang dua hanger sekaligus kiri-kanan, outfit presenter sendiri tetap sama sepanjang video, latar sama atau berubah ringan saja, dan lip-sync dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur fase/outfit panjang di video_prompt. DILARANG outfit presenter ikut berganti mengikuti varian, DILARANG pakaian di hanger menutupi wajah/mulut presenter, dan DILARANG grid/panel/storyboard/kolase tampil di video (satu adegan penuh).`
  }
  const dasar = `PAMER VARIAN: produk ini punya ${varian.length} varian: ${varian.join(', ')}.${jujur} Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${efektif.join(' → ')}), sejalan urutan varian yang ditampilkan video, lalu tutup CTA persis "Klik keranjang sekarang jangan sampai habis." sekali, harga tidak diucapkan.${strukturDialog} DILARANG menyebut warna atau tipe apa pun di luar daftar varian tampil itu — jangan mengarang warna/tipe contoh lain, dan jangan hanya menyebut warnanya saja tanpa nama varian lengkapnya. VIDEO_PROMPT harus menampilkan varian tampil berganti satu per satu sesuai urutan itu, tiap varian terbaca jelas, BENTUK mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, blazer berlapel, outer terbuka, denim berjahitan denim, dst — bukan pakaian sama ganti warna), dan suasana/latar/cahaya berganti jelas tiap varian dengan potongan transisi yang tegas. DILARANG grid/panel/storyboard/kolase tampil di video — satu adegan penuh sejak frame pertama.`
  if (opts?.pov) return dasar
  return dasar
    + ' VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural transisi outfit per varian, '
    + (opts?.berjalan ? 'jalan pelan, ' : '')
    + 'lip-sync, dan latar per segmen dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur segmen/outfit panjang di video_prompt. '
    + 'DILARANG menyebut outfit lain di luar varian (sweater/blazer/coat/jaket/atasan netral) di video_prompt.'
}


/**
 * Ucapan affiliate SATU KUTIPAN UTUH untuk SEMUA gaya — satu sumber
 * client+server. Analisis 2 sampel live 26 Des 2026 malam (15 dtk,
 * pamer berjalan): kamera sinematik oke tapi lip-sync/narasi berantakan
 * kata anomali. Akar di kode: dialog dipecah jadi banyak kutipan per
 * fase outfit sehingga Omni mengimprovisasi di celah antar potongan,
 * ditambah blok meta berlapis panjang yang terbukti diabaikan model.
 * Sekarang dialog (script+CTA) dikutip persis SATU kali utuh, CTA tidak
 * dikutip ulang, aturannya ringkas natural dalam kalimat adegan:
 * speaker lock satu pembicara (POV narator off-camera, berorang
 * presenter), kata pertama hook di detik 0, tempo 1,8 kata/detik,
 * jeda napas pendek hanya antar kalimat, selesai deadline durasi-1,
 * sesudahnya mulut tertutup hening, anti anomali/gibberish/
 * pengulangan/sapaan/kata asing, mulut terlihat tiap shot berorang
 * (tidak membelakangi/menutupi mulut), lip-sync artikulasi tiap
 * suku kata.
 */
/** Deadline selesai ucapan per durasi x tingkat retry (detik). */
export function deadlineUcapanTingkatAffiliate(durasiDetik?: number, tingkatSederhana = 0): number {
  const durasi = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const tingkat = Math.max(0, Math.min(3, Math.floor(tingkatSederhana || 0)))
  // Selesai lebih awal dari deadline lama (15 dtk: 14 -> 13,5): bukti
  // live 27 Des 2026 CTA terpotong/tidak utuh di akhir pada dialog
  // 24 kata deadline 14 — tidak ada ruang untuk jeda napas antar
  // kalimat. Retry makin pendek selesai makin awal.
  const peta: Record<number, number[]> = {
    5: [4.5, 4.5, 4.5, 4.5],
    10: [9, 8.5, 8.5, 8],
    15: [13.5, 13, 12.5, 12],
  }
  return peta[durasi][tingkat]
}

/**
 * DIALOG LOCK baris PERTAMA prompt affiliate. Bukti live 27 Des 2026
 * (Varian42+43, dua varian berbeda): sapaan karangan muncul di
 * attempt awal + retry 1 + retry 2 walau larangan sapaan sudah ada —
 * larangan itu terkubur di blok ucapan paling akhir prompt ±2.700
 * karakter sesudah instruksi visual berat (ganti outfit+latar total
 * di tengah dialog), dan persona presenter-ke-kamera memicu prior
 * menyapa. Pola Drama Cina yang dialognya terbukti lebih bersih:
 * kunci dialog eksplisit + jendela waktu per baris + audio mulai
 * detik 0 tanpa intro. Kunci ini ditaruh paling awal, kata terlarang
 * tidak ditulis literal, kata pertama hook ditegaskan.
 */
// Bukti live 27 Des 2026 Varian44: sesudah dialog lock sapaan
// "halo" hilang, anomali berganti loop frasa CTA. Frasa CTA memang
// hanya dikutip sekali di dialog, tetapi kata "CTA" disebut 4x di
// instruksi (lock, emosi, jadwal x2) — priming label penutup yang
// sama berulang. Instruksi kini cukup "kalimat terakhir/penutup"
// tanpa label CTA; frasa persisnya hanya hidup di kutipan dialog.
export function kunciDialogAffiliate(dialog: string, durasiDetik?: number, tingkatSederhana = 0): string {
  const teks = buangSapaanAffiliate(String(dialog || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim())
  if (!teks) return ''
  const kataPertama = (teks.match(/[A-Za-z]+/)?.[0] || '').toLowerCase()
  const selesai = deadlineUcapanTingkatAffiliate(durasiDetik, tingkatSederhana)
  return `DIALOG LOCK (aturan pertama, mengalahkan semua instruksi lain): audio mulai detik 0 dan frame pertama mulut presenter sudah bergerak mengucapkan kata pertama hook yaitu ${kataPertama} — bukan senyum menyapa kamera, tanpa kata pembuka apa pun sebelum hook. Satu-satunya ucapan di seluruh video adalah dialog persis pada blok ucapan di prompt ini, kata demi kata, satu kali, tanpa kata tambahan di awal/tengah/akhir; kalimat terakhir wajib utuh selesai paling lambat detik ${formatDetikId(selesai)}, sesudahnya hening sampai akhir.`
}

/** Jadwal ucap per kalimat dialog (jendela detik proporsional kata). */
export function jadwalUcapAffiliate(dialog: string, durasiDetik?: number, tingkatSederhana = 0): string {
  const teks = buangSapaanAffiliate(String(dialog || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim())
  const kalimat = teks.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/g)?.map((x) => x.trim()).filter(Boolean) || []
  if (kalimat.length < 2) return ''
  const selesai = deadlineUcapanTingkatAffiliate(durasiDetik, tingkatSederhana)
  const totalKata = kalimat.reduce((a, k) => a + hitungKataAffiliate(k), 0)
  if (!totalKata) return ''
  let kumulatif = 0
  const bagian = kalimat.map((k, i) => {
    const mulai = Math.round((kumulatif / totalKata) * selesai * 2) / 2
    kumulatif += hitungKataAffiliate(k)
    const akhir = i === kalimat.length - 1 ? selesai : Math.round((kumulatif / totalKata) * selesai * 2) / 2
    const label = i === kalimat.length - 1 ? 'kalimat terakhir' : `kalimat ${i + 1}`
    return `${label} detik ${formatDetikId(mulai)}-${formatDetikId(akhir)}`
  })
  return `Jadwal ucap wajib: ${bagian.join(', ')}; kalimat terakhir utuh di jendelanya, tidak terpotong akhir video.`
}

export function ucapanSatuKutipanAffiliate(dialog: string, durasiDetik?: number, pov = false, tingkatSederhana = 0): string {
  const teks = buangSapaanAffiliate(String(dialog || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim())
  const durasi = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const tingkat = Math.max(0, Math.min(3, Math.floor(tingkatSederhana || 0)))
  const selesai = deadlineUcapanTingkatAffiliate(durasi, tingkat)
  // Tempo ucap yang DIINSTRUKSIKAN = tempo natural Omni terukur
  // ±2 kata/detik (lihat KATA_PER_DETIK_NARASI_AFFILIATE): dialog
  // 24 kata @1,8 = 13,3 dtk + jeda antar kalimat menabrak deadline
  // sehingga CTA terpotong (bukti live 27 Des 2026 cakupan 76-81%).
  // @2,0 = 12 dtk + jeda muat sebelum detik 13,5. Target kata tidak
  // berubah; retry dialognya lebih pendek jadi temponya turun.
  const tempo = ['2,0', '1,9', '1,8', '1,7'][tingkat]
  // Kata terlarang TIDAK ditulis literal dan konsepnya tidak diulang
  // berkali-kali (priming): cukup tegaskan kata pertama hook dan
  // tanpa kata apa pun sebelumnya. Kunci lengkapnya di baris pertama
  // prompt (kunciDialogAffiliate).
  const kataPertama = (teks.match(/[A-Za-z]+/)?.[0] || '').toLowerCase()
  const larangan = `ATURAN SUARA PALING KERAS: suara pertama wajib langsung kata pertama hook yaitu ${kataPertama}, tanpa kata apa pun sebelumnya, di tengah, atau sesudah dialog`
  const emosi = 'EMOSI GREGET: SEMANGAT ekspresif, tidak lemes; hook menghentak, intonasi naik turun, kalimat penutup mendesak'
  const jadwal = jadwalUcapAffiliate(teks, durasi, tingkat)
  const aturan = `${larangan}; ${emosi}; mulai detik 0 kata pertama hook, tempo natural jelas ${tempo} kata/detik, jeda napas pendek antar kalimat, selesai paling lambat detik ${formatDetikId(selesai)}, lalu hening singkat sampai akhir, berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali tanpa kata tambahan/asing/pengulangan/kata anomali/gibberish/bunyi karangan: "${teks}"`
  const abaikan = 'Abaikan semua teks, logo, dan label di gambar referensi, jangan diucapkan atau ditampilkan.'
  if (pov) {
    return `Satu narator off-camera satu-satunya pembicara, tidak ada orang berbicara di kamera: voiceover Bahasa Indonesia native Omni Flash 1.2, bukan TTS dan bukan musik saja, ${aturan}. ${jadwal ? `${jadwal} ` : ''}Suara narator jernih tanpa gema, semangat greget, tidak lemes. ${abaikan}`
  }
  return `Presenter satu-satunya pembicara, tanpa narator/suara lain: ${aturan}. Mulut tertutup selama hening sesudah dialog. ${jadwal ? `${jadwal} ` : ''}Saat berbicara wajah antusias bersemangat menghadap kamera, gestur ekspresif; mulut terlihat jelas tidak tertutup dan tidak membelakangi kamera; bibir bergerak sinkron lip-sync mengartikulasikan tiap suku kata persis dengan suaranya yang jernih tanpa gema. ${abaikan}`
}

/**
 * Pertahanan terakhir prompt: script yang tidak terstruktur (ultra
 * pendek tanpa hook menantang/detail/CTA kuat, atau mengandung kata
 * anomali) dibangun ulang template terstruktur sebelum dikutip ke
 * Omni, jalur mana pun yang memanggil prompt builder. Retry tingkat
 * 2-3 yang memang lebih sederhana tidak dibangun ulang penuh.
 */
export function dialogTerstrukturAffiliate(opts: {
  script: string
  cta?: string
  gaya?: string
  varian?: string[]
  durasiDetik?: number
  seed?: number
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
  tingkatSederhana?: number
}): string {
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const scriptRapi = buangSapaanAffiliate(String(opts.script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim())
  const scriptBersih = scriptRapi.replace(/\s*klik keranjang(?: sekarang(?: jangan sampai habis)?)?[.!?…]?$/i, '').trim()
  if (!scriptBersih) return String(opts.cta || '').trim() ? ctaAffiliate(durasi) : ''
  const cta = ctaAffiliate(durasi)
  const dialog = `${/[.!?…]$/.test(scriptBersih) ? scriptBersih : `${scriptBersih}.`} ${cta}`
  // Dialog retry tingkat 1-3 terstruktur by construction
  // (dialogSederhanaAffiliate) dan WAJIB dikutip apa adanya: membangun
  // ulang template di sini membuat dialog terkirim beda dari script
  // yang diaudit transkripnya (anomali palsu).
  if ((opts.tingkatSederhana || 0) >= 1) return dialog
  const varian = parseVarianProdukAffiliate(opts.varian)
  const salah = validasiTemplateDialogAffiliate({
    script: scriptBersih, cta, gaya: opts.gaya, varian, durasiDetik: durasi,
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk, kategoriProduk: opts.kategoriProduk,
  })
  if (!salah.length) return dialog
  const t = templateDialogAffiliate({
    gaya: opts.gaya, varian, durasiDetik: durasi, seed: opts.seed || 0,
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk, kategoriProduk: opts.kategoriProduk,
  })
  return `${t.script} ${t.cta}`
}

/**
 * Blok ucapan prompt affiliate (kompatibilitas pemanggil lama):
 * script+CTA digabung jadi satu dialog lalu dikutip SATU kali utuh
 * lewat ucapanSatuKutipanAffiliate, untuk gaya apa pun.
 */
export function blokUcapanAffiliate(opts: {
  script: string
  cta?: string
  durasiDetik?: number
  pov: boolean
  berjalan?: boolean
  pamerVarian?: boolean
  hanger?: boolean
  tingkatSederhana?: number
  gaya?: string
  varian?: string[]
  seed?: number
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
}): string {
  const dialog = dialogTerstrukturAffiliate({
    script: opts.script, cta: opts.cta, gaya: opts.gaya, varian: opts.varian,
    durasiDetik: opts.durasiDetik, seed: opts.seed, namaProduk: opts.namaProduk,
    deskripsiProduk: opts.deskripsiProduk, kategoriProduk: opts.kategoriProduk,
    tingkatSederhana: opts.tingkatSederhana,
  })
  if (!dialog) {
    return opts.pov
      ? 'Tidak ada voiceover, dialog, atau kata apa pun di seluruh video.'
      : 'Presenter tidak berbicara, mulut tertutup dan hening sepanjang video, tanpa suara orang lain.'
  }
  return ucapanSatuKutipanAffiliate(dialog, opts.durasiDetik, opts.pov, opts.tingkatSederhana)
}

/**
 * Staging terkunci per gaya — SATU sumber untuk master prompt dan
 * prompt video klien/bulk. Audit 27 Des 2026: staging gaya hanya ada
 * di master prompt tersimpan, tetapi prompt video gaya berorang
 * bervarian mengabaikan video_prompt itu sehingga UGC/Demo/Review/
 * Unboxing/Listicle/Comparison/Problem/Storytelling menghasilkan
 * prompt yang identik persis. Builder prompt wajib menyisipkan
 * kalimat staging ini supaya tiap gaya benar-benar beda adegannya.
 */
export function stagingGayaAffiliate(style?: string | null): string {
  const gaya = String(style || '').trim()
  if (gaya === 'Produk Saja Tanpa Tangan') return 'Produk saja tanpa tangan dan tanpa orang: produk dari foto referensi tampil besar di tengah, kamera bergerak pelan mengelilingi produk, varian berganti satu per satu di tempat yang sama, tidak ada tangan, wajah, atau badan sama sekali.'
  if (gayaPovAffiliate(gaya)) return 'POV tangan saja tanpa wajah: kamera mata pemilik tangan melihat ke bawah, hanya dua tangan dan produk dari foto referensi, tanpa orang/wajah/badan/grid/poster.'
  if (gayaHangerAffiliate(gaya)) return 'Presenter dari foto karakter berjalan sambil mengangkat pakaian tiap varian di hanger kayu, pakaian tergantung bukan dipakai, fase CTA dua hanger kiri-kanan sampai frame terakhir, outfit presenter tetap.'
  if (gayaBerjalanAffiliate(gaya)) return 'Model dari foto karakter berjalan natural multi-scene angle depan/samping/tiga perempat, outfit berganti persis per varian, mulut terlihat berbicara, tidak membelakangi kamera.'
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
  return peta[gaya] || 'Presenter dari foto karakter berbicara ke kamera sambil menunjukkan produk dari foto referensi tanpa menutupi mulut.'
}

/**
 * Prompt gaya Produk Saja Tanpa Tangan — satu builder bersama
 * klien+server+master. Dulu tiga salinan string manual menyimpang:
 * fallback klien/server menulis "selesai paling lambat detik 14"
 * untuk video 5/10 detik juga, master prompt menyuruh "produk dan
 * karakter persis foto referensi" padahal tanpa orang, dan urutan
 * varian tidak disebut. Di sini: tanpa karakter/orang sama sekali,
 * varian tampil berurutan sesuai fase dialog, voiceover satu
 * kutipan dengan tempo/deadline per durasi yang sama seperti gaya
 * lain (ucapanSatuKutipanAffiliate pov=true).
 */
export function promptProdukTanpaTanganAffiliate(opts: {
  script: string
  cta?: string
  durasiDetik?: number
  varian?: string[] | string
  background?: string
  namaProduk?: string
  deskripsiProduk?: string
  kategoriProduk?: string
  seed?: number
  tingkatSederhana?: number
}): string {
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const varianSemua = parseVarianProdukAffiliate(opts.varian)
  const varian = varianSemua.length >= 2
    ? varianEfektifAffiliate(varianSemua, durasi, hitungKataAffiliate(ctaAffiliate(durasi))).efektif
    : varianSemua
  const dialog = dialogTerstrukturAffiliate({
    script: opts.script, cta: opts.cta, gaya: 'Produk Saja Tanpa Tangan',
    varian, durasiDetik: durasi, seed: opts.seed,
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
    kategoriProduk: opts.kategoriProduk, tingkatSederhana: opts.tingkatSederhana,
  })
  const faseVarian = varian.length >= 2
    ? ` Varian tampil berganti satu per satu persis urutan dialog: ${varian.join(', lalu ')}; tiap varian tampil besar di tempat yang sama dengan potongan tegas, bentuk dan warna persis namanya, tidak ada varian lain.`
    : ''
  return [
    kunciDialogAffiliate(dialog, durasi, opts.tingkatSederhana),
    `Video vertikal 9:16 tepat ${durasi} detik${opts.background ? `, background ${opts.background}` : ''}. ${stagingGayaAffiliate('Produk Saja Tanpa Tangan')}${faseVarian} Produknya sama persis seperti foto referensi produk (bentuk dan warna, polos tanpa tulisan/logo). Tanpa grid, poster, teks, ikon keranjang, atau label harga; visual bersih tanpa glitch/morph/flicker.`,
    dialog
      ? ucapanSatuKutipanAffiliate(dialog, durasi, true, opts.tingkatSederhana)
        + ' Voiceover ini WAJIB terdengar jelas mulai detik 0 sampai CTA selesai; video tanpa voiceover adalah kegagalan. TANPA MUSIK: tidak ada musik latar sama sekali, hanya voiceover jernih dekat mikrofon.'
      : 'Tidak ada voiceover, dialog, atau kata apa pun di seluruh video.',
  ].filter(Boolean).join('\n')
}

/** Ciri bentuk versi Indonesia singkat untuk prompt natural. */
function ciriSingkatVarianId(nama: string): string {
  if (/\bkemeja\b|button[- ]?up/i.test(nama)) return 'kemeja berkerah berkancing di depan, bukan kaos'
  if (/\bpolo\b/i.test(nama)) return 'kaos polo berkerah rajut'
  if (/\bhoodie\b/i.test(nama)) return 'hoodie bertudung dengan kantong depan'
  if (/\bkaos\b|t-?shirt/i.test(nama)) return 'kaos polos kerah bulat lengan pendek tanpa kancing'
  if (/\bblazer\b/i.test(nama)) return 'blazer berkerah lapel berkancing depan'
  if (/\bouter\b/i.test(nama)) return 'outer terbuka dipakai di luar atasan'
  if (/\bdenim\b/i.test(nama)) return 'pakaian denim dengan jahitan denim terlihat'
  if (/\bjaket\b|jacket/i.test(nama)) return 'jaket dengan ritsleting depan'
  if (/\bsweater\b|rajut|knit|cardigan/i.test(nama)) return 'sweater rajut'
  if (/\bblus\b|blouse/i.test(nama)) return 'blus'
  if (/\bgamis\b|dress|gaun/i.test(nama)) return 'dress panjang mengalir'
  if (/\brok\b|skirt/i.test(nama)) return 'rok'
  if (/\bcelana\b|pants|jeans/i.test(nama)) return 'celana panjang berkaki dua'
  if (/\bhijab\b|kerudung/i.test(nama)) return 'hijab menjuntai'
  return 'persis tipe produk yang disebut namanya'
}

/** Latar natural beda KATEGORI lokasi+suasana/cahaya, satu frasa Indonesia. */
// 12 kategori berbeda (studio/taman/ruangan/kafe/bata/pantai/jalan
// kota/ruang tamu/pastel/dapur/teras senja/navy malam): seed berurutan
// selalu beda kategori, jadi 10 generate berurutan background-nya
// benar-benar beda, bukan hanya geser sudut/warna yang mirip. Dipakai
// pamer varian berorang (per fase), hanger tanpa suasana pilihan, dan
// gaya berorang lain.
const LATAR_NATURAL_VARIAN = [
  'dinding studio krem polos terang',
  'taman hijau terbuka langit biru',
  'ruangan biru pastel rak buku',
  'teras kafe cerah siang hari',
  'dinding bata merah kafe industrial',
  'tepi pantai berpasir terang laut biru',
  'jalan kota gedung kaca siang hari',
  'ruang tamu hangat sofa kain lembut',
  'dinding merah muda pastel cahaya lembut',
  'dapur terang ubin hijau mint',
  'teras rumah terakota cahaya senja',
  'latar biru navy cahaya tepi malam',
]

/**
 * Lokasi pamer berjalan beda KATEGORI lokasi+suasana/cahaya per seed.
 * Analisis 2 sampel live 26 Des 2026 malam: dua generate pamer berjalan
 * sama-sama rooftop senja skyline sangat mirip (hanya outfit biru->abu
 * yang beda) karena seed lama hanya menggeser sudut di kompleks rooftop
 * yang sama. Sekarang seed memilih satu dari 12 kategori lokasi yang
 * jelas beda (taman pagi, trotoar kota siang, teras kafe sore, pantai,
 * rooftop senja hanya 1 dari 12, atrium mall, gang kota tua, tepi
 * danau pagi, studio pastel, kebun bunga, perbukitan hijau, area
 * kuliner malam) — seed berurutan tidak pernah lokasi mirip. Di dalam
 * satu video tetap multi-scene di lokasi itu: spot berganti tiap shot,
 * angle depan/samping profil/tiga perempat, kamera tracking.
 */
export const LOKASI_BERJALAN_AFFILIATE = [
  { nama: 'taman kota pagi', pembuka: 'taman kota hijau cahaya pagi cerah di antara pepohonan rindang', spot: ['jalan setapak di antara pepohonan rindang', 'tepi danau kecil taman yang tenang', 'hamparan rumput dekat bangku taman'] },
  { nama: 'trotoar jalan kota siang', pembuka: 'trotoar jalan kota terang siang hari berlatar gedung pertokoan tanpa tulisan', spot: ['trotoar lebar depan gedung kaca', 'perempatan kota dengan lampu jalan modern', 'deretan pohon trotoar berlatar gedung tinggi'] },
  { nama: 'teras kafe sore', pembuka: 'teras kafe outdoor sore hari dengan payung dan meja kayu', spot: ['meja kayu di bawah payung kafe', 'sudut teras dekat tanaman pot besar', 'area duduk outdoor berlampu gantung hangat'] },
  { nama: 'pantai siang', pembuka: 'boardwalk tepi pantai berpasir terang dengan laut biru siang hari', spot: ['dek kayu menghadap laut biru', 'jalan pasir dekat pohon kelapa', 'tepi pantai dengan ombak kecil di kejauhan'] },
  { nama: 'rooftop senja', pembuka: 'teras rooftop modern berlatar skyline kota senja keemasan', spot: ['tepi railing rooftop dengan skyline kota senja', 'area lounge rooftop berlampu hangat', 'pergola rooftop dengan pemandangan kota'] },
  { nama: 'atrium mall siang', pembuka: 'atrium mall terang dengan langit-langit kaca siang hari', spot: ['koridor atrium berlatar etalase buram tanpa tulisan', 'area terbuka dekat tangga melengkung mall', 'dekat tanaman indoor dan cahaya kaca atrium'] },
  { nama: 'gang kota tua sore', pembuka: 'gang kota tua jalan batu bata cahaya sore hangat', spot: ['jalan batu bata di antara bangunan tua berwarna', 'sudut gang dekat lampu jalan klasik', 'teras bangunan tua dengan jendela kayu besar'] },
  { nama: 'tepi danau pagi', pembuka: 'dek kayu tepi danau tenang cahaya pagi lembut', spot: ['dek kayu menghadap air danau tenang', 'jalan setapak dekat pepohonan tepi danau', 'dermaga kecil dengan perahu kayu di kejauhan'] },
  { nama: 'studio pastel terang', pembuka: 'studio foto terang berlatar pastel lembut cahaya difus', spot: ['latar pastel polos cahaya difus', 'sudut studio dekat jendela besar terang', 'area studio dengan bayangan lembut di lantai'] },
  { nama: 'kebun bunga siang', pembuka: 'kebun bunga warna-warni siang hari langit biru', spot: ['jalan setapak di antara hamparan bunga', 'dekat lengkung tanaman berbunga', 'area bunga kuning dan merah muda terang'] },
  { nama: 'perbukitan hijau cerah', pembuka: 'jalan setapak perbukitan hijau langit biru cerah', spot: ['setapak rumput dengan bukit hijau di kejauhan', 'punggung bukit berangin sejuk', 'dekat pohon tunggal di padang rumput luas'] },
  { nama: 'area kuliner malam', pembuka: 'area kuliner outdoor malam hari berlampu gantung hangat tanpa keramaian', spot: ['deretan meja kayu berlampu gantung', 'sudut area kuliner dekat tanaman hias', 'jalan paving dengan lampu taman hangat'] },
] as const

/**
 * Desain visual estetik per seed (12 desain): color grade + cahaya +
 * gerakan kamera berbeda, supaya 10 generate desainnya beda semua
 * walau gaya/produk sama. Satu frasa pendek, tidak menenggelamkan
 * prompt inti (bukti live: prompt berlapis panjang diabaikan model).
 */
export const DESAIN_VISUAL_AFFILIATE = [
  'desain cahaya pagi hangat, dolly pelan',
  'desain studio terang segar, tracking halus',
  'desain senja keemasan sinematik, arc pelan',
  'desain pastel dreamy difus, push-in pelan',
  'desain studio gelap dramatis, zoom halus',
  'desain hijau segar matahari cerah, handheld halus',
  'desain minimalis abu-abu bersih, pan pelan',
  'desain krem linen hangat, tilt halus',
  'desain merah muda glow lembut, orbit pelan',
  'desain hijau mint cerah, tracking mundur',
  'desain terakota cahaya sore, dolly menyamping',
  'desain navy elegan cahaya tepi, push-in mantap',
] as const

export function desainVisualAffiliate(seed?: number): string {
  return DESAIN_VISUAL_AFFILIATE[Math.abs(Math.floor(seed || 0)) % DESAIN_VISUAL_AFFILIATE.length]
}

/** Format detik Indonesia: 5, 2,5, 7,5. */
function formatDetikId(n: number): string {
  return formatDetikPrompt(n).replace('.', ',')
}

/** Potong teks bebas (deskripsi/catatan/video_prompt) agar prompt tetap ringkas. */
function potongRingkas(teks: string, maks: number): string {
  const t = String(teks || '').replace(/\s+/g, ' ').trim()
  return t.length <= maks ? t : `${t.slice(0, maks - 1).trimEnd()}…`
}

/**
 * Susun prompt video affiliate BERORANG secara NATURAL dan ringkas,
 * seperti prompt yang ditulis manusia langsung di UI Omni: satu adegan
 * mengalir, transisi outfit disebut sebagai kejadian dalam adegan,
 * dialog Indonesia persis dalam tanda kutip sebagai ucapan model.
 *
 * Bukti live 24 Des 2026 16:57 WIB: prompt terstruktur panjang pola
 * Dracin (contoh terukur 7.718 karakter / 10 blok meta: SCENE STAGE,
 * HARD RULES, CONTINUITY/WARDROBE LOCK, LANGUAGE LOCK, STYLE,
 * PRESENTER, ACTION TIMELINE, DIALOGUE ber-timestamp, AUDIO, NEGATIVE
 * PROMPT) membuat model jalan pelan + wajah konsisten, TAPI transisi
 * outfit tidak terjadi sama sekali (kaos hitam sepanjang video) dan
 * narasi jadi karangan generik, bukan script+CTA. Hipotesis Citra:
 * Omni bisa transisi lewat prompt dengan narasi satu utuh; yang
 * menghalangi adalah blok meta berlapis. Karena itu pengunci bahasa/
 * outfit dipertahankan seperlunya di dalam kalimat adegan, tanpa blok
 * meta. Satu builder shared = paritas client/server. POV tidak memakai
 * builder ini (voiceover tangan saja, tidak berubah).
 */
/**
 * Gender karakter dari catatan, menghormati negasi: "bukan pria, wanita
 * 25" adalah wanita; "bukan wanita, pria 30an" adalah pria. Token
 * gender terakhir yang tidak dinegasikan yang menang. Dipakai builder
 * berorang agar subjek tidak dikunci "wanita" hardcoded — keluhan
 * pengguna 24 Des 2026: foto karakter laki-laki berubah jadi wanita.
 * Tanpa catatan & tanpa foto, default lama (wanita) dipertahankan.
 */
const TOKEN_PRIA = new Set(['pria', 'laki-laki', 'cowok', 'male', 'man', 'bapak', 'ayah'])
const TOKEN_WANITA = new Set(['wanita', 'perempuan', 'cewek', 'female', 'woman', 'ibu'])
const TOKEN_NEGASI = new Set(['bukan', 'tidak', 'jangan', 'non', 'tanpa'])

function genderDariCatatan(catatan?: string | null): 'pria' | 'wanita' | null {
  const kata = String(catatan || '').toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean)
  let hasil: 'pria' | 'wanita' | null = null
  kata.forEach((k, i) => {
    const bersih = k.replace(/^non-/, '')
    const gender = TOKEN_PRIA.has(bersih) ? 'pria' : TOKEN_WANITA.has(bersih) ? 'wanita' : null
    if (!gender) return
    // Negasi hanya berlaku untuk token gender tepat sesudahnya:
    // "bukan pria, wanita 25" -> wanita, bukan ikut ternagasi.
    const dinegasikan = k.startsWith('non-') || TOKEN_NEGASI.has(kata[i - 1] || '')
    if (!dinegasikan) hasil = gender
  })
  return hasil
}

export function karakterPriaAffiliate(catatan?: string | null): boolean {
  return genderDariCatatan(catatan) === 'pria'
}

export function karakterWanitaAffiliate(catatan?: string | null): boolean {
  return genderDariCatatan(catatan) === 'wanita'
}

/**
 * Catatan karakter yang aman masuk prompt: kutipan dibuang (tidak bisa
 * menyisipkan dialog), dan bila foto karakter ada, kata gender dibuang
 * dari catatan supaya tidak bertabrakan dengan foto — gender/identitas
 * patokannya foto referensi, catatan hanya detail non-gender.
 */
export function catatanKarakterAmanAffiliate(catatan?: string | null, adaKarakter = false): string {
  let teks = bersihkanKutipanAffiliate(catatan)
  if (adaKarakter && teks) {
    teks = teks
      .replace(/\b(bukan|tidak|jangan)?\s*(pria|laki-laki|cowok|male|man|bapak|ayah|wanita|perempuan|cewek|female|woman|ibu)\b/gi, ' ')
      .replace(/\s*,\s*,/g, ',')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }
  return teks
}


/**
 * Prompt POV natural satu adegan (pola berorang yang terbukti): adegan
 * tangan+produk bahasa Indonesia mengalir di depan, voiceover lock
 * sesudahnya. Bukti live 25 Des 2026: prompt POV berlapis Inggris
 * (voiceover lock + staging panjang) membuat model mengarang presenter
 * memakai produk, dan media storyboard membuat poster dianimasikan.
 * POV sekarang tanpa media storyboard (lihat siapkanMedia) dan adegan
 * ini mengunci: kamera mata pemilik tangan, hanya tangan + produk di
 * meja, pakaian tidak dipakai siapa pun.
 */
export function susunPromptPovAffiliate(opts: {
  script: string
  cta?: string
  durationSeconds?: number
  style?: string | null
  varianProduk?: string[]
  /** Background master per varian (tersimpan di outfit "Latar: ..."). */
  background?: string
  latarSeed?: number
  adaProduk?: boolean
  audioMode?: string | null
  tingkatSederhana?: number
}): string {
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  const review = String(opts.style || '').trim() === GAYA_REVIEW_POV
  const varianSemua = parseVarianProdukAffiliate(opts.varianProduk)
  const sinematik = String(opts.audioMode || '').trim() === 'sinematik'
  const varian = varianSemua.length >= 2
    ? varianEfektifAffiliate(varianSemua, durasi, sinematik ? 0 : hitungKataAffiliate(CTA_WAJIB_AFFILIATE)).efektif
    : varianSemua
  const latar = LATAR_POV_AFFILIATE[Math.abs(Math.floor(opts.latarSeed || 0)) % LATAR_POV_AFFILIATE.length]
  const backgroundPov = bersihkanKutipanAffiliate(opts.background)
  const pembuka = `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh, kamera POV seperti mata pemilik tangan yang melihat ke bawah ke ${latar}${backgroundPov ? ` di ${backgroundPov}` : ''}. `
    + 'Di seluruh video HANYA terlihat permukaan meja, dua tangan, dan produknya — tidak ada orang, wajah, kepala, badan, presenter, atau model sama sekali, dan produk tidak dipakai siapa pun. '
  let adegan: string
  if (varian.length >= 2) {
    const segmen = segmenVarianAffiliate(varian, durasi)
    const aksi = [
      // Unboxing POV bervarian tetap membuka paket dulu di fase
      // pertama; Review POV langsung mengangkat produk.
      review
        ? 'kedua tangan mengangkatnya mendekati kamera lalu merapikannya terhampar di meja, jari menelusuri kerah dan kancingnya'
        : 'kedua tangan membuka paket tersegel di meja, mengeluarkan produknya, lalu mengangkatnya mendekati kamera dan merapikannya terhampar di meja',
      'kedua tangan membaliknya, mencubit dan meregangkan bahannya pelan, lalu mengangkatnya lagi mendekati kamera',
      'kedua tangan mengangkatnya paling dekat ke kamera, menepuk dan merapikan lengan serta sakunya, lalu mempersembahkannya di tengah frame',
    ]
    adegan = segmen.map((sg, i) => {
      const pakaian = `${sg.varian} (${ciriSingkatVarianId(sg.varian)})`
      const kalimat = i === 0
        ? `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ${pakaian} terhampar di meja dan ${aksi[0]}.`
        : `Tepat di detik ke-${formatDetikId(sg.mulai)} potong ke ${pakaian} terhampar di meja yang sama, ${aksi[Math.min(i, aksi.length - 1)]}.`
      return kalimat
    }).join(' ')
      + ' Tiap varian hanya tampil di fasenya, pakaian selalu terhampar atau dipegang tangan dengan lengan kosong menjuntai, tidak pernah dipakai orang.'
  } else if (review) {
    adegan = 'Kedua tangan mengangkat produk mendekati kamera, memutar dan membaliknya memperlihatkan semua sisi, jari menunjuk dan menelusuri detailnya, mencubit bahannya, lalu mempersembahkannya di tengah frame. Kamera bergerak hidup: mendekat, bergeser menyamping, close-up detail, lalu mundur — bukan diam dari atas saja.'
  } else {
    adegan = 'Kedua tangan meletakkan paket tersegel di meja, membuka segel dan kemasannya langkah demi langkah, mengangkat produk keluar mendekati kamera, memutar dan membaliknya memperlihatkan detailnya, lalu mempersembahkannya di tengah frame di samping kemasan terbuka. Kamera bergerak hidup: mendekat, bergeser menyamping, close-up detail, lalu mundur — bukan diam dari atas saja.'
  }
  const larangan = 'Tidak ada grid, panel, storyboard, poster, banner, teks judul, ikon keranjang, label harga, podium display, atau produk melayang sendiri; tangan terlihat memegang atau menyentuh produk di setiap shot. Visual bersih tanpa glitch: tangan anatomi normal lima jari, tidak ada jari tambahan/menyatu, produk tidak berubah bentuk/warna sendiri, tidak berkedip/morph, gerakan halus natural. ' + desainVisualAffiliate(opts.latarSeed) + '.'
  const referensi = opts.adaProduk
    ? 'Produknya sama persis seperti foto referensi produk (bentuk dan warna, polos tanpa tulisan/logo), berubah mengikuti varian.'
    : ''
  const tingkatPov = Math.max(0, Math.min(3, Math.floor(opts.tingkatSederhana || 0)))
  if (tingkatPov >= 2) {
    adegan = varian.length >= 2
      ? `Kamera diam dari atas meja. Tangan menunjukkan ${varian.join(', lalu ')} satu per satu dengan potongan tegas, gerakan sangat pelan.`
      : 'Kamera diam dari atas meja. Tangan memegang produk di tengah frame, gerakan sangat pelan.'
  }
  const adeganPenuh = pembuka + adegan + ' ' + larangan + (referensi ? ' ' + referensi : '')
  if (sinematik) {
    return [
      adeganPenuh,
      'AUDIO SINEMATIK: tidak ada ucapan, voiceover, dialog, atau kata apa pun di seluruh video. Hanya musik latar sinematik instrumental yang elegan dan suara alami tangan menyentuh produk/bahan, mengalir dari awal sampai akhir.',
    ].join('\n')
  }
  // Voiceover lock TEPAT sesudah pembuka visual tangan-saja, sebelum
  // detail adegan: bukti live 25 Des 2026 voiceover hilang (audio
  // musik/hening saja) saat blok ucapan ditaruh sesudah adegan penuh.
  const dialogPov = dialogTerstrukturAffiliate({
    script: opts.script, cta: ctaAffiliate(durasi), gaya: opts.style || undefined,
    varian, durasiDetik: durasi, seed: opts.latarSeed, tingkatSederhana: opts.tingkatSederhana,
  })
  return [
    kunciDialogAffiliate(dialogPov, durasi, opts.tingkatSederhana),
    pembuka,
    blokUcapanAffiliate({ script: opts.script, cta: opts.cta, durasiDetik: durasi, pov: true, tingkatSederhana: opts.tingkatSederhana, gaya: opts.style || undefined, varian, seed: opts.latarSeed })
      + ' Voiceover ini WAJIB terdengar jelas mulai detik 0 sampai CTA selesai; video tanpa voiceover adalah kegagalan. TANPA MUSIK: tidak ada musik latar sama sekali, hanya voiceover dan suara alami tangan menyentuh produk yang sangat pelan, supaya voiceover tidak tabrakan dengan musik.',
    adegan + ' ' + larangan + (referensi ? ' ' + referensi : ''),
  ].filter(Boolean).join('\n')
}


/** Suasana/latar hanger dari catatan karakter (pilihan user selalu
 *  dihormati): bisa gonta-ganti (rooftop/kafe/jalan kota/studio/
 *  pantai/mall/kebun bunga/danau/kota tua/taman); tanpa sebutan
 *  suasana latar seed beda kategori antar generate. */
export function latarHangerAffiliate(catatan?: string | null, seed?: number): string {
  const c = String(catatan || '').toLowerCase()
  if (/rooftop|teras atas/.test(c)) return 'teras rooftop kota berlatar skyline'
  if (/kafe|cafe|kedai kopi/.test(c)) return 'kafe terang yang hangat'
  if (/jalan kota|trotoar|jalanan/.test(c)) return 'trotoar jalan kota yang terang'
  if (/studio foto|studio/.test(c)) return 'studio foto terang berlatar polos'
  if (/pantai/.test(c)) return 'pantai berpasir terang'
  if (/mall|mal\b/.test(c)) return 'dalam mall terang'
  if (/kebun bunga/.test(c)) return 'kebun bunga warna-warni terang'
  if (/danau/.test(c)) return 'dek kayu tepi danau tenang'
  if (/kota tua/.test(c)) return 'gang kota tua jalan batu bata'
  if (/taman/.test(c)) return 'taman hijau terang'
  // Tanpa suasana pilihan: latar seed beda KATEGORI lokasi+suasana/
  // cahaya (12 kategori LATAR_NATURAL_VARIAN) supaya 10 generate
  // hanger berurutan background-nya benar-benar beda. Suasana pilihan
  // user di atas selalu menang atas seed.
  return Math.abs(Math.floor(seed || 0)) % LATAR_NATURAL_VARIAN.length === 0 ? 'ruangan terang polos' : LATAR_NATURAL_VARIAN[Math.abs(Math.floor(seed || 0)) % LATAR_NATURAL_VARIAN.length]
}

/**
 * Susun prompt video affiliate BERORANG secara NATURAL dan ringkas,
 * seperti prompt yang ditulis manusia langsung di UI Omni: satu adegan
 * mengalir, transisi outfit disebut sebagai kejadian dalam adegan,
 * dialog Indonesia persis SATU kutipan utuh sebagai ucapan model
 * (ucapanSatuKutipanAffiliate — tidak dipecah per fase, CTA tidak
 * dikutip ulang, tanpa blok meta berlapis yang terbukti diabaikan).
 * Background benar-benar beda antar generate: pamer berjalan seed
 * memilih kategori lokasi+suasana/cahaya (LOKASI_BERJALAN_AFFILIATE,
 * bukan hanya sudut rooftop yang mirip) dengan multi-scene angle
 * depan/samping profil/tiga perempat + kamera tracking; gaya berorang
 * lain latar seed beda kategori (LATAR_NATURAL_VARIAN); hanger suasana
 * pilihan user di catatan tetap dihormati, tanpa pilihan latar seed
 * beda kategori. Satu builder shared = paritas client/server.
 */
export function susunPromptBerorangAffiliate(opts: {
  videoPrompt: string
  script: string
  cta?: string
  durationSeconds?: number
  namaProduk: string
  deskripsiProduk?: string
  catatanKarakter?: string
  /** Preset outfit satuan (sudah dikosongkan pemanggil saat pamer varian). */
  outfit?: string
  /** Background master per varian (tersimpan di outfit "Latar: ..."):
   *  latar utama adegan/fase pertama, bukan sekadar toast UI. */
  background?: string
  adaKarakter: boolean
  adaProduk: boolean
  /** Jumlah foto produk referensi yang benar-benar dikirim (>1 = urut
   *  varian warna/tipe; prompt menyebut pemetaannya secara eksplisit). */
  jumlahFotoProduk?: number
  /** Foto produk digabung jadi satu gambar grid berdampingan sebelum
   *  dikirim (batas upstream sesi cookie: maks 2 media per job — audit
   *  live 24 Des 2026: 3–4 media gagal render instan, 1–2 sukses). */
  fotoProdukDigabung?: boolean
  /** Media produk berupa SATU gambar storyboard panel-panel varian
   *  (upload pengguna, kiri→kanan urut varian) — diutamakan atas foto
   *  produk satuan/grid bila diisi. */
  fotoStoryboard?: boolean
  berjalan?: boolean
  /** Seed rotasi background (mis. nomor urut varian/generate): seed
   *  berurutan = kategori lokasi/latar selalu beda antar generate. */
  latarSeed?: number
  /** Gaya pegang hanger: varian diangkat di hanger, outfit presenter tetap. */
  hanger?: boolean
  varianProduk?: string[]
  tingkatSederhana?: number
  /** Gaya campaign: staging khas gaya disisipkan supaya UGC/Demo/
   *  Review/Unboxing/Listicle/Comparison/Problem/Storytelling tidak
   *  menghasilkan prompt identik (stagingGayaAffiliate). */
  gaya?: string
}): string {
  const varianSemua = parseVarianProdukAffiliate(opts.varianProduk)
  const berjalan = !!opts.berjalan
  const hanger = !!opts.hanger
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  // Kutipan di script/CTA hanya dibuang tanda kutipnya (isinya dialog);
  // kutipan di catatan/outfit/video_prompt dibuang seluruhnya di bawah,
  // supaya dialog satu-satunya kutipan di seluruh prompt.
  const scriptRapi = String(opts.script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  const scriptBersih = scriptRapi.replace(/\s*klik keranjang(?: sekarang(?: jangan sampai habis)?)?[.!?…]?$/i, '').trim()
  const ctaRapi = (scriptBersih || String(opts.cta || '').trim()) ? ctaAffiliate(durasi) : ''
  // Hanya varian efektif per durasi yang tampil/disebut; sisanya tidak
  // dijanjikan (script mengungkapkannya jujur lewat rapikanNarasi).
  const varian = varianSemua.length >= 2
    ? varianEfektifAffiliate(varianSemua, durasi, hitungKataAffiliate(ctaRapi) || undefined).efektif
    : varianSemua
  const pamerVarian = varian.length >= 2
  const segmen = pamerVarian ? segmenVarianAffiliate(varian, durasi) : []
  const outfit = bersihkanKutipanAffiliate(opts.outfit)
  const backgroundMaster = bersihkanKutipanAffiliate(opts.background)
  const dialog = dialogTerstrukturAffiliate({
    script: scriptBersih, cta: ctaRapi,
    gaya: hanger ? 'Pamer Varian Pegang Hanger' : berjalan ? 'Pamer Varian Model Berjalan' : undefined,
    varian, durasiDetik: durasi, seed: opts.latarSeed,
    namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
    tingkatSederhana: opts.tingkatSederhana,
  })
  const seed = Math.abs(Math.floor(opts.latarSeed || 0))
  const tingkat = Math.max(0, Math.min(3, Math.floor(opts.tingkatSederhana || 0)))
  if (tingkat >= 2) {
    const orangSederhana = opts.adaKarakter
      ? 'Orang yang sama persis seperti foto referensi pertama'
      : (!opts.adaKarakter && karakterPriaAffiliate(opts.catatanKarakter) ? 'Seorang pria Indonesia' : 'Seorang wanita Indonesia')
    const ucapanSederhana = dialog
      ? ucapanSatuKutipanAffiliate(dialog, durasi, false, tingkat)
      : 'Presenter tidak berbicara, mulut tertutup dan hening sepanjang video.'
    const adeganSederhana = hanger
      ? `${orangSederhana} berdiri diam menghadap kamera di ruangan polos terang, memegang hanger berisi ${varian.length ? varian.join(', lalu ') : 'produk ini'} di samping badan, wajah dan mulut jelas.`
      : pamerVarian
        ? `${orangSederhana} ${berjalan && tingkat === 2 ? 'berjalan sangat pelan' : 'berdiri diam'} menghadap kamera di ruangan polos terang, wajah dan mulut jelas. Pakaiannya berganti dengan potongan tegas: ${varian.join(', lalu ')}.`
        : `${orangSederhana} berdiri diam menghadap kamera di ruangan polos terang, wajah dan mulut jelas, produk terlihat di samping wajah.`
    return [kunciDialogAffiliate(dialog, durasi, tingkat), `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu kamera diam, gerakan sangat pelan. ${adeganSederhana} ${ucapanSederhana} Satu orang, tanpa teks, subtitle, logo, watermark, grid, atau panel.`].filter(Boolean).join('\n\n')
  }

  if (hanger) {
    // Prompt PENDEK visual-dulu (audit live 25 Des 2026: prompt hanger
    // berlapis panjang membuat model memakai varian / rak pakaian /
    // hanger hilang; pola pendek satu adegan terbukti valid di POV).
    const pria = !opts.adaKarakter && karakterPriaAffiliate(opts.catatanKarakter)
    const wanita = !opts.adaKarakter && karakterWanitaAffiliate(opts.catatanKarakter)
    const orang = opts.adaKarakter
      ? 'Orang yang sama persis seperti di foto referensi pertama'
      : pria ? 'Seorang presenter pria Indonesia'
        : wanita ? 'Seorang presenter wanita Indonesia' : 'Seorang presenter Indonesia'
    const pakaianPresenter = outfit
      ? `pakaian presenter sendiri ${potongRingkas(outfit, 120)} tetap sama persis sepanjang video`
      : 'memakai kaos hitam polos tetap sepanjang video'
    const daftar = varian.length
      ? varian.map((v) => `${v} (${ciriSingkatVarianId(v)})`).join(', lalu ')
      : 'produk ini'
    // Timing eksplisit sama lama (audit live: mint solo kependekan,
    // penutup kepanjangan): 80% awal dibagi rata per varian solo,
    // 20% terakhir penutup dua hanger. 15 dtk 3 varian = 0-4/4-8/8-12,
    // dua hanger 12-15.
    const tutupMulai = Math.round(durasi * 0.8 * 10) / 10
    const jadwal = varian.map((v, i) => {
      const mulai = Math.round((tutupMulai * i / varian.length) * 10) / 10
      const selesai = i === varian.length - 1 ? tutupMulai : Math.round((tutupMulai * (i + 1) / varian.length) * 10) / 10
      return `detik ${formatDetikId(mulai)}-${formatDetikId(selesai)} hanya ${v} (${ciriSingkatVarianId(v)})`
    }).join(', ')
    const urutan = varian.length >= 2
      ? `Frame pertama sudah adegan ini (bukan foto referensi), tangannya memegang kait hanger kayu di samping badannya, bergantian satu per satu tepat jadwal: ${jadwal}. Hanya satu hanger terlihat sebelum penutup. Detik ${formatDetikId(tutupMulai)}-${formatDetikId(durasi)} penutup: tepat dua hanger sekaligus, satu di tangan kiri dan satu di tangan kanan: di kiri ${varian[varian.length - 2]}, di kanan ${varian[varian.length - 1]}, keduanya tetap terangkat kiri-kanan sampai frame terakhir, tidak diturunkan, tidak ada hanger ketiga.`
      : `Dari frame pertama sampai frame terakhir ia memegang hanger kayu berisi ${daftar} di samping badannya.`
    const catatan = catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter)
    const pemetaan = (opts.jumlahFotoProduk || 0) > 1 && pamerVarian
      ? ` Foto produk berurutan sesuai varian: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')}.`
      : ''
    const referensiHanger = opts.adaProduk
      ? ` Pakaian di hanger sama persis seperti foto referensi ${opts.adaKarakter ? 'kedua' : 'produk itu'}.${pemetaan}`
      : pemetaan
    const ucapanHanger = dialog
      ? ucapanSatuKutipanAffiliate(dialog, durasi, false, opts.tingkatSederhana)
      : 'Presenter tidak berbicara, mulut tertutup dan hening sepanjang video, tanpa suara orang lain.'
    return [
      kunciDialogAffiliate(dialog, durasi, tingkat),
      `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh. ${orang} berjalan santai ke arah kamera di ${backgroundMaster || latarHangerAffiliate(opts.catatanKarakter, opts.latarSeed)}, full body kepala sampai sepatu utuh di dalam frame, langkah kaki terlihat, memakai sepatu, wajah/mulut jelas, ${pakaianPresenter}.`,
      `${urutan} Pakaian tergantung longgar proporsional sebatas pinggul, lengan kosong, kait hanger menyambung jelas digenggam tangan, tidak dipakai presenter, tidak disampirkan di lengan, tanpa rak/stand pakaian.`,
      catatan ? `Catatan karakter: ${potongRingkas(catatan, 160)}${opts.adaKarakter ? ' (gender mengikuti foto)' : ''}.` : '',
      ucapanHanger + referensiHanger,
      'Satu orang, tanpa teks/subtitle/logo/watermark/grid/panel/storyboard/kolase. Tanpa glitch/morph, anatomi normal, gerakan halus. ' + desainVisualAffiliate(opts.latarSeed) + '.',
    ].filter(Boolean).join(' ')
  }

  // PATOKAN UTAMA: foto referensi. Bila foto karakter ada, subjek SELALU
  // "orang yang sama persis seperti di foto referensi pertama" — laki-laki
  // dari foto tetap pria, wanita dari foto tetap wanita (aturan pemilik,
  // 24 Des 2026; sebelumnya hardcoded "wanita" membuat karakter laki-laki
  // berubah jadi wanita). Catatan karakter hanya menentukan gender bila
  // TIDAK ada foto; tanpa keduanya default lama (wanita) dipertahankan.
  const priaDariCatatan = !opts.adaKarakter && karakterPriaAffiliate(opts.catatanKarakter)
  const subjek = opts.adaKarakter
    ? 'Orang yang sama persis seperti di foto referensi pertama'
    : priaDariCatatan
      ? 'Seorang pria Indonesia'
      : 'Seorang wanita Indonesia'
  // Kategori lokasi berjalan + latar berorang lain dari seed: seed
  // berurutan selalu beda kategori antar generate.
  const lokasi = LOKASI_BERJALAN_AFFILIATE[seed % LOKASI_BERJALAN_AFFILIATE.length]
  const latarSeed = LATAR_NATURAL_VARIAN[seed % LATAR_NATURAL_VARIAN.length]

  const pembuka = `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh. `
    + (berjalan
      // Pamer berjalan multi-scene natural: banyak angle (depan, samping
      // profil, tiga perempat), kamera tracking/panning mengikuti
      // langkah, gestur mempersembahkan pakaian — di kategori lokasi
      // seed ini, bukan selalu rooftop senja yang sama.
      ? `${subjek} berjalan santai natural di ${backgroundMaster || lokasi.pembuka}, berbicara ke kamera sejak detik 0 sampai kalimat terakhir selesai, banyak scene, angle berganti depan/samping profil/tiga perempat — tidak pernah hanya dari depan. Kamera tracking/panning mengikuti langkahnya, medium shot pinggang-lutut ke atas, wajah besar jelas, pakaian terbaca jelas dari depan dan samping, gestur natural mempersembahkan pakaiannya. `
      : `${subjek} berbicara langsung ke kamera, wajahnya besar dan jelas, produk ditunjukkan di samping wajahnya tanpa menutupi mulut. `
        + (opts.gaya ? `${stagingGayaAffiliate(opts.gaya)} ` : ''))

  let adegan: string
  if (pamerVarian) {
    // Berjalan multi-scene: tiap fase varian = dua shot angle berbeda
    // (depan/samping/tiga perempat) di spot berbeda dalam kategori
    // lokasi seed ini, dialog satu kutipan utuh mengalir melewati
    // potongan shot. Pakaian sama dalam satu fase, berganti tepat di
    // batas fase berikutnya. Berorang lain: latar kategori berganti
    // total tiap fase, digeser seed.
    const SHOT_BERJALAN: Array<[string, string]> = [
      ['shot depan tracking mundur: berjalan mendekati kamera, gestur tangan terbuka mempersembahkan pakaiannya',
       'shot samping profil tracking sejajar: berjalan melewati kamera, detail samping pakaian jelas, wajah menoleh sedikit ke kamera, mulut terlihat'],
      ['shot tiga perempat: berjalan diagonal mendekati kamera, tangan menyentuh kerah/dada pakaiannya',
       'shot samping profil arah berlawanan, kamera panning: berjalan melewati kamera, potongan samping pakaian jelas, menoleh ke kamera, mulut terlihat'],
      ['shot depan dekat: berjalan mendekati kamera sambil menunjuk pakaiannya',
       'shot tiga perempat samping: berjalan melewati kamera sambil merapikan lengan pakaian, lalu menoleh ke kamera, mulut terlihat'],
    ]
    const fase = segmen.map((sg, i) => {
      const pakaian = `pakaiannya ${sg.varian} (${ciriSingkatVarianId(sg.varian)})`
      if (berjalan) {
        const tengah = Math.round(((sg.mulai + sg.selesai) / 2) * 10) / 10
        const [shotA, shotB] = SHOT_BERJALAN[(i + seed) % SHOT_BERJALAN.length]
        const spotA = backgroundMaster && i === 0 ? backgroundMaster : lokasi.spot[(i * 2) % lokasi.spot.length]
        const spotB = backgroundMaster && i === 0 ? `sudut lain ${backgroundMaster}` : lokasi.spot[(i * 2 + 1) % lokasi.spot.length]
        const awal = i === 0
          ? `Dari detik 0 sampai ${formatDetikId(tengah)}, ${pakaian}`
          : `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berjalan, tetap berbicara ke kamera, ${pakaian.replace(/^pakaiannya/, 'pakaiannya berubah menjadi')}`
        return `${awal}: ${shotA} di ${spotA}. Tepat di detik ke-${formatDetikId(tengah)} potong ke ${shotB} di ${spotB}, pakaian tetap sama persis, tetap berbicara ke kamera.`
      }
      const latar = i === 0 && backgroundMaster ? backgroundMaster : LATAR_NATURAL_VARIAN[(i * 3 + seed) % LATAR_NATURAL_VARIAN.length]
      if (i === 0) {
        return `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ${pakaian} dengan latar ${latar}.`
      }
      return `Tepat di detik ke-${formatDetikId(sg.mulai)}, dengan tetap berbicara ke kamera, ${pakaian.replace(/^pakaiannya/, 'pakaiannya berubah mulus menjadi')} dan latarnya berubah total menjadi ${latar} (kategori lokasi benar-benar berbeda, latar sebelumnya hilang sepenuhnya, tanpa papan tulisan, logo, atau teks apa pun di latar).`
    }).join(' ')
    adegan = fase
      + ' Wajah, rambut, tubuh, dan aksesori dari foto referensi (kacamata hitam/biasa/topi bila ada) sama persis tiap frame, tidak pernah hilang; hanya pakaian/latar berubah, tidak ada pakaian lain di luar yang disebut itu, pakaian lain apa pun tidak boleh muncul sama sekali; '
      + (berjalan
        ? `Banyak scene di ${lokasi.nama} yang sama, spot dan angle berganti tiap shot, tidak pernah membelakangi kamera, mulut selalu terlihat, tanpa tulisan/logo di latar.`
        : 'Tiap fase kategori latarnya benar-benar berbeda dari fase lain, latar melompat kategori tiap fase.')
  } else {
    const sceneBerjalan = berjalan
      ? ` Ia berjalan melewati ${lokasi.spot[0]}, potong ke shot samping profil di ${lokasi.spot[1]} wajah menoleh ke kamera mulut terlihat, lalu shot tiga perempat di ${lokasi.spot[2]}; kamera tracking mengikuti langkahnya, tidak pernah membelakangi kamera, mulut selalu terlihat, tanpa tulisan/logo di latar.`
      : ` Latarnya ${backgroundMaster || latarSeed}.`
    adegan = (outfit
      ? `Ia memakai ${potongRingkas(outfit, 200)} sepanjang video, pakaiannya tidak berubah.`
      : 'Pakaiannya tetap sama sepanjang video, tidak berubah.') + sceneBerjalan
  }

  const referensi = [
    opts.adaKarakter ? `Wajah dan rambutnya sama persis seperti foto referensi pertama, orangnya sama persis, tidak berubah (aksesori/kacamata tetap; dark sunglasses or eyeglasses if present in the photo, worn in every frame and never removed)${pamerVarian ? ', pakaian mengikuti perubahan di atas' : !outfit ? ', termasuk pakaiannya' : ''}.` : '',
    catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter)
      ? `Catatan karakter: ${potongRingkas(catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter), 160)}${opts.adaKarakter ? ' (gender mengikuti foto)' : ''}.`
      : '',
    opts.adaProduk
      ? `Produknya sama persis seperti foto referensi ${opts.adaKarakter ? 'kedua' : 'produk itu'} (bentuk/warna, polos tanpa tulisan/logo)${pamerVarian ? ', berubah mengikuti varian' : ''}.`
      : '',
    (opts.jumlahFotoProduk || 0) > 1 && pamerVarian
      ? `${opts.fotoStoryboard ? 'Foto storyboard produk adalah satu gambar berisi panel-panel varian berjajar kiri ke kanan' : opts.fotoProdukDigabung ? 'Foto-foto produk referensi digabung berdampingan dalam satu gambar grid (kiri ke kanan sesuai urutan varian' : 'Foto produk referensi dikirim berurutan sesuai varian'}: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')}${opts.fotoProdukDigabung && !opts.fotoStoryboard ? ')' : ''}; tampilkan tiap pakaian persis panel/fotonya.`
      : '',
    varianSemua.length > varian.length ? `Hanya ${varian.length} dari ${varianSemua.length} varian yang tampil: ${varian.join(', ')}.` : '',
    // video_prompt master TIDAK disisipkan bila gaya diketahui:
    // isinya staging+background master yang bertabrakan dengan
    // staging gaya + latar seed builder ini (dua background dalam
    // satu prompt). Jalur lama tanpa gaya tetap memakainya.
    !pamerVarian && !opts.gaya && opts.videoPrompt.trim()
      ? `Adegannya: ${potongRingkas(bersihkanKutipanAffiliate(opts.videoPrompt), 220)}`
      : '',
  ].filter(Boolean).join(' ')

  const ucapan = dialog
    ? ucapanSatuKutipanAffiliate(dialog, durasi, false, opts.tingkatSederhana)
    : 'Presenter tidak berbicara, mulut tertutup dan hening sepanjang video, tanpa suara orang lain.'
  const penutup = 'Satu orang, suaranya jelas di depan, jernih tanpa gema, tanpa teks, subtitle, logo, atau watermark di dalam video. Satu adegan penuh, bukan grid/panel/storyboard/kolase. Tanpa glitch/morph. ' + desainVisualAffiliate(opts.latarSeed) + '.'
  return [kunciDialogAffiliate(dialog, durasi, tingkat), pembuka + adegan, referensi, ucapan + ' ' + penutup]
    .filter(Boolean).join('\n\n')
}
