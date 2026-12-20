/**
 * Fallback jalur ARKX Nxbot: session (Unlimited) → API key (pay-as-you-go).
 *
 * ARKX Nxbot punya dua jalur yang sangat berbeda konsekuensinya:
 *  - cookie session login nexabot.id → web /api/v1/generate, akun Unlimited
 *    tidak dipotong kredit;
 *  - API key nxb_… → /api/v1/api, selalu pay-as-you-go (0,3 cr/video Omni
 *    Flash 1.2, 0,2 cr Omni Lama 10s, 0,15 cr request non-video).
 *
 * Cookie session bisa mati di tengah job (job ARKX Nxbot bisa berjalan menit-an).
 * Dulu itu langsung menggagalkan generate. Sekarang:
 *  1. job diulang sekali dengan cookie yang diambil ulang (extension ARKX Nxbot
 *     lewat antrian sync, atau cookie yang lebih baru di penyimpanan) — kalau
 *     berhasil, tetap lewat paket Unlimited tanpa potong kredit;
 *  2. kalau cookie baru tidak ada / tetap ditolak, generate otomatis beralih ke
 *     API key pay-as-you-go milik key yang sama (kalau ada), dengan notifikasi
 *     ke user bahwa kredit (0,3 cr/video Omni Flash 1.2) akan terpotong dan job
 *     dibuat ulang.
 *
 * Dipisah dari halaman supaya logikanya bisa diuji & dipakai ulang tanpa
 * merender halaman (halaman itu menyentuh banyak store).
 */
import { useProviderManager } from '@/stores/providerManager'
import {
  checkNexabotSession,
  getNexabotCookies,
  isNexabotSessionError,
  parseNexabotApiKeyInput,
  parseNexabotCookieInput,
} from '@/lib/nexabot'
import { pollSyncQueueImmediate } from '@/lib/tokenAutoSync'
import { sendNotification } from '@/lib/notify'

/** Auth yang dipahami submitNexabot/pollNexabotJob/downloadNexabotResult. */
export interface NexabotJobAuth {
  apiKey?: string | null
  cookies?: string | null
  /** Tanpa kredensial browser: relay menyuntikkan kunci milik server. */
  master?: boolean
  /** `usage_id` dari /deduct — bukti bayar yang diverifikasi relay. */
  ticket?: number | string | null
}

export interface NexabotFallbackHooks {
  /** Log ke panel log halaman generate. */
  log: (msg: string, level?: 'debug' | 'info' | 'warn' | 'error' | 'success', provider?: string) => void
  /** Toast notifikasi ke user. */
  notify: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}

export interface NexabotCookieRecovery {
  ok: boolean
  cookies?: string
  /** Dari mana cookie baru didapat. */
  source?: 'storage' | 'sync-queue'
  note: string
}

/** Berapa kali mencoba menarik cookie baru sebelum menyerah & beralih ke API key. */
const RECOVERY_ATTEMPTS = 3
/** Jeda antar percobaan — memberi waktu extension mengirim cookie baru. */
const RECOVERY_DELAY_MS = 1500

function normalizeCookie(raw: string | null | undefined): string {
  if (!raw) return ''
  return parseNexabotCookieInput(String(raw)).trim()
}

/**
 * Coba ambil ulang cookie session ARKX Nxbot:
 *  1. cookie di penyimpanan app (hasil auto-sync/manual paste, mungkin sudah
 *     diperbarui sejak job dimulai — mis. cookie dari tab lain);
 *  2. antrian sync extension ARKX Nxbot (`pollSyncQueueImmediate`).
 *
 * Setiap kandidat divalidasi dulu (GET /api/v1/credits lewat probe sesi) supaya
 * kita tidak mengulang job dengan cookie yang sama-sama mati. Kalau valid, cookie
 * ditulis ke key yang gagal agar badge jalur & generate berikutnya ikut memakainya.
 */
export async function recoverNexabotSessionCookie(
  keyId: string | null,
  failedCookies?: string | null
): Promise<NexabotCookieRecovery> {
  const failed = normalizeCookie(failedCookies)
  let note = 'Belum ada cookie session baru (extension belum mengirim / login belum diperbarui)'

  for (let attempt = 1; attempt <= RECOVERY_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, RECOVERY_DELAY_MS))

    const candidates: { value: string; source: 'storage' | 'sync-queue' }[] = []

    const stored = normalizeCookie(getNexabotCookies())
    if (stored && stored !== failed) candidates.push({ value: stored, source: 'storage' })

    const queued = normalizeCookie(await pollSyncQueueImmediate('nexabot').catch(() => null))
    if (queued && queued !== failed) candidates.push({ value: queued, source: 'sync-queue' })

    for (const candidate of candidates) {
      const info = await checkNexabotSession(candidate.value)
      if (info.ok && info.active) {
        // Simpan supaya jalur generate & badge status langsung memakai cookie ini.
        if (keyId) useProviderManager.getState().setKeyCookies('nexabot', keyId, candidate.value)
        const from = candidate.source === 'sync-queue' ? 'Cookie baru dari extension' : 'Cookie lebih baru di penyimpanan'
        return {
          ok: true,
          cookies: candidate.value,
          source: candidate.source,
          note: `${from}${info.unlimited ? ' · Unlimited aktif' : info.plan ? ` · ${info.plan}` : ''}`,
        }
      }
      note = info.error || 'Cookie baru ditolak / masa berlakunya habis'
    }
  }

  return { ok: false, note }
}

/**
 * Jalankan satu job ARKX Nxbot dengan pemulihan otomatis bila sesi Unlimited mati.
 *
 * `run` adalah closure pemanggil (submit → poll → download) yang menerima auth
 * mana yang harus dipakai. Closure boleh dipanggil beberapa kali; pemanggil
 * bertanggung jawab menyimpan media/param yang sudah dihitung agar tidak
 * mengunggah ulang.
 */
export async function runNexabotJobWithSessionFallback<T>(
  run: (auth: NexabotJobAuth, via: string) => Promise<T>,
  opts: {
    /** Cookie sesi key yang sedang dipakai (kosong = langsung jalur API key). */
    sessionCookies?: string | null
    /** API key milik key yang sama, dipakai untuk fallback pay-as-you-go. */
    apiKey?: string | null
    /**
     * Tanpa kredensial browser: relay menyuntikkan kunci ARKX Nxbot milik server
     * untuk member yang sudah top up. `apiKey`/`sessionCookies` diabaikan.
     */
    master?: boolean
    /**
     * Model premium jalur web: hanya sesi cookie yang diterima upstream.
     * Bila sesi mati dan recovery gagal, berhenti dengan pesan jelas —
     * jangan pernah beralih ke API key (endpoint web menolaknya).
     */
    cookieSaja?: boolean
    /**
     * `usage_id` potongan saldo untuk generate ini. Dikirim sebagai
     * X-Nexabot-Charge supaya relay mau memakai kredensial server; satu tiket
     * hanya untuk satu job.
     */
    ticket?: number | null
    /** ID key di providerManager — dipakai untuk menyimpan cookie hasil recovery. */
    keyId?: string
    hooks: NexabotFallbackHooks
  }
): Promise<T> {
  const { hooks } = opts
  const sessionCookies = normalizeCookie(opts.sessionCookies)
  const apiKey = parseNexabotApiKeyInput(opts.apiKey || '')
  const ticket = opts.ticket ?? null

  // Tanpa cookie: kunci server (member terverifikasi relay) atau API key pribadi.
  if (!sessionCookies) {
    if (opts.master) {
      return run(
        { master: true, ticket },
        opts.cookieSaja
          ? 'sesi cookie akun Premium Credit server (potong Premium Credit)'
          : 'kunci server (potong saldo ARKX Nxbot)',
      )
    }
    return run({ apiKey }, 'API key (pay-as-you-go)')
  }

  try {
    return await run({ cookies: sessionCookies }, 'session Unlimited')
  } catch (err: any) {
    if (!isNexabotSessionError(err)) throw err

    hooks.log(
      `⚠️ Sesi Unlimited ARKX Nxbot bermasalah di tengah job: ${err.message} — mencoba ambil ulang cookie...`,
      'warn',
      'nexabot'
    )
    hooks.notify('⚠️ Sesi Unlimited ARKX Nxbot bermasalah — mencoba ambil ulang cookie session…', 'warning')

    const recovered = await recoverNexabotSessionCookie(opts.keyId ?? null, sessionCookies)

    if (recovered.ok && recovered.cookies) {
      hooks.log(`🍪 ${recovered.note} — job diulang lewat jalur Unlimited`, 'success', 'nexabot')
      hooks.notify('🍪 Cookie session ARKX Nxbot baru terpasang — job diulang lewat Unlimited (tanpa potong kredit)', 'success')
      sendNotification('🍪 Sesi ARKX Nxbot dipulihkan', {
        body: 'Cookie session baru terpasang; generate lanjut lewat paket Unlimited.',
      })
      try {
        return await run({ cookies: recovered.cookies }, 'session Unlimited (cookie baru)')
      } catch (err2: any) {
        if (!isNexabotSessionError(err2)) throw err2
        hooks.log(`⚠️ Cookie baru juga ditolak: ${err2.message}`, 'warn', 'nexabot')
      }
    } else {
      hooks.log(`🍪 Ambil ulang cookie gagal: ${recovered.note}`, 'warn', 'nexabot')
    }

    if (opts.cookieSaja) {
      throw new Error(
        `Sesi cookie ARKX Nxbot kedaluwarsa dan model premium jalur web tidak menerima API key — login ulang di nexabot.id lalu paste cookie baru, atau generate lewat sesi cookie akun Premium Credit milik server. ${recovered.note}`
      )
    }
    if (!apiKey) {
      throw new Error(
        `Sesi Unlimited ARKX Nxbot kedaluwarsa dan key ini tidak punya API key (nxb_…) untuk fallback pay-as-you-go. ${recovered.note}`
      )
    }

    hooks.log(
      '💳 Beralih ke API key ARKX Nxbot — pay-as-you-go 0,3 cr/video Omni Flash 1.2 (0,2 cr untuk Omni Lama 10s; job baru dibuat ulang, job sesi lama ditinggalkan)',
      'warn',
      'nexabot'
    )
    hooks.notify('💳 Beralih ke API key ARKX Nxbot (pay-as-you-go 0,3 cr/video; Omni Lama 10s 0,2 cr) karena sesi Unlimited kedaluwarsa', 'warning')
    sendNotification('💳 ARKX Nxbot beralih ke API key', {
      body: 'Sesi Unlimited kedaluwarsa; generate dilanjutkan lewat API key pay-as-you-go (0,3 cr/video Omni Flash 1.2, Omni Lama 10s 0,2 cr).',
    })
    return run({ apiKey }, 'API key (fallback pay-as-you-go)')
  }
}
