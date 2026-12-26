/**
 * License Guard — lapisan pemeriksaan akses SEBELUM fitur generate,
 * khusus member MONTHLY_LICENSE (License System V1).
 *
 * Aturan proteksi existing (addendum):
 *  - Member EXISTING (tanpa baris license_memberships) SELALU lolos.
 *  - Admin selalu lolos.
 *  - Request tanpa Bearer token / token tidak sah DITERUSKAN apa adanya —
 *    perilaku route existing (termasuk 401 authenticateToken masing-masing)
 *    tidak diubah oleh guard ini sama sekali.
 *  - Method baca (GET/HEAD/OPTIONS) selalu lolos: dashboard, saldo, status
 *    lisensi, dan halaman pembayaran tetap bisa dibuka member yang lisensinya
 *    mati.
 *  - Endpoint pembayaran/top-up/refund BUKAN generate dan tidak dijaga di
 *    sini, jadi member expired tetap bisa membayar lisensi/top-up.
 *  - Saklar app_settings license_guard_enabled='0' mematikan guard total
 *    (rollback tanpa deploy).
 *
 * Yang dijaga hanya POST generate: semua relay /api/public/* (kecuali
 * webhook/maintenance/pricing/stats), deduct wallet provider
 * (…/deduct), /api/tts, /api/chatgpt, /api/dola, pembuatan generation
 * job, dan endpoint generate server-side yang memotong saldo/kuota tanpa
 * lewat /deduct: Affiliate Automation (start/bulk-start/scripts) dan
 * Shorts Studio (POST /api/shorts/jobs). CRUD, /fail (refund),
 * /complete, bulk-stop, dan hapus job tidak dijaga.
 */
import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { getLicenseState, isLicenseGuardEnabled, getLicenseFee } from '../lib/license.js'

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET env var is required')
  return secret
}

const PUBLIC_EXEMPT_PREFIXES = ['/api/public/velianpay/webhook', '/api/public/maintenance', '/api/public/pricing', '/api/public/stats', '/api/public/status']

/**
 * Apakah request ini termasuk "fitur generate" yang dijaga guard?
 * Murni fungsi path+method supaya bisa dites tanpa HTTP.
 */
export function isGuardedGenerateRequest(method: string, rawPath: string): boolean {
  const m = String(method || '').toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false
  const path = String(rawPath || '').split('?')[0]

  // Pembayaran lisensi sendiri, auth, top-up, admin, ingest pembayaran:
  // tidak pernah dijaga.
  if (
    path.startsWith('/api/license') ||
    path.startsWith('/api/auth') ||
    path.startsWith('/api/membership') ||
    path.startsWith('/api/payments') ||
    path.startsWith('/api/admin') ||
    path.startsWith('/api/cron')
  ) {
    return false
  }
  if (PUBLIC_EXEMPT_PREFIXES.some((p) => path === p || path.startsWith(p + '/'))) return false

  // Relay publik provider (generate/upload/proxy POST).
  if (path.startsWith('/api/public/')) return true
  // Potong saldo per generate di semua wallet provider (nexabot/seavi/posbot/
  // runninghub/kie/clipper/createpulse/muse …). /topup dan /refund tidak ikut.
  if (path.endsWith('/deduct')) return true
  // Pembuatan job/antrean generate.
  if (path === '/api/generation-jobs') return true
  // Shorts Studio: POST /jobs memotong wallet + menjalankan pipeline.
  if (m === 'POST' && path === '/api/shorts/jobs') return true
  // Affiliate Automation: start/bulk-start memotong wallet di server,
  // scripts memakai kuota AI — ketiganya generate, bukan CRUD.
  if (
    m === 'POST' &&
    (/^\/api\/affiliate-auto\/variants\/\d+\/start$/.test(path) ||
      /^\/api\/affiliate-auto\/campaigns\/\d+\/bulk-start$/.test(path) ||
      /^\/api\/affiliate-auto\/campaigns\/\d+\/scripts$/.test(path))
  ) return true
  // TTS studio + chat AI.
  if (path === '/api/tts' || path.startsWith('/api/chatgpt') || path.startsWith('/api/dola')) return true
  return false
}

function pathnameOf(req: Request): string {
  const url = (req as any).originalUrl || req.url || ''
  return String(url).split('?')[0]
}

export const licenseGuard = (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!isLicenseGuardEnabled()) return next()
    if (!isGuardedGenerateRequest(req.method, pathnameOf(req))) return next()

    const authHeader = req.headers['authorization']
    const token = authHeader && authHeader.split(' ')[1]
    // Tanpa token: jaga perilaku existing persis (relay berkunci klien sendiri,
    // route yang mewajibkan JWT akan menjawab 401 sendiri).
    if (!token) return next()

    let decoded: { id: number; role: string }
    try {
      decoded = jwt.verify(token, getJwtSecret()) as { id: number; role: string }
    } catch {
      return next()
    }
    if (!decoded?.id || decoded.role === 'admin') return next()

    const state = getLicenseState(decoded.id)
    if (state.kind !== 'MONTHLY_LICENSE' || state.isActive) return next()

    return res.status(403).json({
      error: 'Lisensi bulanan kamu belum aktif atau sudah berakhir. Perpanjang lisensi untuk memakai fitur generate.',
      code: 'LICENSE_INACTIVE',
      license: {
        kind: state.kind,
        status: state.status,
        periodEnd: state.periodEnd,
        fee: getLicenseFee(),
        periodDays: 30,
        paymentPath: '/license',
      },
    })
  } catch (e) {
    // Kegagalan pemeriksaan lisensi TIDAK BOLEH mengunci member existing.
    console.warn('[license-guard] pemeriksaan gagal, request diteruskan:', e)
    return next()
  }
}
