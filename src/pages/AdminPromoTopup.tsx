import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'

interface Promo {
  id: number
  code: string
  description: string
  discount_type: 'percent' | 'nominal'
  discount_value: number
  max_discount: number
  min_topup: number
  quota_total: number
  quota_per_member: number
  provider: string
  starts_at: string | null
  ends_at: string | null
  active: number
  used_count: number
  reserved_count: number
  total_discount_used: number
  created_at: string
}

interface ProviderOpt { id: string; label: string }

interface Riwayat {
  id: number
  code: string
  user_email: string | null
  user_name: string | null
  provider: string
  amount: number
  discount: number
  pay_base: number
  status: 'pending' | 'used' | 'void'
  created_at: string
  used_at: string | null
}

const inputCls = 'flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm'
const labelCls = 'text-sm font-medium mb-1 block'

function keDatetimeLocal(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function AdminPromoTopupPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const headers = useMemo(
    () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }),
    [token],
  )
  const [promos, setPromos] = useState<Promo[]>([])
  const [providers, setProviders] = useState<ProviderOpt[]>([])
  const [history, setHistory] = useState<Riwayat[]>([])
  const [busy, setBusy] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)

  const [code, setCode] = useState('')
  const [description, setDescription] = useState('')
  const [discountType, setDiscountType] = useState<'percent' | 'nominal'>('percent')
  const [discountValue, setDiscountValue] = useState('10')
  const [maxDiscount, setMaxDiscount] = useState('')
  const [minTopup, setMinTopup] = useState('')
  const [quotaTotal, setQuotaTotal] = useState('')
  const [quotaPerMember, setQuotaPerMember] = useState('')
  const [provider, setProvider] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [active, setActive] = useState(true)

  const load = useCallback(async () => {
    const [r1, r2] = await Promise.all([
      fetch('/api/promo-topup/admin/list', { headers }),
      fetch('/api/promo-topup/admin/history?limit=50', { headers }),
    ])
    if (r1.ok) {
      const d = await r1.json()
      setPromos(d.promos || [])
      setProviders(d.providers || [])
    }
    if (r2.ok) setHistory((await r2.json()).history || [])
  }, [headers])

  useEffect(() => { load() }, [load])

  const resetForm = () => {
    setEditId(null)
    setCode(''); setDescription(''); setDiscountType('percent'); setDiscountValue('10')
    setMaxDiscount(''); setMinTopup(''); setQuotaTotal(''); setQuotaPerMember('')
    setProvider(''); setStartsAt(''); setEndsAt(''); setActive(true)
  }

  const mulaiEdit = (p: Promo) => {
    setEditId(p.id)
    setCode(p.code); setDescription(p.description || '')
    setDiscountType(p.discount_type); setDiscountValue(String(p.discount_value))
    setMaxDiscount(p.max_discount ? String(p.max_discount) : '')
    setMinTopup(p.min_topup ? String(p.min_topup) : '')
    setQuotaTotal(p.quota_total ? String(p.quota_total) : '')
    setQuotaPerMember(p.quota_per_member ? String(p.quota_per_member) : '')
    setProvider(p.provider || '')
    setStartsAt(keDatetimeLocal(p.starts_at)); setEndsAt(keDatetimeLocal(p.ends_at))
    setActive(!!p.active)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const simpan = async () => {
    setBusy(true)
    try {
      const body = {
        code: code.trim().toUpperCase(),
        description,
        discount_type: discountType,
        discount_value: Number(discountValue) || 0,
        max_discount: Number(maxDiscount) || 0,
        min_topup: Number(minTopup) || 0,
        quota_total: Number(quotaTotal) || 0,
        quota_per_member: Number(quotaPerMember) || 0,
        provider,
        starts_at: startsAt ? new Date(startsAt).toISOString() : null,
        ends_at: endsAt ? new Date(endsAt).toISOString() : null,
        active,
      }
      const res = await fetch(editId ? `/api/promo-topup/admin/${editId}` : '/api/promo-topup/admin', {
        method: editId ? 'PATCH' : 'POST',
        headers,
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        addToast(data?.error || 'Gagal menyimpan promo', 'error')
        return
      }
      addToast(editId ? 'Promo diperbarui' : `Promo ${body.code} dibuat`, 'success')
      resetForm()
      load()
    } finally {
      setBusy(false)
    }
  }

  const toggleAktif = async (p: Promo) => {
    const res = await fetch(`/api/promo-topup/admin/${p.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ active: !p.active }),
    })
    if (res.ok) {
      addToast(p.active ? `Promo ${p.code} dinonaktifkan` : `Promo ${p.code} diaktifkan`, 'success')
      load()
    } else {
      addToast('Gagal mengubah status promo', 'error')
    }
  }

  const labelProvider = (id: string) =>
    id ? providers.find((p) => p.id === id)?.label || id : 'Semua provider saldo'

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="Admin"
        title="Promo / Kode Diskon"
        highlight="Topup"
        desc="Member bayar lebih murah, saldo masuk nominal penuh. Kuota hanya terpakai saat pembayaran lunas."
      />

      <Section title={editId ? 'Edit Promo' : 'Buat Promo Baru'} sub="Kosongkan kuota/batas untuk tanpa batas">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Kode promo</label>
            <input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="HEMAT10" />
          </div>
          <div>
            <label className={labelCls}>Provider tujuan</label>
            <select className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">Semua provider saldo</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Tipe diskon</label>
            <select className={inputCls} value={discountType} onChange={(e) => setDiscountType(e.target.value as 'percent' | 'nominal')}>
              <option value="percent">Persen (%)</option>
              <option value="nominal">Nominal (Rp)</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{discountType === 'percent' ? 'Diskon (%)' : 'Diskon (Rp)'}</label>
            <input className={inputCls} type="number" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Batas maks diskon (Rp)</label>
            <input className={inputCls} type="number" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} placeholder="Tanpa batas" />
          </div>
          <div>
            <label className={labelCls}>Minimal topup (Rp)</label>
            <input className={inputCls} type="number" value={minTopup} onChange={(e) => setMinTopup(e.target.value)} placeholder="Tanpa minimal" />
          </div>
          <div>
            <label className={labelCls}>Kuota total</label>
            <input className={inputCls} type="number" value={quotaTotal} onChange={(e) => setQuotaTotal(e.target.value)} placeholder="Tanpa batas" />
          </div>
          <div>
            <label className={labelCls}>Kuota per member</label>
            <input className={inputCls} type="number" value={quotaPerMember} onChange={(e) => setQuotaPerMember(e.target.value)} placeholder="Tanpa batas" />
          </div>
          <div>
            <label className={labelCls}>Mulai berlaku</label>
            <input className={inputCls} type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Berakhir</label>
            <input className={inputCls} type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </div>
        </div>
        <div className="mt-3">
          <label className={labelCls}>Keterangan (opsional)</label>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Promo Tahun Baru" />
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Aktif
        </label>
        <div className="mt-4 flex gap-2">
          <Button onClick={simpan} disabled={busy || !code.trim()} className="flex-1">
            {busy ? 'Menyimpan…' : editId ? 'Simpan Perubahan' : 'Buat Promo'}
          </Button>
          {editId && <Button variant="outline" onClick={resetForm}>Batal Edit</Button>}
        </div>
      </Section>

      <Section title="Daftar Promo">
        {promos.length === 0 && <div className="text-sm text-muted-foreground">Belum ada promo.</div>}
        <div className="space-y-2">
          {promos.map((p) => (
            <div key={p.id} className="rounded-xl border border-border bg-card/30 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold">{p.code}</div>
                {p.active
                  ? <Badge variant="success">Aktif</Badge>
                  : <Badge variant="destructive">Nonaktif</Badge>}
              </div>
              <div className="mt-1 text-[12px] text-muted-foreground leading-relaxed">
                {p.discount_type === 'percent' ? `Diskon ${p.discount_value}%` : `Diskon ${formatRp(p.discount_value)}`}
                {p.max_discount > 0 && ` maks ${formatRp(p.max_discount)}`}
                {p.min_topup > 0 && ` · min topup ${formatRp(p.min_topup)}`}
                {' · '}{labelProvider(p.provider)}
                <br />
                Terpakai {p.used_count}{p.quota_total > 0 ? `/${p.quota_total}` : ''}
                {p.reserved_count > 0 && ` (+${p.reserved_count} menunggu bayar)`}
                {p.quota_per_member > 0 && ` · maks ${p.quota_per_member}/member`}
                {' · total diskon '}{formatRp(p.total_discount_used)}
                {p.ends_at && <><br />Berakhir {new Date(p.ends_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</>}
                {p.description && <><br />{p.description}</>}
              </div>
              <div className="mt-2 flex gap-2">
                <Button variant="outline" onClick={() => mulaiEdit(p)}>Edit</Button>
                <Button variant="outline" onClick={() => toggleAktif(p)}>
                  {p.active ? 'Nonaktifkan' : 'Aktifkan'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Riwayat Pemakaian">
        {history.length === 0 && <div className="text-sm text-muted-foreground">Belum ada pemakaian.</div>}
        <div className="space-y-2">
          {history.map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/30 p-3">
              <div className="text-[12px] leading-relaxed">
                <b>{h.code}</b> · {h.user_name || h.user_email || '-'} · {labelProvider(h.provider)}
                <br />
                <span className="text-muted-foreground">
                  Topup {formatRp(h.amount)} · bayar {formatRp(h.pay_base)} · diskon {formatRp(h.discount)}
                  <br />
                  {new Date(h.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                </span>
              </div>
              {h.status === 'used'
                ? <Badge variant="success">Lunas</Badge>
                : h.status === 'pending'
                  ? <Badge variant="warning">Menunggu bayar</Badge>
                  : <Badge variant="destructive">Batal</Badge>}
            </div>
          ))}
        </div>
      </Section>
    </PageContent>
  )
}
