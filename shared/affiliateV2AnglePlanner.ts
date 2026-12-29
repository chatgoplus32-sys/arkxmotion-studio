// ─── Perencana angle Affiliate Automation V2 (Fase 1 Paket 5) ────────────
// Deterministik dari seed, tanpa model bahasa dan tanpa layanan berbayar:
// satu kartu angle per video dibuat sebelum naskah ditulis dan sebelum
// saldo disentuh. Kartu angle adalah kontrak keunikan batch untuk mesin
// naskah Paket 6; kartu tidak memuat kalimat naskah.
//
// Aturan yang tidak pernah dilonggarkan (blueprint Bagian 8):
// 1. background berbeda semua dalam batch;
// 2. pasangan jenis hook + pain point tidak berulang;
// 3. jenis hook yang sama berjarak minimal 4 video.
// Pasangan aksi + background ikut diperiksa sebagai pagar. Dimensi lunak
// (pakaian/cahaya, emosi, kamera, aksi) dirotasikan agar jarang berulang;
// pengulangannya dicatat sebagai pelonggaran, berurutan dari yang paling
// tidak terasa penonton. Bila kombinasi sah tidak ditemukan, batch ditolak
// sebelum saldo terpakai dengan alasan terstruktur dan saran tindakan.
import type { AffiliateV2Style } from './affiliateV2Styles.js'
import type {
  AffiliateV2Category,
  AffiliateV2Platform,
  AffiliateV2TruthStatus,
} from './affiliateV2TruthSheet.js'
import {
  AFFILIATE_V2_BACKGROUND_BANK_VERSION,
  affiliateV2ActionsFor,
  affiliateV2BackgroundsFor,
  affiliateV2StyleCard,
  affiliateV2StyleOffered,
  type AffiliateV2Emotion,
  type AffiliateV2HookType,
  type AffiliateV2VisibleMode,
} from './affiliateV2StyleCards.js'
import {
  AFFILIATE_V2_CTA_BANK_VERSION,
  affiliateV2CtaRotationIndices,
} from './affiliateV2CtaBank.js'

export const AFFILIATE_V2_MOMENT_BANK_VERSION = 1
/** Jarak indeks minimum dua video dengan jenis hook yang sama. */
export const AFFILIATE_V2_HOOK_MIN_SPACING = 4
/** Batas percobaan pencarian per video sebelum batch ditolak. */
export const AFFILIATE_V2_PLAN_MAX_ATTEMPTS_PER_VIDEO = 200

// ─── Bank momen kategori ─────────────────────────────────────────────────
// Situasi pemakaian, bukan klaim hasil: momen yang menyiratkan hasil produk
// tidak boleh masuk bank. Melengkapi pain point truth sheet bila kurang
// dari kebutuhan batch; minimal 8 per kategori agar pasangan hook + pain
// point cukup untuk batch 15 (4 jenis hook x 8 momen = 32 kombinasi).
export const AFFILIATE_V2_MOMENT_BANKS: Record<AffiliateV2Category, readonly string[]> = {
  fashion: [
    'bingung pilih atasan untuk kerja',
    'outfit untuk acara keluarga',
    'cuaca panas di perjalanan',
    'foto OOTD akhir pekan',
    'lemari penuh tapi merasa tidak punya baju',
    'persiapan kondangan',
    'jalan santai sore hari',
    'ngantor lalu lanjut nongkrong',
    'liburan singkat bawa koper kecil',
    'cuaca hujan saat berangkat',
  ],
  skincare_beauty: [
    'rutinitas pagi sebelum berangkat',
    'kulit terasa kering di ruangan ber-AC',
    'habis beraktivitas di luar ruangan',
    'persiapan sebelum makeup',
    'rutinitas malam sebelum tidur',
    'perjalanan jauh naik kendaraan',
    'olahraga pagi di luar ruangan',
    'cuaca panas dan berdebu',
    'membersihkan wajah setelah seharian',
    'begadang menyelesaikan pekerjaan',
  ],
  makanan_minuman: [
    'sarapan cepat sebelum kerja',
    'bekal untuk perjalanan',
    'ngemil sore sambil kerja',
    'masak untuk keluarga di rumah',
    'stok camilan di meja kerja',
    'minuman pendamping makan siang',
    'persiapan piknik akhir pekan',
    'oleh-oleh untuk keluarga',
    'menu praktis saat malas masak',
    'kumpul bersama teman di rumah',
  ],
  home_living: [
    'meja kerja berantakan',
    'botol minum habis sebelum siang',
    'dapur sempit barang menumpuk',
    'kamar kos ruang terbatas',
    'bersih-bersih akhir pekan',
    'tamu datang mendadak',
    'laundry menumpuk di akhir pekan',
    'ruang tamu untuk kumpul keluarga',
    'persiapan pindahan rumah',
    'anak belajar di meja makan',
  ],
  gadget_elektronik: [
    'baterai ponsel menipis di perjalanan',
    'meja kerja penuh kabel',
    'kerja dari kafe',
    'perjalanan jauh tanpa colokan',
    'rekam video untuk konten',
    'kelas online dari rumah',
    'main game setelah kerja',
    'presentasi di kantor klien',
    'foto-foto saat liburan',
    'dengar musik di transportasi umum',
  ],
  ibu_bayi: [
    'persiapan tas bayi untuk bepergian',
    'rutinitas malam bersama bayi',
    'makan bersama keluarga di rumah',
    'jalan pagi bersama anak',
    'persiapan berangkat kerja sambil urus anak',
    'anak bermain di ruang keluarga',
    'belanja kebutuhan bulanan keluarga',
    'perjalanan pulang kampung bersama anak',
    'rutinitas mandi sore anak',
    'bekal anak untuk sekolah',
  ],
  kesehatan: [
    'rutinitas pagi sebelum aktivitas',
    'duduk lama di depan komputer',
    'olahraga ringan di rumah',
    'perjalanan jauh naik kendaraan',
    'istirahat setelah kerja seharian',
    'persiapan tidur malam',
    'aktivitas luar ruangan akhir pekan',
    'cuaca berubah-ubah',
    'kerja shift malam',
    'peregangan di sela kerja',
  ],
  lainnya: [
    'rutinitas pagi hari kerja',
    'persiapan bepergian akhir pekan',
    'aktivitas di rumah bersama keluarga',
    'kerja dari rumah seharian',
    'jalan-jalan sore di sekitar rumah',
    'persiapan acara keluarga',
    'belanja kebutuhan mingguan',
    'istirahat di akhir pekan',
    'perjalanan ke luar kota',
    'kumpul bersama teman',
  ],
}

// ─── Kamera per mode terlihat ────────────────────────────────────────────
export const AFFILIATE_V2_CAMERAS = [
  'medium_close_up',
  'close_up_produk',
  'over_shoulder_pov',
  'eye_level_statis',
  'slow_push_in',
] as const
export type AffiliateV2Camera = (typeof AFFILIATE_V2_CAMERAS)[number]

export const AFFILIATE_V2_CAMERA_LABELS: Record<AffiliateV2Camera, string> = {
  medium_close_up: 'medium close-up',
  close_up_produk: 'close-up produk',
  over_shoulder_pov: 'over-shoulder POV',
  eye_level_statis: 'eye-level statis',
  slow_push_in: 'slow push-in ringan',
}

const CAMERAS_BY_MODE: Record<AffiliateV2VisibleMode, AffiliateV2Camera[]> = {
  face_product: ['medium_close_up', 'eye_level_statis', 'slow_push_in', 'close_up_produk'],
  pov_hands: ['over_shoulder_pov', 'close_up_produk'],
  product_only: ['close_up_produk', 'slow_push_in'],
  face_only: ['medium_close_up', 'eye_level_statis', 'slow_push_in'],
  try_on: ['medium_close_up', 'eye_level_statis', 'slow_push_in'],
  activity: ['medium_close_up', 'eye_level_statis', 'slow_push_in'],
}

export function affiliateV2CamerasFor(mode: AffiliateV2VisibleMode): AffiliateV2Camera[] {
  return [...CAMERAS_BY_MODE[mode]]
}

// Variasi pakaian netral hanya untuk mode yang menampilkan orang; suasana
// cahaya berlaku semua mode. Identitas dan wajah karakter tidak berubah.
const OUTFIT_COLORS = ['atasan putih', 'atasan hitam', 'atasan beige', 'atasan biru muda', 'atasan sage', 'atasan cokelat muda']
const LIGHT_MOODS = ['cahaya pagi', 'cahaya siang', 'cahaya sore', 'lampu hangat']

function outfitLightPool(mode: AffiliateV2VisibleMode): string[] {
  if (mode === 'pov_hands' || mode === 'product_only') return [...LIGHT_MOODS]
  const pool: string[] = []
  for (const color of OUTFIT_COLORS) {
    for (const light of LIGHT_MOODS) pool.push(`${color}, ${light}`)
  }
  return pool
}

// ─── Kartu angle dan antarmuka rencana ───────────────────────────────────
export interface AffiliateV2AngleCard {
  index: number
  hook_type: AffiliateV2HookType
  emotion: AffiliateV2Emotion
  pain_point: string
  action: string
  background: string
  camera: AffiliateV2Camera
  outfit_light: string
  cta_index: number
  /** Seed turunan per video untuk reproduksi audit. */
  seed: string
}

/** Angle yang sudah dipakai campaign sebelumnya untuk produk yang sama. */
export interface AffiliateV2AngleHistoryEntry {
  hook_type: AffiliateV2HookType
  pain_point: string
  background: string
}

export interface AffiliateV2AnglePlanInput {
  style: AffiliateV2Style
  category: AffiliateV2Category
  platform: AffiliateV2Platform
  /** Mode terlihat; kosong berarti mode default kartu gaya. */
  mode?: AffiliateV2VisibleMode
  batch_size: number
  seed: string | number
  /** Status truth sheet; draf ditolak, terkonfirmasi dan terkunci diterima. */
  truth_status?: AffiliateV2TruthStatus
  /** Pain point terkonfirmasi truth sheet, dipakai lebih dulu dari bank momen. */
  pain_points?: string[]
  /** Riwayat angle produk yang sama; dihindari selama alternatif sah ada. */
  history?: AffiliateV2AngleHistoryEntry[]
  /**
   * Pengganti daftar background tersaring. Hanya untuk test dan bank
   * khusus di masa depan; jalur produksi membiarkannya kosong agar bank
   * Paket 3 yang dipakai.
   */
  backgrounds_override?: string[]
}

export type AffiliateV2PlanRelaxation =
  | 'outfit_light_berulang'
  | 'emosi_berulang'
  | 'kamera_berulang'
  | 'aksi_berulang'

export interface AffiliateV2AnglePlan {
  ok: true
  cards: AffiliateV2AngleCard[]
  style: AffiliateV2Style
  category: AffiliateV2Category
  platform: AffiliateV2Platform
  mode: AffiliateV2VisibleMode
  seed: string
  versions: {
    style_card: number
    background_bank: number
    moment_bank: number
    cta_bank: number
  }
  /** Pelonggaran dimensi lunak yang terpakai; aturan terkunci tidak pernah masuk sini. */
  relaxations: AffiliateV2PlanRelaxation[]
}

export interface AffiliateV2AnglePlanRejection {
  ok: false
  code:
    | 'TRUTH_SHEET_BELUM_TERKONFIRMASI'
    | 'GAYA_TIDAK_DITAWARKAN'
    | 'BANK_BACKGROUND_KURANG'
    | 'KOMBINASI_HOOK_PAIN_KURANG'
    | 'JARAK_HOOK_MUSTAHIL'
    | 'RENCANA_TIDAK_DITEMUKAN'
    | 'BATCH_TIDAK_SAH'
  message: string
  suggestion: string
}

export type AffiliateV2AnglePlanResult = AffiliateV2AnglePlan | AffiliateV2AnglePlanRejection

// PRNG deterministik yang sama polanya dengan bank CTA Paket 4.
function hashSeed(seed: string | number): number {
  const text = String(seed)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function mulberry32(state: number): () => number {
  let a = state >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

function rejection(
  code: AffiliateV2AnglePlanRejection['code'],
  message: string,
  suggestion: string,
): AffiliateV2AnglePlanRejection {
  return { ok: false, code, message, suggestion }
}

/**
 * Susun rencana angle satu batch. Murni dan deterministik: seed yang sama
 * menghasilkan rencana yang sama persis, tanpa panggilan keluar dan tanpa
 * menyentuh saldo. Kegagalan selalu berupa penolakan terstruktur.
 */
export function planAffiliateV2Angles(
  input: AffiliateV2AnglePlanInput,
): AffiliateV2AnglePlanResult {
  const card = affiliateV2StyleCard(input.style)
  const mode = input.mode ?? card.default_mode
  const batchSize = input.batch_size

  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    return rejection(
      'BATCH_TIDAK_SAH',
      'Jumlah video dalam batch tidak sah.',
      'Pilih jumlah video 5, 10, atau 15.',
    )
  }
  if (input.truth_status === 'draft') {
    return rejection(
      'TRUTH_SHEET_BELUM_TERKONFIRMASI',
      'Ringkasan fakta produk belum dikonfirmasi.',
      'Konfirmasi ringkasan produk dulu sebelum membuat rencana angle.',
    )
  }
  if (!input.backgrounds_override && !affiliateV2StyleOffered(input.style, input.category, mode)) {
    return rejection(
      'GAYA_TIDAK_DITAWARKAN',
      'Gaya ini tidak ditawarkan untuk kategori dan mode tersebut.',
      'Pilih gaya atau mode lain untuk produk ini.',
    )
  }

  const backgrounds = input.backgrounds_override
    ? [...new Set(input.backgrounds_override)]
    : affiliateV2BackgroundsFor(input.style, input.category, mode).map((entry) => entry.name)
  if (backgrounds.length < batchSize) {
    return rejection(
      'BANK_BACKGROUND_KURANG',
      `Background yang cocok hanya ${backgrounds.length}, kurang dari ${batchSize} video karena background harus berbeda semua.`,
      'Kurangi jumlah video dalam batch atau ganti gaya.',
    )
  }

  // Pain point truth sheet lebih dulu, dilengkapi bank momen kategori.
  const truthPainPoints = [...new Set((input.pain_points ?? []).map((p) => p.trim()).filter(Boolean))]
  const momentBank = AFFILIATE_V2_MOMENT_BANKS[input.category].filter(
    (moment) => !truthPainPoints.includes(moment),
  )
  const painPool = [...truthPainPoints, ...momentBank]
  const hookTypes = card.hook_types
  if (hookTypes.length * painPool.length < batchSize) {
    return rejection(
      'KOMBINASI_HOOK_PAIN_KURANG',
      'Kombinasi jenis hook dan pain point tidak cukup untuk batch sebesar ini.',
      'Tambahkan pain point di ringkasan produk atau kurangi jumlah video.',
    )
  }
  // Jarak hook minimal 4 pada batch besar butuh cukup jenis hook berputar.
  const hookTypesNeeded = Math.min(batchSize, AFFILIATE_V2_HOOK_MIN_SPACING)
  if (hookTypes.length < hookTypesNeeded) {
    return rejection(
      'JARAK_HOOK_MUSTAHIL',
      'Jenis hook gaya ini terlalu sedikit untuk menjaga jarak antarvideo.',
      'Kurangi jumlah video dalam batch atau ganti gaya.',
    )
  }

  const history = input.history ?? []
  const historyPairs = new Set(history.map((entry) => `${entry.hook_type}|${entry.pain_point}`))
  const historyBackgrounds = new Set(history.map((entry) => entry.background))

  const random = mulberry32(hashSeed(input.seed))
  const shuffledBackgrounds = shuffled(backgrounds, random)
  const shuffledMoments = shuffled(momentBank, random)
  const painCandidatesBase = [...truthPainPoints, ...shuffledMoments]
  const actions = affiliateV2ActionsFor(input.style, input.category)
  const cameras = affiliateV2CamerasFor(mode)
  const outfitLights = outfitLightPool(mode)
  const ctaIndices = affiliateV2CtaRotationIndices(batchSize, input.seed)

  // Urutan kandidat lunak diacak sekali dari seed lalu dirotasikan per
  // video; pengulangan hanya terjadi sesudah kolamnya habis, sesuai urutan
  // pelonggaran desain (pakaian/cahaya, emosi, kamera).
  const emotionOrder = shuffled(card.emotion_range, random)
  const cameraOrder = shuffled(cameras, random)
  const outfitOrder = shuffled(outfitLights, random)
  const actionOrder = shuffled(actions, random)
  const pickRotating = <T,>(order: T[], index: number): T => order[index % order.length]

  interface Partial {
    hook_type: AffiliateV2HookType
    pain_point: string
    background: string
  }
  const chosen: Partial[] = []
  const usedBackgrounds = new Set<string>()
  const usedPairs = new Set<string>()
  let attempts = 0
  const attemptBudget = AFFILIATE_V2_PLAN_MAX_ATTEMPTS_PER_VIDEO * batchSize

  // Pencarian mundur atas dimensi terkunci (hook, pain point, background).
  // Kandidat bebas riwayat dicoba lebih dulu di setiap posisi, jadi riwayat
  // campaign sebelumnya terhindari selama kombinasi sah lain masih ada.
  const search = (index: number): boolean => {
    if (index >= batchSize) return true
    if (++attempts > attemptBudget) return false

    const recentHooks = new Set(
      chosen.slice(-(AFFILIATE_V2_HOOK_MIN_SPACING - 1)).map((entry) => entry.hook_type),
    )
    const hookCandidates = shuffled(
      hookTypes.filter((hook) => !recentHooks.has(hook)),
      mulberry32(hashSeed(`${input.seed}:hook:${index}:${attempts}`)),
    )
    // Pain point truth sheet didahulukan pada video-video awal, lalu
    // rotasi menyebar pemakaian ke bank momen.
    const painOffset = painCandidatesBase.length === 0 ? 0 : index % painCandidatesBase.length
    const painCandidates = [
      ...painCandidatesBase.slice(painOffset),
      ...painCandidatesBase.slice(0, painOffset),
    ]
    const backgroundCandidates = [
      ...shuffledBackgrounds.filter((bg) => !historyBackgrounds.has(bg)),
      ...shuffledBackgrounds.filter((bg) => historyBackgrounds.has(bg)),
    ]

    for (const hook of hookCandidates) {
      const painsForHook = [
        ...painCandidates.filter((pain) => !historyPairs.has(`${hook}|${pain}`)),
        ...painCandidates.filter((pain) => historyPairs.has(`${hook}|${pain}`)),
      ]
      for (const pain of painsForHook) {
        const pair = `${hook}|${pain}`
        if (usedPairs.has(pair)) continue
        for (const background of backgroundCandidates) {
          if (usedBackgrounds.has(background)) continue
          chosen.push({ hook_type: hook, pain_point: pain, background })
          usedPairs.add(pair)
          usedBackgrounds.add(background)
          if (search(index + 1)) return true
          chosen.pop()
          usedPairs.delete(pair)
          usedBackgrounds.delete(background)
          if (attempts > attemptBudget) return false
        }
      }
    }
    return false
  }

  if (!search(0)) {
    return rejection(
      'RENCANA_TIDAK_DITEMUKAN',
      'Kombinasi angle unik tidak ditemukan untuk batch ini.',
      'Kurangi jumlah video dalam batch atau ganti gaya, lalu coba lagi. Saldo tidak terpakai.',
    )
  }

  const cards: AffiliateV2AngleCard[] = chosen.map((entry, index) => ({
    index,
    hook_type: entry.hook_type,
    emotion: pickRotating(emotionOrder, index),
    pain_point: entry.pain_point,
    action: pickRotating(actionOrder, index),
    background: entry.background,
    camera: pickRotating(cameraOrder, index),
    outfit_light: pickRotating(outfitOrder, index),
    cta_index: ctaIndices[index],
    seed: `${input.seed}#${index}`,
  }))

  const relaxations: AffiliateV2PlanRelaxation[] = []
  const repeats = (values: string[]) => new Set(values).size < values.length
  if (repeats(cards.map((entry) => entry.outfit_light))) relaxations.push('outfit_light_berulang')
  if (repeats(cards.map((entry) => entry.emotion))) relaxations.push('emosi_berulang')
  if (repeats(cards.map((entry) => entry.camera))) relaxations.push('kamera_berulang')
  if (repeats(cards.map((entry) => entry.action))) relaxations.push('aksi_berulang')

  return {
    ok: true,
    cards,
    style: input.style,
    category: input.category,
    platform: input.platform,
    mode,
    seed: String(input.seed),
    versions: {
      style_card: card.version,
      background_bank: AFFILIATE_V2_BACKGROUND_BANK_VERSION,
      moment_bank: AFFILIATE_V2_MOMENT_BANK_VERSION,
      cta_bank: AFFILIATE_V2_CTA_BANK_VERSION,
    },
    relaxations,
  }
}
