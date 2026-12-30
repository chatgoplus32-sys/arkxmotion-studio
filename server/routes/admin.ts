import { Router, Response } from 'express'
import bcrypt from 'bcryptjs'

import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { approveMembershipPaymentRow, approveProPaymentRow, approveAddonPaymentRow, sanitizeAddonAccounts } from '../lib/membershipActivation.js'
import { sendVerificationEmail } from './auth.js'
import { allowDevMailLink } from '../mailer.js'
import {
  getMembershipFee,
  setMembershipFee,
  getMembershipFeeOriginal,
  setMembershipFeeOriginal,
  getProFee,
  setProFee,
  getAddonFee,
  setAddonFee,
} from './membership.js'
import { getNexabotPricing, setNexabotPricing } from './nexabotWallet.js'
import { getNexabotSubmitQueueConfig, nexabotRealParallelism, setNexabotSubmitConcurrency, bulkConcurrencyEfektif, getNexabotBulkConcurrency, setNexabotBulkConcurrency } from '../lib/nexabotQueueSettings.js'
import {
  getAllProviderPricing,
  setProviderPricing,
  resetProviderPricing,
  PROVIDER_IDS,
  type ProviderId,
} from '../lib/providerPricing.js'
import {
  approveHeldUniverseAiPrice,
  getUniverseAiPriceSyncStatus,
  rejectHeldUniverseAiPrice,
  runUniverseAiPriceSync,
} from '../lib/universeaiPriceSync.js'
import { ensureClipperTables } from '../lib/clipperDb.js'
import { buildAdminFunnel, parseFunnelDays } from '../lib/adminFunnel.js'
import {
  MASTER_KEY_SETTING,
  checkMasterKey,
  looksLikeSessionCookie,
  masterKeyStatus,
} from '../lib/nexabotMasterKey.js'
import { STUDIO_KEY_SETTING, studioDailyCap } from '../lib/studioAi.js'
import {
  ELEVENLABS_KEY_SETTING,
  checkElevenlabsKey,
  elevenlabsKeyStatus,
} from '../lib/elevenlabsKey.js'
import {
  MASTER_COOKIE_SETTING,
  checkMasterCookie,
  isValidCookie,
  masterCookieStatus,
  parseCookieInput,
} from '../lib/nexabotMasterCookie.js'
import {
  ACCOUNTS_SETTING,
  AccountInputError,
  accountSummaries,
  addServerAccount,
  premiumAccountPin,
  removeServerAccount,
  serverAccountById,
  serverAccounts,
  setPremiumAccountPin,
  updateServerAccount,
} from '../lib/nexabotAccounts.js'
import { premiumAccessAccountViews } from '../lib/nexabotPremiumWebAccess.js'
import {
  PROVIDER_MASTER_SETTING_KEYS,
  checkMasterKey as checkProviderMasterKey,
  masterKeyStatus as providerMasterKeyStatus,
  providerLabel as providerMasterLabel,
  providerSettingKey,
  type ServerKeyProvider,
} from '../lib/providerMasterKey.js'
import {
  museStatus,
  museApiKey,
  saveMuseCredentials,
  deleteMuseCredentials,
} from '../lib/museAi.js'
import {
  NEXABOT_PRICING_DEFAULTS,
  NEXABOT_MIN_TOPUP,
  describeNexabotPricing,
  type NexabotPackagesPatch,
  type NexabotPricingField,
} from '../../shared/pricing.js'
import { sendEmail, appUrl } from '../mailer.js'
import {
  rhPoolAddBulk,
  rhPoolDelete,
  rhPoolDeleteAll,
  rhPoolDeleteRejected,
  rhPoolList,
  rhPoolRecordCheck,
  rhPoolSetLabel,
  rhPoolSummary,
  rhPoolTokenById,
  rhPoolCheckAllProgress,
  rhPoolCheckAllRunning,
  startRhPoolCheckAll,
} from '../lib/runninghubPool.js'
import { rhProbePoolToken } from './publicRunninghub.js'
import { rhPoolClaimProgress, runPoolDailyClaim } from '../lib/runninghubDailyClaim.js'
import {
  kiePoolAddBulk,
  kiePoolDelete,
  kiePoolDeleteAll,
  kiePoolDeleteRejected,
  kiePoolList,
  kiePoolRecordCheck,
  kiePoolSetLabel,
  kiePoolSummary,
  kiePoolTokenById,
  kieProbePoolToken,
  kiePoolCheckAllProgress,
  kiePoolCheckAllRunning,
  kiePoolRememberCheck,
  startKiePoolCheckAll,
} from '../lib/kiePool.js'
import { claimProviderJobOwner } from '../lib/providerChargeTicket.js'

/**
 * Hapus member beserta seluruh data yang terikat kepadanya — satu transaksi.
 *
 * `foreign_keys = ON` dan tabel-tabel di bawah punya FOREIGN KEY ke users(id)
 * tanpa `ON DELETE`: `DELETE FROM users` polos selalu gagal dengan
 * SQLITE_CONSTRAINT begitu member punya saldo/topup/order/log, jadi handler
 * delete/reject selalu berakhir 500 ("Failed to delete user") untuk member
 * yang pernah aktif.
 *
 * Yang SENGAJA tidak ikut dihapus: `nexabot_upstream_usage`, `studio_ai_usage`,
 * `velianpay_payment`, `payment_verify_log`, `register_attempts`,
 * `login_attempts` — audit/atribusi historis (bukan kredensial, tidak punya FK).
 * `tokens` juga tidak ikut: itu stok token milik operator, bukan data member.
 * `token_orders` dihapus lebih dulu: ia juga memegang FK ke tokens(id).
 */
/**
 * Tabel yang SENGAJA dipertahankan saat member dihapus: jejak audit/atribusi
 * historis. Daftar ini juga pelindung pembersihan otomatis di bawah.
 */
const USER_DATA_KEEP = new Set([
  'nexabot_upstream_usage',
  'studio_ai_usage',
  'velianpay_payment',
  'payment_verify_log',
  'register_attempts',
  'login_attempts',
  // Stok token milik operator, bukan data member.
  'tokens',
])

/**
 * Semua tabel (selain allowlist) yang punya FOREIGN KEY ke users(id),
 * beserta kolomnya. Pembersihan otomatis memakai ini supaya fitur BARU
 * tidak lagi membuat hapus member gagal 500 (dulu selalu begitu untuk
 * member yang punya saldo; sekarang juga terjadi karena lisensi/MAAM).
 */
function tabelBerFkKeUsers(): { table: string; columns: string[] }[] {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).all() as { name: string }[]
  const out: { table: string; columns: string[] }[] = []
  for (const { name } of tables) {
    // Nama berasal dari sqlite_master milik DB sendiri; tetap dijaga pola aman
    // karena dipakai dalam string SQL (placeholder tidak bisa untuk identifier).
    if (!/^[A-Za-z0-9_]+$/.test(name) || USER_DATA_KEEP.has(name)) continue
    const fks = db.prepare(`PRAGMA foreign_key_list(${name})`).all() as { table: string; from: string }[]
    const columns = [...new Set(fks.filter((f) => f.table === 'users').map((f) => f.from))]
    if (columns.length > 0) out.push({ table: name, columns })
  }
  return out
}

const hapusUserBesertaData = db.transaction((userId: string) => {
  const anak = [
    'token_orders',
    'provider_topup_request',
    'createpulse_balance',
    'createpulse_topup',
    'createpulse_usage',
    'nexabot_balance',
    'nexabot_topup',
    'nexabot_usage',
    'seavi_balance',
    'seavi_topup',
    'seavi_usage',
    'posbot_balance',
    'posbot_topup',
    'posbot_usage',
    'runninghub_balance',
    'runninghub_topup',
    'runninghub_usage',
    'kie_balance',
    'kie_topup',
    'kie_usage',
    'kie_balance_migrations',
    'dirghi_balance',
    'dirghi_topup',
    'dirghi_usage',
    'dirghi_task_owner',
    'universeai_balance',
    'universeai_topup',
    'universeai_usage',
    'universeai_task_owner',
    'clipper_balance',
    'clipper_topup',
    'clipper_usage',
    'clipper_unlimited',
    'clipper_unlimited_usage',
    'generation_logs',
    'affiliate_accounts',
    'affiliate_withdrawals',
    'membership_payments',
    'pro_payments',
    'account_addon_payments',
    'notifications',
    // Antrean & klaim kredensial member — tidak boleh tertinggal.
    'sync_token_queue',
    'runninghub_claim_token',
    // Tiket reservasi (bukan audit) milik member.
    'nexabot_charge_ticket',
    'provider_charge_ticket',
  ]
  // Komisi afiliasi tidak punya kolom user_id (dua FK: pemberi & penerima
  // komisi) dan ber-FK ke membership_payments: WAJIB dihapus sebelum
  // membership_payments di daftar `anak`.
  db.prepare('DELETE FROM affiliate_commissions WHERE affiliate_user_id = ? OR referred_user_id = ?').run(userId, userId)
  for (const tabel of anak) {
    db.prepare(`DELETE FROM ${tabel} WHERE user_id = ?`).run(userId)
  }
  // Tautan add-on: hapus baik sebagai akun add-on maupun sebagai pemilik.
  db.prepare('DELETE FROM account_addon_links WHERE addon_user_id = ? OR owner_user_id = ?').run(userId, userId)

  // Pembersihan otomatis sisanya (lisensi, MAAM, VPN, job, dll.). Beberapa
  // pass karena urutan induk-anak tidak dijamin: hapus anak dulu, induk
  // berhasil di pass berikutnya. Kegagalan satu tabel tidak menggagalkan
  // yang lain.
  const refs = tabelBerFkKeUsers()
  for (let pass = 0; pass < 6; pass++) {
    let progres = false
    for (const { table, columns } of refs) {
      for (const col of columns) {
        try {
          const r = db.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).run(userId)
          if (r.changes > 0) progres = true
        } catch { /* FK anak belum terhapus — coba pass berikutnya */ }
      }
    }
    if (!progres) break
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(userId)
})

const router = Router()

// Hapus user menyentuh tabel Clipper; pastikan tabelnya ada walau rute Clipper
// belum pernah dimuat pada proses ini.
ensureClipperTables()

interface UserRow {
  id: number
  email: string
  name: string
  role: string
  approved: number
  plan?: string
  pro_since?: string | null
  created_at: string
  updated_at: string
}

function attachPayment(user: any): any {
  const payment = db.prepare(
    'SELECT id, amount, status, proof_note, admin_note, created_at FROM membership_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1'
  ).get(user.id) as { id: number; amount: number; status: string; proof_note: string; admin_note: string; created_at: string } | undefined
  const proPayment = db.prepare(
    'SELECT id, amount, status, proof_note, admin_note, created_at FROM pro_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1'
  ).get(user.id) as { id: number; amount: number; status: string; proof_note: string; admin_note: string; created_at: string } | undefined
  return {
    ...user,
    approved: !!user.approved,
    email_verified: !!user.email_verified,
    plan: user.role === 'admin' ? 'pro' : (user.plan || 'free'),
    pro_since: user.pro_since ?? null,
    payment: payment
      ? { id: payment.id, amount: payment.amount, status: payment.status, proofNote: payment.proof_note, adminNote: payment.admin_note, createdAt: payment.created_at }
      : null,
    proPayment: proPayment
      ? { id: proPayment.id, amount: proPayment.amount, status: proPayment.status, proofNote: proPayment.proof_note, adminNote: proPayment.admin_note, createdAt: proPayment.created_at }
      : null,
  }
}


// ── Ringkasan seluruh member: saldo per layanan, paket aktif, generate ────
// Satu baris per user menggabungkan semua wallet (Rp/token), paket
// Unlimited yang masih berlaku, dan total generate (berhasil = usage
// 'used', gagal = 'refunded') dari seluruh tabel usage provider.
router.get('/member-overview', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const hasTable = (name: string) =>
      !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
    const q = String(req.query.q || '').trim()
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100))
    const offset = Math.max(0, Number(req.query.offset) || 0)

    const WALLETS: Array<{ key: string; label: string; balanceTable: string; usageTable: string; unit: 'rp' | 'token'; costColumn?: string }> = [
      { key: 'nexabot', label: 'ARKX Nxbot', balanceTable: 'nexabot_balance', usageTable: 'nexabot_usage', unit: 'rp' },
      { key: 'createpulse', label: 'CreatePulse', balanceTable: 'createpulse_balance', usageTable: 'createpulse_usage', unit: 'rp' },
      { key: 'muse', label: 'MuseAI', balanceTable: 'muse_balance', usageTable: 'muse_usage', unit: 'rp' },
      { key: 'seavi', label: 'ARKX SV labs', balanceTable: 'seavi_balance', usageTable: 'seavi_usage', unit: 'token' },
      { key: 'posbot', label: 'ARKX PSbot', balanceTable: 'posbot_balance', usageTable: 'posbot_usage', unit: 'rp' },
      { key: 'runninghub', label: 'RunningHub', balanceTable: 'runninghub_balance', usageTable: 'runninghub_usage', unit: 'rp' },
      { key: 'kie', label: 'Kie AI', balanceTable: 'kie_balance', usageTable: 'kie_usage', unit: 'rp' },
      { key: 'dirghi', label: 'ARKX Drghi', balanceTable: 'dirghi_balance', usageTable: 'dirghi_usage', unit: 'rp' },
      { key: 'sml', label: 'ARKX SML', balanceTable: 'sml_balance', usageTable: 'sml_usage', unit: 'rp' },
      { key: 'muller', label: 'ARKX Muller', balanceTable: 'muller_balance', usageTable: 'muller_usage', unit: 'rp' },
      { key: 'universeai', label: 'ARKX Studio', balanceTable: 'universeai_balance', usageTable: 'universeai_usage', unit: 'rp' },
      { key: 'clipper', label: 'Clipper', balanceTable: 'clipper_balance', usageTable: 'clipper_usage', unit: 'rp', costColumn: 'amount' },
    ]

    interface Agg {
      balances: Record<string, number>
      usage: Record<string, { total: number; used: number; refunded: number; cost: number }>
    }
    const agg = new Map<number, Agg>()
    const slot = (uid: number): Agg => {
      let a = agg.get(uid)
      if (!a) { a = { balances: {}, usage: {} }; agg.set(uid, a) }
      return a
    }

    for (const w of WALLETS) {
      // Per-tabel dibungkus try/catch: satu tabel yang bentuknya berubah
      // tidak boleh mematikan seluruh ringkasan member.
      try {
        if (hasTable(w.balanceTable)) {
          for (const r of db.prepare(`SELECT user_id, balance FROM ${w.balanceTable}`).all() as Array<{ user_id: number; balance: number }>) {
            slot(r.user_id).balances[w.key] = Number(r.balance) || 0
          }
        }
      } catch (e) { console.warn(`[member-overview] saldo ${w.balanceTable} gagal dibaca:`, e) }
      try {
        if (hasTable(w.usageTable)) {
          const kolomBiaya = w.costColumn || 'cost'
          const rows = db.prepare(
            `SELECT user_id, COUNT(*) AS total,
                    COALESCE(SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END), 0) AS used,
                    COALESCE(SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refunded,
                    COALESCE(SUM(${kolomBiaya}), 0) AS cost
               FROM ${w.usageTable} GROUP BY user_id`,
          ).all() as Array<{ user_id: number; total: number; used: number; refunded: number; cost: number }>
          for (const r of rows) {
            slot(r.user_id).usage[w.key] = { total: r.total, used: r.used, refunded: r.refunded, cost: Number(r.cost) || 0 }
          }
        }
      } catch (e) { console.warn(`[member-overview] usage ${w.usageTable} gagal dibaca:`, e) }
    }

    // Saldo portal ARKX API (terikat partner; partner tertaut ke user).
    const arkxByUser = new Map<number, number>()
    if (hasTable('arkx_api_balance') && hasTable('arkx_api_partner')) {
      const rows = db.prepare(
        `SELECT p.user_id AS user_id, b.balance AS balance
           FROM arkx_api_balance b JOIN arkx_api_partner p ON p.id = b.partner_id
          WHERE p.user_id IS NOT NULL`,
      ).all() as Array<{ user_id: number; balance: number }>
      for (const r of rows) {
        arkxByUser.set(r.user_id, (arkxByUser.get(r.user_id) || 0) + (Number(r.balance) || 0))
        slot(r.user_id).balances.arkxapi = arkxByUser.get(r.user_id)!
      }
    }

    // Paket aktif per user.
    const daysLeft = (exp: string | null | undefined) => {
      if (!exp) return 0
      const end = new Date(String(exp).replace(' ', 'T') + 'Z').getTime()
      return Number.isFinite(end) ? Math.max(0, Math.ceil((end - Date.now()) / 86400000)) : 0
    }
    const nxUnlimited = new Map<number, { expires_at: string | null; slug: string }>()
    if (hasTable('nexabot_topup')) {
      const rows = db.prepare(
        `SELECT user_id, MAX(expires_at) AS expires_at FROM nexabot_topup
          WHERE kind = 'unlimited' AND status = 'approved' GROUP BY user_id`,
      ).all() as Array<{ user_id: number; expires_at: string | null }>
      for (const r of rows) {
        const latest = db.prepare(
          `SELECT package_slug FROM nexabot_topup WHERE user_id = ? AND kind = 'unlimited' AND status = 'approved' ORDER BY id DESC LIMIT 1`,
        ).get(r.user_id) as { package_slug: string } | undefined
        nxUnlimited.set(r.user_id, { expires_at: r.expires_at, slug: latest?.package_slug || '' })
      }
    }
    const clipUnlimited = new Map<number, string | null>()
    if (hasTable('clipper_unlimited')) {
      for (const r of db.prepare('SELECT user_id, expires_at FROM clipper_unlimited').all() as Array<{ user_id: number; expires_at: string | null }>) {
        clipUnlimited.set(r.user_id, r.expires_at)
      }
    }
    const arkxPkg = new Map<number, string | null>()
    if (hasTable('arkx_api_package')) {
      for (const r of db.prepare('SELECT user_id, MAX(expires_at) AS expires_at FROM arkx_api_package GROUP BY user_id').all() as Array<{ user_id: number | null; expires_at: string | null }>) {
        if (r.user_id) arkxPkg.set(r.user_id, r.expires_at)
      }
    }

    const users = db.prepare(
      `SELECT id, name, email, role, approved, plan, created_at FROM users
        ${q ? 'WHERE name LIKE ? OR email LIKE ?' : ''}
        ORDER BY approved DESC, name ASC`,
    ).all(...(q ? [`%${q}%`, `%${q}%`] : [])) as Array<Record<string, any>>

    const members = users.map((u) => {
      const a = agg.get(u.id) || { balances: {}, usage: {} }
      let totalRp = 0
      for (const w of WALLETS) if (w.unit === 'rp') totalRp += a.balances[w.key] || 0
      totalRp += a.balances.arkxapi || 0
      let genTotal = 0, genUsed = 0, genRefunded = 0, spentRp = 0
      for (const w of WALLETS) {
        const x = a.usage[w.key]
        if (!x) continue
        genTotal += x.total; genUsed += x.used; genRefunded += x.refunded
        if (w.unit === 'rp') spentRp += x.cost
      }
      const nx = nxUnlimited.get(u.id)
      const cu = clipUnlimited.get(u.id)
      const ap = arkxPkg.get(u.id)
      return {
        id: u.id, name: u.name, email: u.email, role: u.role,
        approved: !!u.approved, plan: u.plan, created_at: u.created_at,
        balances: a.balances,
        balance_rp_total: totalRp,
        seavi_tokens: a.balances.seavi || 0,
        usage: a.usage,
        generate: { total: genTotal, berhasil: genUsed, gagal: genRefunded, terpakai_rp: spentRp },
        packages: {
          nexabot_unlimited: nx?.expires_at ? { expires_at: nx.expires_at, days_left: daysLeft(nx.expires_at), slug: nx.slug } : null,
          clipper_unlimited: cu ? { expires_at: cu, days_left: daysLeft(cu) } : null,
          arkxapi_package: ap ? { expires_at: ap, days_left: daysLeft(ap) } : null,
        },
      }
    })

    const summary = {
      total_member: members.length,
      total_saldo_rp: members.reduce((s, m) => s + m.balance_rp_total, 0),
      total_generate: members.reduce((s, m) => s + m.generate.total, 0),
      total_berhasil: members.reduce((s, m) => s + m.generate.berhasil, 0),
      total_gagal: members.reduce((s, m) => s + m.generate.gagal, 0),
    }
    summary.total_member = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n

    res.json({ members: members.slice(offset, offset + limit), summary, total: members.length })
  } catch (e: any) {
    console.error('[admin/member-overview]', e)
    res.status(500).json({ error: 'Gagal memuat ringkasan member' })
  }
})

// Klaim manual job lama tanpa catatan pemilik (sebelum provider_job_owner
// ada). Admin memverifikasi kepemilikan di luar sistem (bukti pembayaran/
// riwayat member), lalu mencatatnya di sini. Klaim tidak pernah menimpa
// pemilik yang sudah tercatat — lihat claimProviderJobOwner.
router.post('/provider-job-owner/claim', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const provider = String(req.body?.provider || '').trim().toLowerCase()
  const jobId = String(req.body?.jobId || '').trim()
  const userId = Number(req.body?.userId)
  const hasil = claimProviderJobOwner(provider, jobId, userId)
  if (hasil.ok === false) return res.status(409).json({ ok: false, error: hasil.error })
  console.warn(`[admin] klaim manual job ${provider}/${jobId} -> user ${hasil.ownerId} oleh admin ${req.user?.id}`)
  return res.json({ ok: true, provider, jobId, ownerId: hasil.ownerId, alreadyOwned: hasil.alreadyOwned })
})

router.get('/users', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const users = db.prepare(
      'SELECT id, email, name, role, approved, email_verified, plan, pro_since, created_at, updated_at FROM users ORDER BY created_at DESC'
    ).all() as UserRow[]

    res.json({ users: users.map(attachPayment) })
  } catch (error) {
    console.error('List users error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/users/pending', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const users = db.prepare(
      'SELECT id, email, name, role, approved, email_verified, plan, pro_since, created_at FROM users WHERE approved = 0 AND role != ? ORDER BY created_at DESC'
    ).all('admin') as UserRow[]

    res.json({ users: users.map(attachPayment) })
  } catch (error) {
    console.error('List pending users error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/users/:id/approve', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params

    const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(id) as UserRow | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    if (user.role === 'admin') {
      return res.status(400).json({ error: 'Cannot approve admin users' })
    }

    db.prepare(
      "UPDATE users SET approved = 1, email_verified = 1, plan = 'pro', pro_since = COALESCE(pro_since, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(id)

    try {
      await sendEmail({
        to: user.email,
        subject: 'Akun Disetujui & Pro Aktif — ARKXMotion Studio ✅',
        text: `Halo ${user.name},\n\nAkun kamu di ARKXMotion Studio telah disetujui dan otomatis menjadi Pro. Semua fitur AI sudah terbuka — kamu bisa langsung login di ${appUrl()}/login\n\nSelamat berkarya!\n— ARKXMotion Studio`,
        html: `<p>Halo <b>${user.name}</b>,</p><p>Akun kamu di <b>ARKXMotion Studio</b> telah <b>disetujui</b> dan otomatis menjadi <b>Pro</b>. Semua fitur AI sudah terbuka.</p><p><a href="${appUrl()}/login" style="background:#d4a017;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700">Login Sekarang</a></p><p>— ARKXMotion Studio</p>`,
      })
      db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run('Akun Disetujui — Pro Aktif', 'Akun kamu disetujui dan otomatis menjadi Pro. Semua fitur AI terbuka.', Number(id))
    } catch (e) { console.warn('[admin] Failed to send approval email/notification:', e) }

    res.json({ message: `User ${user.email} disetujui — Pro aktif` })
  } catch (error) {
    console.error('Approve user error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/users/:id/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params

    const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(id) as UserRow | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    if (user.role === 'admin') {
      return res.status(400).json({ error: 'Cannot reject admin users' })
    }

    hapusUserBesertaData(String(id))

    res.json({ message: `User ${user.email} rejected and removed` })
  } catch (error) {
    console.error('Reject user error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/users/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params

    const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id) as UserRow | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    if (user.role === 'admin') {
      return res.status(400).json({ error: 'Cannot delete admin users' })
    }

    hapusUserBesertaData(String(id))

    res.json({ message: `User ${user.email} deleted successfully` })
  } catch (error) {
    console.error('Delete user error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Reset password user oleh admin
router.post('/users/:id/reset-password', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { new_password } = req.body || {}

    if (!new_password || String(new_password).length < 8) {
      return res.status(400).json({ error: 'Password minimal 8 karakter' })
    }

    const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id) as UserRow | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    const hashedPassword = await bcrypt.hash(String(new_password), 10)
    db.prepare('UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hashedPassword, id)

    res.json({ message: `Password ${user.email} berhasil direset` })
  } catch (error) {
    console.error('Reset password error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Konfigurasi membership (harga) ────────────────────────────────

router.get('/membership/config', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({
      ok: true,
      membershipFee: getMembershipFee(),
      membershipFeeOriginal: getMembershipFeeOriginal(),
      proFee: getProFee(),
      addonFee: getAddonFee(),
    })
  } catch (error) {
    console.error('Get membership config error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/membership/config', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const body = req.body as any
    const hasMembershipFee = body?.membershipFee !== undefined
    const hasOriginalFee = body?.membershipFeeOriginal !== undefined
    const hasProFee = body?.proFee !== undefined
    const hasAddonFee = body?.addonFee !== undefined
    if (!hasMembershipFee && !hasOriginalFee && !hasProFee && !hasAddonFee) {
      return res.status(400).json({ error: 'Tidak ada harga yang dikirim' })
    }

    const membershipFee = hasMembershipFee ? Number(body.membershipFee) : undefined
    const originalFee = hasOriginalFee ? Number(body.membershipFeeOriginal) : undefined
    const proFee = hasProFee ? Number(body.proFee) : undefined
    const addonFee = hasAddonFee ? Number(body.addonFee) : undefined

    if (membershipFee !== undefined && (!Number.isFinite(membershipFee) || membershipFee <= 0)) {
      return res.status(400).json({ error: 'Nominal membership harus angka lebih dari 0' })
    }
    if (originalFee !== undefined && (!Number.isFinite(originalFee) || originalFee <= 0)) {
      return res.status(400).json({ error: 'Harga normal harus angka lebih dari 0' })
    }
    if (
      membershipFee !== undefined &&
      originalFee !== undefined &&
      originalFee < membershipFee
    ) {
      return res.status(400).json({ error: 'Harga normal tidak boleh lebih kecil dari harga promo' })
    }
    if (proFee !== undefined && (!Number.isFinite(proFee) || proFee <= 0)) {
      return res.status(400).json({ error: 'Nominal Pro harus angka lebih dari 0' })
    }
    if (addonFee !== undefined && (!Number.isFinite(addonFee) || addonFee <= 0)) {
      return res.status(400).json({ error: 'Nominal Add-on Akun harus angka lebih dari 0' })
    }

    if (membershipFee !== undefined) setMembershipFee(membershipFee)
    if (originalFee !== undefined) setMembershipFeeOriginal(originalFee)
    if (proFee !== undefined) setProFee(proFee)
    if (addonFee !== undefined) setAddonFee(addonFee)

    let message = 'Harga diperbarui'
    if (hasAddonFee) {
      message = `Harga Add-on Akun diubah menjadi Rp ${Number(body.addonFee).toLocaleString('id-ID')}`
    } else if (hasProFee) {
      message = `Harga Pro diubah menjadi Rp ${Number(body.proFee).toLocaleString('id-ID')}`
    } else if (hasMembershipFee || hasOriginalFee) {
      message = `Harga join diubah — promo Rp ${getMembershipFee().toLocaleString('id-ID')} (normal Rp ${getMembershipFeeOriginal().toLocaleString('id-ID')})`
    }

    res.json({
      ok: true,
      message,
      membershipFee: getMembershipFee(),
      membershipFeeOriginal: getMembershipFeeOriginal(),
      proFee: getProFee(),
      addonFee: getAddonFee(),
    })
  } catch (error) {
    console.error('Set membership config error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Konfigurasi harga ARKX Nxbot (per generate & paket Unlimited) ─────
// Harga hidup di app_settings lewat router wallet ARKX Nxbot, bukan di file ini,
// supaya jalur charge dan jalur pengaturan tidak bisa berbeda nilai.

router.get('/nexabot/config', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({
      ok: true,
      pricing: getNexabotPricing(),
      defaults: NEXABOT_PRICING_DEFAULTS,
      min_topup: NEXABOT_MIN_TOPUP,
      // Antrean submit + kapasitas nyata — ditampilkan berdampingan supaya admin
      // tidak mengira menaikkan `concurrency` menambah job yang jalan paralel.
      submit_concurrency: getNexabotSubmitQueueConfig().concurrency,
      akun_pool: nexabotRealParallelism(),
      // Video bulk bersamaan: setelan apa adanya + angka efektif (dibatasi pool).
      bulk_concurrency: bulkConcurrencyEfektif(),
      bulk_concurrency_setting: getNexabotBulkConcurrency(),
    })
  } catch (error) {
    console.error('Get ARKX Nxbot pricing error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/nexabot/config', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const body = (req.body || {}) as {
      price?: unknown
      unlimitedPrice?: unknown
      unlimitedDays?: unknown
      packages?: Record<string, { price?: unknown; days?: unknown }>
    }
    const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v))

    // Bentuk lama (field datar) tetap didukung supaya klien lama tidak rusak;
    // bentuk baru mengirim harga & durasi per varian paket lewat `packages`.
    const patch: Partial<Record<NexabotPricingField, number>> & { packages?: NexabotPackagesPatch } = {
      price: num(body.price),
      unlimitedPrice: num(body.unlimitedPrice),
      unlimitedDays: num(body.unlimitedDays),
    }

    if (body.packages && typeof body.packages === 'object' && !Array.isArray(body.packages)) {
      const packages: NexabotPackagesPatch = {}
      for (const [slug, changes] of Object.entries(body.packages)) {
        const entry: { price?: number; days?: number } = {}
        const price = num(changes?.price)
        const days = num(changes?.days)
        if (price !== undefined) entry.price = price
        if (days !== undefined) entry.days = days
        if (Object.keys(entry).length > 0) packages[slug] = entry
      }
      if (Object.keys(packages).length > 0) patch.packages = packages
    }

    const hasFlat = patch.price !== undefined || patch.unlimitedPrice !== undefined || patch.unlimitedDays !== undefined
    if (!hasFlat && !patch.packages) {
      return res.status(400).json({ error: 'Tidak ada harga yang dikirim' })
    }

    const pricing = setNexabotPricing(patch)
    res.json({
      ok: true,
      message: describeNexabotPricing(pricing),
      pricing,
    })
  } catch (error: any) {
    console.error('Set ARKX Nxbot pricing error:', error)
    // Pesan validasi ("price harus angka antara ...") memang untuk admin.
    res.status(400).json({ error: error?.message || 'Internal server error' })
  }
})

// ─── Antrean submit ARKX Nxbot (khusus admin) ──────────────────────────────
// Batas submit bersamaan PER jalur kredensial. Paralelitas nyata dibatasi
// jumlah akun di pool server, bukan angka ini — satu akun ARKX Nxbot hanya
// menjalankan satu job. Karena itu kapasitas pool ikut dikembalikan supaya
// admin melihat kedua angka itu sekaligus.

router.patch('/nexabot/queue', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const body = (req.body || {}) as { concurrency?: unknown; bulk_concurrency?: unknown }
    const pesan: string[] = []
    let submitConcurrency = getNexabotSubmitQueueConfig().concurrency
    // Atomik: nilai kedua invalid tidak boleh meninggalkan nilai pertama tersimpan.
    db.transaction(() => {
      if (body.concurrency !== undefined) {
        submitConcurrency = setNexabotSubmitConcurrency(body.concurrency)
        pesan.push(`Submit bersamaan per akun: ${submitConcurrency}`)
      }
      if (body.bulk_concurrency !== undefined) {
        const bulk = setNexabotBulkConcurrency(body.bulk_concurrency)
        pesan.push(`Video bulk bersamaan: ${bulk} (efektif ${bulkConcurrencyEfektif()} — dibatasi ${nexabotRealParallelism()} akun di pool)`)
      }
    })()
    if (pesan.length === 0) {
      return res.status(400).json({ error: 'Tidak ada pengaturan antrean yang dikirim' })
    }
    pesan.push(`job yang benar-benar bisa paralel: ${nexabotRealParallelism()} (sebanyak akun di pool)`)
    res.json({
      ok: true,
      submit_concurrency: submitConcurrency,
      bulk_concurrency: bulkConcurrencyEfektif(),
      bulk_concurrency_setting: getNexabotBulkConcurrency(),
      akun_pool: nexabotRealParallelism(),
      message: pesan.join(' · '),
    })
  } catch (error: any) {
    console.error('Set ARKX Nxbot queue config error:', error)
    res.status(400).json({ error: error?.message || 'Internal server error' })
  }
})

// ─── Kunci induk ARKX Nxbot (disimpan admin, tidak pernah dikirim balik) ──
//
// Kunci ini disuntikkan relay ke request upstream untuk member yang sudah top
// up. Karena itu ia TIDAK boleh ikut dalam respons mana pun — termasuk respons
// admin — dan hanya statusnya yang boleh dibaca browser.

router.get('/nexabot/master-key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, ...masterKeyStatus() })
  } catch (error) {
    console.error('[admin-nexabot-master-key] get error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.put('/nexabot/master-key', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : ''
    if (!apiKey) {
      return res.status(400).json({ error: 'API key ARKX Nxbot kosong' })
    }
    // Insiden 2026-10-28: cookie sesi ditempel ke kolom API key, lalu relay
    // mengirimnya sebagai x-api-key — semua member yang memakai kredensial
    // server gagal dengan "API key tidak valid" tanpa petunjuk kolom mana yang
    // salah. Tolak di sini, jangan simpan nilai yang pasti ditolak upstream.
    if (looksLikeSessionCookie(apiKey)) {
      return res.status(400).json({
        error:
          'Nilai itu cookie sesi (mengandung session=...), bukan API key. ' +
          'Simpan cookie di bagian "Sesi Unlimited Server ARKX Nxbot", dan isi kolom ini dengan API key dari dashboard nexabot.id.',
      })
    }
    // Kunci diketik manusia; spasi/newline dari copy-paste sudah dibuang di atas.
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(MASTER_KEY_SETTING, apiKey)

    const status = masterKeyStatus()
    console.log(`[admin-nexabot-master-key] disimpan (mode: ${status.mode})`)
    res.json({ ok: true, message: 'Kunci server ARKX Nxbot disimpan', ...status })
  } catch (error) {
    console.error('[admin-nexabot-master-key] put error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/nexabot/master-key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(MASTER_KEY_SETTING)
    const status = masterKeyStatus()
    res.json({
      ok: true,
      message: status.configured
        ? 'Kunci dari dashboard dihapus — server memakai kunci dari .env'
        : 'Kunci server ARKX Nxbot dihapus',
      ...status,
    })
  } catch (error) {
    console.error('[admin-nexabot-master-key] delete error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /nexabot/master-key/check — probe /api/v1/api/credit dengan kunci tersimpan.
// Tanpa ini, kunci yang ditolak upstream hanya ketahuan dari keluhan member.
router.post('/nexabot/master-key/check', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const hasil = await checkMasterKey()
    res.json({ ok: true, check: hasil })
  } catch (error: any) {
    console.error('[admin-nexabot-master-key] check error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Sesi Unlimited ARKX Nxbot (cookie server) ───────────────────────
// Cookie login nexabot.id milik operator. Dipakai untuk member Unlimited, dan
// juga untuk member bersaldo di mode default (bila kunci server tidak ada).
// Nilainya tidak pernah dikirim balik ke browser.

router.get('/nexabot/master-cookie', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, ...masterCookieStatus() })
  } catch (error) {
    console.error('[admin-nexabot-master-cookie] get error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.put('/nexabot/master-cookie', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const mentah = typeof req.body?.cookie === 'string' ? req.body.cookie : ''
    // Admin menempel apa saja: document.cookie, header Cookie, atau Copy as cURL.
    const cookies = parseCookieInput(mentah)
    if (!cookies) {
      return res.status(400).json({ error: 'Cookie kosong / format tidak dikenali' })
    }
    if (!isValidCookie(cookies)) {
      return res.status(400).json({
        error: 'Cookie tidak valid — tempel nilai cookie sesi (mis. `session=...; x=...`) atau hasil “Copy as cURL”',
      })
    }

    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(MASTER_COOKIE_SETTING, cookies)

    console.log('[admin-nexabot-master-cookie] cookie sesi Unlimited disimpan')
    res.json({ ok: true, message: 'Sesi Unlimited ARKX Nxbot disimpan', ...masterCookieStatus() })
  } catch (error) {
    console.error('[admin-nexabot-master-cookie] put error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/nexabot/master-cookie', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(MASTER_COOKIE_SETTING)
    res.json({ ok: true, message: 'Sesi Unlimited server dihapus', ...masterCookieStatus() })
  } catch (error) {
    console.error('[admin-nexabot-master-cookie] delete error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /nexabot/master-cookie/check — probe /api/v1/credits dengan cookie tersimpan.
router.post('/nexabot/master-cookie/check', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const hasil = await checkMasterCookie()
    res.json({ ok: true, check: hasil })
  } catch (error: any) {
    console.error('[admin-nexabot-master-cookie] check error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Akun ARKX Nxbot tambahan (pool) ─────────────────────────────────
//
// Satu akun ARKX Nxbot hanya menjalankan satu job. Akun tambahan membuat beberapa
// job berjalan bersamaan: relay memilih akun yang lane-nya kosong. Nilai kunci
// dan cookie TIDAK pernah dikembalikan — respons hanya berisi boolean.

function tolakInputAkun(res: Response, error: unknown) {
  if (error instanceof AccountInputError) return res.status(400).json({ error: error.message })
  console.error('[admin-nexabot-master-accounts] error:', error)
  return res.status(500).json({ error: 'Internal server error' })
}

function premiumAccountView() {
  const pin = premiumAccountPin()
  return {
    setting: pin.setting,
    env: pin.env,
    source: pin.resolution.source,
    diminta: pin.resolution.diminta,
    account_id: pin.resolution.akun?.id ?? null,
    label: pin.resolution.akun?.label ?? null,
    has_cookie: !!pin.resolution.akun?.cookie,
    tidak_ketemu: pin.resolution.tidakKetemu,
  }
}

router.get('/nexabot/master-accounts', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, accounts: accountSummaries(), premium_account: premiumAccountView() })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

// Pin akun Premium Credit: generate premium jalur web otomatis memakai
// cookie akun ini (default: label mengandung "nuallakoko"). Body:
// {account_id: "<id akun>" | "off" | null} — null = kembali otomatis.
router.get('/nexabot/premium-account', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, accounts: accountSummaries(), premium_account: premiumAccountView() })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

// Status Premium Credit tiap akun server ber-cookie untuk pemilih pin:
// admin perlu melihat akun mana yang saldonya aktif sebelum memilih pin
// (pool live berisi "Akun utama" + akun Unlimited, tanpa label nuallakoko).
// Cek paralel per akun dengan cache singkat existing; ?refresh=1 = cek
// segar. Kegagalan satu akun menjadi state akun itu, bukan error panel.
router.get('/nexabot/premium-account/status', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const pin = premiumAccountPin()
    const base = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
    const accounts = await premiumAccessAccountViews(serverAccounts(), {
      base,
      pinnedId: pin.resolution.akun?.id ?? null,
      segar: req.query.refresh === '1' || req.query.refresh === 'true',
    })
    res.json({
      ok: true,
      checked_at: new Date().toISOString(),
      accounts,
      premium_account: premiumAccountView(),
    })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

// Status paket Unlimited + kredit SEMUA akun pool ber-cookie sekaligus:
// sesi/paket/kredit biasa dari GET /api/v1/credits (checkMasterCookie,
// cache singkat per cookie) digabung status Premium Credit yang sudah ada
// (/api/premium/access, cache existing). Paralel per akun; kegagalan satu
// akun menjadi state akun itu, bukan error panel. ?refresh=1 = cek segar
// dua-duanya. Nilai cookie/kunci dan email akun tidak pernah ikut keluar.
router.get('/nexabot/master-accounts/status', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const segar = req.query.refresh === '1' || req.query.refresh === 'true'
    const pin = premiumAccountPin()
    const pinnedId = pin.resolution.akun?.id ?? null
    const base = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
    const pool = serverAccounts()
    const berCookie = pool.filter((a) => !!a.cookie)
    const [sesiPerAkun, premiumPerAkun] = await Promise.all([
      Promise.all(berCookie.map(async (akun) => {
        try {
          return await checkMasterCookie(20000, akun.cookie, { cache: !segar })
        } catch (error: any) {
          return {
            ok: false, active: false, unlimited: false, plan: null, until: null,
            balance: null, email: null, telegram_id: null, status: null,
            expired: false, premium_balance: null, premium_active: null,
            premium_until: null, response_keys: [], transient: true,
            error: `Cek sesi gagal: ${String(error?.message || error).slice(0, 120)}`,
          }
        }
      })),
      premiumAccessAccountViews(pool, { base, pinnedId, segar }),
    ])
    const premiumById = new Map(premiumPerAkun.map((v) => [v.id, v]))
    const accounts = berCookie.map((akun, i) => {
      const sesi = sesiPerAkun[i]
      const premium = premiumById.get(akun.id) ?? null
      return {
        id: akun.id,
        label: akun.label,
        legacy: akun.legacy,
        pinned: !!pinnedId && pinnedId === akun.id,
        session: {
          ok: sesi.ok,
          active: sesi.active,
          unlimited: sesi.unlimited,
          expired: !!sesi.expired,
          plan: sesi.plan,
          until: sesi.until,
          balance: sesi.balance,
          premium_balance: sesi.premium_balance ?? null,
          premium_active: sesi.premium_active ?? null,
          premium_until: sesi.premium_until ?? null,
          response_keys: sesi.response_keys ?? [],
          transient: !!sesi.transient,
          status: sesi.status,
          error: sesi.error ?? null,
        },
        premium: premium
          ? {
              state: premium.state,
              balance: premium.balance,
              until: premium.until,
              ringkas: premium.ringkas,
            }
          : null,
      }
    })
    res.json({
      ok: true,
      checked_at: new Date().toISOString(),
      accounts,
      premium_account: premiumAccountView(),
    })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

router.put('/nexabot/premium-account', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const nilai = req.body?.account_id ?? req.body?.accountId ?? req.body?.value ?? null
    setPremiumAccountPin(nilai == null ? null : String(nilai))
    const view = premiumAccountView()
    console.log(
      `[admin-nexabot-premium-account] pin Premium Credit: ${view.label ? `"${view.label}"` : view.source} (${view.source})`,
    )
    res.json({ ok: true, accounts: accountSummaries(), premium_account: view })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

router.post('/nexabot/master-accounts', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const akun = addServerAccount({
      label: req.body?.label,
      apiKey: req.body?.apiKey,
      cookie: req.body?.cookie,
    })
    console.log(`[admin-nexabot-master-accounts] akun "${akun.label}" ditambahkan`)
    res.json({ ok: true, account: akun, accounts: accountSummaries() })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

router.put('/nexabot/master-accounts/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const akun = updateServerAccount(String(req.params.id || ''), {
      label: req.body?.label,
      apiKey: req.body?.apiKey,
      cookie: req.body?.cookie,
    })
    console.log(`[admin-nexabot-master-accounts] akun "${akun.label}" diperbarui`)
    res.json({ ok: true, account: akun, accounts: accountSummaries() })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

router.delete('/nexabot/master-accounts/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const accounts = removeServerAccount(String(req.params.id || ''))
    console.log(`[admin-nexabot-master-accounts] akun ${req.params.id} dihapus`)
    res.json({ ok: true, accounts })
  } catch (error) {
    tolakInputAkun(res, error)
  }
})

// POST /nexabot/master-accounts/:id/check — probe hanya akun ini, supaya admin
// tahu akun mana yang kedaluwarsa tanpa menebak dari keluhan member.
router.post('/nexabot/master-accounts/:id/check', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const akun = serverAccountById(String(req.params.id || ''))
    if (!akun) return res.status(404).json({ error: 'Akun tidak ditemukan' })
    // Sesi diuji lebih dulu karena itulah jalur yang dipakai relay.
    const check = akun.cookie
      ? await checkMasterCookie(20000, akun.cookie)
      : await checkMasterKey(20000, akun.apiKey)
    res.json({ ok: true, kind: akun.cookie ? 'cookie' : 'key', check })
  } catch (error: any) {
    console.error('[admin-nexabot-master-accounts] check error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Kunci induk ARKX SV labs ───────────────────────────────────────
//
// Pola yang sama dengan ARKX Nxbot: relay memasang kunci ini untuk member yang
// sudah top up, jadi nilainya tidak boleh ikut dalam respons mana pun —
// termasuk respons admin. Yang boleh dibaca browser hanya statusnya.

for (const provider of ['seavi', 'posbot', 'clipper', 'dirghi', 'universeai', 'sml', 'muller', 'createpulse'] as ServerKeyProvider[]) {
  const label = providerMasterLabel(provider)
  const settingKey = providerSettingKey(provider)

  router.get(`/${provider}/master-key`, authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
    try {
      res.json({ ok: true, ...providerMasterKeyStatus(provider) })
    } catch (error) {
      console.error(`[admin-${provider}-master-key] get error:`, error)
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  router.put(`/${provider}/master-key`, authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : ''
      if (!apiKey) return res.status(400).json({ error: `API key ${label} kosong` })
      // Kunci diketik manusia; spasi/newline dari copy-paste sudah dibuang di atas.
      db.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
      ).run(settingKey, apiKey)

      console.log(`[admin-${provider}-master-key] disimpan`)
      res.json({ ok: true, message: `Kunci server ${label} disimpan`, ...providerMasterKeyStatus(provider) })
    } catch (error) {
      console.error(`[admin-${provider}-master-key] put error:`, error)
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  router.delete(`/${provider}/master-key`, authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
    try {
      db.prepare('DELETE FROM app_settings WHERE key = ?').run(settingKey)
      const status = providerMasterKeyStatus(provider)
      res.json({
        ok: true,
        message: status.configured
          ? `Kunci dari dashboard dihapus — server memakai kunci dari .env`
          : `Kunci server ${label} dihapus`,
        ...status,
      })
    } catch (error) {
      console.error(`[admin-${provider}-master-key] delete error:`, error)
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  router.post(`/${provider}/master-key/check`, authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const hasil = await checkProviderMasterKey(provider)
      res.json({ ok: true, check: hasil })
    } catch (error: any) {
      console.error(`[admin-${provider}-master-key] check error:`, error?.message || error)
      res.status(500).json({ error: 'Internal server error' })
    }
  })
}

// ─── Pool token master RunningHub ─────────────────────────────────
//
// Admin menempel banyak access token / API key; relay merotasinya untuk member
// yang top up saldo. Nilai token TIDAK PERNAH dikirim balik ke browser — daftar
// hanya memuat status, label, akun tersamar, dan snapshot poin.

router.get('/runninghub/pool', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, summary: rhPoolSummary(), tokens: rhPoolList(), claimProgress: rhPoolClaimProgress() })
  } catch (error) {
    console.error('[admin-rh-pool] get error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/runninghub/pool', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const hasil = rhPoolAddBulk(req.body?.tokens, req.body?.label)
    console.log(`[admin-rh-pool] tambah: +${hasil.added} (skip ${hasil.skipped}, invalid ${hasil.invalid})`)
    res.json({ ok: true, ...hasil, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error) {
    console.error('[admin-rh-pool] add error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/runninghub/pool/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const ok = rhPoolSetLabel(id, String(req.body?.label ?? ''))
    if (!ok) return res.status(404).json({ error: 'Token tidak ditemukan' })
    res.json({ ok: true, tokens: rhPoolList() })
  } catch (error) {
    console.error('[admin-rh-pool] label error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/runninghub/pool/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const ok = rhPoolDelete(id)
    if (!ok) return res.status(404).json({ error: 'Token tidak ditemukan' })
    console.log(`[admin-rh-pool] hapus token #${id}`)
    res.json({ ok: true, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error) {
    console.error('[admin-rh-pool] delete error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Hapus SEMUA token pool (bulk). Konfirmasi ganda: `confirm` harus berisi
// 'HAPUS-SEMUA-TOKEN' — mencegah klik tidak sengaja.
router.post('/runninghub/pool/clear-all', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const confirm = (req.body as any)?.confirm
    if (confirm !== 'HAPUS-SEMUA-TOKEN') {
      return res.status(400).json({ error: 'Konfirmasi tidak cocok. Token tidak dihapus.' })
    }
    if (rhPoolCheckAllRunning() || rhPoolClaimProgress()?.running) {
      return res.status(409).json({ error: 'Cek Semua / Klaim Poin RunningHub sedang berjalan — tunggu selesai sebelum menghapus semua token' })
    }
    const deleted = rhPoolDeleteAll()
    console.log(`[admin-rh-pool] hapus SEMUA token (${deleted} baris)`)
    res.json({ ok: true, deleted, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error) {
    console.error('[admin-rh-pool] clear-all error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Hapus hanya token yang ditolak permanen (bulk).
router.post('/runninghub/pool/clear-rejected', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const deleted = rhPoolDeleteRejected()
    console.log(`[admin-rh-pool] hapus ${deleted} token ditolak`)
    res.json({ ok: true, deleted, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error) {
    console.error('[admin-rh-pool] clear-rejected error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/runninghub/pool/:id/check', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const kandidat = rhPoolTokenById(id, { allowUnusable: true })
    if (!kandidat) return res.status(404).json({ error: 'Token tidak ditemukan' })
    const hasil = await rhProbePoolToken(kandidat.token, kandidat.kind)
    rhPoolRecordCheck(id, { ok: hasil.ok, pointsBalance: hasil.pointsBalance, message: hasil.message, rejected: hasil.rejected })
    res.json({ ok: true, check: hasil, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error: any) {
    console.error('[admin-rh-pool] check error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Cek semua token: job latar berprogres (pola Kie). Pool bisa 1000 token —
// satu request HTTP menahan semua probe pasti kena timeout proxy dan hasil
// parsial hilang di UI. POST memulai/menggabung job, GET memantau progres.
router.post('/runninghub/pool/check-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const { started, progress } = startRhPoolCheckAll(rhProbePoolToken)
    res.status(202).json({
      ok: true,
      started,
      alreadyRunning: !started && progress.running,
      progress,
      checkProgress: progress,
      summary: rhPoolSummary(),
      tokens: rhPoolList(),
    })
  } catch (error: any) {
    console.error('[admin-rh-pool] check-all error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/runninghub/pool/check-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const progress = rhPoolCheckAllProgress()
    res.json({ ok: true, progress, checkProgress: progress, summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error: any) {
    console.error('[admin-rh-pool] check-all progress error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Klaim hadiah harian (+30 poin) untuk token JWT pool secara manual. Cron server
// sudah mengklaim tiap hari (UTC+8); tombol ini menjalankan siklus yang sama
// sekarang untuk token yang belum diklaim hari ini. Berurutan + jeda 2 detik
// (upstream menolak burst); klaim sukses mengangkat cooldown saldo token.
// Dijalankan di latar belakang: pool 1000 token butuh ±33 menit, jauh melebihi
// batas waktu proxy, jadi respons langsung dikirim dan progresnya dipantau
// lewat GET /runninghub/pool → claimProgress.
router.post('/runninghub/pool/claim-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    void runPoolDailyClaim()
      .then((claim) => {
        console.log(`[admin-rh-pool] klaim poin: ${claim.claimed} baru, ${claim.already} sudah, ${claim.failed} gagal`)
      })
      .catch((error: any) => {
        console.error('[admin-rh-pool] claim-all error:', error?.message || error)
      })
    res.json({ ok: true, started: true, claimProgress: rhPoolClaimProgress(), summary: rhPoolSummary(), tokens: rhPoolList() })
  } catch (error: any) {
    console.error('[admin-rh-pool] claim-all error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Pool token master Kie AI ─────────────────────────────────────────────
//
// Meniru pool RunningHub (bulk + upload .txt di System Setting), TANPA klaim
// poin harian. Admin menempel banyak API key Kie; relay merotasinya untuk
// member yang top up saldo Kie. Nilai token TIDAK PERNAH dikirim balik ke
// browser — daftar hanya memuat status, label, dan snapshot kredit.

router.get('/kie/pool', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, summary: kiePoolSummary(), tokens: kiePoolList(), checkProgress: kiePoolCheckAllProgress() })
  } catch (error) {
    console.error('[admin-kie-pool] get error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/kie/pool', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    // kind whitelist: 'key' (API key Bearer, default kompatibel klien lama)
    // atau 'web' (cookie authorization login kie.ai). Nilai lain ditolak
    // sebelum apa pun disimpan.
    const kindMentah = req.body?.kind
    if (kindMentah !== undefined && kindMentah !== 'key' && kindMentah !== 'web') {
      return res.status(400).json({ error: "Kind token tidak dikenal — pakai 'key' (API key) atau 'web' (web auth)" })
    }
    const hasil = kiePoolAddBulk(req.body?.tokens, req.body?.label, kindMentah === 'web' ? 'web' : 'key')
    console.log(`[admin-kie-pool] tambah kind=${kindMentah === 'web' ? 'web' : 'key'}: +${hasil.added} convert ${hasil.converted} (skip ${hasil.skipped}, invalid ${hasil.invalid})`)
    res.json({ ok: true, ...hasil, summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error) {
    console.error('[admin-kie-pool] add error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/kie/pool/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const ok = kiePoolSetLabel(id, String(req.body?.label ?? ''))
    if (!ok) return res.status(404).json({ error: 'Token tidak ditemukan' })
    res.json({ ok: true, tokens: kiePoolList() })
  } catch (error) {
    console.error('[admin-kie-pool] label error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/kie/pool/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const ok = kiePoolDelete(id)
    if (!ok) return res.status(404).json({ error: 'Token tidak ditemukan' })
    console.log(`[admin-kie-pool] hapus token #${id}`)
    res.json({ ok: true, summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error) {
    console.error('[admin-kie-pool] delete error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Hapus SEMUA token pool (bulk). Konfirmasi ganda: `confirm` harus berisi
// 'HAPUS-SEMUA-TOKEN' — mencegah klik tidak sengaja.
router.post('/kie/pool/clear-all', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const confirm = (req.body as any)?.confirm
    if (confirm !== 'HAPUS-SEMUA-TOKEN') {
      return res.status(400).json({ error: 'Konfirmasi tidak cocok. Token tidak dihapus.' })
    }
    if (kiePoolCheckAllRunning()) {
      return res.status(409).json({ error: 'Cek Semua Kie sedang berjalan — tunggu selesai sebelum menghapus semua token' })
    }
    const deleted = kiePoolDeleteAll()
    console.log(`[admin-kie-pool] hapus SEMUA token (${deleted} baris)`)
    res.json({ ok: true, deleted, summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error) {
    console.error('[admin-kie-pool] clear-all error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Hapus hanya token yang ditolak permanen (bulk).
router.post('/kie/pool/clear-rejected', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const deleted = kiePoolDeleteRejected()
    console.log(`[admin-kie-pool] hapus ${deleted} token ditolak`)
    res.json({ ok: true, deleted, summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error) {
    console.error('[admin-kie-pool] clear-rejected error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/kie/pool/:id/check', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 0) return res.status(400).json({ error: 'ID token tidak valid' })
    const kandidat = kiePoolTokenById(id, { allowUnusable: true })
    if (!kandidat) return res.status(404).json({ error: 'Token tidak ditemukan' })
    const hasil = await kieProbePoolToken(kandidat.token, { kind: kandidat.kind })
    kiePoolRecordCheck(id, { ok: hasil.ok, creditBalance: hasil.creditBalance, message: hasil.message, rejected: hasil.rejected })
    kiePoolRememberCheck(id, hasil)
    res.json({ ok: true, check: hasil, summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error: any) {
    console.error('[admin-kie-pool] check error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Cek semua token: job latar progresif. Request ini TIDAK menunggu ratusan
// probe selesai (itu akar masalah lama: melewati timeout proxy/browser lalu
// UI melaporkan gagal total). POST memulai/menggabungkan job yang berjalan
// dan langsung kembali; UI mem-poll GET check-all untuk hasil parsial.
router.post('/kie/pool/check-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const { started, progress } = startKiePoolCheckAll()
    res.status(202).json({
      ok: true,
      started,
      alreadyRunning: !started && progress.running,
      checkProgress: progress,
      summary: kiePoolSummary(),
      tokens: kiePoolList(),
    })
  } catch (error: any) {
    console.error('[admin-kie-pool] check-all error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/kie/pool/check-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, checkProgress: kiePoolCheckAllProgress(), summary: kiePoolSummary(), tokens: kiePoolList() })
  } catch (error: any) {
    console.error('[admin-kie-pool] check-all progress error:', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Konfirmasi pembayaran member ─────────────────────────────────

router.get('/membership/payments', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare(`
      SELECT mp.id, mp.user_id, mp.amount, mp.status, mp.proof_note, mp.admin_note, mp.created_at,
             u.email, u.name, u.approved AS user_approved
      FROM membership_payments mp
      JOIN users u ON u.id = mp.user_id
      ORDER BY CASE mp.status WHEN 'pending' THEN 0 ELSE 1 END, mp.created_at DESC
    `).all() as any[]
    res.json({
      payments: rows.map(p => ({
        id: p.id,
        userId: p.user_id,
        amount: p.amount,
        status: p.status,
        proofNote: p.proof_note,
        adminNote: p.admin_note,
        createdAt: p.created_at,
        email: p.email,
        name: p.name,
        userApproved: !!p.user_approved,
      })),
    })
  } catch (error) {
    console.error('List membership payments error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Keputusan aktivasi member (dipakai baik oleh approve manual di sini maupun
// oleh verifikasi otomatis VelianPay/email/paste) ada di satu tempat:
// server/lib/membershipActivation.ts — supaya perilakunya identik.
router.post('/membership/payments/:id/approve', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const r = approveMembershipPaymentRow(String(id), 'manual')
    if (!r.ok) {
      if (r.reason === 'sudah_approve') return res.status(400).json({ error: 'Pembayaran ini sudah disetujui' })
      if (r.reason === 'tidak_ditemukan') return res.status(404).json({ error: 'Pembayaran tidak ditemukan' })
      return res.status(400).json({ error: 'Pembayaran tidak valid' })
    }
    res.json({ ok: true, message: `Pembayaran ${r.email} disetujui — akun aktif & Pro aktif` })
  } catch (error) {
    console.error('Approve membership payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/membership/payments/:id/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const adminNote = String((req.body as any)?.admin_note || '').slice(0, 500)
    const payment = db.prepare(
      "SELECT mp.id, mp.user_id, mp.status, u.email FROM membership_payments mp JOIN users u ON u.id = mp.user_id WHERE mp.id = ?"
    ).get(id) as { id: number; user_id: number; status: string; email: string } | undefined
    if (!payment) return res.status(404).json({ error: 'Pembayaran tidak ditemukan' })

    db.prepare("UPDATE membership_payments SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(adminNote, id)
    res.json({ ok: true, message: `Pembayaran ${payment.email} ditolak` })
  } catch (error) {
    console.error('Reject membership payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Upgrade Pro ───────────────────────────────────────────────────

router.get('/pro/payments', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare(`
      SELECT pp.id, pp.user_id, pp.amount, pp.status, pp.proof_note, pp.admin_note, pp.created_at,
             u.email, u.name, u.plan AS user_plan, u.pro_since
      FROM pro_payments pp
      JOIN users u ON u.id = pp.user_id
      ORDER BY CASE pp.status WHEN 'pending' THEN 0 ELSE 1 END, pp.created_at DESC
    `).all() as any[]
    res.json({
      payments: rows.map((p) => ({
        id: p.id,
        userId: p.user_id,
        amount: p.amount,
        status: p.status,
        proofNote: p.proof_note,
        adminNote: p.admin_note,
        createdAt: p.created_at,
        email: p.email,
        name: p.name,
        userPlan: p.user_plan || 'free',
        proSince: p.pro_since,
      })),
    })
  } catch (error) {
    console.error('List pro payments error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/pro/payments/:id/approve', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const r = approveProPaymentRow(String(id), 'manual')
    if (!r.ok) {
      if (r.reason === 'sudah_approve') return res.status(400).json({ error: 'Pembayaran Pro ini sudah disetujui' })
      if (r.reason === 'tidak_ditemukan') return res.status(404).json({ error: 'Pembayaran Pro tidak ditemukan' })
      return res.status(400).json({ error: 'Pembayaran Pro tidak valid' })
    }
    res.json({ ok: true, message: `Pembayaran Pro ${r.email} disetujui — akun kini Pro` })
  } catch (error) {
    console.error('Approve pro payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/pro/payments/:id/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const adminNote = String((req.body as any)?.admin_note || '').slice(0, 500)
    const payment = db.prepare(
      'SELECT pp.id, pp.user_id, pp.status, u.email FROM pro_payments pp JOIN users u ON u.id = pp.user_id WHERE pp.id = ?'
    ).get(id) as { id: number; user_id: number; status: string; email: string } | undefined
    if (!payment) return res.status(404).json({ error: 'Pembayaran Pro tidak ditemukan' })

    db.prepare("UPDATE pro_payments SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(adminNote, id)
    res.json({ ok: true, message: `Pembayaran Pro ${payment.email} ditolak` })
  } catch (error) {
    console.error('Reject pro payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Add-on Akun (3 akun email siap pakai / 30 hari) ───────────────────────

function parseAddonAccountsJson(raw: string | null | undefined): Array<{ email: string; password: string; note?: string }> {
  try {
    const arr = JSON.parse(String(raw || '[]'))
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

router.get('/addon/payments', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare(`
      SELECT ap.id, ap.user_id, ap.amount, ap.status, ap.proof_note, ap.admin_note, ap.accounts,
             ap.period_start, ap.period_end, ap.created_at,
             u.email, u.name, u.plan AS user_plan
      FROM account_addon_payments ap
      JOIN users u ON u.id = ap.user_id
      ORDER BY CASE ap.status WHEN 'pending' THEN 0 ELSE 1 END, ap.created_at DESC
    `).all() as any[]
    res.json({
      payments: rows.map((p) => {
        const accounts = parseAddonAccountsJson(p.accounts)
        return {
          id: p.id,
          userId: p.user_id,
          amount: p.amount,
          status: p.status,
          proofNote: p.proof_note,
          adminNote: p.admin_note,
          periodStart: p.period_start,
          periodEnd: p.period_end,
          createdAt: p.created_at,
          email: p.email,
          name: p.name,
          userPlan: p.user_plan || 'free',
          accounts,
          accountsCount: accounts.length,
        }
      }),
    })
  } catch (error) {
    console.error('List addon payments error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Approve pengajuan add-on. Boleh menyertakan `accounts` (3 akun email)
// langsung saat approve; kalau kosong, admin bisa set nanti lewat endpoint
// /addon/payments/:id/accounts.
router.post('/addon/payments/:id/approve', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const rawAccounts = (req.body as any)?.accounts
    const accounts = rawAccounts !== undefined ? sanitizeAddonAccounts(rawAccounts) : undefined
    if (rawAccounts !== undefined && accounts && accounts.length === 0) {
      return res.status(400).json({ error: 'Daftar akun tidak valid — minimal 1 akun dengan email' })
    }
    const r = approveAddonPaymentRow(String(id), 'manual', accounts)
    if (!r.ok) {
      if (r.reason === 'sudah_approve') return res.status(400).json({ error: 'Pembayaran Add-on Akun ini sudah disetujui' })
      if (r.reason === 'tidak_ditemukan') return res.status(404).json({ error: 'Pembayaran Add-on Akun tidak ditemukan' })
      return res.status(400).json({ error: 'Pembayaran Add-on Akun tidak valid' })
    }
    res.json({ ok: true, message: `Add-on Akun ${r.email} disetujui — periode 30 hari aktif` })
  } catch (error) {
    console.error('Approve addon payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/addon/payments/:id/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const adminNote = String((req.body as any)?.admin_note || '').slice(0, 500)
    const payment = db.prepare(
      'SELECT ap.id, ap.user_id, ap.status, u.email FROM account_addon_payments ap JOIN users u ON u.id = ap.user_id WHERE ap.id = ?'
    ).get(id) as { id: number; user_id: number; status: string; email: string } | undefined
    if (!payment) return res.status(404).json({ error: 'Pembayaran Add-on Akun tidak ditemukan' })

    db.prepare("UPDATE account_addon_payments SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(adminNote, id)
    res.json({ ok: true, message: `Add-on Akun ${payment.email} ditolak` })
  } catch (error) {
    console.error('Reject addon payment error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Set/ganti 3 akun email yang diserahkan ke member (dipanggil setelah
// pembayaran disetujui). Hanya untuk payment yang sudah approved.
router.post('/addon/payments/:id/accounts', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const accounts = sanitizeAddonAccounts((req.body as any)?.accounts)
    if (accounts.length === 0) {
      return res.status(400).json({ error: 'Minimal 1 akun dengan email harus diisi' })
    }
    const payment = db.prepare(
      'SELECT ap.id, ap.status, u.email FROM account_addon_payments ap JOIN users u ON u.id = ap.user_id WHERE ap.id = ?'
    ).get(id) as { id: number; status: string; email: string } | undefined
    if (!payment) return res.status(404).json({ error: 'Pembayaran Add-on Akun tidak ditemukan' })
    if (payment.status !== 'approved') {
      return res.status(400).json({ error: 'Akun hanya bisa diserahkan untuk pembayaran yang sudah disetujui' })
    }

    db.prepare("UPDATE account_addon_payments SET accounts = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(JSON.stringify(accounts), id)

    db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', (SELECT user_id FROM account_addon_payments WHERE id = ?))").run(
      'Akun Add-on Sudah Siap',
      `Admin sudah menyerahkan akun email untuk periode Add-on Akun kamu. Buka menu Add-on Akun untuk melihat email & password.`,
      id,
    )
    res.json({ ok: true, message: `${accounts.length} akun disimpan untuk ${payment.email}` })
  } catch (error) {
    console.error('Set addon accounts error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Kirim ulang link verifikasi email untuk user yang belum verifikasi
router.post('/users/:id/resend-verification', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params

    const user = db.prepare('SELECT id, email, name, role, email_verified FROM users WHERE id = ?').get(id) as
      | { id: number; email: string; name: string; role: string; email_verified?: number }
      | undefined
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }
    if (user.email_verified) {
      return res.status(400).json({ error: 'Email user ini sudah terverifikasi' })
    }

    const devVerifyLink = await sendVerificationEmail(user)
    res.json({
      ok: true,
      message: `Link verifikasi dikirim ke ${user.email}`,
      ...(devVerifyLink && allowDevMailLink() ? { devVerifyLink } : {}),
    })
  } catch (error) {
    console.error('Resend verification error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Maintenance Routes ────────────────────────────────────────────

interface MaintenanceRow {
  id: number
  provider: string
  is_maintenance: number
  message: string
  updated_at: string
}

router.get('/maintenance', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare('SELECT provider, is_maintenance, message, updated_at FROM provider_maintenance ORDER BY provider').all() as MaintenanceRow[]
    res.json({
      maintenance: rows.map(r => ({
        provider: r.provider,
        isMaintenance: !!r.is_maintenance,
        message: r.message,
        updatedAt: r.updated_at,
      }))
    })
  } catch (error) {
    console.error('Get maintenance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/maintenance', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { provider, isMaintenance, message } = req.body || {}
    if (!provider) {
      return res.status(400).json({ error: 'Provider is required' })
    }

    db.prepare('UPDATE provider_maintenance SET is_maintenance = ?, message = ?, updated_at = CURRENT_TIMESTAMP WHERE provider = ?')
      .run(isMaintenance ? 1 : 0, message || '', provider)

    res.json({
      message: `Maintenance status updated for ${provider}`,
      provider,
      isMaintenance: !!isMaintenance,
      maintenanceMessage: message || '',
    })
  } catch (error) {
    console.error('Update maintenance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Public maintenance endpoint (no auth)
router.get('/public/maintenance', (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare('SELECT provider, is_maintenance, message FROM provider_maintenance WHERE is_maintenance = 1').all() as MaintenanceRow[]
    const result: Record<string, { isMaintenance: boolean; message: string }> = {}
    for (const row of rows) {
      result[row.provider] = {
        isMaintenance: true,
        message: row.message,
      }
    }
    res.json({ maintenance: result })
  } catch (error) {
    console.error('Public maintenance error:', error)
    res.json({ maintenance: {} })
  }
})

// GET /api/admin/analytics — usage analytics for admin dashboard
router.get('/analytics', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c
    const totalLogs = (db.prepare('SELECT COUNT(*) as c FROM generation_logs').get() as any).c
    const totalCredits = (db.prepare("SELECT COALESCE(SUM(credits),0) as c FROM generation_logs WHERE status = 'completed'").get() as any).c
    const completedCount = (db.prepare("SELECT COUNT(*) as c FROM generation_logs WHERE status = 'completed'").get() as any).c
    const failedCount = (db.prepare("SELECT COUNT(*) as c FROM generation_logs WHERE status = 'failed'").get() as any).c
    const pendingCount = (db.prepare("SELECT COUNT(*) as c FROM generation_logs WHERE status = 'pending'").get() as any).c

    const byProvider = db.prepare(
      "SELECT provider, COUNT(*) as count, COALESCE(SUM(credits),0) as credits, COUNT(CASE WHEN status='completed' THEN 1 END) as completed FROM generation_logs GROUP BY provider ORDER BY count DESC"
    ).all()

    const byModel = db.prepare(
      'SELECT model, provider, COUNT(*) as count, COALESCE(SUM(credits),0) as credits FROM generation_logs GROUP BY model ORDER BY count DESC LIMIT 20'
    ).all()

    const byDay = db.prepare(
      'SELECT DATE(created_at) as day, COUNT(*) as count, COALESCE(SUM(credits),0) as credits FROM generation_logs GROUP BY DATE(created_at) ORDER BY day DESC LIMIT 30'
    ).all()

    // Tanpa nama/email member: analytics admin cukup agregat.
    res.json({
      totalUsers, totalLogs, totalCredits, completedCount, failedCount, pendingCount,
      byProvider, byModel, byDay,
    })
  } catch (err: any) {
    console.error('[admin-analytics] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/analytics/funnel?days=7|30 — funnel kohort daftar -> top up
// approved -> generate sesudah top up, plus fitur terlaris & member aktif.
// Hanya admin; respons agregat tanpa data pribadi member.
router.get('/analytics/funnel', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const days = parseFunnelDays(req.query.days)
  if (!days) {
    return res.status(400).json({ error: 'Periode funnel harus 7 atau 30 hari' })
  }
  try {
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(buildAdminFunnel(days))
  } catch (err: any) {
    console.error('[admin-funnel] error:', err.message)
    res.status(500).json({ error: 'Gagal memuat analitik funnel' })
  }
})

// GET /api/admin/activity — recent activity feed across all users
router.get('/activity', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 20, 200)
    const offset = Math.max(0, Number(req.query.offset) || 0)
    const provider = req.query.provider as string | undefined
    const status = req.query.status as string | undefined
    const userId = req.query.user_id as string | undefined

    let where = `WHERE 1=1`
    const params: any[] = []

    if (provider) { where += ` AND g.provider = ?`; params.push(provider) }
    if (status) { where += ` AND g.status = ?`; params.push(status) }
    if (userId) { where += ` AND g.user_id = ?`; params.push(Number(userId)) }

    const totalRow = db.prepare(
      `SELECT COUNT(*) as c FROM generation_logs g LEFT JOIN users u ON g.user_id = u.id ${where}`
    ).get(...params) as { c: number }

    const logs = db.prepare(
      `SELECT g.*, u.name as user_name, u.email as user_email
      FROM generation_logs g
      LEFT JOIN users u ON g.user_id = u.id
      ${where} ORDER BY g.created_at DESC LIMIT ? OFFSET ?`
    ).all(...params, limit, offset)

    res.json({ logs, total: totalRow?.c ?? 0, limit, offset })
  } catch (err: any) {
    console.error('[admin-activity] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/users/bulk — bulk approve or delete users
router.post('/users/bulk', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { action, ids } = req.body as { action: 'approve' | 'delete'; ids: number[] }
    if (!action || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'Missing action or ids' })
    }
    if (!['approve', 'delete'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action' })
    }

    // Filter out admin users
    const placeholders = ids.map(() => '?').join(',')
    const admins = db.prepare(`SELECT id FROM users WHERE id IN (${placeholders}) AND role = 'admin'`).all(...ids) as { id: number }[]
    const adminIds = new Set(admins.map(a => a.id))
    const safeIds = ids.filter(id => !adminIds.has(id))

    if (safeIds.length === 0) {
      return res.status(400).json({ error: 'Cannot perform action on admin users' })
    }

    const safePlaceholders = safeIds.map(() => '?').join(',')
    if (action === 'approve') {
      db.prepare(
        `UPDATE users SET approved = 1, email_verified = 1, plan = 'pro', pro_since = COALESCE(pro_since, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id IN (${safePlaceholders})`
      ).run(...safeIds)
      res.json({ message: `${safeIds.length} user(s) approved`, skipped: adminIds.size })
    } else {
      db.prepare(`DELETE FROM users WHERE id IN (${safePlaceholders})`).run(...safeIds)
      res.json({ message: `${safeIds.length} user(s) deleted`, skipped: adminIds.size })
    }
  } catch (err: any) {
    console.error('[admin-bulk] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/export/users — export users as CSV
router.get('/export/users', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const users = db.prepare(
      `SELECT id, email, name, role, approved, email_verified, created_at, updated_at
       FROM users ORDER BY created_at DESC`
    ).all() as any[]

    const header = 'ID,Email,Name,Role,Approved,Email Verified,Created At,Updated At'
    const rows = users.map(u =>
      `${u.id},"${u.email}","${u.name}",${u.role},${u.approved ? 'Yes' : 'No'},${u.email_verified ? 'Yes' : 'No'},${u.created_at},${u.updated_at}`
    )

    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="users-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.send([header, ...rows].join('\n'))
  } catch (err: any) {
    console.error('[admin-export-users] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/export/activity — export activity logs as CSV
router.get('/export/activity', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 500, 5000)
    const logs = db.prepare(
      `SELECT g.*, u.name as user_name, u.email as user_email
       FROM generation_logs g
       LEFT JOIN users u ON g.user_id = u.id
       ORDER BY g.created_at DESC
       LIMIT ?`
    ).all(limit) as any[]

    const header = 'ID,User,Email,Provider,Model,Status,Credits,Error,Created At'
    const rows = logs.map(l =>
      `${l.id},"${l.user_name || ''}","${l.user_email || ''}",${l.provider || ''},${l.model || ''},${l.status || ''},${l.credits || 0},"${(l.error || '').replace(/"/g, '')}",${l.created_at || ''}`
    )

    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="activity-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.send([header, ...rows].join('\n'))
  } catch (err: any) {
    console.error('[admin-export-activity] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/export/analytics — export analytics summary as CSV
router.get('/export/analytics', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c
    const totalLogs = (db.prepare('SELECT COUNT(*) as c FROM generation_logs').get() as any).c
    const completedCount = (db.prepare("SELECT COUNT(*) as c FROM generation_logs WHERE status = 'completed'").get() as any).c
    const failedCount = (db.prepare("SELECT COUNT(*) as c FROM generation_logs WHERE status = 'failed'").get() as any).c
    const totalCredits = (db.prepare("SELECT COALESCE(SUM(credits),0) as c FROM generation_logs WHERE status = 'completed'").get() as any).c
    const byProvider = db.prepare(
      "SELECT provider, COUNT(*) as count, COUNT(CASE WHEN status='completed' THEN 1 END) as completed, COALESCE(SUM(credits),0) as credits FROM generation_logs GROUP BY provider ORDER BY count DESC"
    ).all() as any[]

    const header = 'Section,Key,Value'
    const lines: string[] = [
      header,
      `Summary,Total Users,${totalUsers}`,
      `Summary,Total Logs,${totalLogs}`,
      `Summary,Completed,${completedCount}`,
      `Summary,Failed,${failedCount}`,
      `Summary,Credits Used,${totalCredits}`,
      '',
      'Provider,Total,Completed,Credits',
      ...byProvider.map(p => `${p.provider},${p.count},${p.completed},${p.credits}`),
    ]

    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="analytics-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.send(lines.join('\n'))
  } catch (err: any) {
    console.error('[admin-export-analytics] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ─── Credit Management ─────────────────────────────────────────────

// GET /api/admin/credits — list all tokens with credits info
router.get('/credits', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const tokens = db.prepare(
      `SELECT id, provider, name, credits, credit_group, status, created_at, updated_at
       FROM tokens ORDER BY provider, name`
    ).all() as any[]

    // Summary per provider
    const summary = db.prepare(
      `SELECT provider,
              COUNT(*) as total,
              SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) as available,
              SUM(CASE WHEN credits IS NOT NULL THEN credits ELSE 0 END) as total_credits
       FROM tokens GROUP BY provider ORDER BY provider`
    ).all() as any[]

    res.json({ tokens, summary })
  } catch (err: any) {
    console.error('[admin-credits] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// PATCH /api/admin/credits/:id — update credits for a token
router.patch('/credits/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { credits, credit_group } = req.body as { credits?: number; credit_group?: string }

    const token = db.prepare('SELECT id, provider, name FROM tokens WHERE id = ?').get(id) as any
    if (!token) return res.status(404).json({ error: 'Token not found' })

    if (credits !== undefined) {
      if (!Number.isFinite(credits) || credits < 0) {
        return res.status(400).json({ error: 'Credits must be a non-negative number' })
      }
      db.prepare('UPDATE tokens SET credits = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(credits, id)
    }
    if (credit_group !== undefined) {
      db.prepare('UPDATE tokens SET credit_group = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(credit_group || null, id)
    }

    res.json({ ok: true, message: `Token ${token.name} updated` })
  } catch (err: any) {
    console.error('[admin-credits-update] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/credits/bulk — bulk update credits
router.post('/credits/bulk', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { ids, credits } = req.body as { ids: number[]; credits: number }
    if (!Array.isArray(ids) || ids.length === 0 || !Number.isFinite(credits) || credits < 0) {
      return res.status(400).json({ error: 'Invalid ids or credits' })
    }
    const placeholders = ids.map(() => '?').join(',')
    db.prepare(`UPDATE tokens SET credits = ?, updated_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders})`).run(credits, ...ids)
    res.json({ ok: true, message: `${ids.length} token(s) credits set to ${credits}` })
  } catch (err: any) {
    console.error('[admin-credits-bulk] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/credits/sync — sync credits from provider check results
// Accepts { provider, updates: [{ credits }] } — updates matched by provider + order
router.post('/credits/sync', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { provider, updates } = req.body as { provider: string; updates: { credits: number }[] }
    if (!provider || !Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ error: 'Missing provider or updates' })
    }
    // Get all tokens for this provider, ordered by id
    const tokens = db.prepare('SELECT id FROM tokens WHERE provider = ? ORDER BY id').all(provider) as { id: number }[]
    let synced = 0
    const stmt = db.prepare('UPDATE tokens SET credits = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    for (let i = 0; i < updates.length && i < tokens.length; i++) {
      if (typeof updates[i].credits === 'number') {
        stmt.run(updates[i].credits, tokens[i].id)
        synced++
      }
    }
    res.json({ ok: true, synced })
  } catch (err: any) {
    console.error('[admin-credits-sync] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/credits/import — import API key dari localStorage browser admin
// Body: { provider, tokens: [{ name, value }] }. Key duplikat (token_value sama
// pada provider yang sama) di-skip, sisanya INSERT sebagai token 'available'
// dengan credits NULL (diisi otomatis oleh /credits/sync hasil pengecekan saldo).
router.post('/credits/import', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { provider, tokens } = req.body as { provider: string; tokens: { name?: string; value: string }[] }
    if (!provider || !Array.isArray(tokens) || tokens.length === 0) {
      return res.status(400).json({ error: 'Missing provider or tokens' })
    }
    const allowed = db.prepare(
      "SELECT COUNT(*) n FROM pragma_table_info('tokens') WHERE name = 'provider'"
    ).get() // hanya penjagaan biar query di bawah gagal jelas kalau skema berubah
    void allowed
    const insert = db.prepare(
      "INSERT INTO tokens (provider, name, token_value, status) VALUES (?, ?, ?, 'available')"
    )
    const exists = db.prepare('SELECT id FROM tokens WHERE provider = ? AND token_value = ?')
    let imported = 0
    let skipped = 0
    const invalid: string[] = []
    for (const t of tokens) {
      const value = String(t?.value || '').trim()
      if (!value) { skipped++; continue }
      if (exists.get(provider, value)) { skipped++; continue }
      try {
        const name = (String(t?.name || '').trim() || `Key ${imported + skipped + 1}`).slice(0, 80)
        insert.run(provider, name, value)
        imported++
      } catch {
        // CHECK constraint provider (skema lama) menolak provider di luar daftar
        invalid.push(provider)
        break
      }
    }
    res.json({
      ok: true,
      imported,
      skipped,
      unsupported: invalid.length > 0 ? [...new Set(invalid)] : undefined,
      message: invalid.length > 0
        ? `${imported} key diimport; provider "${invalid[0]}" ditolak skema DB (CHECK constraint).`
        : `${imported} key diimport, ${skipped} duplikat/kosong dilewati`,
    })
  } catch (err: any) {
    console.error('[admin-credits-import] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/credits/reset — reset all credits to 0
router.post('/credits/reset', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const result = db.prepare('UPDATE tokens SET credits = 0, updated_at = CURRENT_TIMESTAMP').run()
    res.json({ ok: true, message: `${result.changes} token(s) credits reset to 0` })
  } catch (err: any) {
    console.error('[admin-credits-reset] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/credits/export — export credits as CSV
router.get('/credits/export', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const tokens = db.prepare(
      `SELECT id, provider, name, credits, credit_group, status, created_at
       FROM tokens ORDER BY provider, name`
    ).all() as any[]
    const header = 'ID,Provider,Name,Credits,Credit Group,Status,Created At'
    const rows = tokens.map(t =>
      `${t.id},${t.provider},"${t.name}",${t.credits ?? ''},${t.credit_group || ''},${t.status},${t.created_at}`
    )
    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="credits-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.send([header, ...rows].join('\n'))
  } catch (err: any) {
    console.error('[admin-credits-export] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ─── AI Studio (Gemini) ────────────────────────────────────────────
// Kunci ini dipakai relay /api/public/studio-ai, jadi nilainya hanya
// dilaporkan sebagai status — sama seperti kunci induk provider lain.
router.get('/studio-ai/key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(STUDIO_KEY_SETTING) as
      | { value: string }
      | undefined
    const stored = (row?.value || '').trim()
    const fromEnv = (process.env.GEMINI_API_KEY || '').trim()
    res.json({
      configured: !!(stored || fromEnv),
      source: stored ? 'database' : fromEnv ? 'env' : 'none',
      dailyCap: studioDailyCap(),
    })
  } catch (err: any) {
    console.error('[studio-ai-key] error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.put('/studio-ai/key', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const apiKey = typeof (req.body as any)?.apiKey === 'string' ? (req.body as any).apiKey.trim() : ''
    if (!apiKey) return res.status(400).json({ error: 'API key Gemini wajib diisi' })
    if (apiKey.length < 20) {
      return res.status(400).json({ error: 'API key Gemini terlalu pendek — tempel kunci utuh dari Google AI Studio' })
    }
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(STUDIO_KEY_SETTING, apiKey)
    res.json({ ok: true, configured: true })
  } catch (err: any) {
    console.error('[studio-ai-key] save error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/studio-ai/key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(STUDIO_KEY_SETTING)
    const fromEnv = (process.env.GEMINI_API_KEY || '').trim()
    res.json({ ok: true, configured: !!fromEnv, source: fromEnv ? 'env' : 'none' })
  } catch (err: any) {
    console.error('[studio-ai-key] clear error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── ElevenLabs langsung (Clone Voice/TTS tanpa Nexabot) ─────────────────
// Kunci operator untuk relay /api/public/elevenlabs; pola sama dengan kunci
// induk provider lain — status saja yang diekspos, nilai tidak pernah keluar.
router.get('/elevenlabs/master-key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, ...elevenlabsKeyStatus() })
  } catch (err: any) {
    console.error('[admin-elevenlabs-master-key] error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.put('/elevenlabs/master-key', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const apiKey = typeof (req.body as any)?.apiKey === 'string' ? (req.body as any).apiKey.trim() : ''
    if (!apiKey) return res.status(400).json({ error: 'API key ElevenLabs kosong' })
    if (apiKey.length < 20) return res.status(400).json({ error: 'API key ElevenLabs terlalu pendek — tempel kunci utuh' })
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(ELEVENLABS_KEY_SETTING, apiKey)
    console.log('[admin-elevenlabs-master-key] disimpan')
    res.json({ ok: true, message: 'Kunci ElevenLabs disimpan', ...elevenlabsKeyStatus() })
  } catch (err: any) {
    console.error('[admin-elevenlabs-master-key] save error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.delete('/elevenlabs/master-key', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(ELEVENLABS_KEY_SETTING)
    const status = elevenlabsKeyStatus()
    res.json({
      ok: true,
      message: status.source === 'env'
        ? 'Kunci dashboard dihapus; kunci dari .env server masih aktif'
        : 'Kunci ElevenLabs dihapus',
      ...status,
    })
  } catch (err: any) {
    console.error('[admin-elevenlabs-master-key] clear error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/elevenlabs/master-key/check', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, check: await checkElevenlabsKey() })
  } catch (err: any) {
    console.error('[admin-elevenlabs-master-key] check error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── MuseAI (MusangAPI) credentials (server-level) ───────────────────────
router.get('/muse/credentials', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try { res.json({ ok: true, ...museStatus() }) }
  catch (error) { console.error('[admin-muse] get:', error); res.status(500).json({ error: 'Internal server error' }) }
})
router.put('/muse/credentials', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : ''
    const base = typeof req.body?.base === 'string' ? req.body.base.trim() : ''
    if (!apiKey && !base) return res.status(400).json({ error: 'Isi apiKey atau base URL' })
    saveMuseCredentials(apiKey, base)
    res.json({ ok: true, ...museStatus() })
  } catch (error: any) {
    // Pesan validasi base URL memang untuk admin; error lain generik.
    if (error?.name === 'MuseBaseValidationError') return res.status(400).json({ error: error.message })
    console.error('[admin-muse] put:', error); res.status(500).json({ error: 'Internal server error' })
  }
})
router.delete('/muse/credentials', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try { deleteMuseCredentials(); res.json({ ok: true, ...museStatus() }) }
  catch (error) { console.error('[admin-muse] delete:', error); res.status(500).json({ error: 'Internal server error' }) }
})
router.post('/muse/credentials/check', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const r = await fetch(`${museStatus().base}/models`, {
      headers: { Authorization: `Bearer ${museApiKey()}` },
      signal: AbortSignal.timeout(15000),
    }).catch(() => null)
    if (!r || !r.ok) throw new Error(`MusangAPI tidak merespon (HTTP ${r?.status || '?'})`)
    res.json({ ok: true, message: 'MuseAI terhubung' })
  } catch (error: any) {
    res.status(502).json({ error: error?.message || 'Gagal mengecek MuseAI' })
  }
})

// ─── System Settings ───────────────────────────────────────────────
//
// ALLOWLIST, bukan denylist: formulir umum hanya boleh membaca/menulis enam
// key di bawah. Kredensial induk, fee, guard, dan key sensitif lain punya
// endpoint sendiri — key secret baru di masa depan tidak otomatis bocor
// lewat daftar ini.

const SETTINGS_ALLOWLIST: Record<string, (v: string) => boolean> = {
  membership_fee: (v) => /^\d{1,12}$/.test(v),
  app_name: (v) => v.length >= 1 && v.length <= 80,
  default_credits: (v) => /^\d{1,9}$/.test(v),
  max_credits_per_gen: (v) => /^\d{1,9}$/.test(v),
  maintenance_mode: (v) => v === 'true' || v === 'false',
  registration_open: (v) => v === 'true' || v === 'false',
}

// GET /api/admin/settings — hanya key allowlist formulir umum
router.get('/settings', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const keys = Object.keys(SETTINGS_ALLOWLIST)
    const rows = db
      .prepare(`SELECT key, value FROM app_settings WHERE key IN (${keys.map(() => '?').join(', ')})`)
      .all(...keys) as any[]
    const settings: Record<string, string> = {}
    rows.forEach((r) => { settings[r.key] = r.value })
    const maintenance = db.prepare('SELECT provider, is_maintenance, message FROM provider_maintenance ORDER BY provider').all() as any[]
    res.json({ settings, maintenance })
  } catch (err: any) {
    console.error('[admin-settings] error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// PUT /api/admin/settings — update settings (allowlist + atomik)
router.put('/settings', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { settings, maintenance } = (req.body || {}) as {
      settings?: Record<string, unknown>
      maintenance?: { provider: string; is_maintenance: boolean; message: string }[]
    }
    const bersih: Array<[string, string]> = []
    let diabaikan = 0
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
      for (const [key, value] of Object.entries(settings)) {
        const validasi = SETTINGS_ALLOWLIST[key]
        if (!validasi) { diabaikan++; continue }
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
          return res.status(400).json({ error: `Nilai ${key} tidak valid` })
        }
        const teks = String(value).trim()
        if (!validasi(teks)) return res.status(400).json({ error: `Nilai ${key} tidak valid` })
        bersih.push([key, teks])
      }
    }
    const maintenanceBersih = Array.isArray(maintenance)
      ? maintenance.filter((m) => m && typeof m.provider === 'string' && m.provider.length <= 60)
      : []
    db.transaction(() => {
      const upsert = db.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
      )
      for (const [key, value] of bersih) upsert.run(key, value)
      for (const m of maintenanceBersih) {
        db.prepare('UPDATE provider_maintenance SET is_maintenance = ?, message = ? WHERE provider = ?')
          .run(m.is_maintenance ? 1 : 0, String(m.message || '').slice(0, 300), m.provider)
      }
    })()
    res.json({ ok: true, message: 'Settings updated', ignored: diabaikan })
  } catch (err: any) {
    console.error('[admin-settings-update] error:', err.message)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/admin/health — system health dashboard data (no Node builtins — uses process only)
router.get('/health', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const osMod = await import('node:os')
    const upSec = osMod.uptime()
    const memTotal = osMod.totalmem()
    const memFree = osMod.freemem()
    const memUsed = memTotal - memFree
    const memPct = Math.round((memUsed / memTotal) * 100)
    const cpuList = osMod.cpus()
    const loadAvg = osMod.loadavg()

    // Database stats
    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c
    const totalTokens = (db.prepare('SELECT COUNT(*) as c FROM tokens').get() as any).c
    const totalLogs = (db.prepare('SELECT COUNT(*) as c FROM generation_logs').get() as any).c
    const recentLogs = (db.prepare(
      `SELECT COUNT(*) as c FROM generation_logs WHERE created_at >= datetime('now', '-24 hours')`
    ).get() as any).c
    const pendingPayments = (db.prepare(
      `SELECT COUNT(*) as c FROM membership_payments WHERE status = 'pending'`
    ).get() as any).c
    const pendingUsers = (db.prepare(
      `SELECT COUNT(*) as c FROM users WHERE approved = 0 AND role != 'admin'`
    ).get() as any).c

    // Provider maintenance
    const maintenance = db.prepare('SELECT provider, is_maintenance FROM provider_maintenance WHERE is_maintenance = 1').all() as any[]

    // Disk usage (approximate via db file size)
    const pathMod = await import('node:path')
    const fsMod = await import('node:fs')
    const dbPath = pathMod.join(process.cwd(), 'server', 'arkxmotion.db')
    let dbSize = 0
    try { dbSize = fsMod.statSync(dbPath).size } catch {}

    res.json({
      server: {
        uptime: Math.round(upSec),
        uptimeFormatted: `${Math.floor(upSec / 86400)}d ${Math.floor((upSec % 86400) / 3600)}h ${Math.floor((upSec % 3600) / 60)}m`,
        pid: process.pid,
        nodeVersion: process.version,
        platform: osMod.platform(),
        arch: osMod.arch(),
      },
      memory: {
        total: memTotal,
        used: memUsed,
        free: memFree,
        percentUsed: memPct,
        totalFormatted: `${Math.round(memTotal / 1024 / 1024)} MB`,
        usedFormatted: `${Math.round(memUsed / 1024 / 1024)} MB`,
      },
      cpu: {
        model: cpuList[0]?.model || 'Unknown',
        cores: cpuList.length,
        loadAvg: loadAvg.map((l: number) => Math.round(l * 100) / 100),
      },
      database: {
        size: dbSize,
        sizeFormatted: dbSize > 1024 * 1024 ? `${(dbSize / 1024 / 1024).toFixed(1)} MB` : `${(dbSize / 1024).toFixed(1)} KB`,
        totalUsers,
        totalTokens,
        totalLogs,
        recentLogs24h: recentLogs,
      },
      queue: {
        pendingPayments,
        pendingUsers,
        maintenanceProviders: maintenance.map((m: any) => m.provider),
      },
    })
  } catch (err: any) {
    console.error('[admin-health] error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ─── Notifications ──────────────────────────────────────────────────────
// GET /api/admin/notifications — list all notifications (admin)
router.get('/notifications', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const limit = Math.min(parseInt(_req.query.limit as string) || 50, 200)
    const offset = parseInt(_req.query.offset as string) || 0
    const rows = db.prepare(
      'SELECT n.*, u.email as user_email FROM notifications n LEFT JOIN users u ON n.user_id = u.id ORDER BY n.created_at DESC LIMIT ? OFFSET ?'
    ).all(limit, offset) as any[]
    const total = (db.prepare('SELECT COUNT(*) as c FROM notifications').get() as any).c
    res.json({ notifications: rows, total })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/notifications/unread — count unread for current user
router.get('/notifications/unread', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const isAdmin = req.user!.role === 'admin'
    let count: number
    if (isAdmin) {
      count = (db.prepare(
        `SELECT COUNT(*) as c FROM notifications WHERE read = 0 AND (target = 'all' OR target = 'admins')`
      ).get() as any).c
    } else {
      count = (db.prepare(
        `SELECT COUNT(*) as c FROM notifications WHERE read = 0 AND user_id = ? AND (target = 'all' OR target = 'users')`
      ).get(userId) as any).c
    }
    res.json({ count })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/admin/notifications/mine — notifications for current user
router.get('/notifications/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const isAdmin = req.user!.role === 'admin'
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100)
    let rows: any[]
    if (isAdmin) {
      rows = db.prepare(
        `SELECT * FROM notifications WHERE (target = 'all' OR target = 'admins') ORDER BY created_at DESC LIMIT ?`
      ).all(limit)
    } else {
      rows = db.prepare(
        `SELECT * FROM notifications WHERE user_id = ? AND (target = 'all' OR target = 'users') ORDER BY created_at DESC LIMIT ?`
      ).all(userId, limit)
    }
    const unread = (db.prepare(
      'SELECT COUNT(*) as c FROM notifications WHERE read = 0 AND (user_id = ? OR user_id IS NULL) AND (target = ? OR target = ?)'
    ).get(userId, isAdmin ? 'admins' : 'users', 'all') as any).c
    res.json({ notifications: rows, unread })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/notifications — send notification (admin)
router.post('/notifications', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { title, message, type = 'info', target = 'all', user_id = null } = req.body || {}
    if (!title || !message) return res.status(400).json({ error: 'Title and message are required' })
    const validTypes = ['info', 'warning', 'success', 'error', 'announcement']
    const validTargets = ['all', 'users', 'admins']
    if (!validTypes.includes(type)) return res.status(400).json({ error: 'Invalid notification type' })
    if (!validTargets.includes(target)) return res.status(400).json({ error: 'Invalid target' })
    const result = db.prepare(
      'INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, ?, ?, ?)'
    ).run(title.slice(0, 200), message.slice(0, 2000), type, target, user_id || null)
    res.status(201).json({ id: result.lastInsertRowid, ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/notifications/broadcast — broadcast to all users
router.post('/notifications/broadcast', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { title, message, type = 'announcement' } = req.body || {}
    if (!title || !message) return res.status(400).json({ error: 'Title and message are required' })
    const result = db.prepare(
      'INSERT INTO notifications (title, message, type, target) VALUES (?, ?, ?, ?)'
    ).run(title.slice(0, 200), message.slice(0, 2000), type, 'all')
    res.status(201).json({ id: result.lastInsertRowid, ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// PATCH /api/admin/notifications/:id/read — mark as read
router.patch('/notifications/:id/read', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(req.params.id)
    res.json({ ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// DELETE /api/admin/notifications/:id — delete notification
router.delete('/notifications/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM notifications WHERE id = ?').run(req.params.id)
    res.json({ ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/admin/notifications/clear-all — clear all notifications (admin)
router.post('/notifications/clear-all', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM notifications').run()
    res.json({ ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// ─── Harga semua provider (ARKX SV labs/ARKX PSbot/RunningHub/CreatePulse) ─────────────
// Semua harga yang dipotong dari wallet member bisa diubah tanpa deploy.
// Disimpan di app_settings (lihat lib/providerPricing.ts) — `flat` hanya untuk
// RunningHub; `default`/`models` untuk yang lain.

router.get('/provider-pricing', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, providers: getAllProviderPricing() })
  } catch (error) {
    console.error('Get provider pricing error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/provider-pricing', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { provider, flat, default: def, models } = (req.body || {}) as {
      provider?: unknown
      flat?: unknown
      default?: unknown
      models?: unknown
    }
    const p = String(provider || '') as ProviderId
    if (!PROVIDER_IDS.includes(p)) {
      return res.status(400).json({ error: `Provider tidak dikenal: ${provider}` })
    }
    const pricing = setProviderPricing(p, { flat, default: def, models })
    res.json({ ok: true, provider: p, pricing })
  } catch (error: any) {
    console.error('Set provider pricing error:', error)
    // Pesan validasi memang untuk admin.
    res.status(400).json({ error: error?.message || 'Internal server error' })
  }
})

router.post('/provider-pricing/reset', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { provider } = (req.body || {}) as { provider?: unknown }
    const p = String(provider || '') as ProviderId
    if (!PROVIDER_IDS.includes(p)) {
      return res.status(400).json({ error: `Provider tidak dikenal: ${provider}` })
    }
    res.json({ ok: true, provider: p, pricing: resetProviderPricing(p) })
  } catch (error) {
    console.error('Reset provider pricing error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Sinkronisasi harga ARKX Studio (UniverseAI) ────────────────────────────
// Status snapshot/antrean harga yang ditahan pengaman + approve/reject.
// Mode sinkron diatur env UNIVERSEAI_PRICE_SYNC_MODE (off|observe|apply).

router.get('/universeai-price-sync', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, ...getUniverseAiPriceSyncStatus() })
  } catch (error) {
    console.error('Get universeai price sync error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/universeai-price-sync/run', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const result = await runUniverseAiPriceSync()
    res.json({ ok: result.ok, result, ...getUniverseAiPriceSyncStatus() })
  } catch (error) {
    console.error('Run universeai price sync error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/universeai-price-sync/approve', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const combo = String((req.body || {}).combo || '')
  if (!approveHeldUniverseAiPrice(combo)) return res.status(404).json({ error: 'Combo tidak ada di antrean' })
  res.json({ ok: true, ...getUniverseAiPriceSyncStatus() })
})

router.post('/universeai-price-sync/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const combo = String((req.body || {}).combo || '')
  if (!rejectHeldUniverseAiPrice(combo)) return res.status(404).json({ error: 'Combo tidak ada di antrean' })
  res.json({ ok: true, ...getUniverseAiPriceSyncStatus() })
})

export default router
