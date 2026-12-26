// ─── Durasi media acuan dibaca SERVER (anti-undercharge per_second) ─────────
// Model Muller per_second (Lip Sync, Motion, Upscale Video) ditagih per
// detik media acuan. Dulu durasi itu dikirim klien (`mediaSeconds`) dan
// dipercaya apa adanya: audio 120 detik bisa mengaku 5 detik dan saldo hanya
// dipotong minimum. Sekarang klien mengirim URL media yang sudah diunggah ke
// CDN, dan server mengukur durasinya sendiri sebelum memotong saldo.
//
// Keamanan unduhan:
//   - lewat fetchAman (unduhAman.ts): hanya https, tanpa kredensial di URL,
//     hostname localhost/.local/.internal ditolak, IP literal privat/
//     metadata ditolak, SEMUA alamat hasil resolve DNS harus publik,
//     redirect diikuti manual maks 3 hop dan tiap hop divalidasi ulang,
//     body streaming berhenti begitu melewati batas byte;
//   - tambahan di sini: port hanya 443/default (jangan jadikan server
//     pemindai port host publik), dan URL host aplikasi sendiri hanya boleh
//     jalur file publik R2/disk (/api/public/r2-file|r2-object) — bukan
//     endpoint API lain di origin yang sama;
//   - ffprobe TIDAK pernah diberi URL: buffer hasil unduhan aman ditulis ke
//     file temp lalu di-probe lokal, jadi protocol handler ffmpeg
//     (redirect/DNS/protocol aneh) tidak ikut bermain.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fetchAman, type UnduhAmanOptions } from './unduhAman.js'

const execFileAsync = promisify(execFile)

/** Batas ukuran media acuan yang mau diunduh server untuk diukur. */
export const MAKS_BYTES_MEDIA_DEDUCT = 64 * 1024 * 1024
/** Batas durasi media acuan per_second yang wajar ditagih (10 menit). */
export const MAKS_DETIK_MEDIA_DEDUCT = 600
const TIMEOUT_UNDUH_MS = 30_000
const TIMEOUT_PROBE_MS = 15_000

export interface DurasiMediaOptions extends UnduhAmanOptions {
  maksBytes?: number
  maksDetik?: number
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

function appOrigin(): string {
  return (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
}

/**
 * Validasi tambahan sebelum unduh: port 443 saja, dan host aplikasi sendiri
 * hanya jalur file publik. Host publik lain (CDN R2, catbox/uguu/x0 hasil
 * upload) lolos di sini lalu tetap disaring fetchAman (https + DNS publik).
 */
function validasiUrlMediaDeduct(urlMentah: string): void {
  let url: URL
  try {
    url = new URL(String(urlMentah || ''))
  } catch {
    throw new Error('URL media tidak valid')
  }
  if (url.port && url.port !== '443') {
    throw new Error('URL media hanya boleh port 443')
  }
  let hostApp = ''
  try { hostApp = new URL(appOrigin()).hostname.toLowerCase() } catch { /* APP_URL rusak: lewati cek host app */ }
  const host = url.hostname.toLowerCase()
  const hostSendiri = (hostApp && host === hostApp) || host === 'arkxmotion-studio.win' || host.endsWith('.arkxmotion-studio.win')
  if (hostSendiri && !/^\/api\/public\/r2-(file|object)\//.test(url.pathname)) {
    throw new Error('URL media dari host aplikasi hanya boleh file publik R2')
  }
}

/** Durasi (detik) dari buffer media via ffprobe file temp. Throw bila tak terbaca. */
async function probeDurasiBuffer(buffer: Buffer, maksDetik: number): Promise<number> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-media-durasi-'))
  try {
    const file = path.join(dir, 'media')
    await fsp.writeFile(file, buffer)
    let stdout: string
    try {
      const hasil = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe', 
        '-v', 'error',
        '-show_entries', 'format=duration:stream=codec_type,duration',
        '-of', 'json',
        file,
      ], { timeout: TIMEOUT_PROBE_MS, maxBuffer: 1024 * 1024 })
      stdout = String(hasil.stdout)
    } catch {
      throw new Error('Durasi media tidak terbaca server — unggah ulang file audio/video yang valid')
    }
    let data: any
    try { data = JSON.parse(stdout) } catch { data = null }
    const streams: any[] = Array.isArray(data?.streams) ? data.streams : []
    // Harus benar-benar audio/video: gambar/dokumen tidak punya durasi tagih.
    if (!streams.some((s) => s?.codec_type === 'audio' || s?.codec_type === 'video')) {
      throw new Error('File media acuan bukan audio/video yang terbaca server')
    }
    const kandidat = [
      Number(data?.format?.duration),
      ...streams.map((s) => Number(s?.duration)),
    ].filter((d) => Number.isFinite(d) && d > 0)
    if (!kandidat.length) {
      throw new Error('Durasi media tidak terbaca server — unggah ulang file audio/video yang valid')
    }
    const durasi = Math.max(...kandidat)
    if (durasi > maksDetik) {
      throw new Error(`Media acuan terlalu panjang (${Math.round(durasi)} detik, maks ${maksDetik} detik) — potong dulu medianya`)
    }
    return durasi
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Ukur durasi media dari URL publik secara aman. Mengembalikan detik
 * (pecahan apa adanya; pembulatan tagih urusan pemanggil). Melempar Error
 * berpesan siap-tampil bila URL tidak aman / unduhan gagal / terlalu besar /
 * durasi tidak terbaca / melewati batas — pemanggil WAJIB menolak order
 * sebelum memotong saldo, bukan jatuh ke angka klien.
 */
export async function durasiMediaDariUrl(urlMentah: string, opsi: DurasiMediaOptions = {}): Promise<number> {
  validasiUrlMediaDeduct(urlMentah)
  const maksBytes = opsi.maksBytes ?? MAKS_BYTES_MEDIA_DEDUCT
  let buffer: Buffer
  try {
    // fetchAman memvalidasi tiap hop redirect, tapi pengecualian same-origin
    // APP_URL-nya tidak membatasi path/port. Bungkus fetch-nya supaya aturan
    // tambahan di sini (port 443, host app hanya file publik) juga berlaku
    // di setiap hop, bukan hanya URL awal.
    const fetchDasar = opsi.fetchImpl || fetch
    const fetchTerjaga = (async (input: any, init?: any) => {
      validasiUrlMediaDeduct(String(input))
      return fetchDasar(input, init)
    }) as typeof fetch
    const hasil = await fetchAman(urlMentah, {
      appUrl: opsi.appUrl ?? appOrigin(),
      lookup: opsi.lookup,
      fetchImpl: fetchTerjaga,
      maksBytes,
      timeoutMs: opsi.timeoutMs ?? TIMEOUT_UNDUH_MS,
    })
    buffer = hasil.buffer
  } catch (e: any) {
    // Pesan fetchAman sudah siap tampil (SSRF/ukuran/HTTP); timeout jaringan
    // diterjemahkan supaya member tahu harus coba lagi, bukan angka klien.
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new Error('Server kehabisan waktu membaca media acuan — coba lagi')
    }
    throw e instanceof Error ? e : new Error('Gagal membaca media acuan dari URL')
  }
  if (!buffer.length) throw new Error('File media acuan kosong')
  return probeDurasiBuffer(buffer, opsi.maksDetik ?? MAKS_DETIK_MEDIA_DEDUCT)
}
