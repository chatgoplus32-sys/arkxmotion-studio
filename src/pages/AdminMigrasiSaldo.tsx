import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'

interface Member { id: number; name: string; email: string; role: string; plan: string }
interface Provider { id: string; label: string; unit: 'rp' | 'token'; balance: number }
interface Riwayat {
  id: number; created_at: string; user_email: string; user_name: string; admin_email: string
  from_provider: string; to_provider: string; amount_from: number; amount_to: number
  amount_rp: number; reason: string; from_before: number; from_after: number
  to_before: number; to_after: number
}

const rp = (n: number) => 'Rp' + n.toLocaleString('id-ID')
const fmt = (p: Provider | undefined, n: number) => (p?.unit === 'token' ? `${n} token` : rp(n))

export default function AdminMigrasiSaldoPage() {
  const { token } = useAuthStore()
  const headers = useMemo(
    () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }),
    [token],
  )
  const [q, setQ] = useState('')
  const [members, setMembers] = useState<Member[]>([])
  const [member, setMember] = useState<Member | null>(null)
  const [providers, setProviders] = useState<Provider[]>([])
  const [tokenPrice, setTokenPrice] = useState(1700)
  const [from, setFrom] = useState('posbot')
  const [to, setTo] = useState('seavi')
  const [nominal, setNominal] = useState('')
  const [semua, setSemua] = useState(false)
  const [reason, setReason] = useState('')
  const [history, setHistory] = useState<Riwayat[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const idemRef = useRef('')

  const loadHistory = useCallback(async () => {
    const r = await fetch('/api/admin/migrasi-saldo/history', { headers })
    if (r.ok) setHistory((await r.json()).history || [])
  }, [headers])

  const loadMember = useCallback(async (id: number) => {
    const r = await fetch(`/api/admin/migrasi-saldo/member/${id}`, { headers })
    if (!r.ok) return
    const d = await r.json()
    setMember(d.member)
    setProviders(d.providers || [])
    setTokenPrice(d.seavi_token_price || 1700)
  }, [headers])

  useEffect(() => { loadHistory() }, [loadHistory])
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await fetch(`/api/admin/migrasi-saldo/members?q=${encodeURIComponent(q)}`, { headers })
      if (r.ok) setMembers((await r.json()).members || [])
    }, 300)
    return () => clearTimeout(t)
  }, [q, headers])

  const pFrom = providers.find((p) => p.id === from)
  const pTo = providers.find((p) => p.id === to)
  const nominalNum = semua ? (pFrom?.balance ?? 0) : Number(nominal) || 0
  const nilaiRp = pFrom?.unit === 'token' ? nominalNum * tokenPrice : nominalNum
  const amountTo = pTo?.unit === 'token' ? Math.floor(nilaiRp / tokenPrice) : nilaiRp
  const amountRp = pTo?.unit === 'token' ? amountTo * tokenPrice : nilaiRp
  const amountFrom = pFrom?.unit === 'token' ? amountRp / tokenPrice : amountRp
  const sisa = nilaiRp - amountRp
  const valid =
    !!member && from !== to && nominalNum > 0 && amountTo > 0 &&
    nominalNum <= (pFrom?.balance ?? 0) && reason.trim().length > 0

  async function submit() {
    if (!valid || !member || busy) return
    if (!window.confirm(
      `Migrasi saldo ${member.email}\n${fmt(pFrom, amountFrom)} dari ${pFrom?.label} → ${fmt(pTo, amountTo)} di ${pTo?.label}\nAlasan: ${reason}\n\nLanjutkan?`,
    )) return
    setBusy(true)
    setMsg('')
    if (!idemRef.current) idemRef.current = crypto.randomUUID()
    try {
      const r = await fetch('/api/admin/migrasi-saldo', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: member.id, from_provider: from, to_provider: to,
          nominal: nominalNum, semua, reason, idempotency_key: idemRef.current,
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
      idemRef.current = ''
      setMsg(`Berhasil: ${fmt(pFrom, d.migrasi.amount_from)} ${pFrom?.label} → ${fmt(pTo, d.migrasi.amount_to)} ${pTo?.label}.`)
      setNominal('')
      setSemua(false)
      await loadMember(member.id)
      await loadHistory()
    } catch (e: any) {
      setMsg(`Gagal: ${e.message}`)
    } finally {
      setBusy(false)
    }
  }

  const labelOf = (id: string) => providers.find((p) => p.id === id)?.label || id

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4">
      <div>
        <h1 className="text-xl font-bold">Migrasi Saldo Provider</h1>
        <p className="text-sm text-muted-foreground">
          Pindahkan saldo member antar provider, mis. provider asal gangguan. Total nilai saldo
          member tidak berubah. ARKX SV labs satuannya token (1 token = {rp(tokenPrice)});
          sisa di bawah 1 token tetap di saldo asal.
        </p>
      </div>

      <div className="space-y-3 rounded-xl border p-4">
        <label className="block text-sm font-medium">Member</label>
        <input
          className="w-full rounded-lg border bg-background px-3 py-2"
          placeholder="Cari nama / email member…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="max-h-40 space-y-1 overflow-auto">
          {members.map((m) => (
            <button
              key={m.id}
              onClick={() => loadMember(m.id)}
              className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${member?.id === m.id ? 'bg-primary/10 font-semibold' : 'hover:bg-muted'}`}
            >
              {m.name} — {m.email} ({m.plan})
            </button>
          ))}
        </div>

        {member && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {providers.map((p) => (
                <div key={p.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                  <div className="text-muted-foreground">{p.label}</div>
                  <div className="font-semibold">{fmt(p, p.balance)}</div>
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Provider asal
                <select className="mt-1 w-full rounded-lg border bg-background px-3 py-2" value={from} onChange={(e) => setFrom(e.target.value)}>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.label} ({fmt(p, p.balance)})</option>)}
                </select>
              </label>
              <label className="text-sm">
                Provider tujuan
                <select className="mt-1 w-full rounded-lg border bg-background px-3 py-2" value={to} onChange={(e) => setTo(e.target.value)}>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.label} ({fmt(p, p.balance)})</option>)}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                Nominal ({pFrom?.unit === 'token' ? 'token' : 'Rp'})
                <input
                  type="number" min={1} disabled={semua}
                  className="mt-1 block w-44 rounded-lg border bg-background px-3 py-2 disabled:opacity-50"
                  value={semua ? (pFrom?.balance ?? 0) : nominal}
                  onChange={(e) => setNominal(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" checked={semua} onChange={(e) => setSemua(e.target.checked)} />
                Semua saldo
              </label>
            </div>

            <label className="block text-sm">
              Alasan / catatan (wajib)
              <input
                className="mt-1 w-full rounded-lg border bg-background px-3 py-2"
                placeholder="mis. ARKX PSbot gangguan, pindah ke ARKX SV labs"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>

            {nominalNum > 0 && from !== to && (
              <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                Pratinjau: {pFrom?.label} {fmt(pFrom, pFrom?.balance ?? 0)} → {fmt(pFrom, (pFrom?.balance ?? 0) - amountFrom)}
                {' · '}{pTo?.label} {fmt(pTo, pTo?.balance ?? 0)} → {fmt(pTo, (pTo?.balance ?? 0) + amountTo)}
                {sisa > 0 && <div>Sisa {rp(sisa)} tetap di {pFrom?.label} (di bawah 1 token).</div>}
                {nominalNum > (pFrom?.balance ?? 0) && <div className="text-red-500">Saldo asal tidak cukup.</div>}
              </div>
            )}

            <button
              disabled={!valid || busy}
              onClick={submit}
              className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy ? 'Memproses…' : 'Migrasi Saldo'}
            </button>
            {msg && <p className="text-sm">{msg}</p>}
          </>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="font-bold">Riwayat Migrasi</h2>
        {history.length === 0 && <p className="text-sm text-muted-foreground">Belum ada migrasi.</p>}
        {history.map((h) => (
          <div key={h.id} className="rounded-xl border px-4 py-3 text-sm">
            <div className="font-semibold">
              {h.user_name} ({h.user_email}): {labelOf(h.from_provider)} → {labelOf(h.to_provider)} · {rp(h.amount_rp)}
            </div>
            <div className="text-muted-foreground">
              {h.created_at} · oleh {h.admin_email} · {h.reason}
            </div>
            <div className="text-muted-foreground">
              Asal {h.from_before} → {h.from_after} · Tujuan {h.to_before} → {h.to_after}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
