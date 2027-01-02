import { Router, Request, Response, raw } from 'express'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { nexabotSaveJobs, type HasilJobSimpan } from '../lib/nexabotSaveJobs.js'
import { unduhParalelBilaBisa } from '../lib/nexabotDownload.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { MAX_UPLOAD_BYTES, resolveMediaType, sniffMediaType, takeUploadSlot } from '../lib/uploadGuards.js'
import { diskPublicUrl, storeMedia } from '../lib/mediaStorage.js'
import { cleanVideoIfVideo, watermarkExactTerverifikasi } from '../lib/watermarkCleaner.js'
import { jaminNarasiAffiliate } from '../lib/affiliateNarasi.js'
import db from '../db.js'
import { alertGenerateBerhasil } from '../lib/alerts.js'
import {
  NEXABOT_PROXY_POLICY,
  NexabotUpstreamError,
  acquireNexabotSubmitSlot,
  fetchNexabotUpstream,
  isNexabotJobAction,
  isNexabotJobFailedText,
  isNexabotJobFinishedText,
  isNexabotNonIdempotentAction,
  isNexabotUpstreamBusyText,
  markNexabotJobFinished,
  markNexabotJobRunning,
  markNexabotLaneCooldown,
  nexabotErrorAdvice,
  nexabotErrorCause,
  nexabotLaneSisaDetik,
  nexabotRelayHeaders,
  nexabotSubmitLaneKey,
  nexabotSubmitLaneLabel,
  nexabotVideoModelError,
  nexabotWebModelId,
  touchNexabotJob,
  type NexabotProxyAction,
  type NexabotProxyPolicy,
  type NexabotSubmitSlot,
} from '../../shared/nexabotProxy.js'
import {
  premiumAccountPin,
  serverAccounts,
  serverCredentialEligibility,
  serverSecrets,
  type ServerAccount,
} from '../lib/nexabotAccounts.js'
import {
  cekAksesPremiumAkun,
  lupakanCacheAksesPremium,
  pilihKandidatPremium,
  premiumAccessAccountViews,
  type PremiumAccessStatus,
  type PremiumAccountCandidate,
} from '../lib/nexabotPremiumWebAccess.js'
import { premiumWebUpstreamBody } from '../lib/nexabotPremiumWebBody.js'
import {
  consumeChargeTicket,
  isAdminUser,
  perpanjangTiketAntrePremium,
  releaseChargeTicket,
  reserveChargeTicket,
  terbitkanTiketRetryAffiliate,
} from '../lib/nexabotChargeTicket.js'
import {
  catatJobPremiumMulai,
  catatJobPremiumSelesai,
  nilaiAntreanPremium,
  selesaiAntreanPremium,
} from '../lib/nexabotPremiumQueue.js'
import { refundNexabotUsageId } from '../lib/nexabotPremium.js'
import { siapkanPayloadOmniR2v } from '../lib/nexabotOmniR2vTrim.js'
import { isOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'
import { validateNexabotSubmitParams } from '../../shared/relayParamBinding.js'
import { SHORTS_DEFAULT_VOICE_ID, SHORTS_DEFAULT_VOICES } from '../../shared/shortsVoices.js'
import { cropGambarKeRasio, cropGambarListKeRasio, normalisasiGambarKeJpeg, normalisasiHasilKeRasio } from '../lib/aspectCrop.js'
import { recordUpstreamUsage, userIdFromRequest, type ResolvedCredential } from '../lib/nexabotUpstreamUsage.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { premiumBetaBillingName, premiumBetaValidasiBody } from '../../shared/premiumBetaSpec.js'
import { akunPremiumBetaJob, catatPremiumBetaJob, daftarPremiumBetaProcessing, idJobPremiumBetaDikenal, simpanHasilPremiumBeta, tandaiPremiumBetaGagal } from '../lib/premiumBetaJobs.js'
import { runsWorkers } from '../lib/processRole.js'
import { bodyBukanJson, cariJobRekonsiliasi, pesanErrorUpstreamBersih, pesanGatewayBersih, petakanDaftarJobUpstream } from '../lib/premiumBetaGateway.js'
import { canAccessProviderJob, providerJobOwnerId, recordProviderJobOwner } from '../lib/providerChargeTicket.js'
import { getNexabotSubmitQueueConfig } from '../lib/nexabotQueueSettings.js'
import { cookieSedangDitolak, tandaiCookieDitolak } from '../lib/nexabotCookieReject.js'
import { getSession, listSessions } from '../lib/nexabotSessionManager.js'
import {
  cooldownLane,
  finishLaneByJobId,
  heartbeatLaneByJobId,
  holdLaneUnknown,
  laneBusyDb,
  laneClaimKey,
  laneLeaseMsForAction,
  markLaneRunning,
  releaseLane,
  startLaneHeartbeat,
  tryClaimLane,
  type LaneClaim,
} from '../lib/nexabotLaneClaim.js'
import { getSessionLock } from '../lib/nexabotSessionLock.js'

const router = Router()

/** Job terminal/unduh sukses: bebaskan latch lane DB (semua proses) + cermin in-memory. */
function selesaiLane(jobId: string): boolean {
  const dbSelesai = finishLaneByJobId(jobId)
  const memoriSelesai = markNexabotJobFinished(jobId)
  return dbSelesai || memoriSelesai
}

/** Poll membuktikan job hidup: heartbeat latch DB (throttle) + cermin in-memory. */
function sentuhLane(jobId: string): void {
  heartbeatLaneByJobId(jobId)
  touchNexabotJob(jobId)
}
// Bisa diarahkan ke host lain: tes menembak upstream tiruan, dan operator bisa
// memakainya untuk staging. Tanpa env, perilakunya sama seperti sebelumnya.
const NEXABOT_BASE = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

/** Hasil relay yang dilihat rute: status + body mentah + kredensial terpakai. */
interface RelayHasil {
  status: number
  text: string
  credential: ResolvedCredential | null
  /** true = 429 ini berasal dari antrean kita sendiri, bukan dari ARKX Nxbot. */
  antreanPenuh?: boolean
}

/**
 * Satu call upstream ke ARKX Nxbot dengan timeout & retry sesuai jenis request
 * (lihat shared/nexabotProxy.ts), lalu teruskan status + body apa adanya ke
 * klien. Read-only (saldo/sesi/job/mode) boleh diulang; submit/generate tidak.
 *
 * Aksi yang MEMBUAT JOB (submit/generate/gpt-image/image) lebih dulu mengambil satu
 * slot antrean per kredensial. Without that, dua member yang menekan generate
 * bersamaan berarti dua submit ke akun yang sama → upstream membalas 429 untuk
 * keduanya. Slot dipegang hanya selama satu percobaan (tidak ada retry di
 * dalamnya), jadi slot tidak pernah menahan tempat untuk job kedua.
 *
 * Kalau kredensial SERVER ditolak upstream (401/403) dan ada kredensial server
 * lain, request diulang berurutan dengan kredensial cadangan itu. Aman untuk
 * submit: 401/403 berarti upstream menolak sebelum job dibuat, jadi tidak ada
 * job/kredit ganda. Rute tertentu juga boleh opt-in pindah cadangan saat
 * upstream menjawab eksplisit "belum dikonfigurasi" (lihat opsi di bawah).
 */
async function relayUpstream(
  res: Response,
  action: NexabotProxyAction,
  url: string,
  init: RequestInit,
  opts: {
    /** true = percobaan pertama memakai kredensial milik server. */
    kredensialServer?: boolean
    /** Kredensial percobaan pertama, supaya catatan pemakaian tetap akurat. */
    credential?: ResolvedCredential | null
    /**
     * Kredensial server lain bila yang utama ditolak upstream. `url` hanya
     * dipakai kalau jalur upstream bergantung pada jenis kredensial
     * (/submit: cookie ke /api/v1/generate, kunci ke /api/v1/api).
     * `body` untuk kasus yang sama: endpoint berbeda memakai id model berbeda
     * (web: vertex_omni_flash; API: omni_lama), jadi percobaan cadangan
     * mengirim body-nya sendiri, bukan body milik jalur utama.
     */
    cadangan?: {
      headers: Record<string, string>
      credential: ResolvedCredential
      url?: string
      body?: string | Uint8Array<ArrayBuffer>
      /** Akun pemilik kredensial cadangan, untuk afinitas job. */
      accountId?: string
    } | Array<{
      headers: Record<string, string>
      credential: ResolvedCredential
      url?: string
      body?: string | Uint8Array<ArrayBuffer>
      accountId?: string
    }>
    /**
     * true = jawaban eksplisit "… belum dikonfigurasi" dari upstream juga
     * memicu percobaan cadangan berikutnya. Hanya untuk rute yang penolakan
     * konfigurasinya pasti sebelum job/kredit dibuat (clone voice: jalur web
     * menjawab begitu padahal endpoint API resminya terkonfigurasi) — rute
     * lain tidak boleh diam-diam pindah jalur berbayar karena pesan ini.
     */
    cobaCadanganSaatBelumDikonfigurasi?: boolean
    /**
     * true = bila semua percobaan gagal, error akhir merangkum hasil tiap
     * jalur (jenis kredensial + HTTP + pesan upstream), bukan hanya jawaban
     * percobaan terakhir. Tanpa ini kegagalan jalur API tertutup pesan
     * cookie terakhir ("belum dikonfigurasi") dan admin tidak bisa tahu
     * jalur mana yang sebenarnya menolak.
     */
    ringkasPercobaanGagal?: boolean
    /**
     * Catatan tambahan yang ditempel ke pesan error JSON upstream (mis. label
     * akun server yang dipakai saat Premium Credit ditolak). Menerima akun
     * yang benar-benar dipakai percobaan terakhir.
     */
    tambahanPesanError?: (status: number, text: string, accountId?: string) => string | null
    /** Akun pool yang dipakai; job yang lahir dicatat milik akun ini. */
    accountId?: string
    /**
     * Override kebijakan proxy per request (mis. attempts). Default tabel
     * tetap 1 percobaan untuk aksi yang memotong kredit — override hanya
     * dipakai bila pengulangan dijamin tidak memotong dua kali.
     */
    policy?: Partial<NexabotProxyPolicy>
    /**
     * true = submit Premium Generator yang upstream-nya unlimited parallel
     * (ARKXVids 2.0 /api/v1/premium): tidak ditahan kunci lane 1 job/akun,
     * tidak mengambil slot antrean submit, dan job-nya tidak mengunci lane
     * model lain. HANYA rute /nexavids yang boleh menyalakannya — model
     * Unlimited lain tetap 1 job per akun.
     */
    parallelPremium?: boolean
    /**
     * Status HTTP tambahan yang memicu percobaan kredensial cadangan.
     * Hanya untuk penolakan yang PASTI sebelum job dibuat (premium:
     * 402 kredit kedaluwarsa/habis, 429 rate limit, 503 gateway/user
     * record sibuk tanpa kredit disimpan — docs Premium Generator).
     */
    cobaCadanganSaatStatus?: number[]
    /**
     * Submit yang dibalas gateway timeout (502/503/504 non-JSON): respons
     * hilang, job mungkin sudah terbentuk. Callback rekonsiliasi memeriksa
     * daftar job upstream; job cocok diadopsi (200 sintetis), retry submit
     * sekali hanya bila callback membuktikan tidak ada job baru. Tanpa
     * callback ini submit TIDAK diulang (risiko job/kredit ganda).
     */
    rekonsiliasiGateway?: () => Promise<{ jobId: string } | null>
  } = {},
): Promise<RelayHasil | null> {
  const { label } = NEXABOT_PROXY_POLICY[action]

  // ── Antrean submit per kredensial (hanya aksi yang membuat job) ──
  let slot: NexabotSubmitSlot | null = null
  // Aksi yang membuat job panjang: selain berebut slot submit, akun upstream-nya
  // hanya boleh menjalankan SATU job. Lane yang masih memegang job ditahan di
  // sini — tanpa ini submit ke-2..10 menembus antrean, ditolak ARKX Nxbot, lalu
  // klien menyerah.
  const jobAction = isNexabotJobAction(action) && !opts.parallelPremium
  const laneKey = nexabotSubmitLaneKey(opts.credential)
  // Semua aksi non-idempoten (submit/generate/gpt-image/image) wajib klaim
  // lane DB sebelum menembak upstream — termasuk premium-web (pin sibuk =
  // 429 antrean, tanpa failover). parallelPremium (ARKXVids 2.0) tetap
  // bypass total: tidak klaim, tidak ditahan, job-nya tidak mengunci lane.
  const perluKlaim = isNexabotNonIdempotentAction(action) && !opts.parallelPremium
  const leaseMs = laneLeaseMsForAction(action, opts.policy?.timeoutMs)
  let klaim: LaneClaim | null = null
  let klaimBeres = false
  let stopHeartbeat: (() => void) | null = null
  if (perluKlaim) {
    const sibuk = laneBusyDb(opts.credential)
    // Reserved = submit lain sedang dikirim: tunggu slot in-memory dulu
    // (semantik antrean submit lama; hasil sinkron bisa lanjut sesudahnya).
    // Running/cooldown langsung 429 antrean tanpa menyentuh upstream.
    // Reserved antar-proses tetap kalah di klaim atomik sesudah slot.
    if (sibuk.busy && sibuk.state !== 'reserved') {
      return jawabLaneSibuk(res, action, nexabotSubmitLaneLabel(opts.credential), sibuk.retryAfterSeconds)
    }
    slot = await acquireNexabotSubmitSlot(laneKey, getNexabotSubmitQueueConfig())
    if (!slot) return jawabAntreanPenuh(res, action, nexabotSubmitLaneLabel(opts.credential))
    if (slot.waitMs > 200) {
      console.log(
        `[nexabot-local] ${action}: mengantre ${slot.waitMs}ms (posisi ${slot.position}) di jalur ${nexabotSubmitLaneLabel(opts.credential)}`,
      )
    }
    // Klaim atomik antar-proses sesudah slot in-memory: lease > timeout
    // aksi + buffer (submit 180s, image 300s), di-heartbeat selama relay
    // berjalan (loop cadangan/rekonsiliasi bisa melewati satu timeout).
    let hasilKlaim
    try {
      hasilKlaim = tryClaimLane(opts.credential, { ownerKind: 'relay', leaseMs })
    } catch {
      hasilKlaim = { ok: false as const, busy: laneBusyDb(opts.credential) }
    }
    if (!hasilKlaim.ok) {
      slot.release()
      return jawabLaneSibuk(
        res, action, nexabotSubmitLaneLabel(opts.credential),
        hasilKlaim.busy.retryAfterSeconds || 15,
      )
    }
    klaim = hasilKlaim.claim
    stopHeartbeat = startLaneHeartbeat(klaim, leaseMs)
  }

  const kirim = (tambahan?: Record<string, string>, alamat = url, badan?: string | Uint8Array<ArrayBuffer>) =>
    fetchNexabotUpstream(
      alamat,
      {
        ...init,
        ...(badan !== undefined ? { body: badan } : {}),
        ...(tambahan ? { headers: { ...tanpaKredensial(init.headers), ...tambahan } } : {}),
      },
      {
        action,
        policy: opts.policy,
        onRetry: ({ attempt, status, delayMs, message }) =>
          console.warn(
            `[nexabot-local] ${action} percobaan ${attempt} gagal (${message}${status ? ` HTTP ${status}` : ''}) — coba lagi dalam ${delayMs}ms`,
          ),
      },
    )
  try {
    // Pindah klaim ke lane kredensial lain (cadangan/rekonsiliasi): klaim
    // percobaan sebelumnya di-settle dulu (cooldown bila upstream sibuk,
    // lepas bila penolakan pasti), lalu lane tujuan WAJIB diklaim sendiri
    // sebelum ditembak. Lane yang sama = klaim yang sama, tidak diklaim ulang.
    const pindahKlaimKe = (
      kredensialTujuan: ResolvedCredential,
      kredensialSebelumnya: ResolvedCredential | null,
      cooldownSebelumnya: boolean,
    ): { ok: true } | { ok: false; retryAfterSeconds: number } => {
      if (!perluKlaim) return { ok: true }
      if (klaim && klaim.laneKey === laneClaimKey(kredensialTujuan)) return { ok: true }
      if (klaim) {
        if (cooldownSebelumnya) {
          cooldownLane(kredensialSebelumnya, undefined, { token: klaim.token, ownerKind: 'relay' })
          markNexabotLaneCooldown(nexabotSubmitLaneKey(kredensialSebelumnya))
        } else {
          releaseLane(klaim)
        }
        stopHeartbeat?.()
        klaim = null
        klaimBeres = false
      }
      let hasilKlaim
      try {
        hasilKlaim = tryClaimLane(kredensialTujuan, { ownerKind: 'relay', leaseMs })
      } catch {
        hasilKlaim = { ok: false as const, busy: laneBusyDb(kredensialTujuan) }
      }
      if (!hasilKlaim.ok) {
        return { ok: false, retryAfterSeconds: hasilKlaim.busy.retryAfterSeconds || 15 }
      }
      klaim = hasilKlaim.claim
      stopHeartbeat = startLaneHeartbeat(klaim, leaseMs)
      return { ok: true }
    }

    let { response, attempts, shared } = await kirim()
    let text = await response.text()
    let credential = opts.credential ?? null
    // Akun yang benar-benar membuat job. Kalau percobaan utama ditolak dan
    // cadangan yang dipakai, job lahir di akun cadangan — mencatat akun utama
    // membuat setiap poll berikutnya 401 lalu fallback lagi.
    let akunTerpakai = opts.accountId

    // Kredensial utama ditolak → coba kredensial server lainnya sebelum
    // menyimpulkan admin salah konfigurasi. Kunci yang kedaluwarsa/salah tempel
    // tidak lagi mematikan jalur generate selama sesi cookie masih sah.
    // 429 "sesi penuh" juga dipindah ke akun lain yang lane-nya bebas — ini
    // failover yang diminta: generate tidak menunggu jeda akun pertama.
    // Sesi cookie server yang ditolak 401/403 ditandai 30 menit (PR #226),
    // di setiap percobaan — bukan hanya percobaan utama/cadangan terakhir.
    const tandaiBilaCookieDitolak = () => {
      if (
        jobAction && credential?.kind === 'cookie' && credential.source === 'master' &&
        (response.status === 401 || response.status === 403) && akunTerpakai
      ) {
        const akunDitolak = serverAccounts().find((a) => a.id === akunTerpakai)
        if (akunDitolak) tandaiCookieDitolak(akunDitolak, credential.secret)
      }
    }
    const daftarCadangan = opts.cadangan
      ? Array.isArray(opts.cadangan) ? opts.cadangan : [opts.cadangan]
      : []
    // Catatan tiap percobaan untuk ringkasan kegagalan (tanpa nilai kredensial).
    const catatanPercobaan: Array<{ jalur: string; status: number; pesan: string }> = []
    const catatPercobaan = () => {
      if (!opts.ringkasPercobaanGagal) return
      let pesan = ''
      try {
        const parsed = JSON.parse(text)
        pesan = String(parsed?.error || parsed?.message || '')
      } catch { /* body bukan JSON */ }
      catatanPercobaan.push({
        jalur: credential?.kind === 'api-key' ? 'API key' : 'cookie',
        status: response.status,
        pesan: (pesan || text).slice(0, 160),
      })
    }
    catatPercobaan()
    let cadanganKlaimGagalRetry: number | null = null
    for (const cadangan of daftarCadangan) {
      const sesiPenuh = isNexabotUpstreamBusyText(text)
      const belumDikonfigurasi =
        !!opts.cobaCadanganSaatBelumDikonfigurasi && /belum dikonfigurasi|voice engine belum tersedia/i.test(text)
      const harusCobaCadangan =
        response.status === 401 ||
        response.status === 403 ||
        (response.status === 429 && (jobAction || sesiPenuh)) ||
        (opts.cobaCadanganSaatStatus?.includes(response.status) ?? false) ||
        belumDikonfigurasi
      if (!harusCobaCadangan) break
      tandaiBilaCookieDitolak()
      const jenis =
        response.status === 429
          ? 'akun Unlimited lain (sesi penuh)'
          : cadangan.credential.kind === 'cookie'
            ? 'sesi cookie server'
            : 'kunci server'
      console.warn(
        `[nexabot-local] ${action}: ${belumDikonfigurasi ? 'jalur belum dikonfigurasi upstream' : 'sesi penuh/ditolak'} (HTTP ${response.status}) — pindah ke ${jenis}`,
      )
      // Lane cadangan wajib diklaim sendiri sebelum ditembak; klaim lane
      // sebelumnya di-settle (cooldown bila sesi penuh/429, lepas bila
      // penolakan pasti 401/403/belum dikonfigurasi/status cadangan lain).
      const pindah = pindahKlaimKe(
        cadangan.credential, credential, sesiPenuh || response.status === 429,
      )
      if (!pindah.ok) {
        cadanganKlaimGagalRetry = 'retryAfterSeconds' in pindah ? pindah.retryAfterSeconds : 15
        continue
      }
      cadanganKlaimGagalRetry = null
      const ulang = await kirim(cadangan.headers, cadangan.url || url, cadangan.body)
      response = ulang.response
      attempts = ulang.attempts
      shared = ulang.shared
      text = await response.text()
      credential = cadangan.credential
      akunTerpakai = cadangan.accountId ?? akunTerpakai
      catatPercobaan()
    }
    if (cadanganKlaimGagalRetry != null && !klaim) {
      // Semua lane cadangan sedang dipegang proses lain: jawab 429 antrean
      // kita sendiri (tiket dilepas, klien mengulang), bukan menembak lane
      // cadangan tanpa klaim dan bukan meneruskan 401/429 percobaan utama.
      return jawabLaneSibuk(
        res, action, nexabotSubmitLaneLabel(opts.credential), cadanganKlaimGagalRetry,
      )
    }
    // Gateway timeout saat submit (504 HTML insiden Premium Beta 28 Des):
    // rekonsiliasi dulu — adopsi job yang ternyata terbentuk, retry sekali
    // hanya bila terbukti tidak ada job baru. Header Idempotency-Key yang
    // sama ikut terkirim ulang (init tidak berubah antar percobaan).
    let jobTidakTerbentuk = false
    if (
      opts.rekonsiliasiGateway &&
      [502, 503, 504].includes(response.status) &&
      bodyBukanJson(text)
    ) {
      console.warn(`[nexabot-local] ${action}: gateway HTTP ${response.status} non-JSON — rekonsiliasi daftar job upstream sebelum retry`)
      // Daftar job + retry rekonsiliasi memakai kredensial utama (init):
      // klaim harus pindah ke lane utama dulu supaya job adopsi/retry
      // mengunci lane yang benar, bukan lane cadangan percobaan sebelumnya.
      let rekonsiliasiKlaimGagalRetry: number | null = null
      if (opts.credential) {
        const pindah = pindahKlaimKe(opts.credential, credential, false)
        if (!pindah.ok) rekonsiliasiKlaimGagalRetry = 'retryAfterSeconds' in pindah ? pindah.retryAfterSeconds : 15
        else credential = opts.credential
      }
      await new Promise((r) => setTimeout(r, 3000))
      const adopsi = await opts.rekonsiliasiGateway().catch(() => null)
      if (adopsi?.jobId) {
        console.warn(`[nexabot-local] ${action}: job ${adopsi.jobId.slice(0, 16)} ditemukan di upstream — diadopsi, tanpa submit ulang`)
        text = JSON.stringify({ ok: true, job_id: adopsi.jobId, status: 'queued', reconciled: true })
        response = new globalThis.Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } }) as typeof response
      } else if (rekonsiliasiKlaimGagalRetry != null) {
        // Terbukti tidak ada job baru, tetapi lane utama sedang dipegang
        // proses lain: jangan submit ulang tanpa klaim — 429 antrean.
        return jawabLaneSibuk(
          res, action, nexabotSubmitLaneLabel(opts.credential), rekonsiliasiKlaimGagalRetry,
        )
      } else {
        console.warn(`[nexabot-local] ${action}: tidak ada job baru di upstream — submit ulang sekali`)
        const ulang = await kirim()
        response = ulang.response
        attempts = ulang.attempts
        shared = ulang.shared
        text = await response.text()
        if ([502, 503, 504].includes(response.status) && bodyBukanJson(text)) {
          await new Promise((r) => setTimeout(r, 3000))
          const adopsi2 = await opts.rekonsiliasiGateway().catch(() => null)
          if (adopsi2?.jobId) {
            text = JSON.stringify({ ok: true, job_id: adopsi2.jobId, status: 'queued', reconciled: true })
            response = new globalThis.Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } }) as typeof response
          } else {
            // Dua gateway timeout + dua rekonsiliasi kosong: job terbukti
            // tidak terbentuk — tiket member boleh direfund (lihat
            // selesaikanTiket), bukan menggantung.
            jobTidakTerbentuk = true
          }
        }
      }
    }
    tandaiBilaCookieDitolak()

    // Settle klaim lane DB sesuai hasil akhir percobaan yang dipakai:
    //  - job baru sah (submit/generate/gpt-image) → running sampai terminal;
    //  - upstream sibuk/429 → cooldown lane ini;
    //  - ambigu (5xx/408, 2xx tanpa id & tanpa hasil sinkron, body tak
    //    terbaca) → running-unknown lease idle pendek, lane tidak dibebaskan
    //    untuk submit berikutnya yang bisa membuat job dobel;
    //  - hasil sinkron selesai / penolakan pasti / job terbukti tidak
    //    terbentuk (rekonsiliasi) → klaim dilepas.
    // parallelPremium tidak pernah sampai sini (perluKlaim false).
    if (perluKlaim && klaim) {
      const laneAkhir = nexabotSubmitLaneKey(credential)
      const jobBaru = jobIdDari(text)
      const membuatJob = upstreamMembuatJob(response.status, text)
      let adaHasilSinkron = false
      let bodyJson = false
      try {
        const parsed = JSON.parse(text)
        bodyJson = true
        adaHasilSinkron = !!(
          parsed?.download_url || parsed?.result_url || parsed?.downloadUrl || parsed?.resultUrl ||
          parsed?.url || parsed?.job?.download_url || parsed?.job?.result_url ||
          parsed?.result?.download_url || parsed?.result?.result_url
        )
      } catch { /* body bukan JSON */ }
      if ((jobAction || action === 'gpt-image') && membuatJob && jobBaru) {
        if (markLaneRunning(klaim, jobBaru, { estSeconds: estSecondsDari(text) })) {
          markNexabotJobRunning(laneAkhir, jobBaru, { estSeconds: estSecondsDari(text) })
        } else {
          console.warn(`[nexabot-local] ${action}: klaim lane job ${jobBaru.slice(0, 16)} gagal CAS running — lease reservasi kedaluwarsa di tengah submit`)
        }
        console.log(
          `[nexabot-local] ${action}: job ${jobBaru.slice(0, 16)} memegang jalur ${nexabotSubmitLaneLabel(credential)}`,
        )
      } else if (isNexabotUpstreamBusyText(text) || response.status === 429) {
        cooldownLane(credential, undefined, { token: klaim.token, ownerKind: 'relay' })
        markNexabotLaneCooldown(laneAkhir)
        console.warn(
          `[nexabot-local] ${action}: upstream masih mengerjakan job lain — jalur ${nexabotSubmitLaneLabel(credential)} cooldown`,
        )
      } else if (
        !jobTidakTerbentuk &&
        !/belum dikonfigurasi|voice engine belum tersedia/i.test(text) &&
        (response.status >= 500 || response.status === 408 ||
          (response.status >= 200 && response.status < 300 && jobAction && !jobBaru && !adaHasilSinkron && bodyJson && membuatJob) ||
          (response.status >= 200 && response.status < 300 && !bodyJson))
      ) {
        holdLaneUnknown(klaim)
        console.warn(
          `[nexabot-local] ${action}: submit ambigu (HTTP ${response.status}) — lane ${nexabotSubmitLaneLabel(credential)} ditahan running-unknown`,
        )
      } else {
        releaseLane(klaim)
      }
      klaimBeres = true
    }

    // Id job berlaku per akun upstream: poll/unduh/simpan nanti harus memakai
    // akun yang membuatnya, bukan akun pertama di daftar.
    if (akunTerpakai) {
      const jobBaru = jobIdDari(text)
      if (jobBaru && upstreamMembuatJob(response.status, text)) ingatAkunJob(jobBaru, akunTerpakai)
    }

    const sharedNote = shared ? ' (single-flight: respons dipakai bersama)' : ''
    console.log(`[nexabot-local] ${action} ${response.status}${attempts > 1 ? ` (percobaan ke-${attempts})` : ''}${sharedNote}: ${text.slice(0, 300)}`)
    // Kredensial server yang ditolak upstream bukan salah member: pesan upstream
    // ("API key tidak valid") membuat mereka mengira kunci pribadinya yang salah.
    const ditolakKredensialServer =
      !!opts.kredensialServer && (response.status === 401 || response.status === 403)
    if (ditolakKredensialServer) {
      console.error(
        `[nexabot-local] kredensial server ditolak upstream (HTTP ${response.status}) — ` +
        'periksa Kunci Server / Sesi Unlimited di panel admin',
      )
    }
    res.writeHead(response.status, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      // Teruskan Retry-After upstream supaya klien menunggu sesuai anjuran mereka.
      ...nexabotRelayHeaders(response),
    })
    // Semua jalur gagal dan ringkasan diminta: sebut hasil tiap jalur supaya
    // admin bisa membedakan kunci ditolak, rate limit, dan upstream yang
    // memang belum mengkonfigurasi fitur ini di kedua jalur. Status akhir
    // dipertahankan (503 "belum dikonfigurasi" tetap memicu refund tiket).
    const ringkasanGagal =
      opts.ringkasPercobaanGagal && catatanPercobaan.length > 1 && response.status >= 400
        ? JSON.stringify({
            ok: false,
            error:
              'Semua jalur server gagal — ' +
              catatanPercobaan
                .map((c) => `${c.jalur}: HTTP ${c.status} ${c.pesan}`.trim())
                .join(' · '),
            attempts: catatanPercobaan,
          })
        : null
    // Catatan rute (mis. label akun premium) ditempel ke error JSON upstream
    // supaya admin tahu akun mana yang menolak, tanpa mengubah statusnya.
    // Body error non-JSON (HTML gateway Cloudflare dll) tidak pernah bocor
    // ke user: ganti pesan manusia bersih, cuplikan mentah hanya di log server.
    let bodyUpstream = ringkasanGagal ?? text
    if (!ringkasanGagal && response.status >= 400 && !bodyBukanJson(text) && action === 'submit') {
      // Error JSON upstream (400/401/402/404/409/422/429/5xx) tidak bocor
      // mentah: pesan manusia bersih per status, detail validasi aman saja.
      const bersih = pesanErrorUpstreamBersih(response.status, text)
      bodyUpstream = JSON.stringify({ ok: false, error: bersih, ...(jobTidakTerbentuk ? { job_tidak_terbentuk: true } : {}) })
      text = bodyUpstream
    }
    if (!ringkasanGagal && response.status >= 400 && bodyBukanJson(text)) {
      console.warn(`[nexabot-local] ${action}: body error upstream non-JSON HTTP ${response.status}: ${text.slice(0, 160).replace(/\s+/g, ' ')}`)
      bodyUpstream = JSON.stringify({
        ok: false,
        error: pesanGatewayBersih(response.status),
        ...(jobTidakTerbentuk ? { job_tidak_terbentuk: true } : {}),
      })
      text = bodyUpstream
    }
    if (!ditolakKredensialServer && response.status >= 400 && opts.tambahanPesanError) {
      const catatan = opts.tambahanPesanError(response.status, text, akunTerpakai)
      if (catatan) {
        try {
          const parsed = JSON.parse(bodyUpstream)
          if (parsed && typeof parsed === 'object') {
            const pesan = String(parsed.error || parsed.message || '')
            if (pesan && !pesan.includes(catatan)) {
              parsed.error = `${pesan} (${catatan})`
              bodyUpstream = JSON.stringify(parsed)
            }
          }
        } catch { /* body bukan JSON: teruskan apa adanya */ }
      }
    }
    res.end(ditolakKredensialServer
      ? JSON.stringify({
          ok: false,
          // Hanya rute yang memotong saldo yang boleh menjanjikan refund.
          error:
            'Akses ARKX Nxbot milik server ditolak penyedia (bukan kredensial Anda). ' +
            (action === 'submit' || action === 'gpt-image' || action === 'generators-image' || action === 'image'
              ? 'Saldo yang terpotong dikembalikan otomatis — hubungi admin.'
              : 'Coba lagi nanti; bila berulang, hubungi admin.'),
        })
      : bodyUpstream)
    // Dikembalikan supaya rute yang mengonsumsi kuota bisa mencatat biaya
    // upstream-nya tanpa membaca body untuk kedua kalinya.
    return { status: response.status, text: ringkasanGagal ?? text, credential }
  } catch (err: any) {
    // Fetch putus/timeout sesudah request terkirim = submit ambigu: tahan
    // klaim running-unknown lease idle pendek, jangan bebaskan lane.
    if (perluKlaim && klaim && !klaimBeres) {
      holdLaneUnknown(klaim)
      klaimBeres = true
    }
    const upstream = err instanceof NexabotUpstreamError ? err : null
    // `cause` = alasan asli dari undici (ECONNRESET, UND_ERR_SOCKET, dst) yang
    // tanpa ini hilang menjadi cuma "fetch failed".
    const cause = nexabotErrorCause(err)
    console.error(`[nexabot-local] ${label} error:`, err?.message, cause ? `(cause: ${cause})` : '')
    if (res.headersSent) {
      gagalSetelahHeader(res)
      return null
    }
    res.status(upstream?.timeout ? 504 : 502).json({
      ok: false,
      error: upstream
        ? `${upstream.message} — ${nexabotErrorAdvice(action)}`
        : `${err?.message || `Gagal ${label}`}${cause ? ` (${cause})` : ''}`,
    })
  } finally {
    stopHeartbeat?.()
    // Klaim yang belum settle (jalur keluar tak terduga) dilepas supaya
    // reservasi yatim tidak menahan lane sampai lease habis.
    if (klaim && !klaimBeres) releaseLane(klaim)
    // Slot selalu dilepas, termasuk saat jalur error — kalau tidak, satu
    // koneksi yang putus menahan seluruh antrian member berikutnya selamanya.
    slot?.release()
  }
  return null
}

/**
 * Respons gagal untuk jalur yang sudah mulai mengirim body (unduhan streaming).
 * Begitu header terkirim, status & body tidak bisa diganti lagi — memanggil
 * res.status().json() di sini melempar ERR_HTTP_HEADERS_SENT dan menyisakan
 * klien dengan unduhan yang tak pernah selesai. Putuskan koneksinya saja supaya
 * klien melihat transfer gagal, bukan file terpotong yang tampak berhasil.
 */
function gagalSetelahHeader(res: Response): void {
  if (!res.writableEnded) res.destroy()
}

/**
 * Antrean submit penuh: KITA yang menjawab 429, bukan ARKX Nxbot.
 *
 * Bedanya penting: upstream tidak pernah melihat request ini, jadi tidak ada job
 * dan tidak ada kredit yang terpotong. `Retry-After` dipasang supaya klien
 * menunggu sesuai anjuran kita alih-alih membacot, dan pemanggil melepas tiket
 * pembayarannya (429 = "ditolak sebelum job") sehingga member cukup menekan
 * ulang tanpa harus memotong saldo sekali lagi.
 */
function jawabAntreanPenuh(res: Response, action: NexabotProxyAction, laneLabel: string): RelayHasil {
  const { retryAfterSeconds, concurrency } = getNexabotSubmitQueueConfig()
  const body = JSON.stringify({
    ok: false,
    queued: true,
    retry_after_seconds: retryAfterSeconds,
    error:
      `Antrian generate ARKX Nxbot sedang penuh (${laneLabel}: ${concurrency} permintaan diproses bergantian). ` +
      `Coba lagi dalam ${retryAfterSeconds} detik — saldo Anda belum terpotong untuk percobaan ini.`,
  })
  console.warn(`[nexabot-local] ${action}: antrean penuh (${laneLabel}) — jawab 429 tanpa mengirim ke upstream`)
  res.writeHead(429, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Retry-After': String(retryAfterSeconds),
  })
  res.end(body)
  return { status: 429, text: body, credential: null, antreanPenuh: true }
}

/**
 * 429 antrean saat semua akun pool sedang dipesan submit lain. Header
 * `Retry-After` WAJIB ikut: tanpa header klien hanya melihat body dan
 * (sebelum perbaikan klien) jatuh ke backoff ~1 detik menghajar relay.
 */
function jawabAntreanAuth(res: Response, error?: string) {
  res.setHeader('Retry-After', '30')
  return res.status(429).json({ ok: false, queued: true, retry_after_seconds: 30, error })
}

/**
 * Lane masih menjalankan job: KITA yang menjawab 429 sebelum menyentuh upstream.
 *
 * `queued: true` membuat klien mengulang dengan sabar (bukan menyerah), dan
 * `Retry-After` disusun dari `est_seconds` job yang sedang berjalan supaya
 * member berikutnya tidak membombardir relay tiap detik.
 */
function jawabLaneSibuk(
  res: Response,
  action: NexabotProxyAction,
  laneLabel: string,
  retryAfterSeconds: number,
): RelayHasil {
  const detik = Math.max(1, Math.round(retryAfterSeconds))
  const body = JSON.stringify({
    ok: false,
    queued: true,
    retry_after_seconds: detik,
    error:
      `ARKX Nxbot (${laneLabel}) masih mengerjakan generate sebelumnya — akun hanya bisa satu job pada satu waktu. ` +
      `Permintaan Anda dicoba lagi otomatis dalam ${detik} detik; saldo belum terpotong untuk percobaan ini.`,
  })
  console.warn(`[nexabot-local] ${action}: lane sibuk (${laneLabel}) — jawab 429 antrean, upstream tidak disentuh`)
  res.writeHead(429, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Retry-After': String(detik),
  })
  res.end(body)
  return { status: 429, text: body, credential: null, antreanPenuh: true }
}

/** Buang header kredensial sebelum menempelkan kredensial server lain. */
function tanpaKredensial(headers: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries((headers || {}) as Record<string, string>)) {
    if (/^(x-api-key|cookie|origin|referer)$/i.test(k)) continue
    out[k] = v
  }
  return out
}

// Mode session: request ditandai dengan cookie login nexabot.id (dikirim klien
// sebagai header X-Nexabot-Cookie karena browser melarang set header `Cookie`).
// ARKX Nxbot menolak request tanpa User-Agent browser sebagai "akses otomatis"
// (HTTP 403) pada endpoint /api/v1/generate — padahal paket Unlimited hanya
// dihormati di endpoint web itu. Tanpa UA ini relay jatuh ke API key yang
// memotong kredit walau member punya paket Unlimited.
const NEXABOT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function sessionHeaders(cookies: string): Record<string, string> {
  return {
    'Cookie': cookies,
    'Origin': NEXABOT_BASE,
    'Referer': `${NEXABOT_BASE}/`,
    'User-Agent': NEXABOT_BROWSER_UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  }
}

interface ResolvedUpstreamAuth {
  headers: Record<string, string>
  credential: ResolvedCredential | null
  /** Pesan untuk klien kalau tidak ada kredensial yang bisa dipakai. */
  error?: string
  /** Kredensial server lain, dicoba kalau yang utama ditolak upstream. */
  cadangan?: {
    headers: Record<string, string>
    credential: ResolvedCredential
    /** Akun pemilik kredensial cadangan, untuk afinitas job. */
    accountId?: string
    /** Label akun cadangan (untuk log; bukan rahasia). */
    labelAkun?: string
  }
  /** Akun pool yang dipakai (untuk mengingat akun asal sebuah job). */
  accountId?: string
  /** Label akun pool terpilih (untuk log/diagnostik; bukan rahasia). */
  labelAkun?: string
  /** true = semua akun server sedang dipakai; route menjawab 429 antrean. */
  antrean?: boolean
  /**
   * Kredensial server yang DIKIRIM klien (bukan hasil suntikan relay). Dipakai
   * hanya untuk pencatatan: laporan admin perlu tetap melihat bahwa kunci ini
   * masih beredar di browser, walau lane-nya dipilih dari pool.
   */
  kredensialKlien?: ResolvedCredential
}

/** Boleh tidaknya member ini memakai kredensial server (kunci atau sesi). */
function bolehPakaiKredensialServer(req: Request): { ok: boolean; reason: string } {
  const userId = userIdFromRequest(req)
  if (!userId) {
    return {
      ok: false,
      reason:
        'Kunci ARKX Nxbot milik server hanya untuk member yang login (Authorization: Bearer <token app>). ' +
        'Tanpa itu, pakai kunci ARKX Nxbot Anda sendiri lewat header X-Api-Key.',
    }
  }
  return serverCredentialEligibility(userId)
}

/** Boleh tidaknya member ini memakai kunci induk untuk rute BACA. */
function bolehBacaDenganKunciInduk(req: Request): { ok: boolean; reason: string } {
  const userId = userIdFromRequest(req)
  if (!userId) {
    return {
      ok: false,
      reason:
        'Kunci ARKX Nxbot milik server hanya untuk member yang login (Authorization: Bearer <token app>). ' +
        'Tanpa itu, pakai kunci ARKX Nxbot Anda sendiri lewat header X-Api-Key.',
    }
  }
  // Rute baca tidak memakai kredit, dan menolaknya bisa memutus polling job yang
  // SUDAH berjalan sah — misalnya paket member habis di tengah job. Karena itu
  // yang diwajibkan di sini hanya identitas, bukan kelayakan.
  return { ok: true, reason: 'Rute baca: hanya butuh identitas' }
}

/**
 * Kredensial utama sebuah akun: sesi cookie dulu (Unlimited dihormati), kunci
 * sebagai cadangan.
 *
 * `kunciSaja` membalik urutan itu untuk endpoint yang MENOLAK sesi web
 * (/api/v1/api, /api/v1/api/credit, /api/v1/image — dokumen resmi ARKX Nxbot:
 * /image hanya menerima `x-api-key` / `Authorization: Bearer`): cookie di
 * sana dijawab 401 "API key tidak valid", jadi memakainya lebih dulu berarti
 * setiap request membayar satu 401 plus satu percobaan ulang.
 */
function kredensialAkun(
  akun: ServerAccount,
  opts?: { kunciSaja?: boolean; cookieSaja?: boolean },
): ResolvedCredential | null {
  if (opts?.kunciSaja) {
    return akun.apiKey ? { kind: 'api-key', source: 'master', secret: akun.apiKey } : null
  }
  // Kebalikannya untuk endpoint web Premium Generator (/api/premium/*):
  // hanya sesi cookie yang diterima, API key tidak boleh dikirim ke sana.
  if (opts?.cookieSaja) {
    return akun.cookie ? { kind: 'cookie', source: 'master', secret: akun.cookie } : null
  }
  // Cookie yang sedang ditandai ditolak jangan dipilih bila akun punya
  // API key sehat; cookie tetap jalan terakhir bila itu satu-satunya.
  if (akun.cookie && !(akun.apiKey && cookieSedangDitolak(akun.id, akun.cookie))) {
    return { kind: 'cookie', source: 'master', secret: akun.cookie }
  }
  if (akun.apiKey) return { kind: 'api-key', source: 'master', secret: akun.apiKey }
  if (akun.cookie) return { kind: 'cookie', source: 'master', secret: akun.cookie }
  return null
}

function headersUntuk(kredensial: ResolvedCredential): Record<string, string> {
  return kredensial.kind === 'cookie' ? sessionHeaders(kredensial.secret) : { 'x-api-key': kredensial.secret }
}

/** Kredensial server yang disuntikkan relay — klien tidak pernah melihat nilainya. */
function authDariAkun(
  akun: ServerAccount,
  opts?: { kunciSaja?: boolean; cookieSaja?: boolean },
): ResolvedUpstreamAuth {
  const utama = kredensialAkun(akun, opts)
  if (!utama) {
    return {
      headers: {},
      credential: null,
      error: opts?.kunciSaja
        ? 'Akun server ARKX Nxbot tidak punya API key (endpoint ini menolak sesi cookie)'
        : opts?.cookieSaja
          ? 'Model premium jalur web butuh sesi cookie ARKX Nxbot — akun server belum punya sesi cookie (API key tidak diterima endpoint ini). Admin perlu memasang cookie sesi akun server atau member memakai cookie sesinya sendiri.'
          : 'Akun server ARKX Nxbot tidak punya kunci atau sesi',
    }
  }
  // Pada jalur khusus kunci, cookie bukan cadangan: endpointnya menolak sesi.
  // Cadangannya kunci akun pool lain — kunci yang dicabut/transien-ditolak tidak
  // boleh mematikan jalur generate selama akun lain punya kunci sehat.
  if (opts?.kunciSaja) {
    return {
      headers: headersUntuk(utama),
      credential: utama,
      accountId: akun.id,
      labelAkun: akun.label,
      cadangan: cadanganKunciPool(utama.secret),
    }
  }
  // Jalur cookieSaja: API key akun yang sama BUKAN cadangan (endpoint web
  // menolaknya) — cadangannya hanya sesi cookie akun pool lain di bawah.
  const lain: ResolvedCredential | null = opts?.cookieSaja
    ? null
    : utama.kind === 'cookie' && akun.apiKey
      ? { kind: 'api-key', source: 'master', secret: akun.apiKey }
      : utama.kind === 'api-key' && akun.cookie && !cookieSedangDitolak(akun.id, akun.cookie)
        ? { kind: 'cookie', source: 'master', secret: akun.cookie }
        : null

  // Failover AKUN LAIN saat sesi penuh (429 "Generate sedang berjalan" /
  // "Jeda mode unlimited"). Cari akun cookie lain yang lane-nya bebas, supaya
  // generate bisa pindah ke akun Unlimited kedua tanpa menunggu jeda akun pertama.
  let cadanganAkun: ResolvedUpstreamAuth['cadangan'] = lain
    ? { headers: headersUntuk(lain), credential: lain, accountId: akun.id, labelAkun: akun.label }
    : undefined
  if (!opts?.kunciSaja && utama.kind === 'cookie') {
    for (const calon of serverAccounts()) {
      if (calon.id === akun.id || !calon.cookie) continue
      if (cookieSedangDitolak(calon.id, calon.cookie)) continue
      const kredensialCalon = kredensialAkun(calon, opts)
      if (!kredensialCalon) continue
      const sibuk = laneBusyDb(kredensialCalon)
      if (sibuk.busy || laneDireservasi(calon.id)) continue
      cadanganAkun = {
        headers: headersUntuk(kredensialCalon),
        credential: kredensialCalon,
        accountId: calon.id,
        labelAkun: calon.label,
      }
      break
    }
  }
  return {
    headers: headersUntuk(utama),
    credential: utama,
    accountId: akun.id,
    labelAkun: akun.label,
    cadangan: cadanganAkun,
  }
}

// ── Job → akun asal ───────────────────────────────────────────────
// Id job ARKX Nxbot hanya berlaku di akun yang membuatnya. Tanpa ingatan ini,
// member yang job-nya berjalan di akun kedua akan dipoll memakai akun pertama
// dan dianggap "job tidak ditemukan". Peta ini proses-wide dan sengaja terbatas.
//
// Entri TIDAK dihapus saat job selesai: unduh/simpan hasil terjadi SETELAH job
// berstatus selesai, dan permintaan itu tetap harus lewat akun pembuatnya —
// kalau tidak, ARKX Nxbot menjawab 403 "Akses ditolak" untuk job yang sebenarnya
// ada. Entri hanya hilang karena batas ukuran (FIFO) atau restart proses.
const BATAS_INGATAN_JOB = 500
const akunJob = new Map<string, string>()

function ingatAkunJob(jobId: string, accountId: string) {
  if (akunJob.size >= BATAS_INGATAN_JOB) {
    const tertua = akunJob.keys().next().value
    if (tertua) akunJob.delete(tertua)
  }
  akunJob.set(jobId, accountId)
}

function lupakanAkunJob(jobId: string) {
  akunJob.delete(jobId)
}

/**
 * Rute baca untuk job yang RELAY INI buat sendiri tidak butuh sesi app yang
 * masih hidup.
 *
 * Pembuatan job sudah lolos identitas + tiket, id job adalah UUID yang tidak
 * bisa ditebak dan hanya diketahui pembuatnya, dan rute baca tidak memakai
 * kredit. Memaksa token 15 menit tetap segar di tengah job 20 menit hanya
 * menghasilkan satu hal: hasil yang sudah dibayar mati di depan mata user
 * (tab dibekukan browser → tick perpanjangan sesi tidak jalan → poll 400).
 * Job yang TIDAK kita ingat tetap diperlakukan seperti biasa.
 */
function izinKredensialServer(
  req: Request,
  opts: { bacaSaja?: boolean; jobId?: string },
): { ok: boolean; reason: string } {
  if (opts.bacaSaja && opts.jobId && akunJob.has(opts.jobId)) return { ok: true, reason: '' }
  return opts.bacaSaja ? bolehBacaDenganKunciInduk(req) : bolehPakaiKredensialServer(req)
}

// ── Reservasi lane saat submit ────────────────────────────────────
// Lane baru terkunci SETELAH upstream menjawab, karena id job belum diketahui
// sebelumnya. Tanpa reservasi, dua submit yang datang hampir bersamaan sama-sama
// melihat semua lane kosong, memilih akun yang sama, dan yang kedua ditahan 429
// padahal akun lain menganggur. Reservasi menutup jeda itu: akun yang sudah
// dipilih dianggap sibuk oleh submit lain sampai relay selesai — atau sampai
// kedaluwarsa kalau proses mati di tengah jalan.
const RESERVASI_MS = 90_000
const reservasiLane = new Map<string, number>()

function laneDireservasi(accountId: string): boolean {
  const sampai = reservasiLane.get(accountId)
  if (sampai == null) return false
  if (sampai <= Date.now()) {
    reservasiLane.delete(accountId)
    return false
  }
  return true
}

function reservasiAkun(accountId: string) {
  reservasiLane.set(accountId, Date.now() + RESERVASI_MS)
}

/** Lepas reservasi milik request ini. Aman dipanggil walau tidak pernah memasang. */
function lepasReservasi(accountId?: string | null) {
  if (accountId) reservasiLane.delete(accountId)
}

/**
 * Pilih akun server untuk satu request.
 *
 * Rute baca memakai akun yang membuat job (bila masih diingat), kalau tidak akun
 * pertama. Rute yang MEMBUAT job memilih akun yang lane-nya kosong — inilah yang
 * membuat beberapa akun benar-benar berjalan paralel. Kalau semuanya sibuk, akun
 * dengan sisa antrean terpendek yang dipakai; relay lalu menjawab 429 antrean
 * dari lane akun itu. `null` hanya untuk submit saat SEMUA akun sedang direservasi
 * submit lain yang belum dapat id job — tidak ada akun yang aman ditembak.
 */
/** Penunjuk round-robin relay: submit baru mulai dari akun berikutnya. */
let penunjukRotasiRelay = 0

/**
 * Akun ini sedang dipakai orchestrator (proses worker)? Lane in-memory relay
 * hidup di proses API dan TIDAK terbagi dengan worker, jadi tanpa cek DB ini
 * relay bisa memilih akun yang job orchestrator-nya sedang jalan lalu kena
 * 429 "generate sedang berjalan" dari upstream padahal akun lain kosong.
 * Bukti sibuk: lease lock session masih hidup, atau job global aktif
 * (<45 menit, batas PROCESSING worker) pada session berkredensial sama.
 * Mengembalikan anjuran tunggu detik, 0 = bebas.
 */
function sibukOrchestratorDetik(kredensial: ResolvedCredential): number {
  try {
    for (const session of listSessions()) {
      const stored = getSession(session.id)
      if (!stored) continue
      if (stored.secret !== kredensial.secret && stored.apiKey !== kredensial.secret) continue
      const lock = getSessionLock(session.id)
      if (lock?.leaseUntil && lock.leaseUntil > Date.now()) {
        return Math.min(90, Math.max(1, Math.ceil((lock.leaseUntil - Date.now()) / 1000)))
      }
      const aktif = db.prepare(
        `SELECT 1 FROM nexabot_global_job
         WHERE session_id = ? AND queue_status IN ('ASSIGNED','SUBMITTING','PROCESSING')
           AND COALESCE(started_at, created_at) > ?
         LIMIT 1`,
      ).get(session.id, Date.now() - 45 * 60_000)
      if (aktif) return 15
    }
  } catch { /* DB session belum siap: jangan blokir relay */ }
  return 0
}

function pilihAkunServer(
  daftar: ServerAccount[],
  opts: { membuatJob?: boolean; jobId?: string; kunciSaja?: boolean; cookieSaja?: boolean; parallelPremium?: boolean },
): ServerAccount | null {
  if (opts.jobId) {
    const pemilik = akunJob.get(opts.jobId)
    if (pemilik) {
      const ketemu = daftar.find((a) => a.id === pemilik)
      if (ketemu) return ketemu
    }
  }

  // Akun bersesi cookie didahulukan: paket Unlimited hanya dihormati di jalur
  // web, jadi generate tidak memotong kredit upstream operator. Endpoint khusus
  // kunci membalik urutannya — akun tanpa API key tidak bisa melayaninya.
  const terurut = opts.kunciSaja
    ? [...daftar].sort((a, b) => Number(!!b.apiKey) - Number(!!a.apiKey))
    : [...daftar].sort((a, b) => Number(!!b.cookie) - Number(!!a.cookie))
  if (!opts.membuatJob) return terurut[0] ?? null
  // Rotasi titik mulai: tanpa ini setiap submit selalu mencoba akun pertama
  // dan akun lain hanya dipakai saat akun pertama sibuk — akun pertama kena
  // rate limit duluan padahal pool lain menganggur. Reservasi + lane tetap
  // menjamin satu akun satu job, jadi job paralel tersebar ke akun berbeda.
  // Rotasi hanya di dalam grup kredensial yang diutamakan (cookie untuk
  // jalur web, API key untuk jalur khusus kunci), bukan seluruh daftar.
  const grupUtama = terurut.filter((a) => (opts.kunciSaja ? a.apiKey : a.cookie))
  const urut = grupUtama.length > 1
    ? [
        ...grupUtama.map((_, i) => grupUtama[(penunjukRotasiRelay + i) % grupUtama.length]),
        ...terurut.filter((a) => !grupUtama.includes(a)),
      ]
    : terurut
  if (grupUtama.length > 1) penunjukRotasiRelay = (penunjukRotasiRelay + 1) % grupUtama.length

  // Premium Generator unlimited parallel (ARKXVids 2.0): akun pertama yang
  // punya kredensial langsung dipakai — tanpa reservasi dan tanpa melihat
  // lane sibuk, supaya submit berikutnya tidak ditahan 429 antrean.
  if (opts.parallelPremium) {
    return urut.find((akun) => kredensialAkun(akun, opts)) ?? urut[0] ?? null
  }

  let cadangan: ServerAccount | null = null
  let sisaTerpendek = Number.POSITIVE_INFINITY
  let adaYangBebasReservasi = false
  for (const akun of urut) {
    const kredensial = kredensialAkun(akun, opts)
    if (!kredensial) continue
    // Sesi cookie yang baru ditolak dilewati untuk submit baru (30 menit);
    // rute baca/afinitas job di atas tidak terpengaruh.
    if (!opts.kunciSaja && kredensial.kind === 'cookie' && cookieSedangDitolak(akun.id, kredensial.secret)) continue
    if (laneDireservasi(akun.id)) continue
    adaYangBebasReservasi = true
    const sibukLane = laneBusyDb(kredensial)
    const sibukOrk = sibukLane.busy ? 0 : sibukOrchestratorDetik(kredensial)
    // Kesibukan orchestrator yang belum tercermin di latch DB (job sebelum
    // deploy / session lock sesaat) hanya advisory pemilihan akun di sini;
    // keputusan akhir tetap klaim lane DB atomik di relayUpstream.
    const sibuk = sibukLane.busy
      ? sibukLane
      : { busy: sibukOrk > 0, retryAfterSeconds: sibukOrk }
    if (!sibuk.busy) {
      if (akun !== urut[0]) {
        console.log(`[nexabot-local] akun "${akun.label}" kosong — dipakai untuk submit berikutnya`)
      }
      reservasiAkun(akun.id)
      return akun
    }
    if (sibuk.retryAfterSeconds < sisaTerpendek) {
      sisaTerpendek = sibuk.retryAfterSeconds
      cadangan = akun
    }
  }
  if (!cadangan && !adaYangBebasReservasi) {
    // Tidak ada akun yang punya kredensial untuk jalur ini (mis. kunciSaja
    // tapi pool cookie-only) bukan "semua sibuk": kembalikan akun pertama
    // supaya authDariAkun memberi pesan yang benar, bukan antrean palsu.
    if (!urut.some((akun) => kredensialAkun(akun, opts))) return urut[0] ?? null
    console.warn('[nexabot-local] semua akun server sedang dipesan submit lain — jawab antrean')
    return null
  }
  const akun = cadangan ?? urut[0]
  console.warn(
    `[nexabot-local] semua ${daftar.length} akun server sibuk — submit ditahan di "${akun.label}" (±${sisaTerpendek}s)`,
  )
  return akun
}

/**
 * Satu tempat resolusi kredensial ke upstream. Urutannya:
 *   1. cookie sesi dari klien (jalur Unlimited — tidak pernah digantikan);
 *   2. kunci yang dikirim klien;
 *   3. akun server, kalau membernya berhak — akun yang lane-nya kosong untuk
 *      submit, akun pembuat job untuk rute baca.
 *
 * Kunci induk yang MASIH dikirim klien tidak diperlakukan sebagai kunci pribadi:
 * artinya kunci itu beredar di browser, jadi ia tetap harus lolos kebijakan yang
 * sama, dan sidik jarinya dicatat sebagai 'client-master' — jejak kunci yang
 * perlu dihabiskan, bukan kunci yang dianggap aman.
 */
function resolveUpstreamAuth(
  req: Request,
  opts: { bacaSaja?: boolean; membuatJob?: boolean; jobId?: string; kunciSaja?: boolean; cookieSaja?: boolean; parallelPremium?: boolean } = {},
): ResolvedUpstreamAuth {
  const rahasiaServer = serverSecrets()

  const cookieMentah = req.headers['x-nexabot-cookie']
  if (typeof cookieMentah === 'string' && cookieMentah.trim()) {
    const cookies = cookieMentah.trim()
    // Cookie yang ternyata sesi milik server (ditempel di halaman Providers atau
    // dibagikan admin) bukan kredensial pribadi member: saat MEMBUAT job lanenya
    // dipilih dari pool supaya tidak berebut satu akun. Rute baca tidak memakai
    // kredit, jadi kredensial klien dipakai apa adanya — menolaknya akan memutus
    // cek saldo dan poll job yang sudah berjalan.
    if (!rahasiaServer.has(cookies)) {
      return {
        headers: sessionHeaders(cookies),
        credential: { kind: 'cookie', source: 'own-cookie', secret: cookies },
      }
    }
    const izin = izinKredensialServer(req, opts)
    if (!izin.ok) return { headers: {}, credential: null, error: izin.reason }
    // Endpoint khusus kunci tidak bisa dilayani sesi cookie, jadi kredensialnya
    // tetap diambil dari pool (kunci akun), bukan ditempel apa adanya.
    if (opts.membuatJob || opts.kunciSaja) return authDariPool(req, opts)
    return authJobAffinity(opts.jobId, { cookieSaja: opts.cookieSaja }) ?? {
      headers: sessionHeaders(cookies),
      credential: { kind: 'cookie', source: 'master', secret: cookies },
    }
  }

  const kunciKlien = req.headers['x-api-key']
  if (typeof kunciKlien === 'string' && kunciKlien.trim()) {
    const kunci = kunciKlien.trim()
    if (rahasiaServer.has(kunci)) {
      // Kunci server yang masih beredar di browser: saat MEMBUAT job lanenya
      // dipilih dari pool, bukan dipaku ke akun yang namanya disebut klien. Jejak
      // "kunci ini masih di browser" tetap dicatat lewat `kredensialKlien`.
      const izin = izinKredensialServer(req, opts)
      if (!izin.ok) return { headers: {}, credential: null, error: izin.reason }
      if (opts.membuatJob || opts.cookieSaja) {
        // Jalur cookieSaja: kunci server yang dikirim klien tidak pernah
        // diteruskan ke endpoint web — kredensialnya diambil dari pool
        // (sesi cookie akun server), sama seperti submit biasa.
        const hasil = authDariPool(req, opts)
        return hasil.credential
          ? { ...hasil, kredensialKlien: { kind: 'api-key', source: 'client-master', secret: kunci } }
          : hasil
      }
      // Rute baca: job yang dibuat akun pool lain dipoll lewat akun pembuatnya,
      // selain itu pakai kunci yang dikirim klien (cek saldo harus membaca akun
      // yang kuncinya memang dia pegang). Kunci yang sudah dicabut di ARKX Nxbot
      // tidak boleh memutus cek saldo: relay mencoba kunci pool lain.
      return authJobAffinity(opts.jobId, { kunciSaja: opts.kunciSaja, cookieSaja: opts.cookieSaja }) ?? {
        headers: { 'x-api-key': kunci },
        credential: { kind: 'api-key', source: 'client-master', secret: kunci },
        cadangan: cadanganKunciPool(kunci),
      }
    }
    // API key pribadi tidak diterima endpoint web Premium Generator —
    // jangan diteruskan; beri pesan jelas supaya member tahu jalurnya.
    if (opts.cookieSaja) {
      return {
        headers: {},
        credential: null,
        error: 'Model premium jalur web butuh sesi cookie ARKX Nxbot — API key tidak diterima endpoint ini. Pakai cookie sesi sendiri di halaman Providers atau generate lewat kunci server (top up Premium Credit).',
      }
    }
    return { headers: { 'x-api-key': kunci }, credential: { kind: 'api-key', source: 'own-key', secret: kunci } }
  }

  return authDariPool(req, opts)
}

/**
 * Kredensial akun yang MEMBUAT sebuah job.
 *
 * Id job ARKX Nxbot hanya berlaku di akun pembuatnya, jadi poll/unduh untuk job yang
 * lahir di akun pool kedua harus tetap memakai akun itu — `null` kalau job tidak
 * diingat (relay restart) atau tidak ada id job.
 */
function authJobAffinity(
  jobId?: string,
  opts?: { kunciSaja?: boolean; cookieSaja?: boolean },
): ResolvedUpstreamAuth | null {
  if (!jobId) return null
  const akunId = akunJob.get(jobId)
  if (!akunId) return null
  const akun = serverAccounts().find((a) => a.id === akunId)
  if (!akun) return null
  const auth = authDariAkun(akun, opts)
  return auth.credential ? auth : null
}

/**
 * Kunci pool lain untuk rute baca.
 *
 * Kunci server yang masih tersimpan di browser bisa saja sudah dicabut di
 * ARKX Nxbot. Tanpa cadangan, admin melihat "Perbarui API key di Providers" padahal
 * kunci yang lain masih sehat — panel admin bahkan menampilkan kuncinya aktif.
 */
function cadanganKunciPool(kecuali: string): ResolvedUpstreamAuth['cadangan'] {
  const akun = serverAccounts().find((a) => a.apiKey && a.apiKey !== kecuali)
  if (!akun?.apiKey) return undefined
  return {
    headers: { 'x-api-key': akun.apiKey },
    credential: { kind: 'api-key', source: 'master', secret: akun.apiKey },
    accountId: akun.id,
  }
}

/**
 * SEMUA kunci pool lain sebagai daftar cadangan berurutan. Premium Credit
 * kedaluwarsa 48 jam per akun: akun pertama yang dipilih relay bisa saja
 * sudah habis/kedaluwarsa sementara akun lain masih berdana — satu
 * cadangan saja tidak cukup bila pool berisi >2 akun.
 */
function cadanganKunciPoolSemua(kecuali: string) {
  return serverAccounts()
    .filter((a) => a.apiKey && a.apiKey !== kecuali)
    .map((akun) => ({
      headers: { 'x-api-key': akun.apiKey as string },
      credential: { kind: 'api-key', source: 'master', secret: akun.apiKey as string } as ResolvedCredential,
      accountId: akun.id,
      labelAkun: akun.label,
    }))
}

/**
 * Kredensial dari pool akun server untuk satu request.
 *
 * Satu pintu untuk jalur tanpa kredensial klien DAN jalur kredensial server yang
 * dikirim klien: keduanya memakai akun milik operator yang sama, jadi lane-nya
 * dipilih dengan aturan yang sama (kosong dulu, afinitas job untuk rute baca).
 */
function authDariPool(
  req: Request,
  opts: { bacaSaja?: boolean; membuatJob?: boolean; jobId?: string; kunciSaja?: boolean; cookieSaja?: boolean; parallelPremium?: boolean },
): ResolvedUpstreamAuth {
  const daftar = serverAccounts()
  if (daftar.length === 0) {
    return { headers: {}, credential: null, error: 'Missing X-Api-Key header' }
  }
  const izin = izinKredensialServer(req, opts)
  if (!izin.ok) return { headers: {}, credential: null, error: izin.reason }

  const akun = pilihAkunServer(daftar, opts)
  // Semua akun sudah dipesan submit lain yang belum dapat id job: tidak ada
  // akun yang aman ditembak. Route menjawab 429 antrean (bukan 400) supaya
  // klien mengulang dengan sabar.
  if (!akun) {
    return {
      headers: {},
      credential: null,
      antrean: true,
      error: 'Semua akun ARKX Nxbot server sedang dipakai generate lain — permintaan diulang otomatis sebentar lagi',
    }
  }
  return authDariAkun(akun, opts)
}


/**
 * Penegakan pembayaran untuk jalur kredensial SERVER.
 *
 * Kredensial sendiri (kunci/cookie milik member) tidak butuh tiket: uang yang
 * dipakai bukan milik operator. Yang butuh bukti bayar hanya saat relay
 * menyuntikkan kunci/sesi induk, karena di situlah biaya upstream operator bisa
 * dipakai berkali-kali tanpa potongan lokal.
 *
 * Admin dikecualikan: merekalah pemilik kredensial itu, dan klien memang tidak
 * memotong saldo admin.
 */
interface TiketHasil {
  ok: boolean
  /** Tiket yang harus dihanguskan/dilepas setelah respons upstream. */
  usageId?: number | null
  /** Status HTTP untuk penolakan (hanya saat `ok: false`). */
  status?: number
  reason?: string
}

function tiketServer(
  req: Request,
  auth: ResolvedUpstreamAuth,
  route: 'submit' | 'gpt-image' | 'image',
  expectedModel?: string | string[],
  opts: { izinkanPerpanjangAntre?: boolean } = {},
): TiketHasil {
  const sumber = auth.credential?.source
  if (sumber !== 'master' && sumber !== 'client-master') return { ok: true, usageId: null }

  const userId = userIdFromRequest(req)
  if (!userId) {
    return {
      ok: false,
      status: 401,
      reason: 'Kredensial ARKX Nxbot milik server hanya untuk member yang login (Authorization: Bearer <token app>).',
    }
  }
  if (isAdminUser(userId)) return { ok: true, usageId: null }

  const header = req.headers['x-nexabot-charge']
  const mentah = Array.isArray(header) ? header[0] : header
  // /deduct menulis `nexabot_usage` pada wallet pemilik saldo (akun utama untuk
  // akun add-on mode 'parent'), jadi tiket harus diklaim di wallet yang sama.
  const cek = reserveChargeTicket(walletUserIdFor(userId), mentah, route, expectedModel, opts)
  if (!cek.ok) return { ok: false, status: 402, reason: cek.reason || 'Pembayaran generate ini belum terverifikasi.' }
  return { ok: true, usageId: cek.usageId ?? null }
}

const NEXABOT_SUBMIT_MODES = new Set(['t2v', 'sfv', 'i2v', 'r2v', 'extend', 'img', 'music', 'tts'])

/** Model tagih untuk /submit dari mode upstream (omni_lama tetap mode-nya). */
function modelTagihSubmit(body: any): string | string[] {
  const mode = String(body?.mode || '').trim().toLowerCase()
  if (mode === 'img') return ['img', 'gpt-image']
  return mode
}

/**
 * Anti-IDOR job pool server: bila pemilik job tercatat dan identitas app
 * yang meminta BUKAN pemiliknya (atau wallet induknya), tolak. Job lama /
 * job kunci-sendiri yang pemiliknya tidak tercatat tetap bisa dipolling
 * dengan UUID job (perilaku lama yang disengaja: polling bisa melewati
 * umur token app) — sisa jujur yang dicatat di laporan. Kunci/cookie
 * member sendiri tidak diikat: upstream menegakkan akun pemiliknya.
 */
function jobServerBolehDiakses(req: Request, auth: ResolvedUpstreamAuth, jobId: string): boolean {
  const sumber = auth.credential?.source
  if (sumber !== 'master' && sumber !== 'client-master') return true
  const userId = userIdFromRequest(req) ?? (req as AuthRequest).user?.id ?? null
  if (!userId || isAdminUser(userId)) return true
  if (providerJobOwnerId('nexabot', jobId) == null) return true
  return canAccessProviderJob('nexabot', jobId, userId)
}

/** Upstream menerima dan (setidaknya secara eksplisit) tidak menolak job. */
function upstreamMembuatJob(status: number, bodyText: string): boolean {
  if (status < 200 || status >= 300) return false
  try {
    const data = JSON.parse(bodyText)
    return data?.ok !== false
  } catch {
    // Body tidak terbaca: jangan hanguskan tiket, tapi juga jangan anggap job ada.
    return false
  }
}

/** Id job dari respons upstream (`job_id` untuk submit, `id` untuk gpt-image). */
function jobIdDari(bodyText: string): string | null {
  try {
    const data = JSON.parse(bodyText)
    const id = data?.job_id ?? data?.id ?? data?.task_id
    return id == null ? null : String(id).slice(0, 200)
  } catch {
    return null
  }
}

/** Estimasi durasi job dari upstream (`est_seconds`) — dipakai menyusun `Retry-After`. */
function estSecondsDari(bodyText: string): number | null {
  try {
    const data = JSON.parse(bodyText)
    const est = Number(data?.est_seconds ?? data?.job?.est_seconds)
    return Number.isFinite(est) && est > 0 ? est : null
  } catch {
    return null
  }
}

/**
 * Status yang PASTI ditolak sebelum job dibuat → tiket dilepas supaya klien boleh
 * mengulang dengan tiket yang sama (mis. 429). 5xx/timeout sengaja TIDAK di
 * sini: job bisa saja sudah terbentuk, dan tiket yang lepas membuka job ganda.
 *
 * 429 DITANGANI TERSENDINGI: itu rate-limit sementara, dan klien
 * (`runWithNexabotThrottleRetry`) PASTI mengulang dengan usage_id yang sama.
 * Me-refund usage di sini mengubah statusnya jadi 'refunded', sehingga klaim
 * ulang ditolak ("Tiket pembayaran sudah tidak berlaku"). Cukup lepas reservasi.
 */
function upstreamMenolakSebelumJob(status: number, bodyText: string): boolean {
  if (status === 429) return false // ditangani di selesaikanTiket: lepas saja, jangan refund
  if ([400, 401, 402, 403, 404, 409, 422].includes(status)) return true
  // "… belum dikonfigurasi" adalah penolakan eksplisit sebelum job dibuat,
  // walau statusnya 503 — saldo member harus kembali, bukan menggantung.
  if (status === 503 && (/coba lagi dalam/i.test(bodyText) || /belum dikonfigurasi|voice engine belum tersedia/i.test(bodyText))) return true
  // Gateway timeout yang sudah direkonsiliasi dua kali tanpa job baru:
  // relay menandai job_tidak_terbentuk — refund aman, bukan tebakan.
  try {
    return JSON.parse(bodyText)?.job_tidak_terbentuk === true
  } catch {
    return false
  }
}

/** Catat hasil relay pada tiket: hanguskan kalau job dibuat, lepas kalau ditolak. */
function selesaikanTiket(usageId: number, status: number, bodyText: string): void {
  if (upstreamMembuatJob(status, bodyText)) {
    consumeChargeTicket(usageId, jobIdDari(bodyText))
  } else if (status === 429) {
    // Rate-limit sementara: klien (runWithNexabotThrottleRetry) PASTI mengulang
    // dengan usage_id yang SAMA. Lepas reservasi supaya bisa diklaim lagi, tapi
    // JANGAN refund — kalau usage jadi 'refunded', klaim ulang ditolak dengan
    // "Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund)".
    releaseChargeTicket(usageId)
  } else if (upstreamMenolakSebelumJob(status, bodyText)) {
    releaseChargeTicket(usageId)
    // Generate ini jelas tidak pernah membuat job — kembalikan saldonya langsung.
    // Idempoten dengan /refund: pemanggilan klien setelah ini = no-op.
    const hasil = refundNexabotUsageId(usageId)
    if (hasil.refunded) {
      console.warn(
        `[nexabot-local] pre-job gagal (HTTP ${status}) — dikembalikan otomatis: ` +
        (hasil.premiumUnitsRestored > 0
          ? `${hasil.premiumUnitsRestored / 4} Premium Credit`
          : `${hasil.amount} unit`),
      )
    }
  }
}

/** Selesaikan tiket + catat pemilik job server (termasuk admin tanpa tiket). */
function selesaikanRelay(req: Request, tiket: TiketHasil, status: number, bodyText: string): void {
  if (tiket.usageId) {
    selesaikanTiket(tiket.usageId, status, bodyText)
    return
  }
  const jobId = jobIdDari(bodyText)
  if (jobId && upstreamMembuatJob(status, bodyText)) {
    recordProviderJobOwner('nexabot', jobId, userIdFromRequest(req))
  }
}

/**
 * Job gagal terminal di upstream (mis. "Generation took too long"): kredit
 * upstream sudah dikembalikan penyedia, jadi tiket wallet member ikut
 * dikembalikan di sisi server saat polling melihat kegagalan itu — tidak
 * bergantung pada tab browser member yang masih terbuka. Idempoten:
 * refundNexabotUsageId menolak usage yang sudah berstatus refunded.
 */
function refundTiketJobGagal(jobId: string): void {
  try {
    const tiket = db.prepare(
      "SELECT usage_id FROM nexabot_charge_ticket WHERE job_id = ? AND state = 'consumed' ORDER BY updated_at DESC LIMIT 1",
    ).get(jobId) as { usage_id: number } | undefined
    if (!tiket?.usage_id) return
    const r = refundNexabotUsageId(tiket.usage_id)
    if (r.refunded) {
      console.warn(`[nexabot-local] job ${jobId} gagal terminal — saldo member dikembalikan otomatis (usage ${tiket.usage_id})`)
    }
  } catch (e) {
    console.warn('[nexabot-local] refund tiket job gagal:', e)
  }
}

// Alias query → path: /api/public/nexabot?action=session (juga credit,
// generate, job&id=…, download&id=…) dipetakan ke route path-based di bawah.
// Fallback untuk host/rewrite yang memangkas path (mis. Vercel).
router.use((req: Request, _res: Response, next) => {
  const action = req.query.action as string | undefined
  if (!action || req.path !== '/') return next()
  const id = req.query.id as string | undefined
  if ((action === 'job' || action === 'download' || action === 'gpt-image') && id) req.url = `/${action}/${id}`
  else req.url = `/${action}`
  next()
})

// ── Health check ──
// ── Voice generator ──
// Cookie sesi memakai kontrak web nexabot.id/voice-generator:
//   Clone  : POST /api/generators/voice/clone  (multipart: files, name, gender)
//   TTS    : POST /api/generators/voice        ({ text, speakerId, languageCode, ... })
//   Daftar : GET  /api/generators/voices
// API key memakai API resmi v1:
//   Clone  : POST /api/v1/voice/clone          (multipart: file, name, gender)
//   TTS    : POST /api/v1/voice                ({ text, voice_id, language_code, speed })
//   Daftar : GET  /api/v1/voices
// Clone & TTS mengonsumsi kredit, daftar voice read-only.

// Daftar voice upstream butuh SESI WEB (cookie). Bila sesi kedaluwarsa ia
// menjawab 401 "Harus login lewat web." sehingga pemilih suara jadi kosong.
// Hasil sukses terakhir disimpan sebagai cadangan agar daftar tetap berisi id
// yang sah walau sesi sedang habis.
const CACHE_VOICES = path.join(process.cwd(), '.nexabot-voices-cache.json')

function bacaCacheVoices(): any {
  try {
    const data = JSON.parse(fs.readFileSync(CACHE_VOICES, 'utf8'))
    return Array.isArray(data?.voices) && data.voices.length > 0 ? data : null
  } catch {
    return null
  }
}

function tulisCacheVoices(data: any) {
  try {
    if (Array.isArray(data?.voices) && data.voices.length > 0) {
      fs.writeFileSync(CACHE_VOICES, JSON.stringify(data))
    }
  } catch {
    // Cache opsional: kegagalan tulis tidak boleh menggagalkan permintaan.
  }
}

router.get('/voices', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { bacaSaja: true })
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }

  // Mode NexaVoice 2.0 (halaman Voice Over): daftar resmi GET /api/v1/voices
  // (demo + clone/desain milik akun API key). Jalur ini WAJIB API key dulu —
  // daftar web /api/generators/voices tidak berisi voice clone NexaVoice.
  // Query q/gender/custom diteruskan apa adanya; API key tidak ke browser.
  const modeNexaVoice = String(req.query.source || '') === 'nexavoice'
  const qsNexaVoice = new URLSearchParams()
  for (const kunci of ['q', 'gender', 'custom'] as const) {
    const nilai = String(req.query[kunci] || '').trim().slice(0, 120)
    if (nilai) qsNexaVoice.set(kunci, nilai)
  }
  const urlNexaVoice = `${NEXABOT_BASE}/api/v1/voices${qsNexaVoice.size ? `?${qsNexaVoice}` : ''}`

  const kirimCadangan = (alasan: string) => {
    // Cache web tidak dipakai untuk NexaVoice: isinya daftar stok web,
    // bukan demo/clone NexaVoice — mengembalikannya menyesatkan UI.
    if (modeNexaVoice) return false
    const cache = bacaCacheVoices()
    if (!cache) return false
    res.status(200).json({ ...cache, stale: true, warning: alasan })
    return true
  }

  // /api/generators/voices menolak API key ("Harus login lewat web."), jadi
  // sesi web milik server dicoba lebih dulu — daftar voice bersifat global,
  // tidak terikat akun member. Kredensial klien tetap dicoba sesudahnya.
  const kandidat: { label: string; headers: Record<string, string>; url: string }[] = []
  const cookieServer = (() => {
    try {
      return serverAccounts().find((a) => a.cookie)?.cookie || null
    } catch {
      return null
    }
  })()
  if (modeNexaVoice) {
    // Kredensial klien API key pribadi didahulukan (clone miliknya sendiri);
    // kredensial server memakai API key pool (clone tersimpan di akun server).
    if (auth.credential?.kind === 'api-key' && auth.credential.source === 'own-key') {
      kandidat.push({ label: 'API key klien', headers: { ...auth.headers, 'Accept': 'application/json' }, url: urlNexaVoice })
    }
    if (auth.credential?.source === 'master' || auth.credential?.source === 'client-master') {
      for (const akun of serverAccounts()) {
        if (!akun.apiKey) continue
        kandidat.push({
          label: 'API key server',
          headers: { 'x-api-key': akun.apiKey, 'Accept': 'application/json' },
          url: urlNexaVoice,
        })
      }
    }
    if (kandidat.length === 0 && auth.credential?.kind === 'api-key') {
      kandidat.push({ label: 'kredensial klien', headers: { ...auth.headers, 'Accept': 'application/json' }, url: urlNexaVoice })
    }
    // Cookie (klien/server) hanya cadangan terakhir: daftar web-nya tidak
    // berisi clone NexaVoice, tapi lebih baik daripada daftar kosong.
    if (auth.credential?.kind === 'cookie') {
      kandidat.push({
        label: 'cookie klien',
        headers: { ...auth.headers, 'Accept': 'application/json' },
        url: `${NEXABOT_BASE}/api/generators/voices`,
      })
    }
    if (cookieServer) {
      kandidat.push({
        label: 'cookie server',
        headers: sessionHeaders(cookieServer),
        url: `${NEXABOT_BASE}/api/generators/voices`,
      })
    }
  } else {
    if (cookieServer) {
      kandidat.push({
        label: 'cookie server',
        headers: sessionHeaders(cookieServer),
        url: `${NEXABOT_BASE}/api/generators/voices`,
      })
    }
    kandidat.push({
      label: 'kredensial klien',
      headers: { ...auth.headers, 'Accept': 'application/json' },
      url: auth.credential?.kind === 'api-key'
        ? urlNexaVoice
        : `${NEXABOT_BASE}/api/generators/voices`,
    })
    if (auth.cadangan) {
      kandidat.push({
        label: 'kredensial cadangan',
        headers: { ...auth.cadangan.headers, 'Accept': 'application/json' },
        url: auth.cadangan.credential.kind === 'api-key'
          ? urlNexaVoice
          : `${NEXABOT_BASE}/api/generators/voices`,
      })
    }
  }
  // Kandidat API key pool bisa dobel (akun sama) — dedupe per header kunci.
  const kandidatUnik = kandidat.filter((k, i, semua) =>
    semua.findIndex((lain) => lain.url === k.url && lain.headers['x-api-key'] === k.headers['x-api-key'] && lain.headers.Cookie === k.headers.Cookie) === i)

  let statusTerakhir = 0
  let teksTerakhir = ''
  // Upstream nexabot.id tidak stabil berulang (502/504/fetch failed
  // sepanjang 22 Des 2026): bila satu putaran penuh kandidat gagal secara
  // transient, daftar suara (GET idempotent) diulang sekali setelah jeda
  // singkat sebelum menyerah ke cache/error — halaman Voice Over tidak
  // langsung kosong hanya karena satu lonjakan upstream.
  for (let putaran = 0; putaran < 2; putaran++) {
    for (const k of kandidatUnik) {
      try {
        const r = await fetch(k.url, { method: 'GET', headers: k.headers })
        const teks = await r.text()
        statusTerakhir = r.status
        teksTerakhir = teks
        if (r.ok) {
          if (!modeNexaVoice) {
            try { tulisCacheVoices(JSON.parse(teks)) } catch { /* bentuk tak terduga */ }
          } else {
            // Natural: 30 suara bawaan selalu ikut, clone/demo upstream
            // menyusul — daftar Natural tidak bergantung ElevenLabs.
            try {
              const data = JSON.parse(teks)
              const upstream = Array.isArray(data?.voices) ? data.voices : []
              const bawaan = SHORTS_DEFAULT_VOICES.map((name) => ({
                id: name, name: name === SHORTS_DEFAULT_VOICE_ID ? `${name} · default` : name,
                provider: 'Natural TTS', kind: 'default', language: 'Indonesian',
              }))
              const ada = new Set<string>(bawaan.map((v) => v.id))
              return res.status(200).json({
                ...data, ok: true,
                voices: [...bawaan, ...upstream.filter((v: any) => v?.id && !ada.has(String(v.id)))],
                defaultVoiceId: SHORTS_DEFAULT_VOICE_ID,
              })
            } catch { /* bentuk tak terduga: kirim apa adanya di bawah */ }
          }
          console.log(`[nexabot-local] modes ${r.status} (${k.label}): ${teks.slice(0, 120)}`)
          return res.status(r.status).type('application/json').send(teks)
        }
        console.log(`[nexabot-local] modes ${r.status} (${k.label}): ${teks.slice(0, 120)}`)
      } catch (e: any) {
        statusTerakhir = 0
        teksTerakhir = e?.message || 'network error'
        console.log(`[nexabot-local] modes gagal (${k.label}): ${String(teksTerakhir).slice(0, 120)}`)
      }
    }
    const transient = statusTerakhir === 0
      || [429, 500, 502, 503, 504].includes(statusTerakhir)
      || /fetch failed|network|timeout|timed out/i.test(teksTerakhir)
    if (putaran === 0 && transient && kandidatUnik.length > 0) {
      console.log('[nexabot-local] modes: semua kandidat gagal transient — diulang sekali lagi')
      await new Promise((r) => setTimeout(r, 1500))
      continue
    }
    break
  }

  const pesan = `Daftar suara upstream menolak (HTTP ${statusTerakhir || 502}): ${teksTerakhir.slice(0, 160)}`
  if (modeNexaVoice) {
    // Upstream daftar suara gangguan pun Natural tetap bisa generate
    // dengan 30 suara bawaan (clone menyusul saat upstream pulih).
    return res.status(200).json({
      ok: true, stale: true, warning: pesan,
      voices: SHORTS_DEFAULT_VOICES.map((name) => ({
        id: name, name: name === SHORTS_DEFAULT_VOICE_ID ? `${name} · default` : name,
        provider: 'Natural TTS', kind: 'default', language: 'Indonesian',
      })),
      defaultVoiceId: SHORTS_DEFAULT_VOICE_ID,
    })
  }
  if (kirimCadangan(pesan)) return
  return res.status(statusTerakhir || 502).json({ ok: false, error: pesan })
})

// Konversi gambar ke JPEG untuk jalur i2v: file galeri HP (HEIC/AVIF/…) tidak
// bisa di-decode browser, sedangkan ffmpeg server bisa. Body = file mentah.
// Rasio target (opsional) lewat ?aspect=16:9 agar sekalian di-center-crop.
router.post('/convert-image', authenticateToken, raw({ type: () => true, limit: '64mb' }), async (req: AuthRequest, res: Response) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ ok: false, error: 'Body gambar kosong' })
  }
  const hasil = await normalisasiGambarKeJpeg(req.body, String(req.query.aspect || ''))
  if (!hasil) {
    return res.status(422).json({ ok: false, error: 'Gambar tidak bisa dikonversi di server (format tidak dikenali ffmpeg) — simpan ulang sebagai JPG/PNG lalu coba lagi.' })
  }
  return res.json({ ok: true, dataUri: `data:image/jpeg;base64,${hasil.toString('base64')}` })
})

// Hapus voice hasil clone (gratis upstream, tanpa tiket wallet):
//   API key → DELETE /api/v1/voice/clone?voice_id=… (resmi NexaVoice 2.0)
//   cookie  → DELETE /api/generators/voices/:id (bundle web)
// Kredensial server: clone NexaVoice lahir di akun API key pool, jadi API
// key pool dicoba berurutan (akun pemilik tidak diketahui relay), cookie
// web terakhir. Voice library bersama ditolak upstream sendiri.
router.delete('/voices/:id', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ ok: false, error: 'Voice ID wajib diisi' })
  if (id === 'demo0001') {
    return res.status(400).json({ ok: false, error: 'Demo Voice tidak bisa dihapus.' })
  }

  const urlApi = `${NEXABOT_BASE}/api/v1/voice/clone?voice_id=${encodeURIComponent(id)}`
  const urlWeb = `${NEXABOT_BASE}/api/generators/voices/${encodeURIComponent(id)}`
  const jalurHapus = (kind: 'cookie' | 'api-key') => (kind === 'api-key' ? urlApi : urlWeb)

  const poolHapus = auth.credential?.source === 'master'
    ? (['api-key', 'cookie'] as const).flatMap((kind) =>
        serverAccounts().flatMap((akun) => {
          const secret = kind === 'api-key' ? akun.apiKey : akun.cookie
          if (!secret) return []
          if (kind === 'cookie' && cookieSedangDitolak(akun.id, secret)) return []
          const credential: ResolvedCredential = { kind, source: 'master', secret }
          return [{ headers: headersUntuk(credential), credential, accountId: akun.id, url: jalurHapus(kind) }]
        }),
      ).filter((c, i, semua) =>
        semua.findIndex((lain) => lain.credential.secret === c.credential.secret) === i,
      )
    : []
  const utamaHapus = poolHapus[0] ?? null

  const hasil = await relayUpstream(res, 'generic',
    utamaHapus?.url ?? jalurHapus(auth.credential?.kind === 'api-key' ? 'api-key' : 'cookie'), {
    method: 'DELETE',
    headers: { ...(utamaHapus ? utamaHapus.headers : auth.headers), 'Accept': 'application/json' },
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: utamaHapus?.credential ?? auth.credential,
    accountId: utamaHapus?.accountId ?? auth.accountId,
    cadangan: utamaHapus
      ? poolHapus.slice(1)
      : auth.cadangan && { ...auth.cadangan, url: jalurHapus(auth.cadangan.credential.kind) },
    // Akun pool yang bukan pemilik clone menjawab penolakan eksplisit
    // sebelum apa pun terhapus — aman lanjut ke akun berikutnya.
    cobaCadanganSaatBelumDikonfigurasi: true,
    ringkasPercobaanGagal: true,
  })
  if (hasil) return res.status(200).json({ ok: true })
})

// Teks → suara ElevenLabs (0,02 kredit upstream; tarif lokal Rp 30).
router.post('/elevenlabs', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  const tiket = tiketServer(req, auth, 'submit', 'elevenlabs')
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const body = req.body || {}
  const teks = String(body.text || '').trim()
  const providerAwal = String(body.provider || '')
  // Natural tanpa suara = default bawaan Achernar, bukan error/blockir.
  const speakerId = String(body.speakerId || '').trim()
    || (providerAwal === 'natural' ? SHORTS_DEFAULT_VOICE_ID : '')
  if (!teks) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'text wajib diisi' })
  }
  if (!speakerId) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'speakerId wajib diisi (pilih suara dulu)' })
  }

  const angka = (v: any, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  const bahasaWeb = String(body.languageCode || 'id-id')
  // NexaVoice 2.0 (POST /api/v1/voice): parameter tuning diteruskan apa adanya
  // bila klien mengirimnya — language berupa nama/kode (default indonesian),
  // sisanya divalidasi ke rentang dokumentasi upstream.
  // Kontrak resmi POST /api/v1/voice: {mode, text, voice_id, language, model}
  // dengan language berupa KODE (id/en/ja...), bukan nama "indonesian", dan
  // tanpa language_code ganda. Payload lama (language:"indonesian" +
  // language_code:"id-ID" tanpa mode/model) dijawab upstream 502.
  const kodeBahasa = (() => {
    const mentah = String(body.language || '').trim().toLowerCase().slice(0, 40)
    const dariNama = ({ indonesian: 'id', english: 'en', japanese: 'ja', korean: 'ko', chinese: 'zh', arabic: 'ar', malay: 'ms', spanish: 'es', french: 'fr', german: 'de', hindi: 'hi', portuguese: 'pt' } as Record<string, string>)[mentah]
    if (dariNama) return dariNama
    if (/^[a-z]{2,3}$/.test(mentah)) return mentah
    return bahasaWeb.split('-')[0].toLowerCase() || 'id'
  })()
  const modeVoice = ['natural', 'clone'].includes(String(body.voiceMode || body.mode || ''))
    ? String(body.voiceMode || body.mode)
    : 'natural'
  const bodyNexaVoice: Record<string, unknown> = {
    mode: modeVoice,
    text: teks,
    voice_id: speakerId,
    language: kodeBahasa,
    model: 'eleven_multilingual_v2',
    speed: Math.min(4, Math.max(0.25, angka(body.speed, 1))),
  }
  const instruct = String(body.instruct || '').trim()
  if (instruct) bodyNexaVoice.instruct = instruct.slice(0, 500)
  const preset = String(body.effect_preset || body.effectPreset || '')
  if (['broadcast', 'cinematic', 'podcast', 'warm', 'bright', 'raw'].includes(preset)) bodyNexaVoice.effect_preset = preset
  const numStep = Number(body.num_step ?? body.numStep)
  if (Number.isFinite(numStep) && (body.num_step !== undefined || body.numStep !== undefined)) bodyNexaVoice.num_step = Math.min(64, Math.max(8, Math.round(numStep)))
  const guidance = Number(body.guidance_scale ?? body.guidanceScale)
  if (Number.isFinite(guidance) && (body.guidance_scale !== undefined || body.guidanceScale !== undefined)) bodyNexaVoice.guidance_scale = Math.min(4, Math.max(0.5, guidance))
  const tShift = Number(body.t_shift ?? body.tShift)
  if (Number.isFinite(tShift) && (body.t_shift !== undefined || body.tShift !== undefined)) bodyNexaVoice.t_shift = Math.min(1, Math.max(0, tShift))
  const seed = Number(body.seed)
  if (body.seed !== undefined && Number.isFinite(seed) && seed >= 0) bodyNexaVoice.seed = Math.trunc(seed)
  const durasiTarget = Number(body.duration)
  if (Number.isFinite(durasiTarget) && durasiTarget > 0) bodyNexaVoice.duration = Math.min(1200, durasiTarget)
  const jalurVoice = (kind: 'cookie' | 'api-key') => kind === 'api-key'
    ? {
        url: `${NEXABOT_BASE}/api/v1/voice`,
        body: JSON.stringify(bodyNexaVoice),
      }
    : {
        url: `${NEXABOT_BASE}/api/generators/voice`,
        body: JSON.stringify({
          text: teks,
          speakerId,
          languageCode: bahasaWeb,
          model: String(body.model || 'eleven_v4'),
          style: angka(body.style, 0.35),
          stability: angka(body.stability, 0.5),
          similarityBoost: angka(body.similarityBoost, 0.75),
          speed: angka(body.speed, 1),
          pitch: angka(body.pitch, 0),
        }),
      }
  // Parameter NexaVoice 2.0 (language/instruct/effect/advanced) hanya
  // dimengerti endpoint API resmi POST /api/v1/voice. Untuk kredensial
  // server, API key pool didahulukan — sama seperti clone — supaya
  // parameter itu benar-benar sampai upstream, bukan hilang di jalur web.
  // Tanpa parameter NexaVoice (halaman Clone Voice/ElevenLabs lama),
  // urutan kredensial tidak berubah.
  const adaParamNexaVoice = ['language', 'instruct', 'effect_preset', 'effectPreset',
    'num_step', 'numStep', 'guidance_scale', 'guidanceScale', 't_shift', 'tShift',
    'seed', 'duration'].some((k) => body[k] !== undefined && body[k] !== '')
  // Provider eksplisit dari halaman Voice Over: elevenlabs WAJIB jalur web
  // cookie (/api/generators/voice, model eleven_* + speakerId library),
  // natural WAJIB jalur API NexaVoice. Tanpa provider, perilaku lama.
  const providerVoice = String(body.provider || '')
  // Jalur dipisah tegas: ElevenLabs hanya cookie web, Natural hanya API
  // NexaVoice (api-key) — Natural TIDAK fallback ke jalur ElevenLabs,
  // jadi gangguan ElevenLabs tidak bisa menggagalkan Natural/clone.
  // Tanpa provider eksplisit perilaku lama dipertahankan.
  const urutanKind: ('cookie' | 'api-key')[] = providerVoice === 'elevenlabs'
    ? ['cookie']
    : providerVoice === 'natural'
      ? ['api-key']
      : ['api-key', 'cookie']
  const paksaJalur = providerVoice === 'elevenlabs' || providerVoice === 'natural'
  const poolVoice = (adaParamNexaVoice || paksaJalur) && auth.credential?.source === 'master'
    ? urutanKind.flatMap((kind) =>
        serverAccounts().flatMap((akun) => {
          const secret = kind === 'api-key' ? akun.apiKey : akun.cookie
          if (!secret) return []
          if (kind === 'cookie' && cookieSedangDitolak(akun.id, secret)) return []
          const credential: ResolvedCredential = { kind, source: 'master', secret }
          return [{ headers: headersUntuk(credential), credential, accountId: akun.id, ...jalurVoice(kind) }]
        }),
      ).filter((c, i, semua) =>
        semua.findIndex((lain) => lain.credential.secret === c.credential.secret) === i,
      )
    : []
  const utamaVoice = poolVoice[0] ?? null
  if (providerVoice === 'natural' && !utamaVoice && auth.credential?.kind !== 'api-key') {
    lepasReservasi(auth.accountId)
    return res.status(400).json({
      ok: false,
      error: 'Natural TTS butuh API key ARKX Nxbot / kredensial server — sesi web saja hanya untuk ElevenLabs. Top up / ambil paket, atau tambahkan API key di Providers.',
    })
  }
  const jalurUtama = utamaVoice ?? jalurVoice(auth.credential?.kind === 'api-key' ? 'api-key' : 'cookie')
  console.log(`[nexabot-local] POST ${new URL(jalurUtama.url).pathname} (speaker: ${speakerId.slice(0, 40)}, ${teks.length} karakter)`)
  const hasil = await relayUpstream(res, 'submit', jalurUtama.url, {
    method: 'POST',
    headers: {
      ...(utamaVoice ? utamaVoice.headers : auth.headers),
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: jalurUtama.body,
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: utamaVoice?.credential ?? auth.credential,
    accountId: utamaVoice?.accountId ?? auth.accountId,
    cadangan: utamaVoice
      ? poolVoice.slice(1)
      : auth.cadangan && {
          ...auth.cadangan,
          ...jalurVoice(auth.cadangan.credential.kind),
        },
    cobaCadanganSaatBelumDikonfigurasi: adaParamNexaVoice || paksaJalur,
    ringkasPercobaanGagal: adaParamNexaVoice || paksaJalur,
    // 502/503/504 dari satu akun server bukan berarti upstream mati (di
    // Nexabot sendiri bisa): pindah akun pool berikutnya dengan tiket
    // charge yang sama, jadi saldo member tidak dipotong ulang.
    cobaCadanganSaatStatus: paksaJalur ? [502, 503, 504] : undefined,
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'voice-clone',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

// Clone voice dari sample audio. Body multipart diteruskan apa adanya supaya
// boundary & nama file tetap utuh untuk upstream.
router.post('/voice-clone', raw({ type: () => true, limit: '30mb' }), async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  const tiket = tiketServer(req, auth, 'submit', ['tts', 'elevenlabs'])
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'Body multipart kosong (file sample audio wajib)' })
  }

  const bodyWeb: Uint8Array<ArrayBuffer> = Uint8Array.from(req.body)
  const bodyApi: Uint8Array<ArrayBuffer> = Uint8Array.from(Buffer.from(
    req.body.toString('latin1').replaceAll('name="files"', 'name="file"'),
    'latin1',
  ))
  const jalurClone = (kind: 'cookie' | 'api-key') => kind === 'api-key'
    ? { url: `${NEXABOT_BASE}/api/v1/voice/clone`, body: bodyApi }
    : { url: `${NEXABOT_BASE}/api/generators/voice/clone`, body: bodyWeb }
  // Jalur web (cookie) menjawab "Clone voice belum dikonfigurasi." padahal
  // endpoint API resmi POST /api/v1/voice/clone (x-api-key, field `file`,
  // gratis) adalah jalur clone yang terdokumentasi. Untuk kredensial
  // server yang pool-nya punya API key, clone LANGSUNG lewat API key itu —
  // bukan cookie dulu baru fallback — supaya satu-satunya jalur resmi tidak
  // bergantung pada urutan failover. Cadangannya: API key pool lain, lalu
  // sesi cookie. Kredensial pribadi member tidak diganti kredensial server.
  const poolClone = auth.credential?.source === 'master'
    ? (['api-key', 'cookie'] as const).flatMap((kind) =>
        serverAccounts().flatMap((akun) => {
          const secret = kind === 'api-key' ? akun.apiKey : akun.cookie
          if (!secret) return []
          if (kind === 'cookie' && cookieSedangDitolak(akun.id, secret)) return []
          const credential: ResolvedCredential = { kind, source: 'master', secret }
          return [{
            headers: headersUntuk(credential),
            credential,
            accountId: akun.id,
            ...jalurClone(kind),
          }]
        }),
      ).filter((c, i, semua) =>
        semua.findIndex((lain) => lain.credential.secret === c.credential.secret) === i,
      )
    : []
  const utamaClone = poolClone[0] ?? null
  const jalurUtama = utamaClone ?? jalurClone(auth.credential?.kind === 'api-key' ? 'api-key' : 'cookie')
  const cadanganClone = utamaClone
    ? poolClone.slice(1)
    : auth.cadangan
      ? [{
          ...auth.cadangan,
          ...jalurClone(auth.cadangan.credential.kind),
        }]
      : undefined
  console.log(`[nexabot-local] POST ${new URL(jalurUtama.url).pathname} (${req.body.length} byte)`)
  const hasil = await relayUpstream(res, 'submit', jalurUtama.url, {
    method: 'POST',
    headers: {
      ...(utamaClone ? utamaClone.headers : auth.headers),
      'Content-Type': String(req.headers['content-type'] || 'multipart/form-data'),
      'Accept': 'application/json',
    },
    body: jalurUtama.body,
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: utamaClone?.credential ?? auth.credential,
    accountId: utamaClone?.accountId ?? auth.accountId,
    cadangan: cadanganClone,
    cobaCadanganSaatBelumDikonfigurasi: true,
    ringkasPercobaanGagal: true,
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'voice-clone',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

router.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, provider: 'nexabot', timestamp: new Date().toISOString() })
})

// ── Credit check ──
router.get('/credit', async (req: Request, res: Response) => {
  // Rute baca: menolaknya karena saldo kosong justru memutus satu-satunya cara
  // member tahu saldonya habis (dan apakah kuncinya masih sah).
  // /api/v1/api/credit hanya menerima API key — sesi cookie dijawab 401.
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, kunciSaja: true })
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }

  console.log(`[nexabot-local] GET /api/v1/api/credit`)
  // /credit sering menggantung di sisi ARKX Nxbot — timeout 25s × 3 percobaan
  // dengan backoff jauh lebih jarang berakhir 504 daripada sekali 20s.
  await relayUpstream(res, 'credit', `${NEXABOT_BASE}/api/v1/api/credit`, {
    method: 'GET',
    headers: {
      ...auth.headers,
      'Accept': 'application/json',
    },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
})

// ── Session info (mode cookie) ──
// Probe status sesi & paket Unlimited lewat endpoint web /api/v1/credits.
router.get('/session', async (req: Request, res: Response) => {
  const cookies = req.headers['x-nexabot-cookie'] as string
  if (!cookies) {
    return res.status(400).json({ ok: false, error: 'Missing X-Nexabot-Cookie header' })
  }

  console.log(`[nexabot-local] GET /api/v1/credits (session probe)`)
  await relayUpstream(res, 'session', `${NEXABOT_BASE}/api/v1/credits`, {
    method: 'GET',
    headers: {
      ...sessionHeaders(cookies),
      'Accept': 'application/json',
    },
  })
})

/**
 * Video to Reference Omni Flash 1.2 di relay generik: normalisasi kontrak
 * stabil + potong video referensi maks 10 detik SEBELUM tiket saldo
 * diklaim/upstream disentuh. Null = bukan r2v, body diteruskan apa adanya.
 */
async function siapkanBodyOmniR2v(body: any): Promise<Record<string, any> | null> {
  if (!isOmniR2vPayload(body)) return null
  const payload = await siapkanPayloadOmniR2v(body)
  // telegram_id hanya penagihan jalur API key; field lain r2v sudah final.
  if (body.telegram_id) payload.telegram_id = body.telegram_id
  return payload
}

// ── Submit job ──
router.post('/submit', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  // Model divalidasi SEBELUM tiket dibaca: permintaan bergaya curl dengan
  // model salah tidak boleh menghabiskan tiket /deduct yang sudah terbayar.
  // Mode `img` memakai model image (mai_image_*, nano_banana_*, gpt_image_*),
  // bukan model video — izinkan daftar itu supaya generate gambar lolos.
  const salahModel = nexabotVideoModelError(req.body?.model, { allowImage: req.body?.mode === 'img' })
  if (salahModel) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: salahModel })
  }
  if (!NEXABOT_SUBMIT_MODES.has(String(req.body?.mode || '').trim().toLowerCase())) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'Mode generate tidak valid.' })
  }
  try {
    const r2v = await siapkanBodyOmniR2v(req.body)
    if (r2v) req.body = r2v
  } catch (e: any) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: e?.message || 'Payload Video to Reference tidak valid.' })
  }
  // Binding durasi/resolusi tarif rata: kredensial server hanya melayani
  // parameter katalog UI (durasi maks 15 detik, resolusi 720/1080), bukan
  // rentang penuh upstream (60 detik). Kunci/cookie member sendiri dan
  // admin tidak dibatasi. Divalidasi sebelum tiket diklaim.
  if (auth.credential?.source === 'master' || auth.credential?.source === 'client-master') {
    const peminta = userIdFromRequest(req)
    if (!(peminta && isAdminUser(peminta))) {
      const salahParam = validateNexabotSubmitParams(req.body)
      if (salahParam) {
        lepasReservasi(auth.accountId)
        return res.status(400).json({ ok: false, error: salahParam })
      }
    }
  }
  const tiket = tiketServer(req, auth, 'submit', modelTagihSubmit(req.body))
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const body = req.body
  // Kredensial cookie (milik klien atau sesi server) harus lewat jalur web
  // /api/v1/generate supaya paket Unlimited dihormati; endpoint API selalu
  // pay-as-you-go (0,3 cr/video Omni Flash 1.2, 0,2 cr Omni Lama 10s).
  const pakaiSesi = auth.credential?.kind === 'cookie'
  const upstreamPath = pakaiSesi ? '/api/v1/generate' : '/api/v1/api'
  console.log(`[nexabot-local] POST ${upstreamPath} (mode: ${body.mode}${pakaiSesi ? ', sesi cookie' : ''})`)

  const upstreamBody: Record<string, any> = {
    mode: body.mode,
    prompt: body.prompt,
  }
  if (body.ratio !== undefined) upstreamBody.ratio = body.ratio
  if (body.aspect !== undefined) upstreamBody.aspect = body.aspect
  if (body.voice) upstreamBody.voice = body.voice
  if (body.media) upstreamBody.media = body.media
  // EKSPERIMEN Des 2026: referensi mode img sebagai `images` (dokumen
  // /api/v1/api mode img tidak mencantumkannya — tapi dites, lihat
  // generateNexabotImageJobExperiment di src/lib/nexabot.ts). Dikirim
  // bersama `media` supaya salah satu yang dihormati upstream.
  if (Array.isArray(body.images)) upstreamBody.images = body.images.slice(0, 10)
  if (Array.isArray(body.refs)) upstreamBody.refs = body.refs.slice(0, 10)
  if (Array.isArray(body.reference_images)) upstreamBody.reference_images = body.reference_images.slice(0, 10)
  if (Array.isArray(body.references)) upstreamBody.references = body.references.slice(0, 10)
  // Resolusi video 720|1080 (mode video; lihat /api/v1/modes).
  if (body.resolution !== undefined) upstreamBody.resolution = body.resolution
  // Durasi video (detik) — mode Google Vids t2v/sfv/i2v/extend (docs
  // nexabot.id/api-docs: default 15 detik, rentang 1–60).
  if (body.duration !== undefined) upstreamBody.duration = body.duration
  // telegram_id = "user id for credit billing" (docs ARKX Nxbot) — menentukan
  // akun mana yang ditagih (0,3 cr/video Omni Flash 1.2, 0,2 cr Omni Lama 10s).
  if (body.telegram_id) upstreamBody.telegram_id = body.telegram_id
  // Model non-default diteruskan dengan id yang dikenal JALURnya: web
  // (/api/v1/generate) memakai id internal (omni_lama → vertex_omni_flash —
  // id API yang asing diabaikan web dan job jatuh ke omni_flash), API
  // (/api/v1/api) memakai id API. `omni_flash` (default kedua jalur) tidak
  // dikirim (update 10 Nov 2026).
  const modelUntukJalur = (kind: 'cookie' | 'api-key'): string | undefined => {
    const model = typeof body.model === 'string' ? body.model : ''
    if (!model || model === 'omni_flash') return undefined
    return kind === 'cookie' ? (nexabotWebModelId(model) ?? undefined) : model
  }
  const modelUtama = modelUntukJalur(pakaiSesi ? 'cookie' : 'api-key')
  if (modelUtama) upstreamBody.model = modelUtama

  // Sengaja TANPA retry: kalau responsnya hilang, job bisa saja sudah terbentuk
  // dan kreditnya sudah terpotong.
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}${upstreamPath}`, {
    method: 'POST',
    headers: {
      ...auth.headers,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    // Kredensial cadangan bisa berjenis berbeda, dan jenis itulah yang menentukan
    // jalur upstream: kunci ke /api/v1/api (selalu menagih), cookie ke
    // /api/v1/generate (Unlimited dihormati). Tanpa ini kunci akan dikirim ke
    // jalur web yang tidak mengenalnya — id modelnya juga ikut jalur cadangan.
    cadangan: auth.cadangan && (() => {
      const kindCadangan = auth.cadangan!.credential.kind
      const bodyCadangan: Record<string, any> = { ...upstreamBody }
      delete bodyCadangan.model
      const modelCadangan = modelUntukJalur(kindCadangan)
      if (modelCadangan) bodyCadangan.model = modelCadangan
      return {
        ...auth.cadangan!,
        url: kindCadangan === 'cookie'
          ? `${NEXABOT_BASE}/api/v1/generate`
          : `${NEXABOT_BASE}/api/v1/api`,
        body: JSON.stringify(bodyCadangan),
      }
    })(),
    // Natural TTS (mode tts): 502 sesaat di akun pertama -> akun cadangan,
    // tiket sama. Mode video tetap tanpa failover 5xx (job bisa sudah lahir).
    cobaCadanganSaatStatus: body.mode === 'tts' ? [502, 503, 504] : undefined,
  })
  // Lane sudah dikunci job (kalau job terbentuk) atau upstream menolak — dua-duanya
  // berarti reservasi pemilihan akun sudah tidak diperlukan.
  lepasReservasi(auth.accountId)
  // Dicatat setelah respons upstream diterima: rute inilah yang memakai kuota.
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    // 429 dari antrean kita sendiri bukan pemakaian upstream: mencatatnya akan
    // membuat laporan operator tampak seperti ARKX Nxbot yang menolak.
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      // Mengikuti kredensial yang BENAR-BENAR dipakai: kalau cookie ditolak lalu
      // kunci cadangan yang berhasil, job itu tercatat di /api/v1/api — bukan di
      // jalur sesi yang gagal.
      route: hasil.credential?.kind === 'cookie' ? 'generate' : 'submit',
      statusCode: hasil.status,
      bodyText: hasil.text,
      // Kunci server yang dikirim browser tetap dicatat sebagai 'client-master'
      // walau lane-nya akun pool lain: laporan admin yang menjawab "kunci ini masih
      // beredar di browser". Kalau cadangan yang dipakai, pencatatan ikut cadangan.
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

// ── Submit job (mode session / cookie) ──
// Jalur web nexabot.id: POST /api/v1/generate dengan cookie login. Kalau akun
// punya paket Unlimited, generate tidak dipotong kredit (beda dengan API key).
router.post('/generate', async (req: Request, res: Response) => {
  const cookies = req.headers['x-nexabot-cookie'] as string
  if (!cookies) {
    return res.status(400).json({ ok: false, error: 'Missing X-Nexabot-Cookie header' })
  }

  let body = req.body
  // Model divalidasi dulu supaya permintaan invalid tidak menyentuh upstream
  // (lihat nexabotVideoModelError). Mode `img` memakai model image.
  const salahModel = nexabotVideoModelError(body?.model, { allowImage: body?.mode === 'img' })
  if (salahModel) return res.status(400).json({ ok: false, error: salahModel })
  if (!NEXABOT_SUBMIT_MODES.has(String(body?.mode || '').trim().toLowerCase())) {
    return res.status(400).json({ ok: false, error: 'Mode generate tidak valid.' })
  }
  try {
    const r2v = await siapkanBodyOmniR2v(body)
    if (r2v) body = r2v
  } catch (e: any) {
    return res.status(400).json({ ok: false, error: e?.message || 'Payload Video to Reference tidak valid.' })
  }
  console.log(`[nexabot-local] POST /api/v1/generate (session, mode: ${body.mode})`)

  const upstreamBody: Record<string, any> = {
    mode: body.mode,
    prompt: body.prompt,
  }
  if (body.ratio !== undefined) upstreamBody.ratio = body.ratio
  if (body.aspect !== undefined) upstreamBody.aspect = body.aspect
  if (body.voice) upstreamBody.voice = body.voice
  if (body.media) upstreamBody.media = body.media
  // EKSPERIMEN Des 2026: referensi mode img sebagai `images` (sama seperti
  // rute /submit — lihat generateNexabotImageJobExperiment).
  if (Array.isArray(body.images)) upstreamBody.images = body.images.slice(0, 10)
  if (Array.isArray(body.refs)) upstreamBody.refs = body.refs.slice(0, 10)
  if (Array.isArray(body.reference_images)) upstreamBody.reference_images = body.reference_images.slice(0, 10)
  if (Array.isArray(body.references)) upstreamBody.references = body.references.slice(0, 10)
  // Resolusi video 720|1080 (mode video; lihat /api/v1/modes).
  if (body.resolution !== undefined) upstreamBody.resolution = body.resolution
  // Durasi video (detik) — mode Google Vids t2v/sfv/i2v/extend (docs
  // nexabot.id/api-docs: default 15 detik, rentang 1–60).
  if (body.duration !== undefined) upstreamBody.duration = body.duration
  if (body.telegram_id) upstreamBody.telegram_id = body.telegram_id
  // Id model diterjemahkan ke id internal WEB (omni_lama → vertex_omni_flash):
  // web mengabaikan id API yang asing dan job-nya jatuh ke omni_flash. Default
  // (omni_flash) tidak dikirim sama sekali (update 10 Nov 2026).
  if (typeof body.model === 'string' && body.model) {
    const webModel = nexabotWebModelId(body.model)
    if (webModel) upstreamBody.model = webModel
  }

  // Tanpa retry, sama alasannya dengan /submit: hindari job & kredit ganda.
  // `credential` dibutuhkan supaya antrean submit memegang jalur cookie milik
  // member ini sendiri — bukan jalur member lain.
  const hasil = await relayUpstream(res, 'generate', `${NEXABOT_BASE}/api/v1/generate`, {
    method: 'POST',
    headers: {
      ...sessionHeaders(cookies),
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(upstreamBody),
  }, { credential: { kind: 'cookie', source: 'own-cookie', secret: cookies } })
  // Dicatat setelah respons upstream diterima: rute inilah yang memakai kuota.
  if (hasil && !hasil.antreanPenuh) {
    recordUpstreamUsage({
      req,
      route: 'generate',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: { kind: 'cookie', source: 'own-cookie', secret: cookies },
    })
  }
})


// ── GPT Image 2.5 (jalur web nexabot.id/gpt-image) ──
// Kontrak upstream (diverifikasi langsung dengan kredensial valid):
//   POST {prompt, aspect, references} → {ok, id} — tanpa prompt: 400, tanpa job;
//   GET  /:id → {ok, job:{status, progress, phase, images[], error}}.
// Auth-nya menerima x-api-key, cookie, dan Bearer (tanpa → 401), jadi rute ini
// memakai resolusi kredensial penuh seperti /submit, bukan session-only.
router.post('/gpt-image', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  const tiket = tiketServer(req, auth, 'gpt-image', ['gpt-image', 'img'])
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const body = req.body
  console.log(`[nexabot-local] POST /api/v1/gpt-image (model: ${body.model || 'default'}, aspect: ${body.aspect ?? '-'}, refs: ${Array.isArray(body.references) ? body.references.length : 0})`)

  const upstreamBody: Record<string, any> = {
    prompt: body.prompt,
    // Enum angka milik nexabot.id: 1 = 1:1, 2 = 16:9, 5 = 9:16. Default 2
    // mengikuti halaman web-nya (tombol 16:9 yang terpilih bawaan).
    aspect: body.aspect ?? 2,
    references: Array.isArray(body.references) ? body.references.slice(0, 10) : [],
  }
  // Id model image (nano_banana*, gpt_image_2*, mai_image_25*, mai_image_26*)
  // diteruskan apa adanya; tanpa field ini upstream memakai default GPT Image 2.5
  // seperti dulu. Bentuk MAI yang benar adalah mai_image_25_pro dsb. — model
  // mai_image_2_5_* dijawab 404 oleh upstream (bundle /image-generator).
  if (typeof body.model === 'string' && body.model.trim()) upstreamBody.model = body.model.trim()
  if (body.telegram_id) upstreamBody.telegram_id = body.telegram_id

  // Tanpa retry, sama alasannya dengan /submit: job & kredit 0,1 tidak boleh ganda.
  const hasil = await relayUpstream(res, 'gpt-image', `${NEXABOT_BASE}/api/v1/gpt-image`, {
    method: 'POST',
    headers: {
      ...auth.headers,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(upstreamBody),
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, accountId: auth.accountId, cadangan: auth.cadangan })
  // Lane sudah dikunci job (kalau job terbentuk) atau upstream menolak — reservasi
  // pemilihan akun tidak diperlukan lagi.
  lepasReservasi(auth.accountId)
  // Dicatat setelah respons upstream diterima: rute inilah yang memakai kuota.
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'gpt-image',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

// ── Image Generator web (nexabot.id/image-generator) ────────────────────────
// PENGGANTI /api/v1/gpt-image yang SUDAH MATI upstream (Des 2026: POST ke sana
// menjawab 404 halaman HTML Next.js, begitu pula halaman /gpt-image-nya).
// Kontrak upstream dibaca langsung dari bundle halaman web-nya:
//   POST /api/generators/image {prompt, refs, aspect, use_unlimited}
//     → 200 {ok, image:{id, url}, free, credit_cost}
// Sinkron seperti /api/v1/image (≈10–60 detik), url akhir langsung. Endpoint
// web ini memakai sesi cookie (bukan API key) — persis yang dipakai halaman
// web-nya sendiri — jadi relay mengirim kredensial pool cookie-first seperti
// /submit. Model TIDAK dikirim: dengan referensi, halaman web selalu memakai
// Nano Banana Pro 2.1 ("flow"); biaya 0,5 cr (atau gratis bila Unlimited).
const GENERATORS_IMAGE_ASPECTS = new Set(['auto', '1:1', '16:9', '9:16', '4:5', '5:4', '3:2', '2:3'])

router.post('/generators-image', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  // Tiket 'image': biaya gambar yang sama seperti /image sinkron.
  const tiket = tiketServer(req, auth, 'image', ['gpt-image', 'img'])
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'prompt wajib diisi' })
  }
  if (prompt.length > 3000) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'prompt maksimum 3000 karakter' })
  }

  // `references` (nama klien ARKX) atau `refs` (nama halaman web) — sama-sama
  // data URI / URL https, maksimum 10 seperti halaman web-nya.
  const rawRefs = Array.isArray(body.references) ? body.references : Array.isArray(body.refs) ? body.refs : Array.isArray(body.images) ? body.images : Array.isArray(body.reference_images) ? body.reference_images : []
  const refs: string[] = []
  for (const ref of rawRefs) {
    if (refs.length >= 10) break
    if (typeof ref !== 'string' || !ref) continue
    const isDataUri = /^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\r\n]+$/i.test(ref) && ref.length <= 15_000_000
    const isHttps = /^https:\/\/\S+$/i.test(ref) && ref.length <= 4096
    if (isDataUri || isHttps) refs.push(ref)
  }

  const aspect =
    typeof body.aspect === 'string' && GENERATORS_IMAGE_ASPECTS.has(body.aspect) ? body.aspect : 'auto'

  console.log(`[nexabot-local] POST /api/generators/image (refs: ${refs.length}, aspect: ${aspect})`)

  // use_unlimited mengikuti halaman web (default true): sesi cookie pool
  // adalah akun Unlimited; kredensial API key tidak memakai jalur ini.
  const upstreamBody: Record<string, unknown> = {
    engine: 'flow',
    prompt,
    refs,
    references: refs,
    images: refs,
    reference_images: refs,
    aspect,
    use_unlimited: auth.credential?.kind === 'cookie',
  }

  // Sinkron: tidak ada job_id; respons berisi image.url akhir.
  // Insiden Des 2026: upstream menjawab 524 (Cloudflare timeout — origin
  // ARKX Nxbot lambat) dan tidak ada retry, jadi generate gagal setelah 8 menit.
  // Sesi cookie = akun Unlimited (use_unlimited: true, biaya upstream 0),
  // jadi satu pengulangan saat 5xx transient TIDAK bisa memotong dua kali.
  // Kredensial API key tetap 1 percobaan (sama seperti /image) supaya tidak
  // ada risiko potongan ganda di sisi ARKX Nxbot.
  const hasil = await relayUpstream(res, 'generators-image', `${NEXABOT_BASE}/api/generators/image`, {
    method: 'POST',
    headers: {
      ...auth.headers,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(upstreamBody),
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, accountId: auth.accountId, cadangan: auth.cadangan, policy: auth.credential?.kind === 'cookie' ? { attempts: 2 } : undefined })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'generators-image',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

// ── Image Generator (dokumentasi publik nexabot.id, sinkron) ────────────────
// Kontrak (per 16 Nov 2026):
//   POST { prompt, model?, aspect?, resolution?, image_size?, reference_images? }
//      → 200 { ok, kind:'image', model, url, credit_cost, credit_balance }
//   Respons langsung berisi `url` akhir — tidak ada job_id/poll.
//   Parameter per keluarga model (salah → 400 dari upstream):
//   - nano_banana_2 / _lite / pro / nano: `aspect` (auto, 21:9, 16:9, 3:2, 4:3,
//     5:4, 1:1, 4:5, 3:4, 2:3, 9:16; nano_banana_2 tambah 4:1, 1:4, 8:1, 1:8).
//     `resolution` 0.5K/1K/2K/4K HANYA nano_banana_2 & nano_banana_pro.
//   - nano_banana_pro_2_1: `aspect` HANYA enum dokumen resmi Des 2026 (auto,
//     1:1, 16:9, 9:16, 4:5, 5:4, 3:2, 2:3), tanpa `resolution`.
//   - gpt_image_2* / mai_image_*: `image_size` (landscape_4_3 [default],
//     landscape_16_9, square_hd, square, portrait_4_3, portrait_16_9, auto).
//   `reference_images`: data URI atau URL https, maksimum 10.
//   Sinkron sampai gambar jadi (≈10–60 detik) — bukan job, jadi tidak ada
//   penguncian lane setelah respons diterima.
const NEXABOT_PREMIUM_IMAGE_MODELS = new Set([
  'nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana',
  'nano_banana_pro_2_1',
  'gpt_image_2', 'gpt_image_2_5_flare', 'gpt_image_2_5_sunburst',
  'mai_image_26_flash', 'mai_image_26', 'mai_image_25', 'mai_image_25_pro',
])
const NANO_IMAGE_MODELS = new Set(['nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana', 'nano_banana_pro_2_1'])
const NANO_PRO21_ASPECTS = ['auto', '1:1', '16:9', '9:16', '4:5', '5:4', '3:2', '2:3']
const RESOLUTION_MODELS = new Set(['nano_banana_2', 'nano_banana_pro'])
const NANO_ASPECTS_STANDARD = ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16']
const NANO2_EXTRA_ASPECTS = ['4:1', '1:4', '8:1', '1:8']
const RESOLUTION_ENUM = new Set(['0.5K', '1K', '2K', '4K'])
const IMAGE_SIZE_ENUM = new Set(['landscape_4_3', 'landscape_16_9', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'auto'])

router.post('/image', async (req: Request, res: Response) => {
  // Dokumen resmi ARKX Nxbot: /api/v1/image HANYA menerima API key
  // (x-api-key / Bearer) — sesi cookie dijawab 401 "API key tidak valid".
  // Tanpa kunciSaja, relay mengirim cookie pool lebih dulu dan selalu 401.
  const auth = resolveUpstreamAuth(req, { membuatJob: true, kunciSaja: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  const tiket = tiketServer(req, auth, 'image', ['gpt-image', 'img'])
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'prompt wajib diisi' })
  }
  if (prompt.length > 3000) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({ ok: false, error: 'prompt maksimum 3000 karakter' })
  }

  const modelRaw = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'nano_banana_2'
  if (!NEXABOT_PREMIUM_IMAGE_MODELS.has(modelRaw)) {
    lepasReservasi(auth.accountId)
    return res.status(400).json({
      ok: false,
      error: `Model gambar tidak valid: ${JSON.stringify(modelRaw)}. Pilih salah satu dari 12 model premium (nano_banana_2, nano_banana_2_lite, nano_banana_pro, nano_banana, nano_banana_pro_2_1, gpt_image_2, gpt_image_2_5_flare, gpt_image_2_5_sunburst, mai_image_26_flash, mai_image_26, mai_image_25, mai_image_25_pro).`,
    })
  }

  const isNano = NANO_IMAGE_MODELS.has(modelRaw)
  const upstreamBody: Record<string, unknown> = { prompt, model: modelRaw }
  if (isNano) {
    const aspectEnum = new Set(
      modelRaw === 'nano_banana_2'
        ? [...NANO_ASPECTS_STANDARD, ...NANO2_EXTRA_ASPECTS]
        : modelRaw === 'nano_banana_pro_2_1'
          ? NANO_PRO21_ASPECTS
          : NANO_ASPECTS_STANDARD,
    )
    upstreamBody.aspect =
      typeof body.aspect === 'string' && aspectEnum.has(body.aspect) ? body.aspect : (modelRaw === 'nano_banana_2' || modelRaw === 'nano_banana_pro_2_1' ? 'auto' : '1:1')
    if (RESOLUTION_MODELS.has(modelRaw)) {
      upstreamBody.resolution =
        typeof body.resolution === 'string' && RESOLUTION_ENUM.has(body.resolution) ? body.resolution : '1K'
    }
  } else {
    upstreamBody.image_size =
      typeof body.image_size === 'string' && IMAGE_SIZE_ENUM.has(body.image_size) ? body.image_size : 'landscape_4_3'
  }

  // `references` (nama lama klien) juga diterima, dipetakan ke dokumentasi:
  // upstream resmi memakai `images` (alias `refs`) — BUKAN `reference_images`.
  const rawRefs = Array.isArray(body.reference_images) ? body.reference_images : Array.isArray(body.references) ? body.references : Array.isArray(body.images) ? body.images : Array.isArray(body.refs) ? body.refs : []
  const refs: string[] = []
  for (const ref of rawRefs) {
    if (refs.length >= 10) break
    if (typeof ref !== 'string' || !ref) continue
    const isDataUri = /^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\r\n]+$/i.test(ref) && ref.length <= 15_000_000
    const isHttps = /^https:\/\/\S+$/i.test(ref) && ref.length <= 4096
    if (isDataUri || isHttps) refs.push(ref)
  }
  // Upstream /api/v1/image MENOLAK referensi URL https — live 21 Des 2026:
  // "Reference must be a PNG, JPG or WEBP image (data URI)." Klien GPT
  // mengirim URL CDN (upload dulu supaya payload kecil), jadi relay yang
  // mengunduhnya di server lalu meneruskan data URI. Gagal unduh/format =
  // 400 jelas di relay, bukan error mentah dari upstream.
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!
    if (ref.startsWith('data:')) continue
    let host = ''
    try { host = new URL(ref).hostname.toLowerCase() } catch { host = '' }
    if (!host || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[::1\]|::1)$/i.test(host)) {
      return res.status(400).json({ ok: false, error: 'Referensi gambar tidak valid (URL host lokal tidak diizinkan).' })
    }
    try {
      const r = await fetch(ref, { signal: AbortSignal.timeout(20_000), redirect: 'follow' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length === 0 || buf.length > 12_000_000) throw new Error('ukuran tidak valid')
      const sniffed = buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
        ? 'image/png'
        : buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
          ? 'image/jpeg'
          : buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP'
            ? 'image/webp'
            : ''
      const ct = (r.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase()
      const mime = sniffed || (['image/png', 'image/jpeg', 'image/webp'].includes(ct) ? ct : '')
      if (!mime) throw new Error('format bukan PNG/JPG/WEBP')
      refs[i] = `data:${mime};base64,${buf.toString('base64')}`
    } catch (e) {
      return res.status(400).json({ ok: false, error: `Referensi gambar gagal dimuat dari URL-nya (${e instanceof Error ? e.message : 'gagal'}) — unggah ulang gambarnya lalu coba lagi.` })
    }
  }
  if (refs.length) {
    // Semua alias dikirim: live GPT Image 2.5 pernah mengabaikan referensi
    // bila hanya satu nama field yang dipakai (hasil text-to-image).
    upstreamBody.images = refs
    upstreamBody.refs = refs
    upstreamBody.reference_images = refs
    upstreamBody.references = refs
  }

  console.log(`[nexabot-local] POST /api/v1/image (model: ${modelRaw}, refs: ${refs.length})`)

  // Sinkron: tidak ada job_id; respons berisi url akhir.
  const hasil = await relayUpstream(res, 'image', `${NEXABOT_BASE}/api/v1/image`, {
    method: 'POST',
    headers: {
      ...auth.headers,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(upstreamBody),
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, accountId: auth.accountId, cadangan: auth.cadangan })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'image',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential:
        auth.kredensialKlien && hasil.credential === auth.credential
          ? auth.kredensialKlien
          : hasil.credential,
    })
  }
})

// ── Poll status GPT Image (read-only) ──
// Sama dengan /job/:id tapi ke endpoint gpt-image; memakai aksi 'job' supaya
// kebijakan retry-nya identik (2×, 25s — klien punya backoff sendiri).
router.get('/gpt-image/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'Missing job id' })
  }

  const idPath = encodeURIComponent(String(jobId))
  console.log(`[nexabot-local] GET /api/v1/gpt-image/${idPath}`)
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/gpt-image/${idPath}`, {
    method: 'GET',
    headers: {
      ...auth.headers,
      'Accept': 'application/json',
    },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  // Job gambar yang sudah selesai tetap diingat: unduhannya justru terjadi setelah
  // job berstatus selesai. Afinitas hanya dibuang kalau job memang tidak ada.
  // Lane GPT Image diklaim saat submit: poll terminal/404 membebaskannya,
  // poll hidup meng-heartbeat-nya.
  if (hasil && hasil.status === 404) {
    selesaiLane(jobId)
    lupakanAkunJob(jobId)
  } else if (hasil && hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) selesaiLane(jobId)
    else sentuhLane(jobId)
  }
})

// ── Download hasil GPT Image (menyuntikkan kredensial) ──
// Uji nyata membuktikan images[].url berupa path RELATIF di origin nexabot.id
// yang MENGHARUSKAN auth (tanpa kredensial -> 401). Tag <img> galeri tidak bisa
// mengirim header, jadi lib klien mengalihkan URL hasil ke rute ini.
router.get('/gpt-image/:id/download', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'Missing job id' })
  }

  const idPath = encodeURIComponent(String(jobId))
  const index = typeof req.query.index === 'string' && req.query.index ? encodeURIComponent(req.query.index) : '0'
  const wantAttachment = req.query.download !== undefined

  try {
    console.log(`[nexabot-local] GET /api/v1/gpt-image/${idPath}/download?index=${index}`)
    const { response: upstreamRes } = await fetchNexabotUpstream(
      `${NEXABOT_BASE}/api/v1/gpt-image/${idPath}/download?index=${index}`,
      {
        method: 'GET',
        headers: { ...auth.headers, 'Accept': 'image/*, application/json' },
        redirect: 'follow',
      },
      { action: 'download' },
    )

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => '')
      console.log(`[nexabot-local] gpt-image download ${upstreamRes.status}: ${errText.slice(0, 200)}`)
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(JSON.stringify({ ok: false, error: `Download gagal: HTTP ${upstreamRes.status}` }))
      return
    }

    selesaiLane(jobId)
    const contentType = upstreamRes.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const text = await upstreamRes.text()
      console.log(`[nexabot-local] gpt-image download json: ${text.slice(0, 300)}`)
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(text)
      return
    }

    const headers: Record<string, string> = {
      'Content-Type': contentType || 'image/png',
      'Access-Control-Allow-Origin': '*',
    }
    // Inline untuk <img>; ?download=1 mengikuti konvensi halaman web nexabot.id.
    if (wantAttachment) headers['Content-Disposition'] = `attachment; filename="nexabot-gpt-image-${idPath}.png"`
    const len = upstreamRes.headers.get('content-length')
    if (len) headers['Content-Length'] = len

    res.writeHead(200, headers)
    const reader = upstreamRes.body?.getReader()
    if (reader) {
      while (!res.destroyed && !res.writableEnded) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(value)
      }
    }
    res.end()
  } catch (err: any) {
    const cause = nexabotErrorCause(err)
    console.error(`[nexabot-local] gpt-image download error:`, err.message, cause ? `(cause: ${cause})` : '')
    if (res.headersSent) {
      gagalSetelahHeader(res)
      return
    }
    const upstream = err instanceof NexabotUpstreamError ? err : null
    res.status(upstream?.timeout ? 504 : 502).json({
      ok: false,
      error: upstream ? `${upstream.message} — ${nexabotErrorAdvice('download')}` : err.message,
    })
  }
})

// ── Poll job status ──
router.get('/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'Missing job id' })
  }

  console.log(`[nexabot-local] GET /api/v1/jobs/${jobId}`)
  // Poll status bersifat read-only → aman diulang; satu hiccup gateway tidak
  // lagi terlihat oleh klien sebagai "job hilang".
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/jobs/${jobId}`, {
    method: 'GET',
    headers: {
      ...auth.headers,
      'Accept': 'application/json',
    },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })

  // Kunci lane hanya selama job hidup. Poll yang melaporkan selesai/gagal
  // melepasnya supaya member berikutnya langsung boleh submit.
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      // Lane dilepas supaya member berikutnya boleh submit; afinitas akun TETAP
      // disimpan karena unduh/simpan hasil terjadi setelah titik ini.
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job ${jobId} selesai — kunci lane dilepas`)
      if (isNexabotJobFailedText(hasil.text)) refundTiketJobGagal(jobId)
    } else {
      sentuhLane(jobId)
    }
  }
})

// ── Download result ──
/**
 * Pesan error dari body upstream (JSON `{ok:false,error}`), diberi petunjuk
 * singkat untuk status yang sering muncul dan membingungkan.
 *
 * Kenapa perlu: upstream memakai 409 untuk "hasil belum siap" (job masih
 * queued/processing) dan 410 untuk "file sudah kedaluwarsa" (dihapus 30 menit
 * setelah selesai). Tanpa pesan aslinya, user hanya melihat "Download gagal:
 * HTTP 410" dan mengira videonya hilang — padahal solusinya jelas (tunggu /
 * generate ulang).
 */
function pesanErrorUpstream(errText: string, status: number): string | null {
  let pesan: string | null = null
  try {
    const data = JSON.parse(errText)
    if (data && typeof data.error === 'string' && data.error.trim()) pesan = data.error.trim()
  } catch {
    // Body bukan JSON — pakai pesan generis di bawah.
  }
  if (status === 409) {
    return `${pesan || 'Hasil belum siap'} — tunggu job selesai (status done) lalu unduh lagi.`
  }
  if (status === 410) {
    return `${pesan || 'File hasil sudah kedaluwarsa'} — file dihapus otomatis 30 menit setelah selesai, jadi generate ulang.`
  }
  if (status === 404) {
    return pesan || 'Job tidak ditemukan (atau record sudah dihapus setelah melewati TTL).'
  }
  return pesan
}

/**
 * Teruskan unduhan hasil upstream ke klien (streaming).
 *
 * Dipakai rute video biasa (`/download/:id`) — bentuk responsnya bisa JSON error
 * atau biner file, dan job yang berhasil diunduh berarti lane akun boleh lepas.
 */
async function streamHasilJob(
  res: Response,
  jobId: string,
  upstreamUrl: string,
  filename: string,
  authHeaders: Record<string, string>,
): Promise<void> {
  try {
    console.log(`[nexabot-local] GET ${upstreamUrl}`)
    const { response: upstreamRes } = await fetchNexabotUpstream(upstreamUrl, {
      method: 'GET',
      headers: { ...authHeaders, 'Accept': 'application/json' },
      redirect: 'follow',
    }, { action: 'download' })

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => '')
      console.log(`[nexabot-local] download ${upstreamRes.status}: ${errText.slice(0, 200)}`)
      if (upstreamRes.status === 404) {
        if (selesaiLane(jobId)) {
          console.log(`[nexabot-local] job ${jobId} tidak ada (404) — kunci lane dilepas`)
        }
        lupakanAkunJob(jobId)
      }
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      })
      // Pesan upstream diteruskan apa adanya (error 409 = hasil belum siap,
      // 410 = file kedaluwarsa) — pesan generik bikin user mengira job-nya
      // hilang, padahal statusnya cuma belum 'done' atau TTL-nya habis.
      res.end(JSON.stringify({
        ok: false,
        error: pesanErrorUpstream(errText, upstreamRes.status) ?? `Download gagal: HTTP ${upstreamRes.status}`,
      }))
      return
    }

    // Hasil bisa diunduh = job sudah pasti berhenti menahan akun upstream.
    // Afinitas tetap disimpan: klien masih bisa meminta unduhan ulang.
    if (selesaiLane(jobId)) console.log(`[nexabot-local] unduhan ${jobId} sukses — kunci lane dilepas`)

    // Check if response is JSON (error) or binary (file)
    const contentType = upstreamRes.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const text = await upstreamRes.text()
      console.log(`[nexabot-local] download json: ${text.slice(0, 300)}`)
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(text)
      return
    }

    // Stream binary response
    const finalUrl = upstreamRes.url || upstreamUrl
    console.log(`[nexabot-local] download redirect final: ${finalUrl}`)

    res.writeHead(200, {
      'Content-Type': contentType || 'video/mp4',
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': `attachment; filename="${filename}"`,
    })

    const reader = upstreamRes.body?.getReader()
    if (reader) {
      while (!res.destroyed && !res.writableEnded) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(value)
      }
    }
    res.end()
  } catch (err: any) {
    const cause = nexabotErrorCause(err)
    console.error(`[nexabot-local] download error:`, err.message, cause ? `(cause: ${cause})` : '')
    if (res.headersSent) {
      gagalSetelahHeader(res)
      return
    }
    const upstream = err instanceof NexabotUpstreamError ? err : null
    res.status(upstream?.timeout ? 504 : 502).json({
      ok: false,
      error: upstream ? `${upstream.message} — ${nexabotErrorAdvice('download')}` : err.message,
    })
  }
}

router.get('/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'Missing job id' })
  }

  console.log(`[nexabot-local] GET /api/v1/jobs/${jobId}/download`)
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/jobs/${jobId}/download`, `nexabot-${jobId}.mp4`, auth.headers)
})


// ── Simpan hasil permanen (sisi server) ──
/**
 * Unduh hasil job LANGSUNG di server lalu simpan ke R2/disk, balas URL permanen.
 *
 * Kenapa bukan lewat browser: dulu klien mengunduh seluruh file ke browser
 * (blob:) lalu mengunggahnya kembali ke /r2-upload. Dua kali lintas koneksi
 * member — untuk WAV/video besar ini yang bikin tahap "simpan ke CDN" makan
 * menit-menitan. Di sini file cuma sekali lewat: ARKX Nxbot → VPS → storage.
 *
 * Proses ini berjalan sebagai job latar (lihat simpanHasilJob di bawah):
 * unduh + pembersihan watermark + simpan bisa makan menit-menitan, dan
 * request HTTP sinkron selama itu diputus Cloudflare sebagai HTTP 524
 * (insiden 27 Des 2026, video Omni 15 detik gagal simpan di 186 detik).
 * Fungsi ini karena itu mengembalikan {status, body}, bukan menulis `res`.
 * `req` di sini snapshot (body/user/host) — kredensial upstream diteruskan
 * terpisah lewat `auth` dan tidak disimpan di registry job.
 */
async function prosesSimpanHasilJob(
  req: AuthRequest,
  auth: ResolvedUpstreamAuth,
  userId: number,
  jobId: string,
  upstreamUrl: string,
  opts: { kunciSaja?: boolean; cookieSaja?: boolean; pembersih?: 'standar' | 'tidak' } = {},
  onStage: (stage: string) => void = () => {},
): Promise<HasilJobSimpan> {
  if (!takeUploadSlot(userId)) {
    return { status: 429, body: { ok: false, error: 'Terlalu banyak penyimpanan — coba lagi beberapa menit lagi' } }
  }

  const tMulaiSimpan = Date.now()
  let tUnduhSelesai = tMulaiSimpan
  let tBersihSelesai = tMulaiSimpan
  let tRasioSelesai = tMulaiSimpan
  let potonganUnduh = 0
  let bytesUnduhan = 0
  // Cache unduhan per job di disk: job upstream satu kali unduh /
  // kedaluwarsa cepat — restart deploy di tengah pembersihan membuat
  // klien mendaftar ulang simpan, dan unduhan kedua dijawab 404
  // "Job tidak ditemukan" padahal video sudah pernah terunduh
  // (tes nyata 27 Des 2026). Cache membuat daftar ulang memakai
  // buffer yang sama; dihapus sesudah simpan CDN berhasil.
  const cacheUnduhFile = path.join(
    process.env.TMPDIR || '/tmp',
    `arkx-save-cache-${createHash('sha256').update(`${jobId}|${upstreamUrl}`).digest('hex').slice(0, 32)}.bin`,
  )
  try {
    onStage('unduh')
    console.log(`[nexabot-local] POST save ${jobId} → unduh & simpan di server`)
    let bufferCache: Buffer | null = null
    try {
      const st = fs.statSync(cacheUnduhFile)
      if (Date.now() - st.mtimeMs < 2 * 60 * 60 * 1000 && st.size > 0) {
        bufferCache = fs.readFileSync(cacheUnduhFile)
        console.log(`[nexabot-local] save ${jobId} memakai cache unduhan ${(st.size / 1048576).toFixed(1)} MB (daftar ulang sesudah restart)`)
      }
    } catch { /* belum ada cache */ }
    // Unduh Range paralel bila upstream mendukung (satu koneksi dari
    // upstream sering jadi bottleneck tahap simpan); gagal/kecil/tidak
    // didukung -> unduhan penuh jalur lama di bawah.
    let bufferParalel: Buffer | null = bufferCache
    let upstreamRes: Awaited<ReturnType<typeof fetch>> | null = null
    if (!bufferCache) try {
      const hasilUnduh = await unduhParalelBilaBisa({
        maksBytes: MAX_UPLOAD_BYTES,
        fetchRange: async (awal, akhir) => {
          const { response } = await fetchNexabotUpstream(upstreamUrl, {
            method: 'GET',
            headers: { ...auth.headers, 'Accept': '*/*', 'Range': `bytes=${awal}-${akhir}` },
            redirect: 'follow',
          }, { action: 'download' })
          return response
        },
      })
      bufferParalel = hasilUnduh.buffer
      upstreamRes = hasilUnduh.response
      potonganUnduh = hasilUnduh.potongan
    } catch { /* probe gagal: unduhan penuh jalur lama */ }
    if (!bufferParalel && !upstreamRes) {
      const { response } = await fetchNexabotUpstream(upstreamUrl, {
        method: 'GET',
        headers: { ...auth.headers, 'Accept': '*/*' },
        redirect: 'follow',
      }, { action: 'download' })
      upstreamRes = response
    }
    if (bufferParalel) {
      bytesUnduhan = bufferParalel.length
      tUnduhSelesai = Date.now()
      console.log(`[nexabot-local] save ${jobId} unduh paralel ${potonganUnduh} potongan ${(bytesUnduhan / 1048576).toFixed(1)} MB dalam ${tUnduhSelesai - tMulaiSimpan}ms`)
    } else if (!upstreamRes) {
      throw new Error('ARKX Nxbot tidak mengirim data')
    }

    if (!bufferParalel && upstreamRes && !upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => '')
      if (upstreamRes.status === 404) {
        if (selesaiLane(jobId)) {
          console.log(`[nexabot-local] job ${jobId} tidak ada (404) — kunci lane dilepas`)
        }
        lupakanAkunJob(jobId)
      }
      // Body HTML (halaman error Cloudflare upstream) jangan diteruskan
      // mentah ke klien — ringkas jadi penanda saja.
      const ringkas = errText.trim().startsWith('<') ? '(respons HTML upstream)' : errText.slice(0, 200)
      return {
        status: upstreamRes.status === 404 ? 404 : 502,
        body: {
          ok: false,
          error: `ARKX Nxbot menolak unduhan: HTTP ${upstreamRes.status} ${ringkas}`,
        },
      }
    }

    const contentType = upstreamRes?.headers.get('content-type') || ''
    if (!bufferParalel && upstreamRes && contentType.includes('application/json')) {
      const errText = await upstreamRes.text().catch(() => '')
      const ringkas = errText.trim().startsWith('<') ? '(respons HTML upstream)' : errText.slice(0, 200)
      return { status: 502, body: { ok: false, error: `ARKX Nxbot tidak mengirim file: ${ringkas}` } }
    }

    // Gerbang klaim awal; tipe simpan final dari magic bytes di bawah.
    resolveMediaType(contentType, String(req.body?.filename || ''))
    let bufferUnduhan: Buffer
    if (bufferParalel) {
      bufferUnduhan = bufferParalel
    } else {
      if (!upstreamRes?.body) throw new Error('ARKX Nxbot tidak mengirim data')
      const reader = upstreamRes.body.getReader()
      const chunks: Buffer[] = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_UPLOAD_BYTES) {
          await reader.cancel().catch(() => {})
          return { status: 413, body: { ok: false, error: 'Hasil terlalu besar untuk disimpan (maks 200 MB)' } }
        }
        chunks.push(Buffer.from(value))
      }
      if (total === 0) return { status: 502, body: { ok: false, error: 'Hasil kosong' } }
      bytesUnduhan = total
      tUnduhSelesai = Date.now()
      bufferUnduhan = Buffer.concat(chunks)
    }

    // Magic bytes: Content-Type upstream tidak dipercaya untuk penyimpanan
    // permanen (halaman error HTML berlabel video/mp4 tidak boleh tersimpan
    // sebagai .mp4). Tipe kanonis dari isi file.
    if (!bufferCache) {
      try { fs.writeFileSync(cacheUnduhFile, bufferUnduhan) } catch { /* cache gagal tidak menggagalkan simpan */ }
    }
    const sniffedHasil = sniffMediaType(bufferUnduhan)
    if (!sniffedHasil) {
      return { status: 502, body: { ok: false, error: 'Hasil upstream bukan media yang dikenal' } }
    }

    // Hasil video Omni Flash 1.2 dibersihkan dari watermark SEBELUM
    // disimpan permanen — remover khusus Gemini (geminiKhusus).
    // Non-video (musik/gambar) dilewati apa adanya oleh cleanVideoIfVideo.
    // Khusus Affiliate Automation (affiliate-auto-*): GERBANG KERAS
    // samakan bulk/Animasi/Drama Cina — hanya exact terverifikasi frame
    // yang boleh disimpan; gagal/blur/sisa = 502 tanpa storeMedia, cache
    // unduhan dipertahankan, klien mengulang finishing job yang sama
    // (POST /save ulang) tanpa potong/submit baru.
    let bufferHasil: Buffer = bufferUnduhan
    let extHasil = sniffedHasil.ext
    let mimeHasil = sniffedHasil.mimeType
    // Kebijakan watermark (ditegaskan pemilik 27 Des 2026): yang
    // ber-watermark HANYA Omni Flash 1.2 provider ARKX Nxbot (route
    // /save standar). Model lain — Veo, NexaVids 2.0/ARKXVids, HappyWAN,
    // Seedance, premium-web — bersih dari upstream: simpan langsung
    // apa adanya, tanpa pembersihan di server maupun browser.
    // via 'tidak-perlu' membedakan ini dari pembersih yang gagal,
    // supaya klien tidak membersihkan ulang di browser.
    let watermark: { applied: boolean; via: string; terverifikasi?: boolean; peringatan?: string } =
      opts.pembersih === 'tidak' ? { applied: false, via: 'tidak-perlu' } : { applied: false, via: 'none' }
    onStage(opts.pembersih === 'tidak' ? 'proses-hasil' : 'bersih-watermark')
    if (opts.pembersih !== 'tidak') try {
        // Hasil Affiliate Automation (nama file affiliate-auto-*, jalur
        // Omni) sekalian dinormalisasi volumenya supaya narasi
        // voiceover jelas terdengar.
        const hasilAffiliate = String(req.body?.filename || '').startsWith('affiliate-auto-')
        // SEMUA hasil Omni Flash 1.2 (ImageToVideo, Affiliate satuan,
        // fitur lain yang menyimpan lewat /save) memakai remover khusus
        // Gemini: sampling rapat, exact+contour per frame, katalog
        // paksa bila deteksi miss, lintasan ulang sisa>=1, verifikasi
        // akhir rapat. Seam/blur/sisa = terverifikasi:false+peringatan,
        // bukan klaim bersih.
        const bersih = await cleanVideoIfVideo(bufferHasil, sniffedHasil.mimeType, sniffedHasil.ext, {
          normalisasiAudio: hasilAffiliate,
          bergerak: true,
          geminiKhusus: true,
        })
      watermark = {
        applied: bersih.applied,
        via: bersih.via,
        ...(bersih.terverifikasi !== undefined ? { terverifikasi: bersih.terverifikasi } : {}),
        ...(bersih.peringatan ? { peringatan: bersih.peringatan } : {}),
      }
      if (bersih.applied) {
        bufferHasil = bersih.buffer
        extHasil = 'mp4'
        mimeHasil = 'video/mp4'
      }
      console.log(
        `[nexabot-local] save ${jobId} watermark: ${bersih.via}` +
        (!bersih.applied
          ? ` (tidak dibersihkan${bersih.reason ? `: ${String(bersih.reason).slice(0, 120)}` : ''})`
          : bersih.terverifikasi === false
            ? ` (BELUM terverifikasi bersih${bersih.reason ? `: ${String(bersih.reason).slice(0, 120)}` : ''} — peringatan diteruskan ke UI)`
            : bersih.terverifikasi === true ? ' (terverifikasi bersih, verifikasi rapat 0 sisa)' : ''),
      )
    } catch (e: any) {
      console.warn(`[nexabot-local] save ${jobId} pembersih watermark gagal:`, e?.message || e)
      watermark = { applied: false, via: 'none', terverifikasi: false }
    }

    if (
      opts.pembersih !== 'tidak' &&
      String(req.body?.filename || '').startsWith('affiliate-auto-') &&
      String(sniffedHasil.mimeType).startsWith('video/') &&
      !watermarkExactTerverifikasi(watermark)
    ) {
      console.warn(
        `[nexabot-local] save ${jobId} GERBANG watermark affiliate: via=${watermark.via} applied=${watermark.applied} ` +
        `terverifikasi=${String(watermark.terverifikasi)} — video berwatermark TIDAK disimpan, retry finishing job sama`,
      )
      return {
        status: 502,
        body: {
          ok: false,
          error: 'Watermark video Affiliate belum berhasil dibersihkan terverifikasi exact, jadi video berwatermark tidak disimpan. Coba simpan lagi — finishing job yang sama diulang tanpa potong saldo/submit baru.',
          watermark,
          watermark_gate: true,
        },
      }
    }

    tBersihSelesai = Date.now()
    // Narasi Affiliate Automation (jalur satuan): klien mengirim teks
    // script+CTA + gaya campaign. Berorang: dialog audio native Omni 1.2
    // dipertahankan apa adanya (tanpa TTS overlay/ducking, lip-sync
    // sinkron; tanpa TTS sama sekali). POV: voiceover native Omni. Hanya hasil affiliate (affiliate-auto-*) + teks wajar;
    // gagal narasi tidak menggagalkan simpan, status dilaporkan ke klien.
    let narasi: { applied: boolean; sumber?: string; reason?: string; anomali?: boolean; tiketRetry?: number } | undefined
    const teksNarasi = typeof req.body?.narasi === 'string' ? req.body.narasi.trim().slice(0, 600) : ''
    const gayaNarasi = typeof req.body?.narasiStyle === 'string' ? req.body.narasiStyle.trim().slice(0, 80) : ''
    if (teksNarasi && String(req.body?.filename || '').startsWith('affiliate-auto-') && String(mimeHasil).startsWith('video/')) {
      const hasilNarasi = await jaminNarasiAffiliate(bufferHasil, { userId, script: teksNarasi, style: gayaNarasi, audioMode: typeof req.body?.narasiAudioMode === 'string' ? req.body.narasiAudioMode : undefined })
      narasi = {
        applied: hasilNarasi.applied, sumber: hasilNarasi.sumber,
        ...(hasilNarasi.reason ? { reason: hasilNarasi.reason } : {}),
        ...(hasilNarasi.anomali ? { anomali: true } : {}),
      }
      // Anomali terbukti: terbitkan tiket generate ulang gratis sekali
      // (idempoten per job) supaya klien bisa submit pengganti tanpa
      // potong saldo lagi dan tanpa TTS.
      if (hasilNarasi.anomali && String(req.body?.narasiAudioMode || '') !== 'sinematik') {
        const tiketRetry = terbitkanTiketRetryAffiliate(userId, jobId, typeof req.body?.narasiModel === 'string' ? req.body.narasiModel : undefined)
        if (tiketRetry) narasi.tiketRetry = tiketRetry
      }
      if (hasilNarasi.applied) { // buffer finishing dipakai apa pun sumbernya (potong frame hanger)
        bufferHasil = hasilNarasi.buffer
        extHasil = 'mp4'
        mimeHasil = 'video/mp4'
      }
      console.log(
        `[nexabot-local] save ${jobId} narasi affiliate (${gayaNarasi || 'tanpa gaya'}): ` +
        (!hasilNarasi.applied
          ? `TIDAK tertangani (${hasilNarasi.reason || 'tanpa keterangan'})`
          : hasilNarasi.sumber === 'omni'
            ? `dialog asli Omni dipertahankan${hasilNarasi.reason ? ` (${hasilNarasi.reason})` : ''}`
            : hasilNarasi.sumber === 'tts-fallback'
              ? `fallback TTS overlay (${hasilNarasi.reason || 'audio asli nyaris bisu'})`
              : 'voiceover POV native Omni dipertahankan'),
      )
    }

    // Jaminan rasio hasil: upstream premium kadang mengabaikan
    // aspect_ratio dan mengikuti rasio media sumber. Klien mengirim
    // aspect_ratio pilihannya saat menyimpan; hasil yang melenceng
    // di-center-crop + scale ke rasio itu di sini (video & gambar).
    const rasioDiminta = typeof req.body?.aspect_ratio === 'string' ? req.body.aspect_ratio.trim() : ''
    if (['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'].includes(rasioDiminta)) {
      const jenisHasil = String(mimeHasil).startsWith('video/')
        ? 'video'
        : String(mimeHasil).startsWith('image/')
          ? 'image'
          : null
      if (jenisHasil) {
        const normal = await normalisasiHasilKeRasio(bufferHasil, rasioDiminta, jenisHasil)
        if (normal.applied) {
          console.log(`[nexabot-local] save ${jobId} rasio hasil dinormalisasi ${normal.dari} -> ${normal.ke} (diminta ${rasioDiminta})`)
          bufferHasil = normal.buffer
          if (jenisHasil === 'video') { extHasil = 'mp4'; mimeHasil = 'video/mp4' }
          else { extHasil = 'jpg'; mimeHasil = 'image/jpeg' }
        }
      }
    }

    tRasioSelesai = Date.now()
    onStage('simpan-cdn')
    const stored = await storeMedia(bufferHasil, { ext: extHasil, mimeType: mimeHasil })
    try { fs.rmSync(cacheUnduhFile, { force: true }) } catch { /* abaikan */ }
    const tSimpanSelesai = Date.now()
    const timingMs = {
      unduh: tUnduhSelesai - tMulaiSimpan,
      bersih: tBersihSelesai - tUnduhSelesai,
      narasi_rasio: tRasioSelesai - tBersihSelesai,
      simpan_cdn: tSimpanSelesai - tRasioSelesai,
      total: tSimpanSelesai - tMulaiSimpan,
      potongan_unduh: potonganUnduh,
      bytes_unduhan: bytesUnduhan,
    }
    console.log(`[nexabot-local] save ${jobId} timing unduh=${timingMs.unduh}ms bersih=${timingMs.bersih}ms narasi/rasio=${timingMs.narasi_rasio}ms cdn=${timingMs.simpan_cdn}ms total=${timingMs.total}ms`)
    const url = stored.cdnUrl || diskPublicUrl(req, stored.key)
    try {
      const u = db.prepare('SELECT id, cost FROM nexabot_usage WHERE batch_id = ? ORDER BY id DESC LIMIT 1').get(jobId) as { id: number; cost: number } | undefined
      alertGenerateBerhasil({
        userId,
        trxId: u ? `AM-${u.id}` : `AM-${jobId.slice(0, 8).toUpperCase()}`,
        model: upstreamUrl.includes('/nexavids/') ? 'NexaVids 2.0 (ARKX Nxbot)' : upstreamUrl.includes('/veo/') ? 'Veo (ARKX Nxbot)' : 'Omni Flash (ARKX Nxbot)',
        hargaLabel: u ? (u.cost > 0 ? `Rp ${u.cost.toLocaleString('id-ID')}` : 'Paket Unlimited (Rp0)') : 'Sesuai saldo/paket',
      })
    } catch { /* notifikasi tidak boleh menggagalkan simpan */ }
    simpanHasilPremiumBeta(jobId, url)
    if (selesaiLane(jobId)) console.log(`[nexabot-local] simpan ${jobId} sukses — kunci lane dilepas`)
    console.log(`[nexabot-local] save ${jobId} → ${stored.storage} ${(bufferHasil.length / 1024 / 1024).toFixed(1)} MB`)
    return { status: 200, body: { ok: true, url, key: stored.key, storage: stored.storage, bytes: bufferHasil.length, watermark, timing_ms: timingMs, ...(narasi ? { narasi } : {}) } }
  } catch (err: any) {
    const cause = nexabotErrorCause(err)
    console.error(`[nexabot-local] save error:`, err.message, cause ? `(cause: ${cause})` : '')
    return { status: 502, body: { ok: false, error: err.message || 'Simpan hasil gagal' } }
  }
}

/**
 * Pintu masuk semua route simpan (`/save`, `/veo/save`, dst): validasi
 * sinkron (login, kepemilikan job, kredensial), lalu daftarkan proses berat
 * sebagai job latar dan jawab 202 seketika. Klien polling
 * GET /save-status/:saveId. POST ulang dengan parameter sama idempoten —
 * job yang sama dikembalikan, dan hasil yang sudah selesai langsung
 * dijawab seperti respons sinkron lama.
 */
async function simpanHasilJob(
  req: AuthRequest,
  res: Response,
  jobId: string,
  upstreamUrl: string,
  opts: { kunciSaja?: boolean; cookieSaja?: boolean; pembersih?: 'standar' | 'tidak' } = {},
): Promise<Response | void> {
  const userId = req.user?.id
  if (!userId) {
    return res.status(401).json({ ok: false, error: 'Login dulu untuk menyimpan hasil.' })
  }
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'Missing job id' })
  }
  const auth = resolveUpstreamAuth(req, { bacaSaja: true, jobId, kunciSaja: opts.kunciSaja, cookieSaja: opts.cookieSaja })
  if (!jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key / X-Nexabot-Cookie header' })
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const kunciIdempoten = createHash('sha256')
    .update(JSON.stringify([
      userId,
      upstreamUrl,
      body.filename ?? null,
      body.narasi ?? null,
      body.narasiStyle ?? null,
      body.narasiAudioMode ?? null,
      body.narasiModel ?? null,
      body.aspect_ratio ?? null,
      opts.pembersih ?? 'standar',
      !!opts.kunciSaja,
      !!opts.cookieSaja,
    ]))
    .digest('hex')

  // Snapshot minimal untuk job latar: body + identitas + host publik.
  // Header kredensial (Authorization/cookie/API key) TIDAK ikut disimpan.
  const snapshotReq = {
    body: { ...body },
    user: req.user,
    secure: req.secure,
    headers: {
      host: req.headers.host,
      'x-forwarded-host': req.headers['x-forwarded-host'],
      'x-forwarded-proto': req.headers['x-forwarded-proto'],
    },
  } as unknown as AuthRequest

  let job: ReturnType<typeof nexabotSaveJobs.start>['job']
  let created: boolean
  try {
    ;({ job, created } = nexabotSaveJobs.start({
      key: kunciIdempoten,
      userId,
      run: () => prosesSimpanHasilJob(snapshotReq, auth, userId, jobId, upstreamUrl, opts, (stage) => nexabotSaveJobs.setStageByKey(kunciIdempoten, stage)),
    }))
  } catch (err: any) {
    return res.status(429).json({ ok: false, error: err?.message || 'Antrean simpan hasil sedang penuh' })
  }
  if (job.status === 'done' && job.result) {
    return res.status(job.result.status).json(job.result.body)
  }
  console.log(
    `[nexabot-local] save ${jobId} ${created ? 'didaftarkan' : 'sudah berjalan'} sebagai job latar ${job.id} (${job.status})`,
  )
  return res.status(202).json({
    ok: true,
    processing: true,
    save_id: job.id,
    save_status: job.status,
  })
}

// Status job simpan latar. Terikat pemilik; 404 berarti job tidak ada
// (mis. server restart di tengah pembersihan) — klien mendaftar ulang.
router.get('/save-status/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) {
    return res.status(401).json({ ok: false, error: 'Login dulu untuk menyimpan hasil.' })
  }
  const job = nexabotSaveJobs.get(String(req.params.id || ''), userId)
  if (!job) {
    return res.status(404).json({
      ok: false,
      code: 'save_job_not_found',
      error: 'Job simpan tidak ditemukan (server mungkin restart) — simpan diulang otomatis',
    })
  }
  if (job.status === 'queued' || job.status === 'running') {
    return res.status(200).json({
      ok: true,
      processing: true,
      save_id: job.id,
      save_status: job.status,
      stage: job.stage || (job.status === 'queued' ? 'antre' : 'proses'),
      created_at: job.createdAt,
      updated_at: job.updatedAt,
    })
  }
  const hasil = job.result ?? { status: 502, body: { ok: false, error: 'Simpan hasil gagal' } }
  return res.status(hasil.status).json({
    ...hasil.body,
    save_id: job.id,
    save_status: job.status,
  })
})

router.post('/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/jobs/${jobId}/download`)
})

// ── Veo 3.1 (endpoint khusus /api/v1/veo, docs 11 Nov 2026) ──
// Mode t2v/i2v (1-3 gambar), durasi 4/6/8 detik, rasio 16:9/9:16, audio
// native. Biaya upstream 0,05 kredit atau gratis dengan paket Veo Unlimited;
// harga member Rp100/generate (shared/pricing.ts). Docs menyebut API key;
// pool server yang cookie-only tetap dicoba lewat sesinya (lihat veoAuth).
/**
 * Kredensial untuk Veo 3.1: API key didahulukan (kontrak docs), tetapi akun
 * server yang hanya punya sesi cookie tetap dicoba lewat sesi itu — pool
 * operator umumnya cookie-only (Omni jalan lewat sesi), dan memaksa
 * kunciSaja membuat semua akun terlihat "sibuk" padahal tidak ada API key.
 */
function veoAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  const adaKunci = serverAccounts().some((a) => !!a.apiKey)
  const kunciKlien = typeof req.headers['x-api-key'] === 'string' && req.headers['x-api-key'].trim()
  return resolveUpstreamAuth(req, { ...opts, kunciSaja: adaKunci || !!kunciKlien })
}

router.post('/veo', async (req: Request, res: Response) => {
  const body = req.body ?? {}
  const mode = body.mode
  if (mode !== 't2v' && mode !== 'i2v') {
    return res.status(400).json({ ok: false, error: 'Mode Veo 3.1 harus t2v atau i2v.' })
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt || prompt.length > 1500) {
    return res.status(400).json({ ok: false, error: 'Prompt Veo 3.1 wajib diisi, maks 1500 karakter.' })
  }
  const duration = body.duration === undefined ? 8 : Number(body.duration)
  if (![4, 6, 8].includes(duration)) {
    return res.status(400).json({ ok: false, error: 'Durasi Veo 3.1 harus 4, 6, atau 8 detik.' })
  }
  const ratio = body.ratio === undefined ? 1 : Number(body.ratio)
  if (![1, 2].includes(ratio)) {
    return res.status(400).json({ ok: false, error: 'Rasio Veo 3.1 harus 1 (16:9) atau 2 (9:16).' })
  }
  const media = Array.isArray(body.media) ? body.media : []
  if (mode === 'i2v' && (media.length < 1 || media.length > 3)) {
    return res.status(400).json({ ok: false, error: 'Veo 3.1 i2v butuh 1-3 gambar referensi.' })
  }

  const auth = veoAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Veo 3.1 butuh API key ARKX Nxbot (sesi cookie tidak diterima).' })
  }
  const tiket = tiketServer(req, auth, 'submit', `veo_${mode}`)
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const upstreamBody: Record<string, any> = { mode, prompt, duration, ratio }
  if (mode === 'i2v') upstreamBody.media = media
  console.log(`[nexabot-local] POST /api/v1/veo (mode: ${mode}, ${duration}s)`)
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}/api/v1/veo`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    cadangan: auth.cadangan && {
      ...auth.cadangan,
      url: `${NEXABOT_BASE}/api/v1/veo`,
      body: JSON.stringify(upstreamBody),
    },
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'veo',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
  }
})

router.get('/veo/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = veoAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/veo/jobs/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job veo ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job veo ${jobId} selesai — kunci lane dilepas`)
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/veo/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = veoAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/veo/jobs/${jobId}/download`, `nexabot-veo-${jobId}.mp4`, auth.headers)
})

router.post('/veo/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/veo/jobs/${jobId}/download`, { kunciSaja: serverAccounts().some((a) => !!a.apiKey), pembersih: 'tidak' })
})

// ── ARKXVids 2.0 (model "nexavids" di POST /api/v1/premium) ──
// Premium: 0,5 Premium Credit per generate (video maupun gambar). Harga
// member Rp500/generate (shared/pricing.ts nexavids_*), tidak pernah
// dibebaskan paket Unlimited/Booster (ditegakkan di /deduct). Mode:
// t2v/i2v (1–20 gambar)/r2v (1–5 video referensi + s/d 20 gambar)/extend
// (tepat 1 video sumber + s/d 20 gambar, duration_sec = tambahan)/img
// (0–20 gambar). Durasi video 4–30 detik, prompt maks 12.000 karakter.
// Upstream unlimited parallel: submit rute ini TIDAK ditahan kunci lane
// 1 job/akun (parallelPremium) — model Unlimited lain tetap terkunci.
//
// Endpoint lama /api/v1/nexavids SUDAH DIHAPUS upstream (404 HTML SPA,
// terkonfirmasi 21 Des 2026) — sama seperti /api/v1/happywan. Penggantinya
// API Premium Generator terpadu: POST /api/v1/premium {model:"nexavids"},
// poll GET /api/v1/premium/:id, unduh /api/v1/premium/:id/download
// (docs nexabot.id Premium Generator, 21 Des 2026). Tetap API key
// (x-api-key) dan dibayar Premium Credit, jadi jalur tiket/saldo member
// tidak berubah.
function nexavidsAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  return resolveUpstreamAuth(req, { ...opts, kunciSaja: true, parallelPremium: !!opts.membuatJob })
}

const NEXAVIDS_ASPECTS = new Set(['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'])
const NEXAVIDS_MODE_ALIASES: Record<string, string> = {
  video: 't2v', image: 'img', text_to_video: 't2v', image_to_video: 'i2v',
  v2v: 'r2v', video_to_video: 'r2v', continue: 'extend', text_to_image: 'img',
}

function dataUriVideoAtauGambarValid(v: unknown, prefix: string, maksKarakter: number): boolean {
  return typeof v === 'string' && v.startsWith(prefix) && v.length <= maksKarakter
}

// MIME media yang diterima docs Premium Generator (kompatibilitas wajar:
// image/jpg ikut diterima karena sebagian klien mengirimnya).
const NEXAVIDS_IMAGE_MIME = /^data:image\/(jpeg|jpg|png|webp|gif|avif|heic|heif);base64,/i
const NEXAVIDS_VIDEO_MIME = /^data:video\/(mp4|quicktime|webm|x-m4v|x-matroska);base64,/i
// Relay menerima body JSON maks 32 MB (server/index.ts), jadi total data URI
// media dijaga di bawah itu — klaim video 120 MB upstream tidak realistis
// lewat jalur base64 JSON ini dan ditolak jelas di sini, bukan 413 mentah.
const NEXAVIDS_TOTAL_MEDIA_MAKS_KARAKTER = 30_000_000

function dataUriMediaValid(v: unknown, pola: RegExp, maksKarakter: number): boolean {
  return typeof v === 'string' && pola.test(v) && v.length <= maksKarakter
}

router.post('/nexavids', async (req: Request, res: Response) => {
  const body = req.body ?? {}
  const images: unknown[] = Array.isArray(body.images) ? body.images : typeof body.image === 'string' ? [body.image] : []
  const referenceVideos: unknown[] = Array.isArray(body.reference_videos) ? body.reference_videos : []
  const modeMentah = String(body.mode || '').trim().toLowerCase()
  const mode = NEXAVIDS_MODE_ALIASES[modeMentah] || modeMentah
    || (body.previous_video ? 'extend' : referenceVideos.length ? 'r2v' : images.length ? 'i2v' : 't2v')
  if (!['t2v', 'i2v', 'r2v', 'extend', 'img'].includes(mode)) {
    return res.status(400).json({ ok: false, error: 'Mode NexaVids 2.0 harus t2v, i2v, r2v, extend, atau img.' })
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  // NexaVids 2.0 menerima prompt panjang sampai 12.000 karakter (docs resmi).
  if (!prompt || prompt.length > 12000) {
    return res.status(400).json({ ok: false, error: 'Prompt NexaVids 2.0 wajib diisi, maks 12000 karakter.' })
  }
  let aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim()
    : typeof body.aspect === 'string' ? body.aspect.trim() : ''
  if (!aspectRatio && (body.ratio === 1 || body.ratio === '1')) aspectRatio = '16:9'
  if (!aspectRatio && (body.ratio === 2 || body.ratio === '2')) aspectRatio = '9:16'
  if (!aspectRatio) aspectRatio = mode === 'img' ? '1:1' : '16:9'
  if (!NEXAVIDS_ASPECTS.has(aspectRatio)) {
    return res.status(400).json({ ok: false, error: 'Aspect ratio NexaVids 2.0 tidak valid (9:16, 16:9, 1:1, 4:3, 3:4, 21:9, 2:3, 3:2).' })
  }
  let durationSec = 10
  if (mode !== 'img') {
    const dur = Number(body.duration_sec ?? body.duration ?? 10)
    if (!Number.isFinite(dur) || dur < 4 || dur > 30) {
      return res.status(400).json({ ok: false, error: 'Durasi NexaVids 2.0 harus 4–30 detik.' })
    }
    durationSec = Math.round(dur)
  }
  // Live options: max_images_by_mode img=10, mode video=20. Menawarkan/
  // meneruskan 11-20 gambar img membuat upstream menolak generate.
  const maksGambar = mode === 'img' ? 10 : 20
  if (images.length > maksGambar || !images.every((v) => dataUriMediaValid(v, NEXAVIDS_IMAGE_MIME, 11_500_000))) {
    return res.status(400).json({ ok: false, error: `ARKXVids 2.0 mode ${mode} menerima maks ${maksGambar} gambar data URI JPG/PNG/WEBP/GIF/AVIF/HEIC (maks ±8 MB per gambar).` })
  }
  if (referenceVideos.length > 5 || !referenceVideos.every((v) => dataUriMediaValid(v, NEXAVIDS_VIDEO_MIME, 28_000_000))) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 r2v menerima maks 5 video referensi data URI MP4/MOV/WEBM/M4V/MKV.' })
  }
  const previousVideo = typeof body.previous_video === 'string' && body.previous_video ? body.previous_video : ''
  if (previousVideo && !dataUriMediaValid(previousVideo, NEXAVIDS_VIDEO_MIME, 28_000_000)) {
    return res.status(400).json({ ok: false, error: 'Video sumber extend ARKXVids 2.0 harus data URI video MP4/MOV/WEBM/M4V/MKV yang valid.' })
  }
  const totalMediaKarakter = [...images, ...referenceVideos, previousVideo]
    .reduce((sum, v) => sum + (typeof v === 'string' ? v.length : 0), 0)
  if (totalMediaKarakter > NEXAVIDS_TOTAL_MEDIA_MAKS_KARAKTER) {
    return res.status(400).json({ ok: false, error: 'Total lampiran ARKXVids 2.0 terlalu besar untuk dikirim sekaligus — kurangi jumlah/ukuran gambar atau video, lalu coba lagi.' })
  }
  // Kombinasi media terlarang ditolak jelas, tidak dibuang diam-diam:
  // member harus tahu lampirannya tidak dipakai, bukan mengira ikut terkirim.
  if (mode === 't2v' && (images.length || referenceVideos.length || previousVideo)) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 mode t2v tidak menerima lampiran — pakai mode i2v/r2v/extend/img untuk media.' })
  }
  if ((mode === 'i2v' || mode === 'img') && (referenceVideos.length || previousVideo)) {
    return res.status(400).json({ ok: false, error: `ARKXVids 2.0 mode ${mode} tidak menerima video — pakai mode r2v untuk video referensi atau extend untuk melanjutkan video.` })
  }
  if (mode === 'r2v' && previousVideo) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 mode r2v tidak menerima previous_video — pakai mode extend untuk melanjutkan video.' })
  }
  if (mode === 'extend' && referenceVideos.length) {
    return res.status(400).json({ ok: false, error: 'previous_video dan reference_videos tidak boleh dikirim bersamaan — mode extend hanya 1 video sumber.' })
  }
  if (mode === 'i2v' && images.length < 1) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 i2v butuh minimal 1 gambar referensi.' })
  }
  if (mode === 'r2v' && referenceVideos.length < 1) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 r2v butuh minimal 1 video referensi.' })
  }
  if (mode === 'extend' && !previousVideo) {
    return res.status(400).json({ ok: false, error: 'ARKXVids 2.0 extend butuh tepat 1 video sumber (previous_video).' })
  }

  const auth = nexavidsAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'NexaVids 2.0 butuh API key ARKX Nxbot dengan Premium Credit (x-api-key) — admin perlu mengatur API key server atau member memakai API key sendiri.' })
  }
  const tiket = tiketServer(req, auth, 'submit', `nexavids_${mode}`)
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  // Jaminan rasio frame: laporan member 25 Des 2026 hasil i2v/img bisa
  // mengikuti rasio gambar sumber walau aspect_ratio dikirim (perilaku
  // upstream tidak konsisten antar mode/media). Frame i2v + referensi img
  // di-center-crop ke rasio perintah di relay — berlaku juga untuk klien
  // API yang tidak meng-crop di browser. Gambar yang sudah sesuai rasio
  // diteruskan apa adanya tanpa encode ulang. Hasil akhir tetap
  // dinormalisasi lagi saat disimpan (simpanHasilJob) sebagai jaminan
  // terakhir untuk t2v/r2v/extend.
  const imagesSiap = (mode === 'i2v' || mode === 'img') && images.length
    ? await cropGambarListKeRasio(images, aspectRatio)
    : images
  // Bentuk body mengikuti docs Premium Generator (POST /api/v1/premium):
  // model + mode + prompt + aspect_ratio + duration_sec, media lewat field
  // bernama (images / reference_videos / previous_video).
  const upstreamBody: Record<string, any> = { model: 'nexavids', mode, prompt, aspect_ratio: aspectRatio }
  if (mode !== 'img') upstreamBody.duration_sec = durationSec
  if (mode !== 't2v' && imagesSiap.length) upstreamBody.images = imagesSiap
  if (mode === 'r2v') upstreamBody.reference_videos = referenceVideos
  if (mode === 'extend') upstreamBody.previous_video = previousVideo
  console.log(`[nexabot-local] POST /api/v1/premium (model: nexavids, mode: ${mode}, rasio: ${aspectRatio}${mode !== 'img' ? `, ${durationSec}s` : ''}, gambar: ${imagesSiap.length}, videoRef: ${referenceVideos.length})`)
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}/api/v1/premium`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(upstreamBody),
  }, {
    // Unlimited parallel upstream: jangan tahan di kunci lane 1 job/akun.
    parallelPremium: true,
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    // Premium Credit per akun kedaluwarsa 48 jam: akun pertama bisa 402
    // (habis/kedaluwarsa), 429 (rate limit), atau 503 (user record sibuk)
    // sementara akun pool lain masih bisa jalan. Ketiganya penolakan
    // sebelum job dibuat (docs: kredit tidak disimpan), jadi pindah akun
    // berurutan aman — dulu generate langsung gagal di akun pertama.
    // Kunci pribadi member tidak pernah diganti kunci server.
    cobaCadanganSaatStatus: [402, 429, 503],
    cadangan: auth.credential?.source === 'master' && auth.credential.secret
      ? cadanganKunciPoolSemua(auth.credential.secret).map((c) => ({
          ...c,
          url: `${NEXABOT_BASE}/api/v1/premium`,
          body: JSON.stringify(upstreamBody),
        }))
      : auth.cadangan && {
          ...auth.cadangan,
          url: `${NEXABOT_BASE}/api/v1/premium`,
          body: JSON.stringify(upstreamBody),
        },
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    try {
      const respons = JSON.parse(hasil.text)
      if (respons?.aspect_ratio && respons.aspect_ratio !== aspectRatio) {
        console.warn(`[nexabot-local] nexavids rasio diminta ${aspectRatio} tetapi upstream mengakui ${respons.aspect_ratio} (job ${respons.job_id || '-'}) — hasil dinormalisasi saat disimpan`)
      }
    } catch { /* respons bukan JSON: abaikan */ }
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'nexavids',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
  }
})

router.get('/nexavids/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = nexavidsAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/premium/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job nexavids ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job nexavids ${jobId} selesai — kunci lane dilepas`)
      if (isNexabotJobFailedText(hasil.text)) refundTiketJobGagal(jobId)
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/nexavids/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = nexavidsAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, `nexabot-nexavids-${jobId}.mp4`, auth.headers)
})

router.post('/nexavids/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, { kunciSaja: true, pembersih: 'tidak' })
})

// ── HappyWAN 2.0 (model "happywan" di POST /api/v1/premium) ─────────────
// Premium Credit upstream 0,5 (10 dtk) / 0,75 (15 dtk) → member ditagih
// happywan Rp500 / happywan_15s Rp1.000 (shared/pricing.ts). Khusus API key
// (kunci server atau kunci member), sesi cookie tidak diterima.
//
// Endpoint lama /api/v1/happywan SUDAH DIHAPUS upstream (404 HTML SPA,
// terkonfirmasi 21 Des 2026). Penggantinya API Premium Generator terpadu
// (docs nexabot.id): POST /api/v1/premium {model:"happywan"},
// poll GET /api/v1/premium/:id, unduh /api/v1/premium/:id/download.
// Mode upstream: t2v, i2v, r2v (v2v tidak ada lagi di docs/options).

const HAPPYWAN_MODE_ALIASES: Record<string, string> = {
  text_to_video: 't2v', image_to_video: 'i2v', reference_to_video: 'r2v', video_to_video: 'v2v',
}
const HAPPYWAN_ASPECTS = new Set(['16:9', '9:16', '4:3', '3:4', '21:9', '1:1'])
const HAPPYWAN_MEDIA_MAKS = { gambar: 11_500_000, video: 170_000_000, audio: 42_000_000 } as const

function happywanAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  // Sama seperti NexaVids: billing Premium Credit hanya lewat API key.
  return resolveUpstreamAuth(req, { ...opts, kunciSaja: true })
}

router.post('/happywan', async (req: Request, res: Response) => {
  const body = req.body ?? {}
  const modeMentah = String(body.mode || '').trim().toLowerCase()
  const mode = HAPPYWAN_MODE_ALIASES[modeMentah] || modeMentah
    || (body.video ? 'v2v' : body.image || body.last_frame ? 'i2v'
      : body.reference_images || body.reference_videos || body.reference_audios ? 'r2v' : 't2v')
  if (!['t2v', 'i2v', 'r2v', 'v2v'].includes(mode)) {
    return res.status(400).json({ ok: false, error: 'Mode HappyWAN harus t2v, i2v, r2v, atau v2v.' })
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (prompt.length > 4000) {
    return res.status(400).json({ ok: false, error: 'Prompt HappyWAN maks 4000 karakter.' })
  }
  if (mode === 't2v' && !prompt) {
    return res.status(400).json({ ok: false, error: 'Prompt HappyWAN wajib diisi untuk t2v.' })
  }
  const dur = Number(body.duration_sec ?? body.duration ?? 10)
  if (dur !== 10 && dur !== 15) {
    return res.status(400).json({ ok: false, error: 'Durasi HappyWAN harus 10 atau 15 detik.' })
  }
  const durationSec = dur
  let aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim()
    : typeof body.aspect === 'string' ? body.aspect.trim() : ''
  if (!aspectRatio && (body.ratio === 1 || body.ratio === '1')) aspectRatio = '16:9'
  if (!aspectRatio && (body.ratio === 2 || body.ratio === '2')) aspectRatio = '9:16'
  if (!aspectRatio) aspectRatio = '16:9'
  // Rasio wajib dihormati semua mode bertraulis eksplisit maupun tanpa:
  // upstream mengabaikan aspect_ratio di mode i2v/v2v bila tidak dikirim
  // (hasil mengikutu rasio frame sumber — kasus nyata 20 Des 2026: i2v
  // + aspect_ratio 9:16 menghasilkan 612x668).
  if (!HAPPYWAN_ASPECTS.has(aspectRatio)) {
    return res.status(400).json({ ok: false, error: 'Aspect ratio HappyWAN tidak valid (16:9, 9:16, 4:3, 3:4, 21:9, 1:1).' })
  }
  const gambar: unknown[] = Array.isArray(body.reference_images) ? body.reference_images : Array.isArray(body.images) ? body.images : []
  const videoRef: unknown[] = Array.isArray(body.reference_videos) ? body.reference_videos : []
  const audioRef: unknown[] = Array.isArray(body.reference_audios) ? body.reference_audios : []
  const image = typeof body.image === 'string' ? body.image : ''
  const lastFrame = typeof body.last_frame === 'string' ? body.last_frame : ''
  const video = typeof body.video === 'string' ? body.video : ''
  const valid = (v: unknown, prefix: string, maks: number) => dataUriVideoAtauGambarValid(v, prefix, maks)
  if (gambar.length > 10 || !gambar.every((v) => valid(v, 'data:image/', HAPPYWAN_MEDIA_MAKS.gambar))) {
    return res.status(400).json({ ok: false, error: 'HappyWAN menerima maks 10 gambar data URI (±8 MB per gambar).' })
  }
  if (videoRef.length > 5 || !videoRef.every((v) => valid(v, 'data:video/', HAPPYWAN_MEDIA_MAKS.video))) {
    return res.status(400).json({ ok: false, error: 'HappyWAN menerima maks 5 video referensi data URI.' })
  }
  if (audioRef.length > 5 || !audioRef.every((v) => valid(v, 'data:audio/', HAPPYWAN_MEDIA_MAKS.audio))) {
    return res.status(400).json({ ok: false, error: 'HappyWAN menerima maks 5 audio referensi data URI.' })
  }
  if (image && !valid(image, 'data:image/', HAPPYWAN_MEDIA_MAKS.gambar)) {
    return res.status(400).json({ ok: false, error: 'Gambar pertama HappyWAN harus data URI gambar yang valid.' })
  }
  if (lastFrame && !valid(lastFrame, 'data:image/', HAPPYWAN_MEDIA_MAKS.gambar)) {
    return res.status(400).json({ ok: false, error: 'Frame akhir HappyWAN harus data URI gambar yang valid.' })
  }
  if (video && !valid(video, 'data:video/', HAPPYWAN_MEDIA_MAKS.video)) {
    return res.status(400).json({ ok: false, error: 'Video sumber HappyWAN harus data URI video yang valid.' })
  }
  if (mode === 'i2v' && !image && gambar.length < 1) {
    return res.status(400).json({ ok: false, error: 'HappyWAN i2v butuh 1 gambar frame pertama.' })
  }
  if (mode === 'v2v' && !video) {
    return res.status(400).json({ ok: false, error: 'HappyWAN v2v butuh 1 video sumber.' })
  }
  if (mode === 'r2v' && gambar.length + videoRef.length + audioRef.length < 1) {
    return res.status(400).json({ ok: false, error: 'HappyWAN r2v butuh minimal 1 media referensi.' })
  }
  if (lastFrame && mode === 'v2v') {
    return res.status(400).json({ ok: false, error: 'last_frame tidak dipakai mode v2v.' })
  }

  const auth = happywanAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'HappyWAN butuh API key ARKX Nxbot (sesi cookie tidak diterima) — admin perlu mengatur API key server atau member memakai API key sendiri dengan Premium Credit.' })
  }
  const model = durationSec === 15 ? 'happywan_15s' : 'happywan'
  const tiket = tiketServer(req, auth, 'submit', model)
  // v2v tidak ada di API Premium Generator (opsi resmi hanya t2v/i2v/r2v) —
  // video sumber dikirim sebagai media referensi r2v, bukan ditolak diam-diam.
  const modeUpstream = mode === 'v2v' ? 'r2v' : mode
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  // Live 22 Des 2026: handler happywan di /api/v1/premium membaca field
  // `duration` (15 terbaca → duration_sec 15 & tarif 0,75), sedangkan
  // `duration_sec` saja DIABAIKAN (upstream membalas duration_sec 10 &
  // tarif 0,5). Kirim keduanya: `duration` yang menentukan untuk
  // happywan, `duration_sec` untuk konsistensi format.
  const upstreamBody: Record<string, any> = { model: 'happywan', mode: modeUpstream, duration: durationSec, duration_sec: durationSec, aspect_ratio: aspectRatio }
  if (prompt) upstreamBody.prompt = prompt
  if (mode === 'i2v') {
    // Jaminan rasio di server (lihat catatan NexaVids di atas): frame
    // awal/akhir di-crop ke aspect_ratio perintah sebelum submit.
    const frameAwalMentah = image || (gambar[0] as string | undefined)
    const frameAkhirMentah = lastFrame || (gambar[1] as string | undefined)
    if (frameAwalMentah) upstreamBody.image = await cropGambarKeRasio(frameAwalMentah, aspectRatio)
    if (frameAkhirMentah) upstreamBody.last_frame = await cropGambarKeRasio(frameAkhirMentah, aspectRatio)
  }
  if (mode === 'v2v') upstreamBody.reference_videos = [video, ...videoRef]
  if (mode === 'r2v') {
    if (gambar.length) upstreamBody.reference_images = gambar
    if (videoRef.length) upstreamBody.reference_videos = videoRef
    if (audioRef.length) upstreamBody.reference_audios = audioRef
  }
  console.log(`[nexabot-local] POST /api/v1/premium (model: happywan, mode: ${modeUpstream}, ${durationSec}s, ${model})`)
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}/api/v1/premium`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    cadangan: auth.cadangan && {
      ...auth.cadangan,
      url: `${NEXABOT_BASE}/api/v1/premium`,
      body: JSON.stringify(upstreamBody),
    },
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'happywan',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
  }
})

router.get('/happywan/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = happywanAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/premium/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job happywan ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job happywan ${jobId} selesai — kunci lane dilepas`)
      if (isNexabotJobFailedText(hasil.text)) refundTiketJobGagal(jobId)
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/happywan/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = happywanAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, `nexabot-happywan-${jobId}.mp4`, auth.headers)
})

router.post('/happywan/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  // Hasil HappyWAN bersih tanpa watermark (konfirmasi Alexander 27 Des
  // 2026: yang ber-watermark hanya Omni Flash 1.2) — simpan langsung.
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, { kunciSaja: true, pembersih: 'tidak' })
})

// ── Seedance 2.5 Flash (model "seedance25flash" di POST /api/v1/premium) ──
// Docs resmi 23 Des 2026: 1 Premium Credit per video, mode t2v/i2v/r2v,
// durasi 4–25 detik (default 10; 480p maks 25, 720p maks 12), resolusi
// 480p/720p, audio opsional (default true), HANYA gambar (maks 10 × 8 MB).
// Poll/unduh/simpan sama dengan model Premium Generator lain:
// GET /api/v1/premium/:id dan /api/v1/premium/:id/download.

const SEEDANCE25FLASH_ASPECTS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '9:21', 'adaptive'])
const SEEDANCE25FLASH_MEDIA_MAKS = 11_500_000

function seedance25flashAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  // Billing Premium Credit hanya lewat API key (sama seperti HappyWAN/NexaVids).
  return resolveUpstreamAuth(req, { ...opts, kunciSaja: true })
}

router.post('/seedance25flash', async (req: Request, res: Response) => {
  // Seedance 2.5 Flash Premium dihapus 28 Des 2026 (sudah ada di Premium
  // Beta): submit baru ditolak SEBELUM tiket/saldo disentuh. Job lama
  // tetap bisa dipoll/diunduh/disimpan lewat route di bawah.
  return res.status(400).json({ ok: false, error: 'Seedance 2.5 Flash Premium sudah dihapus — pakai Seedance di Premium Beta (Rp1.000/video). Saldo tidak terpotong.' })
  const body = req.body ?? {}
  const mode = String(body.mode || 't2v').trim().toLowerCase()
  if (!['t2v', 'i2v', 'r2v'].includes(mode)) {
    return res.status(400).json({ ok: false, error: 'Mode Seedance 2.5 Flash harus t2v, i2v, atau r2v.' })
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return res.status(400).json({ ok: false, error: 'Prompt Seedance 2.5 Flash wajib diisi.' })
  if (prompt.length > 2500) return res.status(400).json({ ok: false, error: 'Prompt Seedance 2.5 Flash maks 2500 karakter.' })

  const resolusiMentah = String(body.resolution || '480p').trim().toLowerCase()
  const resolution = resolusiMentah === '720' || resolusiMentah === '720p' ? '720p' : '480p'
  const dur = Number(body.duration_sec ?? body.duration ?? 10)
  if (!Number.isFinite(dur) || dur < 4 || dur > 25) {
    return res.status(400).json({ ok: false, error: 'Durasi Seedance 2.5 Flash harus 4–25 detik.' })
  }
  const durationSec = Math.round(dur)
  if (resolution === '720p' && durationSec > 12) {
    return res.status(400).json({ ok: false, error: 'Seedance 2.5 Flash 720p maksimal 12 detik (480p sampai 25 detik).' })
  }
  let aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim() : ''
  if (!aspectRatio && (body.ratio === 1 || body.ratio === '1')) aspectRatio = '16:9'
  if (!aspectRatio && (body.ratio === 2 || body.ratio === '2')) aspectRatio = '9:16'
  if (!aspectRatio) aspectRatio = '16:9'
  if (!SEEDANCE25FLASH_ASPECTS.has(aspectRatio)) {
    return res.status(400).json({ ok: false, error: 'Aspect ratio Seedance 2.5 Flash tidak valid (16:9, 9:16, 1:1, 4:3, 3:4, 21:9, 9:21, adaptive).' })
  }

  const gambar: unknown[] = Array.isArray(body.images) ? body.images
    : Array.isArray(body.media) ? body.media
      : Array.isArray(body.reference_images) ? body.reference_images : []
  if (gambar.length > 10 || !gambar.every((v) => dataUriVideoAtauGambarValid(v, 'data:image/', SEEDANCE25FLASH_MEDIA_MAKS))) {
    return res.status(400).json({ ok: false, error: 'Seedance 2.5 Flash menerima maks 10 gambar data URI (±8 MB per gambar).' })
  }
  if ((mode === 'i2v' || mode === 'r2v') && gambar.length < 1) {
    return res.status(400).json({ ok: false, error: `Seedance 2.5 Flash ${mode} butuh minimal 1 gambar referensi.` })
  }
  if (mode === 't2v' && gambar.length > 0) {
    // Tidak ditolak keras: gambar tetap diteruskan sebagai referensi; mode
    // t2v tanpa gambar adalah bentuk murninya.
  }
  const audioMentah = body.audio ?? body.generate_audio
  const audio = audioMentah === undefined ? true : !(audioMentah === false || audioMentah === 'false' || audioMentah === 0)

  const auth = seedance25flashAuth(req, { membuatJob: true })
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Seedance 2.5 Flash butuh API key ARKX Nxbot (sesi cookie tidak diterima) — admin perlu mengatur API key server atau member memakai API key sendiri dengan Premium Credit.' })
  }
  const tiket = tiketServer(req, auth, 'submit', `seedance25flash_${mode}`)
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  const upstreamBody: Record<string, any> = {
    model: 'seedance25flash',
    mode,
    prompt,
    aspect_ratio: aspectRatio,
    // Docs menerima `duration` maupun `duration_sec`; kirim keduanya agar
    // tidak bergantung pada satu alias (pelajaran dari HappyWAN).
    duration: durationSec,
    duration_sec: durationSec,
    resolution,
    audio,
  }
  if (gambar.length) upstreamBody.images = gambar
  console.log(`[nexabot-local] POST /api/v1/premium (model: seedance25flash, mode: ${mode}, ${durationSec}s ${resolution}, ${gambar.length} gambar)`)
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}/api/v1/premium`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    cadangan: auth.cadangan && {
      ...auth.cadangan,
      url: `${NEXABOT_BASE}/api/v1/premium`,
      body: JSON.stringify(upstreamBody),
    },
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'seedance25flash',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
  }
})

router.get('/seedance25flash/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = seedance25flashAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/premium/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job seedance25flash ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job seedance25flash ${jobId} selesai — kunci lane dilepas`)
      if (isNexabotJobFailedText(hasil.text)) refundTiketJobGagal(jobId)
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/seedance25flash/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = seedance25flashAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, `nexabot-seedance25flash-${jobId}.mp4`, auth.headers)
})

router.post('/seedance25flash/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  // Hasil Seedance bersih tanpa watermark — simpan langsung.
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, { kunciSaja: true, pembersih: 'tidak' })
})

// ── Premium Beta (54 model, POST /api/v1/premium/generate) ──────────────
// Docs resmi: options publik otoritatif (shared/premiumBetaSpec.ts snapshot
// 2026-12-28), submit {model,mode,prompt,aspect_ratio,resolution,
// duration_seconds,media} -> job_id, poll /api/v1/premium/jobs/{id},
// unduh .../download. Semua flat 0,75 Premium Credit upstream; member
// Rp1.000 flat (premiumbeta_<id>_<mode>). Path lama /api/v1/premium +
// /{id} dipakai sebagai fallback hanya bila path docs 404 sebelum job
// dibuat (jalur premium terbukti existing). Hasil premium bersih dari
// upstream (tidak ada model Omni/Gemini di katalog Beta live) — simpan
// langsung tanpa cleaning, sama member+admin.

function premiumBetaAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  return resolveUpstreamAuth(req, { ...opts, kunciSaja: true })
}

/**
 * Pulihkan afinitas akun job Beta dari DB sebelum polling/unduh/simpan.
 * Restart deploy menghapus peta akunJob in-memory; tanpa ini polling
 * memakai akun pertama dan upstream 404 untuk job yang masih processing.
 */
function pulihkanAkunPremiumBeta(jobId: string): void {
  if (!jobId || akunJob.has(jobId)) return
  const accountId = akunPremiumBetaJob(jobId)
  if (accountId) ingatAkunJob(jobId, accountId)
}

router.post('/premium-beta', async (req: Request, res: Response) => {
  const body = req.body ?? {}
  // Validasi + body upstream dari spec options (shared, teruji matriks
  // 54 model): prompt avatar, aspect terlarang per mode, durasi per
  // resolusi/rasio, total referensi, media wajib per mode.
  const valid = premiumBetaValidasiBody(body)
  if (valid.ok === false) return res.status(400).json({ ok: false, error: valid.error })
  const { spec, mode, prompt, upstreamBody } = valid
  const resolution = String(upstreamBody.resolution || '')
  const durationSec = Number(upstreamBody.duration_seconds || 0)
  // Media upstream kini field peran kanonis (first_frame, source_video,
  // reference_*, broll_*, motion_*, source_audio) — kumpulkan semua
  // untuk validasi data URI sebelum tiket saldo dibuat.
  const kumpul = (fields: string[]) => fields.flatMap((f) => {
    const v = upstreamBody[f]
    return Array.isArray(v) ? v : v ? [v] : []
  })
  const images = kumpul(['images', 'first_frame', 'last_frame', 'source_image', 'motion_image', 'reference_images', 'broll_images'])
  const videos = kumpul(['reference_videos', 'source_video', 'motion_video', 'broll_videos'])
  const audios = kumpul(['reference_audios', 'source_audio'])
  const MEDIA_MAKS = 140_000_000
  if (!images.every((v) => dataUriVideoAtauGambarValid(v, 'data:image/', MEDIA_MAKS))) {
    return res.status(400).json({ ok: false, error: `${spec.label} menerima gambar data URI yang valid saja.` })
  }
  if (!videos.every((v) => dataUriVideoAtauGambarValid(v, 'data:video/', MEDIA_MAKS))) {
    return res.status(400).json({ ok: false, error: `${spec.label} menerima video data URI yang valid saja.` })
  }
  if (!audios.every((v) => dataUriVideoAtauGambarValid(v, 'data:audio/', MEDIA_MAKS))) {
    return res.status(400).json({ ok: false, error: `${spec.label} menerima audio data URI yang valid saja.` })
  }

  const auth = premiumBetaAuth(req, { membuatJob: true })
  if (auth.antrean) return jawabAntreanAuth(res, auth.error)
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Premium Beta butuh API key ARKX Nxbot dengan Premium Credit — admin perlu mengatur API key server atau member memakai API key sendiri.' })
  }
  const billing = premiumBetaBillingName(spec.id, mode)
  const tiket = tiketServer(req, auth, 'submit', billing)
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }
  console.log(`[nexabot-local] POST premium-beta (model: ${spec.id}, mode: ${mode}, ${durationSec}s ${resolution}, img ${images.length} vid ${videos.length} aud ${audios.length})`)
  const submitMulaiMs = Date.now()
  const kirim = (url: string) => relayUpstream(res, 'submit', url, {
    method: 'POST',
    headers: {
      ...auth.headers, 'Content-Type': 'application/json', 'Accept': 'application/json',
      // Kunci sama pada retry gateway: upstream yang menghormatinya tidak
      // membuat job kedua; yang tidak, dijaga rekonsiliasi di bawah.
      'Idempotency-Key': `arkx-beta-${randomUUID()}`,
    },
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    cadangan: auth.cadangan && { ...auth.cadangan, url, body: JSON.stringify(upstreamBody) },
    rekonsiliasiGateway: async () => {
      const daftar = await fetchNexabotUpstream(`${NEXABOT_BASE}/api/v1/premium/jobs?limit=20&offset=0`, {
        method: 'GET',
        headers: { ...auth.headers, Accept: 'application/json' },
      }, { action: 'job' })
      const cocok = cariJobRekonsiliasi(petakanDaftarJobUpstream(await daftar.response.text()), {
        model: spec.id, mode, submitMulaiMs, jobDikenal: idJobPremiumBetaDikenal(),
      })
      return cocok ? { jobId: cocok.jobId } : null
    },
  })
  // Path terbukti existing premium resmi (nexavids/happywan/seedance25flash):
  // POST /api/v1/premium. Docs menyebut /generate — relay mengirim respons
  // langsung sehingga fallback sesudah 404 akan double-send; satu path saja.
  const hasil = await kirim(`${NEXABOT_BASE}/api/v1/premium`)
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    // Jejak server sejak submit diterima: Hasil Saya + Riwayat tidak
    // bergantung tab browser (cacat live 28 Des 2026).
    const jobBaru = jobIdDari(hasil.text)
    if (jobBaru && upstreamMembuatJob(hasil.status, hasil.text)) {
      catatPremiumBetaJob({
        userId: userIdFromRequest(req), upstreamJobId: jobBaru,
        model: billing, label: spec.label, mode, prompt,
        accountId: auth.accountId,
      })
    }
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'premium-beta',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
  }
})

router.get('/premium-beta/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  pulihkanAkunPremiumBeta(jobId)
  const auth = premiumBetaAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/v1/premium/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job premium-beta ${jobId} hilang (404) — kunci lane dilepas`)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job premium-beta ${jobId} selesai — kunci lane dilepas`)
      // Refund hanya gagal terminal.
      if (isNexabotJobFailedText(hasil.text)) {
        refundTiketJobGagal(jobId)
        tandaiPremiumBetaGagal(jobId, 'Generate Premium Beta gagal di provider — saldo dikembalikan.')
      }
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/premium-beta/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  pulihkanAkunPremiumBeta(jobId)
  const auth = premiumBetaAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, `nexabot-premium-beta-${jobId}.mp4`, auth.headers)
})

router.post('/premium-beta/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  pulihkanAkunPremiumBeta(jobId)
  // Premium Beta bersih dari upstream — simpan langsung, finalisasi cepat.
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/v1/premium/${jobId}/download`, { kunciSaja: true, pembersih: 'tidak' })
})

// ── Resume polling Premium Beta sesudah restart ─────────────────────────
// Job Beta tidak masuk antrean global; sebelum ini hanya tab browser yang
// mem-poll. Restart deploy / tab tutup di tengah render = job PROCESSING
// yatim lalu dinyatakan gagal + refund padahal upstream masih jalan
// (kegagalan live Seedance 2.0 Beta i2v 28 Des 2026). Worker ini
// melanjutkan polling dari tabel premium_beta_job dengan akun pembuatnya:
// gagal terminal upstream -> refund + FAILED; selesai -> unduh + simpan
// CDN (Hasil Saya); masih processing -> biarkan, putaran berikutnya.
// Refund TIDAK pernah karena restart/timeout lokal.
let premiumBetaResumeJalan = false
async function resumePremiumBetaProcessing(): Promise<void> {
  if (premiumBetaResumeJalan) return
  premiumBetaResumeJalan = true
  try {
    for (const job of daftarPremiumBetaProcessing(20)) {
      const akun = serverAccounts().find((a) => a.id === job.accountId)
        || serverAccounts().find((a) => !!a.apiKey)
      if (!akun) continue
      const auth = authDariAkun(akun, { kunciSaja: true })
      if (!auth.credential) continue
      ingatAkunJob(job.upstreamJobId, akun.id)
      try {
        const { response } = await fetchNexabotUpstream(
          `${NEXABOT_BASE}/api/v1/premium/${job.upstreamJobId}`,
          { method: 'GET', headers: { ...auth.headers, Accept: 'application/json' } },
          { action: 'job' },
        )
        const text = await response.text()
        if (response.status === 404) {
          // Job benar-benar tidak ada di upstream (kedaluwarsa/dihapus):
          // terminal, refund tiket member, bebaskan latch lane DB.
          selesaiLane(job.upstreamJobId)
          refundTiketJobGagal(job.upstreamJobId)
          tandaiPremiumBetaGagal(job.upstreamJobId, 'Job Premium Beta kedaluwarsa di provider — saldo dikembalikan.')
          console.warn(`[premium-beta-resume] job ${job.upstreamJobId} 404 upstream — FAILED + refund`)
          continue
        }
        if (response.status < 200 || response.status >= 300) continue
        if (isNexabotJobFailedText(text)) {
          selesaiLane(job.upstreamJobId)
          refundTiketJobGagal(job.upstreamJobId)
          tandaiPremiumBetaGagal(job.upstreamJobId, 'Generate Premium Beta gagal di provider — saldo dikembalikan.')
          console.warn(`[premium-beta-resume] job ${job.upstreamJobId} gagal terminal — FAILED + refund`)
          continue
        }
        if (isNexabotJobFinishedText(text)) {
          const reqPalsu = { body: {}, user: { id: job.userId }, headers: {} } as unknown as AuthRequest
          const hasil = await prosesSimpanHasilJob(
            reqPalsu, auth, job.userId, job.upstreamJobId,
            `${NEXABOT_BASE}/api/v1/premium/${job.upstreamJobId}/download`,
            { kunciSaja: true, pembersih: 'tidak' },
          )
          console.log(`[premium-beta-resume] job ${job.upstreamJobId} selesai upstream — simpan CDN status ${hasil.status}`)
        } else {
          // Masih berjalan: heartbeat latch lane (interval resume 45s < idle).
          sentuhLane(job.upstreamJobId)
        }
      } catch (e) {
        console.warn(`[premium-beta-resume] job ${job.upstreamJobId} poll gagal sesaat:`, e)
      }
    }
  } finally {
    premiumBetaResumeJalan = false
  }
}
if (runsWorkers()) {
  const timerResumeBeta = setInterval(() => { void resumePremiumBetaProcessing() }, 45_000)
  timerResumeBeta.unref?.()
  // Putaran pertama segera sesudah boot: job yatim restart langsung lanjut.
  setTimeout(() => { void resumePremiumBetaProcessing() }, 10_000).unref?.()
}



// ── Model premium jalur web Premium Generator ───────────────────────────
// HappyWan 45s 480p, Seedance 2.5 Flash 30s 480p, Kling Motion Control 3.0
// belum punya endpoint API resmi (docs /developers tidak menyebutnya), jadi
// relay memakai endpoint web yang sama dengan halaman Premium Generator:
//   POST /api/premium/generate {mode, prompt, telegram_id:"web",
//     media:[dataURI...] (selalu array, video sebelum gambar), ratio:1,
//     aspect_ratio? (bukan Kling), resolution:720|1080 (angka),
//     use_unlimited:true, model} -> {ok, job_id, est_seconds, retry_after_sec?}
//   Bentuk body persis composer web: lihat lib/nexabotPremiumWebBody.ts.
//   GET  /api/premium/jobs/{id} -> {ok, job:{status, error, storage_url,...}}
//   GET  /api/premium/jobs/{id}/download · GET /api/premium/access
// Auth-nya SESI COOKIE (akun server/member), bukan API key — kebalikan
// NexaVids/HappyWAN. Billing member tetap Premium Credit: 1,5 kredit
// upstream = Rp1.500 / 6 unit (shared/pricing.ts), tiket + refund mengikuti
// mekanisme yang sama. Kontrak ini hasil recon bundle publik 20 Des 2026
// dan belum teruji live; endpoint web bisa berubah tanpa pengumuman.

interface PremiumWebSpec {
  label: string
  modes: string[]
  promptMaks: number
  durasi?: number
  resolusiTetap?: string
  aspects: string[]
  /** Batas lampiran total r2v yang teramati di web (lebih ketat dari bundle). */
  r2vTotalMaks?: number
  r2vGambarMaks?: number
  r2vVideoMaks?: number
  i2vGambarMaks?: number
  durasiMin?: number
  durasiMaks?: number
  resolusiPilihan?: string[]
  biayaPremium?: number
}

const PREMIUM_WEB_MODELS: Record<string, PremiumWebSpec> = {
  happywan45: {
    label: 'HappyWan 45s 480p', modes: ['t2v', 'i2v', 'r2v'], promptMaks: 20000,
    durasi: 45, resolusiTetap: '480p',
    aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    r2vTotalMaks: 20, r2vGambarMaks: 20, r2vVideoMaks: 5,
  },
  seedance26flash: {
    label: 'Seedance 2.6 25s 720p', modes: ['t2v', 'i2v', 'r2v'], promptMaks: 30000,
    durasi: 25, resolusiTetap: '720p',
    aspects: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    r2vTotalMaks: 10, r2vGambarMaks: 10, r2vVideoMaks: 5,
  },
  'minimax-h3': {
    label: 'MiniMax H3', modes: ['t2v', 'i2v'], promptMaks: 50000,
    aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    i2vGambarMaks: 9, durasiMin: 5, durasiMaks: 15,
    resolusiPilihan: ['480p', '720p'], biayaPremium: 0.3,
  },
  klingmotion3: {
    label: 'Kling Motion Control 3.0', modes: ['motion'], promptMaks: 2500,
    aspects: [],
  },
}

const PREMIUM_WEB_MEDIA_MAKS = { gambar: 11_500_000, video: 170_000_000 } as const

function premiumWebAuth(req: Request, opts: { membuatJob?: boolean; bacaSaja?: boolean; jobId?: string }): ResolvedUpstreamAuth {
  return resolveUpstreamAuth(req, { ...opts, cookieSaja: true })
}

interface HasilAuthPremiumWeb {
  auth?: ResolvedUpstreamAuth
  status?: number
  error?: string
  queued?: boolean
  /** Posisi antrean penunggu premium (1 = berikutnya) untuk body 429. */
  queuePosition?: number
  /** Jumlah penunggu di depan untuk body 429. */
  queueAhead?: number
  /** Perkiraan detik sampai giliran submit untuk body 429. */
  estimatedWaitSeconds?: number
  /** Anjuran jeda retry (detik) untuk body 429 + header Retry-After. */
  retryAfterSeconds?: number
  /**
   * Identitas penunggu gate antrean premium yang lolos submit: rute wajib
   * melepasnya (selesaiAntreanPremium) saat job lahir / gagal terminal,
   * dan mempertahankannya saat 429 antrean supaya posisinya tidak hilang.
   */
  antreanGate?: { accountId: string; key: string }
  /** Label akun server terpilih (log saja; jangan kirim ke member). */
  labelAkun?: string
}

/** Kandidat cek akses satu akun cookie server. */
async function kandidatPremiumWeb(
  akun: ServerAccount,
  accountIdReservasiSendiri?: string,
  biaya?: number,
): Promise<PremiumAccountCandidate<ServerAccount>> {
  const cookie = akun.cookie as string
  const akses = await cekAksesPremiumAkun(
    { id: akun.id, label: akun.label, cookie },
    { base: NEXABOT_BASE, headers: sessionHeaders(cookie), biaya },
  )
  const kredensial = kredensialAkun(akun, { cookieSaja: true })
  const sibukDb = kredensial ? laneBusyDb(kredensial) : { busy: true, retryAfterSeconds: 0 }
  const sisaLane = kredensial
    ? nexabotLaneSisaDetik(nexabotSubmitLaneKey(kredensial))
    : { busy: true, sisaDetik: null }
  // Job reguler orchestrator (proses worker) memakai akun yang sama tetapi
  // lane in-memory proses API tidak melihatnya. Tanpa cek ini premium bisa
  // submit menabrak job reguler yang sedang jalan dan estimasi antreannya
  // melangkahi job itu. Latch DB antar-proses dikerjakan jalur lain; di
  // sini cukup baca kesibukannya untuk gate + estimasi.
  const sibukOrk = kredensial ? sibukOrchestratorDetik(kredensial) : 0
  const direservasiLain = laneDireservasi(akun.id) && akun.id !== accountIdReservasiSendiri
  const sisaDiketahui = [
    // Sisa 0 dari job yang est-nya sudah lewat tapi masih jalan bukan
    // "selesai sekarang": perlakukan tidak diketahui (median fallback).
    sisaLane.sisaDetik != null && sisaLane.sisaDetik > 0 ? sisaLane.sisaDetik : null,
    sibukDb.busy && sibukDb.retryAfterSeconds > 0 ? sibukDb.retryAfterSeconds : null,
    sibukOrk > 0 ? sibukOrk : null,
  ].filter((v): v is number => v != null && Number.isFinite(v))
  return {
    akun,
    akses,
    laneBebas: !sibukDb.busy && !sisaLane.busy && sibukOrk === 0 && !direservasiLain,
    // Hanya reservasi submit lain (kepala antrean sedang submit, belum ada
    // job berjalan terpisah) → 0, median kepala dihitung gate dari daftar
    // penunggu depan. Sibuk lain tanpa sisa diketahui → null (median).
    sisaSibukDetik: sisaDiketahui.length
      ? Math.max(...sisaDiketahui)
      : direservasiLain && !sibukDb.busy && !sisaLane.busy && sibukOrk === 0
        ? 0
        : null,
    cookieDitolak: cookieSedangDitolak(akun.id, cookie),
  }
}

/**
 * Gate antrean penunggu premium-web untuk satu akun server (ter-pin, atau
 * terpilih saat pin mati): serial per akun, FIFO dengan kelas prioritas
 * H3 + aging (lihat lib/nexabotPremiumQueue.ts). Retry klien adalah
 * heartbeat penunggu sekaligus heartbeat TTL tiketnya.
 *
 * Mengembalikan hasil 429 antrean (posisi + perkiraan, TANPA label/saldo
 * akun) atau identitas penunggu yang boleh submit. Tiket yang sudah tidak
 * sah gagal cepat 402 di sini, bukan sesudah mengantre lama.
 */
function gateAntreanPremiumWeb(
  req: Request,
  akun: ServerAccount,
  kandidat: PremiumAccountCandidate<ServerAccount>,
  model: string,
  mode: string,
): { lolos: { accountId: string; key: string } } | { hasil: HasilAuthPremiumWeb } {
  const userId = userIdFromRequest(req)
  const headerTiket = req.headers['x-nexabot-charge']
  const mentahTiket = Array.isArray(headerTiket) ? headerTiket[0] : headerTiket
  let usageId: number | null = null
  if (userId && !isAdminUser(userId)) {
    // Heartbeat TTL tiket selama mengantre + validasi awal (kepemilikan,
    // model, belum hangus): antrean panjang tidak boleh berakhir 402
    // kedaluwarsa tepat saat giliran tiba.
    const perpanjangan = perpanjangTiketAntrePremium(
      walletUserIdFor(userId),
      mentahTiket,
      `${model}_${mode}`,
    )
    if (!perpanjangan.ok) {
      return {
        hasil: {
          status: 402,
          error: perpanjangan.reason || 'Pembayaran generate ini belum terverifikasi.',
          labelAkun: akun.label,
        },
      }
    }
    usageId = perpanjangan.usageId ?? null
  }
  const key = usageId
    ? `t:${userId}:${usageId}:${model}_${mode}`
    : `u:${userId ?? 'anon'}:${model}_${mode}`
  const gate = nilaiAntreanPremium({
    accountId: akun.id,
    key,
    model,
    biayaPremium: PREMIUM_WEB_MODELS[model]?.biayaPremium ?? 1.5,
    laneBebas: kandidat.laneBebas,
    sisaJobDetik: kandidat.sisaSibukDetik ?? null,
  })
  if (gate.bolehSubmit) return { lolos: { accountId: akun.id, key } }
  const perkiraanMenit = Math.max(1, Math.round(gate.perkiraanDetik / 60))
  return {
    hasil: {
      status: 429,
      queued: true,
      queuePosition: gate.posisi,
      queueAhead: gate.diDepan,
      estimatedWaitSeconds: gate.perkiraanDetik,
      retryAfterSeconds: gate.retryAfterDetik,
      error:
        `Antrean Premium Generator: posisi ${gate.posisi}` +
        (gate.diDepan > 0 ? ` (${gate.diDepan} generate di depan Anda)` : ' (giliran berikutnya)') +
        `, perkiraan tunggu ±${perkiraanMenit} menit. Permintaan diulang otomatis; saldo belum terpotong untuk percobaan ini.`,
      labelAkun: akun.label,
    },
  }
}

function ringkasAksesPremium(akses: PremiumAccessStatus): string {
  return `${akses.state} (${akses.ringkas})`
}

/**
 * Auth submit premium-web dengan pin akun Premium Credit + cek akses.
 *
 * Kredensial server TIDAK boleh mendarat di akun pool mana pun yang kebetulan
 * bebas: saldo yang terpotong adalah Premium Credit akun itu. Urutannya:
 * cookie pribadi member (pilihan member sendiri, tidak diganti/diblokir) →
 * akun ter-pin (setting admin/env, default label "nuallakoko") → bila pin
 * dimatikan admin, akun cookie dengan akses premium terkonfirmasi aktif.
 * Akun ter-pin yang tidak ketemu/tidak ber-cookie/premium tidak aktif =
 * gagal jelas SEBELUM tiket, tanpa diam-diam memakai saldo akun lain.
 * Failover cadangan ke akun lain juga dimatikan saat pin aktif: 429 lane
 * sibuk dijawab antrean, bukan pindah akun.
 */
async function authPremiumWebSubmit(req: Request, model: string, mode: string): Promise<HasilAuthPremiumWeb> {
  const cookieKlien = req.headers['x-nexabot-cookie']
  const cookiePribadi =
    typeof cookieKlien === 'string' && cookieKlien.trim() && !serverSecrets().has(cookieKlien.trim())
  const awal = premiumWebAuth(req, { membuatJob: true })
  if (cookiePribadi || awal.credential?.source === 'own-cookie') {
    console.log(`[nexabot-local] premium-web submit ${model}/${mode}: cookie pribadi member (tanpa pin akun server)`)
    return { auth: awal, labelAkun: 'cookie pribadi member' }
  }
  // Izin kredensial server / tidak ada cookie sama sekali: pesan existing,
  // jangan bocorkan daftar akun ke yang tidak berhak.
  if (!awal.antrean && Object.keys(awal.headers).length === 0) return { auth: awal }

  const pin = premiumAccountPin()
  const akunCookie = serverAccounts().filter((a) => !!a.cookie)
  const lepasAwal = () => lepasReservasi(awal.accountId)

  if (pin.resolution.source !== 'tanpa-pin') {
    const sumber =
      pin.resolution.source === 'env'
        ? 'pin env NEXABOT_PREMIUM_ACCOUNT'
        : pin.resolution.source === 'setting'
          ? 'pin setting admin'
          : 'pin label default'
    if (!pin.resolution.akun) {
      lepasAwal()
      const daftar = akunCookie.map((a) => `"${a.label}"`).join(', ') || '(tidak ada akun ber-cookie)'
      console.error(
        `[nexabot-local] premium-web submit ${model}/${mode}: akun Premium Credit ter-pin "${pin.resolution.diminta}" (${sumber}) tidak ditemukan di pool ${daftar}`,
      )
      return {
        status: 503,
        error:
          `Akun Premium Credit ter-pin "${pin.resolution.diminta}" tidak ditemukan di pool akun server ` +
          `(akun ber-cookie: ${daftar}). Beri label akun Nexabot bersaldo Premium Credit mengandung ` +
          `"${pin.resolution.diminta}", atau atur pin Akun Premium Credit di panel admin. Saldo belum terpotong untuk percobaan ini.`,
      }
    }
    const akun = pin.resolution.akun
    if (!akun.cookie) {
      lepasAwal()
      console.error(
        `[nexabot-local] premium-web submit ${model}/${mode}: akun ter-pin "${akun.label}" (${sumber}) tidak punya sesi cookie`,
      )
      return {
        status: 503,
        error:
          `Akun Premium Credit ter-pin "${akun.label}" belum punya sesi cookie di server — ` +
          'model premium jalur web hanya menerima cookie. Pasang cookie sesi akun itu di panel admin. Saldo belum terpotong untuk percobaan ini.',
        labelAkun: akun.label,
      }
    }
    const kandidat = await kandidatPremiumWeb(akun, awal.accountId, PREMIUM_WEB_MODELS[model]?.biayaPremium)
    console.log(
      `[nexabot-local] premium-web submit ${model}/${mode}: akun ter-pin "${akun.label}" (${sumber}), ` +
      `akses premium ${ringkasAksesPremium(kandidat.akses)}`,
    )
    if (kandidat.cookieDitolak || kandidat.akses.state === 'tidak-aktif' || kandidat.akses.state === 'ditolak') {
      lepasAwal()
      return {
        status: 402,
        error:
          `Premium Credit akun server ter-pin "${akun.label}" tidak aktif (${kandidat.akses.ringkas}). ` +
          'Top up Premium Credit di akun itu (nexabot.id/credits#premium-credit) atau perbarui cookie sesinya — ' +
          'generate tidak dialihkan ke akun lain. Saldo belum terpotong untuk percobaan ini.',
        labelAkun: akun.label,
      }
    }
    if (kandidat.akses.state !== 'aktif') {
      console.warn(
        `[nexabot-local] premium-web: cek akses akun ter-pin "${akun.label}" ${ringkasAksesPremium(kandidat.akses)} — ` +
        'tetap submit ke akun ter-pin, upstream yang memutuskan',
      )
    }
    if (awal.accountId && awal.accountId !== akun.id) lepasAwal()
    // Gate FIFO penunggu akun ter-pin: lane sibuk (job berjalan / reservasi
    // submit lain / job reguler orchestrator) atau ada penunggu di depan =
    // 429 antrean berposisi, bukan adu retry. Reservasi awal dilepas supaya
    // kepala antrean tidak terblokir reservasi penunggu di belakangnya.
    const gate = gateAntreanPremiumWeb(req, akun, kandidat, model, mode)
    if ('hasil' in gate) {
      lepasAwal()
      return gate.hasil
    }
    reservasiAkun(akun.id)
    const auth = authDariAkun(akun, { cookieSaja: true })
    // Pin berarti tidak ada failover ke saldo akun lain (401/403/429 sekalipun).
    auth.cadangan = undefined
    if (awal.kredensialKlien) auth.kredensialKlien = awal.kredensialKlien
    return { auth, labelAkun: akun.label, antreanGate: gate.lolos }
  }

  // Tanpa pin (admin mematikan): pilih akun cookie berakses premium aktif.
  const kandidat = await Promise.all(akunCookie.map((a) => kandidatPremiumWeb(a, awal.accountId, PREMIUM_WEB_MODELS[model]?.biayaPremium)))
  const pilihan = pilihKandidatPremium(kandidat)
  for (const lewat of pilihan.dilewati) {
    console.log(`[nexabot-local] premium-web: akun "${lewat.label}" dilewati — ${lewat.alasan}`)
  }
  if (!pilihan.kandidat) {
    lepasAwal()
    const daftar = kandidat.map((k) => `"${k.akun.label}" (${ringkasAksesPremium(k.akses)})`).join(', ')
    console.error(`[nexabot-local] premium-web submit ${model}/${mode}: tidak ada akun server ber-Premium Credit aktif: ${daftar}`)
    return {
      status: 402,
      error:
        `Tidak ada akun server yang Premium Credit-nya aktif (dicek: ${daftar || 'tidak ada akun ber-cookie'}). ` +
        'Pasang cookie sesi akun Nexabot bersaldo Premium Credit atau top up di akun server — saldo belum terpotong untuk percobaan ini.',
    }
  }
  const terpilih = pilihan.kandidat
  console.log(
    `[nexabot-local] premium-web submit ${model}/${mode}: akun "${terpilih.akun.label}" dipilih (${pilihan.mode}), ` +
    `akses premium ${ringkasAksesPremium(terpilih.akses)}`,
  )
  if (awal.accountId && awal.accountId !== terpilih.akun.id) lepasAwal()
  // Gate FIFO yang sama per akun terpilih (serial per akun, tidak paralel
  // di akun yang sama) — pin mati tidak berarti adu retry tanpa urutan.
  const gate = gateAntreanPremiumWeb(req, terpilih.akun, terpilih, model, mode)
  if ('hasil' in gate) {
    lepasAwal()
    return gate.hasil
  }
  reservasiAkun(terpilih.akun.id)
  const auth = authDariAkun(terpilih.akun, { cookieSaja: true })
  // Cadangan failover hanya akun lain yang juga layak premium, bukan pool bebas.
  const cadangan = pilihKandidatPremium(kandidat.filter((k) => k.akun.id !== terpilih.akun.id)).kandidat
  auth.cadangan = cadangan
    ? {
        headers: sessionHeaders(cadangan.akun.cookie as string),
        credential: { kind: 'cookie', source: 'master', secret: cadangan.akun.cookie as string },
        accountId: cadangan.akun.id,
        labelAkun: cadangan.akun.label,
      }
    : undefined
  if (awal.kredensialKlien) auth.kredensialKlien = awal.kredensialKlien
  return { auth, labelAkun: terpilih.akun.label, antreanGate: gate.lolos }
}

router.post('/premium-web', async (req: Request, res: Response) => {
  const body = req.body ?? {}
  const model = String(body.model || '').trim().toLowerCase()
  const spec = PREMIUM_WEB_MODELS[model]
  if (!spec) {
    return res.status(400).json({ ok: false, error: model === 'seedance25flash' ? 'Seedance 2.5 Flash Premium sudah dihapus — pakai Seedance di Premium Beta (Rp1.000/video). Saldo tidak terpotong.' : 'Model premium jalur web harus happywan45, seedance26flash, klingmotion3, atau minimax-h3.' })
  }
  const mode = String(body.mode || '').trim().toLowerCase() || (model === 'klingmotion3' ? 'motion' : 't2v')
  if (!spec.modes.includes(mode)) {
    return res.status(400).json({ ok: false, error: `Mode ${spec.label} harus ${spec.modes.join(', ')}.` })
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt || prompt.length > spec.promptMaks) {
    return res.status(400).json({ ok: false, error: `Prompt ${spec.label} wajib diisi, maks ${spec.promptMaks.toLocaleString('id-ID')} karakter.` })
  }
  const gambar: unknown[] = Array.isArray(body.images) ? body.images : typeof body.image === 'string' ? [body.image] : []
  const videoRef: unknown[] = Array.isArray(body.reference_videos) ? body.reference_videos
    : typeof body.video === 'string' ? [body.video] : []
  const valid = (v: unknown, prefix: string, maks: number) => dataUriVideoAtauGambarValid(v, prefix, maks)
  if (!gambar.every((v) => valid(v, 'data:image/', PREMIUM_WEB_MEDIA_MAKS.gambar))) {
    return res.status(400).json({ ok: false, error: `${spec.label} menerima gambar data URI yang valid (maks ±8 MB per gambar).` })
  }
  if (!videoRef.every((v) => valid(v, 'data:video/', PREMIUM_WEB_MEDIA_MAKS.video))) {
    return res.status(400).json({ ok: false, error: `${spec.label} menerima video data URI yang valid.` })
  }
  if (mode === 't2v' && (gambar.length || videoRef.length)) {
    return res.status(400).json({ ok: false, error: `${spec.label} t2v tidak menerima media input.` })
  }
  const i2vMaks = spec.i2vGambarMaks ?? 2
  if (mode === 'i2v' && (gambar.length < 1 || gambar.length > i2vMaks || videoRef.length)) {
    return res.status(400).json({ ok: false, error: `${spec.label} i2v butuh 1-${i2vMaks} gambar, tanpa video.` })
  }
  if (mode === 'r2v') {
    const total = gambar.length + videoRef.length
    if (total < 1) {
      return res.status(400).json({ ok: false, error: `${spec.label} r2v butuh minimal 1 media referensi (gambar/video).` })
    }
    if (gambar.length > (spec.r2vGambarMaks ?? 0) || videoRef.length > (spec.r2vVideoMaks ?? 0) || total > (spec.r2vTotalMaks ?? 0)) {
      return res.status(400).json({ ok: false, error: `${spec.label} r2v menerima maks total ${spec.r2vTotalMaks} lampiran (gambar maks ${spec.r2vGambarMaks}, video maks ${spec.r2vVideoMaks}).` })
    }
  }
  if (mode === 'motion' && (gambar.length !== 1 || videoRef.length !== 1)) {
    return res.status(400).json({ ok: false, error: 'Kling Motion Control 3.0 butuh tepat 1 gambar karakter + 1 video gerakan.' })
  }
  let aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim()
    : typeof body.aspect === 'string' ? body.aspect.trim() : ''
  if (!aspectRatio) aspectRatio = '16:9'
  if (spec.aspects.length && !spec.aspects.includes(aspectRatio)) {
    return res.status(400).json({ ok: false, error: `Aspect ratio ${spec.label} tidak valid (${spec.aspects.join(', ')}).` })
  }
  let resolution = spec.resolusiTetap || ''
  if (model === 'klingmotion3') {
    resolution = String(body.resolution || '720p').trim().toLowerCase()
    if (resolution !== '720p' && resolution !== '1080p') {
      return res.status(400).json({ ok: false, error: 'Resolusi Kling Motion Control 3.0 harus 720p atau 1080p.' })
    }
  }

  let duration: number | undefined
  if (spec.resolusiPilihan) {
    resolution = String(body.resolution || '720p').trim().toLowerCase()
    if (!spec.resolusiPilihan.includes(resolution)) {
      return res.status(400).json({ ok: false, error: `Resolusi ${spec.label} harus ${spec.resolusiPilihan.join(' atau ')}.` })
    }
    // Tanpa default diam-diam: durasi pilihan user wajib terkirim persis.
    // Default 10 di sini pernah menutupi field yang hilang dari klien,
    // sehingga pilihan 15 detik menghasilkan video 10 detik.
    duration = Number(body.duration_sec ?? body.duration)
    if (!Number.isInteger(duration) || duration < (spec.durasiMin ?? 5) || duration > (spec.durasiMaks ?? 15)) {
      return res.status(400).json({ ok: false, error: `Durasi ${spec.label} harus ${spec.durasiMin}-${spec.durasiMaks} detik.` })
    }
  }

  const hasilAuth = await authPremiumWebSubmit(req, model, mode)
  if (!hasilAuth.auth) {
    const retryAfter = hasilAuth.retryAfterSeconds ?? 30
    if (hasilAuth.queued) res.setHeader('Retry-After', String(retryAfter))
    return res.status(hasilAuth.status ?? 503).json({
      ok: false,
      // Posisi + perkiraan antrean untuk UI member; label/saldo akun
      // server sengaja TIDAK ikut di body ini.
      ...(hasilAuth.queued
        ? {
            queued: true,
            retry_after_seconds: retryAfter,
            queue_position: hasilAuth.queuePosition ?? 1,
            ahead: hasilAuth.queueAhead ?? 0,
            estimated_wait_seconds: hasilAuth.estimatedWaitSeconds ?? retryAfter,
          }
        : {}),
      error: hasilAuth.error || 'Akun Premium Credit server belum siap.',
    })
  }
  const auth = hasilAuth.auth
  if (auth.antrean) {
    return jawabAntreanAuth(res, auth.error)
  }
  if (Object.keys(auth.headers).length === 0) {
    if (hasilAuth.antreanGate) selesaiAntreanPremium(hasilAuth.antreanGate.accountId, hasilAuth.antreanGate.key)
    return res.status(400).json({ ok: false, error: auth.error || 'Model premium jalur web butuh sesi cookie ARKX Nxbot (API key tidak diterima).' })
  }
  // Tiket yang heartbeat antreannya segar tetap sah melewati TTL biasa:
  // member sudah mengantre sah, gilirannya tidak boleh gagal kedaluwarsa.
  const tiket = tiketServer(req, auth, 'submit', `${model}_${mode}`, { izinkanPerpanjangAntre: true })
  if (!tiket.ok) {
    lepasReservasi(auth.accountId)
    if (hasilAuth.antreanGate) selesaiAntreanPremium(hasilAuth.antreanGate.accountId, hasilAuth.antreanGate.key)
    return res.status(tiket.status ?? 402).json({ ok: false, error: tiket.reason })
  }

  // Urutan media mengikuti composer web: video sebelum gambar. Bentuk body
  // meniru composer web persis (media selalu array, ratio, resolution angka,
  // use_unlimited true, tanpa duration/voice/aspect) — lihat
  // lib/nexabotPremiumWebBody.ts. Aspect klien diteruskan juga untuk Kling
  // agar ratio Landscape/Portrait-nya mengikuti pilihan member.
  // Jaminan rasio i2v di server (sama seperti NexaVids/HappyWAN di atas):
  // frame awal/akhir di-crop ke aspect_ratio perintah sebelum submit,
  // karena upstream premium-web mengikuti rasio frame sumber.
  const gambarSiap = mode === 'i2v' && gambar.length ? await cropGambarListKeRasio(gambar, aspectRatio) : gambar
  const media = [...videoRef, ...gambarSiap]
  const upstreamBody = premiumWebUpstreamBody({
    model,
    mode,
    prompt,
    media,
    aspectRatio,
    resolution,
    duration,
  })
  console.log(
    `[nexabot-local] POST /api/premium/generate (model: ${model}, mode: ${mode}, akun: "${hasilAuth.labelAkun || auth.labelAkun || 'tidak diketahui'}")`,
  )
  // Fetch same-origin web hanya memasang Content-Type; browser menambahkan
  // cookie/origin/referer halaman Premium Generator/UA. Samakan referer-nya.
  const headerPremiumWeb = (headers: Record<string, string>) => ({
    ...headers,
    'Referer': `${NEXABOT_BASE}/premium-generator`,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  })
  const hasil = await relayUpstream(res, 'submit', `${NEXABOT_BASE}/api/premium/generate`, {
    method: 'POST',
    headers: headerPremiumWeb(auth.headers),
    body: JSON.stringify(upstreamBody),
  }, {
    kredensialServer: auth.credential?.source === 'master',
    credential: auth.credential,
    accountId: auth.accountId,
    cadangan: auth.cadangan && {
      ...auth.cadangan,
      headers: headerPremiumWeb(auth.cadangan.headers),
      url: `${NEXABOT_BASE}/api/premium/generate`,
      body: JSON.stringify(upstreamBody),
    },
    // Penolakan Premium Credit upstream menyebut akun yang dipakai supaya
    // admin langsung tahu cookie akun mana yang saldonya bermasalah.
    tambahanPesanError: (status, text, accountId) => {
      // Sejak 21 Des 2026 (~04:25 UTC) endpoint web premium upstream menolak
      // semua model magnific (happywan45/seedance25flash/seedance26flash/
      // klingmotion3) dengan validasi "model must be one of: happywan,
      // nexavids" — terkonfirmasi langsung ke upstream (body composer web
      // maupun format terpadu sama-sama ditolak). Terjemahkan ke pesan
      // yang jelas untuk pengguna/member, bukan teks validasi mentah.
      if (/model must be one of/i.test(text)) {
        console.error(`[nexabot-local] premium-web ditolak upstream (HTTP ${status}, model=${model}): ${text.slice(0, 200)}`)
        return `Model premium ${spec.label} sedang tidak tersedia di upstream nexabot.id (jalur premium-web berubah) — coba lagi nanti.`
      }
      if (!/premium credit/i.test(text)) return null
      const label =
        serverAccounts().find((a) => a.id === accountId)?.label ||
        hasilAuth.labelAkun ||
        auth.labelAkun
      if (accountId) lupakanCacheAksesPremium(accountId)
      console.error(
        `[nexabot-local] premium-web ditolak upstream (HTTP ${status}) di akun "${label || 'tidak diketahui'}": ${text.slice(0, 200)}`,
      )
      // Label/saldo akun server hanya untuk log admin, tidak ke member.
      return null
    },
  })
  lepasReservasi(auth.accountId)
  if (hasil) {
    selesaikanRelay(req, tiket, hasil.status, hasil.text)
    if (!hasil.antreanPenuh) recordUpstreamUsage({
      req,
      route: 'premium-web',
      statusCode: hasil.status,
      bodyText: hasil.text,
      credential: auth.kredensialKlien && hasil.credential === auth.credential
        ? auth.kredensialKlien
        : hasil.credential,
    })
    // Nasib penunggu gate: job lahir / gagal terminal = lepas dari antrean
    // (lane sekarang dipegang job itu, penunggu berikutnya jadi kepala).
    // 429 antrean relay / rate-limit upstream = penunggu TETAP di posisinya
    // dan heartbeat TTL tiketnya disegarkan, karena reservasi tiket baru
    // saja dilepas jalur 429 — retry berikutnya tidak boleh kehilangan
    // posisi maupun gagal tiket kedaluwarsa.
    const jobBaru = jobIdDari(hasil.text)
    if (hasilAuth.antreanGate) {
      if (upstreamMembuatJob(hasil.status, hasil.text) && jobBaru) {
        selesaiAntreanPremium(hasilAuth.antreanGate.accountId, hasilAuth.antreanGate.key)
        catatJobPremiumMulai(jobBaru, model)
      } else if (hasil.antreanPenuh || hasil.status === 429) {
        const userId = userIdFromRequest(req)
        if (userId && tiket.usageId) {
          perpanjangTiketAntrePremium(walletUserIdFor(userId), tiket.usageId, `${model}_${mode}`, {
            paksaSetelah429: true,
          })
        }
      } else {
        selesaiAntreanPremium(hasilAuth.antreanGate.accountId, hasilAuth.antreanGate.key)
      }
    } else if (upstreamMembuatJob(hasil.status, hasil.text) && jobBaru) {
      // Cookie pribadi member: tanpa gate, tapi durasinya tetap sampel
      // median model untuk estimasi antrean akun server.
      catatJobPremiumMulai(jobBaru, model)
    }
  } else if (hasilAuth.antreanGate) {
    // Relay gagal total (respons sudah terkirim): klien tidak retry,
    // jangan blokir kepala antrean sampai TTL penunggu habis.
    selesaiAntreanPremium(hasilAuth.antreanGate.accountId, hasilAuth.antreanGate.key)
  }
})

router.get('/premium-web/job/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = premiumWebAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Model premium jalur web butuh sesi cookie ARKX Nxbot (API key tidak diterima).' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  const hasil = await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/premium/jobs/${jobId}`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
  if (!hasil) return
  if (hasil.status === 404) {
    if (selesaiLane(jobId)) console.log(`[nexabot-local] job premium-web ${jobId} hilang (404) — kunci lane dilepas`)
    catatJobPremiumSelesai(jobId)
    lupakanAkunJob(jobId)
    return
  }
  if (hasil.status >= 200 && hasil.status < 300) {
    if (isNexabotJobFinishedText(hasil.text)) {
      if (selesaiLane(jobId)) console.log(`[nexabot-local] job premium-web ${jobId} selesai — kunci lane dilepas`)
      // Sampel durasi nyata untuk median estimasi antrean berikutnya.
      catatJobPremiumSelesai(jobId)
      if (isNexabotJobFailedText(hasil.text)) refundTiketJobGagal(jobId)
    } else {
      sentuhLane(jobId)
    }
  }
})

router.get('/premium-web/download/:id', async (req: Request, res: Response) => {
  const jobId = String(req.params.id || '')
  const auth = premiumWebAuth(req, { bacaSaja: true, jobId })
  if (jobId && !jobServerBolehDiakses(req, auth, jobId)) {
    return res.status(404).json({ ok: false, error: 'Job ARKX Nxbot tidak ditemukan untuk akun ini' })
  }
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Model premium jalur web butuh sesi cookie ARKX Nxbot (API key tidak diterima).' })
  }
  if (!jobId) return res.status(400).json({ ok: false, error: 'Missing job id' })
  await streamHasilJob(res, jobId, `${NEXABOT_BASE}/api/premium/jobs/${jobId}/download`, `nexabot-premium-${jobId}.mp4`, auth.headers)
})

router.post('/premium-web/save/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.id || '')
  // Model premium-web bukan Omni Flash 1.2: tidak ber-watermark,
  // simpan langsung tanpa pembersihan (kebijakan 27 Des 2026).
  await simpanHasilJob(req, res, jobId, `${NEXABOT_BASE}/api/premium/jobs/${jobId}/download`, { cookieSaja: true, pembersih: 'tidak' })
})

router.get('/premium-web/access', async (req: Request, res: Response) => {
  // Admin: ringkasan akses premium SEMUA akun server ber-cookie + pin yang
  // berlaku, supaya akun mana yang saldonya aktif kelihatan tanpa menebak.
  // Bentuk {ok, access, active} dipertahankan; detail per akun di `accounts`.
  const userId = userIdFromRequest(req)
  if (userId && isAdminUser(userId)) {
    const pin = premiumAccountPin()
    const accounts = await premiumAccessAccountViews(serverAccounts(), {
      base: NEXABOT_BASE,
      pinnedId: pin.resolution.akun?.id ?? null,
      segar: true,
    })
    const aktif = accounts.filter((a) => a.state === 'aktif').length
    return res.json({
      ok: true,
      active: aktif,
      access: { accounts },
      accounts,
      premium_account: {
        setting: pin.setting,
        env: pin.env,
        source: pin.resolution.source,
        diminta: pin.resolution.diminta,
        account_id: pin.resolution.akun?.id ?? null,
        label: pin.resolution.akun?.label ?? null,
        tidak_ketemu: pin.resolution.tidakKetemu,
      },
    })
  }
  const auth = premiumWebAuth(req, { bacaSaja: true })
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Model premium jalur web butuh sesi cookie ARKX Nxbot (API key tidak diterima).' })
  }
  await relayUpstream(res, 'job', `${NEXABOT_BASE}/api/premium/access`, {
    method: 'GET',
    headers: { ...auth.headers, 'Accept': 'application/json' },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
})

// ── Daftar mode/model yang tersedia ─────────────────────────────────────
router.get('/modes', async (req: Request, res: Response) => {
  const auth = resolveUpstreamAuth(req, { bacaSaja: true })
  if (Object.keys(auth.headers).length === 0) {
    return res.status(400).json({ ok: false, error: auth.error || 'Missing X-Api-Key header' })
  }

  console.log(`[nexabot-local] GET /api/v1/modes`)
  await relayUpstream(res, 'modes', `${NEXABOT_BASE}/api/v1/modes`, {
    method: 'GET',
    headers: {
      ...auth.headers,
      'Accept': 'application/json',
    },
  }, { kredensialServer: auth.credential?.source === 'master', credential: auth.credential, cadangan: auth.cadangan })
})

export default router
