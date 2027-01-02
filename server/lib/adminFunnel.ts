import db from '../db.js'
import { ensureClipperTables } from './clipperDb.js'

/**
 * Analitik funnel admin: daftar -> top up -> generate.
 *
 * Definisi yang dipakai (ditampilkan juga di UI supaya angkanya tidak
 * disalahartikan):
 * - Kohort = member non-admin (bukan akun add-on tertaut) yang daftar dalam
 *   periode terpilih (7/30 hari terakhir).
 * - Tahap top up = kohort yang punya top up/pembayaran APPROVED pertama
 *   sesudah daftar. Injeksi saldo admin, migrasi saldo, dan pembelian paket
 *   dari saldo komisi affiliate tidak dihitung sebagai top up tunai.
 * - Tahap generate = member tahap top up yang tercatat generate SESUDAH
 *   top up approved pertamanya. Generate gratis sebelum top up dilaporkan
 *   terpisah, tidak menggelembungkan konversi funnel.
 * - Fitur terlaris & member aktif = aktivitas semua member dalam periode
 *   (bukan hanya kohort), dari sumber event kanonis per fitur supaya satu
 *   generate tidak terhitung dobel lewat log + tabel job + tabel usage.
 *
 * Respons hanya agregat. Tidak ada nama, email, prompt, URL hasil, atau
 * identifier member yang dikembalikan.
 */

export type FunnelDays = 7 | 30

export function parseFunnelDays(value: unknown): FunnelDays | null {
  const days = Number(value ?? 30)
  return days === 7 || days === 30 ? days : null
}

const APPROVED_TOPUP_TABLES = [
  'provider_topup_request',
  'createpulse_topup',
  'muse_topup',
  'nexabot_topup',
  'seavi_topup',
  'posbot_topup',
  'runninghub_topup',
  'kie_topup',
  'dirghi_topup',
  'sml_topup',
  'muller_topup',
  'universeai_topup',
  'clipper_topup',
  'arkx_api_topup',
  'membership_payments',
  'pro_payments',
  'account_addon_payments',
  'license_payments',
] as const

const USAGE_TABLES = [
  'createpulse_usage',
  'muse_usage',
  'nexabot_usage',
  'seavi_usage',
  'posbot_usage',
  'runninghub_usage',
  'kie_usage',
  'dirghi_usage',
  'sml_usage',
  'muller_usage',
  'universeai_usage',
  'clipper_usage',
] as const

function tableExists(name: string): boolean {
  return !!db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name)
}

function sqliteDatetime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

function pct(part: number, whole: number): number {
  if (!whole) return 0
  return Math.round((part / whole) * 1000) / 10
}

function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(value * 10) / 10
}

function hoursBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null
  const diff = Date.parse(`${to.replace(' ', 'T')}Z`) - Date.parse(`${from.replace(' ', 'T')}Z`)
  return Number.isFinite(diff) && diff >= 0 ? diff / 3_600_000 : null
}

/** UNION semua top up/pembayaran member (approved + pengajuan). */
function topupEventsSql(): string {
  const parts: string[] = []
  for (const table of APPROVED_TOPUP_TABLES) {
    if (!tableExists(table)) continue
    const proofFilter =
      table === 'provider_topup_request'
        ? ''
        : "AND COALESCE(proof_note, '') NOT IN ('[inject]', '[migrasi-runninghub]', '[bonus-member-baru]')"
    const affiliateFilter =
      table === 'nexabot_topup' && tableExists('affiliate_package_purchases')
        ? 'AND id NOT IN (SELECT topup_id FROM affiliate_package_purchases WHERE topup_id IS NOT NULL)'
        : ''
    parts.push(
      `SELECT user_id, amount, status,
              datetime(created_at) AS requested_at,
              datetime(COALESCE(updated_at, created_at)) AS approved_at
         FROM ${table}
        WHERE user_id IS NOT NULL ${proofFilter} ${affiliateFilter}`,
    )
  }
  if (tableExists('token_orders')) {
    parts.push(
      `SELECT user_id, amount,
              CASE WHEN status = 'confirmed' THEN 'approved'
                   WHEN status = 'rejected' THEN 'rejected' ELSE 'pending' END AS status,
              datetime(created_at) AS requested_at,
              datetime(COALESCE(paid_at, created_at)) AS approved_at
         FROM token_orders WHERE user_id IS NOT NULL`,
    )
  }
  return parts.join('\nUNION ALL\n')
}

/**
 * UNION event generate untuk hitung member unik (tahap funnel + aktif).
 * Sumber boleh tumpang tindih di sini karena yang dihitung DISTINCT user.
 */
function generateUsersSql(): string {
  const parts: string[] = [
    `SELECT user_id, datetime(created_at) AS at FROM generation_logs`,
    `SELECT user_id, datetime(created_at / 1000, 'unixepoch') AS at FROM generation_job`,
    `SELECT user_id, datetime(created_at / 1000, 'unixepoch') AS at FROM nexabot_global_job`,
    `SELECT user_id, datetime(created_at) AS at FROM shorts_job`,
    `SELECT user_id, datetime(updated_at) AS at FROM affiliate_auto_variant WHERE status <> 'draft'`,
    // Drama Cina hanya DIBACA baris batch-nya; logika fiturnya tidak diubah.
    `SELECT user_id, datetime(created_at) AS at FROM animasi_batch`,
  ]
  for (const table of USAGE_TABLES) {
    if (tableExists(table)) {
      parts.push(`SELECT user_id, datetime(created_at) AS at FROM ${table}`)
    }
  }
  if (tableExists('arkx_api_task')) {
    parts.push(
      `SELECT user_id, datetime(created_at) AS at FROM arkx_api_task WHERE user_id IS NOT NULL`,
    )
  }
  if (tableExists('maam_run_usage')) {
    parts.push(`SELECT user_id, datetime(created_at) AS at FROM maam_run_usage`)
  }
  return parts.join('\nUNION ALL\n')
}

const FEATURE_LABELS: Record<string, string> = {
  'image-to-video': 'Image to Video',
  'edit-image': 'Edit Image',
  'text-to-image': 'Buat Gambar',
  'image-studio': 'Image Studio',
  'text-to-video': 'Text to Video',
  motion: 'Motion Control',
  'virtual-tryon': 'Virtual Try-On',
  upscaler: 'Upscale Foto',
  'upscale-video': 'Upscale Video',
  'video-upscaler': 'Upscale Video',
  'voice-over': 'Voice Over',
  'clone-voice': 'Clone Voice',
  'lip-sync': 'Lip Sync',
  'arkx-music': 'ARKX Music',
  'music-generator': 'Music Generator',
  'music-studio': 'Music Studio',
  'suno-music': 'Suno Music',
  'song-cover': 'Song Cover',
  'h3-music-avatar': 'Music Avatar',
  'travel-photo': 'Travel Photo',
  'ugc-storyboard': 'UGC Storyboard',
  'auto-content': 'AUTO Content',
  'watermark-remover': 'Watermark Remover',
  'arkx-health': 'ARKX Health',
  'clip-genius': 'Clip Genius',
}

/** Label fitur aman: slug aneh/berbau data pribadi dilipat ke "Fitur lain". */
export function featureLabel(raw: string): string {
  const slug = String(raw || '').trim().toLowerCase()
  if (FEATURE_LABELS[slug]) return FEATURE_LABELS[slug]
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(slug) || /\d{6,}/.test(slug)) return 'Fitur lain'
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

interface FeatureRow {
  feature: string
  attempts: number
  successes: number
  members: number
  successRate?: number
}

function topFeatures(since: string, until: string): FeatureRow[] {
  const parts: string[] = [
    // generation_logs adalah sumber kanonis fitur UI umum. Halaman yang
    // punya tabel job sendiri dikecualikan supaya tidak dobel.
    `SELECT page AS feature, user_id,
            CASE WHEN status IN ('completed','success','done') THEN 1 ELSE 0 END AS success
       FROM generation_logs
      WHERE datetime(created_at) >= ? AND datetime(created_at) <= ?
        AND page NOT IN ('shorts-studio','affiliate-automation','dracin','animasi','clipper')`,
    `SELECT 'shorts-studio' AS feature, user_id,
            CASE WHEN status = 'done' THEN 1 ELSE 0 END AS success
       FROM shorts_job
      WHERE datetime(created_at) >= ? AND datetime(created_at) <= ?`,
    `SELECT 'affiliate-automation' AS feature, user_id,
            CASE WHEN status = 'done' THEN 1 ELSE 0 END AS success
       FROM affiliate_auto_variant
      WHERE status <> 'draft'
        AND datetime(updated_at) >= ? AND datetime(updated_at) <= ?`,
    `SELECT CASE WHEN json_extract(input_json, '$.mode') = 'dracin'
                 THEN 'drama-cina' ELSE 'arkx-animasi' END AS feature,
            user_id,
            CASE WHEN status = 'done' THEN 1 ELSE 0 END AS success
       FROM animasi_batch
      WHERE datetime(created_at) >= ? AND datetime(created_at) <= ?`,
  ]
  if (tableExists('clipper_usage')) {
    parts.push(
      `SELECT 'clipper' AS feature, user_id,
              CASE WHEN status = 'used' THEN 1 ELSE 0 END AS success
         FROM clipper_usage
        WHERE datetime(created_at) >= ? AND datetime(created_at) <= ?`,
    )
  }
  if (tableExists('arkx_api_task')) {
    parts.push(
      `SELECT 'api-partner' AS feature, user_id,
              CASE WHEN status = 'success' THEN 1 ELSE 0 END AS success
         FROM arkx_api_task
        WHERE user_id IS NOT NULL
          AND datetime(created_at) >= ? AND datetime(created_at) <= ?`,
    )
  }
  if (tableExists('maam_run_usage')) {
    // Satu run multi-agent = satu generate, bukan per agen.
    parts.push(
      `SELECT 'multi-agent' AS feature, user_id, 1 AS success
         FROM (SELECT user_id, run_id, MIN(created_at) AS created_at
                 FROM maam_run_usage GROUP BY user_id, run_id)
        WHERE datetime(created_at) >= ? AND datetime(created_at) <= ?`,
    )
  }

  const params: string[] = []
  for (let i = 0; i < parts.length; i++) params.push(since, until)

  const rows = db
    .prepare(
      `SELECT e.feature AS feature, COUNT(*) AS attempts,
              COALESCE(SUM(e.success), 0) AS successes,
              COUNT(DISTINCT e.user_id) AS members
         FROM (${parts.join('\nUNION ALL\n')}) e
         JOIN users u ON u.id = e.user_id AND u.role = 'user'
          AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
        GROUP BY e.feature
        ORDER BY attempts DESC, members DESC
        LIMIT 12`,
    )
    .all(...params) as Array<{
    feature: string
    attempts: number
    successes: number
    members: number
  }>

  // Slug berbeda bisa berlabel sama (mis. dua jalur upscale): gabungkan.
  const merged = new Map<string, FeatureRow>()
  for (const row of rows) {
    const label =
      row.feature === 'shorts-studio'
        ? 'Shorts Studio'
        : row.feature === 'affiliate-automation'
          ? 'Affiliate Automation'
          : row.feature === 'drama-cina'
            ? 'Drama Cina'
            : row.feature === 'arkx-animasi'
              ? 'ARKX Animasi'
              : row.feature === 'clipper'
                ? 'Clipper'
                : row.feature === 'api-partner'
                  ? 'API Partner'
                  : row.feature === 'multi-agent'
                    ? 'Multi-Agent'
                    : featureLabel(row.feature)
    const existing = merged.get(label)
    if (existing) {
      existing.attempts += Number(row.attempts)
      existing.successes += Number(row.successes)
      // Member unik antar-slug berlabel sama tidak bisa dijumlah persis;
      // ambil yang terbesar sebagai batas bawah yang jujur.
      existing.members = Math.max(existing.members, Number(row.members))
    } else {
      merged.set(label, {
        feature: label,
        attempts: Number(row.attempts),
        successes: Number(row.successes),
        members: Number(row.members),
      })
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.attempts - a.attempts || b.members - a.members)
    .slice(0, 10)
    .map((row) => ({ ...row, successRate: pct(row.successes, row.attempts) })) as FeatureRow[]
}

export function buildAdminFunnel(days: FunnelDays, now = new Date()) {
  ensureClipperTables()
  const untilMs = now.getTime()
  const sinceMs = untilMs - days * 24 * 60 * 60 * 1000
  const since = sqliteDatetime(sinceMs)
  const until = sqliteDatetime(untilMs)
  const addonFilter = tableExists('account_addon_links')
    ? 'AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)'
    : ''

  const cohort = db
    .prepare(
      `WITH topup AS (${topupEventsSql()}),
       gen AS (${generateUsersSql()}),
       first_topup AS (
         SELECT t.user_id, MIN(t.approved_at) AS first_at,
                COUNT(*) AS transactions, COALESCE(SUM(t.amount), 0) AS revenue
           FROM topup t
           JOIN users u ON u.id = t.user_id
          WHERE t.status = 'approved'
            AND datetime(u.created_at) >= ? AND datetime(u.created_at) <= ?
            AND t.approved_at >= datetime(u.created_at)
          GROUP BY t.user_id
       )
       SELECT u.id, datetime(u.created_at) AS registered_at, u.approved,
              ft.first_at AS first_topup_at,
              COALESCE(ft.transactions, 0) AS topup_transactions,
              COALESCE(ft.revenue, 0) AS revenue,
              (SELECT MIN(g.at) FROM gen g WHERE g.user_id = u.id) AS first_generate_at,
              (SELECT MIN(g.at) FROM gen g
                WHERE g.user_id = u.id AND ft.first_at IS NOT NULL AND g.at >= ft.first_at)
                AS first_generate_after_topup_at,
              EXISTS (SELECT 1 FROM topup t
                       WHERE t.user_id = u.id AND t.requested_at >= datetime(u.created_at))
                AS topup_attempted,
              EXISTS (SELECT 1 FROM topup t
                       WHERE t.user_id = u.id AND t.status = 'pending'
                         AND t.requested_at >= datetime(u.created_at))
                AS topup_pending
         FROM users u
         LEFT JOIN first_topup ft ON ft.user_id = u.id
        WHERE u.role = 'user' ${addonFilter}
          AND datetime(u.created_at) >= ? AND datetime(u.created_at) <= ?`,
    )
    .all(since, until, since, until) as Array<{
    id: number
    registered_at: string
    approved: number
    first_topup_at: string | null
    topup_transactions: number
    revenue: number
    first_generate_at: string | null
    first_generate_after_topup_at: string | null
    topup_attempted: number
    topup_pending: number
  }>

  const registered = cohort.length
  const approvedMembers = cohort.filter((row) => row.approved).length
  const topupMembers = cohort.filter((row) => row.first_topup_at).length
  const generateMembers = cohort.filter((row) => row.first_generate_after_topup_at).length
  const generatedAnyMembers = cohort.filter((row) => row.first_generate_at).length
  const generatedBeforeTopupMembers = cohort.filter(
    (row) =>
      row.first_generate_at &&
      (!row.first_topup_at || row.first_generate_at < row.first_topup_at),
  ).length
  const topupAttemptMembers = cohort.filter((row) => row.topup_attempted).length
  const topupPendingMembers = cohort.filter((row) => row.topup_pending && !row.first_topup_at).length
  const cohortRevenue = cohort.reduce((sum, row) => sum + Number(row.revenue || 0), 0)
  const cohortTransactions = cohort.reduce(
    (sum, row) => sum + Number(row.topup_transactions || 0),
    0,
  )

  const stages = [
    {
      id: 'registered',
      label: 'Daftar',
      members: registered,
      conversionFromPrevious: 100,
      conversionFromRegistered: 100,
      lostFromPrevious: 0,
    },
    {
      id: 'topup',
      label: 'Top up approved',
      members: topupMembers,
      conversionFromPrevious: pct(topupMembers, registered),
      conversionFromRegistered: pct(topupMembers, registered),
      lostFromPrevious: Math.max(0, registered - topupMembers),
    },
    {
      id: 'generate',
      label: 'Generate sesudah top up',
      members: generateMembers,
      conversionFromPrevious: pct(generateMembers, topupMembers),
      conversionFromRegistered: pct(generateMembers, registered),
      lostFromPrevious: Math.max(0, topupMembers - generateMembers),
    },
  ]

  const leaks = [
    {
      from: 'Daftar',
      to: 'Top up approved',
      lostMembers: stages[1].lostFromPrevious,
      dropRate: registered ? Math.round((100 - stages[1].conversionFromPrevious) * 10) / 10 : 0,
      advice:
        topupPendingMembers > 0
          ? `${topupPendingMembers} member kohort masih punya pengajuan top up pending — cek approval top up dulu.`
          : 'Perkuat ajakan top up pertama dan pastikan harga/paket paling murah mudah ditemukan member baru.',
    },
    {
      from: 'Top up approved',
      to: 'Generate',
      lostMembers: stages[2].lostFromPrevious,
      dropRate: topupMembers ? Math.round((100 - stages[2].conversionFromPrevious) * 10) / 10 : 0,
      advice:
        'Arahkan member yang baru top up langsung ke fitur generate termudah dan beri contoh prompt siap pakai.',
    },
  ]
  const biggestLeak =
    registered === 0
      ? null
      : [...leaks].sort((a, b) => b.lostMembers - a.lostMembers || b.dropRate - a.dropRate)[0]

  // Aktivitas periode (semua member, bukan hanya kohort).
  const activity = db
    .prepare(
      `WITH topup AS (${topupEventsSql()}), gen AS (${generateUsersSql()})
       SELECT
         (SELECT COUNT(DISTINCT t.user_id) FROM topup t
           JOIN users u ON u.id = t.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE t.status = 'approved' AND t.approved_at >= ? AND t.approved_at <= ?)
           AS paying_members,
         (SELECT COUNT(*) FROM topup t
           JOIN users u ON u.id = t.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE t.status = 'approved' AND t.approved_at >= ? AND t.approved_at <= ?)
           AS topup_transactions,
         (SELECT COALESCE(SUM(t.amount), 0) FROM topup t
           JOIN users u ON u.id = t.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE t.status = 'approved' AND t.approved_at >= ? AND t.approved_at <= ?)
           AS revenue,
         (SELECT COUNT(DISTINCT g.user_id) FROM gen g
           JOIN users u ON u.id = g.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE g.at >= ? AND g.at <= ?) AS active_generate_members,
         (SELECT COUNT(*) FROM (
            SELECT g.user_id FROM gen g
            JOIN users u ON u.id = g.user_id AND u.role = 'user'
              AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
            WHERE g.at >= ? AND g.at <= ?
            GROUP BY g.user_id HAVING COUNT(DISTINCT date(g.at)) >= 2))
           AS repeat_generate_members`,
    )
    .get(since, until, since, until, since, until, since, until, since, until) as {
    paying_members: number
    topup_transactions: number
    revenue: number
    active_generate_members: number
    repeat_generate_members: number
  }

  const daily = db
    .prepare(
      `WITH RECURSIVE day_list(day) AS (
         SELECT date(?)
         UNION ALL SELECT date(day, '+1 day') FROM day_list WHERE day < date(?)
       ),
       topup AS (${topupEventsSql()}), gen AS (${generateUsersSql()})
       SELECT d.day AS day,
         (SELECT COUNT(*) FROM users u
           WHERE u.role = 'user' ${addonFilter.replaceAll('u.id', 'u.id')}
             AND date(u.created_at) = d.day) AS registered,
         (SELECT COUNT(DISTINCT t.user_id) FROM topup t
           JOIN users u ON u.id = t.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE t.status = 'approved' AND date(t.approved_at) = d.day) AS topup_members,
         (SELECT COUNT(DISTINCT g.user_id) FROM gen g
           JOIN users u ON u.id = g.user_id AND u.role = 'user'
            AND u.id NOT IN (SELECT addon_user_id FROM account_addon_links)
          WHERE date(g.at) = d.day) AS generate_members
       FROM day_list d ORDER BY d.day ASC`,
    )
    .all(since, until) as Array<{
    day: string
    registered: number
    topup_members: number
    generate_members: number
  }>

  return {
    days,
    generatedAt: now.toISOString(),
    period: { since: new Date(sinceMs).toISOString(), until: now.toISOString() },
    methodology:
      'Kohort member daftar dalam periode; top up approved sesudah daftar; generate sesudah top up approved pertama. Injeksi admin, migrasi saldo, dan beli paket dari komisi affiliate tidak dihitung top up tunai.',
    stages,
    cohort: {
      registered,
      approvedMembers,
      topupAttemptMembers,
      topupPendingMembers,
      generatedAnyMembers,
      generatedBeforeTopupMembers,
      revenue: cohortRevenue,
      topupTransactions: cohortTransactions,
      medianHoursRegisterToTopup: median(
        cohort
          .map((row) => hoursBetween(row.registered_at, row.first_topup_at))
          .filter((value): value is number => value !== null),
      ),
      medianHoursTopupToGenerate: median(
        cohort
          .map((row) => hoursBetween(row.first_topup_at, row.first_generate_after_topup_at))
          .filter((value): value is number => value !== null),
      ),
    },
    biggestLeak,
    activity: {
      payingMembers: Number(activity.paying_members || 0),
      topupTransactions: Number(activity.topup_transactions || 0),
      revenue: Number(activity.revenue || 0),
      activeGenerateMembers: Number(activity.active_generate_members || 0),
      repeatGenerateMembers: Number(activity.repeat_generate_members || 0),
    },
    topFeatures: topFeatures(since, until),
    daily: daily.map((row) => ({
      day: row.day,
      registered: Number(row.registered || 0),
      topupMembers: Number(row.topup_members || 0),
      generateMembers: Number(row.generate_members || 0),
    })),
  }
}
