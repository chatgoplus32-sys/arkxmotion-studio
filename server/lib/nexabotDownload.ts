/**
 * Unduh hasil upstream dengan Range paralel bila server mendukungnya.
 *
 * Unduhan satu koneksi dari upstream kadang jauh lebih lambat daripada
 * kapasitas VPS (kasus simpan Omni 15 detik yang tahap [3/3]-nya makan
 * menit-menitan padahal encode lokal hanya hitungan detik). Probe
 * `Range: bytes=0-0` membedakan tiga keadaan tanpa membuang unduhan:
 *   - 206 + total besar  -> unduh 4 potongan paralel, rakit berurutan.
 *   - 200 (Range diabaikan) -> respons probe ADALAH file utuhnya, pakai
 *     langsung sebagai respons penuh (tidak ada request kedua).
 *   - selain itu (error / total kecil) -> kembalikan respons probe apa
 *     adanya / minta pemanggil unduh penuh seperti jalur lama.
 *
 * Kegagalan potongan paralel apa pun jatuh kembali ke unduhan penuh
 * satu koneksi: hasil yang sudah dibayar tidak boleh gagal hanya
 * karena optimasi unduhan.
 */

export interface HasilUnduhParalel {
  /** Buffer lengkap bila unduhan paralel (atau probe 200 yang dibaca
   *  habis di sini) berhasil; null bila pemanggil harus memakai
   *  `response` / unduhan penuh jalur lama. */
  buffer: Buffer | null
  /** Respons yang harus ditangani pemanggil bila buffer null:
   *  probe 200 utuh, atau respons error upstream apa adanya.
   *  Null berarti probe 206 kecil dibuang — unduh penuh saja. */
  response: Response | null
  /** Berapa potongan paralel yang dipakai (0 = bukan paralel). */
  potongan: number
}

export interface OpsiUnduhParalel {
  /** Ambil respons untuk rentang byte inklusif [awal, akhir]. */
  fetchRange: (awal: number, akhir: number) => Promise<Response>
  /** Batas ukuran file yang boleh diterima. */
  maksBytes: number
  /** Di bawah ukuran ini unduhan satu koneksi sudah cukup cepat. */
  minParalelBytes?: number
  /** Jumlah potongan paralel. */
  jumlahPotongan?: number
}

const MIN_PARALEL_DEFAULT = 8 * 1024 * 1024
const POTONGAN_DEFAULT = 4

/** Parse header Content-Range `bytes 0-0/12345` -> total byte, atau null. */
export function totalDariContentRange(header: string | null): number | null {
  const m = /^bytes\s+\d+-\d+\/(\d+)$/.exec(String(header || '').trim())
  if (!m) return null
  const total = Number(m[1])
  return Number.isFinite(total) && total > 0 ? total : null
}

async function bacaBufferTerbatas(res: Response, maksBytes: number): Promise<Buffer> {
  if (!res.body) throw new Error('respons tanpa body')
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maksBytes) {
      await reader.cancel().catch(() => {})
      throw new Error('hasil terlalu besar')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks, total)
}

export async function unduhParalelBilaBisa(opts: OpsiUnduhParalel): Promise<HasilUnduhParalel> {
  const minParalel = opts.minParalelBytes ?? MIN_PARALEL_DEFAULT
  const jumlah = Math.max(2, Math.min(8, Math.floor(opts.jumlahPotongan ?? POTONGAN_DEFAULT)))

  const probe = await opts.fetchRange(0, 0)
  if (probe.status !== 206) {
    // 200 = Range diabaikan, body-nya file utuh. Status lain = error
    // upstream yang harus ditangani pemanggil apa adanya.
    return { buffer: null, response: probe, potongan: 0 }
  }
  const total = totalDariContentRange(probe.headers.get('content-range'))
  await probe.body?.cancel().catch(() => {})
  if (!total || total < minParalel || total > opts.maksBytes) {
    // Kecil / tidak jelas / terlalu besar: jalur lama yang memutuskan
    // (termasuk penolakan 413 untuk yang terlalu besar).
    return { buffer: null, response: null, potongan: 0 }
  }

  const ukuranPotongan = Math.ceil(total / jumlah)
  const rentang: { awal: number; akhir: number }[] = []
  for (let awal = 0; awal < total; awal += ukuranPotongan) {
    rentang.push({ awal, akhir: Math.min(total - 1, awal + ukuranPotongan - 1) })
  }
  try {
    const potongan = await Promise.all(rentang.map(async ({ awal, akhir }) => {
      const res = await opts.fetchRange(awal, akhir)
      if (res.status !== 206) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`range ${awal}-${akhir} dijawab HTTP ${res.status}`)
      }
      const buf = await bacaBufferTerbatas(res, akhir - awal + 1)
      if (buf.length !== akhir - awal + 1) {
        throw new Error(`range ${awal}-${akhir} hanya ${buf.length} byte`)
      }
      return buf
    }))
    return { buffer: Buffer.concat(potongan, total), response: null, potongan: rentang.length }
  } catch {
    // Optimasi gagal di tengah: pemanggil unduh penuh jalur lama.
    return { buffer: null, response: null, potongan: 0 }
  }
}
