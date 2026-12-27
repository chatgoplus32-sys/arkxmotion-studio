/**
 * Kontur repair — port adaptif dari
 * @pilio/gemini-watermark-remover src/core/darkOutlineContourRepair.js (MIT).
 *
 * Kenapa tanam di sini: fungsi asli tidak diekspos via SDK export map, dan
 * mengasumsikan embedded alpha '96-20260520'. Versi ini menerima alpha map
 * persegi dari plan deteksi kita supaya bisa dipakai per-frame di jalur
 * video exact-removal — membersihkan SISA GARIS KONTUR gelap yang tersisa
 * setelah reverse-alpha (pola V2 outline).
 *
 * Tinggal di shared/ supaya klien (src/lib/gemini-contour-repair.ts, shim
 * re-export) dan server (watermarkCleaner mode geminiKhusus Affiliate)
 * memakai SATU implementasi yang sama — paritas dijaga test. Ukuran ROI
 * digeneralisasi dari 96 tetap ke ukuran plan apa pun (48 katalog 720p,
 * hasil resample zoom/pan, 96 katalog 1080p): radius/jarak diskalakan
 * proporsional terhadap 96, jadi perilaku pada 96 identik persis dengan
 * versi klien sebelumnya.
 */

const SUPPORT_ALPHA_THRESHOLD = 0.025
const SUPPORT_DILATE_RADIUS = 2
const PRIOR_DILATE_RADIUS = 1
const CONTOUR_SEARCH_RADIUS = 3
const GRADIENT_THRESHOLD_RATIO = 0.12
const GRADIENT_RIDGE_RATIO = 0.68
const RESIDUAL_THRESHOLD_SCALE = 0.2
const MIN_RESIDUAL_THRESHOLD = 1.25
const REPAIR_STRENGTH = 0.75
const MIN_MASK_PIXELS = 32
const MAX_MASK_RATIO = 0.1
const MIN_SCORE_IMPROVEMENT = 0.12

const OUTLINE_SIZE = 96

interface ContourPlan {
  size: number
  prior: Float32Array
  allowed: Float32Array
  support: Float32Array
  normals: Array<[number, number] | null>
  /** Jarak sampel eksterior, diskalakan dari [3,4,5,6] pada ukuran 96. */
  jarakEksterior: number[]
}

type Region = {
  width: number
  height: number
  /** Uint8ClampedArray (ImageData klien) atau Uint8Array/Buffer (frame
   *  rawvideo server) — keduanya ditulis in-place. */
  data: Uint8ClampedArray | Uint8Array
}

const planCache = new WeakMap<Float32Array, ContourPlan | null>()

function morph(values: Float32Array, radius: number, mode: 'max' | 'min', size: number): Float32Array {
  const output = new Float32Array(values.length)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let resolved = mode === 'max' ? 0 : 1
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const sx = x + dx
          const sy = y + dy
          const value = sx >= 0 && sy >= 0 && sx < size && sy < size
            ? values[sy * size + sx]
            : 0
          resolved = mode === 'max' ? Math.max(resolved, value) : Math.min(resolved, value)
        }
      }
      output[y * size + x] = resolved
    }
  }
  return output
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) * 0.5
}

function createContourPlan(alphaMap: Float32Array): ContourPlan | null {
  if (planCache.has(alphaMap)) return planCache.get(alphaMap)!

  const size = Math.round(Math.sqrt(alphaMap.length))
  if (size < 16 || size * size !== alphaMap.length) {
    planCache.set(alphaMap, null)
    return null
  }
  // Skala radius terhadap ukuran acuan 96 (identik pada 96).
  const skala = size / OUTLINE_SIZE
  const radiusSkala = (r: number) => Math.max(1, Math.round(r * skala))

  const supportBase = Float32Array.from(alphaMap, (value) => (value >= SUPPORT_ALPHA_THRESHOLD ? 1 : 0))
  const support = morph(supportBase, radiusSkala(SUPPORT_DILATE_RADIUS), 'max', size)
  const gradientX = new Float32Array(size * size)
  const gradientY = new Float32Array(size * size)
  const gradient = new Float32Array(size * size)

  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const index = y * size + x
      gradientX[index] = alphaMap[index + 1] - alphaMap[index - 1]
      gradientY[index] = alphaMap[index + size] - alphaMap[index - size]
      gradient[index] = Math.hypot(gradientX[index], gradientY[index])
    }
  }

  let maxGradient = 0
  for (const value of gradient) maxGradient = Math.max(maxGradient, value)
  if (maxGradient <= 1e-6) {
    planCache.set(alphaMap, null)
    return null
  }

  const priorBase = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x
      const value = gradient[index]
      if (value < maxGradient * GRADIENT_THRESHOLD_RATIO) continue

      let localMaximum = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sx = x + dx
          const sy = y + dy
          if (sx < 0 || sy < 0 || sx >= size || sy >= size) continue
          localMaximum = Math.max(localMaximum, gradient[sy * size + sx])
        }
      }
      if (value >= localMaximum * GRADIENT_RIDGE_RATIO) priorBase[index] = 1
    }
  }

  const prior = morph(priorBase, radiusSkala(PRIOR_DILATE_RADIUS), 'max', size)
  const allowed = morph(prior, radiusSkala(CONTOUR_SEARCH_RADIUS), 'max', size)
  const normals = new Array<[number, number] | null>(size * size).fill(null)
  for (let index = 0; index < normals.length; index++) {
    const length = Math.hypot(gradientX[index], gradientY[index])
    if (length > 1e-5) {
      normals[index] = [gradientX[index] / length, gradientY[index] / length]
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x
      if (!allowed[index] || normals[index]) continue

      let nearest: [number, number] | null = null
      let nearestDistance = Infinity
      for (let radius = 1; radius <= radiusSkala(5) && !nearest; radius++) {
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const sx = x + dx
            const sy = y + dy
            if (sx < 0 || sy < 0 || sx >= size || sy >= size) continue
            const candidate = normals[sy * size + sx]
            const distance = dx * dx + dy * dy
            if (candidate && distance < nearestDistance) {
              nearest = candidate
              nearestDistance = distance
            }
          }
        }
      }
      normals[index] = nearest
    }
  }

  const jarakEksterior = [...new Set([3, 4, 5, 6].map((d) => Math.max(2, Math.round(d * skala))))]
  const plan: ContourPlan = { size, prior, allowed, support, normals, jarakEksterior }
  planCache.set(alphaMap, plan)
  return plan
}

function sample(region: Region, x: number, y: number, channel: number): number {
  const sx = Math.max(0, Math.min(region.width - 1, x))
  const sy = Math.max(0, Math.min(region.height - 1, y))
  const x0 = Math.floor(sx)
  const y0 = Math.floor(sy)
  const x1 = Math.min(region.width - 1, x0 + 1)
  const y1 = Math.min(region.height - 1, y0 + 1)
  const wx = sx - x0
  const wy = sy - y0
  const read = (px: number, py: number) => region.data[(py * region.width + px) * 4 + channel]
  const top = read(x0, y0) * (1 - wx) + read(x1, y0) * wx
  const bottom = read(x0, y1) * (1 - wx) + read(x1, y1) * wx
  return top * (1 - wy) + bottom * wy
}

function predictExterior(
  region: Region,
  plan: ContourPlan,
  x: number,
  y: number,
  normal: [number, number],
  channel: number,
): number {
  let total = 0
  let count = 0
  for (const sign of [-1, 1]) {
    for (const distance of plan.jarakEksterior) {
      const sx = x + normal[0] * sign * distance
      const sy = y + normal[1] * sign * distance
      const px = Math.max(0, Math.min(plan.size - 1, Math.round(sx)))
      const py = Math.max(0, Math.min(plan.size - 1, Math.round(sy)))
      if (plan.support[py * plan.size + px]) continue
      total += sample(region, sx, sy, channel)
      count++
    }
  }
  return count > 0 ? total / count : sample(region, x, y, channel)
}

function pixelLuminance(region: Region, x: number, y: number): number {
  return sample(region, x, y, 0) * 0.2126 + sample(region, x, y, 1) * 0.7152 + sample(region, x, y, 2) * 0.0722
}

function predictedLuminance(
  region: Region,
  plan: ContourPlan,
  x: number,
  y: number,
  normal: [number, number],
): number {
  return predictExterior(region, plan, x, y, normal, 0) * 0.2126
    + predictExterior(region, plan, x, y, normal, 1) * 0.7152
    + predictExterior(region, plan, x, y, normal, 2) * 0.0722
}

/**
 * Bersihkan sisa kontur gelap IN-PLACE pada region ROI yang berisi area
 * watermark hasil reverse-alpha. `region` harus persegi seukuran alpha
 * map-nya (48/96 katalog, atau ukuran resample plan bergerak). Self-gating
 * seperti aslinya: kalau tidak ada residu bermakna atau perbaikan tidak
 * menambah skor, region dibiarkan apa adanya.
 */
export function repairDarkOutlineContourROI(region: Region, alphaMap: Float32Array): boolean {
  if (region.width !== region.height || region.width * region.height !== alphaMap.length) return false
  if (region.data.length < region.width * region.height * 4) return false

  const plan = createContourPlan(alphaMap)
  if (!plan) return false

  const size = plan.size
  const residualByPixel = new Float32Array(size * size)
  const noiseResiduals: number[] = []

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x
      const normal = plan.normals[index]
      if (!plan.allowed[index] || !normal) continue
      const residual = Math.abs(
        pixelLuminance(region, x, y) - predictedLuminance(region, plan, x, y, normal),
      )
      residualByPixel[index] = residual
      if (!plan.support[index]) noiseResiduals.push(residual)
    }
  }

  const minMaskPixels = Math.max(8, Math.round(MIN_MASK_PIXELS * (size / OUTLINE_SIZE) ** 2))
  if (noiseResiduals.length < minMaskPixels) return false

  const center = median(noiseResiduals)
  const robustSigma = 1.4826 * median(noiseResiduals.map((value) => Math.abs(value - center)))
  const residualThreshold = Math.max(
    MIN_RESIDUAL_THRESHOLD,
    (center + 2.75 * robustSigma) * RESIDUAL_THRESHOLD_SCALE,
  )

  const mask = new Float32Array(size * size)
  let maskPixels = 0
  let baselineResidualTotal = 0

  for (let index = 0; index < mask.length; index++) {
    if (plan.prior[index] && plan.normals[index] && residualByPixel[index] >= residualThreshold) {
      mask[index] = 1
      maskPixels++
      baselineResidualTotal += residualByPixel[index]
    }
  }

  if (maskPixels < minMaskPixels) return false
  if (maskPixels > size * size * MAX_MASK_RATIO) return false

  const candidateBuffer: Region = {
    width: region.width,
    height: region.height,
    data: new Uint8ClampedArray(region.data),
  }
  let candidateResidualTotal = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x
      if (!mask[index]) continue
      const targetIndex = index * 4
      const normal = plan.normals[index]!
      for (let channel = 0; channel < 3; channel++) {
        // Prediksi dihitung dari region BASELINE (region asli), bukan
        // candidate — sama semantiknya dengan versi upstream.
        const predicted = predictExterior(region, plan, x, y, normal, channel)
        candidateBuffer.data[targetIndex + channel] = Math.round(
          candidateBuffer.data[targetIndex + channel] * (1 - REPAIR_STRENGTH) + predicted * REPAIR_STRENGTH,
        )
      }
      candidateResidualTotal += Math.abs(
        pixelLuminance(candidateBuffer, x, y)
        - predictedLuminance(region, plan, x, y, normal),
      )
    }
  }

  const baselineScore = baselineResidualTotal / maskPixels
  const candidateScore = candidateResidualTotal / maskPixels
  if (candidateScore > baselineScore * (1 - MIN_SCORE_IMPROVEMENT)) return false

  region.data.set(candidateBuffer.data)
  return true
}

export const CONTOUR_REPAIR_SIZE = OUTLINE_SIZE
