import { useState, useCallback, useEffect, useRef } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { isBoosterPackage, isNexavidsPackage } from '@/lib/nexabotWallet'
import type { RhClaimProgress } from '@/lib/runninghubDailyClaim'
import {
  Save,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Zap,
  KeyRound,
  Trash2,
  Cookie,
  Activity,
  Gift,
  Search,
  Upload,
} from 'lucide-react'

interface NexabotPackage {
  slug: string
  label: string
  price: number
  days: number
}

interface NexabotPricing {
  price: number
  unlimitedPrice: number
  unlimitedDays: number
  packages: NexabotPackage[]
}

interface NexabotPackageForm {
  slug: string
  label: string
  price: string
  days: string
}

/** Cermin katalog shared/pricing.ts — dipakai sebelum server menjawab. */
const NB_PACKAGE_FALLBACKS: NexabotPackage[] = [
  { slug: 'unlimited_weekly', label: 'Mingguan', price: 35000, days: 7 },
  { slug: 'unlimited_monthly', label: 'Bulanan', price: 119000, days: 30 },
  { slug: 'unlimited_yearly', label: 'Tahunan', price: 899000, days: 365 },
  // Ber-scope: Booster membebaskan Omni + GPT Image (server yang menegakkan).
  { slug: 'unlimited_seedance_daily', label: 'Booster', price: 15000, days: 1 },
  { slug: 'unlimited_daily', label: 'Harian', price: 7000, days: 1 },
  // Ber-scope: Unlimited Premium NexaVids 2.0 membebaskan ARKXVIDS 2.0 saja.
  { slug: 'unlimited_nexavids_daily', label: 'Premium NexaVids 2.0', price: 15000, days: 1 },
]

/** Paket dari server, atau katalog fallback kalau server belum mengirim. */
const asPackages = (packages?: NexabotPackage[]): NexabotPackage[] =>
  Array.isArray(packages) && packages.length > 0 ? packages : NB_PACKAGE_FALLBACKS

const toPackageForm = (packages?: NexabotPackage[]): NexabotPackageForm[] =>
  asPackages(packages).map((p) => ({
    slug: p.slug,
    label: p.label,
    price: String(p.price),
    days: String(p.days),
  }))

type PpProviderId = 'seavi' | 'posbot' | 'runninghub' | 'createpulse' | 'muse' | 'kie' | 'dirghi' | 'universeai' | 'sml'

/** Cermin respons `GET /api/admin/provider-pricing` (lib/providerPricing.ts). */
interface PpEffective {
  provider: PpProviderId
  kind: 'model' | 'flat'
  flat: number | null
  default: number | null
  models: Record<string, number>
  catalog: Record<string, number>
  limits: { min: number; max: number }
}

interface PpFormState {
  flat: string
  default: string
  models: Record<string, string>
}

// Nama ramah untuk model RunningHub — disamakan dengan nama menu Motion
// Control / halaman fitur. Key (action) tetap ditampilkan kecil supaya admin
// tahu field yang benar-benar dipakai charge server.
const RH_MODEL_LABELS: Record<string, string> = {
  'motion-control-72fps': 'Motion Control 72 FPS',
  'motion-control-kontrol-gerakan': 'Kontrol Gerak 50FPS',
  'motion-control-eposcents': 'Eposcents MC — 512HD 32FPS',
  'motion-control-pro': 'Motion Control Pro — Motion Transfer',
  'motion-control-ultra-hd': 'MC Ultra Fast HD',
  'motion-control': 'Motion Control standar (Kling 2.6 Pro/Std · 2.9 · 3.0)',
  'motion-control-kling-2.6': 'Kling Motion Control 2.6 (App)',
  'motion-control-ultra-hd-pro': 'MC Ultra Fast HD Pro — SAM3 multi-person',
  'motion-control-v2.6-std': 'Motion Control V2.6 Std (URL)',
  'motion-control-v2.6-pro': 'Motion Control V2.6 Pro (URL)',
  'motion-control-v3': 'Motion Control V3 (URL)',
  'submit-h3-music-avatar': 'H3 Music / Podcast Avatar',
  'submit-h3-i2v': 'H3 Image → Video',
  'submit-seedance2': 'Seedance 2',
  'submit-seedance2.6': 'Seedance 2.6',
  'submit-image-edit': 'Edit Gambar — FLUX Kontext',
  'submit-photo-enhance': 'Photo Enhance',
  'submit-travel-photo': 'Travel Photo',
  'submit-tryon': 'Virtual Try-On',
  'submit-tryon-flux2': 'Virtual Try-On — Flux 2',
  'submit-video-upscale': 'Video Upscaler',
  'submit-song-cover': 'AI Song Cover',
  'submit-yue2-reimaginer': 'YuE2 Reimagine Lagu',
  'submit-ugc-storyboard': 'UGC Storyboard',
}
// Urutan tampil: model Motion Control dulu (sesuai menu), sisanya menurut antrian penambahan.
const RH_MODEL_ORDER = Object.keys(RH_MODEL_LABELS)
// Urutan tampil model lain (ARKX SV labs/ARKX PSbot/CreatePulse) — leksiografis lama.
const sortirCatalog = (a: string, b: string) => a.localeCompare(b)

const PP_PROVIDERS: { id: PpProviderId; name: string; desc: string; unit: string; flat?: boolean }[] = [
  { id: 'seavi', name: 'ARKX SV labs', desc: 'Token per generate', unit: 'token' },
  { id: 'posbot', name: 'ARKX PSbot', desc: 'Tarif per generate', unit: 'Rp' },
  { id: 'runninghub', name: 'RunningHub', desc: 'Harga per model (per fitur) — bisa diedit satu per satu, berlaku langsung', unit: 'Rp' },
  { id: 'createpulse', name: 'CreatePulse', desc: 'Tarif per generate', unit: 'Rp' },
  { id: 'muse', name: 'MuseAI', desc: 'Tarif chat / gambar / video', unit: 'Rp' },
  { id: 'kie', name: 'Kie AI', desc: 'Tarif per generate: Motion Control (Kling 2.6/3.0 & Aa2gen) & Edit Gambar Seedream 5.0 (Pro/Flash/Lite)', unit: 'Rp' },
  { id: 'dirghi', name: 'ARKX Drghi', desc: 'Motion Rp3.000 flat; non-Motion tarif kredit × Rp1.000', unit: 'Rp' },
  { id: 'universeai', name: 'ARKX Studio', desc: 'Tarif per combo model|mode|durasi|resolusi', unit: 'Rp' },
  { id: 'sml', name: 'ARKX SML', desc: 'Tarif per model video (WAN 3.0, Seedance VIP, Happy WAN/Prime)', unit: 'Rp' },
]

const PP_FORM_KOSONG: PpFormState = { flat: '', default: '', models: {} }

const ppFormAwal: Record<PpProviderId, PpFormState> = {
  seavi: { ...PP_FORM_KOSONG },
  posbot: { ...PP_FORM_KOSONG },
  runninghub: { ...PP_FORM_KOSONG },
  createpulse: { ...PP_FORM_KOSONG },
  muse: { ...PP_FORM_KOSONG },
  kie: { ...PP_FORM_KOSONG },
  dirghi: { ...PP_FORM_KOSONG },
  universeai: { ...PP_FORM_KOSONG },
  sml: { ...PP_FORM_KOSONG },
}

const ppFormDari = (e?: PpEffective): PpFormState => e
  ? {
      flat: e.flat != null ? String(e.flat) : '',
      default: e.default != null ? String(e.default) : '',
      models: Object.fromEntries(Object.entries(e.catalog).map(([m, v]) => [m, String(v)])),
    }
  : { ...PP_FORM_KOSONG }

interface AppSettings {
  [key: string]: string
}

/** Banner gagal muat: status tidak boleh terlihat "Belum diatur" padahal request-nya yang gagal. */
function LoadErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-300">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/40 px-2.5 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-500/10"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Muat ulang
      </button>
    </div>
  )
}

function formatEtaPool(etaMs: number | null | undefined): string | null {
  if (etaMs === null || etaMs === undefined || !Number.isFinite(etaMs)) return null
  const dtk = Math.max(1, Math.round(etaMs / 1000))
  if (dtk < 60) return `±${dtk} dtk lagi`
  const mnt = Math.floor(dtk / 60)
  const sisa = dtk % 60
  return sisa ? `±${mnt} mnt ${sisa} dtk lagi` : `±${mnt} mnt lagi`
}

interface MasterKeyStatus {
  configured: boolean
  source: 'database' | 'env' | 'none'
  mode: 'off' | 'unlimited' | 'unlimited-or-balance'
  daily_cap: number
  /** Nilai tersimpan berbentuk cookie sesi, jadi diabaikan sebagai API key. */
  looks_like_cookie?: boolean
}

/** Hasil probe `POST /api/admin/nexabot/master-key/check`. */
interface MasterKeyCheck {
  ok: boolean
  valid: boolean
  status: number | null
  credit: number | null
  telegram_id: string | null
  transient?: boolean
  error?: string
}

interface MasterCookieStatus {
  configured: boolean
  source: 'database' | 'none'
  mode: 'off' | 'unlimited' | 'unlimited-or-balance'
  daily_cap: number
}

/** Hasil probe `POST /api/admin/nexabot/master-cookie/check`. */
interface MasterCookieCheck {
  ok: boolean
  active: boolean
  unlimited: boolean
  plan: string | null
  until: string | null
  balance: number | null
  email: string | null
  telegram_id: string | null
  status: number | null
  expired?: boolean
  premium_balance?: number | null
  premium_active?: boolean | null
  premium_until?: string | null
  response_keys?: string[]
  transient?: boolean
  error?: string
}

// ─── Kunci server ARKX SV labs ────────────────────────────────────────────────
// Pola yang sama dengan ARKX Nxbot: relay memasang kunci ini untuk member yang
// sudah top up. Server hanya melaporkan status — nilainya tidak pernah dikirim
// balik ke browser, jadi input selalu kosong dan hanya diisi saat mengganti.

interface ProviderKeyStatus {
  configured: boolean
  source: 'database' | 'env' | 'none'
}

interface ProviderKeyCheck {
  ok: boolean
  valid: boolean
  status: number | null
  detail?: string
  transient?: boolean
  error?: string
}

function ProviderServerKeySection({
  provider,
  label,
  token,
  addToast,
}: {
  provider: 'seavi' | 'posbot' | 'clipper' | 'dirghi' | 'universeai' | 'sml' | 'muller' | 'createpulse' | 'elevenlabs'
  label: string
  token: string | null
  addToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}) {
  const [status, setStatus] = useState<ProviderKeyStatus | null>(null)
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [check, setCheck] = useState<ProviderKeyCheck | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const applyStatus = (data: any) => {
    setLoadError(null)
    setStatus({
      configured: !!data.configured,
      source: data.source ?? 'none',
    })
  }

  const fetchStatus = useCallback(async () => {
    if (!token) { setLoadError(`Status kunci server ${label} gagal dimuat: sesi login tidak tersedia.`); return }
    try {
      const res = await fetch(`/api/admin/${provider}/master-key`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) { setLoadError(`Status kunci server ${label} gagal dimuat (HTTP ${res.status}).`); return }
      applyStatus(await res.json())
      setLoadError(null)
    } catch { setLoadError(`Status kunci server ${label} gagal dimuat — periksa koneksi lalu muat ulang.`) }
  }, [token, provider, label])

  useEffect(() => { fetchStatus() }, [fetchStatus])

  const handleCheck = async () => {
    if (!token) return
    setChecking(true)
    try {
      const res = await fetch(`/api/admin/${provider}/master-key/check`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok && data.check) setCheck(data.check as ProviderKeyCheck)
      else addToast(data.error || `Gagal memeriksa kunci server ${label}`, 'error')
    } catch {
      addToast(`Gagal memeriksa kunci server ${label}`, 'error')
    } finally {
      setChecking(false)
    }
  }

  const handleSave = async () => {
    if (!token || !input.trim()) return
    setSaving(true)
    try {
      const res = await fetch(`/api/admin/${provider}/master-key`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ apiKey: input.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || `Kunci server ${label} disimpan`, 'success')
        applyStatus(data)
        setCheck(null)
        setInput('')
        // Buktikan kuncinya diterima upstream — kunci salah tidak boleh
        // terlihat "Aktif" tanpa peringatan.
        await handleCheck()
      } else {
        addToast(data.error || `Gagal menyimpan kunci server ${label}`, 'error')
      }
    } catch {
      addToast(`Gagal menyimpan kunci server ${label}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    if (!token) return
    if (!window.confirm(`Hapus kunci server ${label} dari dashboard? Member tanpa API key sendiri tidak bisa generate sampai kunci baru disimpan (atau .env dipakai kembali).`)) return
    setSaving(true)
    try {
      const res = await fetch(`/api/admin/${provider}/master-key`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || `Kunci server ${label} dihapus`, 'success')
        applyStatus(data)
        setCheck(null)
      } else {
        addToast(data.error || `Gagal menghapus kunci server ${label}`, 'error')
      }
    } catch {
      addToast(`Gagal menghapus kunci server ${label}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section
      title={`Kunci Server ${label}`}
      sub={`Dipakai relay untuk member yang sudah top up — disimpan di server, tidak pernah dikirim ke browser`}
    >
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Status:</span>
          {status?.configured ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] text-emerald-400">
              <CheckCircle className="h-3 w-3 shrink-0" />
              Aktif — {status.source === 'database' ? 'dari dashboard' : 'dari .env'}
            </span>
          ) : loadError ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              Gagal dimuat
            </span>
          ) : status === null ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">
              Memuat status…
            </span>
          ) : (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-[11px] text-amber-400">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              Belum diatur — member tanpa API key sendiri tidak bisa generate
            </span>
          )}
        </div>
        {loadError && <LoadErrorBanner message={loadError} onRetry={fetchStatus} />}

        <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
          Member yang sudah top up {label} generate tanpa API key sendiri: relay yang memasang kunci ini, dan
          saldo/token mereka yang dipotong. Untuk request yang membuat job, relay juga mewajibkan tiket
          pembayaran dari wallet app, jadi satu potongan tidak bisa dipakai lebih dari job yang dibayar.
          Kunci tidak pernah ditampilkan lagi dan tidak pernah dikirim ke browser. Isi kolom untuk mengganti
          kunci — nilai lama langsung tidak berlaku.
        </p>

        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Tempel API key ${label}`}
            autoComplete="off"
            className="flex-1 px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono"
          />
          <Button size="sm" onClick={handleSave} disabled={saving || !input.trim()}>
            <KeyRound className={`h-4 w-4 mr-2 ${saving ? 'animate-pulse' : ''}`} />
            {saving ? 'Menyimpan...' : 'Simpan Kunci'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleClear}
            disabled={saving || !status?.configured || status?.source === 'env'}
            title={status?.source === 'env' ? 'Kunci berasal dari .env — hapus variabelnya di server' : undefined}
          >
            <Trash2 className="h-4 w-4 mr-2" />
            Hapus
          </Button>
          <Button size="sm" variant="outline" onClick={handleCheck} disabled={checking || !status?.configured}>
            <Activity className={`h-4 w-4 mr-2 ${checking ? 'animate-pulse' : ''}`} />
            {checking ? 'Memeriksa...' : 'Cek Kunci'}
          </Button>
        </div>

        {check && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-[12px] leading-relaxed ${
              check.valid
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : check.transient
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
            }`}
          >
            <span className="font-medium">
              {check.valid
                ? `Kunci diterima (HTTP ${check.status})`
                : check.transient
                  ? 'Cek gagal sementara'
                  : 'Kunci ditolak'}
            </span>
            {check.valid && check.detail && <span className="ml-2 opacity-80">{check.detail}</span>}
            {check.error && <div className="mt-1">{check.error}</div>}
          </div>
        )}

        <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
          Urutan yang dipakai server: kunci dashboard → <code className="break-all">{`${provider.toUpperCase()}_MASTER_API_KEY`}</code> di .env
          → tidak tersedia. Admin tidak dipotong; member wajib punya saldo/token atau baru saja membayar.
        </div>
      </div>
    </Section>
  )
}

// ─── Kredensial MuseAI (server-level) ───────────────────────────────────
function MuseCredentialsSection({ token, addToast }: { token: string | null; addToast: (m: string, t?: 'success' | 'error' | 'info' | 'warning') => void }) {
  const [status, setStatus] = useState<any>(null)
  const [apiKey, setApiKey] = useState('')
  const [base, setBase] = useState('')
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!token) { setLoadError('Status kredensial MuseAI gagal dimuat: sesi login tidak tersedia.'); return }
    try {
      const res = await fetch('/api/admin/muse/credentials', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) { setLoadError(`Status kredensial MuseAI gagal dimuat (HTTP ${res.status}).`); return }
      setStatus(await res.json())
      setLoadError(null)
    } catch { setLoadError('Status kredensial MuseAI gagal dimuat — periksa koneksi lalu muat ulang.') }
  }, [token])
  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!token || (!apiKey.trim() && !base.trim())) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/muse/credentials', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ apiKey: apiKey.trim(), base: base.trim() }),
      })
      const d = await res.json()
      if (res.ok) { addToast('Kredensial MuseAI disimpan', 'success'); setStatus(d); setLoadError(null); setApiKey(''); setBase('') }
      else addToast(d.error || 'Gagal menyimpan', 'error')
    } catch { addToast('Gagal menyimpan', 'error') } finally { setSaving(false) }
  }

  const check = async () => {
    if (!token || checking) return
    setChecking(true)
    try {
      const res = await fetch('/api/admin/muse/credentials/check', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      const d = await res.json()
      if (res.ok) addToast('MuseAI terhubung ✓', 'success')
      else addToast(d.error || 'Gagal mengecek', 'error')
    } catch { addToast('Gagal mengecek', 'error') } finally { setChecking(false) }
  }

  return (
    <Section title="Kredensial MuseAI" sub="MusangAPI (OpenAI-compatible bridge ke muse.ai) — server-level, tidak pernah dikirim ke browser">
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Status:</span>
          {status?.configured ? (
            <span className="max-w-full break-all rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-400">Aktif — {status.source === 'database' ? 'dari dashboard' : 'dari .env'}</span>
          ) : loadError ? (
            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[11px] text-red-400">Gagal dimuat</span>
          ) : status === null ? (
            <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] text-muted-foreground">Memuat status…</span>
          ) : (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-400">Belum diatur</span>
          )}
          <span className="ml-auto min-w-0 break-all text-[11px] text-muted-foreground">Base: {status?.base || '—'}</span>
        </div>
        {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="MUSE2API_KEY (m2a_…)" autoComplete="off" className="rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm" />
          <input type="text" value={base} onChange={(e) => setBase(e.target.value)} placeholder="Base URL (default: http://127.0.0.1:18610/v1)" autoComplete="off" className="rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={save} disabled={saving || (!apiKey.trim() && !base.trim())}><KeyRound className="mr-2 h-4 w-4" />{saving ? 'Menyimpan…' : 'Simpan'}</Button>
          <Button size="sm" variant="outline" onClick={check} disabled={checking || !status?.configured}><Activity className={`mr-2 h-4 w-4 ${checking ? 'animate-pulse' : ''}`} />{checking ? 'Memeriksa…' : 'Cek Koneksi'}</Button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          Server MusangAPI jalan di VPS (systemd <code>musangapi</code>, port 18610). Akun muse.ai diimpor lewat
          halaman <code>/admin</code> MusangAPI (tab Akun → import cookie). Tagihan kuota ditanggung akun muse.ai operator.
        </p>
      </div>
    </Section>
  )
}

// ─── Pool akun ARKX Nxbot ────────────────────────────────────────────────
// Satu akun hanya boleh menjalankan satu job. Menambah akun di sini berarti
// menambah lane: relay memilih akun yang sedang kosong, jadi dua job bisa jalan
// bersamaan. Server hanya mengirim ringkasan (ada kunci / ada sesi) — nilai
// rahasianya tidak pernah kembali ke browser.

interface PoolAccount {
  id: string
  label: string
  has_key: boolean
  has_cookie: boolean
  legacy: boolean
}

interface PremiumAccountView {
  setting: string | null
  env: string | null
  source: 'setting' | 'env' | 'label-default' | 'tanpa-pin'
  diminta: string
  account_id: string | null
  label: string | null
  has_cookie: boolean
  tidak_ketemu: boolean
}

interface PremiumAccessAccountView {
  id: string
  label: string
  legacy: boolean
  pinned: boolean
  state: 'aktif' | 'tidak-aktif' | 'ditolak' | 'tidak-dikenali' | 'gagal-jaringan'
  balance: number | null
  until: number | null
  ringkas: string
}

const PREMIUM_STATE_LABEL: Record<PremiumAccessAccountView['state'], string> = {
  aktif: 'Premium Credit aktif',
  'tidak-aktif': 'Premium Credit tidak aktif',
  ditolak: 'Cookie ditolak',
  'tidak-dikenali': 'Status tidak terbaca',
  'gagal-jaringan': 'Gagal cek',
}

function formatSaldoPremium(balance: number): string {
  return balance.toLocaleString('id-ID', { maximumFractionDigits: 2 })
}

function formatUntilPremium(until: number): string {
  return new Date(until).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

interface PoolAccountStatusView {
  id: string
  label: string
  legacy: boolean
  pinned: boolean
  session: {
    ok: boolean
    active: boolean
    unlimited: boolean
    expired: boolean
    plan: string | null
    until: string | null
    balance: number | null
    premium_balance: number | null
    premium_active: boolean | null
    premium_until: string | null
    response_keys: string[]
    transient: boolean
    status: number | null
    error: string | null
  }
  premium: {
    state: PremiumAccessAccountView['state']
    balance: number | null
    until: number | null
    ringkas: string
  } | null
}

function formatSaldoKredit(balance: number): string {
  return balance.toLocaleString('id-ID', { maximumFractionDigits: 2 })
}

/** Tanggal masa berlaku (ISO/epoch/teks) -> format id-ID; teks tak dikenal apa adanya. */
function formatUntilTeks(until: string | null | undefined): string | null {
  if (!until) return null
  const t = Date.parse(until)
  if (Number.isNaN(t)) return until
  return new Date(t).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Email akun pool cukup dikenali dari awalan + domain; nilai penuh tidak perlu tampil. */
function samarkanEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const [lokal, domain] = email.split('@')
  if (!domain) return email
  return `${lokal.slice(0, 2)}•••@${domain}`
}

interface PoolCheckView {
  ok: boolean
  transient?: boolean
  text: string
  detail?: string
}

function NexabotAccountPoolSection({
  token,
  addToast,
  refreshSignal,
}: {
  token: string | null
  addToast: (message: string, type: 'success' | 'error' | 'info') => void
  /** Berubah saat kunci/sesi akun utama disimpan — daftar ikut diperbarui. */
  refreshSignal: string
}) {
  const [accounts, setAccounts] = useState<PoolAccount[]>([])
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [cookie, setCookie] = useState('')
  const [saving, setSaving] = useState(false)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [checks, setChecks] = useState<Record<string, PoolCheckView>>({})
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [premiumAccount, setPremiumAccount] = useState<PremiumAccountView | null>(null)
  const [savingPremium, setSavingPremium] = useState(false)
  const [premiumStatus, setPremiumStatus] = useState<PremiumAccessAccountView[] | null>(null)
  const [poolStatus, setPoolStatus] = useState<PoolAccountStatusView[] | null>(null)
  const [premiumStatusLoading, setPremiumStatusLoading] = useState(false)
  const [premiumStatusError, setPremiumStatusError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const fetchAccounts = useCallback(async () => {
    if (!token) { setLoading(false); setLoadError('Daftar akun ARKX Nxbot gagal dimuat: sesi login tidak tersedia.'); return }
    setLoading(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-accounts', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) { setLoadError(`Daftar akun ARKX Nxbot gagal dimuat (HTTP ${res.status}).`); return }
      const data = await res.json()
      setAccounts(Array.isArray(data.accounts) ? data.accounts : [])
      setPremiumAccount(data.premium_account ?? null)
      setLoadError(null)
    } catch { setLoadError('Daftar akun ARKX Nxbot gagal dimuat — periksa koneksi lalu muat ulang.') } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { fetchAccounts() }, [fetchAccounts, refreshSignal])

  // Status paket Unlimited, kredit biasa, dan Premium Credit semua akun
  // ber-cookie sekaligus: dimuat terpisah supaya panel tidak menunggu cek
  // upstream; kegagalannya tidak menggagalkan daftar akun. Satu endpoint
  // terpadu (/master-accounts/status), satu tombol Refresh untuk semuanya.
  const fetchPoolStatus = useCallback(async (segar = false) => {
    if (!token) { setPremiumStatusLoading(false); setPremiumStatusError('Status paket & kredit gagal dimuat: sesi login tidak tersedia.'); return }
    setPremiumStatusLoading(true)
    try {
      const res = await fetch(
        `/api/admin/nexabot/master-accounts/status${segar ? '?refresh=1' : ''}`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      const data = await res.json().catch(() => null)
      if (res.ok && Array.isArray(data?.accounts)) {
        const statusAkun = data.accounts as PoolAccountStatusView[]
        setPoolStatus(statusAkun)
        // Pemilih pin Premium Credit tetap memakai bentuk status premium lama.
        setPremiumStatus(statusAkun
          .filter((a) => a.premium)
          .map((a) => ({
            id: a.id,
            label: a.label,
            legacy: a.legacy,
            pinned: a.pinned,
            state: a.premium!.state,
            balance: a.premium!.balance,
            until: a.premium!.until,
            ringkas: a.premium!.ringkas,
          })))
        setPremiumStatusError(null)
        if (data.premium_account) setPremiumAccount(data.premium_account)
      } else {
        setPremiumStatusError(data?.error || 'Gagal memuat status paket & kredit per akun')
      }
    } catch {
      setPremiumStatusError('Gagal memuat status paket & kredit per akun')
    } finally {
      setPremiumStatusLoading(false)
    }
  }, [token])

  useEffect(() => { fetchPoolStatus() }, [fetchPoolStatus, refreshSignal])

  const handleAdd = async () => {
    if (!token || saving) return
    if (!apiKey.trim() && !cookie.trim()) {
      addToast('Isi minimal satu: API key atau cookie sesi', 'error')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ label: label.trim(), apiKey: apiKey.trim(), cookie: cookie.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`Akun "${data.account?.label || 'baru'}" ditambahkan`, 'success')
        setLabel('')
        setApiKey('')
        setCookie('')
        setAccounts(Array.isArray(data.accounts) ? data.accounts : [])
        fetchPoolStatus(true)
      } else {
        addToast(data.error || 'Gagal menambah akun', 'error')
      }
    } catch {
      addToast('Gagal menambah akun', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (akun: PoolAccount) => {
    if (!token || deletingId) return
    if (!window.confirm(`Hapus akun "${akun.label}" dari pool? Job yang sedang berjalan di akun ini tetap jalan, tapi tidak ada submit baru yang diarahkan ke sana.`)) return
    setDeletingId(akun.id)
    try {
      const res = await fetch(`/api/admin/nexabot/master-accounts/${akun.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`Akun "${akun.label}" dihapus`, 'success')
        setAccounts(Array.isArray(data.accounts) ? data.accounts : [])
        setChecks((prev) => {
          const next = { ...prev }
          delete next[akun.id]
          return next
        })
        fetchPoolStatus(true)
      } else {
        addToast(data.error || 'Gagal menghapus akun', 'error')
      }
    } catch {
      addToast('Gagal menghapus akun', 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const handleCheck = async (akun: PoolAccount) => {
    if (!token || checkingId) return
    setCheckingId(akun.id)
    try {
      const res = await fetch(`/api/admin/nexabot/master-accounts/${akun.id}/check`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok && data.check) {
        const check = data.check as any
        const hasil: PoolCheckView = data.kind === 'cookie'
          ? {
              ok: !!check.ok && !check.expired,
              transient: !!check.transient,
              text: check.ok
                ? check.expired
                  ? 'Sesi valid — paket kedaluwarsa'
                  : check.unlimited
                    ? 'Sesi valid — Unlimited aktif'
                    : 'Sesi valid, tapi Unlimited tidak terdeteksi'
                : check.transient
                  ? 'Cek gagal sementara'
                  : 'Sesi ditolak',
              detail: [
                check.plan ? `Paket: ${check.plan}` : null,
                check.until ? `${check.expired ? 'berakhir' : 'berlaku s.d.'} ${formatUntilTeks(check.until)}` : null,
                check.balance != null ? `Kredit: ${formatSaldoKredit(check.balance)} cr` : null,
                check.premium_balance != null
                  ? `Premium Credit: ${formatSaldoPremium(check.premium_balance)} kredit${check.premium_active ? ' (aktif)' : ''}`
                  : null,
                samarkanEmail(check.email),
                check.error,
                check.ok && !check.unlimited && Array.isArray(check.response_keys) && check.response_keys.length > 0
                  ? `Field respons: ${check.response_keys.join(', ')}`
                  : null,
              ].filter(Boolean).join(' · ') || undefined,
            }
          : {
              ok: !!check.valid,
              transient: !!check.transient,
              text: check.valid ? `Kunci diterima (HTTP ${check.status})` : check.transient ? 'Cek gagal sementara' : 'Kunci ditolak',
              detail: check.error || undefined,
            }
        setChecks((prev) => ({ ...prev, [akun.id]: hasil }))
      } else {
        addToast(data.error || 'Gagal memeriksa akun', 'error')
      }
    } catch {
      addToast('Gagal memeriksa akun', 'error')
    } finally {
      setCheckingId(null)
    }
  }

  const handlePremiumAccount = async (value: string) => {
    if (!token || savingPremium) return
    setSavingPremium(true)
    try {
      const res = await fetch('/api/admin/nexabot/premium-account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ account_id: value === '' ? null : value }),
      })
      const data = await res.json()
      if (res.ok) {
        setPremiumAccount(data.premium_account ?? null)
        setAccounts(Array.isArray(data.accounts) ? data.accounts : accounts)
        fetchPoolStatus()
        addToast(
          data.premium_account?.label
            ? `Akun Premium Credit: "${data.premium_account.label}"`
            : 'Pin akun Premium Credit diperbarui',
          'success',
        )
      } else {
        addToast(data.error || 'Gagal menyimpan pin akun Premium Credit', 'error')
      }
    } catch {
      addToast('Gagal menyimpan pin akun Premium Credit', 'error')
    } finally {
      setSavingPremium(false)
    }
  }

  return (
    <Section
      title="Akun ARKX Nxbot Tambahan"
      sub="Satu akun = satu lane. Tambah akun kedua dst. supaya beberapa generate bisa berjalan bersamaan"
    >
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <p className="text-[12px] text-muted-foreground leading-relaxed">
          ARKX Nxbot hanya mengizinkan <span className="font-medium text-foreground">satu job berjalan per akun</span>.
          Relay memilih akun yang sedang kosong setiap kali ada submit, jadi N akun di sini berarti N job bisa
          paralel. Akun dicoba lewat sesi cookie lebih dulu; kalau tidak ada, lewat API key. Nilai kunci/sesi
          tidak pernah ditampilkan lagi dan tidak pernah dikirim ke browser.
        </p>

        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
          <label className="block text-[12px] font-medium" htmlFor="nexabot-premium-account">
            Akun Premium Credit (cookie)
          </label>
          <p className="mt-1 text-[11px] text-muted-foreground leading-relaxed">
            Generate premium jalur web (HappyWan 45s, Kling Motion Control 3.0) otomatis
            memakai sesi cookie akun ini — bukan akun pool yang kebetulan bebas. Otomatis mencari label
            mengandung &quot;nuallakoko&quot;. Bila akun ter-pin tidak ada / Premium Credit-nya tidak aktif,
            generate gagal dengan pesan jelas, tidak dialihkan ke saldo akun lain.
          </p>
          <select
            id="nexabot-premium-account"
            className="mt-2 w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
            value={premiumAccount?.setting ?? ''}
            disabled={savingPremium || !!premiumAccount?.env}
            onChange={(e) => handlePremiumAccount(e.target.value)}
          >
            <option value="">Otomatis — label mengandung &quot;nuallakoko&quot;</option>
            {accounts.filter((a) => a.has_cookie).map((a) => {
              const st = premiumStatus?.find((s) => s.id === a.id)
              const saldo = st?.state === 'aktif' && st.balance != null
                ? ` — ${formatSaldoPremium(st.balance)} Premium Credit aktif`
                : ''
              return (
                <option key={a.id} value={a.id}>{a.label}{a.legacy ? ' (akun utama)' : ''}{saldo}</option>
              )
            })}
            <option value="off">Tanpa pin — pilih akun ber-Premium Credit aktif</option>
          </select>
          <div className="mt-1.5 text-[11px] text-muted-foreground">
            {premiumAccount?.env
              ? `Dikunci env NEXABOT_PREMIUM_ACCOUNT="${premiumAccount.env}" — ubah lewat env server.`
              : premiumAccount?.label
                ? `Ter-pin: "${premiumAccount.label}"${premiumAccount.has_cookie ? '' : ' — BELUM punya sesi cookie!'} (${premiumAccount.source})`
                : premiumAccount?.source === 'tanpa-pin'
                  ? 'Tanpa pin: relay memilih akun cookie yang Premium Credit-nya terkonfirmasi aktif.'
                  : `Akun ter-pin "${premiumAccount?.diminta || 'nuallakoko'}" tidak ditemukan di pool — beri label akun bersaldo mengandung nama itu, atau pilih akun di atas.`}
          </div>

          <div className="mt-3 border-t border-amber-500/20 pt-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium">Status paket, kredit &amp; Premium Credit per akun</span>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                onClick={() => fetchPoolStatus(true)}
                disabled={premiumStatusLoading}
              >
                <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${premiumStatusLoading ? 'animate-spin' : ''}`} />
                {premiumStatusLoading ? 'Mengecek…' : 'Refresh status'}
              </Button>
            </div>
            {poolStatus === null && premiumStatusLoading ? (
              <div className="mt-2 text-[11px] text-muted-foreground">Mengecek paket &amp; kredit tiap akun…</div>
            ) : premiumStatusError && !poolStatus ? (
              <div className="mt-2 text-[11px] text-amber-300">{premiumStatusError}</div>
            ) : poolStatus && poolStatus.length === 0 ? (
              <div className="mt-2 text-[11px] text-muted-foreground">Belum ada akun server ber-cookie.</div>
            ) : poolStatus ? (
              <ul className="mt-2 space-y-1.5">
                {poolStatus.map((st) => {
                  const sesi = st.session
                  const premium = st.premium
                  const badgePaket = !sesi.ok
                    ? sesi.transient
                      ? { teks: 'Gagal cek sesi', kelas: 'border-amber-500/30 bg-amber-500/10 text-amber-300' }
                      : { teks: 'Sesi ditolak', kelas: 'border-red-500/30 bg-red-500/10 text-red-300' }
                    : sesi.expired
                      ? { teks: 'Paket kedaluwarsa', kelas: 'border-red-500/30 bg-red-500/10 text-red-300' }
                      : sesi.unlimited
                        ? { teks: 'Unlimited aktif', kelas: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' }
                        : { teks: 'Unlimited tidak terdeteksi', kelas: 'border-amber-500/30 bg-amber-500/10 text-amber-300' }
                  return (
                    <li
                      key={st.id}
                      className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                        sesi.unlimited
                          ? 'border-emerald-500/30 bg-emerald-500/10'
                          : 'border-border bg-card/40'
                      }`}
                    >
                      <span className="font-medium">{st.label}</span>
                      {st.legacy && <span className="text-muted-foreground">(akun utama)</span>}
                      {st.pinned && (
                        <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-px text-[10px] text-amber-300">
                          ter-pin
                        </span>
                      )}
                      <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] ${badgePaket.kelas}`}>
                        {sesi.unlimited && <CheckCircle className="h-3 w-3" />}
                        {badgePaket.teks}
                      </span>
                      {sesi.plan && <span className="text-muted-foreground">Paket: {sesi.plan}</span>}
                      {sesi.until && (
                        <span className="text-muted-foreground">
                          {sesi.expired ? 'berakhir' : 'berlaku s.d.'} {formatUntilTeks(sesi.until)}
                        </span>
                      )}
                      <span className="text-muted-foreground">
                        Kredit: {sesi.balance != null ? `${formatSaldoKredit(sesi.balance)} cr` : 'tidak terbaca'}
                      </span>
                      {premium && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] ${
                            premium.state === 'aktif'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : premium.state === 'ditolak' || premium.state === 'tidak-aktif'
                                ? 'border-red-500/30 bg-red-500/10 text-red-300'
                                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                          }`}
                        >
                          {premium.state === 'aktif' && <CheckCircle className="h-3 w-3" />}
                          {PREMIUM_STATE_LABEL[premium.state]}
                          {premium.balance != null && ` · ${formatSaldoPremium(premium.balance)} kredit`}
                        </span>
                      )}
                      {premium?.until != null && (
                        <span className="text-muted-foreground">Premium s.d. {formatUntilPremium(premium.until)}</span>
                      )}
                      {!sesi.ok && sesi.error && (
                        <span className="text-muted-foreground">{sesi.error}</span>
                      )}
                      {sesi.ok && !sesi.unlimited && sesi.response_keys.length > 0 && (
                        <span className="w-full text-[10px] text-muted-foreground/80">
                          Field respons upstream: {sesi.response_keys.join(', ')}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : null}
            {premiumStatusError && poolStatus && (
              <div className="mt-1.5 text-[11px] text-amber-300">{premiumStatusError} (menampilkan hasil cek terakhir)</div>
            )}
          </div>
        </div>

        {loadError && <LoadErrorBanner message={loadError} onRetry={fetchAccounts} />}
        {loading && accounts.length === 0 ? (
          <div className="mt-3 text-[12px] text-muted-foreground">Memuat daftar akun…</div>
        ) : accounts.length === 0 && loadError ? null : accounts.length === 0 ? (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-300">
            Belum ada akun server. Isi Kunci Server / Sesi Unlimited di atas, atau tambahkan akun di bawah.
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border">
            {accounts.map((akun) => {
              const hasil = checks[akun.id]
              return (
                <li key={akun.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{akun.label}</span>
                    {akun.legacy && (
                      <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[10px] text-muted-foreground">
                        akun utama
                      </span>
                    )}
                    {akun.has_cookie && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-400">
                        <Cookie className="h-3 w-3" />
                        Sesi
                      </span>
                    )}
                    {akun.has_key && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-400">
                        <KeyRound className="h-3 w-3" />
                        Kunci
                      </span>
                    )}
                    <span className="ml-auto flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCheck(akun)}
                        disabled={!!checkingId}
                      >
                        <Activity className={`h-3.5 w-3.5 mr-1.5 ${checkingId === akun.id ? 'animate-pulse' : ''}`} />
                        {checkingId === akun.id ? 'Memeriksa...' : 'Cek'}
                      </Button>
                      {!akun.legacy && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDelete(akun)}
                          disabled={!!deletingId}
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                          {deletingId === akun.id ? 'Menghapus...' : 'Hapus'}
                        </Button>
                      )}
                    </span>
                  </div>

                  {hasil && (
                    <div
                      className={`mt-2 rounded-lg border px-3 py-1.5 text-[11px] leading-relaxed ${
                        hasil.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : hasil.transient
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                            : 'border-red-500/30 bg-red-500/10 text-red-300'
                      }`}
                    >
                      <span className="font-medium">{hasil.text}</span>
                      {hasil.detail && <span className="ml-2 opacity-80">{hasil.detail}</span>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <div className="mt-4 border-t border-border/60 pt-3">
          <div className="text-[12px] font-medium">Tambah akun</div>
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Nama akun (mis. Akun 2 — tim A)"
              autoComplete="off"
              maxLength={40}
              className="px-3 py-2 rounded-lg border border-border bg-card text-sm"
            />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API key akun ini (opsional kalau pakai sesi)"
              autoComplete="off"
              className="px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono"
            />
          </div>
          <label className="block text-[12px] font-medium text-muted-foreground mt-2 mb-1">
            Cookie sesi akun ini (opsional)
          </label>
          <textarea
            value={cookie}
            onChange={(e) => setCookie(e.target.value)}
            placeholder={'Tempel nilai cookie ("session=...; x=..."), header "Cookie: ...", atau hasil Copy as cURL dari akun tersebut'}
            rows={2}
            autoComplete="off"
            spellCheck={false}
            className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono resize-y"
          />
          <div className="mt-2 flex items-center gap-2">
            <Button size="sm" onClick={handleAdd} disabled={saving || (!apiKey.trim() && !cookie.trim())}>
              <Zap className={`h-4 w-4 mr-2 ${saving ? 'animate-pulse' : ''}`} />
              {saving ? 'Menyimpan...' : 'Tambah Akun'}
            </Button>
            <Button size="sm" variant="outline" onClick={fetchAccounts} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-pulse' : ''}`} />
              Muat Ulang
            </Button>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
            Isi kunci untuk akun berbayar per generate, atau sesi cookie untuk akun Unlimited. Kalau dua-duanya
            diisi, relay memakai sesi lebih dulu. Isian kosong saat menyimpan akun lama berarti nilainya dipertahankan.
          </div>
        </div>
      </div>
    </Section>
  )
}

// ─── Pool token master RunningHub ───────────────────────────────────────────
// Member top up saldo Rupiah lalu generate tanpa token sendiri: relay memasang
// token dari pool ini (round-robin, auto-rotate). Token sehat dicoba bergilir;
// saldo habis / kena rate → cooldown sementara; kode invalid → ditolak permanen.
// JWT juga mengklaim hadiah harian (+30 poin) otomatis lewat cron server.
// Nilai token TIDAK PERNAH dikirim ke browser — admin hanya melihat status,
// akun tersamar, dan snapshot poin.

interface RhPoolSummaryView {
  total: number
  usable: number
  active: number
  cooldown: number
  rejected: number
  envConfigured: boolean
  max: number
}

interface RhPoolTokenView {
  id: number
  label: string
  kind: 'jwt' | 'key'
  account: string
  status: 'active' | 'cooldown' | 'rejected'
  cooldown_until: number
  last_error: string
  last_used_at: number | null
  points_balance: number | null
  points_checked_at: number | null
  last_claim_day: string
}

interface RhCheckView {
  ok: boolean
  transient?: boolean
  text: string
  detail?: string
}

interface RhCheckAllProgressView {
  running: boolean
  total: number
  checked: number
  ok: number
  failed: number
  transient?: number
  cached?: number
  rateLimited?: number
  etaMs?: number | null
  startedAt: number | null
  finishedAt: number | null
  results: Record<string, { ok: boolean; message: string; transient?: boolean; rejected?: boolean; cached?: boolean }>
}

function rhPoolCheckView(check: { ok: boolean; rejected: boolean; message: string }): RhCheckView {
  if (check.ok) return { ok: true, text: 'Token diterima', detail: check.message }
  if (check.rejected) return { ok: false, text: 'Token ditolak permanen', detail: check.message }
  return { ok: false, transient: true, text: 'Cek gagal sementara', detail: check.message }
}

function RunningHubPoolSection({
  token,
  addToast,
}: {
  token: string | null
  addToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}) {
  const [summary, setSummary] = useState<RhPoolSummaryView | null>(null)
  const [tokens, setTokens] = useState<RhPoolTokenView[]>([])
  const [bulk, setBulk] = useState('')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [checkingId, setCheckingId] = useState<number | null>(null)
  const [checkProgress, setCheckProgress] = useState<RhCheckAllProgressView | null>(null)
  const [checkAllStarting, setCheckAllStarting] = useState(false)
  const checkingAll = checkAllStarting || !!checkProgress?.running
  const checkAllToastRef = useRef<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [savingLabelId, setSavingLabelId] = useState<number | null>(null)
  const [claimingAll, setClaimingAll] = useState(false)
  const [claimProgress, setClaimProgress] = useState<RhClaimProgress | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [checks, setChecks] = useState<Record<number, RhCheckView>>({})
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'cooldown' | 'rejected'>('all')
  const [page, setPage] = useState(0)
  const [clearingAll, setClearingAll] = useState(false)
  const [clearingRejected, setClearingRejected] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const auth = useCallback(() => ({ Authorization: `Bearer ${token}` }), [token])

  const applyProgress = useCallback((progress: RhCheckAllProgressView | null | undefined) => {
    if (!progress) return
    setCheckProgress(progress)
    const results = progress.results || {}
    if (Object.keys(results).length > 0) {
      setChecks((prev) => {
        const next = { ...prev }
        for (const key of Object.keys(results)) {
          const r = results[key]
          next[Number(key)] = {
            ok: r.ok,
            transient: !!r.transient,
            text: r.ok ? 'Token diterima' : r.rejected ? 'Token ditolak permanen' : r.transient ? 'Cek gagal sementara' : 'Cek gagal',
            detail: r.message,
          }
        }
        return next
      })
    }
  }, [])

  const apply = useCallback((data: any) => {
    if (data.summary || Array.isArray(data.tokens)) setLoadError(null)
    if (data.summary) setSummary(data.summary as RhPoolSummaryView)
    if (Array.isArray(data.tokens)) setTokens(data.tokens as RhPoolTokenView[])
    if ('claimProgress' in data) setClaimProgress((data.claimProgress || null) as RhClaimProgress | null)
    // API baru memakai `progress`; terima juga `checkProgress` (pola Kie).
    const progress = (data.progress ?? data.checkProgress) as RhCheckAllProgressView | undefined
    if (progress) applyProgress(progress)
  }, [applyProgress])

  const fetchPool = useCallback(async (diam = false) => {
    if (!token) { setLoading(false); setLoadError('Pool token RunningHub gagal dimuat: sesi login tidak tersedia.'); return }
    if (!diam) setLoading(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool', { headers: auth() })
      if (!res.ok) { setLoadError(`Pool token RunningHub gagal dimuat (HTTP ${res.status}).`); return }
      apply(await res.json())
      setLoadError(null)
    } catch { setLoadError('Pool token RunningHub gagal dimuat — periksa koneksi lalu muat ulang.') } finally {
      setLoading(false)
    }
  }, [token, auth, apply])

  useEffect(() => { fetchPool() }, [fetchPool])

  // Cek Semua = job latar server (POST 202): poll progres 1 detik, hasil
  // parsial per token tampil begitu selesai, cleanup saat unmount/selesai.
  useEffect(() => {
    if (!token || !checkProgress?.running) return
    let berhenti = false
    const poll = async () => {
      try {
        const res = await fetch('/api/admin/runninghub/pool/check-all', { headers: auth() })
        if (!res.ok || berhenti) return
        const data = await res.json()
        if (berhenti) return
        apply(data)
        const progress = (data.progress ?? data.checkProgress) as RhCheckAllProgressView | undefined
        if (progress && !progress.running) {
          const kunci = String(progress.startedAt ?? progress.finishedAt ?? '')
          if (kunci && checkAllToastRef.current !== kunci) {
            checkAllToastRef.current = kunci
            addToast(
              `${progress.checked}/${progress.total} token diperiksa · ${progress.ok} valid · ${progress.failed} gagal${progress.cached ? ` · ${progress.cached} dari cache` : ''}`,
              progress.failed > 0 ? 'warning' : 'success',
            )
          }
          // GET progres tidak membawa daftar token — segarkan status/poinnya.
          void fetchPool(true)
        }
      } catch { /* job server tetap jalan; poll berikutnya mencoba lagi */ }
    }
    const timer = window.setInterval(poll, 1000)
    void poll()
    return () => { berhenti = true; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, checkProgress?.running, checkProgress?.startedAt])

  const PAGE_SIZE = 25
  const q = query.trim().toLowerCase()
  const filteredTokens = tokens.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false
    if (!q) return true
    return [t.label, t.account, t.kind === 'jwt' ? 'jwt' : 'api key']
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
  const totalPages = Math.max(1, Math.ceil(filteredTokens.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageTokens = filteredTokens.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)

  useEffect(() => { setPage(0) }, [query, statusFilter])

  const handleBulkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.currentTarget.value = ''
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      addToast('File terlalu besar (maks 10 MB)', 'warning')
      return
    }
    try {
      const text = await file.text()
      setBulk((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text))
      addToast(`Isi "${file.name}" dimuat ke kolom — cek lalu klik Tambah Token`, 'info')
    } catch {
      addToast('Gagal membaca file', 'error')
    }
  }

  const handleClearAll = async () => {
    if (!token || clearingAll) return
    const n = tokens.length
    if (n === 0) { addToast('Pool sudah kosong', 'info'); return }
    if (!window.confirm(`Hapus SEMUA ${n} token dari pool?`)) return
    if (!window.confirm('Konfirmasi terakhir: semua token dihapus permanen dan tidak bisa dikembalikan. Lanjutkan?')) return
    setClearingAll(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool/clear-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ confirm: 'HAPUS-SEMUA-TOKEN' }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`${data.deleted ?? n} token dihapus`, 'success')
        setChecks({})
        apply(data)
      } else {
        addToast(data.error || 'Gagal menghapus semua token', 'error')
      }
    } catch {
      addToast('Gagal menghapus semua token', 'error')
    } finally {
      setClearingAll(false)
    }
  }

  const handleClearRejected = async () => {
    if (!token || clearingRejected) return
    const n = tokens.filter((t) => t.status === 'rejected').length
    if (n === 0) { addToast('Tidak ada token ditolak', 'info'); return }
    if (!window.confirm(`Hapus ${n} token yang ditolak permanen?`)) return
    setClearingRejected(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool/clear-rejected', { method: 'POST', headers: auth() })
      const data = await res.json()
      if (res.ok) {
        addToast(`${data.deleted ?? n} token ditolak dihapus`, 'success')
        setChecks({})
        apply(data)
      } else {
        addToast(data.error || 'Gagal menghapus token ditolak', 'error')
      }
    } catch {
      addToast('Gagal menghapus token ditolak', 'error')
    } finally {
      setClearingRejected(false)
    }
  }

  const handleAdd = async () => {
    if (!token || saving || !bulk.trim()) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ tokens: bulk, label: label.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`+${data.added ?? 0} token ditambahkan (duplikat ${data.skipped ?? 0}, invalid ${data.invalid ?? 0})`, 'success')
        setBulk('')
        setLabel('')
        apply(data)
      } else {
        addToast(data.error || 'Gagal menambah token', 'error')
      }
    } catch {
      addToast('Gagal menambah token', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (t: RhPoolTokenView) => {
    if (!token || deletingId !== null) return
    if (!window.confirm(`Hapus token "${t.label}" dari pool? Generate tidak lagi diarahkan ke token ini.`)) return
    setDeletingId(t.id)
    try {
      const res = await fetch(`/api/admin/runninghub/pool/${t.id}`, { method: 'DELETE', headers: auth() })
      const data = await res.json()
      if (res.ok) {
        addToast(`Token "${t.label}" dihapus`, 'success')
        apply(data)
        setChecks((prev) => { const n = { ...prev }; delete n[t.id]; return n })
      } else {
        addToast(data.error || 'Gagal menghapus token', 'error')
      }
    } catch {
      addToast('Gagal menghapus token', 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const handleCheck = async (id: number) => {
    if (!token || checkingId !== null) return
    setCheckingId(id)
    try {
      const res = await fetch(`/api/admin/runninghub/pool/${id}/check`, { method: 'POST', headers: auth() })
      const data = await res.json()
      if (res.ok && data.check) {
        setChecks((prev) => ({ ...prev, [id]: rhPoolCheckView(data.check) }))
        apply(data)
      } else {
        addToast(data.error || 'Gagal memeriksa token', 'error')
      }
    } catch {
      addToast('Gagal memeriksa token', 'error')
    } finally {
      setCheckingId(null)
    }
  }

  const handleCheckAll = async () => {
    if (!token || checkingAll) return
    setCheckAllStarting(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool/check-all', { method: 'POST', headers: auth() })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        addToast(data.error || 'Gagal memulai Cek Semua', 'error')
        return
      }
      apply(data)
      const progress = (data.progress ?? data.checkProgress) as RhCheckAllProgressView | undefined
      if (progress && !progress.running) {
        checkAllToastRef.current = String(progress.startedAt ?? progress.finishedAt ?? '')
        addToast(
          `${progress.checked}/${progress.total} token diperiksa · ${progress.ok} valid · ${progress.failed} gagal${progress.cached ? ` · ${progress.cached} dari cache` : ''}`,
          progress.failed > 0 ? 'warning' : 'success',
        )
        void fetchPool(true)
      } else if (progress) {
        addToast(
          data.alreadyRunning
            ? 'Cek Semua sudah berjalan — menampilkan progresnya'
            : `Cek Semua dimulai untuk ${progress.total} token${formatEtaPool(progress.etaMs) ? ` — estimasi selesai ${formatEtaPool(progress.etaMs)}` : ''}`,
          'info',
        )
      } else if (data.results) {
        // Respons lama (sinkron) selama server belum beralih ke job latar.
        const results = data.results as Record<string, { ok: boolean; message: string }>
        setChecks((prev) => {
          const next = { ...prev }
          for (const key of Object.keys(results)) {
            const r = results[key]
            next[Number(key)] = { ok: r.ok, transient: !r.ok, text: r.ok ? 'Token diterima' : 'Cek gagal', detail: r.message }
          }
          return next
        })
        addToast(`${data.checked ?? Object.keys(results).length} token diperiksa`, 'success')
      }
    } catch {
      addToast('Gagal memulai Cek Semua', 'error')
    } finally {
      setCheckAllStarting(false)
    }
  }

  const handleClaimAll = async () => {
    if (!token || claimingAll) return
    setClaimingAll(true)
    try {
      const res = await fetch('/api/admin/runninghub/pool/claim-all', { method: 'POST', headers: auth() })
      const data = await res.json()
      if (!res.ok) {
        addToast(data.error || 'Gagal mengklaim poin', 'error')
        return
      }
      apply(data)
      // Klaim pool berjalan di latar belakang server (jeda 2 detik/token → bisa
      // puluhan menit). Pantau sampai selesai, batas poll mengikuti jumlah token.
      let progress = (data.claimProgress || null) as RhClaimProgress | null
      const maxPolls = Math.ceil(((progress?.total || 0) * 4 + 300) / 2)
      for (let i = 0; i < maxPolls && progress?.running; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const poll = await fetch('/api/admin/runninghub/pool', { headers: auth() })
        if (!poll.ok) continue
        const fresh = await poll.json()
        apply(fresh)
        progress = (fresh.claimProgress || null) as RhClaimProgress | null
      }
      if (!progress || progress.total === 0) {
        addToast('Tidak ada token JWT yang perlu diklaim hari ini (sudah diklaim / bukan JWT).', 'info')
      } else {
        addToast(
          `Klaim poin: ${progress.claimed} baru, ${progress.already} sudah, ${progress.failed} gagal`,
          progress.failed > 0 ? 'warning' : 'success',
        )
      }
    } catch {
      addToast('Gagal mengklaim poin', 'error')
    } finally {
      setClaimingAll(false)
    }
  }

  const handleSaveLabel = async (id: number) => {
    if (!token || savingLabelId !== null) return
    setSavingLabelId(id)
    try {
      const res = await fetch(`/api/admin/runninghub/pool/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ label: editLabel.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        apply(data)
        setEditingId(null)
        addToast('Label disimpan', 'success')
      } else {
        addToast(data.error || 'Gagal menyimpan label', 'error')
      }
    } catch {
      addToast('Gagal menyimpan label', 'error')
    } finally {
      setSavingLabelId(null)
    }
  }

  const fmtPts = (n: number) => String(Math.round(n * 100) / 100)
  const cekLalu = (ms: number) => {
    const menit = Math.max(0, Math.floor((Date.now() - ms) / 60000))
    if (menit < 1) return 'baru saja'
    if (menit < 60) return `${menit} mnt lalu`
    const jam = Math.floor(menit / 60)
    return jam < 24 ? `${jam} jam lalu` : `${Math.floor(jam / 24)} hari lalu`
  }
  const busy = checkingId !== null || checkingAll || claimingAll || deletingId !== null
  const jwtCount = tokens.filter((t) => t.kind === 'jwt' && t.status !== 'rejected').length

  const statusBadge = (t: RhPoolTokenView) => {
    if (t.status === 'rejected') {
      return <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-400">Ditolak</span>
    }
    if (t.status === 'cooldown' && t.cooldown_until > Date.now()) {
      const mins = Math.max(1, Math.ceil((t.cooldown_until - Date.now()) / 60000))
      return <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-400">Cooldown {mins}m</span>
    }
    return <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-400">Aktif</span>
  }

  const checkBanner = (id: number) => {
    const hasil = checks[id]
    if (!hasil) return null
    return (
      <div
        className={`mt-2 rounded-lg border px-3 py-1.5 text-[11px] leading-relaxed ${
          hasil.ok
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : hasil.transient
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300'
        }`}
      >
        <span className="font-medium">{hasil.text}</span>
        {hasil.detail && <span className="ml-2 opacity-80">{hasil.detail}</span>}
      </div>
    )
  }

  return (
    <Section
      title="Token Master RunningHub"
      sub="Pool token operator — auto-rotate. Member top up saldo lalu generate tanpa token sendiri"
    >
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5">
            Total <b className="text-foreground">{summary?.total ?? 0}</b>/{summary?.max ?? 100}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-400">
            <CheckCircle className="h-3 w-3" /> Siap pakai {summary?.usable ?? 0}
          </span>
          {(summary?.cooldown ?? 0) > 0 && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-amber-400">Cooldown {summary?.cooldown}</span>
          )}
          {(summary?.rejected ?? 0) > 0 && (
            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-red-400">Ditolak {summary?.rejected}</span>
          )}
          <span className={`rounded-full border px-2.5 py-0.5 ${summary?.envConfigured ? 'border-sky-500/30 bg-sky-500/10 text-sky-400' : 'border-border bg-card text-muted-foreground'}`}>
            Token .env {summary?.envConfigured ? 'aktif' : 'tidak ada'}
          </span>
        </div>

        <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
          Relay memilih token sehat secara bergilir (round-robin). Saldo habis / kena rate → cooldown sementara;
          kode invalid → ditolak permanen. Access token (JWT) juga mengklaim hadiah harian +30 poin otomatis
          (cron server, reset UTC+8) — atau klik <b className="text-foreground">Klaim Poin</b> untuk mengklaim sekarang.
          Nilai token tidak pernah ditampilkan lagi dan tidak pernah dikirim ke browser.
        </p>

        {loadError && <LoadErrorBanner message={loadError} onRetry={() => fetchPool()} />}
        {checkProgress && (checkProgress.running || checkProgress.checked > 0) && (
          <div className="mt-3 rounded-lg border border-border bg-card/60 px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">
                {checkProgress.running ? 'Cek Semua berjalan' : 'Cek Semua selesai'}: {checkProgress.checked}/{checkProgress.total} token
              </span>
              <span className="text-emerald-400">{checkProgress.ok} valid</span>
              <span className="text-red-400">{checkProgress.failed} gagal</span>
              {(checkProgress.transient ?? 0) > 0 && <span className="text-amber-400">{checkProgress.transient} sementara (jaringan/rate limit)</span>}
              {(checkProgress.cached ?? 0) > 0 && <span>{checkProgress.cached} dari cache (baru dicek, dilewati)</span>}
              {(checkProgress.rateLimited ?? 0) > 0 && <span className="text-amber-400">{checkProgress.rateLimited} kena rate limit, diantre ulang</span>}
              {checkProgress.running && formatEtaPool(checkProgress.etaMs) && (
                <span>estimasi selesai {formatEtaPool(checkProgress.etaMs)}</span>
              )}
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border/60">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${checkProgress.total > 0 ? Math.round((checkProgress.checked / checkProgress.total) * 100) : 0}%` }}
              />
            </div>
          </div>
        )}
        {loading && tokens.length === 0 ? (
          <div className="mt-3 text-[12px] text-muted-foreground">Memuat pool token…</div>
        ) : tokens.length === 0 && loadError ? null : tokens.length === 0 && !summary?.envConfigured ? (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-300">
            Belum ada token master. Tempel access token / API key RunningHub di bawah supaya member bisa generate memakai saldo.
          </div>
        ) : (
          <>
          {tokens.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <div className="relative min-w-[160px] flex-1">
                <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari label / akun…"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-border bg-card py-1.5 pl-7 pr-2 text-xs"
                />
              </div>
              <span className="flex flex-wrap items-center gap-1">
                {([
                  ['all', 'Semua', tokens.length],
                  ['active', 'Siap', tokens.filter((t) => t.status === 'active').length],
                  ['cooldown', 'Cooldown', tokens.filter((t) => t.status === 'cooldown' && t.cooldown_until > Date.now()).length],
                  ['rejected', 'Ditolak', tokens.filter((t) => t.status === 'rejected').length],
                ] as Array<[typeof statusFilter, string, number]>).map(([id, label, n]) => (
                  <button
                    key={id}
                    onClick={() => setStatusFilter(id)}
                    className={`rounded-full border px-2 py-1 text-[10px] transition-colors ${statusFilter === id ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}
                  >
                    {label} <b className="font-mono">{n}</b>
                  </button>
                ))}
              </span>
              <span className="w-full text-right text-[10px] text-muted-foreground">
                {filteredTokens.length} token · halaman {safePage + 1}/{totalPages}
              </span>
            </div>
          )}
          <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border">
            {summary?.envConfigured && (
              <li className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">Token .env</span>
                  <span className="max-w-full break-all rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-400">RUNNINGHUB_ACCESS_TOKEN</span>
                  <span className="ml-auto">
                    <Button size="sm" variant="outline" onClick={() => handleCheck(0)} disabled={busy}>
                      <Activity className={`h-3.5 w-3.5 mr-1.5 ${checkingId === 0 ? 'animate-pulse' : ''}`} />
                      {checkingId === 0 ? 'Memeriksa...' : 'Cek'}
                    </Button>
                  </span>
                </div>
                {checkBanner(0)}
              </li>
            )}
            {pageTokens.map((t) => (
              <li key={t.id} className="px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {editingId === t.id ? (
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <input
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        maxLength={40}
                        autoFocus
                        disabled={savingLabelId === t.id}
                        className="min-w-0 flex-1 px-2 py-1 rounded-lg border border-border bg-card text-sm"
                      />
                      <Button size="sm" onClick={() => handleSaveLabel(t.id)} disabled={savingLabelId !== null}>{savingLabelId === t.id ? 'Menyimpan…' : 'Simpan'}</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)} disabled={savingLabelId !== null}>Batal</Button>
                    </span>
                  ) : (
                    <span className="text-[12px] font-medium">{t.label}</span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-1.5 py-0.5 text-[9px] text-muted-foreground">
                    {t.kind === 'jwt' ? <Zap className="h-3 w-3" /> : <KeyRound className="h-3 w-3" />}
                    {t.kind === 'jwt' ? 'JWT' : 'Key'}
                  </span>
                  <span className="min-w-0 break-all font-mono text-[10px] text-muted-foreground">{t.account}</span>
                  {statusBadge(t)}
                  <span className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => handleCheck(t.id)} disabled={busy} title="Cek token">
                      <Activity className={`h-3 w-3 mr-1 ${checkingId === t.id ? 'animate-pulse' : ''}`} />
                      {checkingId === t.id ? '...' : 'Cek'}
                    </Button>
                    {editingId !== t.id && (
                      <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => { setEditingId(t.id); setEditLabel(t.label) }} disabled={busy} title="Ubah label">
                        Label
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => handleDelete(t)} disabled={busy} title="Hapus token">
                      <Trash2 className="h-3 w-3 mr-1" />
                      {deletingId === t.id ? '...' : 'Hapus'}
                    </Button>
                  </span>
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                  <span>Poin <b className="text-foreground font-mono">{t.points_balance != null ? fmtPts(t.points_balance) : '—'}</b>{t.points_checked_at && <span className="opacity-70"> · {cekLalu(t.points_checked_at)}</span>}</span>
                  {t.kind === 'jwt' && <span>Klaim <b className="text-foreground">{t.last_claim_day || '—'}</b></span>}
                  {t.last_used_at && <span>Dipakai {cekLalu(t.last_used_at)}</span>}
                </div>
                {t.last_error && (
                  <div className="mt-0.5 truncate text-[10px] text-red-400/90" title={t.last_error}>{t.last_error}</div>
                )}
                {checkBanner(t.id)}
              </li>
            ))}
          </ul>
          </>
        )}
        {totalPages > 1 && (
          <div className="mt-2 flex items-center justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
              Sebelumnya
            </Button>
            <span className="text-[11px] text-muted-foreground">{safePage + 1} / {totalPages}</span>
            <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={safePage >= totalPages - 1}>
              Berikutnya
            </Button>
          </div>
        )}

        <div className="mt-4 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12px] font-medium">Tambah token (bulk)</div>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="!py-1.5 !text-[11px]" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1.5" />
                Upload file (.txt)
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,.log,text/plain"
                className="hidden"
                onChange={handleBulkFile}
              />
            </div>
          </div>
          <textarea
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
            placeholder={'Tempel banyak token sekaligus — satu per baris, atau dipisah koma/titik koma.\nAccess token (JWT eyJ…) untuk poin + klaim harian, atau API key (32 hex) untuk generate openapi.'}
            rows={4}
            autoComplete="off"
            spellCheck={false}
            className="mt-2 w-full px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono resize-y"
          />
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label batch (opsional, mis. Akun operator A)"
            autoComplete="off"
            maxLength={40}
            className="mt-2 w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={handleAdd} disabled={saving || !bulk.trim()}>
              <Zap className={`h-4 w-4 mr-2 ${saving ? 'animate-pulse' : ''}`} />
              {saving ? 'Menyimpan...' : 'Tambah Token'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleCheckAll} disabled={busy || (tokens.length === 0 && !summary?.envConfigured)}>
              <Activity className={`h-4 w-4 mr-2 ${checkingAll ? 'animate-pulse' : ''}`} />
              {checkAllStarting ? 'Memulai…' : checkingAll ? `Memeriksa ${checkProgress?.checked ?? 0}/${checkProgress?.total ?? 0}...` : 'Cek Semua'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleClaimAll} disabled={busy || jwtCount === 0}>
              <Gift className={`h-4 w-4 mr-2 ${claimingAll ? 'animate-pulse' : ''}`} />
              {claimingAll ? 'Mengklaim poin...' : `Klaim Poin (${jwtCount})`}
            </Button>
            <Button size="sm" variant="outline" onClick={() => fetchPool()} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-pulse' : ''}`} />
              Muat Ulang
            </Button>
            <Button size="sm" variant="outline" onClick={handleClearRejected} disabled={busy || clearingRejected || tokens.filter((t) => t.status === 'rejected').length === 0}>
              <Trash2 className={`h-4 w-4 mr-2 ${clearingRejected ? 'animate-pulse' : ''}`} />
              {clearingRejected ? 'Menghapus...' : `Hapus Ditolak (${tokens.filter((t) => t.status === 'rejected').length})`}
            </Button>
            <Button
              size="sm"
              onClick={handleClearAll}
              disabled={clearingAll || tokens.length === 0}
              className="bg-red-600 text-white hover:bg-red-700 border-transparent"
            >
              <Trash2 className={`h-4 w-4 mr-2 ${clearingAll ? 'animate-pulse' : ''}`} />
              {clearingAll ? 'Menghapus semua...' : `Hapus Semua (${tokens.length})`}
            </Button>
          </div>
          {claimProgress && (claimProgress.running || claimProgress.processed > 0) && (() => {
            const p = claimProgress
            const pct = p.total > 0 ? Math.min(100, Math.round((p.processed / p.total) * 100)) : 0
            const sisa = p.etaMs >= 60000 ? `${Math.max(1, Math.ceil(p.etaMs / 60000))} mnt` : `${Math.max(1, Math.round(p.etaMs / 1000))} dtk`
            return (
              <div className="mt-2 rounded-lg border border-border/60 bg-card p-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span>{p.running ? 'Mengklaim poin…' : 'Klaim terakhir selesai'}</span>
                  <span className="font-mono">{p.processed}/{p.total} token</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className={`h-full transition-all ${p.running ? 'bg-primary' : 'bg-primary/50'}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                  <span>klaim {p.claimed}</span>
                  <span>sudah {p.already}</span>
                  <span className={p.failed > 0 ? 'text-red-500' : ''}>gagal {p.failed}</span>
                  {p.skipped > 0 && <span>dilewati {p.skipped}</span>}
                  {p.running && <span>sisa ± {sisa}</span>}
                </div>
              </div>
            )
          })()}
          <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
            Duplikat dan token kedaluwarsa otomatis dilewati. Maksimal {summary?.max ?? 1000} token. Klaim poin
            berjalan di latar belakang server (±2–4 detik per token — 1.000 token ± 40–70 menit), tahan restart:
            daftar "Klaim" tetap utuh walau halaman ditutup. Token yang ditolak permanen (invalid/dicabut) tidak
            dipakai lagi sampai dihapus dan diganti baru.
          </div>
        </div>
      </div>
    </Section>
  )
}

// ─── Pool token master Kie AI ───────────────────────────────────────────────
// Meniru pool RunningHub, TANPA klaim harian: Kie AI tidak punya klaim poin.
// Snapshot kredit per token (credit_balance) menggantikan snapshot poin.

interface KiePoolSummaryView {
  total: number
  usable: number
  active: number
  cooldown: number
  rejected: number
  envConfigured: boolean
  max: number
  byKind?: {
    key: { total: number; usable: number; rejected: number }
    web: { total: number; usable: number; rejected: number }
  }
}

interface KiePoolTokenView {
  id: number
  label: string
  kind: 'key' | 'web'
  account: string
  status: 'active' | 'cooldown' | 'rejected'
  cooldown_until: number
  last_error: string
  last_used_at: number | null
  credit_balance: number | null
  credit_checked_at: number | null
}

interface KieCheckView {
  ok: boolean
  transient?: boolean
  text: string
  detail?: string
}

interface KieCheckAllProgressView {
  running: boolean
  total: number
  checked: number
  ok: number
  failed: number
  transient: number
  cached: number
  networkFailures: number
  rateLimited?: number
  probed?: number
  etaMs?: number | null
  estimatedFinishAt?: number | null
  startedAt: number | null
  finishedAt: number | null
  results: Record<string, { ok: boolean; message: string; transient?: boolean; rejected?: boolean; cached?: boolean }>
}

function kiePoolCheckView(check: { ok: boolean; rejected: boolean; message: string }): KieCheckView {
  if (check.ok) return { ok: true, text: 'Token diterima', detail: check.message }
  if (check.rejected) return { ok: false, text: 'Token ditolak permanen', detail: check.message }
  return { ok: false, transient: true, text: 'Cek gagal sementara', detail: check.message }
}

function formatEtaKie(etaMs: number | null | undefined): string | null {
  if (etaMs === null || etaMs === undefined) return null
  const dtk = Math.max(1, Math.round(etaMs / 1000))
  if (dtk < 60) return `±${dtk} dtk lagi`
  const mnt = Math.floor(dtk / 60)
  const sisa = dtk % 60
  return sisa ? `±${mnt} mnt ${sisa} dtk lagi` : `±${mnt} mnt lagi`
}

function KiePoolSection({
  token,
  addToast,
}: {
  token: string | null
  addToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}) {
  const [summary, setSummary] = useState<KiePoolSummaryView | null>(null)
  const [tokens, setTokens] = useState<KiePoolTokenView[]>([])
  const [bulk, setBulk] = useState('')
  const [bulkKind, setBulkKind] = useState<'key' | 'web'>('key')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [checkingId, setCheckingId] = useState<number | null>(null)
  const [checkProgress, setCheckProgress] = useState<KieCheckAllProgressView | null>(null)
  const [checkAllStarting, setCheckAllStarting] = useState(false)
  const checkingAll = checkAllStarting || !!checkProgress?.running
  const checkAllToastRef = useRef<number | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [savingLabelId, setSavingLabelId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [checks, setChecks] = useState<Record<number, KieCheckView>>({})
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'cooldown' | 'rejected'>('all')
  const [page, setPage] = useState(0)
  const [clearingAll, setClearingAll] = useState(false)
  const [clearingRejected, setClearingRejected] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const auth = useCallback(() => ({ Authorization: `Bearer ${token}` }), [token])

  const applyProgress = useCallback((progress: KieCheckAllProgressView | null | undefined) => {
    if (!progress) return
    setCheckProgress(progress)
    const results = progress.results || {}
    if (Object.keys(results).length > 0) {
      setChecks((prev) => {
        const next = { ...prev }
        for (const key of Object.keys(results)) {
          const r = results[key]
          next[Number(key)] = {
            ok: r.ok,
            transient: !!r.transient,
            text: r.ok ? 'Token diterima' : r.rejected ? 'Token ditolak permanen' : r.transient ? 'Cek gagal sementara' : 'Cek gagal',
            detail: r.message,
          }
        }
        return next
      })
    }
  }, [])

  const apply = (data: any) => {
    if (data.summary || Array.isArray(data.tokens)) setLoadError(null)
    if (data.summary) setSummary(data.summary as KiePoolSummaryView)
    if (Array.isArray(data.tokens)) setTokens(data.tokens as KiePoolTokenView[])
    if (data.checkProgress) applyProgress(data.checkProgress as KieCheckAllProgressView)
  }

  const fetchPool = useCallback(async () => {
    if (!token) { setLoading(false); setLoadError('Pool token Kie AI gagal dimuat: sesi login tidak tersedia.'); return }
    setLoading(true)
    try {
      const res = await fetch('/api/admin/kie/pool', { headers: auth() })
      if (!res.ok) { setLoadError(`Pool token Kie AI gagal dimuat (HTTP ${res.status}).`); return }
      apply(await res.json())
      setLoadError(null)
    } catch { setLoadError('Pool token Kie AI gagal dimuat — periksa koneksi lalu muat ulang.') } finally {
      setLoading(false)
    }
  }, [token, auth])

  useEffect(() => { fetchPool() }, [fetchPool])

  // Cek Semua berjalan sebagai job latar di server: poll progresnya dan
  // tampilkan hasil parsial per token begitu selesai, tanpa menunggu
  // seluruh pool (ratusan token) dalam satu request.
  useEffect(() => {
    if (!token || !checkProgress?.running) return
    let berhenti = false
    const poll = async () => {
      try {
        const res = await fetch('/api/admin/kie/pool/check-all', { headers: auth() })
        if (!res.ok || berhenti) return
        const data = await res.json()
        apply(data)
        const progress = data.checkProgress as KieCheckAllProgressView | undefined
        if (progress && !progress.running && progress.startedAt && checkAllToastRef.current !== progress.startedAt) {
          checkAllToastRef.current = progress.startedAt
          addToast(
            `${progress.checked}/${progress.total} token diperiksa · ${progress.ok} valid · ${progress.failed} gagal${progress.cached ? ` · ${progress.cached} dari cache` : ''}`,
            progress.failed > 0 ? 'warning' : 'success',
          )
        }
      } catch { /* job server tetap jalan; poll berikutnya mencoba lagi */ }
    }
    const timer = window.setInterval(poll, 1000)
    void poll()
    return () => { berhenti = true; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, checkProgress?.running, checkProgress?.startedAt])

  const PAGE_SIZE = 25
  const q = query.trim().toLowerCase()
  const filteredTokens = tokens.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false
    if (!q) return true
    return [t.label, t.account, t.kind === 'web' ? 'web auth cookie' : 'api key']
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
  const totalPages = Math.max(1, Math.ceil(filteredTokens.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageTokens = filteredTokens.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)

  useEffect(() => { setPage(0) }, [query, statusFilter])

  const handleBulkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.currentTarget.value = ''
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      addToast('File terlalu besar (maks 10 MB)', 'warning')
      return
    }
    try {
      const text = await file.text()
      setBulk((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text))
      addToast(`Isi "${file.name}" dimuat ke kolom — cek lalu klik Tambah Token`, 'info')
    } catch {
      addToast('Gagal membaca file', 'error')
    }
  }

  const handleClearAll = async () => {
    if (!token || clearingAll) return
    const n = tokens.length
    if (n === 0) { addToast('Pool sudah kosong', 'info'); return }
    if (!window.confirm(`Hapus SEMUA ${n} token dari pool?`)) return
    if (!window.confirm('Konfirmasi terakhir: semua token dihapus permanen dan tidak bisa dikembalikan. Lanjutkan?')) return
    setClearingAll(true)
    try {
      const res = await fetch('/api/admin/kie/pool/clear-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ confirm: 'HAPUS-SEMUA-TOKEN' }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`${data.deleted ?? n} token dihapus`, 'success')
        setChecks({})
        apply(data)
      } else {
        addToast(data.error || 'Gagal menghapus semua token', 'error')
      }
    } catch {
      addToast('Gagal menghapus semua token', 'error')
    } finally {
      setClearingAll(false)
    }
  }

  const handleClearRejected = async () => {
    if (!token || clearingRejected) return
    const n = tokens.filter((t) => t.status === 'rejected').length
    if (n === 0) { addToast('Tidak ada token ditolak', 'info'); return }
    if (!window.confirm(`Hapus ${n} token yang ditolak permanen?`)) return
    setClearingRejected(true)
    try {
      const res = await fetch('/api/admin/kie/pool/clear-rejected', { method: 'POST', headers: auth() })
      const data = await res.json()
      if (res.ok) {
        addToast(`${data.deleted ?? n} token ditolak dihapus`, 'success')
        setChecks({})
        apply(data)
      } else {
        addToast(data.error || 'Gagal menghapus token ditolak', 'error')
      }
    } catch {
      addToast('Gagal menghapus token ditolak', 'error')
    } finally {
      setClearingRejected(false)
    }
  }

  const handleAdd = async () => {
    if (!token || saving || !bulk.trim()) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/kie/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ tokens: bulk, label: label.trim(), kind: bulkKind }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(`+${data.added ?? 0} token ditambahkan${data.converted ? `, ${data.converted} di-convert ke ${bulkKind === 'web' ? 'web auth' : 'API key'}` : ''} (duplikat ${data.skipped ?? 0}, invalid ${data.invalid ?? 0})`, 'success')
        setBulk('')
        setLabel('')
        apply(data)
      } else {
        addToast(data.error || 'Gagal menambah token', 'error')
      }
    } catch {
      addToast('Gagal menambah token', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (t: KiePoolTokenView) => {
    if (!token || deletingId !== null) return
    if (!window.confirm(`Hapus token "${t.label}" dari pool? Generate tidak lagi diarahkan ke token ini.`)) return
    setDeletingId(t.id)
    try {
      const res = await fetch(`/api/admin/kie/pool/${t.id}`, { method: 'DELETE', headers: auth() })
      const data = await res.json()
      if (res.ok) {
        addToast(`Token "${t.label}" dihapus`, 'success')
        apply(data)
        setChecks((prev) => { const n = { ...prev }; delete n[t.id]; return n })
      } else {
        addToast(data.error || 'Gagal menghapus token', 'error')
      }
    } catch {
      addToast('Gagal menghapus token', 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const handleCheck = async (id: number) => {
    if (!token || checkingId !== null) return
    setCheckingId(id)
    try {
      const res = await fetch(`/api/admin/kie/pool/${id}/check`, { method: 'POST', headers: auth() })
      const data = await res.json()
      if (res.ok && data.check) {
        setChecks((prev) => ({ ...prev, [id]: kiePoolCheckView(data.check) }))
        apply(data)
      } else {
        addToast(data.error || 'Gagal memeriksa token', 'error')
      }
    } catch {
      addToast('Gagal memeriksa token', 'error')
    } finally {
      setCheckingId(null)
    }
  }

  const handleCheckAll = async () => {
    if (!token || checkingAll) return
    setCheckAllStarting(true)
    try {
      const res = await fetch('/api/admin/kie/pool/check-all', { method: 'POST', headers: auth() })
      const data = await res.json()
      if (res.ok) {
        apply(data)
        const progress = data.checkProgress as KieCheckAllProgressView | undefined
        if (progress && !progress.running) {
          checkAllToastRef.current = progress.startedAt
          addToast(
            `${progress.checked}/${progress.total} token diperiksa · ${progress.ok} valid · ${progress.failed} gagal${progress.cached ? ` · ${progress.cached} dari cache` : ''}`,
            progress.failed > 0 ? 'warning' : 'success',
          )
        } else {
          addToast(
            data.alreadyRunning
              ? 'Cek Semua sudah berjalan — menampilkan progresnya'
              : `Cek Semua dimulai untuk ${progress?.total ?? tokens.length} token${formatEtaKie(progress?.etaMs) ? ` — estimasi selesai ${formatEtaKie(progress?.etaMs)}` : ''} — token bermasalah dicek duluan`,
            'info',
          )
        }
      } else {
        addToast(data.error || 'Gagal memulai Cek Semua', 'error')
      }
    } catch {
      addToast('Gagal memulai Cek Semua', 'error')
    } finally {
      setCheckAllStarting(false)
    }
  }

  const handleSaveLabel = async (id: number) => {
    if (!token || savingLabelId !== null) return
    setSavingLabelId(id)
    try {
      const res = await fetch(`/api/admin/kie/pool/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ label: editLabel.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        apply(data)
        setEditingId(null)
        addToast('Label disimpan', 'success')
      } else {
        addToast(data.error || 'Gagal menyimpan label', 'error')
      }
    } catch {
      addToast('Gagal menyimpan label', 'error')
    } finally {
      setSavingLabelId(null)
    }
  }

  const fmtKredit = (n: number) => String(Math.round(n * 100) / 100)
  const cekLalu = (ms: number) => {
    const menit = Math.max(0, Math.floor((Date.now() - ms) / 60000))
    if (menit < 1) return 'baru saja'
    if (menit < 60) return `${menit} mnt lalu`
    const jam = Math.floor(menit / 60)
    return jam < 24 ? `${jam} jam lalu` : `${Math.floor(jam / 24)} hari lalu`
  }
  const busy = checkingId !== null || checkingAll || deletingId !== null

  const statusBadge = (t: KiePoolTokenView) => {
    if (t.status === 'rejected') {
      return <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-400">Ditolak</span>
    }
    if (t.status === 'cooldown' && t.cooldown_until > Date.now()) {
      const mins = Math.max(1, Math.ceil((t.cooldown_until - Date.now()) / 60000))
      return <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-400">Cooldown {mins}m</span>
    }
    return <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-400">Aktif</span>
  }

  const checkBanner = (id: number) => {
    const hasil = checks[id]
    if (!hasil) return null
    return (
      <div
        className={`mt-2 rounded-lg border px-3 py-1.5 text-[11px] leading-relaxed ${
          hasil.ok
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : hasil.transient
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300'
        }`}
      >
        <span className="font-medium">{hasil.text}</span>
        {hasil.detail && <span className="ml-2 opacity-80">{hasil.detail}</span>}
      </div>
    )
  }

  return (
    <Section
      title="Token Master Kie AI"
      sub="Pool token operator — auto-rotate. Member top up saldo Kie AI lalu generate Motion Control tanpa token sendiri"
    >
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5">
            Total <b className="text-foreground">{summary?.total ?? 0}</b>/{summary?.max ?? 100}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-400">
            <CheckCircle className="h-3 w-3" /> Siap pakai {summary?.usable ?? 0}
          </span>
          {(summary?.cooldown ?? 0) > 0 && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-amber-400">Cooldown {summary?.cooldown}</span>
          )}
          {(summary?.rejected ?? 0) > 0 && (
            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-red-400">Ditolak {summary?.rejected}</span>
          )}
          <span className={`rounded-full border px-2.5 py-0.5 ${summary?.envConfigured ? 'border-sky-500/30 bg-sky-500/10 text-sky-400' : 'border-border bg-card text-muted-foreground'}`}>
            Token .env {summary?.envConfigured ? 'aktif' : 'tidak ada'}
          </span>
          {summary?.byKind && (
            <>
              <span className="rounded-full border border-border bg-card px-2.5 py-0.5">
                API key <b className="text-foreground">{summary.byKind.key.usable}</b>/{summary.byKind.key.total} siap
              </span>
              <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-violet-400">
                Web auth <b>{summary.byKind.web.usable}</b>/{summary.byKind.web.total} siap
              </span>
            </>
          )}
        </div>

        <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
          Relay memilih token sehat secara bergilir (round-robin). Kredit habis / kena rate → cooldown sementara;
          token invalid → ditolak permanen. Nilai token tidak pernah ditampilkan lagi dan tidak pernah dikirim ke browser.
        </p>

        {loadError && <LoadErrorBanner message={loadError} onRetry={() => fetchPool()} />}
        {checkProgress && (checkProgress.running || checkProgress.checked > 0) && (
          <div className="mt-3 rounded-lg border border-border bg-card/60 px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">
                {checkProgress.running ? 'Cek Semua berjalan' : 'Cek Semua selesai'}: {checkProgress.checked}/{checkProgress.total} token
              </span>
              <span className="text-emerald-400">{checkProgress.ok} valid</span>
              <span className="text-red-400">{checkProgress.failed} gagal</span>
              {checkProgress.transient > 0 && <span className="text-amber-400">{checkProgress.transient} sementara (jaringan/rate limit)</span>}
              {checkProgress.cached > 0 && <span>{checkProgress.cached} dari cache (baru dicek, dilewati)</span>}
              {(checkProgress.rateLimited ?? 0) > 0 && <span className="text-amber-400">{checkProgress.rateLimited} kena rate limit, diantre ulang</span>}
              {checkProgress.running && formatEtaKie(checkProgress.etaMs) && (
                <span>estimasi selesai {formatEtaKie(checkProgress.etaMs)}</span>
              )}
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border/60">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${checkProgress.total > 0 ? Math.round((checkProgress.checked / checkProgress.total) * 100) : 0}%` }}
              />
            </div>
          </div>
        )}

        {loading && tokens.length === 0 ? (
          <div className="mt-3 text-[12px] text-muted-foreground">Memuat pool token…</div>
        ) : tokens.length === 0 && loadError ? null : tokens.length === 0 && !summary?.envConfigured ? (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-300">
            Belum ada token master. Tempel API key Kie AI di bawah supaya member bisa generate memakai saldo.
          </div>
        ) : (
          <>
          {tokens.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <div className="relative min-w-[160px] flex-1">
                <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari label / akun…"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-border bg-card py-1.5 pl-7 pr-2 text-xs"
                />
              </div>
              <span className="flex flex-wrap items-center gap-1">
                {([
                  ['all', 'Semua', tokens.length],
                  ['active', 'Siap', tokens.filter((t) => t.status === 'active').length],
                  ['cooldown', 'Cooldown', tokens.filter((t) => t.status === 'cooldown' && t.cooldown_until > Date.now()).length],
                  ['rejected', 'Ditolak', tokens.filter((t) => t.status === 'rejected').length],
                ] as Array<[typeof statusFilter, string, number]>).map(([id, label, n]) => (
                  <button
                    key={id}
                    onClick={() => setStatusFilter(id)}
                    className={`rounded-full border px-2 py-1 text-[10px] transition-colors ${statusFilter === id ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}
                  >
                    {label} <b className="font-mono">{n}</b>
                  </button>
                ))}
              </span>
              <span className="w-full text-right text-[10px] text-muted-foreground">
                {filteredTokens.length} token · halaman {safePage + 1}/{totalPages}
              </span>
            </div>
          )}
          <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border">
            {summary?.envConfigured && (
              <li className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">Token .env</span>
                  <span className="max-w-full break-all rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-400">KIE_MASTER_API_KEY</span>
                  <span className="ml-auto">
                    <Button size="sm" variant="outline" onClick={() => handleCheck(0)} disabled={busy}>
                      <Activity className={`h-3.5 w-3.5 mr-1.5 ${checkingId === 0 ? 'animate-pulse' : ''}`} />
                      {checkingId === 0 ? 'Memeriksa...' : 'Cek'}
                    </Button>
                  </span>
                </div>
                {checkBanner(0)}
              </li>
            )}
            {pageTokens.map((t) => (
              <li key={t.id} className="px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {editingId === t.id ? (
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <input
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        maxLength={40}
                        autoFocus
                        disabled={savingLabelId === t.id}
                        className="min-w-0 flex-1 px-2 py-1 rounded-lg border border-border bg-card text-sm"
                      />
                      <Button size="sm" onClick={() => handleSaveLabel(t.id)} disabled={savingLabelId !== null}>{savingLabelId === t.id ? 'Menyimpan…' : 'Simpan'}</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)} disabled={savingLabelId !== null}>Batal</Button>
                    </span>
                  ) : (
                    <span className="text-[12px] font-medium">{t.label}</span>
                  )}
                  {t.kind === 'web' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[9px] text-violet-400">
                      <KeyRound className="h-3 w-3" />
                      Web auth
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-1.5 py-0.5 text-[9px] text-muted-foreground">
                      <KeyRound className="h-3 w-3" />
                      API key
                    </span>
                  )}
                  <span className="min-w-0 break-all font-mono text-[10px] text-muted-foreground">{t.account}</span>
                  {statusBadge(t)}
                  <span className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => handleCheck(t.id)} disabled={busy} title="Cek token">
                      <Activity className={`h-3 w-3 mr-1 ${checkingId === t.id ? 'animate-pulse' : ''}`} />
                      {checkingId === t.id ? '...' : 'Cek'}
                    </Button>
                    {editingId !== t.id && (
                      <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => { setEditingId(t.id); setEditLabel(t.label) }} disabled={busy} title="Ubah label">
                        Label
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="!px-2 !py-1 !text-[10px]" onClick={() => handleDelete(t)} disabled={busy} title="Hapus token">
                      <Trash2 className="h-3 w-3 mr-1" />
                      {deletingId === t.id ? '...' : 'Hapus'}
                    </Button>
                  </span>
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                  <span>Kredit <b className="text-foreground font-mono">{t.credit_balance != null ? fmtKredit(t.credit_balance) : '—'}</b>{t.credit_checked_at && <span className="opacity-70"> · {cekLalu(t.credit_checked_at)}</span>}</span>
                  {t.last_used_at && <span>Dipakai {cekLalu(t.last_used_at)}</span>}
                </div>
                {t.last_error && (
                  <div className="mt-0.5 truncate text-[10px] text-red-400/90" title={t.last_error}>{t.last_error}</div>
                )}
                {checkBanner(t.id)}
              </li>
            ))}
          </ul>
          </>
        )}
        {totalPages > 1 && (
          <div className="mt-2 flex items-center justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
              Sebelumnya
            </Button>
            <span className="text-[11px] text-muted-foreground">{safePage + 1} / {totalPages}</span>
            <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={safePage >= totalPages - 1}>
              Berikutnya
            </Button>
          </div>
        )}

        <div className="mt-4 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12px] font-medium">Tambah token (bulk)</div>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="!py-1.5 !text-[11px]" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1.5" />
                Upload file (.txt)
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,.log,text/plain"
                className="hidden"
                onChange={handleBulkFile}
              />
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {([
              ['key', 'API key'],
              ['web', 'Web auth (cookie login kie.ai)'],
            ] as Array<['key' | 'web', string]>).map(([id, labelKind]) => (
              <button
                key={id}
                type="button"
                onClick={() => setBulkKind(id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${bulkKind === id ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}
              >
                {labelKind}
              </button>
            ))}
            <span className="text-[11px] text-muted-foreground">
              {bulkKind === 'web'
                ? 'Nilai cookie authorization (UUID) dari login kie.ai. Token lama yang sama di-convert ke web auth dan diaktifkan lagi.'
                : 'API key resmi Kie AI (Bearer).'}
            </span>
          </div>
          <textarea
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
            placeholder={bulkKind === 'web'
              ? 'Tempel token web auth sekaligus — satu UUID cookie authorization per baris.\nSesi kedaluwarsa = login ulang di kie.ai, lalu tambahkan ulang tokennya di sini.'
              : 'Tempel banyak token sekaligus — satu per baris, atau dipisah koma/titik koma.\nAPI key Kie AI (api.kie.ai) — satu token per baris.'}
            rows={4}
            autoComplete="off"
            spellCheck={false}
            className="mt-2 w-full px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono resize-y"
          />
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label batch (opsional, mis. Akun operator A)"
            autoComplete="off"
            maxLength={40}
            className="mt-2 w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={handleAdd} disabled={saving || !bulk.trim()}>
              <Zap className={`h-4 w-4 mr-2 ${saving ? 'animate-pulse' : ''}`} />
              {saving ? 'Menyimpan...' : 'Tambah Token'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleCheckAll} disabled={busy || (tokens.length === 0 && !summary?.envConfigured)}>
              <Activity className={`h-4 w-4 mr-2 ${checkingAll ? 'animate-pulse' : ''}`} />
              {checkAllStarting ? 'Memulai…' : checkingAll ? `Memeriksa ${checkProgress?.checked ?? 0}/${checkProgress?.total ?? 0}...` : 'Cek Semua'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => fetchPool()} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-pulse' : ''}`} />
              Muat Ulang
            </Button>
            <Button size="sm" variant="outline" onClick={handleClearRejected} disabled={busy || clearingRejected || tokens.filter((t) => t.status === 'rejected').length === 0}>
              <Trash2 className={`h-4 w-4 mr-2 ${clearingRejected ? 'animate-pulse' : ''}`} />
              {clearingRejected ? 'Menghapus...' : `Hapus Ditolak (${tokens.filter((t) => t.status === 'rejected').length})`}
            </Button>
            <Button
              size="sm"
              onClick={handleClearAll}
              disabled={clearingAll || tokens.length === 0}
              className="bg-red-600 text-white hover:bg-red-700 border-transparent"
            >
              <Trash2 className={`h-4 w-4 mr-2 ${clearingAll ? 'animate-pulse' : ''}`} />
              {clearingAll ? 'Menghapus semua...' : `Hapus Semua (${tokens.length})`}
            </Button>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
            Duplikat kind sama otomatis dilewati; token yang sudah ada dengan kind berbeda di-convert dan diaktifkan lagi.
            Maksimal {summary?.max ?? 1000} token. Token yang ditolak permanen (invalid/dicabut/sesi web mati) tidak
            dipakai lagi sampai diganti baru. Kebenaran token dicek lewat endpoint kredit Kie sesuai kind saat Cek / Cek Semua.
            Web auth dipakai Motion Control + Edit Gambar; Suno tetap API key, dan upload tanpa API key memakai penyimpanan server.
          </div>
        </div>
      </div>
    </Section>
  )
}

export default function AdminSystemSettings() {
  const [settings, setSettings] = useState<AppSettings>({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null)
  const settingsLoadedRef = useRef(false)
  const settingsAttemptedRef = useRef(false)
  const [saving, setSaving] = useState(false)
  // Harga ARKX Nxbot punya jalur sendiri (`/api/admin/nexabot/config`) karena
  // nilainya dipakai langsung oleh perhitungan charge di server. Tiap varian
  // paket Unlimited (Mingguan/Bulanan/Tahunan) punya harga & durasi sendiri.
  // Input dikosongkan sampai server menjawab: nilai fallback bisa saja lebih
  // tua dari yang benar-benar berjalan.
  const [nbForm, setNbForm] = useState<{ price: string; packages: NexabotPackageForm[] }>({
    price: '',
    packages: [],
  })
  const [nbDefaults, setNbDefaults] = useState<{ price: number; packages: NexabotPackage[] }>({
    price: 150,
    packages: NB_PACKAGE_FALLBACKS,
  })
  const [nbActive, setNbActive] = useState<NexabotPricing | null>(null)
  const [nbSaving, setNbSaving] = useState(false)
  // Kalau muat harga gagal, simpan DIBEKUKAN: form mungkin memegang angka
  // lama/fallback, dan menyimpannya akan menimpa harga yang justru berjalan.
  const [nbLoadError, setNbLoadError] = useState<string | null>(null)
  // Error SIMPAN terpisah dari error muat: gagal simpan tidak membekukan tombol.
  const [nbSaveError, setNbSaveError] = useState<string | null>(null)
  // Harga semua provider (ARKX SV labs/ARKX PSbot/RunningHub/CreatePulse): disimpan di
  // app_settings, bisa diubah di sini tanpa deploy. Kejatuhan default = katalog
  // kode di shared/pricing.ts.
  const [ppData, setPpData] = useState<Record<PpProviderId, PpEffective> | null>(null)
  const [ppForms, setPpForms] = useState<Record<PpProviderId, PpFormState>>(ppFormAwal)
  const [ppSaving, setPpSaving] = useState<PpProviderId[]>([])
  const [uaSync, setUaSync] = useState<any>(null)
  const [uaSyncBusy, setUaSyncBusy] = useState(false)
  const [ppResetting, setPpResetting] = useState<PpProviderId[]>([])
  const [ppLoadError, setPpLoadError] = useState<string | null>(null)
  // Antrean submit ARKX Nxbot (khusus admin): batas submit bersamaan per akun
  // pool, ditampilkan berdampingan dengan jumlah akun supaya admin tidak
  // mengira angka itu menambah job yang benar-benar paralel.
  const [nbQueueInput, setNbQueueInput] = useState('')
  const [nbAkunPool, setNbAkunPool] = useState(0)
  const [nbQueueSaving, setNbQueueSaving] = useState(false)
  // Video bulk Affiliate Automation bersamaan (khusus admin): jumlah varian
  // yang diproses bersamaan satu run. Efektifnya tetap dibatasi akun pool.
  const [nbBulkInput, setNbBulkInput] = useState('')
  const [nbBulkEfektif, setNbBulkEfektif] = useState(0)
  // Kunci induk ARKX Nxbot: server hanya melaporkan status, nilainya tidak pernah
  // dikirim balik ke browser — jadi input selalu kosong dan hanya diisi saat
  // admin ingin mengganti.
  const [mkStatus, setMkStatus] = useState<MasterKeyStatus | null>(null)
  const [mkInput, setMkInput] = useState('')
  const [mkSaving, setMkSaving] = useState(false)
  const [mkChecking, setMkChecking] = useState(false)
  const [mkCheck, setMkCheck] = useState<MasterKeyCheck | null>(null)
  const [mkLoadError, setMkLoadError] = useState<string | null>(null)
  // Sesi Unlimited (cookie): disimpan di server dan hanya dipakai member dengan
  // Paket Unlimited aktif. Nilainya tidak pernah dikirim balik ke browser.
  const [mcStatus, setMcStatus] = useState<MasterCookieStatus | null>(null)
  const [mcInput, setMcInput] = useState('')
  const [mcSaving, setMcSaving] = useState(false)
  const [mcChecking, setMcChecking] = useState(false)
  const [mcCheck, setMcCheck] = useState<MasterCookieCheck | null>(null)
  const [mcLoadError, setMcLoadError] = useState<string | null>(null)
  // AI ARKX AUTO Studio: kunci Gemini milik server + batas harian per member.
  const [studioKeyStatus, setStudioKeyStatus] = useState<{
    configured: boolean
    source: 'database' | 'env' | 'none'
    dailyCap: number
  } | null>(null)
  const [studioKeyInput, setStudioKeyInput] = useState('')
  const [studioKeySaving, setStudioKeySaving] = useState(false)
  const [studioCapInput, setStudioCapInput] = useState('')
  const [studioCapSaving, setStudioCapSaving] = useState(false)
  const [studioLoadError, setStudioLoadError] = useState<string | null>(null)
  const token = useAuthStore((state) => state.token)
  const addToast = useToastStore((state) => state.addToast)

  // Muat awal saja yang menampilkan layar Loading. Refresh TIDAK meng-unmount
  // halaman (isian form lain tidak hilang) — hanya spinner di tombolnya.
  const fetchData = useCallback(async () => {
    if (!token) {
      settingsAttemptedRef.current = true
      setLoading(false)
      if (!settingsLoadedRef.current) setSettingsLoadError('Pengaturan gagal dimuat: sesi login tidak tersedia.')
      return
    }
    // Hanya percobaan pertama yang layar Loading; retry/refresh tidak unmount.
    const awal = !settingsAttemptedRef.current
    settingsAttemptedRef.current = true
    if (awal) setLoading(true); else setRefreshing(true)
    try {
      const res = await fetch('/api/admin/settings', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        const pesan = `Pengaturan gagal dimuat (HTTP ${res.status}).`
        setSettingsLoadError(pesan)
        addToast(pesan, 'error')
        return
      }
      const data = await res.json()
      setSettings(data.settings || {})
      settingsLoadedRef.current = true
      setSettingsLoaded(true)
      setSettingsLoadError(null)
    } catch {
      const pesan = 'Pengaturan gagal dimuat — periksa koneksi lalu muat ulang.'
      setSettingsLoadError(pesan)
      addToast(pesan, 'error')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [token, addToast])

  useEffect(() => { fetchData() }, [fetchData])

  const fetchNexabotPricing = useCallback(async () => {
    if (!token) { setNbLoadError('Harga ARKX Nxbot gagal dimuat: sesi login tidak tersedia.'); return }
    try {
      const res = await fetch('/api/admin/nexabot/config', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) {
        // Jangan biarkan admin mengedit angka yang mungkin bukan yang berjalan:
        // tampilkan kegagalan dan bekukan tombol simpan sampai muat ulang berhasil.
        setNbLoadError(`Harga ARKX Nxbot gagal dimuat (HTTP ${res.status}) — angka yang tampil mungkin bukan yang sedang berlaku.`)
        return
      }
      const data = await res.json()
      setNbLoadError(null)
      const pricing: NexabotPricing = data.pricing
      setNbActive(pricing)
      if (data.defaults) {
        setNbDefaults({ price: data.defaults.price, packages: asPackages(data.defaults.packages) })
      }
      // Input diisi nilai efektif sekarang supaya admin lihat angka aslinya.
      setNbForm({ price: String(pricing.price), packages: toPackageForm(pricing.packages) })
      if (data.submit_concurrency !== undefined) {
        setNbQueueInput(String(data.submit_concurrency))
        setNbAkunPool(Number(data.akun_pool) || 0)
      }
      if (data.bulk_concurrency_setting !== undefined) {
        setNbBulkInput(String(data.bulk_concurrency_setting))
        setNbBulkEfektif(Number(data.bulk_concurrency) || 0)
      }
    } catch (err: any) {
      setNbLoadError(`Harga ARKX Nxbot gagal dimuat (${String(err?.message || err).slice(0, 120)}) — angka yang tampil mungkin bukan yang sedang berlaku.`)
    }
  }, [token])

  const handleSaveNexabotQueue = async () => {
    if (!token) return
    setNbQueueSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/queue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ...(nbQueueInput === '' ? {} : { concurrency: Number(nbQueueInput) }),
          ...(nbBulkInput === '' ? {} : { bulk_concurrency: Number(nbBulkInput) }),
        }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Antrean submit ARKX Nxbot disimpan', 'success')
        setNbQueueInput(String(data.submit_concurrency))
        setNbAkunPool(Number(data.akun_pool) || 0)
        if (data.bulk_concurrency_setting !== undefined) {
          setNbBulkInput(String(data.bulk_concurrency_setting))
          setNbBulkEfektif(Number(data.bulk_concurrency) || 0)
        }
      } else {
        addToast(data.error || 'Gagal menyimpan antrean submit ARKX Nxbot', 'error')
      }
    } catch {
      addToast('Gagal menyimpan antrean submit ARKX Nxbot', 'error')
    } finally {
      setNbQueueSaving(false)
    }
  }

  const fetchProviderPricing = useCallback(async () => {
    if (!token) { setPpLoadError('sesi login tidak tersedia'); return }
    try {
      const res = await fetch('/api/admin/provider-pricing', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const providers = data.providers as Record<PpProviderId, PpEffective>
      setPpData(providers)
      setPpForms(() => {
        const next = { ...ppFormAwal }
        for (const p of PP_PROVIDERS) next[p.id] = ppFormDari(providers[p.id])
        return next
      })
      setPpLoadError(null)
    } catch (err: any) {
      setPpLoadError(String(err?.message || err).slice(0, 120))
    }
  }, [token])

  useEffect(() => { fetchProviderPricing() }, [fetchProviderPricing])

  const fetchUaSync = useCallback(async () => {
    if (!token) return
    try {
      const res = await fetch('/api/admin/universeai-price-sync', { headers: { Authorization: `Bearer ${token}` } })
      if (res.ok) setUaSync(await res.json())
    } catch { /* panel status saja */ }
  }, [token])
  useEffect(() => { fetchUaSync() }, [fetchUaSync])

  const uaSyncAction = async (path: string, body?: Record<string, unknown>) => {
    if (!token || uaSyncBusy) return
    setUaSyncBusy(true)
    try {
      const res = await fetch(`/api/admin/universeai-price-sync/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body || {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Gagal')
      setUaSync(data)
      fetchProviderPricing()
      addToast('Sinkron harga ARKX Studio diperbarui', 'success')
    } catch (e: any) {
      addToast(String(e?.message || e).slice(0, 160), 'error')
    } finally {
      setUaSyncBusy(false)
    }
  }

  const handleSavePp = async (provider: PpProviderId) => {
    if (ppSaving.includes(provider)) return
    const eff = ppData?.[provider]
    if (!token || !eff || ppLoadError) {
      addToast('Harga belum berhasil dimuat — muat ulang dulu sebelum menyimpan.', 'error')
      return
    }
    const f = ppForms[provider]
    const { min, max } = eff.limits
    const invalid: string[] = []
    const cekField = (nama: string, v: string) => {
      const n = Number(v)
      if (v.trim() === '' || !Number.isFinite(n) || n < min || n > max) invalid.push(nama)
      return n
    }
    const body: Record<string, unknown> = { provider }
    if (eff.kind === 'flat') {
      body.flat = cekField('tarif flat', f.flat)
    } else {
      body.default = cekField('harga default', f.default)
      const models: Record<string, number> = {}
      // Hanya kirim model yang harganya benar-benar diubah. Kalau semua harga
      // katalog ikut dikirim, semuanya jadi override dan perubahan katalog di
      // kode tidak akan pernah terpakai lagi.
      const baseline = eff.catalog || {}
      for (const model of Object.keys(baseline)) {
        const v = f.models[model] ?? ''
        const n = cekField(model, v)
        if (baseline[model] !== n) models[model] = n
      }
      body.models = models
    }
    if (invalid.length > 0) {
      addToast(
        `Harga ${provider} tidak disimpan: ${invalid.length} field kosong/invalid (harus ${min}–${max.toLocaleString('id-ID')}): ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? ', …' : ''}`,
        'error',
      )
      return
    }
    setPpSaving(prev => [...prev, provider])
    try {
      const res = await fetch('/api/admin/provider-pricing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as any)?.error || 'Gagal menyimpan harga')
      const pricing = (data as any).pricing as PpEffective | undefined
      if (pricing) {
        setPpData(prev => (prev ? { ...prev, [provider]: pricing } : prev))
        // Sinkronkan form dari respons (nilai ternormalisasi server).
        setPpForms(prev => ({ ...prev, [provider]: ppFormDari(pricing) }))
      }
      addToast(`Harga ${provider} tersimpan — langsung berlaku`, 'success')
    } catch (e: any) {
      addToast(String(e?.message || e).slice(0, 160), 'error')
    } finally {
      setPpSaving(prev => prev.filter(x => x !== provider))
    }
  }

  const handleResetPp = async (provider: PpProviderId) => {
    if (ppResetting.includes(provider) || ppSaving.includes(provider)) return
    if (!token || !ppData?.[provider] || ppLoadError) {
      addToast('Harga belum berhasil dimuat — muat ulang dulu sebelum reset.', 'error')
      return
    }
    if (!window.confirm(`Reset harga ${provider} ke bawaan kode? Override admin akan dibuang.`)) return
    setPpResetting(prev => [...prev, provider])
    try {
      const res = await fetch('/api/admin/provider-pricing/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ provider }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as any)?.error || 'Gagal reset harga')
      const pricing = (data as any).pricing as PpEffective
      setPpData(prev => (prev ? { ...prev, [provider]: pricing } : prev))
      setPpForms(prev => ({ ...prev, [provider]: ppFormDari(pricing) }))
      addToast(`Harga ${provider} kembali ke bawaan`, 'success')
    } catch (e: any) {
      addToast(String(e?.message || e).slice(0, 160), 'error')
    } finally {
      setPpResetting(prev => prev.filter(x => x !== provider))
    }
  }

  useEffect(() => { fetchNexabotPricing() }, [fetchNexabotPricing])

  const handleSaveNexabotPricing = async () => {
    if (!token) return
    setNbSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        // Field yang dikosongkan tidak ikut dikirim, jadi nilainya tetap.
        body: JSON.stringify({
          price: nbForm.price,
          packages: Object.fromEntries(
            nbForm.packages.map((p) => [p.slug, { price: p.price, days: p.days }]),
          ),
        }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Harga ARKX Nxbot disimpan', 'success')
        setNbLoadError(null)
        setNbSaveError(null)
        setNbActive(data.pricing)
        setNbForm({ price: String(data.pricing.price), packages: toPackageForm(data.pricing.packages) })
      } else {
        addToast(data.error || 'Gagal menyimpan harga ARKX Nxbot', 'error')
        setNbSaveError(String(data.error || `Gagal menyimpan (HTTP ${res.status})`))
      }
    } catch {
      addToast('Gagal menyimpan harga ARKX Nxbot', 'error')
      setNbSaveError('Gagal menyimpan harga ARKX Nxbot — periksa koneksi lalu coba lagi.')
    } finally {
      setNbSaving(false)
    }
  }

  const fetchMasterKeyStatus = useCallback(async () => {
    if (!token) { setMkLoadError('Status kunci server ARKX Nxbot gagal dimuat: sesi login tidak tersedia.'); return }
    try {
      const res = await fetch('/api/admin/nexabot/master-key', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) { setMkLoadError(`Status kunci server ARKX Nxbot gagal dimuat (HTTP ${res.status}).`); return }
      const data = await res.json()
      setMkLoadError(null)
      setMkStatus({
        configured: !!data.configured,
        source: data.source ?? 'none',
        mode: data.mode ?? 'unlimited-or-balance',
        daily_cap: Number(data.daily_cap) || 0,
        looks_like_cookie: !!data.looks_like_cookie,
      })
    } catch { setMkLoadError('Status kunci server ARKX Nxbot gagal dimuat — periksa koneksi lalu muat ulang.') }
  }, [token])

  useEffect(() => { fetchMasterKeyStatus() }, [fetchMasterKeyStatus])

  const fetchStudioKeyStatus = useCallback(async () => {
    if (!token) { setStudioLoadError('Status kunci Gemini AI Studio gagal dimuat: sesi login tidak tersedia.'); return }
    try {
      const res = await fetch('/api/admin/studio-ai/key', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) { setStudioLoadError(`Status kunci Gemini AI Studio gagal dimuat (HTTP ${res.status}).`); return }
      const data = await res.json()
      setStudioLoadError(null)
      setStudioKeyStatus({
        configured: !!data.configured,
        source: data.source ?? 'none',
        dailyCap: Number(data.dailyCap) || 0,
      })
      setStudioCapInput(String(Number(data.dailyCap) || ''))
    } catch { setStudioLoadError('Status kunci Gemini AI Studio gagal dimuat — periksa koneksi lalu muat ulang.') }
  }, [token])

  useEffect(() => { fetchStudioKeyStatus() }, [fetchStudioKeyStatus])

  const handleSaveStudioKey = async () => {
    if (!token || !studioKeyInput.trim()) return
    setStudioKeySaving(true)
    try {
      const res = await fetch('/api/admin/studio-ai/key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ apiKey: studioKeyInput.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast('Kunci Gemini untuk AI Studio disimpan', 'success')
        setStudioKeyInput('')
        await fetchStudioKeyStatus()
      } else {
        addToast(data.error || 'Gagal menyimpan kunci Gemini', 'error')
      }
    } catch {
      addToast('Gagal menyimpan kunci Gemini', 'error')
    } finally {
      setStudioKeySaving(false)
    }
  }

  const handleClearStudioKey = async () => {
    if (!token) return
    if (!window.confirm('Hapus kunci Gemini server? AI Studio kembali meminta API key Gemini milik member masing-masing.')) return
    setStudioKeySaving(true)
    try {
      const res = await fetch('/api/admin/studio-ai/key', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) {
        addToast('Kunci Gemini server dihapus', 'success')
        await fetchStudioKeyStatus()
      } else {
        addToast(data.error || 'Gagal menghapus kunci Gemini', 'error')
      }
    } catch {
      addToast('Gagal menghapus kunci Gemini', 'error')
    } finally {
      setStudioKeySaving(false)
    }
  }

  const handleSaveStudioCap = async () => {
    if (!token) return
    const cap = Number(studioCapInput)
    if (!Number.isFinite(cap) || cap < 1) {
      addToast('Batas harian harus angka minimal 1', 'error')
      return
    }
    setStudioCapSaving(true)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ settings: { studio_ai_daily_cap: String(Math.floor(cap)) } }),
      })
      if (res.ok) {
        addToast(`Batas harian AI Studio disetel ke ${Math.floor(cap)} panggilan`, 'success')
        await fetchStudioKeyStatus()
      } else {
        addToast('Gagal menyimpan batas harian', 'error')
      }
    } catch {
      addToast('Gagal menyimpan batas harian', 'error')
    } finally {
      setStudioCapSaving(false)
    }
  }

  const handleCheckMasterKey = async () => {
    if (!token) return
    setMkChecking(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-key/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok && data.check) setMkCheck(data.check as MasterKeyCheck)
      else addToast(data.error || 'Gagal memeriksa kunci server', 'error')
    } catch {
      addToast('Gagal memeriksa kunci server', 'error')
    } finally {
      setMkChecking(false)
    }
  }

  const handleSaveMasterKey = async () => {
    if (!token || !mkInput.trim()) return
    setMkSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ apiKey: mkInput.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Kunci server ARKX Nxbot disimpan', 'success')
        setMkStatus({
          configured: !!data.configured,
          source: data.source ?? 'none',
          mode: data.mode ?? 'unlimited-or-balance',
          daily_cap: Number(data.daily_cap) || 0,
          looks_like_cookie: !!data.looks_like_cookie,
        })
        setMkCheck(null)
        setMkLoadError(null)
        setMkInput('')
        // Langsung buktikan kuncinya diterima upstream — kunci yang salah tidak
        // boleh terlihat "Aktif" tanpa peringatan.
        await handleCheckMasterKey()
      } else {
        addToast(data.error || 'Gagal menyimpan kunci server', 'error')
      }
    } catch {
      addToast('Gagal menyimpan kunci server', 'error')
    } finally {
      setMkSaving(false)
    }
  }

  const handleClearMasterKey = async () => {
    if (!token) return
    if (!window.confirm('Hapus kunci server ARKX Nxbot dari dashboard? Member tidak bisa generate pakai kunci server sampai kunci baru disimpan (atau .env dipakai kembali).')) return
    setMkSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-key', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Kunci server ARKX Nxbot dihapus', 'success')
        setMkStatus({
          configured: !!data.configured,
          source: data.source ?? 'none',
          mode: data.mode ?? 'unlimited-or-balance',
          daily_cap: Number(data.daily_cap) || 0,
          looks_like_cookie: !!data.looks_like_cookie,
        })
        setMkCheck(null)
      } else {
        addToast(data.error || 'Gagal menghapus kunci server', 'error')
      }
    } catch {
      addToast('Gagal menghapus kunci server', 'error')
    } finally {
      setMkSaving(false)
    }
  }

  const fetchMasterCookieStatus = useCallback(async () => {
    if (!token) { setMcLoadError('Status sesi Unlimited gagal dimuat: sesi login tidak tersedia.'); return }
    try {
      const res = await fetch('/api/admin/nexabot/master-cookie', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) { setMcLoadError(`Status sesi Unlimited gagal dimuat (HTTP ${res.status}).`); return }
      const data = await res.json()
      setMcLoadError(null)
      setMcStatus({
        configured: !!data.configured,
        source: data.source ?? 'none',
        mode: data.mode ?? 'unlimited-or-balance',
        daily_cap: Number(data.daily_cap) || 0,
      })
    } catch { setMcLoadError('Status sesi Unlimited gagal dimuat — periksa koneksi lalu muat ulang.') }
  }, [token])

  useEffect(() => { fetchMasterCookieStatus() }, [fetchMasterCookieStatus])

  const handleCheckMasterCookie = async () => {
    if (!token) return
    setMcChecking(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-cookie/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok && data.check) {
        setMcCheck(data.check as MasterCookieCheck)
      } else {
        addToast(data.error || 'Gagal memeriksa sesi Unlimited', 'error')
      }
    } catch {
      addToast('Gagal memeriksa sesi Unlimited', 'error')
    } finally {
      setMcChecking(false)
    }
  }

  const handleSaveMasterCookie = async () => {
    if (!token || !mcInput.trim()) return
    setMcSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-cookie', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ cookie: mcInput.trim() }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Sesi Unlimited ARKX Nxbot disimpan', 'success')
        setMcStatus({
          configured: !!data.configured,
          source: data.source ?? 'none',
          mode: data.mode ?? 'unlimited-or-balance',
          daily_cap: Number(data.daily_cap) || 0,
        })
        setMcInput('')
        setMcLoadError(null)
        // Hasil cek lama tidak berlaku untuk cookie baru — langsung buktikan
        // sesi barunya diterima upstream, seperti simpan master key.
        setMcCheck(null)
        await handleCheckMasterCookie()
      } else {
        addToast(data.error || 'Gagal menyimpan sesi Unlimited', 'error')
      }
    } catch {
      addToast('Gagal menyimpan sesi Unlimited', 'error')
    } finally {
      setMcSaving(false)
    }
  }

  const handleClearMasterCookie = async () => {
    if (!token) return
    if (!window.confirm('Hapus sesi Unlimited server? Member dengan Paket Unlimited tidak bisa generate lewat sesi server sampai cookie baru disimpan.')) return
    setMcSaving(true)
    try {
      const res = await fetch('/api/admin/nexabot/master-cookie', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Sesi Unlimited server dihapus', 'success')
        setMcStatus({
          configured: !!data.configured,
          source: data.source ?? 'none',
          mode: data.mode ?? 'unlimited-or-balance',
          daily_cap: Number(data.daily_cap) || 0,
        })
        setMcCheck(null)
      } else {
        addToast(data.error || 'Gagal menghapus sesi Unlimited', 'error')
      }
    } catch {
      addToast('Gagal menghapus sesi Unlimited', 'error')
    } finally {
      setMcSaving(false)
    }
  }

  const handleSave = async () => {
    if (!token || saving) return
    if (!settingsLoaded) {
      addToast('Pengaturan belum berhasil dimuat — muat ulang dulu, form kosong tidak dikirim.', 'error')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ settings }),
      })
      const data = await res.json()
      if (res.ok) {
        addToast(data.message || 'Settings saved', 'success')
      } else {
        addToast(data.error || 'Save failed', 'error')
      }
    } catch {
      addToast('Save failed', 'error')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="System Settings" desc="Configure global application settings" />
        <PageContent>
          <div className="text-center py-8 text-muted-foreground">Loading settings...</div>
        </PageContent>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="System Settings"
        desc="Configure global application settings"
      />
      <PageContent>

        {/* App Settings */}
        <Section title="Application Settings" sub="General settings for the application">
          {settingsLoadError && <div className="mb-4"><LoadErrorBanner message={settingsLoadError} onRetry={fetchData} /></div>}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1">Membership Fee (Rp)</label>
                <input
                  type="number"
                  value={settings.membership_fee || ''}
                  onChange={e => setSettings(prev => ({ ...prev, membership_fee: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="150000"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1">App Name</label>
                <input
                  type="text"
                  value={settings.app_name || ''}
                  onChange={e => setSettings(prev => ({ ...prev, app_name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="ARKXMotion Studio"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1">Default Credits per User</label>
                <input
                  type="number"
                  value={settings.default_credits || ''}
                  onChange={e => setSettings(prev => ({ ...prev, default_credits: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="100"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1">Max Credits per Generate</label>
                <input
                  type="number"
                  value={settings.max_credits_per_gen || ''}
                  onChange={e => setSettings(prev => ({ ...prev, max_credits_per_gen: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="50"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.maintenance_mode === 'true'}
                  onChange={e => setSettings(prev => ({ ...prev, maintenance_mode: e.target.checked ? 'true' : 'false' }))}
                  className="rounded border-border"
                />
                <span className="text-sm">Global Maintenance Mode</span>
              </label>
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.registration_open === 'true'}
                  onChange={e => setSettings(prev => ({ ...prev, registration_open: e.target.checked ? 'true' : 'false' }))}
                  className="rounded border-border"
                />
                <span className="text-sm">Registration Open</span>
              </label>
            </div>
          </div>
        </Section>

        {/* ARKX Nxbot Pricing */}
        <Section
          title="Harga ARKX Nxbot"
          sub="Tarif per generate dan tiap varian paket Unlimited — berlaku langsung tanpa deploy ulang"
        >
          <div>
            <label className="block text-sm font-medium text-muted-foreground mb-1">
              Harga per Generate (Rp)
            </label>
            <input
              type="number"
              value={nbForm.price}
              onChange={e => setNbForm(prev => ({ ...prev, price: e.target.value }))}
              className="w-full sm:w-64 px-3 py-2 rounded-lg border border-border bg-card text-sm"
              placeholder={String(nbDefaults.price)}
            />
            <div className="text-[11px] text-muted-foreground mt-1">
              Dipotong dari saldo user tiap 1 generate (semua mode).
            </div>
          </div>

          <div className="mt-5">
            <div className="text-sm font-medium text-muted-foreground mb-2">Varian Paket Unlimited</div>
            {nbForm.packages.length === 0 ? (
              <div className="rounded-xl border border-border bg-card/40 p-4 text-[12px] text-muted-foreground">
                {nbLoadError ? (
                  <>
                    <p className="text-red-400 font-medium">Harga gagal dimuat dari server.</p>
                    <p className="mt-1">{nbLoadError}</p>
                    <button
                      type="button"
                      onClick={fetchNexabotPricing}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-foreground transition hover:bg-accent"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Muat ulang
                    </button>
                  </>
                ) : (
                  <p>Memuat harga dari server…</p>
                )}
              </div>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {nbForm.packages.map((p, idx) => {
                const fallback = nbDefaults.packages.find(x => x.slug === p.slug)
                const perDay = Number(p.price) > 0 && Number(p.days) > 0
                  ? Math.round(Number(p.price) / Number(p.days))
                  : null
                return (
                  <div key={p.slug} className="rounded-xl border border-border bg-card/40 p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-semibold text-sm">Paket {p.label}</span>
                      <span className="min-w-0 break-all text-right text-[11px] text-muted-foreground font-mono">{p.slug}</span>
                    </div>
                    {isBoosterPackage(p.slug) && (
                      <div className="mb-3 text-[11px] text-amber-500">
                        Premium Booster — membebaskan Omni Flash 1.2 (t2v/sfv/i2v/r2v/extend), Omni Lama 10s &amp; GPT Image. Music dan TTS tetap dipotong harga per generate.
                      </div>
                    )}
                    {isNexavidsPackage(p.slug) && (
                      <div className="mb-3 text-[11px] text-amber-500">
                        Unlimited Premium NexaVids 2.0 — membebaskan ARKXVIDS 2.0 semua mode dari Premium Credit/saldo. Model lain tetap berbayar.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-muted-foreground mb-1">Harga (Rp)</label>
                        <input
                          type="number"
                          value={p.price}
                          onChange={e => setNbForm(prev => ({
                            ...prev,
                            packages: prev.packages.map((x, i) => i === idx ? { ...x, price: e.target.value } : x),
                          }))}
                          className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                          placeholder={String(fallback?.price ?? '')}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-muted-foreground mb-1">Durasi (hari)</label>
                        <input
                          type="number"
                          value={p.days}
                          onChange={e => setNbForm(prev => ({
                            ...prev,
                            packages: prev.packages.map((x, i) => i === idx ? { ...x, days: e.target.value } : x),
                          }))}
                          className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                          placeholder={String(fallback?.days ?? '')}
                        />
                      </div>
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-2">
                      {perDay ? `≈ Rp ${perDay.toLocaleString('id-ID')}/hari · ` : ''}
                      masa berlaku ditumpuk kalau beli saat paket masih aktif.
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="text-[11px] text-muted-foreground mt-2">
              Harga 1–100.000.000 · durasi 1–365 hari. Kosongkan field yang tidak ingin diubah.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-4">
            <Button size="sm" onClick={handleSaveNexabotPricing} disabled={nbSaving || !!nbLoadError || nbForm.packages.length === 0}>
              <Zap className={`h-4 w-4 mr-2 ${nbSaving ? 'animate-pulse' : ''}`} />
              {nbSaving ? 'Menyimpan...' : 'Simpan Harga ARKX Nxbot'}
            </Button>
            <button
              type="button"
              onClick={fetchNexabotPricing}
              disabled={nbSaving}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[12px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Muat ulang
            </button>
            <span className="text-[11px] text-muted-foreground">
              Aktif sekarang:{' '}
              {nbActive
                ? `Rp ${nbActive.price.toLocaleString('id-ID')}/generate · ${asPackages(nbActive.packages)
                    .map(p => `${p.label} Rp ${p.price.toLocaleString('id-ID')}/${p.days} hari`)
                    .join(' · ')}`
                : 'memuat...'}
            </span>
            {nbLoadError && (
              <p className="w-full text-[11px] font-medium text-red-400">
                {nbLoadError} Tombol simpan dibekukan sampai muat ulang berhasil.
              </p>
            )}
            {nbSaveError && !nbLoadError && (
              <p className="w-full text-[11px] font-medium text-red-400">
                {nbSaveError} Perbaiki isian lalu simpan lagi.
              </p>
            )}
          </div>
        </Section>

        {/* Harga Token &amp; Wallet — semua provider tanpa deploy */}
        <Section
          title="Harga Token &amp; Wallet"
          sub="Tarif ARKX SV labs, ARKX PSbot, RunningHub &amp; CreatePulse per generate — berlaku langsung tanpa deploy"
        >
          {ppLoadError && (
            <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-[12px] text-red-400 flex flex-wrap items-center justify-between gap-2">
              <span>Gagal memuat harga dari server: {ppLoadError}</span>
              <button
                type="button"
                onClick={fetchProviderPricing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-2.5 py-1.5 text-[11px] font-medium text-red-300 transition hover:bg-red-500/10"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Muat ulang
              </button>
            </div>
          )}
          {/* Sinkronisasi harga otomatis ARKX Studio dari API UniverseAI */}
          <div className="mb-4 rounded-xl border border-border bg-card/40 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-sm">Sinkron Harga ARKX Studio</div>
                <div className="text-[11px] text-muted-foreground">
                  Mode: <b>{uaSync?.mode || 'off'}</b>
                  {uaSync?.snapshot ? ` · snapshot ${uaSync.snapshot.combos} combo · ${uaSync.snapshot.fetched_at}` : ' · belum ada snapshot'}
                  {uaSync?.state?.last_ok_at ? ` · fetch terakhir ${uaSync.state.last_ok_at}` : ''}
                  {uaSync?.state?.last_diff ? ` · diff terakhir: ${uaSync.state.last_diff.changed} berubah, ${uaSync.state.last_diff.held} ditahan, cakupan ${(uaSync.state.last_diff.coverage * 100).toFixed(1)}%` : ''}
                </div>
                {uaSync?.state?.last_error && <div className="text-[11px] text-red-400">Error terakhir: {uaSync.state.last_error}</div>}
                {uaSync?.state?.last_diff?.rejected && <div className="text-[11px] text-amber-400">{uaSync.state.last_diff.rejected}</div>}
                {uaSync?.snapshot?.disabled_models?.length > 0 && (
                  <div className="text-[11px] text-amber-400">Model nonaktif (maintenance/absen): {uaSync.snapshot.disabled_models.join(', ')}</div>
                )}
                {uaSync?.state?.last_diff?.unknown_models?.length > 0 && (
                  <div className="text-[11px] text-muted-foreground">Model API belum dikenal katalog: {uaSync.state.last_diff.unknown_models.join(', ')}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => uaSyncAction('run')}
                disabled={uaSyncBusy}
                className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium transition hover:bg-accent disabled:opacity-50"
              >
                {uaSyncBusy ? 'Memproses…' : 'Sinkron sekarang'}
              </button>
            </div>
            {(uaSync?.state?.held || []).length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="text-[11px] font-medium">Antrean harga ditahan pengaman</div>
                {uaSync.state.held.slice(0, 30).map((h: any) => (
                  <div key={h.combo} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-[11px]">
                    <span className="min-w-0 break-all">{h.combo} · Rp{h.old_price.toLocaleString('id-ID')} → Rp{h.new_price.toLocaleString('id-ID')} · {h.reason}</span>
                    <span className="flex gap-1.5">
                      <button type="button" disabled={uaSyncBusy} onClick={() => uaSyncAction('approve', { combo: h.combo })} className="rounded-md border border-emerald-500/40 px-2 py-1 text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50">Setujui</button>
                      <button type="button" disabled={uaSyncBusy} onClick={() => uaSyncAction('reject', { combo: h.combo })} className="rounded-md border border-red-500/40 px-2 py-1 text-red-400 hover:bg-red-500/10 disabled:opacity-50">Tolak</button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {PP_PROVIDERS.map((meta) => {
              const eff = ppData?.[meta.id]
              const form = ppForms[meta.id]
              const saving = ppSaving.includes(meta.id)
              const resetting = ppResetting.includes(meta.id)
              const catalog = Object.entries(eff?.catalog || {}).sort(([a], [b]) => {
                if (meta.id === 'runninghub') {
                  const ia = RH_MODEL_ORDER.indexOf(a)
                  const ib = RH_MODEL_ORDER.indexOf(b)
                  const ra = ia === -1 ? 999 : ia
                  const rb = ib === -1 ? 999 : ib
                  return ra - rb || sortirCatalog(a, b)
                }
                return sortirCatalog(a, b)
              })
              const overrideCount = eff ? Object.keys(eff.models).length : 0
              const setModel = (m: string, v: string) =>
                setPpForms(prev => ({
                  ...prev,
                  [meta.id]: { ...prev[meta.id], models: { ...prev[meta.id].models, [m]: v } },
                }))
              const setFlat = (v: string) =>
                setPpForms(prev => ({ ...prev, [meta.id]: { ...prev[meta.id], flat: v } }))
              const setDefault = (v: string) =>
                setPpForms(prev => ({ ...prev, [meta.id]: { ...prev[meta.id], default: v } }))
              return (
                <div key={meta.id} className="rounded-xl border border-border bg-card/40 p-4 flex flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm">{meta.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {meta.desc}
                        {overrideCount > 0 ? ` · ${overrideCount} override admin` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleResetPp(meta.id)}
                      disabled={!eff || !!ppLoadError || saving || resetting}
                      title={!eff || ppLoadError ? 'Harga belum berhasil dimuat' : 'Kembali ke harga bawaan kode'}
                      className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {resetting ? 'Mereset…' : 'Reset bawaan'}
                    </button>
                  </div>

                  {meta.flat ? (
                    <div className="mt-3">
                      <label className="block text-[11px] text-muted-foreground mb-1">Tarif flat ({meta.unit}) / generate</label>
                      <input
                        type="number"
                        min={1}
                        className="w-44 px-3 py-2 rounded-lg border border-border bg-card text-sm"
                        value={form.flat}
                        onChange={(e) => setFlat(e.target.value)}
                        placeholder="1500"
                      />
                    </div>
                  ) : (
                    <>
                      <div className="mt-3">
                        <label className="block text-[11px] text-muted-foreground mb-1">
                          Harga default ({meta.unit}) — dipakai untuk model tanpa harga khusus
                        </label>
                        <input
                          type="number"
                          min={eff?.limits.min ?? 1}
                          max={eff?.limits.max ?? 10000000}
                          className="w-44 px-3 py-2 rounded-lg border border-border bg-card text-sm"
                          value={form.default}
                          onChange={(e) => setDefault(e.target.value)}
                          placeholder={eff ? String(eff.default ?? '') : ''}
                        />
                      </div>
                      <details className="mt-3 rounded-xl border border-border/70">
                        <summary className="cursor-pointer select-none px-3 py-2.5 text-[12px] text-muted-foreground">
                          Harga per model ({catalog.length}) — klik untuk buka &amp; edit
                        </summary>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2 p-3 max-h-96 overflow-auto border-t border-border/70">
                          {catalog.map(([m, v]) => (
                            <label key={m} className="flex items-center gap-2 text-[11px]">
                              {meta.id === 'runninghub' ? (
                                <span className="flex-1 min-w-0" title={m}>
                                  <span className="block truncate font-medium text-foreground/90">{RH_MODEL_LABELS[m] ?? m}</span>
                                  <span className="block truncate font-mono text-[9px] text-muted-foreground/70">{m}</span>
                                </span>
                              ) : (
                                <span className="flex-1 min-w-0 truncate text-muted-foreground font-mono" title={m}>{m}</span>
                              )}
                              <input
                                type="number"
                                min={eff?.limits.min ?? 1}
                                max={eff?.limits.max ?? 10000000}
                                className="w-20 px-2 py-1.5 rounded-lg border border-border bg-card text-[11px] text-right"
                                value={form.models[m] ?? String(v)}
                                onChange={(e) => setModel(m, e.target.value)}
                              />
                            </label>
                          ))}
                          {catalog.length === 0 && (
                            <div className="col-span-2 text-[11px] text-muted-foreground">Memuat katalog model dari server…</div>
                          )}
                        </div>
                      </details>
                    </>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => handleSavePp(meta.id)} disabled={saving || resetting || !eff || !!ppLoadError}>
                      <Save className="h-3.5 w-3.5 mr-1.5" />
                      {saving ? 'Menyimpan...' : 'Simpan'}
                    </Button>
                    {eff && (
                      <span className="text-[11px] text-muted-foreground">
                        Efektif:{' '}
                        {meta.flat
                          ? `${meta.unit === 'Rp' ? 'Rp ' : ''}${Number(eff.flat ?? 0).toLocaleString('id-ID')}/generate`
                          : `${meta.unit === 'Rp' ? 'Rp ' : ''}${Number(eff.default ?? 0).toLocaleString('id-ID')} ${meta.unit === 'token' ? 'token' : ''} default`}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="text-[11px] text-muted-foreground mt-2">
            Harga tersimpan di database (app_settings) dan dipakai jalur potong saldo/token. Semua field harga wajib
            terisi angka valid — field kosong/invalid ditolak, tidak diam-diam dilewati. Reset membuang semua override
            dan kembali ke bawaan kode.
          </div>
        </Section>

        {/* Antrean submit ARKX Nxbot — kapasitas nyata ada di jumlah akun pool */}
        <Section
          title="Antrean Submit ARKX Nxbot"
          sub="Berapa submit boleh jalan bersamaan per jalur kredensial — hanya admin yang melihatnya"
        >
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-muted-foreground mb-1">Submit bersamaan per akun (1–20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={nbQueueInput}
                  onChange={e => setNbQueueInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="1"
                />
              </div>
              <div>
                <div className="block text-[11px] text-muted-foreground mb-1">Job yang bisa benar-benar paralel</div>
                <div className="px-3 py-2 rounded-lg border border-border bg-card text-sm font-semibold">
                  {nbAkunPool} akun di pool server
                </div>
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-3 mt-3">
              <div>
                <label className="block text-[11px] text-muted-foreground mb-1">Video bulk bersamaan (1–20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={nbBulkInput}
                  onChange={e => setNbBulkInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm"
                  placeholder="2"
                />
              </div>
              <div>
                <div className="block text-[11px] text-muted-foreground mb-1">Video bulk yang benar-benar jalan bersamaan</div>
                <div className="px-3 py-2 rounded-lg border border-border bg-card text-sm font-semibold">
                  {nbBulkEfektif} video (dibatasi {nbAkunPool} akun di pool)
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={handleSaveNexabotQueue} disabled={nbQueueSaving || (nbQueueInput === '' && nbBulkInput === '')}>
                <Zap className={`h-4 w-4 mr-2 ${nbQueueSaving ? 'animate-pulse' : ''}`} />
                {nbQueueSaving ? 'Menyimpan...' : 'Simpan Antrean Submit'}
              </Button>
              <span className="text-[11px] text-muted-foreground">
                Naikkan angka ini hanya menambah slot antrean per akun. Satu akun ARKX Nxbot tetap
                hanya menjalankan satu job, jadi paralelitas nyata = jumlah akun pool.
                Video bulk bersamaan juga dibatasi akun pool — menaikkan angka bulk tanpa
                menambah akun pool hanya menambah varian yang menunggu lane.
              </span>
            </div>
          </div>
        </Section>

        {/* Kunci Server ARKX Nxbot */}
        <Section
          title="Kunci Server ARKX Nxbot"
          sub="Kunci induk yang dipakai member tanpa API key — disimpan di server, tidak pernah dikirim ke browser"
        >
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Status:</span>
              {mkStatus?.configured ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] text-emerald-400">
                  <CheckCircle className="h-3 w-3" />
                  Aktif — {mkStatus.source === 'database' ? 'dari dashboard' : 'dari .env'}
                </span>
              ) : mkLoadError ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Gagal dimuat
                </span>
              ) : mkStatus === null ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-card border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">Memuat status…</span>
              ) : (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-[11px] text-amber-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Belum diatur — member hanya bisa lewat sesi cookie server (bila ada)
                </span>
              )}
              {mkStatus && mkStatus.mode === 'off' && (
                <span className="text-[11px] text-amber-400">Mode di .env: off (kunci tidak dipakai)</span>
              )}
            </div>
            {mkLoadError && <LoadErrorBanner message={mkLoadError} onRetry={fetchMasterKeyStatus} />}

            <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
              Member yang sudah top up saldo atau punya Paket Unlimited aktif generate lewat kredensial
              server (kunci ini, atau sesi cookie di bawah bila kunci tidak tersedia); biaya Rp tetap
              dipotong dari saldo mereka. Kunci disimpan di database, tidak pernah ditampilkan lagi, dan
              tidak pernah dikirim ke browser mana pun. Isi kolom untuk mengganti kunci — nilai lama
              langsung tidak berlaku.
            </p>

            <div className="mt-3 flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={mkInput}
                onChange={e => setMkInput(e.target.value)}
                placeholder="Tempel API key ARKX Nxbot (nxb_...)"
                autoComplete="off"
                className="flex-1 px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono"
              />
              <Button size="sm" onClick={handleSaveMasterKey} disabled={mkSaving || !mkInput.trim()}>
                <KeyRound className={`h-4 w-4 mr-2 ${mkSaving ? 'animate-pulse' : ''}`} />
                {mkSaving ? 'Menyimpan...' : 'Simpan Kunci'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleClearMasterKey}
                disabled={mkSaving || !mkStatus?.configured || mkStatus?.source === 'env'}
                title={mkStatus?.source === 'env' ? 'Kunci berasal dari .env — hapus variabelnya di server' : undefined}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Hapus
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleCheckMasterKey}
                disabled={mkChecking || !mkStatus?.configured}
              >
                <Activity className={`h-4 w-4 mr-2 ${mkChecking ? 'animate-pulse' : ''}`} />
                {mkChecking ? 'Memeriksa...' : 'Cek Kunci'}
              </Button>
            </div>

            {mkStatus?.looks_like_cookie && (
              <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-300 leading-relaxed">
                Nilai yang tersimpan berbentuk <strong>cookie sesi</strong>, bukan API key — server
                mengabaikannya sebagai kunci. Pindahkan nilai itu ke bagian “Sesi Unlimited Server
                ARKX Nxbot”, lalu simpan API key ARKX Nxbot yang asli di sini.
              </div>
            )}

            {mkCheck && (
              <div
                className={`mt-3 rounded-lg border px-3 py-2 text-[12px] leading-relaxed ${
                  mkCheck.valid
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : mkCheck.transient
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : 'border-red-500/30 bg-red-500/10 text-red-300'
                }`}
              >
                <span className="font-medium">
                  {mkCheck.valid
                    ? `Kunci diterima (HTTP ${mkCheck.status})`
                    : mkCheck.transient
                      ? 'Cek gagal sementara'
                      : 'Kunci ditolak'}
                </span>
                {mkCheck.valid && (
                  <span className="ml-2 opacity-80">
                    kredit {mkCheck.credit ?? 'tidak terverifikasi'}
                    {mkCheck.telegram_id ? ` · telegram ${mkCheck.telegram_id}` : ''}
                  </span>
                )}
                {mkCheck.error && <div className="mt-1">{mkCheck.error}</div>}
              </div>
            )}

            <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
              Urutan yang dipakai server: kunci dashboard → <code className="break-all">NEXABOT_MASTER_API_KEY</code> di .env →
              tidak tersedia. Batas harian dan mode tetap diatur lewat env
              (<code className="break-all">NEXABOT_MASTER_KEY_MODE</code>, <code className="break-all">NEXABOT_MASTER_DAILY_CAP</code>).
            </div>
          </div>
        </Section>

        {/* AI ARKX AUTO Studio (Gemini) */}
        <Section
          title="AI ARKX AUTO Studio (Gemini)"
          sub="Kunci Gemini milik server untuk transkripsi, caption, dan voice-over di /studio — member Pro tidak perlu API key sendiri"
        >
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Status kunci:</span>
              {studioKeyStatus?.configured ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] text-emerald-400">
                  <CheckCircle className="h-3 w-3" />
                  Aktif — {studioKeyStatus.source === 'database' ? 'dari dashboard' : 'dari .env'}
                </span>
              ) : studioLoadError ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Gagal dimuat
                </span>
              ) : studioKeyStatus === null ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-card border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">Memuat status…</span>
              ) : (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-[11px] text-amber-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Belum diatur — AI Studio hanya jalan dengan API key Gemini milik member
                </span>
              )}
            </div>
            {studioLoadError && <LoadErrorBanner message={studioLoadError} onRetry={fetchStudioKeyStatus} />}

            <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
              Relay <code>/api/public/studio-ai</code> memakai kunci ini untuk member <b>Pro / Unlimited</b>
              (admin bebas). Nilainya disimpan di database, tidak pernah ditampilkan lagi, dan tidak pernah
              dikirim ke browser. Member yang sudah punya API key sendiri tetap memakai kuncinya.
            </p>

            <div className="mt-3 flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={studioKeyInput}
                onChange={e => setStudioKeyInput(e.target.value)}
                placeholder="Tempel API key Gemini (AIza... atau AQ.…)"
                autoComplete="off"
                className="flex-1 px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono"
              />
              <Button size="sm" onClick={handleSaveStudioKey} disabled={studioKeySaving || !studioKeyInput.trim()}>
                <KeyRound className={`h-4 w-4 mr-2 ${studioKeySaving ? 'animate-pulse' : ''}`} />
                {studioKeySaving ? 'Menyimpan...' : 'Simpan Kunci'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleClearStudioKey}
                disabled={studioKeySaving || !studioKeyStatus?.configured || studioKeyStatus?.source === 'env'}
                title={studioKeyStatus?.source === 'env' ? 'Kunci berasal dari .env — hapus variabelnya di server' : undefined}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Hapus
              </Button>
            </div>

            <div className="mt-4 flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-medium mb-1">Batas panggilan AI per member per hari</label>
                <input
                  type="number"
                  min={1}
                  value={studioCapInput}
                  onChange={e => setStudioCapInput(e.target.value)}
                  className="w-full sm:w-40 px-3 py-2 rounded-lg border border-border bg-card text-sm"
                />
              </div>
              <Button size="sm" variant="outline" onClick={handleSaveStudioCap} disabled={studioCapSaving}>
                {studioCapSaving ? 'Menyimpan...' : 'Simpan Batas'}
              </Button>
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
              Satu panggilan = satu transkripsi/plan/voice-over. Lewat batas ini relay menjawab 429 dan
              Studio beralih menampilkan pesan kuota, bukan error jaringan.
            </div>
          </div>
        </Section>

        {/* Sesi Unlimited ARKX Nxbot */}
        <Section
          title="Sesi Unlimited Server ARKX Nxbot"
          sub="Cookie login nexabot.id untuk jalur web — melayani member Unlimited, dan member saldo pada mode default"
        >
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Status sesi:</span>
              {mcStatus?.configured ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] text-emerald-400">
                  <CheckCircle className="h-3 w-3" />
                  Aktif — cookie tersimpan di server
                </span>
              ) : mcLoadError ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Gagal dimuat
                </span>
              ) : mcStatus === null ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-card border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">Memuat status…</span>
              ) : (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-[11px] text-amber-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Belum diatur — jalur sesi server tidak tersedia
                </span>
              )}
              {mcStatus && mcStatus.mode === 'off' && (
                <span className="text-[11px] text-amber-400">Mode di .env: off (sesi tidak dipakai)</span>
              )}
            </div>
            {mcLoadError && <LoadErrorBanner message={mcLoadError} onRetry={fetchMasterCookieStatus} />}

            <p className="mt-2 text-[12px] text-muted-foreground leading-relaxed">
              Paket Unlimited hanya dihormati lewat cookie login web (endpoint <code>/api/v1/generate</code>),
              bukan API key. Cookie ini disimpan di database, tidak pernah ditampilkan lagi, dan tidak
              pernah dikirim ke browser mana pun. Siapa yang boleh memakainya mengikuti mode server:
              member Unlimited saja, atau juga member bersaldo pada mode <code>unlimited-or-balance</code>{' '}
              (default). Biaya Rp per generate tetap dipotong dari saldo mereka.
            </p>

            <label className="block text-[12px] font-medium text-muted-foreground mt-3 mb-1">
              Tempel cookie sesi
            </label>
            <textarea
              value={mcInput}
              onChange={e => setMcInput(e.target.value)}
              placeholder={'Tempel nilai cookie ("session=...; x=..."), header "Cookie: ...", atau hasil Copy as cURL dari nexabot.id'}
              rows={3}
              autoComplete="off"
              spellCheck={false}
              className="w-full px-3 py-2 rounded-lg border border-border bg-card text-sm font-mono resize-y"
            />
            <div className="mt-1 text-[11px] text-muted-foreground leading-relaxed">
              Login di nexabot.id dengan akun Unlimited → DevTools → Network → pilih request ke
              <code> /api/v1/generate</code> → Copy as cURL → tempel di sini (atau salin nilai
              <code> document.cookie</code>). Isi kolom untuk mengganti cookie — nilai lama langsung tidak berlaku.
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={handleSaveMasterCookie} disabled={mcSaving || !mcInput.trim()}>
                <Cookie className={`h-4 w-4 mr-2 ${mcSaving ? 'animate-pulse' : ''}`} />
                {mcSaving ? 'Menyimpan...' : 'Simpan Sesi'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleCheckMasterCookie}
                disabled={mcChecking || !mcStatus?.configured}
                title={mcStatus?.configured ? undefined : 'Simpan cookie dulu'}
              >
                <Activity className={`h-4 w-4 mr-2 ${mcChecking ? 'animate-pulse' : ''}`} />
                {mcChecking ? 'Memeriksa...' : 'Cek Limit & Status'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleClearMasterCookie}
                disabled={mcSaving || !mcStatus?.configured}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Hapus
              </Button>
            </div>

            {mcCheck && (
              <div className="mt-4 rounded-lg border border-border bg-card/60 p-3">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="text-sm font-medium">Hasil cek</span>
                  {mcCheck.ok && mcCheck.unlimited ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] text-emerald-400">
                      <CheckCircle className="h-3 w-3" />
                      Unlimited aktif
                    </span>
                  ) : mcCheck.ok && mcCheck.expired ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
                      <AlertTriangle className="h-3 w-3" />
                      Paket kedaluwarsa
                    </span>
                  ) : mcCheck.ok ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-[11px] text-amber-400">
                      <AlertTriangle className="h-3 w-3" />
                      Sesi valid, tapi Unlimited tidak terdeteksi
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/10 border border-red-500/30 px-2.5 py-0.5 text-[11px] text-red-400">
                      <AlertTriangle className="h-3 w-3" />
                      {mcCheck.transient ? 'Gagal sementara' : 'Sesi ditolak'}
                    </span>
                  )}
                </div>

                {mcCheck.error && (
                  <div className="mb-2 text-[12px] text-red-400 leading-relaxed">{mcCheck.error}</div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-[12px]">
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Paket</span>
                    <span className="font-medium">{mcCheck.plan || 'tidak terverifikasi'}</span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Berlaku sampai</span>
                    <span className="font-medium">{formatUntilTeks(mcCheck.until) || 'tidak terverifikasi'}</span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Saldo kredit</span>
                    <span className="font-medium">
                      {mcCheck.balance != null
                        ? `${mcCheck.balance.toLocaleString('id-ID')} cr`
                        : 'tidak terverifikasi'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Email</span>
                    <span className="font-medium truncate">
                      {samarkanEmail(mcCheck.email) || 'tidak terverifikasi'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Telegram ID</span>
                    <span className="font-medium">{mcCheck.telegram_id || 'tidak terverifikasi'}</span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">Premium Credit</span>
                    <span className="font-medium">
                      {mcCheck.premium_balance != null
                        ? `${formatSaldoPremium(mcCheck.premium_balance)} kredit${mcCheck.premium_active ? ' (aktif)' : ''}`
                        : 'tidak terverifikasi'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-border/60 py-1">
                    <span className="text-muted-foreground">HTTP</span>
                    <span className="font-medium">{mcCheck.status ?? '—'}</span>
                  </div>
                </div>

                <div className="mt-2 text-[11px] text-muted-foreground leading-relaxed">
                  Field yang tidak dikenali bentuk responsnya ditandai “tidak terverifikasi” — itu bukan
                  berarti sesi mati. Cek ulang setelah beberapa saat kalau hasilnya gagal sementara.
                  {mcCheck.ok && !mcCheck.unlimited && mcCheck.response_keys && mcCheck.response_keys.length > 0 && (
                    <> Field respons upstream: {mcCheck.response_keys.join(', ')}.</>
                  )}
                </div>
              </div>
            )}
          </div>
        </Section>

        <NexabotAccountPoolSection
          token={token}
          addToast={addToast}
          refreshSignal={`${mkStatus?.configured ? 1 : 0}-${mcStatus?.configured ? 1 : 0}`}
        />

        <ProviderServerKeySection provider="seavi" label="ARKX SV labs" token={token} addToast={addToast} />

        <ProviderServerKeySection provider="posbot" label="ARKX PSbot" token={token} addToast={addToast} />

        <ProviderServerKeySection provider="clipper" label="Clipper" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="dirghi" label="ARKX Drghi" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="universeai" label="ARKX Studio" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="sml" label="ARKX SML" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="muller" label="ARKX Muller" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="createpulse" label="CreatePulse" token={token} addToast={addToast} />
        <ProviderServerKeySection provider="elevenlabs" label="ElevenLabs (Clone Voice langsung)" token={token} addToast={addToast} />

        <MuseCredentialsSection token={token} addToast={addToast} />

        <RunningHubPoolSection token={token} addToast={addToast} />

        <KiePoolSection token={token} addToast={addToast} />

        {/* Save Button */}
        <div className="flex flex-wrap items-center gap-3 mt-6">
          <Button onClick={handleSave} disabled={saving || !settingsLoaded} title={!settingsLoaded ? 'Pengaturan belum berhasil dimuat' : undefined}>
            <Save className={`h-4 w-4 mr-2 ${saving ? 'animate-spin' : ''}`} />
            {saving ? 'Saving...' : 'Save Settings'}
          </Button>
          <Button variant="outline" onClick={fetchData} disabled={refreshing || loading} aria-label="Muat ulang pengaturan">
            <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat ulang…' : 'Muat ulang pengaturan'}
          </Button>
          {!settingsLoaded && (
            <span className="text-[11px] text-red-400">Save Settings aktif setelah pengaturan berhasil dimuat.</span>
          )}
        </div>
      </PageContent>
    </div>
  )
}
