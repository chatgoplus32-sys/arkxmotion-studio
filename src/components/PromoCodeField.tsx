import { useEffect, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { formatRp } from '@/lib/payment'

interface PromoPreview {
  code: string
  discount: number
  pay_base: number
  credit_amount: number
}

/**
 * Kolom kode promo topup + pratinjau dari server: bayar berapa (sebelum
 * kode unik QRIS) vs saldo masuk berapa (nominal penuh). Validasi akhir
 * tetap di server saat invoice dibuat — pratinjau ini tidak memesan kuota.
 */
export function PromoCodeField({
  provider,
  amount,
  code,
  onCodeChange,
}: {
  provider: string
  amount: number
  code: string
  onCodeChange: (code: string) => void
}) {
  const { token } = useAuthStore()
  const [preview, setPreview] = useState<PromoPreview | null>(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    const kode = code.trim()
    setPreview(null)
    setError('')
    if (!kode || !token || !Number.isInteger(amount) || amount <= 0) return
    let batal = false
    setChecking(true)
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/promo-topup/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ code: kode, provider, amount }),
        })
        const data = await res.json().catch(() => null)
        if (batal) return
        if (res.ok && data?.promo) setPreview(data.promo)
        else setError(data?.error || 'Kode promo tidak bisa dipakai')
      } catch {
        if (!batal) setError('Gagal memeriksa kode promo')
      } finally {
        if (!batal) setChecking(false)
      }
    }, 450)
    return () => {
      batal = true
      clearTimeout(t)
    }
  }, [code, provider, amount, token])

  return (
    <div className="mb-4">
      <label className="text-sm font-medium mb-1 block">Kode promo (opsional)</label>
      <input
        type="text"
        value={code}
        onChange={(e) => onCodeChange(e.target.value.toUpperCase())}
        placeholder="Contoh: HEMAT10"
        autoCapitalize="characters"
        className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm uppercase"
      />
      {checking && <div className="mt-1 text-[11px] text-muted-foreground">Memeriksa kode…</div>}
      {preview && (
        <div className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-[12px] leading-relaxed">
          <div>Diskon <b className="text-emerald-500">−{formatRp(preview.discount)}</b></div>
          <div>
            Kamu bayar <b>{formatRp(preview.pay_base)}</b>
            <span className="text-muted-foreground"> (+ kode unik QRIS)</span>
          </div>
          <div>Saldo masuk tetap <b>{formatRp(preview.credit_amount)}</b></div>
        </div>
      )}
      {error && <div className="mt-1 text-[11px] text-red-500">{error}</div>}
    </div>
  )
}
