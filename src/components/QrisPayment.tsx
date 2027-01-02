import { useEffect, useState } from 'react'
import { ExternalLink, ArrowUpRight, QrCode, RefreshCw, MessageCircle, Copy, Check, Download, Timer } from 'lucide-react'
import { adminWhatsappLink } from '@/lib/payment'
import {
  nominalUntukDisalin, salinTeks, sisaCountdownMs, formatCountdown,
  unduhGambarQr, cekStatusPembayaranManual, type HasilCekManual,
} from '@/lib/checkoutHp'
import { useAuthStore } from '@/stores/authStore'

/**
 * Tombol HP untuk checkout: salin nominal persis (termasuk kode unik, tanpa
 * pemisah) dan unduh gambar QR yang sedang tampil — member yang membayar
 * dari HP yang sama tidak bisa memindai layarnya sendiri.
 */
function TombolSalinUnduh({ payable, image }: { payable?: number | null; image?: string | null }) {
  const [tersalin, setTersalin] = useState(false)
  const [gagalSalin, setGagalSalin] = useState(false)
  const [mengunduh, setMengunduh] = useState(false)
  const nominalSalin = nominalUntukDisalin(payable)
  if (!nominalSalin && !image) return null
  const salin = async () => {
    if (!nominalSalin) return
    const ok = await salinTeks(nominalSalin)
    setTersalin(ok)
    setGagalSalin(!ok)
    if (ok) setTimeout(() => setTersalin(false), 2500)
  }
  const unduh = async () => {
    if (!image || mengunduh) return
    setMengunduh(true)
    try {
      await unduhGambarQr(image, payable)
    } finally {
      setMengunduh(false)
    }
  }
  return (
    <div className="px-4 pb-3">
      <div className="grid grid-cols-2 gap-2">
        {nominalSalin && (
          <button
            type="button"
            onClick={() => void salin()}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 text-xs font-bold text-emerald-300 transition active:bg-emerald-500/20"
          >
            {tersalin ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {tersalin ? `Tersalin ${nominalSalin}` : 'Salin nominal'}
          </button>
        )}
        {image && (
          <button
            type="button"
            onClick={() => void unduh()}
            disabled={mengunduh}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 text-xs font-bold text-emerald-300 transition active:bg-emerald-500/20 disabled:opacity-50"
          >
            <Download className="h-4 w-4" /> {mengunduh ? 'Mengunduh…' : 'Unduh QR'}
          </button>
        )}
      </div>
      {gagalSalin && nominalSalin && (
        <p className="mt-1.5 text-center text-[11px] text-amber-300">
          Gagal menyalin otomatis — ketik manual persis: <b>{nominalSalin}</b>
        </p>
      )}
    </div>
  )
}

/**
 * Countdown dari waktu kedaluwarsa SERVER (expires_at gateway). Tanpa
 * expires_at tidak ada countdown — UI tidak mengarang batas waktu sendiri.
 */
function CountdownCheckout({ expiresAt, bisaCekManual }: { expiresAt?: string | null; bisaCekManual?: boolean }) {
  const [sekarang, setSekarang] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) return
    setSekarang(Date.now())
    const timer = setInterval(() => setSekarang(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [expiresAt])
  const sisa = sisaCountdownMs(expiresAt, sekarang)
  if (sisa === null) return null
  if (sisa <= 0) {
    return (
      <div className="mx-4 mb-3 rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-2 text-center text-[11px] font-semibold text-red-300">
        Waktu bayar QR ini sudah habis — jangan bayar QR lama. {bisaCekManual ? 'Bila sudah terlanjur bayar, tekan "Sudah bayar, cek sekarang" di bawah.' : 'Bila sudah terlanjur bayar, pembayaran tetap diverifikasi otomatis — simpan bukti bayarmu.'}
      </div>
    )
  }
  return (
    <div className="flex items-center justify-center gap-1.5 pb-3 text-xs font-semibold text-amber-300">
      <Timer className="h-4 w-4" /> QR berlaku <span className="tabular-nums">{formatCountdown(sisa)}</span> lagi
    </div>
  )
}


/**
 * Panel bayar PayGateMe.
 *
 * QR dinamis (`qris_image` = qris_branded_image_url dari API PayGateMe) tampil
 * LANGSUNG di halaman — user tidak perlu membuka link checkout dulu. URL PNG
 * ini unik per order dan berasal dari checkout yang sama dengan `url`, jadi
 * tidak ada risiko QR lama/beda order seperti pada QRIS statis.
 *
 * `url` tetap disediakan sebagai jalur alternatif (mis. QR gagal dimuat atau
 * user ingin membuka halaman pembayaran penuh).
 *
 * QRIS statis hanya dirender panel fallback manual darurat (QrisPanel di
 * bawah) saat checkout dinamis tidak tersedia (segelnya: test/noStaticQris.test.ts).
 */
export function VelianpayCheckoutButton({
  url, payable, image, expiresAt, refTable, refId,
}: {
  url?: string | null
  payable?: number | null
  image?: string | null
  /** ISO kedaluwarsa checkout dari server/gateway; null = tanpa countdown. */
  expiresAt?: string | null
  /** Identitas pengajuan untuk tombol cek manual pemilik checkout. */
  refTable?: string
  refId?: number | null
}) {
  const token = useAuthStore((st) => st.token)
  const [cekBerjalan, setCekBerjalan] = useState(false)
  const [hasilCek, setHasilCek] = useState<HasilCekManual | null>(null)
  const [expiryLokal, setExpiryLokal] = useState<string | null>(expiresAt ?? null)
  useEffect(() => { setExpiryLokal(expiresAt ?? null) }, [expiresAt])
  useEffect(() => { setHasilCek(null) }, [refTable, refId, image])
  if (!url && !image) return null
  const nominal = payable ? Math.round(payable).toLocaleString('id-ID') : null
  // Label gateway mengikuti checkout aktual: QRISGate (host qrisgate.web.id /
  // gambar data-URL dari API-nya) vs PayGateMe legacy (URL gambar https).
  const labelGateway = (url && /qrisgate\.web\.id/i.test(url)) || (image && image.startsWith('data:image/'))
    ? 'QRISGate'
    : 'PayGateMe'
  const bisaCekManual = !!token && !!refTable && !!refId && refId > 0
  const cekSekarang = async () => {
    if (!bisaCekManual || cekBerjalan) return
    setCekBerjalan(true)
    try {
      // Segarkan sesi yang mepet kedaluwarsa supaya cek tidak 401 di tengah.
      await useAuthStore.getState().refreshIfExpiring().catch(() => {})
      const tokenSegar = useAuthStore.getState().token || token!
      const hasil = await cekStatusPembayaranManual(tokenSegar, refTable!, refId!)
      setHasilCek(hasil)
      if (hasil.expires_at) setExpiryLokal(hasil.expires_at)
    } finally {
      setCekBerjalan(false)
    }
  }
  const warnaHasil = hasilCek?.status === 'paid'
    ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
    : hasilCek?.status === 'expired'
      ? 'border-red-500/50 bg-red-500/10 text-red-200'
      : 'border-amber-500/50 bg-amber-500/10 text-amber-200'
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
            alt={`QRIS ${labelGateway} — pindai untuk membayar`}
            className="h-56 w-56 rounded-lg object-contain"
          />
        </div>
      )}
      <div className="pt-3">
        <CountdownCheckout expiresAt={expiryLokal} bisaCekManual={bisaCekManual} />
        <TombolSalinUnduh payable={payable} image={image} />
      </div>
      {bisaCekManual && (
        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => void cekSekarang()}
            disabled={cekBerjalan}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-bold text-white transition active:bg-emerald-400 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${cekBerjalan ? 'animate-spin' : ''}`} />
            {cekBerjalan ? 'Mengecek ke gateway…' : 'Sudah bayar, cek sekarang'}
          </button>
          {hasilCek && (
            <p role="status" className={`mt-2 rounded-lg border px-3 py-2 text-center text-[11px] font-semibold ${warnaHasil}`}>
              {hasilCek.detail}
              {hasilCek.retry_after_seconds ? ` Coba lagi dalam ${hasilCek.retry_after_seconds} detik.` : ''}
            </p>
          )}
        </div>
      )}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 bg-emerald-500 px-4 py-3 text-sm font-bold text-white transition hover:bg-emerald-400"
        >
          <ExternalLink className="h-4 w-4" /> {image ? `Buka halaman checkout ${labelGateway}` : `Bayar via QRIS ${labelGateway}`} <ArrowUpRight className="h-4 w-4" />
        </a>
      )}
      <div className="flex items-start gap-2 px-4 py-2.5 text-[10px] leading-relaxed text-muted-foreground">
        <QrCode className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>
          {image
            ? 'Pindai QR di atas dengan aplikasi pembayaranmu, atau unduh QR-nya lalu bayar dari galeri aplikasi pembayaran. Nominal sudah unik untuk pengajuan ini — jangan dibulatkan atau diganti.'
            : `Buka halaman checkout ${labelGateway} lalu pindai QR di sana — jangan pakai QR dari tempat lain, karena nominalnya harus tepat untuk terdeteksi otomatis.`}
        </span>
      </div>
      <div className="mx-4 mb-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-300">
        ⚠️ Sudah scan QRIS? Jangan keluar dari halaman ini sampai status berubah LUNAS — pembayaran terdeteksi otomatis dalam hitungan detik.
      </div>
    </div>
  )
}

/**
 * QRIS statis merchant ARKXMotion Studio (NMID terdaftar) — HANYA untuk
 * fallback darurat saat PayGateMe tidak tersedia. Identitas pembayaran di
 * jalur manual adalah NOMINAL UNIK per pengajuan (`amount_total` baris
 * topup, sudah termasuk kode unik), yang dicocokkan otomatis dari
 * mutasi/email atau dikonfirmasi admin di Approval Top Up. Jalur utama
 * selalu QR dinamis PayGateMe bila checkout berhasil dibuat — panel ini
 * hanya muncul saat checkout dinamis tidak tersedia.
 */
export const QRIS_MANUAL_SRC = '/qris-gopay-arkx.png'

/**
 * Panel fallback manual — dipakai saat checkout dinamis PayGateMe belum
 * bisa ditampilkan (request gagal / gateway sedang bermasalah). Menampilkan
 * QRIS statis merchant + nominal unik pengajuan ini; pembayaran diverifikasi
 * otomatis dari mutasi/email atau dikonfirmasi admin.
 */
export function QrisPanel({
  amountLabel,
  exactAmount,
  onRetry,
  retrying,
}: {
  amountLabel?: string
  exactAmount?: number
  /** Siapkan ulang checkout PayGateMe untuk pengajuan ini (tanpa baris baru). */
  onRetry?: () => void
  retrying?: boolean
}) {
  const nominal = exactAmount && exactAmount > 0 ? Math.round(exactAmount) : null
  // Transparansi suspensi gateway: bila PayGateMe sedang menangguhkan akun
  // (circuit breaker anti-spam), panel ini memberitahu member sampai kapan —
  // supaya QRIS statis di bawah tidak dikira kerusakan permanen. Dibaca dari
  // config publik; gagal ambil = tanpa notice (panel tetap berfungsi).
  const [suspendedUntil, setSuspendedUntil] = useState<string | null>(null)
  useEffect(() => {
    let aktif = true
    fetch('/api/license/config', { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then((data) => {
        const until = typeof data?.gatewaySuspendedUntil === 'string' ? data.gatewaySuspendedUntil : null
        if (aktif && until && new Date(until).getTime() > Date.now()) setSuspendedUntil(until)
      })
      .catch(() => {})
    return () => { aktif = false }
  }, [])
  // Path manual tetap aman: identitas pembayaran ada pada NOMINAL UNIK di atas
  // (kode unik per pengajuan), sama seperti jalur verifikasi email/paste.
  const manualLink = adminWhatsappLink(
    nominal
      ? `Halo admin, checkout QRIS dinamis belum tersedia. Saya ingin bayar manual dengan nominal TEPAT Rp ${nominal.toLocaleString('id-ID')}. Mohon konfirmasi setelah pembayaran masuk.`
      : 'Halo admin, checkout QRIS otomatis belum tersedia. Mohon bantu pembayaran manual untuk pengajuan saya.',
  )
  return (
    <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 text-center">
      <QrCode className="mx-auto mb-2 h-10 w-10 text-amber-400" />
      <div className="text-sm font-semibold text-amber-400">Bayar Manual via QRIS (Konfirmasi Admin)</div>
      <p className="mt-1 text-xs text-muted-foreground">
        Checkout QRIS dinamis sedang tidak tersedia. Scan QRIS statis di bawah dan bayar TEPAT
        nominal unik pengajuanmu — pembayaran dicocokkan otomatis dari mutasi/email, atau
        dikonfirmasi admin bila perlu.
      </p>
      {suspendedUntil && (
        <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
          Checkout QRIS dinamis sedang ditangguhkan sampai{' '}
          <b>{new Date(suspendedUntil).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })} WIB</b>{' '}
          — QRIS dinamis mati sementara, bayar lewat QRIS statis di bawah dengan nominal TEPAT. Pembayaranmu tetap terverifikasi seperti biasa.
        </p>
      )}
      <p className="mt-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-300">
        ⚠️ Sudah scan QRIS? Jangan keluar dari halaman ini sampai status berubah LUNAS — pembayaran terdeteksi otomatis dalam hitungan detik.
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
      <img
        src={QRIS_MANUAL_SRC}
        alt="QRIS statis ARKXMotion Studio — scan untuk membayar sesuai nominal unik di atas"
        className="mx-auto mt-3 w-full max-w-[240px] rounded-xl border border-border bg-white object-contain"
        loading="lazy"
      />
      <p className="mt-2 text-[11px] text-muted-foreground">
        Scan QRIS di atas dengan aplikasi pembayaranmu, lalu bayar TEPAT nominal uniknya.
      </p>
      <div className="mt-3 text-left">
        <TombolSalinUnduh payable={nominal} image={QRIS_MANUAL_SRC} />
      </div>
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
        Setelah membayar TEPAT nominal unik di atas, kirim bukti transfer ke admin bila diminta —
        pembayaran diverifikasi otomatis dari mutasi/email atau dikonfirmasi admin, lalu saldo/paketmu aktif.
      </p>
    </div>
  )
}
