import { Link } from 'react-router-dom'
import { ReadingProgress } from '@/components/ui/ReadingProgress'
import { WA_NUMBER } from '@/lib/membership'

/**
 * Syarat Layanan ARKXMotion Studio.
 *
 * Isi halaman ini hanya menyatakan fakta layanan yang sudah berjalan di
 * situs: Pro sekali bayar permanen, token generate terpisah, top up via
 * QRIS PayGateMe dengan verifikasi otomatis, dan Watermark Remover hanya
 * untuk video milik sendiri. Jangan tambahkan klaim kebijakan (mis. garansi
 * refund) yang belum diputuskan admin — ubah halaman ini bila kebijakannya
 * berubah.
 */
const WA_ADMIN_URL = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
  'Halo admin ARKXMotion Studio, saya butuh bantuan terkait layanan.',
)}`

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: '1. Layanan',
    body: [
      'ARKXMotion Studio adalah platform kreatif AI all-in-one untuk membuat video, animasi, film, musik, dan konten kreatif. Layanan dipakai lewat akun terdaftar di dashboard, dengan akses ke berbagai provider AI dalam satu tempat.',
      'Fitur dan provider yang tersedia dapat berubah mengikuti perkembangan layanan. Daftar fitur dan harga yang tampil di halaman utama adalah yang berlaku saat itu.',
    ],
  },
  {
    title: '2. Membership Pro',
    body: [
      'Membership Pro dibayar sekali dan berlaku permanen untuk akun tersebut. Pro membuka semua fitur AI yang tersedia untuk member Pro.',
      'Member lama yang sudah punya akun dapat upgrade ke Pro dengan biaya upgrade sekali bayar.',
    ],
  },
  {
    title: '3. Token & saldo generate',
    body: [
      'Biaya generate (token) dibayar terpisah dari membership dan dihitung per pemakaian, sesuai tarif tiap provider. Saldo tiap provider terpisah dan diisi lewat halaman Saldo Layanan.',
      'Top up dilakukan dengan memindai QRIS. Pembayaran terverifikasi otomatis begitu dana masuk; tidak perlu konfirmasi manual. Jika pembayaran sudah masuk tetapi saldo belum bertambah, hubungi admin lewat WhatsApp untuk dibantu verifikasi.',
      'Sistem memeriksa saldo secara real-time sebelum generate dan otomatis beralih ke kunci/token lain bila yang dipakai habis atau error.',
    ],
  },
  {
    title: '4. Penggunaan yang wajar',
    body: [
      'Gunakan layanan untuk konten yang menjadi hak Anda. Tool Watermark Remover hanya untuk video milik Anda sendiri.',
      'Dilarang menyalahgunakan layanan, termasuk memakai layanan untuk konten yang melanggar hukum atau merugikan pihak lain. Akun yang menyalahgunakan layanan dapat ditangguhkan atau dihapus oleh admin.',
    ],
  },
  {
    title: '5. Pembayaran',
    body: [
      'Pembayaran membership dan top up diproses melalui QRIS (PayGateMe). ARKXMotion Studio tidak menyimpan nomor kartu atau data rekening Anda.',
      'Harga yang tampil di halaman utama dan halaman top up adalah harga yang berlaku. Bila ada selisih antara harga yang tampil dan yang tertagih, hubungi admin lewat WhatsApp.',
    ],
  },
  {
    title: '6. Perubahan syarat',
    body: [
      'Syarat ini dapat diperbarui mengikuti perubahan layanan. Versi terbaru selalu tersedia di halaman ini.',
    ],
  },
  {
    title: '7. Kontak',
    body: [
      'Untuk pertanyaan tentang layanan, pembayaran, atau akun, hubungi admin melalui WhatsApp (respon kurang dari 1 jam pada jam layanan).',
    ],
  },
]

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#050816] text-white">
      <ReadingProgress />
      <header className="sticky top-0 z-50 border-b border-white/5 bg-[#050816]/80 backdrop-blur-md sm:backdrop-blur-xl">
        <div className="px-5 py-5 sm:px-6">
        <div className="mx-auto flex max-w-[820px] items-center justify-between">
          <Link to="/" className="flex items-center">
            <img src="/landing/arkx-logo-brand.webp" alt="ARKX Motion Studio" width={640} height={214} className="h-8 w-auto object-contain" />
          </Link>
          <Link to="/" className="text-[13px] font-medium text-white/65 transition hover:text-white">
            ← Kembali ke Beranda
          </Link>
        </div>
        </div>
      </header>
      <main className="mx-auto max-w-[820px] px-5 py-10 sm:px-6 sm:py-14">
        <h1 className="text-[28px] font-black italic tracking-tight sm:text-[34px]">Syarat Layanan</h1>
        <p className="mt-2 text-[13px] text-white/50">Terakhir diperbarui: 5 Desember 2026</p>
        {SECTIONS.map((s) => (
          <section key={s.title} className="mt-5 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 transition hover:border-cyan-300/20">
            <h2 className="text-[17px] font-bold">{s.title}</h2>
            {s.body.map((p) => (
              <p key={p.slice(0, 32)} className="mt-2 text-[14px] leading-relaxed text-white/65">
                {p}
              </p>
            ))}
          </section>
        ))}
        <p className="mt-10 text-[13px] leading-relaxed text-white/60">
          Butuh bantuan?{' '}
          <a href={WA_ADMIN_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-cyan-300 hover:underline">
            Chat admin di WhatsApp
          </a>
        </p>
      </main>
    </div>
  )
}
