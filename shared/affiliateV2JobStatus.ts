// ─── Status job dan label jujur Affiliate Automation V2 ──────────────────
// Satu sumber untuk server dan UI: status mesin job Paket 7 Fase 1 dan
// label bahasa Indonesia yang ditampilkan ke user. Label tidak menjanjikan
// lebih dari statusnya: gagal terminal yang refund-nya belum tercatat
// dikatakan sedang dikembalikan, bukan sudah kembali.
export const AFFILIATE_V2_JOB_STATUSES = [
  'planned',
  'script_validated',
  'queued',
  'generating',
  'finishing',
  'qa',
  'delivered',
  'retrying',
  'failed_terminal',
  'refunded',
  'cancelled',
] as const
export type AffiliateV2JobStatus = (typeof AFFILIATE_V2_JOB_STATUSES)[number]

export const AFFILIATE_V2_JOB_STATUS_LABELS: Record<AffiliateV2JobStatus, string> = {
  planned: 'Antre',
  script_validated: 'Antre',
  queued: 'Antre',
  generating: 'Generate',
  finishing: 'Generate',
  qa: 'Pemeriksaan kualitas',
  retrying: 'Perbaikan otomatis',
  delivered: 'Selesai',
  failed_terminal: 'Gagal, saldo sedang dikembalikan',
  refunded: 'Gagal, saldo kembali',
  cancelled: 'Dibatalkan, saldo tidak terpakai',
}

export function affiliateV2JobStatusLabel(status: string): string {
  return AFFILIATE_V2_JOB_STATUS_LABELS[status as AffiliateV2JobStatus] ?? 'Status tidak dikenal'
}
