import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label } from '@/components/ui'
import { VelianpayCheckoutButton, QrisPanel } from '@/components/QrisPayment'
import { PromoCodeField } from '@/components/PromoCodeField'
import { useAuthStore } from '@/stores/authStore'
import { formatRp, recreateVelianpayQris } from '@/lib/payment'
import { Wallet, Loader2, RefreshCw } from 'lucide-react'

interface TopupRow { id: number; amount: number; amount_total?: number; status: string; created_at: string }
interface Checkout { checkout_url?: string; payable_amount?: number; qris_image?: string; expires_at?: string | null; topupId?: number }

const API = '/api/muller'

export default function MullerTopupPage() {
  const token = useAuthStore((s) => s.token)
  const [balance, setBalance] = useState<number | null>(null)
  const [presets, setPresets] = useState<number[]>([10000, 25000, 50000, 100000])
  const [minTopup, setMinTopup] = useState(10000)
  const [amount, setAmount] = useState('')
  const [promoCode, setPromoCode] = useState('')
  const [topups, setTopups] = useState<TopupRow[]>([])
  const [checkout, setCheckout] = useState<Checkout | null>(null)
  const [submitted, setSubmitted] = useState<{ id: number; amount_total?: number; amount: number } | null>(null)
  const [qrRetrying, setQrRetrying] = useState(false)
  const [sukses, setSukses] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const muat = useCallback(async () => {
    if (!token) return
    const h = { Authorization: `Bearer ${token}` }
    const w = await fetch(`${API}/balance`, { headers: h }).then((r) => r.json()).catch(() => null)
    if (w) { setBalance(Number(w.balance) || 0); if (Array.isArray(w.presets)) setPresets(w.presets); if (w.min_topup) setMinTopup(w.min_topup) }
    const t = await fetch(`${API}/topups/mine`, { headers: h }).then((r) => r.json()).catch(() => null)
    if (t?.topups) setTopups(t.topups as TopupRow[])
  }, [token])

  useEffect(() => { void muat() }, [muat])

  // Setelah QR tampil, pantau status: begitu pengajuan itu approved, QR
  // diganti tampilan berhasil (sebelumnya QR tetap muncul walau sudah lunas).
  useEffect(() => {
    if (!checkout?.topupId) return
    const row = topups.find((t) => t.id === checkout.topupId)
    if (row && row.status === 'approved') {
      setSukses(row.amount_total || row.amount)
      setCheckout(null)
    }
  }, [topups, checkout])

  useEffect(() => {
    if (!checkout && !submitted) return
    const t = setInterval(() => { void muat() }, 10000)
    return () => clearInterval(t)
  }, [checkout, submitted, muat])

  // Checkout pertama gagal dibuat: siapkan ulang QRIS untuk pengajuan yang
  // sama (tanpa baris baru), pola halaman top-up lain.
  const cobaLagiQr = async () => {
    if (!token || !submitted || qrRetrying) return
    setQrRetrying(true)
    try {
      const bp = await recreateVelianpayQris(token, 'muller_topup', submitted.id)
      if (bp) setCheckout({ ...bp, topupId: submitted.id })
    } finally { setQrRetrying(false) }
  }

  const ajukan = async () => {
    if (!token || busy) return
    const n = Math.round(Number(amount))
    if (!Number.isFinite(n) || n < minTopup) { setError(`Minimal top up ${formatRp(minTopup)}`); return }
    setBusy(true); setError(null)
    try {
      const res = await fetch(`${API}/topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ amount: n, promo_code: promoCode }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      setSubmitted(data?.topup ? { id: data.topup.id, amount_total: data.topup.amount_total, amount: data.topup.amount } : null)
      setCheckout(data?.velianpay ? { ...data.velianpay, topupId: data?.topup?.id } : null)
      setAmount('')
      await muat()
    } catch (e: any) { setError(e?.message || 'Gagal mengajukan top up') } finally { setBusy(false) }
  }

  return (
    <PageContent width="narrow">
      <PageHeader eyebrow="SALDO LAYANAN" title="Top Up" highlight="ARKX Muller" desc="Isi saldo Rupiah ARKX Muller lewat QRISGate." />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <Section title="Saldo" icon={<Wallet className="h-4 w-4" />}>
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="text-xs text-muted-foreground">Saldo ARKX Muller saat ini</p>
              <p className="mt-1 text-2xl font-black tabular-nums">{balance == null ? '—' : formatRp(balance)}</p>
            </div>
            <Label htmlFor="muller-topup-amount" className="mt-3 block">Nominal top up</Label>
            <Input id="muller-topup-amount" type="number" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={String(minTopup)} className="mt-1.5 tabular-nums" />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {presets.map((v) => (
                <button key={v} type="button" onClick={() => setAmount(String(v))} className="min-h-[34px] rounded-full border border-border px-3 text-xs font-semibold hover:border-primary/60">
                  {formatRp(v)}
                </button>
              ))}
            </div>
            <PromoCodeField provider="muller" amount={Math.round(Number(amount)) || 0} code={promoCode} onCodeChange={setPromoCode} />
          <Button onClick={() => void ajukan()} disabled={busy} loading={busy} className="mt-3 min-h-[44px] w-full">Buat QRIS pembayaran</Button>
            {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
          </Section>

          {sukses != null && (
            <Section title="Top up berhasil" icon={<Wallet className="h-4 w-4" />}>
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-center">
                <p className="text-sm font-black text-emerald-400">✅ Pembayaran diterima</p>
                <p className="mt-1 text-2xl font-black tabular-nums">{formatRp(sukses)}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">Saldo ARKX Muller sudah bertambah otomatis.</p>
              </div>
            </Section>
          )}
          {checkout ? (
            <Section title="Pembayaran" icon={<Wallet className="h-4 w-4" />}>
              <VelianpayCheckoutButton url={checkout.checkout_url} payable={checkout.payable_amount} image={checkout.qris_image} expiresAt={checkout.expires_at} refTable="muller_topup" refId={checkout.topupId ?? submitted?.id} />
              <p className="text-[11px] text-muted-foreground">Saldo masuk otomatis setelah pembayaran terverifikasi (cek tiap 10 detik).</p>
            </Section>
          ) : submitted ? (
            <Section title="Pembayaran" icon={<Wallet className="h-4 w-4" />}>
              <QrisPanel exactAmount={submitted.amount_total || submitted.amount} onRetry={() => void cobaLagiQr()} retrying={qrRetrying} />
            </Section>
          ) : null}
        </div>

        <div className="lg:col-span-7">
          <Section title="Riwayat top up" icon={<RefreshCw className="h-4 w-4" />} right={<Button size="sm" variant="outline" onClick={() => void muat()} className="min-h-[36px]"><RefreshCw className="h-3.5 w-3.5" /> Muat</Button>}>
            {topups.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada pengajuan top up.</p>
            ) : (
              <div className="space-y-2">
                {topups.map((t) => (
                  <div key={t.id} className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-sm">
                    <span className="flex-1 font-semibold tabular-nums">{formatRp(t.amount_total || t.amount)}</span>
                    <span className="text-[11px] text-muted-foreground">{t.created_at}</span>
                    <Badge variant={t.status === 'approved' ? 'success' : t.status === 'rejected' ? 'destructive' : 'warning'}>{t.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      </div>
    </PageContent>
  )
}
