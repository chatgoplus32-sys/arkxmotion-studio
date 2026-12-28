/**
 * ARKX PSbot (provider `posbot`) di halaman Image to Video (jalur
 * Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Ritme yang sama dengan Omni Flash Nxbot & SV labs: member memilih
 * MODEL AI dulu, lalu membaca kebutuhan/mode model itu, mengatur
 * ukuran/durasi, baru melampirkan media, menulis prompt, dan
 * generate. Urutan ini tidak boleh kebalik (upload dulu baru pilih
 * model).
 *
 * Aturan lampiran/mode/durasi/rasio/harga TIDAK dikarang di sini:
 * semuanya diturunkan dari spec katalog `POSBOT_MODELS`
 * (src/lib/posbot.ts) yang juga dipakai payload submit + billing,
 * termasuk harga override admin lewat `getPosbotSpec`. Modul ini
 * hanya memberi nama bersih, pengelompokan, dan penjelasan bahasa
 * Indonesia. Value katalog (`pb:*`), apiModel, tarif, dan billing
 * tidak berubah.
 */
import { getPosbotSpec, type PosbotMode, type PosbotModelSpec } from './posbot.js'

export type PsbotGroupId = 'teks-foto' | 'foto' | 'referensi'

export interface PsbotGroup {
  id: PsbotGroupId
  label: string
  desc: string
}

export const PSBOT_GROUPS: PsbotGroup[] = [
  {
    id: 'teks-foto',
    label: '✍️ Teks atau Foto Jadi Video',
    desc: 'Bisa mulai dari tulisan saja tanpa foto, atau ditambah foto referensi. Paling fleksibel untuk pemula.',
  },
  {
    id: 'foto',
    label: '📷 Foto Jadi Video',
    desc: 'Wajib upload foto — foto itu yang dihidupkan jadi video.',
  },
  {
    id: 'referensi',
    label: '🎬 Referensi Video (R2V)',
    desc: 'Video referensi jadi panduan gerakan, foto jadi subjeknya.',
  },
]

interface PsbotCatalogEntry {
  /** Value katalog halaman (`pb:<apiModel>`). */
  value: string
  group: PsbotGroupId
  /** Nama bersih untuk member. */
  label: string
  /** Pembeda nyata: durasi/resolusi/mode/kebutuhan. */
  pembeda: string
  badge?: string
  promptPlaceholder: string
}

const CONTOH_TEKS = 'Contoh: drone terbang pelan di atas kota saat matahari terbenam, lampu jalan mulai menyala, sinematik...'
const CONTOH_FOTO = 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan...'
const CONTOH_MULTI = 'Contoh: gabungkan orang dari foto pertama memakai produk dari foto kedua, berjalan di pasar malam...'
const CONTOH_REF = 'Contoh: tiru gerakan dari video referensi, orangnya tetap seperti di foto, suasana sinematik...'

/**
 * 77 model video PSbot di katalog halaman, urutan tampil per kelompok
 * kemampuan (bukan urutan katalog lama). Kelompok ditentukan mode
 * nyata di spec: punya t2v = teks-foto, wajib foto tanpa video =
 * foto, wajib video referensi = referensi.
 */
export const PSBOT_CATALOG: PsbotCatalogEntry[] = [
  // ── Teks atau foto jadi video (punya mode t2v) ──
  { value: 'pb:omni_flash_12_1080p', group: 'teks-foto', label: 'Omni Flash 1.2', pembeda: '15 detik · 1080p · teks, foto awal, bahan foto, atau referensi video', badge: 'Paling murah · mode lengkap', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:omni_flash_11_720p', group: 'teks-foto', label: 'Omni Flash 1.1', pembeda: '10 detik · 720p · teks, foto awal, bahan foto, atau referensi video', badge: 'Paling murah', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:omni_flash_t2v', group: 'teks-foto', label: 'Omni Flash (Teks Saja)', pembeda: '10 detik · 720p · tanpa foto sama sekali', badge: 'Paling murah', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:grok_imagine_2_15s', group: 'teks-foto', label: 'Grok Imagine 2 · 15 detik', pembeda: '720p · tanpa foto, atau 1–7 foto referensi', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:grok_imagine_2_30s', group: 'teks-foto', label: 'Grok Imagine 2 · 30 detik', pembeda: '720p · video lebih panjang · tanpa foto, atau 1–7 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_20_15s', group: 'teks-foto', label: 'Seedance 2.0', pembeda: '15 detik · 720p · tanpa foto, atau 1–2 foto (awal + akhir)', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:s2_seedance_25_30s', group: 'teks-foto', label: 'Seedance 2.5', pembeda: '30 detik · tanpa foto, 1 foto, atau foto awal + akhir', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_25_30s_strict', group: 'teks-foto', label: 'Seedance 2.5 Lite', pembeda: '30 detik · tanpa foto, atau 1–6 foto referensi', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_25_30s_r2v', group: 'teks-foto', label: 'Seedance 2.5 R2V Pro', pembeda: '30 detik · teks, 1–9 foto, atau referensi video + foto', promptPlaceholder: CONTOH_REF },
  // ── Foto jadi video (wajib foto, tanpa video referensi) ──
  { value: 'pb:omni_flash_sfv', group: 'foto', label: 'Omni Flash Foto Awal', pembeda: '10 detik · 720p · tepat 1 foto awal', badge: 'Paling murah', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:omni_flash_i2v', group: 'foto', label: 'Omni Flash Foto Jadi Video', pembeda: '10 detik · 720p · tepat 1 foto', badge: 'Paling murah', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:grok_imagine_15_video_720p', group: 'foto', label: 'Grok Imagine 1.5', pembeda: '15 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:minimax_h3_720p', group: 'foto', label: 'MiniMax H3 720p', pembeda: '15 detik · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:betagrok_15s', group: 'foto', label: 'BetaGrok 1.5', pembeda: '15 detik · 1080p · 1–4 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_20_mini', group: 'foto', label: 'Seedance 2.0 Mini', pembeda: '15 detik · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:kling_25_turbo', group: 'foto', label: 'Kling 2.5 Turbo', pembeda: '10 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:minimax_h3', group: 'foto', label: 'MiniMax H3 1080p', pembeda: '15 detik · 1080p · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  // Label katalog "Wan Remix 1080p" dipertahankan apa adanya walau
  // apiModel-nya wan_remix_720p — resolusi tampil mengikuti label
  // katalog yang sudah dikenal member, bukan ditebak dari apiModel.
  { value: 'pb:wan_remix_720p', group: 'foto', label: 'Wan Remix 1080p', pembeda: '15 detik · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:kling_26_pro_1080p', group: 'foto', label: 'Kling 2.6 Pro', pembeda: '10 detik · 1080p · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:wan_30_hd', group: 'foto', label: 'Wan 3.0 HD', pembeda: '15 detik · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:wan3_hd_15s', group: 'foto', label: 'Wan 3 HD · 15 detik', pembeda: '1–9 foto referensi', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling_30_turbo', group: 'foto', label: 'Kling 3.0 Turbo', pembeda: '15 detik · 1 foto wajib', promptPlaceholder: CONTOH_FOTO },
  { value: 'pb:wan3_hd_30s', group: 'foto', label: 'Wan 3 HD · 30 detik', pembeda: 'Video lebih panjang · 1–9 foto referensi', promptPlaceholder: CONTOH_MULTI },
  // ── Referensi video (R2V) ──
  { value: 'pb:omni_flash_r2v', group: 'referensi', label: 'Omni Flash Referensi Video', pembeda: '10 detik · 720p · 1 video + 1 foto wajib', badge: 'Paling murah', promptPlaceholder: CONTOH_REF },
  { value: 'pb:minimax_h3_r2v', group: 'referensi', label: 'MiniMax H3 Referensi Video', pembeda: '15 detik · HD · 1 video + 1–10 foto', promptPlaceholder: CONTOH_REF },
  { value: 'pb:seedance_20_mini_r2v', group: 'referensi', label: 'Seedance 2.0 Mini Referensi Video', pembeda: '15 detik · 1 video + 1–7 foto', promptPlaceholder: CONTOH_REF },
  { value: 'pb:wan_30_r2v', group: 'referensi', label: 'Wan 3.0 Referensi Video HD', pembeda: '15 detik · 1 video + 1–10 foto', promptPlaceholder: CONTOH_REF },
  { value: 'pb:kling_30_omni_r2v', group: 'referensi', label: 'Kling 3.0 Omni Referensi Video', pembeda: '15 detik · 1 video + 1–5 foto', promptPlaceholder: CONTOH_REF },
  { value: 'pb:seedance_25_30s_strict_r2v', group: 'referensi', label: 'Seedance 2.5 Referensi Video Lite', pembeda: '30 detik · 1 video + 0–6 foto', promptPlaceholder: CONTOH_REF },
  // ── Dokumen PosBot 28 Des 2026 ──
  { value: 'pb:magi_2_720p', group: 'teks-foto', label: 'Magi 2 720p · 20 dtk', pembeda: '20 detik · 720p · teks, atau 1 foto awal', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:wan3_480p_30s', group: 'teks-foto', label: 'Wan 3.0 480p · 30 dtk', pembeda: '30 detik · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:wan3_720p_30s', group: 'teks-foto', label: 'Wan 3.0 720p · 30 dtk', pembeda: '30 detik · 720p · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:wan30prime_480p_30s', group: 'teks-foto', label: 'Wan 3.0 Prime 480p · 30 dtk', pembeda: '30 detik · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:wan30prime_720p_30s', group: 'teks-foto', label: 'Wan 3.0 Prime 720p · 30 dtk', pembeda: '30 detik · 720p · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:kling4_720p_20s', group: 'teks-foto', label: 'Kling 4.0 720p · 20 dtk', pembeda: '20 detik · 720p · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:happywan_480p_30s', group: 'teks-foto', label: 'HappyWan 480p · 30 dtk', pembeda: '30 detik · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:happywan_720p_30s', group: 'teks-foto', label: 'HappyWan 720p · 30 dtk', pembeda: '30 detik · 720p · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:happywan_480p_45s', group: 'teks-foto', label: 'HappyWan 480p · 45 dtk', pembeda: '45 detik · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:happywan_720p_45s', group: 'teks-foto', label: 'HappyWan 720p · 45 dtk', pembeda: '45 detik · 720p · teks, foto awal, atau awal + akhir', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:sd26_720p_30s', group: 'teks-foto', label: 'Seedance 2.6 720p · 30 dtk', pembeda: '30 detik · teks, 1 foto, atau 1–10 foto referensi', promptPlaceholder: CONTOH_TEKS },
  { value: 'pb:seedance_2_5_15s', group: 'foto', label: 'Seedance 2.5 · 15 dtk', pembeda: '15 detik · 720p · 1–9 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_2_15s', group: 'foto', label: 'Seedance 2 · 15 dtk', pembeda: '15 detik · 1–2 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling_21_pro_10s', group: 'foto', label: 'Kling 2.1 Pro · 10 dtk', pembeda: '10 detik · 1–2 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling_25_turbo_10s', group: 'foto', label: 'Kling 2.5 Turbo · 10 dtk', pembeda: '10 detik · 1–2 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling_3_10s', group: 'foto', label: 'Kling 3.0 · 10 dtk', pembeda: '10 detik · 1–2 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:sora_2_10s', group: 'foto', label: 'Sora 2 · 10 dtk', pembeda: '10 detik · 1–2 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:wan_3_15s', group: 'foto', label: 'Wan 3.0 · 15 dtk', pembeda: '15 detik · 1–10 foto · audio opsional', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:wan_3_omni_10s', group: 'foto', label: 'Wan 3.0 Omni · 10 dtk', pembeda: '10 detik · 1–10 foto · video acuan opsional', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:wan_3_prime_15s', group: 'foto', label: 'Wan 3.0 Prime · 15 dtk', pembeda: '15 detik · 1–10 foto · video/audio opsional', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:wan_3_prime_30s', group: 'foto', label: 'Wan 3.0 Prime · 30 dtk', pembeda: '30 detik · 1–10 foto · video/audio opsional', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:happywan_15s', group: 'foto', label: 'HappyWan · 15 dtk', pembeda: '15 detik · 1–50 foto · video/audio opsional', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:grok_imagine_1_5_720p_15s', group: 'foto', label: 'Grok Imagine 1.5 720p · 15 dtk', pembeda: '15 detik · 720p · 1–7 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:grok_imagine_1_5_480p_15s', group: 'foto', label: 'Grok Imagine 1.5 480p · 15 dtk', pembeda: '15 detik · 480p · 1–7 foto', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:veo_3_1_lite_720p_8s', group: 'foto', label: 'Veo 3.1 Lite 720p · 8 dtk', pembeda: '8 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:veo_3_1_fast_720p_8s', group: 'foto', label: 'Veo 3.1 Fast 720p · 8 dtk', pembeda: '8 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:veo_3_1_lite_1080p_8s', group: 'foto', label: 'Veo 3.1 Lite 1080p · 8 dtk', pembeda: '8 detik · 1080p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:veo_3_1_fast_1080p_8s', group: 'foto', label: 'Veo 3.1 Fast 1080p · 8 dtk', pembeda: '8 detik · 1080p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:wan_2_6_flash_720p_10s', group: 'foto', label: 'Wan 2.6 Flash 720p · 10 dtk', pembeda: '10 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:muse_video_2_0_720p_13s', group: 'foto', label: 'Muse 2.0 720p · 13 dtk', pembeda: '13 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:pixverse_v7_480p_10s', group: 'foto', label: 'PixVerse V7 480p · 10 dtk', pembeda: '10 detik · 480p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_2_mini_480p_15s', group: 'foto', label: 'Seedance 2.0 Mini 480p · 15 dtk', pembeda: '15 detik · 480p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:minimax_hailuo_2_3_768p_10s', group: 'foto', label: 'MiniMax Hailuo 2.3 768p · 10 dtk', pembeda: '10 detik · 768p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:happywan_480p_25s', group: 'foto', label: 'HappyWan 480p · 25 dtk', pembeda: '25 detik · 480p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling4_flash_720p_15s', group: 'foto', label: 'Kling 4.0 Flash 720p · 15 dtk', pembeda: '15 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:kling4_720p_10s', group: 'foto', label: 'Kling 4.0 720p · 10 dtk', pembeda: '10 detik · 720p · 1 foto wajib', promptPlaceholder: CONTOH_MULTI },
  { value: 'pb:seedance_2_5_r2v_15s', group: 'referensi', label: 'Seedance 2.5 R2V · 15 dtk', pembeda: '15 detik · 1 video + 1–9 foto', promptPlaceholder: CONTOH_REF },
  { value: 'pb:seedance_2_mini_720p_12s', group: 'referensi', label: 'Seedance 2.0 Mini 720p R2V · 12 dtk', pembeda: '12 detik · 720p · 1 video acuan + foto opsional', promptPlaceholder: CONTOH_REF },
  { value: 'pb:kling4_r2v_720p_10s', group: 'referensi', label: 'Kling 4.0 R2V 720p · 10 dtk', pembeda: '10 detik · 720p · 1 foto referensi karakter', promptPlaceholder: CONTOH_REF },
  { value: 'pb:wan3_ref_720p_30s', group: 'referensi', label: 'Wan 3.0 R2V 720p · 30 dtk', pembeda: '30 detik · 720p · 0–9 foto + video acuan opsional', promptPlaceholder: CONTOH_REF },
  { value: 'pb:kling4_ref_720p_15s', group: 'referensi', label: 'Kling 4 R2V · 15 dtk', pembeda: '15 detik · 720p · 1–10 foto + video acuan opsional', promptPlaceholder: CONTOH_REF },
  { value: 'pb:h3ref_720p_15s', group: 'referensi', label: 'MiniMax H3 Reference 720p · 15 dtk', pembeda: '15 detik · 720p · 1–10 foto referensi', promptPlaceholder: CONTOH_REF },
  { value: 'pb:sd26_flash_720p_30s', group: 'referensi', label: 'Seedance 2.6 Flash 720p · 30 dtk', pembeda: '30 detik · 720p · foto jadi video, atau lanjutkan video acuan', promptPlaceholder: CONTOH_REF },
  { value: 'pb:sd26_std_720p_30s', group: 'referensi', label: 'Seedance 2.6 Standard 720p · 30 dtk', pembeda: '30 detik · 720p · foto jadi video, atau lanjutkan video acuan', promptPlaceholder: CONTOH_REF },
  { value: 'pb:happywan_ref_480p_30s', group: 'referensi', label: 'HappyWan R2V 480p · 30 dtk', pembeda: '30 detik · 480p · 1–50 foto referensi', promptPlaceholder: CONTOH_REF },
  { value: 'pb:happywan_ref_720p_30s', group: 'referensi', label: 'HappyWan R2V 720p · 30 dtk', pembeda: '30 detik · 720p · 1–50 foto referensi', promptPlaceholder: CONTOH_REF },
  { value: 'pb:happywan_ref_480p_45s', group: 'referensi', label: 'HappyWan R2V 480p · 45 dtk', pembeda: '45 detik · 480p · 1–50 foto referensi', promptPlaceholder: CONTOH_REF },
  { value: 'pb:happywan_ref_720p_45s', group: 'referensi', label: 'HappyWan R2V 720p · 45 dtk', pembeda: '45 detik · 720p · 1–50 foto referensi', promptPlaceholder: CONTOH_REF },
]

/** Mode yang ditawarkan ke member (v2v = duplikat r2v di UI, tidak ditampilkan). */
export const PSBOT_UI_MODES: PosbotMode[] = ['t2v', 'sfv', 'i2v', 'f2f', 'r2v', 'v2v']

export interface PsbotModeMeta {
  mode: PosbotMode
  labelId: string
  labelEn: string
  butuh: string
  desc: string
}

export const PSBOT_MODE_META: Record<string, PsbotModeMeta> = {
  t2v: {
    mode: 't2v', labelId: 'Video dari Teks', labelEn: 'Text to Video',
    butuh: 'Tanpa lampiran',
    desc: 'Cukup tulis prompt — tidak perlu upload foto/video.',
  },
  sfv: {
    mode: 'sfv', labelId: 'Foto Awal Jadi Video', labelEn: 'Start Frame to Video',
    butuh: 'Tepat 1 foto',
    desc: 'Foto itu jadi frame pertama, lalu AI melanjutkan gerakannya.',
  },
  i2v: {
    mode: 'i2v', labelId: 'Foto Jadi Video', labelEn: 'Image to Video',
    butuh: 'Foto referensi',
    desc: 'Foto yang kamu upload dihidupkan jadi video mengikuti prompt.',
  },
  f2f: {
    mode: 'f2f', labelId: 'Foto Awal + Akhir', labelEn: 'Frame to Frame',
    butuh: '1–2 foto (awal + akhir)',
    desc: 'Foto pertama jadi awal video, foto kedua jadi akhirnya.',
  },
  r2v: {
    mode: 'r2v', labelId: 'Referensi Video', labelEn: 'Reference Video to Video',
    butuh: 'Foto/video referensi',
    desc: 'Gerakan/gaya referensi ditiru, subjeknya dari foto kamu.',
  },
  v2v: {
    mode: 'v2v', labelId: 'Lanjutkan Video', labelEn: 'Video to Video',
    butuh: '1 video acuan',
    desc: 'Video acuan dilanjutkan adegannya mengikuti prompt.',
  },
}

export interface PsbotModelMeta extends PsbotCatalogEntry {
  apiModel: string
  spec: PosbotModelSpec
  /** Harga Rupiah per generate (mengikuti override admin). */
  price: number
  /** Durasi terkunci per model (detik). */
  duration: number
  /** Resolusi dari label katalog/spec bila tertulis (720p/1080p/HD). */
  resolution: string
  /** Mode yang ditawarkan ke member, urutan tampil. */
  modes: PosbotMode[]
  promptRequired: boolean
  promptMax: number
  promptMin: number
  /** Rasio yang benar-benar dikirim upstream (spec.aspects). */
  aspects: string[]
}

export function psbotApiModelOfValue(value: string): string {
  return value.startsWith('pb:') ? value.slice(3) : value
}

function resolutionOfLabel(label: string): string {
  if (label.includes('1080p')) return '1080p'
  if (label.includes('720p')) return '720p'
  if (/\bHD\b/.test(label)) return 'HD'
  return ''
}

export function psbotMetaOfValue(
  value: string,
  specOverride?: PosbotModelSpec,
): PsbotModelMeta | null {
  const entry = PSBOT_CATALOG.find((m) => m.value === value)
  if (!entry) return null
  const apiModel = psbotApiModelOfValue(value)
  const spec = specOverride && specOverride.id === apiModel ? specOverride : getPosbotSpec(apiModel)
  if (!spec) return null
  return {
    ...entry,
    apiModel,
    spec,
    price: spec.price,
    duration: spec.durations?.[0] ?? 0,
    // Resolusi tampil dari label spec/katalog yang sudah dikenal member
    // (mis. Grok Imagine 2 720p hanya tertulis di label katalog halaman).
    resolution: resolutionOfLabel(`${spec.label} ${entry.label} ${entry.pembeda}`),
    modes: PSBOT_UI_MODES.filter((m) => (spec.modes ?? []).includes(m) && (m !== 'v2v' || apiModel.startsWith('sd26_'))),
    promptRequired: spec.promptRequired,
    promptMax: spec.promptMax ?? 0,
    promptMin: spec.promptMin ?? 0,
    aspects: spec.aspects ?? [],
  }
}

export function psbotModelsInGroup(group: PsbotGroupId): PsbotModelMeta[] {
  return PSBOT_CATALOG
    .filter((m) => m.group === group)
    .map((m) => psbotMetaOfValue(m.value))
    .filter((m): m is PsbotModelMeta => !!m)
}

/** Mode awal yang paling mudah & sah untuk model ini. */
export function psbotDefaultMode(meta: PsbotModelMeta): PosbotMode {
  if (meta.spec.category === 'r2v' && meta.modes.includes('r2v')) return 'r2v'
  if (meta.modes.includes('t2v')) return 't2v'
  return meta.modes[0] ?? 'i2v'
}

export interface PsbotModeLimits {
  minImages: number
  maxImages: number
  /** Video referensi: 'none' tidak menerima, 'optional' boleh, 'required' wajib 1. */
  video: 'none' | 'optional' | 'required'
}

/**
 * Batas lampiran untuk satu mode — cermin persis validasi
 * `buildPosbotPayload` (spec + syarat per mode), supaya yang
 * ditampilkan UI sama dengan yang diterima submit.
 */
export function psbotModeLimits(meta: PsbotModelMeta, mode: PosbotMode): PsbotModeLimits {
  const spec = meta.spec
  const baseMax = spec.imageMode === 'none' ? 0 : spec.imageMode === 'single' ? 1 : spec.imageMax ?? 0
  const baseMin = spec.imageMode === 'none' ? 0 : spec.imageMin ?? (spec.imageMode === 'single' ? 1 : 0)
  switch (mode) {
    case 't2v':
      return { minImages: 0, maxImages: 0, video: 'none' }
    case 'sfv':
      return { minImages: 1, maxImages: 1, video: 'none' }
    case 'f2f':
      return { minImages: 1, maxImages: Math.min(2, baseMax), video: 'none' }
    case 'r2v':
      return {
        minImages: baseMin,
        // Mode r2v Omni Flash: maks 1 foto pendamping.
        maxImages: spec.id.startsWith('omni_flash') ? Math.min(1, baseMax) : baseMax,
        video: spec.videoMode === 'none' ? 'none' : ['wan3_ref_720p_30s', 'kling4_ref_720p_15s'].includes(spec.id) ? 'optional' : 'required',
      }
    case 'v2v':
      return { minImages: baseMin, maxImages: baseMax, video: 'required' }
    case 'i2v':
    default:
      return {
        minImages: Math.max(1, baseMin), maxImages: baseMax,
        video: spec.videoMode !== 'none' && spec.videoOptional && !spec.id.startsWith('omni_flash') ? 'optional' : 'none',
      }
  }
}

/** Badge kebutuhan input untuk kartu model (mode apa saja yang bisa). */
export function psbotInputBadges(meta: PsbotModelMeta): string[] {
  const badges: string[] = []
  const spec = meta.spec
  const baseMax = spec.imageMode === 'none' ? 0 : spec.imageMode === 'single' ? 1 : spec.imageMax ?? 0
  const baseMin = spec.imageMode === 'none' ? 0 : spec.imageMin ?? (spec.imageMode === 'single' ? 1 : 0)
  if (meta.modes.includes('t2v')) badges.push('✍️ bisa tanpa foto')
  if (baseMax > 0) {
    badges.push(baseMin === 0
      ? `📷 foto opsional maks ${baseMax}`
      : baseMax === 1
        ? '📷 1 foto wajib'
        : `📷 ${baseMin}–${baseMax} foto wajib`)
  }
  if (spec.videoMode !== 'none') {
    badges.push(spec.videoOptional && meta.modes.some((m) => m !== 'r2v')
      ? '🎬 video referensi opsional'
      : '🎬 1 video referensi wajib')
  }
  badges.push(meta.promptRequired ? '✍️ prompt wajib' : '✍️ prompt boleh kosong')
  return badges
}

/** Penjelasan cara pakai model + mode terpilih (langkah 4). */
export function psbotCaraPakai(meta: PsbotModelMeta, mode: PosbotMode): string[] {
  const lines: string[] = []
  const modeMeta = PSBOT_MODE_META[mode]
  if (meta.modes.length > 1) {
    lines.push(`Model ini punya ${meta.modes.length} cara pakai — kamu sedang memilih "${modeMeta?.labelId ?? mode}". Ganti cara pakainya di kartu mode di bawah bila mau yang lain.`)
  }
  const lim = psbotModeLimits(meta, mode)
  if (mode === 't2v') {
    lines.push('Tidak perlu upload apa pun — cukup tulis prompt deskripsi videonya.')
  } else if (lim.maxImages > 0) {
    lines.push(lim.minImages === 0
      ? `Foto boleh ditambah sampai ${lim.maxImages} (opsional) sebagai referensi orang/produk/tempat.`
      : lim.maxImages === 1
        ? 'Siapkan tepat 1 foto — foto ini yang akan dihidupkan jadi video.'
        : `Siapkan ${lim.minImages}–${lim.maxImages} foto referensi (orang, produk, tempat) yang mau muncul di video.`)
  }
  if (lim.video === 'required') {
    lines.push('Siapkan 1 video referensi — gerakan/gayanya jadi panduan hasil video.')
  }
  lines.push(meta.promptRequired
    ? `Prompt wajib diisi${meta.promptMin > 0 ? ` (minimal ${meta.promptMin} karakter)` : ''} — tulis apa yang terjadi di videonya.`
    : 'Prompt boleh dikosongkan; isi bila mau mengarahkan hasil videonya.')
  lines.push(`Durasi tetap ${meta.duration} detik${meta.resolution ? ` · ${meta.resolution}` : ''} — tidak bisa diubah untuk model ini.`)
  if (meta.aspects.length === 0) {
    lines.push('Ukuran video mengikuti model/foto — tidak ada pilihan rasio yang dikirim untuk model ini.')
  }
  return lines
}

export function psbotRatioLabel(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'Lebar 16:9 (Landscape)'
    case '9:16': return 'Tegak 9:16 (Portrait)'
    case '1:1': return 'Kotak 1:1'
    case '4:3': return 'Lebar 4:3'
    case '3:4': return 'Tegak 3:4'
    default: return ratio
  }
}

export function psbotRatioHint(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'YouTube / layar lebar'
    case '9:16': return 'Reels / TikTok / Shorts'
    case '1:1': return 'Feed persegi'
    case '4:3': return 'Layar klasik lebar'
    case '3:4': return 'Potret tegak'
    default: return ''
  }
}

/**
 * Validasi sebelum generate (alasan tampil di dekat tombol, sebelum
 * saldo Rupiah dipotong). Cermin `buildPosbotPayload`: media per
 * mode, prompt wajib/opsional + batasnya. Saldo dicek terpisah oleh
 * halaman (datanya dari wallet). Mengembalikan pesan atau null.
 */
export function psbotValidate(
  meta: PsbotModelMeta,
  mode: PosbotMode,
  prompt: string,
  counts: { images: number; videos: number; audios: number },
): string | null {
  const lim = psbotModeLimits(meta, mode)
  const modeLabel = PSBOT_MODE_META[mode]?.labelId ?? mode
  if (counts.audios > 0 && !meta.spec.audio && !meta.spec.audioOptional) {
    return `${meta.label} tidak memakai audio referensi. Hapus audionya di langkah 6.`
  }
  if (counts.audios > 1) {
    return `${meta.label} menerima maks 1 audio referensi (sekarang ${counts.audios}).`
  }
  if (counts.images < lim.minImages) {
    return lim.maxImages === 1
      ? `Mode ${modeLabel} butuh tepat 1 foto — lampirkan dulu di langkah 6.`
      : `Mode ${modeLabel} butuh minimal ${lim.minImages} foto — lampirkan dulu di langkah 6.`
  }
  if (counts.images > lim.maxImages) {
    return lim.maxImages === 0
      ? `Mode ${modeLabel} tidak memakai foto. Hapus fotonya di langkah 6, atau ganti cara pakai di langkah 4.`
      : `Mode ${modeLabel} menerima maks ${lim.maxImages} foto (sekarang ${counts.images}). Hapus kelebihannya di langkah 6.`
  }
  if (lim.video === 'required' && counts.videos < 1) {
    return `Mode ${modeLabel} butuh 1 video referensi — lampirkan dulu di langkah 6.`
  }
  if (lim.video === 'none' && counts.videos > 0) {
    return `Mode ${modeLabel} tidak memakai video referensi. Hapus videonya di langkah 6, atau ganti cara pakai di langkah 4.`
  }
  if (counts.videos > (meta.spec.videoMax ?? 1)) {
    return `${meta.label} menerima maks ${meta.spec.videoMax ?? 1} video referensi (sekarang ${counts.videos}).`
  }
  const teks = prompt.trim()
  if (meta.promptRequired && !teks) {
    return 'Prompt wajib diisi — tulis deskripsi videonya di langkah 7.'
  }
  if (teks && meta.promptMin > 0 && teks.length < meta.promptMin) {
    return `Prompt minimal ${meta.promptMin} karakter untuk ${meta.label}.`
  }
  if (meta.promptMax > 0 && teks.length > meta.promptMax) {
    return `Prompt terlalu panjang untuk ${meta.label}: maks ${meta.promptMax.toLocaleString('id-ID')} karakter (sekarang ${teks.length.toLocaleString('id-ID')}).`
  }
  return null
}
