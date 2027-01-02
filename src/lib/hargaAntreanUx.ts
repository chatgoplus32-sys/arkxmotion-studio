// ─── Harga & antrean yang jujur untuk UI member ─────────────────────────────
// Item 1 Paket UX Member: harga/saldo/estimasi tampil sebelum bayar.
//
// Aturan yang dikunci di sini (murni, bisa diuji tanpa DOM/fetch):
//  - Total SELALU jumlah scene × harga satuan DARI SERVER. Harga yang belum
//    terbaca dari server tidak pernah diganti angka hardcode/cermin —
//    ringkasannya menandai tidak bisa bayar dan alasannya jujur, supaya UI
//    tidak menjanjikan harga yang bisa salah.
//  - Gratis (admin / paket yang menanggung model) tetap bisa jalan walau
//    harga server belum terbaca: yang dibayar memang Rp0.
//  - Label antrean hanya memakai data yang benar-benar ada (posisi dan/atau
//    perkiraan detik dari server). Tanpa data ETA, teksnya bilang perkiraan
//    belum tersedia — tidak mengarang waktu tunggu. Estimasi selalu diberi
//    label perkiraan yang bisa berubah.
import { formatPerkiraanAntrean } from './nexabotRetry'

/** Format rupiah tampilan: 150 → "Rp150", 45000 → "Rp45.000". */
export function formatRupiahUx(nilai: number): string {
  const n = Number.isFinite(nilai) ? Math.round(nilai) : 0
  return `Rp${n.toLocaleString('id-ID')}`
}

export interface RingkasanHargaSceneUx {
  /** Harga per scene dari server; null = belum terbaca (jangan ditampilkan sebagai angka). */
  hargaSatuan: number | null
  /** Total untuk jumlah scene ini; null = belum bisa dihitung jujur. 0 = gratis. */
  total: number | null
  /** Saldo user dari server; null = belum terbaca. */
  saldo: number | null
  /** Kekurangan saldo terhadap total (0 bila cukup / gratis / belum diketahui). */
  kekurangan: number
  /** Boleh menekan tombol bayar/generate sekarang? */
  bisaBayar: boolean
  /** Alasan blokir untuk ditampilkan apa adanya; null bila bisaBayar. */
  alasanBlokir: string | null
}

export function hitungHargaSceneUx(input: {
  jumlahScene: number
  /** Harga per scene versi server; null/undefined/invalid = belum terbaca. */
  hargaSatuanServer: number | null | undefined
  /** Saldo versi server; null/undefined = belum terbaca. */
  saldo: number | null | undefined
  /** Admin / paket aktif yang menanggung model ini (diketahui pasti, bukan tebakan). */
  gratis: boolean
  /** Harga/saldo sedang dimuat dari server. */
  memuat: boolean
}): RingkasanHargaSceneUx {
  const jumlah = Math.max(1, Math.floor(input.jumlahScene) || 1)
  const hargaMentah = Number(input.hargaSatuanServer)
  const hargaSatuan = Number.isFinite(hargaMentah) && hargaMentah > 0 ? hargaMentah : null
  const saldoMentah = Number(input.saldo)
  const saldo = input.saldo != null && Number.isFinite(saldoMentah) ? saldoMentah : null

  if (input.gratis) {
    return { hargaSatuan, total: 0, saldo, kekurangan: 0, bisaBayar: true, alasanBlokir: null }
  }
  if (input.memuat) {
    return {
      hargaSatuan,
      total: hargaSatuan != null ? jumlah * hargaSatuan : null,
      saldo,
      kekurangan: 0,
      bisaBayar: false,
      alasanBlokir: 'Harga per scene dan saldo Anda sedang dimuat dari server — tunggu sebentar sebelum melanjutkan, belum ada potongan.',
    }
  }
  if (hargaSatuan == null || saldo == null) {
    return {
      hargaSatuan,
      total: null,
      saldo,
      kekurangan: 0,
      bisaBayar: false,
      alasanBlokir: 'Harga per scene dan saldo Anda belum terbaca dari server, jadi total biaya belum bisa ditampilkan dengan benar. Muat ulang harga & saldo dulu — belum ada potongan.',
    }
  }
  const total = jumlah * hargaSatuan
  const kekurangan = Math.max(0, total - saldo)
  if (kekurangan > 0) {
    return {
      hargaSatuan,
      total,
      saldo,
      kekurangan,
      bisaBayar: false,
      alasanBlokir: `Saldo ARKX Nxbot tidak cukup: perlu ${formatRupiahUx(total)} (${jumlah} × ${formatRupiahUx(hargaSatuan)}), saldo Anda ${formatRupiahUx(saldo)}, kurang ${formatRupiahUx(kekurangan)}. Top up dulu, atau aktifkan Paket Unlimited/Booster. Belum ada potongan.`,
    }
  }
  return { hargaSatuan, total, saldo, kekurangan: 0, bisaBayar: true, alasanBlokir: null }
}

/**
 * Label posisi antrean/ETA dari data server yang ada.
 * Mengembalikan null bila tidak ada data antrean sama sekali dan statusnya
 * bukan status antrean yang dikenal — pemanggil memakai teks cadangannya.
 */
export function labelAntreanUx(input: {
  queuePosition?: number | null
  estimatedWaitSeconds?: number | null
  queueStatus?: string | null
}): string | null {
  const posisiMentah = Math.floor(Number(input.queuePosition))
  const posisi = Number.isFinite(posisiMentah) && posisiMentah >= 1 ? posisiMentah : null
  const etaMentah = Math.round(Number(input.estimatedWaitSeconds))
  const eta = Number.isFinite(etaMentah) && etaMentah > 0 ? etaMentah : null

  if (posisi != null && eta != null) {
    return `Mengantre — posisi ${posisi}, perkiraan ${formatPerkiraanAntrean(eta)} lagi (perkiraan, bisa berubah)`
  }
  if (posisi != null) {
    return `Mengantre — posisi ${posisi} (perkiraan waktu tunggu belum tersedia dari server)`
  }
  if (eta != null) {
    return `Mengantre — perkiraan ${formatPerkiraanAntrean(eta)} lagi (perkiraan, bisa berubah)`
  }
  switch (String(input.queueStatus || '').toUpperCase()) {
    case 'QUEUED':
      return 'Mengantre di server — posisi dan perkiraan waktu tunggu belum tersedia dari server'
    case 'ASSIGNED':
    case 'SUBMITTING':
      return 'Antrean server: giliran Anda tiba, permintaan sedang dikirim'
    case 'PROCESSING':
      return 'Antrean server: sedang diproses'
    default:
      return null
  }
}
