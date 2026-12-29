// ─── Worker eksekusi server tunggal Affiliate Automation V2 ──────────────
// Fase 2 Paket 2 (29 Des 2026): worker di namespace V2 sendiri yang
// mengambil job `script_validated`/`queued` dari tabel affiliate_v2_job
// dengan klaim atomik, kuota lane khusus V2, dan circuit breaker per gaya
// + global. Antrean global Nexabot (batas 10 job menunggu per member,
// melayani tools lain) TIDAK diubah dan tidak dipakai: batch 15 V2 hidup
// di jalur bulknya sendiri, jadi tidak ada pengecualian batas global yang
// menyentuh job tools lain, dan kuota lane konservatif memastikan V2 tidak
// memonopoli session pool bersama.
//
// Charge/refund Paket 3: worker hanya mengambil job `queued` yang sudah
// ter-charge (atau waived admin) oleh layanan billing; job
// script_validated yang belum ter-charge tidak pernah generate. Gagal
// terminal langsung mencoba refund idempoten; refund yang gagal
// meninggalkan status failed_terminal untuk disapu tick berikutnya.
// Finishing Paket 4 berjalan sesudah generate bila adaptor finishing
// disuntikkan: sukses masuk QA dengan file final tercatat, gagal
// terklasifikasi berakhir terminal + refund. Tanpa adaptor finishing
// job berhenti di `finishing` seperti sebelumnya. QA Paket 5 berjalan
// atas file final bila adaptor QA disuntikkan: lolos delivered, gagal
// terklasifikasi terminal + refund; tanpa adaptor QA job berhenti di
// `qa`. Retry terklasifikasi (Paket 6) belum ada.
// Generate upstream masuk lewat adaptor yang bisa di-mock; adaptor nyata
// ke session pool belum disambungkan karena gerbang kepatuhan belum
// dilewati dan finishing/QA belum ada — worker produksi tanpa
// adaptor menolak berjalan, jadi tidak ada generate live dari paket ini.
// Hasil sukses berhenti di status `finishing` (file final belum ada,
// belum boleh terkirim); kegagalan berakhir `failed_terminal` terklasifikasi
// di attempt, tidak menggantung. Refund-nya urusan Paket 3.
//
// Flag: selama AFFILIATE_V2_ENABLED atau flag gaya mati, worker tidak
// mengambil job apa pun dan start() adalah no-op.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { AFFILIATE_V2_ENABLED, AFFILIATE_V2_STYLE_FLAGS } from './featureFlags.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  finishAffiliateV2Attempt,
  getAffiliateV2Job,
  transitionAffiliateV2Job,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import { AFFILIATE_V2_STYLES, type AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import {
  refundAffiliateV2Job,
  sapuRefundAffiliateV2,
  type AffiliateV2WalletAdapter,
} from './affiliateV2Billing.js'
import {
  daftarFinishingAffiliateV2Tertunda,
  jalankanFinishingAffiliateV2,
  type AffiliateV2FinishingAdapter,
  type AffiliateV2FinishingOptions,
} from './affiliateV2Finishing.js'
import {
  daftarQaAffiliateV2Tertunda,
  jalankanQaAffiliateV2,
  type AffiliateV2QaAdapter,
  type AffiliateV2QaOptions,
} from './affiliateV2Qa.js'

/**
 * Konfigurasi worker berversi. Angka-angkanya BELUM final dan bukan
 * keputusan user: kuota lane dan ambang breaker dinaikkan/dikunci hanya
 * dari bukti beban dan kegagalan pada tahap bukti live (rencana Fase 2
 * Paket 2 dan 8). Nilai awal sengaja konservatif.
 */
export const AFFILIATE_V2_WORKER_CONFIG = {
  version: 1,
  /** Job V2 yang boleh `generating` bersamaan di semua proses. */
  laneQuota: 2,
  /** Kegagalan upstream beruntun per gaya sebelum gaya itu dijeda. */
  breakerPerStyleFailures: 3,
  /** Kegagalan upstream beruntun semua gaya sebelum V2 berhenti mengambil. */
  breakerGlobalFailures: 5,
  /** Lama jeda breaker sejak kegagalan terakhir. */
  breakerCooldownMs: 5 * 60_000,
  /** Batas satu panggilan adaptor upstream; lewat = timeout ambigu. */
  upstreamTimeoutMs: 20 * 60_000,
  /**
   * Job `generating` lebih tua dari ini dianggap macet/peninggalan restart
   * dan dipulihkan (resume lewat adaptor bila bisa, selain itu gagal
   * terminal terklasifikasi), bukan dibiarkan menggantung.
   */
  stuckGeneratingMs: 25 * 60_000,
  /** Cadangan konfigurasi v1; klaim kini transisi atomik ke generating. */
  queuedLeaseMs: 60_000,
  pollMs: 15_000,
} as const

export type AffiliateV2WorkerConfig = {
  [K in keyof typeof AFFILIATE_V2_WORKER_CONFIG]: number
}

/** Konteks satu percobaan generate yang diserahkan ke adaptor upstream. */
export interface AffiliateV2UpstreamContext {
  job: AffiliateV2Job
  style: AffiliateV2Style
  attemptNumber: number
  /** Id job upstream percobaan ini bila sudah tercatat (jalur resume). */
  upstreamJobId: string
  upstreamAccountId: string
}

export interface AffiliateV2UpstreamResult {
  upstreamJobId: string
  /** Lane/session pool yang menjalankan; dicatat di attempt. */
  upstreamAccountId: string
  /** URL hasil mentah upstream; BUKAN file final, finishing Paket 4 yang mengolah. */
  resultUrl: string
}

/**
 * Adaptor upstream: satu-satunya pintu worker ke provider. Implementasi
 * nyata nanti memakai session pool lewat antarmuka router yang ada
 * (submit/poll/unduh session cookie, tanpa fallback API key), sama untuk
 * admin dan member. Test memakai mock sukses/gagal/timeout/ambigu.
 */
export interface AffiliateV2UpstreamAdapter {
  generate(ctx: AffiliateV2UpstreamContext): Promise<AffiliateV2UpstreamResult>
  /**
   * Lanjutkan job upstream yang sudah tercatat sesudah restart, tanpa
   * submit ulang. Kembalikan null bila tidak bisa dilacak lagi.
   */
  resume?(ctx: AffiliateV2UpstreamContext): Promise<AffiliateV2UpstreamResult | null>
}

/**
 * Kegagalan upstream terklasifikasi. `ambiguous: true` berarti job mungkin
 * sudah terbentuk di upstream tetapi id/hasilnya tidak diketahui (timeout,
 * 5xx saat submit): worker tidak submit ulang dan job gagal terminal,
 * meneruskan pola worker bulk lama.
 */
export class AffiliateV2UpstreamError extends Error {
  code: string
  ambiguous: boolean
  constructor(code: string, message: string, ambiguous = false) {
    super(message)
    this.code = code
    this.ambiguous = ambiguous
  }
}

export interface AffiliateV2WorkerOptions {
  database?: Database.Database
  adapter?: AffiliateV2UpstreamAdapter
  /** Default flag produksi; test menyuntikkan true. */
  enabled?: boolean
  styleFlags?: Record<AffiliateV2Style, boolean>
  config?: Partial<AffiliateV2WorkerConfig>
  /** Wallet refund; bawaan adaptor wallet produksi. Test menyuntikkan uji. */
  wallet?: AffiliateV2WalletAdapter
  /**
   * Adaptor finishing Paket 4. Tanpa ini job sukses generate berhenti
   * di `finishing` (perilaku Paket 2-3); produksi belum menyuntikkannya
   * karena gerbang kepatuhan belum lulus.
   */
  finishingAdapter?: AffiliateV2FinishingAdapter
  finishingOptions?: Omit<
    AffiliateV2FinishingOptions,
    'database' | 'adapter' | 'wallet' | 'now' | 'log'
  >
  /**
   * Adaptor QA Paket 5. Tanpa ini job berhenti di `qa` (perilaku
   * Paket 4); produksi belum menyuntikkannya karena gerbang
   * kepatuhan belum lulus.
   */
  qaAdapter?: AffiliateV2QaAdapter
  qaOptions?: Omit<AffiliateV2QaOptions, 'database' | 'adapter' | 'wallet' | 'now' | 'log'>
  now?: () => Date
  log?: (message: string) => void
}

export interface AffiliateV2WorkerTickResult {
  skipped: 'flag_mati' | 'tanpa_adaptor' | 'breaker_global' | null
  claimed: number
  finished: number
  failedTerminal: number
  recovered: number
  /** Job finishing yang masuk QA pada tick ini (Paket 4). */
  finishingToQa: number
  /** Job finishing tertunda yang dipulihkan tick ini (restart). */
  finishingRecovered: number
  /** Job QA yang lolos delivered pada tick ini (Paket 5). */
  qaDelivered: number
  /** Job QA tertunda yang dipulihkan tick ini (restart). */
  qaRecovered: number
  breakerStyles: AffiliateV2Style[]
}

interface CandidateRow {
  id: number
  user_id: number
  style_key: AffiliateV2Style
}

function parseDbTime(raw: string | null): number {
  if (!raw) return 0
  // CURRENT_TIMESTAMP SQLite adalah UTC tanpa penanda zona.
  const parsed = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function createAffiliateV2Worker(options: AffiliateV2WorkerOptions = {}) {
  const database = options.database ?? db
  const enabled = options.enabled ?? AFFILIATE_V2_ENABLED
  const styleFlags = options.styleFlags ?? AFFILIATE_V2_STYLE_FLAGS
  const config: AffiliateV2WorkerConfig = { ...AFFILIATE_V2_WORKER_CONFIG, ...options.config }
  const now = options.now ?? (() => new Date())
  const log = options.log ?? ((message: string) => console.log(message))
  const adapter = options.adapter
  const inFlight = new Set<number>()
  let timer: ReturnType<typeof setInterval> | null = null
  let ticking = false

  /**
   * Gaya yang breaker-nya terbuka: N attempt terakhir gaya itu semuanya
   * kegagalan upstream dan yang terakhir masih di dalam masa jeda.
   * Dihitung dari tabel attempt, jadi bertahan melewati restart.
   */
  function breakerStyles(): AffiliateV2Style[] {
    const terbuka: AffiliateV2Style[] = []
    for (const style of AFFILIATE_V2_STYLES) {
      const rows = database
        .prepare(
          `SELECT a.qa_classification AS klasifikasi, a.finished_at AS selesai
             FROM affiliate_v2_attempt a
             JOIN affiliate_v2_job j ON j.id = a.job_id
             JOIN affiliate_v2_batch b ON b.id = j.batch_id
             JOIN affiliate_v2_campaign c ON c.id = b.campaign_id
            WHERE c.style_key = ? AND a.finished_at IS NOT NULL
            ORDER BY a.id DESC LIMIT ?`,
        )
        .all(style, config.breakerPerStyleFailures) as {
        klasifikasi: string
        selesai: string | null
      }[]
      if (
        rows.length >= config.breakerPerStyleFailures &&
        rows.every((row) => row.klasifikasi.startsWith('upstream_')) &&
        now().getTime() - parseDbTime(rows[0].selesai) < config.breakerCooldownMs
      ) {
        terbuka.push(style)
      }
    }
    return terbuka
  }

  function breakerGlobalTerbuka(): boolean {
    const rows = database
      .prepare(
        `SELECT qa_classification AS klasifikasi, finished_at AS selesai
           FROM affiliate_v2_attempt
          WHERE finished_at IS NOT NULL
          ORDER BY id DESC LIMIT ?`,
      )
      .all(config.breakerGlobalFailures) as { klasifikasi: string; selesai: string | null }[]
    return (
      rows.length >= config.breakerGlobalFailures &&
      rows.every((row) => row.klasifikasi.startsWith('upstream_')) &&
      now().getTime() - parseDbTime(rows[0].selesai) < config.breakerCooldownMs
    )
  }

  /**
   * Klaim atomik satu job: hitung kuota lane dan pindahkan kandidat ke
   * `queued` dalam satu transaksi IMMEDIATE, jadi dua worker/proses tidak
   * bisa mengklaim job yang sama atau menembus kuota bersama-sama.
   * Mengembalikan null bila kuota penuh atau tidak ada kandidat sah.
   */
  function claimNext(excludedStyles: AffiliateV2Style[]): CandidateRow | null {
    const gayaSah = AFFILIATE_V2_STYLES.filter(
      (style) => styleFlags[style] && !excludedStyles.includes(style),
    )
    if (gayaSah.length === 0) return null
    const klaim = database.transaction((): CandidateRow | null => {
      const generating = database
        .prepare("SELECT COUNT(*) AS n FROM affiliate_v2_job WHERE status = 'generating'")
        .get() as { n: number }
      if (generating.n >= config.laneQuota) return null
      const placeholders = gayaSah.map(() => '?').join(', ')
      // Hanya job antre yang sudah ter-charge/waived: charge mendahului
      // antre, jadi job tanpa kunci charge tidak pernah generate.
      const candidate = database
        .prepare(
          `SELECT j.id AS id, j.user_id AS user_id, c.style_key AS style_key
             FROM affiliate_v2_job j
             JOIN affiliate_v2_batch b ON b.id = j.batch_id
             JOIN affiliate_v2_campaign c ON c.id = b.campaign_id
            WHERE b.status = 'active'
              AND c.style_key IN (${placeholders})
              AND j.status = 'queued'
              AND j.charge_idempotency_key IS NOT NULL
            ORDER BY b.created_at, b.id, j.video_index
            LIMIT 1`,
        )
        .get(...gayaSah) as CandidateRow | undefined
      if (!candidate) return null
      // queued -> generating + baris attempt lahir di transaksi klaim yang
      // sama: dua worker/proses tidak bisa mengklaim job sama atau
      // menembus kuota lane bersama-sama.
      transitionAffiliateV2Job(
        candidate.user_id,
        candidate.id,
        'generating',
        { error_code: '', error_message: '' },
        database,
      )
      return candidate
    })
    return klaim.immediate()
  }

  async function panggilAdaptor(
    ctx: AffiliateV2UpstreamContext,
    mode: 'generate' | 'resume',
  ): Promise<AffiliateV2UpstreamResult | null> {
    const panggilan =
      mode === 'resume' ? adapter!.resume!(ctx) : adapter!.generate(ctx)
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        panggilan,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new AffiliateV2UpstreamError(
                  'UPSTREAM_TIMEOUT_AMBIGU',
                  'Upstream tidak menjawab dalam batas waktu; job mungkin sudah terbentuk, tidak disubmit ulang.',
                  true,
                ),
              ),
            config.upstreamTimeoutMs,
          )
          timeout.unref?.()
        }),
      ])
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  }

  /** Sukses generate: berhenti di finishing, file final belum ada. */
  function selesaikanGenerate(
    candidate: CandidateRow,
    hasil: AffiliateV2UpstreamResult,
  ): void {
    finishAffiliateV2Attempt(
      candidate.user_id,
      candidate.id,
      {
        qa_classification: 'generate_selesai_menunggu_finishing',
        upstream_job_id: hasil.upstreamJobId,
        upstream_account_id: hasil.upstreamAccountId,
      },
      database,
    )
    transitionAffiliateV2Job(
      candidate.user_id,
      candidate.id,
      'finishing',
      {
        // Hasil mentah upstream disimpan sebagai catatan tahap, bukan
        // result_url: result_url hanya untuk file final lolos QA.
        qa_report: {
          tahap: 'menunggu_finishing',
          upstream_job_id: hasil.upstreamJobId,
          upstream_account_id: hasil.upstreamAccountId,
          upstream_result_url: hasil.resultUrl,
        },
        error_code: '',
        error_message: '',
      },
      database,
    )
  }

  function gagalkanTerminal(
    candidate: CandidateRow,
    code: string,
    message: string,
    klasifikasi: string,
  ): void {
    try {
      finishAffiliateV2Attempt(
        candidate.user_id,
        candidate.id,
        { qa_classification: klasifikasi, retry_reason: code },
        database,
      )
    } catch {
      // Attempt belum lahir (mis. pemulihan job tanpa attempt): status
      // terminal di bawah tetap dicatat, tidak menggantung.
    }
    transitionAffiliateV2Job(
      candidate.user_id,
      candidate.id,
      'failed_terminal',
      { error_code: code, error_message: message },
      database,
    )
    // Refund terminal tepat sekali; gagal refund tidak mengubah status
    // terminal dan tidak dinyatakan kembali — sapuan tick berikutnya
    // mengulanginya sampai tercatat.
    try {
      refundAffiliateV2Job(candidate.user_id, candidate.id, {
        wallet: options.wallet,
        database,
      })
    } catch (error) {
      log(
        `[affiliate-v2] refund job ${candidate.id} tertunda: ${(error as Error)?.message || error}`,
      )
    }
  }

  async function jalankanQa(
    userId: number,
    jobId: number,
  ): Promise<'delivered' | 'failed_terminal' | 'qa'> {
    if (!options.qaAdapter) return 'qa'
    const hasil = await jalankanQaAffiliateV2(userId, jobId, {
      ...options.qaOptions,
      database,
      adapter: options.qaAdapter,
      wallet: options.wallet,
      now,
      log,
    })
    if (hasil.outcome === 'delivered') return 'delivered'
    if (hasil.outcome === 'failed_terminal') return 'failed_terminal'
    return 'qa'
  }

  async function jalankanFinishing(
    userId: number,
    jobId: number,
  ): Promise<'qa' | 'delivered' | 'failed_terminal' | 'finishing'> {
    if (!options.finishingAdapter) return 'finishing'
    const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
      ...options.finishingOptions,
      database,
      adapter: options.finishingAdapter,
      wallet: options.wallet,
      now,
      log,
    })
    if (hasil.outcome === 'qa') return jalankanQa(userId, jobId)
    if (hasil.outcome === 'failed_terminal') return 'failed_terminal'
    return 'finishing'
  }

  async function jalankanJob(
    candidate: CandidateRow,
  ): Promise<'finishing' | 'qa' | 'delivered' | 'failed_terminal'> {
    inFlight.add(candidate.id)
    try {
      // Transisi queued -> generating + attempt sudah lahir di klaim atomik.
      const job = getAffiliateV2Job(candidate.user_id, candidate.id, database)!
      try {
        const hasil = await panggilAdaptor(
          {
            job,
            style: candidate.style_key,
            attemptNumber: job.attempt_count,
            upstreamJobId: '',
            upstreamAccountId: '',
          },
          'generate',
        )
        selesaikanGenerate(candidate, hasil!)
        return jalankanFinishing(candidate.user_id, candidate.id)
      } catch (error) {
        const upstream =
          error instanceof AffiliateV2UpstreamError
            ? error
            : new AffiliateV2UpstreamError(
                'UPSTREAM_GAGAL',
                error instanceof Error ? error.message : 'Generate upstream gagal.',
              )
        gagalkanTerminal(
          candidate,
          upstream.code,
          upstream.message,
          upstream.ambiguous ? 'upstream_ambigu' : 'upstream_gagal',
        )
        return 'failed_terminal'
      }
    } finally {
      inFlight.delete(candidate.id)
    }
  }

  /**
   * Pemulihan sesudah restart / job macet, mengikuti pola worker bulk lama:
   * - `retrying` kembali `queued` (atau terminal bila percobaan habis);
   * - `generating` macet yang tidak sedang dijalankan proses ini: resume
   *   lewat adaptor bila id upstream tercatat dan adaptor mendukungnya,
   *   selain itu gagal terminal terklasifikasi. Tidak ada submit ulang
   *   diam-diam dan tidak ada job hilang.
   */
  async function pulihkanMacet(): Promise<number> {
    let recovered = 0
    const retrying = database
      .prepare(
        `SELECT j.id AS id, j.user_id AS user_id, j.attempt_count AS percobaan,
                c.style_key AS style_key
           FROM affiliate_v2_job j
           JOIN affiliate_v2_batch b ON b.id = j.batch_id
           JOIN affiliate_v2_campaign c ON c.id = b.campaign_id
          WHERE j.status = 'retrying'`,
      )
      .all() as (CandidateRow & { percobaan: number })[]
    for (const row of retrying) {
      if (row.percobaan >= 3) {
        gagalkanTerminal(
          row,
          'PERCOBAAN_HABIS',
          'Percobaan generate sudah habis; job gagal terminal.',
          'upstream_gagal',
        )
      } else {
        transitionAffiliateV2Job(row.user_id, row.id, 'queued', {}, database)
      }
      recovered += 1
    }

    const stuckCutoff = now().getTime() - config.stuckGeneratingMs
    const generating = database
      .prepare(
        `SELECT j.id AS id, j.user_id AS user_id, j.updated_at AS diperbarui,
                c.style_key AS style_key
           FROM affiliate_v2_job j
           JOIN affiliate_v2_batch b ON b.id = j.batch_id
           JOIN affiliate_v2_campaign c ON c.id = b.campaign_id
          WHERE j.status = 'generating'`,
      )
      .all() as (CandidateRow & { diperbarui: string })[]
    for (const row of generating) {
      if (inFlight.has(row.id)) continue
      if (parseDbTime(row.diperbarui) > stuckCutoff) continue
      const attempt = database
        .prepare(
          `SELECT upstream_job_id, upstream_account_id FROM affiliate_v2_attempt
            WHERE job_id = ? ORDER BY attempt_number DESC LIMIT 1`,
        )
        .get(row.id) as
        | { upstream_job_id: string; upstream_account_id: string }
        | undefined
      let hasil: AffiliateV2UpstreamResult | null = null
      if (attempt?.upstream_job_id && adapter?.resume) {
        const job = getAffiliateV2Job(row.user_id, row.id, database)!
        try {
          hasil = await panggilAdaptor(
            {
              job,
              style: row.style_key,
              attemptNumber: job.attempt_count,
              upstreamJobId: attempt.upstream_job_id,
              upstreamAccountId: attempt.upstream_account_id,
            },
            'resume',
          )
        } catch {
          hasil = null
        }
      }
      if (hasil) {
        selesaikanGenerate(row, hasil)
        await jalankanFinishing(row.user_id, row.id)
      } else {
        gagalkanTerminal(
          row,
          'WORKER_RESTART_TIDAK_TERLACAK',
          'Job generate tertinggal restart dan tidak bisa dilacak lagi di upstream; tidak disubmit ulang.',
          'upstream_ambigu',
        )
      }
      recovered += 1
    }
    return recovered
  }

  async function tick(): Promise<AffiliateV2WorkerTickResult> {
    const kosong: AffiliateV2WorkerTickResult = {
      skipped: null,
      claimed: 0,
      finished: 0,
      failedTerminal: 0,
      recovered: 0,
      finishingToQa: 0,
      finishingRecovered: 0,
      qaDelivered: 0,
      qaRecovered: 0,
      breakerStyles: [],
    }
    if (!enabled) return { ...kosong, skipped: 'flag_mati' }
    if (!adapter) return { ...kosong, skipped: 'tanpa_adaptor' }
    ensureAffiliateV2Schema(database)
    // Sapu refund tertunda dari kegagalan/restart sebelumnya; idempoten.
    try {
      sapuRefundAffiliateV2({ wallet: options.wallet, database })
    } catch (error) {
      log(`[affiliate-v2] sapu refund gagal: ${(error as Error)?.message || error}`)
    }
    const recovered = await pulihkanMacet()
    // Pemulihan finishing tertunda (restart di tengah finishing): klaim
    // ber-lease di layanan finishing mencegah proses dobel/file dobel.
    let finishingRecovered = 0
    let finishingToQa = 0
    let finishingFailed = 0
    let qaDelivered = 0
    let qaRecovered = 0
    if (options.finishingAdapter) {
      for (const tertunda of daftarFinishingAffiliateV2Tertunda({
        database,
        config: options.finishingOptions?.config,
        now,
      })) {
        if (inFlight.has(tertunda.id)) continue
        const hasilFinishing = await jalankanFinishing(tertunda.user_id, tertunda.id)
        finishingRecovered += 1
        if (hasilFinishing === 'qa' || hasilFinishing === 'delivered') finishingToQa += 1
        if (hasilFinishing === 'delivered') qaDelivered += 1
        if (hasilFinishing === 'failed_terminal') finishingFailed += 1
      }
    }
    // Pemulihan QA tertunda (restart di tengah QA): klaim ber-lease di
    // layanan QA mencegah QA dobel/delivered dobel/refund dobel.
    if (options.qaAdapter) {
      for (const tertunda of daftarQaAffiliateV2Tertunda({
        database,
        thresholds: options.qaOptions?.thresholds,
        now,
      })) {
        if (inFlight.has(tertunda.id)) continue
        const hasilQa = await jalankanQa(tertunda.user_id, tertunda.id)
        qaRecovered += 1
        if (hasilQa === 'delivered') qaDelivered += 1
        if (hasilQa === 'failed_terminal') finishingFailed += 1
      }
    }
    if (breakerGlobalTerbuka()) {
      log('[affiliate-v2] circuit breaker global terbuka; berhenti mengambil job baru.')
      return {
        ...kosong,
        skipped: 'breaker_global',
        recovered,
        finishingToQa,
        finishingRecovered,
        qaDelivered,
        qaRecovered,
        failedTerminal: finishingFailed,
      }
    }
    const terbuka = breakerStyles()
    const claimed: CandidateRow[] = []
    for (;;) {
      const candidate = claimNext(terbuka)
      if (!candidate) break
      claimed.push(candidate)
    }
    const hasil = await Promise.all(claimed.map((candidate) => jalankanJob(candidate)))
    return {
      skipped: null,
      claimed: claimed.length,
      finished: hasil.filter((h) => h === 'finishing').length,
      failedTerminal:
        hasil.filter((h) => h === 'failed_terminal').length + finishingFailed,
      recovered,
      finishingToQa:
        finishingToQa + hasil.filter((h) => h === 'qa' || h === 'delivered').length,
      finishingRecovered,
      qaDelivered: qaDelivered + hasil.filter((h) => h === 'delivered').length,
      qaRecovered,
      breakerStyles: terbuka,
    }
  }

  /** Mulai polling. No-op (false) selama flag mati atau tanpa adaptor. */
  function start(): boolean {
    if (!enabled || !adapter || timer) return false
    const jalan = () => {
      if (ticking) return
      ticking = true
      tick()
        .catch((error) =>
          log(`[affiliate-v2] tick worker gagal: ${(error as Error)?.message || error}`),
        )
        .finally(() => {
          ticking = false
        })
    }
    timer = setInterval(jalan, config.pollMs)
    timer.unref?.()
    jalan()
    log('[affiliate-v2] worker aktif di proses ini.')
    return true
  }

  function stop(): void {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { tick, start, stop, breakerStyles, config }
}

export type AffiliateV2Worker = ReturnType<typeof createAffiliateV2Worker>

let workerProduksi: AffiliateV2Worker | null = null

/**
 * Registrasi produksi dari backgroundWorkers. Sengaja tanpa adaptor pada
 * Paket 2: selama flag mati ini no-op, dan kalaupun flag menyala sebelum
 * paket berikutnya menyambungkan adaptor session pool + charge/finishing/
 * QA, worker menolak mengambil job daripada generate live tanpa gerbang
 * kepatuhan. Satu jalur server untuk admin dan member.
 */
export function startAffiliateV2Worker(): boolean {
  if (!workerProduksi) workerProduksi = createAffiliateV2Worker()
  return workerProduksi.start()
}
