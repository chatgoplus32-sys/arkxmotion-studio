import { PageHeader, PageContent } from '@/components/layout'
import { Section, EmptyState } from '@/components/ui'
import { PauseCircle } from 'lucide-react'

/** Halaman pengganti fitur yang dinonaktifkan sementara (mis. Clipper).
 *  Route tetap ada supaya tautan lama tidak 404, tapi tidak bisa dipakai. */
export default function FeaturePausedPage({ title, description }: { title?: string; description?: string } = {}) {
  return (
    <PageContent width="narrow">
      <PageHeader eyebrow="ARKX STUDIO" title="Fitur" highlight="Dinonaktifkan" desc="Fitur ini sedang dinonaktifkan sementara." />
      <Section>
        <EmptyState
          icon={<PauseCircle className="h-8 w-8" />}
          title={title ?? 'Clipper sedang dinonaktifkan sementara'}
          description={description ?? 'Fitur Clipper dan top up saldonya ditutup sementara. Saldo yang sudah ada tetap tersimpan dan akan bisa dipakai lagi saat fitur diaktifkan kembali.'}
        />
      </Section>
    </PageContent>
  )
}
