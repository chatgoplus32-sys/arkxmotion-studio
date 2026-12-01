import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { AlertTriangle, ExternalLink, ShieldCheck, ToggleLeft, ToggleRight } from 'lucide-react'
import type { ProjectBrightsStatus } from '../../shared/projectBrights'

type SettingsResponse = ProjectBrightsStatus & {
  testConnectionAvailable: boolean
  credentialFields: string[]
  auditLogs: Array<{ at: string; event: string; detail: string }>
}

export default function AdminProjectBrightsPage() {
  const [data, setData] = useState<SettingsResponse | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/projectbrights/settings', { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.ok) throw new Error(body?.message || 'Gagal memuat pengaturan')
      setData(body as SettingsResponse)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat pengaturan')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const toggle = async () => {
    if (!data || saving) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/projectbrights/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !data.enabled }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.ok) throw new Error(body?.message || 'Gagal menyimpan pengaturan')
      setData((prev) => prev ? { ...prev, ...body } : prev)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan')
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="Admin · Provider"
        title="ProjectBrights"
        desc="Konfigurasi & status integrasi provider. Belum ada metode integrasi resmi yang terdokumentasi."
      />

      {error && (
        <Card variant="bordered" className="border-destructive/40 bg-destructive/10">
          <CardContent className="py-4 text-sm text-destructive">{error}</CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card variant="bordered" className="panel bg-surface">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" /> Status integrasi
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-background/40 p-3">
              <div>
                <div className="text-sm font-semibold">Provider aktif</div>
                <div className="text-xs text-muted-foreground">Status disimpan di server, bukan di browser.</div>
              </div>
              <button
                type="button"
                onClick={toggle}
                disabled={saving || !data}
                aria-label={data?.enabled ? 'Nonaktifkan ProjectBrights' : 'Aktifkan ProjectBrights'}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm transition hover:border-primary/40 disabled:opacity-50"
              >
                {data?.enabled ? <ToggleRight className="h-5 w-5 text-primary" /> : <ToggleLeft className="h-5 w-5" />}
                {data?.enabled ? 'Aktif' : 'Nonaktif'}
              </button>
            </div>

            <div className="rounded-xl border border-warning/40 bg-warning/10 p-3">
              <div className="flex items-start gap-2 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <div>
                  <div className="font-semibold">Otorisasi resmi diperlukan</div>
                  <p className="mt-1 leading-relaxed text-foreground/75">{data?.message || 'Memuat status…'}</p>
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div><dt className="text-muted-foreground">Status</dt><dd className="mt-0.5 font-semibold uppercase">{data?.status || '—'}</dd></div>
              <div><dt className="text-muted-foreground">Authorized</dt><dd className="mt-0.5 font-semibold">{data?.authorized ? 'Ya' : 'Tidak'}</dd></div>
              <div><dt className="text-muted-foreground">Test connection</dt><dd className="mt-0.5 font-semibold">Tidak tersedia</dd></div>
              <div><dt className="text-muted-foreground">Kapabilitas generate</dt><dd className="mt-0.5 font-semibold">Belum diverifikasi</dd></div>
            </dl>

            <div className="flex flex-wrap gap-3 text-xs">
              <a href={data?.siteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Situs provider <ExternalLink className="h-3 w-3" />
              </a>
              <a href={data?.termsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Syarat layanan <ExternalLink className="h-3 w-3" />
              </a>
              <Link to="/generate/projectbrights" className="text-primary hover:underline">Lihat workspace</Link>
            </div>
          </CardContent>
        </Card>

        <Card variant="bordered" className="panel bg-surface">
          <CardHeader>
            <CardTitle className="text-sm">Kredensial, biaya & pemakaian</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-muted-foreground">
            <p>Kredensial tidak disimpan atau dikirim ke browser. Tidak ada cookie, token, atau rahasia yang diekspos.</p>
            <p>Biaya token per generate belum dikonfigurasi karena provider belum memiliki metode generate yang diizinkan.</p>
            <p>Pemakaian: <span className="font-semibold text-foreground">0 job</span>. Tidak ada pemotongan atau refund yang dijalankan.</p>
            <p>Log error: <span className="font-semibold text-foreground">kosong</span>. Semua log disaring sebelum ditampilkan.</p>
            <p className="rounded-lg border border-border bg-background/40 p-3 text-foreground/70">
              Untuk mengaktifkan integrasi penuh, minta API resmi atau izin tertulis dari ProjectBrights, lalu kirim dokumentasinya kepada pengembang.
            </p>
          </CardContent>
        </Card>
      </div>
    </PageContent>
  )
}
