import { useState } from 'react'
import { ExternalLink, ArrowUpRight, QrCode, RefreshCw, MessageCircle, BadgeCheck } from 'lucide-react'
import { adminWhatsappLink } from '@/lib/payment'
import { useToastStore } from '@/stores/toastStore'

/**
 * Panel bayar VelianPay.
 *
 * QR dinamis (`qris_image` = qris_branded_image_url dari API VelianPay) tampil
 * LANGSUNG di halaman — user tidak perlu membuka link checkout dulu. URL PNG
 * ini unik per order dan berasal dari checkout yang sama dengan `url`, jadi
 * tidak ada risiko QR lama/beda order seperti pada QRIS statis.
 *
 * `url` tetap disediakan sebagai jalur alternatif (mis. QR gagal dimuat atau
 * user ingin membuka halaman pembayaran penuh).
 *
 * QRIS statis lama TIDAK pernah dirender (segelnya: test/noStaticQris.test.ts).
 */
export function VelianpayCheckoutButton({ url, payable, image }: { url?: string | null; payable?: number | null; image?: string | null }) {
  if (!url && !image) return null
  const nominal = payable ? Math.round(payable).toLocaleString('id-ID') : null
  return (
    <div className="mb-4 overflow-hidden rounded-xl border-2 border-emerald-500/50 bg-emerald-500/10 shadow-[0_0_24px_-6px_rgba(16,185,129,0.45)]">
      <div className="bg-emerald-500/15 px-4 pt-3 pb-2 text-center">
        <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400">Bayar tepat segini — jangan dibulatkan</div>
        {nominal && (
          <div className="mt-0.5 text-3xl font-black leading-none text-emerald-300">Rp {nominal}</div>
        )}
        <div className="mt-1 text-[10px] text-muted-foreground">Pembayaran terverifikasi otomatis — saldo masuk sendiri</div>
      </div>
      {image && (
        <div className="flex justify-center bg-white/95 px-4 py-4">
          <img
            src={image}
            alt="QRIS VelianPay — pindai untuk membayar"
            className="h-56 w-56 rounded-lg object-contain"
          />
        </div>
      )}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 bg-emerald-500 px-4 py-3 text-sm font-bold text-white transition hover:bg-emerald-400"
        >
          <ExternalLink className="h-4 w-4" /> {image ? 'Buka halaman checkout VelianPay' : 'Bayar via QRIS VelianPay'} <ArrowUpRight className="h-4 w-4" />
        </a>
      )}
      <div className="flex items-start gap-2 px-4 py-2.5 text-[10px] leading-relaxed text-muted-foreground">
        <QrCode className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>
          {image
            ? 'Pindai QR di atas dengan aplikasi pembayaranmu. Nominal sudah unik untuk pengajuan ini — jangan dibulatkan atau diganti.'
            : 'Buka halaman checkout VelianPay lalu pindai QR di sana — jangan pakai QR dari tempat lain, karena nominalnya harus tepat untuk terdeteksi otomatis.'}
        </span>
      </div>
    </div>
  )
}

/**
 * Tombol "Saya sudah bayar — cek sekarang" untuk halaman top up.
 *
 * Selama ini tombol "Sudah Bayar" di halaman top up cuma pindah layar —
 * member tidak punya cara memicu verifikasi; satu-satunya pemicu manual
 * adalah `/api/payments/check-now` (admin-only). Tombol ini memanggil
 * `POST /api/payments/check-mine` (member, throttle 30 detik) yang
 * menjalankan mesin poll VelianPay yang sama dengan webhook/poller, lalu
 * me-refresh daftar top up & saldo lewat `onChecked` supaya layar ikut
 * berubah saat saldo masuk. Tidak pernah mengkredit apa pun sendiri.
 */
export function PaidCheckButton({
  token,
  onChecked,
}: {
  token: string | null | undefined
  /** Dipanggil setelah cek selesai — halaman me-refresh top up & saldo. */
  onChecked?: () => void
}) {
  const addToast = useToastStore((s) => s.addToast)
  const [checking, setChecking] = useState(false)

  const handleCheck = async () => {
    if (!token || checking) return
    setChecking(true)
    try {
      const res = await fetch('/api/payments/check-mine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({} as any))
      if (res.status === 429) {
        addToast(data.error || 'Terlalu sering — coba lagi sebentar lagi', 'error')
      } else if (!res.ok) {
        addToast(data.error || 'Gagal mengecek pembayaran', 'error')
      } else if (data.approvedMine > 0) {
        addToast(`Saldo masuk! ${data.approvedMine} pembayaran terverifikasi.`, 'success')
      } else if (data.paid > 0) {
        addToast('Pembayaran terverifikasi — saldo sedang masuk, cek riwayat di bawah.', 'success')
      } else if (!data.hasPending) {
        addToast('Tidak ada pengajuan top up yang menunggu.', 'info')
      } else {
        addToast('Belum terdeteksi lunas — kalau baru saja bayar, coba lagi sebentar lagi.', 'info')
      }
    } catch {
      addToast('Network error — coba lagi', 'error')
    }
    setChecking(false)
    onChecked?.()
  }

  return (
    <button
      type="button"
      onClick={handleCheck}
      disabled={!token || checking}
      className="mb-4 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
    >
      <BadgeCheck className={`h-4 w-4 ${checking ? 'animate-pulse' : ''}`} />
      {checking ? 'Mengecek pembayaran…' : 'Saya sudah bayar — cek sekarang'}
    </button>
  )
}

/**
 * Panel "QRIS VelianPay belum siap" — dipakai saat checkout belum bisa
 * ditampilkan (request gagal / server VelianPay sedang bermasalah).
 *
 * Sengaja TIDAK menampilkan QRIS statis: pembayaran harus selalu lewat QR
 * dinamis VelianPay supaya nominalnya unik dan verifikasinya otomatis.
 * Kalau tetap menampilkan QRIS lama, nominalnya tidak terikat ke pengajuan
 * ini dan saldo tidak akan masuk sendiri.
 */
export function QrisPanel({
  amountLabel,
  exactAmount,
  onRetry,
  retrying,
}: {
  amountLabel?: string
  exactAmount?: number
  /** Siapkan ulang checkout VelianPay untuk pengajuan ini (tanpa baris baru). */
  onRetry?: () => void
  retrying?: boolean
}) {
  const nominal = exactAmount && exactAmount > 0 ? Math.round(exactAmount) : null
  // Path manual tetap aman: identitas pembayaran ada pada NOMINAL UNIK di atas
  // (kode unik per pengajuan), sama seperti jalur verifikasi email/paste.
  const manualLink = adminWhatsappLink(
    nominal
      ? `Halo admin, checkout QRIS otomatis belum tersedia. Saya ingin bayar manual dengan nominal TEPAT Rp ${nominal.toLocaleString('id-ID')}. Mohon konfirmasi setelah pembayaran masuk.`
      : 'Halo admin, checkout QRIS otomatis belum tersedia. Mohon bantu pembayaran manual untuk pengajuan saya.',
  )
  return (
    <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 text-center">
      <QrCode className="mx-auto mb-2 h-10 w-10 text-amber-400" />
      <div className="text-sm font-semibold text-amber-400">QRIS VelianPay belum siap</div>
      <p className="mt-1 text-xs text-muted-foreground">
        QR dinamis sedang disiapkan. Semua pembayaran hanya lewat QRIS VelianPay — nominal terikat ke
        pengajuan kamu sehingga verifikasinya otomatis.
      </p>
      {nominal ? (
        <div className="mt-2 text-sm text-muted-foreground">
          Siap bayar: <b className="text-amber-400">TEPAT Rp {nominal.toLocaleString('id-ID')}</b>
        </div>
      ) : amountLabel ? (
        <div className="mt-2 text-sm text-muted-foreground">
          Siap bayar: <b className="text-foreground">{amountLabel}</b>
        </div>
      ) : null}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="mt-3 inline-flex items-center gap-2 rounded-lg border border-amber-500/40 px-4 py-2 text-xs font-semibold text-amber-400 transition hover:bg-amber-500/10 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
          {retrying ? 'Menyiapkan QRIS…' : 'Coba lagi siapkan QRIS'}
        </button>
      )}
      <a
        href={manualLink}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/15"
      >
        <MessageCircle className="h-3.5 w-3.5" /> Bayar manual via Admin
      </a>
      <p className="mt-2 text-[10px] text-muted-foreground">
        Kirim bukti transfer ke admin dengan nominal unik di atas — pembayaran tetap diverifikasi otomatis oleh sistem.
      </p>
    </div>
  )
}
