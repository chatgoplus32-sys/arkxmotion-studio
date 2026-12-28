// Penanganan gateway timeout (502/503/504 HTML) submit Premium Beta.
//
// Insiden live 28 Des 2026: upstream membalas 504 berupa halaman HTML
// Cloudflare, relay meneruskannya mentah, user melihat HTML. Selain itu
// 504 saat submit ambigu: job bisa sudah terbentuk di upstream walau
// responsnya hilang. Retry membabi buta = job/kredit ganda; menyerah =
// member gagal padahal transient. Jalan aman: rekonsiliasi dulu ke
// daftar job upstream (GET /api/v1/premium/jobs) — job yang cocok
// diadopsi, retry hanya bila terbukti tidak ada job baru.

/** Body upstream bukan JSON (HTML gateway dll) -> pesan manusia bersih. */
export function pesanGatewayBersih(status: number): string {
  if (status === 504 || status === 502 || status === 503) {
    return 'Server penyedia sedang sibuk/timeout sesaat — generate dicoba ulang otomatis, saldo tidak terpotong dua kali.'
  }
  if (status === 400 || status === 422) return 'Permintaan ditolak penyedia — periksa prompt, durasi, rasio, dan media lalu coba lagi. Saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
  if (status === 401 || status === 403) return 'Akses penyedia ditolak — hubungi admin. Saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
  if (status === 402) return 'Premium Credit penyedia tidak cukup — hubungi admin. Saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
  if (status === 404) return 'Job/model tidak ditemukan di penyedia — coba lagi. Saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
  if (status === 409) return 'Hasil belum siap diunduh — tunggu job selesai lalu coba lagi.'
  if (status === 429) return 'Penyedia sedang penuh (rate limit) — generate diantrekan dan dicoba ulang otomatis.'
  if (status >= 500) return 'Server penyedia bermasalah sesaat — coba lagi, saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
  return `Penyedia menolak permintaan (HTTP ${status}) — coba lagi, saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.`
}

/**
 * Pesan error upstream JSON dibersihkan: teks teknis/HTML/terlalu panjang
 * diganti pesan per status; detail validasi pendek yang aman dipertahankan
 * supaya member tahu yang harus diperbaiki.
 */
export function pesanErrorUpstreamBersih(status: number, text: string): string {
  let pesan = ''
  try {
    const parsed = JSON.parse(text)
    pesan = String(parsed?.error || parsed?.message || '')
  } catch { /* bukan JSON */ }
  const aman = pesan && pesan.length <= 240 && !/[<>]/.test(pesan)
    && !/traceback|stack|exception|undefined|null|NaN|ECONN|fetch failed/i.test(pesan)
  if (status === 400 || status === 422) return aman ? pesan : pesanGatewayBersih(status)
  return pesanGatewayBersih(status)
}

/** true bila body bukan JSON valid (HTML/teks gateway). */
export function bodyBukanJson(text: string): boolean {
  const t = String(text || '').trim()
  if (!t) return true
  try {
    JSON.parse(t)
    return false
  } catch {
    return true
  }
}

export interface JobUpstreamRingkas {
  jobId: string
  model: string
  mode: string
  status: string
  createdAtMs: number | null
}

/** Petakan respons daftar job upstream (bentuk docs) ke ringkasan. */
export function petakanDaftarJobUpstream(text: string): JobUpstreamRingkas[] {
  try {
    const data = JSON.parse(text)
    const jobs = Array.isArray(data?.jobs) ? data.jobs : Array.isArray(data) ? data : []
    return jobs.map((j: any) => {
      const mentah = j?.created_at ?? j?.createdAt ?? null
      let ms: number | null = null
      if (typeof mentah === 'number') ms = mentah > 1e12 ? mentah : mentah * 1000
      else if (typeof mentah === 'string') {
        const p = Date.parse(mentah)
        ms = Number.isFinite(p) ? p : null
      }
      return {
        jobId: String(j?.job_id ?? j?.id ?? ''),
        model: String(j?.model ?? ''),
        mode: String(j?.mode ?? ''),
        status: String(j?.status ?? '').toLowerCase(),
        createdAtMs: ms,
      }
    }).filter((j: JobUpstreamRingkas) => j.jobId)
  } catch {
    return []
  }
}

/**
 * Job hasil submit yang responsnya hilang: model+mode sama, lahir sesudah
 * submit dimulai (toleransi jam 10 dtk), belum tercatat di server kita
 * (bukan job member lain yang sudah kita kenal), dan tidak gagal terminal.
 * Ambil yang paling awal sesudah submit supaya adopsi deterministik.
 */
export function cariJobRekonsiliasi(
  jobs: JobUpstreamRingkas[],
  opts: { model: string; mode: string; submitMulaiMs: number; jobDikenal: Set<string> },
): JobUpstreamRingkas | null {
  const kandidat = jobs
    .filter((j) => j.model === opts.model && j.mode === opts.mode)
    .filter((j) => !opts.jobDikenal.has(j.jobId))
    .filter((j) => j.status !== 'failed' && j.status !== 'error')
    .filter((j) => j.createdAtMs === null || j.createdAtMs >= opts.submitMulaiMs - 10_000)
    .sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0))
  return kandidat[0] ?? null
}
