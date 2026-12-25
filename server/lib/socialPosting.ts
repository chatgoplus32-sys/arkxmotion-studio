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
 * dan tidak masuk log. Kegagalan posting dicatat per jadwal.
 *
 * Anti-dobel:
 *  - Tiap jadwal punya idempotency_key deterministik dari
 *    user/varian/koneksi/platform/waktu jadwal (unique index), jadi
 *    menambah jadwal identik dua kali mengembalikan jadwal yang sama.
 *  - Retry otomatis (maks 3x, jeda 10 menit) HANYA untuk kegagalan yang
 *    pasti belum terposting: gagal sebelum submit ke platform
 *    (koneksi/file/token tidak beres, upload aset Pippit, sesi upload
 *    YouTube) atau penolakan eksplisit platform (HTTP 4xx / status
 *    FAILED). Kegagalan ambigu sesudah submit (jaringan putus/timeout/
 *    HTTP 5xx/respons tanpa id) TIDAK diulang — platform mungkin sudah
 *    menerimanya — melainkan ditandai failed "hasil tidak diketahui,
 *    cek platform" agar user memeriksa dulu sebelum menjadwalkan ulang.
 *  - Job yang macet di status posting (proses mati di tengah jalan)
 *    melewati ambang wajar ditandai failed dengan pesan yang sama,
 *    tanpa posting ulang.
 */
import { createHash } from 'node:crypto'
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
  /** Kunci dedupe jadwal identik; NULL hanya untuk baris lama duplikat
   *  yang kalah dedupe saat migrasi (riwayat, tidak pernah dijalankan). */
  idempotency_key: string | null
  created_at: string
  updated_at: string
}

/**
 * Kelas kegagalan posting, menentukan boleh-tidaknya retry otomatis:
 *  - pre_submit: pasti belum sampai platform (validasi, koneksi/file
 *    tidak ditemukan, token rusak, sesi upload belum dibuat).
 *  - rejected: platform menjawab eksplisit menolak/gagal terminal,
 *    jadi pasti tidak terposting.
 *  - ambiguous: submit mungkin sudah diterima platform tetapi hasilnya
 *    tidak diketahui (timeout/jaringan putus/5xx/respons tanpa id).
 * Error tak terklasifikasi diperlakukan sebagai ambiguous (aman).
 */
export type SocialPostFailureKind = 'pre_submit' | 'rejected' | 'ambiguous'

export class SocialPostError extends Error {
  readonly kind: SocialPostFailureKind
  constructor(kind: SocialPostFailureKind, message: string) {
    super(message)
    this.name = 'SocialPostError'
    this.kind = kind
  }
}

const preSubmit = (message: string) => new SocialPostError('pre_submit', message)
const rejected = (message: string) => new SocialPostError('rejected', message)
const ambiguous = (message: string) => new SocialPostError('ambiguous', message)

/** Retry otomatis hanya bila pasti belum terposting. */
export function isRetryableSocialPostError(e: unknown): boolean {
  return e instanceof SocialPostError && e.kind !== 'ambiguous'
}

function failureKind(e: unknown): SocialPostFailureKind {
  return e instanceof SocialPostError ? e.kind : 'ambiguous'
}

/**
 * Klasifikasi respons HTTP dari panggilan submit: 4xx (termasuk 429)
 * adalah penolakan eksplisit; 5xx/lainnya ambigu karena platform bisa
 * saja sudah memproses sebelum gagal menjawab.
 */
function submitHttpKind(status: number): SocialPostFailureKind {
  return status >= 400 && status < 500 ? 'rejected' : 'ambiguous'
}

const errMsg = (e: unknown) => String((e as any)?.message || e)

/** Pesan baku hasil-tidak-diketahui: jangan posting ulang membabi buta. */
export const UNKNOWN_RESULT_SUFFIX =
  'hasil tidak diketahui — mungkin sudah terposting, jadi tidak diulang otomatis agar tidak dobel. Cek platform dulu sebelum menjadwalkan ulang.'

/**
 * Ambang job posting dianggap macet. Eksekusi terpanjang yang sah
 * dibatasi timeout fetch: ambil file 180 dtk + upload/submit maks
 * 600 dtk + poll TikTok ±14 mnt, jadi ±15 menit; 30 menit memberi
 * margin 2x sebelum dinyatakan macet.
 */
export const STUCK_POSTING_MINUTES = 30
export const STUCK_POSTING_ERROR =
  `Posting macet lebih dari ${STUCK_POSTING_MINUTES} menit (proses kemungkinan mati di tengah jalan); ${UNKNOWN_RESULT_SUFFIX}`

/** Normalisasi waktu jadwal ke format SQLite UTC 'YYYY-MM-DD HH:MM:SS'. */
export function normalizeScheduledAt(input: string): string | null {
  const raw = String(input || '').trim()
  if (!raw) return null
  // Format SQLite tanpa zona dianggap UTC (CURRENT_TIMESTAMP/datetime('now')).
  const candidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw
  const d = new Date(candidate)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * Idempotency key satu maksud posting: jadwal identik (user, varian,
 * koneksi, platform, waktu) selalu menghasilkan kunci yang sama,
 * berapa pun caption-nya. Kunci tidak berubah saat retry menggeser
 * scheduled_at internal — ia identitas maksud postingnya.
 */
export function scheduledPostIdempotencyKey(opts: {
  userId: number
  variantId: number
  connectionId: number
  platform: string
  scheduledAt: string
}): string {
  const normalized = normalizeScheduledAt(opts.scheduledAt) ?? String(opts.scheduledAt).trim()
  return createHash('sha256')
    .update(['scheduled-post-v1', opts.userId, opts.variantId, opts.connectionId, opts.platform, normalized].join(':'))
    .digest('hex')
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
      idempotency_key TEXT,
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
          idempotency_key TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id),
          FOREIGN KEY (connection_id) REFERENCES social_connections(id)
        );
        INSERT INTO scheduled_posts
          (id, user_id, variant_id, connection_id, platform, caption, scheduled_at,
           status, posted_url, error, attempts, created_at, updated_at)
          SELECT id, user_id, variant_id, connection_id, platform, caption, scheduled_at,
                 status, posted_url, error, attempts, created_at, updated_at
            FROM scheduled_posts_old;
        DROP TABLE scheduled_posts_old;
        CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(status, scheduled_at);
        CREATE INDEX IF NOT EXISTS idx_scheduled_posts_user ON scheduled_posts(user_id, created_at DESC);
      `)
    }
  } catch (e) { console.warn('[social-posting] migrasi scheduled_posts gagal:', e) }
  try {
    migrateScheduledPostIdempotency()
    tablesReady = true
  } catch (e) {
    // Jangan kunci tablesReady: migrasi dicoba lagi pada panggilan
    // berikutnya (mis. sesudah SQLITE_BUSY sesaat), bukan menunggu restart.
    console.warn('[social-posting] migrasi idempotency_key gagal, dicoba lagi nanti:', e)
  }
}

const DUPLICATE_SCHEDULE_ERROR =
  'Jadwal duplikat identik dibatalkan agar tidak posting dobel (jadwal yang sama sudah tercatat)'

/**
 * Migrasi DB lama: tambah kolom idempotency_key bila belum ada, isi
 * kunci untuk baris lama, selesaikan duplikat identik yang sudah
 * terlanjur ada, lalu pasang unique index.
 *
 * Duplikat lama: yang dipertahankan (memegang kunci) adalah baris
 * paling maju statusnya (posted > posting > queued > failed, seri =
 * id terkecil). Duplikat queued/posting lain ditandai failed supaya
 * tidak ikut terposting; duplikat posted/failed adalah riwayat yang
 * tidak bisa diurungkan, kuncinya dikosongkan (NULL lolos partial
 * unique index) dan barisnya dibiarkan apa adanya.
 */
function migrateScheduledPostIdempotency(): void {
  const columns = db.prepare('PRAGMA table_info(scheduled_posts)').all() as Array<{ name: string }>
  if (!columns.some((c) => c.name === 'idempotency_key')) {
    db.exec('ALTER TABLE scheduled_posts ADD COLUMN idempotency_key TEXT')
  }
  const run = db.transaction(() => {
    const rows = db.prepare(
      `SELECT id, user_id, variant_id, connection_id, platform, scheduled_at, status, error, idempotency_key
         FROM scheduled_posts ORDER BY id ASC`,
    ).all() as Array<Pick<ScheduledPostRow, 'id' | 'user_id' | 'variant_id' | 'connection_id' | 'platform' | 'scheduled_at' | 'status' | 'error' | 'idempotency_key'>>
    const groups = new Map<string, typeof rows>()
    for (const row of rows) {
      if (!normalizeScheduledAt(row.scheduled_at)) continue // waktu rusak: biarkan, jangan tebak kunci
      const key = scheduledPostIdempotencyKey({
        userId: row.user_id, variantId: row.variant_id, connectionId: row.connection_id,
        platform: row.platform, scheduledAt: row.scheduled_at,
      })
      const group = groups.get(key)
      if (group) group.push(row)
      else groups.set(key, [row])
    }
    const priority: Record<ScheduledPostRow['status'], number> = { posted: 0, posting: 1, queued: 2, failed: 3 }
    const setKey = db.prepare('UPDATE scheduled_posts SET idempotency_key = ? WHERE id = ?')
    const cancelDuplicate = db.prepare(
      `UPDATE scheduled_posts SET status = 'failed', error = ?, idempotency_key = NULL,
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    )
    for (const [key, group] of groups) {
      const keeper = [...group].sort((a, b) => priority[a.status] - priority[b.status] || a.id - b.id)[0]
      for (const row of group) {
        if (row.id === keeper.id) {
          // Baris sisa pembatalan duplikat bukan maksud posting sungguhan:
          // jangan beri kunci, agar slot yang sama bisa dijadwalkan lagi
          // bila jadwal aslinya dihapus user.
          const cancelledDuplicate = row.status === 'failed' && row.error.startsWith(DUPLICATE_SCHEDULE_ERROR)
          const wanted = cancelledDuplicate ? null : key
          if (row.idempotency_key !== wanted) setKey.run(wanted, row.id)
        } else if (row.status === 'queued' || row.status === 'posting') {
          // posting duplikat hanya mungkin bila keeper sudah posted:
          // tandai failed agar kegagalan akhirnya tidak me-requeue;
          // bila ternyata sukses, update sukses worker tetap mencatatnya.
          cancelDuplicate.run(
            row.status === 'posting' ? `${DUPLICATE_SCHEDULE_ERROR}; ${UNKNOWN_RESULT_SUFFIX}` : DUPLICATE_SCHEDULE_ERROR,
            row.id,
          )
        } else if (row.idempotency_key !== null) {
          setKey.run(null, row.id)
        }
      }
    }
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_posts_idempotency
         ON scheduled_posts(idempotency_key)
         WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`,
    )
  })
  run()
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
    `UPDATE scheduled_posts SET status = 'failed', error = 'Koneksi platform dihapus sebelum jadwal jalan',
            updated_at = CURRENT_TIMESTAMP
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
  const scheduledAt = normalizeScheduledAt(opts.scheduledAtIso)
  if (!scheduledAt) throw new Error('Waktu jadwal tidak valid')
  const idempotencyKey = scheduledPostIdempotencyKey({
    userId: opts.userId, variantId: opts.variantId, connectionId: opts.connectionId,
    platform: opts.platform, scheduledAt,
  })
  // Idempoten: jadwal identik yang sudah tercatat (status apa pun)
  // mengembalikan id jadwal itu, bukan membuat baris kedua yang akan
  // ikut terposting. Unique index partial adalah penjaga terakhirnya.
  for (let attempt = 0; attempt < 2; attempt++) {
    const info = db.prepare(
      `INSERT INTO scheduled_posts (user_id, variant_id, connection_id, platform, caption, scheduled_at, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''
       DO NOTHING`,
    ).run(opts.userId, opts.variantId, opts.connectionId, opts.platform, opts.caption.slice(0, 5000), scheduledAt, idempotencyKey)
    if (info.changes > 0) return Number(info.lastInsertRowid)
    const existing = db.prepare(
      'SELECT id FROM scheduled_posts WHERE idempotency_key = ?',
    ).get(idempotencyKey) as { id: number } | undefined
    if (existing) return existing.id
    // Baris konflik terhapus di antara insert dan select: coba sekali lagi.
  }
  throw new Error('Jadwal tidak bisa disimpan (konflik idempotency), coba lagi')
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
  // Mengambil file sendiri sebelum submit apa pun ke platform:
  // kegagalan di sini pasti belum terposting, aman diulang.
  const url = /^https?:\/\//i.test(resultUrl) ? resultUrl : `http://127.0.0.1:6000/${resultUrl.replace(/^\/+/, '')}`
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  } catch (e) {
    throw preSubmit(`File video hasil tidak bisa diambil: ${errMsg(e)}`)
  }
  if (!res.ok) throw preSubmit(`File video hasil tidak bisa diambil (HTTP ${res.status})`)
  try {
    return Buffer.from(await res.arrayBuffer())
  } catch (e) {
    throw preSubmit(`File video hasil tidak bisa dibaca: ${errMsg(e)}`)
  }
}

function titleFromCaption(caption: string): string {
  const first = caption.split('\n').find((l) => l.trim()) || 'Video ARKXMotion'
  return first.replace(/[#]+/g, '').trim().slice(0, 100) || 'Video ARKXMotion'
}

async function postToYouTube(token: string, caption: string, bytes: Buffer): Promise<string> {
  // Fase init hanya membuka sesi resumable; belum ada byte video yang
  // terkirim, jadi kegagalan apa pun di sini pasti belum terposting.
  let initRes: Response
  try {
    initRes = await fetch(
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
  } catch (e) {
    throw preSubmit(`YouTube belum menerima upload (gagal memulai sesi): ${errMsg(e)}`)
  }
  const location = initRes.headers.get('location')
  if (!initRes.ok || !location) {
    throw preSubmit(`YouTube menolak memulai upload (HTTP ${initRes.status}): ${(await initRes.text().catch(() => '')).slice(0, 300)}`)
  }
  // Fase PUT adalah submit sesungguhnya: putus/timeout/5xx sesudah byte
  // terkirim bisa berarti video sudah tercipta — ambigu, jangan ulang.
  let putRes: Response
  try {
    putRes = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length) },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(600_000),
    })
  } catch (e) {
    throw ambiguous(`Upload YouTube terputus sesudah pengiriman dimulai: ${errMsg(e)}`)
  }
  const body: any = await putRes.json().catch(() => null)
  const videoId = body?.id
  if (!putRes.ok || !videoId) {
    throw new SocialPostError(submitHttpKind(putRes.status), `Upload YouTube gagal (HTTP ${putRes.status})`)
  }
  return `https://youtu.be/${videoId}`
}

async function postToFacebook(pageId: string, token: string, caption: string, videoUrl: string): Promise<string> {
  // Satu panggilan submit: putus/timeout sesudah terkirim = ambigu.
  let res: Response
  try {
    res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_url: videoUrl, description: caption.slice(0, 5000), access_token: token }),
      signal: AbortSignal.timeout(120_000),
    })
  } catch (e) {
    throw ambiguous(`Posting Facebook terputus sesudah pengiriman dimulai: ${errMsg(e)}`)
  }
  const body: any = await res.json().catch(() => null)
  if (!res.ok || !body?.id) {
    throw new SocialPostError(
      submitHttpKind(res.status),
      `Facebook ${res.ok ? 'tidak mengembalikan id video' : 'gagal memposting'} (HTTP ${res.status}): ${JSON.stringify(body?.error || body).slice(0, 300)}`,
    )
  }
  return `https://www.facebook.com/${pageId}/videos/${body.id}/`
}

async function postToTikTok(token: string, caption: string, videoUrl: string): Promise<string> {
  // Init TikTok adalah submit: sesudah terkirim, tugas publish bisa
  // sudah tercipta walau jawabannya tidak sampai ke kita.
  let initRes: Response
  try {
    initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        post_info: { title: caption.slice(0, 2200), privacy_level: 'SELF_ONLY', disable_comment: false, disable_duet: false, disable_stitch: false },
        source_info: { source: 'PULL_FROM_URL', video_url: videoUrl },
      }),
      signal: AbortSignal.timeout(120_000),
    })
  } catch (e) {
    throw ambiguous(`Posting TikTok terputus sesudah pengiriman dimulai: ${errMsg(e)}`)
  }
  const initBody: any = await initRes.json().catch(() => null)
  const publishId = initBody?.data?.publish_id
  if (!initRes.ok || !publishId) {
    // TikTok bisa menjawab HTTP 200 dengan error.code eksplisit: itu
    // penolakan pasti, bukan ambigu.
    const explicitError = initBody?.error?.code && String(initBody.error.code) !== 'ok'
    throw new SocialPostError(
      explicitError ? 'rejected' : submitHttpKind(initRes.status),
      `TikTok menolak posting (HTTP ${initRes.status}): ${JSON.stringify(initBody?.error || initBody).slice(0, 300)}`,
    )
  }
  // Sudah tersubmit (publish_id ada): kegagalan poll sesudah ini ambigu,
  // kecuali TikTok menyatakan FAILED secara terminal.
  // Poll status sampai selesai (maks ±2 menit) — worker berjalan sekuensial.
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 12_000))
    let stRes: Response
    try {
      stRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ publish_id: publishId }),
        signal: AbortSignal.timeout(60_000),
      })
    } catch (e) {
      throw ambiguous(`Status posting TikTok (publish_id ${publishId}) tidak bisa dicek: ${errMsg(e)}`)
    }
    const stBody: any = await stRes.json().catch(() => null)
    const status = String(stBody?.data?.status || '')
    if (status === 'PUBLISH_COMPLETE') return String(stBody?.data?.public_share_url || '') || `publish_id:${publishId}`
    if (status === 'FAILED') {
      throw rejected(`TikTok gagal memproses video: ${JSON.stringify(stBody?.data?.fail_reason || stBody?.error || '').slice(0, 300)}`)
    }
  }
  throw ambiguous(`TikTok belum selesai memproses setelah ±2 menit (publish_id ${publishId})`)
}


// ── Pippit (jalur eksperimen utama): akun TikTok/FB/IG terhubung di sisi
// Pippit (aplikasi mereka yang sudah diaudit platform), ARKXMotion hanya
// mengunggah file + membuat tugas terjadwal lewat API resmi Pippit.
// Docs: github.com/Pippit-dev/pippit-skills (publishing-api.md).
const PIPPIT_BASE = () => (process.env.PIPPIT_BASE_URL || 'https://www.pippit.ai').replace(/\/+$/, '')
const PIPPIT_PLATFORM_TYPE: Record<string, number> = { tiktok: 1, facebook: 301, instagram: 311 }

/**
 * Request Pippit. `submit` menandai panggilan yang membuat tugas
 * posting (batchcreate): putus/timeout/5xx sesudah terkirim ambigu.
 * Panggilan baca (daftar akun) gagal sebagai error biasa.
 */
async function pippitRequest(path: string, accessKey: string, body: any, submit = false): Promise<any> {
  let res: Response
  try {
    res = await fetch(`${PIPPIT_BASE()}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
  } catch (e) {
    if (submit) throw ambiguous(`Pembuatan tugas posting Pippit terputus sesudah pengiriman dimulai: ${errMsg(e)}`)
    throw new Error(`Pippit tidak bisa dihubungi: ${errMsg(e)}`)
  }
  const json: any = await res.json().catch(() => null)
  if (!res.ok || (json && json.ret !== undefined && String(json.ret) !== '0')) {
    const message = `Pippit menolak request (HTTP ${res.status}): ${JSON.stringify(json?.message || json?.error || json).slice(0, 300)}`
    if (!submit) throw new Error(message)
    // ret != 0 adalah penolakan bisnis eksplisit; tanpa itu, 5xx ambigu.
    const explicitRejection = json && json.ret !== undefined && String(json.ret) !== '0'
    throw new SocialPostError(explicitRejection ? 'rejected' : submitHttpKind(res.status), message)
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
  if (!platformType) throw preSubmit(`Platform tujuan Pippit tidak dikenal: ${target}`)
  if (!platformUserId) throw preSubmit('ID akun Pippit (platform_user_id) belum diisi pada koneksi ini')

  // Upload aset saja belum menjadwalkan apa pun; tugas posting baru
  // dibuat batchcreate di bawah. Kegagalan upload aman diulang.
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }), filename.endsWith('.mp4') ? filename : `${filename}.mp4`)
  form.append('asset_type', '1')
  let upRes: Response
  try {
    upRes = await fetch(`${PIPPIT_BASE()}/api/biz/v1/skill/upload_file`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessKey}` },
      body: form,
      signal: AbortSignal.timeout(600_000),
    })
  } catch (e) {
    throw preSubmit(`Upload video ke Pippit terputus sebelum tugas posting dibuat: ${errMsg(e)}`)
  }
  const upJson: any = await upRes.json().catch(() => null)
  const assetId = String(upJson?.data?.asset_id || upJson?.asset_id || '')
  if (!upRes.ok || !assetId) {
    throw preSubmit(`Pippit menolak upload video (HTTP ${upRes.status}): ${JSON.stringify(upJson?.message || upJson?.error || upJson).slice(0, 300)}`)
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
  }, true)
  const taskId = JSON.stringify(data).match(/\d{6,}/)?.[0] || ''
  return `Terjadwal di Pippit (${target})${taskId ? ` · task ${taskId}` : ''} — ${new Date(scheduleMs).toLocaleString('id-ID')}`
}

async function executePost(post: ScheduledPostRow & { result_url: string }): Promise<string> {
  // Semua kegagalan sebelum panggilan submit platform adalah pre_submit.
  const conn = getSocialConnectionFull(post.connection_id, post.user_id)
  if (!conn) throw preSubmit('Koneksi platform tidak ditemukan (mungkin sudah dihapus)')
  let token: string
  try {
    token = decryptMaamSecret(conn.access_token_enc)
  } catch (e) {
    throw preSubmit(`Token koneksi platform tidak bisa didekripsi: ${errMsg(e)}`)
  }

  // Jalur Pippit: external_id berbentuk "<target>:<platform_user_id>".
  if (conn.platform === 'pippit') {
    const [target, platformUserId] = conn.external_id.split(':')
    const key = token || (process.env.PIPPIT_ACCESS_KEY || '').trim()
    if (!key) throw preSubmit('Access key Pippit kosong pada koneksi ini')
    const fname = post.result_url.split('/').pop()?.split('?')[0] || `arkx-${post.variant_id}.mp4`
    return postViaPippit(key, target || post.platform, platformUserId || '', post.caption, post.scheduled_at, await fetchResultBytes(post.result_url), fname)
  }
  const videoUrl = absoluteResultUrl(post.result_url)
  if (post.platform === 'youtube') {
    return postToYouTube(token, post.caption, await fetchResultBytes(post.result_url))
  }
  if (post.platform === 'facebook') {
    if (!conn.external_id) throw preSubmit('ID Halaman Facebook belum diisi pada koneksi ini')
    return postToFacebook(conn.external_id, token, post.caption, videoUrl)
  }
  if (post.platform === 'instagram') {
    // Instagram hanya sah lewat Pippit; jangan diam-diam posting ke TikTok.
    throw preSubmit('Platform instagram hanya bisa lewat koneksi Pippit')
  }
  return postToTikTok(token, post.caption, videoUrl)
}

/**
 * Sembuhkan job macet di status posting (proses mati/suspend di tengah
 * eksekusi): tandai failed TANPA posting ulang, karena hasilnya tidak
 * diketahui dan posting ulang bisa dobel. Umur dihitung dari updated_at
 * yang dicap saat claim. Mengembalikan jumlah job yang disembuhkan.
 */
export function recoverStuckSocialPosts(thresholdMinutes = STUCK_POSTING_MINUTES): number {
  ensureSocialTables()
  const minutes = Math.max(1, Math.floor(thresholdMinutes) || STUCK_POSTING_MINUTES)
  const info = db.prepare(
    `UPDATE scheduled_posts SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP
      WHERE status = 'posting'
        AND (updated_at IS NULL OR updated_at <= datetime('now', ?))`,
  ).run(STUCK_POSTING_ERROR, `-${minutes} minutes`)
  if (info.changes > 0) {
    console.warn(`[social-posting] ${info.changes} job posting macet >${minutes} mnt ditandai failed (hasil tidak diketahui, tidak diposting ulang)`)
  }
  return info.changes
}

let workerRunning = false
export async function tickSocialPosting(): Promise<{ checked: number; posted: number; failed: number; recovered: number }> {
  ensureSocialTables()
  // Job posting macet disembuhkan dulu (failed, tanpa posting ulang)
  // supaya tidak menggantung selamanya sesudah proses mati.
  const recovered = recoverStuckSocialPosts()
  const due = db.prepare(
    `SELECT p.*, v.result_url AS result_url
       FROM scheduled_posts p JOIN affiliate_auto_variant v ON v.id = p.variant_id
      WHERE p.status = 'queued' AND p.scheduled_at <= datetime('now')
      ORDER BY p.scheduled_at ASC LIMIT 3`,
  ).all() as Array<ScheduledPostRow & { result_url: string }>
  const result = { checked: due.length, posted: 0, failed: 0, recovered }
  for (const post of due) {
    // Claim atomik: hanya satu worker yang memenangkan queued->posting.
    // updated_at dicap di sini sebagai awal eksekusi untuk deteksi macet.
    const claim = db.prepare(
      "UPDATE scheduled_posts SET status = 'posting', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'",
    ).run(post.id)
    if (claim.changes === 0) continue
    try {
      const url = await executePost(post)
      // Sukses adalah bukti pasti terposting, jadi boleh menimpa failed
      // hasil penyembuhan macet bila eksekusi ternyata selesai telat.
      const done = db.prepare(
        `UPDATE scheduled_posts SET status = 'posted', posted_url = ?, error = '', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status IN ('posting', 'failed')`,
      ).run(url, post.id)
      if (done.changes > 0) result.posted++
      console.log(`[social-posting] terjadwal #${post.id} (${post.platform}) terposting: ${url}`)
    } catch (e: any) {
      const kind = failureKind(e)
      const attempts = post.attempts + 1
      // Retry HANYA kegagalan yang pasti belum terposting. Kegagalan
      // ambigu (termasuk error tak terklasifikasi) langsung failed
      // agar tidak posting dobel. Update akhir berpenjaga status
      // 'posting': bila job sudah ditandai failed oleh penyembuh macet,
      // kegagalan telat ini tidak boleh me-requeue-nya.
      if (isRetryableSocialPostError(e) && attempts < 3) {
        const msg = errMsg(e).slice(0, 500)
        const requeued = db.prepare(
          `UPDATE scheduled_posts SET status = 'queued', attempts = ?, error = ?,
                  scheduled_at = datetime('now', '+10 minutes'), updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'posting'`,
        ).run(attempts, msg, post.id)
        if (requeued.changes > 0) {
          console.warn(`[social-posting] terjadwal #${post.id} gagal sebelum terposting (${kind}, percobaan ${attempts}/3, diulang 10 mnt lagi): ${msg}`)
        } else {
          console.warn(`[social-posting] terjadwal #${post.id} gagal (${kind}) tetapi sudah tidak berstatus posting; tidak diulang: ${msg}`)
        }
      } else {
        const base = errMsg(e).slice(0, 300)
        const msg = kind === 'ambiguous' ? `${base} — ${UNKNOWN_RESULT_SUFFIX}` : base
        const failed = db.prepare(
          `UPDATE scheduled_posts SET status = 'failed', attempts = ?, error = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'posting'`,
        ).run(attempts, msg, post.id)
        if (failed.changes > 0) result.failed++
        console.warn(`[social-posting] terjadwal #${post.id} gagal final (${post.platform}, ${kind}): ${msg}`)
      }
    }
  }
  return result
}

export function startSocialPostingWorker(): () => void {
  if (workerRunning) return () => {}
  workerRunning = true
  ensureSocialTables()
  // Sembuhkan sisa job macet dari proses sebelumnya sejak boot, tidak
  // menunggu tick pertama.
  recoverStuckSocialPosts()
  console.log('[social-posting] worker aktif — cek jadwal posting tiap 30 detik.')
  const timer = setInterval(() => {
    tickSocialPosting().catch((e) => console.warn('[social-posting] tick gagal:', e))
  }, 30_000)
  timer.unref?.()
  return () => { clearInterval(timer); workerRunning = false }
}
