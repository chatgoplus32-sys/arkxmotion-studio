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
 * Blok staging model berjalan: catwalk santai ke arah kamera + berputar,
 * outfit berganti tiap varian, wajah sama konsisten, suasana berganti.
 * Narasi mengikuti pola berorang (script+CTA diucapkan, lip-sync).
 */
export function stagingBerjalanAffiliate(adaVarian = true): string {
  return [
    'WALKING MODEL SHOWCASE: the same model walks toward the camera in a relaxed, confident catwalk — full body visible head to toe, natural stride, gentle turn/spin to show the outfit from the side and back, then faces the camera again with a friendly smile. '
    + 'Her face, hairstyle, and identity stay EXACTLY the same in every segment'
    + (adaVarian
      ? '; only the outfit/product variant and the setting change. '
        + 'Each variant gets its own walking segment with a clean hard cut to the next outfit in a clearly different setting/background and lighting that matches the variant. '
      : '; she wears the same outfit for the whole walk in one consistent setting. ')
    + 'The outfit/product stays large, sharp, and clearly readable while she walks; the camera stays steady at a flattering full-body distance and never crops the outfit out of frame.',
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
 * mengangkat/menunjukkan tiap varian; berorang = model berganti
 * outfit/varian. Kosong bila <2 varian (satu varian bukan pamer).
 */
export function stagingVarianProdukAffiliate(
  varianInput?: string | string[] | null,
  opts?: { pov?: boolean; berjalan?: boolean },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  const daftar = varian.map((v, i) => `${i + 1}) ${v}`).join(', ')
  const rincian = varian.map((v, i) =>
    `Variant ${i + 1} "${v}": show ${ciriBentukVarian(v)}, in the color named in the variant, presented on ${SUASANA_VARIAN[i % SUASANA_VARIAN.length]}.`,
  ).join(' ')
  const aksi = opts?.pov
    ? 'The hands lift and show each variant one by one close to the camera — hold it up so its shape details are clearly visible, turn it slightly, then a clear hard cut to the next variant in its new setting. Still ONLY hands visible, no face or person.'
    : opts?.berjalan
      ? 'The model WALKS toward the camera wearing each variant one by one — relaxed catwalk stride, a gentle turn so the outfit shape details are clearly visible, then a clear hard cut to the next variant outfit in its new setting (outfit and background change, same person, same face, same hairstyle).'
      : 'The model shows each variant one by one — wearing/holding it facing the camera so its shape details are clearly visible, then a clear hard cut to the next variant in its new setting (outfit/product and background change, same person, same face).'
  return [
    `VARIANT SHOWCASE: this product comes in ${varian.length} variants and ALL of them must be shown one by one, in this order: ${daftar}. `
    + aksi + ' '
    + rincian + ' '
    + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
    + 'SCENE MUST CHANGE WITH EVERY VARIANT: the background, surface, and lighting are clearly different for each variant as described above, with a clean hard cut between variants — never keep the same table/background for the whole video. '
    + 'Give each variant enough screen time to be clearly seen and recognized before moving to the next; never show two variants morphing into each other, and never skip a variant. '
    + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across variants — only the color, the type/shape, and the scene change as listed. '
    + 'The product stays large, sharp, and the main focus in every variant. '
    + 'Do not burn variant names as text into the video; the narration names them.',
  ].join('\n')
}

/** Panduan script (Indonesia) agar narasi menyebut pilihan varian + CTA. */
export function panduanVarianProdukAffiliate(varianInput?: string | string[] | null): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  return `PAMER VARIAN: produk ini punya ${varian.length} varian: ${varian.join(', ')}. Narasi WAJIB menyebut pilihan warna/tipe ini secara natural (boleh diringkas "ada warna hitam, putih, sampai kemeja biru" bila kata terbatas) supaya penonton tahu pilihannya lengkap, sejalan urutan varian yang ditampilkan video, lalu tutup CTA affiliate seperti biasa. VIDEO_PROMPT harus menampilkan varian berganti satu per satu sesuai urutan itu, tiap varian terbaca jelas, BENTUK mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, dst — bukan pakaian sama ganti warna), dan suasana/latar/cahaya berganti jelas tiap varian dengan potongan transisi yang tegas.`
}
