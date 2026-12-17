import crypto from 'node:crypto'

import db from '../db.js'

/**
 * Tanda sesi cookie server yang ditolak upstream (401/403).
 *
 * Cookie sesi Unlimited yang kedaluwarsa akan ditolak terus-menerus; tanpa
 * tanda ini, setiap submit menembak akun mati itu lebih dulu dan membayar
 * satu 401 sebelum pindah ke akun sehat. Akun yang ditolak ditandai 30
 * menit dan dilewati jalur submit/ketersediaan, lalu dicoba lagi sesudahnya
 * (admin mungkin sudah menempel cookie baru — cookie baru berarti sidik
 * jari baru, jadi tanda lama tidak ikut memblokirnya).
 *
 * Key memakai id akun + sidik jari cookie, TIDAK PERNAH cookie mentah:
 * nilai rahasia tidak boleh jadi key yang bisa ter-log. Tanda disimpan
 * in-memory saja — hilang saat restart proses, akun dicoba sekali lagi
 * lalu ditandai ulang bila masih ditolak. Admin dinotifikasi sekali per
 * episode (per akun+cookie) lewat tabel notifications target 'admins',
 * pola yang sama dengan nexabotSessionHealth.notifyAdminOnce.
 */

const TANDA_MS = 30 * 60_000

const tanda = new Map<string, number>()

function kunciTanda(accountId: string, secret: string): string {
  const sidik = crypto.createHash('sha256').update(`cookie\u0000${secret}`).digest('hex').slice(0, 12)
  return `${accountId}:${sidik}`
}

export function cookieSedangDitolak(accountId: string, secret: string): boolean {
  const key = kunciTanda(accountId, secret)
  const sampai = tanda.get(key)
  if (!sampai) return false
  if (Date.now() >= sampai) {
    tanda.delete(key)
    return false
  }
  return true
}

export function bersihkanTandaCookie(accountId: string, secret: string): void {
  tanda.delete(kunciTanda(accountId, secret))
}

function notifikasiAdminSekali(accountId: string, label: string, sidik: string): void {
  try {
    const existing = db.prepare(
      `SELECT id FROM notifications WHERE target = 'admins' AND title = ? AND message LIKE ? AND read = 0 LIMIT 1`,
    ).get('Sesi cookie ARKX Nxbot ditolak', `%${sidik}%`)
    if (existing) return
    db.prepare(
      `INSERT INTO notifications (title, message, type, target, link)
       VALUES (?, ?, 'warning', 'admins', ?)`,
    ).run(
      'Sesi cookie ARKX Nxbot ditolak',
      `Sesi cookie akun "${label}" (${accountId}, sidik ${sidik}) ditolak/kedaluwarsa di nexabot.id. Akun ini dilewati 30 menit untuk generate; login ulang di nexabot.id lalu perbarui cookie sesi di Admin agar akun ini dipakai lagi.`,
      '/admin',
    )
  } catch (e: any) {
    console.warn('[nexabot-cookie] notifikasi admin gagal:', e?.message || e)
  }
}

/**
 * Tandai cookie akun ini ditolak selama 30 menit + notifikasi admin sekali
 * per episode. Mengembalikan true bila ini episode baru.
 */
export function tandaiCookieDitolak(account: { id: string; label: string }, secret: string): boolean {
  const key = kunciTanda(account.id, secret)
  const sekarang = Date.now()
  const sampaiLama = tanda.get(key)
  const episodeBaru = !sampaiLama || sekarang >= sampaiLama
  tanda.set(key, sekarang + TANDA_MS)
  if (episodeBaru) {
    console.warn(`[nexabot-cookie] sesi akun "${account.label}" ditolak — dilewati 30 menit`)
    notifikasiAdminSekali(account.id, account.label, key.split(':')[1])
  }
  return episodeBaru
}

/** Hanya untuk test: kosongkan semua tanda. */
export function resetTandaCookieUntukTest(): void {
  tanda.clear()
}
