/**
 * Arsitektur klip segmen Affiliate Automation (pamer varian berorang/
 * berjalan >=2 varian): satu video final = gabungan klip per varian.
 *
 * Kenapa: bukti live beruntun 24 Des 2026, satu generate 15 detik yang
 * menuntut 3 outfit + dialog Indonesia persis selalu mengarang dialog/
 * outfit. Dracin berhasil karena per scene satu adegan. Di sini tiap
 * klip hanya menuntut satu outfit + satu latar + potongan dialognya,
 * lalu klip digabung hard cut dengan ffmpeg (tiap klip dipotong persis
 * ke durasi tampil segmennya — Omni 1.2 hanya menerima submit 5/10/15
 * detik, jadi klip segmen pendek digenerate 5 detik dan ekornya dibuang).
 *
 * Modul ini murni orkestrasi + ffmpeg; submit/poll/unduh tetap milik
 * pemanggil (bulk worker / relay satuan) lewat callback generateKlip.
 * Retry hanya segmen yang gagal (maks MAKS_RETRY_SEGMEN_AFFILIATE kali);
 * segmen yang sudah berhasil tidak pernah digenerate ulang.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  MAKS_RETRY_SEGMEN_AFFILIATE,
  type KlipSegmenAffiliate,
} from '../../shared/affiliatePov.js'

const execFileAsync = promisify(execFile)

/** Error segmen yang TIDAK boleh di-retry (mis. antrean dihentikan,
 *  submit ambigu yang mungkin sudah membuat job upstream). Pemanggil
 *  melempar ini dari generateKlip untuk menghentikan segmen seketika. */
export class SegmenTidakRetryError extends Error {}

export interface HasilKlipSegmen {
  buffer: Buffer
  /** Berapa kali percobaan tiap segmen (1 = langsung berhasil). */
  percobaan: number[]
  /** Total generate upstream yang terpakai untuk video final ini. */
  totalGenerate: number
}

/**
 * Jalankan generate tiap klip segmen berurutan (satu lane upstream tidak
 * ditabrak; konkurensi antar varian tetap di tangan pemanggil), retry
 * hanya segmen yang gagal, lalu gabung jadi satu video final.
 * `generateKlip` mengembalikan buffer klip mentah segmen itu.
 * Gagal final melempar error yang menyebut segmen + variannya.
 */
export async function jalankanKlipSegmenAffiliate(
  rencana: KlipSegmenAffiliate[],
  generateKlip: (klip: KlipSegmenAffiliate, percobaan: number) => Promise<Buffer>,
  opts?: {
    maksRetry?: number
    gabung?: (buffers: Buffer[], rencana: KlipSegmenAffiliate[]) => Promise<Buffer>
    log?: (baris: string) => void
    /** Error yang tidak boleh di-retry (mis. antrean dihentikan). */
    tidakRetry?: (e: unknown) => boolean
  },
): Promise<HasilKlipSegmen> {
  if (!rencana.length) throw new Error('Rencana klip segmen kosong')
  const maksRetry = Math.max(0, Math.floor(opts?.maksRetry ?? MAKS_RETRY_SEGMEN_AFFILIATE))
  const buffers: Buffer[] = []
  const percobaan: number[] = []
  for (const klip of rencana) {
    let terakhir: unknown = null
    let berhasil = false
    for (let coba = 1; coba <= maksRetry + 1; coba++) {
      try {
        const buf = await generateKlip(klip, coba)
        if (!buf?.length) throw new Error('Klip segmen kosong')
        buffers.push(buf)
        percobaan.push(coba)
        berhasil = true
        break
      } catch (e: any) {
        terakhir = e
        if (e instanceof SegmenTidakRetryError || opts?.tidakRetry?.(e)) throw e
        if (coba <= maksRetry) {
          opts?.log?.(`Segmen ${klip.indeks + 1}/${rencana.length} (${klip.varian}) gagal percobaan ${coba} — retry segmen ini saja: ${String(e?.message || e).slice(0, 140)}`)
        }
      }
    }
    if (!berhasil) {
      throw new Error(
        `Segmen ${klip.indeks + 1}/${rencana.length} (${klip.varian}) gagal setelah ${maksRetry + 1} percobaan: ${String((terakhir as any)?.message || terakhir).slice(0, 300)}`,
      )
    }
  }
  const buffer = await (opts?.gabung || gabungKlipSegmenAffiliate)(buffers, rencana)
  return {
    buffer,
    percobaan,
    totalGenerate: percobaan.reduce((a, b) => a + b, 0),
  }
}

/**
 * Filter ffmpeg penggabungan: tiap klip dipotong ke durasi tampil
 * segmennya, dinormalisasi 720x1280/24fps, audio klip tanpa track
 * diganti hening sepanjang segmen, concat hard cut, loudnorm final
 * -16 LUFS (sama dengan finishing affiliate lain).
 */
export function filterGabungSegmenAffiliate(
  rencana: KlipSegmenAffiliate[],
  adaAudio: boolean[],
): string {
  const bagian: string[] = []
  const urutan: string[] = []
  rencana.forEach((klip, i) => {
    const d = klip.durasiSegmen.toFixed(3)
    bagian.push(
      `[${i}:v]trim=start=0:end=${d},setpts=PTS-STARTPTS,fps=24,`
      + `scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}]`,
    )
    if (adaAudio[i]) {
      bagian.push(`[${i}:a]atrim=start=0:end=${d},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${d}[a${i}]`)
    } else {
      bagian.push(`anullsrc=r=48000:cl=stereo,atrim=0:${d},asetpts=PTS-STARTPTS[a${i}]`)
    }
    urutan.push(`[v${i}][a${i}]`)
  })
  bagian.push(`${urutan.join('')}concat=n=${rencana.length}:v=1:a=1[vout][aconcat]`)
  bagian.push('[aconcat]loudnorm=I=-16:TP=-1.5:LRA=11[aout]')
  return bagian.join(';')
}

async function probeAdaAudio(file: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file,
    ], { timeout: 30_000 })
    return String(stdout).includes('audio')
  } catch {
    return false
  }
}

/** Gabung buffer klip segmen jadi satu MP4 final (hard cut + loudnorm). */
export async function gabungKlipSegmenAffiliate(
  buffers: Buffer[],
  rencana: KlipSegmenAffiliate[],
): Promise<Buffer> {
  if (!buffers.length || buffers.length !== rencana.length) {
    throw new Error(`Jumlah klip segmen tidak cocok (${buffers.length} klip, ${rencana.length} segmen)`)
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-affiliate-segmen-'))
  try {
    const files: string[] = []
    for (let i = 0; i < buffers.length; i++) {
      const f = path.join(dir, `klip-${i}.mp4`)
      fs.writeFileSync(f, buffers[i])
      files.push(f)
    }
    const adaAudio = await Promise.all(files.map(probeAdaAudio))
    const outFile = path.join(dir, 'final.mp4')
    const args = [
      '-v', 'error', '-y',
      ...files.flatMap((f) => ['-i', f]),
      '-filter_complex', filterGabungSegmenAffiliate(rencana, adaAudio),
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k',
      '-movflags', '+faststart',
      outFile,
    ]
    await execFileAsync('ffmpeg', args, { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 })
    const hasil = fs.readFileSync(outFile)
    if (!hasil.length) throw new Error('Hasil penggabungan segmen kosong')
    return hasil
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
