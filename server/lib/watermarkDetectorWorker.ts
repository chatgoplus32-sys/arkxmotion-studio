/**
 * Worker thread detektor watermark: menjalankan buatPlanDariFrame yang
 * sinkron (0,8-1,2 detik per sampel crop) di thread terpisah supaya
 * sampling rapat geminiKhusus (61 titik deteksi + 61 verifikasi untuk
 * video 15 detik) berjalan paralel, bukan antre satu thread sampai
 * menit-menitan (insiden 27 Des 2026: tahap bersih Omni >31 detik dan
 * terus berjalan padahal encode-nya hitungan detik).
 *
 * Protokol: terima { id, width, height, rgba: ArrayBuffer, hanyaCrop },
 * balas { id, plan | null } dengan alphaMap sebagai ArrayBuffer transfer.
 */
import { parentPort } from 'node:worker_threads'
import { buatPlanDariFrame } from './watermarkCleaner.js'

if (!parentPort) throw new Error('watermarkDetectorWorker harus jalan sebagai worker thread')

parentPort.on('message', async (msg: {
  id: number
  width: number
  height: number
  rgba: ArrayBuffer
  hanyaCrop?: boolean
  framePenuh?: boolean
}) => {
  try {
    const plan = await buatPlanDariFrame(
      msg.width,
      msg.height,
      new Uint8Array(msg.rgba),
      { hanyaCrop: !!msg.hanyaCrop, framePenuh: !!msg.framePenuh },
    )
    if (!plan) {
      parentPort!.postMessage({ id: msg.id, plan: null })
      return
    }
    const alpha = plan.alphaMap.buffer.slice(
      plan.alphaMap.byteOffset,
      plan.alphaMap.byteOffset + plan.alphaMap.byteLength,
    ) as ArrayBuffer
    parentPort!.postMessage(
      {
        id: msg.id,
        plan: {
          x: plan.x,
          y: plan.y,
          width: plan.width,
          height: plan.height,
          alphaGain: plan.alphaGain,
          blurResidual: plan.blurResidual,
          alphaMap: alpha,
        },
      },
      [alpha],
    )
  } catch {
    parentPort!.postMessage({ id: msg.id, plan: null })
  }
})
