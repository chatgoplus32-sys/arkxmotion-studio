// ─── Akses Premium Credit jalur web + pin akun Premium ──────────────────
// Model premium jalur web (HappyWan 45s, Seedance 2.5 Flash, Kling Motion
// Control 3.0) dibayar Premium Credit akun Nexabot yang cookie-nya dipakai.
// Pool akun server dipilih berdasarkan lane kosong, jadi tanpa pin submit bisa
// mendarat di akun yang Premium Credit-nya tidak aktif padahal akun lain
// (nuallakoko) saldonya ada — kejadian live 20 Des 2026. Modul ini:
//   1. mem-parse respons GET /api/premium/access secara defensif (bentuk
//      `access` belum terdokumentasi; yang teramati dari bundle web hanya
//      {ok, access, active}),
//   2. menyelesaikan pin akun Premium Credit (setting admin > env > label
//      "nuallakoko"),
//   3. memilih akun dari hasil cek akses tanpa fallback diam-diam ke saldo
//      akun lain.
// Fungsi murni di sini dites di test/premiumWebAccess.test.ts; fetch + cache
// diinjeksi supaya test tidak menyentuh jaringan.

/** Biaya satu generate model premium jalur web (Premium Credit upstream). */
export const PREMIUM_WEB_BIAYA = 1.5
/** Biaya MiniMax H3 upstream (Premium Credit flat). */
export const MINIMAX_H3_BIAYA = 0.3

/** Label akun yang dicari bila admin belum mengatur pin (permintaan Citra). */
export const PREMIUM_ACCOUNT_LABEL_DEFAULT = 'nuallakoko'

export type PremiumAccessState =
  | 'aktif' // Premium Credit terbaca aktif & cukup untuk satu generate
  | 'tidak-aktif' // terkonfirmasi tidak aktif / kedaluwarsa / saldo kurang
  | 'ditolak' // HTTP 401/403: sesi cookie tidak diterima
  | 'tidak-dikenali' // HTTP 200 tapi bentuk respons tidak terbaca
  | 'gagal-jaringan' // fetch gagal / HTTP lain: tidak ada kesimpulan

export interface PremiumAccessStatus {
  state: PremiumAccessState
  /** Saldo Premium Credit bila terbaca. */
  balance?: number
  /** Epoch ms masa aktif berakhir bila terbaca. */
  until?: number | null
  httpStatus?: number
  /** Ringkasan aman untuk log/pesan (tanpa nilai kredensial). */
  ringkas: string
}

function angka(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return undefined
}

function waktuMs(v: unknown): number | undefined {
  const n = angka(v)
  if (n !== undefined) return n > 1e12 ? n : n * 1000 // detik vs milidetik
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    if (Number.isFinite(t)) return t
  }
  return undefined
}

function objek(v: unknown): Record<string, any> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null
}

/** Kunci-kunci ringkas sebuah objek untuk log bentuk tak dikenal. */
function kunciRingkas(v: unknown): string {
  const o = objek(v)
  if (!o) return typeof v
  return Object.keys(o).slice(0, 12).join(',') || '(kosong)'
}

/**
 * Baca status Premium Credit dari respons /api/premium/access.
 *
 * Bentuk yang ditangani (defensif, dari yang paling eksplisit):
 *  - {ok, access:{premium_credit:{balance,active,until}}, active}
 *  - {ok, premium_credit:{balance,active,until}}
 *  - {ok, access:{balance|premium_balance|premium_credit_balance|credits,
 *                 active|premium_active, until|expires_at|premium_until}}
 *  - {ok, access:true|false|"premium"|"expired"|...}
 *  - {ok, active:>0, access:<objek/string tak kosong>} — bundle web membaca
 *    `active` sebagai angka; hanya dipercaya bila `access` ikut menunjukkan
 *    akses premium, supaya hitungan job aktif tidak disangka saldo.
 * Saldo < biaya satu generate = tidak aktif untuk keperluan submit, walau
 * masa aktifnya belum lewat.
 */
export function parsePremiumAccess(
  data: unknown,
  opts: { now?: number; biaya?: number } = {},
): PremiumAccessStatus {
  const now = opts.now ?? Date.now()
  const biaya = opts.biaya ?? PREMIUM_WEB_BIAYA
  const root = objek(data)
  if (!root) {
    return { state: 'tidak-dikenali', ringkas: `respons bukan objek (${typeof data})` }
  }
  if (root.ok === false) {
    const pesan = String(root.error || root.message || '').slice(0, 120)
    return {
      state: 'tidak-aktif',
      ringkas: pesan ? `upstream ok:false (${pesan})` : 'upstream ok:false',
    }
  }

  const access = root.access
  // access boolean/string eksplisit.
  if (access === true) return { state: 'aktif', ringkas: 'access:true' }
  if (access === false) return { state: 'tidak-aktif', ringkas: 'access:false' }
  if (typeof access === 'string' && access.trim()) {
    const s = access.trim().toLowerCase()
    if (/premium|active|aktif/.test(s) && !/expired|inactive|tidak|none/.test(s)) {
      return { state: 'aktif', ringkas: `access:"${s.slice(0, 40)}"` }
    }
    if (/expired|inactive|tidak|none|habis/.test(s)) {
      return { state: 'tidak-aktif', ringkas: `access:"${s.slice(0, 40)}"` }
    }
  }

  // Kandidat objek pembawa saldo: access.premium_credit, premium_credit,
  // access, root — urutan dari yang paling spesifik.
  const accessObj = objek(access)
  const kandidat = [
    objek(accessObj?.premium_credit),
    objek(root.premium_credit),
    accessObj,
    root,
  ].filter((o): o is Record<string, any> => !!o)

  let balance: number | undefined
  let until: number | undefined
  let flagAktif: boolean | undefined
  for (const o of kandidat) {
    // Bentuk live upstream: access.premiumBalance / premiumUntil / premiumActive
    // (camelCase) — bukan balance/until snake_case seperti asumsi awal.
    balance ??= angka(o.balance ?? o.premiumBalance ?? o.premium_balance ?? o.premium_credit_balance ?? o.credits ?? o.credit)
    until ??= waktuMs(o.until ?? o.premiumUntil ?? o.expires_at ?? o.expiry ?? o.premium_until ?? o.active_until)
    const flag = o.premiumActive ?? o.active ?? o.premium_active ?? o.is_active
    if (typeof flag === 'boolean') flagAktif ??= flag
  }
  const untilOut = until ?? null
  const saldoTxt = balance !== undefined ? `saldo ${balance}` : 'saldo tidak terbaca'
  const sampaiTxt = until ? `, aktif s.d. ${new Date(until).toISOString()}` : ''

  if (flagAktif === false) {
    return { state: 'tidak-aktif', balance, until: untilOut, ringkas: `${saldoTxt}, active:false${sampaiTxt}` }
  }
  if (until !== undefined && until <= now) {
    return { state: 'tidak-aktif', balance, until: untilOut, ringkas: `${saldoTxt}, masa aktif lewat${sampaiTxt}` }
  }
  if (balance !== undefined) {
    return balance >= biaya
      ? { state: 'aktif', balance, until: untilOut, ringkas: `${saldoTxt}${sampaiTxt}` }
      : {
          state: 'tidak-aktif',
          balance,
          until: untilOut,
          ringkas: `${saldoTxt} < biaya ${biaya} Premium Credit${sampaiTxt}`,
        }
  }
  if (flagAktif === true) {
    return { state: 'aktif', until: untilOut, ringkas: `active:true${sampaiTxt}` }
  }
  // `active` angka di root + access tak kosong: bundle web memakainya sebagai
  // penanda akses premium yang sedang berjalan.
  const activeAngka = angka(root.active)
  if (activeAngka !== undefined && activeAngka > 0 && access != null && access !== '') {
    return { state: 'aktif', until: untilOut, ringkas: `active:${activeAngka} dengan access terisi${sampaiTxt}` }
  }
  if (activeAngka === 0 && accessObj && Object.keys(accessObj).length === 0) {
    return { state: 'tidak-aktif', until: untilOut, ringkas: 'active:0, access kosong' }
  }
  return {
    state: 'tidak-dikenali',
    until: untilOut,
    ringkas: `bentuk tidak dikenali (root: ${kunciRingkas(root)}; access: ${kunciRingkas(access)})`,
  }
}

// ─── Pin akun Premium Credit ─────────────────────────────────────────────

export interface PremiumPinAccount {
  id: string
  label: string
  cookie?: string | null
}

export type PremiumPinSource = 'setting' | 'env' | 'label-default' | 'tanpa-pin'

export interface PremiumPinResolution<T extends PremiumPinAccount> {
  /** Akun ter-pin; null bila tanpa pin atau pin tidak ketemu. */
  akun: T | null
  source: PremiumPinSource
  /** Nilai pin yang diminta (id/label), untuk pesan error. */
  diminta: string
  /** true = pin diminta tapi akunnya tidak ada di pool. */
  tidakKetemu: boolean
}

/**
 * Selesaikan pin akun Premium Credit.
 *
 * Urutan: env (NEXABOT_PREMIUM_ACCOUNT) mengalahkan setting admin; setting
 * kosong berarti cari label "nuallakoko" (case-insensitive, substring);
 * nilai "off"/"none"/"-" mematikan pin (pemilihan bebas berbasis akses).
 * Nilai pin cocok dengan id akun persis, atau label (persis/substring,
 * case-insensitive) — admin bisa menulis id dari UI atau nama akunnya.
 */
export function resolvePremiumPin<T extends PremiumPinAccount>(
  daftar: T[],
  opts: { setting?: string | null; env?: string | null; labelDefault?: string } = {},
): PremiumPinResolution<T> {
  const env = String(opts.env ?? '').trim()
  const setting = String(opts.setting ?? '').trim()
  const diminta = env || setting
  const source: PremiumPinSource = env ? 'env' : setting ? 'setting' : 'label-default'
  if (/^(off|none|-)$/i.test(diminta)) {
    return { akun: null, source: 'tanpa-pin', diminta, tidakKetemu: false }
  }
  const cari = (nilai: string): T | null => {
    const v = nilai.trim().toLowerCase()
    if (!v) return null
    return (
      daftar.find((a) => a.id.toLowerCase() === v) ??
      daftar.find((a) => a.label.trim().toLowerCase() === v) ??
      daftar.find((a) => a.label.toLowerCase().includes(v)) ??
      null
    )
  }
  if (diminta) {
    const akun = cari(diminta)
    return { akun, source, diminta, tidakKetemu: !akun }
  }
  const labelDefault = opts.labelDefault ?? PREMIUM_ACCOUNT_LABEL_DEFAULT
  const akun = cari(labelDefault)
  return { akun, source: 'label-default', diminta: labelDefault, tidakKetemu: !akun }
}

// ─── Pemilihan akun dari hasil cek akses ─────────────────────────────────

export interface PremiumAccountCandidate<T extends PremiumPinAccount> {
  akun: T
  akses: PremiumAccessStatus
  /** Lane bebas & tidak direservasi submit lain. */
  laneBebas: boolean
  /**
   * Perkiraan sisa kesibukan lane (detik) untuk estimasi antrean premium:
   * sisa job berjalan (startedAt+est) / kesibukan orchestrator. null =
   * sibuk tapi durasi tidak diketahui (pemanggil memakai median model).
   */
  sisaSibukDetik?: number | null
  /** Cookie baru saja ditolak upstream (401/403) — jangan ditembak lagi. */
  cookieDitolak?: boolean
}

export type PremiumPickMode =
  | 'aktif' // akun terkonfirmasi Premium Credit aktif
  | 'fallback-bentuk-tidak-dikenali' // respons 200 tak terbaca: coba akun ini, upstream yang memutuskan
  | 'fallback-gagal-jaringan' // cek akses gagal jaringan: coba akun ini dengan peringatan
  | 'tidak-ada' // semua terkonfirmasi tidak aktif/ditolak: jangan submit

export interface PremiumPick<T extends PremiumPinAccount> {
  kandidat: PremiumAccountCandidate<T> | null
  mode: PremiumPickMode
  /** Kandidat yang dilewati beserta alasannya, untuk log. */
  dilewati: Array<{ label: string; alasan: string }>
}

/**
 * Pilih akun cookie untuk submit premium-web dari kandidat berurutan pool.
 *
 * Prioritas: aktif+lane bebas → aktif (lane sibuk; relay menjawab antrean
 * 429, bukan pindah ke saldo akun lain) → bentuk tak dikenal/gagal jaringan
 * + lane bebas → bentuk tak dikenal/gagal jaringan. Akun cookie-ditolak
 * tidak pernah dipilih. Bila semua terkonfirmasi tidak aktif/ditolak,
 * hasilnya 'tidak-ada' supaya route gagal sebelum tiket/billing.
 */
export function pilihKandidatPremium<T extends PremiumPinAccount>(
  kandidat: PremiumAccountCandidate<T>[],
): PremiumPick<T> {
  const dilewati: Array<{ label: string; alasan: string }> = []
  const layak = kandidat.filter((k) => {
    if (k.cookieDitolak) {
      dilewati.push({ label: k.akun.label, alasan: 'cookie baru ditolak upstream' })
      return false
    }
    return true
  })
  const tingkat: Array<{ mode: PremiumPickMode; cocok: (k: PremiumAccountCandidate<T>) => boolean }> = [
    { mode: 'aktif', cocok: (k) => k.akses.state === 'aktif' && k.laneBebas },
    { mode: 'aktif', cocok: (k) => k.akses.state === 'aktif' },
    {
      mode: 'fallback-bentuk-tidak-dikenali',
      cocok: (k) => k.akses.state === 'tidak-dikenali' && k.laneBebas,
    },
    {
      mode: 'fallback-gagal-jaringan',
      cocok: (k) => k.akses.state === 'gagal-jaringan' && k.laneBebas,
    },
    { mode: 'fallback-bentuk-tidak-dikenali', cocok: (k) => k.akses.state === 'tidak-dikenali' },
    { mode: 'fallback-gagal-jaringan', cocok: (k) => k.akses.state === 'gagal-jaringan' },
  ]
  for (const t of tingkat) {
    const ketemu = layak.find(t.cocok)
    if (ketemu) {
      for (const k of layak) {
        if (k !== ketemu && k.akses.state !== 'aktif') {
          dilewati.push({ label: k.akun.label, alasan: `akses premium ${k.akses.state} (${k.akses.ringkas})` })
        }
      }
      return { kandidat: ketemu, mode: t.mode, dilewati }
    }
  }
  for (const k of layak) {
    dilewati.push({ label: k.akun.label, alasan: `akses premium ${k.akses.state} (${k.akses.ringkas})` })
  }
  return { kandidat: null, mode: 'tidak-ada', dilewati }
}

// ─── Cek akses upstream + cache singkat ──────────────────────────────────

const CACHE_MS = 45_000
const CACHE_GAGAL_MS = 10_000
const cacheAkses = new Map<string, { at: number; status: PremiumAccessStatus }>()

/** Sidik jari pendek cookie untuk kunci cache — bukan nilai cookie itu sendiri. */
function sidikCookie(cookie: string): string {
  let h = 5381
  for (let i = 0; i < cookie.length; i++) h = ((h << 5) + h + cookie.charCodeAt(i)) >>> 0
  return h.toString(36)
}

export function lupakanCacheAksesPremium(accountId?: string): void {
  if (!accountId) {
    cacheAkses.clear()
    return
  }
  for (const kunci of [...cacheAkses.keys()]) {
    if (kunci.startsWith(`${accountId}:`)) cacheAkses.delete(kunci)
  }
}

export interface CekAksesPremiumOpts {
  base: string
  headers: Record<string, string>
  fetchFn?: typeof fetch
  now?: number
  timeoutMs?: number
  /** Lewati cache (endpoint admin). */
  segar?: boolean
  /** Biaya model ini (MiniMax H3 0,3; default 1,5). */
  biaya?: number
}

/**
 * GET {base}/api/premium/access dengan cookie akun ini. Hasil di-cache
 * 45 detik per akun (10 detik untuk kegagalan jaringan) supaya submit
 * beruntun tidak membombardir upstream; top-up baru terbaca paling lambat
 * setelah cache itu lewat.
 */
export async function cekAksesPremiumAkun(
  akun: PremiumPinAccount & { cookie: string },
  opts: CekAksesPremiumOpts,
): Promise<PremiumAccessStatus> {
  const now = opts.now ?? Date.now()
  const kunci = `${akun.id}:${sidikCookie(akun.cookie)}:${opts.biaya ?? PREMIUM_WEB_BIAYA}`
  if (!opts.segar) {
    const simpan = cacheAkses.get(kunci)
    if (simpan) {
      const ttl = simpan.status.state === 'gagal-jaringan' ? CACHE_GAGAL_MS : CACHE_MS
      if (now - simpan.at < ttl) return simpan.status
    }
  }
  const fetchFn = opts.fetchFn ?? fetch
  let status: PremiumAccessStatus
  try {
    const res = await fetchFn(`${opts.base.replace(/\/+$/, '')}/api/premium/access`, {
      method: 'GET',
      headers: { ...opts.headers, Accept: 'application/json' },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    })
    if (res.status === 401 || res.status === 403) {
      status = {
        state: 'ditolak',
        httpStatus: res.status,
        ringkas: `sesi cookie ditolak upstream (HTTP ${res.status})`,
      }
    } else if (!res.ok) {
      status = {
        state: 'gagal-jaringan',
        httpStatus: res.status,
        ringkas: `cek akses HTTP ${res.status}`,
      }
    } else {
      const data = await res.json().catch(() => null)
      status = { ...parsePremiumAccess(data, { now, biaya: opts.biaya }), httpStatus: res.status }
    }
  } catch (err: any) {
    status = {
      state: 'gagal-jaringan',
      ringkas: `cek akses gagal (${String(err?.name || err?.message || err).slice(0, 80)})`,
    }
  }
  cacheAkses.set(kunci, { at: now, status })
  return status
}

// ─── Ringkasan status per akun untuk panel admin ─────────────────────────

/** Header sesi web nexabot.id (cookie login) — sama dengan relay premium-web. */
export function nexabotSessionHeaders(cookie: string, base: string): Record<string, string> {
  return {
    Cookie: cookie,
    Origin: base,
    Referer: `${base}/`,
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  }
}

export interface PremiumAccessAccountView {
  id: string
  label: string
  legacy: boolean
  /** Akun ini yang sedang ter-pin sebagai akun Premium Credit. */
  pinned: boolean
  state: PremiumAccessState
  /** Saldo Premium Credit bila terbaca, null bila tidak. */
  balance: number | null
  /** Epoch ms masa aktif berakhir bila terbaca, null bila tidak. */
  until: number | null
  ringkas: string
}

/**
 * Status Premium Credit semua akun server ber-cookie, paralel.
 * Kegagalan cek satu akun menjadi state akun itu sendiri
 * ('gagal-jaringan'/'ditolak'), tidak menggagalkan akun lain.
 * Nilai cookie tidak pernah ikut ke hasil.
 */
export async function premiumAccessAccountViews(
  daftar: Array<PremiumPinAccount & { legacy?: boolean }>,
  opts: {
    base: string
    pinnedId?: string | null
    segar?: boolean
    fetchFn?: typeof fetch
    now?: number
    timeoutMs?: number
  },
): Promise<PremiumAccessAccountView[]> {
  const berCookie = daftar.filter(
    (a): a is PremiumPinAccount & { legacy?: boolean; cookie: string } => !!a.cookie,
  )
  return Promise.all(
    berCookie.map(async (akun) => {
      const akses = await cekAksesPremiumAkun(
        { id: akun.id, label: akun.label, cookie: akun.cookie },
        {
          base: opts.base,
          headers: nexabotSessionHeaders(akun.cookie, opts.base),
          segar: opts.segar,
          fetchFn: opts.fetchFn,
          now: opts.now,
          timeoutMs: opts.timeoutMs,
        },
      )
      return {
        id: akun.id,
        label: akun.label,
        legacy: !!akun.legacy,
        pinned: !!opts.pinnedId && opts.pinnedId === akun.id,
        state: akses.state,
        balance: akses.balance ?? null,
        until: akses.until ?? null,
        ringkas: akses.ringkas,
      }
    }),
  )
}
