// Latch lane NexaBot antar-proses via SQLite.
//
// Masalahnya: latch lama (shared/nexabotProxy.ts laneJobs/laneCooldowns)
// hidup di memori SATU proses, sedangkan produksi menjalankan dua proses
// (api + worker) di atas DB yang sama. Relay di proses api tidak melihat job
// yang sedang dipegang Animasi/Dracin/bulk/orchestrator di proses worker
// (dan sebaliknya), jadi dua submit bisa menembak akun upstream yang sama
// dan yang kedua ditolak 429 "generate sedang berjalan" oleh upstream.
//
// Modul ini memindahkan otoritas latch jalur server ke tabel
// nexabot_lane_claim (server/db.ts, WAL + busy_timeout yang sama dengan
// pola klaim atomik acquireSessionLock). In-memory shared tetap dipertahankan
// untuk jalur Vercel (api/) dan test; jalur server hanya MENULIS cermin
// in-memory (diagnostik/test lama), tidak pernah membacanya sebagai otoritas.
//
// Keamanan kredensial: kunci lane lama adalah `lane:<kind>:<secret mentah>`.
// Nilai itu tidak boleh dipersist apa adanya, jadi lane_key di DB adalah
// sha256(kind + '\0' + secret). Secret tidak pernah masuk baris, log, atau
// pesan error modul ini.
//
// Siklus klaim:
//   tryClaimLane      reserved — diambil atomik SEBELUM submit dikirim;
//                     menang hanya bila lane kosong / lease kedaluwarsa dan
//                     cooldown sudah lewat. Lease reserved wajib lebih
//                     panjang dari timeout submit aksi + buffer (submit
//                     180s, image 300s — lihat laneLeaseMsForAction), dan
//                     pemanggil memperpanjangnya lewat heartbeat selama
//                     submit berjalan (startLaneHeartbeat) untuk loop
//                     cadangan/rekonsiliasi yang bisa melewati satu timeout.
//   markLaneRunning   reserved → running dengan provider_job_id (CAS token
//                     pemilik). Lease running = idleMs dari heartbeat
//                     terakhir, dikepit maxHoldMs dari claimed_at — sama
//                     persis semantik latch in-memory lama.
//   holdLaneUnknown   submit ambigu (timeout/koneksi putus/5xx/2xx tanpa id):
//                     job MUNGKIN terbentuk upstream, jadi klaim ditahan
//                     sebagai running tanpa id dengan lease idle pendek
//                     (2 menit) alih-alih dilepas untuk submit berikutnya.
//   cooldownLane      upstream menolak sibuk/rate-limit. Tidak pernah
//                     menimpa reserved/running yang masih sah milik pihak
//                     lain; pemilik reserved boleh mengubah klaimnya sendiri
//                     menjadi cooldown (CAS token).
//   releaseLane       penolakan pasti sebelum job dibuat / hasil sinkron
//                     selesai: baris dihapus (CAS token).
//   finishLaneByJobId job terminal/unduh sukses: dihapus berdasarkan
//                     provider_job_id oleh proses mana pun yang memoll-nya,
//                     bukan hanya pemilik klaim.
//   heartbeatLaneByJobId  poll membuktikan job hidup: lease diperpanjang
//                     (throttle tulis), tetap dikepit maxHoldMs.
//   laneBusyDb        advisory baca-saja untuk pemilihan akun/ketersediaan;
//                     keputusan akhir selalu tryClaimLane yang atomik.
//   clearAllLanes     operasi admin: kosongkan semua klaim. Boot TIDAK
//                     memanggil ini — klaim hidup harus bertahan melewati
//                     restart sampai lease habis / job terminal.
import { createHash, randomUUID } from 'node:crypto'
import db from '../db.js'
import {
  NEXABOT_PROXY_POLICY,
  nexabotJobLockConfig,
  type NexabotLaneBusy,
  type NexabotProxyAction,
} from '../../shared/nexabotProxy.js'

/** Buffer lease reserved di atas timeout submit aksi. */
export const LANE_LEASE_BUFFER_MS = 60_000
/** Throttle tulis heartbeat running: poller sah menyentuh jauh lebih sering. */
export const LANE_HEARTBEAT_THROTTLE_MS = 10_000
/** Interval heartbeat reserved selama submit berjalan. */
export const LANE_RESERVED_HEARTBEAT_MS = 30_000

export type LaneClaimState = 'reserved' | 'running' | 'cooldown'

/** Identitas lane: kredensial langsung, atau kunci lane lama shared. */
export type LaneRef =
  | { kind: string; secret: string }
  | string
  | null
  | undefined

export interface LaneClaim {
  /** sha256 kind+secret — satu-satunya identitas lane yang dipersist. */
  laneKey: string
  /** Token pemilik: hanya pemegangnya yang boleh CAS/melepas klaim ini. */
  token: string
  credentialKind: string
  ownerKind: string
}

export type TryClaimLaneResult =
  | { ok: true; claim: LaneClaim }
  | { ok: false; busy: NexabotLaneBusy }

interface LaneRow {
  lane_key: string
  state: LaneClaimState
  owner_token: string | null
  owner_process: string
  owner_kind: string
  credential_kind: string
  provider_job_id: string | null
  claimed_at: number
  heartbeat_at: number
  lease_until: number | null
  cooldown_until: number | null
  est_until: number | null
}

/** Koneksi better-sqlite3 minimal — memungkinkan test dua koneksi nyata. */
export interface LaneClaimDb {
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number }
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

function parseLaneRef(ref: LaneRef): { kind: string; secret: string } {
  if (!ref) return { kind: 'none', secret: '' }
  if (typeof ref === 'object') {
    return { kind: String(ref.kind || 'none'), secret: String(ref.secret || '') }
  }
  // Kunci lane lama shared: `lane:<kind>:<secret>`. Secret boleh mengandung
  // ':' (cookie) — hanya dua segmen pertama yang struktural.
  const cocok = /^lane:(cookie|api-key):([\s\S]*)$/.exec(ref)
  if (cocok) return { kind: cocok[1], secret: cocok[2] }
  return { kind: 'unknown', secret: ref }
}

/** lane_key persisten: sha256 kind+secret. Secret mentah tidak pernah disimpan. */
export function laneClaimKey(ref: LaneRef): string {
  const { kind, secret } = parseLaneRef(ref)
  return createHash('sha256').update(`${kind}\0${secret}`).digest('hex')
}

/**
 * Lease reserved untuk satu aksi submit: timeout aksi + buffer. Submit/
 * generate/gpt-image 180s → 240s; image/generators-image 300s → 360s.
 * `timeoutMs` menimpa timeout kebijakan (override per request di relay).
 */
export function laneLeaseMsForAction(action: NexabotProxyAction, timeoutMs?: number): number {
  const timeout = timeoutMs && timeoutMs > 0 ? timeoutMs : NEXABOT_PROXY_POLICY[action].timeoutMs
  return timeout + LANE_LEASE_BUFFER_MS
}

function ownerProcess(): string {
  return `${process.env.ARKX_PROCESS_ROLE || 'all'}:${process.pid}`
}

export interface NexabotLaneClaimStore {
  tryClaimLane(ref: LaneRef, opts?: { ownerKind?: string; leaseMs?: number; nowMs?: number; token?: string }): TryClaimLaneResult
  markLaneRunning(claim: LaneClaim, providerJobId: string, opts?: { estSeconds?: number | null; nowMs?: number; idleMs?: number; maxHoldMs?: number }): boolean
  holdLaneUnknown(claim: LaneClaim, opts?: { nowMs?: number; idleMs?: number }): boolean
  renewLaneClaim(claim: LaneClaim, leaseMs: number, nowMs?: number): boolean
  releaseLane(claim: LaneClaim): boolean
  cooldownLane(ref: LaneRef, ms?: number, opts?: { nowMs?: number; token?: string; ownerKind?: string }): boolean
  laneBusyDb(ref: LaneRef, nowMs?: number): NexabotLaneBusy
  heartbeatLaneByJobId(providerJobId: string, opts?: { nowMs?: number; idleMs?: number; maxHoldMs?: number; throttleMs?: number }): boolean
  finishLaneByJobId(providerJobId: string): boolean
  ensureLaneRunning(ref: LaneRef, providerJobId: string, opts?: { ownerKind?: string; nowMs?: number }): boolean
  clearAllLanes(): { jobs: number; reserved: number; cooldowns: number; total: number }
  getLaneClaim(ref: LaneRef): LaneRow | null
}

export function createNexabotLaneClaimStore(conn: LaneClaimDb): NexabotLaneClaimStore {
  const getRow = (laneKey: string): LaneRow | null =>
    (conn.prepare('SELECT * FROM nexabot_lane_claim WHERE lane_key = ?').get(laneKey) as LaneRow | undefined) ?? null

  function laneBusyDb(ref: LaneRef, nowMs: number = Date.now()): NexabotLaneBusy {
    const config = nexabotJobLockConfig()
    let row: LaneRow | null
    try {
      row = getRow(laneClaimKey(ref))
    } catch {
      // Advisory gagal baca (DB terkunci/rusak): fail-closed sebagai sibuk
      // supaya pemanggil tidak menembak upstream tanpa latch. Keputusan
      // akhir tetap tryClaimLane.
      return { busy: true, reason: 'cooldown', retryAfterSeconds: config.busyRetryAfterSeconds }
    }
    if (!row) return { busy: false, reason: null, retryAfterSeconds: 0 }
    if (row.cooldown_until != null && row.cooldown_until > nowMs) {
      return {
        busy: true,
        reason: 'cooldown',
        state: 'cooldown',
        retryAfterSeconds: Math.min(
          config.maxBusyRetryAfterSeconds,
          Math.max(1, Math.ceil((row.cooldown_until - nowMs) / 1000)),
        ),
      }
    }
    if (row.state === 'cooldown') return { busy: false, reason: null, retryAfterSeconds: 0 }
    if (row.lease_until == null || row.lease_until <= nowMs) {
      // Lease kedaluwarsa: advisory tidak menghapus/mencuri baris — klaim
      // berikutnya yang menang secara atomik lewat tryClaimLane.
      return { busy: false, reason: null, retryAfterSeconds: 0 }
    }
    const sisaEst = row.est_until != null ? (row.est_until - nowMs) / 1000 : NaN
    return {
      busy: true,
      reason: 'job',
      state: row.state,
      retryAfterSeconds: Number.isFinite(sisaEst) && sisaEst > 0
        ? Math.min(config.maxBusyRetryAfterSeconds, Math.max(1, Math.ceil(sisaEst)))
        : config.busyRetryAfterSeconds,
      ...(row.provider_job_id ? { jobId: row.provider_job_id } : {}),
    }
  }

  function tryClaimLane(
    ref: LaneRef,
    opts: { ownerKind?: string; leaseMs?: number; nowMs?: number; token?: string } = {},
  ): TryClaimLaneResult {
    const { kind } = parseLaneRef(ref)
    const laneKey = laneClaimKey(ref)
    const nowMs = opts.nowMs ?? Date.now()
    const leaseMs = opts.leaseMs && opts.leaseMs > 0 ? opts.leaseMs : laneLeaseMsForAction('submit')
    const token = opts.token || randomUUID()
    const ownerKind = opts.ownerKind || ''
    // Atomik satu statement (pola acquireSessionLock): INSERT menang, atau
    // UPDATE hanya bila lease lama kedaluwarsa DAN cooldown sudah lewat.
    // Dua proses/koneksi yang berebut: tepat satu yang changes=1.
    const info = conn.prepare(
      `INSERT INTO nexabot_lane_claim
         (lane_key, state, owner_token, owner_process, owner_kind, credential_kind,
          provider_job_id, claimed_at, heartbeat_at, lease_until, cooldown_until, est_until)
       VALUES (?, 'reserved', ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL)
       ON CONFLICT(lane_key) DO UPDATE SET
         state = 'reserved',
         owner_token = excluded.owner_token,
         owner_process = excluded.owner_process,
         owner_kind = excluded.owner_kind,
         credential_kind = excluded.credential_kind,
         provider_job_id = NULL,
         claimed_at = excluded.claimed_at,
         heartbeat_at = excluded.heartbeat_at,
         lease_until = excluded.lease_until,
         cooldown_until = NULL,
         est_until = NULL
       WHERE (nexabot_lane_claim.lease_until IS NULL OR nexabot_lane_claim.lease_until <= ?)
         AND (nexabot_lane_claim.cooldown_until IS NULL OR nexabot_lane_claim.cooldown_until <= ?)`,
    ).run(laneKey, token, ownerProcess(), ownerKind, kind, nowMs, nowMs, nowMs + leaseMs, nowMs, nowMs)
    if (info.changes === 1) {
      return { ok: true, claim: { laneKey, token, credentialKind: kind, ownerKind } }
    }
    return { ok: false, busy: laneBusyDb(ref, nowMs) }
  }

  function markLaneRunning(
    claim: LaneClaim,
    providerJobId: string,
    opts: { estSeconds?: number | null; nowMs?: number; idleMs?: number; maxHoldMs?: number } = {},
  ): boolean {
    if (!providerJobId) return false
    const config = nexabotJobLockConfig()
    const nowMs = opts.nowMs ?? Date.now()
    const idleMs = opts.idleMs ?? config.idleMs
    const maxHoldMs = opts.maxHoldMs ?? config.maxHoldMs
    const est = Number(opts.estSeconds)
    try {
      // CAS token pemilik. claimed_at dimulai ulang di sini: maxHold dihitung
      // sejak job lahir (sama seperti startedAt latch in-memory), bukan sejak
      // reservasi submit. Running-unknown milik sendiri (provider_job_id
      // NULL) boleh dilengkapi id-nya bila rekonsiliasi menemukannya.
      const info = conn.prepare(
        `UPDATE nexabot_lane_claim SET
           state = 'running', provider_job_id = ?, claimed_at = ?, heartbeat_at = ?,
           lease_until = ?, cooldown_until = NULL, est_until = ?
         WHERE lane_key = ? AND owner_token = ?
           AND (state = 'reserved' OR (state = 'running' AND provider_job_id IS NULL))`,
      ).run(
        providerJobId, nowMs, nowMs,
        Math.min(nowMs + idleMs, nowMs + maxHoldMs),
        Number.isFinite(est) && est > 0 ? nowMs + est * 1000 : null,
        claim.laneKey, claim.token,
      )
      return info.changes === 1
    } catch {
      return false
    }
  }

  function holdLaneUnknown(claim: LaneClaim, opts: { nowMs?: number; idleMs?: number } = {}): boolean {
    const config = nexabotJobLockConfig()
    const nowMs = opts.nowMs ?? Date.now()
    const idleMs = opts.idleMs ?? config.idleMs
    try {
      const info = conn.prepare(
        `UPDATE nexabot_lane_claim SET
           state = 'running', provider_job_id = NULL, heartbeat_at = ?, lease_until = ?
         WHERE lane_key = ? AND owner_token = ? AND state = 'reserved'`,
      ).run(nowMs, nowMs + idleMs, claim.laneKey, claim.token)
      return info.changes === 1
    } catch {
      return false
    }
  }

  function renewLaneClaim(claim: LaneClaim, leaseMs: number, nowMs: number = Date.now()): boolean {
    try {
      const info = conn.prepare(
        `UPDATE nexabot_lane_claim SET heartbeat_at = ?, lease_until = ?
         WHERE lane_key = ? AND owner_token = ? AND state = 'reserved'`,
      ).run(nowMs, nowMs + leaseMs, claim.laneKey, claim.token)
      return info.changes === 1
    } catch {
      return false
    }
  }

  function releaseLane(claim: LaneClaim): boolean {
    try {
      const info = conn.prepare(
        'DELETE FROM nexabot_lane_claim WHERE lane_key = ? AND owner_token = ?',
      ).run(claim.laneKey, claim.token)
      return info.changes === 1
    } catch {
      return false
    }
  }

  function cooldownLane(
    ref: LaneRef,
    ms?: number,
    opts: { nowMs?: number; token?: string; ownerKind?: string } = {},
  ): boolean {
    const config = nexabotJobLockConfig()
    const nowMs = opts.nowMs ?? Date.now()
    const durasi = Math.max(0, ms ?? config.upstreamBusyCooldownMs)
    const sampai = nowMs + durasi
    const { kind } = parseLaneRef(ref)
    const laneKey = laneClaimKey(ref)
    try {
      // Satu statement atomik. Menang hanya bila:
      //  - baris belum ada, atau
      //  - baris lama cooldown (diperpanjang, tidak pernah dipendekkan), atau
      //  - lease lama sudah kedaluwarsa, atau
      //  - token cocok dengan pemilik reserved (klaim sendiri → cooldown).
      // Reserved/running sah milik pihak lain TIDAK pernah ditimpa.
      const info = conn.prepare(
        `INSERT INTO nexabot_lane_claim
           (lane_key, state, owner_token, owner_process, owner_kind, credential_kind,
            provider_job_id, claimed_at, heartbeat_at, lease_until, cooldown_until, est_until)
         VALUES (?, 'cooldown', ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL)
         ON CONFLICT(lane_key) DO UPDATE SET
           state = 'cooldown',
           owner_token = excluded.owner_token,
           owner_process = excluded.owner_process,
           owner_kind = excluded.owner_kind,
           credential_kind = excluded.credential_kind,
           provider_job_id = NULL,
           heartbeat_at = excluded.heartbeat_at,
           lease_until = MAX(COALESCE(nexabot_lane_claim.cooldown_until, 0), excluded.cooldown_until),
           cooldown_until = MAX(COALESCE(nexabot_lane_claim.cooldown_until, 0), excluded.cooldown_until),
           est_until = NULL
         WHERE nexabot_lane_claim.state = 'cooldown'
            OR nexabot_lane_claim.lease_until IS NULL
            OR nexabot_lane_claim.lease_until <= ?
            OR (? IS NOT NULL AND nexabot_lane_claim.owner_token = ? AND nexabot_lane_claim.state = 'reserved')`,
      ).run(
        laneKey, opts.token ?? null, ownerProcess(), opts.ownerKind || '', kind,
        nowMs, nowMs, sampai, sampai, nowMs, opts.token ?? null, opts.token ?? null,
      )
      return info.changes === 1
    } catch {
      return false
    }
  }

  function heartbeatLaneByJobId(
    providerJobId: string,
    opts: { nowMs?: number; idleMs?: number; maxHoldMs?: number; throttleMs?: number } = {},
  ): boolean {
    if (!providerJobId) return false
    const config = nexabotJobLockConfig()
    const nowMs = opts.nowMs ?? Date.now()
    const idleMs = opts.idleMs ?? config.idleMs
    const maxHoldMs = opts.maxHoldMs ?? config.maxHoldMs
    const throttleMs = opts.throttleMs ?? LANE_HEARTBEAT_THROTTLE_MS
    try {
      const row = conn.prepare(
        `SELECT * FROM nexabot_lane_claim WHERE provider_job_id = ? AND state = 'running'`,
      ).get(providerJobId) as LaneRow | undefined
      if (!row) return false
      const cap = row.claimed_at + maxHoldMs
      if (nowMs >= cap) return false // maxHold mutlak: heartbeat tidak menghidupkan lagi
      if (nowMs - row.heartbeat_at < throttleMs && (row.lease_until ?? 0) > nowMs) {
        return true // tercatat hidup; tulis di-throttle
      }
      const info = conn.prepare(
        `UPDATE nexabot_lane_claim SET heartbeat_at = ?, lease_until = ?
         WHERE lane_key = ? AND provider_job_id = ? AND state = 'running'`,
      ).run(nowMs, Math.min(nowMs + idleMs, cap), row.lane_key, providerJobId)
      return info.changes === 1
    } catch {
      return false
    }
  }

  function finishLaneByJobId(providerJobId: string): boolean {
    if (!providerJobId) return false
    try {
      // Bukan hanya pemilik: proses mana pun yang membuktikan job terminal
      // (poll/unduh/simpan) membebaskan lane untuk semua proses.
      const info = conn.prepare(
        `DELETE FROM nexabot_lane_claim WHERE provider_job_id = ? AND state = 'running'`,
      ).run(providerJobId)
      return info.changes >= 1
    } catch {
      return false
    }
  }

  function ensureLaneRunning(
    ref: LaneRef,
    providerJobId: string,
    opts: { ownerKind?: string; nowMs?: number } = {},
  ): boolean {
    // Job yang dilanjutkan sesudah restart/clear admin: heartbeat dulu;
    // bila barisnya hilang dan lane bebas, klaim ulang sebagai running.
    // Bila lane sudah diambil job lain, poll job ini tetap jalan tanpa latch.
    if (heartbeatLaneByJobId(providerJobId, { nowMs: opts.nowMs })) return true
    let hasil: TryClaimLaneResult
    try {
      hasil = tryClaimLane(ref, { ownerKind: opts.ownerKind || 'resume', nowMs: opts.nowMs })
    } catch {
      return false
    }
    if (!hasil.ok) return false
    return markLaneRunning(hasil.claim, providerJobId, { nowMs: opts.nowMs })
  }

  function clearAllLanes(): { jobs: number; reserved: number; cooldowns: number; total: number } {
    const rows = conn.prepare(
      'SELECT state, COUNT(*) AS n FROM nexabot_lane_claim GROUP BY state',
    ).all() as Array<{ state: LaneClaimState; n: number }>
    const hitung = (state: LaneClaimState) => Number(rows.find((r) => r.state === state)?.n || 0)
    const hasil = {
      jobs: hitung('running'),
      reserved: hitung('reserved'),
      cooldowns: hitung('cooldown'),
      total: 0,
    }
    hasil.total = hasil.jobs + hasil.reserved + hasil.cooldowns
    conn.prepare('DELETE FROM nexabot_lane_claim').run()
    return hasil
  }

  return {
    tryClaimLane,
    markLaneRunning,
    holdLaneUnknown,
    renewLaneClaim,
    releaseLane,
    cooldownLane,
    laneBusyDb,
    heartbeatLaneByJobId,
    finishLaneByJobId,
    ensureLaneRunning,
    clearAllLanes,
    getLaneClaim: (ref) => getRow(laneClaimKey(ref)),
  }
}

const store = createNexabotLaneClaimStore(db as unknown as LaneClaimDb)

export const tryClaimLane = store.tryClaimLane
export const markLaneRunning = store.markLaneRunning
export const holdLaneUnknown = store.holdLaneUnknown
export const renewLaneClaim = store.renewLaneClaim
export const releaseLane = store.releaseLane
export const cooldownLane = store.cooldownLane
export const laneBusyDb = store.laneBusyDb
export const heartbeatLaneByJobId = store.heartbeatLaneByJobId
export const finishLaneByJobId = store.finishLaneByJobId
export const ensureLaneRunning = store.ensureLaneRunning
export const clearAllLanes = store.clearAllLanes
export const getLaneClaim = store.getLaneClaim

/**
 * Heartbeat reserved selama submit berjalan: lease diperpanjang berkala
 * supaya loop cadangan/rekonsiliasi yang melewati satu timeout aksi tidak
 * kehilangan klaim di tengah jalan. Mengembalikan fungsi berhenti; timer
 * unref supaya tidak menahan proses tetap hidup.
 */
export function startLaneHeartbeat(
  claim: LaneClaim,
  leaseMs: number,
  intervalMs: number = LANE_RESERVED_HEARTBEAT_MS,
): () => void {
  const timer = setInterval(() => {
    renewLaneClaim(claim, leaseMs)
  }, Math.max(1_000, intervalMs))
  timer.unref?.()
  return () => clearInterval(timer)
}
