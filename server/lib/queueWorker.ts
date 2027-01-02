// ─── Worker antrean generasi ───────────────────────────────────────────────
//
// Tugas worker: memantau job ARKX Nxbot/ARKX PSbot sampai selesai TANPA menunggu
// tab browser terbuka, lalu memberi tahu pemiliknya lewat notifikasi in-app.
//
// Dua jalur, karena kunci API member TIDAK PERNAH disimpan di server
// (hanya ada di localStorage browser):
//
//  1. POLL UPSTREAM — hanya untuk job yang dibuat dengan KUNCI SERVER
//     (`credential_source = 'server'`, dicatat klien saat track; lihat
//     src/lib/jobTracking.ts). ARKX Nxbot memakai pool akun server
//     (serverAccounts()), ARKX PSbot memakai kunci induk (masterKey('posbot')).
//     Kunci member tidak ada di sini, jadi job berkunci pribadi tidak bisa
//     dipoll worker — lihat jalur 2.
//
//  2. TRANSISI KLIEN — job apa pun (termasuk berkunci pribadi) yang dilaporkan
//     selesai/gagal oleh klien lewat PATCH /api/generation-jobs akan dibuatkan
//     notifikasinya di sini, sekali saja (dijaga kolom `notified_at`).
//
// Batasan yang disengaja (lihat DESIGN.md):
//  - Hasil ARKX Nxbot kunci-server DIFINALISASI worker seperti bulk Affiliate:
//    unduh lewat session cookie pool -> bersihkan watermark -> simpan
//    permanen, baru tandai `done` dengan URL tersimpan itu. Gagal unduh/
//    bersih/simpan -> perilaku lama (done dengan result_url apa adanya,
//    resume klien tetap bisa menyimpan lewat saveNexabotResult).
//  - Respons 404 upstream TIDAK PERNAH menandai job gagal: bisa jadi worker
//    memakai akun pool yang salah (afinitas job→akun hanya diingat di memori
//    relay dan hilang saat restart). 404 hanya dihitung sebagai "miss";
//    setelah 3 miss beruntun, polling server untuk job itu dimatikan
//    (`server_poll = 0`) dan pelacakan diserahkan ke resume klien.
//  - Worker TIDAK menyentuh `updated_at` untuk job yang masih berjalan,
//    supaya jendela resume 24 jam (generationJobs.ts) tidak diperpanjang
//    tanpa batas oleh polling server.
//
// Pola scheduler mengikuti server/lib/runninghubDailyClaim.ts: guard
// anti-tick-ganda, jeda awal saat boot, setInterval .unref(), gerbang env.
import db from '../db.js'
import { alertGenerateBerhasil } from './alerts.js'
import { serverAccounts, type ServerAccount } from './nexabotAccounts.js'
import { masterKey } from './providerMasterKey.js'
import { autoRefundUsage } from './autoRefund.js'
import { refundProviderJobOwnerUsage } from './providerChargeTicket.js'
import { kieBodyCode, kiePoolCandidates, kiePoolTokenById, kieTaskTokenId } from './kiePool.js'
import { kieUpstreamFetch } from './kieTransport.js'
import { kieTaskState } from './kieStatus.js'
import { refundNexabotUsageId } from './nexabotPremium.js'
import { buatNotifikasiJob, pruneOldNotifications } from './notifications.js'
import { fetchNexabotOmniDownloadSession, fetchNexabotVeoDownloadSession } from './arkxNexabot.js'
import { cleanVideoIfVideo, type CleanVideoResult } from './watermarkCleaner.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import {
  CLAIM_TTL_MS,
  RESUME_MAX_AGE_MS,
  TRACK_GRACE_MS,
  kandidatUniverseAi,
} from '../routes/generationJobs.js'
/** Deteksi "job sudah berhenti" yang sama dengan relay ARKX Nxbot — satu sumber kebenaran. */
import { isNexabotJobFinishedText, markNexabotJobFinished, touchNexabotJob } from '../../shared/nexabotProxy.js'
import { finishLaneByJobId, heartbeatLaneByJobId } from './nexabotLaneClaim.js'

const NEXABOT_BASE = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
const POSBOT_BASE = (process.env.POSBOT_BASE || 'https://api.posbot.web.id/api/v1').replace(/\/+$/, '')
const DIRGHI_BASE = (process.env.DIRGHI_BASE || 'https://dirghi-studio.web.id').replace(/\/+$/, '')
const UNIVERSEAI_BASE = (process.env.UNIVERSEAI_BASE || 'https://api.universeai.id/v1').replace(/\/+$/, '')
const SEAVI_BASE = (process.env.SEAVI_BASE || 'https://api.seavilabs.site/v1').replace(/\/+$/, '')

/** User-Agent yang dipakai relay untuk sesi cookie ARKX Nxbot (salin dari server/routes/nexabot.ts). */
const NEXABOT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const TICK_MS_DEFAULT = 30_000
const POLL_TIMEOUT_NEXABOT_MS = 25_000
const POLL_TIMEOUT_POSBOT_MS = 30_000
/** Berapa job upstream dicek per tick (paling lama dulu). */
const MAX_JOB_PER_TICK = 10
/** 404 beruntun sebelum polling server dimatikan untuk job itu. */
const MAX_POLL_MISSES = 3

/**
 * Umur maksimum job sebelum dianggap timeout. Generate katalog terlama
 * puluhan menit; 24 jam berarti job itu tidak akan pernah selesai. Saat
 * timeout, job ditandai failed lewat `terapkanTerminal` sehingga saldo
 * member ikut dikembalikan (Nxbot/PSbot/Drghi/Studio).
 */
export const JOB_TIMEOUT_MS = (() => {
  const n = Number(process.env.JOB_TIMEOUT_MS)
  return Number.isFinite(n) && n >= 60 * 60 * 1000 ? Math.floor(n) : 24 * 60 * 60 * 1000
})()
/** Jeda antar job dalam satu tick supaya upstream tidak dihujani. */
const ANTAR_JOB_MS = 300
/** Bersihkan notifikasi lama maksimal 1x/jam. */
const PRUNE_INTERVAL_MS = 60 * 60 * 1000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface GenerationJobRow {
  id: number
  user_id: number
  provider: string
  job_id: string
  page: string
  model: string
  prompt: string
  status: string
  result_url: string
  last_error: string
  credential_source: string
  server_poll: number
  poll_misses: number
  notified_at: number | null
  created_at: number
  updated_at: number
}

export type PollKeadaan = 'selesai' | 'gagal' | 'berjalan' | 'tidak-ditemukan' | 'tidak-tersedia' | 'sementara'

export interface PollHasil {
  keadaan: PollKeadaan
  /** URL hasil kalau upstream memberikannya (ARKX PSbot). ARKX Nxbot: null — hasil disimpan klien. */
  resultUrl?: string | null
  error?: string
}

/** Status terminal ARKX Nxbot yang berarti GAGAL (bukan selesai-berhasil). */
const STATUS_GAGAL = new Set(['failed', 'error', 'cancelled', 'canceled'])

/**
 * Petakan teks respons mentah job ARKX Nxbot ke keadaan worker. Fungsi murni —
 * dipakai test tanpa HTTP. Deteksi "sudah berhenti" memakai
 * `isNexabotJobFinishedText` yang sama dengan relay (shared/nexabotProxy.ts);
 * pembedaan selesai/gagal memakai STATUS_GAGAL di atas.
 */
export function petakanStatusNexabot(teksRespons: string): PollKeadaan {
  let data: unknown = null
  try {
    data = JSON.parse(teksRespons || '')
  } catch {
    return 'sementara'
  }
  const mentah = (data as { job?: { status?: unknown }; status?: unknown })?.job?.status
    ?? (data as { status?: unknown })?.status
  const status = typeof mentah === 'string' ? mentah.trim().toLowerCase() : ''
  if (!status) return 'sementara'
  if (!isNexabotJobFinishedText(teksRespons)) return 'berjalan'
  return STATUS_GAGAL.has(status) ? 'gagal' : 'selesai'
}

/**
 * Petakan respons status ARKX PSbot ke keadaan worker. Fungsi murni — dipakai
 * test tanpa HTTP. Bentuk respons mengikuti src/lib/posbot.ts:
 * `{ status: 'completed' | 'failed' | ..., result_url?, result?.url, error?, model? }`.
 */
export function petakanStatusPosbot(data: unknown): PollHasil {
  if (!data || typeof data !== 'object') return { keadaan: 'sementara' }
  const j = data as { status?: unknown; result_url?: unknown; result?: { url?: unknown }; error?: unknown }
  const status = typeof j.status === 'string' ? j.status.trim().toLowerCase() : ''
  if (status === 'completed') {
    const url = j.result_url || j.result?.url
    return { keadaan: 'selesai', resultUrl: typeof url === 'string' ? url : null }
  }
  if (status === 'failed') {
    const pesan = typeof j.error === 'string'
      ? j.error
      : (j.error as { message?: unknown } | null)?.message
    return {
      keadaan: 'gagal',
      error: typeof pesan === 'string' && pesan ? `ARKX PSbot: ${pesan}` : 'ARKX PSbot: job gagal',
    }
  }
  if (!status) return { keadaan: 'sementara' }
  return { keadaan: 'berjalan' }
}

export function petakanStatusDirghi(data: unknown): PollHasil {
  if (!data || typeof data !== 'object') return { keadaan: 'sementara' }
  const j = data as { status?: unknown; success?: unknown; video_url?: unknown; download_url?: unknown; error?: unknown; code?: unknown }
  const status = typeof j.status === 'string' ? j.status.trim().toLowerCase() : ''
  if (status === 'success' && j.success === true) {
    const url = j.video_url || j.download_url
    return { keadaan: 'selesai', resultUrl: typeof url === 'string' ? url : null }
  }
  if (status === 'failed') {
    const pesan = typeof j.error === 'string' ? j.error : (j.error as { message?: unknown } | null)?.message
    return { keadaan: 'gagal', error: typeof pesan === 'string' && pesan ? `ARKX Drghi: ${pesan}` : `ARKX Drghi: job gagal${j.code ? ` (${String(j.code)})` : ''}` }
  }
  if (!status) return { keadaan: 'sementara' }
  return { keadaan: 'berjalan' }
}

export async function pollDirghiJob(jobId: string, fetchFn: typeof fetch = fetch): Promise<PollHasil> {
  const kunci = masterKey('dirghi')
  if (!kunci) return { keadaan: 'tidak-tersedia' }
  try {
    const res = await fetchFn(`${DIRGHI_BASE}/api/v1/video/status/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(POLL_TIMEOUT_POSBOT_MS),
    })
    if (res.status === 404) return { keadaan: 'tidak-ditemukan' }
    if (res.status === 401 || res.status === 403) return { keadaan: 'tidak-tersedia' }
    if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
    if (!res.ok) return { keadaan: 'sementara' }
    return petakanStatusDirghi(await res.json().catch(() => null))
  } catch {
    return { keadaan: 'sementara' }
  }
}

const STATUS_SELESAI_UNIVERSEAI = new Set(['succeeded', 'completed', 'complete', 'done', 'success', 'finished', 'ready'])
const STATUS_GAGAL_UNIVERSEAI = new Set(['failed', 'error', 'cancelled', 'canceled'])
const STATUS_BERJALAN_UNIVERSEAI = new Set(['processing', 'queued', 'pending', 'running', 'in_progress'])

export function petakanStatusUniverseAi(data: unknown): PollHasil {
  if (!data || typeof data !== 'object') return { keadaan: 'sementara' }
  const j = data as { status?: unknown; output_url?: unknown; output_expired?: unknown; error?: unknown; error_code?: unknown }
  const status = typeof j.status === 'string' ? j.status.trim().toLowerCase() : ''
  const outputUrl = typeof j.output_url === 'string' && j.output_url.trim() ? j.output_url : null
  if (STATUS_GAGAL_UNIVERSEAI.has(status)) {
    const pesan = typeof j.error === 'string' ? j.error : (j.error as { message?: unknown } | null)?.message
    return {
      keadaan: 'gagal',
      error: typeof pesan === 'string' && pesan
        ? `ARKX Studio: ${pesan}`
        : `ARKX Studio: job gagal${j.error_code ? ` (${String(j.error_code)})` : ''}`,
    }
  }
  // Paritas dengan klien (parseUniverseAiTask) dan relay: semua sinonim
  // selesai diterima, dan output_url yang sudah ada tanpa status final
  // juga selesai. Hanya status berjalan yang menahan vonis selesai.
  const terlihatSelesai = STATUS_SELESAI_UNIVERSEAI.has(status)
    || (!!outputUrl && !STATUS_BERJALAN_UNIVERSEAI.has(status))
  if (terlihatSelesai) {
    if (outputUrl) return { keadaan: 'selesai', resultUrl: outputUrl }
    if (j.output_expired === true) {
      return { keadaan: 'gagal', error: 'ARKX Studio: hasil sudah kedaluwarsa sebelum sempat diunduh — saldo dikembalikan.' }
    }
    // Sukses menurut upstream tapi URL hasil belum muncul: tunggu tick
    // berikut, JANGAN ditandai done tanpa URL (hasil akan hilang).
    return { keadaan: 'sementara' }
  }
  if (!status) return { keadaan: 'sementara' }
  return { keadaan: 'berjalan' }
}

export async function pollUniverseAiJob(jobId: string, fetchFn: typeof fetch = fetch): Promise<PollHasil> {
  const kunci = masterKey('universeai')
  if (!kunci) return { keadaan: 'tidak-tersedia' }
  try {
    const res = await fetchFn(`${UNIVERSEAI_BASE}/tasks/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(POLL_TIMEOUT_POSBOT_MS),
    })
    if (res.status === 404) return { keadaan: 'tidak-ditemukan' }
    if (res.status === 401 || res.status === 403) return { keadaan: 'tidak-tersedia' }
    if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
    if (!res.ok) return { keadaan: 'sementara' }
    const data = await res.json().catch(() => null)
    return petakanStatusUniverseAi((data as { data?: unknown } | null)?.data ?? data)
  } catch {
    return { keadaan: 'sementara' }
  }
}

/**
 * Poll semua kandidat ID satu submit ARKX Studio. ID utama bisa berupa ID
 * pesanan yang ditolak upstream (400 selamanya) sementara ID alternatifnya
 * task asli — tanpa ini worker menunggu sampai timeout lalu mem-failed-kan
 * job yang sebenarnya selesai. Prioritas: selesai > gagal > berjalan >
 * sementara > tidak-tersedia > tidak-ditemukan.
 */
export async function pollUniverseAiJobKandidat(
  job: Pick<GenerationJobRow, 'job_id'>,
  fetchFn: typeof fetch = fetch,
): Promise<PollHasil> {
  const kandidat = kandidatUniverseAi(job.job_id)
  let gagal: PollHasil | null = null
  let berjalan: PollHasil | null = null
  let sementara: PollHasil | null = null
  let tidakTersedia = false
  for (const id of kandidat) {
    let hasil: PollHasil
    try {
      hasil = await pollUniverseAiJob(id, fetchFn)
    } catch {
      hasil = { keadaan: 'sementara' }
    }
    if (hasil.keadaan === 'selesai') return hasil
    if (hasil.keadaan === 'gagal' && !gagal) gagal = hasil
    else if (hasil.keadaan === 'berjalan' && !berjalan) berjalan = hasil
    else if (hasil.keadaan === 'sementara' && !sementara) sementara = hasil
    else if (hasil.keadaan === 'tidak-tersedia') tidakTersedia = true
  }
  if (gagal) return gagal
  if (berjalan) return berjalan
  if (sementara) return sementara
  if (tidakTersedia) return { keadaan: 'tidak-tersedia' }
  return { keadaan: 'tidak-ditemukan' }
}

/**
 * Header upstream untuk satu akun server ARKX Nxbot. Cookie sesi didahulukan
 * seperti relay (kredensialAkun di server/routes/nexabot.ts): paket
 * Unlimited tidak memotong kredit. Tanpa cookie, pakai API key.
 */
function headersAkunNexabot(akun: ServerAccount): Record<string, string> | null {
  if (akun.cookie) {
    return {
      Cookie: akun.cookie,
      Origin: NEXABOT_BASE,
      Referer: `${NEXABOT_BASE}/`,
      'User-Agent': NEXABOT_BROWSER_UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    }
  }
  if (akun.apiKey) return { 'x-api-key': akun.apiKey }
  return null
}

/**
 * Poll satu job ARKX Nxbot dengan kredensial server. Semua akun pool dicoba
 * berurutan sampai satu menjawab selain 404/401/403: afinitas job→akun
 * hanya hidup di memori relay, jadi setelah restart worker tidak tahu akun
 * mana yang membuat job. 404 dari SEMUA akun = 'tidak-ditemukan' (bukan
 * berarti job gagal — lihat catatan di kepala file).
 */
export async function pollNexabotJob(
  jobId: string,
  fetchFn: typeof fetch = fetch,
): Promise<PollHasil> {
  // Latch lane DB: terminal membebaskan lane untuk semua proses, berjalan
  // meng-heartbeat-nya (worker ini memoll job relay sesudah tab ditutup).
  const catatLane = (keadaan: PollKeadaan) => {
    if (keadaan === 'selesai' || keadaan === 'gagal') {
      finishLaneByJobId(jobId)
      markNexabotJobFinished(jobId)
    } else if (keadaan === 'berjalan') {
      heartbeatLaneByJobId(jobId)
      touchNexabotJob(jobId)
    }
  }
  const daftar = serverAccounts()
  if (daftar.length === 0) return { keadaan: 'tidak-tersedia' }
  let lihat404 = false
  for (const akun of daftar) {
    const headers = headersAkunNexabot(akun)
    if (!headers) continue
    try {
      const res = await fetchFn(`${NEXABOT_BASE}/api/v1/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers: { ...headers, Accept: 'application/json' },
        signal: AbortSignal.timeout(POLL_TIMEOUT_NEXABOT_MS),
      })
      if (res.status === 404) {
        // Job Veo 3.1 hidup di endpoint sendiri; 404 di /jobs bukan berarti
        // job hilang. Coba jalur Veo dengan akun yang sama sebelum menyerah.
        try {
          const veo = await fetchFn(`${NEXABOT_BASE}/api/v1/veo/jobs/${encodeURIComponent(jobId)}`, {
            method: 'GET',
            headers: { ...headers, Accept: 'application/json' },
            signal: AbortSignal.timeout(POLL_TIMEOUT_NEXABOT_MS),
          })
          if (veo.ok) {
            const teksVeo = await veo.text().catch(() => '')
            const keadaanVeo = petakanStatusNexabot(teksVeo)
            catatLane(keadaanVeo)
            if (keadaanVeo === 'gagal') return { keadaan: 'gagal', error: 'ARKX Nxbot Veo: status failed' }
            return { keadaan: keadaanVeo }
          }
        } catch { /* jatuh ke hitungan miss di bawah */ }
        // Job NexaVids 2.0 dibuat lewat POST /api/v1/premium (model
        // "nexavids") dan wajib API key akun ini. Endpoint lama
        // /api/v1/nexavids sudah 404 upstream.
        if (akun.apiKey) {
          try {
            const nv = await fetchFn(`${NEXABOT_BASE}/api/v1/premium/${encodeURIComponent(jobId)}`, {
              method: 'GET',
              headers: { 'x-api-key': akun.apiKey, Accept: 'application/json' },
              signal: AbortSignal.timeout(POLL_TIMEOUT_NEXABOT_MS),
            })
            if (nv.ok) {
              const data = await nv.json().catch(() => null) as any
              const job = data?.job ?? data
              const st = String(job?.status || '').toLowerCase()
              if (['done', 'completed', 'success', 'succeeded'].includes(st)) {
                catatLane('selesai')
                const url = String(job?.video_url || job?.image_url || '').trim()
                return { keadaan: 'selesai', resultUrl: url || null }
              }
              if (['failed', 'error', 'cancelled', 'canceled'].includes(st)) {
                catatLane('gagal')
                return { keadaan: 'gagal', error: `ARKX Nxbot NexaVids: ${String(job?.error || 'status failed')}` }
              }
              catatLane('berjalan')
              return { keadaan: 'berjalan' }
            }
            if (nv.status === 401 || nv.status === 403) continue
          } catch { /* jatuh ke hitungan miss di bawah */ }
        }
        lihat404 = true
        continue
      }
      // Akun ini ditolak — coba akun pool lain (relay melakukan hal yang sama
      // lewat `cadanganKunciPool`).
      if (res.status === 401 || res.status === 403) continue
      if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
      if (!res.ok) return { keadaan: 'sementara' }
      const teks = await res.text().catch(() => '')
      const keadaan = petakanStatusNexabot(teks)
      catatLane(keadaan)
      if (keadaan === 'gagal') {
        let status = 'gagal'
        try {
          const data = JSON.parse(teks) as { job?: { status?: unknown }; status?: unknown }
          const mentah = data?.job?.status ?? data?.status
          if (typeof mentah === 'string' && mentah) status = mentah
        } catch { /* pakai 'gagal' */ }
        return { keadaan: 'gagal', error: `ARKX Nxbot: status ${status}` }
      }
      return { keadaan }
    } catch {
      // Jaringan/timeout — bukan vonis atas job; coba lagi tick berikut.
      return { keadaan: 'sementara' }
    }
  }
  return lihat404 ? { keadaan: 'tidak-ditemukan' } : { keadaan: 'sementara' }
}

/**
 * Poll satu job ARKX PSbot dengan kunci induk server. Status read-only tidak
 * memakai tiket/kredit — sama seperti yang dilakukan relay untuk poll klien.
 */
export async function pollPosbotJob(
  jobCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<PollHasil> {
  const kunci = masterKey('posbot')
  if (!kunci) return { keadaan: 'tidak-tersedia' }
  try {
    const res = await fetchFn(`${POSBOT_BASE}/status/${encodeURIComponent(jobCode)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(POLL_TIMEOUT_POSBOT_MS),
    })
    if (res.status === 404) return { keadaan: 'tidak-ditemukan' }
    if (res.status === 401 || res.status === 403) {
      console.error('[queue-worker] kunci server ARKX PSbot ditolak upstream (HTTP ' + res.status + ') — periksa panel admin')
      return { keadaan: 'tidak-tersedia' }
    }
    if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
    if (!res.ok) return { keadaan: 'sementara' }
    const data: unknown = await res.json().catch(() => null)
    return petakanStatusPosbot(data)
  } catch {
    return { keadaan: 'sementara' }
  }
}

/**
 * Petakan respons status ARKX SV labs ke keadaan worker. Bentuk mengikuti
 * src/lib/seavi.ts: `{ status, result: { url }, error: { code, message } }`.
 * Completed tanpa URL hasil = sementara (jangan tandai done tanpa hasil —
 * hasil akan hilang dari Antrean), status asing = sementara (bukan vonis).
 */
export function petakanStatusSeavi(data: unknown): PollHasil {
  if (!data || typeof data !== 'object') return { keadaan: 'sementara' }
  const j = data as { status?: unknown; result?: { url?: unknown }; error?: { code?: unknown; message?: unknown } }
  const status = typeof j.status === 'string' ? j.status.trim().toLowerCase() : ''
  if (status === 'completed') {
    const url = typeof j.result?.url === 'string' && j.result.url.trim() ? j.result.url : null
    return url ? { keadaan: 'selesai', resultUrl: url } : { keadaan: 'sementara' }
  }
  if (status === 'failed' || status === 'cancelled') {
    const pesan = [j.error?.code, j.error?.message]
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean)
      .join(' — ')
    return { keadaan: 'gagal', error: `ARKX SV labs: ${pesan || `job ${status}`}` }
  }
  if (['queued', 'running', 'pending', 'processing', 'starting'].includes(status)) return { keadaan: 'berjalan' }
  return { keadaan: 'sementara' }
}

/**
 * Poll satu job ARKX SV labs dengan kunci induk server (watcher generik:
 * barisnya disemai providerJobWatcher dari provider_job_owner, jadi tab
 * member boleh sudah ditutup). Read-only — tidak mengganggu polling
 * browser yang masih terbuka untuk job yang sama.
 */
export async function pollSeaviJob(jobId: string, fetchFn: typeof fetch = fetch): Promise<PollHasil> {
  const kunci = masterKey('seavi')
  if (!kunci) return { keadaan: 'tidak-tersedia' }
  try {
    const res = await fetchFn(`${SEAVI_BASE}/generate/${encodeURIComponent(jobId)}/status`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(POLL_TIMEOUT_POSBOT_MS),
    })
    if (res.status === 404) return { keadaan: 'tidak-ditemukan' }
    if (res.status === 401 || res.status === 403) {
      console.error('[queue-worker] kunci server ARKX SV labs ditolak upstream (HTTP ' + res.status + ') — periksa panel admin')
      return { keadaan: 'tidak-tersedia' }
    }
    if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
    if (!res.ok) return { keadaan: 'sementara' }
    return petakanStatusSeavi(await res.json().catch(() => null))
  } catch {
    return { keadaan: 'sementara' }
  }
}

/**
 * Petakan respons recordInfo Kie AI ke keadaan worker + URL hasil.
 * Ekstraksi URL mengikuti klien (src/lib/emixKie.ts pollEmixKieTask):
 * resultJson.resultUrls[0] dengan cadangan field URL lain. Sukses tanpa
 * URL = sementara; status asing = sementara (tidak pernah dasar refund).
 */
export function petakanStatusKie(data: unknown): PollHasil {
  const payload = (data as { data?: unknown } | null)?.data ?? data
  const d = ((payload as { recordInfo?: unknown } | null)?.recordInfo ?? payload) as {
    state?: unknown; status?: unknown; resultJson?: unknown; resultUrls?: unknown
    videoUrl?: unknown; video_url?: unknown; output?: { video_url?: unknown }
    failMsg?: unknown; error?: unknown; msg?: unknown
  } | null
  if (!d || typeof d !== 'object') return { keadaan: 'sementara' }
  const keadaan = kieTaskState(data)
  if (keadaan === 'completed') {
    let url = ''
    if (d.resultJson) {
      try {
        const parsed = typeof d.resultJson === 'string' ? JSON.parse(d.resultJson) : d.resultJson
        url = String((parsed as any)?.resultUrls?.[0] || (parsed as any)?.video_url || (parsed as any)?.url || '')
      } catch { /* resultJson rusak: coba field cadangan di bawah */ }
    }
    if (!url) {
      url = String(
        (Array.isArray(d.resultUrls) ? d.resultUrls[0] : '') || d.videoUrl || d.video_url || d.output?.video_url || '',
      )
    }
    return url ? { keadaan: 'selesai', resultUrl: url } : { keadaan: 'sementara' }
  }
  if (keadaan === 'failed') {
    const pesan = [d.failMsg, d.error, d.msg]
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean)[0]
    return { keadaan: 'gagal', error: `Kie AI: ${pesan || 'job gagal'}` }
  }
  if (keadaan === 'running') return { keadaan: 'berjalan' }
  return { keadaan: 'sementara' }
}

/**
 * Poll satu task Kie AI lewat token pool pembuat task (afinitas DB, pola
 * checkKieTask sweeper) — token lain tidak mengenal task ini. Tanpa
 * kandidat token = tidak-tersedia (bukan vonis gagal, tidak ada refund).
 */
export async function pollKieJob(jobId: string, fetchFn: typeof fetch = fetch): Promise<PollHasil> {
  const tokenId = kieTaskTokenId(jobId)
  const cand = (tokenId !== null ? kiePoolTokenById(tokenId, { allowUnusable: true }) : null)
    ?? kiePoolCandidates()[0] ?? null
  if (!cand) return { keadaan: 'tidak-tersedia' }
  try {
    const res = await kieUpstreamFetch(cand.kind, cand.token, 'status', {
      taskId: jobId,
      fetchImpl: fetchFn,
      signal: AbortSignal.timeout(POLL_TIMEOUT_POSBOT_MS),
    })
    if (res.status === 404) return { keadaan: 'tidak-ditemukan' }
    if (res.status === 401 || res.status === 403) return { keadaan: 'tidak-tersedia' }
    if (res.status === 429 || res.status >= 500) return { keadaan: 'sementara' }
    if (!res.ok) return { keadaan: 'sementara' }
    const data: any = await res.json().catch(() => null)
    const code = kieBodyCode(data)
    if (code === 404) return { keadaan: 'tidak-ditemukan' }
    if (code !== null && code !== 200) return { keadaan: 'sementara' }
    return petakanStatusKie(data)
  } catch {
    return { keadaan: 'sementara' }
  }
}

async function pollUpstream(job: GenerationJobRow, fetchFn: typeof fetch): Promise<PollHasil> {
  if (job.provider === 'nexabot') return pollNexabotJob(job.job_id, fetchFn)
  if (job.provider === 'posbot') return pollPosbotJob(job.job_id, fetchFn)
  if (job.provider === 'dirghi') return pollDirghiJob(job.job_id, fetchFn)
  if (job.provider === 'universeai') return pollUniverseAiJobKandidat(job, fetchFn)
  if (job.provider === 'seavi') return pollSeaviJob(job.job_id, fetchFn)
  if (job.provider === 'kie') return pollKieJob(job.job_id, fetchFn)
  return { keadaan: 'sementara' }
}

/**
 * Job yang boleh dipoll worker tick ini: kunci server, masih hidup
 * (pending/processing, <24 jam), belum dimatikan polling-nya, dan TIDAK
 * sedang dipegang tab yang masih hidup — aturan klaim yang sama dengan
 * GET /api/generation-jobs (grace 90 detik untuk pending, TTL klaim
 * 30 menit untuk processing). Poll ganda dengan tab yang masih hidup
 * tetap aman (baca read-only; transisi terminal dijaga transaksi),
 * aturan ini hanya mengurangi panggilan upstream yang sia-sia.
 */
export function pilihJobUntukPoll(now = Date.now()): GenerationJobRow[] {
  return db
    .prepare(
      `SELECT * FROM generation_job
       WHERE status IN ('pending', 'processing')
         AND credential_source = 'server'
         AND server_poll = 1
         AND provider IN ('nexabot', 'posbot', 'dirghi', 'universeai', 'seavi', 'kie')
         AND updated_at > ?
         AND (
           (status = 'pending' AND updated_at <= ?)
           OR (status = 'processing' AND updated_at < ?)
         )
       ORDER BY updated_at ASC
       LIMIT ?`,
    )
    .all(now - RESUME_MAX_AGE_MS, now - TRACK_GRACE_MS, now - CLAIM_TTL_MS, MAX_JOB_PER_TICK) as GenerationJobRow[]
}

/** Dependensi finalisasi hasil NexaBot — bisa diganti stub di test. */
export interface FinalizeDeps {
  /** Unduh hasil Omni (session cookie); null bila upstream menolak. */
  unduhOmni: (jobId: string) => Promise<Response | null>
  /** Unduh hasil Veo 3.1 (session cookie); null bila upstream menolak. */
  unduhVeo: (jobId: string) => Promise<Response | null>
  bersihkan: (buf: Buffer, contentType: string, sumber: 'omni' | 'veo') => Promise<CleanVideoResult>
  simpan: (buf: Buffer, ext: string, mimeType: string) => Promise<string>
}

const MAKS_HASIL_BYTES = 200 * 1024 * 1024

async function bacaHasilTerbatas(res: Response): Promise<Buffer> {
  if (!res.body) throw new Error('ARKX Nxbot tidak mengirim data')
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAKS_HASIL_BYTES) {
      await reader.cancel().catch(() => {})
      throw new Error('Hasil video terlalu besar untuk disimpan (maks 200 MB)')
    }
    chunks.push(Buffer.from(value))
  }
  if (total === 0) throw new Error('Hasil video kosong')
  return Buffer.concat(chunks)
}

async function simpanHasilDefault(buf: Buffer, ext: string, mimeType: string): Promise<string> {
  const stored = await storeMedia(buf, { ext, mimeType, prefix: 'queue' })
  return stored.cdnUrl ?? `${DISK_FILE_BASE}/${stored.key}`
}

export const finalizeDepsDefault: FinalizeDeps = {
  // accountId '' = tidak ada afinitas yang disimpan di baris job; helper
  // mencoba kandidat cookie pool secara berurutan sampai satu diterima.
  unduhOmni: (jobId) => fetchNexabotOmniDownloadSession(jobId, ''),
  unduhVeo: (jobId) => fetchNexabotVeoDownloadSession(jobId, ''),
  // Hanya Omni Flash 1.2 yang ber-watermark: remover khusus Gemini.
  // Veo bersih dari upstream — simpan langsung tanpa pembersihan.
  bersihkan: (buf, contentType, sumber) => sumber === 'omni'
    ? cleanVideoIfVideo(buf, contentType, 'mp4', { bergerak: true, geminiKhusus: true })
    : Promise.resolve({ buffer: buf, applied: false, via: 'none' as const, reason: 'tidak-perlu: model tanpa watermark' }),
  simpan: simpanHasilDefault,
}

/**
 * Finalisasi server hasil NexaBot yang selesai: unduh lewat session cookie
 * (Omni dulu, Veo bila Omni menolak) -> bersihkan watermark -> simpan
 * permanen. Kembalikan URL tersimpan, atau null bila semua percobaan gagal
 * (pemanggil memakai perilaku lama: done + resume klien menyimpan).
 * Kegagalan di sini TIDAK boleh menggagalkan job yang sudah selesai —
 * video upstream tetap bisa diambil klien lewat saveNexabotResult.
 */
export async function finalisasiHasilNexabot(
  jobId: string,
  deps: FinalizeDeps = finalizeDepsDefault,
): Promise<string | null> {
  const resOmni = await deps.unduhOmni(jobId)
  const res = resOmni ?? (await deps.unduhVeo(jobId))
  if (!res) return null
  const contentType = res.headers.get('content-type') || 'video/mp4'
  const mentah = await bacaHasilTerbatas(res)
  const bersih = await deps.bersihkan(mentah, contentType, resOmni ? 'omni' : 'veo')
  const ext = bersih.applied ? 'mp4' : contentType.includes('webm') ? 'webm' : 'mp4'
  const mime = bersih.applied ? 'video/mp4' : contentType.split(';')[0].trim() || 'video/mp4'
  const url = await deps.simpan(bersih.buffer, ext, mime)
  console.log(
    `[queue-worker] ${jobId} difinalisasi server: watermark ${bersih.via}` +
    (bersih.applied ? '' : ` (tidak dibersihkan${bersih.reason ? `: ${String(bersih.reason).slice(0, 120)}` : ''})`),
  )
  return url
}

/**
 * Terapkan transisi terminal + buat notifikasi dalam SATU transaksi:
 * klaim baris dulu (UPDATE dengan guard status), lalu klaim
 * `notified_at`, lalu insert notifikasi. Kalau ada langkah gagal,
 * transaksi batal — tidak ada notifikasi tanpa perubahan status,
 * dan tidak ada notifikasi ganda.
 */
function terapkanTerminal(
  job: GenerationJobRow,
  status: 'done' | 'failed',
  resultUrl: string | null,
  error: string,
): boolean {
  const now = Date.now()
  return db.transaction(() => {
    const ubah = db
      .prepare(
        `UPDATE generation_job
         SET status = ?, result_url = ?, last_error = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('done', 'failed')`,
      )
      .run(status, resultUrl ?? job.result_url, error.slice(0, 300), now, job.id)
    if (ubah.changes === 0) return false
    // Hasil refund diperiksa sebelum pesan terminal mengklaim apa pun:
    // klaim "saldo dikembalikan" hanya ditambahkan/dibiarkan bila refund
    // terbukti (baru terjadi atau sudah terjadi sebelumnya).
    let refundTerbukti: boolean | null = null
    if (job.provider === 'dirghi' && status === 'failed') {
      const owner = db.prepare('SELECT usage_id FROM dirghi_task_owner WHERE task_id = ?').get(job.job_id) as { usage_id?: number } | undefined
      const hasil = autoRefundUsage('dirghi_usage', 'dirghi_balance', owner?.usage_id)
      refundTerbukti = hasil.status === 'refunded' || hasil.status === 'already_refunded'
    }
    if (job.provider === 'universeai' && status === 'failed') {
      const owner = db.prepare('SELECT usage_id FROM universeai_task_owner WHERE task_id = ?').get(job.job_id) as { usage_id?: number } | undefined
      const hasil = autoRefundUsage('universeai_usage', 'universeai_balance', owner?.usage_id)
      refundTerbukti = hasil.status === 'refunded' || hasil.status === 'already_refunded'
    }
    // P0-10: refund otomatis juga untuk ARKX Nxbot/ARKX PSbot kunci-server yang gagal
    // terminal saat dipoll worker (sebelumnya hanya jalur resume klien yang
    // mengembalikannya — dan jalur itu kini DITOLAK gate refund bila tiketnya
    // sudah consumed, jadi worker HARUS mengembalikan di sini). Tautan
    // usage↔job ditulis relay di tiket saat submit diterima upstream
    // (pola yang sama seperti dirghi_task_owner). Tanpa pasangan → no-op.
    if (job.provider === 'nexabot' && status === 'failed') {
      const ticket = db.prepare('SELECT usage_id FROM nexabot_charge_ticket WHERE job_id = ?').get(job.job_id) as { usage_id?: number } | undefined
      // Sadar-sumber: usage NexaVids yang dibayar Premium Credit kembali
      // sebagai kredit ke lot asalnya, bukan Rupiah.
      const hasil = refundNexabotUsageId(ticket?.usage_id)
      if (hasil.refunded === 1) {
        refundTerbukti = true
      } else if (ticket?.usage_id) {
        // refunded=0 bisa berarti sudah direfund jalur lain (klaim sah)
        // atau usage hilang — bedakan dari barisnya, bukan asumsi.
        const usage = db.prepare('SELECT status, refund_credited_at FROM nexabot_usage WHERE id = ?').get(ticket.usage_id) as { status: string; refund_credited_at: string | null } | undefined
        refundTerbukti = usage?.status === 'refunded' && !!usage.refund_credited_at
      } else {
        refundTerbukti = false
      }
    }
    if (job.provider === 'posbot' && status === 'failed') {
      const ticket = db.prepare("SELECT usage_id FROM provider_charge_ticket WHERE provider = 'posbot' AND last_job_id = ?").get(job.job_id) as { usage_id?: number } | undefined
      const hasil = autoRefundUsage('posbot_usage', 'posbot_balance', ticket?.usage_id)
      refundTerbukti = hasil.status === 'refunded' || hasil.status === 'already_refunded'
    }
    // Watcher generik Seavi/Kie: pasangan usage↔job dari provider_job_owner
    // (ditulis relay saat submit diterima). Refund idempoten dengan jalur
    // browser/sweeper — yang pertama menang, sisanya already_refunded.
    // Job admin tanpa usage_id: refundTerbukti tetap null (tidak ada
    // potongan, pesan terminal tidak mengklaim apa pun soal saldo).
    if ((job.provider === 'seavi' || job.provider === 'kie') && status === 'failed') {
      const { usageId, hasil } = refundProviderJobOwnerUsage(job.provider, job.job_id)
      if (usageId != null || hasil) {
        refundTerbukti = hasil?.status === 'refunded' || hasil?.status === 'already_refunded'
      }
    }
    let errorAkhir = error
    if (status === 'failed' && refundTerbukti !== null) {
      const mengklaimRefund = /saldo[^.]*?(direfund|dikembalikan)/i.test(errorAkhir)
      if (refundTerbukti && !mengklaimRefund) {
        errorAkhir = `${errorAkhir.replace(/[\s.]+$/, '')} — saldo dikembalikan otomatis.`
      } else if (!refundTerbukti && mengklaimRefund) {
        errorAkhir = `${errorAkhir.replace(/[\s.]+$/, '')} Catatan: saldo belum bisa dikembalikan otomatis — hubungi admin.`
      }
      if (errorAkhir !== error) {
        db.prepare('UPDATE generation_job SET last_error = ? WHERE id = ?').run(errorAkhir.slice(0, 300), job.id)
      }
    }
    const klaim = db
      .prepare(`UPDATE generation_job SET notified_at = ? WHERE id = ? AND notified_at IS NULL`)
      .run(now, job.id)
    if (klaim.changes === 0) return true
    buatNotifikasiJob({ ...job, status, result_url: resultUrl ?? job.result_url, last_error: errorAkhir })
    return true
  })()
}

/** 404 beruntun: naikkan miss; di batas, matikan polling server untuk job ini. */
function catatMiss(job: GenerationJobRow): void {
  const miss = job.poll_misses + 1
  const masihBoleh = miss < MAX_POLL_MISSES ? 1 : 0
  db.prepare(`UPDATE generation_job SET poll_misses = ?, server_poll = ? WHERE id = ?`).run(
    miss,
    masihBoleh,
    job.id,
  )
  if (!masihBoleh) {
    console.log(
      `[queue-worker] ${job.provider}:${job.job_id} — upstream tidak mengenal job ini (${miss}x 404), polling server dihentikan; resume klien tetap bisa mencoba.`,
    )
  }
}

/** Poll sukses (masih berjalan): reset hitungan miss. */
function resetMiss(job: GenerationJobRow): void {
  if (job.poll_misses > 0) {
    db.prepare(`UPDATE generation_job SET poll_misses = 0 WHERE id = ?`).run(job.id)
  }
}

/**
 * Buat notifikasi untuk job yang SUDAH dilaporkan selesai/gagal oleh klien
 * (PATCH /api/generation-jobs) tapi belum diberitahu. Ini jalur untuk
 * job berkunci pribadi yang tidak bisa dipoll worker. Idempoten:
 * klaim `notified_at` dulu, baru insert — dijalankan dua kali pun hanya
 * satu notifikasi yang dibuat.
 */
export function beritahuTransisiKlien(): number {
  const rows = db
    .prepare(
      `SELECT * FROM generation_job
       WHERE status IN ('done', 'failed') AND notified_at IS NULL
       ORDER BY updated_at ASC LIMIT 50`,
    )
    .all() as GenerationJobRow[]
  let dibuat = 0
  for (const row of rows) {
    try {
      db.transaction(() => {
        const klaim = db
          .prepare(`UPDATE generation_job SET notified_at = ? WHERE id = ? AND notified_at IS NULL`)
          .run(Date.now(), row.id)
        if (klaim.changes === 0) return
        buatNotifikasiJob(row)
        dibuat += 1
      })()
    } catch (err) {
      console.error('[queue-worker] gagal membuat notifikasi job', row.id, (err as Error)?.message || err)
    }
  }
  return dibuat
}

/**
 * Tutup job yang menggantung melewati batas waktu: tandai failed (transaksi
 * `terapkanTerminal` sekaligus me-refund saldo yang terpotong) + notifikasi.
 * Idempoten: job yang sudah failed/done tidak ikut.
 */
export function sweepTimedOutJobs(now = Date.now()): number {
  const rows = db
    .prepare(
      `SELECT * FROM generation_job
       WHERE status IN ('pending', 'processing') AND created_at < ?
       ORDER BY created_at ASC LIMIT 50`,
    )
    .all(now - JOB_TIMEOUT_MS) as GenerationJobRow[]
  let n = 0
  for (const job of rows) {
    try {
      if (terapkanTerminal(job, 'failed', null, 'Timeout: job tidak selesai dalam batas waktu.')) n += 1
    } catch (err) {
      console.error('[queue-worker] gagal menutup job timeout', job.provider, job.job_id, (err as Error)?.message || err)
    }
  }
  if (n > 0) console.warn(`[queue-worker] ${n} job melewati batas waktu -> failed + refund`)
  return n
}

export interface TickRingkasan {
  dipoll: number
  selesai: number
  gagal: number
  diberitahu: number
  dilewati: number
}

let terakhirPrune = 0

/** Satu putaran worker. `fetchFn` bisa diganti stub di test;
 *  `finalizeDeps` hanya dipakai test finalisasi NexaBot. */
export async function jalankanTickSekali(
  fetchFn: typeof fetch = fetch,
  finalizeDeps: FinalizeDeps = finalizeDepsDefault,
): Promise<TickRingkasan> {
  const ringkasan: TickRingkasan = { dipoll: 0, selesai: 0, gagal: 0, diberitahu: 0, dilewati: 0 }

  // Bersihkan notifikasi lama (maks 1x/jam).
  try {
    const now = Date.now()
    if (now - terakhirPrune >= PRUNE_INTERVAL_MS) {
      terakhirPrune = now
      const dibuang = pruneOldNotifications(30)
      if (dibuang > 0) console.log(`[queue-worker] bersihkan ${dibuang} notifikasi lama`)
    }
  } catch (err) {
    console.error('[queue-worker] prune notifikasi gagal:', (err as Error)?.message || err)
  }

  // Jalur 3: job yang menggantung melewati batas waktu.
  try {
    sweepTimedOutJobs()
  } catch (err) {
    console.error('[queue-worker] sweep timeout gagal:', (err as Error)?.message || err)
  }

  // Jalur 2: transisi yang dilaporkan klien.
  try {
    ringkasan.diberitahu += beritahuTransisiKlien()
  } catch (err) {
    console.error('[queue-worker] beritahu transisi klien gagal:', (err as Error)?.message || err)
  }

  // Jalur 1: poll upstream untuk job berkunci server.
  const jobs = pilihJobUntukPoll()
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]
    ringkasan.dipoll += 1
    let hasil: PollHasil
    try {
      hasil = await pollUpstream(job, fetchFn)
    } catch (err) {
      console.error('[queue-worker] poll gagal:', job.provider, job.job_id, (err as Error)?.message || err)
      hasil = { keadaan: 'sementara' }
    }
    try {
      if (hasil.keadaan === 'selesai') {
        // NexaBot kunci-server: finalisasi PENUH di server seperti bulk
        // Affiliate (unduh session -> bersih watermark -> simpan), supaya
        // hasil `done` langsung file final bersih — bukan menunggu client
        // resume. Gagal finalisasi -> URL apa adanya (perilaku lama).
        let urlFinal: string | null = hasil.resultUrl ?? null
        if (job.provider === 'nexabot') {
          try {
            const urlTersimpan = await finalisasiHasilNexabot(job.job_id, finalizeDeps)
            if (urlTersimpan) urlFinal = urlTersimpan
          } catch (err) {
            console.warn(
              `[queue-worker] finalisasi ${job.job_id} gagal — done dengan URL apa adanya, resume klien tetap bisa menyimpan:`,
              (err as Error)?.message || err,
            )
          }
        }
        if (terapkanTerminal(job, 'done', urlFinal, '')) {
          ringkasan.selesai += 1
          try {
            const u = db.prepare('SELECT id, cost FROM nexabot_usage WHERE batch_id = ? ORDER BY id DESC LIMIT 1').get(job.job_id) as { id: number; cost: number } | undefined
            // ARKX Studio: label model + trx dari owner/usage-nya sendiri
            // (kolom model generation_job kosong untuk provider ini).
            let trxId = u ? `AM-${u.id}` : `AM-${job.id}`
            let modelLabel = job.model && job.model !== job.provider ? job.model : job.provider
            let hargaLabel = u ? (u.cost > 0 ? `Rp ${u.cost.toLocaleString('id-ID')}` : 'Paket Unlimited (Rp0)') : 'Sesuai saldo/paket'
            if (job.provider === 'universeai') {
              const owner = db.prepare('SELECT usage_id FROM universeai_task_owner WHERE task_id = ?').get(job.job_id) as { usage_id?: number | null } | undefined
              const usage = owner?.usage_id != null
                ? db.prepare('SELECT id, cost FROM universeai_usage WHERE id = ?').get(owner.usage_id) as { id: number; cost: number } | undefined
                : undefined
              const notifRow = db.prepare("SELECT model FROM generate_notified WHERE provider = 'universeai' AND job_id = ?").get(job.job_id) as { model?: string } | undefined
              if (usage) trxId = `AM-${usage.id}`
              modelLabel = notifRow?.model || 'ARKX Studio'
              if (usage) hargaLabel = usage.cost > 0 ? `Rp ${usage.cost.toLocaleString('id-ID')}` : 'Sesuai saldo/paket'
            }
            if (job.provider === 'seavi' || job.provider === 'kie') {
              // Watcher generik: trx + harga dari usage pemilik job.
              // Seavi ditagih token, Kie Rupiah — labelnya mengikuti satuan.
              const owner = db.prepare('SELECT usage_id FROM provider_job_owner WHERE provider = ? AND job_id = ?').get(job.provider, job.job_id) as { usage_id?: number | null } | undefined
              const tabelUsage = job.provider === 'seavi' ? 'seavi_usage' : 'kie_usage'
              const usage = owner?.usage_id != null
                ? db.prepare(`SELECT id, cost, model FROM ${tabelUsage} WHERE id = ?`).get(owner.usage_id) as { id: number; cost: number; model?: string } | undefined
                : undefined
              if (usage) {
                trxId = `AM-${usage.id}`
                if (usage.model) modelLabel = usage.model
                hargaLabel = usage.cost > 0
                  ? job.provider === 'seavi'
                    ? `${usage.cost.toLocaleString('id-ID')} token`
                    : `Rp ${usage.cost.toLocaleString('id-ID')}`
                  : 'Sesuai saldo/paket'
              } else {
                modelLabel = job.model && job.model !== job.provider
                  ? job.model
                  : job.provider === 'seavi' ? 'ARKX SV labs' : 'Kie AI'
              }
            }
            alertGenerateBerhasil({
              userId: job.user_id,
              trxId,
              model: modelLabel,
              hargaLabel,
            })
          } catch { /* notifikasi tidak boleh menggagalkan worker */ }
        }
      } else if (hasil.keadaan === 'gagal') {
        if (terapkanTerminal(job, 'failed', null, hasil.error || '')) ringkasan.gagal += 1
      } else if (hasil.keadaan === 'tidak-ditemukan') {
        catatMiss(job)
        ringkasan.dilewati += 1
      } else if (hasil.keadaan === 'tidak-tersedia') {
        ringkasan.dilewati += 1
      } else {
        // 'berjalan' / 'sementara' — belum ada keputusan; reset miss kalau
        // upstream menjawab (bukan 404).
        if (hasil.keadaan === 'berjalan') resetMiss(job)
      }
    } catch (err) {
      console.error('[queue-worker] terapkan hasil gagal:', job.provider, job.job_id, (err as Error)?.message || err)
    }
    if (i < jobs.length - 1) await sleep(ANTAR_JOB_MS)
  }
  return ringkasan
}

/** Gerbang env: default aktif di production, bisa dipaksa/dimatikan manual. */
export function queueWorkerEnabled(): boolean {
  const raw = (process.env.QUEUE_WORKER ?? '').trim().toLowerCase()
  if (raw) return !['0', 'false', 'off', 'no'].includes(raw)
  return process.env.NODE_ENV === 'production'
}

export function queueWorkerIntervalMs(): number {
  const raw = Number(process.env.QUEUE_WORKER_INTERVAL_MS)
  if (Number.isFinite(raw) && raw >= 5_000) return Math.floor(raw)
  return TICK_MS_DEFAULT
}

let schedulerStarted = false
let sedangBerjalan = false

/**
 * Scheduler in-process — pola yang sama dengan startRunningHubDailyClaimScheduler:
 * guard sekali-jalan, jeda awal supaya boot tidak langsung dihujani request
 * upstream, interval .unref() supaya tidak menahan proses, dan tick yang
 * tumpang-tindih dilewati (bukan diantre).
 */
export function startQueueWorker(): void {
  if (schedulerStarted) return
  schedulerStarted = true
  if (!queueWorkerEnabled()) {
    console.log(
      '[queue-worker] scheduler dimatikan (aktif otomatis di production; set QUEUE_WORKER=1 untuk memaksa).',
    )
    return
  }
  const intervalMs = queueWorkerIntervalMs()
  const tick = async () => {
    if (sedangBerjalan) return
    sedangBerjalan = true
    try {
      const hasil = await jalankanTickSekali()
      if (hasil.dipoll > 0 || hasil.diberitahu > 0) {
        console.log(
          `[queue-worker] tick: ${hasil.dipoll} dipoll, ${hasil.selesai} selesai, ${hasil.gagal} gagal, ${hasil.diberitahu} diberitahu`,
        )
      }
    } catch (err) {
      console.error('[queue-worker] tick gagal:', (err as Error)?.message || err)
    } finally {
      sedangBerjalan = false
    }
  }
  // Jeda awal supaya boot server tidak langsung dihujani request upstream.
  setTimeout(() => { void tick() }, 15_000).unref()
  setInterval(() => { void tick() }, intervalMs).unref()
  console.log(`[queue-worker] scheduler aktif — cek tiap ${Math.round(intervalMs / 1000)} detik.`)
}
