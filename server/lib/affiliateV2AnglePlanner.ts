// ─── Pembungkus server perencana angle V2 (Fase 1 Paket 5) ───────────────
// Logika rencana murni ada di shared/affiliateV2AnglePlanner.ts agar bisa
// diuji parametrik tanpa server. Pembungkus ini adalah titik masuk server:
// riwayat angle campaign sebelumnya diteruskan sebagai masukan oleh
// pemanggil, dan penyimpanan rencana bersama job adalah Paket 7. Selama
// flag V2 mati tidak ada route yang memanggilnya.
import {
  planAffiliateV2Angles,
  type AffiliateV2AngleHistoryEntry,
  type AffiliateV2AnglePlanInput,
  type AffiliateV2AnglePlanResult,
} from '../../shared/affiliateV2AnglePlanner.js'

export function planAffiliateV2AnglesOnServer(
  input: AffiliateV2AnglePlanInput,
  history: AffiliateV2AngleHistoryEntry[] = [],
): AffiliateV2AnglePlanResult {
  return planAffiliateV2Angles({ ...input, history: input.history ?? history })
}
