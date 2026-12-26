import { Router, type NextFunction, type Request, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { requireMaamPro } from './maam.js'
import {
  createMaamAccount,
  deleteMaamAccount,
  listMaamAccounts,
  saveMaamAccountStatus,
  saveMaamSecret,
  updateMaamAccount,
} from '../lib/maamAccounts.js'
import type { MaamProvider } from '../lib/maamTypes.js'
import type { MuseQuotaDetail } from '../lib/maamMuseQuota.js'
import { dotPkce, exchangeDotCode } from '../lib/maamProtocols/dot.js'
import { protocolFor } from '../lib/maamProtocols/index.js'
import { getMaamAccountRow, getMaamCredentials } from '../lib/maamAccounts.js'
import {
  addGroupMemory,
  createMaamGroup,
  createGroupTask,
  deleteGroupMemory,
  deleteGroupTask,
  deleteGroupTemplate,
  deleteMaamGroup,
  instantiateGroupTemplate,
  listGroupMemory,
  listGroupRuns,
  listGroupTasks,
  listGroupTemplates,
  listMaamDirectMessages,
  listMaamGroupMessages,
  listMaamGroups,
  saveGroupAsTemplate,
  updateGroupTask,
  updateMaamGroup,
  updateMaamWorkflow,
} from '../lib/maamGroups.js'
import { assertRunOwner, resolveMaamApproval, routeMembers, startDirectRun, startGroupRun, subscribeRun } from '../lib/maamOrchestrator.js'
import {
  createMaamSchedule,
  deleteMaamSchedule,
  listMaamSchedules,
  updateMaamSchedule,
} from '../lib/maamScheduler.js'
import {
  dispatcherForAccount,
  resolveMaamProxy,
  testMaamProxyNode,
  validateMaamProxyUrl,
  encodeProxyUrlForStorage,
  decodeProxyUrlFromStorage,
  hapusMaamProxyPool,
} from '../lib/maamProxy.js'
import {
  connectMuseNoise,
  guessMimeByName,
  MuseAuthError,
  MuseFallbackError,
  readMuseFsFile,
  SERVICE_DAEMON,
} from '../lib/maamProtocols/museNoise.js'
import { exportMaamBundle, importMaamBundle } from '../lib/maamSync.js'
import { addGroupFile, listGroupFiles, removeGroupFile } from '../lib/maamGroupFiles.js'
import {
  MAAM_ATTACHMENT_MAX_BYTES,
  listMaamAttachments,
  resolveMaamAttachments,
  saveMaamAttachment,
} from '../lib/maamAttachments.js'
import type { MaamAccount } from '../lib/maamTypes.js'
import { fingerprintMaamSecret, isMaamEncryptionConfigured } from '../lib/maamCrypto.js'
import { emailFromCookieHeader } from '../lib/maamEmail.js'
import {
  connectVpnProfile,
  deleteVpnProfile,
  disconnectVpnProfile,
  listVpnProfiles,
  saveVpnProfile,
  singboxStatus,
  testVpnProfile,
} from '../lib/maamVpn.js'
import { maamEnabled } from '../lib/maamConfig.js'
import { stagingOrigin, stagingToken, stagingUrl } from '../lib/maamStaging.js'
import { UploadError } from '../lib/uploadGuards.js'
import db from '../db.js'

const router = Router()

const PROVIDERS: MaamProvider[] = ['muse', 'hark', 'cue', 'dot', 'xiaodou']
const SECRET_KINDS = ['cookie', 'token', 'oauth', 'api_key'] as const

/**
 * Refresh status + kuota akun di latar belakang setelah cookie disimpan
 * (tempel manual / browser-capture). Tidak memblokir respons — daftar akun
 * yang dimuat berikutnya sudah menampilkan hasil refresh bila selesai.
 * Kegagalan (mis. endpoint kuota Muse tidak merespons) dibiarkan: Uji
 * manual tetap jadi jalur refresh yang eksplisit.
 */
function refreshAccountStatusInBackground(uid: number, id: number): void {
  void (async () => {
    try {
      const account = getMaamAccountRow(uid, id)
      const creds = await getMaamCredentials(uid, id)
      const status = await protocolFor(account.provider).status(account, creds)
      await saveMaamAccountStatus(uid, id, status.auth, (status.quota as MuseQuotaDetail | null) ?? null, status.email)
    } catch {
      // Abaikan — status tetap bisa diperbarui lewat Uji.
    }
  })()
}

/**
 * Kode error spesifik untuk kegagalan yang diketahui, supaya frontend bisa
 * menampilkan penyebabnya secara menetap (bukan toast 4 detik) dan server
 * bisa dilacak lewat request-id — tanpa membocorkan isi secret apa pun.
 * Murni, supaya bisa diuji langsung.
 */
export function maamErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  if (error.message === 'MAAM_ENCRYPTION_KEY belum dikonfigurasi') return 'ENCRYPTION_KEY_MISSING'
  if (error.message.startsWith('MAAM_ENCRYPTION_KEY harus')) return 'ENCRYPTION_KEY_INVALID'
  return undefined
}

function fail(res: Response, error: unknown): Response {
  const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  if (error instanceof Error && (error.message === 'not found' || error.message === 'forbidden')) {
    return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND', requestId })
  }
  if (error instanceof Error && error.message === 'ACCOUNT_LIMIT') {
    return res.status(429).json({ error: 'Batas akun Multi-Agent tercapai (100/user)', code: 'ACCOUNT_LIMIT', requestId })
  }
  if (error instanceof Error && error.message === 'Unauthorized') {
    return res.status(401).json({ error: 'Unauthorized', code: 'UNAUTHORIZED', requestId })
  }
  if (error instanceof UploadError) {
    return res.status(error.status).json({ error: error.message, code: 'UPLOAD_REJECTED', requestId })
  }
  if (error instanceof Error && /^(Proxy |Port proxy|Alamat proxy|Passphrase|Bundle|Ukuran bundle|Iterations|Batas run|Jadwal|Nama |Provider |Nilai secret|Cookie|Format )/.test(error.message)) {
    return res.status(400).json({ error: error.message, code: 'VALIDATION_ERROR', requestId })
  }
  const code = maamErrorCode(error)
  if (code) {
    // Kegagalan yang diketahui (mis. kunci enkripsi belum dikonfigurasi):
    // pesannya aman ditampilkan — tidak mengandung isi secret.
    console.error(`[maam] error ${requestId}:`, error instanceof Error ? error.message : error)
    return res.status(500).json({ error: error instanceof Error ? error.message : 'Internal server error', code, requestId })
  }
  console.error(`[maam] error ${requestId}:`, error instanceof Error ? error.message : error)
  return res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR', requestId })
}

function ownedCheck(userId: number, accountId: number): void {
  const row = db.prepare('SELECT 1 FROM maam_accounts WHERE id = ? AND user_id = ?')
    .get(accountId, userId)
  if (!row) throw new Error('not found')
}

/** Callback tidak memakai Bearer: identitas dibuktikan oleh state yang disimpan server. */
router.get('/oauth/:provider/callback', async (req: Request, res: Response) => {
  if (!maamEnabled()) return res.status(503).send('Fitur Multi-Agent belum aktif di server')
  try {
    const provider = String(req.params.provider || '')
    const state = String(req.query.state || '')
    const code = String(req.query.code || '')
    if (!code) return res.status(400).send('State OAuth tidak valid atau kadaluarsa')
    // Konsumsi state secara atomik: hanya satu callback yang berhasil memakai state yang sama.
    const row = db.transaction(() => {
      const found = db.prepare('SELECT * FROM maam_oauth_states WHERE state = ? AND expires_at > ?')
        .get(state, Date.now()) as {
          user_id: number
          provider: string
          account_id: number
          code_verifier: string
        } | undefined
      if (!found) return undefined
      const deleted = db.prepare('DELETE FROM maam_oauth_states WHERE state = ? AND expires_at > ?')
        .run(state, Date.now())
      return deleted.changes > 0 ? found : undefined
    })()
    if (!row || row.provider !== provider) return res.status(400).send('State OAuth tidak cocok')
    if (provider === 'dot') {
      // Exchange token lewat proxy/VPN akun bila terpasang — IP penukar kode
      // harus konsisten dengan IP pemakaian akun nantinya.
      let dispatcher: unknown
      try {
        dispatcher = await dispatcherForAccount(getMaamAccountRow(row.user_id, row.account_id))
      } catch { /* tanpa proxy akun */ }
      const tokens = await exchangeDotCode(code, row.code_verifier, dispatcher)
      await saveMaamSecret(row.user_id, row.account_id, 'oauth', JSON.stringify({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: Date.now() + 3600_000,
      }))
      return res.redirect('/tools/multi-agent?oauth=ok')
    }
    // Hark/Cue tidak punya code exchange di web: kode mentah bukan kredensial yang valid.
    res.status(400).send('Login otomatis belum tersedia — gunakan import cookie/token di akun ini')
  } catch (e) { fail(res, e) }
})

router.use(authenticateToken)
router.use(requireMaamPro)

function userId(req: AuthRequest): number {
  const id = req.user?.id
  if (!id) throw new Error('Unauthorized')
  return id
}

router.get('/state', async (req: AuthRequest, res: Response) => {
  try {
    // Satu-satunya endpoint yang menjawab saat fitur nonaktif (UI menampilkan
    // panel "belum aktif" dari flag ini) — sisanya digerbang di bawah.
    if (!maamEnabled()) return res.json({ enabled: false, encryptionConfigured: isMaamEncryptionConfigured(), accounts: [] })
    res.json({ enabled: true, encryptionConfigured: isMaamEncryptionConfigured(), accounts: await listMaamAccounts(userId(req)) })
  } catch (e) { fail(res, e) }
})

// Gerbang MAAM_ENABLED untuk semua endpoint data berikutnya: tanpa flag ini
// fitur tidak bisa dimatikan dari server (dulu enabled selalu true).
router.use((_req: Request, res: Response, next: NextFunction) => {
  if (!maamEnabled()) {
    return res.status(503).json({ error: 'Fitur Multi-Agent belum aktif di server', code: 'MAAM_DISABLED' })
  }
  next()
})

router.get('/accounts', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ accounts: await listMaamAccounts(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.post('/accounts', async (req: AuthRequest, res: Response) => {
  try {
    const provider = String(req.body?.provider || '')
    if (!PROVIDERS.includes(provider as MaamProvider)) {
      return res.status(400).json({ error: 'Provider tidak dikenal' })
    }
    const alias = String(req.body?.alias || '').trim().slice(0, 80) || provider
    const account = await createMaamAccount(userId(req), {
      provider: provider as MaamProvider,
      alias,
      email: req.body?.email ? String(req.body.email).trim().slice(0, 254) : undefined,
      uuid: req.body?.uuid ? String(req.body.uuid).slice(0, 120) : undefined,
      role: req.body?.role ? String(req.body.role).slice(0, 80) : undefined,
      instructions: req.body?.instructions ? String(req.body.instructions).slice(0, 2000) : undefined,
      timezone: req.body?.timezone ? String(req.body.timezone).trim().slice(0, 64) : undefined,
      // Frontend mengirim camelCase (dailyLimit/quotaPausePercent); terima
      // keduanya agar batas yang diisi di form tidak diam-diam terbuang.
      dailyLimit: req.body?.daily_limit !== undefined ? Number(req.body.daily_limit)
        : req.body?.dailyLimit !== undefined ? Number(req.body.dailyLimit) : undefined,
      quotaPausePercent: req.body?.quota_pause_percent !== undefined ? Number(req.body.quota_pause_percent)
        : req.body?.quotaPausePercent !== undefined ? Number(req.body.quotaPausePercent) : undefined,
    })
    res.status(201).json(account)
  } catch (e) { fail(res, e) }
})

router.patch('/accounts/:id', async (req: AuthRequest, res: Response) => {
  try {
    const patch: Record<string, unknown> = {}
    for (const key of ['alias', 'email', 'proxy_url', 'lightweight_chat', 'active_agent', 'role', 'instructions', 'timezone', 'daily_limit', 'quota_pause_percent']) {
      if (req.body?.[key] !== undefined) patch[key] = req.body[key]
    }
    res.json(await updateMaamAccount(userId(req), Number(req.params.id), patch))
  } catch (e) { fail(res, e) }
})

router.delete('/accounts/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteMaamAccount(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/accounts/:id/secrets', async (req: AuthRequest, res: Response) => {
  try {
    const kind = String(req.body?.kind || '')
    if (!(SECRET_KINDS as readonly string[]).includes(kind)) {
      return res.status(400).json({ error: 'Jenis secret tidak dikenal' })
    }
    const value = String(req.body?.value || '')
    if (!value) return res.status(400).json({ error: 'Nilai secret kosong' })
    const id = Number(req.params.id)
    ownedCheck(userId(req), id)
    await saveMaamSecret(userId(req), id, kind as typeof SECRET_KINDS[number], value)
    refreshAccountStatusInBackground(userId(req), id)
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.get('/oauth/:provider/start', (req: AuthRequest, res: Response) => {
  try {
    const provider = String(req.params.provider || '')
    if (!['hark', 'cue', 'dot'].includes(provider)) {
      return res.status(400).json({ error: 'Provider OAuth tidak dikenal' })
    }
    const accountId = Number(req.query.account_id || 0)
    if (!accountId) return res.status(400).json({ error: 'account_id wajib diisi' })
    ownedCheck(userId(req), accountId)
    const { verifier, challenge, state } = dotPkce()
    db.prepare(
      'INSERT INTO maam_oauth_states (state, user_id, provider, account_id, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(state, userId(req), provider, accountId, verifier, Date.now() + 10 * 60 * 1000)

    if (provider === 'dot') {
      const clientId = process.env.MAAM_DOT_CLIENT_ID || 'app_EMoamEEZEWlj'
      const redirect = encodeURIComponent(`${process.env.APP_URL || ''}/api/maam/oauth/dot/callback`)
      const url = `https://auth.openai.com/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${redirect}&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`
      // UI memanggil endpoint ini dengan Bearer lalu menavigasi ke url —
      // membuka URL endpoint langsung di browser tidak membawa token (401).
      if (String(req.query.format || '') === 'json') return res.json({ url })
      return res.redirect(url)
    }
    const official = provider === 'cue' ? 'https://cue.im/login' : 'https://app.hark.com/login'
    res.redirect(`${official}?state=${encodeURIComponent(state)}`)
  } catch (e) { fail(res, e) }
})

/**
 * Capture sesi dari extension browser (login di situs provider, bukan tempel manual).
 * Extension mengirim cookie HttpOnly yang tidak bisa dibaca halaman web biasa;
 * endpoint ini mendaftarkan akunnya otomatis (dedupe via fingerprint cookie).
 */
router.post('/browser-capture', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const provider = String(req.body?.provider || '')
    if (!PROVIDERS.includes(provider as MaamProvider)) {
      return res.status(400).json({ error: 'Provider tidak dikenal' })
    }
    const cookies = String(req.body?.cookies || '').trim()
    if (cookies.length < 10 || cookies.length > 65536 || !cookies.includes('=')) {
      return res.status(400).json({ error: 'Cookies tidak valid' })
    }
    const fingerprint = fingerprintMaamSecret(cookies)
    const existing = db.prepare(
      `SELECT s.account_id FROM maam_secrets s
       JOIN maam_accounts a ON a.id = s.account_id
       WHERE s.user_id = ? AND a.provider_id = ? AND s.kind = 'cookie' AND s.fingerprint = ?`,
    ).get(uid, provider, fingerprint) as { account_id: number } | undefined
    // Email dibaca otomatis dari sesi yang baru ditangkap (claim JWT cookie
    // atau cookie bernama email) — user tidak perlu mengetik apa pun.
    const detectedEmail = emailFromCookieHeader(cookies)
    if (existing) {
      await saveMaamSecret(uid, existing.account_id, 'cookie', cookies)
      if (detectedEmail) await updateMaamAccount(uid, existing.account_id, { email: detectedEmail })
      refreshAccountStatusInBackground(uid, existing.account_id)
      return res.json({ created: false, accountId: existing.account_id })
    }
    const alias = String(req.body?.aliasHint || '')
      .replace(/[\u0000-\u001f]/g, '')
      .trim()
      .slice(0, 80) || 'Muse (Browser)'
    const account = await createMaamAccount(uid, {
      provider: provider as MaamProvider,
      alias,
      email: detectedEmail || undefined,
    })
    await saveMaamSecret(uid, account.id, 'cookie', cookies)
    refreshAccountStatusInBackground(uid, account.id)
    res.status(201).json({ created: true, accountId: account.id })
  } catch (e) { fail(res, e) }
})

router.post('/accounts/:id/test', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const account = getMaamAccountRow(uid, id)
    const creds = await getMaamCredentials(uid, id)
    const status = await protocolFor(account.provider).status(account, creds)
    // Simpan hasil Uji supaya daftar akun menampilkan status + kuota terbaru.
    // Kegagalan simpan tidak menggagalkan respons Uji itu sendiri.
    try {
      await saveMaamAccountStatus(uid, id, status.auth, (status.quota as MuseQuotaDetail | null) ?? null, status.email)
    } catch {
      // Abaikan — status tetap dikembalikan ke UI.
    }
    res.json(status)
  } catch (e) { fail(res, e) }
})

router.get('/groups', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ groups: await listMaamGroups(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups', async (req: AuthRequest, res: Response) => {
  try {
    const group = await createMaamGroup(userId(req), {
      name: String(req.body?.name || 'Grup'),
      memberAccountIds: Array.isArray(req.body?.memberAccountIds) ? req.body.memberAccountIds.map(Number) : [],
      members: Array.isArray(req.body?.members)
        ? req.body.members.map((m: any) => ({
            accountId: Number(m.accountId),
            role: m.role ? String(m.role).slice(0, 80) : undefined,
            instructions: m.instructions ? String(m.instructions).slice(0, 2000) : undefined,
          }))
        : undefined,
      workflow: req.body?.workflow,
      maxRelayHops: req.body?.maxRelayHops ? Number(req.body.maxRelayHops) : undefined,
      maxRunChars: req.body?.maxRunChars !== undefined ? Number(req.body.maxRunChars) : undefined,
      dailyRunLimit: req.body?.dailyRunLimit !== undefined ? Number(req.body.dailyRunLimit) : undefined,
      quotaPausePercent: req.body?.quotaPausePercent !== undefined ? Number(req.body.quotaPausePercent) : undefined,
      autoChain: req.body?.autoChain !== undefined ? !!req.body.autoChain : undefined,
      autoChainMax: req.body?.autoChainMax !== undefined ? Number(req.body.autoChainMax) : undefined,
      autoChainApproval: req.body?.autoChainApproval !== undefined ? !!req.body.autoChainApproval : undefined,
    })
    res.status(201).json(group)
  } catch (e) { fail(res, e) }
})

// ── Akses web staging grup ────────────────────────────────────────────────
// URL /staging/<grup>/ kini butuh token per grup (HMAC dari MAAM_STAGING_SECRET).
// Endpoint ber-auth ini memasang cookie HttpOnly untuk path staging grup lalu
// mengalihkan ke halaman aslinya — link & iframe tidak lagi bisa ditebak.
router.get('/groups/:id/staging', (req: AuthRequest, res: Response) => {
  try {
    const groupId = Number(req.params.id)
    const milik = db.prepare('SELECT 1 FROM maam_groups WHERE id = ? AND user_id = ?').get(groupId, userId(req))
    if (!milik) return res.status(404).json({ error: 'Not found' })
    const token = stagingToken(groupId)
    if (!token) return res.status(503).json({ error: 'Staging belum dikonfigurasi di server' })
    const https = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || req.secure
    res.cookie(`arkx_staging_${groupId}`, token, {
      httpOnly: true,
      secure: https,
      sameSite: 'lax',
      path: `/staging/${groupId}/`,
      maxAge: 24 * 60 * 60 * 1000,
    })
    // Origin staging terpisah: cookie di origin utama tidak berlaku di sana,
    // jadi URL membawa token sekali pakai yang router tukar jadi cookie +
    // path ber-token. Satu origin: cukup path, cookie di atas yang bekerja
    // (router mengalihkan ke path ber-token untuk dokumen sandbox).
    const url = stagingOrigin() ? stagingUrl(groupId) : `/staging/${groupId}/`
    if (String(req.query.format || '') === 'json') return res.json({ url })
    res.redirect(302, url)
  } catch (e) { fail(res, e) }
})

// ── Papan tugas tim ────────────────────────────────────────────────────────
router.get('/groups/:id/tasks', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ tasks: await listGroupTasks(userId(req), Number(req.params.id)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/tasks', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const gid = Number(req.params.id)
    // Auto-assign by role: tugas tanpa PIC diarahkan ke anggota yang perannya
    // paling cocok dengan judul (router yang sama dengan run grup).
    let assigneeAccountId = req.body?.assigneeAccountId ? Number(req.body.assigneeAccountId) : null
    if (!assigneeAccountId) {
      try {
        const g = (await listMaamGroups(uid)).find((x) => x.id === gid)
        if (g && g.members.length > 0) {
          const pool = g.members.map((id, idx) => ({
            account: getMaamAccountRow(uid, id),
            role: g.memberDetails?.[idx]?.role || '',
            instructions: g.memberDetails?.[idx]?.instructions || '',
          }))
          const picks = routeMembers(String(req.body?.title || ''), pool)
          if (picks[0]) assigneeAccountId = picks[0].member.account.id
        }
      } catch { /* auto-assign best-effort; tugas tetap dibuat */ }
    }
    const task = await createGroupTask(uid, gid, {
      title: String(req.body?.title || ''),
      detail: req.body?.detail ? String(req.body.detail) : '',
      assigneeAccountId,
      dependsOn: req.body?.dependsOn ? Number(req.body.dependsOn) : null,
    })
    res.status(201).json({ task })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.patch('/tasks/:id', async (req: AuthRequest, res: Response) => {
  try {
    const task = await updateGroupTask(userId(req), Number(req.params.id), {
      title: req.body?.title !== undefined ? String(req.body.title) : undefined,
      detail: req.body?.detail !== undefined ? String(req.body.detail) : undefined,
      status: req.body?.status,
      assigneeAccountId: req.body?.assigneeAccountId !== undefined
        ? (req.body.assigneeAccountId ? Number(req.body.assigneeAccountId) : null)
        : undefined,
      dependsOn: req.body?.dependsOn !== undefined
        ? (req.body.dependsOn ? Number(req.body.dependsOn) : null)
        : undefined,
    })
    res.json({ task })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.delete('/tasks/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteGroupTask(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// ── Riwayat run ───────────────────────────────────────────────────────────
router.get('/groups/:id/runs', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ runs: await listGroupRuns(userId(req), Number(req.params.id)) })
  } catch (e) { fail(res, e) }
})

// ── Workspace file tim ────────────────────────────────────────────────────
router.get('/groups/:id/files', (req: AuthRequest, res: Response) => {
  try {
    res.json({ files: listGroupFiles(userId(req), Number(req.params.id)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/files', (req: AuthRequest, res: Response) => {
  try {
    const file = addGroupFile(userId(req), Number(req.params.id), Number(req.body?.attachmentId))
    res.status(201).json({ file })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.delete('/group-files/:id', (req: AuthRequest, res: Response) => {
  try {
    removeGroupFile(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// ── Jadwal otomatis tim ──────────────────────────────────────────────────
router.get('/groups/:id/schedules', (req: AuthRequest, res: Response) => {
  try {
    res.json({ schedules: listMaamSchedules(userId(req), Number(req.params.id)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/schedules', (req: AuthRequest, res: Response) => {
  try {
    const schedule = createMaamSchedule(userId(req), Number(req.params.id), {
      prompt: String(req.body?.prompt || ''),
      intervalMinutes: req.body?.intervalMinutes !== undefined ? Number(req.body.intervalMinutes) : undefined,
      enabled: req.body?.enabled !== undefined ? !!req.body.enabled : undefined,
    })
    res.status(201).json({ schedule })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.patch('/schedules/:id', (req: AuthRequest, res: Response) => {
  try {
    const schedule = updateMaamSchedule(userId(req), Number(req.params.id), {
      prompt: req.body?.prompt !== undefined ? String(req.body.prompt) : undefined,
      intervalMinutes: req.body?.intervalMinutes !== undefined ? Number(req.body.intervalMinutes) : undefined,
      enabled: req.body?.enabled !== undefined ? !!req.body.enabled : undefined,
    })
    res.json({ schedule })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.delete('/schedules/:id', (req: AuthRequest, res: Response) => {
  try {
    deleteMaamSchedule(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// ── Memori tim ───────────────────────────────────────────────────────────
router.get('/groups/:id/memory', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ memory: await listGroupMemory(userId(req), Number(req.params.id)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/memory', async (req: AuthRequest, res: Response) => {
  try {
    const note = await addGroupMemory(
      userId(req),
      Number(req.params.id),
      String(req.body?.note || ''),
      req.body?.accountId != null ? Number(req.body.accountId) : null,
    )
    res.status(201).json({ note })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.delete('/memory/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteGroupMemory(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// ── Template tim ─────────────────────────────────────────────────────────
router.get('/group-templates', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ templates: await listGroupTemplates(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/save-template', async (req: AuthRequest, res: Response) => {
  try {
    res.status(201).json(await saveGroupAsTemplate(userId(req), Number(req.params.id), req.body?.name ? String(req.body.name) : undefined))
  } catch (e) { fail(res, e) }
})

router.post('/group-templates/:id/instantiate', async (req: AuthRequest, res: Response) => {
  try {
    const g = await instantiateGroupTemplate(userId(req), Number(req.params.id), req.body?.name ? String(req.body.name) : undefined)
    res.status(201).json(g)
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.delete('/group-templates/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteGroupTemplate(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// ── Auto-Approve per akun ────────────────────────────────────────────────
// Log jejak approval otomatis/manual terakhir (hanya milik user ini).
router.get('/audit/recent', (req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare(
      "SELECT id, account_id, action, created_at FROM maam_audit_log WHERE user_id = ? AND (action LIKE 'approval.%' OR action LIKE 'auto_approve.%') ORDER BY id DESC LIMIT 30",
    ).all(userId(req)) as Array<{ id: number; account_id: number | null; action: string; created_at: string }>
    res.json({ entries: rows.map((r) => ({ id: r.id, accountId: r.account_id, action: r.action, createdAt: r.created_at })) })
  } catch (e) { fail(res, e) }
})

router.patch('/accounts/:id/auto-approve', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const enabled = req.body?.enabled === true || req.body?.enabled === 1 || req.body?.enabled === '1'
    db.prepare('UPDATE maam_accounts SET auto_approve = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?')
      .run(enabled ? 1 : 0, id, uid)
    db.prepare('INSERT INTO maam_audit_log (user_id, account_id, action, ip) VALUES (?, ?, ?, ?)')
      .run(uid, id, enabled ? 'auto_approve.enable' : 'auto_approve.disable', '')
    res.json({ ok: true, autoApprove: enabled })
  } catch (e) { fail(res, e) }
})

router.delete('/groups/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteMaamGroup(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// Edit grup: nama/workflow/hop/anggota (peran + instruksi tetap per anggota).
router.patch('/groups/:id', async (req: AuthRequest, res: Response) => {
  try {
    await updateMaamGroup(userId(req), Number(req.params.id), {
      name: req.body?.name !== undefined ? String(req.body.name) : undefined,
      workflow: req.body?.workflow,
      maxRelayHops: req.body?.maxRelayHops !== undefined ? Number(req.body.maxRelayHops) : undefined,
      maxRunChars: req.body?.maxRunChars !== undefined ? Number(req.body.maxRunChars) : undefined,
      dailyRunLimit: req.body?.dailyRunLimit !== undefined ? Number(req.body.dailyRunLimit) : undefined,
      quotaPausePercent: req.body?.quotaPausePercent !== undefined ? Number(req.body.quotaPausePercent) : undefined,
      autoChain: req.body?.autoChain !== undefined ? !!req.body.autoChain : undefined,
      autoChainMax: req.body?.autoChainMax !== undefined ? Number(req.body.autoChainMax) : undefined,
      autoChainApproval: req.body?.autoChainApproval !== undefined ? !!req.body.autoChainApproval : undefined,
      members: Array.isArray(req.body?.members)
        ? req.body.members.map((m: any) => ({
            accountId: Number(m.accountId),
            role: m.role ? String(m.role).slice(0, 80) : '',
            instructions: m.instructions ? String(m.instructions).slice(0, 2000) : '',
          }))
        : undefined,
    })
    res.json({ ok: true })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 200) })
    fail(res, e)
  }
})

router.patch('/groups/:id/workflow', async (req: AuthRequest, res: Response) => {
  try {
    await updateMaamWorkflow(
      userId(req),
      Number(req.params.id),
      req.body?.workflow || 'parallel',
      Number(req.body?.maxRelayHops || 2),
    )
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/attachments', async (req: AuthRequest, res: Response) => {
  try {
    const name = String(req.body?.name || 'file')
    const mime = String(req.body?.mime || 'application/octet-stream')
    const dataBase64 = String(req.body?.dataBase64 || '')
    if (!dataBase64) return res.status(400).json({ error: 'Data file kosong' })
    const buffer = Buffer.from(dataBase64, 'base64')
    if (buffer.length > MAAM_ATTACHMENT_MAX_BYTES) {
      return res.status(400).json({ error: 'Ukuran file melebihi batas 25 MB' })
    }
    const attachment = await saveMaamAttachment(userId(req), { name, mime, buffer }, req)
    res.status(201).json(attachment)
  } catch (e) { fail(res, e) }
})

/**
 * Baca file artefak dari VM Muse lewat kanal Noise (/fs/read) dan sajikan
 * dari origin ARKX. URL media VM langsung tidak bisa dibuka browser user
 * (host VM-nya tidak ter-resolve secara publik dan butuh sesi Muse),
 * sedangkan jalur ini memakai cookie akun yang sudah tersimpan di server.
 */
router.get('/media-proxy', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const accountId = Number(req.query.accountId)
    const rel = String(req.query.path || '').replace(/^\//, '')
    if (!accountId || !rel || rel.includes('..') || !rel.startsWith('workspace/')) {
      return res.status(400).json({ error: 'Path file tidak valid' })
    }
    ownedCheck(uid, accountId)
    const account = getMaamAccountRow(uid, accountId)
    if (account.provider !== 'muse') {
      return res.status(400).json({ error: 'Media proxy khusus akun Muse' })
    }
    const creds = await getMaamCredentials(uid, accountId)
    if (!creds.cookies) {
      return res.status(404).json({ error: 'Akun belum memiliki cookie Muse' })
    }
    const dispatcher = await dispatcherForAccount(account)
    const conn = await connectMuseNoise(creds.cookies, dispatcher)
    try {
      await conn.sendRequest(1, SERVICE_DAEMON, 'POST', '/chat/subscribe',
        Buffer.from(JSON.stringify({ delta_stream: true })))
      const bytes = await readMuseFsFile(conn, rel, MAAM_ATTACHMENT_MAX_BYTES)
      const mime = guessMimeByName(rel)
      const filename = rel.split('/').pop() || 'file'
      res.setHeader('Content-Type', mime)
      res.setHeader('Content-Disposition', `inline; filename="${filename.replace(/"/g, '')}"`)
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (mime === 'text/html') {
        // HTML artefak Muse = kode tak tepercaya di origin aplikasi:
        // sandbox tanpa allow-same-origin (origin buram) supaya skripnya
        // tidak bisa membaca token login/localStorage origin utama.
        res.setHeader('Content-Security-Policy',
          "sandbox allow-scripts allow-forms allow-popups allow-modals; default-src 'self' data: blob: https://*.metaaivm.com; script-src 'unsafe-inline' 'unsafe-eval' 'self' blob: https:; style-src 'unsafe-inline' 'self' https:; img-src data: blob: https:; media-src https: data: blob:; font-src data: https:; connect-src 'self' data: blob: https://*.metaaivm.com https:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self' https:; frame-ancestors 'self'")
        res.setHeader('Referrer-Policy', 'no-referrer')
      }
      return res.send(bytes)
    } finally {
      conn.close()
    }
  } catch (e) {
    if (e instanceof MuseAuthError) return res.status(401).json({ error: e.message })
    if (e instanceof MuseFallbackError) return res.status(502).json({ error: e.message })
    return fail(res, e)
  }
})

router.get('/attachments/mine', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ attachments: await listMaamAttachments(userId(req)) })
  } catch (e) { fail(res, e) }
})

router.get('/groups/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : undefined
    res.json({ messages: await listMaamGroupMessages(userId(req), Number(req.params.id), limit) })
  } catch (e) { fail(res, e) }
})

router.post('/groups/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const attachments = Array.isArray(req.body?.attachmentIds)
      ? await resolveMaamAttachments(userId(req), req.body.attachmentIds.map(Number))
      : undefined
    const run = await startGroupRun(userId(req), Number(req.params.id), String(req.body?.prompt || ''), {
      workflow: req.body?.workflow,
      maxRelayHops: req.body?.maxRelayHops ? Number(req.body.maxRelayHops) : undefined,
      attachments,
      targetAccountId: req.body?.targetAccountId ? Number(req.body.targetAccountId) : undefined,
      // Handoff papan tugas: status tugas diperbarui server (doing → review).
      taskId: req.body?.taskId ? Number(req.body.taskId) : undefined,
    })
    res.status(201).json(run)
  } catch (e) { fail(res, e) }
})

router.get('/direct/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : undefined
    res.json({ messages: await listMaamDirectMessages(userId(req), Number(req.params.id), limit) })
  } catch (e) { fail(res, e) }
})

router.post('/direct/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const attachments = Array.isArray(req.body?.attachmentIds)
      ? await resolveMaamAttachments(userId(req), req.body.attachmentIds.map(Number))
      : undefined
    const run = await startDirectRun(userId(req), Number(req.params.id), String(req.body?.prompt || ''), attachments)
    res.status(201).json(run)
  } catch (e) { fail(res, e) }
})

router.get('/stream/:runId', (req: AuthRequest, res: Response) => {
  let heartbeat: NodeJS.Timeout | undefined
  let off = () => {}
  const cleanup = () => {
    if (heartbeat) clearInterval(heartbeat)
    heartbeat = undefined
    off()
  }
  try {
    // Cek kepemilikan SEBELUM header SSE dikirim: subscriber asing harus
    // menerima respons error biasa (404), bukan stream 200 yang digantung.
    assertRunOwner(String(req.params.runId), userId(req))
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    // Heartbeat SSE: jaga koneksi tetap hidup melewati timeout idle
    // proxy (nginx/Cloudflare) selama agen Muse bekerja tanpa event.
    heartbeat = setInterval(() => {
      try { res.write(': ping\n\n') } catch { /* koneksi sudah tutup */ }
    }, 10_000)
    off = subscribeRun(String(req.params.runId), (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`)
      if (event.type === 'done') { cleanup(); res.end() }
    }, userId(req))
    req.on('close', cleanup)
  } catch (e) {
    // Jangan sampai heartbeat bocor saat subscribe ditolak (run asing):
    // interval yang tertinggal membuat proses tidak bisa keluar.
    cleanup()
    fail(res, e)
  }
})

router.post('/runs/:runId/approval', async (req: AuthRequest, res: Response) => {
  try {
    await resolveMaamApproval(
      userId(req),
      String(req.params.runId),
      String(req.body?.approvalId || ''),
      req.body?.decision === 'approve' ? 'approve' : 'reject',
    )
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

function escapeMd(value: string): string {
  return value.replace(/[\\`[\]()<>*&]/g, '\\$&')
}

router.get('/groups/:id/export.md', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const groupId = Number(req.params.id)
    // Kepemilikan GRUP (bukan akun — ownedCheck memeriksa maam_accounts dan
    // dulu dipakai di sini dengan id grup: export hanya lolos bila kebetulan
    // ada akun dengan id yang sama).
    const grp = db.prepare('SELECT id FROM maam_groups WHERE id = ? AND user_id = ?').get(groupId, uid)
    if (!grp) throw new Error('not found')
    const rows = db.prepare(
      `SELECT role, text, created_at FROM maam_messages
       WHERE user_id = ? AND group_id = ? ORDER BY id ASC`,
    ).all(uid, groupId) as { role: string; text: string; created_at: string }[]
    const lines = [`# Obrolan Grup #${groupId}`, '']
    for (const r of rows) lines.push(`**${r.role}** — ${r.created_at}\n\n${escapeMd(r.text)}\n`)
    res.type('text/markdown').send(lines.join('\n'))
  } catch (e) { fail(res, e) }
})

function maskProxyUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.username) url.username = '***'
    if (url.password) url.password = '***'
    return url.toString()
  } catch {
    return '(proxy tidak valid)'
  }
}

router.get('/proxy/pools', (req: AuthRequest, res: Response) => {
  try {
    const pools = db.prepare('SELECT * FROM maam_proxy_pools WHERE user_id = ? ORDER BY id DESC').all(userId(req))
    res.json({ pools })
  } catch (e) { fail(res, e) }
})

router.post('/proxy/pools', (req: AuthRequest, res: Response) => {
  try {
    const result = db.prepare('INSERT INTO maam_proxy_pools (user_id, name) VALUES (?, ?)')
      .run(userId(req), String(req.body?.name || 'Pool').slice(0, 80))
    res.status(201).json({ id: Number(result.lastInsertRowid) })
  } catch (e) { fail(res, e) }
})

router.delete('/proxy/pools/:id', (req: AuthRequest, res: Response) => {
  try {
    if (!hapusMaamProxyPool(userId(req), Number(req.params.id))) throw new Error('not found')
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.get('/proxy/pools/:id', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    const pool = db.prepare('SELECT * FROM maam_proxy_pools WHERE id = ? AND user_id = ?').get(id, uid)
    if (!pool) throw new Error('not found')
    const nodes = db.prepare('SELECT id, url, fail_count, cooldown_until, latency_ms FROM maam_proxy_nodes WHERE pool_id = ? AND user_id = ?')
      .all(id, uid) as { url: string }[]
    res.json({ pool, nodes: nodes.map((n) => ({ ...n, url: maskProxyUrl(decodeProxyUrlFromStorage(n.url)) })) })
  } catch (e) { fail(res, e) }
})

router.post('/proxy/pools/:id/nodes', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const poolId = Number(req.params.id)
    if (!db.prepare('SELECT 1 FROM maam_proxy_pools WHERE id = ? AND user_id = ?').get(poolId, uid)) throw new Error('not found')
    const url = String(req.body?.url || '')
    validateMaamProxyUrl(url)
    const result = db.prepare('INSERT INTO maam_proxy_nodes (user_id, pool_id, url) VALUES (?, ?, ?)')
      .run(uid, poolId, encodeProxyUrlForStorage(url))
    res.status(201).json({ id: Number(result.lastInsertRowid), url: maskProxyUrl(url) })
  } catch (e) { fail(res, e) }
})

router.delete('/proxy/nodes/:id', (req: AuthRequest, res: Response) => {
  try {
    const result = db.prepare('DELETE FROM maam_proxy_nodes WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), userId(req))
    if (result.changes === 0) throw new Error('not found')
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/proxy/nodes/:id/test', async (req: AuthRequest, res: Response) => {
  try {
    const row = db.prepare('SELECT url FROM maam_proxy_nodes WHERE id = ? AND user_id = ?')
      .get(Number(req.params.id), userId(req)) as { url: string } | undefined
    if (!row) throw new Error('not found')
    res.json(await testMaamProxyNode(decodeProxyUrlFromStorage(row.url)))
  } catch (e) { fail(res, e) }
})

router.patch('/accounts/:id/proxy', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const proxyUrl = req.body?.proxy_url ? String(req.body.proxy_url) : null
    if (proxyUrl) validateMaamProxyUrl(proxyUrl)
    const poolId = req.body?.proxy_pool_id ? Number(req.body.proxy_pool_id) : null
    if (poolId) {
      if (!db.prepare('SELECT 1 FROM maam_proxy_pools WHERE id = ? AND user_id = ?').get(poolId, uid)) throw new Error('not found')
    }
    db.prepare('UPDATE maam_accounts SET proxy_url = ?, proxy_display = ?, proxy_pool_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?')
      .run(
        proxyUrl ? encodeProxyUrlForStorage(proxyUrl) : null,
        proxyUrl ? maskProxyUrl(proxyUrl) : null,
        poolId, id, uid,
      )
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.get('/accounts/:id/proxy', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const acc = getMaamAccountRow(uid, id)
    if (acc.proxy_url) return res.json({ mode: 'single', maskedUrl: maskProxyUrl(acc.proxy_url) })
    if (acc.proxy_pool_id) {
      const count = (db.prepare('SELECT COUNT(*) as n FROM maam_proxy_nodes WHERE pool_id = ? AND user_id = ?')
        .get(acc.proxy_pool_id, uid) as { n: number }).n
      return res.json({ mode: 'pool', nodeCount: count })
    }
    res.json({ mode: 'direct' })
  } catch (e) { fail(res, e) }
})

// ── VPN WireGuard ("Keamanan & Jaringan") ──────────────────────────────────
// .conf diterima lalu DIENKRIPSI di server; respons tidak pernah memuat isi
// .conf atau private key. Koneksi dijalankan sebagai proses lokal (sing-box).

router.get('/vpn/profiles', (req: AuthRequest, res: Response) => {
  try {
    res.json({ profiles: listVpnProfiles(userId(req)), singbox: singboxStatus() })
  } catch (e) { fail(res, e) }
})

router.post('/vpn/profiles', (req: AuthRequest, res: Response) => {
  try {
    const name = String(req.body?.name || '')
    const conf = String(req.body?.conf || '')
    if (!conf.trim()) return res.status(400).json({ error: 'Isi konfigurasi .conf WireGuard dulu' })
    if (conf.length > 20000) return res.status(400).json({ error: 'Konfigurasi .conf terlalu besar' })
    const profile = saveVpnProfile(userId(req), name, conf)
    res.status(201).json({ profile })
  } catch (e) {
    if (e instanceof Error && !['not found', 'ACCOUNT_LIMIT'].includes(e.message) && !e.message.startsWith('MAAM')) {
      return res.status(400).json({ error: e.message.slice(0, 200) })
    }
    fail(res, e)
  }
})

router.delete('/vpn/profiles/:id', async (req: AuthRequest, res: Response) => {
  try {
    await deleteVpnProfile(userId(req), Number(req.params.id))
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

router.post('/vpn/profiles/:id/connect', async (req: AuthRequest, res: Response) => {
  try {
    res.json({ profile: await connectVpnProfile(userId(req), Number(req.params.id)) })
  } catch (e) {
    if (e instanceof Error && e.message !== 'not found') return res.status(400).json({ error: e.message.slice(0, 300) })
    fail(res, e)
  }
})

router.post('/vpn/profiles/:id/disconnect', async (req: AuthRequest, res: Response) => {
  try {
    const profile = await disconnectVpnProfile(userId(req), Number(req.params.id))
    res.json({ profile })
  } catch (e) { fail(res, e) }
})

router.post('/vpn/profiles/:id/test', async (req: AuthRequest, res: Response) => {
  try {
    res.json(await testVpnProfile(userId(req), Number(req.params.id)))
  } catch (e) { fail(res, e) }
})

// Bind akun ke profil VPN (null = lepas VPN).
router.patch('/accounts/:id/vpn', (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    const profileId = req.body?.vpn_profile_id ? Number(req.body.vpn_profile_id) : null
    if (profileId && !db.prepare('SELECT 1 FROM maam_vpn_profiles WHERE id = ? AND user_id = ?').get(profileId, uid)) {
      return res.status(404).json({ error: 'Profil VPN tidak ditemukan' })
    }
    db.prepare('UPDATE maam_accounts SET vpn_profile_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?')
      .run(profileId, id, uid)
    res.json({ ok: true, vpnProfileId: profileId })
  } catch (e) { fail(res, e) }
})

// Uji koneksi VPN/proxy akun dari server: IP keluar, negara, latensi sesuai
// pool yang ter-bind. URL proxy TIDAK pernah dikembalikan ke klien.
router.post('/accounts/:id/vpn-test', async (req: AuthRequest, res: Response) => {
  try {
    const uid = userId(req)
    const id = Number(req.params.id)
    ownedCheck(uid, id)
    let resolved: Awaited<ReturnType<typeof resolveMaamProxy>>
    try {
      resolved = await resolveMaamProxy(uid, id)
    } catch (e) {
      return res.json({ mode: 'proxy', ok: false, latencyMs: 0, error: e instanceof Error ? e.message.slice(0, 160) : 'Gagal' })
    }
    if (!resolved) return res.json({ mode: 'direct', ok: true, latencyMs: 0, note: 'Akun ini belum memakai VPN/proxy' })
    res.json({ mode: 'proxy', ...(await testMaamProxyNode(resolved.url, { allowLocalTunnel: !!resolved.viaVpn })) })
  } catch (e) { fail(res, e) }
})

router.get('/sync/info', (_req: AuthRequest, res: Response) => {
  res.json({ cloudSync: false, maxBundleBytes: 16 * 1024 * 1024 })
})

router.post('/sync/export', async (req: AuthRequest, res: Response) => {
  try {
    const passphrase = String(req.body?.passphrase || '')
    if (passphrase.length < 12) return res.status(400).json({ error: 'Passphrase minimal 12 karakter' })
    const bundle = await exportMaamBundle(userId(req), passphrase, { includeProxy: !!req.body?.includeProxy })
    res.json({
      filename: bundle.filename,
      accountCount: bundle.accountCount,
      bundle: bundle.bytes.toString('base64'),
    })
  } catch (e) { fail(res, e) }
})

router.post('/sync/import', async (req: AuthRequest, res: Response) => {
  try {
    const passphrase = String(req.body?.passphrase || '')
    if (passphrase.length < 4) return res.status(400).json({ error: 'Passphrase minimal 4 karakter' })
    const raw = String(req.body?.bundle || '')
    if (!raw) return res.status(400).json({ error: 'Bundle kosong' })
    const bytes = Buffer.from(raw, 'base64')
    res.json(await importMaamBundle(userId(req), bytes, passphrase))
  } catch (e) { fail(res, e) }
})

export default router
