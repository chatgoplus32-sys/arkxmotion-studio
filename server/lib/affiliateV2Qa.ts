// ─── Gerbang QA Affiliate Automation V2 ──────────────────────────────────
// Fase 2 Paket 5 (29 Des 2026): QA memeriksa file final hasil finishing
// Paket 4 saja — file persis yang akan diserahkan. Lolos menjadi
// `delivered` dengan result_url = final_file_url; gagal terklasifikasi
// berakhir `failed_terminal` + refund idempoten Paket 3, kecuali
// penangan retry Paket 6 dari worker mengintersepsi `tindakan_saran`
// menjadi retrying (generate ulang/ulang QA/bisukan ekor).
// QA yang error/timeout tidak pernah meloloskan video dan tidak
// menggantung: ia terklasifikasi qa_error/qa_timeout lalu terminal.
//
// Ambang adalah data berversi (AFFILIATE_V2_QA_THRESHOLDS) dan tercatat
// utuh di setiap laporan QA, bukan angka tersembunyi di kode. Nilai
// visual/durasi bersifat sementara dari blueprint Bagian 14 dan
// dikalibrasi dari bukti live Paket 7-8, bukan keputusan final user.
//
// Fondasi transkrip lama (affiliateNarasi) dipakai untuk normalisasi
// kata, tetapi penilai ketat lamanya tidak dipakai apa adanya: ia
// mengasumsikan CTA lama "klik keranjang ..." dan akan menolak bentuk
// sah bank CTA V2 (mis. pertanyaan "Sudah cek keranjang kuningnya
// belum?"). Penilai audio V2 di sini menegakkan aturan blueprint atas
// dialog terkunci + CTA bank job ini.
//
// Adaptor nyata (ASR, probe, model visi) belum disambungkan dan
// gerbang kepatuhan belum lulus: layanan hanya berjalan bila adaptor
// disuntikkan eksplisit (test memakai mock; tidak ada kontak
// provider/media produksi dari paket ini). Flag V2 tetap mati.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  finishAffiliateV2Attempt,
  getAffiliateV2Batch,
  getAffiliateV2Campaign,
  getAffiliateV2Job,
  listAffiliateV2Jobs,
  transitionAffiliateV2Job,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import {
  refundAffiliateV2Job,
  type AffiliateV2WalletAdapter,
} from './affiliateV2Billing.js'
import { kataNormalAffiliate } from './affiliateNarasi.js'
import type { AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import type { AffiliateV2VisibleMode } from '../../shared/affiliateV2StyleCards.js'

/**
 * Ambang QA berversi. Cakupan dialog >=90%, CTA tepat sekali dan
 * terakhir, sapaan/loop/ekor nol adalah aturan blueprint. Toleransi
 * ASR yang didefinisikan: varian lisan/singkatan disamakan di kedua
 * sisi, imbuhan -nya/-mu/-ku panjang dilucuti, dan CTA boleh hilang
 * maksimal `ctaKataHilangMaks` kata bukan-kata-kunci (keranjang,
 * warna keranjang, dan kata terakhir CTA wajib terucap). Di luar itu
 * tidak ada toleransi diam-diam.
 */
export const AFFILIATE_V2_QA_THRESHOLDS = {
  version: 1,
  cakupanDialogMin: 0.9,
  ctaKataHilangMaks: 1,
  /** Kata asing/improvisasi di luar dialog, fraksi dari kata dialog. */
  kataAsingFraksiMaks: 0.2,
  durasiTargetDetik: 15,
  durasiToleransiDetik: 1.5,
  lebarMin: 540,
  tinggiMin: 960,
  /** Aspek vertikal 9:16 dengan toleransi pembulatan provider. */
  aspekTarget: 9 / 16,
  aspekToleransi: 0.03,
  /** Skor kemiripan sementara; dikalibrasi dari contoh nyata Paket 7. */
  skorProdukMin: 0.7,
  skorWajahMin: 0.7,
  /** Kemiripan transkrip antarvideo batch di atas ini = narasi identik. */
  kemiripanNarasiAntarVideoMaks: 0.95,
  minFinalBytes: 1024,
  stageTimeoutMs: 3 * 60_000,
  claimLeaseMs: 10 * 60_000,
} as const

export type AffiliateV2QaThresholds = {
  [K in keyof typeof AFFILIATE_V2_QA_THRESHOLDS]: number
}

/** Klasifikasi kegagalan QA; bahan retry terklasifikasi Paket 6. */
export type AffiliateV2QaClassification =
  | 'qa_sapaan'
  | 'qa_loop'
  | 'qa_ekor_sesudah_cta'
  | 'qa_cta_tidak_utuh'
  | 'qa_cta_bukan_terakhir'
  | 'qa_dialog_runtuh'
  | 'qa_improvisasi'
  | 'qa_narasi_identik'
  | 'qa_visual_tidak_lengkap'
  | 'qa_produk_tidak_sesuai'
  | 'qa_karakter_tidak_sesuai'
  | 'qa_background_tidak_sesuai'
  | 'qa_background_sama'
  | 'qa_watermark_tersisa'
  | 'qa_label_ai_belum'
  | 'qa_file_tidak_valid'
  | 'qa_billing_tidak_sesuai'
  | 'qa_tahap_tidak_tersedia'
  | 'qa_error'
  | 'qa_timeout'

export type AffiliateV2QaSuggestedAction =
  | 'generate_ulang'
  | 'bisukan_ekor_finishing'
  | 'ulang_qa'
  | 'terminal'

const TINDAKAN_SARAN: Record<AffiliateV2QaClassification, AffiliateV2QaSuggestedAction> = {
  qa_sapaan: 'generate_ulang',
  qa_loop: 'generate_ulang',
  // Ekor saja dengan dialog utuh boleh dibisukan di finishing lalu
  // diverifikasi ulang (blueprint Paket 6); klasifikasi ini hanya
  // menjadi primer bila tidak ada kegagalan audio lain.
  qa_ekor_sesudah_cta: 'bisukan_ekor_finishing',
  qa_cta_tidak_utuh: 'generate_ulang',
  qa_cta_bukan_terakhir: 'generate_ulang',
  qa_dialog_runtuh: 'generate_ulang',
  qa_improvisasi: 'generate_ulang',
  qa_narasi_identik: 'generate_ulang',
  qa_visual_tidak_lengkap: 'ulang_qa',
  qa_produk_tidak_sesuai: 'generate_ulang',
  qa_karakter_tidak_sesuai: 'generate_ulang',
  qa_background_tidak_sesuai: 'generate_ulang',
  qa_background_sama: 'generate_ulang',
  qa_watermark_tersisa: 'generate_ulang',
  qa_label_ai_belum: 'terminal',
  qa_file_tidak_valid: 'generate_ulang',
  qa_billing_tidak_sesuai: 'terminal',
  qa_tahap_tidak_tersedia: 'terminal',
  qa_error: 'ulang_qa',
  qa_timeout: 'ulang_qa',
}

/** Prioritas klasifikasi primer bila beberapa kegagalan sekaligus. */
const PRIORITAS: AffiliateV2QaClassification[] = [
  'qa_billing_tidak_sesuai',
  'qa_label_ai_belum',
  'qa_tahap_tidak_tersedia',
  'qa_error',
  'qa_timeout',
  'qa_file_tidak_valid',
  'qa_watermark_tersisa',
  'qa_sapaan',
  'qa_loop',
  'qa_dialog_runtuh',
  'qa_cta_tidak_utuh',
  'qa_narasi_identik',
  'qa_improvisasi',
  'qa_produk_tidak_sesuai',
  'qa_karakter_tidak_sesuai',
  'qa_background_tidak_sesuai',
  'qa_background_sama',
  'qa_visual_tidak_lengkap',
  'qa_ekor_sesudah_cta',
  'qa_cta_bukan_terakhir',
]

export class AffiliateV2QaError extends Error {
  code: string
  classification: AffiliateV2QaClassification
  constructor(code: string, message: string, classification: AffiliateV2QaClassification) {
    super(message)
    this.code = code
    this.classification = classification
  }
}

// ─── Bentuk pengamatan adaptor ─────────────────────────────────────────────
export interface AffiliateV2QaContext {
  job: AffiliateV2Job
  style: AffiliateV2Style
  visibleMode: AffiliateV2VisibleMode
  platform: string
  characterSource: 'ai_default' | 'face_photo'
  attemptNumber: number
  /** File final Paket 4; satu-satunya file yang boleh diperiksa QA. */
  finalFileUrl: string
  finalFileKey: string
  idempotencyKey: string
}

export interface AffiliateV2QaTranscript {
  teks: string
  kata?: { kata: string; mulai_detik: number; selesai_detik: number }[]
  metode?: string
  biaya?: number
  latensi_ms?: number
}

export interface AffiliateV2QaProbe {
  durationSeconds?: number
  width?: number
  height?: number
  mimeType?: string
  hasAudio?: boolean
  playable?: boolean
  bytes?: number
  sha256?: string
}

export interface AffiliateV2QaFrame {
  posisi: 'awal' | 'tengah' | 'akhir'
  produk_terlihat: boolean
  jumlah_produk: number
  produk_sesuai: boolean
  morphing_parah: boolean
  jumlah_orang: number
  wajah_terlihat: boolean
  mulut_terlihat: boolean
  /** null bila tidak ada referensi wajah (karakter AI bawaan). */
  wajah_sesuai_referensi: boolean | null
  background_sesuai: boolean
  background_kosong: boolean
  watermark_terlihat: boolean
  teks_logo_mengganggu: boolean
  safe_zone: boolean
}

export interface AffiliateV2QaVisual {
  frames: AffiliateV2QaFrame[]
  skor_produk?: number | null
  skor_wajah?: number | null
  /** Orang yang sama konsisten antarframe (mode wajah). */
  karakter_konsisten?: boolean
  /** Deskripsi/id background teramati, untuk cek beda antarvideo. */
  background_teramati?: string
  metode?: string
  biaya?: number
  latensi_ms?: number
}

/**
 * Adaptor QA: satu-satunya pintu layanan ini ke ASR, probe file, dan
 * pemeriksa visual atas file final. Test memakai mock; adaptor nyata
 * disambungkan sesudah gerbang kepatuhan, bukan di paket ini.
 */
export interface AffiliateV2QaAdapter {
  transkripFinal(ctx: AffiliateV2QaContext): Promise<AffiliateV2QaTranscript>
  probeFinal(ctx: AffiliateV2QaContext): Promise<AffiliateV2QaProbe>
  nilaiVisual(ctx: AffiliateV2QaContext): Promise<AffiliateV2QaVisual>
}

export interface AffiliateV2QaOptions {
  database?: Database.Database
  adapter: AffiliateV2QaAdapter
  thresholds?: Partial<AffiliateV2QaThresholds>
  wallet?: AffiliateV2WalletAdapter
  /**
   * Label AI diwajibkan gerbang kepatuhan. Bawaan false karena
   * keputusan belum ada: laporan mencatatnya menunggu dan TIDAK
   * mengklaim lolos label; bila true, file tanpa label diterapkan
   * gagal QA.
   */
  aiLabelRequired?: boolean
  /**
   * Penangan retry terklasifikasi Paket 6 (disuntikkan worker). Tanpa
   * ini perilaku Paket 5 dipertahankan: gagal terminal + refund.
   */
  tanganiKegagalan?: (
    info: AffiliateV2QaFailureInfo,
  ) => AffiliateV2QaFailureDecision | Promise<AffiliateV2QaFailureDecision>
  now?: () => Date
  log?: (message: string) => void
}

export interface AffiliateV2QaResult {
  job: AffiliateV2Job
  outcome: 'delivered' | 'failed_terminal' | 'retrying' | 'sudah_selesai' | 'diklaim_proses_lain'
  classification?: AffiliateV2QaClassification
  suggestedAction?: AffiliateV2QaSuggestedAction
  /** File final berubah (bisukan ekor) untuk QA ulang; worker memasangnya. */
  retryFinalFile?: { url: string; key: string; file: Record<string, unknown> }
}

/** Info kegagalan QA untuk penangan retry Paket 6. */
export interface AffiliateV2QaFailureInfo {
  userId: number
  jobId: number
  job: AffiliateV2Job
  classification: AffiliateV2QaClassification
  suggestedAction: AffiliateV2QaSuggestedAction
  code: string
  message: string
  report: Record<string, unknown>
}

export type AffiliateV2QaFailureDecision =
  | { aksi: 'terminal' }
  | {
      aksi: 'retry'
      target: 'queued' | 'finishing' | 'qa'
      retry: Record<string, unknown>
      retryNotBefore: string | null
      finalFile?: { url: string; key: string; file: Record<string, unknown> }
    }

export function kunciQaAffiliateV2(jobId: number, attemptNumber: number): string {
  return `affiliate-v2-qa:${jobId}:${attemptNumber}`
}

// ─── Penilai audio murni ───────────────────────────────────────────────────
const PETA_ASR: Record<string, string> = {
  nggak: 'tidak', enggak: 'tidak', ngga: 'tidak', gak: 'tidak', ga: 'tidak',
  keranjangnya: 'keranjang', kuningnya: 'kuning', oranyenya: 'oranye',
  bgt: 'banget', udah: 'sudah', aja: 'saja', kalo: 'kalau',
  blm: 'belum', sdh: 'sudah', yg: 'yang', dgn: 'dengan', utk: 'untuk', krn: 'karena',
}

export function kataBandingQaAffiliateV2(teks: string): string[] {
  return kataNormalAffiliate(teks)
    .flatMap((k) => (PETA_ASR[k] || k).split('-'))
    .filter(Boolean)
    .map((k) =>
      k.length >= 7 && /(nya|mu|ku)$/.test(k) && !/^(hanya|punya)$/.test(k)
        ? k.replace(/(nya|mu|ku)$/, '')
        : k,
    )
}

function lcsPanjang(a: string[], b: string[]): number {
  const dp = new Array(b.length + 1).fill(0)
  for (const ka of a) {
    let prev = 0
    for (let j = 0; j < b.length; j++) {
      const tmp = dp[j + 1]
      dp[j + 1] = ka === b[j] ? prev + 1 : Math.max(dp[j + 1], dp[j])
      prev = tmp
    }
  }
  return dp[b.length]
}

export interface AffiliateV2QaAudioResult {
  lolos: boolean
  kegagalan: AffiliateV2QaClassification[]
  cakupan: number
  kataDialog: number
  kataTranskrip: number
  ctaTerucap: number
  ekor: string[]
  sapaan: string[]
}

/**
 * Nilai transkrip terhadap dialog terkunci + CTA bank job ini.
 * Bentuk pertanyaan bank diterima sebagai CTA lengkap: tanda tanya
 * dan intonasi tidak dinilai, kata-katanya yang wajib utuh, tepat
 * sekali, dan menjadi ucapan terakhir.
 */
export function nilaiAudioQaAffiliateV2(
  transkrip: string,
  dialog: string,
  cta: string,
  thresholds: AffiliateV2QaThresholds = AFFILIATE_V2_QA_THRESHOLDS,
): AffiliateV2QaAudioResult {
  const t = kataBandingQaAffiliateV2(transkrip)
  const s = kataBandingQaAffiliateV2(dialog)
  const kataCta = kataBandingQaAffiliateV2(cta)
  const kegagalan = new Set<AffiliateV2QaClassification>()

  const polaSapaan = /^(ha+l+o+|he+l+o+|ha+i+|he+i+|assalamualaikum|selamat|kenalkan|perkenalkan)$/
  const sapaan = t.filter((k) => polaSapaan.test(k) || /^(ha+l+o+){2,}$/.test(k))
  if (sapaan.length > 0) kegagalan.add('qa_sapaan')

  const cakupan = s.length ? lcsPanjang(s, t) / s.length : 0
  if (!s.length || t.length < 2 || cakupan < thresholds.cakupanDialogMin) {
    kegagalan.add('qa_dialog_runtuh')
  }

  // Kemunculan CTA: urutan kata CTA utuh, atau hilang maksimal
  // ctaKataHilangMaks kata bukan-kata-kunci. Kata kunci (keranjang,
  // warna, kata terakhir) tidak pernah boleh hilang.
  const kataKunci = new Set<string>(
    kataCta.filter((k) => k === 'keranjang' || k === 'kuning' || k === 'oranye'),
  )
  if (kataCta.length) kataKunci.add(kataCta[kataCta.length - 1])
  interface Kemunculan { mulai: number; selesai: number; hilang: number }
  const kemunculan: Kemunculan[] = []
  if (kataCta.length) {
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== kataCta[0]) continue
      let j = i
      let hilang = 0
      let cocok = true
      for (let k = 0; k < kataCta.length; k++) {
        if (t[j] === kataCta[k]) {
          j += 1
        } else if (!kataKunci.has(kataCta[k]) && hilang < thresholds.ctaKataHilangMaks) {
          hilang += 1
        } else {
          cocok = false
          break
        }
      }
      if (cocok) {
        kemunculan.push({ mulai: i, selesai: j, hilang })
        i = j - 1
      }
    }
  }
  const ctaTerucap = kemunculan.length
  let ekor: string[] = []
  if (ctaTerucap === 0) {
    kegagalan.add('qa_cta_tidak_utuh')
  } else {
    if (ctaTerucap > 1) kegagalan.add('qa_loop')
    const terakhir = kemunculan[kemunculan.length - 1]
    ekor = t.slice(terakhir.selesai)
    if (ekor.length > 0) {
      kegagalan.add('qa_ekor_sesudah_cta')
      kegagalan.add('qa_cta_bukan_terakhir')
    }
  }
  // Frasa keranjang berulang melebihi dialog = loop walau bentuk CTA
  // persisnya hanya muncul sekali.
  const hitungKeranjang = (arr: string[]) => arr.filter((k) => k === 'keranjang').length
  if (hitungKeranjang(t) > Math.max(1, hitungKeranjang(s))) kegagalan.add('qa_loop')

  // Loop frasa/kata berurutan melebihi dialog terkunci.
  const hitungBigram = (arr: string[]) => {
    const m = new Map<string, number>()
    for (let i = 0; i + 1 < arr.length; i++) {
      const b = `${arr[i]} ${arr[i + 1]}`
      m.set(b, (m.get(b) || 0) + 1)
    }
    return m
  }
  const bigramS = hitungBigram(s)
  for (const [b, n] of hitungBigram(t)) {
    if (n > 1 && n > (bigramS.get(b) || 0)) kegagalan.add('qa_loop')
  }
  for (let i = 0; i + 1 < t.length; i++) {
    if (t[i].length >= 3 && t[i] === t[i + 1]) {
      const diDialog = s.some((k, j) => k === t[i] && s[j + 1] === t[i])
      if (!diDialog) kegagalan.add('qa_loop')
    }
  }

  // Improvisasi: kata di luar dialog melebihi toleransi ASR. Kata
  // ekor/sapaan sudah terklasifikasi sendiri, tetap dihitung di sini
  // hanya bila jumlahnya besar.
  const setS = new Set(s)
  const asing = t.filter((k) => k.length >= 3 && !setS.has(k))
  if (s.length && asing.length > Math.max(2, Math.floor(s.length * thresholds.kataAsingFraksiMaks))) {
    kegagalan.add('qa_improvisasi')
  }

  return {
    lolos: kegagalan.size === 0,
    kegagalan: [...kegagalan],
    cakupan: Math.round(cakupan * 1000) / 1000,
    kataDialog: s.length,
    kataTranskrip: t.length,
    ctaTerucap,
    ekor,
    sapaan,
  }
}

// ─── Penilai visual/file/billing murni ─────────────────────────────────────
export interface AffiliateV2QaSectionResult {
  lolos: boolean
  kegagalan: AffiliateV2QaClassification[]
  alasan: string[]
}

function hasilBagian(
  kegagalan: AffiliateV2QaClassification[],
  alasan: string[],
): AffiliateV2QaSectionResult {
  return { lolos: kegagalan.length === 0, kegagalan, alasan }
}

const MODE_WAJAH: AffiliateV2VisibleMode[] = ['face_product', 'face_only']

export function nilaiVisualQaAffiliateV2(
  visual: AffiliateV2QaVisual,
  konteks: {
    visibleMode: AffiliateV2VisibleMode
    characterSource: 'ai_default' | 'face_photo'
    /** Background teramati video lain dalam batch yang sudah QA. */
    backgroundSaudara?: string[]
  },
  thresholds: AffiliateV2QaThresholds = AFFILIATE_V2_QA_THRESHOLDS,
): AffiliateV2QaSectionResult {
  const kegagalan = new Set<AffiliateV2QaClassification>()
  const alasan: string[] = []
  const posisi = new Set((visual.frames ?? []).map((f) => f.posisi))
  if (!posisi.has('awal') || !posisi.has('tengah') || !posisi.has('akhir')) {
    kegagalan.add('qa_visual_tidak_lengkap')
    alasan.push('frame awal/tengah/akhir tidak lengkap')
    return hasilBagian([...kegagalan], alasan)
  }
  for (const frame of visual.frames) {
    if (!frame.produk_terlihat || frame.jumlah_produk !== 1 || !frame.produk_sesuai || frame.morphing_parah) {
      kegagalan.add('qa_produk_tidak_sesuai')
      alasan.push(`produk frame ${frame.posisi} tidak sesuai/duplikat/morphing`)
    }
    if (!frame.background_sesuai || frame.background_kosong) {
      kegagalan.add('qa_background_tidak_sesuai')
      alasan.push(`background frame ${frame.posisi} tidak sesuai/kosong`)
    }
    if (frame.watermark_terlihat) {
      kegagalan.add('qa_watermark_tersisa')
      alasan.push(`watermark terlihat frame ${frame.posisi}`)
    }
    if (frame.teks_logo_mengganggu || !frame.safe_zone) {
      kegagalan.add('qa_visual_tidak_lengkap')
      alasan.push(`teks/logo mengganggu atau di luar safe zone frame ${frame.posisi}`)
    }
    if (MODE_WAJAH.includes(konteks.visibleMode)) {
      if (frame.jumlah_orang !== 1 || !frame.wajah_terlihat || !frame.mulut_terlihat) {
        kegagalan.add('qa_karakter_tidak_sesuai')
        alasan.push(`karakter frame ${frame.posisi} bukan satu orang berwajah/mulut terlihat`)
      }
      if (konteks.characterSource === 'face_photo' && frame.wajah_sesuai_referensi !== true) {
        kegagalan.add('qa_karakter_tidak_sesuai')
        alasan.push(`wajah frame ${frame.posisi} tidak sesuai referensi`)
      }
    } else if (frame.jumlah_orang !== 0 || frame.wajah_terlihat) {
      kegagalan.add('qa_karakter_tidak_sesuai')
      alasan.push(`mode ${konteks.visibleMode} frame ${frame.posisi} menampilkan orang/wajah`)
    }
  }
  if (visual.skor_produk == null || visual.skor_produk < thresholds.skorProdukMin) {
    kegagalan.add('qa_produk_tidak_sesuai')
    alasan.push(
      visual.skor_produk == null
        ? 'skor kemiripan produk tidak terverifikasi'
        : `skor produk ${visual.skor_produk} di bawah ambang ${thresholds.skorProdukMin}`,
    )
  }
  if (MODE_WAJAH.includes(konteks.visibleMode)) {
    if (visual.karakter_konsisten !== true) {
      kegagalan.add('qa_karakter_tidak_sesuai')
      alasan.push('karakter tidak konsisten antarframe')
    }
    if (
      konteks.characterSource === 'face_photo' &&
      (visual.skor_wajah == null || visual.skor_wajah < thresholds.skorWajahMin)
    ) {
      kegagalan.add('qa_karakter_tidak_sesuai')
      alasan.push(
        visual.skor_wajah == null
          ? 'skor kemiripan wajah tidak terverifikasi'
          : `skor wajah ${visual.skor_wajah} di bawah ambang ${thresholds.skorWajahMin}`,
      )
    }
  }
  if (
    visual.background_teramati &&
    (konteks.backgroundSaudara ?? []).includes(visual.background_teramati)
  ) {
    kegagalan.add('qa_background_sama')
    alasan.push('background sama dengan video lain dalam batch')
  }
  return hasilBagian([...kegagalan], alasan)
}

export function nilaiFileQaAffiliateV2(
  probe: AffiliateV2QaProbe,
  finalFile: Record<string, unknown>,
  thresholds: AffiliateV2QaThresholds = AFFILIATE_V2_QA_THRESHOLDS,
): AffiliateV2QaSectionResult {
  const kegagalan = new Set<AffiliateV2QaClassification>()
  const alasan: string[] = []
  const gagal = (sebab: string) => {
    kegagalan.add('qa_file_tidak_valid')
    alasan.push(sebab)
  }
  if (probe.playable !== true) gagal('file final tidak terbukti bisa diputar')
  if (probe.hasAudio !== true) gagal('file final tidak terbukti punya audio')
  if (!probe.mimeType || !['video/mp4', 'video/webm'].includes(probe.mimeType)) {
    gagal(`kontainer tidak dikenal: ${probe.mimeType ?? 'kosong'}`)
  }
  if (
    probe.durationSeconds == null ||
    Math.abs(probe.durationSeconds - thresholds.durasiTargetDetik) > thresholds.durasiToleransiDetik
  ) {
    gagal(`durasi ${probe.durationSeconds ?? 'kosong'} di luar toleransi 15 detik`)
  }
  if (!probe.width || !probe.height || probe.width < thresholds.lebarMin || probe.height < thresholds.tinggiMin) {
    gagal(`resolusi ${probe.width ?? '?'}x${probe.height ?? '?'} di bawah minimum`)
  } else if (Math.abs(probe.width / probe.height - thresholds.aspekTarget) > thresholds.aspekToleransi) {
    gagal(`aspek ${probe.width}x${probe.height} bukan vertikal 9:16`)
  }
  const bytes = probe.bytes ?? (typeof finalFile.bytes === 'number' ? finalFile.bytes : null)
  if (bytes == null || bytes < thresholds.minFinalBytes) gagal('ukuran file final tidak valid')
  if (probe.sha256 && finalFile.sha256 && probe.sha256 !== finalFile.sha256) {
    gagal('sha256 file yang diperiksa berbeda dari file final tercatat')
  }
  // Watermark Omni wajib terverifikasi bersih di finishing; QA tidak
  // meloloskan file yang catatan finishing-nya tidak membuktikannya.
  const watermark = (finalFile.watermark ?? {}) as Record<string, unknown>
  if (watermark.mode === 'omni' && watermark.terverifikasi !== true) {
    kegagalan.add('qa_watermark_tersisa')
    alasan.push('catatan finishing watermark Omni tidak terverifikasi')
  }
  return hasilBagian([...kegagalan], alasan)
}

export function nilaiBillingQaAffiliateV2(konteks: {
  chargeUsageId: number | null
  adminWaived: boolean
  refundedAt: string | null
  refundAmount: number
  finalFileUrl: string
  attemptCount: number
}): AffiliateV2QaSectionResult {
  const kegagalan = new Set<AffiliateV2QaClassification>()
  const alasan: string[] = []
  const gagal = (sebab: string) => {
    kegagalan.add('qa_billing_tidak_sesuai')
    alasan.push(sebab)
  }
  if (!konteks.chargeUsageId && !konteks.adminWaived) {
    gagal('charge tidak tercatat dan bukan admin waived')
  }
  if (konteks.refundedAt || konteks.refundAmount > 0) gagal('job sudah refund')
  if (!konteks.finalFileUrl) gagal('file final tidak tercatat')
  if (konteks.attemptCount < 1) gagal('belum ada percobaan generate tercatat')
  return hasilBagian([...kegagalan], alasan)
}

/** Kemiripan kata dua transkrip (LCS dua arah) untuk narasi identik. */
export function kemiripanTranskripQaAffiliateV2(a: string, b: string): number {
  const ka = kataBandingQaAffiliateV2(a)
  const kb = kataBandingQaAffiliateV2(b)
  if (!ka.length || !kb.length) return 0
  return Math.round((lcsPanjang(ka, kb) / Math.max(ka.length, kb.length)) * 1000) / 1000
}

function klasifikasiPrimer(
  kegagalan: AffiliateV2QaClassification[],
): AffiliateV2QaClassification | undefined {
  return PRIORITAS.find((k) => kegagalan.includes(k)) ?? kegagalan[0]
}

// ─── Layanan QA atas job ───────────────────────────────────────────────────
/**
 * Tanyakan penangan retry Paket 6; bila retry, pindahkan job ke
 * `retrying` (tanpa refund/charge ulang) dan kembalikan hasilnya.
 * Null berarti terminal seperti Paket 5.
 */
async function cobaRetryQa(
  options: AffiliateV2QaOptions,
  database: Database.Database,
  info: AffiliateV2QaFailureInfo,
  laporan: Record<string, unknown>,
): Promise<AffiliateV2QaResult | null> {
  if (!options.tanganiKegagalan) return null
  const keputusan = await options.tanganiKegagalan(info)
  if (keputusan.aksi !== 'retry') return null
  const retrying = transitionAffiliateV2Job(
    info.userId,
    info.jobId,
    'retrying',
    {
      error_code: info.code,
      error_message: info.message,
      retry_target: keputusan.target,
      retry_not_before: keputusan.retryNotBefore,
      retry: keputusan.retry,
      qa_report: laporan,
    },
    database,
  )
  return {
    job: retrying,
    outcome: 'retrying',
    classification: info.classification,
    suggestedAction: info.suggestedAction,
    retryFinalFile: keputusan.finalFile,
  }
}

export async function jalankanQaAffiliateV2(
  userId: number,
  jobId: number,
  options: AffiliateV2QaOptions,
): Promise<AffiliateV2QaResult> {
  const database = options.database ?? db
  const thresholds: AffiliateV2QaThresholds = {
    ...AFFILIATE_V2_QA_THRESHOLDS,
    ...options.thresholds,
  }
  const now = options.now ?? (() => new Date())
  const log = options.log ?? ((message: string) => console.log(message))
  ensureAffiliateV2Schema(database)

  const awal = getAffiliateV2Job(userId, jobId, database)
  if (!awal) {
    throw new AffiliateV2QaError('JOB_NOT_FOUND', 'Job tidak ditemukan.', 'qa_error')
  }
  // Idempotensi: QA yang sudah berakhir (delivered/terminal/refund)
  // tidak dijalankan ulang, tidak menggandakan delivered/refund.
  if (awal.status !== 'qa') {
    return { job: awal, outcome: 'sudah_selesai' }
  }

  const idempotencyKey = kunciQaAffiliateV2(jobId, awal.attempt_count)
  const cutoff = new Date(now().getTime() - thresholds.claimLeaseMs)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19)
  const klaim = database
    .prepare(
      `UPDATE affiliate_v2_job
         SET qa_idempotency_key = ?,
             qa_started_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status = 'qa'
         AND (qa_started_at IS NULL OR qa_started_at <= ?)`,
    )
    .run(idempotencyKey, jobId, userId, cutoff)
  if (klaim.changes === 0) {
    return {
      job: getAffiliateV2Job(userId, jobId, database)!,
      outcome: 'diklaim_proses_lain',
    }
  }

  const job = getAffiliateV2Job(userId, jobId, database)!
  const batch = getAffiliateV2Batch(userId, job.batch_id, database)
  const campaign = batch ? getAffiliateV2Campaign(userId, batch.campaign_id, database) : null
  const ctx: AffiliateV2QaContext = {
    job,
    style: campaign?.style_key ?? 'review_kamera',
    visibleMode: campaign?.visible_mode ?? 'face_product',
    platform: campaign?.platform ?? '',
    characterSource: campaign?.character_source ?? 'ai_default',
    attemptNumber: job.attempt_count,
    finalFileUrl: job.final_file_url,
    finalFileKey: job.final_file_key,
    idempotencyKey,
  }
  const durasiTahapMs: Record<string, number> = {}
  const tMulai = now().getTime()

  async function tahap<T>(nama: string, jalan: () => Promise<T>): Promise<T> {
    const t0 = now().getTime()
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        jalan(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new AffiliateV2QaError(
                  'QA_TIMEOUT',
                  `Tahap QA ${nama} melewati batas waktu.`,
                  'qa_timeout',
                ),
              ),
            thresholds.stageTimeoutMs,
          )
          timeout.unref?.()
        }),
      ])
    } catch (error) {
      if (error instanceof AffiliateV2QaError) throw error
      throw new AffiliateV2QaError(
        `QA_${nama.toUpperCase()}_ERROR`,
        error instanceof Error ? error.message : `Tahap QA ${nama} error.`,
        'qa_error',
      )
    } finally {
      if (timeout) clearTimeout(timeout)
      durasiTahapMs[nama] = Math.max(0, now().getTime() - t0)
    }
  }

  const labelAiCatatan = ((job.final_file.label_ai ?? {}) as Record<string, unknown>).status
  const laporanDasar = {
    qa_version: thresholds.version,
    ambang: thresholds,
    idempotency_key: idempotencyKey,
    attempt_number: job.attempt_count,
    final_file_url: job.final_file_url,
    // Keadaan label AI apa adanya; tidak pernah diklaim lolos selama
    // gerbang kepatuhan belum diputuskan.
    label_ai: {
      status: typeof labelAiCatatan === 'string' ? labelAiCatatan : 'tidak_tercatat',
      diwajibkan: options.aiLabelRequired === true,
      dinilai: labelAiCatatan === 'diterapkan',
    },
  }

  try {
    if (!job.final_file_url) {
      throw new AffiliateV2QaError(
        'QA_FINAL_FILE_TIDAK_ADA',
        'File final tidak tercatat; QA tidak memeriksa raw upstream.',
        'qa_file_tidak_valid',
      )
    }
    const [transkrip, probe, visual] = await Promise.all([
      tahap('transkrip', () => options.adapter.transkripFinal(ctx)),
      tahap('probe', () => options.adapter.probeFinal(ctx)),
      tahap('visual', () => options.adapter.nilaiVisual(ctx)),
    ])

    // Saudara batch yang sudah QA: narasi/background tidak boleh sama.
    const saudara = listAffiliateV2Jobs(userId, job.batch_id, database).filter(
      (j) => j.id !== job.id,
    )
    const transkripSaudara = saudara
      .map((j) => (j.qa_report as Record<string, unknown> | null)?.transkrip)
      .filter((x): x is string => typeof x === 'string' && x.length > 0)
    const backgroundSaudara = saudara
      .map(
        (j) =>
          ((j.qa_report as Record<string, unknown> | null)?.visual as
            | Record<string, unknown>
            | undefined)?.background_teramati,
      )
      .filter((x): x is string => typeof x === 'string' && x.length > 0)

    const audio = nilaiAudioQaAffiliateV2(transkrip.teks, job.dialog, job.cta, thresholds)
    const visualHasil = nilaiVisualQaAffiliateV2(
      visual,
      {
        visibleMode: ctx.visibleMode,
        characterSource: ctx.characterSource,
        backgroundSaudara,
      },
      thresholds,
    )
    const fileHasil = nilaiFileQaAffiliateV2(probe, job.final_file, thresholds)
    const billingHasil = nilaiBillingQaAffiliateV2({
      chargeUsageId: job.charge_usage_id,
      adminWaived:
        (batch?.price_snapshot as Record<string, unknown> | undefined)?.admin_waived === true,
      refundedAt: job.refunded_at,
      refundAmount: job.refund_amount,
      finalFileUrl: job.final_file_url,
      attemptCount: job.attempt_count,
    })

    const kegagalan = new Set<AffiliateV2QaClassification>([
      ...audio.kegagalan,
      ...visualHasil.kegagalan,
      ...fileHasil.kegagalan,
      ...billingHasil.kegagalan,
    ])
    const kemiripanMaks = transkripSaudara.reduce(
      (maks, lain) => Math.max(maks, kemiripanTranskripQaAffiliateV2(transkrip.teks, lain)),
      0,
    )
    if (kemiripanMaks >= thresholds.kemiripanNarasiAntarVideoMaks) {
      kegagalan.add('qa_narasi_identik')
    }
    if (options.aiLabelRequired && labelAiCatatan !== 'diterapkan') {
      kegagalan.add('qa_label_ai_belum')
    }

    const laporan = {
      ...laporanDasar,
      tahap: kegagalan.size === 0 ? 'qa_lolos' : 'qa_gagal',
      lolos: kegagalan.size === 0,
      kegagalan: [...kegagalan],
      transkrip: transkrip.teks,
      transkrip_kata: transkrip.kata ?? null,
      asr: {
        metode: transkrip.metode ?? null,
        biaya: transkrip.biaya ?? null,
        latensi_ms: transkrip.latensi_ms ?? null,
      },
      audio,
      visual: {
        ...visualHasil,
        skor_produk: visual.skor_produk ?? null,
        skor_wajah: visual.skor_wajah ?? null,
        background_teramati: visual.background_teramati ?? null,
        metode: visual.metode ?? null,
        biaya: visual.biaya ?? null,
        latensi_ms: visual.latensi_ms ?? null,
        frames: visual.frames,
      },
      file: { ...fileHasil, probe },
      billing: billingHasil,
      kemiripan_narasi_antar_video: kemiripanMaks,
      durasi_tahap_ms: durasiTahapMs,
      durasi_qa_ms: Math.max(0, now().getTime() - tMulai),
      selesai_at: now().toISOString(),
    }

    if (kegagalan.size === 0) {
      try {
        finishAffiliateV2Attempt(
          userId,
          jobId,
          { qa_classification: 'qa_lolos' },
          database,
        )
      } catch {
        // Attempt sudah tertutup tahap sebelumnya; laporan QA tetap
        // tercatat di qa_report_json.
      }
      // result_url persis file final yang diperiksa; mesin status
      // menolak file lain.
      const sesudah = transitionAffiliateV2Job(
        userId,
        jobId,
        'delivered',
        { result_url: job.final_file_url, qa_report: laporan, error_code: '', error_message: '' },
        database,
      )
      return { job: sesudah, outcome: 'delivered' }
    }

    const primer = klasifikasiPrimer([...kegagalan])!
    const tindakan = TINDAKAN_SARAN[primer]
    try {
      finishAffiliateV2Attempt(
        userId,
        jobId,
        { qa_classification: primer, retry_reason: [...kegagalan].join(',') },
        database,
      )
    } catch {
      // Status berikutnya tetap dicatat di bawah.
    }
    const laporanGagal = { ...laporan, klasifikasi: primer, tindakan_saran: tindakan }
    const retry = await cobaRetryQa(
      options,
      database,
      {
        userId,
        jobId,
        job: getAffiliateV2Job(userId, jobId, database) ?? job,
        classification: primer,
        suggestedAction: tindakan,
        code: `QA_GAGAL_${primer.toUpperCase()}`,
        message: `QA gagal: ${[...kegagalan].join(', ')}`,
        report: laporanGagal,
      },
      laporanGagal,
    )
    if (retry) return retry
    const terminal = transitionAffiliateV2Job(
      userId,
      jobId,
      'failed_terminal',
      {
        error_code: `QA_GAGAL_${primer.toUpperCase()}`,
        error_message: `QA gagal: ${[...kegagalan].join(', ')}`,
        qa_report: laporanGagal,
      },
      database,
    )
    try {
      refundAffiliateV2Job(userId, jobId, { wallet: options.wallet, database })
    } catch (refundError) {
      log(
        `[affiliate-v2] refund QA job ${jobId} tertunda: ${(refundError as Error)?.message || refundError}`,
      )
    }
    return {
      job: getAffiliateV2Job(userId, jobId, database) ?? terminal,
      outcome: 'failed_terminal',
      classification: primer,
      suggestedAction: tindakan,
    }
  } catch (error) {
    const gagal =
      error instanceof AffiliateV2QaError
        ? error
        : new AffiliateV2QaError(
            'QA_ERROR',
            error instanceof Error ? error.message : 'QA error.',
            'qa_error',
          )
    const tindakan = TINDAKAN_SARAN[gagal.classification]
    // QA error/timeout tidak meloloskan dan tidak menggantung.
    try {
      finishAffiliateV2Attempt(
        userId,
        jobId,
        { qa_classification: gagal.classification, retry_reason: gagal.code },
        database,
      )
    } catch {
      // Status berikutnya tetap dicatat di bawah.
    }
    const laporanError = {
      ...laporanDasar,
      tahap: 'qa_error',
      lolos: false,
      kegagalan: [gagal.classification],
      klasifikasi: gagal.classification,
      tindakan_saran: tindakan,
      durasi_tahap_ms: durasiTahapMs,
      durasi_qa_ms: Math.max(0, now().getTime() - tMulai),
      selesai_at: now().toISOString(),
    }
    const retry = await cobaRetryQa(
      options,
      database,
      {
        userId,
        jobId,
        job: getAffiliateV2Job(userId, jobId, database) ?? job,
        classification: gagal.classification,
        suggestedAction: tindakan,
        code: gagal.code,
        message: gagal.message,
        report: laporanError,
      },
      laporanError,
    )
    if (retry) return retry
    const terminal = transitionAffiliateV2Job(
      userId,
      jobId,
      'failed_terminal',
      {
        error_code: gagal.code,
        error_message: gagal.message,
        qa_report: laporanError,
      },
      database,
    )
    try {
      refundAffiliateV2Job(userId, jobId, { wallet: options.wallet, database })
    } catch (refundError) {
      log(
        `[affiliate-v2] refund QA job ${jobId} tertunda: ${(refundError as Error)?.message || refundError}`,
      )
    }
    return {
      job: getAffiliateV2Job(userId, jobId, database) ?? terminal,
      outcome: 'failed_terminal',
      classification: gagal.classification,
      suggestedAction: tindakan,
    }
  }
}

/**
 * Job `qa` yang klaimnya kosong/basi (peninggalan restart atau belum
 * diambil) untuk dipulihkan worker. Klaim segar proses lain tidak
 * dikembalikan.
 */
export function daftarQaAffiliateV2Tertunda(
  options: {
    database?: Database.Database
    thresholds?: Partial<AffiliateV2QaThresholds>
    now?: () => Date
    limit?: number
  } = {},
): { id: number; user_id: number }[] {
  const database = options.database ?? db
  const thresholds: AffiliateV2QaThresholds = {
    ...AFFILIATE_V2_QA_THRESHOLDS,
    ...options.thresholds,
  }
  const now = options.now ?? (() => new Date())
  ensureAffiliateV2Schema(database)
  const cutoff = new Date(now().getTime() - thresholds.claimLeaseMs)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19)
  return database
    .prepare(
      `SELECT id, user_id FROM affiliate_v2_job
        WHERE status = 'qa'
          AND (qa_started_at IS NULL OR qa_started_at <= ?)
        ORDER BY updated_at, id
        LIMIT ?`,
    )
    .all(cutoff, options.limit ?? 10) as { id: number; user_id: number }[]
}

// ─── Dataset kalibrasi ─────────────────────────────────────────────────────
// Kelas kegagalan versi lama dari rencana Fase 2 Paket 5 (sapaan, loop
// CTA, ekor sesudah CTA, dialog runtuh, background kosong, narasi
// identik, watermark), dibangun dari kasus test transkrip lama di repo
// (test/affiliateNarasi.test.ts) — bukan data produksi dan bukan
// transkrip member. Dataset ini menguji gerbang QA itu sendiri:
// setiap kasus wajib ditolak/diterima sesuai labelnya sebelum video
// live pertama dinilai. Kasus nyata dari audit manual Paket 8 nanti
// ditambahkan sebagai versi dataset berikutnya.
export interface AffiliateV2QaCalibrationCase {
  nama: string
  sumber: 'kelas_kegagalan_lama_rencana_fase2'
  dialog: string
  cta: string
  transkrip: string
  /** Transkrip saudara batch untuk kasus narasi identik. */
  transkripSaudara?: string
  ubahVisual?: Partial<AffiliateV2QaFrame>
  skorProduk?: number
  lolosDiharapkan: boolean
  klasifikasiDiharapkan?: AffiliateV2QaClassification
}

const DIALOG_KALIBRASI =
  'Kaos hitam ini bahannya adem dan jatuhnya rapi dipakai harian. ' +
  'Sudah cek keranjang kuningnya belum?'
const CTA_KALIBRASI = 'Sudah cek keranjang kuningnya belum?'

export const DATASET_KALIBRASI_QA_AFFILIATE_V2: AffiliateV2QaCalibrationCase[] = [
  {
    nama: 'dialog bersih CTA pertanyaan utuh terakhir',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: DIALOG_KALIBRASI,
    lolosDiharapkan: true,
  },
  {
    nama: 'sapaan karangan di awal',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: `Halo semuanya ${DIALOG_KALIBRASI}`,
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_sapaan',
  },
  {
    nama: 'loop CTA berulang',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: `${DIALOG_KALIBRASI} ${CTA_KALIBRASI}`,
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_loop',
  },
  {
    nama: 'ekor sesudah CTA',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: `${DIALOG_KALIBRASI} bahasa planet aneh sekali`,
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_ekor_sesudah_cta',
  },
  {
    nama: 'dialog runtuh cakupan rendah',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: 'la la la musik saja tanpa ucapan jelas',
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_dialog_runtuh',
  },
  {
    nama: 'CTA hilang',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: 'Kaos hitam ini bahannya adem dan jatuhnya rapi dipakai harian.',
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_cta_tidak_utuh',
  },
  {
    nama: 'narasi identik dengan saudara batch',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: DIALOG_KALIBRASI,
    transkripSaudara: DIALOG_KALIBRASI,
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_narasi_identik',
  },
  {
    nama: 'background kosong',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: DIALOG_KALIBRASI,
    ubahVisual: { background_kosong: true, background_sesuai: false },
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_background_tidak_sesuai',
  },
  {
    nama: 'watermark tersisa di frame',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: DIALOG_KALIBRASI,
    ubahVisual: { watermark_terlihat: true },
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_watermark_tersisa',
  },
  {
    nama: 'produk tidak sesuai skor rendah',
    sumber: 'kelas_kegagalan_lama_rencana_fase2',
    dialog: DIALOG_KALIBRASI,
    cta: CTA_KALIBRASI,
    transkrip: DIALOG_KALIBRASI,
    skorProduk: 0.4,
    lolosDiharapkan: false,
    klasifikasiDiharapkan: 'qa_produk_tidak_sesuai',
  },
]
