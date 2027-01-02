/**
 * Kebijakan retry ARKX Nxbot — dipisah dari nexabot.ts supaya bisa diuji tanpa
 * DOM/fetch (lihat test/nexabotRetry.test.ts).
 *
 * Upstream nexabot.id memang dua-duanya sering terjadi:
 *  - MENGGANTUNG >20s saat cek saldo/sesi/job, sehingga proxy kita menjawab 504
 *    padahal job-nya masih `queued` di sana — job yang sudah di-submit tidak
 *    boleh dibuang hanya karena satu poll meleset;
 *  - membalas 429 `Rate limit` saat beberapa key/sesi dipakai bersamaan (poll
 *    status tiap 3 detik + probe saldo/sesi ikut menembak akun yang sama).
 *
 * Semua status di sini TRANSIENT: layak dicoba ulang dengan jeda, bukan
 * kesalahan permintaan kita.
 */

/** Status HTTP yang layak dicoba ulang. */
export const NEXABOT_TRANSIENT_STATUSES: readonly number[] = [408, 425, 429, 500, 502, 503, 504, 522, 524]

export function isNexabotTransientStatus(status: number): boolean {
  return NEXABOT_TRANSIENT_STATUSES.includes(status)
}

export type NexabotHttpVerdict = 'ok' | 'retry' | 'fatal'

/**
 * Arti status HTTP untuk klien ARKX Nxbot:
 *  - `ok`    : < 400, lanjut baca body;
 *  - `retry` : transient (rate limit / gateway / timeout proxy) → tunggu lalu ulangi;
 *  - `fatal` : 4xx lain (401/403 sesi mati, 402 kredit habis, 404 job hilang).
 */
export function nexabotHttpVerdict(status: number): NexabotHttpVerdict {
  if (status < 400) return 'ok'
  return isNexabotTransientStatus(status) ? 'retry' : 'fatal'
}

/** Pesan singkat sesuai status, untuk log panel & toast. */
export function describeNexabotStatus(status: number): string {
  if (status === 429) return 'ARKX Nxbot membatasi permintaan (rate limit)'
  if (status === 408 || status === 425) return `Permintaan ke ARKX Nxbot timeout (HTTP ${status})`
  if (status === 504 || status === 522 || status === 524) return 'Server ARKX Nxbot tidak merespons (timeout gateway)'
  if (status >= 500) return `Server ARKX Nxbot sedang bermasalah (HTTP ${status})`
  if (status === 401 || status === 403) return 'Akses ARKX Nxbot ditolak (sesi/key tidak valid)'
  if (status === 402) return 'Kredit ARKX Nxbot tidak cukup'
  if (status === 404) return 'Job ARKX Nxbot tidak ditemukan (HTTP 404)'
  return `ARKX Nxbot HTTP ${status}`
}

/**
 * Terjemahkan error fetch mentah browser/undici jadi keterangan yang bisa
 * dipahami user. Tanpa ini, koneksi yang putus sesaat muncul apa adanya
 * sebagai "Failed to fetch" / "Load failed" / "NetworkError…" — member tidak
 * tahu harus berbuat apa, padahal penyebabnya cukup satu: koneksi.
 */
export function describeNexabotFetchError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || ''
  const msg = err instanceof Error ? err.message : String((err as { message?: string } | null)?.message || err || '')
  if (name === 'TimeoutError' || /timed?\s*out/i.test(msg)) {
    return 'Permintaan ke server ARKX Nxbot timeout (server tidak sempat menjawab)'
  }
  if (/failed to fetch|load failed|networkerror|network error|fetch failed|terminated|socket/i.test(msg)) {
    return 'Tidak bisa terhubung ke server ARKX Nxbot (koneksi internetmu mungkin terputus)'
  }
  return msg || 'Koneksi ke server ARKX Nxbot terputus'
}

/**
 * Pesan final submit saat fetch gagal total. Submit TIDAK diulang otomatis
 * pada kegagalan jaringan: job bisa saja sudah terbentuk di server sebelum
 * koneksi putus, dan mengulang berarti kredit terpotong dua kali. User
 * diberitahu jujur bahwa job belum tentu dibuat, lalu mencoba lagi manual.
 */
export function nexabotSubmitFetchErrorMessage(err: unknown): string {
  return `ARKX Nxbot: ${describeNexabotFetchError(err)} saat submit — job belum tentu dibuat. Cek koneksi internetmu lalu coba lagi.`
}

/**
 * Jaring pengaman di lapisan halaman: pesan error apa pun yang masih berupa
 * error fetch mentah browser diterjemahkan, supaya toast/log tidak pernah
 * menampilkan "Failed to fetch" telanjang ke user.
 */
export function friendlyFetchErrorMessage(message: string): string {
  if (/failed to fetch|load failed|networkerror|network error|fetch failed/i.test(message)) {
    return 'tidak bisa terhubung ke server (koneksi internetmu mungkin terputus)'
  }
  if (/signal timed out|timed?\s*out/i.test(message)) {
    return 'permintaan ke server timeout (server tidak sempat menjawab)'
  }
  return message
}

/**
 * `Retry-After` boleh berupa jumlah detik ("30") atau tanggal HTTP. Mengembalikan
 * null kalau header tidak ada / tidak bisa dibaca.
 */
export function parseRetryAfterMs(header: string | null | undefined, nowMs: number = Date.now()): number | null {
  const raw = String(header ?? '').trim()
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Math.max(0, Number(raw) * 1000)
  const at = Date.parse(raw)
  if (!Number.isFinite(at)) return null
  return Math.max(0, at - nowMs)
}

/**
 * ARKX Nxbot mengirim jeda di BODY 429, bukan di header `Retry-After`:
 *   "Jeda mode unlimited: tunggu 1 menit 10 detik lagi sebelum generate berikutnya"
 *   "Jeda mode unlimited: tunggu 24 detik lagi ..."
 *   "coba lagi dalam ~30 s"
 * Tanpa ini klien memakai backoff 2–5s dan menyerah setelah ±13s, padahal jedanya
 * bisa >1 menit — itu yang bikin generate add-on gagal walau paket Unlimited aktif.
 */
export function parseNexabotBodyRetryMs(errText: string | null | undefined): number | null {
  const teks = String(errText || '')
  // Relay kita sendiri mengirim jeda terstruktur di body JSON
  // (`retry_after_seconds`) dan tidak selalu memasang header Retry-After.
  // Tanpa membaca field ini klien jatuh ke backoff 1,5–2,5 detik dan
  // menghajar relay tiap ~1 detik padahal server minta menunggu 30 detik
  // (insiden uji rotasi 27 Des 2026).
  try {
    const parsed = JSON.parse(teks)
    const detik = Number(parsed?.retry_after_seconds ?? parsed?.retryAfterSeconds)
    if (Number.isFinite(detik) && detik > 0) return detik * 1000
  } catch { /* bukan JSON: lanjut ke pola teks */ }
  let m = /tunggu\s*(\d+)\s*menit\s*(?:(\d+)\s*detik)?/i.exec(teks)
  if (m) {
    const detik = Number(m[1]) * 60 + Number(m[2] || 0)
    if (detik > 0) return detik * 1000
  }
  m = /(?:di)?coba lagi (?:otomatis )?dalam\s*~?\s*(\d+)\s*(?:s|detik)/i.exec(teks)
  if (m) return Math.max(1, Number(m[1])) * 1000
  m = /tunggu\s*(\d+)\s*detik/i.exec(teks)
  if (m && Number(m[1]) > 0) return Number(m[1]) * 1000
  return null
}

export interface NexabotBackoffOptions {
  /** Jeda percobaan pertama; default 3000ms (sama dengan interval poll lama). */
  baseMs?: number
  /** Batas jeda; default 15000ms. */
  maxMs?: number
  /** Faktor pertumbuhan tiap percobaan; default 1.5. */
  factor?: number
  /** Bagian jeda yang diacak (anti thundering herd); default 0.25. */
  jitter?: number
  /** Sumber acak — disuntik di test supaya hasilnya bisa diprediksi. */
  random?: () => number
}

/** Jeda sebelum percobaan berikutnya; `attempt` 1 = kegagalan pertama. */
export function nexabotBackoffMs(attempt: number, opts: NexabotBackoffOptions = {}): number {
  const { baseMs = 3000, maxMs = 15000, factor = 1.5, jitter = 0.25, random = Math.random } = opts
  const step = Math.max(0, Math.floor(attempt) - 1)
  const raw = Math.min(maxMs, baseMs * Math.pow(factor, step))
  const spread = raw * Math.min(1, Math.max(0, jitter))
  const value = raw + (random() * 2 - 1) * spread
  return Math.max(0, Math.round(Math.min(maxMs, value)))
}

/**
 * Jeda sebelum percobaan berikutnya: pakai `Retry-After` dari upstream kalau ada
 * (server yang minta kita menunggu lebih tahu), kalau tidak pakai backoff
 * eksponensial. Selalu dibatasi supaya job tidak menunggu tanpa batas.
 */
export function nexabotRetryDelayMs(params: {
  attempt: number
  retryAfterHeader?: string | null
  opts?: NexabotBackoffOptions & { maxRetryAfterMs?: number }
  nowMs?: number
}): number {
  const { attempt, retryAfterHeader, opts = {}, nowMs = Date.now() } = params
  const maxMs = opts.maxMs ?? 15000
  const hinted = parseRetryAfterMs(retryAfterHeader, nowMs)
  if (hinted != null) {
    const cap = opts.maxRetryAfterMs ?? Math.max(maxMs, 30_000)
    return Math.min(cap, hinted)
  }
  return nexabotBackoffMs(attempt, opts)
}

/**
 * Anggaran retry untuk SUBMIT.
 *
 * Angka lama (3 percobaan, jeda 2s → total ±5 detik) dibuat saat 429 dianggap
 * kejadian sesekali. Ternyata 429 muncul karena beberapa member memakai satu
 * akun ARKX Nxbot bersamaan, dan itu berlangsung puluhan detik — jadi submit yang
 * sedang mengantre di relay (server menahan slot antrean sampai 45 detik) harus
 * ditemui klien dengan kesabaran, bukan dengan error merah.
 *
 * relay sudah mencegah job ganda (satu slot = satu percobaan), dan 429 selalu
 * berarti "belum ada job", jadi mengulang tetap aman untuk kredit.
 */
export const NEXABOT_SUBMIT_RETRY = {
  attempts: 4,
  baseMs: 2_000,
  maxMs: 20_000,
  /**
   * Batas total waktu yang boleh dihabiskan klien untuk submit yang masih
   * mengantre. Melewati ini user disuruh mencoba lagi, bukan ditahan selamanya.
   */
  budgetMs: 180_000,
  /**
   * Anggaran untuk 429 dari ANTREAN relay (`queued: true`), yang berarti akun
   * ARKX Nxbot masih mengerjakan job member lain. Akun Unlimited hanya menjalankan
   * SATU job, jadi member ke-10 bisa menunggu belasan menit — untuk antrean ini
   * jumlah percobaan TIDAK dipakai sebagai batas, hanya anggaran waktu ini.
   */
  queueBudgetMs: 30 * 60_000,
}

export interface NexabotRetryDecision {
  /** true = tunggu `delayMs` lalu coba lagi; false = menyerah. */
  ulang: boolean
  delayMs: number
  /** Alasan singkat untuk log/toast saat masih mencoba. */
  message: string
  /** Pesan final saat `ulang: false`. */
  akhir?: string
}

/**
 * Putuskan apa yang dilakukan submit setelah dapat 429.
 *
 * `antrianSendiri` = 429 berasal dari antrean relay kita (body `queued: true`),
 * bukan dari ARKX Nxbot. Bedanya penting untuk teks yang dilihat user: yang pertama
 * berarti "giliran member lain sedang jalan", yang kedua berarti akunnya yang
 * dibatasi — dan keduanya tetap aman diulang.
 *
 * Untuk `antrianSendiri`, `attempts` sengaja DIABAIKAN: selama lane masih sibuk,
 * setiap percobaan berakhir 429 yang sama, jadi batas percobaan hanya akan
 * membuat member menyerah padahal tinggal menunggu giliran. Yang membatasi
 * hanya anggaran waktu (`sisaQueueBudgetMs`).
 */
export function nexabotSubmit429Decision(params: {
  attempt: number
  attempts: number
  retryAfterHeader?: string | null
  /** Body JSON error 429 — sumber jeda "Jeda mode unlimited: tunggu ..." */
  errText?: string | null
  antrianSendiri?: boolean
  /** Sisa anggaran waktu klien (ms) sejak submit dimulai — untuk 429 upstream. */
  sisaBudgetMs: number
  /** Sisa anggaran antrean (ms) — dipakai saat `antrianSendiri`. */
  sisaQueueBudgetMs?: number
  /** Sudah berapa lama klien menunggu untuk submit ini (ms) — dipakai di pesan akhir. */
  sudahMenungguMs?: number
  opts?: NexabotBackoffOptions & { maxRetryAfterMs?: number }
  nowMs?: number
}): NexabotRetryDecision {
  const {
    attempt, attempts, retryAfterHeader, errText, antrianSendiri = false,
    sisaBudgetMs, sisaQueueBudgetMs, sudahMenungguMs = 0, opts = {}, nowMs = Date.now(),
  } = params
  const message = antrianSendiri
    ? 'antrean generate penuh — member lain sedang jalan'
    : describeNexabotStatus(429)
  const hint = parseRetryAfterMs(retryAfterHeader, nowMs)
  const bodyHintMs = parseNexabotBodyRetryMs(errText)
  // Jeda dari body ARKX Nxbot lebih otoritatif daripada backoff: dia tahu kapan
  // akun Unlimitednya boleh generate lagi. Kurangi 2s supaya retry tidak terlambat.
  // Hint antrean relay kita sendiri dipakai apa adanya (server tahu kapan lane
  // bebas) dan diberi lantai 5 detik: retry lebih cepat dari itu hanya
  // menghajar relay tanpa mengubah hasil (retry storm).
  const jedaMs = bodyHintMs != null
    ? (antrianSendiri ? bodyHintMs : Math.max(1000, bodyHintMs - 2000))
    : nexabotRetryDelayMs({ attempt, retryAfterHeader, opts, nowMs })
  const lantaiAntreanMs = antrianSendiri ? Math.min(5_000, opts.maxMs ?? 20_000) : 0
  const delayMs = Math.max(lantaiAntreanMs, Math.min(jedaMs, opts.maxRetryAfterMs ?? 180_000))
  // Kalau ARKX Nxbot memberi anjuran waktu dari body, jangan berhenti karena
  // `attempts` — selama masih ada anggaran waktu, tunggu sampai jedanya lewat.
  const habisPercobaan = !antrianSendiri && bodyHintMs == null && hint == null && attempt >= attempts
  const sisa = antrianSendiri ? (sisaQueueBudgetMs ?? sisaBudgetMs) : sisaBudgetMs
  // Menunggu lebih lama dari sisa anggaran hanya membuat user melihat spinner
  // palsu; lebih baik berhenti sekarang dengan alasan yang jelas.
  const tidakSempat = delayMs > Math.max(0, sisa)

  if (!tidakSempat && !habisPercobaan) return { ulang: true, delayMs, message }

  const sudahMenunggu = Math.round(sudahMenungguMs / 1000)
  const anjuran = bodyHintMs != null
    ? ` — coba lagi dalam ${Math.max(1, Math.round(bodyHintMs / 1000))} detik`
    : hint != null
      ? ` — coba lagi dalam ${Math.max(1, Math.round(hint / 1000))} detik`
      : ' — tunggu sebentar lalu coba lagi'
  return {
    ulang: false,
    delayMs,
    message,
    akhir: antrianSendiri
      ? `ARKX Nxbot: antrean generate masih penuh setelah ±${Math.round(sudahMenunggu / 60)} menit menunggu — saldo tidak terpotong, coba lagi nanti`
      : `ARKX Nxbot: ${message}${sudahMenunggu ? ` (sudah menunggu ±${sudahMenunggu}s)` : ''}${anjuran}`,
  }
}

/** Info antrean premium-web dari body 429 relay kita (`queued: true`). */
export interface NexabotPremiumQueueInfo {
  /** Posisi 1-based (1 = giliran berikutnya). */
  queuePosition: number
  /** Jumlah generate di depan penunggu ini. */
  ahead: number
  /** Perkiraan detik sampai giliran submit (perkiraan, bukan janji). */
  estimatedWaitSeconds: number
  /** Anjuran jeda retry dari server (detik), sebelum jitter klien. */
  retryAfterSeconds: number
}

/**
 * Baca info antrean premium dari body 429 relay. null kalau body bukan
 * 429 antrean kita (mis. rate-limit upstream) atau fieldnya tidak masuk
 * akal — klien jatuh ke perilaku retry lama.
 */
export function parseNexabotPremiumQueue(errText: string | null | undefined): NexabotPremiumQueueInfo | null {
  try {
    const parsed = JSON.parse(String(errText || ''))
    if (parsed?.queued !== true) return null
    const queuePosition = Math.floor(Number(parsed.queue_position))
    const ahead = Math.floor(Number(parsed.ahead))
    const estimatedWaitSeconds = Math.round(Number(parsed.estimated_wait_seconds))
    const retryAfterSeconds = Math.round(Number(parsed.retry_after_seconds))
    if (!Number.isFinite(queuePosition) || queuePosition < 1) return null
    return {
      queuePosition,
      ahead: Number.isFinite(ahead) && ahead >= 0 ? ahead : queuePosition - 1,
      estimatedWaitSeconds: Number.isFinite(estimatedWaitSeconds) && estimatedWaitSeconds > 0
        ? estimatedWaitSeconds
        : 0,
      retryAfterSeconds: Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? retryAfterSeconds
        : 30,
    }
  } catch {
    return null
  }
}

/**
 * Jeda retry antrean premium: anjuran server + jitter kecil 0–3 detik.
 * Tanpa jitter semua penunggu retry pada detik yang sama (thundering
 * herd) dan urutan heartbeat-nya bertabrakan; jitter hanya MENAMBAH
 * supaya anjuran server tidak dilanggar, dan tetap jauh di bawah TTL
 * penunggu server (120 detik) sehingga posisi tidak kedaluwarsa.
 */
export function nexabotPremiumQueueDelayMs(
  retryAfterSeconds: number,
  random: () => number = Math.random,
): number {
  const dasar = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
    ? retryAfterSeconds * 1000
    : 30_000
  return Math.round(dasar + Math.min(1, Math.max(0, random())) * 3000)
}

/** Teks perkiraan tunggu antrean untuk UI: "±45 detik" / "±3 menit". */
export function formatPerkiraanAntrean(detik: number): string {
  if (!Number.isFinite(detik) || detik <= 0) return 'sebentar lagi'
  if (detik < 90) return `±${Math.max(5, Math.round(detik))} detik`
  return `±${Math.max(2, Math.round(detik / 60))} menit`
}
