/**
 * Log kondisi "stok" ARKX Nxbot untuk operator.
 *
 * Tujuannya satu: saat generate gagal karena stok akun/kredit kosong, log
 * langsung menyebutnya ("sedang refill") bukan hanya error upstream mentah.
 * Semua log di-throttle per kunci supaya satu kondisi tidak membanjiri log
 * setiap request.
 */

const LOG_INTERVAL_MS = 5 * 60 * 1000
const terakhir = new Map<string, number>()

/** true bila pesan benar-benar dicetak (belum ada log serupa <5 menit). */
export function logNexabotStok(kunci: string, pesan: string, now = Date.now()): boolean {
  const prev = terakhir.get(kunci) ?? 0
  if (now - prev < LOG_INTERVAL_MS) return false
  terakhir.set(kunci, now)
  console.warn(`[nexabot] ${pesan}`)
  return true
}

/** Stok akun/kunci/sesi kosong: tidak ada kredensial server yang bisa dipakai. */
export function logNexabotAkunKosong(cookieOnly: boolean, now = Date.now()): boolean {
  return logNexabotStok(
    'akun-kosong',
    `${cookieOnly ? 'stok sesi cookie' : 'stok akun/kunci'} ARKX Nxbot kosong — sedang refill? ` +
      `Tambahkan akun, kunci, atau sesi di Admin → ARKX Nxbot.`,
    now,
  )
}

/** Semua lane akun sedang menjalankan job lain: kapasitas penuh, bukan error. */
export function logNexabotSemuaSibuk(jumlahAkun: number, now = Date.now()): boolean {
  return logNexabotStok(
    'semua-sibuk',
    `semua ${jumlahAkun} jalur akun ARKX Nxbot sibuk — submit ditahan, menunggu slot kosong`,
    now,
  )
}

/** Kredit/kuota salah satu akun habis menurut respons upstream. */
export function logNexabotKreditKosong(label: string, detail: string, now = Date.now()): boolean {
  return logNexabotStok(
    `kredit:${label}`,
    `stok kredit akun "${label}" kosong/tidak cukup — sedang refill? ` +
      `Top up akun ARKX Nxbot lalu jalankan lagi. Detail: ${String(detail).slice(0, 160)}`,
    now,
  )
}

/**
 * Apakah teks upstream berarti kredit/kuota habis? Sengaja sempit: hanya
 * frasa tagihan yang jelas, supaya rate limit atau kunci salah tidak
 * dilaporkan sebagai "stok kosong".
 */
export function isNexabotStockEmptyText(text: string): boolean {
  const t = String(text || '')
  return /insufficient|not\s+enough|no\s+credit|credits?\s*(?:exhausted|habis)|quota[^.]{0,40}(?:exhausted|exceeded|habis)|server\s+quota|saldo\s*(?:tidak cukup|habis)|kredit\s*(?:tidak cukup|habis)|402/i.test(t)
}
