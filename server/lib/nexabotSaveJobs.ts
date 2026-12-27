/**
 * Antrean job simpan hasil ARKX Nxbot di latar belakang.
 *
 * Latar (insiden 27 Des 2026): POST /save mengunduh hasil, membersihkan
 * watermark (FFmpeg per frame, bisa >3 menit untuk video 15 detik), lalu
 * menyimpan ke CDN — semuanya sinkron di dalam satu request HTTP. Cloudflare
 * memutus request yang tidak menerima respons dalam ~100 detik dengan
 * HTTP 524, padahal server masih bekerja; klien lalu jatuh ke fallback
 * unduh+unggah dan pekerjaan server terbuang.
 *
 * Perbaikannya: POST /save hanya mendaftarkan job di sini dan langsung
 * menjawab 202 + save_id; klien polling GET /save-status/:id sampai selesai.
 * Tidak ada request yang menggantung selama pembersihan, jadi batas
 * Cloudflare tidak lagi relevan berapa pun lama FFmpeg bekerja.
 *
 * Sifat yang dijaga:
 * - Idempoten per `key` (user + job upstream + parameter simpan): POST ulang
 *   saat job antre/berjalan/selesai mengembalikan job yang sama, bukan
 *   membersihkan & menyimpan dua kali. Job gagal boleh dicoba lagi.
 * - Terikat pemilik: status hanya bisa dibaca user yang mendaftarkannya.
 * - Konkurensi dibatasi: FFmpeg pembersih berat, antrean FIFO mencegah
 *   belasan proses encode berebut CPU sampai semuanya lambat.
 * - Hasil disimpan terbatas (TTL) hanya untuk diambil polling; sesudah itu
 *   dibuang. Registry ini sengaja di memori: restart server menghilangkan
 *   status, dan klien yang menerima 404 mendaftarkan ulang simpan-nya
 *   (hasil upstream masih bisa diunduh, jadi aman diulang).
 */
import { randomUUID } from 'node:crypto'

export interface HasilJobSimpan {
  status: number
  body: Record<string, unknown>
}

export type StatusJobSimpan = 'queued' | 'running' | 'done' | 'failed'

export interface JobSimpanSnapshot {
  id: string
  userId: number
  status: StatusJobSimpan
  createdAt: number
  updatedAt: number
  /** Tahap berjalan (antre/unduh/bersih-watermark/simpan-cdn) untuk UI. */
  stage?: string
  result?: HasilJobSimpan
}

interface EntriJobSimpan extends JobSimpanSnapshot {
  key: string
  /** Dibuang begitu job selesai: closure-nya memegang kredensial upstream. */
  run?: () => Promise<HasilJobSimpan>
}

export interface OpsiRegistryJobSimpan {
  /** Maks job berjalan bersamaan (default 2). */
  maxConcurrent?: number
  /** Berapa lama hasil selesai/gagal disimpan untuk polling (default 30 menit). */
  ttlMs?: number
  /** Batas total job yang diingat; job baru di atas ini ditolak (default 200). */
  maxEntries?: number
  now?: () => number
  idFactory?: () => string
}

export interface RegistryJobSimpan {
  start(input: {
    key: string
    userId: number
    run: () => Promise<HasilJobSimpan>
  }): { job: JobSimpanSnapshot; created: boolean }
  get(id: string, userId: number): JobSimpanSnapshot | null
  /** Catat tahap berjalan job dengan key idempoten ini (untuk polling UI). */
  setStageByKey(key: string, stage: string): void
}

const TTL_DEFAULT_MS = 30 * 60 * 1000

export function createNexabotSaveJobRegistry(
  opts: OpsiRegistryJobSimpan = {},
): RegistryJobSimpan {
  const maxConcurrent = Math.max(1, Math.floor(opts.maxConcurrent ?? 2))
  const ttlMs = opts.ttlMs ?? TTL_DEFAULT_MS
  const maxEntries = Math.max(1, Math.floor(opts.maxEntries ?? 200))
  const now = opts.now ?? Date.now
  const idFactory = opts.idFactory ?? randomUUID

  const byId = new Map<string, EntriJobSimpan>()
  const byKey = new Map<string, string>()
  const antrean: string[] = []
  let berjalan = 0

  const snapshot = (e: EntriJobSimpan): JobSimpanSnapshot => ({
    id: e.id,
    userId: e.userId,
    status: e.status,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    ...(e.stage ? { stage: e.stage } : {}),
    ...(e.result ? { result: e.result } : {}),
  })

  function buangKedaluwarsa(): void {
    const batas = now() - ttlMs
    for (const e of [...byId.values()]) {
      if ((e.status === 'done' || e.status === 'failed') && e.updatedAt < batas) {
        byId.delete(e.id)
        if (byKey.get(e.key) === e.id) byKey.delete(e.key)
      }
    }
  }

  function pompa(): void {
    while (berjalan < maxConcurrent && antrean.length > 0) {
      const id = antrean.shift() as string
      const entri = byId.get(id)
      if (!entri || entri.status !== 'queued' || !entri.run) continue
      const run = entri.run
      entri.status = 'running'
      entri.updatedAt = now()
      berjalan++
      void (async () => {
        try {
          const hasil = await run()
          entri.result = hasil
          // Body ok:false (mis. upstream menolak unduhan) adalah kegagalan
          // job: polling menerima error-nya, dan POST berikutnya boleh
          // mencoba lagi alih-alih menerima kegagalan yang sama selamanya.
          entri.status = hasil.body?.ok === true ? 'done' : 'failed'
        } catch (err: any) {
          entri.result = {
            status: 502,
            body: { ok: false, error: err?.message || 'Simpan hasil gagal' },
          }
          entri.status = 'failed'
        } finally {
          entri.run = undefined
          entri.updatedAt = now()
          berjalan--
          pompa()
        }
      })()
    }
  }

  return {
    start({ key, userId, run }) {
      buangKedaluwarsa()
      const idLama = byKey.get(key)
      const lama = idLama ? byId.get(idLama) : undefined
      if (lama && lama.userId === userId && lama.status !== 'failed') {
        return { job: snapshot(lama), created: false }
      }
      if (lama) {
        // Job gagal (atau key dipakai user lain — tidak boleh dibaca/diwarisi):
        // ganti dengan percobaan baru.
        byId.delete(lama.id)
        byKey.delete(key)
      }
      if (byId.size >= maxEntries) {
        throw new Error('Antrean simpan hasil sedang penuh — coba lagi beberapa menit lagi')
      }
      const entri: EntriJobSimpan = {
        id: idFactory(),
        key,
        userId,
        status: 'queued',
        stage: 'antre',
        createdAt: now(),
        updatedAt: now(),
        run,
      }
      byId.set(entri.id, entri)
      byKey.set(key, entri.id)
      antrean.push(entri.id)
      pompa()
      return { job: snapshot(entri), created: true }
    },

    get(id, userId) {
      buangKedaluwarsa()
      const entri = byId.get(id)
      // Pemilik lain = tidak ditemukan: keberadaan job orang lain tidak bocor.
      if (!entri || entri.userId !== userId) return null
      return snapshot(entri)
    },

    setStageByKey(key, stage) {
      const id = byKey.get(key)
      const entri = id ? byId.get(id) : undefined
      if (!entri || entri.status === 'done' || entri.status === 'failed') return
      entri.stage = stage
      entri.updatedAt = now()
    },
  }
}

function konkurensiDariEnv(): number {
  const n = Number(process.env.NEXABOT_SAVE_CONCURRENCY)
  if (!Number.isFinite(n) || n <= 0) return 2
  return Math.min(4, Math.max(1, Math.floor(n)))
}

/** Registry tunggal proses server (satu proses PM2 melayani /save). */
export const nexabotSaveJobs = createNexabotSaveJobRegistry({
  maxConcurrent: konkurensiDariEnv(),
})
