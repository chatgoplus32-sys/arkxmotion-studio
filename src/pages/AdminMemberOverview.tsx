import { useState, useEffect, useCallback, Fragment } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Input, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { formatRp } from '@/lib/payment'
import { Crown, Coins, Search, RefreshCw, ChevronDown, Wallet, Scissors, Zap } from 'lucide-react'

interface UsageCell { total: number; used: number; refunded: number; cost: number }
interface MemberOverview {
  id: number
  name: string
  email: string
  role: string
  approved: boolean
  plan: string
  created_at: string
  balances: Record<string, number>
  balance_rp_total: number
  seavi_tokens: number
  usage: Record<string, UsageCell>
  generate: { total: number; berhasil: number; gagal: number; terpakai_rp: number }
  packages: {
    nexabot_unlimited: { expires_at: string; days_left: number; slug: string } | null
    clipper_unlimited: { expires_at: string; days_left: number } | null
    arkxapi_package: { expires_at: string; days_left: number } | null
  }
}

const WALLET_LABELS: Record<string, string> = {
  nexabot: 'ARKX Nxbot',
  createpulse: 'CreatePulse',
  muse: 'MuseAI',
  seavi: 'SV labs (token)',
  posbot: 'ARKX PSbot',
  runninghub: 'RunningHub',
  kie: 'Kie AI',
  dirghi: 'ARKX Drghi',
  sml: 'ARKX SML',
  universeai: 'ARKX Studio',
  clipper: 'Clipper',
  arkxapi: 'Portal ARKX API',
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(String(iso).replace(' ', 'T') + (String(iso).includes('T') || String(iso).endsWith('Z') ? '' : 'Z'))
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : String(iso)
}

export default function AdminMemberOverviewPage() {
  const token = useAuthStore((s) => s.token)
  const [members, setMembers] = useState<MemberOverview[]>([])
  const [summary, setSummary] = useState({ total_member: 0, total_saldo_rp: 0, total_generate: 0, total_berhasil: 0, total_gagal: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)

  const load = useCallback(async (query = q) => {
    if (!token) return
    setLoading(true); setError('')
    try {
      const path = query.trim() ? `/api/admin/member-overview?q=${encodeURIComponent(query.trim())}&limit=200` : '/api/admin/member-overview?limit=200'
      const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      setMembers(data.members || [])
      setSummary(data.summary || summary)
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data member')
    } finally {
      setLoading(false)
    }
  }, [token, q])

  useEffect(() => { void load('') }, []) // muat pertama tanpa filter dari state q awal

  const successRate = summary.total_generate > 0 ? Math.round((summary.total_berhasil / summary.total_generate) * 100) : 0

  return (
    <PageContent>
      <PageHeader
        eyebrow="Admin"
        title="Member"
        highlight="& Saldo"
        desc="Saldo semua layanan, paket aktif, dan riwayat generate dari seluruh member — dalam satu tabel."
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Total Member', value: summary.total_member.toLocaleString('id-ID'), icon: <Crown className="h-4 w-4" /> },
          { label: 'Total Saldo Beredar', value: formatRp(summary.total_saldo_rp), icon: <Coins className="h-4 w-4" /> },
          { label: 'Total Generate', value: summary.total_generate.toLocaleString('id-ID'), icon: <Zap className="h-4 w-4" /> },
          { label: 'Berhasil', value: `${summary.total_berhasil.toLocaleString('id-ID')} (${successRate}%)`, icon: <Scissors className="h-4 w-4" /> },
          { label: 'Gagal / Direfund', value: summary.total_gagal.toLocaleString('id-ID'), icon: <Wallet className="h-4 w-4" /> },
        ].map((c) => (
          <div key={c.label} className="panel p-3.5">
            <div className="flex items-center gap-1.5 text-primary">{c.icon}<span className="eyebrow">{c.label}</span></div>
            <div className="mt-1.5 break-words text-lg font-black leading-tight">{c.value}</div>
          </div>
        ))}
      </div>

      <Section title="Semua Member">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input
            aria-label="Cari nama atau email member"
            placeholder="Cari nama / email member…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void load() }}
            className="min-h-[44px] max-w-sm flex-1"
          />
          <Button type="button" className="min-h-[44px]" onClick={() => void load()} loading={loading}>
            <Search className="mr-1.5 h-4 w-4" /> Cari
          </Button>
          <Button type="button" variant="outline" className="min-h-[44px]" onClick={() => { setQ(''); void load('') }} disabled={loading}>
            <RefreshCw className="mr-1.5 h-4 w-4" /> Muat ulang
          </Button>
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          Saldo Rp adalah gabungan semua layanan kecuali token ARKX SV labs. “Berhasil” = generate yang terpakai normal; “Gagal” = generate yang direfund. Klik baris member untuk rincian per layanan.
        </p>

        {error && <p role="alert" className="mb-3 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        {loading ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Memuat ringkasan member…</div>
        ) : members.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Tidak ada member yang cocok.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="responsive-table w-full min-w-[860px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-semibold">Member</th>
                  <th className="px-2 py-2 font-semibold">Saldo tersisa</th>
                  <th className="px-2 py-2 font-semibold">Paket aktif</th>
                  <th className="px-2 py-2 font-semibold">Generate</th>
                  <th className="px-2 py-2" aria-label="Rincian" />
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const open = openId === m.id
                  const positiveBalances = Object.entries(m.balances).filter(([, v]) => v > 0)
                  return (
                    <Fragment key={m.id}>
                      <tr className="border-b border-border/60 align-top">
                        <td data-label="Member" className="px-2 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold">{m.name}</div>
                          <div className="text-[11px] text-muted-foreground">{m.email}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <Badge variant={m.plan === 'pro' || m.role === 'admin' ? 'success' : 'secondary'}>{m.role === 'admin' ? 'Admin' : m.plan === 'pro' ? 'Pro' : 'Free'}</Badge>
                            {!m.approved && <Badge variant="warning">Belum disetujui</Badge>}
                          </div>
                        </td>
                        <td data-label="Saldo tersisa" className="px-2 py-2.5">
                          <div className="font-bold">{formatRp(m.balance_rp_total)}</div>
                          {m.seavi_tokens > 0 && <div className="text-[11px] text-muted-foreground">+ {m.seavi_tokens.toLocaleString('id-ID')} token SV labs</div>}
                          <div className="mt-1 flex flex-wrap gap-1">
                            {positiveBalances.map(([k, v]) => (
                              <span key={k} className="rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                {WALLET_LABELS[k] || k}: {k === 'seavi' ? `${v.toLocaleString('id-ID')} token` : formatRp(v)}
                              </span>
                            ))}
                            {positiveBalances.length === 0 && <span className="text-[11px] text-muted-foreground">semua saldo kosong</span>}
                          </div>
                        </td>
                        <td data-label="Paket aktif" className="px-2 py-2.5">
                          <div className="flex flex-col items-start gap-1">
                            {m.packages.nexabot_unlimited && <Badge variant="success">Nxbot Unlimited s/d {fmtDate(m.packages.nexabot_unlimited.expires_at)} ({m.packages.nexabot_unlimited.days_left} hari)</Badge>}
                            {m.packages.clipper_unlimited && <Badge variant="success">Clipper Unlimited s/d {fmtDate(m.packages.clipper_unlimited.expires_at)} ({m.packages.clipper_unlimited.days_left} hari)</Badge>}
                            {m.packages.arkxapi_package && <Badge variant="success">Portal Unlimited s/d {fmtDate(m.packages.arkxapi_package.expires_at)} ({m.packages.arkxapi_package.days_left} hari)</Badge>}
                            {!m.packages.nexabot_unlimited && !m.packages.clipper_unlimited && !m.packages.arkxapi_package && <span className="text-[11px] text-muted-foreground">tidak ada paket aktif</span>}
                          </div>
                        </td>
                        <td data-label="Generate" className="px-2 py-2.5">
                          <div className="font-bold">{m.generate.total.toLocaleString('id-ID')} kali</div>
                          <div className="text-[11px] text-success">berhasil {m.generate.berhasil.toLocaleString('id-ID')}</div>
                          <div className="text-[11px] text-destructive">gagal {m.generate.gagal.toLocaleString('id-ID')}</div>
                          {m.generate.terpakai_rp > 0 && <div className="text-[11px] text-muted-foreground">terpakai {formatRp(m.generate.terpakai_rp)}</div>}
                        </td>
                        <td className="px-2 py-2.5">
                          <button type="button" onClick={() => setOpenId(open ? null : m.id)} aria-expanded={open} aria-label={`Rincian ${m.name}`} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg border border-border transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
                          </button>
                        </td>
                      </tr>
                      {open && (
                        <tr key={`${m.id}-detail`} className="border-b border-border/60 bg-background/40">
                          <td colSpan={5} className="px-3 py-3">
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {Object.keys(WALLET_LABELS).map((k) => {
                                const bal = m.balances[k] || 0
                                const u = m.usage[k]
                                if (!bal && !u) return null
                                return (
                                  <div key={k} className="rounded-xl border border-border px-3 py-2 text-[12px]">
                                    <div className="font-bold">{WALLET_LABELS[k]}</div>
                                    <div className="text-muted-foreground">
                                      Sisa: {k === 'seavi' ? `${bal.toLocaleString('id-ID')} token` : formatRp(bal)}
                                      {u ? ` · generate ${u.total}× (berhasil ${u.used}, gagal ${u.refunded})` : ''}
                                    </div>
                                  </div>
                                )
                              })}
                              {Object.keys(m.balances).length === 0 && Object.keys(m.usage).length === 0 && (
                                <p className="text-[12px] text-muted-foreground">Member ini belum pernah memakai layanan berbayar dan belum punya saldo.</p>
                              )}
                            </div>
                            <p className="mt-2 text-[11px] text-muted-foreground">Member sejak {fmtDate(m.created_at)} · ID user {m.id}</p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </PageContent>
  )
}
