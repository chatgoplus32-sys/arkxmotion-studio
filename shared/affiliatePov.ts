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
  opts?: { pov?: boolean; berjalan?: boolean; durasiDetik?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  const dasar = `PAMER VARIAN: produk ini punya ${varian.length} varian: ${varian.join(', ')}. Narasi WAJIB menyebut pilihan warna/tipe ini secara natural (boleh diringkas "ada warna hitam, putih, sampai kemeja biru" bila kata terbatas) supaya penonton tahu pilihannya lengkap, sejalan urutan varian yang ditampilkan video, lalu tutup CTA affiliate seperti biasa. VIDEO_PROMPT harus menampilkan varian berganti satu per satu sesuai urutan itu, tiap varian terbaca jelas, BENTUK mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, dst — bukan pakaian sama ganti warna), dan suasana/latar/cahaya berganti jelas tiap varian dengan potongan transisi yang tegas.`
  if (opts?.pov) return dasar
  // Prompt final pamer varian berorang dibangun dari blok inti pendek
  // (segmen outfit/jalan/lip-sync) dan video_prompt AI TIDAK disertakan
  // — bukti live prompt panjang berlapis membuat outfit diabaikan model.
  // Jadi AI cukup menulis video_prompt SINGKAT; jangan struktur segmen
  // panjang yang hanya akan dibuang dan membuang token.
  return dasar
    + ' VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final segmen outfit per varian, '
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
    ? `The video is exactly ${durasi} seconds long. Start speaking immediately and pace the Indonesian speech naturally so it fills the ${durasi} seconds without rushing; the final CTA sentence comes near the end and the last word finishes before the final second, never cut off. `
    : 'Start speaking immediately, pace the Indonesian speech naturally, put the final CTA sentence near the end, and finish before the final second, never cut off. '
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

/**
 * Pisah script+CTA jadi baris dialog per kalimat (CTA baris terakhir),
 * seperti lines Dracin. Tanda baca akhir dipertahankan.
 */
export function barisDialogAffiliate(script: string, cta?: string): string[] {
  const pisah = (teks: string): string[] =>
    String(teks || '').replace(/\s+/g, ' ').trim()
      .split(/(?<=[.!?…])\s+/)
      .map((s) => s.trim())
      .filter(Boolean)
  return [...pisah(script), ...pisah(cta || '')]
}

/**
 * Blok DIALOGUE pola Dracin (terbukti live 24 Des 2026: dialog Indonesia
 * diucapkan persis + lip-sync otomatis): header bahasa eksplisit, tiap
 * baris ber-timestamp + label pembicara + kutipan Indonesia persis,
 * SPEAKER RULE penutup. Bukti live affiliate 16:02 WIB: dialog satu blob
 * kutipan di akhir prompt tanpa timestamp/label membuat model mengarang
 * monolog fashion vlog Bahasa Inggris dan mengabaikan script Indonesia.
 * Timestamp dibagi proporsional jumlah kata dari 0,3 dtk sampai 0,4 dtk
 * sebelum video selesai (CTA di akhir, tidak terpotong).
 */
export function blokDialogAffiliate(script: string, cta: string | undefined, durasiDetik?: number): string {
  const baris = barisDialogAffiliate(script, cta)
  const d = Number(durasiDetik)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  if (!baris.length) return 'DIALOGUE: none. The presenter keeps her mouth closed. No voices.'
  const kata = baris.map((b) => Math.max(1, b.split(/\s+/).filter(Boolean).length))
  const totalKata = kata.reduce((n, x) => n + x, 0)
  const mulai0 = 0.3
  const rentang = Math.max(1, durasi - 0.4 - mulai0)
  let kursor = mulai0
  const lines = baris.map((b, i) => {
    const mulai = kursor
    const selesai = i === baris.length - 1 ? durasi - 0.4 : mulai + (kata[i] / totalKata) * rentang
    kursor = selesai
    return `${formatDetikPrompt(mulai)}–${formatDetikPrompt(selesai)} s: the presenter speaks (warm, energetic Indonesian seller tone, smiling while talking): "${b}"`
  })
  return 'DIALOGUE (spoken language: Indonesian / Bahasa Indonesia). Say exactly these lines and nothing more:\n'
    + lines.join('\n')
    + '\nSPEAKER RULE: the presenter is the only speaker and the only voice heard; her lips move in lip-sync with every word of every line above, from the first line until the final CTA word ends. No other voice, no narrator, no voiceover track.'
}

/** Negative prompt pola Dracin untuk gaya berorang affiliate. */
export function negativePromptAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean }): string {
  return 'NEGATIVE PROMPT (strict): English speech, foreign-language dialogue, improvised dialogue, fashion-vlog monologue, greeting the audience in English, singing, lyrics, loud music over dialogue; '
    + 'text, subtitles, captions, titles, logos, watermarks, burned-in text, timecode, timestamp, name labels, lower thirds, HUD, camera/recording overlay, letters or numbers anywhere in frame; '
    + 'extra people, background people, crowds, any person besides the presenter; '
    + 'closed-mouth smile pose, still or frozen mouth while speech plays, looking away from the camera, turning her back to the camera, silent b-roll, beauty pose instead of talking; '
    + (opts?.berjalan ? 'standing still in one spot, static background, distant full-body runway shot, spin hiding her face or mouth; ' : 'distant full-body shot with a small face; ')
    + (opts?.pamerVarian
      ? 'any outfit outside the segment variant list — no leather jacket, no pink jacket, no trench coat, no sweater, no blazer, no coat, no knit top, no other fashion look; the same outfit across segments, the same background across segments, outfit or background not changing at a hard cut; '
      : 'outfit changing between frames, face or hairstyle changing between frames; ')
    + 'face, hairstyle or identity changing between segments, non-Indonesian presenter; '
    + 'morphing between variants, repeated actions, looping, freezing, glitches; distorted faces, deformed hands, extra fingers, blurry, cartoon, anime, CGI look.'
}

/**
 * Susun prompt video affiliate BERORANG mengikuti pola prompt scene
 * Dracin yang terbukti live 24 Des 2026 (susunPromptVideoDracinBaru):
 * SCENE STAGE konkret di kalimat pertama -> HARD RULES -> CONTINUITY
 * LOCK (wardrobe) -> SPOKEN LANGUAGE LOCK -> STYLE -> REFERENCE/
 * PRESENTER -> ACTION TIMELINE ber-timestamp -> DIALOGUE ber-timestamp
 * berlabel pembicara -> AUDIO -> NEGATIVE PROMPT. Audit banding
 * 24 Des 2026: prompt Dracin contoh 6.104 karakter/16 blok, affiliate
 * lama 3.245/8 blok membuka meta "LIP-SYNC FIRST" + kosakata fashion
 * vlog (creator/CTA/segment) tanpa language lock dan tanpa negative
 * prompt, dialog satu blob di akhir — model mengarang dialog Inggris
 * + outfit jaket/trench coat. Panjang bukan masalah; struktur yang
 * terbukti yang disamakan. Satu builder shared = paritas client/server.
 * POV tidak memakai builder ini (voiceover tangan saja, tidak berubah).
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
  adaKarakter: boolean
  adaProduk: boolean
  berjalan?: boolean
  varianProduk?: string[]
  /** Deskripsi presenter identik persis (klip segmen tanpa foto karakter). */
  presenterTetap?: string
}): string {
  const varian = parseVarianProdukAffiliate(opts.varianProduk)
  const pamerVarian = varian.length >= 2
  const berjalan = !!opts.berjalan
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  const segmen = pamerVarian ? segmenVarianAffiliate(varian, durasi) : []
  const outfit = (opts.outfit || '').trim()
  const produk = `${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`
  const presenterTetap = (opts.presenterTetap || '').trim()

  const stage = berjalan
    ? `SCENE STAGE (first frame, non-negotiable): a bright Indonesian studio. One Indonesian woman presenter is ALREADY walking slowly toward the camera and speaking to the camera from the very first frame, mid-step and mid-sentence, presenting ${opts.namaProduk}. MEDIUM SHOT framed from mid-thigh up so her walking steps are visible, her face LARGE in the upper frame, facing the camera. The walking is visible: natural slow steps, gentle body sway, background scenery moving past her, camera tracking backward smoothly. This is an Indonesian seller presenting her product while walking and talking, NOT a fashion runway and NOT a silent pose.${presenterTetap ? ` PRESENTER (identical in every clip): ${presenterTetap}` : ''}`
    : `SCENE STAGE (first frame, non-negotiable): a bright Indonesian studio. One Indonesian woman presenter faces the camera and is ALREADY speaking to the camera from the very first frame, mid-sentence, presenting ${opts.namaProduk} beside her face/body without ever covering her mouth. MEDIUM SHOT framed from the waist up, her face LARGE and clearly visible. This is an Indonesian seller talking about her product, NOT a silent beauty pose and NOT silent b-roll.${presenterTetap ? ` PRESENTER (identical in every clip): ${presenterTetap}` : ''}`

  const hardRules = `HARD RULES: vertical 9:16, exactly ${formatDetikPrompt(durasi)} seconds`
    + (pamerVarian
      ? `, exactly ${segmen.length} hard-cut segments as listed in the ACTION TIMELINE — no other cuts, no transitions, no fade in or fade out. `
      : ', ONE continuous shot, no cuts, no transitions, no fade in or fade out. ')
    + 'NO text or subtitles on screen — absolutely NO burned-in text, timecode, timestamp, name labels, lower thirds, HUD, camera overlay or watermark in any frame. '
    + 'Only the presenter is on screen; no other people anywhere in frame. Her mouth stays clearly visible and uncovered the whole video.'

  const wardrobe = pamerVarian
    ? segmen.map((sg, i) => {
        const warna = warnaVarianEn(sg.varian)
        return `segment ${i + 1} ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(sg.varian)} ("${sg.varian}")${warna ? `, her whole torso ${warna}` : ''}`
      }).join('; ')
    : ''
  const continuity = 'CONTINUITY LOCK (same in EVERY segment of this video): the presenter keeps the EXACT same face, hairstyle, hair color, skin tone and body in every frame'
    + (opts.adaKarakter ? ' as her reference photo' : '')
    + '. '
    + (pamerVarian
      ? `WARDROBE LOCK: her outfit in each segment is EXACTLY and ONLY the segment variant — ${wardrobe}. No other top, jacket, coat, sweater or fashion look may appear in any segment; the outfit and the background change ONLY at the segment hard cuts, exactly as listed. `
      : outfit
        ? `WARDROBE LOCK: her clothing is changed to exactly this outfit for the whole video: ${outfit} — no costume change between frames. `
        : 'WARDROBE LOCK: she keeps the exact same outfit in every frame — no costume change between frames. ')
    + (opts.adaProduk
      ? 'The product keeps the exact same design, label, logo and material quality as its reference photo'
        + (pamerVarian ? '; each segment changes its color AND garment shape exactly as listed — a shirt variant looks like a shirt, not the reference garment recolored.' : ', same shape/design and colors, unchanged in every frame.')
      : `The product is ${produk}, large, sharp and clearly readable.`)

  const languageLock = 'SPOKEN LANGUAGE LOCK: every spoken word must be Bahasa Indonesia with a natural Indonesian accent. The presenter is an Indonesian woman in Indonesia speaking Indonesian to Indonesian buyers. NO English words at all.'

  const style = 'STYLE: photorealistic live-action Indonesian affiliate product video (video jualan Indonesia ala TikTok/Reels), bright clean lighting, expressive friendly seller energy, stable camera, 24 fps. She talks directly to the camera the WHOLE video, mouth opens and closes articulating every syllable in lip-sync, never a closed-mouth smile, never looking away for more than a brief glance.'

  const referensi = (opts.adaKarakter || opts.adaProduk)
    ? 'REFERENCE IMAGES (upload in this order): '
      + [
          opts.adaKarakter ? 'FIRST reference photo = the presenter; keep her face, hairstyle, body and identity identical to it in every frame' + (pamerVarian ? ' (her outfit is ONLY each segment variant listed above)' : outfit ? ' (her outfit follows the WARDROBE LOCK above)' : ', including her outfit') + '.' : '',
          opts.adaProduk ? `${opts.adaKarakter ? 'SECOND' : 'FIRST'} reference photo = the product ${produk}; keep the same product as in the reference photo — same design, label and material, clearly visible and recognizable${pamerVarian ? ' in every variant' : ' in every frame'}.` : '',
        ].filter(Boolean).join(' ')
      + ' The presenter is Indonesian.'
    : `PRESENTER: ${presenterTetap || 'one Indonesian woman seller'}${opts.catatanKarakter ? ` (${opts.catatanKarakter})` : ''}, same face and hairstyle in every segment. PRODUCT: ${produk}.`

  const timeline = pamerVarian
    ? `ACTION TIMELINE (exactly ${formatDetikPrompt(durasi)} seconds; hard cut at every segment change; she keeps ${berjalan ? 'walking and ' : ''}talking across the cuts, no idle time):\n`
      + segmen.map((sg, i) => {
          const warna = warnaVarianEn(sg.varian)
          return `${formatDetikPrompt(sg.mulai)}–${formatDetikPrompt(sg.selesai)} s: HARD CUT IN. She ${berjalan ? 'walks SLOWLY toward the camera (visible steps, gentle sway, background moving past her; camera tracks backward)' : 'faces the camera'}, TALKING with clearly moving lips in lip-sync, wearing EXACTLY variant ${i + 1} "${sg.varian}": ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(sg.varian)}${warna ? `, her whole torso ${warna}` : ''}; background: ${LATAR_SINGKAT_VARIAN[i % LATAR_SINGKAT_VARIAN.length]}, clearly different from every other segment.`
        }).join('\n')
    : berjalan
      ? `ACTION TIMELINE (exactly ${formatDetikPrompt(durasi)} seconds): 0–${formatDetikPrompt(durasi)} s: she walks SLOWLY toward the camera the whole time (visible steps, gentle sway, background scenery moving past her; camera tracks backward keeping the mid-thigh-up framing), TALKING to the camera with clearly moving lips in lip-sync, outfit large, sharp and clearly readable while she walks. Never standing still, never a spin that hides her face or mouth.${opts.videoPrompt.trim() ? ` Staging detail: ${opts.videoPrompt.trim()}` : ''}`
      : `ACTION TIMELINE (exactly ${formatDetikPrompt(durasi)} seconds): 0–${formatDetikPrompt(durasi)} s: she faces the camera presenting the product, TALKING the whole time with clearly moving lips in lip-sync, natural hand gestures, product beside her face/body never covering her mouth.${opts.videoPrompt.trim() ? ` Staging detail: ${opts.videoPrompt.trim()}` : ''}`

  const audio = 'AUDIO: the spoken Indonesian dialogue above is her own native voice on camera, LOUD, clear and in the foreground, plus soft natural sounds. Background music optional but kept well below her voice. No singing, no lyrics, no narrator, no separate voiceover track.'

  return [
    stage,
    hardRules,
    continuity,
    languageLock,
    style,
    referensi,
    ...(opts.catatanKarakter && (opts.adaKarakter || opts.adaProduk) ? [`Character note: ${opts.catatanKarakter}`] : []),
    timeline,
    blokDialogAffiliate(opts.script, opts.cta, durasi),
    audio,
    negativePromptAffiliate({ berjalan, pamerVarian }),
  ].join('\n\n')
}

// ─── Arsitektur klip segmen pamer varian berorang/berjalan ──────────────────
//
// Bukti live beruntun 24 Des 2026: SATU generate 15 detik yang menuntut
// 3 outfit + latar berganti + dialog Indonesia persis selalu mengarang
// dialog/outfit (fashion vlog Inggris, lalu karangan Indonesia lain,
// outfit abu/navy/krem) meski pola prompt Dracin. Dracin berhasil karena
// per scene hanya SATU adegan + character sheet referensi. Jadi pamer
// varian berorang/berjalan (>=2 varian) dipecah jadi KLIP PER SEGMEN:
// tiap klip satu outfit persis variannya, satu latar, potongan dialog
// segmen itu saja, lip-sync native Omni 1.2 — lalu digabung hard cut.
// POV dan gaya tanpa varian TIDAK memakai arsitektur ini.

/** Deskripsi presenter identik persis di tiap klip segmen bila tidak ada
 *  foto karakter — satu-satunya jangkar konsistensi wajah antar klip. */
export const PRESENTER_TETAP_SEGMEN_AFFILIATE =
  'the same Indonesian woman in her late 20s, warm light-brown skin, long straight black hair parted in the middle falling past her shoulders, natural makeup, friendly expressive face'

/** Retry maksimal per klip segmen (di luar percobaan pertama). */
export const MAKS_RETRY_SEGMEN_AFFILIATE = 2

export interface KlipSegmenAffiliate {
  /** Indeks segmen mulai 0. */
  indeks: number
  varian: string
  /** Detik mulai segmen di video final. */
  mulai: number
  /** Detik selesai segmen di video final. */
  selesai: number
  /** Durasi tampil segmen di video final (total durasi / jumlah varian). */
  durasiSegmen: number
  /** Durasi yang disubmit ke Omni 1.2 — upstream hanya menerima 5/10/15
   *  detik, jadi klip digenerate pada durasi sah terkecil yang menampung
   *  segmen (minimal 5) lalu DIPOTONG ke durasiSegmen saat penggabungan. */
  durasiGenerate: 5 | 10 | 15
  /** Potongan script segmen ini (tanpa CTA kecuali segmen terakhir). */
  scriptSegmen: string
  /** CTA — hanya segmen terakhir, kosong di segmen lain. */
  ctaSegmen: string
  /** Dialog lengkap segmen (scriptSegmen + CTA segmen terakhir). */
  dialog: string
  /** Latar tunggal klip ini. */
  latar: string
}

function hitungKataTeks(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

/**
 * Bagi script jadi `jumlah` potongan proporsional kata, mengutamakan
 * batas kalimat terdekat dari titik bagi ideal; CTA dicadangkan utuh di
 * potongan terakhir (jatah kata potongan terakhir dikurangi kata CTA
 * supaya total dialog tiap segmen seimbang). Gabungan semua potongan +
 * CTA = script+CTA persis, tanpa kata hilang/bertambah.
 */
export function bagiDialogSegmenAffiliate(
  script: string,
  cta: string | undefined,
  jumlah: number,
): { scriptSegmen: string; ctaSegmen: string }[] {
  const n = Math.max(1, Math.floor(jumlah) || 1)
  const ctaBersih = String(cta || '').replace(/\s+/g, ' ').trim()
  const kataScript = String(script || '').replace(/\s+/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (n === 1) return [{ scriptSegmen: kataScript.join(' '), ctaSegmen: ctaBersih }]
  const kataCta = hitungKataTeks(ctaBersih)
  const total = kataScript.length + kataCta
  // Batas kata kumulatif ideal per segmen (script saja; segmen terakhir
  // menampung sisa script + seluruh CTA).
  const batasIdeal: number[] = []
  for (let i = 1; i < n; i++) batasIdeal.push(Math.round((total * i) / n))
  // Indeks kata yang mengakhiri kalimat (tanda baca akhir) — kandidat batas.
  const akhirKalimat = new Set<number>()
  kataScript.forEach((k, i) => { if (/[.!?…]["')\]]?$/.test(k)) akhirKalimat.add(i + 1) })
  const batas: number[] = []
  let sebelumnya = 0
  for (let i = 0; i < n - 1; i++) {
    const ideal = Math.min(Math.max(batasIdeal[i], sebelumnya + 1), Math.max(sebelumnya + 1, kataScript.length - (n - 1 - i)))
    // Batas kalimat terdekat dari ideal (dalam jendela wajar) menang atas
    // potongan tengah kalimat; kalau tidak ada, potong di kata ideal.
    let dipilih = ideal
    let jarakTerbaik = Infinity
    for (const kandidat of akhirKalimat) {
      if (kandidat <= sebelumnya || kandidat > kataScript.length - (n - 1 - i)) continue
      const jarak = Math.abs(kandidat - ideal)
      if (jarak < jarakTerbaik && jarak <= 2) {
        jarakTerbaik = jarak
        dipilih = kandidat
      }
    }
    batas.push(dipilih)
    sebelumnya = dipilih
  }
  const potongan: { scriptSegmen: string; ctaSegmen: string }[] = []
  let mulai = 0
  for (let i = 0; i < n; i++) {
    const selesai = i < batas.length ? batas[i] : kataScript.length
    potongan.push({
      scriptSegmen: kataScript.slice(mulai, selesai).join(' '),
      ctaSegmen: i === n - 1 ? ctaBersih : '',
    })
    mulai = selesai
  }
  return potongan
}

/** Apakah campaign memakai arsitektur klip segmen: berorang/berjalan
 *  (bukan POV) dengan >=2 varian produk. */
export function pakaiKlipSegmenAffiliate(style?: string | null, varianInput?: string | string[] | null): boolean {
  return !gayaPovAffiliate(style) && parseVarianProdukAffiliate(varianInput).length >= 2
}

/**
 * Rencana klip segmen satu video final: satu klip per varian, durasi
 * tampil dibagi rata, dialog dibagi proporsional kata (CTA di klip
 * terakhir), latar bergilir. Kosong bila bukan mode segmen.
 */
export function rencanaKlipSegmenAffiliate(opts: {
  style?: string | null
  varianProduk?: string | string[] | null
  script: string
  cta?: string
  durasiDetik?: number
}): KlipSegmenAffiliate[] {
  if (!pakaiKlipSegmenAffiliate(opts.style, opts.varianProduk)) return []
  const varian = parseVarianProdukAffiliate(opts.varianProduk)
  const segmen = segmenVarianAffiliate(varian, opts.durasiDetik)
  const dialog = bagiDialogSegmenAffiliate(opts.script, opts.cta, varian.length)
  const durasiTotal = segmen[segmen.length - 1].selesai
  return segmen.map((sg, i) => {
    const durasiSegmen = durasiTotal / varian.length
    const durasiGenerate = (durasiSegmen <= 5 ? 5 : durasiSegmen <= 10 ? 10 : 15) as 5 | 10 | 15
    const d = dialog[i] || { scriptSegmen: '', ctaSegmen: '' }
    return {
      indeks: i,
      varian: sg.varian,
      mulai: sg.mulai,
      selesai: sg.selesai,
      durasiSegmen,
      durasiGenerate,
      scriptSegmen: d.scriptSegmen,
      ctaSegmen: d.ctaSegmen,
      dialog: [d.scriptSegmen, d.ctaSegmen].filter(Boolean).join(' '),
      latar: LATAR_SINGKAT_VARIAN[i % LATAR_SINGKAT_VARIAN.length],
    }
  })
}

/**
 * Prompt SATU klip segmen: satu outfit persis variannya, satu latar,
 * potongan dialog segmen itu saja — pola Dracin satu adegan. Tidak ada
 * sebutan varian/dialog segmen lain. Foto karakter (bila ada) jadi
 * referensi wajah tiap klip; tanpa foto, deskripsi presenter identik
 * persis di semua klip. Durasi prompt = durasi tampil segmen (dialog
 * dipacing mengisi jendela itu); submit memakai durasiGenerate dan
 * ekor klip dipotong saat penggabungan.
 */
export function promptKlipSegmenAffiliate(
  klip: KlipSegmenAffiliate,
  opts: {
    berjalan?: boolean
    namaProduk: string
    deskripsiProduk?: string
    catatanKarakter?: string
    adaKarakter: boolean
    adaProduk: boolean
  },
): string {
  const warna = warnaVarianEn(klip.varian)
  const outfit = `ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(klip.varian)} ("${klip.varian}")${warna ? `, her whole torso ${warna}` : ''} — this exact outfit for the whole clip, no other top, jacket, coat, sweater or fashion look`
  return susunPromptBerorangAffiliate({
    videoPrompt: `Background for this single clip: ${klip.latar}, clearly visible behind her the whole clip.`,
    script: klip.scriptSegmen,
    cta: klip.ctaSegmen || undefined,
    durationSeconds: klip.durasiSegmen,
    namaProduk: opts.namaProduk,
    deskripsiProduk: opts.deskripsiProduk,
    catatanKarakter: opts.catatanKarakter,
    outfit,
    adaKarakter: opts.adaKarakter,
    adaProduk: opts.adaProduk,
    berjalan: opts.berjalan,
    varianProduk: [],
    presenterTetap: opts.adaKarakter ? undefined : PRESENTER_TETAP_SEGMEN_AFFILIATE,
  })
}

export interface BiayaSegmenAffiliate {
  /** Jumlah generate Omni per video final (tanpa retry). */
  jumlahGenerate: number
  /** Kredit upstream pay-as-you-go per video final (0,3 cr/generate Omni
   *  Flash 1.2; jalur session Unlimited tidak memotong kredit). */
  kreditUpstream: number
  /** Batas atas generate bila tiap segmen retry maksimal. */
  maksGenerateDenganRetry: number
  maksKreditDenganRetry: number
}

/** Biaya upstream arsitektur segmen — tarif member TIDAK diubah di sini;
 *  angka ini untuk laporan ke Citra sebelum tarif diputuskan ulang. */
export function biayaKlipSegmenAffiliate(jumlahSegmen: number): BiayaSegmenAffiliate {
  const n = Math.max(0, Math.floor(jumlahSegmen) || 0)
  const maks = n * (1 + MAKS_RETRY_SEGMEN_AFFILIATE)
  return {
    jumlahGenerate: n,
    kreditUpstream: Math.round(n * 0.3 * 100) / 100,
    maksGenerateDenganRetry: maks,
    maksKreditDenganRetry: Math.round(maks * 0.3 * 100) / 100,
  }
}
