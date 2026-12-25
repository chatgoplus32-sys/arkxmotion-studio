import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { formatRp } from '@/lib/payment'
import { fetchNexabotWallet, nexabotRemainingLabel, type NexabotUnlimited } from '@/lib/nexabotWallet'
import { fetchSeaviWallet } from '@/lib/seaviWallet'
import { fetchPosbotWallet } from '@/lib/posbotWallet'
import { fetchKieWallet } from '@/lib/kieWallet'
import { fetchDirghiWallet } from '@/lib/dirghiWallet'
import { fetchUniverseAiWallet } from '@/lib/universeaiWallet'
import { fetchClipperWallet, formatClipperWib } from '@/lib/clipperWallet'
import { cn } from '@/lib/utils'
import { ArrowUpRight, Loader2, RefreshCw } from 'lucide-react'
import { providerVisual } from '@/lib/providerVisual'

type ServiceKey = 'createpulse' | 'nexabot' | 'seavi' | 'posbot' | 'clipper' | 'kie' | 'dirghi' | 'universeai' | 'sml' | 'muller'

interface ServiceDef {
  key: ServiceKey
  label: string
  desc: string
  href: string
}

// Saldo ini benar-benar terpisah di server. Jangan pernah menjumlahkannya
// jadi satu angka — nilai Rupiah dan token punya satuan berbeda.
const SERVICES: ServiceDef[] = [
  // CreatePulse dihilangkan dari halaman Saldo atas permintaan operator (kartu saldo saja;
  // dompet & halaman topup-nya tidak diubah).
  {
    key: 'nexabot',
    label: 'ARKX Nxbot',
    desc: 'Paling umum dipakai pemula — video, audio, paket Unlimited & Premium Credit.',
    href: '/topup/nexabot',
  },
  {
    key: 'seavi',
    label: 'ARKX SV labs',
    desc: 'Dibeli per paket token, dipotong per generate.',
    href: '/topup/seavi',
  },
  {
    key: 'posbot',
    label: 'ARKX PSbot',
    desc: 'Saldo Rupiah, dipotong per generate sesuai tarif model.',
    href: '/topup/posbot',
  },
  {
    key: 'kie',
    label: 'Kie AI',
    desc: 'Untuk Motion Control (Kling).',
    href: '/topup/kie',
  },
  {
    key: 'dirghi',
    label: 'ARKX Drghi',
    desc: 'Saldo Rupiah untuk model video ARKX Drghi.',
    href: '/topup/dirghi',
  },
  {
    key: 'sml',
    label: 'ARKX SML',
    desc: 'Saldo Rupiah untuk model WAN 3.0 & Seedance VIP.',
    href: '/topup/sml',
  },
  {
    key: 'muller',
    label: 'ARKX Muller',
    desc: 'Saldo Rupiah, dipotong sebesar harga model yang dipilih.',
    href: '/topup/muller',
  },
  {
    key: 'universeai',
    label: 'ARKX Studio',
    desc: 'Saldo Rupiah untuk video, gambar & musik ARKX Studio.',
    href: '/topup/universeai',
  },
]

type Satuan = 'Rp' | 'token' | 'kredit'

interface ServiceState {
  amount: number | null
  /** Satuan angka di kartu. ARKX PSbot & CreatePulse Rupiah, ARKX SV labs token, ARKX Nxbot kredit. */
  unit: Satuan
  /** Harga satuan dari server (ARKX Nxbot per generate, ARKX SV labs per token). */
  unitPrice: number | null
  /** Keterangan tambahan, mis. status Paket Unlimited. */
  note: string | null
  /** Baris harga langganan (ARKX Nxbot), mis. "Unlimited Mingguan Rp 30.000/7 hari". */
  subExtra?: string | null
  /** true = angka berasal dari penyedia, bukan dompet internal kita. */
  provider?: boolean
  /** Baris penjelas sumber angka. */
  detail?: string | null
  /** Angka tidak tersedia, dengan alasan yang ditampilkan netral (bukan error). */
  unavailable?: string | null
}

const EMPTY_STATE: Record<ServiceKey, ServiceState> = {
  createpulse: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  nexabot: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  seavi: { amount: null, unit: 'token', unitPrice: null, note: null },
  posbot: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  clipper: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  kie: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  dirghi: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  universeai: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  sml: { amount: null, unit: 'Rp', unitPrice: null, note: null },
  muller: { amount: null, unit: 'Rp', unitPrice: null, note: null },
}

async function fetchWalletBalance(token: string, path: string): Promise<number | null> {
  try {
    const res = await fetch(path, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data?.balance === 'number' ? data.balance : null
  } catch {
    return null
  }
}

async function fetchCreatePulseBalance(token: string): Promise<number | null> {
  try {
    const res = await fetch('/api/createpulse/balance', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data?.balance === 'number' ? data.balance : null
  } catch {
    return null
  }
}

interface ProviderBalance {
  seavi?: { tokens: number | null; used: number | null; status: number | null; error: string | null }
  nexabot?: { credits: number | null; plan: string | null; unlimited: boolean; status: number | null; error: string | null }
  posbot?: { rupiah: number | null; source: 'upstream' | 'manual'; status: number | null; error: string | null }
  createpulse?: { error: string | null }
}

/**
 * Saldo asli penyedia untuk akun admin. Admin tidak menagih dirinya sendiri,
 * jadi dompet internal (yang selalu 0 karena tidak pernah dipotong) tidak
 * berarti apa-apa untuknya — yang relevan adalah sisa kredit di akun penyedia.
 */
async function fetchProviderBalance(token: string): Promise<ProviderBalance | null> {
  try {
    const res = await fetch('/api/provider-balance', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(25000),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const data = await res.json()
    return data && typeof data === 'object' ? (data as ProviderBalance) : null
  } catch {
    return null
  }
}

function amountLabel(state: ServiceState, loading: boolean): string {
  if (loading && state.amount === null) return '…'
  if (state.amount === null) return '—'
  if (state.unit === 'token') return `${state.amount} token`
  if (state.unit === 'kredit') {
    return `${state.amount.toLocaleString('id-ID', { maximumFractionDigits: 2 })} kredit`
  }
  return formatRp(state.amount)
}

function unitLabel(unit: Satuan): string {
  return unit === 'token' ? 'Token' : unit === 'kredit' ? 'Kredit' : 'Rupiah'
}

export default function SaldoLayananPage() {
  const { token, user } = useAuthStore()
  const isAdmin = user?.role === 'admin'
  const [services, setServices] = useState(EMPTY_STATE)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(async (silent = false) => {
    if (!token) {
      setLoading(false)
      return
    }
    const requestId = ++requestRef.current
    if (silent) setRefreshing(true)
    else setLoading(true)

    // Admin: baca saldo asli penyedia. Member: dompet internal seperti biasa.
    if (isAdmin) {
      const saldo = await fetchProviderBalance(token)
      if (requestId !== requestRef.current) return
      const gagal = 'Gagal menghubungi penyedia — coba Muat ulang'
      const sv = saldo?.seavi
      const nb = saldo?.nexabot
      const pb = saldo?.posbot
      setServices({
        createpulse: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          unavailable: saldo?.createpulse?.error ?? gagal,
        },
        nexabot: {
          amount: nb?.credits ?? null,
          unit: 'kredit',
          unitPrice: null,
          note: nb?.unlimited ? 'Paket Unlimited aktif' : null,
          provider: true,
          detail: nb?.plan
            ? `Paket ${nb.plan} · endpoint /api/v1/credits`
            : 'Sisa kredit akun ARKX Nxbot · endpoint /api/v1/credits',
          unavailable: nb?.error ?? gagal,
        },
        seavi: {
          amount: sv?.tokens ?? null,
          unit: 'token',
          unitPrice: null,
          note: null,
          provider: true,
          detail: sv?.used != null
            ? `Token terpakai ${sv.used} · endpoint /v1/balance`
            : 'Sisa token akun ARKX SV labs · endpoint /v1/balance',
          unavailable: sv?.error ?? gagal,
        },
        posbot: {
          amount: pb?.rupiah ?? null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: pb?.source === 'upstream'
            ? 'Dibaca dari /balance ARKX PSbot memakai kunci induk server'
            : 'Angka dari dashboard ARKX PSbot — kunci induk ARKX PSbot belum diatur di panel admin',
          unavailable: pb?.error ?? gagal,
        },
        kie: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Generate member memakai pool token master Kie AI (auto-rotate).',
          unavailable: 'Kelola di Sistem → Token Master Kie AI',
        },
        clipper: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Saldo Rupiah Clipper member (cuplik.online) dibaca dari wallet internal.',
          unavailable: 'Kelola di Sistem → Kunci Server Clipper',
        },
        dirghi: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Generate member memakai API key server ARKX Drghi.',
          unavailable: 'Kelola di Sistem → Kunci Server ARKX Drghi',
        },
        universeai: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Generate member memakai API key server ARKX Studio.',
          unavailable: 'Kelola di Sistem → Kunci Server ARKX Studio',
        },
        sml: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Generate member memakai API key server ARKX SML.',
          unavailable: 'Kelola di Sistem → Kunci Server ARKX SML',
        },
        muller: {
          amount: null,
          unit: 'Rp',
          unitPrice: null,
          note: null,
          provider: true,
          detail: 'Generate member memakai API key server ARKX Muller.',
          unavailable: 'Kelola di Sistem → Kunci Server ARKX Muller',
        },
      })
      setUpdatedAt(Date.now())
      setLoading(false)
      setRefreshing(false)
      return
    }

    const [createpulse, nexabot, seavi, posbot, clipper, kie, dirghi, universeai, sml, muller] = await Promise.all([
      fetchCreatePulseBalance(token),
      fetchNexabotWallet(token),
      fetchSeaviWallet(token),
      fetchPosbotWallet(token),
      fetchClipperWallet(token),
      fetchKieWallet(token),
      fetchDirghiWallet(token),
      fetchUniverseAiWallet(token),
      fetchWalletBalance(token, '/api/sml/balance'),
      fetchWalletBalance(token, '/api/muller/balance'),
    ])
    if (requestId !== requestRef.current) return

    const unlimited = nexabot?.unlimited
    const boosterPass = nexabot?.booster_unlimited
    const nexavidsPass = nexabot?.nexavids_unlimited
    const sisa = (u: NexabotUnlimited) => {
      const label = nexabotRemainingLabel(u)
      return label ? ` · ${label}` : ''
    }
    // Varian utama (packages[0]) = paket pertama — tampilkan harga langganan
    // yang berjalan supaya admin melihat efek perubahan di System Settings.
    const utama = nexabot?.packages?.[0] ?? null
    const subExtraNexabot = utama
      ? `Unlimited ${utama.label} ${formatRp(utama.price)}/${utama.days} hari`
      : null
    setServices({
      createpulse: { amount: createpulse, unit: 'Rp', unitPrice: null, note: null },
      nexabot: {
        amount: nexabot?.balance ?? null,
        unit: 'Rp',
        unitPrice: nexabot?.price ?? null,
        subExtra: subExtraNexabot,
        // Booster hanya menggratiskan Seedance/Omni/GPT Image, jadi disebut apa
        // adanya — jangan tampil sebagai "Unlimited" untuk saldo yang tetap terpotong.
        note: unlimited?.active
          ? `Paket Unlimited aktif${sisa(unlimited)}`
          : nexavidsPass?.active
            ? `Unlimited Premium NexaVids 2.0 aktif${sisa(nexavidsPass)} · ARKXVIDS gratis`
            : boosterPass?.active
              ? `Premium Booster aktif${sisa(boosterPass)} · music/tts per generate`
              : null,
      },
      seavi: {
        amount: seavi?.tokens ?? null,
        unit: 'token',
        unitPrice: seavi?.token_price ?? 1700,
        note: null,
      },
      posbot: {
        amount: posbot?.balance ?? null,
        unit: 'Rp',
        unitPrice: null,
        note: null,
      },
      kie: {
        amount: kie?.balance ?? null,
        unit: 'Rp',
        unitPrice: kie?.charge ?? 1500,
        note: null,
      },
      dirghi: {
        amount: dirghi?.balance ?? null,
        unit: 'Rp',
        unitPrice: null,
        note: null,
      },
      universeai: {
        amount: universeai?.balance ?? null,
        unit: 'Rp',
        unitPrice: null,
        note: null,
      },
      sml: { amount: sml, unit: 'Rp', unitPrice: null, note: null },
      muller: { amount: muller, unit: 'Rp', unitPrice: null, note: null },
      clipper: {
        amount: clipper?.balance ?? null,
        unit: 'Rp',
        unitPrice: null,
        note: clipper?.unlimited?.active
          ? `Unlimited aktif s/d ${formatClipperWib(clipper.unlimited.expires_at)}`
          : null,
      },
    })
    setUpdatedAt(Date.now())
    setLoading(false)
    setRefreshing(false)
  }, [token, isAdmin])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!token) return
    const timer = window.setInterval(() => {
      if (!document.hidden) load(true)
    }, 90000)
    const onVisible = () => {
      if (!document.hidden) load(true)
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load, token])

  const anyKnown = SERVICES.some((s) => services[s.key].amount !== null)
  const allFailed = !loading && !anyKnown

  return (
    <PageContent>
      <PageHeader
        eyebrow="Saldo & Paket"
        title="Saldo &"
        highlight="Top Up"
        desc={isAdmin
          ? 'Akun admin — angka dibaca langsung dari penyedia, bukan dari dompet internal.'
          : 'Pilih layanan yang saldonya mau diisi. Tiap layanan punya saldo sendiri-sendiri.'}
      />

      {!isAdmin && (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara top up saldo">
          <li><b className="text-foreground">1.</b> Pilih layanan sesuai model yang kamu pakai</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Klik tombol <b className="text-foreground">Top Up</b> di kartu layanan itu</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih nominal/paket, lalu bayar</li>
          <li className="w-full text-[11px]">⚠️ Saldo tiap layanan <b className="text-foreground">terpisah dan tidak bisa dipindah</b> — pastikan top up di layanan yang benar. Ragu? ARKX Nxbot adalah pilihan paling umum untuk pemula.</li>
        </ol>
      )}

      {!isAdmin && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm leading-relaxed">
          <b className="text-amber-400">Top up RunningHub sudah ditutup</b>
          <span className="text-muted-foreground">
            {' '}— layanan RunningHub sudah tidak aktif. Saldo lamamu sudah dipindah 1:1
            ke saldo Kie AI, jadi top up dan buat Motion Control dilanjutkan
            di Kie AI (Rp 1.500/generate).
          </span>{' '}
          <Link to="/topup/kie" className="font-semibold text-primary hover:underline">
            Top Up Kie AI →
          </Link>
        </div>
      )}

      <Section
        title="💳 Pilih Layanan yang Mau Diisi"
        sub={isAdmin
          ? 'Diambil dari penyedia tiap halaman dibuka (ARKX SV labs /v1/balance, ARKX Nxbot /api/v1/credits).'
          : 'Angka di tiap kartu adalah saldo kamu saat ini di layanan itu.'}
        right={
          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading || refreshing}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', (loading || refreshing) && 'animate-spin')} />
            Muat ulang
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-8">
          {SERVICES.map((service) => {
            const state = services[service.key]
            // `unknown` = gagal memuat. Angka yang memang tidak tersedia dari
            // penyedia diberi alasan sendiri lewat `unavailable`, bukan error.
            const unknown = !loading && state.amount === null && !state.unavailable
            const sub = state.detail
              ? state.detail
              : state.unit === 'token' && state.amount !== null
                ? `≈ ${formatRp(state.amount * (state.unitPrice ?? 1700))} · ${formatRp(state.unitPrice ?? 1700)}/token`
                : (service.key === 'nexabot' || service.key === 'kie') && state.unitPrice !== null
                  ? `${formatRp(state.unitPrice)}/generate`
                  : service.desc

            return (
              <Link
                key={service.key}
                to={service.href}
                aria-label={`Top up ${service.label}`}
                className="flex flex-col rounded-2xl border border-border bg-background/40 p-4 transition hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex items-center gap-2.5">
                  {(() => { const V = providerVisual(service.key); const Icon = V.icon; return (
                    <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl border', V.accent)}>
                      <Icon className="h-5 w-5" />
                    </span>
                  ) })()}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[15px] font-bold">{service.label}</span>
                      {service.key === 'nexabot' && (
                        <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">Paling umum</span>
                      )}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Saldo dalam {unitLabel(state.unit)}
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-[11px] leading-snug text-muted-foreground">{providerVisual(service.key).dipakai}</p>

                <div className="mt-3">
                  {loading && state.amount === null ? (
                    <div className="flex h-8 items-center gap-2 text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span className="text-xs">Memuat…</span>
                    </div>
                  ) : (
                    <div className={cn(
                      'font-mono text-lg font-bold tabular-nums 2xl:text-base',
                      (unknown || state.unavailable) && 'text-muted-foreground',
                    )}>
                      {amountLabel(state, loading)}
                    </div>
                  )}
                  <p className={cn('mt-1 text-[11px]', unknown ? 'text-destructive' : 'text-muted-foreground')}>
                    {unknown
                      ? 'Gagal memuat saldo layanan ini'
                      : state.amount === null && state.unavailable
                        ? state.unavailable
                        : sub}
                  </p>
                  {state.subExtra && !unknown && (
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{state.subExtra}</p>
                  )}
                  {state.note && !unknown && (
                    <p className="mt-1 inline-flex rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                      {state.note}
                    </p>
                  )}
                </div>

                {/* Seluruh kartu adalah Link ke halaman topup provider ini —
                    tombol di bawah hanya penanda visual (Link bersarang tidak valid).
                    Dulu tombol/klik disembunyikan untuk admin (state.provider),
                    sehingga kartu provider tidak bisa diklik sama sekali. */}
                <span className="mt-auto flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg bg-primary/10 px-2 py-2 pt-3 text-[13px] font-bold text-primary">
                  Top Up {service.label}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </span>
              </Link>
            )
          })}
        </div>

        {!isAdmin && (
          <Link
            to="/topup/manual"
            className="mt-3 flex flex-col gap-2 rounded-xl border border-border bg-background/40 px-4 py-3 transition hover:border-primary/40 hover:bg-accent/30 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <div className="text-sm font-semibold">Provider lain — Roboneo, Framia, dll.</div>
              <p className="text-[11px] text-muted-foreground">
                Belum punya dompet otomatis: ajukan nominal, bayar QRIS PayGateMe — terverifikasi otomatis.
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
              Top Up Manual
              <ArrowUpRight className="h-3.5 w-3.5" />
            </span>
          </Link>
        )}

        <div className="mt-4 flex flex-col gap-2 rounded-xl bg-secondary/50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {isAdmin
              ? 'Akun admin: ARKX SV labs dan ARKX Nxbot dibaca langsung dari penyedia; ARKX PSbot dibaca dari /balance bila kunci induknya sudah diatur (Sistem → Kunci Server ARKX PSbot), dan selama belum diatur memakai angka dari dashboard Anda; CreatePulse belum punya endpoint saldo di integrasi kita. Clipper dan ARKX Drghi memakai wallet internal member — kunci servernya diatur di Sistem → Kunci Server Clipper/ARKX Drghi. Dompet member tidak berubah.'
              : 'Saldo CreatePulse, ARKX Nxbot, ARKX PSbot, Kie AI, ARKX Drghi, ARKX SML, ARKX Muller, ARKX Studio, dan Clipper dalam Rupiah; ARKX SV labs dalam token. Tiap layanan punya dompet sendiri, jadi saldo tidak bisa dipindah atau dijumlahkan.'}
          </p>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            {allFailed
              ? 'Semua saldo gagal dimuat'
              : updatedAt
                ? `Diperbarui ${new Date(updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`
                : ''}
          </span>
        </div>

        {allFailed && (
          <button
            type="button"
            onClick={() => load()}
            className="mt-2 text-[11px] text-destructive hover:underline"
          >
            Gagal memuat saldo — coba lagi
          </button>
        )}
      </Section>
    </PageContent>
  )
}
