import { useProviderManager, type ProviderId, type ProviderKey } from '@/stores/providerManager'
// Predikat error & tarif kredit tinggal di modul murni yang ringan — JANGAN
// import klien provider (roboneo/leonardo/oneover/nexabot/kie) secara
// statis di sini: modul ini dipakai shell (backgroundTasks) dan akan menarik
// semuanya ke bundle awal. Klien provider hanya di-import dinamis di jalur
// async withTokenRotation, per provider yang benar-benar dipakai.
import { isRoboneoBalanceError, isRoboneoRotatableError, isRoboneoBusyError, isNexabotRotatableError, isKieCreditError } from '@/lib/providerErrorPatterns'
import { emixKieRequiredCredits } from '@/lib/emixKiePricing'
import { SERVER_KEY, serverKeyEntry } from '@/lib/providerServerKey'

const TOKEN_ERROR_PATTERNS = [
  /token/i, /auth/i, /unauth/i, /forbidden/i,
  /expired/i, /invalid/i, /login/i, /log\s*in/i,
  /401/, /403/, /access.denied/i, /api.key/i,
  /rate.limit/i, /quota.exceeded/i,
]

const HTTP_AUTH_ERROR_CODES = [401, 403]

/** Fallback bila caller tidak mengirim requiredCredits: video 10 detik 720p. */
export const EMIX_KIE_REQUIRED_CREDITS = emixKieRequiredCredits('kling-2.6/motion-control', '720p')

export function isTokenError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  if (HTTP_AUTH_ERROR_CODES.some((c) => msg.includes(String(c)))) return true
  return TOKEN_ERROR_PATTERNS.some((p) => p.test(msg))
}

export function isFramiaTokenError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return /unauthorized|forbidden|invalid.*token|token.*invalid|expired|401|403/i.test(msg)
}

export function isRoboneoTokenError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return isRoboneoRotatableError(msg)
}

export function isRoboneoCreditError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return isRoboneoBalanceError(msg)
}

export function isLeonardoCreditError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return /insufficient|not enough|out of|balance|quota|exhaust|credit|payment|charge|402|apiCreditCost/i.test(msg)
}

export function isCreatePulseTokenError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return /unauthorized|forbidden|invalid.*key|key.*invalid|expired|401|403|api.*key/i.test(msg)
}

export function isMagnificTokenError(error: any): boolean {
  if (!error) return false
  const msg = typeof error === 'string' ? error : error?.message || ''
  return /api.?key|unauthorized|forbidden|invalid.*key|key.*invalid|expired|401|403|auth/i.test(msg)
}

export function detectTokenError(provider: ProviderId, error: any): boolean {
  switch (provider) {
    case 'framia': return isFramiaTokenError(error)
    case 'roboneo': return isRoboneoTokenError(error)
    case 'createpulse': return isCreatePulseTokenError(error)
    case 'magnific': return isMagnificTokenError(error)
    case 'firefly': return /401|403|expired|unauthorized|invalid.*token/i.test(String(error?.message || error))
    case 'leonardo': return /insufficient|not enough|out of|balance|quota|exhaust|limit|too many|rate.?limit|402|401|403|unauthor|forbidden|expired|invalid.*token|token.*invalid|500|502|503|504|server error|network|fetch|timeout|graphql/i.test(String(error?.message || error))
    case 'galleri5': return /credit tidak cukup|insufficient|balance|401|403|expired|unauthorized|invalid.*token|token.*invalid|500|502|503|504|server error/i.test(String(error?.message || error))
    case 'oneover': return /unauthorized|forbidden|invalid.*token|token.*invalid|expired|401|403|refresh.*token|login/i.test(String(error?.message || error))
    case 'genspark': return /invalid.*key|expired|401|403|unauthorized|forbidden|api.*key/i.test(String(error?.message || error))
    case 'runninghub': return /saldo|kuota|not_enough_power|insufficient|balance|power|coin|414|1002|1003|806|apikey_user_not_found|tidak dikenali|invalid.*key|key.*invalid|expired|401|403|unauthorized|forbidden|queue.limit|421|concurren|top up/i.test(String(error?.message || error))
    case 'seavi': return /401|403|unauthorized|forbidden|invalid.*key|key.*invalid|api.*key|expired/i.test(String(error?.message || error))
    case 'kie': return /insufficient|not enough|balance|credit|quota|top.?up|402|401|403|unauthor|forbidden|invalid.*key|key.*invalid|expired|api.?key|fetch failed|failed to fetch|network|timeout|econnreset/i.test(String(error?.message || error))
    // Saldo Rupiah habis juga alasan rotasi: kunci lain mungkin masih berisi.
    case 'posbot': return /401|403|unauthor|forbidden|invalid.*key|key.*invalid|expired|saldo|balance|insufficient|tidak cukup/i.test(String(error?.message || error))
    // Termasuk kegagalan cookie sesi (jalur Unlimited): error eksplisit dari
    // submitNexabot, halaman login HTML dari upstream, atau cookie kedaluwarsa.
    // Tanpa ini, key session yang mati hanya menggagalkan generate tanpa
    // mencoba key/fallback berikutnya.
    //
    // Yang diKECUALIKAN (lihat isNexabotRotatableError): gagal unduh/simpan
    // hasil dan sesi APP kedaluwarsa di tengah job. Kuncinya sehat; merotasinya
    // mengirim job baru di atas job yang sudah dibayar.
    case 'nexabot': return isNexabotRotatableError(error)
    default: return isTokenError(error)
  }
}

export interface RotateResult<T> {
  ok: boolean
  result?: T
  error?: string
  usedKey?: ProviderKey
  triedKeys: number
}

/**
 * Provider yang relay-nya bisa menyuntikkan kredensial server untuk member
 * dengan saldo/top up — tanpa key milik sendiri. Untuk provider ini jalur
 * server otomatis dipakai saat member tidak punya key sama sekali, dan —
 * sejak perbaikan rotasi Kie 2026-12-08 — sebagai FALLBACK sekali setelah
 * semua kunci member gagal karena kredit habis (lihat akhir
 * withTokenRotation). Fallback HANYA untuk kegagalan kredit, supaya
 * percobaan yang tidak perlu tidak menghabiskan jatah tiket pembayaran.
 */
const SERVER_KEY_PROVIDERS = new Set<ProviderId>(['runninghub', 'kie'])

export async function withTokenRotation<T>(
  provider: ProviderId,
  fn: (apiKey: string, key: ProviderKey) => Promise<T>,
  opts?: {
    maxRetries?: number
    requiredCredits?: number
    onKeySwitch?: (from: ProviderKey, to: ProviderKey, attempt: number) => void
    onError?: (error: any, key: ProviderKey) => void
    /** Dipanggil setelah pengecekan saldo preflight (Kie). */
    onKeyChecked?: (key: ProviderKey, balance: number | null) => void
    /**
     * Kalau member tidak punya API key sendiri, jalankan satu percobaan lewat
     * relay dengan kunci server. Relay yang memutuskan kelayakannya (top
     * up/admin) dan menolak dengan pesan yang bisa dibaca.
     */
    allowServerKey?: boolean
  }
): Promise<RotateResult<T>> {
  const store = useProviderManager.getState()
  const resolvedProvider = provider
  const allKeys = store.keys[resolvedProvider] || []
  const maxRetries = opts?.maxRetries ?? allKeys.length

  if (allKeys.length === 0) {
    if (!opts?.allowServerKey && !SERVER_KEY_PROVIDERS.has(resolvedProvider)) {
      return { ok: false, error: `No API keys for ${provider}`, triedKeys: 0 }
    }
    // Kunci server dipakai kalau member tidak punya kunci sama sekali.
    // (Bila member PUNYA kunci tapi semuanya habis kredit, fallback pool
    // terjadi di akhir fungsi — sesudah loop kunci member — bukan di sini.)
    const synthetic: ProviderKey = provider === 'seavi' || provider === 'kie'
      ? serverKeyEntry(provider)
      : { id: `server-key:${provider}`, key: SERVER_KEY, name: `Kunci server ${provider}`, status: 'active' }
    try {
      const result = await fn(SERVER_KEY, synthetic)
      return { ok: true, result, usedKey: synthetic, triedKeys: 1 }
    } catch (err: any) {
      opts?.onError?.(err, synthetic)
      return { ok: false, error: err?.message || `Kunci server ${provider} gagal`, triedKeys: 1 }
    }
  }

  const triedKeyIds = new Set<string>()
  let lastError: any = null
  // Kunci member terakhir yang dicoba + apakah ada kegagalan kredit di
  // sepanjang rotasi — penentu fallback pool server di akhir fungsi.
  let lastTriedKey: ProviderKey | null = null
  let sawCreditFailure = false

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const currentKeys = useProviderManager.getState().keys[resolvedProvider] || []
    // ARKX Nxbot: key dengan cookie session (paket Unlimited) dicoba lebih dulu
    // supaya generate lewat /api/v1/generate dan tidak dipotong kredit.
    const sortedKeys = provider === 'nexabot'
      ? [...currentKeys].sort((a, b) => Number(!!b.cookies) - Number(!!a.cookies))
      : currentKeys
    const nextKey = sortedKeys.find(
      (k) => !triedKeyIds.has(k.id) && (k.status === 'active' || k.status === 'unknown')
    ) || sortedKeys.find((k) => !triedKeyIds.has(k.id))

    if (!nextKey) break

    triedKeyIds.add(nextKey.id)
    lastTriedKey = nextKey

    // Pre-check balance for Roboneo tokens before submitting
    if (provider === 'roboneo') {
      try {
        const { checkRoboneoBalance } = await import('@/lib/roboneo')
        const balanceCheck = await checkRoboneoBalance(nextKey.key)
        if (!balanceCheck.ok) {
          // Like aacreative: if balance check fails, still try the token (it might work)
          console.log(`[token-rotation] ${provider} key "${nextKey.name}" check failed (${balanceCheck.error}). Proceeding anyway...`)
          useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
        } else {
          const bal = balanceCheck.balance ?? 0
          const required = opts?.requiredCredits ?? 0

          if (balanceCheck.isValidUser === false) {
            if (bal !== null && bal <= 0) {
              console.log(`[token-rotation] ${provider} key "${nextKey.name}" is_valid_user=false & balance=0. Skipping...`)
              useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
              lastError = new Error(`Token ${nextKey.name} tidak valid & balance kosong`)
              opts?.onError?.(lastError, nextKey)
              continue
            }
            // Like aacreative: if balance is unknown or has balance, proceed anyway
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" is_valid_user=false BUT balance=${bal}. Proceeding anyway...`)
            if (required > 0 && bal !== null && bal < required) {
              console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal} < required=${required}). Trying next...`)
              useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
              lastError = new Error(`Token ${nextKey.name} balance tidak cukup (${bal} < ${required})`)
              opts?.onError?.(lastError, nextKey)
              continue
            }
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active', bal)
          } else {
            if (bal !== null && bal <= 0) {
              console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal}). Trying next...`)
              useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
              lastError = new Error(`Token ${nextKey.name} balance kosong (${bal})`)
              opts?.onError?.(lastError, nextKey)
              continue
            }
            if (required > 0 && bal !== null && bal < required) {
              console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal} < required=${required}). Trying next...`)
              useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
              lastError = new Error(`Token ${nextKey.name} balance tidak cukup (${bal} < ${required})`)
              opts?.onError?.(lastError, nextKey)
              continue
            }
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" balance=${bal} >= required=${required}, is_valid_user=${balanceCheck.isValidUser}, proceeding...`)
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active', bal)
          }
        }
      } catch (err: any) {
        console.log(`[token-rotation] ${provider} balance check failed for "${nextKey.name}": ${err.message}, proceeding anyway`)
      }
    } else if (provider === 'leonardo') {
       try {
         const { fetchLeonardoBalance } = await import('@/lib/leonardo')
         const balanceResult = await fetchLeonardoBalance(nextKey.key)
         const required = opts?.requiredCredits ?? 0
         if (!balanceResult.ok) {
           console.log(`[token-rotation] ${provider} key "${nextKey.name}" balance check failed (${balanceResult.message}). Proceeding anyway...`)
           useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
         } else {
           const bal = balanceResult.balance ?? 0
           if (bal <= 0) {
             console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal}). Trying next...`)
             useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
             lastError = new Error(`Token ${nextKey.name} balance kosong (${bal})`)
             opts?.onError?.(lastError, nextKey)
             continue
           }
           if (required > 0 && bal < required) {
             console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal} < required=${required}). Trying next...`)
             useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
             lastError = new Error(`Token ${nextKey.name} balance tidak cukup (${bal} < ${required})`)
             opts?.onError?.(lastError, nextKey)
             continue
           }
           console.log(`[token-rotation] ${provider} key "${nextKey.name}" balance=${bal} >= required=${required}, proceeding...`)
           useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active', bal)
         }
       } catch (err: any) {
         console.log(`[token-rotation] ${provider} balance check failed for "${nextKey.name}": ${err.message}, proceeding anyway`)
       }
      } else if (provider === 'kie') {
        try {
          const { checkEmixKieKey } = await import('@/lib/emixKie')
          const credit = await checkEmixKieKey(provider, nextKey.key)
          if (credit.ok && typeof credit.balance === 'number') {
            opts?.onKeyChecked?.(nextKey, credit.balance)
            const required = opts?.requiredCredits ?? EMIX_KIE_REQUIRED_CREDITS
            if (credit.balance < required) {
              useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', credit.balance)
              lastError = new Error(`Kunci ${nextKey.name} kredit ${credit.balance} < ${required}`)
              // Kunci dilewati karena saldo kurang = kegagalan kredit:
              // layak di-fallback ke token pool server di akhir rotasi.
              sawCreditFailure = true
              opts?.onError?.(lastError, nextKey)
              console.log(`[token-rotation] ${provider} key "${nextKey.name}" saldo ${credit.balance} < ${required}. Skip...`)
              continue
            }
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active', credit.balance)
          } else {
            opts?.onKeyChecked?.(nextKey, null)
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
          }
        } catch (err: any) {
          opts?.onKeyChecked?.(nextKey, null)
          console.log(`[token-rotation] ${provider} cek kredit "${nextKey.name}" gagal: ${err.message}, tetap dicoba`)
        }
      } else if (provider === 'oneover') {
      try {
        const { resolveOneOverAccessToken, extractOneOverUserId, checkOneOverBalance } = await import('@/lib/oneover')
        const accessToken = await resolveOneOverAccessToken(nextKey.key)
        const userId = extractOneOverUserId(accessToken)
        const balanceCheck = await checkOneOverBalance(accessToken, userId || undefined)
        if (balanceCheck.ok && balanceCheck.balance !== undefined) {
          const bal = balanceCheck.balance ?? 0
          const required = opts?.requiredCredits ?? 0
          if (bal <= 0) {
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal}). Trying next...`)
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
            lastError = new Error(`Token ${nextKey.name} balance kosong (${bal})`)
            opts?.onError?.(lastError, nextKey)
            continue
          }
          if (required > 0 && bal < required) {
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" skipped (balance=${bal} < required=${required}). Trying next...`)
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', bal)
            lastError = new Error(`Token ${nextKey.name} balance tidak cukup (${bal} < ${required})`)
            opts?.onError?.(lastError, nextKey)
            continue
          }
          console.log(`[token-rotation] ${provider} key "${nextKey.name}" balance=${bal} >= required=${required}, proceeding...`)
          useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active', bal)
        } else {
          console.log(`[token-rotation] ${provider} key "${nextKey.name}" balance check failed (${balanceCheck.error}), proceeding anyway...`)
          useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'active')
        }
      } catch (err: any) {
        console.log(`[token-rotation] ${provider} balance check failed for "${nextKey.name}": ${err.message}, proceeding anyway`)
      }
    }

    try {
      const result = await fn(nextKey.key, nextKey)
      return { ok: true, result, usedKey: nextKey, triedKeys: triedKeyIds.size }
    } catch (err: any) {
      lastError = err
      // Kegagalan kredit (bukan auth) dicatat: penentu fallback pool server
      // di akhir rotasi. Kunci member yang ditolak (401/403) tidak boleh
      // memicu fallback — key yang dicabut tidak boleh menguras pool.
      if (resolvedProvider === 'kie' && isKieCreditError(err)) sawCreditFailure = true
      opts?.onError?.(err, nextKey)

      if (detectTokenError(provider, err)) {
        if (provider === 'roboneo') {
          if (isRoboneoBusyError(err?.message || '')) {
            // Busy bersifat sementara — jangan hapus key, tandai unknown & lanjut ke key berikutnya
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" busy (${err.message}). Trying next...`)
          } else if (isRoboneoCreditError(err)) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" credit/quota habis (${err.message}). Marking empty, trying next...`)
          } else {
            useProviderManager.getState().removeKey(provider, nextKey.id)
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" removed - auth error (${err.message}). Trying next...`)
          }
        } else if (provider === 'leonardo') {
          if (isLeonardoCreditError(err)) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" credit/quota habis (${err.message}). Marking empty, trying next...`)
          } else {
            useProviderManager.getState().removeKey(provider, nextKey.id)
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" removed - auth error (${err.message}). Trying next...`)
          }
        } else if (provider === 'galleri5') {
          const errMsg = (err.message || '').toLowerCase()
          if (errMsg.includes('credit tidak cukup') || errMsg.includes('insufficient') || errMsg.includes('balance')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', 0)
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" credit habis (${err.message}). Marking empty, trying next...`)
          } else if (errMsg.includes('401') || errMsg.includes('unauthorized') || errMsg.includes('expired')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" marked invalid (${err.message}). Trying next...`)
          } else if (errMsg.includes('fetch failed') || errMsg.includes('network') || errMsg.includes('timeout') || errMsg.includes('econnrefused')) {
            // Network errors - don't mark token as invalid, just retry
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" network error (${err.message}). Retrying...`)
          } else {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" marked invalid (${err.message}). Trying next...`)
          }
        } else if (provider === 'runninghub') {
          const errMsg = (err.message || '').toLowerCase()
          if (errMsg.includes('saldo') || errMsg.includes('kuota') || errMsg.includes('not_enough_power') || errMsg.includes('insufficient') || errMsg.includes('balance') || errMsg.includes('414') || errMsg.includes('top up')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', 0)
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" saldo habis (${err.message}). Marking empty, trying next...`)
          } else if (errMsg.includes('421') || errMsg.includes('queue limit') || errMsg.includes('concurren')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" queue penuh (${err.message}). Trying next key...`)
          } else if (errMsg.includes('806') || errMsg.includes('apikey_user_not_found') || errMsg.includes('tidak dikenali') || errMsg.includes('1002') || errMsg.includes('1003') || errMsg.includes('invalid') || errMsg.includes('401') || errMsg.includes('unauthorized') || errMsg.includes('expired')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" marked invalid (${err.message}). Trying next...`)
          } else {
            // Izin workflow (403 / Enterprise-Shared / 1014) dan workflow tidak
            // ditemukan bukan tanda key mati — jangan matikan key yang sehat.
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" gagal non-kredensial (${err.message}). Trying next...`)
          }
        } else if (provider === 'kie') {
          const errMsg = (err.message || '').toLowerCase()
          let freshBalance: number | null = null
          try {
            const { checkEmixKieKey } = await import('@/lib/emixKie')
            const fresh = await checkEmixKieKey(provider, nextKey.key)
            if (fresh.ok && typeof fresh.balance === 'number') freshBalance = fresh.balance
          } catch { /* abaikan */ }
          if (/insufficient|not enough|balance|credit|quota|top.?up|402/.test(errMsg)) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'empty', freshBalance ?? 0)
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" kredit habis (saldo kini ${freshBalance ?? '?'}). Marking empty, trying next...`)
          } else if (/401|403|unauthor|forbidden|invalid|expired/.test(errMsg)) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" invalid (${err.message}). Trying next...`)
          } else {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'unknown')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" gagal sementara (${err.message}). Trying next...`)
          }
        } else if (provider === 'oneover') {
          const errMsg = (err.message || '').toLowerCase()
          if (errMsg.includes('refresh') || errMsg.includes('expired') || errMsg.includes('401') || errMsg.includes('unauthorized')) {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" token expired/invalid (${err.message}). Trying next...`)
          } else if (errMsg.includes('fetch failed') || errMsg.includes('network') || errMsg.includes('timeout')) {
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" network error (${err.message}). Retrying...`)
          } else {
            useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
            console.log(`[token-rotation] ${provider} key "${nextKey.name}" marked invalid (${err.message}). Trying next...`)
          }
        } else {
          useProviderManager.getState().updateKeyStatus(resolvedProvider, nextKey.id, 'invalid')
          console.log(`[token-rotation] ${provider} key "${nextKey.name}" marked invalid (${err.message}). Trying next...`)
        }

        const nextValid = useProviderManager.getState().keys[provider]?.find(
          (k) => !triedKeyIds.has(k.id) && (k.status === 'active' || k.status === 'unknown')
        ) || useProviderManager.getState().keys[provider]?.find(
          (k) => !triedKeyIds.has(k.id)
        )
        if (nextValid) {
          opts?.onKeySwitch?.(nextKey, nextValid, attempt + 1)
        }
      } else {
        return { ok: false, error: err.message, triedKeys: triedKeyIds.size }
      }
    }
  }

  // ── Fallback pool server (Kie) ──────────────────────────────────────────
  // Celah yang diperbaiki 2026-12-08 (lanjutan PR #93 yang hanya menutup
  // Edit Image): member yang PUNYA kunci Kie sendiri tapi semuanya habis
  // kredit tidak pernah menyentuh pool server — rotasi berhenti setelah
  // kunci member terakhir, padahal pool berisi 242 token @ 80 kredit.
  // Bila ada kegagalan kredit di sepanjang rotasi, coba SEKALI lewat token
  // pool server (relay merotasi antar token pool). Hanya kegagalan kredit
  // yang memicu fallback; kunci member yang ditolak (401/403/invalid)
  // tidak di-fallback. Tiket /deduct diklaim di dalam `fn` oleh pemanggil
  // (Motion/Suno) saat apiKey adalah sentinel server; relay menolak
  // non-admin tanpa tiket, dan admin tetap gratis.
  if (resolvedProvider === 'kie' && sawCreditFailure) {
    const serverEntry = serverKeyEntry('kie')
    if (lastTriedKey) opts?.onKeySwitch?.(lastTriedKey, serverEntry, triedKeyIds.size + 1)
    try {
      const result = await fn(SERVER_KEY, serverEntry)
      return { ok: true, result, usedKey: serverEntry, triedKeys: triedKeyIds.size + 1 }
    } catch (err: any) {
      opts?.onError?.(err, serverEntry)
      return {
        ok: false,
        error: err?.message || lastError?.message || `Semua kunci Kie AI gagal`,
        triedKeys: triedKeyIds.size + 1,
      }
    }
  }

  return {
    ok: false,
    error: lastError?.message || `All ${triedKeyIds.size} keys failed for ${provider}`,
    triedKeys: triedKeyIds.size,
  }
}
