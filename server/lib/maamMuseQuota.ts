// Kuota + langganan Muse (muse.ai) — port dari MAAM (Apache-2.0,
// aryarifki/MAAM src-tauri/src/protocol_muse.rs: auth_check,
// fetch_account_status, parse_muse_subscription_response,
// map_muse_subscription_value, discover_muse_sub_action_id).
//
// Cara kerja (reverse-engineered, endpoint internal Muse yang tidak
// didokumentasikan):
//  1. POST https://muse.ai/api/auth/check dengan Cookie — { ok: true }
//     berarti sesi masih login. Endpoint ini TIDAK mengembalikan email;
//     MAAM desktop menampilkan alias akun (yang diisi pengguna, biasanya
//     email) sebagai judul akun.
//  2. Kuota diambil lewat Next.js server action `fetchSubscriptionAction`
//     (POST https://muse.ai/ dengan header `next-action: <id>` dan body
//     `[{"includeAgreement":true}]`). Action id bawaan di bawah bisa basi
//     sewaktu-waktu (balasan 409 "Server Action unavailable."); kalau gagal,
//     id baru dicari dengan memindai SEMUA script homepage lalu referensi
//     chunk lazy-nya (chunk Settings tidak lagi termuat di homepage —
//     build lama yang membatasi 12 script pertama kini selalu gagal),
//     lalu di-cache di memori seperti MAAM desktop.
//  3. Respons RSC dipindai per baris untuk objek `subscription.usage`
//     (percentUsed, quotaStatus, resetsAt, topupBalance/Total).
//
// Semua kegagalan menghasilkan `quota: null` + note jujur — tidak pernah
// angka palsu. Timeout 15 detik per request; jangan dipakai untuk chat
// (kanal Noise/Protobuf tetap belum tersedia di web).
import { maamSafeFetch, providerBase } from './maamProtocols/http.js'

const MUSE_ORIGIN = () => providerBase('muse', 'https://muse.ai')

/** Action id bawaan dari MAAM — bisa basi; ada fallback discovery. */
const DEFAULT_MUSE_SUB_ACTION_ID = '40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63'

/** ID hasil discovery terakhir yang berhasil — dipakai ulang antar-panggilan. */
let cachedSubActionId: string | null = null

const REQUEST_TIMEOUT_MS = 15_000

export interface MuseQuotaDetail {
  plan_label: string
  plan_value: string
  plan_subtext: string | null
  plan_used_percent: number | null
  extra_label: string | null
  extra_value: string | null
  extra_subtext: string | null
  extra_used_percent: number | null
  /** Sisa token ekstra absolut (topupBalance upstream) — untuk "sisa 11 M". */
  topup_balance: number | null
  /** Total token ekstra awal (topupTotal upstream), bila tersedia. */
  topup_total: number | null
  /** Epoch reset batas (ms) bila tersedia — untuk tanggal absolut di UI. */
  resets_at_ms: number | null
}

export interface MuseSubscriptionResult {
  auth: 'authenticated' | 'logged_out' | 'unknown'
  quota: MuseQuotaDetail | null
  note?: string
}

function museHeaders(cookieHeader: string): Record<string, string> {
  return {
    Cookie: cookieHeader,
    Origin: MUSE_ORIGIN(),
    Referer: 'https://muse.ai/',
    Accept: 'application/json',
    'sec-ch-ua': '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  }
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>

function defaultFetch(cookieHeader: string, dispatcher?: unknown): FetchFn {
  return (url, init) =>
    maamSafeFetch(url, { ...init, headers: { ...museHeaders(cookieHeader), ...(init.headers as Record<string, string> | undefined) } }, 'muse', { dispatcher })
}

function formatResetRelative(resetsAtMs: number, nowMs = Date.now()): string | null {
  const diffMs = resetsAtMs - nowMs
  if (diffMs <= 60_000) return 'Segera diatur ulang'
  const mins = Math.ceil(diffMs / 60_000)
  if (mins < 60) return `Diatur ulang sekitar ${mins} menit lagi`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `Diatur ulang sekitar ${hours} jam lagi`
  const days = Math.ceil(hours / 24)
  return `Diatur ulang sekitar ${days} hari lagi`
}

function toPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.min(100, Math.max(0, value)))
}

function asStr(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function pickStr(node: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = asStr(node[key])
    if (value) return value
  }
  return null
}

function pickNum(node: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = node[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

/** Port map_muse_subscription_value (MAAM) — label diterjemahkan ke id-ID. */
export function mapMuseSubscriptionValue(node: unknown): MuseQuotaDetail | null {
  if (typeof node !== 'object' || node === null) return null
  const record = node as Record<string, unknown>
  const sub = (record.subscription as Record<string, unknown> | undefined)?.usage
    ? (record.subscription as Record<string, unknown>)
    : record
  const usage = sub.usage as Record<string, unknown> | undefined
  if (!usage || typeof usage !== 'object') return null
  const hasUsageKeys = ['state', 'percentUsed', 'percent_used', 'quotaStatus', 'quota_status']
    .some((key) => key in usage)
  if (!hasUsageKeys) return null

  const subType = asStr(sub.subscriptionType ?? sub.subscription_type) ?? ''
  const tierName = ((sub.tier as Record<string, unknown> | undefined)?.name as string | undefined)?.trim() || null
  const rawPlanLabel = pickStr(sub, 'usageRowLabel', 'usage_row_label')
    ?? tierName
    ?? (subType === 'PAID' ? 'Paket berbayar' : subType === 'COMPLIMENTARY' ? 'Paket hadiah' : subType === 'FREE' ? 'Paket gratis' : 'Paket dasar')
  // Label upstream mengikuti bahasa akun Muse (sering Inggris) — samakan
  // dengan tampilan aplikasi Muse berbahasa Indonesia ("Paket gratis").
  const planLabel = /^free\s+plan$/i.test(rawPlanLabel) ? 'Paket gratis' : rawPlanLabel

  const state = asStr(usage.state) ?? ''
  const quotaStatus = asStr(usage.quotaStatus ?? usage.quota_status) ?? ''
  const rawPct = pickNum(usage, 'percentUsed', 'percent_used')
  const planUsedPercent = state !== 'UNLIMITED'
    ? (rawPct !== null ? toPercent(rawPct) : quotaStatus === 'DEPLETED' ? 100 : null)
    : null

  const rawPlanValue = pickStr(sub, 'usageRowValueLabel', 'usage_row_value_label')
  const planValue = rawPlanValue !== null && planUsedPercent !== null && /^\s*[\d.,]+\s*%\s*used\s*$/i.test(rawPlanValue)
    ? `Terpakai ${planUsedPercent}%`
    : rawPlanValue
      ?? (state === 'UNLIMITED'
        ? 'Kuota tanpa batas'
        : planUsedPercent !== null
          ? `Terpakai ${planUsedPercent}%`
          : quotaStatus === 'DEPLETED'
            ? 'Kuota habis'
            : quotaStatus === 'LOW'
              ? 'Kuota menipis'
              : 'Kuota tersedia')

  const resetsAtRaw = pickNum(usage, 'resetsAt', 'resets_at')
  const resetsAtMs = resetsAtRaw !== null
    ? (resetsAtRaw > 100_000_000_000 ? Math.round(resetsAtRaw) : Math.round(resetsAtRaw * 1000))
    : null
  const planSubtext = pickStr(sub, 'statusSubtitle', 'status_subtitle', 'usageRowFooter', 'usage_row_footer')
    ?? (resetsAtMs !== null ? formatResetRelative(resetsAtMs) : null)

  const topupValue = pickStr(sub, 'topupRowValueLabel', 'topup_row_value_label')
  const topupBalance = pickNum(sub, 'topupBalance', 'topup_balance')
  const topupTotal = pickNum(sub, 'topupTotal', 'topup_total')
  let extraLabel: string | null = null
  let extraValue: string | null = null
  let extraUsedPercent: number | null = null
  if (topupValue !== null || (topupTotal !== null && topupTotal > 0)) {
    extraLabel = pickStr(sub, 'topupRowLabel', 'topup_row_label') ?? 'Kuota tambahan'
    extraUsedPercent = topupTotal !== null && topupTotal > 0 && topupBalance !== null
      ? toPercent(((topupTotal - topupBalance) / topupTotal) * 100)
      : null
    extraValue = topupValue ?? (extraUsedPercent !== null ? `Terpakai ${extraUsedPercent}%` : null)
  }

  return {
    plan_label: planLabel,
    plan_value: planValue,
    plan_subtext: planSubtext,
    plan_used_percent: planUsedPercent,
    extra_label: extraLabel,
    extra_value: extraValue,
    extra_subtext: extraLabel ? 'Tidak kedaluwarsa' : null,
    extra_used_percent: extraUsedPercent,
    topup_balance: topupBalance,
    topup_total: topupTotal,
    resets_at_ms: resetsAtMs,
  }
}

function findMuseSubscriptionInValue(value: unknown, depth = 0): MuseQuotaDetail | null {
  if (depth > 4) return null
  const found = mapMuseSubscriptionValue(value)
  if (found) return found
  if (Array.isArray(value)) {
    for (const child of value) {
      const hit = findMuseSubscriptionInValue(child, depth + 1)
      if (hit) return hit
    }
    return null
  }
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      const hit = findMuseSubscriptionInValue(child, depth + 1)
      if (hit) return hit
    }
  }
  return null
}

/** Port parse_muse_subscription_response (MAAM): pindai baris RSC. */
export function parseMuseSubscriptionResponse(body: string): MuseQuotaDetail | null {
  for (const line of body.split('\n')) {
    const trimmed = line.trim()
    const start = Math.min(
      ...['{', '['].map((ch) => {
        const idx = trimmed.indexOf(ch)
        return idx === -1 ? Number.POSITIVE_INFINITY : idx
      }),
    )
    if (!Number.isFinite(start)) continue
    try {
      const value: unknown = JSON.parse(trimmed.slice(start))
      const found = findMuseSubscriptionInValue(value)
      if (found) return found
    } catch {
      // Baris bukan JSON — lanjut ke baris berikutnya.
    }
  }
  return null
}

/** Port extract_muse_sub_action_id_from_script (MAAM). */
export function extractMuseSubActionIdFromScript(js: string): string | null {
  const needle = 'fetchSubscriptionAction'
  const pos = js.indexOf(needle)
  if (pos === -1) return null
  const slice = js.slice(Math.max(0, pos - 220), pos)
  const refIdx = slice.lastIndexOf('createServerReference')
  const tail = refIdx === -1 ? slice : slice.slice(refIdx)
  for (const part of tail.split('"').reverse()) {
    if (part.length >= 32 && part.length <= 64 && /^[0-9a-fA-F]+$/.test(part)) return part
  }
  return null
}

/** Semua path script yang direferensikan HTML (urutan kemunculan, dedup). */
function extractScriptPaths(html: string): string[] {
  const out: string[] = []
  for (const m of html.matchAll(/\/_next\/static\/[^"'\s]+\.js/g)) {
    if (!out.includes(m[0])) out.push(m[0])
  }
  return out
}

/** Referensi chunk lazy di teks script, dinormalisasi ke path immutable penuh. */
function chunkRefsFromText(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\/_next\/static\/immutable\/chunks\/[^"'\s]+\.js/g)) {
    if (!out.includes(m[0])) out.push(m[0])
  }
  for (const m of text.matchAll(/chunks\/[A-Za-z0-9_.\-]+\.js/g)) {
    const full = `/_next/static/immutable/${m[0]}`
    if (!out.includes(full)) out.push(full)
  }
  return out
}

/**
 * Pindai daftar path script (paralel terbatas, berhenti saat ketemu) untuk
 * registrasi `fetchSubscriptionAction`. `onScript` dipanggil per script
 * yang berhasil diambil untuk mengumpulkan referensi chunk berikutnya.
 */
async function scanScriptPaths(
  fetchFn: FetchFn,
  paths: string[],
  onScript?: (text: string) => void,
  deadlineMs?: number,
): Promise<string | null> {
  let found: string | null = null
  let idx = 0
  const worker = async () => {
    while (!found) {
      // Discovery dibatasi waktu total: bila Muse mengganti action lagi,
      // tombol Uji tidak boleh menggantung memindai ratusan chunk.
      if (deadlineMs && Date.now() > deadlineMs) return
      const cur = idx++
      if (cur >= paths.length) return
      try {
        const res = await fetchFn(`${MUSE_ORIGIN()}${paths[cur]}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        if (!res.ok) continue
        const text = await res.text()
        onScript?.(text)
        const id = extractMuseSubActionIdFromScript(text)
        if (id) found = id
      } catch {
        // Lanjut ke script berikutnya.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, paths.length) }, worker))
  return found
}

/**
 * Discovery dua fase:
 *  1. semua script di HTML homepage (build terkini memuat >100, dan chunk
 *     di luar 12 pertama tidak boleh dilewatkan);
 *  2. referensi chunk lazy dari script-script itu — chunk Settings kini
 *     lazy-loaded dan hanya dirujuk dari runtime (`chunks/<file>.js`),
 *     diprioritaskan dari script pemuat `preloadHatchSettingsData`.
 */
async function discoverMuseSubActionId(fetchFn: FetchFn): Promise<string | null> {
  let html: string
  try {
    const res = await fetchFn(`${MUSE_ORIGIN()}/`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) return null
    html = await res.text()
  } catch {
    return null
  }
  const homePaths = extractScriptPaths(html).slice(0, 200)
  const seen = new Set(homePaths)
  const priorityRefs: string[] = []
  const extraRefs: string[] = []
  const deadlineMs = Date.now() + 45_000
  const fromHome = await scanScriptPaths(fetchFn, homePaths, (text) => {
    const bucket = text.includes('preloadHatchSettingsData') ? priorityRefs : extraRefs
    for (const r of chunkRefsFromText(text)) {
      if (!seen.has(r) && !bucket.includes(r)) bucket.push(r)
    }
  }, deadlineMs)
  if (fromHome) return fromHome
  const candidates = [...priorityRefs, ...extraRefs].filter((p, i, arr) => arr.indexOf(p) === i).slice(0, 600)
  return scanScriptPaths(fetchFn, candidates, undefined, deadlineMs)
}

async function postMuseSubAction(fetchFn: FetchFn, actionId: string): Promise<MuseQuotaDetail | null> {
  const res = await fetchFn(`${MUSE_ORIGIN()}/`, {
    method: 'POST',
    headers: {
      Accept: 'text/x-component',
      'Content-Type': 'text/plain;charset=UTF-8',
      'next-action': actionId,
    },
    body: '[{"includeAgreement":true}]',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) return null
  return parseMuseSubscriptionResponse(await res.text())
}

async function authCheck(fetchFn: FetchFn): Promise<'ok' | 'logged_out' | 'unknown'> {
  let res: Response
  try {
    res = await fetchFn(`${MUSE_ORIGIN()}/api/auth/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    return 'unknown'
  }
  // 5xx = gateway Muse tidak tersedia — bedakan dari sesi kedaluwarsa.
  if (res.status >= 500) return 'unknown'
  if (res.status === 401 || res.status === 403) return 'logged_out'
  try {
    const data: unknown = await res.json()
    if (typeof data === 'object' && data !== null && (data as Record<string, unknown>).ok === true) return 'ok'
  } catch {
    return 'unknown'
  }
  return 'logged_out'
}

/**
 * Ambil status langganan Muse: auth_check dulu, lalu server action kuota
 * (dengan fallback discovery action id bila id bawaan sudah basi).
 * Tidak pernah melempar — kegagalan jaringan/parse jadi `unknown`/null.
 */
export async function fetchMuseSubscription(
  cookieHeader: string,
  opts?: { dispatcher?: unknown; fetchFn?: FetchFn },
): Promise<MuseSubscriptionResult> {
  if (!cookieHeader.trim()) {
    return { auth: 'logged_out', quota: null, note: 'Belum ada cookie Muse tersimpan' }
  }
  const fetchFn = opts?.fetchFn ?? defaultFetch(cookieHeader, opts?.dispatcher)
  const auth = await authCheck(fetchFn)
  if (auth !== 'ok') {
    return {
      auth,
      quota: null,
      note: auth === 'logged_out' ? 'Sesi Muse sudah kedaluwarsa — simpan cookie baru' : 'Muse tidak tersedia — tidak bisa memeriksa sesi',
    }
  }
  try {
    const firstId = cachedSubActionId ?? DEFAULT_MUSE_SUB_ACTION_ID
    let quota = await postMuseSubAction(fetchFn, firstId)
    if (!quota) {
      const freshId = await discoverMuseSubActionId(fetchFn)
      if (freshId && freshId !== firstId) {
        cachedSubActionId = freshId
        quota = await postMuseSubAction(fetchFn, freshId)
      }
    }
    if (!quota) {
      return { auth: 'authenticated', quota: null, note: 'Kuota tidak tersedia — endpoint langganan Muse tidak merespons' }
    }
    return { auth: 'authenticated', quota }
  } catch {
    return { auth: 'authenticated', quota: null, note: 'Kuota tidak tersedia — gagal mengambil data langganan Muse' }
  }
}
