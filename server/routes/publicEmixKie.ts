import { Router, type Request, type Response } from 'express'
import { userIdFromToken } from '../lib/appToken.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { isAdminUser, keyEligibility } from '../lib/providerMasterKey.js'
import { canAccessProviderJob, claimChargeTicket, noteChargeTicketJob, pesanJobTidakDitemukan, recordProviderJobOwner, refundChargeTicketForJob, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { validateKieSubmitParams } from '../../shared/relayParamBinding.js'
import { autoRefundUsage } from '../lib/autoRefund.js'
import {
  kieBodyCode,
  kiePoolCandidates,
  kiePoolMarkFailure,
  kiePoolMarkSuccess,
  kiePoolTokenById,
  kieRememberTaskToken,
  kieTaskTokenId,
  type KiePoolCandidate,
} from '../lib/kiePool.js'
import { kieTaskState } from '../lib/kieStatus.js'
import { isKieRelayAction, kieRelayTarget } from '../lib/providerRelay.js'
import { kieUpstreamFetch } from '../lib/kieTransport.js'
import { diskPublicUrl, makeSecureStorageKey, storeMedia } from '../lib/mediaStorage.js'
import { resolveMediaTypeFromBytes, UploadError } from '../lib/uploadGuards.js'

const router = Router()
router.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Token, X-Provider-Charge')
  if (_req.method === 'OPTIONS') return res.status(200).end()
  next()
})

/** Penanda "pakai token server" — sama dengan src/lib/providerServerKey.ts. */
const SERVER_KEY_SENTINEL = '__arkxmotion_server_key__'

/**
 * Relay Kie AI (Motion Control, Suno Music, Edit Gambar Seedream).
 * Provider Emix AI dihapus 2026-12-08 — hanya Kie AI yang dilayani.
 * Nama file & path `/api/public/emixkie` sengaja dipertahankan supaya
 * klien lama tidak perlu diubah; endpoint Emix upstream sudah tidak ada.
 */
// Host/path upstream Kie terkunci whitelist providerRelay.kieRelayTarget:
// klien hanya menyebut action (submit/status/credit/upload), tidak pernah
// host/path. Upload memakai host file Kie (kieai.redpandaai.co) lewat server
// karena banyak jaringan browser tidak menjangkaunya langsung.
// Pool server dua kind (kieTransport.ts): 'key' = API key Bearer ke endpoint
// resmi; 'web' = cookie login kie.ai lewat forwarder playground untuk
// submit/status + endpoint kredit web. Suno dan upload redpanda tetap
// key-only (mapping web Suno belum terbukti; upload web butuh Turnstile) —
// upload tanpa kandidat key tapi ada web jatuh ke storage server (R2/disk)
// dengan URL publik berkunci acak, bentuk respons sama.

const KIE_IMAGE_EDIT_MODELS: readonly string[] = [
  'seedream/5-pro-image-to-image',
  'seedream/5-flash-image-to-image',
  'seedream/5-lite-image-to-image',
]
const KIE_IMAGE_ASPECTS: readonly string[] = ['1:1', '9:16', '16:9', '3:4', '4:3', '2:3', '3:2']
const KIE_IMAGE_QUALITIES: readonly string[] = ['basic', 'high']
const KIE_IMAGE_FORMATS: readonly string[] = ['png', 'jpeg']

/**
 * Validasi payload edit gambar Kie AI (Seedream 5.0 image-to-image, dokumen
 * resmi docs.kie.ai). Mengembalikan pesan error berbahasa Indonesia, atau
 * null bila payload sah — atau bila modelnya bukan edit gambar (bukan
 * urusan validator ini). Klien memvalidasi hal yang sama sebelum submit
 * (`src/lib/kieImage.ts`); relay tetap memeriksa ulang supaya payload
 * curang tidak lolos ke upstream.
 */
function kieImageEditError(payload: any): string | null {
  if (!payload || typeof payload !== 'object') return null
  if (!KIE_IMAGE_EDIT_MODELS.includes(String(payload.model || ''))) return null
  const input = payload.input
  if (!input || typeof input !== 'object') return 'Input edit gambar Kie AI tidak lengkap'
  const prompt = String(input.prompt || '').trim()
  if (!prompt) return 'Prompt edit gambar wajib diisi'
  if (prompt.length > 4000) return 'Prompt terlalu panjang (maks 4000 karakter)'
  const urls = input.image_urls
  if (!Array.isArray(urls) || urls.length < 1) return 'Edit gambar Kie AI butuh minimal 1 URL referensi'
  if (urls.length > 10) return 'Edit gambar Kie AI maksimal 10 URL referensi'
  for (const u of urls) {
    if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) {
      return 'URL referensi Kie AI harus URL publik http(s)'
    }
  }
  if (input.aspect_ratio != null && !KIE_IMAGE_ASPECTS.includes(String(input.aspect_ratio))) {
    return `aspect_ratio tidak dikenal: ${input.aspect_ratio}`
  }
  if (input.quality != null && !KIE_IMAGE_QUALITIES.includes(String(input.quality))) {
    return `quality tidak dikenal: ${input.quality}`
  }
  if (input.output_format != null) {
    // "jpg" bukan nilai resmi Kie (hanya png/jpeg) — tolak dengan pesan
    // jelas (live 2026-12-08: Kie menolak output_format "jpg").
    if (String(input.output_format).toLowerCase() === 'jpg') {
      return 'output_format "jpg" tidak diterima Kie AI — pakai "jpeg"'
    }
    if (!KIE_IMAGE_FORMATS.includes(String(input.output_format))) {
      return `output_format tidak dikenal: ${input.output_format}`
    }
  }
  return null
}

function errorOf(data: any, httpStatus: number): string {
  // Pesan upstream (msg) diutamakan apa pun kode bodynya: respons Kie
  // kadang datang tanpa field code (mis. {msg:"Credits insufficient"}),
  // dan pesan itu yang dibutuhkan klien untuk memutuskan fallback/rotasi.
  if (data?.msg) return String(data.msg)
  if (data?.error) return String(data.error)
  return `Penyedia API mengembalikan HTTP ${httpStatus}`
}

function appUserId(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : h)
}

function chargeIdOf(req: Request): unknown {
  const h = req.headers['x-provider-charge']
  return Array.isArray(h) ? h[0] : h
}

/** Token pool Kie untuk request baca/upload: afinitas task dulu, lalu round-robin. */
function kieTokenForRead(taskId?: string): KiePoolCandidate | null {
  if (taskId) {
    const id = kieTaskTokenId(taskId)
    if (id !== null) {
      // Polling tidak memakai kredit: pakai token pembuat task walau pool
      // sedang menandainya cooldown/rejected. Token lain tidak mengenal
      // task ini — fallback ke token lain hanya menghasilkan error yang
      // menyesatkan ("task tidak ditemukan") untuk job yang sebenarnya sehat.
      const tetap = kiePoolTokenById(id, { allowUnusable: true })
      if (tetap) return tetap
    }
  }
  return kiePoolCandidates()[0] ?? null
}

/**
 * Status efektif panggilan upstream. Kie mengembalikan error sebagai
 * HTTP 200 + kode di body (`{"code":402,"msg":"Insufficient credits"}` —
 * docs.kie.ai), jadi klasifikasi kegagalan (invalid / saldo habis / rate
 * limit / validasi) harus memakai kode body bila ada, bukan status HTTP.
 */
function effectiveStatus(data: any, httpStatus: number): number {
  return kieBodyCode(data) ?? httpStatus
}

function isCreditErrorMessage(msg: string): boolean {
  return /insufficient|not enough|balance|credit|quota|top.?up|402/i.test(msg)
}

router.post('/', async (req: Request, res: Response) => {
  const { action, provider, apiKey, payload, taskId, folder, fileName, mimeType, dataBase64 } = req.body || {}
  if (!apiKey || typeof apiKey !== 'string') {
    return res.status(400).json({ ok: false, error: 'API key wajib diisi' })
  }
  if (provider === 'emix') {
    return res.status(400).json({ ok: false, error: 'Provider Emix AI sudah dihapus — gunakan Kie AI' })
  }
  if (provider !== 'kie') {
    return res.status(400).json({ ok: false, error: 'Provider tidak dikenal' })
  }
  // Whitelist action→host/path SEBELUM jalur kunci server mengklaim tiket
  // (charge): action lain tidak pernah diteruskan ke host/path mana pun dan
  // tiket yang dibawa pemanggil tidak terpakai oleh penolakan ini.
  if (!isKieRelayAction(action)) {
    return res.status(400).json({ ok: false, error: `Action tidak dikenal: ${action}` })
  }

  // ── Jalur kunci server (Kie AI saja) ───────────────────────────────────
  // Klien mengirim apiKey = sentinel + header X-App-Token (JWT app) dan,
  // untuk submit, X-Provider-Charge (usage_id dari /api/kie-wallet/deduct).
  // Relay memasang token dari pool Kie; nilai token tidak pernah sampai ke
  // browser. Jalur kunci member (Kie) di bawah tetap tanpa auth,
  // seperti sebelumnya.
  const isServerKey = apiKey === SERVER_KEY_SENTINEL
  let serverUserId: number | null = null
  let serverWalletUserId: number | null = null
  let serverUsageId: number | null = null
  let serverAdmin = false

  if (isServerKey) {
    if (provider !== 'kie') {
      return res.status(400).json({ ok: false, error: 'Kunci server hanya tersedia untuk provider Kie AI' })
    }
    serverUserId = appUserId(req)
    if (!serverUserId) {
      return res.status(401).json({ ok: false, error: 'Kunci server Kie AI hanya untuk member yang login' })
    }
    serverWalletUserId = walletUserIdFor(serverUserId)
    const izin = keyEligibility('kie', serverWalletUserId)
    if (!izin.ok) return res.status(402).json({ ok: false, error: izin.reason })
    serverAdmin = isAdminUser(serverUserId)

    // Submit = membuat job (memakai kredit upstream): wajib membawa tiket
    // pembayaran, kecuali admin yang tidak dipotong. Baca/upload/status
    // cukup identitas + kelayakan di atas.
    if (action === 'submit' && !serverAdmin) {
      // Binding tarif rata: model/mode resolusi/field submit harus katalog
      // yang dijual, divalidasi sebelum tiket diklaim.
      const salahParam = validateKieSubmitParams(payload)
      if (salahParam) return res.status(400).json({ ok: false, error: salahParam })
      const cek = claimChargeTicket('kie', serverWalletUserId, chargeIdOf(req), payload?.model)
      if (!cek.ok) {
        return res.status(402).json({ ok: false, error: cek.reason || 'Pembayaran generate ini belum terverifikasi.' })
      }
      serverUsageId = cek.usageId ?? null
    }
  }

  // Token efektif untuk panggilan upstream ini.
  let poolToken: KiePoolCandidate | null = null
  // Upload redpanda hanya menerima API key: token web tidak pernah dipakai
  // untuk upload. Bila tidak ada kandidat key tapi ada web, upload jatuh
  // ke storage server sendiri (lihat cabang upload di bawah).
  let uploadFallbackStorage = false
  const resolvePoolToken = (): KiePoolCandidate | null => {
    if (!isServerKey) return null
    if (action === 'status') return kieTokenForRead(typeof taskId === 'string' ? taskId : undefined)
    if (action === 'upload') return kiePoolCandidates({ kinds: ['key'] })[0] ?? null
    return kiePoolCandidates()[0] ?? null
  }
  if (isServerKey && action !== 'submit') {
    poolToken = resolvePoolToken()
    if (!poolToken && action === 'upload' && kiePoolCandidates({ kinds: ['web'] }).length > 0) {
      uploadFallbackStorage = true
    }
    if (!poolToken && !uploadFallbackStorage) {
      return res.status(400).json({ ok: false, error: 'Token master Kie AI belum diatur admin — top up tidak bisa dipakai dulu' })
    }
  }
  const effectiveKey = isServerKey ? (poolToken?.token ?? '') : apiKey
  // Target tetap dari whitelist; action sudah divalidasi di atas.
  const targetUrl = (a: 'submit' | 'credit' | 'upload') => kieRelayTarget(a)!.url
  // Panggilan submit/status/credit sesuai kind token efektif: pool server
  // mengikuti kind kandidatnya (key Bearer / web cookie+forwarder); kunci
  // member selalu API key Bearer seperti sebelumnya.
  const upstreamKie = (a: 'submit' | 'status' | 'credit', opts?: { taskId?: string; body?: string; timeoutMs: number }) =>
    isServerKey && poolToken
      ? kieUpstreamFetch(poolToken.kind, poolToken.token, a, { taskId: opts?.taskId, body: opts?.body, signal: AbortSignal.timeout(opts?.timeoutMs ?? 30_000) })
      : kieUpstreamFetch('key', apiKey, a, { taskId: opts?.taskId, body: opts?.body, signal: AbortSignal.timeout(opts?.timeoutMs ?? 30_000) })

  /** Upstream menolak sebelum job dibuat → tiket dilepas & saldo dikembalikan. */
  const refundServerTicket = () => {
    if (serverUsageId == null) return
    releaseChargeTicket('kie', serverUsageId)
    const hasil = autoRefundUsage('kie_usage', 'kie_balance', serverUsageId)
    if (hasil.refunded) {
      console.warn(`[emixkie] submit Kie ditolak upstream — saldo dikembalikan otomatis: Rp ${hasil.amount}`)
    }
  }

  try {
    if (action === 'upload') {
      // Upload file dijalankan server-side: browser user tidak menjangkau
      // host upload Kie langsung sehingga fetch browser melempar
      // "Failed to fetch" dan memicu rotasi key yang sia-sia.
      if (provider !== 'kie') {
        return res.status(400).json({ ok: false, error: 'Upload file hanya tersedia untuk provider kie' })
      }
      if (typeof dataBase64 !== 'string' || !dataBase64) {
        return res.status(400).json({ ok: false, error: 'File (dataBase64) wajib diisi' })
      }
      const buf = Buffer.from(dataBase64, 'base64')
      if (!buf.length) {
        return res.status(400).json({ ok: false, error: 'File kosong atau base64 tidak valid' })
      }
      if (buf.length > 64 * 1024 * 1024) {
        return res.status(400).json({ ok: false, error: 'File terlalu besar (maks 64 MB)' })
      }
      if (uploadFallbackStorage) {
        // Tidak ada kandidat API key, hanya web-auth: upload web Kie butuh
        // Turnstile (belum terbukti dari server), jadi file disimpan ke
        // storage server sendiri (R2 bila dikonfigurasi, selain itu disk)
        // dan URL publiknya dipakai sebagai input URL submit web. Kunci
        // objek UUID kriptografis (URL = satu-satunya pengaman), tipe dari
        // magic bytes (klaim klien tidak dipercaya), respons sama bentuknya
        // dengan upload Kie: { downloadUrl }.
        let media: { mimeType: string; ext: string }
        try {
          media = resolveMediaTypeFromBytes(buf, String(mimeType || ''), String(fileName || ''))
        } catch (err) {
          if (err instanceof UploadError) return res.status(err.status).json({ ok: false, error: err.message })
          throw err
        }
        const stored = await storeMedia(buf, {
          ext: media.ext,
          mimeType: media.mimeType,
          prefix: 'kie-uploads',
          key: makeSecureStorageKey('kie-uploads', media.ext),
        })
        return res.json({ ok: true, data: { downloadUrl: stored.cdnUrl || diskPublicUrl(req, stored.key) } })
      }
      const fd = new FormData()
      fd.append(
        'file',
        new Blob([new Uint8Array(buf)], { type: String(mimeType || 'application/octet-stream') }),
        String(fileName || 'file.bin').split(/[\\/]/).pop()!.slice(0, 120) || 'file.bin',
      )
      fd.append('uploadPath', /^[A-Za-z0-9][A-Za-z0-9/_-]{0,80}$/.test(String(folder || '')) && !String(folder).includes('..') ? String(folder) : 'arkxmotion')
      // Content-Type multipart harus dibuat oleh FormData agar boundary-nya benar.
      // Upload hanya jalur API key (member / kandidat key pool).
      const upstream = await fetch(targetUrl('upload'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${effectiveKey}` },
        body: fd,
        signal: AbortSignal.timeout(180_000),
      })
      const data: any = await upstream.json().catch(() => null)
      const url = String(data?.data?.downloadUrl || '')
      if (!upstream.ok || (data?.code && data.code !== 200) || !url) {
        if (isServerKey && poolToken && [401, 403].includes(effectiveStatus(data, upstream.status))) {
          kiePoolMarkFailure(poolToken.id, 'invalid', errorOf(data, upstream.status))
        }
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      if (isServerKey && poolToken) kiePoolMarkSuccess(poolToken.id)
      return res.json({ ok: true, data: { downloadUrl: url } })
    }

    if (action === 'submit') {
      const isMotion = Array.isArray(payload?.input?.input_urls) && Array.isArray(payload?.input?.video_urls)
      const isMusic = String(payload?.model || '').startsWith('ai-music-api/') && !!payload?.input && typeof payload.input === 'object'
      const isImageEdit = typeof payload?.model === 'string' && KIE_IMAGE_EDIT_MODELS.includes(payload.model as any)
      if (!payload?.model || (!isMotion && !isMusic && !isImageEdit)) {
        refundServerTicket()
        return res.status(400).json({ ok: false, error: 'Payload generate tidak lengkap' })
      }
      // Edit gambar Seedream: tolak field yang tidak sah sebelum tiket/job
      // terpakai — token lain akan ditolak dengan cara yang sama, jadi tidak
      // ada gunanya mencoba rotasi.
      if (isImageEdit) {
        const errMsg = kieImageEditError(payload)
        if (errMsg) {
          refundServerTicket()
          return res.status(400).json({ ok: false, error: errMsg })
        }
      }

      // Jalur kunci member: satu kali percobaan seperti sebelumnya.
      if (!isServerKey) {
        const upstream = await upstreamKie('submit', { body: JSON.stringify(payload), timeoutMs: 120_000 })
        const data: any = await upstream.json().catch(() => null)
        const bodyCode = kieBodyCode(data)
        const memberTask = data?.data?.taskId || data?.data?.task_id || data?.data?.id || data?.taskId
        // Sukses = HTTP ok + code 200 (atau tanpa code TAPI ada taskId).
        // Respons 200 tanpa code dan tanpa taskId (mis. {msg:"Credits
        // insufficient"}) bukan sukses — teruskan sebagai error supaya
        // klien bisa fallback ke token pool server.
        if (!upstream.ok || (bodyCode !== null && bodyCode !== 200) || (bodyCode === null && !memberTask)) {
          return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
        }
        return res.json({ ok: true, data: data?.data || data })
      }

      // Jalur kunci server: coba token pool bergilir sampai ada yang diterima.
      // Token yang ditolak (401/403) atau kehabisan kredit (402 / pesan
      // insufficient credit) ditandai lalu dilewati ke token berikutnya;
      // token sehat yang menerima job dicatat afinitasnya untuk polling.
      // Satu generate = satu tiket /deduct: rotasi di dalam loop ini tidak
      // memotong saldo dua kali, dan bila SEMUA token habis/ditolak, saldo
      // dikembalikan penuh (refundServerTicket di bawah).
      // Suno key-only: mapping body web /api/v1/generate + bentuk respons
      // record-info-nya belum terbukti jelas, jadi kandidat web tidak
      // eligible untuk model Suno (generate maupun upload-and-cover).
      // Motion Control + Seedream memakai kedua kind.
      const candidates = kiePoolCandidates(isMusic ? { kinds: ['key'] } : undefined)
      if (candidates.length === 0) {
        refundServerTicket()
        const hanyaWeb = isMusic && kiePoolCandidates({ kinds: ['web'] }).length > 0
        return res.status(400).json({
          ok: false,
          error: hanyaWeb
            ? 'Suno Music hanya bisa memakai API key Kie AI — pool saat ini hanya berisi token web-auth, hubungi admin'
            : 'Token master Kie AI belum diatur admin — top up tidak bisa dipakai dulu',
        })
      }
      let lastError = 'Semua token Kie AI gagal'
      let lastData: any = null
      let creditFailures = 0
      // true = semua kandidat dicoba & ditolak karena kredensial/kredit
      // (bukan berhenti di tengah karena 5xx ambigu) — kalau true, saldo
      // dikembalikan karena jelas tidak ada job yang terbentuk.
      let triedAll = true
      for (const cand of candidates) {
        const upstream: globalThis.Response | null = await kieUpstreamFetch(cand.kind, cand.token, 'submit', {
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(120_000),
        }).catch(() => null)
        if (!upstream) {
          lastError = 'Gagal menghubungi Kie AI'
          triedAll = false
          break
        }
        const data: any = await upstream.json().catch(() => null)
        const bodyCode = kieBodyCode(data)
        const task = data?.data?.taskId || data?.data?.task_id || data?.data?.id || data?.taskId
        // Sukses = HTTP ok + code 200 (atau tanpa code TAPI ada taskId).
        // Respons 200 tanpa code dan tanpa taskId (mis. {msg:"Credits
        // insufficient"}) bukan sukses — jatuh ke klasifikasi error di
        // bawah supaya token berikutnya dicoba (rotasi), bukan berhenti.
        if (upstream.ok && (bodyCode === 200 || (bodyCode === null && task))) {
          kiePoolMarkSuccess(cand.id)
          if (task) kieRememberTaskToken(String(task), cand.id)
          if (serverUsageId != null) {
            noteChargeTicketJob('kie', serverUsageId, task ? String(task) : null)
          }
          if (task) recordProviderJobOwner('kie', String(task), serverUserId, serverUsageId)
          return res.json({ ok: true, data: data?.data || data })
        }
        lastError = errorOf(data, upstream.status)
        lastData = data
        const msg = String(data?.msg || data?.error || lastError)
        // Kie mengembalikan error sebagai HTTP 200 + kode di body, jadi
        // klasifikasi memakai status efektif (kode body bila ada).
        const eff = effectiveStatus(data, upstream.status)
        if (eff === 401 || eff === 403 || /invalid|unauthor|expired|api.?key|not logged in/i.test(msg)) {
          kiePoolMarkFailure(cand.id, 'invalid', msg)
          continue
        }
        if (eff === 402 || isCreditErrorMessage(msg)) {
          // Kredit token ini habis → cooldown 1 jam, pindah ke token berikut.
          kiePoolMarkFailure(cand.id, 'saldo', msg)
          creditFailures += 1
          continue
        }
        if (eff === 429) {
          kiePoolMarkFailure(cand.id, 'rate', msg)
          continue
        }
        if (eff >= 400 && eff < 500) {
          // Ditolak sebelum job dibuat (validasi/payload) — kembalikan saldo,
          // jangan coba token lain (token lain akan ditolak dengan cara sama).
          refundServerTicket()
          return res.status(200).json({ ok: false, error: lastError, data })
        }
        // 5xx / lainnya: ambigu (job bisa saja terbentuk) — berhenti, tiket
        // tetap terpakai; klien bisa refund lewat /api/kie-wallet/refund.
        triedAll = false
        break
      }
      if (serverUsageId != null && triedAll) {
        // Semua token ditolak karena kredensial/kredit — bukan job yang terbentuk.
        refundServerTicket()
      }
      // Bila SEMUA token pool kehabisan kredit, sebutkan keadaan pool dengan
      // jelas supaya admin langsung tahu harus top up — bukan sekadar pesan
      // upstream yang tidak menyebut pool sama sekali.
      let finalError = lastError
      if (triedAll && creditFailures > 0 && creditFailures === candidates.length) {
        finalError = `${lastError} — semua ${candidates.length} token pool Kie AI kehabisan kredit, top up akun Kie di System Settings`
      }
      return res.status(200).json({ ok: false, error: finalError, data: lastData })
    }

    if (action === 'credit') {
      const upstream = await upstreamKie('credit', { timeoutMs: 30_000 })
      const data: any = await upstream.json().catch(() => null)
      if (!upstream.ok || (data?.code && data.code !== 200)) {
        if (isServerKey && poolToken && [401, 403].includes(effectiveStatus(data, upstream.status))) {
          kiePoolMarkFailure(poolToken.id, 'invalid', errorOf(data, upstream.status))
        }
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      if (isServerKey && poolToken) kiePoolMarkSuccess(poolToken.id)
      if (isServerKey && !serverAdmin) {
        // Saldo pool operator tidak dibocorkan ke member; UI hanya perlu
        // tahu kredit masih tersedia (pola Dirghi/UniverseAI).
        const d = data?.data && typeof data.data === 'object' ? data.data : data
        const saldo = [d?.balance, d?.credit, d?.credits, d?.remaining].find((v) => typeof v === 'number')
        return res.json({ ok: true, data: { credits_available: typeof saldo === 'number' ? saldo > 0 : undefined }, code: data?.code ?? 200 })
      }
      return res.json({ ok: true, data: data?.data ?? data, code: data?.code ?? 200 })
    }

    if (action === 'status') {
      if (!taskId || typeof taskId !== 'string') {
        return res.status(400).json({ ok: false, error: 'Task ID wajib diisi' })
      }
      // Anti-IDOR: status job pool server hanya untuk pemiliknya. Kunci
      // member sendiri tidak diikat (upstream menegakkan akun pemilik).
      if (isServerKey && !canAccessProviderJob('kie', taskId, serverUserId, serverAdmin)) {
        return res.status(404).json({ ok: false, error: pesanJobTidakDitemukan('Task Kie AI') })
      }
      const upstream = await upstreamKie('status', { taskId, timeoutMs: 30_000 })
      const data: any = await upstream.json().catch(() => null)
      if (!upstream.ok || (data?.code && data.code !== 200)) {
        if (isServerKey && poolToken && [401, 403].includes(effectiveStatus(data, upstream.status))) {
          kiePoolMarkFailure(poolToken.id, 'invalid', errorOf(data, upstream.status))
        }
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      if (isServerKey && poolToken) kiePoolMarkSuccess(poolToken.id)
      // Job yang sudah dipoll dan ternyata GAGAL final: kembalikan saldo
      // sekarang, bukan menunggu sweeper. Idempoten dengan /refund.
      if (isServerKey && kieTaskState(data) === 'failed') {
        const hasil = refundChargeTicketForJob('kie', taskId)
        if (hasil.refunded) console.warn(`[emixkie] task ${taskId} gagal di upstream — saldo dikembalikan otomatis: Rp ${hasil.amount}`)
      }
      return res.json({ ok: true, data: data?.data || data })
    }

    refundServerTicket()
    return res.status(400).json({ ok: false, error: `Action tidak dikenal: ${action}` })
  } catch (err: any) {
    console.error(`[emixkie] ${provider}/${action} gagal:`, err?.message || err)
    return res.status(502).json({ ok: false, error: err?.message || 'Gagal menghubungi penyedia' })
  }
})

export default router
