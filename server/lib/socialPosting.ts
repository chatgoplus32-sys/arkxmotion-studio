/**
 * Posting terjadwal ke media sosial (eksperimen Affiliate Automation).
 *
 * Alur: member menghubungkan akun platform dengan menempel token akses
 * milik aplikasinya sendiri (tersimpan terenkripsi at-rest), memilih video
 * affiliate yang sudah jadi + waktu jadwal, lalu worker ini memposting
 * lewat API resmi tiap platform saat waktunya tiba:
 *  - YouTube: resumable upload (video.insert) — file diambil dari URL hasil.
 *  - Facebook: POST /{page_id}/videos dengan file_url (token Page).
 *  - TikTok: Content Posting API PULL_FROM_URL (domain harus terverifikasi
 *    di aplikasi TikTok pemilik; posting publik butuh audit aplikasi).
 *
 * Token tidak pernah dikirim kembali ke browser (hanya metadata koneksi)
 * dan tidak masuk log. Kegagalan posting dicatat per jadwal; percobaan
 * transien diulang maks 3x dengan jeda 10 menit.
 */
import db from '../db.js'
import { encryptMaamSecret, decryptMaamSecret, isMaamEncryptionConfigured } from './maamCrypto.js'

export type SocialPlatform = 'youtube' | 'facebook' | 'tiktok' | 'pippit'
/** Platform tujuan posting (untuk koneksi langsung maupun via Pippit). */
export type SocialTarget = 'youtube' | 'facebook' | 'tiktok' | 'instagram'

export interface SocialConnectionRow {
  id: number
  user_id: number
  platform: SocialPlatform
  label: string
  external_id: string
  access_token_enc: string
  created_at: string
}

export interface ScheduledPostRow {
  id: number
  user_id: number
  variant_id: number
  connection_id: number
  platform: SocialTarget
  caption: string
  scheduled_at: string
  status: 'queued' | 'posting' | 'posted' | 'failed'
  posted_url: string
  error: string
  attempts: number
  created_at: string
}

let tablesReady = false
export function ensureSocialTables(): void {
  if (tablesReady) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      platform TEXT NOT NULL CHECK(platform IN ('youtube','facebook','tiktok','pippit')),
      label TEXT NOT NULL DEFAULT '',
      external_id TEXT NOT NULL DEFAULT '',
      access_token_enc TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS scheduled_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      variant_id INTEGER NOT NULL,
      connection_id INTEGER NOT NULL,
      platform TEXT NOT NULL CHECK(platform IN ('youtube','facebook','tiktok','instagram')),
      caption TEXT NOT NULL DEFAULT '',
      scheduled_at DATETIME NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','posting','posted','failed')),
      posted_url TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (connection_id) REFERENCES social_connections(id)
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(status, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_scheduled_posts_user ON scheduled_posts(user_id, created_at DESC);
  `)
  // Migrasi: tabel scheduled_posts versi pertama hanya mengizinkan
  // youtube/facebook/tiktok — bangun ulang supaya instagram (tujuan Pippit)
  // sah, tanpa kehilangan jadwal yang sudah ada.
  try {
    const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'scheduled_posts'").get() as { sql: string } | undefined
    if (row?.sql && !row.sql.includes("'instagram'")) {
      db.exec(`
        ALTER TABLE scheduled_posts RENAME TO scheduled_posts_old;
        CREATE TABLE scheduled_posts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          variant_id INTEGER NOT NULL,
          connection_id INTEGER NOT NULL,
          platform TEXT NOT NULL CHECK(platform IN ('youtube','facebook','tiktok','instagram')),
          caption TEXT NOT NULL DEFAULT '',
          scheduled_at DATETIME NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','posting','posted','failed')),
          posted_url TEXT NOT NULL DEFAULT '',
          error TEXT NOT NULL DEFAULT '',
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id),
          FOREIGN KEY (connection_id) REFERENCES social_connections(id)
        );
        INSERT INTO scheduled_posts SELECT * FROM scheduled_posts_old;
        DROP TABLE scheduled_posts_old;
        CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(status, scheduled_at);
        CREATE INDEX IF NOT EXISTS idx_scheduled_posts_user ON scheduled_posts(user_id, created_at DESC);
      `)
    }
  } catch (e) { console.warn('[social-posting] migrasi scheduled_posts gagal:', e) }
  tablesReady = true
}

export function socialCryptoReady(): boolean {
  return isMaamEncryptionConfigured()
}

export function addSocialConnection(opts: {
  userId: number
  platform: SocialPlatform
  label: string
  externalId: string
  accessToken: string
}): number {
  ensureSocialTables()
  const info = db.prepare(
    `INSERT INTO social_connections (user_id, platform, label, external_id, access_token_enc)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(opts.userId, opts.platform, opts.label.slice(0, 80), opts.externalId.slice(0, 120), encryptMaamSecret(opts.accessToken.trim()))
  return Number(info.lastInsertRowid)
}

export function listSocialConnections(userId: number): Array<Omit<SocialConnectionRow, 'access_token_enc'>> {
  ensureSocialTables()
  return db.prepare(
    `SELECT id, user_id, platform, label, external_id, created_at FROM social_connections
      WHERE user_id = ? ORDER BY platform, id`,
  ).all(userId) as Array<Omit<SocialConnectionRow, 'access_token_enc'>>
}

export function getSocialConnectionFull(id: number, userId: number): SocialConnectionRow | null {
  ensureSocialTables()
  return (db.prepare('SELECT * FROM social_connections WHERE id = ? AND user_id = ?').get(id, userId) as SocialConnectionRow | undefined) || null
}

export function deleteSocialConnection(id: number, userId: number): boolean {
  ensureSocialTables()
  // Jadwal yang masih antre untuk koneksi ini dibatalkan (failed) agar
  // worker tidak memposting pakai koneksi yang sudah dihapus.
  db.prepare(
    `UPDATE scheduled_posts SET status = 'failed', error = 'Koneksi platform dihapus sebelum jadwal jalan'
      WHERE connection_id = ? AND user_id = ? AND status = 'queued'`,
  ).run(id, userId)
  const info = db.prepare('DELETE FROM social_connections WHERE id = ? AND user_id = ?').run(id, userId)
  return info.changes > 0
}

export function addScheduledPost(opts: {
  userId: number
  variantId: number
  connectionId: number
  platform: SocialTarget
  caption: string
  scheduledAtIso: string
}): number {
  ensureSocialTables()
  const info = db.prepare(
    `INSERT INTO scheduled_posts (user_id, variant_id, connection_id, platform, caption, scheduled_at)
     VALUES (?, ?, ?, ?, ?, datetime(?))`,
  ).run(opts.userId, opts.variantId, opts.connectionId, opts.platform, opts.caption.slice(0, 5000), opts.scheduledAtIso)
  return Number(info.lastInsertRowid)
}

export function listScheduledPosts(userId: number, limit = 50): ScheduledPostRow[] {
  ensureSocialTables()
  return db.prepare(
    `SELECT * FROM scheduled_posts WHERE user_id = ? ORDER BY scheduled_at DESC, id DESC LIMIT ?`,
  ).all(userId, Math.min(200, Math.max(1, limit))) as ScheduledPostRow[]
}

export function deleteScheduledPost(id: number, userId: number): boolean {
  ensureSocialTables()
  const info = db.prepare("DELETE FROM scheduled_posts WHERE id = ? AND user_id = ? AND status = 'queued'").run(id, userId)
  return info.changes > 0
}

/** Pilih jadwal yang waktunya sudah tiba — murni agar bisa dites. */
export function pickDuePosts(rows: ScheduledPostRow[], nowIso: string): ScheduledPostRow[] {
  return rows.filter((r) => r.status === 'queued' && r.scheduled_at <= nowIso)
}

function absoluteResultUrl(resultUrl: string): string {
  if (/^https?:\/\//i.test(resultUrl)) return resultUrl
  const base = (process.env.PUBLIC_BASE_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
  return `${base}/${resultUrl.replace(/^\/+/, '')}`
}

async function fetchResultBytes(resultUrl: string): Promise<Buffer> {
  const url = /^https?:\/\//i.test(resultUrl) ? resultUrl : `http://127.0.0.1:6000/${resultUrl.replace(/^\/+/, '')}`
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!res.ok) throw new Error(`File video hasil tidak bisa diambil (HTTP ${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

function titleFromCaption(caption: string): string {
  const first = caption.split('\n').find((l) => l.trim()) || 'Video ARKXMotion'
  return first.replace(/[#]+/g, '').trim().slice(0, 100) || 'Video ARKXMotion'
}

async function postToYouTube(token: string, caption: string, bytes: Buffer): Promise<string> {
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Upload-Content-Type': 'video/mp4',
        'X-Upload-Content-Length': String(bytes.length),
      },
      body: JSON.stringify({
        snippet: { title: titleFromCaption(caption), description: caption.slice(0, 4900), categoryId: '22' },
        status: { privacyStatus: 'private' },
      }),
      signal: AbortSignal.timeout(60_000),
    },
  )
  const location = initRes.headers.get('location')
  if (!initRes.ok || !location) {
    throw new Error(`YouTube menolak memulai upload (HTTP ${initRes.status}): ${(await initRes.text().catch(() => '')).slice(0, 300)}`)
  }
  const putRes = await fetch(location, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length) },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(600_000),
  })
  const body: any = await putRes.json().catch(() => null)
  const videoId = body?.id
  if (!putRes.ok || !videoId) throw new Error(`Upload YouTube gagal (HTTP ${putRes.status})`)
  return `https://youtu.be/${videoId}`
}

async function postToFacebook(pageId: string, token: string, caption: string, videoUrl: string): Promise<string> {
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_url: videoUrl, description: caption.slice(0, 5000), access_token: token }),
    signal: AbortSignal.timeout(120_000),
  })
  const body: any = await res.json().catch(() => null)
  if (!res.ok || !body?.id) {
    throw new Error(`Facebook menolak posting (HTTP ${res.status}): ${JSON.stringify(body?.error || body).slice(0, 300)}`)
  }
  return `https://www.facebook.com/${pageId}/videos/${body.id}/`
}

async function postToTikTok(token: string, caption: string, videoUrl: string): Promise<string> {
  const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      post_info: { title: caption.slice(0, 2200), privacy_level: 'SELF_ONLY', disable_comment: false, disable_duet: false, disable_stitch: false },
      source_info: { source: 'PULL_FROM_URL', video_url: videoUrl },
    }),
    signal: AbortSignal.timeout(120_000),
  })
  const initBody: any = await initRes.json().catch(() => null)
  const publishId = initBody?.data?.publish_id
  if (!initRes.ok || !publishId) {
    throw new Error(`TikTok menolak posting (HTTP ${initRes.status}): ${JSON.stringify(initBody?.error || initBody).slice(0, 300)}`)
  }
  // Poll status sampai selesai (maks ±2 menit) — worker berjalan sekuensial.
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 12_000))
    const stRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ publish_id: publishId }),
      signal: AbortSignal.timeout(60_000),
    })
    const stBody: any = await stRes.json().catch(() => null)
    const status = String(stBody?.data?.status || '')
    if (status === 'PUBLISH_COMPLETE') return String(stBody?.data?.public_share_url || '') || `publish_id:${publishId}`
    if (status === 'FAILED') {
      throw new Error(`TikTok gagal memproses video: ${JSON.stringify(stBody?.data?.fail_reason || stBody?.error || '').slice(0, 300)}`)
    }
  }
  throw new Error('TikTok belum selesai memproses setelah ±2 menit (publish_id tersimpan di log) — cek aplikasi TikTok kamu')
}


// ── Pippit (jalur eksperimen utama): akun TikTok/FB/IG terhubung di sisi
// Pippit (aplikasi mereka yang sudah diaudit platform), ARKXMotion hanya
// mengunggah file + membuat tugas terjadwal lewat API resmi Pippit.
// Docs: github.com/Pippit-dev/pippit-skills (publishing-api.md).
const PIPPIT_BASE = () => (process.env.PIPPIT_BASE_URL || 'https://www.pippit.ai').replace(/\/+$/, '')
const PIPPIT_PLATFORM_TYPE: Record<string, number> = { tiktok: 1, facebook: 301, instagram: 311 }

async function pippitRequest(path: string, accessKey: string, body: any): Promise<any> {
  const res = await fetch(`${PIPPIT_BASE()}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  })
  const json: any = await res.json().catch(() => null)
  if (!res.ok || (json && json.ret !== undefined && String(json.ret) !== '0')) {
    throw new Error(`Pippit menolak request (HTTP ${res.status}): ${JSON.stringify(json?.message || json?.error || json).slice(0, 300)}`)
  }
  return json?.data ?? json
}

export interface PippitPlatformAccount {
  platform_name: string
  platform_user_id: string
  platform_nick_name: string
  platform_email: string
  status: number
}

/** Daftar akun platform yang sudah terhubung di Pippit milik pemegang key. */
export async function listPippitAccounts(accessKey: string): Promise<PippitPlatformAccount[]> {
  const key = accessKey.trim()
  if (!key) throw new Error('Access key Pippit kosong')
  const data = await pippitRequest('/api/biz/v1/common/skill/list_user_platform_account', key, {})
  const list = Array.isArray(data) ? data : data?.list || data?.accounts || []
  return list.map((a: any) => ({
    platform_name: String(a.platform_name || ''),
    platform_user_id: String(a.platform_user_id || ''),
    platform_nick_name: String(a.platform_nick_name || ''),
    platform_email: String(a.platform_email || ''),
    status: Number(a.status ?? 0),
  })).filter((a: PippitPlatformAccount) => a.platform_user_id)
}

async function postViaPippit(accessKey: string, target: string, platformUserId: string, caption: string, scheduledAtIso: string, bytes: Buffer, filename: string): Promise<string> {
  const platformType = PIPPIT_PLATFORM_TYPE[target]
  if (!platformType) throw new Error(`Platform tujuan Pippit tidak dikenal: ${target}`)
  if (!platformUserId) throw new Error('ID akun Pippit (platform_user_id) belum diisi pada koneksi ini')

  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }), filename.endsWith('.mp4') ? filename : `${filename}.mp4`)
  form.append('asset_type', '1')
  const upRes = await fetch(`${PIPPIT_BASE()}/api/biz/v1/skill/upload_file`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessKey}` },
    body: form,
    signal: AbortSignal.timeout(600_000),
  })
  const upJson: any = await upRes.json().catch(() => null)
  const assetId = String(upJson?.data?.asset_id || upJson?.asset_id || '')
  if (!upRes.ok || !assetId) {
    throw new Error(`Pippit menolak upload video (HTTP ${upRes.status}): ${JSON.stringify(upJson?.message || upJson?.error || upJson).slice(0, 300)}`)
  }

  const scheduleMs = new Date(scheduledAtIso).getTime()
  const platformParam: Record<string, any> =
    target === 'tiktok'
      ? { title: caption.slice(0, 2200), privacy_level: 1, disable_comment: false, disable_duet: true, disable_stitch: true, asset_id_list: [assetId], schedule_time: scheduleMs }
      : target === 'instagram'
        ? { title: caption.slice(0, 2200), media_type: 1, share_to_feed: true }
        : { media_type: 1, description: caption.slice(0, 5000) }
  const paramKey = target === 'tiktok' ? 'publish_tiktok_param' : target === 'instagram' ? 'publish_instagram_param' : 'publish_facebook_param'

  const data: any = await pippitRequest('/api/biz/v1/publish/skill/batchcreate_schedule_task', accessKey, {
    requests: [{
      task_type: 1,
      publish_media_param: {
        platform_type: platformType,
        publish_type: 2,
        platform_user_ids: [platformUserId],
        file_type: 1,
        asset_id_list: [assetId],
        schedule_time: scheduleMs,
        action_type: 2,
        action_from: 0,
        [paramKey]: platformParam,
      },
    }],
  })
  const taskId = JSON.stringify(data).match(/\d{6,}/)?.[0] || ''
  return `Terjadwal di Pippit (${target})${taskId ? ` · task ${taskId}` : ''} — ${new Date(scheduleMs).toLocaleString('id-ID')}`
}

async function executePost(post: ScheduledPostRow & { result_url: string }): Promise<string> {
  const conn = getSocialConnectionFull(post.connection_id, post.user_id)
  if (!conn) throw new Error('Koneksi platform tidak ditemukan (mungkin sudah dihapus)')
  const token = decryptMaamSecret(conn.access_token_enc)

  // Jalur Pippit: external_id berbentuk "<target>:<platform_user_id>".
  if (conn.platform === 'pippit') {
    const [target, platformUserId] = conn.external_id.split(':')
    const key = token || (process.env.PIPPIT_ACCESS_KEY || '').trim()
    if (!key) throw new Error('Access key Pippit kosong pada koneksi ini')
    const fname = post.result_url.split('/').pop()?.split('?')[0] || `arkx-${post.variant_id}.mp4`
    return postViaPippit(key, target || post.platform, platformUserId || '', post.caption, post.scheduled_at, await fetchResultBytes(post.result_url), fname)
  }
  const videoUrl = absoluteResultUrl(post.result_url)
  if (post.platform === 'youtube') {
    return postToYouTube(token, post.caption, await fetchResultBytes(post.result_url))
  }
  if (post.platform === 'facebook') {
    if (!conn.external_id) throw new Error('ID Halaman Facebook belum diisi pada koneksi ini')
    return postToFacebook(conn.external_id, token, post.caption, videoUrl)
  }
  return postToTikTok(token, post.caption, videoUrl) // platform instagram hanya lewat Pippit
}

let workerRunning = false
export async function tickSocialPosting(): Promise<{ checked: number; posted: number; failed: number }> {
  ensureSocialTables()
  const due = db.prepare(
    `SELECT p.*, v.result_url AS result_url
       FROM scheduled_posts p JOIN affiliate_auto_variant v ON v.id = p.variant_id
      WHERE p.status = 'queued' AND p.scheduled_at <= datetime('now')
      ORDER BY p.scheduled_at ASC LIMIT 3`,
  ).all() as Array<ScheduledPostRow & { result_url: string }>
  const result = { checked: due.length, posted: 0, failed: 0 }
  for (const post of due) {
    const claim = db.prepare(
      "UPDATE scheduled_posts SET status = 'posting' WHERE id = ? AND status = 'queued'",
    ).run(post.id)
    if (claim.changes === 0) continue
    try {
      const url = await executePost(post)
      db.prepare(
        `UPDATE scheduled_posts SET status = 'posted', posted_url = ?, error = '', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).run(url, post.id)
      result.posted++
      console.log(`[social-posting] terjadwal #${post.id} (${post.platform}) terposting: ${url}`)
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 500)
      const attempts = post.attempts + 1
      if (attempts < 3) {
        db.prepare(
          `UPDATE scheduled_posts SET status = 'queued', attempts = ?, error = ?, scheduled_at = datetime('now', '+10 minutes') WHERE id = ?`,
        ).run(attempts, msg, post.id)
        console.warn(`[social-posting] terjadwal #${post.id} gagal (percobaan ${attempts}/3, diulang 10 mnt lagi): ${msg}`)
      } else {
        db.prepare(
          `UPDATE scheduled_posts SET status = 'failed', attempts = ?, error = ? WHERE id = ?`,
        ).run(attempts, msg, post.id)
        result.failed++
        console.warn(`[social-posting] terjadwal #${post.id} gagal final (${post.platform}): ${msg}`)
      }
    }
  }
  return result
}

export function startSocialPostingWorker(): () => void {
  if (workerRunning) return () => {}
  workerRunning = true
  ensureSocialTables()
  console.log('[social-posting] worker aktif — cek jadwal posting tiap 30 detik.')
  const timer = setInterval(() => {
    tickSocialPosting().catch((e) => console.warn('[social-posting] tick gagal:', e))
  }, 30_000)
  timer.unref?.()
  return () => { clearInterval(timer); workerRunning = false }
}
