import { Router, Response } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { z } from 'zod'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { sendEmail, appUrl, allowDevMailLink } from '../mailer.js'
import { findAddonProvisioning } from '../lib/effectiveWallet.js'
import { validateInitData } from '../lib/telegramAuth.js'
import { resolveArkxClientIp, checkArkxRateLimit } from '../lib/arkxApi.js'
import { assignReferralCode, resolveReferralCode } from '../lib/affiliate.js'
import { classifyNewUser, getLicenseState } from '../lib/license.js'
import {
  hashRefreshToken,
  isLegacyRefreshPayload,
  matchRefreshToken,
  refreshGraceUntil,
} from '../lib/refreshToken.js'
const ADMIN_WHATSAPP = '6285156207924'
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const adminWhatsappLink = (message: string) =>
  `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`

const RegisterSchema = z.object({ email: z.string().email().max(254), password: z.string().min(8).max(128), name: z.string().min(1).max(80).trim(), referral_code: z.string().max(32).optional() })
const LoginSchema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) })

const router = Router()
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET env var is required')
  return secret
}
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET || '') + '-refresh'
const ACCESS_EXPIRES = '24h'
const REFRESH_EXPIRES = '90d'

function signAccessToken(user: { id: number; email: string; role: string }) {
  return jwt.sign({ id: user.id, email: user.email, role: user.role, kind: 'access' }, getJwtSecret(), { expiresIn: ACCESS_EXPIRES, algorithm: 'HS256' })
}
function signRefreshToken(user: { id: number; email: string; role: string }) {
  // `jti` acak wajib ada: tanpa itu dua token untuk user yang sama di detik
  // yang sama identik, sehingga "rotasi" tidak benar-benar mengganti token.
  // Token legacy tanpa jti tetap diterima (dual-read + grace lebih panjang,
  // lihat server/lib/refreshToken.ts).
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, kind: 'refresh' },
    REFRESH_SECRET,
    { expiresIn: REFRESH_EXPIRES, algorithm: 'HS256', jwtid: crypto.randomUUID() },
  )
}

function refreshCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 90 * 24 * 60 * 60 * 1000,
  }
}

/**
 * Simpan sesi refresh baru: hanya hash-nya yang masuk DB, plaintext legacy
 * selalu dikosongkan. `prev` diisi hanya saat rotasi (token lama masuk masa
 * grace); login baru mengosongkannya supaya token sesi sebelumnya — termasuk
 * yang masih dalam grace — benar-benar mati.
 */
function storeRefreshSession(
  userId: number,
  refreshToken: string,
  prev: { hash: string; expiresIso: string } | null,
  // Login menyentuh updated_at (perilaku lama); rotasi tiap ~15 menit tidak,
  // supaya updated_at tidak berubah hanya karena sesi diperpanjang.
  touchUpdatedAt = false,
) {
  const refreshExpires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()
  db.prepare(
    `UPDATE users SET refresh_token = NULL, refresh_token_hash = ?, refresh_expires = ?, refresh_prev_hash = ?, refresh_prev_expires = ?${touchUpdatedAt ? ', updated_at = CURRENT_TIMESTAMP' : ''} WHERE id = ?`,
  ).run(hashRefreshToken(refreshToken), refreshExpires, prev?.hash ?? null, prev?.expiresIso ?? null, userId)
}

/** Cabut sesi refresh sepenuhnya (logout/ganti/reset password). */
const REVOKE_REFRESH_SQL =
  'refresh_token = NULL, refresh_token_hash = NULL, refresh_expires = NULL, refresh_prev_hash = NULL, refresh_prev_expires = NULL'

interface UserRow {
  id: number
  email: string
  password: string
  name: string
  role: string
  approved: number
  email_verified?: number
  email_verify_token?: string | null
  email_verify_expires?: string | null
  reset_token?: string | null
  reset_expires?: string | null
  created_at: string
  updated_at: string
}

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

/** Status lisensi untuk klien — aditif, tidak mengubah field lama. */
function licensePayloadForUser(userId: number, role: string) {
  if (role === 'admin') return { kind: 'EXISTING', status: 'EXISTING', isActive: true, periodEnd: null }
  const s = getLicenseState(userId)
  return { kind: s.kind, status: s.status, isActive: s.isActive, periodEnd: s.periodEnd }
}

/**
 * Satu sumber kebenaran untuk alamat email. SQLite `=` bersifat case-sensitive,
 * jadi akun yang daftar dengan `Nama@Email.com` tidak pernah cocok dengan
 * pencarian huruf kecil di login/status/lupa password. Semua jalur auth wajib
 * memakai helper ini — baik saat menulis maupun saat mencari.
 */
function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

function findUserByEmail(email: string): UserRow | undefined {
  const normalized = normalizeEmail(email)
  const exact = db.prepare('SELECT * FROM users WHERE email = ?').get(normalized) as UserRow | undefined
  if (exact) return exact
  // Akun lama yang tersimpan sebelum normalisasi tetap bisa login.
  return db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(normalized) as UserRow | undefined
}

/** Perbaiki baris lama setelah login berhasil (abaikan kalau bentrok UNIQUE). */
function normalizeStoredEmail(user: UserRow): void {
  const normalized = normalizeEmail(user.email)
  if (normalized === user.email) return
  const clash = db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').get(normalized, user.id)
  if (clash) return
  db.prepare('UPDATE users SET email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(normalized, user.id)
  user.email = normalized
}

/** Kirim email verifikasi; kembalikan link bila email tidak terkirim (mode dev). */
export async function sendVerificationEmail(user: { id: number; email: string; name: string }): Promise<string | null> {
  const token = generateToken()
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() // 24 jam
  db.prepare(
    'UPDATE users SET email_verify_token = ?, email_verify_expires = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  ).run(token, expires, user.id)

  const link = `${appUrl()}/api/auth/verify-email?token=${token}`
  const { sent } = await sendEmail({
    to: user.email,
    subject: 'Verifikasi Email — ARKXMotion Studio',
    text: `Halo ${user.name},\n\nKlik link berikut untuk memverifikasi email kamu:\n${link}\n\nLink berlaku 24 jam.\n— ARKXMotion Studio`,
    html: `<p>Halo <b>${escapeHtml(user.name)}</b>,</p><p>Klik tombol di bawah untuk memverifikasi email kamu:</p><p><a href="${link}" style="background:#E5A93B;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Verifikasi Email</a></p><p>Atau buka link ini: <a href="${link}">${link}</a></p><p>Link berlaku 24 jam.</p>`,
  })
  return sent ? null : link
}

/** Kirim email reset password; kembalikan status kirim + link (link hanya untuk mode dev). */
async function sendResetEmail(user: UserRow): Promise<{ sent: boolean; devLink: string | null }> {
  const token = generateToken()
  const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString() // 15 menit
  db.prepare(
    'UPDATE users SET reset_token = ?, reset_expires = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  ).run(token, expires, user.id)

  const link = `${appUrl()}/reset-password?token=${token}`
  const { sent } = await sendEmail({
    to: user.email,
    subject: 'Reset Password — ARKXMotion Studio',
    text: `Halo ${user.name},\n\nKlik link berikut untuk mereset password kamu:\n${link}\n\nLink berlaku 15 menit.\n— ARKXMotion Studio`,
    html: `<p>Halo <b>${escapeHtml(user.name)}</b>,</p><p>Klik tombol di bawah untuk mereset password kamu:</p><p><a href="${link}" style="background:#E5A93B;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Reset Password</a></p><p>Atau buka link ini: <a href="${link}">${link}</a></p><p>Link berlaku 15 menit.</p>`,
  })
  return { sent, devLink: sent ? null : link }
}

/** Link dev hanya boleh keluar di lingkungan lokal (lihat allowDevMailLink). */
function devLinkOrNull(link: string | null): string | null {
  return link && allowDevMailLink() ? link : null
}

const REGISTER_LIMIT_PER_HOUR = 5

// P0-8: JANGAN ambil entri pertama X-Forwarded-For — itu bisa dipalsukan
// klien dan membuat rate limit login/register tidak pernah kena.
// Tanpa trust proxy, alamat socket adalah satu-satunya sumber tepercaya.
// XFF hanya dipakai (entri TERAKHIR, yang ditambahkan nginx lokal) bila
// socket loopback/private — pola yang sama dengan clientIp portal
// (server/routes/arkxApi.ts) via resolveArkxClientIp.
function clientIp(req: any): string {
  const remote = req.socket?.remoteAddress || req.connection?.remoteAddress || ''
  return resolveArkxClientIp(remote, req.headers?.['x-forwarded-for'])
}

router.post('/register', async (req, res: Response) => {
  try {
    const parsed = RegisterSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message })
    const { password, name, referral_code } = parsed.data
    const email = normalizeEmail(parsed.data.email)

    // Anti-spam: maks 5 percobaan daftar per jam per IP
    const ip = clientIp(req)
    db.prepare("DELETE FROM register_attempts WHERE created_at < datetime('now', '-1 hour')").run()
    const attemptRow = db.prepare(
      "SELECT COUNT(*) AS c FROM register_attempts WHERE ip = ? AND created_at >= datetime('now', '-1 hour')"
    ).get(ip) as { c: number }
    if (attemptRow.c >= REGISTER_LIMIT_PER_HOUR) {
      return res.status(429).json({
        error: `Terlalu banyak percobaan daftar dari IP ini (maks ${REGISTER_LIMIT_PER_HOUR}/jam). Coba lagi nanti.`,
      })
    }
    db.prepare('INSERT INTO register_attempts (ip) VALUES (?)').run(ip)

    if (!email || !password || !name) {
      return res.status(400).json({ error: 'Email, password, and name are required' })
    }

    const existingUser = findUserByEmail(email)
    if (existingUser) {
      return res.status(409).json({ error: 'Email already registered' })
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    // Add-on Akun: email yang diserahkan admin (add-on approved & masih
    // aktif) otomatis jadi akun Pro tanpa biaya join, dan ditautkan ke akun
    // utama yang membayar add-on. Mode saldo default: ikut akun utama.
    const provisioning = findAddonProvisioning(email)
    if (provisioning) {
      const result = db.prepare(
        "INSERT INTO users (email, password, name, role, approved, email_verified, plan, pro_since) VALUES (?, ?, ?, 'user', 1, 1, 'pro', CURRENT_TIMESTAMP)"
      ).run(email, hashedPassword, name)
      const addonUserId = Number(result.lastInsertRowid)
      db.prepare(
        "INSERT INTO account_addon_links (addon_user_id, owner_user_id, saldo_source) VALUES (?, ?, 'parent')"
      ).run(addonUserId, provisioning.ownerId)
      db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run(
        'Akun Add-on Tertaut',
        `Akun ${email} terdaftar sebagai akun add-on dan tertaut ke akun utama kamu. Atur mode saldonya di menu Add-on Akun.`,
        provisioning.ownerId,
      )
      db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'info', 'admins')").run(
        'Akun Add-on Terdaftar',
        `${name} (${email}) terdaftar sebagai akun add-on tertaut ke user #${provisioning.ownerId}.`,
      )
      return res.status(201).json({
        message: 'Akun add-on berhasil dibuat & ditautkan ke akun utama. Kamu bisa langsung login.',
        needsApproval: false,
        addonLinked: true,
        user: {
          id: addonUserId,
          email,
          name,
          role: 'user',
          approved: true,
          plan: 'pro',
        },
      })
    }

    const paymentToken = generateToken()
    // Kode afiliasi yang tidak dikenal/sudah tidak ada diabaikan — jangan sampai
    // membuat pendaftaran gagal gara-gara URL referral basi.
    const referredBy = resolveReferralCode(referral_code)

    const result = db.prepare(
      'INSERT INTO users (email, password, name, role, approved, email_verified, payment_token, referred_by) VALUES (?, ?, ?, ?, 0, 1, ?, ?)'
    ).run(email, hashedPassword, name, 'user', paymentToken, referredBy)

    // License System V1: registrasi normal SETELAH modul aktif = member baru
    // MONTHLY_LICENSE (PENDING_PAYMENT). Akun existing tidak punya baris ini
    // dan selalu diperlakukan EXISTING oleh guard. Jalur add-on di atas
    // sengaja TIDAK diklasifikasikan (bagian sistem existing). Kegagalan
    // klasifikasi tidak boleh menggagalkan registrasi yang sudah berhasil.
    try { classifyNewUser(Number(result.lastInsertRowid)) } catch (e) { console.warn('[license] klasifikasi member baru gagal:', e) }

    try { assignReferralCode(Number(result.lastInsertRowid)) } catch (e) { console.warn('[affiliate] kode referral gagal:', e) }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid) as UserRow

    res.status(201).json({
      message: 'Registration successful. Waiting for admin approval.',
      needsApproval: true,
      paymentToken,
      user: {
        id: user.id,
        email,
        name,
        role: 'user',
        approved: false
      }
    })
  } catch (error) {
    console.error('Register error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

const LOGIN_LIMIT = 5
const LOGIN_WINDOW_MIN = 15

router.post('/login', async (req, res: Response) => {
  try {
    const parsed = LoginSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message })
    const { email, password } = parsed.data

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' })
    }

    const ip = clientIp(req)
    const emailNorm = normalizeEmail(email)
    db.prepare("DELETE FROM login_attempts WHERE created_at < datetime('now', '-15 minutes')").run()
    const failRow = db.prepare(
      "SELECT COUNT(*) AS c FROM login_attempts WHERE ip = ? AND email = ? AND created_at >= datetime('now', '-15 minutes')"
    ).get(ip, emailNorm) as { c: number }
    const ipFail = db.prepare(
      "SELECT COUNT(*) AS c FROM login_attempts WHERE ip = ? AND created_at >= datetime('now', '-15 minutes')"
    ).get(ip) as { c: number }
    const emailFail = db.prepare(
      "SELECT COUNT(*) AS c FROM login_attempts WHERE email = ? AND created_at >= datetime('now', '-15 minutes')"
    ).get(emailNorm) as { c: number }
    if (failRow.c >= LOGIN_LIMIT || ipFail.c >= 30 || emailFail.c >= 20) {
      return res.status(429).json({ error: `Terlalu banyak percobaan login (${LOGIN_LIMIT}/${LOGIN_WINDOW_MIN} menit). Coba lagi nanti.` })
    }

    const user = findUserByEmail(emailNorm)
    if (!user) {
      // Dummy bcrypt: timing sama dengan password salah (anti enumerasi).
      await bcrypt.compare(password, '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy')
      db.prepare('INSERT INTO login_attempts (ip, email) VALUES (?, ?)').run(ip, emailNorm)
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    const validPassword = await bcrypt.compare(password, user.password)
    if (!validPassword) {
      db.prepare('INSERT INTO login_attempts (ip, email) VALUES (?, ?)').run(ip, emailNorm)
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    if (user.role !== 'admin' && !user.approved) {
      return res.status(403).json({ error: 'Your account is pending admin approval' })
    }

    // Akun lama dengan email berhuruf kapital ikut dinormalisasi supaya reset
    // password dan cek status juga bekerja setelah login pertama ini.
    normalizeStoredEmail(user)

    // Audit login sukses + alert admin bila mencurigakan (keputusan pemilik:
    // tanpa batas perangkat). Mencurigakan = >=5 IP berbeda atau >=10 login
    // dalam 24 jam. Alert didedupe 24 jam per member.
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS login_success (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
        ip TEXT, user_agent TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`)
      db.prepare('INSERT INTO login_success (user_id, ip, user_agent) VALUES (?, ?, ?)')
        .run(user.id, ip, String(req.headers['user-agent'] || '').slice(0, 300))
      db.prepare("DELETE FROM login_success WHERE created_at < datetime('now', '-30 day')").run()
      const stat = db.prepare(
        `SELECT COUNT(*) AS login24, COUNT(DISTINCT ip) AS ip24 FROM login_success
         WHERE user_id = ? AND created_at >= datetime('now', '-1 day')`,
      ).get(user.id) as { login24: number; ip24: number }
      if (user.role !== 'admin' && (stat.ip24 >= 5 || stat.login24 >= 10)) {
        const sudah = db.prepare(
          `SELECT id FROM notifications WHERE target = 'admins' AND title = 'Login mencurigakan'
             AND message LIKE ? AND created_at >= datetime('now', '-1 day') LIMIT 1`,
        ).get(`%${user.email}%`)
        if (!sudah) {
          db.prepare(
            `INSERT INTO notifications (title, message, type, target) VALUES ('Login mencurigakan', ?, 'info', 'admins')`,
          ).run(`Member ${user.email}: ${stat.login24} login dari ${stat.ip24} IP berbeda dalam 24 jam. Cek kemungkinan account sharing.`)
        }
      }
    } catch { /* audit tidak boleh menggagalkan login */ }

    const token = signAccessToken(user as any)
    const refreshToken = signRefreshToken(user as any)
    storeRefreshSession(user.id, refreshToken, null, true)
    // Cookie httpOnly untuk gerbang halaman studio (browser tidak mengirim Bearer saat navigasi).
    res.cookie('arkx_session', refreshToken, refreshCookieOptions())

    res.json({
      token,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        approved: !!user.approved,
        plan: user.role === 'admin' ? 'pro' : ((user as any).plan || 'free'),
        proSince: (user as any).pro_since ?? null,
        license: licensePayloadForUser(user.id, user.role),
      }
    })
  } catch (error) {
    console.error('Login error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Login Telegram Mini App ─────────────────────────────────────────────
// Hanya akun yang chat id Telegram-nya SUDAH tertaut. Tidak pernah membuat
// akun baru dari Telegram (keputusan keamanan pemilik project).
router.post('/telegram', (req, res: Response) => {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || ''
    if (!botToken) return res.status(503).json({ error: 'Login Telegram belum dikonfigurasi di server' })

    const initData = String((req.body as any)?.initData || '')
    const valid = validateInitData(initData, botToken)
    if (valid.ok === false) return res.status(401).json({ error: 'Data Telegram tidak sah atau sudah kedaluwarsa' })

    const user = db.prepare('SELECT * FROM users WHERE telegram_user_id = ?').get(valid.user.id) as UserRow | undefined
    if (!user) {
      return res.status(401).json({ error: 'Akun Telegram ini belum tertaut. Login dengan email, lalu hubungkan Telegram di pengaturan akun.' })
    }
    if (user.role !== 'admin' && !user.approved) {
      return res.status(403).json({ error: 'Your account is pending admin approval' })
    }

    const token = signAccessToken(user as any)
    const refreshToken = signRefreshToken(user as any)
    storeRefreshSession(user.id, refreshToken, null, true)
    res.cookie('arkx_session', refreshToken, refreshCookieOptions())
    res.json({
      token,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        approved: !!user.approved,
        plan: user.role === 'admin' ? 'pro' : ((user as any).plan || 'free'),
        proSince: (user as any).pro_since ?? null,
      },
    })
  } catch (error) {
    console.error('Telegram login error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Tautkan Telegram ke akun yang sedang login (sekali per chat id).
router.post('/telegram/link', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || ''
    if (!botToken) return res.status(503).json({ error: 'Login Telegram belum dikonfigurasi di server' })
    const valid = validateInitData(String((req.body as any)?.initData || ''), botToken)
    if (valid.ok === false) return res.status(401).json({ error: 'Data Telegram tidak sah atau sudah kedaluwarsa' })

    const userId = req.user!.id
    const existing = db.prepare('SELECT id FROM users WHERE telegram_user_id = ? AND id <> ?').get(valid.user.id, userId) as { id: number } | undefined
    if (existing) return res.status(409).json({ error: 'Akun Telegram ini sudah tertaut ke akun ARKX lain' })
    db.prepare('UPDATE users SET telegram_user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(valid.user.id, userId)
    res.json({ ok: true })
  } catch (error) {
    console.error('Telegram link error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/refresh', (req, res: Response) => {
  try {
    const { refreshToken } = req.body || {}
    if (!refreshToken || typeof refreshToken !== 'string') return res.status(400).json({ error: 'Refresh token required' })
    let payload: any
    try { payload = jwt.verify(refreshToken, REFRESH_SECRET, { algorithms: ['HS256'] }) as any } catch { return res.status(401).json({ error: 'Refresh token invalid or expired' }) }
    if (payload.kind !== 'refresh') return res.status(401).json({ error: 'Invalid refresh token' })
    const row = db.prepare(
      'SELECT id, email, role, approved, refresh_token, refresh_token_hash, refresh_expires, refresh_prev_hash, refresh_prev_expires FROM users WHERE id = ?',
    ).get(payload.id) as any
    // Dual-read: hash current, plaintext legacy yang belum termigrasi, atau
    // token sebelumnya yang masih dalam masa grace rotasi.
    const match = matchRefreshToken(row, refreshToken)
    if (!row || match === 'none') return res.status(401).json({ error: 'Refresh token mismatch' })
    if (match === 'current' && row.refresh_expires && new Date(row.refresh_expires).getTime() < Date.now()) {
      return res.status(401).json({ error: 'Refresh token expired' })
    }
    if (row.role !== 'admin' && !row.approved) return res.status(403).json({ error: 'Your account is pending admin approval' })
    const token = signAccessToken({ id: row.id, email: row.email, role: row.role })

    // Token baru (punya jti) yang disajikan dari masa grace: ini tab/retry
    // yang kalah balapan rotasi — token current yang sah sudah dipegang
    // klien (localStorage bersama antar-tab). Jangan rotasi lagi (itu akan
    // membatalkan token current yang baru disimpan tab lain) dan jangan
    // kirim refreshToken: mengembalikan token lama ini akan menimpa token
    // current di penyimpanan klien. Cukup beri access token baru.
    if (match === 'prev' && !isLegacyRefreshPayload(payload)) {
      return res.json({ token })
    }

    // Rotasi: terbitkan refresh token baru, token yang disajikan masuk masa
    // grace sebagai prev. Untuk token legacy yang disajikan dari grace,
    // batas grace TIDAK diperpanjang — prev tetap token legacy yang sama
    // dengan batas semula, tapi klien (yang mungkin sudah versi baru dan
    // belum pernah menerima token hasil rotasi pertama) menerima token
    // current yang baru di respons ini.
    const nextRefreshToken = signRefreshToken({ id: row.id, email: row.email, role: row.role })
    const prevExpiresIso = match === 'prev'
      ? row.refresh_prev_expires
      : new Date(refreshGraceUntil(payload)).toISOString()
    storeRefreshSession(row.id, nextRefreshToken, {
      hash: hashRefreshToken(refreshToken),
      expiresIso: prevExpiresIso,
    })
    // Cookie sesi ikut berganti ke token hasil rotasi (umur sama, 7 hari).
    res.cookie('arkx_session', nextRefreshToken, refreshCookieOptions())
    res.json({ token, refreshToken: nextRefreshToken })
  } catch (error) {
    console.error('Refresh error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/logout', (req, res: Response) => {
  try {
    const auth = req.headers.authorization
    const tok = auth?.split(' ')[1]
    if (tok) {
      try {
        const p = jwt.verify(tok, getJwtSecret()) as any
        db.prepare(`UPDATE users SET ${REVOKE_REFRESH_SQL} WHERE id = ?`).run(p.id)
      } catch (e) { console.warn('[auth] Logout: invalid access token:', e.message) }
    }
    const { refreshToken } = (req.body as any) || {}
    if (refreshToken) {
      try {
        const p2 = jwt.verify(refreshToken, REFRESH_SECRET, { algorithms: ['HS256'] }) as any
        db.prepare(`UPDATE users SET ${REVOKE_REFRESH_SQL} WHERE id = ?`).run(p2.id)
      } catch (e) { console.warn('[auth] Logout: invalid refresh token:', e.message) }
    }
  } catch (e) { console.warn('[auth] Logout error:', e) }
  res.clearCookie('arkx_session', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' })
  res.json({ message: 'Logged out successfully' })
})

router.get('/me', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const user = db.prepare('SELECT id, email, name, role, approved, plan, pro_since, created_at FROM users WHERE id = ?').get(req.user!.id) as Omit<UserRow, 'password'> | undefined

    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    res.json({
      user: {
        ...user,
        approved: !!user.approved,
        plan: user.role === 'admin' ? 'pro' : ((user as any).plan || 'free'),
        proSince: (user as any).pro_since ?? null,
        license: licensePayloadForUser(user.id, user.role),
      },
    })
  } catch (error) {
    console.error('Get me error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Ganti password sendiri (butuh login) ──────────────────────────────
router.post('/change-password', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { old_password, new_password } = req.body || {}

    if (!old_password || !new_password) {
      return res.status(400).json({ error: 'Password lama dan baru harus diisi' })
    }
    if (String(new_password).length < 8 || String(new_password).length > 128 || String(old_password).length > 128) {
      return res.status(400).json({ error: 'Password baru minimal 8 dan maksimal 128 karakter' })
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as UserRow | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    const validPassword = await bcrypt.compare(old_password, user.password)
    if (!validPassword) {
      return res.status(401).json({ error: 'Password lama salah' })
    }

    const hashedPassword = await bcrypt.hash(String(new_password), 10)
    db.prepare(`UPDATE users SET password = ?, ${REVOKE_REFRESH_SQL}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(hashedPassword, user.id)
    res.clearCookie('arkx_session', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' })

    res.json({ message: 'Password berhasil diubah' })
  } catch (error) {
    console.error('Change password error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Status pendaftaran (tanpa login) ───────────────────────────────────
router.post('/status', async (req, res: Response) => {
  try {
    const { email, token: paymentToken } = req.body || {}
    if (!email) return res.status(400).json({ error: 'Email is required' })
    // Rate limit cek status per IP (anti enumerasi massal).
    const ipStatus = clientIp(req)
    if (!checkArkxRateLimit(`auth-status:${ipStatus}`, 30).ok) {
      return res.status(429).json({ error: 'Terlalu banyak permintaan, coba lagi sebentar lagi.' })
    }

    const user = findUserByEmail(email) as
      | { id: number; approved: number; email_verified?: number; role: string; plan?: string; payment_token?: string }
      | undefined
    // Detail pembayaran/QRIS hanya untuk pemegang paymentToken (diterbitkan
    // saat register); tanpa token hanya status kasar.
    const bolehDetail = !!user && typeof paymentToken === 'string' && paymentToken.length >= 32 &&
      !!user.payment_token && paymentToken === user.payment_token

    if (!user) return res.json({ found: false })

    // Info pembayaran member (terbaru) untuk ditampilkan di halaman status
    const payment = db.prepare(
      'SELECT amount, unique_code, amount_total, status, proof_note, admin_note, created_at FROM membership_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1'
    ).get(user.id) as { amount: number; unique_code: number | null; amount_total: number | null; status: string; proof_note: string; admin_note: string; created_at: string } | undefined

    // License System V1 (aditif): member baru berklasifikasi MONTHLY_LICENSE
    // membayar lisensi, bukan fee join. Sertakan status + pembayaran lisensi
    // terakhir supaya halaman status bisa menampilkan QRIS yang benar.
    const licState = getLicenseState(user.id)
    const licPayment = licState.kind === 'MONTHLY_LICENSE'
      ? db.prepare(
          'SELECT id, channel, qris_payload, amount, unique_code, amount_total, status, created_at FROM license_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1',
        ).get(user.id) as
          | { id: number; channel: string; qris_payload: string; amount: number; unique_code: number | null; amount_total: number | null; status: string; created_at: string }
          | undefined
      : undefined
    const licCheckout = licPayment?.status === 'pending'
      ? db.prepare(
          "SELECT checkout_url, qris_image, expires_at FROM velianpay_payment WHERE ref_table = 'license_payments' AND ref_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1",
        ).get(licPayment.id) as { checkout_url?: string; qris_image?: string; expires_at?: string | null } | undefined
      : undefined

    res.json({
      found: true,
      approved: !!user.approved,
      emailVerified: !!user.email_verified,
      isAdmin: bolehDetail ? user.role === 'admin' : false,
      plan: user.role === 'admin' || user.plan === 'pro' ? 'pro' : 'free',
      payment: bolehDetail && payment
        ? {
            amount: payment.amount,
            uniqueCode: payment.unique_code,
            amountTotal: payment.amount_total,
            status: payment.status,
            proofNote: payment.proof_note,
            adminNote: payment.admin_note,
            createdAt: payment.created_at,
          }
        : null,
      licenseKind: licState.kind,
      licenseStatus: licState.status,
      licensePeriodEnd: licState.periodEnd,
      licensePayment: bolehDetail && licPayment
        ? {
            id: licPayment.id,
            channel: licPayment.channel || 'VELIANPAY',
            qrisPayload: licPayment.qris_payload || null,
            amount: licPayment.amount,
            uniqueCode: licPayment.unique_code,
            amountTotal: licPayment.amount_total,
            status: licPayment.status,
            createdAt: licPayment.created_at,
            checkoutUrl: licCheckout?.checkout_url || null,
            qrisImage: licCheckout?.qris_image || null,
            checkoutExpiresAt: licCheckout?.expires_at || null,
          }
        : null,
    })
  } catch (error) {
    console.error('Status error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Lupa password ──────────────────────────────────────────────────────
router.post('/forgot-password', async (req, res: Response) => {
  try {
    const { email } = req.body || {}
    if (!email) return res.status(400).json({ error: 'Email is required' })
    const emailNorm = normalizeEmail(email)
    if (!checkArkxRateLimit(`forgot:${clientIp(req)}:${emailNorm}`, 3).ok ||
        !checkArkxRateLimit(`forgot-email:${emailNorm}`, 3).ok) {
      return res.json({ ok: true })
    }
    const user = findUserByEmail(email)
    // Respons selalu sama agar email tidak bisa "ditebak" ada/tidak
    if (!user) return res.json({ ok: true, sent: true, supportLink: null })

    let sent = false
    let devLink: string | null = null
    try {
      const result = await sendResetEmail(user)
      sent = result.sent
      devLink = result.devLink
    } catch (err: any) {
      console.error('Send reset email error:', err.message)
    }

    const exposedDevLink = devLinkOrNull(devLink)
    // Kalau email gagal terkirim, berikan jalur bantuan nyata ke admin.
    // Link reset TIDAK pernah dikembalikan di produksi (lihat allowDevMailLink).
    const supportLink = adminWhatsappLink('Halo admin, saya belum menerima email reset password. Mohon bantu reset akun saya.')
    res.json({ ok: true, sent: true, supportLink, ...(exposedDevLink ? { devResetLink: exposedDevLink } : {}) })
  } catch (error) {
    console.error('Forgot password error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/reset-password', async (req, res: Response) => {
  try {
    const { token, password } = req.body
    if (!token || !password) {
      return res.status(400).json({ error: 'Token and password are required' })
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password minimal 8 dan maksimal 128 karakter' })
    }

    const user = db.prepare('SELECT * FROM users WHERE reset_token = ?').get(token) as UserRow | undefined
    if (!user) return res.status(400).json({ error: 'Token reset tidak valid' })

    const expires = user.reset_expires ? new Date(user.reset_expires).getTime() : 0
    if (Date.now() > expires) {
      return res.status(400).json({ error: 'Token reset sudah kedaluwarsa. Minta ulang link baru.' })
    }

    const hashedPassword = await bcrypt.hash(password, 10)
    db.prepare(
      `UPDATE users SET password = ?, reset_token = NULL, reset_expires = NULL, ${REVOKE_REFRESH_SQL}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(hashedPassword, user.id)
    res.clearCookie('arkx_session', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' })

    res.json({ ok: true, message: 'Password berhasil direset. Silakan login.' })
  } catch (error) {
    console.error('Reset password error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Verifikasi email (dari link di email) ──────────────────────────────
router.get('/verify-email', (req, res: Response) => {
  try {
    const token = String(req.query.token || '')
    if (!token) return res.redirect(`${appUrl()}/login?verified=0`)

    const user = db.prepare('SELECT * FROM users WHERE email_verify_token = ?').get(token) as UserRow | undefined
    if (!user) return res.redirect(`${appUrl()}/login?verified=0`)

    const expires = user.email_verify_expires ? new Date(user.email_verify_expires).getTime() : 0
    if (Date.now() > expires) {
      return res.redirect(`${appUrl()}/login?verified=0`)
    }

    db.prepare(
      'UPDATE users SET email_verified = 1, email_verify_token = NULL, email_verify_expires = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(user.id)

    res.redirect(`${appUrl()}/login?verified=1`)
  } catch (error) {
    console.error('Verify email error:', error)
    res.redirect(`${appUrl()}/login?verified=0`)
  }
})

export default router
