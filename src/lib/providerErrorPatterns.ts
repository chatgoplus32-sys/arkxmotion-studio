// ─── Predikat error provider (murni, tanpa dependensi) ─────────────────────
//
// Dipindah ke sini dari lib/roboneo.ts dan lib/nexabot.ts supaya modul yang
// hanya butuh klasifikasi error (mis. tokenRotation, backgroundPolling) tidak
// ikut menarik seluruh klien provider ke bundle awal. Semua fungsi di sini
// murni regex/pencocokan string — tidak ada fetch, tidak ada import provider.
//
// Fungsi-fungsi ini tetap di-re-export dari lib/roboneo.ts dan lib/nexabot.ts,
// jadi import lama (`from '@/lib/roboneo'`) tetap jalan tanpa perubahan.

export function isRoboneoSafetyError(msg: string): boolean {
  return /safety review|risk control|risk con|content review|moderation|原图审核不过|审核不通过|审核不过|code["'=:\s]+10025|error_code["'=:\s]+10025/i.test(msg)
}

export function isRoboneoCredentialError(msg: string): boolean {
  return !isRoboneoSafetyError(msg) && /token error|invalid token|access-token.*(?:expired|invalid)|auth(?:entication)? failed|please log in|not logged in|unauth(?:orized)?|\b401\b|\b403\b/i.test(msg)
}

export function isRoboneoBalanceError(msg: string): boolean {
  return !isRoboneoSafetyError(msg) && /insufficient|credit\/quota habis|credit.*(?:empty|exhausted|habis)|balance.*(?:low|empty|insufficient|habis)|tidak cukup|tidak mencukupi|saldo.*kurang|kurang.*saldo|CHARGE_FAILED|charge.?failed|payment.?required|余额不足|余额不够|积分不足|账户余额|欠费/i.test(msg)
}

export function isRoboneoTokenError(msg: string): boolean {
  return isRoboneoCredentialError(msg) || isRoboneoBalanceError(msg)
}

export function isRoboneoRotatableError(msg: string): boolean {
  return isRoboneoCredentialError(msg) || isRoboneoBalanceError(msg)
}

export function isRoboneoBusyError(msg: string): boolean {
  return /busy|sibuk|try again|later|overload|capacity|queue|系统繁忙|请稍后|拥挤/i.test(msg)
}

/**
 * Apakah kegagalan ini alasan untuk mencoba kunci ARKX Nxbot berikutnya?
 *
 * Dipakai tokenRotation. Dua kelas error dikecualikan karena kuncinya terbukti
 * sehat: hasil yang gagal diunduh/simpan (job-nya sudah selesai dengan kunci
 * itu) dan sesi APP yang kedaluwarsa di tengah job. Merotasi keduanya berarti
 * mengirim job baru di atas job yang sudah dibayar — kredit terpotong dua kali
 * dan videonya ditinggalkan.
 */
export function isNexabotRotatableError(error: unknown): boolean {
  const name = (error as any)?.name
  if (name === 'NexabotResultError' || name === 'NexabotAppSessionError') return false
  return /unauthorized|forbidden|invalid.*key|key.*invalid|expired|401|403|api.*key|cookie|session|kedaluwarsa|login|bukan JSON/i.test(
    String((error as any)?.message || error),
  )
}

/**
 * True bila error menunjukkan kredit Kie AI habis (402 / "insufficient" /
 * "credits insufficient") — BUKAN auth ditolak. Dipakai untuk memutuskan
 * fallback otomatis ke token pool server: kunci member yang dicabut
 * (401/403 / key invalid / expired) TIDAK boleh menguras pool.
 *
 * Dipakai submitKieImageTask (Edit Image, PR #93) dan withTokenRotation
 * (Motion Control + Suno, fallback pool setelah semua kunci member gagal).
 * Juga mengenali pesan lokal: "Kunci X kredit N < M" (precheck rotasi
 * melewati kunci yang saldonya kurang) dan "Saldo Kie AI tidak cukup".
 */
export function isKieCreditError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (/\b401\b|\b403\b|unauthorized|forbidden|invalid\s*(api\s*)?key|api\s*key.*invalid|expired/i.test(msg)) return false
  return /\b402\b|insufficient|not enough|credits?|kredit|balance|saldo|quota|top.?up/i.test(msg)
}

/**
 * Task Kie belum dikenal upstream saat polling — pesan Kie sendiri
 * "recordInfo is null" (record belum tertulis sesaat setelah createTask,
 * atau task dibuat di bawah kunci lain). Ini BUKAN kegagalan definitif:
 * polling awal boleh menunggu sebentar sebelum menyerah. Dipakai
 * pollKieImageTask (Edit Image), pollEmixKieTask (Motion) dan
 * pollSunoMusic (Suno). Live 2026-12-09: Edit Image gagal instan dengan
 * "recordInfo is null" karena poll memakai kunci member sementara task
 * dibuat lewat token pool server.
 */
export function isKieRecordNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /recordInfo is null|record.*not found|task.*(tidak|not).*ditemukan|task not found|\b422\b/i.test(msg)
}
