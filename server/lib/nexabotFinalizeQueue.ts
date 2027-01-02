// Antrean finalisasi Nexabot terpisah dari poll orchestrator.
//
// Sebelumnya finalisasi (unduh + bersihkan watermark + simpan, deadline
// 600 detik) di-await di dalam loop poll: satu rantai pollInFlight
// membuat tick berikutnya menunggu finalisasi selesai, sehingga job
// lane lain yang sudah terminal di upstream tidak terdeteksi
// menit-menitan, dan sampai 20 finalisasi (MAX_POLL_PER_TICK) bisa
// jalan paralel memegang buffer hasil masing-masing di worker yang
// cap memorinya 1G (ecosystem.config.cjs).
//
// Antrean ini memisahkan keduanya:
// - poll hanya mendeteksi terminal lalu menitipkan finalisasi ke sini
//   dan langsung bebas memoll lane lain pada tick berikutnya;
// - semaphore global membatasi finalisasi yang benar-benar berjalan
//   bersamaan (maks 3), sisanya antre FIFO di memori sebagai closure
//   ringan — buffer hasil baru diunduh saat slot didapat, bukan saat
//   job terdeteksi selesai;
// - satu job hanya boleh punya satu entri (antre/berjalan): deteksi
//   terminal berulang tidak menggandakan unduh/cleaning/simpan.
import { NexabotAdapterError } from '../../shared/nexabotEndpointAuth.js'

export const MAKS_FINALISASI_PARALEL = 3

interface EntriFinalisasi {
  jobId: number
  tugas: () => Promise<void>
}

export class AntreanFinalisasi {
  private readonly maksParalel: number
  private antre: EntriFinalisasi[] = []
  private berjalan = new Set<number>()
  private penungguKosong: Array<() => void> = []

  constructor(maksParalel: number = MAKS_FINALISASI_PARALEL) {
    this.maksParalel = Math.max(1, Math.trunc(maksParalel) || 1)
  }

  /** true bila job ini sudah antre atau sedang difinalisasi. */
  punya(jobId: number): boolean {
    return this.berjalan.has(jobId) || this.antre.some((e) => e.jobId === jobId)
  }

  get jumlahBerjalan(): number {
    return this.berjalan.size
  }

  get jumlahAntre(): number {
    return this.antre.length
  }

  /**
   * Titipkan finalisasi satu job. Mengembalikan false (tanpa menjalankan
   * apa pun) bila job yang sama sudah antre/berjalan — pemanggil poll
   * tidak boleh mengulang finalisasi yang sama.
   * Kegagalan tugas ditangani tugas itu sendiri (retry/terminal di
   * orchestrator); antrean hanya memastikan slot selalu dilepas.
   */
  titip(jobId: number, tugas: () => Promise<void>): boolean {
    if (this.punya(jobId)) return false
    this.antre.push({ jobId, tugas })
    this.jalankanBerikutnya()
    return true
  }

  /** Selesai bila tidak ada yang antre maupun berjalan (test/shutdown). */
  kosong(): Promise<void> {
    if (this.antre.length === 0 && this.berjalan.size === 0) return Promise.resolve()
    return new Promise((resolve) => this.penungguKosong.push(resolve))
  }

  private jalankanBerikutnya(): void {
    while (this.berjalan.size < this.maksParalel && this.antre.length > 0) {
      const entri = this.antre.shift()!
      this.berjalan.add(entri.jobId)
      void (async () => {
        try {
          await entri.tugas()
        } catch (e) {
          // Tugas finalisasi menangani errornya sendiri; yang sampai
          // sini adalah bug di luar dugaan — log, jangan jatuhkan antrean.
          console.error(`[nexabot-finalisasi] job #${entri.jobId} gagal di luar penanganan:`, e)
        } finally {
          this.berjalan.delete(entri.jobId)
          this.jalankanBerikutnya()
          if (this.antre.length === 0 && this.berjalan.size === 0) {
            const penunggu = this.penungguKosong.splice(0)
            for (const resolve of penunggu) resolve()
          }
        }
      })()
    }
  }
}

/** Semaphore global finalisasi orchestrator (satu per proses worker). */
export const antreanFinalisasiNexabot = new AntreanFinalisasi()

/**
 * Plafon buffer satu hasil finalisasi. Dulu 200MB dan baru diperiksa
 * SESUDAH seluruh body terbaca ke memori; dengan sampai 20 finalisasi
 * paralel itu jauh melewati cap worker 1G. Sekarang finalisasi maks 3
 * paralel (nexabotFinalizeQueue) dan unduhan dibaca streaming dengan
 * plafon ini ditegakkan selama membaca (content-length yang sudah
 * melewati plafon ditolak sebelum body dibaca). Hasil video sah
 * belasan MB; 100MB memberi ruang besar tanpa mengancam memori.
 */
export const MAX_RESULT_BYTES = 100 * 1024 * 1024
/**
 * Baca body unduhan dengan plafon keras selama membaca: content-length
 * yang sudah melewati plafon ditolak sebelum satu byte body dibaca, dan
 * aliran yang melewati plafon di tengah jalan dibatalkan — buffer yang
 * pernah hidup di memori tidak pernah melewati MAX_RESULT_BYTES, bukan
 * baru ketahuan sesudah arrayBuffer() menampung semuanya.
 */
export async function bacaBufferTerbatas(response: Response, maksBytes: number = MAX_RESULT_BYTES): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length')) || 0
  if (contentLength > maksBytes) {
    throw new NexabotAdapterError('Hasil upstream terlalu besar', { status: 413 })
  }
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > maksBytes) throw new NexabotAdapterError('Hasil upstream terlalu besar', { status: 413 })
    return buffer
  }
  const reader = response.body.getReader()
  const potongan: Buffer[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.length) continue
      total += value.length
      if (total > maksBytes) {
        await reader.cancel().catch(() => {})
        throw new NexabotAdapterError('Hasil upstream terlalu besar', { status: 413 })
      }
      potongan.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(potongan, total)
}
