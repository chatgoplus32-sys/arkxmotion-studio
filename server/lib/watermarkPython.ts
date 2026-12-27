/**
 * Pembersih watermark pipeline Python (python/watermark_cleaner) untuk hasil
 * video NexaVids.
 *
 * Pipeline ini yang dipakai jalur motion control RunningHub: mendeteksi
 * watermark Gemini/Veo lalu membersihkannya per frame (bukan sekadar blur).
 * NexaVids menyimpan hasilnya lewat server, jadi buffer hasil diunduh bisa
 * langsung dibersihkan di sini sebelum disimpan permanen.
 *
 * Selalu aman: kegagalan pipeline (dependensi tak ada, timeout, output kosong)
 * mengembalikan buffer ASLI dengan `applied: false` + alasan — pemanggil bisa
 * jatuh ke pembersih standar dan simpan tidak pernah gagal karena ini.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PYTHON_SCRIPT = path.join(process.cwd(), 'python', 'watermark_cleaner', 'cli.py')
const PYTHON_EXECUTABLE = () => process.env.PYTHON_EXECUTABLE || 'python3'
/** Batas keras satu pembersihan (video panjang bisa bergerak beberapa menit). */
const BATAS_MS = 10 * 60 * 1000

export interface HasilPembersihPython {
  buffer: Buffer
  applied: boolean
  via: string
  reason?: string
  /** Selaras CleanVideoResult; pipeline python tidak mengisi verifikasi
   *  rapat geminiKhusus (undefined = tidak diverifikasi rapat). */
  terverifikasi?: boolean
  peringatan?: string
}

export async function cleanVideoWithPython(input: Buffer): Promise<HasilPembersihPython> {
  if (!existsSync(PYTHON_SCRIPT)) {
    return { buffer: input, applied: false, via: 'none', reason: 'pipeline python tidak ada di checkout' }
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wm-py-'))
  const masuk = path.join(dir, 'masuk.mp4')
  const keluar = path.join(dir, 'bersih.mp4')
  try {
    await fsp.writeFile(masuk, input)
    const kode = await new Promise<number>((resolve) => {
      const child = spawn(
        PYTHON_EXECUTABLE(),
        [PYTHON_SCRIPT, '--input', masuk, '--output', keluar, '--id', 'nexavids', '--crf', '18'],
        {
          cwd: path.join(process.cwd(), 'python', 'watermark_cleaner'),
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      let log = ''
      child.stdout.on('data', (d) => { log += String(d) })
      child.stderr.on('data', (d) => { log += String(d) })
      const timer = setTimeout(() => {
        console.warn('[wm-python] melewati batas waktu — proses dihentikan')
        child.kill('SIGKILL')
      }, BATAS_MS)
      child.on('error', (e) => {
        clearTimeout(timer)
        console.warn('[wm-python] gagal menjalankan pipeline:', e?.message || e)
        resolve(1)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code !== 0) console.warn('[wm-python] pipeline gagal:', log.slice(-300))
        resolve(code ?? 1)
      })
    })
    if (kode !== 0 || !existsSync(keluar)) {
      return { buffer: input, applied: false, via: 'none', reason: `pipeline python keluar ${kode}` }
    }
    const buffer = await fsp.readFile(keluar)
    if (!buffer.length) return { buffer: input, applied: false, via: 'none', reason: 'output kosong' }
    return { buffer, applied: true, via: 'python-pipeline' }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
