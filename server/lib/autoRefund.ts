// ─── Refund otomatis dari Sisi Server ───────────────────────────────────────
// Sampai 15 Nov 2026, pengembalian saldo/token hanya terjadi kalau FRONTEND
// memanggil /api/<wallet>/refund. Itu menjadikan saldo member bergantung pada
// halaman "ingat" memanggilnya di tadap jalan gagal — dan gagal tutup tab / bug
// / restart artinya saldo terpotong tanpa job sama sekali.
//
// Relay tahu `usage_id` (tiket pembayaran yang dikirim klien) sehingga ia bisa
// mengembalikan saldo dengan PRESISI, tanpa mencocokkan batch_id/model. Fungsi
// di sini dipakai di titik-titik gagal yang PASTI tidak membuat job:
//   - upstream menolak sebelum job terbentuk (4xx / 503 "coba lagi"),
//   - validasi pra-job di relay gagal,
//   - RunningHub: pool token master kosong / semua kandidat gagal / exception
//     sebelum task diterima.
//
// Sengaja TIDAK dipanggil untuk 5xx/timeout ambigu — job bisa saja sudah
// terbentuk (itulah mengapa tiket pun lebih dulu dilepas di sana).
//
// Idempoten: baris `*_usage` hanya `used` sekali; refund dari klien DAN dari
// server berakhir sebagai "yang pertama menang", sisanya no-op (404 pada klien).
//
// ATOMIK (audit Animasi Paket 1): perubahan status usage + kredit saldo +
// penanda `refund_credited_at` berjalan dalam SATU transaksi DB. Sebelumnya
// status diubah dulu baru saldo ditambah tanpa transaksi — crash di antaranya
// membuat usage `refunded` tetapi saldo tidak pernah masuk, dan refund ulang
// jadi no-op (uang hilang permanen). Sekarang crash di tengah transaksi
// membatalkan keduanya (usage tetap `used`, refund ulang aman), dan baris
// `refunded` yang penandanya kosong (sisa jalur lama/manual yang mengubah
// status tanpa kredit) DIREKONSILIASI pada pemanggilan berikutnya: saldo
// dikredit + penanda diisi dalam transaksi yang sama, tepat sekali.
//
// Penanda hanya bermakna bila SEMUA penulis status `refunded` mengisinya saat
// kredit benar-benar masuk — jalur refund wallet klien, Premium Credit, dan
// affiliateAuto sudah melakukannya dalam transaksinya masing-masing. Baris
// `refunded` lama sebelum kolom ini ada di-backfill sebagai sudah terkredit
// di migrasi server/db.ts (tidak bisa dibedakan dari yang crash, dan
// mengkredit ulang semuanya akan menggandakan saldo mayoritas member).

import db from '../db.js'

/** Keadaan akhir satu panggilan refund — pemanggil yang mengklaim
 *  "saldo direfund" ke member WAJIB memeriksa ini, bukan mengasumsikan. */
export type AutoRefundStatus =
  /** Refund (atau rekonsiliasi kredit yang tertinggal) terjadi di panggilan ini. */
  | 'refunded'
  /** Usage sudah `refunded` DAN saldonya sudah terkredit sebelumnya. */
  | 'already_refunded'
  /** Usage tidak ditemukan di tabel itu. */
  | 'not_found'
  /** usageId / nama tabel tidak valid — tidak ada yang disentuh. */
  | 'invalid'

/** Hasil refund otomatis. */
export interface AutoRefundHasil {
  /** 1 hanya bila kredit/status refund terjadi di panggilan INI, 0 bila tidak. */
  refunded: number
  /** Nilai yang dikembalikan ke saldo/token member DI PANGGILAN INI
   *  (0 untuk usage gratis/paket dan untuk already_refunded/not_found). */
  amount: number
  status: AutoRefundStatus
  /** true bila panggilan ini merekonsiliasi usage `refunded` lama yang
   *  saldonya belum masuk (penanda kosong), bukan refund dari `used`. */
  reconciled?: boolean
}

const NAMA_TABEL_SAH = /^[a-z][a-z0-9_]*$/

/** Kolom penanda per tabel usage (di-cache; migrasi db.ts menambahkannya
 *  untuk semua tabel wallet yang dikenal). Tabel tanpa kolom itu tetap
 *  direfund atomik, hanya tanpa kemampuan rekonsiliasi. */
const kolomPenanda = new Map<string, boolean>()
function adaKolomPenanda(usageTable: string): boolean {
  const cached = kolomPenanda.get(usageTable)
  if (cached !== undefined) return cached
  let ada = false
  try {
    const kolom = db.prepare(`PRAGMA table_info(${usageTable})`).all() as { name: string }[]
    ada = kolom.some((c) => c.name === 'refund_credited_at')
  } catch {
    ada = false
  }
  kolomPenanda.set(usageTable, ada)
  return ada
}

interface BarisUsageRefund {
  id: number
  user_id: number
  cost: number
  status: string
  refund_credited_at: string | null
  premium_credit?: number
}

/** Kembalikan saldo/token untuk satu usage; aman dipanggil berkali-kali.
 *  Status + saldo + penanda berubah dalam satu transaksi (BEGIN IMMEDIATE
 *  supaya proses server/worker yang bersamaan tidak saling mendahului). */
export function autoRefundUsage(
  usageTable: string,
  balanceTable: string,
  usageId: number | null | undefined,
): AutoRefundHasil {
  if (!usageId || !Number.isFinite(usageId) || !Number.isInteger(usageId) || usageId <= 0) {
    return { refunded: 0, amount: 0, status: 'invalid' }
  }
  if (!NAMA_TABEL_SAH.test(usageTable) || !NAMA_TABEL_SAH.test(balanceTable)) {
    return { refunded: 0, amount: 0, status: 'invalid' }
  }
  const penanda = adaKolomPenanda(usageTable)
  // Usage NexaBot yang dibayar Premium Credit tidak boleh direkonsiliasi
  // sebagai Rupiah (kreditnya kembali ke lot lewat refundNexabotUsageId).
  const kolomPremium = usageTable === 'nexabot_usage' ? ', premium_credit' : ''

  const jalankan = db.transaction((): AutoRefundHasil => {
    const baca = () =>
      db
        .prepare(
          `SELECT id, user_id, cost, status${penanda ? ', refund_credited_at' : ', NULL AS refund_credited_at'}${kolomPremium} FROM ${usageTable} WHERE id = ?`,
        )
        .get(usageId) as BarisUsageRefund | undefined

    const kreditSaldo = (usage: BarisUsageRefund) => {
      if (!(usage.cost > 0)) return
      // Upsert: baris saldo yang hilang tidak boleh membuat kredit lenyap
      // diam-diam (UPDATE lama changes=0 tanpa jejak).
      db.prepare(
        `INSERT INTO ${balanceTable} (user_id, balance, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = CURRENT_TIMESTAMP`,
      ).run(usage.user_id, usage.cost)
    }

    const usage = baca()
    if (!usage) return { refunded: 0, amount: 0, status: 'not_found' }

    if (usage.status === 'refunded') {
      if (!penanda || usage.refund_credited_at) {
        return { refunded: 0, amount: 0, status: 'already_refunded' }
      }
      if (Number(usage.premium_credit || 0) > 0) {
        // Refund Premium Credit yang tertinggal bukan urusan Rupiah di sini;
        // jangan menggandakan kompensasi. Penanda dibiarkan kosong supaya
        // terlihat di audit, bukan ditutup diam-diam.
        console.warn(
          `[auto-refund] ${usageTable}#${usage.id} refunded tanpa penanda tetapi dibayar Premium Credit — rekonsiliasi Rupiah dilewati`,
        )
        return { refunded: 0, amount: 0, status: 'already_refunded' }
      }
      // Rekonsiliasi: status sudah refunded tetapi saldo belum masuk.
      // Klaim penanda dulu (kondisional) supaya tepat satu proses mengkredit.
      const klaim = db
        .prepare(
          `UPDATE ${usageTable} SET refund_credited_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'refunded' AND refund_credited_at IS NULL`,
        )
        .run(usage.id)
      if ((klaim.changes ?? 0) === 0) return { refunded: 0, amount: 0, status: 'already_refunded' }
      kreditSaldo(usage)
      return { refunded: 1, amount: Math.max(0, usage.cost), status: 'refunded', reconciled: true }
    }

    if (usage.status !== 'used') return { refunded: 0, amount: 0, status: 'not_found' }

    const res = db
      .prepare(
        `UPDATE ${usageTable} SET status = 'refunded'${penanda ? ', refund_credited_at = CURRENT_TIMESTAMP' : ''}
          WHERE id = ? AND status = 'used'`,
      )
      .run(usage.id)
    if ((res.changes ?? 0) === 0) {
      // Proses lain memenangkan refund di antara baca dan tulis.
      const kini = baca()
      return kini
        ? { refunded: 0, amount: 0, status: 'already_refunded' }
        : { refunded: 0, amount: 0, status: 'not_found' }
    }
    kreditSaldo(usage)
    return { refunded: 1, amount: Math.max(0, usage.cost), status: 'refunded' }
  })
  return jalankan.immediate()
}

/** Refund untuk wallet provider (ARKX SV labs/ARKX PSbot/RunningHub) lewat spek provider. */
export function autoRefundProviderUsage(
  spec: { usageTable: string; balanceTable: string },
  usageId: number | null | undefined,
): AutoRefundHasil {
  return autoRefundUsage(spec.usageTable, spec.balanceTable, usageId)
}
