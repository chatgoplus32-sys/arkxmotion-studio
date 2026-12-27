/**
 * Entry child process pembersih watermark.
 *
 * Dipanggil watermarkCleaner.ts sebagai:
 *   node --import tsx watermarkCleanerChild.ts <in.mp4> <out.mp4> <opts-json>
 *
 * Stdout KHUSUS satu baris JSON metadata hasil; semua log lain dialihkan
 * ke stderr supaya tidak merusak kontrak itu. Buffer hasil ditulis ke
 * file out hanya bila pembersihan benar-benar diterapkan.
 */
import fs from 'node:fs'
import { cleanVideoWatermarkDiChild, type OpsiBersihWatermark } from './watermarkCleaner.js'

console.log = (...args: unknown[]) => console.error(...args)
console.warn = (...args: unknown[]) => console.error(...args)

async function main(): Promise<void> {
  const [inFile, outFile, optsJson] = process.argv.slice(2)
  if (!inFile || !outFile) throw new Error('argumen in/out wajib')
  let opts: OpsiBersihWatermark | undefined
  try {
    opts = optsJson ? JSON.parse(optsJson) : undefined
  } catch {
    opts = undefined
  }
  const input = fs.readFileSync(inFile)
  const hasil = await cleanVideoWatermarkDiChild(input, opts)
  if (hasil.applied) fs.writeFileSync(outFile, hasil.buffer)
  process.stdout.write(`${JSON.stringify({
    applied: hasil.applied,
    via: hasil.via,
    reason: hasil.reason,
    terverifikasi: hasil.terverifikasi,
    peringatan: hasil.peringatan,
  })}\n`)
}

main().catch((err) => {
  console.error('[wm-child] gagal:', err instanceof Error ? err.message : err)
  process.exit(1)
})
