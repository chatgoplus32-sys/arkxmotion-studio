import db from '../db.js'
import { kieUpstreamFetch } from './kieTransport.js'

/**
 * Kunci API milik operator untuk ARKX SV labs.
 *
 * Kenapa kunci disimpan di server
 * -------------------------------
 * Member yang sudah top up saldo provider tetap harus menempel API key sendiri
 * kalau relay hanya menerima kredensial dari klien. Artinya saldo yang mereka
 * bayar tidak ada gunanya tanpa kunci — dan kunci yang dibagikan ke browser
 * bisa dipakai langsung ke upstream, di luar app, tanpa potongan saldo.
 *
 * Sekarang relay memasang kunci ini hanya untuk member yang berhak. Nilainya
 * tidak pernah dikirim balik ke browser, termasuk ke browser admin (admin
 * melihat statusnya saja; nilai lama tidak bisa ditampilkan).
 *
 * Konfigurasi
 * -----------
 *  SEAVI_MASTER_API_KEY
 *      kunci induk. Kosong dan tidak ada nilai di dashboard = fitur mati
 *      (perilaku lama: klien wajib mengirim kuncinya sendiri).
 *
 * Nilai dari dashboard menang atas env, supaya admin bisa mengganti kunci
 * tanpa menyentuh VPS.
 */

export type ServerKeyProvider = 'seavi' | 'posbot' | 'runninghub' | 'clipper' | 'kie' | 'dirghi' | 'universeai' | 'sml' | 'muller' | 'createpulse'

interface ProviderSpec {
  label: string
  /** Nama singkat untuk kalimat kelayakan saldo (mis. 'ARKX SV labs', 'ARKX PSbot'). */
  msgName: string
  /** Nama satuan saldo yang dibaca member. */
  unit: 'saldo' | 'token'
  /** Sebutan kredensial milik member di pesan kelayakan (default 'API key'). */
  keyNoun?: string
  settingKey: string
  envKey: string
  balanceTable: string
  usageTable: string
  /** Kolom biaya di `usageTable` — default 'cost'. Clipper memakai 'amount'. */
  usageAmountColumn?: string
}

export const PROVIDER_SPECS: Record<ServerKeyProvider, ProviderSpec> = {
  seavi: {
    label: 'ARKX SV labs',
    msgName: 'ARKX SV labs',
    unit: 'token',
    settingKey: 'seavi_master_api_key',
    envKey: 'SEAVI_MASTER_API_KEY',
    balanceTable: 'seavi_balance',
    usageTable: 'seavi_usage',
  },
  posbot: {
    label: 'ARKX PSbot',
    msgName: 'ARKX PSbot',
    unit: 'saldo',
    settingKey: 'posbot_master_api_key',
    envKey: 'POSBOT_MASTER_API_KEY',
    balanceTable: 'posbot_balance',
    usageTable: 'posbot_usage',
  },
  runninghub: {
    label: 'RunningHub',
    msgName: 'RunningHub',
    unit: 'saldo',
    keyNoun: 'access token/API key',
    settingKey: 'runninghub_master_api_key',
    envKey: 'RUNNINGHUB_ACCESS_TOKEN',
    balanceTable: 'runninghub_balance',
    usageTable: 'runninghub_usage',
  },
  clipper: {
    label: 'Clipper',
    msgName: 'Clipper',
    unit: 'saldo',
    keyNoun: 'API key cuplik',
    settingKey: 'clipper_master_api_key',
    envKey: 'CUPLIK_API_KEY',
    balanceTable: 'clipper_balance',
    usageTable: 'clipper_usage',
    usageAmountColumn: 'amount',
  },
  kie: {
    label: 'Kie AI',
    msgName: 'Kie AI',
    unit: 'saldo',
    keyNoun: 'API key Kie AI',
    // settingKey/envKey dipakai sebagai fallback token tunggal; jalur utama
    // Kie adalah POOL token (kie_master_token) seperti RunningHub — lihat
    // masterKey() di bawah dan server/lib/kiePool.ts.
    settingKey: 'kie_master_api_key',
    envKey: 'KIE_MASTER_API_KEY',
    balanceTable: 'kie_balance',
    usageTable: 'kie_usage',
  },
  dirghi: {
    label: 'ARKX Drghi',
    msgName: 'ARKX Drghi',
    unit: 'saldo',
    keyNoun: 'API key ARKX Drghi',
    settingKey: 'dirghi_master_api_key',
    envKey: 'DIRGHI_MASTER_API_KEY',
    balanceTable: 'dirghi_balance',
    usageTable: 'dirghi_usage',
  },
  muller: {
    label: 'ARKX Muller',
    msgName: 'ARKX Muller',
    unit: 'saldo',
    keyNoun: 'API key ARKX Muller',
    settingKey: 'muller_master_api_key',
    envKey: 'MULLER_API_KEY',
    balanceTable: 'muller_balance',
    usageTable: 'muller_usage',
    usageAmountColumn: 'amount',
  },
  sml: {
    label: 'ARKX SML',
    msgName: 'ARKX SML',
    unit: 'saldo',
    keyNoun: 'API key ARKX SML',
    settingKey: 'sml_master_api_key',
    envKey: 'SML_API_KEY',
    balanceTable: 'sml_balance',
    usageTable: 'sml_usage',
    // sml_usage memakai kolom `cost` (bukan `amount` seperti clipper_usage) —
    // nilai salah di sini membuat /balance 500 untuk member bersaldo 0.
  },
  universeai: {
    label: 'ARKX Studio',
    msgName: 'ARKX Studio',
    unit: 'saldo',
    keyNoun: 'API key ARKX Studio',
    settingKey: 'universeai_master_api_key',
    envKey: 'UNIVERSEAI_MASTER_API_KEY',
    balanceTable: 'universeai_balance',
    usageTable: 'universeai_usage',
  },
  createpulse: {
    label: 'CreatePulse',
    msgName: 'CreatePulse',
    unit: 'saldo',
    keyNoun: 'API key CreatePulse',
    // Relay-nya sendiri (routes/publicCreatepulse.ts) memakai masterKey()
    // per request — dashboard menang atas env CREATEPULSE_API_KEY.
    settingKey: 'createpulse_master_api_key',
    envKey: 'CREATEPULSE_API_KEY',
    balanceTable: 'createpulse_balance',
    usageTable: 'createpulse_usage',
  },
}

export function providerLabel(provider: ServerKeyProvider): string {
  return PROVIDER_SPECS[provider].label
}

export function providerSettingKey(provider: ServerKeyProvider): string {
  return PROVIDER_SPECS[provider].settingKey
}

/** Semua nama setting kredensial server — disembunyikan dari daftar umum. */
export const PROVIDER_MASTER_SETTING_KEYS = Object.values(PROVIDER_SPECS).map((s) => s.settingKey)

function storedMasterKey(provider: ServerKeyProvider): string | null {
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(PROVIDER_SPECS[provider].settingKey) as { value: string } | undefined
    const value = (row?.value || '').trim()
    return value || null
  } catch {
    return null
  }
}

/** Kunci efektif: dashboard dulu, lalu env, atau null kalau tidak diatur. */
export function masterKey(provider: ServerKeyProvider): string | null {
  const tunggal = storedMasterKey(provider) || (process.env[PROVIDER_SPECS[provider].envKey] || '').trim() || null
  if (tunggal || (provider !== 'runninghub' && provider !== 'kie')) return tunggal
  // RunningHub & Kie AI: kredensial server adalah POOL token master. Untuk
  // gerbang kelayakan cukup tahu "ada token yang belum ditolak permanen" —
  // pemilihan token per submit dilakukan relay (rotasi + cooldown).
  const tabelPool = provider === 'kie' ? 'kie_master_token' : 'runninghub_master_token'
  try {
    if (provider === 'kie') {
      // Pool Kie dua kind: utamakan API key (Bearer). Bila hanya ada token
      // web-auth non-rejected, pool tetap terhitung terkonfigurasi untuk
      // gerbang kelayakan — tapi nilai cookie-nya TIDAK dikembalikan di
      // sini, supaya tidak ada pemanggil generik yang tanpa sadar
      // mengirimnya sebagai Bearer. Relay Kie memilih token+kind sendiri
      // dari pool; placeholder ini bukan kredensial.
      const row = db
        .prepare(
          `SELECT token, kind FROM kie_master_token
           WHERE status != 'rejected'
           ORDER BY CASE WHEN kind = 'web' THEN 1 ELSE 0 END, id LIMIT 1`,
        )
        .get() as { token: string; kind: string } | undefined
      if (!row) return null
      return row.kind === 'web' ? KIE_WEB_POOL_PLACEHOLDER : row.token
    }
    const row = db
      .prepare(`SELECT token FROM ${tabelPool} WHERE status != 'rejected' ORDER BY id LIMIT 1`)
      .get() as { token: string } | undefined
    return row?.token || null
  } catch {
    return null
  }
}

/** Penanda "pool Kie terkonfigurasi via web-auth" — BUKAN kredensial. */
export const KIE_WEB_POOL_PLACEHOLDER = '__arkxmotion_kie_web_pool__'

export interface MasterKeyStatus {
  configured: boolean
  /** Dari mana kunci efektif berasal — tanpa pernah menyertakan nilainya. */
  source: 'database' | 'env' | 'none'
}

export function masterKeyStatus(provider: ServerKeyProvider): MasterKeyStatus {
  const dariDb = storedMasterKey(provider)
  const dariEnv = (process.env[PROVIDER_SPECS[provider].envKey] || '').trim()
  if (dariDb || dariEnv) {
    return {
      configured: true,
      source: dariDb ? 'database' : 'env',
    }
  }
  // Pool token juga dihitung sebagai "diatur" untuk RunningHub & Kie AI.
  if (provider === 'runninghub' || provider === 'kie') {
    const tabelPool = provider === 'kie' ? 'kie_master_token' : 'runninghub_master_token'
    try {
      const row = db
        .prepare(`SELECT 1 FROM ${tabelPool} WHERE status != 'rejected' LIMIT 1`)
        .get() as { 1?: number } | undefined
      if (row) return { configured: true, source: 'database' }
    } catch {
      // tabel belum ada (DB lama) → anggap belum diatur
    }
  }
  return { configured: false, source: 'none' }
}

export function isAdminUser(userId: number): boolean {
  try {
    const row = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role?: string } | undefined
    return row?.role === 'admin'
  } catch {
    return false
  }
}

export function balanceOf(provider: ServerKeyProvider, userId: number): number {
  const row = db
    .prepare(`SELECT balance FROM ${PROVIDER_SPECS[provider].balanceTable} WHERE user_id = ?`)
    .get(userId) as { balance: number } | undefined
  return row?.balance ?? 0
}

/**
 * Pembayaran lokal yang baru terjadi.
 *
 * Saldo dipotong klien SEBELUM submit, jadi saldo bisa sudah 0 tepat setelah
 * potong (mis. sisa pas untuk generate terakhir). Tanpa jendela ini, relay
 * menolak job yang sudah dibayar hanya karena `balanceOf()` membaca 0.
 */
export function hasRecentPaidUsage(provider: ServerKeyProvider, userId: number, withinMinutes = 15): boolean {
  try {
    const menit = Math.max(1, Math.floor(withinMinutes))
    const kolom = PROVIDER_SPECS[provider].usageAmountColumn || 'cost'
    const row = db
      .prepare(
        `SELECT 1 FROM ${PROVIDER_SPECS[provider].usageTable}
         WHERE user_id = ? AND status = 'used' AND ${kolom} > 0
           AND created_at >= datetime('now', ?)
         LIMIT 1`,
      )
      .get(userId, `-${menit} minutes`)
    return !!row
  } catch {
    // Kolom/tabel provider berubah bentuk: jangan sampai endpoint saldo
    // ikut 500 hanya karena pemeriksaan jendela ini gagal.
    return false
  }
}

export interface Kelayakan {
  ok: boolean
  /** Alasan yang bisa dibaca manusia — dipakai apa adanya sebagai pesan klien. */
  reason: string
}

/**
 * Boleh tidaknya member memakai kunci server.
 *
 * Saldo diperiksa `> 0`, bukan `>= harga`: potongan dilakukan klien sebelum
 * submit, jadi membandingkan dengan harga di sini akan menolak member yang
 * barusan membayar. Admin tidak dipotong klien (mereka pemilik kunci), jadi
 * admin selalu boleh.
 */
export function keyEligibility(provider: ServerKeyProvider, userId: number): Kelayakan {
  const spec = PROVIDER_SPECS[provider]
  const namaSatuan = spec.unit === 'token' ? 'Token' : 'Saldo'
  if (!masterKey(provider)) {
    return { ok: false, reason: `Kunci ${spec.label} milik server belum diatur admin` }
  }
  if (isAdminUser(userId)) {
    return { ok: true, reason: 'Admin — memakai kunci server tanpa potongan' }
  }
  if (balanceOf(provider, userId) > 0) {
    return { ok: true, reason: `${namaSatuan} ${spec.msgName} tersedia` }
  }
  if (hasRecentPaidUsage(provider, userId)) {
    return { ok: true, reason: 'Saldo baru dipotong untuk generate ini' }
  }
  return {
    ok: false,
    reason: `${namaSatuan} ${spec.msgName} kosong — top up dulu, atau pakai ${spec.keyNoun || 'API key'} ${spec.msgName} milik Anda sendiri`,
  }
}

/** Hasil probe kunci server ke upstream (tombol "Cek Kunci" di admin). */
export interface MasterKeyCheck {
  ok: boolean
  valid: boolean
  status: number | null
  /** Ringkasan akun dari upstream, bila bentuknya dikenali. */
  detail?: string
  /** true = gangguan gateway (timeout/429/5xx); kunci belum tentu salah. */
  transient?: boolean
  error?: string
}

const KOSONG: MasterKeyCheck = { ok: false, valid: false, status: null }

const SEAVI_BASE = (process.env.SEAVI_BASE || 'https://api.seavilabs.site/v1').replace(/\/+$/, '')
const POSBOT_BASE = (process.env.POSBOT_BASE || 'https://api.posbot.web.id/api/v1').replace(/\/+$/, '')
const CLIPPER_BASE = (process.env.CUPLIK_BASE || 'https://cuplik.online/api/v1').replace(/\/+$/, '')
const KIE_CREDIT_URL = 'https://api.kie.ai/api/v1/chat/credit'
const DIRGHI_BASE = (process.env.DIRGHI_BASE || 'https://dirghi-studio.web.id').replace(/\/+$/, '')
const UNIVERSEAI_BASE = (process.env.UNIVERSEAI_BASE || 'https://api.universeai.id/v1').replace(/\/+$/, '')
const SML_BASE = (process.env.SML_BASE || 'https://api.smlgen1.biz.id/sml-api/v1').replace(/\/+$/, '')
const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')
const CREATEPULSE_BASE = (process.env.CREATEPULSE_BASE || 'https://createpulse.online/api').replace(/\/+$/, '')

function probeRequest(provider: ServerKeyProvider, kunci: string): { url: string; headers: Record<string, string> } {
  const headers = { Authorization: `Bearer ${kunci}`, Accept: 'application/json' }
  if (provider === 'posbot') return { url: `${POSBOT_BASE}/balance`, headers }
  if (provider === 'clipper') return { url: `${CLIPPER_BASE}/me`, headers }
  if (provider === 'kie') return { url: KIE_CREDIT_URL, headers }
  if (provider === 'dirghi') return { url: `${DIRGHI_BASE}/api/v1/user/balance`, headers }
  if (provider === 'universeai') return { url: `${UNIVERSEAI_BASE}/balance`, headers }
  if (provider === 'sml') return { url: `${SML_BASE}/balance`, headers: { 'X-SML-Key': kunci, Accept: 'application/json' } }
  if (provider === 'muller') return { url: `${MULLER_BASE}/balance`, headers }
  // CreatePulse tidak punya endpoint akun publik; status batch uji dipakai
  // sebagai probe auth (batch tidak ada → 400/404, kunci ditolak → 401/403).
  if (provider === 'createpulse') return { url: `${CREATEPULSE_BASE}/status?batchId=probe-ping`, headers: { 'X-API-Key': kunci, Accept: 'application/json' } }
  return { url: `${SEAVI_BASE}/balance`, headers }
}

function ringkasanAkun(provider: ServerKeyProvider, raw: any): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const bagian: string[] = []
  // ARKX SV labs menjawab jumlah token; ARKX PSbot menjawab saldo Rupiah (IDR).
  if (typeof raw.token_remaining === 'number') bagian.push(`sisa ${raw.token_remaining} token`)
  if (typeof raw.token_used === 'number') bagian.push(`terpakai ${raw.token_used} token`)
  if (provider === 'posbot' && typeof raw.saldo_generate === 'number') {
    bagian.push(`sisa Rp ${raw.saldo_generate.toLocaleString('id-ID')}`)
  }
  // ARKX Studio: GET /balance → { data: { balance_rupiah, ... } }.
  if (provider === 'universeai') {
    const saldo = typeof raw.balance_rupiah === 'number' ? raw.balance_rupiah
      : typeof raw.data?.balance_rupiah === 'number' ? raw.data.balance_rupiah : undefined
    if (typeof saldo === 'number') bagian.push(`sisa Rp ${saldo.toLocaleString('id-ID')}`)
  }
  // Clipper: `GET /me` menjawab saldo akun cuplik (Rupiah) + harga per render.
  if (provider === 'clipper' && typeof raw.balance === 'number') {
    bagian.push(`saldo akun cuplik Rp ${raw.balance.toLocaleString('id-ID')}`)
  }
  // Kie AI: `GET /chat/credit` menjawab sisa kredit akun (bentuk field
  // bervariasi: balance/credit/credits/remaining, kadang di dalam `data`).
  if (provider === 'dirghi') {
    const credits = typeof raw.credits === 'number' ? raw.credits : raw.credits_balance
    if (typeof credits === 'number') bagian.push(`sisa ${credits} kredit ARKX Drghi`)
    if (typeof raw.max_concurrent === 'number') bagian.push(`maks ${raw.max_concurrent} job bersamaan`)
    if (typeof raw.active_jobs === 'number') bagian.push(`${raw.active_jobs} job aktif`)
  }
  if (provider === 'sml') {
    if (typeof raw.balance === 'number') bagian.push(`sisa Rp ${raw.balance.toLocaleString('id-ID')}`)
    if (raw.label) bagian.push(`akun ${raw.label}`)
    if (raw.status) bagian.push(String(raw.status))
  }
  if (provider === 'muller') {
    const saldoMuller = typeof raw.balance === 'number' ? raw.balance : typeof raw.data?.balance === 'number' ? raw.data.balance : undefined
    if (typeof saldoMuller === 'number') bagian.push(`sisa ${saldoMuller.toLocaleString('id-ID')} Kredit ARKX Muller`)
  }
  if (provider === 'kie') {
    const d = raw?.data && typeof raw.data === 'object' ? raw.data : raw
    for (const f of ['balance', 'credit', 'credits', 'remaining']) {
      if (typeof d?.[f] === 'number') {
        bagian.push(`sisa ${d[f]} kredit Kie`)
        break
      }
    }
  }
  return bagian.length ? bagian.join(' · ') : undefined
}

/**
 * Probe kunci yang tersimpan ke endpoint akun upstream. Tanpa ini, kunci yang
 * ditolak upstream hanya ketahuan dari keluhan member.
 */
export async function checkMasterKey(provider: ServerKeyProvider, timeoutMs = 20000): Promise<MasterKeyCheck> {
  const kunci = masterKey(provider)
  if (!kunci) return { ...KOSONG, error: `Kunci ${providerLabel(provider)} milik server belum diatur` }

  // Pool Kie hanya berisi token web-auth: probe generik Bearer tidak boleh
  // dipakai (cookie login bukan API key). Probe endpoint kredit web dengan
  // cookie-nya langsung dari pool — nilai token tidak keluar modul ini.
  if (provider === 'kie' && kunci === KIE_WEB_POOL_PLACEHOLDER) {
    try {
      const row = db
        .prepare("SELECT token FROM kie_master_token WHERE status != 'rejected' AND kind = 'web' ORDER BY id LIMIT 1")
        .get() as { token: string } | undefined
      if (!row) return { ...KOSONG, error: `Kunci ${providerLabel(provider)} milik server belum diatur` }
      const res = await kieUpstreamFetch('web', row.token, 'credit', {
        signal: AbortSignal.timeout(timeoutMs),
      })
      const raw = (await res.json().catch(() => null)) as any
      const code = typeof raw?.code === 'number' ? raw.code : res.status
      if (code === 401 || code === 403) {
        return {
          ...KOSONG,
          status: code,
          error: 'Sesi web Kie AI mati/ditolak — login ulang di kie.ai lalu tambahkan ulang token web-nya di pool Kie',
        }
      }
      if (code === 429 || res.status >= 500) {
        return { ...KOSONG, status: code, transient: true, error: `Cek sesi web Kie gagal sementara: HTTP ${code}` }
      }
      if (!res.ok || code !== 200) {
        return { ...KOSONG, status: code, error: `Cek sesi web Kie gagal: HTTP ${code}` }
      }
      const credit = typeof raw?.data?.credit === 'number' ? raw.data.credit : undefined
      return {
        ok: true,
        valid: true,
        status: 200,
        detail: credit !== undefined ? `sesi web valid · sisa ${credit} kredit Kie` : 'sesi web valid',
      }
    } catch (err: any) {
      const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
      return {
        ...KOSONG,
        transient: true,
        error: timeout ? 'Cek sesi web Kie timeout — upstream tidak menjawab' : 'Cek sesi web Kie gagal — coba lagi',
      }
    }
  }

  const { url, headers } = probeRequest(provider, kunci)
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs) })
    if (res.status === 401 || res.status === 403) {
      return {
        ...KOSONG,
        status: res.status,
        error: `API key ditolak penyedia — buat kunci baru di dashboard ${providerLabel(provider)} lalu simpan ulang di sini`,
      }
    }
    // Probe CreatePulse menembak batch yang memang tidak ada: 400/404 di
    // sini artinya kunci LULUS auth lalu gagal di lookup batch — valid.
    if (provider === 'createpulse' && (res.status === 400 || res.status === 404)) {
      return { ok: true, valid: true, status: res.status, detail: 'Kunci diterima upstream (batch uji memang tidak ada)' }
    }
    if (!res.ok) {
      return {
        ...KOSONG,
        status: res.status,
        transient: res.status === 408 || res.status === 429 || res.status >= 500,
        error: `Cek kunci gagal: HTTP ${res.status}`,
      }
    }
    const raw = (await res.json().catch(() => null)) as any
    if (raw && raw.ok === false) {
      return { ...KOSONG, status: res.status, error: String(raw.error?.message || raw.error || 'Kunci ditolak penyedia') }
    }
    if (raw && raw.success === false) {
      return { ...KOSONG, status: res.status, error: String(raw.error?.message || raw.error || 'Kunci ditolak penyedia') }
    }
    return { ok: true, valid: true, status: res.status, detail: ringkasanAkun(provider, raw) }
  } catch (err: any) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    return {
      ...KOSONG,
      transient: true,
      error: timeout ? 'Cek kunci timeout — upstream tidak menjawab' : `Cek kunci gagal: ${err?.message || err}`,
    }
  }
}
