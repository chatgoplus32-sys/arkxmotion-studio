import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Input, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import {
  arkxPartnerFetch,
  fetchArkxCatalogue,
  getPortalToken,
  type ArkxApiModel,
  type ArkxPartner,
} from '@/lib/arkxApi'
import { KeyRound, Search, ShieldCheck, Wallet, Zap } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import PortalLayout from './PortalLayout'

export default function PortalPage() {
  const addToast = useToastStore((s) => s.addToast)
  const [models, setModels] = useState<ArkxApiModel[]>([])
  // Null sampai katalog termuat: jangan tampilkan Rp0/harga tebakan saat loading/error.
  const [minTopup, setMinTopup] = useState<number | null>(null)
  const [firstTopupMin, setFirstTopupMin] = useState<number | null>(null)
  const [firstTopupDeduction, setFirstTopupDeduction] = useState<number | null>(null)
  const [packagePrice, setPackagePrice] = useState<number | null>(null)
  const [packageDays, setPackageDays] = useState<number | null>(null)
  const [catalogueState, setCatalogueState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('Semua')
  const [partner, setPartner] = useState<ArkxPartner | null>(null)
  const memberToken = useAuthStore((st) => st.token)
  const loggedIn = Boolean(getPortalToken() || memberToken)

  const loadCatalogue = useCallback(() => {
    setCatalogueState('loading')
    fetchArkxCatalogue()
      .then((c) => {
        setModels(c.models)
        setMinTopup(c.minTopup)
        setFirstTopupMin(c.firstTopupMin)
        setFirstTopupDeduction(c.firstTopupDeduction)
        setPackagePrice(c.nexabotUnlimitedPackage.price)
        setPackageDays(c.nexabotUnlimitedPackage.days)
        setCatalogueState('ready')
      })
      .catch(() => {
        setCatalogueState('error')
        addToast('Katalog gagal dimuat, coba muat ulang halaman.', 'error')
      })
  }, [addToast])
  useEffect(() => { loadCatalogue() }, [loadCatalogue])
  const catalogueReady = catalogueState === 'ready' && minTopup !== null && firstTopupMin !== null && firstTopupDeduction !== null && packagePrice !== null && packageDays !== null

  useEffect(() => {
    if (!loggedIn) return
    arkxPartnerFetch('/me')
      .then((data) => setPartner(data.partner))
      .catch(() => {})
  }, [loggedIn])

  const categories = useMemo(() => ['Semua', ...Array.from(new Set(models.map((m) => m.category)))], [models])
  const visible = models.filter(
    (m) =>
      (category === 'Semua' || m.category === category) &&
      `${m.label} ${m.id}`.toLowerCase().includes(query.toLowerCase()),
  )
  const cheapest = models.length ? Math.min(...models.map((m) => m.price)) : null

  return (
    <PortalLayout wide>
      <section className="relative mb-12">
        <div className="pointer-events-none absolute -left-12 -top-16 h-52 w-52 rounded-full bg-primary/10 blur-3xl" aria-hidden />
        <Badge className="mb-4">Untuk pemilik bot & web generator AI</Badge>
        <h1 className="max-w-3xl text-3xl font-black leading-tight sm:text-5xl">
          API Motion Control & semua fitur ARKX Nxbot untuk platform kamu, bayar Rupiah per generate atau unlimited mingguan.
        </h1>
        <p className="mt-4 max-w-2xl text-muted-foreground">
          Portal reseller ini berdiri sendiri — daftar dengan akun portal khusus API, tanpa perlu akun
          member. Satu API key, satu saldo Rupiah, top up QRIS yang terverifikasi otomatis, dan refund
          otomatis bila render gagal{cheapest ? <> — mulai {formatRp(cheapest)}/generate</> : null}.
          {catalogueReady ? (
            <> Paket unlimited {formatRp(packagePrice)}/{packageDays} hari mencakup semua fitur ARKX Nxbot
            (Omni Flash/Lama, gambar, musik, TTS, ElevenLabs, clone voice); Motion Control tetap per generate.
            Top up pertama minimal {formatRp(firstTopupMin)} dengan saldo masuk {formatRp(firstTopupMin - firstTopupDeduction)},
            top up berikutnya mulai {formatRp(minTopup)}.</>
          ) : catalogueState === 'error' ? (
            <> Harga paket dan nominal top up gagal dimuat. <button type="button" className="font-semibold text-primary underline" onClick={loadCatalogue}>Coba lagi</button></>
          ) : (
            <> Memuat harga paket dan nominal top up…</>
          )}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {loggedIn ? (
            <Link to="/portal/dashboard" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">
              Buka Dashboard Partner
            </Link>
          ) : (
            <>
              <Link to="/portal/register" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">
                Daftar Akun Portal API
              </Link>
              <Link to="/portal/login" className="rounded-xl border border-border px-5 py-3 font-semibold">
                Masuk Portal
              </Link>
            </>
          )}
          <Link to="/portal/docs" className="rounded-xl border border-border px-5 py-3 font-semibold">
            Lihat Dokumentasi
          </Link>
        </div>
        {partner && (
          <p className="mt-6 rounded-xl border border-border bg-card p-4 text-sm">
            Platform <b>{partner.platformName}</b> berstatus <Badge>{partner.status}</Badge>
            {partner.status === 'pending' && ' — admin sedang meninjau pengajuan kamu.'}
            {partner.adminNote ? <> Catatan admin: {partner.adminNote}</> : null}
          </p>
        )}
        <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { icon: <KeyRound className="h-5 w-5" />, title: 'API key sendiri', body: 'Prefix arkx-live-, bisa dibuat, dirotasi, dan dicabut dari dashboard portal.' },
            { icon: <Wallet className="h-5 w-5" />, title: 'Saldo Rupiah + QRIS', body: catalogueReady ? `Top up pertama minimal ${formatRp(firstTopupMin)}, saldo masuk ${formatRp(firstTopupMin - firstTopupDeduction)}. Berikutnya mulai ${formatRp(minTopup)}, saldo masuk penuh.` : catalogueState === 'error' ? 'Nominal top up gagal dimuat — coba muat ulang katalog.' : 'Memuat nominal top up…' },
            { icon: <ShieldCheck className="h-5 w-5" />, title: 'Refund otomatis', body: 'Generate yang ditolak atau render gagal mengembalikan saldo tepat sekali.' },
          ].map((f) => (
            <div key={f.title} className="group rounded-[20px] border border-border/70 bg-card/60 p-5 transition hover:-translate-y-0.5 hover:border-primary/40">
              <div className="mb-3 grid h-10 w-10 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition group-hover:border-primary/40">{f.icon}</div>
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
            <Input aria-label="Cari model" placeholder="Cari model…" value={query} onChange={(e) => setQuery(e.target.value)} leftIcon={<Search className="h-4 w-4" />} />
          </div>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`inline-flex min-h-[40px] items-center rounded-lg border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${category === c ? 'border-primary/50 bg-primary/10 font-semibold text-primary' : 'border-border/70 text-muted-foreground hover:border-primary/30 hover:text-foreground'}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {visible.map((m) => (
            <article key={m.id} className="rounded-[20px] border border-border bg-card p-5 transition hover:border-primary/40 hover:bg-elevated/40">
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
                {m.maxDurationSeconds > 0 && <span>maks {m.maxDurationSeconds} dtk</span>}
                {m.aspectRatios.length > 0 && <span>{m.aspectRatios.join(' / ')}</span>}
                {m.modes?.length ? <span>mode {m.modes.join(', ')}</span> : null}
                {m.provider === 'nexabot' && <span>termasuk paket unlimited</span>}
              </div>
              <div className="mt-4 flex items-center gap-1 border-t border-border/60 pt-3 text-lg font-black">
                <Zap className="h-4 w-4 text-primary" /> {formatRp(m.price)}
                <span className="text-sm font-medium text-muted-foreground">/generate</span>
              </div>
            </article>
          ))}
          {visible.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {catalogueState === 'loading' ? 'Memuat katalog…' : catalogueState === 'error' ? (
                <>Katalog gagal dimuat. <button type="button" className="font-semibold text-primary underline" onClick={loadCatalogue}>Coba lagi</button></>
              ) : 'Tidak ada model yang cocok.'}
            </p>
          )}
        </div>
      </section>

      <section className="rounded-[20px] border border-border bg-card p-5 sm:p-8">
        <h2 className="text-2xl font-black">Cara jadi reseller API</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>Daftar akun portal API dan isi data bot/web kamu.</li>
          <li>Admin meninjau platform kamu secara manual dari panel admin.</li>
          <li>Setelah disetujui, buat API key dan top up saldo Rupiah via QRIS dari dashboard portal.</li>
          <li>Panggil API dari server kamu — lihat <Link to="/portal/docs" className="font-semibold text-primary underline">dokumentasi</Link>.</li>
        </ol>
        {!loggedIn && (
          <div className="mt-5 flex flex-wrap gap-3">
            <Link to="/portal/register" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">
              Daftar Sekarang
            </Link>
            <Link to="/portal/login" className="rounded-xl border border-border px-5 py-3 font-semibold">
              Sudah punya akun? Masuk
            </Link>
          </div>
        )}
      </section>
    </PortalLayout>
  )
}
