import { PageHeader, PageContent } from '@/components/layout'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { Link } from 'react-router-dom'
import { AlertTriangle, ExternalLink, History, Sparkles } from 'lucide-react'
import { PROJECTBRIGHTS_SITE_URL, PROJECTBRIGHTS_TERMS_URL } from '../../shared/projectBrights'

export default function ProjectBrightsPage() {
  return (
    <PageContent>
      <PageHeader
        eyebrow="Generate"
        title="ProjectBrights"
        desc="Provider AI video & image. Integrasi menunggu metode resmi yang diizinkan."
      />

      <Card variant="bordered" className="panel bg-surface">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Belum tersedia untuk generate
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
            <div className="text-sm leading-relaxed">
              <p className="font-semibold">Otorisasi resmi diperlukan</p>
              <p className="mt-1 text-foreground/75">
                ProjectBrights saat ini tidak menyediakan API publik/terotorisasi, dan Syarat Layanan mereka melarang
                otomasi, skrip, serta pembagian akun. Karena itu tidak ada form generate, tidak ada pemotongan token,
                dan tidak ada endpoint generate yang diaktifkan.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/40 p-4">
              <div className="text-xs text-muted-foreground">Kapabilitas terverifikasi</div>
              <div className="mt-1 text-sm font-semibold">Belum ada</div>
              <p className="mt-2 text-xs text-muted-foreground">
                Fitur generate baru akan ditambahkan setelah ada dokumentasi API resmi atau izin tertulis.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/40 p-4">
              <div className="text-xs text-muted-foreground">Riwayat job</div>
              <div className="mt-1 text-sm font-semibold">Kosong</div>
              <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                <History className="h-3.5 w-3.5" /> Tidak ada job yang dijalankan.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-sm">
            <a href={PROJECTBRIGHTS_SITE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              Buka studio ProjectBrights <ExternalLink className="h-3 w-3" />
            </a>
            <a href={PROJECTBRIGHTS_TERMS_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              Syarat layanan <ExternalLink className="h-3 w-3" />
            </a>
            <Link to="/admin/projectbrights" className="text-primary hover:underline">Pengaturan admin</Link>
          </div>
        </CardContent>
      </Card>
    </PageContent>
  )
}
