import { useCallback, useEffect, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import { arkxFetch } from '@/lib/arkxApi'

interface PartnerRow {
  id: number
  source: 'portal' | 'member'
  user_email: string | null
  user_name: string | null
  account_username: string | null
  account_email: string | null
  account_name: string | null
  platform_type: string
  estimated_renders_per_day: string
  platform_name: string
  platform_url: string
  pic_contact: string
  integration_plan: string
  status: string
  admin_note: string
  concurrent_limit: number
  balance: number
  created_at: string
}

const FILTERS = ['', 'pending', 'approved', 'rejected', 'suspended']

export default function AdminApiPartnersPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [partners, setPartners] = useState<PartnerRow[]>([])
  const [filter, setFilter] = useState('pending')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [limits, setLimits] = useState<Record<number, string>>({})

  const load = useCallback(async () => {
    if (!token) return
    try {
      const data = await arkxFetch(token, `/admin/partners${filter ? `?status=${filter}` : ''}`)
      setPartners(data.partners || [])
    } catch (e: any) {
      addToast(e?.message || 'Daftar partner gagal dimuat.', 'error')
    }
  }, [token, filter, addToast])

  useEffect(() => {
    load()
  }, [load])

  const act = async (id: number, action: 'approve' | 'reject' | 'suspend') => {
    if (!token) return
    try {
      await arkxFetch(token, `/admin/partners/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({
          adminNote: notes[id] || '',
          concurrentLimit: limits[id] ? parseInt(limits[id], 10) : undefined,
        }),
      })
      addToast(`Partner ${action === 'approve' ? 'disetujui' : action === 'reject' ? 'ditolak' : 'ditangguhkan'}.`, 'success')
      load()
    } catch (e: any) {
      addToast(e?.message || 'Aksi gagal.', 'error')
    }
  }

  return (
    <>
      <PageHeader eyebrow="Admin" title="Partner ARKX API" desc="Tinjau pengajuan reseller, setujui/tolak/tangguhkan, atur slot bersamaan." />
      <PageContent>
        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f || 'all'}
              onClick={() => setFilter(f)}
              className={`rounded-lg border px-3 py-2 text-sm capitalize ${filter === f ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
            >
              {f || 'Semua'}
            </button>
          ))}
        </div>
        <div className="space-y-4">
          {partners.map((p) => (
            <Section key={p.id} title={p.platform_name} sub={`${p.platform_type} · estimasi ${p.estimated_renders_per_day} render/hari`}>
              <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">{p.source === 'portal' ? 'Akun portal:' : 'Member:'}</span>{' '}
                  {p.source === 'portal'
                    ? `${p.account_name || p.account_username} (@${p.account_username}, ${p.account_email})`
                    : `${p.user_name} (${p.user_email})`}
                </div>
                <div><span className="text-muted-foreground">Status:</span> <Badge>{p.status}</Badge></div>
                <div className="break-all"><span className="text-muted-foreground">Platform:</span> {p.platform_url}</div>
                <div><span className="text-muted-foreground">PIC:</span> {p.pic_contact}</div>
                <div><span className="text-muted-foreground">Saldo API:</span> {formatRp(p.balance)}</div>
                <div><span className="text-muted-foreground">Slot bersamaan:</span> {p.concurrent_limit}</div>
                {p.integration_plan && <div className="sm:col-span-2"><span className="text-muted-foreground">Rencana integrasi:</span> {p.integration_plan}</div>}
                {p.admin_note && <div className="sm:col-span-2"><span className="text-muted-foreground">Catatan admin:</span> {p.admin_note}</div>}
              </div>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input placeholder="Catatan admin (opsional)" value={notes[p.id] || ''} onChange={(e) => setNotes({ ...notes, [p.id]: e.target.value })} />
                </div>
                <div className="w-full sm:w-40">
                  <Input inputMode="numeric" placeholder={`Slot min 12 (skrg ${p.concurrent_limit})`} value={limits[p.id] || ''} onChange={(e) => setLimits({ ...limits, [p.id]: e.target.value.replace(/[^0-9]/g, '') })} />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.status !== 'approved' && <Button size="sm" onClick={() => act(p.id, 'approve')}>Setujui</Button>}
                {p.status === 'pending' && <Button size="sm" variant="destructive" onClick={() => act(p.id, 'reject')}>Tolak</Button>}
                {p.status === 'approved' && <Button size="sm" variant="destructive" onClick={() => act(p.id, 'suspend')}>Tangguhkan</Button>}
              </div>
            </Section>
          ))}
          {partners.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada partner dengan status ini.</p>}
        </div>
      </PageContent>
    </>
  )
}
