import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input, Select, Textarea, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import { arkxFetch, fetchArkxCatalogue, type ArkxApiModel, type ArkxPartner } from '@/lib/arkxApi'
import { KeyRound, Search, ShieldCheck, Wallet, Zap } from 'lucide-react'

const PLATFORM_TYPES = ['Bot Telegram', 'Web SaaS/Generator', 'Bot Discord/WhatsApp', 'Mobile App', 'Otomasi Sistem/API', 'Lainnya']
const ESTIMATES = ['10-50', '50-200', '>200']

export default function PortalPage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const [models, setModels] = useState<ArkxApiModel[]>([])
  const [minTopup, setMinTopup] = useState(10000)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('Semua')
  const [partner, setPartner] = useState<ArkxPartner | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({
    platformType: PLATFORM_TYPES[0],
    estimatedRendersPerDay: ESTIMATES[0],
    platformName: '',
    platformUrl: '',
    picContact: '',
    integrationPlan: '',
  })

  useEffect(() => {
    fetchArkxCatalogue()
      .then((c) => {
        setModels(c.models)
        setMinTopup(c.minTopup)
      })
      .catch(() => addToast('Katalog gagal dimuat, coba muat ulang halaman.', 'error'))
  }, [addToast])

  useEffect(() => {
    if (!token) return
    arkxFetch(token, '/me')
      .then((data) => setPartner(data.partner))
      .catch(() => {})
  }, [token])

  const categories = useMemo(() => ['Semua', ...Array.from(new Set(models.map((m) => m.category)))], [models])
  const visible = models.filter(
    (m) =>
      (category === 'Semua' || m.category === category) &&
      `${m.label} ${m.id}`.toLowerCase().includes(query.toLowerCase()),
  )
  const cheapest = models.length ? Math.min(...models.map((m) => m.price)) : null

  const submit = async () => {
    if (!token) return
    setSubmitting(true)
    try {
      const data = await arkxFetch(token, '/apply', { method: 'POST', body: JSON.stringify(form) })
      setPartner(data.partner)
      addToast('Pengajuan partner terkirim. Admin akan meninjau platform kamu.', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Pengajuan gagal dikirim.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-3">
        <div className="text-lg font-black tracking-tight">ARKX MOTION <span className="text-primary">API</span></div>
        <nav className="flex flex-wrap gap-2 text-sm">
          <Link to="/portal/docs" className="rounded-lg border border-border px-3 py-2 hover:bg-muted">Docs API</Link>
          <Link to="/portal/dashboard" className="rounded-lg border border-border px-3 py-2 hover:bg-muted">Dashboard Partner</Link>
          {!token && <Link to="/login" className="rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground">Masuk</Link>}
        </nav>
      </header>

      <section className="mb-12">
        <Badge className="mb-4">Untuk pemilik bot & web generator AI</Badge>
        <h1 className="max-w-3xl text-3xl font-black leading-tight sm:text-5xl">
          API Motion Control untuk platform kamu, bayar per generate dalam Rupiah.
        </h1>
        <p className="mt-4 max-w-2xl text-muted-foreground">
          Satu API key, satu saldo Rupiah, top up QRIS yang terverifikasi otomatis, dan refund otomatis
          bila render gagal. Tanpa kredit membingungkan{cheapest ? <> — mulai {formatRp(cheapest)}/generate</> : null},
          top up mulai {formatRp(minTopup)}.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href="#daftar" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">Ajukan Akun Partner</a>
          <Link to="/portal/docs" className="rounded-xl border border-border px-5 py-3 font-semibold">Lihat Dokumentasi</Link>
        </div>
        <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { icon: <KeyRound className="h-5 w-5" />, title: 'API key sendiri', body: 'Prefix arkx-live-, bisa dibuat, dirotasi, dan dicabut dari dashboard.' },
            { icon: <Wallet className="h-5 w-5" />, title: 'Saldo Rupiah + QRIS', body: 'Scan QRIS, saldo masuk otomatis. Tidak ada tombol konfirmasi manual.' },
            { icon: <ShieldCheck className="h-5 w-5" />, title: 'Refund otomatis', body: 'Generate yang ditolak atau render gagal mengembalikan saldo tepat sekali.' },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border border-border bg-card p-5">
              <div className="mb-2 text-primary">{f.icon}</div>
              <div className="font-bold">{f.title}</div>
              <p className="mt-1 text-sm text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mb-12">
        <h2 className="mb-1 text-2xl font-black">Katalog Model</h2>
        <p className="mb-4 text-sm text-muted-foreground">Harga per generate, sama persis dengan yang dipotong API.</p>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <Input placeholder="Cari model…" value={query} onChange={(e) => setQuery(e.target.value)} leftIcon={<Search className="h-4 w-4" />} />
          </div>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`rounded-lg border px-3 py-2 text-sm ${category === c ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {visible.map((m) => (
            <article key={m.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-bold">{m.label}</div>
                  <code className="text-xs text-muted-foreground">{m.id}</code>
                </div>
                <Badge>{m.status === 'ready' ? 'Ready' : m.status}</Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span>{m.category}</span>
                <span>{m.resolution}</span>
                <span>maks {m.maxDurationSeconds} dtk</span>
                <span>{m.aspectRatios.join(' / ')}</span>
              </div>
              <div className="mt-4 flex items-center gap-1 text-lg font-black">
                <Zap className="h-4 w-4 text-primary" /> {formatRp(m.price)}<span className="text-sm font-medium text-muted-foreground">/generate</span>
              </div>
            </article>
          ))}
          {visible.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada model yang cocok.</p>}
        </div>
      </section>

      <section id="daftar" className="rounded-2xl border border-border bg-card p-5 sm:p-8">
        <h2 className="text-2xl font-black">Ajukan Akun Partner</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Pengajuan ditinjau manual oleh admin berdasarkan aktivitas bot/web kamu. Setelah disetujui,
          kamu bisa membuat API key dan top up saldo dari dashboard partner.
        </p>
        {partner?.status === 'approved' ? (
          <div className="mt-5">
            <p className="mb-3 text-sm">Akun partner kamu sudah disetujui.</p>
            <Link to="/portal/dashboard" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">Buka Dashboard Partner</Link>
          </div>
        ) : partner?.status === 'pending' ? (
          <p className="mt-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
            Pengajuan untuk <b>{partner.platformName}</b> sedang menunggu peninjauan admin.
          </p>
        ) : !token ? (
          <div className="mt-5 flex flex-wrap gap-3">
            <Link to="/login" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">Masuk untuk Mengajukan</Link>
            <Link to="/register" className="rounded-xl border border-border px-5 py-3 font-semibold">Daftar Akun ARKX</Link>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Jenis platform
              <Select
                className="mt-1"
                value={form.platformType}
                onChange={(e) => setForm({ ...form, platformType: e.target.value })}
                options={PLATFORM_TYPES.map((t) => ({ value: t, label: t }))}
              />
            </label>
            <label className="text-sm font-medium">
              Estimasi render / hari
              <Select
                className="mt-1"
                value={form.estimatedRendersPerDay}
                onChange={(e) => setForm({ ...form, estimatedRendersPerDay: e.target.value })}
                options={ESTIMATES.map((t) => ({ value: t, label: `${t} render` }))}
              />
            </label>
            <label className="text-sm font-medium">
              Nama bot / web
              <Input className="mt-1" value={form.platformName} onChange={(e) => setForm({ ...form, platformName: e.target.value })} placeholder="Nama platform kamu" />
            </label>
            <label className="text-sm font-medium">
              Link / handle bot atau web
              <Input className="mt-1" value={form.platformUrl} onChange={(e) => setForm({ ...form, platformUrl: e.target.value })} placeholder="@namabot atau https://…" />
            </label>
            <label className="text-sm font-medium">
              Kontak PIC (Telegram / WhatsApp)
              <Input className="mt-1" value={form.picContact} onChange={(e) => setForm({ ...form, picContact: e.target.value })} placeholder="@username atau 08…" />
            </label>
            <label className="text-sm font-medium sm:col-span-2">
              Rencana integrasi (opsional)
              <Textarea className="mt-1" value={form.integrationPlan} onChange={(e) => setForm({ ...form, integrationPlan: e.target.value })} placeholder="Ceritakan singkat bagaimana API akan dipakai." />
            </label>
            {partner?.status === 'rejected' && (
              <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm sm:col-span-2">
                Pengajuan sebelumnya ditolak{partner.adminNote ? `: ${partner.adminNote}` : ''}. Perbarui data lalu kirim lagi.
              </p>
            )}
            <div className="sm:col-span-2">
              <Button loading={submitting} onClick={submit}>Kirim Pengajuan</Button>
            </div>
          </div>
        )}
      </section>

      <footer className="mt-12 flex flex-wrap gap-4 text-sm text-muted-foreground">
        <Link to="/portal/docs" className="hover:underline">Docs API</Link>
        <Link to="/terms" className="hover:underline">Syarat Layanan</Link>
        <Link to="/privacy" className="hover:underline">Kebijakan Privasi</Link>
        <span>© ARKX Motion Studio</span>
      </footer>
    </div>
  )
}
