import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Request } from 'express'

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || ''
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || ''
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || ''
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || ''
const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL || ''
const APP_BASE_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')

/**
 * Route penyaji objek R2 lewat server sendiri. Dipakai bila bucket tidak
 * punya URL publik (Public Access r2.dev mati / tanpa custom domain):
 * file tetap aman di cloud, browser cukup memutar dari domain aplikasi.
 */
export const R2_OBJECT_BASE = '/api/public/r2-object'

/**
 * URL baca untuk sebuah objek R2: URL publik bucket bila diatur, selain itu
 * lewat proxy server kita (route publicR2Object) yang membaca dengan
 * kredensial S3 di server.
 */
export function r2ObjectUrl(key: string): string {
  if (R2_PUBLIC_URL) return `${R2_PUBLIC_URL.replace(/\/$/, '')}/${key}`
  return `${APP_BASE_URL}${R2_OBJECT_BASE}/${key}`
}

/** Nama bucket efektif (dipakai route proxy; kosong = R2 tidak aktif). */
export function r2BucketName(): string {
  return R2_BUCKET_NAME
}

/** Folder fallback saat kredensial R2 belum diisi. */
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads')

/**
 * Folder hasil pembersihan watermark RunningHub. Dipangkas retention yang sama
 * dengan uploads/ (P1-2 audit animasi) — sebelumnya tidak pernah dibersihkan
 * dan menumpuk tanpa batas. Bisa diarahkan lewat env untuk tes.
 */
export const WATERMARK_CLEANED_DIR =
  process.env.WATERMARK_CLEANED_DIR || path.join(process.cwd(), 'data', 'watermark_cleaned')

/**
 * Umur maksimal file hasil generate di disk (hari). 0 = retention mati.
 * Tanpa R2, uploads/ adalah satu-satunya tempat hasil video disimpan, jadi
 * tanpa pemangkasan disk VPS penuh dalam hitungan hari — dan saat disk penuh
 * nginx tidak bisa men-buffer body, sehingga browser menerima halaman HTML
 * ("Unexpected token '<'") alih-alih JSON.
 */
export const UPLOAD_RETENTION_DAYS = (() => {
  const raw = (process.env.UPLOAD_RETENTION_DAYS ?? '').trim()
  if (!raw) return 3
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : 3
})()

/** Sisa ruang minimum sebelum menolak menulis hasil baru (byte). */
const MIN_FREE_BYTES = 200 * 1024 * 1024

/**
 * Ke mana hasil generate disimpan sekarang — dicatat saat boot supaya tidak
 * perlu menebak dari log unggahan pertama. "Terkonfigurasi" di sini hanya
 * berarti kuncinya lengkap; bukti round-trip tetap `scripts/verify-r2.mjs`.
 */
export function mediaStorageMode(): { backend: 'r2' | 'disk'; detail: string } {
  const lengkap = !!(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME)
  if (!lengkap) {
    return {
      backend: 'disk',
      detail: `${UPLOAD_DIR} · dipangkas otomatis setelah ${UPLOAD_RETENTION_DAYS} hari`,
    }
  }
  return {
    backend: 'r2',
    detail:
      `bucket "${R2_BUCKET_NAME}"` +
      (R2_PUBLIC_URL ? ` · publik ${R2_PUBLIC_URL}` : ` · dibaca lewat ${R2_OBJECT_BASE} (tanpa URL publik)`),
  }
}

/**
 * URL publik file disk. Wajib lewat /api/* karena nginx hanya mem-proxy path itu
 * ke express; path lain dijawab sebagai file frontend statis.
 */
export const DISK_FILE_BASE = '/api/public/r2-file'

export interface StoredMedia {
  key: string
  storage: 'r2' | 'disk'
  /** Null untuk penyimpanan disk — pemanggil membangun URL-nya dari request. */
  cdnUrl: string | null
}

/** Ruang bebas disk untuk folder penyimpanan (null kalau tidak terbaca). */
export function freeDiskBytes(dir = UPLOAD_DIR): number | null {
  try {
    const st: any = (fs as any).statfsSync?.(dir)
    if (!st) return null
    return Number(st.bavail) * Number(st.bsize)
  } catch {
    return null
  }
}

/** Ruang disk folder penyimpanan: bebas, total, dan rasionya (untuk alert dini). */
export function diskSpace(dir = UPLOAD_DIR): { freeBytes: number; totalBytes: number; ratio: number } | null {
  try {
    const st: any = (fs as any).statfsSync?.(dir)
    if (!st || !st.bsize || !st.blocks) return null
    const totalBytes = Number(st.blocks) * Number(st.bsize)
    const freeBytes = Number(st.bavail) * Number(st.bsize)
    if (!totalBytes) return null
    return { freeBytes, totalBytes, ratio: freeBytes / totalBytes }
  } catch {
    return null
  }
}

/**
 * Hapus file hasil generate yang lebih tua dari `maxAgeDays`.
 * Hanya file biasa di dalam UPLOAD_DIR (+ folder tambahan di `extraDirs`,
 * mis. folder watermark_cleaned) — symlink dan subfolder aneh dilewati.
 */
export function pruneOldUploads(maxAgeDays = UPLOAD_RETENTION_DAYS, extraDirs: string[] = []): {
  deleted: number
  bytes: number
  failed: number
  skipped: boolean
} {
  const hasil = { deleted: 0, bytes: 0, failed: 0, skipped: false }
  if (!(maxAgeDays > 0)) {
    hasil.skipped = true
    return hasil
  }
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000

  const jelajah = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) { jelajah(target); continue }
      if (!entry.isFile()) continue
      try {
        const st = fs.statSync(target)
        if (st.mtimeMs >= cutoff) continue
        const size = st.size
        fs.unlinkSync(target)
        hasil.deleted += 1
        hasil.bytes += size
      } catch {
        hasil.failed += 1
      }
    }
  }

  try {
    jelajah(UPLOAD_DIR)
    for (const dir of extraDirs) jelajah(dir)
  } catch (err: any) {
    console.error('[media-storage] prune gagal:', err?.message || err)
  }
  return hasil
}

export function makeStorageKey(prefix: string, ext: string): string {
  const random = Math.random().toString(36).substring(2, 8)
  return `${prefix}/${Date.now()}-${random}.${ext}`
}

/**
 * Kunci storage tak-tertebak (UUID kriptografis) untuk file yang URL-nya
 * menjadi satu-satunya pengaman — mis. upload input generate yang dibaca
 * upstream lewat URL publik tanpa auth. makeStorageKey lama (timestamp +
 * 6 char Math.random) terlalu mudah ditebak untuk itu.
 */
export function makeSecureStorageKey(prefix: string, ext: string): string {
  const bersihPrefix = /^[A-Za-z0-9][A-Za-z0-9/_-]{0,60}$/.test(prefix) && !prefix.includes('..') ? prefix : 'uploads'
  const bersihExt = /^[a-z0-9]{1,10}$/i.test(ext) ? ext.toLowerCase() : 'bin'
  return `${bersihPrefix}/${crypto.randomUUID()}.${bersihExt}`
}

/** URL publik file disk — dibangun dari header request (di belakang nginx). */
export function diskPublicUrl(req: Pick<Request, 'headers' | 'secure'>, key: string): string {
  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).split(',')[0].trim()
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost'
  return `${proto}://${host}${DISK_FILE_BASE}/${key}`
}

export async function getR2Client(): Promise<any> {
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) return null
  try {
    // Dynamic import: file ini ESM (package.json "type":"module"), jadi `require`
    // TIDAK ada saat runtime.
    const {
      S3Client, PutObjectCommand, GetObjectCommand,
      CreateMultipartUploadCommand, UploadPartCommand,
      CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
    } = await import('@aws-sdk/client-s3')
    const client = new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
      // R2 tidak butuh checksum CRC32 default SDK; menghitungnya untuk
      // tiap part belasan MB membuang CPU/waktu di jalur simpan
      // (terukur upload 10,7MB 7,4 dtk single-default vs 3,2 dtk
      // tanpa checksum, server #200 30 Des 2026).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
    return {
      client, PutObjectCommand, GetObjectCommand,
      CreateMultipartUploadCommand, UploadPartCommand,
      CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
    }
  } catch (err: any) {
    console.error('[media-storage] gagal memuat @aws-sdk/client-s3:', err?.message || err)
    return null
  }
}

/** Tulis ke disk VPS (jalur r2-file). Lempar bila disk nyaris penuh. */
function simpanKeDisk(buffer: Buffer, key: string): StoredMedia {
  const target = path.join(UPLOAD_DIR, key)
  const sisa = freeDiskBytes()
  if (sisa !== null && sisa < MIN_FREE_BYTES) {
    throw new Error(
      `Penyimpanan VPS penuh (sisa ${Math.round(sisa / 1048576)}MB). ` +
      'Hasil tidak bisa disimpan — retention uploads akan membebaskan ruang, atau isi kredensial R2.',
    )
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, buffer)
  return { key, storage: 'disk', cdnUrl: null }
}

/** Upload satu buffer ke R2 (multipart paralel untuk file besar). */
async function uploadKeR2(
  r2: any, buffer: Buffer, key: string, mimeType: string, timeoutMs: number,
): Promise<void> {
  const abortSignal = AbortSignal.timeout(timeoutMs)
  let uploadId: string | undefined
  try {
      // File besar via multipart paralel: terukur di server #200
      // 20MB single 10,4 detik vs 4 part paralel 3,7 detik (30 Des
      // 2026). Upload single scene 1080p belasan MB melewati timeout
      // simpan 15 detik lalu jatuh ke disk — 15 detik terbuang.
      const UKURAN_PART = 5 * 1024 * 1024
      if (buffer.length >= 8 * 1024 * 1024 && r2.CreateMultipartUploadCommand) {
        const buat = await r2.client.send(new r2.CreateMultipartUploadCommand({
          Bucket: R2_BUCKET_NAME, Key: key, ContentType: mimeType,
        }), { abortSignal })
        uploadId = buat.UploadId
        const jumlahPart = Math.ceil(buffer.length / UKURAN_PART)
        const parts: { PartNumber: number; ETag: string }[] = []
        let berikut = 0
        const pekerja = async () => {
          for (;;) {
            const i = berikut++
            if (i >= jumlahPart) return
            const part = await r2.client.send(new r2.UploadPartCommand({
              Bucket: R2_BUCKET_NAME, Key: key, UploadId: uploadId,
              PartNumber: i + 1,
              Body: buffer.subarray(i * UKURAN_PART, Math.min(buffer.length, (i + 1) * UKURAN_PART)),
            }), { abortSignal })
            parts.push({ PartNumber: i + 1, ETag: part.ETag })
          }
        }
        await Promise.all(Array.from({ length: Math.min(4, jumlahPart) }, pekerja))
        parts.sort((a, b) => a.PartNumber - b.PartNumber)
        await r2.client.send(new r2.CompleteMultipartUploadCommand({
          Bucket: R2_BUCKET_NAME, Key: key, UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        }), { abortSignal })
      } else {
        await r2.client.send(new r2.PutObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: key,
          Body: buffer,
          ContentType: mimeType,
        }), { abortSignal })
      }
  } catch (err: any) {
    if (uploadId && r2.AbortMultipartUploadCommand) {
      await r2.client.send(new r2.AbortMultipartUploadCommand({
        Bucket: R2_BUCKET_NAME, Key: key, UploadId: uploadId,
      })).catch(() => {})
    }
    throw err
  }
}

/**
 * Simpan media ke R2 bila dikonfigurasi, kalau tidak (atau R2 menolak) ke disk
 * VPS. Kredensial R2 yang nanti diisi di .env otomatis memakai jalur R2 lagi.
 *
 * latarBelakangR2: tulis disk DULU dan kembalikan URL disk seketika,
 * upload R2 jalan di latar (kunci sama); onR2Selesai dipanggil dengan
 * URL R2 supaya pemanggil mengganti URL tersimpan. Upload R2 hasil
 * generate terukur 2,9-8,4 detik untuk 10,7MB dan kadang melewati
 * timeout 15 detik lalu jatuh ke disk juga (job #2396: simpan 15,7
 * detik terbuang) — pengguna tidak perlu menunggu upload itu untuk
 * bisa mengunduh hasil yang sudah bersih. Gagal latar = file disk
 * tetap ada (retention disk berlaku, sama seperti fallback lama).
 */
export async function storeMedia(
  buffer: Buffer,
  opts: {
    ext: string; mimeType: string; prefix?: string; timeoutMs?: number; key?: string
    latarBelakangR2?: boolean
    onR2Selesai?: (cdnUrl: string, key: string) => void
  },
): Promise<StoredMedia> {
  const prefix = opts.prefix || 'videos'
  const key = opts.key && /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,200}$/.test(opts.key) && !opts.key.includes('..')
    ? opts.key
    : makeStorageKey(prefix, opts.ext)
  const r2 = await getR2Client()
  if (r2 && opts.latarBelakangR2) {
    const disk = simpanKeDisk(buffer, key)
    void uploadKeR2(r2, buffer, key, opts.mimeType, Math.max(opts.timeoutMs ?? 0, 180_000))
      .then(() => {
        console.log(`[media-storage] R2 latar selesai ${key}`)
        try { opts.onR2Selesai?.(r2ObjectUrl(key), key) } catch (e: any) {
          console.error('[media-storage] onR2Selesai gagal:', e?.message || e)
        }
      })
      .catch((err: any) => console.error('[media-storage] R2 latar error:', err?.message || err))
    return disk
  }
  if (r2) {
    try {
      await uploadKeR2(r2, buffer, key, opts.mimeType, opts.timeoutMs ?? 120_000)
      return { key, storage: 'r2', cdnUrl: r2ObjectUrl(key) }
    } catch (err: any) {
      console.error('[media-storage] R2 error:', err?.message || err)
    }
  }
  return simpanKeDisk(buffer, key)
}
