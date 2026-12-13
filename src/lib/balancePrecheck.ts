// Klien provider (roboneo/galleri5/dll.) HANYA di-import dinamis di fungsi
// yang membutuhkannya — modul ini sempat menarik roboneo+galleri5 ke bundle
// awal lewat BalanceBadge → barrel components/ui.
import { useProviderManager } from '@/stores/providerManager'

export interface BalancePrecheckResult {
  ok: boolean
  balance?: number | null
  error?: string
}

/**
 * Pre-check saldo provider vs estimasi biaya sebelum generate dimulai.
 * Provider yang tidak punya endpoint balance (leonardo, magnific, runninghub,
 * wavespeed, framia, dst) hanya dicek keberadaan key aktif — tanpa blokir.
 *
 * @param provider        ID provider (roboneo | galleri5 | createpulse | lainnya)
 * @param minCredits      Estimasi biaya generate dalam credits
 * @param opts            Opsi tambahan: cpBalance (saldo CreatePulse yang sudah di-fetch di halaman),
 *                        authToken (token sesi untuk CreatePulse),
 *                        serverKey (member boleh memakai kunci ARKX Nxbot milik server)
 */
export async function precheckProviderBalance(
  provider: string,
  minCredits: number,
  opts: { cpBalance?: number; authToken?: string; isCpAdmin?: boolean; isAdmin?: boolean; serverKey?: boolean } = {}
): Promise<BalancePrecheckResult> {
  if (minCredits <= 0) return { ok: true }

  switch (provider) {
    case 'roboneo':
      return precheckRoboneoBalance(minCredits)
    case 'galleri5':
      return precheckGalleri5Balance(minCredits)
    case 'oneover':
      return precheckOneOverBalance(minCredits)
    case 'nexabot':
      return precheckNexabotBalance(minCredits, { serverKey: opts.serverKey })
    case 'runninghub': {
      // Status key RunningHub tidak menentukan saldo kita (biaya = RH coins
      // upstream). Key yang dulu ditandai invalid karena gangguan cek saldo
      // tetap dicoba — kalau benar mati, upstream menjawab 806 dengan pesan jelas.
      const keys = useProviderManager.getState().keys.runninghub || []
      if (keys.length > 0) return { ok: true }
      // Tanpa key sendiri bukan jalan buntu: relay memasang token master dari
      // pool admin untuk member yang sudah top up (atau admin). Kelayakan
      // diputuskan server lewat wallet (server_key.available).
      if (opts.authToken) {
        try {
          const { fetchRunninghubWallet } = await import('@/lib/runninghubWallet')
          const wallet = await fetchRunninghubWallet(opts.authToken)
          if (wallet?.server_key?.available) return { ok: true }
          return {
            ok: false,
            balance: wallet?.balance ?? null,
            error: wallet?.server_key?.reason
              || 'Top up saldo Kie AI dulu (halaman Top Up Kie AI) — provider RunningHub sudah tidak aktif, atau tambahkan API key RunningHub di Providers.',
          }
        } catch {
          // Wallet tak terbaca (jaringan) → biarkan alur generate memutuskan;
          // potongan saldo di sana punya pesan error yang jelas.
          return { ok: true }
        }
      }
      return { ok: false, error: 'Login dulu untuk memakai saldo RunningHub, atau tambahkan API key RunningHub di halaman Providers.' }
    }
    case 'kie': {
      // Seperti RunningHub: tanpa key sendiri bukan jalan buntu — relay
      // memasang token master dari pool admin untuk member yang sudah top up
      // saldo Kie AI (atau admin). Kelayakan diputuskan server lewat wallet.
      // minCredits (kredit Kie upstream) sengaja TIDAK dibandingkan dengan
      // saldo Rupiah member — potongan Rupiah terjadi di alur generate.
      const keys = useProviderManager.getState().keys.kie || []
      if (keys.length > 0) return { ok: true }
      if (opts.authToken) {
        try {
          const { fetchKieWallet } = await import('@/lib/kieWallet')
          const wallet = await fetchKieWallet(opts.authToken)
          if (wallet?.server_key?.available) return { ok: true }
          return {
            ok: false,
            balance: wallet?.balance ?? null,
            error: wallet?.server_key?.reason
              || 'Top up saldo Kie AI dulu (halaman Top Up Kie AI), atau tambahkan API key Kie AI di Providers.',
          }
        } catch {
          // Wallet tak terbaca (jaringan) → biarkan alur generate memutuskan;
          // potongan saldo di sana punya pesan error yang jelas.
          return { ok: true }
        }
      }
      return { ok: false, error: 'Login dulu untuk memakai saldo Kie AI, atau tambahkan API key Kie AI di halaman Providers.' }
    }
    case 'seavi':
      return precheckSeaviBalance(minCredits, { authToken: opts.authToken, isAdmin: opts.isAdmin })
    case 'posbot':
      return precheckPosbotBalance(minCredits, { authToken: opts.authToken, isAdmin: opts.isAdmin })
    case 'dirghi':
      return precheckDirghiBalance(minCredits, { authToken: opts.authToken, isAdmin: opts.isAdmin })
    case 'universeai':
      return precheckUniverseAiBalance(minCredits, { authToken: opts.authToken, isAdmin: opts.isAdmin })
    case 'muller': {
      // ARKX Muller server-managed: kuncinya milik operator (System Settings),
      // bukan API key member di halaman Providers. Jangan salah arahkan user.
      const keys = useProviderManager.getState().keys.muller || []
      if (keys.some((k) => k.status !== 'invalid' && k.status !== 'expired')) return { ok: true }
      if (opts.serverKey) return { ok: true }
      if (opts.authToken) {
        try {
          const { mullerWallet } = await import('@/lib/muller')
          const wallet = await mullerWallet(opts.authToken)
          if (wallet?.server_key?.available) return { ok: true }
          return {
            ok: false,
            balance: wallet?.balance ?? null,
            error: wallet?.server_key?.reason
              || 'Kunci server ARKX Muller belum diatur admin (System Settings → Kunci Server), atau saldo ARKX Muller habis. Top up dulu di halaman ARKX Muller.',
          }
        } catch {
          // Wallet tak terbaca (jaringan) → biarkan alur generate memutuskan.
          return { ok: true }
        }
      }
      return { ok: false, error: 'Login dulu untuk memakai ARKX Muller (server-managed), atau tambahkan API key Muller di halaman Providers.' }
    }
    case 'createpulse': {
      if (opts.isCpAdmin) return { ok: true }
      const balance = opts.cpBalance
      if (balance === undefined) return { ok: true } // saldo belum dimuat → biarkan flow yang cek
      if (balance >= minCredits) return { ok: true, balance }
      return {
        ok: false,
        balance,
        error: `Saldo CreatePulse tidak cukup: Rp ${balance.toLocaleString('id-ID')} < Rp ${minCredits.toLocaleString('id-ID')}. Top up dulu.`,
      }
    }
    default: {
      const key = useProviderManager.getState().getFirstValidKey(provider as any)
      if (!key) {
        return { ok: false, error: `Tidak ada API key aktif untuk provider ini. Tambahkan di halaman Providers.` }
      }
      return { ok: true }
    }
  }
}

/**
 * Cek saldo Roboneo: cari key aktif dengan saldo >= minCredits.
 * Menggunakan balance yang tersimpan di store bila cukup, lalu fallback
 * probe balance key yang belum diketahui / kurang.
 */
export async function precheckRoboneoBalance(minCredits: number): Promise<BalancePrecheckResult> {
  const store = useProviderManager.getState()
  const keys = store.keys.roboneo || []
  if (keys.length === 0) {
    return { ok: false, error: 'Tidak ada token Roboneo. Tambahkan di halaman Providers.' }
  }

  // 1) Key yang sudah ber-status active & balance diketahui cukup → langsung lolos
  const cached = keys.find((k) => k.status === 'active' && k.balance != null && k.balance >= minCredits)
  if (cached) return { ok: true, balance: cached.balance }

  // 2) Probe SEMUA key yang belum punya balance / balance-nya kurang (urutan: balance desc)
  //    Supaya key dengan saldo cukup tidak terlewat (rotasi otomatis ke token berikutnya).
  const candidates = [...keys]
    .filter((k) => k.status !== 'invalid' && k.status !== 'expired')
    .sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))

  let bestBalance: number | null = null
  const { checkRoboneoBalance } = await import('@/lib/roboneo')
  for (const k of candidates) {
    try {
      const res = await checkRoboneoBalance(k.key)
      if (!res.ok) continue
      const bal = res.balance
      if (bal == null) continue
      bestBalance = Math.max(bestBalance ?? 0, bal)
      store.updateKeyStatus('roboneo', k.id, bal <= 0 ? 'empty' : 'active', bal)
      if (bal >= minCredits) return { ok: true, balance: bal }
    } catch {
      // token error — lanjut key berikutnya
    }
  }

  return {
    ok: false,
    balance: bestBalance,
    error: bestBalance != null
      ? `Saldo Roboneo tidak cukup: butuh ${minCredits} cr, saldo tertinggi ${bestBalance} cr. Top up atau pilih model lebih murah.`
      : 'Saldo Roboneo tidak bisa dicek (semua token gagal). Perbarui token di Providers.',
  }
}

/**
 * Cek saldo OneOver: probe balance via /api-v1-usage?view=balance
 */
export async function precheckOneOverBalance(minCredits: number): Promise<BalancePrecheckResult> {
  const store = useProviderManager.getState()
  const keys = store.keys.oneover || []
  if (keys.length === 0) {
    return { ok: false, error: 'Tidak ada token OneOver. Tambahkan di halaman Providers (paste access_token dari oneover.com).' }
  }

  // Check cached balances first
  const cached = keys.find((k) => k.status === 'active' && k.balance != null && k.balance >= minCredits)
  if (cached) return { ok: true, balance: cached.balance }

  // Probe all valid keys
  const candidates = [...keys]
    .filter((k) => k.status !== 'invalid' && k.status !== 'expired')
    .sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))

  let bestBalance: number | null = null
  for (const k of candidates) {
    try {
      const { resolveOneOverAccessToken, checkOneOverBalance, extractOneOverUserId } = await import('@/lib/oneover')
      const accessToken = await resolveOneOverAccessToken(k.key)
      const userId = extractOneOverUserId(accessToken)
      const res = await checkOneOverBalance(accessToken, userId || undefined)
      if (!res.ok) continue
      const bal = res.balance ?? 0
      bestBalance = Math.max(bestBalance ?? 0, bal)
      store.updateKeyStatus('oneover', k.id, bal >= minCredits ? 'active' : bal > 0 ? 'active' : 'empty', bal)
      if (bal >= minCredits) return { ok: true, balance: bal }
    } catch {
      // key error — try next
    }
  }

  return {
    ok: false,
    balance: bestBalance,
    error: bestBalance != null
      ? `Saldo OneOver tidak cukup: butuh ${minCredits} cr, saldo tertinggi ${bestBalance} cr.`
      : 'Saldo OneOver tidak bisa dicek. Perbarui token di Providers.',
  }
}

/**
 * Cek saldo G5 AI Studio: getGalleri5AuthHeaders dengan minCredits —
 * hanya mengembalikan headers bila ada key dengan balance cukup.
 */
export async function precheckGalleri5Balance(minCredits: number): Promise<BalancePrecheckResult> {
  const { getGalleri5AuthHeaders } = await import('@/lib/galleri5')
  const headers = await getGalleri5AuthHeaders(undefined, minCredits)
  if (headers) return { ok: true }
  return {
    ok: false,
    error: `Saldo G5 AI Studio tidak cukup: butuh ${minCredits} cr. Top up atau tambahkan token Firebase baru di Providers.`,
  }
}

/**
 * Cek saldo ARKX Nxbot: probe balance via /api/v1/api/credit
 */
export async function precheckNexabotBalance(
  minCredits: number,
  opts: { serverKey?: boolean } = {}
): Promise<BalancePrecheckResult> {
  const store = useProviderManager.getState()
  const keys = store.keys.nexabot || []
  if (keys.length === 0) {
    // Tanpa key bukan lagi jalan buntu: relay menyuntikkan kunci induk untuk
    // member dengan saldo/paket. Kelayakannya sudah diputuskan server (wallet
    // `server_key.available`), jadi precheck tidak perlu menebak.
    if (opts.serverKey) return { ok: true }
    return { ok: false, error: 'Tidak ada API key / session ARKX Nxbot. Tambahkan di halaman Providers.' }
  }

  // Mode session (cookie login nexabot.id): generate lewat /api/v1/generate dan
  // paket Unlimited tidak memotong saldo — jadi tidak perlu cek kredit.
  const sessionKey = keys.find((k) => !!k.cookies && k.status !== 'invalid' && k.status !== 'expired')
  if (sessionKey) return { ok: true }

  // Check cached balances first
  const cached = keys.find((k) => k.status === 'active' && k.balance != null && k.balance >= minCredits)
  if (cached) return { ok: true, balance: cached.balance }

  // Probe all valid keys
  const candidates = [...keys]
    .filter((k) => k.status !== 'invalid' && k.status !== 'expired')
    .sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))

  let bestBalance: number | null = null
  let transientFailure = false
  for (const k of candidates) {
    try {
      const { checkNexabotBalance } = await import('@/lib/nexabot')
      const res = await checkNexabotBalance(k.key)
      if (!res.ok) {
        // Timeout/5xx = upstream lambat, bukan key salah — catat supaya pesan
        // akhirnya tidak menyuruh user membuang key yang sebenarnya sehat.
        if (res.transient) transientFailure = true
        continue
      }
      const bal = res.balance ?? 0
      bestBalance = Math.max(bestBalance ?? 0, bal)
      store.updateKeyStatus('nexabot', k.id, bal >= minCredits ? 'active' : bal > 0 ? 'active' : 'empty', bal)
      if (bal >= minCredits) return { ok: true, balance: bal }
    } catch {
      // key error — try next
    }
  }

  return {
    ok: false,
    balance: bestBalance,
    error: bestBalance != null
      ? `Saldo ARKX Nxbot tidak cukup: butuh ${minCredits} cr, saldo tertinggi ${bestBalance} cr. Top up atau pilih model lebih murah.`
      : transientFailure
        ? 'Cek saldo ARKX Nxbot timeout (server ARKX Nxbot lambat / tidak merespons) — coba lagi sebentar lagi; API key-nya belum tentu salah.'
        : 'Saldo ARKX Nxbot tidak bisa dicek. Perbarui API key di Providers.',
  }
}

/**
 * Cek token ARKX SV labs.
 *
 * Urutan:
 *  1. Admin  → lolos (generate admin tidak dipotong wallet).
 *  2. Login  → wallet token internal (/api/seavi/balance).
 *  3. Tamu / wallet tak terbaca → wajib punya kunci member di Providers.
 */
export async function precheckSeaviBalance(
  minTokens: number,
  opts: { authToken?: string; isAdmin?: boolean } = {},
): Promise<BalancePrecheckResult> {
  if (opts.isAdmin) return { ok: true }

  if (opts.authToken) {
    try {
      const res = await fetch('/api/seavi/balance', {
        headers: { Authorization: `Bearer ${opts.authToken}` },
      })
      if (res.ok) {
        const data = await res.json()
        const bal = Number(data.tokens ?? data.balance) || 0
        if (bal >= minTokens) return { ok: true, balance: bal }
        return {
          ok: false,
          balance: bal,
          error: `Token ARKX SV labs tidak cukup: butuh ${minTokens} token, saldo ${bal} token. Top up di halaman Top Up ARKX SV labs (Rp 3.400 = 2 token).`,
        }
      }
    } catch {
      // jaringan bermasalah → lanjut cek kunci member
    }
  }

  const store = useProviderManager.getState()
  const keys = (store.keys.seavi || []).filter((k) => k.status !== 'invalid' && k.status !== 'expired')
  if (keys.length === 0) {
    return {
      ok: false,
      error: 'Belum ada token ARKX SV labs atau kunci member. Login lalu top up token, atau tambahkan kunci ARKX SV labs di Providers.',
    }
  }
  return { ok: true }
}

/**
 * Cek saldo ARKX PSbot dalam Rupiah (minIdr = harga model).
 * Cache dulu; kalau tidak cukup / belum diketahui, probe langsung ke relay.
 */
export async function precheckPosbotBalance(
  minIdr: number,
  opts: { authToken?: string; isAdmin?: boolean } = {},
): Promise<BalancePrecheckResult> {
  const store = useProviderManager.getState()
  const keys = (store.keys.posbot || []).filter((k) => k.status !== 'invalid' && k.status !== 'expired')
  if (keys.length === 0) {
    // Member yang sudah top up saldo memakai kunci server ARKX PSbot — relai yang
    // menyuntik, sama seperti ARKX SV labs/RunningHub. Kelayakan diputuskan server.
    if (opts.authToken || opts.isAdmin) {
      try {
        const { fetchPosbotWallet } = await import('@/lib/posbotWallet')
        const wallet = opts.authToken ? await fetchPosbotWallet(opts.authToken) : null
        if (opts.isAdmin || wallet?.server_key?.available) return { ok: true, balance: wallet?.balance ?? null }
        return {
          ok: false,
          balance: wallet?.balance ?? null,
          error: wallet?.server_key?.reason || 'Top up saldo ARKX PSbot dulu di halaman Top Up ARKX PSbot.',
        }
      } catch {
        return { ok: true } // jaringan gagal → alur generate yang memutuskan
      }
    }
    return { ok: false, error: 'Login lalu top up saldo ARKX PSbot untuk generate.' }
  }

  const cached = keys.find((k) => k.balance != null && k.balance >= minIdr)
  if (cached) return { ok: true, balance: cached.balance }

  const { fetchPosbotBalance } = await import('@/lib/posbot')
  let best: number | null = null
  for (const key of keys) {
    try {
      const res = await fetchPosbotBalance(key.key)
      if (!res.ok || typeof res.balance !== 'number') continue
      const bal = res.balance
      best = best == null ? bal : Math.max(best, bal)
      store.updateKeyStatus('posbot', key.id, bal > 0 ? 'active' : 'empty', bal)
      if (bal >= minIdr) {
        window.dispatchEvent(new Event('aatools:keys-changed'))
        return { ok: true, balance: bal }
      }
    } catch {
      // lanjut key berikutnya
    }
  }
  window.dispatchEvent(new Event('aatools:keys-changed'))

  return {
    ok: false,
    balance: best,
    error: best != null
      ? `Saldo ARKX PSbot tidak cukup: butuh Rp ${minIdr.toLocaleString('id-ID')}, saldo tertinggi Rp ${best.toLocaleString('id-ID')}. Top up lewat bot ARKX PSbot.`
      : 'Saldo ARKX PSbot tidak bisa dicek. Periksa API key di halaman Providers.',
  }
}

export async function precheckUniverseAiBalance(
  minIdr: number,
  opts: { authToken?: string; isAdmin?: boolean } = {},
): Promise<BalancePrecheckResult> {
  if (opts.isAdmin) return { ok: true }
  if (!opts.authToken) return { ok: false, error: 'Login lalu top up saldo ARKX Studio untuk generate.' }
  try {
    const { fetchUniverseAiWallet } = await import('@/lib/universeaiWallet')
    const wallet = await fetchUniverseAiWallet(opts.authToken)
    if (!wallet) return { ok: true }
    if (!wallet.server_key?.available) {
      return { ok: false, balance: wallet.balance, error: wallet.server_key?.reason || 'Top up saldo ARKX Studio dulu.' }
    }
    if (wallet.balance < minIdr) {
      return { ok: false, balance: wallet.balance, error: `Saldo ARKX Studio tidak cukup: butuh Rp ${minIdr.toLocaleString('id-ID')}, saldo Rp ${wallet.balance.toLocaleString('id-ID')}. Top up dulu.` }
    }
    return { ok: true, balance: wallet.balance }
  } catch {
    return { ok: true }
  }
}

export async function precheckDirghiBalance(
  minIdr: number,
  opts: { authToken?: string; isAdmin?: boolean } = {},
): Promise<BalancePrecheckResult> {
  if (opts.isAdmin) return { ok: true }
  if (!opts.authToken) return { ok: false, error: 'Login lalu top up saldo ARKX Drghi untuk generate.' }
  try {
    const { fetchDirghiWallet } = await import('@/lib/dirghiWallet')
    const wallet = await fetchDirghiWallet(opts.authToken)
    if (!wallet) return { ok: true }
    if (!wallet.server_key?.available) {
      return { ok: false, balance: wallet.balance, error: wallet.server_key?.reason || 'Top up saldo ARKX Drghi dulu.' }
    }
    if (wallet.balance < minIdr) {
      return { ok: false, balance: wallet.balance, error: `Saldo ARKX Drghi tidak cukup: butuh Rp ${minIdr.toLocaleString('id-ID')}, saldo Rp ${wallet.balance.toLocaleString('id-ID')}. Top up dulu.` }
    }
    return { ok: true, balance: wallet.balance }
  } catch {
    return { ok: true }
  }
}

/**
 * Refresh saldo dari API provider (bukan dari cache localStorage) dan tulis
 * hasilnya kembali ke storage arkxmotion.providers. Dipakai badge saldo
 * (klik untuk refresh) dan halaman Providers.
 */
export async function refreshProviderBalance(
  provider: string,
  opts: { authToken?: string } = {}
): Promise<BalancePrecheckResult & { email?: string }> {
  const store = useProviderManager.getState()

  if (provider === 'dirghi') {
    const { fetchDirghiWallet } = await import('@/lib/dirghiWallet')
    const wallet = opts.authToken ? await fetchDirghiWallet(opts.authToken) : null
    if (wallet) return { ok: true, balance: wallet.balance ?? 0 }
    return { ok: false, error: 'Login lalu top up saldo ARKX Drghi untuk generate.' }
  }

  if (provider === 'universeai') {
    const { fetchUniverseAiWallet } = await import('@/lib/universeaiWallet')
    const wallet = opts.authToken ? await fetchUniverseAiWallet(opts.authToken) : null
    if (wallet) return { ok: true, balance: wallet.balance ?? 0 }
    return { ok: false, error: 'Login lalu top up saldo ARKX Studio untuk generate.' }
  }

  if (provider === 'posbot') {
    const keys = store.keys.posbot || []
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) {
      // Member top up saldo → relay memakai kunci server; baca saldo dari wallet.
      const { fetchPosbotWallet } = await import('@/lib/posbotWallet')
      const token = opts.authToken
      const wallet = token ? await fetchPosbotWallet(token) : null
      if (wallet) return { ok: true, balance: wallet.balance ?? 0 }
      return { ok: false, error: 'Login lalu top up saldo ARKX PSbot untuk generate.' }
    }
    const { fetchPosbotBalance } = await import('@/lib/posbot')
    const res = await fetchPosbotBalance(key.key)
    if (!res.ok) return { ok: false, error: res.error || 'Gagal cek saldo ARKX PSbot' }
    const bal = res.balance ?? 0
    store.updateKeyStatus('posbot', key.id, bal > 0 ? 'active' : 'empty', bal)
    window.dispatchEvent(new Event('aatools:keys-changed'))
    return { ok: true, balance: bal }
  }

  if (provider === 'roboneo') {
    const keys = store.keys.roboneo || []
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) return { ok: false, error: 'Tidak ada token Roboneo di Providers.' }
    const { checkRoboneoBalance } = await import('@/lib/roboneo')
    const res = await checkRoboneoBalance(key.key)
    if (!res.ok) return { ok: false, error: res.error || 'Gagal cek saldo Roboneo' }
    const bal = res.balance
    if (bal != null) {
      store.updateKeyStatus('roboneo', key.id, bal > 0 ? 'active' : 'empty', bal)
      window.dispatchEvent(new Event('aatools:keys-changed'))
    }
    return { ok: true, balance: bal }
  }

  if (provider === 'oneover') {
    const { resolveOneOverAccessToken, checkOneOverBalance, extractOneOverUserId } = await import('@/lib/oneover')
    const keys = store.keys.oneover || []
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) return { ok: false, error: 'Tidak ada token OneOver di Providers.' }
    const accessToken = await resolveOneOverAccessToken(key.key)
    const userId = extractOneOverUserId(accessToken)
    const res = await checkOneOverBalance(accessToken, userId || undefined)
    if (!res.ok) return { ok: false, error: res.error || 'Gagal cek saldo OneOver' }
    const bal = res.balance ?? 0
    if (bal != null) {
      store.updateKeyStatus('oneover', key.id, bal > 0 ? 'active' : 'empty', bal)
      window.dispatchEvent(new Event('aatools:keys-changed'))
    }
    return { ok: true, balance: bal }
  }

  if (provider === 'weavy') {
    const { checkWeavyBalance } = await import('@/lib/weavy')
    const keys = store.keys.weavy || []
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) return { ok: false, error: 'Tidak ada token Weavy di Providers.' }
    try {
      const res = await checkWeavyBalance(key.key)
      if (!res.ok) return { ok: false, error: res.error || 'Token Weavy tidak valid' }
      const bal = res.balance
      if (bal != null) {
        store.updateKeyStatus('weavy', key.id, bal > 0 ? 'active' : 'empty', bal, res.email || key.email)
        window.dispatchEvent(new Event('aatools:keys-changed'))
      }
      return { ok: true, balance: bal, email: res.email }
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Gagal cek saldo Weavy' }
    }
  }

  if (provider === 'galleri5') {
    const keys = store.keys.galleri5 || []
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) return { ok: false, error: 'Tidak ada token G5 AI Studio di Providers.' }
    try {
      const { getGalleri5AuthHeaders, checkGalleri5Balance } = await import('@/lib/galleri5')
      // Tanpa tokenKey → pilih key aktif dari localStorage (aman setelah token di-rotate)
      const headers = await getGalleri5AuthHeaders(undefined, 0)
      if (!headers) return { ok: false, error: 'Gagal resolve auth G5 AI Studio.' }
      const res = await checkGalleri5Balance(headers)
      if (!res.ok) return { ok: false, error: res.error || 'Gagal cek saldo G5' }
      const bal = res.balance
      if (bal != null) {
        store.updateKeyStatus('galleri5', key.id, bal > 0 ? 'active' : 'empty', bal, res.email || key.email)
        window.dispatchEvent(new Event('aatools:keys-changed'))
      }
      return { ok: true, balance: bal, email: res.email }
    } catch (err: any) {
      return { ok: false, error: err.message || 'Gagal cek saldo G5 AI Studio' }
    }
  }

  if (provider === 'nexabot') {
    const keys = store.keys.nexabot || []    // Mode session (cookie) → probe status sesi, bukan saldo API key (endpoint
    // /credit menggantung untuk key tak dikenal dan bikin timeout).
    const sessionKey = keys.find((k) => !!k.cookies && k.status !== 'invalid' && k.status !== 'expired')
    if (sessionKey?.cookies) {
      try {
        const { checkNexabotSession } = await import('@/lib/nexabot')
        const s = await checkNexabotSession(sessionKey.cookies)
        if (!s.ok) {
          // Gateway yang menggantung ≠ cookie mati → jangan suruh user login ulang.
          return {
            ok: false,
            error: s.transient
              ? (s.error || 'Server ARKX Nxbot tidak merespons (timeout gateway) — coba lagi sebentar lagi')
              : (s.error || 'Cookie sesi ARKX Nxbot ditolak — login ulang di nexabot.id'),
          }
        }
        if (s.balance != null) store.updateKeyStatus('nexabot', sessionKey.id, 'active', s.balance)
        window.dispatchEvent(new Event('aatools:keys-changed'))
        return { ok: true, balance: s.balance ?? null, email: s.email || undefined }
      } catch (err: any) {
        return { ok: false, error: err.message || 'Gagal cek sesi ARKX Nxbot' }
      }
    }
    const key = keys.find((k) => k.status !== 'invalid' && k.status !== 'expired') || keys[0]
    if (!key) return { ok: false, error: 'Tidak ada API key ARKX Nxbot di Providers.' }
    try {
      const { checkNexabotBalance } = await import('@/lib/nexabot')
      const res = await checkNexabotBalance(key.key)
      if (!res.ok) return { ok: false, error: res.error || 'Gagal cek saldo ARKX Nxbot' }
      const bal = res.balance
      if (bal != null) {
        store.updateKeyStatus('nexabot', key.id, bal > 0 ? 'active' : 'empty', bal)
        window.dispatchEvent(new Event('aatools:keys-changed'))
      }
      return { ok: true, balance: bal }
    } catch (err: any) {
      return { ok: false, error: err.message || 'Gagal cek saldo ARKX Nxbot' }
    }
  }

  return { ok: false, error: `Provider "${provider}" tidak mendukung refresh saldo.` }
}
