import { Link } from 'react-router-dom'
import { ReadingProgress } from '@/components/ui/ReadingProgress'
import { WA_NUMBER } from '@/lib/membership'

/**
 * Kebijakan Privasi ARKXMotion Studio.
 *
 * Isi halaman ini hanya menyatakan praktik data yang benar-benar berjalan:
 * kunci API provider tersimpan di localStorage perangkat member, saldo dan
 * riwayat top up tercatat di server untuk menjalankan layanan, dan
 * pembayaran diproses pihak ketiga (QRIS PayGateMe). Jangan tambahkan klaim
 * (mis. "data dienkripsi end-to-end") yang belum diverifikasi di kode.
 */
const WA_ADMIN_URL = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
  'Halo admin ARKXMotion Studio, saya butuh bantuan terkait data akun saya.',
)}`

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: '1. Data yang kami kumpulkan',
    body: [
      'Data akun: alamat email dan data pendaftaran yang Anda isi saat membuat akun.',
      'Data pemakaian: riwayat generate, saldo tiap provider, dan riwayat top up — dipakai untuk menjalankan layanan, menampilkan saldo, dan membantu bila ada kendala.',
      'Kunci API provider: kunci yang Anda masukkan sendiri tersimpan di perangkat Anda (localStorage browser) dan dipakai untuk memanggil provider yang bersangkutan. Kunci server (pool token admin) dikelola oleh admin.',
      'File yang Anda unggah: foto dan video referensi dipakai untuk proses generate dan disimpan selama diperlukan untuk menampilkan hasil di galeri Anda.',
    ],
  },
  {
    title: '2. Cara data dipakai',
    body: [
      'Menjalankan layanan generate, memeriksa saldo sebelum generate, dan mencatat pemakaian token.',
      'Memverifikasi pembayaran top up dan membership secara otomatis.',
      'Membantu Anda lewat dukungan WhatsApp bila ada kendala akun atau pembayaran.',
      'Kami tidak menjual data Anda ke pihak lain.',
    ],
  },
  {
    title: '3. Pembayaran pihak ketiga',
    body: [
      'Pembayaran diproses melalui QRIS (PayGateMe). Data pembayaran Anda diproses oleh penyedia pembayaran tersebut sesuai kebijakannya; kami hanya menerima status pembayaran untuk mengaktifkan saldo atau membership.',
    ],
  },
  {
    title: '4. Penyimpanan & keamanan',
    body: [
      'Data akun dan riwayat pemakaian tersimpan di server layanan. Kunci API provider Anda tersimpan di perangkat Anda sendiri — jangan membagikan perangkat atau browser yang sedang login ke orang lain.',
      'Bila Anda memakai perangkat bersama, keluar dari akun setelah selesai.',
    ],
  },
  {
    title: '5. Hak Anda',
    body: [
      'Anda dapat meminta salinan data akun Anda, atau meminta akun Anda dihapus, dengan menghubungi admin lewat WhatsApp. Penghapusan akun juga menghapus akses ke saldo dan riwayat yang terkait dengan akun tersebut.',
    ],
  },
  {
    title: '6. Perubahan kebijakan',
    body: [
      'Kebijakan ini dapat diperbarui mengikuti perubahan layanan. Versi terbaru selalu tersedia di halaman ini.',
    ],
  },
  {
    title: '7. Kontak',
    body: [
      'Untuk pertanyaan tentang data Anda, hubungi admin melalui WhatsApp.',
    ],
  },
]

export default function PrivacyPage() {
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
        <h1 className="text-[28px] font-black italic tracking-tight sm:text-[34px]">Kebijakan Privasi</h1>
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
          Butuh bantuan terkait data Anda?{' '}
          <a href={WA_ADMIN_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-cyan-300 hover:underline">
            Chat admin di WhatsApp
          </a>
        </p>
      </main>
    </div>
  )
}
