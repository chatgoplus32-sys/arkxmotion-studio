// ─── Charge di muka dan refund idempoten Affiliate Automation V2 ─────────
// Fase 2 Paket 3 (29 Des 2026): menyambungkan catatan charge/refund
// Fase 1 Paket 7 ke dompet bersama lewat antarmuka wallet yang ada,
// tanpa menulis ulang wallet. Aturan uangnya mengikuti rencana Fase 2
// dan blueprint v1.2:
//
// - Harga per video adalah snapshot berversi yang tersimpan per batch.
//   Selama snapshot "belum_ditetapkan" (keadaan produksi sekarang:
//   margin target dan perlakuan Unlimited/Premium Credit belum
//   diputuskan user), charge DITOLAK jujur dan tidak ada angka karangan
//   yang dipotong. Snapshot ditetapkan hanya lahir dari keputusan harga
//   eksplisit di masa depan, atau dari test dengan wallet uji lokal.
// - Charge tepat satu kali per video, seluruh batch atomik sebelum job
//   masuk antre (`queued`): saldo kurang untuk seluruh batch menolak
//   sebelum ada job antre, klik ganda tidak memotong dua kali (kunci
//   idempotensi per job), dan kegagalan di tengah charge mengembalikan
//   potongan yang sudah terjadi di panggilan itu (kompensasi refund
//   berkunci sama) sehingga tidak ada job antre tanpa bayar dan tidak
//   ada saldo terpotong tanpa job. Retry generate tidak memotong lagi
//   karena charge menempel di job, bukan di attempt.
// - Admin mengikuti jalur yang sama tetapi tidak ditagih (kebijakan
//   admin yang berlaku di worker lama); nominal snapshot tetap tercatat
//   sebagai biaya metrik per job (charge_amount) dengan penanda waived.
// - Refund hanya pada gagal terminal atau pembatalan sebelum generate,
//   tepat sekali per job lewat kunci deterministik per job. Status
//   `refunded` hanya dicatat SESUDAH wallet benar-benar mengembalikan;
//   refund wallet yang gagal meninggalkan job `failed_terminal`
//   (label jujur "saldo sedang dikembalikan") untuk disapu ulang oleh
//   sapuRefundAffiliateV2, bukan dinyatakan kembali diam-diam.
// - Rekonsiliasi per batch terbaca: charge, refund, neto, dan refund
//   yang masih tertunda per job.
//
// Flag V2 tetap mati dan route tidak pernah menyerahkan snapshot
// ditetapkan, jadi tidak ada charge nyata dari paket ini di produksi.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  AffiliateV2JobsError,
  getAffiliateV2Batch,
  getAffiliateV2Job,
  listAffiliateV2Jobs,
  recordAffiliateV2JobRefund,
  transitionAffiliateV2Job,
  type AffiliateV2Batch,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import {
  potongSaldoNexabotNominal,
  refundSaldoNexabotNominal,
  saldoNexabotServer,
} from '../routes/nexabotWallet.js'

export class AffiliateV2BillingError extends Error {
  status: number
  code: string
  suggestion: string
  constructor(status: number, code: string, message: string, suggestion = '') {
    super(message)
    this.status = status
    this.code = code
    this.suggestion = suggestion
  }
}

// ─── Snapshot harga berversi ───────────────────────────────────────────────
export interface AffiliateV2PriceSnapshot {
  /** Versi keputusan harga; null selama belum ditetapkan. */
  version: number | null
  price_per_video: number | null
  currency: 'IDR'
  status: 'belum_ditetapkan' | 'ditetapkan'
}

export const AFFILIATE_V2_PRICE_SNAPSHOT_BELUM_DITETAPKAN: AffiliateV2PriceSnapshot = {
  version: null,
  price_per_video: null,
  currency: 'IDR',
  status: 'belum_ditetapkan',
}

/**
 * Normalisasi snapshot harga dari masukan/simpanan. Bentuk tidak sah
 * ditolak, bukan ditebak: harga ditetapkan wajib nominal Rupiah bulat
 * positif, versi keputusan bulat >= 1, dan mata uang IDR.
 */
export function parseAffiliateV2PriceSnapshot(raw: unknown): AffiliateV2PriceSnapshot {
  if (raw === null || raw === undefined) return { ...AFFILIATE_V2_PRICE_SNAPSHOT_BELUM_DITETAPKAN }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AffiliateV2BillingError(422, 'HARGA_SNAPSHOT_TIDAK_SAH', 'Snapshot harga tidak sah.')
  }
  const obj = raw as Record<string, unknown>
  const price = obj.price_per_video ?? null
  const status = obj.status ?? (price === null ? 'belum_ditetapkan' : undefined)
  if (status === 'belum_ditetapkan') {
    if (price !== null) {
      throw new AffiliateV2BillingError(
        422,
        'HARGA_SNAPSHOT_TIDAK_SAH',
        'Snapshot belum ditetapkan tidak boleh membawa nominal harga.',
      )
    }
    return { ...AFFILIATE_V2_PRICE_SNAPSHOT_BELUM_DITETAPKAN }
  }
  const version = obj.version
  if (
    status !== 'ditetapkan' ||
    typeof price !== 'number' ||
    !Number.isInteger(price) ||
    price <= 0 ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 1 ||
    (obj.currency !== undefined && obj.currency !== 'IDR')
  ) {
    throw new AffiliateV2BillingError(
      422,
      'HARGA_SNAPSHOT_TIDAK_SAH',
      'Snapshot harga ditetapkan wajib nominal Rupiah bulat positif, versi keputusan, dan mata uang IDR.',
    )
  }
  return { version, price_per_video: price, currency: 'IDR', status: 'ditetapkan' }
}

// ─── Adaptor wallet ────────────────────────────────────────────────────────
export interface AffiliateV2WalletChargeInput {
  userId: number
  amount: number
  /** Kunci idempotensi deterministik per job; retry wajib kunci sama. */
  idempotencyKey: string
  jobId: number
  batchId: number
}
export interface AffiliateV2WalletChargeResult {
  usageId: number
  /** Nominal yang benar-benar terpotong; wajib sama dengan amount. */
  deducted: number
  idempotent?: boolean
}
export interface AffiliateV2WalletRefundInput {
  userId: number
  usageId: number
  amount: number
  idempotencyKey: string
  jobId: number
  batchId: number
}
export interface AffiliateV2WalletRefundResult {
  /** true bila panggilan ini yang mengembalikan; false bila sudah refund. */
  refunded: boolean
  amount: number
}

/**
 * Satu-satunya pintu billing V2 ke dompet. Implementasi produksi memakai
 * fungsi nominal wallet ARKX Nxbot yang ada; test memakai wallet uji
 * lokal. Charge dan refund wajib idempoten per kunci/usage.
 */
export interface AffiliateV2WalletAdapter {
  charge(input: AffiliateV2WalletChargeInput): AffiliateV2WalletChargeResult
  refund(input: AffiliateV2WalletRefundInput): AffiliateV2WalletRefundResult
  balance?(userId: number): number
}

/** Adaptor produksi: saldo Rupiah wallet bersama, nominal snapshot persis. */
export function buatAdaptorWalletAffiliateV2(): AffiliateV2WalletAdapter {
  return {
    balance: (userId) => saldoNexabotServer(userId),
    charge: ({ userId, amount, idempotencyKey }) => {
      const hasil = potongSaldoNexabotNominal(userId, amount, idempotencyKey, 'affiliate_v2')
      if (hasil.ok === false) {
        throw new AffiliateV2BillingError(
          402,
          'SALDO_TIDAK_CUKUP',
          hasil.error,
          'Top up saldo dulu, lalu submit ulang. Tidak ada job yang antre dan tidak ada potongan.',
        )
      }
      return {
        usageId: hasil.hasil.usageId,
        deducted: hasil.hasil.deducted,
        idempotent: hasil.hasil.idempoten === true,
      }
    },
    refund: ({ usageId }) => {
      const hasil = refundSaldoNexabotNominal(usageId)
      if (!hasil.ok) {
        throw new AffiliateV2BillingError(
          502,
          'REFUND_WALLET_GAGAL',
          'Wallet tidak menemukan catatan potongan job ini; refund belum tercatat.',
        )
      }
      return { refunded: hasil.refunded, amount: hasil.amount }
    },
  }
}

export interface AffiliateV2BillingOptions {
  wallet?: AffiliateV2WalletAdapter
  database?: Database.Database
  /** Paksa perlakuan admin; bawaan dibaca dari peran user di basis data. */
  admin?: boolean
}

export function isAffiliateV2Admin(
  userId: number,
  database: Database.Database = db,
  paksa?: boolean,
): boolean {
  if (paksa !== undefined) return paksa
  try {
    const row = database.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      | { role: string }
      | undefined
    return row?.role === 'admin'
  } catch {
    return false
  }
}

export function kunciChargeAffiliateV2(batch: AffiliateV2Batch, job: AffiliateV2Job): string {
  return `affiliate-v2:charge:${batch.submit_idempotency_key}:${job.id}`
}
export function kunciRefundAffiliateV2(jobId: number): string {
  return `affiliate-v2:refund:${jobId}`
}

// ─── Charge seluruh batch sebelum antre ────────────────────────────────────
export interface AffiliateV2ChargeBatchResult {
  batch: AffiliateV2Batch
  jobs: AffiliateV2Job[]
  price: AffiliateV2PriceSnapshot
  /** Total nominal snapshot batch ini (termasuk yang sudah ter-charge). */
  total: number
  /** true bila panggilan ini yang memotong/menandai charge. */
  charged: boolean
  /** true bila seluruh job sudah ter-charge sebelumnya (klik ganda). */
  idempotent: boolean
  admin_waived: boolean
}

export function chargeAffiliateV2Batch(
  userId: number,
  batchId: number,
  options: AffiliateV2BillingOptions = {},
): AffiliateV2ChargeBatchResult {
  const database = options.database ?? db
  const wallet = options.wallet ?? buatAdaptorWalletAffiliateV2()
  ensureAffiliateV2Schema(database)
  const batch = getAffiliateV2Batch(userId, batchId, database)
  if (!batch) {
    throw new AffiliateV2BillingError(404, 'BATCH_NOT_FOUND', 'Batch tidak ditemukan.')
  }
  const price = parseAffiliateV2PriceSnapshot(batch.price_snapshot)
  if (price.status !== 'ditetapkan' || price.price_per_video === null) {
    throw new AffiliateV2BillingError(
      422,
      'HARGA_BELUM_DITETAPKAN',
      'Harga per video belum ditetapkan, jadi saldo tidak dipotong dan job tidak antre generate.',
      'Harga ditetapkan dari laporan faktor retry dan keputusan margin; sampai itu batch berhenti tervalidasi.',
    )
  }
  const nominal = price.price_per_video
  const admin = isAffiliateV2Admin(userId, database, options.admin)
  const jobsAwal = listAffiliateV2Jobs(userId, batchId, database)
  const perluCharge = jobsAwal.filter(
    (job) =>
      !job.charge_idempotency_key &&
      (job.status === 'script_validated' || job.status === 'queued'),
  )
  const sudahCharge = jobsAwal.filter((job) => job.charge_idempotency_key)
  const generateTanpaCharge = jobsAwal.filter(
    (job) =>
      !job.charge_idempotency_key &&
      ['generating', 'finishing', 'qa'].includes(job.status),
  )
  if (generateTanpaCharge.length) {
    throw new AffiliateV2BillingError(
      409,
      'CHARGE_TERLAMBAT',
      'Sebagian job sudah generate tanpa charge tercatat; batch tidak di-charge menyusul.',
    )
  }
  if (jobsAwal.some((job) => job.status === 'planned' && !job.charge_idempotency_key)) {
    throw new AffiliateV2BillingError(
      409,
      'NASKAH_BELUM_TERVALIDASI',
      'Job yang belum tervalidasi tidak bisa di-charge atau antre.',
    )
  }
  if (perluCharge.length === 0) {
    if (sudahCharge.length === 0) {
      throw new AffiliateV2BillingError(
        409,
        'BATCH_TIDAK_BISA_DICHARGE',
        'Tidak ada job batch ini yang bisa di-charge.',
      )
    }
    return {
      batch,
      jobs: jobsAwal,
      price,
      total: nominal * sudahCharge.length,
      charged: false,
      idempotent: true,
      admin_waived: admin,
    }
  }

  // Saldo kurang untuk seluruh sisa batch menolak SEBELUM ada potongan
  // dan sebelum ada job antre; tidak menjalankan sebagian diam-diam.
  const totalPerlu = nominal * perluCharge.length
  if (!admin && wallet.balance) {
    const saldo = wallet.balance(userId)
    if (saldo < totalPerlu) {
      throw new AffiliateV2BillingError(
        402,
        'SALDO_TIDAK_CUKUP',
        `Saldo tidak cukup untuk batch ini. Butuh Rp${totalPerlu.toLocaleString('id-ID')} (${perluCharge.length} × Rp${nominal.toLocaleString('id-ID')}), saldo Rp${saldo.toLocaleString('id-ID')}.`,
        'Top up saldo dulu, lalu submit ulang. Tidak ada job yang antre dan tidak ada potongan.',
      )
    }
  }

  const terpotongPanggilanIni: { job: AffiliateV2Job; usageId: number; key: string }[] = []
  const jalan = database.transaction(() => {
    for (const job of perluCharge) {
      const key = kunciChargeAffiliateV2(batch, job)
      let usageId: number | null = null
      if (!admin) {
        const hasil = wallet.charge({
          userId,
          amount: nominal,
          idempotencyKey: key,
          jobId: job.id,
          batchId: batch.id,
        })
        if (hasil.deducted !== nominal) {
          throw new AffiliateV2BillingError(
            502,
            'CHARGE_NOMINAL_TIDAK_COCOK',
            'Wallet memotong nominal berbeda dari snapshot harga; charge batch dibatalkan.',
          )
        }
        usageId = hasil.usageId
        if (!hasil.idempotent) terpotongPanggilanIni.push({ job, usageId, key })
      }
      if (job.status === 'script_validated') {
        transitionAffiliateV2Job(
          userId,
          job.id,
          'queued',
          {
            charge_usage_id: usageId ?? undefined,
            charge_amount: nominal,
            charge_idempotency_key: key,
          },
          database,
        )
      } else {
        database
          .prepare(
            `UPDATE affiliate_v2_job
               SET charge_usage_id = ?, charge_amount = ?,
                   charge_idempotency_key = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ? AND charge_idempotency_key IS NULL`,
          )
          .run(usageId, nominal, key, job.id, userId)
      }
    }
    const snapshot = {
      ...price,
      charged: true,
      ...(admin ? { admin_waived: true } : {}),
    }
    database
      .prepare(
        'UPDATE affiliate_v2_batch SET price_snapshot_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      )
      .run(JSON.stringify(snapshot), batch.id, userId)
  })
  try {
    jalan.immediate()
  } catch (error) {
    // Kompensasi: potongan panggilan ini dikembalikan berkunci sama.
    // Bila wallet ikut rollback bersama transaksi basis data yang sama,
    // refund kompensasi menjadi no-op idempoten di wallet. Bila
    // kompensasi pun gagal, kunci charge deterministik membuat retry
    // menemukan usage yang sama dan menautkannya, bukan memotong lagi.
    for (const terpotong of [...terpotongPanggilanIni].reverse()) {
      try {
        wallet.refund({
          userId,
          usageId: terpotong.usageId,
          amount: nominal,
          idempotencyKey: kunciRefundAffiliateV2(terpotong.job.id),
          jobId: terpotong.job.id,
          batchId: batch.id,
        })
      } catch {
        // Dicatat lewat kunci idempotensi; jangan menutupi galat asal.
      }
    }
    throw error
  }
  return {
    batch: getAffiliateV2Batch(userId, batchId, database)!,
    jobs: listAffiliateV2Jobs(userId, batchId, database),
    price,
    total: nominal * (sudahCharge.length + perluCharge.length),
    charged: true,
    idempotent: false,
    admin_waived: admin,
  }
}

// ─── Refund terminal / pembatalan, tepat sekali ────────────────────────────
export interface AffiliateV2RefundJobResult {
  job: AffiliateV2Job
  /** true bila panggilan ini yang mencatat refund. */
  recorded: boolean
  amount: number
}

export function refundAffiliateV2Job(
  userId: number,
  jobId: number,
  options: AffiliateV2BillingOptions = {},
): AffiliateV2RefundJobResult {
  const database = options.database ?? db
  const wallet = options.wallet ?? buatAdaptorWalletAffiliateV2()
  ensureAffiliateV2Schema(database)
  const job = getAffiliateV2Job(userId, jobId, database)
  if (!job) {
    throw new AffiliateV2BillingError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  if (job.refunded_at) {
    return { job, recorded: false, amount: job.refund_amount }
  }
  const key = kunciRefundAffiliateV2(job.id)
  const kembalikanKeWallet = (): number => {
    if (!job.charge_usage_id) return 0
    const hasil = wallet.refund({
      userId,
      usageId: job.charge_usage_id,
      amount: job.charge_amount,
      idempotencyKey: key,
      jobId: job.id,
      batchId: job.batch_id,
    })
    if (hasil.amount !== job.charge_amount) {
      throw new AffiliateV2BillingError(
        502,
        'REFUND_NOMINAL_TIDAK_COCOK',
        'Wallet mengembalikan nominal berbeda dari charge job; refund belum dicatat.',
      )
    }
    return hasil.amount
  }

  if (job.status === 'failed_terminal') {
    // Wallet dulu, catatan status sesudahnya: `refunded` tidak pernah
    // mendahului uang yang benar-benar kembali.
    const amount = kembalikanKeWallet()
    try {
      const hasil = recordAffiliateV2JobRefund(userId, job.id, key, database, amount)
      return { job: hasil.job, recorded: hasil.recorded, amount }
    } catch (error) {
      if (error instanceof AffiliateV2JobsError) {
        throw new AffiliateV2BillingError(error.status, error.code, error.message)
      }
      throw error
    }
  }
  if (job.status === 'cancelled') {
    if (!job.charge_usage_id) return { job, recorded: false, amount: 0 }
    const amount = kembalikanKeWallet()
    database
      .prepare(
        `UPDATE affiliate_v2_job
           SET refund_idempotency_key = ?, refund_amount = ?,
               refunded_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND status = 'cancelled' AND refunded_at IS NULL`,
      )
      .run(key, amount, job.id, userId)
    return { job: getAffiliateV2Job(userId, job.id, database)!, recorded: true, amount }
  }
  throw new AffiliateV2BillingError(
    409,
    'REFUND_TIDAK_SAH',
    `Job berstatus ${job.status} tidak bisa refund; hanya gagal terminal atau batal sebelum generate.`,
  )
}

/**
 * Sapu refund yang tertunda (gagal terminal / batal ter-charge yang
 * refund wallet-nya belum tercatat, mis. sesudah restart). Idempoten:
 * menyapu dua kali tidak mengembalikan dua kali.
 */
export function sapuRefundAffiliateV2(
  options: AffiliateV2BillingOptions & { limit?: number } = {},
): { checked: number; refunded: number; pending: number } {
  const database = options.database ?? db
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      `SELECT id, user_id FROM affiliate_v2_job
        WHERE refunded_at IS NULL
          AND (status = 'failed_terminal'
               OR (status = 'cancelled' AND charge_usage_id IS NOT NULL))
        ORDER BY id LIMIT ?`,
    )
    .all(Math.max(1, Math.min(200, options.limit ?? 50))) as { id: number; user_id: number }[]
  let refunded = 0
  let pending = 0
  for (const row of rows) {
    try {
      const hasil = refundAffiliateV2Job(row.user_id, row.id, options)
      if (hasil.recorded) refunded += 1
    } catch {
      pending += 1
    }
  }
  return { checked: rows.length, refunded, pending }
}

// ─── Rekonsiliasi per batch ────────────────────────────────────────────────
export type AffiliateV2RefundStatus = 'tercatat' | 'tertunda' | 'tidak_ada'

export interface AffiliateV2BillingReconciliation {
  batch_id: number
  price: AffiliateV2PriceSnapshot
  admin_waived: boolean
  jobs: {
    job_id: number
    video_index: number
    status: string
    charge_usage_id: number | null
    charge_amount: number
    refund_amount: number
    refund_status: AffiliateV2RefundStatus
    net: number
  }[]
  totals: {
    charged: number
    refunded: number
    net: number
    pending_refund_count: number
    pending_refund_amount: number
  }
  /** true bila tidak ada refund tertunda dan neto cocok dengan rincian. */
  balanced: boolean
}

export function rekonsiliasiAffiliateV2Batch(
  userId: number,
  batchId: number,
  database: Database.Database = db,
): AffiliateV2BillingReconciliation {
  ensureAffiliateV2Schema(database)
  const batch = getAffiliateV2Batch(userId, batchId, database)
  if (!batch) {
    throw new AffiliateV2BillingError(404, 'BATCH_NOT_FOUND', 'Batch tidak ditemukan.')
  }
  const price = parseAffiliateV2PriceSnapshot(batch.price_snapshot)
  const adminWaived =
    (batch.price_snapshot as Record<string, unknown>)?.admin_waived === true
  const jobs = listAffiliateV2Jobs(userId, batchId, database).map((job) => {
    const refundStatus: AffiliateV2RefundStatus = job.refunded_at
      ? 'tercatat'
      : job.status === 'failed_terminal' ||
          (job.status === 'cancelled' && job.charge_usage_id !== null)
        ? 'tertunda'
        : 'tidak_ada'
    return {
      job_id: job.id,
      video_index: job.video_index,
      status: job.status,
      charge_usage_id: job.charge_usage_id,
      charge_amount: job.charge_amount,
      refund_amount: job.refund_amount,
      refund_status: refundStatus,
      net: job.charge_amount - job.refund_amount,
    }
  })
  const charged = jobs.reduce((total, job) => total + job.charge_amount, 0)
  const refunded = jobs.reduce((total, job) => total + job.refund_amount, 0)
  const pending = jobs.filter((job) => job.refund_status === 'tertunda')
  return {
    batch_id: batch.id,
    price,
    admin_waived: adminWaived,
    jobs,
    totals: {
      charged,
      refunded,
      net: charged - refunded,
      pending_refund_count: pending.length,
      pending_refund_amount: pending.reduce(
        (total, job) => total + (job.charge_usage_id ? job.charge_amount : 0),
        0,
      ),
    },
    balanced: pending.length === 0,
  }
}
