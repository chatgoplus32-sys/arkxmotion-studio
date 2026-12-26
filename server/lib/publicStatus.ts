import db from '../db.js'
import { elevenlabsKeyStatus } from './elevenlabsKey.js'

/**
 * Status publik untuk member.
 *
 * Sumbernya hanya sinyal operasional yang sudah ada di server:
 * - web: query DB ringan saat endpoint dipanggil;
 * - ARKX Nxbot/NexaVids: maintenance admin, kesehatan sesi server, dan hasil
 *   job global/generation_job terbaru;
 * - ElevenLabs: apakah jalur langsung terkonfigurasi + hasil voice-over
 *   ElevenLabs terbaru di generation_logs;
 * - Clone: saklar fitur yang sama dengan UI (CLONE_VOICE_ENABLED=false di
 *   src/lib/featureFlags.ts) + clone sukses terbaru bila suatu saat dibuka;
 * - Shorts/Affiliate/Drama Cina: hasil job/batch/varian terbaru.
 *
 * Yang dikirim hanya label layanan, status, penjelasan awam, dan waktu
 * sukses terakhir. Tidak ada kunci, cookie, email, prompt, error mentah,
 * jumlah akun server, atau detail internal lain.
 */

export type PublicStatus = 'normal' | 'terbatas' | 'gangguan'

export interface PublicServiceStatus {
  id: string
  label: string
  status: PublicStatus
  message: string
  lastSuccessAt: string | null
}

export interface RecentOutcome {
  success: number
  failed: number
  running: number
  lastSuccessAt: string | null
}

const WINDOW_HOURS = 6
// Harus sama dengan CLONE_VOICE_ENABLED di src/lib/featureFlags.ts. Test
// publicStatus menjaga keduanya tidak drift.
export const CLONE_VOICE_PUBLIC_ENABLED = false

const EMPTY: RecentOutcome = { success: 0, failed: 0, running: 0, lastSuccessAt: null }

function addOutcome(a: RecentOutcome, b: RecentOutcome): RecentOutcome {
  const last = [a.lastSuccessAt, b.lastSuccessAt].filter(Boolean).sort().at(-1) ?? null
  return {
    success: a.success + b.success,
    failed: a.failed + b.failed,
    running: a.running + b.running,
    lastSuccessAt: last,
  }
}

function isoFromSqlite(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString()
  }
  if (typeof value !== 'string' || !value.trim()) return null
  const raw = value.trim()
  const parsed = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

/** Klasifikasi hasil terbaru; murni supaya ambang gangguannya bisa diuji. */
export function classifyRecentOutcome(outcome: RecentOutcome): {
  status: PublicStatus
  message: string
} {
  const terminal = outcome.success + outcome.failed
  if (outcome.failed >= 3 && terminal > 0 && outcome.failed / terminal >= 0.7) {
    return {
      status: 'gangguan',
      message: 'Beberapa generate terakhir gagal. Coba lagi beberapa saat lagi.',
    }
  }
  if (outcome.success > 0) {
    return { status: 'normal', message: 'Generate terakhir berhasil.' }
  }
  if (outcome.failed >= 2) {
    return {
      status: 'terbatas',
      message: 'Ada generate yang gagal belakangan ini. Hasil bisa lebih lambat atau perlu dicoba lagi.',
    }
  }
  if (outcome.running > 0) {
    return { status: 'normal', message: 'Layanan menerima dan sedang memproses generate.' }
  }
  if (outcome.failed === 1) {
    return {
      status: 'terbatas',
      message: 'Generate terakhir gagal, belum cukup data untuk memastikan gangguan.',
    }
  }
  return {
    status: 'terbatas',
    message: 'Belum ada generate terbaru untuk memastikan kondisi layanan.',
  }
}

function safeMaintenanceMessage(message: string): string {
  const clean = String(message || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '')
    .replace(/\b(?:sk|api|key|token|cookie)[-_][A-Za-z0-9_-]{8,}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
  return clean || 'Sedang maintenance terjadwal.'
}

function queryOutcome(sql: string, params: unknown[] = []): RecentOutcome {
  try {
    const row = db.prepare(sql).get(...params) as any
    return {
      success: Number(row?.success ?? 0),
      failed: Number(row?.failed ?? 0),
      running: Number(row?.running ?? 0),
      lastSuccessAt: isoFromSqlite(row?.last_success_at),
    }
  } catch {
    return { ...EMPTY }
  }
}

function maintenanceMap(): Map<string, string> {
  try {
    const rows = db
      .prepare('SELECT provider, message FROM provider_maintenance WHERE is_maintenance = 1')
      .all() as { provider: string; message: string }[]
    return new Map(rows.map((r) => [r.provider, safeMaintenanceMessage(r.message)]))
  } catch {
    return new Map()
  }
}

function service(
  id: string,
  label: string,
  outcome: RecentOutcome,
  maintenance?: string,
  override?: { status: PublicStatus; message: string },
): PublicServiceStatus {
  if (maintenance) {
    return { id, label, status: 'gangguan', message: maintenance, lastSuccessAt: outcome.lastSuccessAt }
  }
  const verdict = override ?? classifyRecentOutcome(outcome)
  return { id, label, ...verdict, lastSuccessAt: outcome.lastSuccessAt }
}

function nexabotOutcome(): RecentOutcome {
  const sinceMs = Date.now() - WINDOW_HOURS * 60 * 60 * 1000
  const globalJobs = queryOutcome(
    `SELECT
       SUM(CASE WHEN queue_status = 'COMPLETED' THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN queue_status = 'FAILED' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN queue_status IN ('QUEUED','ASSIGNED','SUBMITTING','PROCESSING') THEN 1 ELSE 0 END) AS running,
       MAX(CASE WHEN queue_status = 'COMPLETED' THEN completed_at END) AS last_success_at
     FROM nexabot_global_job
     WHERE COALESCE(completed_at, created_at) >= ?
       AND lower(model) NOT LIKE '%elevenlabs%'
       AND lower(model) NOT LIKE '%tts%'`,
    [sinceMs],
  )
  const generationJobs = queryOutcome(
    `SELECT
       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status IN ('pending','processing') THEN 1 ELSE 0 END) AS running,
       MAX(CASE WHEN status = 'done' THEN updated_at END) AS last_success_at
     FROM generation_job
     WHERE provider = 'nexabot' AND updated_at >= ?`,
    [sinceMs],
  )
  return addOutcome(globalJobs, generationJobs)
}

function nexabotSessionState(): {
  verdict?: { status: PublicStatus; message: string }
  lastSuccessAt: string | null
} {
  try {
    const row = db.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN health_status IN ('VALID','DEGRADED') THEN 1 ELSE 0 END) AS healthy,
         SUM(CASE WHEN health_status = 'UNHEALTHY' THEN 1 ELSE 0 END) AS unhealthy,
         MAX(last_success_at) AS last_success_at
       FROM nexabot_session
       WHERE enabled = 1 AND paused = 0`,
    ).get() as any
    const total = Number(row?.total ?? 0)
    const healthy = Number(row?.healthy ?? 0)
    const unhealthy = Number(row?.unhealthy ?? 0)
    const lastSuccessAt = isoFromSqlite(row?.last_success_at)
    if (total > 0 && healthy === 0 && unhealthy > 0) {
      return {
        lastSuccessAt,
        verdict: {
          status: 'gangguan',
          message: 'Jalur generate server sedang tidak sehat. Coba lagi beberapa saat lagi.',
        },
      }
    }
    if (healthy > 0) {
      return {
        lastSuccessAt,
        verdict: { status: 'normal', message: 'Jalur generate server terhubung.' },
      }
    }
    return { lastSuccessAt }
  } catch {
    // Tabel sesi belum ada di instalasi lama: jatuh ke hasil job terbaru.
  }
  return { lastSuccessAt: null }
}

function generationLogOutcome(where: string): RecentOutcome {
  return queryOutcome(
    `SELECT
       SUM(CASE WHEN status IN ('completed','success','done') THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS running,
       MAX(CASE WHEN status IN ('completed','success','done') THEN created_at END) AS last_success_at
     FROM generation_logs
     WHERE created_at >= datetime('now', '-${WINDOW_HOURS} hours') AND (${where})`,
  )
}

export function buildPublicStatus(now = new Date()) {
  const maintenance = maintenanceMap()

  let webOk = false
  try {
    db.prepare('SELECT 1').get()
    webOk = true
  } catch {
    webOk = false
  }

  const nexabotSession = nexabotSessionState()
  const nexabot = addOutcome(nexabotOutcome(), {
    ...EMPTY,
    lastSuccessAt: nexabotSession.lastSuccessAt,
  })
  const nexabotRecent = classifyRecentOutcome(nexabot)
  // Sesi sehat tidak boleh menutupi kegagalan generate nyata; sebaliknya,
  // belum ada job terbaru bukan gangguan bila jalur server terhubung.
  const nexabotVerdict = nexabotRecent.status === 'gangguan'
    ? nexabotRecent
    : nexabot.success > 0 || nexabot.running > 0
      ? nexabotRecent
      : nexabotSession.verdict ?? nexabotRecent

  const elevenOutcome = generationLogOutcome(
    "page = 'voice-over' AND lower(model) LIKE 'elevenlabs%'",
  )
  const elevenConfigured = elevenlabsKeyStatus().configured
  const elevenRecent = classifyRecentOutcome(elevenOutcome)
  const elevenVerdict = elevenRecent.status === 'gangguan'
    ? elevenRecent
    : elevenOutcome.success > 0 || elevenOutcome.running > 0
      ? elevenRecent
      : elevenConfigured
        ? { status: 'normal' as const, message: 'Jalur ElevenLabs tersedia. Natural TTS juga tetap bisa dipakai.' }
        : {
            status: 'gangguan' as const,
            message: 'ElevenLabs sedang gangguan. Natural TTS tetap normal dan bisa dipakai.',
          }

  const cloneOutcome = queryOutcome(
    `SELECT COUNT(*) AS success, 0 AS failed, 0 AS running,
            MAX(created_at) AS last_success_at
       FROM cloned_voices
      WHERE deleted_at IS NULL
        AND created_at >= datetime('now', '-${WINDOW_HOURS} hours')`,
  )

  const shortsOutcome = queryOutcome(
    `SELECT
       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status IN ('queued','running') THEN 1 ELSE 0 END) AS running,
       MAX(CASE WHEN status = 'done' THEN updated_at END) AS last_success_at
     FROM shorts_job
     WHERE updated_at >= datetime('now', '-${WINDOW_HOURS} hours')`,
  )

  const affiliateOutcome = addOutcome(
    queryOutcome(
      `SELECT
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN status IN ('queued','generating') THEN 1 ELSE 0 END) AS running,
         MAX(CASE WHEN status = 'done' THEN updated_at END) AS last_success_at
       FROM affiliate_auto_variant
       WHERE updated_at >= datetime('now', '-${WINDOW_HOURS} hours')`,
    ),
    queryOutcome(
      `SELECT
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN status IN ('running','stopping') THEN 1 ELSE 0 END) AS running,
         MAX(CASE WHEN status = 'done' THEN updated_at END) AS last_success_at
       FROM affiliate_auto_bulk_run
       WHERE updated_at >= datetime('now', '-${WINDOW_HOURS} hours')`,
    ),
  )

  // Drama Cina hanya DIBACA status batch-nya; logika fiturnya tidak diubah.
  const dracinOutcome = queryOutcome(
    `SELECT
       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status IN ('queued','running','stopping') THEN 1 ELSE 0 END) AS running,
       MAX(CASE WHEN status = 'done' THEN updated_at END) AS last_success_at
     FROM animasi_batch
     WHERE updated_at >= datetime('now', '-${WINDOW_HOURS} hours')
       AND json_extract(input_json, '$.mode') = 'dracin'`,
  )

  const services: PublicServiceStatus[] = [
    {
      id: 'web',
      label: 'Web ARKXMotion Studio',
      status: webOk ? 'normal' : 'gangguan',
      message: webOk ? 'Web dan database merespons normal.' : 'Web sedang bermasalah. Coba lagi beberapa saat lagi.',
      lastSuccessAt: webOk ? now.toISOString() : null,
    },
    service('nexabot', 'ARKX Nxbot / NexaVids', nexabot, maintenance.get('nexabot'), nexabotVerdict),
    service('elevenlabs', 'ElevenLabs', elevenOutcome, undefined, elevenVerdict),
    service(
      'clone',
      'Clone Voice',
      cloneOutcome,
      undefined,
      CLONE_VOICE_PUBLIC_ENABLED
        ? undefined
        : {
            status: 'gangguan',
            message: 'Clone Voice dinonaktifkan sementara. Natural TTS tetap normal.',
          },
    ),
    service('shorts', 'Shorts Studio', shortsOutcome),
    service('affiliate', 'Affiliate Automation', affiliateOutcome),
    service('dracin', 'Drama Cina', dracinOutcome),
  ]

  const overall: PublicStatus = services.some((s) => s.status === 'gangguan')
    ? 'gangguan'
    : services.some((s) => s.status === 'terbatas')
      ? 'terbatas'
      : 'normal'

  return {
    ok: true,
    overall,
    updatedAt: now.toISOString(),
    windowHours: WINDOW_HOURS,
    services,
  }
}
