import { useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { Trash2, PlugZap } from 'lucide-react'
import { deleteMaamAccount, testMaamAccount, type MaamStateAccount } from '@/lib/maam'
import { formatQuotaExtra, formatQuotaReset, quotaRemainingPercent, timezoneShort } from '@/lib/maamQuota'

const LABELS: Record<string, string> = {
  muse: 'Muse / Meta',
  hark: 'Hark',
  cue: 'Cue / Manus',
  dot: 'ChatGPT / Dot',
  xiaodou: 'Xiaodou',
}

/**
 * Kartu akun ala MAAM desktop: nama (alias — di MAAM biasanya diisi email
 * akun, karena endpoint Muse tidak mengembalikan email), tag zona waktu,
 * paket + progress bar pemakaian, tanggal reset, dan sisa limit.
 * Bila kuota belum pernah berhasil diambil, tampilkan status jujur —
 * jangan angka palsu.
 */
export function AccountList({ accounts, onRefresh }: { accounts: MaamStateAccount[]; onRefresh: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [testing, setTesting] = useState<number | null>(null)
  const [result, setResult] = useState<Record<number, string>>({})

  const runTest = async (id: number) => {
    setTesting(id)
    try {
      const r = await testMaamAccount(id)
      setResult((prev) => ({ ...prev, [id]: r.note || r.auth }))
      // Hasil Uji sudah disimpan server — muat ulang supaya status + kuota
      // terbaru tampil di daftar.
      onRefresh()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal uji akun', 'error')
    }
    setTesting(null)
  }

  const remove = async (id: number) => {
    try {
      await deleteMaamAccount(id)
      addToast('Akun dihapus', 'success')
      onRefresh()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menghapus akun', 'error')
    }
  }

  if (accounts.length === 0) {
    return <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Belum ada akun agent.</div>
  }

  return (
    <div className="space-y-2">
      {accounts.map((a) => {
        const quota = a.quota ?? null
        const used = typeof quota?.plan_used_percent === 'number' ? quota.plan_used_percent : null
        const remaining = quotaRemainingPercent(quota)
        const resetText = formatQuotaReset(quota)
        const extraText = formatQuotaExtra(quota)
        const tz = timezoneShort(a.timezone)
        return (
          <div key={a.id} className="rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                  {(a.alias || a.provider).charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{a.alias}</span>
                    {tz && (
                      <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">{tz}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {LABELS[a.provider] || a.provider} · {a.has_secret ? 'Kredensial tersimpan' : 'Belum ada kredensial'}
                    {a.role ? ` · ${a.role}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant={a.status_auth === 'authenticated' ? 'success' : 'warning'}>{a.status_auth}</Badge>
                <Button size="sm" variant="outline" onClick={() => runTest(a.id)} disabled={testing === a.id}>
                  <PlugZap className="h-3.5 w-3.5 mr-1" /> Uji
                </Button>
                <Button size="sm" variant="destructive" onClick={() => remove(a.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {a.instructions && (
              <div className="mt-2 text-[11px] text-muted-foreground italic">“{a.instructions.slice(0, 80)}”</div>
            )}

            {quota && used !== null ? (
              <div className="mt-3 space-y-1">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{quota.plan_label}</span>
                  <span className="font-semibold text-primary">{used}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={100} aria-label={`Pemakaian kuota ${quota.plan_label}`}>
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${used}%` }} />
                </div>
                {resetText && <div className="text-[11px] text-muted-foreground">{resetText}</div>}
                <div className="flex flex-wrap gap-x-3 text-[11px]">
                  {extraText && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary">{extraText}</span>
                  )}
                  {remaining !== null && !extraText && (
                    <span className="text-muted-foreground">Sisa {remaining}%</span>
                  )}
                  {quota.plan_value && quota.plan_value !== `Terpakai ${used}%` && (
                    <span className="text-muted-foreground">{quota.plan_value}</span>
                  )}
                </div>
              </div>
            ) : quota ? (
              <div className="mt-3 space-y-1 text-sm">
                <div className="font-medium">{quota.plan_label}</div>
                {quota.plan_value && <div className="text-[11px] text-muted-foreground">{quota.plan_value}</div>}
                {resetText && <div className="text-[11px] text-muted-foreground">{resetText}</div>}
              </div>
            ) : (
              <div className="mt-2 text-[11px] text-muted-foreground">
                {a.has_secret
                  ? 'Kuota belum tersedia — klik Uji untuk menyinkronkan paket dan limit akun ini.'
                  : 'Simpan cookie akun ini dulu, lalu klik Uji untuk menampilkan paket dan limit.'}
              </div>
            )}

            {result[a.id] && <div className="mt-2 text-[11px] text-muted-foreground">{result[a.id]}</div>}
          </div>
        )
      })}
    </div>
  )
}
