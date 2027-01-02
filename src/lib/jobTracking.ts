// ─── Job generasi yang bertahan setelah tab ditutup ───────────────────────
//
// pollNexabotJob / pollPosbotStatus mencatat jobId ke server begitu polling
// dimulai dan menandainya selesai saat hasil didapat. Saat aplikasi dibuka
// lagi, resumePendingGenerationJobs() mengklaim job yang belum selesai, lalu
// melanjutkan polling dan memasukkan hasilnya ke panel generasi + galeri.
//
// Resume memakai kunci server lewat relay; job yang dulu memakai kunci pribadi
// member akan gagal dengan pesan jelas, bukan hilang diam-diam.
import { useAuthStore } from '@/stores/authStore'
import {
  addResult,
  addResumeFailure,
  dismissResumeFailure,
  GENERATION_PAGE_PATH,
  removeActiveTask,
  startGenerationTask,
  type GenerationPage,
} from '@/lib/backgroundTasks'
import { SERVER_KEY } from '@/lib/providerServerKey'
import { pairPendingCharge, hasResumeCharge, takeResumeCharge, clearResumeCharge } from '@/lib/pendingCharges'

const TRACK_URL = '/api/generation-jobs'
/** Job yang dipoll tab ini — resume tidak boleh mengambil alih. */
const aktif = new Set<string>()

const keyOf = (provider: string, jobId: string) => `${provider}:${jobId}`

function tokenSekarang(): string | null {
  return useAuthStore.getState().token || localStorage.getItem('arkxmotion_token')
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const send = (token: string | null) => fetch(`${TRACK_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })
  const store = useAuthStore.getState()
  let res = await send(tokenSekarang())
  if (res.status === 401 && await store.refresh()) res = await send(tokenSekarang())
  return res
}

/** Halaman generator yang sedang dibuka — jadi label hasil saat resume. */
function halamanSekarang(): GenerationPage | '' {
  const path = typeof window === 'undefined' ? '' : window.location.pathname
  return (Object.keys(GENERATION_PAGE_PATH) as GenerationPage[])
    .find((page) => GENERATION_PAGE_PATH[page] === path) || ''
}

/** Catat job supaya bisa dilanjutkan dari tab/perangkat lain. Best-effort. */
export async function trackGenerationJob(input: {
  provider: 'nexabot' | 'posbot' | 'dirghi' | 'universeai'
  jobId: string
  prompt?: string
  /**
   * Sumber kredensial job ini: 'server' bila polling memakai kunci server
   * lewat relay (worker boleh mem-poll), 'client' bila memakai kunci pribadi
   * member (worker TIDAK PERNAH mem-poll; default 'client' bila diisi
   * sembarangan). Diteruskan ke POST /api/generation-jobs.
   */
  credentialSource?: 'server' | 'client'
}): Promise<void> {
  const key = keyOf(input.provider, input.jobId)
  if (aktif.has(key)) return
  aktif.add(key)
  // Pasangkan potongan saldo yang menunggu jobId ini: kalau tab ditutup sebelum
  // job selesai, jalur resume bisa mengembalikannya bila gagal terminal.
  // Jangan menimpa pasangan yang sudah ada (job ini bisa dipoll ulang).
  if (!hasResumeCharge(input.provider, input.jobId)) {
    pairPendingCharge(input.provider, input.jobId)
  }
  try {
    await apiFetch('', {
      method: 'POST',
      body: JSON.stringify({
        provider: input.provider,
        jobId: input.jobId,
        page: halamanSekarang(),
        prompt: input.prompt || '',
        credentialSource: input.credentialSource || 'client',
      }),
    })
  } catch { /* pencatatan tidak boleh mengganggu generate */ }
}

/** Tandai job selesai (beserta URL hasil) atau gagal. Best-effort. */
export async function finishGenerationJob(input: {
  provider: 'nexabot' | 'posbot' | 'dirghi' | 'universeai'
  jobId: string
  status: 'done' | 'failed' | 'pending'
  resultUrl?: string
  error?: string
}): Promise<void> {
  aktif.delete(keyOf(input.provider, input.jobId))
  // Job selesai → pasangan potongan (kalau ada) tidak lagi diperlukan.
  clearResumeCharge(input.provider, input.jobId)
  try {
    await apiFetch(`/${input.provider}/${input.jobId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: input.status,
        resultUrl: input.resultUrl || '',
        error: input.error || '',
      }),
    })
  } catch { /* status tracking tidak boleh menggagalkan generate */ }
}

/** Ambil hak resume; false bila tab/perangkat lain sudah memegang job ini. */
async function klaim(provider: string, jobId: string): Promise<boolean> {
  try {
    const res = await apiFetch(`/claim/${provider}/${jobId}`, { method: 'POST' })
    if (!res.ok) return false
    return !!(await res.json().catch(() => null))?.claimed
  } catch {
    return false
  }
}

/** Kembalikan saldo potongan yang dipasangkan ke job ini (jalur resume gagal). */
async function refundResumeCharge(provider: string, jobId: string): Promise<void> {
  const isPos = provider === 'posbot'
  const isDirghi = provider === 'dirghi'
  const isUniverseAi = provider === 'universeai'
  const charged = takeResumeCharge(isUniverseAi ? 'universeai' : isDirghi ? 'dirghi' : isPos ? 'posbot' : 'nexabot', jobId)
  if (!charged) return
  const token = tokenSekarang()
  if (!token) return

  // ARKX PSbot /refund mengenal batch_id/model (bukan usage_id); ARKX Nxbot kenal usage_id.
  const body = isPos
    ? charged.batchId ? { batch_id: charged.batchId } : charged.model ? { model: charged.model } : null
    : charged.usageId ? { usage_id: charged.usageId } : charged.batchId ? { batch_id: charged.batchId } : null
  if (!body) return

  try {
    await fetch(isUniverseAi ? '/api/universeai-wallet/refund' : isDirghi ? '/api/dirghi-wallet/refund' : `/api/${isPos ? 'posbot' : 'nexabot'}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  } catch {
    // refund gagal — biarkan; panel resume tetap menampilkan gagal
  }
}

/**
 * Lanjutkan job yang belum selesai setelah aplikasi dibuka lagi. Hasil yang
 * berhasil dilanjutkan masuk ke panel generasi + galeri lewat hook polling/save.
 */
export async function resumePendingGenerationJobs(): Promise<void> {
  if (!tokenSekarang()) return
  let jobs: any[] = []
  try {
    const res = await apiFetch('')
    if (!res.ok) return
    jobs = (await res.json().catch(() => null))?.jobs || []
  } catch { return }

  for (const job of jobs) {
    // Job yang dipantau server (server_poll=1) bukan urusan browser: server
    // yang poll, simpan, dan refund. Browser ikut mem-poll bisa me-refund
    // potongan yang justru sedang dipakai antrean server (kasus nyata
    // 23 Des 2026: extend gagal "Tiket pembayaran sudah tidak berlaku").
    if (Number(job.server_poll) === 1) continue
    // Job Seavi/Kie disemai watcher server dari provider_job_owner dan
    // difinalisasi server (hasil + notifikasi + refund). Browser tidak
    // punya jalur resume untuknya — mengklaimnya di sini hanya membuat
    // barisnya nyangkut 'processing' tanpa ada yang memoll.
    if (job.provider === 'seavi' || job.provider === 'kie') continue
    const key = keyOf(job.provider, job.job_id)
    if (aktif.has(key)) continue
    aktif.add(key)
    const page = (job.page || '') as GenerationPage
    // Panel Aktivitas generasi harus menunjukkan job yang sedang dilanjutkan,
    // bukan hanya hasil akhirnya.
    const taskId = page in GENERATION_PAGE_PATH
      ? startGenerationTask({
          page,
          model: `${job.provider === 'posbot' ? 'ARKX PSbot' : job.provider === 'dirghi' ? 'ARKX Drghi' : job.provider === 'universeai' ? 'ARKX Studio' : 'ARKX Nxbot'} · lanjut`,
          prompt: job.prompt || '',
          provider: job.provider,
        })
      : null
    try {
      if (!await klaim(job.provider, job.job_id)) continue
      if (job.provider === 'nexabot') {
        const { pollNexabotJob, saveNexabotResult } = await import('@/lib/nexabot')
        const auth = { master: true }
        await pollNexabotJob(job.job_id, auth, undefined, { maxTotalMs: 15 * 60 * 1000 })
        // saveNexabotResult sendiri menandai job selesai.
        const saved = await saveNexabotResult(job.job_id, auth, `resume-${job.job_id}.mp4`)
        if (!saved.ok || !saved.url) throw new Error(saved.error || 'Hasil tidak bisa disimpan')
        dismissResumeFailure(job.job_id)
        tambahHasil(job, saved.url)
      } else if (job.provider === 'dirghi') {
        const { pollDirghiStatus } = await import('@/lib/dirghi')
        const { url } = await pollDirghiStatus(job.job_id, { maxTotalMs: 15 * 60 * 1000 })
        dismissResumeFailure(job.job_id)
        tambahHasil(job, url)
      } else if (job.provider === 'universeai') {
        const { pollUniverseAiStatus } = await import('@/lib/universeai')
        const altTaskIds = Array.isArray(job.alt_task_ids)
          ? job.alt_task_ids.map((x: unknown) => String(x)).filter(Boolean)
          : []
        const { url } = await pollUniverseAiStatus(job.job_id, { maxTotalMs: 15 * 60 * 1000, altTaskIds })
        dismissResumeFailure(job.job_id)
        tambahHasil(job, url)
      } else if (job.provider === 'posbot') {
        const { pollPosbotStatus } = await import('@/lib/posbot')
        // Kunci server: relay yang memasang kunci ARKX PSbot milik operator, klien
        // hanya mengirim identitas app (X-App-Token). Tanpa sentinel ini relay
        // menolak dengan 401 "Kunci ARKX PSbot milik server hanya untuk member yang
        // login". pollPosbotStatus sendiri menandai job selesai.
        const { url } = await pollPosbotStatus(SERVER_KEY, job.job_id, { maxTotalMs: 15 * 60 * 1000 })
        dismissResumeFailure(job.job_id)
        tambahHasil(job, url)
      }
    } catch (err: any) {
      const reason = String(err?.message || '')
      // Job yang sudah tidak ditemukan di provider (404 / TTL terhapus) TIDAK
      // bisa dilanjutkan. Tanpa penanganan ini error-nya dianggap non-terminal
      // → job tetap `pending` → di-retry tiap 30 detik → notifikasi "Perlu
      // diulang" muncul terus walaupun tidak ada yang bisa diulang.
      const jobNotFound = /tidak ditemukan|not found|404|job .*hilang/i.test(reason)
      const terminal =
        err?.name === 'NexabotJobFailed' ||
        err?.name === 'PosbotJobFailed' ||
        err?.name === 'DirghiJobFailed' ||
        err?.name === 'UniverseAiJobFailed' ||
        jobNotFound
      const pesan = terminal
        ? (err?.message || 'Job gagal')
        : `Pemantauan terputus; akan dicoba lagi otomatis. ${err?.message || ''}`
      // Job gagal secara terminal → kembalikan potongan yang dipasangkan ke jobId ini.
      if (terminal) await refundResumeCharge(job.provider, job.job_id)
      // Job tidak ditemukan tidak bisa diulang → jangan tampilkan notifikasi
      // "Perlu diulang"; tandai job failed dan buang entri lama bila ada.
      if (jobNotFound) {
        dismissResumeFailure(job.job_id)
      } else {
        addResumeFailure({
          id: job.job_id,
          provider: job.provider,
          page: page in GENERATION_PAGE_PATH ? page : 'video-edit',
          prompt: job.prompt || '',
          error: pesan,
          at: Date.now(),
        })
      }
      await finishGenerationJob({
        // ARKX Studio HARUS dikirim sebagai universeai — sebelumnya jatuh ke
        // nexabot sehingga PATCH 404 dan job nyangkut pending selamanya.
        provider: job.provider === 'posbot' || job.provider === 'dirghi' || job.provider === 'universeai' ? job.provider : 'nexabot',
        jobId: job.job_id,
        status: terminal ? 'failed' : 'pending',
        error: pesan,
      })
    } finally {
      if (taskId) removeActiveTask(taskId)
      aktif.delete(key)
    }
  }
}

export function startGenerationJobRecovery(): () => void {
  let running = false
  const check = async () => {
    if (running || !tokenSekarang()) return
    running = true
    try { await resumePendingGenerationJobs() } finally { running = false }
  }
  void check()
  const timer = window.setInterval(() => { void check() }, 30_000)
  return () => window.clearInterval(timer)
}

function tambahHasil(job: any, url: string) {
  addResult({
    id: job.job_id,
    url,
    prompt: job.prompt || '',
    date: new Date().toISOString(),
    page: (job.page || 'video-edit') as GenerationPage,
    provider: job.provider,
  })
}
