// ─── Aturan klaim per kategori Affiliate Automation V2 (Fase 1 Paket 2) ──
// Data berversi dari blueprint Bagian 6: yang boleh disebut, yang dilarang
// tanpa bukti user, dan kata terlarang global. Validator Paket 6 membaca data
// ini bersama truth sheet; mengubah aturan berarti menaikkan versi dan
// mencatatnya sebagai revisi. Validator anti-overclaim lama tetap lapisan
// pertama dan tidak diubah di sini.
import type { AffiliateV2Category } from './affiliateV2TruthSheet.js'

export const AFFILIATE_V2_CLAIM_RULES_VERSION = 1

/** Kata/frasa terlarang global tanpa bukti di truth sheet terkonfirmasi. */
export const AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS = [
  'paling',
  'nomor satu',
  'terbaik',
  '100%',
  'pasti',
  'dijamin',
  'sembuh',
  'permanen',
  'instan',
  'viral',
  'stok terbatas',
  'promo hari ini saja',
] as const

export interface AffiliateV2CategoryClaimRules {
  category: AffiliateV2Category
  /** Yang boleh disebut dari fitur terlihat/momen, tanpa klaim khusus. */
  allowed: string[]
  /** Yang dilarang disebut tanpa bukti dari user di truth sheet. */
  forbiddenWithoutUserEvidence: string[]
  /** true untuk kategori penampung dengan aturan paling ketat. */
  strictest?: boolean
}

export const AFFILIATE_V2_CLAIM_RULES: Record<AffiliateV2Category, AffiliateV2CategoryClaimRules> = {
  fashion: {
    category: 'fashion',
    allowed: ['warna', 'model', 'cara styling', 'kesan saat dipakai'],
    forbiddenWithoutUserEvidence: ['bahan', 'anti kusut', 'ukuran pasti', 'muat semua badan'],
  },
  skincare_beauty: {
    category: 'skincare_beauty',
    allowed: ['rutinitas', 'tekstur', 'cara pakai', 'kesan pribadi'],
    forbiddenWithoutUserEvidence: ['memutihkan', 'menyembuhkan jerawat', 'permanen', 'hasil sekian hari', 'BPOM'],
  },
  makanan_minuman: {
    category: 'makanan_minuman',
    allowed: ['rasa menurut selera', 'cara saji', 'momen konsumsi'],
    forbiddenWithoutUserEvidence: ['menyehatkan', 'menyembuhkan', 'diet', 'halal', 'tanpa pengawet'],
  },
  home_living: {
    category: 'home_living',
    allowed: ['fungsi terlihat', 'momen pakai', 'kerapian'],
    forbiddenWithoutUserEvidence: ['tahan sekian jam/tahun', 'anti rusak', 'garansi'],
  },
  gadget_elektronik: {
    category: 'gadget_elektronik',
    allowed: ['fungsi terlihat', 'kemudahan pakai'],
    forbiddenWithoutUserEvidence: ['spesifikasi', 'baterai', 'waterproof', 'garansi'],
  },
  ibu_bayi: {
    category: 'ibu_bayi',
    allowed: ['momen pakai', 'kemudahan orang tua'],
    forbiddenWithoutUserEvidence: ['aman untuk bayi', 'medis', 'sertifikasi'],
  },
  kesehatan: {
    category: 'kesehatan',
    allowed: ['cara pakai umum'],
    forbiddenWithoutUserEvidence: ['menyembuhkan', 'mengobati', 'hasil pasti'],
  },
  lainnya: {
    category: 'lainnya',
    // Aturan paling ketat: hanya fitur terlihat dan klaim user terkonfirmasi.
    allowed: ['fitur terlihat', 'klaim user terkonfirmasi'],
    forbiddenWithoutUserEvidence: [
      'bahan',
      'spesifikasi',
      'sertifikasi',
      'garansi',
      'hasil pasti',
      'klaim medis',
      'klaim keamanan',
      'daya tahan',
    ],
    strictest: true,
  },
}

export function affiliateV2ClaimRulesFor(category: AffiliateV2Category): AffiliateV2CategoryClaimRules {
  return AFFILIATE_V2_CLAIM_RULES[category] ?? AFFILIATE_V2_CLAIM_RULES.lainnya
}
