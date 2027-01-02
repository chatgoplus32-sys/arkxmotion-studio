// ─── Antrean penunggu premium-web per akun ter-pin (FIFO terlihat) ────────
//
// Akun Premium Credit ter-pin hanya menjalankan SATU job pada satu waktu
// (serial per akun, tidak pernah paralel di akun yang sama). Sebelum modul
// ini penunggu tidak punya urutan: klien retry 429 maks 24x dan siapa yang
// kebetulan retry duluan saat lane bebas yang menang — member tidak tahu
// posisi/perkiraan tunggunya.
//
// Gate ini hidup di proses API (registry in-memory): setiap retry klien
// adalah heartbeat penunggu ber-key tiket/user+model. Penunggu yang tidak
// retry melewati TTL dianggap pergi (tab ditutup) dan dibuang supaya tidak
// memblokir kepala antrean selamanya. Hanya kepala antrean yang boleh
// submit saat lane bebas; yang lain dijawab 429 queued + posisi + perkiraan.
//
// Kelas prioritas: MiniMax H3 (0,3 Premium Credit) di depan model 1,5 PC,
// TAPI penunggu 1,5 PC yang sudah menunggu melewati ambang aging naik ke
// kelas H3 (anti-starvation) — di dalam kelas yang sama urutannya FIFO
// murni dari waktu masuk, jadi penunggu lama yang terangkat mengalahkan
// H3 yang baru datang. Prioritas tidak pernah menyalip job yang SEDANG
// berjalan, hanya urutan penunggu.
//
// Latch lane antar-proses (API vs worker/orchestrator) BUKAN urusan modul
// ini — itu dikerjakan jalur lain; di sini hanya urutan penunggu premium
// di dalam proses API. Kesibukan orchestrator tetap dihitung pemanggil
// (sibukOrchestratorDetik) sebagai lane sibuk + sisa estimasi.

/** Penunggu tanpa heartbeat selama ini dianggap pergi. Retry klien ±30 dtk
 * + jitter kecil, jadi 120 dtk menoleransi tab yang dibekukan sesaat. */
export const PENUNGGU_PREMIUM_TTL_MS = 120_000
/** Penunggu 1,5 PC yang menunggu selama ini naik kelas prioritas H3. */
export const PENUNGGU_PREMIUM_AGING_MS = 10 * 60_000
/** Anjuran retry (detik) untuk penunggu bukan-kepala / lane sibuk lama. */
export const PENUNGGU_PREMIUM_RETRY_DETIK = 30

/** Perkiraan durasi job per model (detik) sebelum ada sampel nyata. Ini
 * PERKIRAAN untuk tampilan antrean, bukan janji — sampel job selesai
 * menggantikannya lewat median di bawah. */
const DURASI_AWAL_DETIK: Record<string, number> = {
  'minimax-h3': 180,
  happywan45: 300,
  seedance26flash: 240,
  klingmotion3: 240,
}
const DURASI_AWAL_DEFAULT_DETIK = 240
const MAKS_SAMPEL_DURASI = 30

export interface PenungguPremium {
  /** Kunci unik penunggu: tiket/user+model (dibuat pemanggil). */
  key: string
  model: string
  /** Biaya Premium Credit model ini (H3 0,3; model lain 1,5). */
  biayaPremium: number
  masukPada: number
  terakhirPada: number
  urutan: number
}

export interface HasilGatePremium {
  /** true = penunggu ini kepala antrean DAN lane bebas: boleh submit. */
  bolehSubmit: boolean
  /** Posisi 1-based di antrean penunggu (1 = berikutnya jalan). */
  posisi: number
  /** Jumlah penunggu di depan penunggu ini. */
  diDepan: number
  /** Perkiraan detik sampai giliran submit (sisa job berjalan + penunggu di depan). */
  perkiraanDetik: number
  /** Anjuran jeda retry klien (detik), sebelum jitter klien. */
  retryAfterDetik: number
}

/** accountId → (key → penunggu). */
const antreanPerAkun = new Map<string, Map<string, PenungguPremium>>()
let urutanBerikut = 0
/** model → sampel durasi job selesai (detik), terbaru di belakang. */
const sampelDurasi = new Map<string, number[]>()
/** jobId premium-web → model + waktu submit diterima, untuk sampel durasi. */
const jobPremiumBerjalan = new Map<string, { model: string; mulaiPada: number }>()

function kelasPrioritas(p: PenungguPremium, nowMs: number): number {
  if (p.biayaPremium <= 0.3) return 0
  // Aging anti-starvation: 1,5 PC yang menunggu terlalu lama naik kelas.
  return nowMs - p.masukPada >= PENUNGGU_PREMIUM_AGING_MS ? 0 : 1
}

function urutkanPenunggu(daftar: PenungguPremium[], nowMs: number): PenungguPremium[] {
  return [...daftar].sort((a, b) =>
    kelasPrioritas(a, nowMs) - kelasPrioritas(b, nowMs)
    || a.masukPada - b.masukPada
    || a.urutan - b.urutan)
}

/** Buang penunggu kedaluwarsa (tidak heartbeat) dari satu akun. */
function bersihkanKedaluwarsa(accountId: string, nowMs: number): Map<string, PenungguPremium> {
  let antrean = antreanPerAkun.get(accountId)
  if (!antrean) {
    antrean = new Map()
    antreanPerAkun.set(accountId, antrean)
    return antrean
  }
  for (const [key, p] of antrean) {
    if (nowMs - p.terakhirPada > PENUNGGU_PREMIUM_TTL_MS) antrean.delete(key)
  }
  return antrean
}

/** Median durasi job model ini (detik): sampel nyata, atau perkiraan awal. */
export function medianDurasiPremiumDetik(model: string): number {
  const sampel = sampelDurasi.get(model)
  if (sampel && sampel.length > 0) {
    const terurut = [...sampel].sort((a, b) => a - b)
    const tengah = Math.floor(terurut.length / 2)
    return terurut.length % 2 === 1
      ? terurut[tengah]
      : Math.round((terurut[tengah - 1] + terurut[tengah]) / 2)
  }
  return DURASI_AWAL_DETIK[model] ?? DURASI_AWAL_DEFAULT_DETIK
}

/** Catat satu sampel durasi job premium yang selesai (detik). */
export function catatDurasiPremium(model: string, detik: number): void {
  if (!Number.isFinite(detik) || detik < 10 || detik > 25 * 60) return
  const sampel = sampelDurasi.get(model) ?? []
  sampel.push(Math.round(detik))
  while (sampel.length > MAKS_SAMPEL_DURASI) sampel.shift()
  sampelDurasi.set(model, sampel)
}

/** Job premium-web diterima upstream: ingat untuk sampel durasi + estimasi. */
export function catatJobPremiumMulai(jobId: string, model: string, nowMs: number = Date.now()): void {
  if (!jobId) return
  if (jobPremiumBerjalan.size >= 500) {
    const tertua = jobPremiumBerjalan.keys().next().value
    if (tertua) jobPremiumBerjalan.delete(tertua)
  }
  jobPremiumBerjalan.set(jobId, { model, mulaiPada: nowMs })
}

/** Job premium-web selesai/gagal terminal saat dipoll: tutup sampel durasi. */
export function catatJobPremiumSelesai(jobId: string, nowMs: number = Date.now()): void {
  const job = jobPremiumBerjalan.get(jobId)
  if (!job) return
  jobPremiumBerjalan.delete(jobId)
  catatDurasiPremium(job.model, (nowMs - job.mulaiPada) / 1000)
}

/**
 * Nilai satu percobaan submit premium-web terhadap gate akun ini.
 *
 * Selalu mendaftarkan/heartbeat penunggu (termasuk yang langsung boleh
 * submit, supaya kedatangan berikutnya antre di belakangnya sampai
 * pemanggil melepasnya lewat `selesaiAntreanPremium` setelah job lahir
 * atau gagal terminal). Model/biaya/waktu masuk penunggu yang sudah
 * terdaftar TIDAK diubah heartbeat berikutnya — ganti model di tengah
 * antrean tidak boleh membeli prioritas.
 *
 * `laneBebas`/`sisaJobDetik` dihitung pemanggil dari semua sumber sibuk
 * (lane job berjalan startedAt+est, reservasi submit lain, orchestrator):
 * gate hanya memutuskan urutan, bukan kesibukan lane.
 */
export function nilaiAntreanPremium(params: {
  accountId: string
  key: string
  model: string
  biayaPremium: number
  laneBebas: boolean
  /** Sisa job yang sedang berjalan di lane (detik); null = tidak diketahui. */
  sisaJobDetik?: number | null
  nowMs?: number
}): HasilGatePremium {
  const nowMs = params.nowMs ?? Date.now()
  const antrean = bersihkanKedaluwarsa(params.accountId, nowMs)
  let penunggu = antrean.get(params.key)
  if (!penunggu) {
    penunggu = {
      key: params.key,
      model: params.model,
      biayaPremium: params.biayaPremium,
      masukPada: nowMs,
      terakhirPada: nowMs,
      urutan: urutanBerikut++,
    }
    antrean.set(params.key, penunggu)
  } else {
    penunggu.terakhirPada = nowMs
  }

  const terurut = urutkanPenunggu([...antrean.values()], nowMs)
  const indeks = terurut.findIndex((p) => p.key === params.key)
  const diDepanDaftar = terurut.slice(0, Math.max(0, indeks))
  const bolehSubmit = params.laneBebas && indeks === 0

  // Perkiraan sampai giliran: sisa job berjalan (dari startedAt+est lane;
  // tidak diketahui → median model penunggu kepala sebagai pendekatan)
  // ditambah median durasi tiap penunggu di depan. Lane bebas tapi bukan
  // kepala: kepala akan jalan sekarang, jadi mediannya ikut dihitung dan
  // tidak ada sisa job berjalan.
  let perkiraanDetik = 0
  if (!bolehSubmit) {
    if (!params.laneBebas) {
      // sisaJobDetik 0 = tidak ada job berjalan yang terpisah (mis. kepala
      // antrean sedang submit, mediannya sudah dihitung di penunggu depan);
      // null = sibuk tapi durasi tidak diketahui → median model kepala.
      const sisa = params.sisaJobDetik
      perkiraanDetik += sisa != null && Number.isFinite(sisa)
        ? Math.max(0, sisa)
        : medianDurasiPremiumDetik(terurut[0]?.model ?? params.model)
    }
    for (const depan of diDepanDaftar) {
      perkiraanDetik += medianDurasiPremiumDetik(depan.model)
    }
    perkiraanDetik = Math.max(1, Math.round(perkiraanDetik))
  }

  // Kepala yang menunggu lane bebas boleh retry lebih rapat mengikuti
  // sisa job; penunggu lain cukup heartbeat berkala supaya posisinya
  // segar tanpa menghajar relay.
  const retryAfterDetik = bolehSubmit
    ? 0
    : indeks === 0 && perkiraanDetik > 0
      ? Math.min(PENUNGGU_PREMIUM_RETRY_DETIK, Math.max(5, perkiraanDetik))
      : PENUNGGU_PREMIUM_RETRY_DETIK

  return {
    bolehSubmit,
    posisi: indeks + 1,
    diDepan: diDepanDaftar.length,
    perkiraanDetik,
    retryAfterDetik,
  }
}

/**
 * Lepas penunggu dari antrean: jobnya sudah lahir (lane sekarang dipegang
 * job itu) atau submitnya gagal terminal (tidak akan retry). Idempoten.
 * JANGAN dipanggil saat 429 antrean — penunggu harus tetap di posisinya.
 */
export function selesaiAntreanPremium(accountId: string, key: string): void {
  antreanPerAkun.get(accountId)?.delete(key)
}

/** Jumlah penunggu hidup satu akun (diagnostik/test). */
export function jumlahPenungguPremium(accountId: string, nowMs: number = Date.now()): number {
  return bersihkanKedaluwarsa(accountId, nowMs).size
}

/** Dipakai test: kosongkan registry penunggu + sampel durasi. */
export function resetAntreanPremium(): void {
  antreanPerAkun.clear()
  sampelDurasi.clear()
  jobPremiumBerjalan.clear()
  urutanBerikut = 0
}
