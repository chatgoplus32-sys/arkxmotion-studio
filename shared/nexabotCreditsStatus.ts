// ─── Parser status paket/kredit NexaBot (credits + auth/me) ────────────────
//
// Satu sumber kebenaran untuk probe sesi di server (panel admin pool akun)
// dan probe cookie di klien. Dipakai untuk DUA respons upstream:
// GET /api/v1/credits (saldo; bentuk live terbukti hanya
// {ok, telegram_id, registered, credit} — tanpa field paket sama sekali)
// dan GET /api/auth/me (profil sesi; sumber status paket yang dicari,
// bentuk live-nya belum terkonfirmasi sehingga parser defensif di bawah
// menampung user/account/profile bersarang, subscription/entitlements,
// dan varian nama field paket yang masuk akal).
// Bentuk respons upstream TIDAK terdokumentasi
// publik dan terbukti berubah-ubah antar endpoint:
//   - bentuk lama snake_case: {data:{unlimited, plan, expires_at, credits}}
//   - bentuk live camelCase (teramati di /api/premium/access):
//     premiumBalance / premiumUntil / premiumActive
//   - docs publik /developers untuk endpoint BERBEDA (/api/v1/api/credit,
//     x-api-key) menunjukkan field `credit` (singular) dan objek
//     premium_credit{balance,active,until,validity_hours} — bentuk itu ikut
//     ditangani di sini karena endpoint credits web bisa memakai kosakata
//     yang sama. `credit_cost` / `video_credit_cost` adalah TARIF, bukan
//     saldo, dan tidak pernah boleh terbaca sebagai saldo.
//
// Parser ini murni dan defensif: field yang tidak dikenali dibiarkan null
// supaya UI jujur menampilkan "tidak terdeteksi", bukan mengarang status.
// `responseKeys` hanya berisi NAMA kunci (tanpa nilai, kunci mirip rahasia
// disaring) untuk diagnostik bentuk respons berikutnya di panel admin.

export interface NexabotCreditsStatus {
  /** Paket Unlimited terbaca aktif (flag/paket/masa berlaku masa depan). */
  unlimited: boolean
  /** Masa berlaku paket sudah lewat menurut respons. */
  expired: boolean
  plan: string | null
  /** Masa berlaku apa adanya (ISO/teks) atau ISO hasil konversi epoch. */
  until: string | null
  untilMs: number | null
  /** Saldo kredit biasa (bukan Premium Credit, bukan tarif). */
  balance: number | null
  premiumBalance: number | null
  premiumActive: boolean | null
  premiumUntil: string | null
  premiumUntilMs: number | null
  email: string | null
  telegramId: string | null
  /** Flag Unlimited eksplisit dari respons (null = tidak ada sinyal flag). */
  unlimitedFlag: boolean | null
  /** authenticated/isAuthenticated/loggedIn eksplisit (null = tidak ada). */
  authenticated: boolean | null
  /** Nama kunci respons (tanpa nilai) untuk diagnostik admin. */
  responseKeys: string[]
}

interface Entri {
  /** Kunci ternormalisasi: huruf kecil, tanpa `_`/`-`/spasi. */
  kunci: string
  /** Kunci induk ternormalisasi ('' untuk level atas). */
  induk: string
  /** Jalur kunci ternormalisasi dari root, untuk konteks premium/sesi. */
  jalur: string[]
  /** Kunci apa adanya + jalur induk apa adanya, untuk diagnostik responseKeys. */
  kunciAsli: string
  jalurAsli: string[]
  nilai: unknown
  kedalaman: number
  urutan: number
}

const normalisasiKunci = (kunci: string): string =>
  kunci.toLowerCase().replace(/[_\-\s]+/g, '')

function kumpulkanEntri(obj: unknown, induk: string, jalur: string[], jalurAsli: string[], kedalaman: number, hasil: Entri[]): void {
  if (!obj || typeof obj !== 'object' || kedalaman > 5) return
  for (const [kunciMentah, nilai] of Object.entries(obj as Record<string, unknown>)) {
    const kunci = normalisasiKunci(kunciMentah)
    hasil.push({ kunci, induk, jalur, kunciAsli: kunciMentah, jalurAsli, nilai, kedalaman, urutan: hasil.length })
    if (nilai && typeof nilai === 'object' && !Array.isArray(nilai)) {
      kumpulkanEntri(nilai, kunci, [...jalur, kunci], [...jalurAsli, kunciMentah], kedalaman + 1, hasil)
    } else if (Array.isArray(nilai)) {
      // subscriptions/entitlements bisa berupa array objek: telusuri itemnya
      // dengan induk/jalur yang sama (indeks bukan nama kunci).
      for (const item of nilai) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          kumpulkanEntri(item, kunci, [...jalur, kunci], [...jalurAsli, kunciMentah], kedalaman + 1, hasil)
        }
      }
    }
  }
}

const diPremium = (e: Entri): boolean =>
  e.jalur.some((j) => j.includes('premium')) || e.kunci.includes('premium')

const diSesi = (e: Entri): boolean =>
  e.jalur.some((j) => /session|auth|token|cookie/.test(j))

/**
 * Ambil entri pertama menurut prioritas nama kunci; dalam satu nama kunci,
 * yang paling dangkal lalu yang paling awal menang (wrapper data/user tidak
 * mengalahkan field eksplisit di level atas, dan sebaliknya field spesifik
 * selalu mengalahkan field generik di mana pun ia berada).
 */
function pilih(
  entri: Entri[],
  prioritas: string[],
  saring: (e: Entri) => boolean,
): Entri | undefined {
  for (const kunci of prioritas) {
    const kandidat = entri
      .filter((e) => e.kunci === kunci && saring(e))
      .sort((a, b) => a.kedalaman - b.kedalaman || a.urutan - b.urutan)
    if (kandidat.length > 0) return kandidat[0]
  }
  return undefined
}

function angka(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) {
    const n = Number(v.trim())
    return Number.isFinite(n) ? n : null
  }
  return null
}

function boolDari(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v
  if (v === 1 || v === '1') return true
  if (v === 0 || v === '0') return false
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (/^(true|active|aktif|unlimited|yes|ya)$/.test(s)) return true
    if (/^(false|inactive|tidak aktif|expired|kedaluwarsa|none|no|tidak)$/.test(s)) return false
  }
  return null
}

function teksDari(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return null
}

/** Waktu dari ISO/teks tanggal atau epoch detik/milidetik. */
function waktuDari(v: unknown): { teks: string; ms: number } | null {
  const n = angka(v)
  if (n !== null && n > 0) {
    // Epoch detik (~1,7e9) vs milidetik (~1,7e12). Angka kecil bukan epoch:
    // bisa jadi durasi/jumlah hari, jangan ditebak sebagai tanggal.
    if (n < 1e9) return null
    const ms = n > 1e12 ? n : n * 1000
    return { teks: new Date(ms).toISOString(), ms }
  }
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v.trim())
    if (Number.isFinite(t)) return { teks: v.trim(), ms: t }
  }
  return null
}

const KUNCI_FLAG_UNLIMITED = [
  'unlimitedactive', 'isunlimitedactive', 'omniunlimitedactive',
  'hasunlimitedaccess', 'unlimitedaccess', 'omniunlimitedaccess',
  'hasunlimited', 'isunlimited', 'isomniunlimited', 'omniunlimited',
  'unlimitedenabled', 'unlimitedmember', 'unlimited',
]
const KUNCI_PAKET = [
  'planname', 'packagename', 'subscriptionname', 'membershipname',
  'productname', 'currentplan', 'activeplan', 'planlabel',
  'plantype', 'packagetype', 'subscriptiontype',
  'subscriptionplan', 'plan', 'package', 'tier', 'product',
  'membership', 'subscription',
]
const INDUK_PAKET = new Set([
  'subscription', 'subscriptions', 'package', 'packages', 'plan', 'plans',
  'membership', 'product', 'tier', 'unlimited', 'entitlement', 'entitlements',
])
const KUNCI_SAMPAI = [
  'unlimiteduntil', 'omniunlimiteduntil', 'unlimitedexpiresat',
  'unlimitedexpiry', 'planexpiresat', 'planexpiry', 'subscriptionend',
  'subscriptionexpiresat', 'subscriptionexpiry', 'subscriptionuntil',
  'packageexpiresat', 'membershipuntil', 'membershipexpiresat',
  'currentperiodend', 'periodend',
  'expiresat', 'expireat', 'expirydate', 'expiry', 'validuntil',
  'validto', 'activeuntil', 'enddate', 'endsat', 'endat', 'until',
]
const KUNCI_SALDO = [
  'creditbalance', 'creditsbalance', 'remainingcredits',
  'availablecredits', 'remainingcredit', 'availablecredit',
  'credits', 'credit', 'balance', 'saldokredit', 'saldo',
]
const KUNCI_PREMIUM_SALDO = [
  'premiumcreditbalance', 'premiumbalance', 'premiumcredits',
  'premiumcredit',
]
const KUNCI_PREMIUM_FLAG = [
  'premiumcreditactive', 'premiumactive', 'ispremiumactive',
]
const KUNCI_PREMIUM_SAMPAI = [
  'premiumuntil', 'premiumexpiresat', 'premiumexpiry',
  'premiumcredituntil',
]

const KUNCI_RAHASIA = /token|cookie|password|passwd|secret|apikey|authorization|credential|session/

function kunciResponsAman(entri: Entri[]): string[] {
  const hasil: string[] = []
  const terlihat = new Set<string>()
  for (const e of entri) {
    if (hasil.length >= 40) break
    // Jalur induk dibatasi dua level pertama (root/data + satu sarang)
    // supaya diagnostik tetap ringkas; nama kunci saja, tidak pernah nilainya.
    const jalur = [...e.jalurAsli.slice(0, 2), e.kunciAsli].join('.')
    if (jalur.length > 64 || KUNCI_RAHASIA.test(normalisasiKunci(jalur)) || terlihat.has(jalur)) continue
    terlihat.add(jalur)
    hasil.push(jalur)
  }
  return hasil
}

/**
 * Baca status paket/kredit dari respons credits upstream (bentuk apa pun
 * yang dikenali). `now` bisa diinjeksi untuk test.
 */
export function parseNexabotCreditsStatus(raw: unknown, now: number = Date.now()): NexabotCreditsStatus {
  const entri: Entri[] = []
  kumpulkanEntri(raw, '', [], [], 0, entri)

  // ── Paket Unlimited ──────────────────────────────────────────────────────
  // Flag bisa boolean/angka/teks; objek `unlimited:{active,until}` ditangani
  // lewat field `active` di bawah induk unlimited.
  let flag = (() => {
    const e = pilih(entri, KUNCI_FLAG_UNLIMITED, (x) => !diPremium(x) && boolDari(x.nilai) !== null)
    if (e) return boolDari(e.nilai)
    const aktif = entri.find(
      (x) => x.kunci === 'active' && x.induk === 'unlimited' && boolDari(x.nilai) !== null,
    )
    if (aktif) return boolDari(aktif.nilai)
    // entitlements/features/permissions berupa array string, mis.
    // ["omni_unlimited","cooldown_booster"]. Hanya string yang jelas
    // menyebut unlimited (dan bukan penanda mati) yang dihitung; daftar
    // tanpa unlimited BUKAN bukti false — bisa saja daftarnya parsial.
    const daftar = entri.filter(
      (x) => ['entitlements', 'features', 'permissions', 'access'].includes(x.kunci)
        && Array.isArray(x.nilai) && !diPremium(x),
    )
    for (const d of daftar) {
      for (const item of d.nilai as unknown[]) {
        if (typeof item !== 'string') continue
        const s = item.trim().toLowerCase()
        if (/unlimited/.test(s) && !/expired|inactive|disabled|revoked|none/.test(s)) return true
      }
    }
    return null
  })()

  const planEntri = pilih(entri, KUNCI_PAKET, (x) => !diPremium(x) && teksDari(x.nilai) !== null)
    ?? entri.find(
      (x) => x.kunci === 'name' && INDUK_PAKET.has(x.induk) && teksDari(x.nilai) !== null,
    )
  const plan = planEntri ? teksDari(planEntri.nilai) : null

  // Masa berlaku Cooldown Booster bukan masa berlaku paket Unlimited.
  const diCooldown = (x: Entri): boolean =>
    x.jalur.some((j) => j.includes('cooldown')) || x.kunci.includes('cooldown')
  const sampaiEntri = pilih(
    entri,
    KUNCI_SAMPAI,
    (x) => !diPremium(x) && !diSesi(x) && !diCooldown(x) && waktuDari(x.nilai) !== null,
  ) ?? entri.find(
    (x) => x.kunci === 'until' && x.induk === 'unlimited' && waktuDari(x.nilai) !== null,
  )
  const sampai = sampaiEntri ? waktuDari(sampaiEntri.nilai) : null
  // subscription{status:'expired'|'inactive'|'cancelled'} adalah penanda
  // kedaluwarsa eksplisit walau tanggalnya tidak ikut.
  const statusPaketMati = entri.some((x) => {
    if (x.kunci !== 'status' || !INDUK_PAKET.has(x.induk) || typeof x.nilai !== 'string') return false
    return /^(expired|inactive|cancelled|canceled|ended|revoked)$/i.test(x.nilai.trim())
  })
  const expired = statusPaketMati || (sampai !== null && sampai.ms <= now)
  const paketUnlimited = !!plan && /unlimited/i.test(plan)
  // Inferensi dari masa berlaku masa depan hanya bila tidak ada nama paket
  // lain yang jelas bukan Unlimited, atau kunci tanggalnya sendiri memang
  // kunci Unlimited (unlimitedUntil dsb).
  const inferensiSampai = sampai !== null && flag !== false
    && (!plan || paketUnlimited || !!sampaiEntri?.kunci.includes('unlimited'))
  const unlimited = !expired && (flag === true || paketUnlimited || inferensiSampai)
  if (expired) flag = false

  // ── Saldo kredit biasa ───────────────────────────────────────────────────
  // `credit` singular (docs /developers) termasuk; `creditcost` dan
  // `videocreditcost` sengaja TIDAK ada di daftar — itu tarif per generate.
  const saldoEntri = pilih(entri, KUNCI_SALDO, (x) => !diPremium(x) && angka(x.nilai) !== null)
  const balance = saldoEntri ? angka(saldoEntri.nilai) : null

  // ── Premium Credit (saldo terpisah, jangan tertukar) ─────────────────────
  const premiumSaldoEntri = pilih(entri, KUNCI_PREMIUM_SALDO, (x) => angka(x.nilai) !== null)
    ?? pilih(entri, ['balance', 'credits', 'credit'], (x) => diPremium(x) && angka(x.nilai) !== null)
  const premiumBalance = premiumSaldoEntri ? angka(premiumSaldoEntri.nilai) : null

  const premiumFlagEntri = pilih(entri, KUNCI_PREMIUM_FLAG, (x) => boolDari(x.nilai) !== null)
    ?? entri.find((x) => x.kunci === 'active' && diPremium(x) && boolDari(x.nilai) !== null)
  const premiumActive = premiumFlagEntri ? boolDari(premiumFlagEntri.nilai) : null

  const premiumSampaiEntri = pilih(entri, KUNCI_PREMIUM_SAMPAI, (x) => waktuDari(x.nilai) !== null)
    ?? pilih(entri, ['until', 'expiresat', 'expiry'], (x) => diPremium(x) && waktuDari(x.nilai) !== null)
  const premiumSampai = premiumSampaiEntri ? waktuDari(premiumSampaiEntri.nilai) : null

  // ── Identitas akun ───────────────────────────────────────────────────────
  const emailEntri = pilih(entri, ['email', 'mail'], (x) => teksDari(x.nilai) !== null)
  const telegramEntri = pilih(
    entri,
    ['telegramid', 'telegramuserid', 'userid'],
    (x) => teksDari(x.nilai) !== null,
  )

  const authEntri = pilih(
    entri,
    ['authenticated', 'isauthenticated', 'loggedin', 'isloggedin'],
    (x) => boolDari(x.nilai) !== null,
  )
  const authenticated = authEntri ? boolDari(authEntri.nilai) : null

  return {
    unlimited,
    expired,
    plan,
    until: sampai?.teks ?? null,
    untilMs: sampai?.ms ?? null,
    balance,
    premiumBalance,
    premiumActive,
    premiumUntil: premiumSampai?.teks ?? null,
    premiumUntilMs: premiumSampai?.ms ?? null,
    email: emailEntri ? teksDari(emailEntri.nilai) : null,
    telegramId: telegramEntri ? teksDari(telegramEntri.nilai) : null,
    unlimitedFlag: flag,
    authenticated,
    responseKeys: kunciResponsAman(entri),
  }
}
