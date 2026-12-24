// Gaya konten POV Affiliate Automation: unboxing/review sudut pandang orang
// pertama — hanya tangan yang terlihat, tanpa wajah/orang. Dipakai bersama
// client (src/lib/affiliateAuto.ts) dan server (affiliateBulkWorker) supaya
// prompt satuan dan bulk tidak pernah meleset.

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
export function stagingLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean }): string {
  const inti = 'She SPEAKS directly to the camera for the WHOLE video: her mouth opens and closes clearly, articulating every syllable in natural lip-sync from the very first second until the final CTA word ends. '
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
export function aturanLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean }): string {
  return 'LIP-SYNC IS MANDATORY: '
    + (opts?.berjalan
      ? 'in the waist-up medium shot she keeps walking slowly toward the camera, face large and facing the camera, '
      : 'in the waist-up medium shot she keeps facing the camera holding/showing the product, ')
    + 'and her mouth opens and closes clearly articulating every syllable of these lines in natural lip-sync from the first second until the CTA finishes — never a closed-mouth smile, never a still mouth while the narration plays, never turning away from the camera. '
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
export function stagingPovAffiliate(style?: string | null): string {
  const aksi = String(style || '').trim() === GAYA_REVIEW_POV
    ? 'The hands pick up the product, hold it close to the camera, slowly rotate it to show every side and detail, point at its key features, and demonstrate how it is used.'
    : 'The hands open the package step by step — peel the seal, lift the lid, take the product out of its packaging, and hold it up close to the camera for the first reveal.'
  return [
    'POV SHOT (first-person view): the camera is the creator\'s own eyes looking down at a clean bright tabletop where the product sits. '
    + 'ONLY the creator\'s two hands (and forearms if needed) enter the frame from the bottom edge, with natural relaxed hand movements. '
    + aksi + ' '
    + 'The product is the main focus and stays large, sharp, and clearly readable in the center of the frame the whole time. '
    + 'Bright clean lighting typical of affiliate product videos, tidy uncluttered background.',
    'STRICTLY NO person visible: no face, no head, no body, no torso, no legs, no other people, and no mirror or reflective surface showing a face. '
    + 'Nobody looks at or talks to the camera — the hands and the product are the only subjects. The narration is voiceover only.',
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
    const nama = String(item || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!nama || terlihat.has(nama.toLowerCase())) continue
    terlihat.add(nama.toLowerCase())
    hasil.push(nama)
    if (hasil.length >= MAKS_VARIAN_PRODUK_AFFILIATE) break
  }
  return hasil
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
  [/\bhitam\b/i, 'BLACK'], [/\bputih\b/i, 'WHITE'], [/\bbiru\b/i, 'BLUE'],
  [/\bmerah\b/i, 'RED'], [/\bhijau\b/i, 'GREEN'], [/\bkuning\b/i, 'YELLOW'],
  [/\bpink\b|merah muda/i, 'PINK'], [/\bungu\b/i, 'PURPLE'],
  [/\bcokelat\b|coklat/i, 'BROWN'], [/\babu\b|abu-abu/i, 'GREY'],
  [/\bkrem\b|cream/i, 'CREAM'], [/\bbeige\b/i, 'BEIGE'],
  [/\boranye\b|orange|jingga/i, 'ORANGE'], [/\bmarun\b|maroon/i, 'MAROON'],
  [/\bnavy\b/i, 'NAVY'], [/\btoska\b/i, 'TEAL'], [/\blilac\b/i, 'LILAC'],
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
  'warm cream studio', 'bright white studio', 'pastel-blue room',
  'green plant corner', 'dark studio, warm spotlight', 'sunny cafe terrace',
  'beige linen backdrop', 'grey concrete studio',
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
  opts?: { berjalan?: boolean; durasiDetik?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen.length ? segmen[segmen.length - 1].selesai : 15
  const aksi = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible steps, gentle sway, background moving past her; camera tracks backward)'
    : 'she faces the camera'
  const barisSegmen = segmen.map((sg, i) => {
    const warna = warnaVarianEn(sg.varian)
    return `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksi}, TALKING with clearly moving lips in lip-sync, wearing EXACTLY variant ${i + 1} "${sg.varian}": ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(sg.varian)}${warna ? `, her whole torso ${warna}` : ''}; background: ${LATAR_SINGKAT_VARIAN[i % LATAR_SINGKAT_VARIAN.length]}.`
  }).join('\n')
  return [
    (opts?.berjalan ? 'TALKING WALKING MODEL — LIP-SYNC FIRST: ' : 'TALKING PRESENTER — LIP-SYNC FIRST: ')
    + `vertical 9:16, ${formatDetikPrompt(durasi)} seconds, exactly ${segmen.length} hard-cut segments. `
    + 'One Indonesian woman, same face and hairstyle in every segment, '
    + (opts?.berjalan
      ? 'MEDIUM SHOT framed from mid-thigh up so her walking steps are visible, her face LARGE in the upper frame, '
      : 'MEDIUM SHOT framed from the waist up, her face LARGE, ')
    + 'talking directly to the camera the WHOLE video: mouth opens and closes articulating every syllable in lip-sync from the first second until the CTA ends, never a closed-mouth smile, never looking away. '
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
  'a bright warm studio with a soft cream backdrop and window light',
  'a clean white studio with crisp daylight',
  'a soft pastel-blue room with cozy shelves',
  'a fresh green plant-filled corner with natural sunlight',
  'an elegant dark studio backdrop with a warm spotlight',
  'a cheerful sunny outdoor cafe terrace',
  'a calm beige linen studio backdrop with gentle diffused light',
  'a modern grey concrete studio with cool light',
]

/** Suasana/latar berbeda per varian — bergilir, tidak pernah sama berurutan. */
const SUASANA_VARIAN = [
  'a warm wooden tabletop in soft morning window light',
  'a clean bright white studio background with crisp daylight',
  'a soft pastel-blue backdrop in a relaxed cozy room',
  'a fresh green plant-filled corner with natural sunlight',
  'an elegant dark backdrop with warm spotlight',
  'a cheerful sunny outdoor cafe table setting',
  'a calm beige linen backdrop with gentle diffused light',
  'a modern grey concrete surface with cool studio light',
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
  opts?: { pov?: boolean; berjalan?: boolean; durasiDetik?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  const daftar = varian.map((v, i) => `${i + 1}) ${v}`).join(', ')
  if (opts?.pov) {
    const rincian = varian.map((v, i) =>
      `Variant ${i + 1} "${v}": show ${ciriBentukVarian(v)}, in the color named in the variant, presented on ${SUASANA_VARIAN[i % SUASANA_VARIAN.length]}.`,
    ).join(' ')
    return [
      `VARIANT SHOWCASE: this product comes in ${varian.length} variants and ALL of them must be shown one by one, in this order: ${daftar}. `
      + 'The hands lift and show each variant one by one close to the camera — hold it up so its shape details are clearly visible, turn it slightly, then a clear hard cut to the next variant in its new setting. Still ONLY hands visible, no face or person. '
      + rincian + ' '
      + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
      + 'SCENE MUST CHANGE WITH EVERY VARIANT: the background, surface, and lighting are clearly different for each variant as described above, with a clean hard cut between variants — never keep the same table/background for the whole video. '
      + 'Give each variant enough screen time to be clearly seen and recognized before moving to the next; never show two variants morphing into each other, and never skip a variant. '
      + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across variants — only the color, the type/shape, and the scene change as listed. '
      + 'The product stays large, sharp, and the main focus in every variant. '
      + 'Do not burn variant names as text into the video; the narration names them.',
    ].join('\n')
  }
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen[segmen.length - 1].selesai
  const aksiSegmen = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible slow steps, gentle body sway, background scenery moving past her) in a waist-up MEDIUM SHOT, face LARGE facing the camera, TALKING with clearly moving lips in lip-sync the whole segment'
    : 'she faces the camera in a waist-up MEDIUM SHOT, face LARGE, TALKING with clearly moving lips in lip-sync the whole segment while wearing/showing the variant'
  const barisSegmen = segmen.map((sg, i) =>
    `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksiSegmen}, wearing EXACTLY variant ${i + 1} "${sg.varian}": ${ciriBentukVarian(sg.varian)}, in the exact color named in the variant, the outfit filling her torso large, sharp, and clearly readable; background: ${LATAR_BERORANG_VARIAN[i % LATAR_BERORANG_VARIAN.length]}, clearly different from every other segment.`,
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
  if (opts?.hanger) {
    return `PAMER VARIAN PEGANG HANGER: produk ini punya ${varian.length} varian: ${varian.join(', ')}. Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${varian.join(' → ')}), sejalan urutan hanger yang diangkat presenter, lalu tutup CTA saat dua varian terakhir dibandingkan kiri-kanan. DILARANG menyebut warna atau tipe apa pun di luar daftar varian itu — jangan mengarang warna/tipe contoh lain. BENTUK pakaian di hanger mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, dst — bukan pakaian sama ganti warna). VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural presenter mengangkat tiap varian di hanger kayu ke depan dada, menukar hanger tanpa berhenti bicara, fase terakhir memegang dua hanger sekaligus kiri-kanan, outfit presenter sendiri tetap sama sepanjang video, latar sama atau berubah ringan saja, dan lip-sync dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur fase/outfit panjang di video_prompt. DILARANG outfit presenter ikut berganti mengikuti varian dan DILARANG pakaian di hanger menutupi wajah/mulut presenter.`
  }
  const dasar = `PAMER VARIAN: produk ini punya ${varian.length} varian: ${varian.join(', ')}. Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${varian.join(' → ')}), sejalan urutan varian yang ditampilkan video, lalu tutup CTA affiliate seperti biasa. DILARANG menyebut warna atau tipe apa pun di luar daftar varian itu — jangan mengarang warna/tipe contoh lain, dan jangan hanya menyebut warnanya saja tanpa nama varian lengkapnya. VIDEO_PROMPT harus menampilkan varian berganti satu per satu sesuai urutan itu, tiap varian terbaca jelas, BENTUK mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, dst — bukan pakaian sama ganti warna), dan suasana/latar/cahaya berganti jelas tiap varian dengan potongan transisi yang tegas.`
  if (opts?.pov) return dasar
  // Prompt final pamer varian berorang ditulis NATURAL ringkas oleh
  // sistem (satu adegan mengalir, transisi outfit di detiknya, dialog
  // persis) dan video_prompt AI TIDAK disertakan — bukti live prompt
  // meta berlapis membuat transisi outfit + dialog diabaikan model.
  // Jadi AI cukup menulis video_prompt SINGKAT; jangan struktur segmen
  // panjang yang hanya akan dibuang dan membuang token.
  return dasar
    + ' VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural transisi outfit per varian, '
    + (opts?.berjalan ? 'jalan pelan, ' : '')
    + 'lip-sync, dan latar per segmen dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur segmen/outfit panjang di video_prompt. '
    + 'DILARANG menyebut outfit lain di luar varian (sweater/blazer/coat/jaket/atasan netral) di video_prompt.'
}


/**
 * Blok ucapan PENUTUP prompt affiliate — satu sumber untuk client+server.
 *
 * Revisi Citra 24 Des 2026 15:44 WIB: lip-sync gaya berorang jelek karena
 * suara yang terdengar adalah TTS overlay yang ditempel sesudah generate,
 * sedangkan mulut model bergerak mengikuti ucapannya sendiri — dua sumber,
 * timing tidak pernah sinkron. Padahal generate affiliate memakai Omni
 * Flash 1.2 yang mampu mengucapkan dialog Indonesia persis dari prompt
 * (bukti Dracin: dialog + lip-sync otomatis dari model, tanpa TTS).
 * Karena itu gaya BERORANG (termasuk model berjalan): dialog diucapkan
 * SENDIRI oleh model sebagai audio native Omni 1.2, TANPA narrator/
 * voiceover terpisah. POV tangan saja tetap voiceover (tidak ada mulut).
 */
export function blokUcapanAffiliate(opts: {
  script: string
  cta?: string
  durasiDetik?: number
  pov: boolean
  berjalan?: boolean
  pamerVarian?: boolean
}): string {
  const teks = [String(opts.script || '').trim(), String(opts.cta || '').trim()].filter(Boolean).join(' ')
  const durasi = Number(opts.durasiDetik)
  const adaDurasi = Number.isFinite(durasi) && durasi > 0
  const pace = adaDurasi
    ? `The video is exactly ${durasi} seconds long. Start speaking immediately and pace the Indonesian speech naturally without rushing; ALL speech must finish by second ${Math.max(1, durasi - 2)} — the final CTA sentence stays intact before that deadline, never cut off mid-word at the end. `
    : 'Start speaking immediately, pace the Indonesian speech naturally, put the final CTA sentence near the end, and finish all speech well before the final second, never cut off mid-word. '
  if (opts.pov) {
    return `VOICEOVER — SAY EXACTLY THIS, word for word, and NOTHING else: "${teks}"\n`
      + 'Rules: a clear Indonesian voiceover speaks these lines; the voice is the only speech track. Do not improvise, paraphrase, add or remove words, or add extra dialogue. '
      + pace
      + 'The voice must be LOUD, clear, and in the foreground; background music optional but must stay quiet under the voice.'
  }
  return `DIALOGUE — native Omni Flash 1.2 speech spoken by the woman herself on camera, NO narrator and NO separate voiceover track. SAY EXACTLY THIS, word for word, and NOTHING else: "${teks}"\n`
    + 'Rules: she speaks this exact Indonesian dialogue herself; do not improvise, paraphrase, add or remove words, or add other dialogue. '
    + pace
    + (opts.pamerVarian
      ? 'LIP-SYNC IS MANDATORY: mouth opens and closes articulating every syllable of her own speech until the CTA finishes, outfit and background change at every segment hard cut exactly as listed above. '
      : aturanLipSyncAffiliate({ berjalan: opts.berjalan, pamerVarian: opts.pamerVarian }))
    + 'Her voice must be LOUD, clear, and in the foreground; background music optional but must stay quiet under her voice.'
}

/** Ciri bentuk versi Indonesia singkat untuk prompt natural. */
function ciriSingkatVarianId(nama: string): string {
  if (/\bkemeja\b|button[- ]?up/i.test(nama)) return 'kemeja berkerah berkancing di depan, bukan kaos'
  if (/\bpolo\b/i.test(nama)) return 'kaos polo berkerah rajut'
  if (/\bhoodie\b/i.test(nama)) return 'hoodie bertudung dengan kantong depan'
  if (/\bkaos\b|t-?shirt/i.test(nama)) return 'kaos polos kerah bulat lengan pendek tanpa kancing'
  if (/\bjaket\b|jacket/i.test(nama)) return 'jaket dengan ritsleting depan'
  if (/\bsweater\b|rajut|knit|cardigan/i.test(nama)) return 'sweater rajut'
  if (/\bblus\b|blouse/i.test(nama)) return 'blus'
  if (/\bgamis\b|dress|gaun/i.test(nama)) return 'dress panjang mengalir'
  if (/\brok\b|skirt/i.test(nama)) return 'rok'
  if (/\bcelana\b|pants|jeans/i.test(nama)) return 'celana panjang berkaki dua'
  if (/\bhijab\b|kerudung/i.test(nama)) return 'hijab menjuntai'
  return 'persis tipe produk yang disebut namanya'
}

/** Latar natural per varian — beda jelas, satu frasa Indonesia. */
const LATAR_NATURAL_VARIAN = [
  'dinding studio krem polos yang terang',
  'taman hijau terbuka dengan pohon dan langit biru siang hari (bukan studio)',
  'ruangan biru pastel dengan rak buku (bukan studio krem, bukan taman)',
  'sudut ruangan hijau penuh tanaman',
  'studio gelap elegan dengan sorot cahaya hangat',
  'teras kafe cerah di siang hari',
  'latar kain linen krem yang lembut',
  'studio beton abu-abu modern',
]

/** Format detik Indonesia: 5, 2,5, 7,5. */
function formatDetikId(n: number): string {
  return formatDetikPrompt(n).replace('.', ',')
}

/**
 * Bagi dialog utuh (script+CTA) jadi potongan ucapan per fase outfit.
 * Bukti live 24 Des 2026 17:27 WIB: prompt natural membuat outfit
 * berubah + karakter sama + tanpa kata berulang, tapi narasi jadi
 * parafrase karangan dan CTA hilang karena dialog hanya disebut sekali
 * di akhir prompt. Menempelkan potongan ucapan persis ke tiap fase
 * outfit mengikat kata ke kejadian adegannya. Potongan digabung lagi
 * dengan spasi = dialog utuh persis: tidak ada kata hilang/berulang,
 * batas digeser ke akhir kalimat terdekat (maks 2 kata dari titik
 * ideal proporsional), dan CTA utuh selalu di fase terakhir.
 */
export function bagiDialogPerFaseAffiliate(dialog: string, jumlahFase: number, kataCta = 0): string[] {
  const kata = String(dialog || '').split(/\s+/).filter(Boolean)
  const n = Math.max(1, Math.floor(jumlahFase) || 1)
  if (!kata.length) return Array.from({ length: n }, () => '')
  if (n === 1 || kata.length <= n) {
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? kata.join(' ') : ''))
  }
  const batas: number[] = []
  for (let i = 1; i < n; i++) {
    const ideal = Math.round((kata.length * i) / n)
    let pilih = ideal
    for (let geser = 0; geser <= 2; geser++) {
      const kandidat = [ideal - geser, ideal + geser]
        .filter((b) => b > (batas[batas.length - 1] || 0) && b < kata.length)
      const akhirKalimat = kandidat.find((b) => /[.!?…]$/.test(kata[b - 1]))
      if (akhirKalimat) { pilih = akhirKalimat; break }
    }
    // CTA tidak boleh terbelah: batas terakhir berhenti sebelum CTA,
    // walau fase tengah jadi kosong pada dialog sangat pendek.
    if (i === n - 1 && kataCta > 0) pilih = Math.min(pilih, kata.length - kataCta)
    pilih = Math.max(pilih, (batas[batas.length - 1] || 0) + (i === n - 1 && kataCta > 0 ? 0 : 1))
    pilih = Math.min(pilih, kata.length - (n - i))
    batas.push(pilih)
  }
  const potongan: string[] = []
  let mulai = 0
  for (const b of [...batas, kata.length]) {
    potongan.push(kata.slice(mulai, b).join(' '))
    mulai = b
  }
  return potongan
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
 * Apakah catatan karakter menyebut laki-laki? Dipakai builder berorang
 * agar subjek tidak dikunci "wanita" secara hardcoded — keluhan pengguna
 * 24 Des 2026: foto karakter laki-laki yang di-upload berubah jadi wanita
 * karena pembuka prompt selalu mulai "Seorang wanita Indonesia...".
 * Tanpa catatan & tanpa foto, default lama (wanita) dipertahankan.
 */
export function karakterPriaAffiliate(catatan?: string | null): boolean {
  return /\b(pria|laki-laki|laki laki|cowok|male|man)\b/i.test(String(catatan || ''))
}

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
  /** Geser rotasi latar per varian (mis. ID varian): tanpa ini semua video
   *  memakai urutan latar yang sama persis (keluhan pengguna 24 Des 2026:
   *  generate 5 video gaya berjalan, background-nya sama semua). */
  latarSeed?: number
  /** Gaya pegang hanger: varian diangkat di hanger, outfit presenter tetap. */
  hanger?: boolean
  varianProduk?: string[]
}): string {
  const varian = parseVarianProdukAffiliate(opts.varianProduk)
  const pamerVarian = varian.length >= 2
  const berjalan = !!opts.berjalan
  const hanger = !!opts.hanger
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  const segmen = pamerVarian ? segmenVarianAffiliate(varian, durasi) : []
  const outfit = (opts.outfit || '').trim()
  const scriptRapi = String(opts.script || '').trim()
  const ctaRapi = String(opts.cta || '').trim()
  const dialog = [scriptRapi && ctaRapi && !/[.!?…]$/.test(scriptRapi) ? `${scriptRapi}.` : scriptRapi, ctaRapi]
    .filter(Boolean).join(' ')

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

  const pembuka = `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh. `
    + (hanger
      ? `Seorang presenter ${priaDariCatatan ? 'pria ' : ''}Indonesia berbicara langsung ke kamera memperkenalkan produk ini, wajahnya besar dan jelas. Pakaian presenter sendiri tetap sama persis sepanjang video; yang berganti hanya pakaian di hanger kayu. Latar terang yang sama, cahaya berubah ringan saja. `
      : berjalan
      // Bukti live 17:27 WIB: framing pinggang ke atas diam di tengah,
      // jalan tidak terlihat. Lutut ke atas: langkah kaki terlihat
      // bergantian, tubuh bergerak maju, wajah tetap besar di atas.
      ? `${subjek} berjalan pelan ke arah kamera sambil berbicara langsung ke kamera memperkenalkan produk ini. Kamera memperlihatkan seluruh badannya dari kepala sampai kaki utuh di dalam frame (kaki dan langkahnya tidak terpotong tepi bawah frame), wajahnya tetap besar dan jelas di bagian atas frame, kedua kakinya terlihat melangkah bergantian dan tubuhnya bergerak maju mendekat, latar bergerak melewatinya, dan kamera mundur halus mengikuti langkahnya — ia benar-benar berjalan, bukan berdiri diam. `
      : `${subjek} berbicara langsung ke kamera memperkenalkan produk ini, wajahnya besar dan jelas, produk ditunjukkan di samping wajahnya tanpa menutupi mulut. `)

  let adegan: string
  // Baris dialog ber-timestamp pola Dracin (terbukti persis): satu-satunya
  // teks ucapan di prompt, terpisah dari adegan visual.
  const barisDialog: string[] = []
  if (hanger) {
    // Contoh video Citra: angkat varian di hanger kayu ke depan dada,
    // tukar hanger per varian, terakhir pegang DUA hanger kiri-kanan
    // membandingkan sambil CTA. Beat = tiap varian satu fase + satu
    // fase pembanding terakhir; dialog ditempel per beat seperti fase
    // outfit model berjalan supaya diucapkan persis tanpa berulang.
    const kataCtaHanger = ctaRapi ? ctaRapi.split(/\s+/).filter(Boolean).length : 0
    const outfitPresenter = outfit
      ? `Pakaian presenter sendiri ${potongRingkas(outfit, 200)} dan tetap sama persis sepanjang video. `
      : ''
    if (pamerVarian) {
      // Beat terakhir (dua hanger pembanding) diberi jatah 40% durasi —
      // audit live 24 Des 2026: dengan jatah rata (3,75 dtk untuk 3 varian
      // @15 dtk) model kehabisan waktu di varian satuan dan beat
      // pembanding tidak pernah muncul (0/2 run). Varian satuan berbagi
      // 60% pertama, pembanding menutup 40% terakhir.
      const batasFinal = Math.round(durasi * 0.6 * 10) / 10
      const detikPerVarian = batasFinal / varian.length
      const beat = Array.from({ length: varian.length + 1 }, (_, i) => ({
        varian: `beat-${i + 1}`,
        mulai: i < varian.length ? Math.round(detikPerVarian * i * 10) / 10 : batasFinal,
        selesai: i < varian.length ? Math.round(detikPerVarian * (i + 1) * 10) / 10 : durasi,
      }))
      const potongan = dialog ? bagiDialogPerFaseAffiliate(dialog, beat.length, kataCtaHanger) : []
      const fase = beat.map((sg, i) => {
        if (potongan[i]) barisDialog.push(`${formatDetikId(sg.mulai)}–${formatDetikId(sg.selesai)} dtk: presenter berkata: "${potongan[i]}"`)
        if (i < varian.length) {
          const pakaian = `${varian[i]} (${ciriSingkatVarianId(varian[i])}) di hanger kayu`
          return i === 0
            ? `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ia mengangkat ${pakaian} ke depan dada dengan satu tangan memegang bahu hanger, pakaian besar terbaca warna/tipenya, tidak menutupi wajah/mulut.`
            : `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berbicara, ia menurunkan hanger sebelumnya dan menukar dengan ${pakaian} yang ia angkat ke depan dada dengan satu tangan memegang bahu hanger, pakaian besar terbaca warna/tipenya, tidak menutupi wajah/mulut.`
        }
        const kiri = varian[varian.length - 2]
        const kanan = varian[varian.length - 1]
        return `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berbicara, ia memegang TEPAT dua hanger kayu sekaligus, satu di tangan kiri dan satu di tangan kanan, setinggi dada untuk membandingkan: di kiri ${kiri} (${ciriSingkatVarianId(kiri)}), di kanan ${kanan} (${ciriSingkatVarianId(kanan)}); hanya dua pakaian itu yang ada di frame — tidak ada hanger ketiga, tidak ada pakaian/varian lain yang muncul; kedua pakaian besar terbaca warna/tipenya, wajahnya terlihat di tengah.`
      }).join(' ')
      adegan = outfitPresenter + fase
        + ' Wajah, rambut, tubuh, dan pakaian presenter sendiri tetap sama persis; hanya pakaian di hanger yang berganti. Sepanjang video hanya pakaian varian yang disebut itu yang boleh ada di hanger/frame — pakaian lain apa pun tidak boleh muncul sama sekali. Fase terakhir WAJIB tepat dua hanger kiri-kanan — jangan akhiri dengan satu hanger.'
    } else {
      const item = varian[0]
        ? `${varian[0]} (${ciriSingkatVarianId(varian[0])})`
        : 'produk ini'
      if (dialog) barisDialog.push(`0–${formatDetikId(durasi)} dtk: presenter berkata: "${dialog}"`)
      adegan = outfitPresenter
        + `Sepanjang video ia mengangkat ${item} di hanger kayu ke depan dada dengan satu tangan memegang bahu hanger, pakaian besar terbaca warna/tipenya, tidak menutupi wajah/mulut.`
        + ' Wajah, rambut, tubuh, dan pakaian presenter sendiri tetap sama persis sepanjang video.'
    }
  } else if (pamerVarian) {
    // Ucapan ditempel per fase outfit: potongan dialog persis disebut
    // saat pakaian itu dipakai, CTA utuh menutup fase terakhir.
    const kataCta = ctaRapi ? ctaRapi.split(/\s+/).filter(Boolean).length : 0
    const potongan = dialog ? bagiDialogPerFaseAffiliate(dialog, segmen.length, kataCta) : []
    const fase = segmen.map((sg, i) => {
      const pakaian = `pakaiannya ${sg.varian} (${ciriSingkatVarianId(sg.varian)})`
      const geserLatar = Math.abs(Math.floor(opts.latarSeed || 0)) % LATAR_NATURAL_VARIAN.length
      const latar = LATAR_NATURAL_VARIAN[(i + geserLatar) % LATAR_NATURAL_VARIAN.length]
      if (potongan[i]) barisDialog.push(`${formatDetikId(sg.mulai)}–${formatDetikId(sg.selesai)} dtk: presenter berkata: "${potongan[i]}"`)
      if (i === 0) {
        return `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ${pakaian} dengan latar ${latar}.`
      }
      return `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti ${berjalan ? 'berjalan dan ' : ''}berbicara, ${pakaian.replace(/^pakaiannya/, 'pakaiannya berubah mulus menjadi')} dan latarnya berubah total menjadi ${latar} (latar sebelumnya hilang sepenuhnya, bukan studio yang sama).`
    }).join(' ')
    adegan = fase
      + ' Wajah, rambut, dan tubuhnya tetap sama persis sebelum dan sesudah setiap perubahan; hanya pakaian dan latar yang berubah, tidak ada pakaian lain di luar yang disebut itu.'
  } else if (outfit) {
    adegan = `Ia memakai ${potongRingkas(outfit, 200)} sepanjang video, pakaiannya tidak berubah.`
  } else {
    adegan = 'Pakaiannya tetap sama sepanjang video, tidak berubah.'
  }

  const referensi = [
    opts.adaKarakter
      ? `Wajah dan rambutnya sama persis seperti foto referensi ${opts.adaProduk ? 'pertama' : 'orang itu'}${hanger ? ', pakaian presenter sendiri tetap sama seperti di foto itu dan pakaian di hanger mengikuti varian yang disebut di atas' : pamerVarian ? ', pakaiannya mengikuti perubahan yang disebut di atas' : outfit ? ', pakaiannya mengikuti yang disebut di atas' : ', termasuk pakaiannya'} — orangnya sama persis, tidak berubah.`
      : '',
    (opts.catatanKarakter || '').trim()
      ? `Catatan karakter: ${potongRingkas(opts.catatanKarakter, 200)}.`
      : '',
    opts.adaProduk
      ? `${hanger ? 'Pakaian di hanger' : 'Produknya'} sama persis seperti foto referensi ${opts.adaKarakter ? 'kedua' : 'produk itu'} — desain, label, dan bahannya sama${pamerVarian ? ', warna dan bentuknya berubah mengikuti tiap varian yang disebut' : ''}, terlihat jelas.`
      : '',
    (opts.jumlahFotoProduk || 0) > 1
      ? opts.fotoStoryboard
        ? pamerVarian
          ? `Foto storyboard produk adalah satu gambar berisi panel-panel varian berjajar kiri ke kanan: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')} — tampilkan tiap pakaian persis seperti panelnya masing-masing.`
          : 'Foto storyboard produk berisi panel-panel warna/tipe produk berjajar kiri ke kanan — tampilkan semua varian persis seperti gambarnya di tiap panel.'
        : opts.fotoProdukDigabung
        ? pamerVarian
          ? `Foto-foto produk referensi digabung berdampingan dalam satu gambar grid (kiri ke kanan sesuai urutan varian: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')}) — tampilkan tiap pakaian persis seperti gambarnya di posisi grid tersebut.`
          : 'Foto-foto produk referensi digabung berdampingan dalam satu gambar grid (kiri ke kanan) — tampilkan semua warna/tipe produk persis seperti gambarnya di grid itu.'
        : pamerVarian
          ? `Foto produk referensi dikirim berurutan sesuai varian: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')} — tampilkan tiap pakaian persis seperti foto variasinya masing-masing.`
          : 'Foto produk referensi berikutnya menunjukkan warna/tipe lain dari produk yang sama — tampilkan tiap varian persis seperti foto masing-masing.'
      : '',
    !pamerVarian && !hanger && opts.videoPrompt.trim()
      ? `Adegannya: ${potongRingkas(opts.videoPrompt.replace(/"[^"]*"/g, ''), 280)}`
      : '',
  ].filter(Boolean).join(' ')

  if (dialog && !barisDialog.length) {
    barisDialog.push(`0–${formatDetikId(durasi)} dtk: presenter berkata: "${dialog}"`)
  }
  const ucapan = !dialog
    ? 'Ia tidak berbicara dan tidak ada suara orang lain.'
    : `DIALOG (bahasa ucapan: Bahasa Indonesia). Ucapkan persis baris ini saja, tidak lebih:\n${barisDialog.join('\n')}\n`
      + 'Hanya presenter yang berbicara, mulutnya bergerak lip-sync mengikuti suaranya sendiri dari detik pertama sampai kata terakhir. '
      + 'Jangan mengubah, menambah, mengurangi, atau mengulang kata apa pun; setiap kata satu kali saja, tanpa Bahasa Inggris, dan jangan mengucapkan teks lain dari prompt ini. '
      + `Tempo natural, semua ucapan selesai paling lambat detik ke-${formatDetikId(Math.max(1, durasi - 2))} dari ${formatDetikId(durasi)} detik — baris terakhir (CTA termasuk harga bila disebut) diucapkan utuh sebelum detik itu, tidak ada kata yang masih diucapkan di detik terakhir.`

  const penutup = 'Hanya dia yang ada di video, suaranya jelas di depan, musik latar pelan saja, tanpa teks, subtitle, logo, atau watermark di dalam video.'

  return [pembuka + adegan, referensi, ucapan + ' ' + penutup]
    .filter(Boolean).join('\n\n')
}
