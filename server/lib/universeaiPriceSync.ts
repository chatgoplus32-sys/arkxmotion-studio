// ─── Sinkronisasi harga otomatis ARKX Studio (UniverseAI) ───────────────────
// Harga API UniverseAI berubah intraday, jadi harga combo tidak lagi hanya
// hidup di shared/universeaiSpec.ts. Worker berkala mengambil
// GET https://api.universeai.id/v1/models (server-side, master key bila ada),
// memetakan harga ke comboKey spec yang dikenal, lalu — hanya pada mode
// `apply` — menyimpannya sebagai snapshot di app_settings. Resolusi harga
// universeai di providerPricing.ts: pin manual admin > snapshot sinkron >
// spec kode, sehingga harga tampil katalog = harga potong saldo.
//
// Mode (env UNIVERSEAI_PRICE_SYNC_MODE, default off):
//   off     — tidak fetch, tidak mengubah apa pun (perilaku lama persis).
//   observe — fetch + catat diff/riwayat + alert, TIDAK menerapkan harga
//             maupun status disabled. Untuk pembuktian sebelum dipercaya.
//   apply   — terapkan harga yang lolos pengaman; model absen/maintenance
//             3 poll berurutan dinonaktifkan (UI sembunyi, deduct + relay
//             menolak sebelum potong), muncul lagi otomatis aktif.
//
// Pengaman: format rusak/fetch gagal → snapshot lama tetap berlaku;
// cakupan combo dikenal <80% → snapshot ditolak utuh; lompatan per combo
// >+100%/<-70% ditahan antrean persetujuan sampai terkonfirmasi fetch
// berikutnya yang sama atau admin approve; >40% combo berubah sekaligus →
// semua ditahan sampai fetch berikutnya identik. Margin nol: harga yang
// diterapkan = harga API persis.
import { createHash } from 'node:crypto'
import db from '../db.js'
import { UNIVERSEAI_MODELS, UNIVERSEAI_MODEL_PRICES, universeAiComboKey } from '../../shared/universeaiSpec.js'
import { masterKey } from './providerMasterKey.js'
import { alertWarn } from './alerts.js'

export type UniverseAiPriceSyncMode = 'off' | 'observe' | 'apply'

export function universeAiPriceSyncMode(env: NodeJS.ProcessEnv = process.env): UniverseAiPriceSyncMode {
  const raw = String(env.UNIVERSEAI_PRICE_SYNC_MODE || 'off').trim().toLowerCase()
  return raw === 'observe' || raw === 'apply' ? raw : 'off'
}

const SNAPSHOT_KEY = 'universeai_price_snapshot'
const STATE_KEY = 'universeai_price_sync_state'
const MAX_PRICE = 10_000_000
const MIN_COVERAGE = 0.8
const BIG_JUMP_UP = 1.0 // > +100%
const BIG_JUMP_DOWN = -0.7 // < -70%
const MASS_CHANGE_RATIO = 0.4
const ABSENT_POLLS_TO_DISABLE = 3

/** Id upstream yang namanya bergeser dari id spec katalog lama. */
const UPSTREAM_ID_ALIASES: Record<string, string> = {
  kling_mc_26_std: 'kmc_26_std',
  kling_mc_30_std: 'kmc_30_std',
  kling_mc_30_pro: 'kmc_30_pro',
}

export interface UniverseAiPriceSnapshot {
  version: 1
  fetched_at: string
  source_hash: string
  prices: Record<string, number>
  disabled: string[]
  disabled_models: string[]
}

export interface UniverseAiHeldPrice {
  combo: string
  old_price: number
  new_price: number
  reason: string
  first_seen_at: string
  last_seen_at: string
}

export interface UniverseAiPriceSyncState {
  last_fetch_at: string | null
  last_ok_at: string | null
  last_error: string | null
  last_mode: UniverseAiPriceSyncMode | null
  last_diff: {
    changed: number
    held: number
    coverage: number
    mapped: number
    total: number
    unknown_models: string[]
    disabled_models: string[]
    rejected: string | null
  } | null
  held: UniverseAiHeldPrice[]
  absent_counts: Record<string, number>
  pending_mass_hash: string | null
  suppressed: Record<string, { price: number; until: string }>
  last_alert_hash: string | null
  last_alert_at: string | null
}

const emptyState = (): UniverseAiPriceSyncState => ({
  last_fetch_at: null,
  last_ok_at: null,
  last_error: null,
  last_mode: null,
  last_diff: null,
  held: [],
  absent_counts: {},
  pending_mass_hash: null,
  suppressed: {},
  last_alert_hash: null,
  last_alert_at: null,
})

function readSettingJson<T>(key: string): T | null {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!row?.value) return null
    const parsed = JSON.parse(row.value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : null
  } catch {
    return null
  }
}

const upsertSetting = db.prepare(
  `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
)

export function readUniverseAiPriceSnapshot(): UniverseAiPriceSnapshot | null {
  const snap = readSettingJson<UniverseAiPriceSnapshot>(SNAPSHOT_KEY)
  if (!snap || snap.version !== 1 || !snap.prices || typeof snap.prices !== 'object') return null
  return {
    version: 1,
    fetched_at: String(snap.fetched_at || ''),
    source_hash: String(snap.source_hash || ''),
    prices: snap.prices,
    disabled: Array.isArray(snap.disabled) ? snap.disabled.map(String) : [],
    disabled_models: Array.isArray(snap.disabled_models) ? snap.disabled_models.map(String) : [],
  }
}

export function readUniverseAiPriceSyncState(): UniverseAiPriceSyncState {
  const raw = readSettingJson<Partial<UniverseAiPriceSyncState>>(STATE_KEY)
  return { ...emptyState(), ...(raw || {}), held: Array.isArray(raw?.held) ? raw.held : [] }
}

function writeState(state: UniverseAiPriceSyncState): void {
  upsertSetting.run(STATE_KEY, JSON.stringify(state))
}

function writeSnapshot(snapshot: UniverseAiPriceSnapshot): void {
  upsertSetting.run(SNAPSHOT_KEY, JSON.stringify(snapshot))
}

/** Combo yang dinonaktifkan snapshot aktif (model maintenance/absen). */
export function universeAiDisabledCombos(): Set<string> {
  return new Set(readUniverseAiPriceSnapshot()?.disabled || [])
}

export function isUniverseAiComboDisabled(comboKey: string): boolean {
  return universeAiDisabledCombos().has(comboKey)
}

function ensureHistoryTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS universeai_price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      combo TEXT NOT NULL,
      old_price INTEGER,
      new_price INTEGER,
      action TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
}

function recordHistory(rows: Array<{ combo: string; old_price: number | null; new_price: number | null; action: string; reason?: string }>): void {
  if (!rows.length) return
  ensureHistoryTable()
  const insert = db.prepare(
    'INSERT INTO universeai_price_history (combo, old_price, new_price, action, reason) VALUES (?, ?, ?, ?, ?)',
  )
  const tx = db.transaction((items: typeof rows) => {
    for (const r of items.slice(0, 2000)) insert.run(r.combo, r.old_price, r.new_price, r.action, r.reason || '')
  })
  tx(rows)
}

// ─── Parser GET /models ──────────────────────────────────────────────────────
// Bentuk resmi (docs api.universeai.id/v1/docs.md): data[] berisi id, kind,
// modes[] (value/min_images/max_images/video/audio/prompt_required),
// durations/resolutions/aspects, defaults, prompt_max, prices[] per kombinasi
// mode/duration/resolution (price_rupiah), stable. Parser juga menerima
// varian pricing/price/category/maintenance supaya pergeseran nama field
// kecil tidak langsung mematikan sinkronisasi — tapi angka yang tidak wajar
// tetap menolak snapshot utuh.

export interface UpstreamPriceEntry {
  mode: string | null
  duration: string
  resolution: string
  price: number
}

export interface UpstreamPerSecondRate {
  resolution: string
  firstSeconds: number
  firstPrice: number
  perSecond: number
}

export interface UpstreamModel {
  id: string
  name: string
  kind: string
  maintenance: boolean
  prices: UpstreamPriceEntry[]
  perSecond: UpstreamPerSecondRate[]
}

function normDuration(raw: unknown): string {
  if (raw == null) return ''
  const s = String(raw).trim()
  return s === '-' || s === '—' ? '' : s
}

function normResolution(raw: unknown): string {
  const s = normDuration(raw)
  return s
}

function validPrice(raw: unknown): number | null {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > MAX_PRICE) return null
  return n
}

function parsePerSecond(raw: unknown): UpstreamPerSecondRate[] {
  // Bentuk berkey produksi: { min_seconds, edit_mode, rates: [{ resolution,
  // first_2s_rupiah, per_second_rupiah }] }.
  const rows: any[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as any).rates)
      ? (raw as any).rates
      : raw && typeof raw === 'object'
        ? Object.entries(raw as any).map(([resolution, v]: any) => ({ resolution, ...(v || {}) }))
        : []
  const out: UpstreamPerSecondRate[] = []
  for (const r of rows) {
    const firstPrice = validPrice(r?.first_2s_rupiah ?? r?.first_price_rupiah ?? r?.first_price ?? r?.firstPrice)
    const perSecond = validPrice(r?.per_second_rupiah ?? r?.per_second ?? r?.perSecond ?? r?.rate_rupiah)
    const firstSeconds = Number(r?.first_seconds ?? r?.firstSeconds ?? 2)
    if (firstPrice == null || perSecond == null || !Number.isFinite(firstSeconds) || firstSeconds < 0) continue
    out.push({ resolution: normResolution(r?.resolution), firstSeconds, firstPrice, perSecond })
  }
  return out
}

export function parseUniverseAiModels(raw: unknown): { models: UpstreamModel[]; cachedAt: string | null } {
  const root = raw as any
  const data = Array.isArray(root) ? root : root?.data
  if (!Array.isArray(data) || data.length === 0) throw new Error('Respons /models tidak berisi daftar model')
  const models: UpstreamModel[] = []
  for (const item of data) {
    const id = String(item?.id || '').trim()
    if (!id) throw new Error('Model upstream tanpa id')
    const priceRows = item?.prices ?? item?.pricing ?? []
    if (!Array.isArray(priceRows)) throw new Error(`prices ${id} bukan array`)
    const prices: UpstreamPriceEntry[] = []
    const perSecond: UpstreamPerSecondRate[] = [
      ...parsePerSecond(item?.per_second ?? item?.perSecond ?? item?.pricing_per_second),
    ]
    for (const row of priceRows) {
      const unit = String(row?.unit || row?.type || '').toLowerCase()
      if (unit.includes('per_second') || unit.includes('per-second')) {
        perSecond.push(...parsePerSecond([row]))
        continue
      }
      const price = validPrice(row?.price_rupiah ?? row?.price ?? row?.amount)
      if (price == null) throw new Error(`Harga tidak wajar untuk ${id}: ${JSON.stringify(row)}`)
      prices.push({
        mode: row?.mode == null || String(row.mode).trim() === '' ? null : String(row.mode).trim(),
        duration: normDuration(row?.duration),
        resolution: normResolution(row?.resolution),
        price,
      })
    }
    if (!prices.length && !perSecond.length) throw new Error(`Model ${id} tanpa harga`)
    const status = String(item?.status || '').toLowerCase()
    models.push({
      id,
      name: String(item?.name || id),
      kind: String(item?.kind || item?.category || ''),
      maintenance: item?.maintenance === true || status === 'maintenance' || status === 'disabled',
      prices,
      perSecond,
    })
  }
  return { models, cachedAt: root?.cached_at ? String(root.cached_at) : null }
}

// ─── Pemetaan ke combo spec ──────────────────────────────────────────────────

function durationEq(specDuration: string, upstreamDuration: string): boolean {
  if (specDuration === upstreamDuration) return true
  // Spec memakai label ("15 detik", "Ikut video (maks 30 detik)"), upstream
  // kadang angka murni. Samakan hanya bila angka depannya sama dan salah
  // satu sisi angka murni — label "Ikut ..." tidak pernah cocok angka.
  const a = /^(\d+)$/.exec(specDuration)
  const b = /^(\d+)$/.exec(upstreamDuration)
  if (a && /^(\d+) detik$/.test(upstreamDuration)) return Number(a[1]) === Number.parseInt(upstreamDuration, 10)
  if (b && /^(\d+) detik$/.test(specDuration)) return Number(b[1]) === Number.parseInt(specDuration, 10)
  return false
}

const resEq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Tarif per detik turunan dari dua combo numerik upstream yang linear. */
function derivedPerSecond(model: UpstreamModel, mode: string, resolution: string): UpstreamPerSecondRate | null {
  const rows = model.prices
    .filter((p) => (p.mode === mode || p.mode === null) && resEq(p.resolution, resolution) && /^\d+$/.test(p.duration))
    .map((p) => ({ d: Number(p.duration), price: p.price }))
    .sort((x, y) => x.d - y.d)
  if (rows.length < 2) return null
  const per = (rows[1].price - rows[0].price) / (rows[1].d - rows[0].d)
  if (!Number.isFinite(per) || per <= 0 || !Number.isInteger(per)) return null
  if (!rows.every((r) => r.price === rows[0].price + per * (r.d - rows[0].d))) return null
  return { resolution, firstSeconds: rows[0].d, firstPrice: rows[0].price, perSecond: per }
}

export interface UniverseAiMappedPrices {
  prices: Record<string, number>
  mapped: number
  total: number
  coverage: number
  presentModels: string[]
  maintenanceModels: string[]
  unknownModels: string[]
}

export function mapUniverseAiPrices(models: UpstreamModel[]): UniverseAiMappedPrices {
  const bySpecId = new Map<string, UpstreamModel>()
  const unknownModels: string[] = []
  const maintenanceModels: string[] = []
  for (const m of models) {
    const specId = UNIVERSEAI_MODELS[m.id] ? m.id : UPSTREAM_ID_ALIASES[m.id]
    if (!specId || !UNIVERSEAI_MODELS[specId]) {
      unknownModels.push(m.id)
      continue
    }
    bySpecId.set(specId, m)
    if (m.maintenance) maintenanceModels.push(specId)
  }

  const prices: Record<string, number> = {}
  let mapped = 0
  // Penyebut cakupan = combo model yang HADIR di upstream. Model absen
  // ditangani mekanisme disabled (3 poll), bukan dengan menolak snapshot:
  // satu model per-detik absen (531 combo ekspansi) tidak boleh mematikan
  // sinkronisasi semua model lain.
  let total = 0
  for (const spec of Object.values(UNIVERSEAI_MODELS)) {
    const upstream = bySpecId.get(spec.id)
    if (!upstream || upstream.maintenance) continue
    total += spec.prices.length
    for (const combo of spec.prices) {
      const exact = upstream.prices.find(
        (p) => (p.mode === combo.mode || p.mode === null)
          && durationEq(combo.duration, p.duration)
          && resEq(combo.resolution, p.resolution),
      )
      let price = exact?.price
      if (price == null && /^\d+$/.test(combo.duration)) {
        // Model per detik (HappyWAN): combo spec adalah ekspansi durasi,
        // termasuk detik tertagih mode edit sampai 90. Turunkan dari tarif
        // eksplisit upstream atau dari combo numeriknya yang linear.
        const rate = upstream.perSecond.find((r) => resEq(r.resolution, combo.resolution))
          || derivedPerSecond(upstream, combo.mode, combo.resolution)
        if (rate) {
          const d = Number(combo.duration)
          price = rate.firstPrice + rate.perSecond * Math.max(0, d - rate.firstSeconds)
          if (!validPrice(price)) price = undefined
        }
      }
      if (price != null) {
        prices[universeAiComboKey(spec.id, combo.mode, combo.duration, combo.resolution)] = price
        mapped += 1
      }
    }
  }
  return {
    prices,
    mapped,
    total,
    coverage: total ? mapped / total : 0,
    presentModels: [...bySpecId.keys()],
    maintenanceModels,
    unknownModels,
  }
}

// ─── Perencanaan penerapan (pengaman) ────────────────────────────────────────

export interface UniverseAiPriceChange {
  combo: string
  old_price: number
  new_price: number
}

export interface UniverseAiSyncPlan {
  rejected: string | null
  applyPrices: Record<string, number>
  changes: UniverseAiPriceChange[]
  held: UniverseAiHeldPrice[]
  absentCounts: Record<string, number>
  disabledModels: string[]
  pendingMassHash: string | null
}

export function hashPrices(prices: Record<string, number>): string {
  const canonical = Object.keys(prices).sort().map((k) => `${k}=${prices[k]}`).join('\n')
  return createHash('sha256').update(canonical).digest('hex')
}

export function planUniverseAiPriceUpdate(input: {
  currentPrices: Record<string, number>
  mapped: UniverseAiMappedPrices
  state: UniverseAiPriceSyncState
  now: Date
}): UniverseAiSyncPlan {
  const { currentPrices, mapped, state, now } = input
  const nowIso = now.toISOString()

  // Hitungan absen/maintenance per model spec.
  const present = new Set(mapped.presentModels.filter((id) => !mapped.maintenanceModels.includes(id)))
  const absentCounts: Record<string, number> = {}
  const disabledModels: string[] = []
  for (const specId of Object.keys(UNIVERSEAI_MODELS)) {
    if (present.has(specId)) {
      absentCounts[specId] = 0
    } else {
      absentCounts[specId] = (state.absent_counts[specId] || 0) + 1
      if (absentCounts[specId] >= ABSENT_POLLS_TO_DISABLE) disabledModels.push(specId)
    }
  }

  if (mapped.coverage < MIN_COVERAGE) {
    return {
      rejected: `Cakupan combo dikenal ${(mapped.coverage * 100).toFixed(1)}% < 80% — snapshot ditolak utuh (dugaan format berubah)`,
      applyPrices: {},
      changes: [],
      held: state.held,
      absentCounts,
      disabledModels,
      pendingMassHash: state.pending_mass_hash,
    }
  }

  const changes: UniverseAiPriceChange[] = []
  for (const [combo, newPrice] of Object.entries(mapped.prices)) {
    const oldPrice = currentPrices[combo] ?? UNIVERSEAI_MODEL_PRICES[combo]
    if (oldPrice != null && oldPrice !== newPrice) changes.push({ combo, old_price: oldPrice, new_price: newPrice })
  }

  const candidateHash = hashPrices(mapped.prices)
  const massChange = mapped.mapped > 0 && changes.length / mapped.mapped > MASS_CHANGE_RATIO
  if (massChange && state.pending_mass_hash !== candidateHash) {
    // Perubahan massal: tahan semua sampai fetch berikutnya identik.
    const held = changes.map((c) => ({
      combo: c.combo,
      old_price: c.old_price,
      new_price: c.new_price,
      reason: 'perubahan massal >40% combo — menunggu konfirmasi fetch berikutnya',
      first_seen_at: state.held.find((h) => h.combo === c.combo && h.new_price === c.new_price)?.first_seen_at || nowIso,
      last_seen_at: nowIso,
    }))
    return { rejected: null, applyPrices: {}, changes, held, absentCounts, disabledModels, pendingMassHash: candidateHash }
  }

  const applyPrices: Record<string, number> = {}
  const held: UniverseAiHeldPrice[] = []
  for (const [combo, newPrice] of Object.entries(mapped.prices)) {
    const oldPrice = currentPrices[combo] ?? UNIVERSEAI_MODEL_PRICES[combo]
    if (oldPrice == null || oldPrice === newPrice) {
      applyPrices[combo] = newPrice
      continue
    }
    const ratio = (newPrice - oldPrice) / oldPrice
    const bigJump = ratio > BIG_JUMP_UP || ratio < BIG_JUMP_DOWN
    const suppressed = state.suppressed[combo]
    if (suppressed && suppressed.price === newPrice && suppressed.until > nowIso) {
      held.push({
        combo, old_price: oldPrice, new_price: newPrice,
        reason: 'ditolak admin — ditahan sementara',
        first_seen_at: state.held.find((h) => h.combo === combo)?.first_seen_at || nowIso,
        last_seen_at: nowIso,
      })
      continue
    }
    // Lompatan besar yang sudah terlihat di poll sebelumnya dengan angka
    // yang sama = terkonfirmasi dua fetch, boleh diterapkan.
    const confirmed = state.held.some((h) => h.combo === combo && h.new_price === newPrice)
    if (bigJump && !confirmed) {
      held.push({
        combo, old_price: oldPrice, new_price: newPrice,
        reason: `lompatan ${(ratio * 100).toFixed(0)}% — menunggu konfirmasi/admin`,
        first_seen_at: nowIso,
        last_seen_at: nowIso,
      })
      continue
    }
    applyPrices[combo] = newPrice
  }
  return { rejected: null, applyPrices, changes, held, absentCounts, disabledModels, pendingMassHash: null }
}

// ─── Runner ──────────────────────────────────────────────────────────────────

export interface UniverseAiSyncResult {
  mode: UniverseAiPriceSyncMode
  ok: boolean
  skipped?: boolean
  error?: string
  changed: number
  held: number
  coverage: number
  disabledModels: string[]
  unknownModels: string[]
  rejected: string | null
}

let syncInFlight = false

export async function runUniverseAiPriceSync(opts: {
  mode?: UniverseAiPriceSyncMode
  fetchImpl?: typeof fetch
  now?: Date
  alert?: boolean
} = {}): Promise<UniverseAiSyncResult> {
  const mode = opts.mode ?? universeAiPriceSyncMode()
  const now = opts.now ?? new Date()
  const base: UniverseAiSyncResult = {
    mode, ok: false, changed: 0, held: 0, coverage: 0, disabledModels: [], unknownModels: [], rejected: null,
  }
  if (mode === 'off') return { ...base, ok: true, skipped: true }
  if (syncInFlight) return { ...base, ok: true, skipped: true }
  syncInFlight = true
  const state = readUniverseAiPriceSyncState()
  state.last_fetch_at = now.toISOString()
  state.last_mode = mode
  try {
    const baseUrl = (process.env.UNIVERSEAI_BASE || 'https://api.universeai.id/v1').replace(/\/+$/, '')
    const key = masterKey('universeai')
    const fetchImpl = opts.fetchImpl ?? fetch
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    let res: Response
    try {
      res = await fetchImpl(`${baseUrl}/models`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) throw new Error(`GET /models HTTP ${res.status}${key ? '' : ' (tanpa master key)'}`)
    const raw = await res.json()
    const { models } = parseUniverseAiModels(raw)
    const mapped = mapUniverseAiPrices(models)

    const snapshot = readUniverseAiPriceSnapshot()
    const currentPrices: Record<string, number> = { ...UNIVERSEAI_MODEL_PRICES, ...(snapshot?.prices || {}) }
    const plan = planUniverseAiPriceUpdate({ currentPrices, mapped, state, now })

    state.absent_counts = plan.absentCounts
    state.pending_mass_hash = plan.pendingMassHash
    state.held = plan.held
    state.last_ok_at = now.toISOString()
    state.last_error = null
    state.last_diff = {
      changed: plan.changes.length,
      held: plan.held.length,
      coverage: mapped.coverage,
      mapped: mapped.mapped,
      total: mapped.total,
      unknown_models: mapped.unknownModels,
      disabled_models: plan.disabledModels,
      rejected: plan.rejected,
    }

    const history: Array<{ combo: string; old_price: number | null; new_price: number | null; action: string; reason?: string }> = []
    if (plan.rejected) {
      history.push({ combo: '*', old_price: null, new_price: null, action: 'rejected', reason: plan.rejected })
    } else if (mode === 'observe') {
      for (const c of plan.changes) history.push({ ...c, action: 'observed', reason: 'mode observe — belum diterapkan' })
      for (const h of plan.held) history.push({ combo: h.combo, old_price: h.old_price, new_price: h.new_price, action: 'held', reason: h.reason })
    } else {
      const disabledCombos = Object.values(UNIVERSEAI_MODELS)
        .filter((s) => plan.disabledModels.includes(s.id))
        .flatMap((s) => s.prices.map((p) => universeAiComboKey(s.id, p.mode, p.duration, p.resolution)))
      writeSnapshot({
        version: 1,
        fetched_at: now.toISOString(),
        source_hash: hashPrices(mapped.prices),
        prices: { ...(snapshot?.prices || {}), ...plan.applyPrices },
        disabled: disabledCombos,
        disabled_models: plan.disabledModels,
      })
      for (const c of plan.changes) {
        const applied = plan.applyPrices[c.combo] === c.new_price
        history.push({ ...c, action: applied ? 'applied' : 'held', reason: applied ? '' : plan.held.find((h) => h.combo === c.combo)?.reason || '' })
      }
    }
    recordHistory(history)
    writeState(state)

    // Alert ringkasan, anti-spam: hanya bila sidik diff berubah dan
    // minimal 1 jam dari alert terakhir (atau ada yang ditahan/disabled).
    const alertHash = hashPrices(Object.fromEntries(plan.changes.map((c) => [c.combo, c.new_price])))
    const lastAlertAt = state.last_alert_at ? Date.parse(state.last_alert_at) : 0
    const noteworthy = plan.rejected != null || plan.held.length > 0 || plan.disabledModels.length > 0 || plan.changes.length > 0
    if (opts.alert !== false && noteworthy && alertHash !== state.last_alert_hash && now.getTime() - lastAlertAt > 60 * 60 * 1000) {
      alertWarn('Sinkron harga ARKX Studio', {
        mode,
        berubah: plan.changes.length,
        ditahan: plan.held.length,
        cakupan: `${(mapped.coverage * 100).toFixed(1)}%`,
        model_nonaktif: plan.disabledModels.join(', ') || '-',
        model_baru_belum_dikenal: mapped.unknownModels.join(', ') || '-',
        ditolak: plan.rejected || '-',
      })
      state.last_alert_hash = alertHash
      state.last_alert_at = now.toISOString()
      writeState(state)
    }

    return {
      mode,
      ok: true,
      changed: plan.changes.length,
      held: plan.held.length,
      coverage: mapped.coverage,
      disabledModels: plan.disabledModels,
      unknownModels: mapped.unknownModels,
      rejected: plan.rejected,
    }
  } catch (err: any) {
    state.last_error = String(err?.message || err)
    writeState(state)
    return { ...base, error: state.last_error }
  } finally {
    syncInFlight = false
  }
}

/** Interval worker: 15 menit + jitter, hanya hidup bila mode bukan off. */
export function startUniverseAiPriceSyncWorker(): void {
  if (universeAiPriceSyncMode() === 'off') return
  const tick = () => {
    runUniverseAiPriceSync().catch((e) => console.warn('[universeai-price-sync] gagal:', e?.message || e))
  }
  const first = setTimeout(tick, 30_000 + Math.floor(Math.random() * 30_000))
  first.unref?.()
  const interval = setInterval(tick, 15 * 60 * 1000 + Math.floor(Math.random() * 60_000))
  interval.unref?.()
}

// ─── Admin: status + approve/reject antrean ──────────────────────────────────

export function getUniverseAiPriceSyncStatus() {
  const snapshot = readUniverseAiPriceSnapshot()
  const state = readUniverseAiPriceSyncState()
  let history: unknown[] = []
  try {
    ensureHistoryTable()
    history = db.prepare('SELECT combo, old_price, new_price, action, reason, created_at FROM universeai_price_history ORDER BY id DESC LIMIT 50').all()
  } catch { /* tabel belum ada di DB lama */ }
  return {
    mode: universeAiPriceSyncMode(),
    snapshot: snapshot
      ? { fetched_at: snapshot.fetched_at, combos: Object.keys(snapshot.prices).length, disabled_models: snapshot.disabled_models }
      : null,
    state,
    history,
  }
}

export function approveHeldUniverseAiPrice(combo: string): boolean {
  const state = readUniverseAiPriceSyncState()
  const held = state.held.find((h) => h.combo === combo)
  if (!held) return false
  const snapshot = readUniverseAiPriceSnapshot()
  writeSnapshot({
    version: 1,
    fetched_at: snapshot?.fetched_at || new Date().toISOString(),
    source_hash: snapshot?.source_hash || '',
    prices: { ...(snapshot?.prices || {}), [combo]: held.new_price },
    disabled: snapshot?.disabled || [],
    disabled_models: snapshot?.disabled_models || [],
  })
  state.held = state.held.filter((h) => h.combo !== combo)
  delete state.suppressed[combo]
  writeState(state)
  recordHistory([{ combo, old_price: held.old_price, new_price: held.new_price, action: 'approved', reason: 'disetujui admin' }])
  return true
}

export function rejectHeldUniverseAiPrice(combo: string): boolean {
  const state = readUniverseAiPriceSyncState()
  const held = state.held.find((h) => h.combo === combo)
  if (!held) return false
  state.held = state.held.filter((h) => h.combo !== combo)
  state.suppressed[combo] = { price: held.new_price, until: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() }
  writeState(state)
  recordHistory([{ combo, old_price: held.old_price, new_price: held.new_price, action: 'rejected_by_admin', reason: 'ditolak admin, ditahan 24 jam' }])
  return true
}
