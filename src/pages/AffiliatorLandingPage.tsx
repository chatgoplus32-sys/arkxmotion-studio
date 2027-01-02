import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Rocket, User, Play, ShoppingCart, Tag, Mic, FileText, Image as ImageIcon,
  Clock, ShieldCheck, TrendingUp, Wrench, Shirt, Clapperboard, Check,
  Upload, Sparkles, Download, Wallet, Gift, Users,
} from 'lucide-react'
import { DEFAULT_LICENSE_FEE, DEFAULT_NEW_MEMBER_BONUS, DEFAULT_REFERRAL_MIN_WITHDRAWAL, DEFAULT_REFERRAL_RATE } from '@/lib/license'
import { WA_NUMBER } from '@/lib/membership'

/**
 * Landing khusus affiliator TikTok/Shopee (/affiliator).
 *
 * Pintu masuk promosi 30 hari: satu janji hasil (foto produk -> video
 * jualan 15 detik), bukan "23 provider all-in-one". Harga lisensi dan
 * tarif showcase diambil live dari server (/api/license/config dan
 * /api/public/pricing) supaya tidak pernah basi; fallback-nya angka
 * default di kode. Bonus saldo member baru dan komisi referral 25%
 * sudah aktif di sistem; angkanya diambil dari /api/license/config
 * dan klaim bonus disembunyikan bila admin mematikannya. Tidak ada
 * demo gratis, testimoni, jumlah member, atau janji penjualan karangan.
 */

const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`

const WA_ADMIN_URL = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
  'Halo admin ARKXMotion Studio, saya affiliator dan mau tanya soal Product Showcase.',
)}`

const NAV = [
  { id: 'cara-kerja', label: 'Cara Kerja' },
  { id: 'fitur', label: 'Fitur' },
  { id: 'tools', label: 'Tools Affiliator' },
  { id: 'bonus-referral', label: 'Bonus & Referral' },
  { id: 'harga', label: 'Harga' },
  { id: 'faq', label: 'FAQ' },
]

const langkah = [
  {
    n: '01',
    title: 'Upload Foto Produk',
    desc: 'Foto katalog supplier pun bisa. Nggak perlu pegang produknya, nggak perlu stok, nggak perlu syuting.',
    Icon: Upload,
  },
  {
    n: '02',
    title: 'Isi Harga & Keunggulan',
    desc: 'Harga coret, harga promo, dan keunggulan produk. Pilih gaya hook dan suara voice-over-nya.',
    Icon: Tag,
  },
  {
    n: '03',
    title: 'Generate & Posting',
    desc: 'Video 15 detik jadi lengkap dengan overlay promo dan caption siap salin. Unduh, posting, pasang keranjang kuning.',
    Icon: Download,
  },
]

const fiturShowcase = [
  {
    title: 'Voice-Over Natural',
    desc: 'Naskah hook-first dibacakan suara pilihanmu, gaya kreator — bukan suara robot. Bisa dimatikan kalau mau pakai musik saja.',
    Icon: Mic,
  },
  {
    title: 'Overlay Promo Dibakar',
    desc: 'Badge diskon, harga coret, harga promo, dan CTA keranjang kuning menyatu di file video, bukan tempelan yang hilang saat diunduh.',
    Icon: ShoppingCart,
  },
  {
    title: '3 Gaya Hook',
    desc: 'Viral, Problem, atau Penasaran. Satu foto yang sama bisa jadi beberapa varian video untuk dites mana yang paling ramai.',
    Icon: Sparkles,
  },
  {
    title: 'Caption Siap Salin',
    desc: 'Caption dan hashtag dibuatkan dari data produkmu. Tinggal salin, tempel, posting — nggak mikir kata-kata lagi.',
    Icon: FileText,
  },
  {
    title: 'Cover PNG Sekali Klik',
    desc: 'Ambil frame terbaik dari hasil video jadi cover/thumbnail, supaya feed-mu rapi dan gampang diklik.',
    Icon: ImageIcon,
  },
  {
    title: '15 atau 30 Detik',
    desc: 'Format 9:16 untuk TikTok/Reels/Shorts atau 16:9 landscape. Bagian yang gagal generate direfund otomatis.',
    Icon: Clock,
  },
]

const toolsPendukung = [
  {
    title: 'Riset TikTok Shop',
    desc: 'Cari produk yang sedang naik daun sebelum bikin videonya, biar kontenmu nggak asal tebak.',
    Icon: TrendingUp,
  },
  {
    title: 'Alat Afiliasi',
    desc: 'Perangkat bantu jualan affiliator dalam satu dashboard yang sama dengan tools generate-nya.',
    Icon: Wrench,
  },
  {
    title: 'Virtual Try-On',
    desc: 'Jualan fashion tanpa model dan tanpa stok: foto pakaian dipakai model virtual.',
    Icon: Shirt,
  },
  {
    title: 'Video Pendek',
    desc: 'Butuh format konten pendek lain di luar showcase? Ada studio video pendek siap pakai.',
    Icon: Clapperboard,
  },
]

export default function AffiliatorLandingPage() {
  const [searchParams] = useSearchParams()
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [licenseFee, setLicenseFee] = useState(DEFAULT_LICENSE_FEE)
  // Tarif showcase per bagian 15 detik dari server; null = belum termuat,
  // tampilkan kisaran jujur (default kode Rp150, tarif live bisa diubah admin).
  const [tarifShowcase, setTarifShowcase] = useState<number | null>(null)
  const [bonus, setBonus] = useState({ enabled: true, amount: DEFAULT_NEW_MEMBER_BONUS })
  const [referral, setReferral] = useState({ rate: DEFAULT_REFERRAL_RATE, minWithdrawal: DEFAULT_REFERRAL_MIN_WITHDRAWAL })

  // Teruskan kode referral & UTM dari link promosi ke halaman daftar,
  // supaya atribusi channel/kreator tidak putus di landing ini.
  const registerParams = new URLSearchParams()
  for (const key of ['ref', 'utm_source', 'utm_medium', 'utm_campaign']) {
    const value = searchParams.get(key)
    if (value) registerParams.set(key, value)
  }
  const registerTo = `/register${registerParams.toString() ? `?${registerParams.toString()}` : ''}`

  useEffect(() => {
    let alive = true
    fetch('/api/license/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return
        const fee = Number(d?.fee)
        if (Number.isFinite(fee) && fee > 0) setLicenseFee(fee)
        const bonusAmount = Number(d?.newMemberBonus?.amount)
        if (Number.isFinite(bonusAmount) && bonusAmount >= 0) {
          setBonus({ enabled: d.newMemberBonus.enabled !== false, amount: bonusAmount })
        }
        const rate = Number(d?.referral?.rate)
        const minWithdrawal = Number(d?.referral?.minWithdrawal)
        if (Number.isFinite(rate) && rate > 0) {
          setReferral({ rate, minWithdrawal: Number.isFinite(minWithdrawal) && minWithdrawal > 0 ? minWithdrawal : DEFAULT_REFERRAL_MIN_WITHDRAWAL })
        }
      })
      .catch(() => { /* pakai harga default */ })
    fetch('/api/public/pricing')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const price = Number(d?.providers?.nexabot?.price_per_generate)
        if (alive && Number.isFinite(price) && price > 0) setTarifShowcase(price)
      })
      .catch(() => { /* tampilkan kisaran */ })
    return () => { alive = false }
  }, [])

  const tarifLabel = tarifShowcase != null ? rp(tarifShowcase) : 'sekitar Rp 150–300'
  const bonusAktif = bonus.enabled && bonus.amount > 0
  const bonusVideo = tarifShowcase != null && tarifShowcase > 0
    ? Math.floor(bonus.amount / tarifShowcase)
    : Math.round(bonus.amount / 300)
  const bonusKlaim = `bonus saldo ${rp(bonus.amount)} untuk ${bonusVideo} video pertamamu`

  const faqs = [
    {
      q: 'Saya affiliator pemula dan nggak punya produknya. Bisa pakai?',
      a: 'Bisa, memang itu gunanya. Kamu cukup upload foto produk (foto katalog supplier juga bisa), isi harga coret dan harga promo, lalu klik generate. Hasilnya video jualan 15 detik dengan voice-over, overlay diskon, dan CTA keranjang kuning — tanpa syuting dan tanpa pegang produknya.',
    },
    {
      q: 'Berapa total biaya buat mulai?',
      a: `Member baru mengaktifkan akun dengan lisensi ${rp(licenseFee)} per 30 hari untuk membuka semua fitur AI.${bonusAktif ? ` Lisensi pertamamu langsung dapat ${bonusKlaim}, jadi video-video awalmu tidak perlu top up dulu.` : ''} Token generate berikutnya dibayar terpisah sesuai pemakaian: satu video Product Showcase 15 detik biayanya ${tarifLabel}. Jadi kamu bisa hitung sendiri biaya per video sebelum posting, dan tarif persisnya selalu tampil di dashboard sebelum generate.`,
    },
    {
      q: 'Hasil videonya ada watermark nggak?',
      a: 'Tidak. ARKXMotion Studio tidak menambahkan watermark ke hasil generate, jadi videonya siap posting sebagai konten jualanmu sendiri.',
    },
    {
      q: 'Kalau generate-nya gagal, saldonya hangus?',
      a: 'Tidak. Bagian video yang gagal direfund otomatis ke saldomu. Kamu hanya membayar bagian yang benar-benar jadi.',
    },
    {
      q: 'Saya gaptek, ribet nggak pakainya?',
      a: 'Cuma tiga langkah: upload foto, isi harga dan keunggulan, klik generate. Naskah, voice-over, overlay harga, sampai caption dan hashtag dibuatkan sistem. Form-nya juga tersimpan, jadi bikin varian berikutnya tinggal ganti hook atau harganya.',
    },
    {
      q: 'Selain Product Showcase, affiliator dapat tools apa lagi?',
      a: 'Dalam lisensi yang sama kamu dapat Riset TikTok Shop untuk mencari produk yang sedang naik, Alat Afiliasi, Virtual Try-On untuk jualan fashion tanpa model, Video Pendek, plus semua tools AI lain di studio (motion control, image-to-video, musik, voice over, dan lainnya).',
    },
    ...(bonusAktif ? [{
      q: 'Bonus saldo member barunya bagaimana cara dapatnya?',
      a: `Otomatis. Begitu lisensi pertamamu aktif, saldo ARKX Nxbot kamu bertambah ${rp(bonus.amount)} — cukup untuk ${bonusVideo} video Product Showcase 15 detik pertamamu pada tarif saat ini. Bonus ini sekali seumur akun, tercatat di riwayat saldo, dan tidak hangus.`,
    }] : []),
    {
      q: 'Komisi referral-nya benar bisa ditarik tunai?',
      a: `Benar. Setiap member punya kode dan link referral sendiri di menu Alat Afiliasi. Kamu dapat komisi ${referral.rate}% dari lisensi pertama teman yang join lewat link-mu, plus ${referral.rate}% berulang dari perpanjangan dan transaksi berbayar teman itu berikutnya. Komisi bisa ditarik tunai mulai ${rp(referral.minWithdrawal)} atau ditukar jadi saldo generate.`,
    },
    {
      q: 'Bayarnya bagaimana?',
      a: 'Via QRIS dan akun aktif otomatis begitu pembayaran masuk. Saldo token tidak hangus, jadi bisa top up sesuai kebutuhan dan perpanjang lisensi kapan saja.',
    },
  ]

  // FAQPage JSON-LD dari daftar yang sama dengan yang dirender (pola landing utama).
  useEffect(() => {
    const script = document.createElement('script')
    script.type = 'application/ld+json'
    script.id = 'faq-jsonld-affiliator'
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    })
    document.head.appendChild(script)
    return () => { script.remove() }
    // faqs berubah hanya kalau harga selesai dimuat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [licenseFee, tarifShowcase, bonus, referral])

  const glass = 'border-cyan-400/20 bg-slate-900/60 backdrop-blur-md sm:backdrop-blur-xl shadow-[0_0_30px_rgba(0,240,255,0.08)]'
  const ctaUtama = 'group inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#0066FF] via-[#00C6FF] to-[#8B5CF6] px-6 py-3 text-[14px] sm:text-[15px] font-bold text-white shadow-[0_0_28px_rgba(0,102,255,0.45)] transition-all hover:shadow-[0_0_44px_rgba(0,198,255,0.6)] hover:-translate-y-0.5 active:translate-y-0'

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#050816] pb-20 text-white selection:bg-[#00F0FF]/30 [scroll-behavior:smooth] sm:pb-0">
      {/* ===================== NAVBAR ===================== */}
      <nav className="fixed top-0 z-50 w-full border-b border-cyan-400/10 bg-[#050816]/70 backdrop-blur-lg sm:backdrop-blur-2xl">
        <div className="mx-auto flex h-[68px] max-w-[1240px] items-center justify-between px-5 sm:px-6">
          <Link to="/" className="flex shrink-0 items-center" aria-label="ARKXMotion Studio — beranda">
            <img src="/landing/arkx-logo-brand.webp" alt="ARKX Motion Studio" width={640} height={214} className="h-10 w-auto object-contain drop-shadow-[0_0_18px_rgba(0,198,255,0.35)]" />
          </Link>
          <div className="hidden items-center gap-1 lg:flex">
            {NAV.map((n) => (
              <a key={n.id} href={`#${n.id}`} className="px-3 py-2 text-[13.5px] font-medium text-white/60 transition hover:text-white">
                {n.label}
              </a>
            ))}
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/login" className="hidden items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-[13px] font-medium text-white/80 backdrop-blur transition hover:border-cyan-400/40 hover:text-white sm:inline-flex">
              <User className="h-4 w-4" /> Login
            </Link>
            <Link to={registerTo} className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#0066FF] to-[#8B5CF6] px-3.5 py-2 text-[13px] font-bold text-white shadow-[0_0_22px_rgba(0,102,255,0.5)] transition hover:-translate-y-0.5 hover:shadow-[0_0_34px_rgba(139,92,246,0.65)] sm:px-4">
              <Rocket className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Daftar Sekarang</span>
              <span className="sm:hidden">Daftar</span>
            </Link>
          </div>
        </div>
      </nav>

      <main>
        {/* ===================== HERO ===================== */}
        <section className="relative overflow-hidden pb-16 pt-[104px] sm:pt-[120px]">
          <div className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-[radial-gradient(900px_520px_at_18%_-5%,rgba(0,102,255,0.28),transparent_65%),radial-gradient(760px_460px_at_88%_10%,rgba(139,92,246,0.22),transparent_60%),radial-gradient(620px_420px_at_60%_92%,rgba(0,240,255,0.14),transparent_65%)]" />
            <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(120,190,255,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(120,190,255,0.05)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_75%_55%_at_50%_0%,black_65%,transparent_105%)]" />
          </div>

          <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-5 sm:px-6 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-widest text-amber-300">
                <ShoppingCart className="h-3.5 w-3.5" /> Untuk Affiliator TikTok & Shopee
              </div>
              <h1 className="mt-5 text-[34px] font-black italic leading-[1.08] tracking-tight sm:text-[46px] lg:text-[54px]">
                Foto Produk Jadi{' '}
                <span className="bg-gradient-to-r from-cyan-200 via-[#00F0FF] to-[#8B5CF6] bg-clip-text text-transparent">
                  Video Jualan 15 Detik
                </span>
              </h1>
              <p className="mt-5 max-w-[560px] text-[15px] leading-relaxed text-white/70 sm:text-base">
                Upload foto produk, isi harga coret dan harga promo, klik generate. Keluar video
                berputar ala iklan lengkap dengan voice-over, badge diskon, dan CTA keranjang
                kuning. <span className="font-semibold text-white">Tanpa syuting. Tanpa pegang produknya.</span>
              </p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Link to={registerTo} className={`${ctaUtama} w-full sm:w-auto`}>
                  <Rocket className="h-[18px] w-[18px]" />
                  Daftar & Bikin Video Pertamamu
                </Link>
                <a href="#cara-kerja" className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-[14px] font-semibold text-white/85 backdrop-blur transition hover:border-cyan-400/40 hover:text-white sm:text-[15px]">
                  <Play className="h-4 w-4" /> Lihat Cara Kerjanya
                </a>
              </div>
              <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-white/60">
                <li className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-cyan-300" /> Tanpa watermark</li>
                <li className="inline-flex items-center gap-1.5"><Wallet className="h-4 w-4 text-cyan-300" /> Bagian gagal direfund</li>
                <li className="inline-flex items-center gap-1.5"><Check className="h-4 w-4 text-cyan-300" /> Bayar QRIS, aktif otomatis</li>
                {bonusAktif && (
                  <li className="inline-flex items-center gap-1.5"><Gift className="h-4 w-4 text-amber-300" /> Bonus saldo {rp(bonus.amount)} untuk {bonusVideo} video pertamamu</li>
                )}
              </ul>
            </div>

            {/* Sebelum -> sesudah (mock CSS, bukan klaim hasil member) */}
            <div className="relative mx-auto w-full max-w-[520px]" aria-label="Ilustrasi sebelum dan sesudah Product Showcase">
              <div className="flex items-end justify-center gap-4 sm:gap-6">
                <figure className="w-[38%] shrink-0">
                  <div className={`flex aspect-[4/5] flex-col items-center justify-center gap-3 rounded-3xl border p-4 ${glass}`}>
                    <div className="relative h-24 w-14 rounded-b-xl rounded-t-md bg-gradient-to-b from-cyan-200 via-cyan-400 to-blue-600 shadow-[0_10px_30px_rgba(0,198,255,0.35)] sm:h-28 sm:w-16">
                      <div className="absolute left-1/2 top-0 h-4 w-7 -translate-x-1/2 -translate-y-full rounded-t-md bg-slate-300" />
                      <div className="absolute inset-x-2 top-8 rounded bg-white/90 px-1 py-1 text-center text-[8px] font-black leading-tight text-slate-800">
                        GLOW<br />SERUM
                      </div>
                    </div>
                    <figcaption className="text-center text-[11px] font-medium text-white/55">Foto produk doang</figcaption>
                  </div>
                </figure>

                <div className="pb-24 text-2xl font-black text-cyan-300" aria-hidden="true">→</div>

                <figure className="w-[46%] shrink-0">
                  <div className="relative aspect-[9/16] overflow-hidden rounded-[26px] border border-cyan-400/30 bg-gradient-to-b from-[#0A1128] via-[#0b2a4a] to-[#120a2a] shadow-[0_0_44px_rgba(0,102,255,0.35)]">
                    <div className="absolute left-3 top-3 rounded-full bg-red-500 px-2.5 py-1 text-[11px] font-black text-white shadow-lg">-50%</div>
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4">
                      <div className="relative h-32 w-[4.5rem] rounded-b-2xl rounded-t-md bg-gradient-to-b from-cyan-100 via-cyan-400 to-blue-700 shadow-[0_16px_40px_rgba(0,198,255,0.5)] sm:h-40 sm:w-20">
                        <div className="absolute left-1/2 top-0 h-5 w-8 -translate-x-1/2 -translate-y-full rounded-t-md bg-slate-200" />
                        <div className="absolute inset-x-2 top-10 rounded bg-white/95 px-1 py-1.5 text-center text-[9px] font-black leading-tight text-slate-800">
                          GLOW<br />SERUM
                        </div>
                      </div>
                      <div className="mt-2 grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur">
                        <Play className="ml-0.5 h-5 w-5 fill-white text-white" />
                      </div>
                    </div>
                    <div className="absolute inset-x-3 bottom-3 space-y-2">
                      <p className="rounded-lg bg-black/55 px-2.5 py-1.5 text-center text-[11px] font-semibold leading-snug text-white">
                        “Kulit kusam? Serum ini lagi diskon setengah harga!”
                      </p>
                      <div className="flex items-center justify-between rounded-xl bg-black/55 px-3 py-2">
                        <span className="text-[11px] text-white/60 line-through">Rp299rb</span>
                        <span className="text-[15px] font-black text-amber-300">Rp149rb</span>
                      </div>
                      <div className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-[12px] font-black text-slate-900">
                        <ShoppingCart className="h-4 w-4" /> Klik keranjang kuningnya!
                      </div>
                      <div className="h-1 overflow-hidden rounded-full bg-white/20">
                        <div className="h-full w-2/3 rounded-full bg-cyan-300" />
                      </div>
                    </div>
                  </div>
                  <figcaption className="mt-3 text-center text-[11px] font-medium text-white/55">
                    Video jualan 15 detik · ilustrasi tampilan hasil
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>
        </section>

        {/* ===================== CARA KERJA ===================== */}
        <section id="cara-kerja" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[1240px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              3 Langkah — Jadi Video Jualan
            </h2>
            <p className="mx-auto mt-3 max-w-[560px] text-center text-sm leading-relaxed text-white/60">
              Nggak ada timeline editing, nggak ada rekam suara sendiri. Sistem yang menyusun
              naskah, suara, dan overlay promonya.
            </p>
            <div className="mt-9 grid gap-4 md:grid-cols-3">
              {langkah.map((s) => (
                <div key={s.n} className={`rounded-3xl border p-6 ${glass}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-black tracking-widest text-cyan-300">{s.n}</span>
                    <s.Icon className="h-6 w-6 text-cyan-300" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/65">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== FITUR SHOWCASE ===================== */}
        <section id="fitur" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[1240px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              Product Showcase, Dibuat untuk Affiliator
            </h2>
            <p className="mx-auto mt-3 max-w-[620px] text-center text-sm leading-relaxed text-white/60">
              Setiap detailnya menjawab kebutuhan video keranjang kuning: hook di detik pertama,
              harga yang terbaca, dan CTA yang nggak pernah kepotong.
            </p>
            <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {fiturShowcase.map((f) => (
                <div key={f.title} className={`rounded-3xl border p-6 ${glass}`}>
                  <f.Icon className="h-6 w-6 text-cyan-300" />
                  <h3 className="mt-4 font-bold">{f.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/65">{f.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== TOOLS PENDUKUNG ===================== */}
        <section id="tools" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[1240px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              Satu Lisensi, Tools Affiliator Lainnya Ikut Terbuka
            </h2>
            <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {toolsPendukung.map((t) => (
                <div key={t.title} className={`rounded-3xl border p-6 ${glass}`}>
                  <t.Icon className="h-6 w-6 text-violet-300" />
                  <h3 className="mt-4 font-bold">{t.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/65">{t.desc}</p>
                </div>
              ))}
            </div>
            <p className="mt-6 text-center text-[13px] text-white/55">
              Plus semua tools AI lain di studio: motion control, image-to-video, drama pendek,
              musik, voice over, upscale, dan lainnya dalam satu dashboard.
            </p>
          </div>
        </section>

        {/* ===================== BONUS & REFERRAL ===================== */}
        <section id="bonus-referral" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[1240px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              Mulai dengan Bonus, Tumbuh dengan Referral
            </h2>
            <div className={`mt-9 grid gap-4 ${bonusAktif ? 'md:grid-cols-2' : 'mx-auto max-w-[640px]'}`}>
              {bonusAktif && (
                <div className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-gradient-to-br from-[#171106] via-[#141021] to-[#0A1128] p-7 shadow-[0_0_44px_rgba(245,158,11,0.16)]">
                  <Gift className="h-7 w-7 text-amber-300" />
                  <h3 className="mt-4 text-lg font-bold">Bonus saldo {rp(bonus.amount)} untuk {bonusVideo} video pertamamu</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/65">
                    Begitu lisensi pertamamu aktif, bonus saldo ARKX Nxbot masuk otomatis —
                    langsung bisa dipakai bikin video Product Showcase tanpa top up dulu.
                    Sekali seumur akun, tercatat di riwayat saldo, dan tidak hangus.
                  </p>
                </div>
              )}
              <div className={`rounded-3xl border p-7 ${glass}`}>
                <Users className="h-7 w-7 text-cyan-300" />
                <h3 className="mt-4 text-lg font-bold">Komisi referral {referral.rate}% yang bisa ditarik tunai</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/65">
                  Ajak teman join lewat link referral-mu di menu Alat Afiliasi dan dapatkan
                  komisi {referral.rate}% dari lisensi pertamanya — termasuk dari transaksi
                  teman berikutnya, bukan cuma sekali. Komisi bisa ditarik tunai mulai{' '}
                  {rp(referral.minWithdrawal)} atau ditukar jadi saldo generate.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ===================== HARGA ===================== */}
        <section id="harga" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[980px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              Harga Jelas, Biaya per Video Bisa Dihitung
            </h2>
            <p className="mx-auto mt-3 max-w-[620px] text-center text-sm leading-relaxed text-white/60">
              Nggak ada biaya siluman. Lisensi membuka semua tools, token membayar generate yang
              benar-benar kamu pakai.
            </p>
            <div className="mt-9 grid gap-4 md:grid-cols-2">
              <div className="relative overflow-hidden rounded-3xl border border-cyan-400/35 bg-gradient-to-br from-[#0A1128] via-[#0b1430] to-[#120a2a] p-7 shadow-[0_0_44px_rgba(0,102,255,0.22)]">
                <div className="text-[11px] font-bold uppercase tracking-widest text-cyan-300">Member Baru — Lisensi</div>
                <div className="mt-3 text-[36px] font-black leading-none">{rp(licenseFee)}</div>
                <div className="mt-1.5 text-[13px] text-white/55">per 30 hari · semua fitur AI terbuka</div>
                <ul className="mt-5 space-y-2.5 text-sm text-white/75">
                  {[
                    'Product Showcase + semua tools affiliator',
                    'Semua tools AI lain di studio ikut terbuka',
                    'Bayar QRIS, akun aktif otomatis',
                    'Saldo token tidak hangus',
                    'Support WhatsApp, respon < 1 jam',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" /> {item}
                    </li>
                  ))}
                  {bonusAktif && (
                    <li className="flex items-start gap-2 font-semibold text-amber-200">
                      <Gift className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      Bonus saldo {rp(bonus.amount)} untuk {bonusVideo} video pertamamu
                    </li>
                  )}
                </ul>
                <Link to={registerTo} className={`${ctaUtama} mt-6 w-full`}>
                  <Rocket className="h-[18px] w-[18px]" /> Daftar & Aktifkan
                </Link>
              </div>

              <div className={`rounded-3xl border p-7 ${glass}`}>
                <div className="text-[11px] font-bold uppercase tracking-widest text-white/50">Token Generate — Product Showcase</div>
                <div className="mt-3 text-[36px] font-black leading-none">
                  {tarifShowcase != null ? rp(tarifShowcase) : 'Rp 150–300'}
                </div>
                <div className="mt-1.5 text-[13px] text-white/55">per video 15 detik · tarif live dari server</div>
                <ul className="mt-5 space-y-2.5 text-sm text-white/75">
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                    {tarifShowcase != null
                      ? `10 video showcase ≈ ${rp(tarifShowcase * 10)}, 30 video ≈ ${rp(tarifShowcase * 30)}`
                      : 'Biaya per video tampil persis di dashboard sebelum generate'}
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                    Video 30 detik = 2 bagian, biayanya dua kali lipat
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                    Bagian yang gagal generate direfund otomatis
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                    Top up token via QRIS sesuai pemakaian
                  </li>
                </ul>
                <p className="mt-6 text-[12.5px] leading-relaxed text-white/50">
                  Sudah punya akun lama? Kamu tidak ditagih lisensi bulanan — cukup login dan
                  pakai tools-nya seperti biasa.
                </p>
                <Link to="/login" className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-5 py-2.5 text-[13.5px] font-semibold text-white/85 transition hover:border-cyan-400/40 hover:text-white">
                  <User className="h-4 w-4" /> Login Member Lama
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ===================== FAQ ===================== */}
        <section id="faq" className="scroll-mt-24 px-5 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-[820px]">
            <h2 className="text-center text-[24px] font-black italic tracking-tight sm:text-[32px]">
              Sering Ditanyakan Affiliator
            </h2>
            <div className="mt-8 divide-y divide-white/5 overflow-hidden rounded-2xl border border-cyan-400/15 bg-slate-900/50 backdrop-blur-md sm:backdrop-blur-xl">
              {faqs.map((f, i) => (
                <div key={f.q}>
                  <button
                    id={`faq-aff-btn-${i}`}
                    onClick={() => setOpenFaq(openFaq === i ? null : i)}
                    aria-expanded={openFaq === i}
                    aria-controls={`faq-aff-panel-${i}`}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition hover:bg-white/[0.03]"
                  >
                    <span className="text-[13px] font-medium sm:text-sm">{f.q}</span>
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-all duration-300 ${openFaq === i ? 'border-cyan-300/60 bg-cyan-400/20 text-cyan-200' : 'border-white/10 text-white/60'}`} aria-hidden="true">
                      {openFaq === i ? '−' : '+'}
                    </span>
                  </button>
                  <div
                    id={`faq-aff-panel-${i}`}
                    role="region"
                    aria-labelledby={`faq-aff-btn-${i}`}
                    className={`overflow-hidden transition-all duration-300 ${openFaq === i ? 'max-h-96 opacity-100' : 'max-h-0 opacity-0'}`}
                  >
                    <div className="px-5 pb-5 text-[13px] leading-relaxed text-white/65 sm:text-sm">{f.a}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===================== CLOSING CTA ===================== */}
        <section className="px-5 py-10 sm:px-6 sm:py-14">
          <div className="relative mx-auto max-w-[1240px] overflow-hidden rounded-[26px] border border-cyan-400/35 bg-gradient-to-br from-[#0A1128] via-[#0b1430] to-[#120a2a] p-6 shadow-[0_0_54px_rgba(0,102,255,0.22)] sm:p-9">
            <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-[#8B5CF6]/25 blur-[70px]" />
            <div className="pointer-events-none absolute -left-10 bottom-0 h-48 w-48 rounded-full bg-[#00F0FF]/15 blur-[70px]" />
            <div className="relative flex flex-col items-center justify-between gap-6 md:flex-row">
              <h2 className="max-w-[600px] text-[24px] font-black italic leading-tight tracking-tight sm:text-[32px]">
                Video Jualan Pertamamu{' '}
                <span className="bg-gradient-to-r from-cyan-200 to-[#00F0FF] bg-clip-text text-transparent">
                  Tinggal Satu Foto Lagi
                </span>
              </h2>
              <Link to={registerTo} className={`${ctaUtama} w-full text-center md:w-auto`}>
                <Rocket className="h-[18px] w-[18px]" />
                <span className="text-left leading-tight">
                  Daftar Sekarang
                  <span className="block text-[11px] font-semibold text-white/70">
                    Lisensi {rp(licenseFee)}/30 hari · semua tools terbuka
                  </span>
                </span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/5 px-5 pb-10 pt-12 sm:px-6">
        <div className="mx-auto grid max-w-[1240px] gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <img src="/landing/arkx-logo-brand.webp" alt="ARKX Motion Studio" width={640} height={214} className="h-8 w-auto object-contain" />
            <p className="mt-3 max-w-[260px] text-[12px] leading-relaxed text-white/50">
              Studio AI untuk kreator dan affiliator Indonesia: video produk, drama pendek,
              try-on, musik, dan konten kreatif dalam satu dashboard.
            </p>
            <p className="mt-3 text-[11px] text-white/40">© 2026 ARKXMotion Studio</p>
          </div>
          <nav aria-label="Navigasi halaman affiliator">
            <div className="text-[11px] font-bold uppercase tracking-widest text-white/40">Halaman Ini</div>
            <ul className="mt-3 space-y-2 text-[13px]">
              {NAV.map((n) => (
                <li key={n.id}>
                  <a href={`#${n.id}`} className="text-white/65 transition hover:text-white">{n.label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Legal">
            <div className="text-[11px] font-bold uppercase tracking-widest text-white/40">Legal</div>
            <ul className="mt-3 space-y-2 text-[13px]">
              <li><Link to="/" className="text-white/65 transition hover:text-white">Beranda</Link></li>
              <li><Link to="/terms" className="text-white/65 transition hover:text-white">Syarat Layanan</Link></li>
              <li><Link to="/privacy" className="text-white/65 transition hover:text-white">Kebijakan Privasi</Link></li>
              <li><Link to="/status" className="text-white/65 transition hover:text-white">Status Layanan</Link></li>
              <li><Link to={registerTo} className="text-white/65 transition hover:text-white">Daftar</Link></li>
              <li><Link to="/login" className="text-white/65 transition hover:text-white">Login</Link></li>
            </ul>
          </nav>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-widest text-white/40">Kontak</div>
            <ul className="mt-3 space-y-2 text-[13px]">
              <li>
                <a href={WA_ADMIN_URL} target="_blank" rel="noopener noreferrer" className="text-white/65 transition hover:text-white">
                  Chat Admin di WhatsApp
                </a>
                <span className="block text-[11px] text-white/40">Respon &lt; 1 jam</span>
              </li>
            </ul>
          </div>
        </div>
      </footer>

      {/* CTA lengket khusus HP — trafik affiliator datang dari TikTok. */}
      <div className="fixed inset-x-0 bottom-0 z-50 border-t border-cyan-400/15 bg-[#050816]/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl sm:hidden">
        <Link to={registerTo} className={`${ctaUtama} w-full`}>
          <Rocket className="h-[18px] w-[18px]" />
          Daftar & Bikin Video Pertamamu
        </Link>
      </div>
    </div>
  )
}
