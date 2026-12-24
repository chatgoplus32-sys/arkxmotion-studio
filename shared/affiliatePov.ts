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
