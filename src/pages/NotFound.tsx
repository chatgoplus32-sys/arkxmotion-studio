import { useNavigate } from 'react-router-dom'
import { Compass, ArrowLeft } from 'lucide-react'
import { PageContent } from '@/components/layout'

export default function NotFoundPage() {
  const navigate = useNavigate()
  return (
    <PageContent className="flex min-h-[60vh] items-center justify-center">
      <div className="max-w-md rounded-2xl border border-cyan-400/15 bg-[#0B1526]/70 px-6 py-10 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-300">
          <Compass className="h-7 w-7" />
        </div>
        <p className="mt-5 font-mono text-[11px] font-bold tracking-[0.2em] text-cyan-300/70">404</p>
        <h1 className="mt-1 text-2xl font-black text-white">Halaman tidak ditemukan</h1>
        <p className="mt-2 text-sm text-white/55">
          Alamat yang kamu buka tidak tersedia. Kembali ke dashboard untuk melanjutkan.
        </p>
        <button
          onClick={() => navigate('/dashboard')}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:opacity-90"
        >
          <ArrowLeft className="h-4 w-4" /> Kembali ke Dashboard
        </button>
      </div>
    </PageContent>
  )
}
