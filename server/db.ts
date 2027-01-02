import Database from 'better-sqlite3'
import crypto from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import { applyPendingRestore } from './lib/pendingRestore.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Path DB bisa ditimpa lewat env supaya test memakai file sendiri dan tidak
// menyentuh data dev (tanpa env, perilakunya sama seperti sebelumnya).
export const dbPath =
  process.env.ARKXMOTION_DB_PATH || path.join(__dirname, '..', 'data', 'arkxmotion.db')

import fs from 'fs'
const dataDir = path.dirname(dbPath)
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true })
}

// Restore tertunda diterapkan SEBELUM DB dibuka (lihat lib/pendingRestore.ts).
applyPendingRestore(dbPath)

const db = new Database(dbPath)

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
// Antrean orchestrator memakai transaksi pendek; tunggu penulis lain sebentar
// alih-alih langsung SQLITE_BUSY saat worker dan request admin bersamaan.
db.pragma('busy_timeout = 5000')

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
    approved INTEGER NOT NULL DEFAULT 0,
    plan TEXT NOT NULL DEFAULT 'free',
    pro_since DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)

const columns = db.prepare("PRAGMA table_info(users)").all() as { name: string }[]
if (!columns.some(c => c.name === 'approved')) {
  db.exec("ALTER TABLE users ADD COLUMN approved INTEGER NOT NULL DEFAULT 0")
}

// ── Email verification & password reset ──────────────────────────────────
if (!columns.some(c => c.name === 'email_verified')) {
  db.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0")
  // Akun yang sudah ada sebelum fitur ini dianggap sudah terverifikasi
  db.exec('UPDATE users SET email_verified = 1')
}
if (!columns.some(c => c.name === 'email_verify_token')) {
  db.exec('ALTER TABLE users ADD COLUMN email_verify_token TEXT')
}
if (!columns.some(c => c.name === 'email_verify_expires')) {
  db.exec('ALTER TABLE users ADD COLUMN email_verify_expires DATETIME')
}
if (!columns.some(c => c.name === 'reset_token')) {
  db.exec('ALTER TABLE users ADD COLUMN reset_token TEXT')
}
if (!columns.some(c => c.name === 'reset_expires')) {
  db.exec('ALTER TABLE users ADD COLUMN reset_expires DATETIME')
}
if (!columns.some(c => c.name === 'payment_token')) {
  db.exec('ALTER TABLE users ADD COLUMN payment_token TEXT')
}
// Login Telegram Mini App: chat id tertaut ke akun. NULL untuk akun biasa,
// dan unik supaya satu chat tidak bisa menempel ke dua akun.
if (!columns.some((c) => c.name === 'telegram_user_id')) {
  db.exec('ALTER TABLE users ADD COLUMN telegram_user_id TEXT')
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_user ON users(telegram_user_id) WHERE telegram_user_id IS NOT NULL')

db.exec(`
  -- Job ARKX Nxbot/ARKX PSbot yang bisa dilanjutkan setelah tab ditutup.
  CREATE TABLE IF NOT EXISTS generation_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    job_id TEXT NOT NULL,
    page TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    result_url TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    -- Antrean + notifikasi: sumber kredensial job ('server' = bisa dipoll
    -- worker, 'client' = kunci pribadi member, tidak pernah dipoll server),
    -- saklar polling server, hitung 404 berturut-turut, dan cap notifikasi.
    credential_source TEXT NOT NULL DEFAULT '',
    server_poll INTEGER NOT NULL DEFAULT 1,
    poll_misses INTEGER NOT NULL DEFAULT 0,
    notified_at INTEGER DEFAULT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, provider, job_id)
  );

  -- Orkestrator empat session Nexabot: satu baris per akun, kredensial terenkripsi.
  CREATE TABLE IF NOT EXISTS nexabot_session (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    authentication_type TEXT NOT NULL DEFAULT 'cookie',
    encrypted_credentials TEXT NOT NULL DEFAULT '',
    connection_status TEXT NOT NULL DEFAULT 'unknown',
    health_status TEXT NOT NULL DEFAULT 'UNKNOWN',
    verified_concurrency_limit INTEGER NOT NULL DEFAULT 1,
    expiration_status TEXT NOT NULL DEFAULT 'unknown',
    enabled INTEGER NOT NULL DEFAULT 1,
    paused INTEGER NOT NULL DEFAULT 0,
    last_authenticated_at INTEGER,
    last_success_at INTEGER,
    last_error_at INTEGER,
    last_error_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Lock slot per session. Token unik + lease mencegah dua job memakai akun sama.
  CREATE TABLE IF NOT EXISTS nexabot_session_lock (
    session_id TEXT PRIMARY KEY,
    lock_token TEXT,
    job_id INTEGER,
    lease_until INTEGER,
    heartbeat_at INTEGER
  );

  -- Latch lane NexaBot antar-proses (api + worker): satu baris per kredensial
  -- upstream, diklaim atomik sebelum submit. lane_key adalah sha256 dari
  -- kind+secret — secret mentah TIDAK PERNAH dipersist. state:
  -- reserved (submit sedang dikirim, lease > timeout aksi + buffer),
  -- running (job upstream hidup / submit ambigu tanpa id, lease idle),
  -- cooldown (upstream menolak sibuk/rate-limit sampai cooldown_until).
  -- Boot TIDAK mengosongkan tabel ini: klaim yang masih hidup harus tetap
  -- menahan lane sesudah restart sampai lease-nya habis atau job terminal.
  CREATE TABLE IF NOT EXISTS nexabot_lane_claim (
    lane_key TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK(state IN ('reserved', 'running', 'cooldown')),
    owner_token TEXT,
    owner_process TEXT NOT NULL DEFAULT '',
    owner_kind TEXT NOT NULL DEFAULT '',
    credential_kind TEXT NOT NULL DEFAULT '',
    provider_job_id TEXT,
    claimed_at INTEGER NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    lease_until INTEGER,
    cooldown_until INTEGER,
    est_until INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_nexabot_lane_claim_job
    ON nexabot_lane_claim(provider_job_id) WHERE provider_job_id IS NOT NULL;

  -- Satu antrean global untuk semua job Nexabot (sumber kebenaran orchestrator).
  CREATE TABLE IF NOT EXISTS nexabot_global_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL DEFAULT 'nexabot',
    model TEXT NOT NULL DEFAULT '',
    session_id TEXT,
    provider_job_id TEXT NOT NULL DEFAULT '',
    queue_status TEXT NOT NULL DEFAULT 'QUEUED',
    credits_reserved INTEGER NOT NULL DEFAULT 0,
    credits_charged INTEGER NOT NULL DEFAULT 0,
    result_url TEXT NOT NULL DEFAULT '',
    priority INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    completed_at INTEGER,
    error_message TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT NOT NULL UNIQUE,
    -- Permintaan generate milik member (prompt, media, opsi) supaya bisa
    -- dikirim ulang oleh dispatcher, bukan hanya oleh tab yang masih terbuka.
    payload_json TEXT NOT NULL DEFAULT '',
    -- usage_id saldo yang direservasi job ini (refund/rekonsiliasi admin).
    charge_usage_id INTEGER,
    -- Upstream sudah selesai, server masih finalisasi (unduh/watermark).
    -- Lane sudah dilepas untuk job berikutnya, jadi job ini tidak boleh
    -- dihitung job aktif upstream di kartu admin/keadilan antrean.
    upstream_done_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL CHECK(provider IN ('brain','weavy','wavespeed','roboneo','runninghub','framia','leonardo','createpulse','galleri5','oneover','firefly','riverside','nexabot')),
    name TEXT NOT NULL,
    token_value TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    credits INTEGER DEFAULT NULL,
    credit_group TEXT DEFAULT NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'sold')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)

// ── Antrean + notifikasi: kolom worker di generation_job ──────────────────
// Kolom ditambah hanya bila belum ada, supaya DB produksi yang sudah berisi
// job tidak perlu dibuat ulang. Kolom-kolomnya juga tercantum di CREATE TABLE
// di atas untuk instalasi baru.
const jobColumns = db.prepare("PRAGMA table_info(generation_job)").all() as { name: string }[]
const GENERATION_JOB_COLUMNS: [string, string][] = [
  ['credential_source', "TEXT NOT NULL DEFAULT ''"],
  ['server_poll', 'INTEGER NOT NULL DEFAULT 1'],
  ['poll_misses', 'INTEGER NOT NULL DEFAULT 0'],
  ['notified_at', 'INTEGER DEFAULT NULL'],
]
for (const [colName, colType] of GENERATION_JOB_COLUMNS) {
  if (!jobColumns.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE generation_job ADD COLUMN ${colName} ${colType}`)
  }
}
// Indeks untuk worker (ambil job server-key tertua) + halaman Antrean (daftar
// per user terbaru dulu) + pemberitahuan transisi (cari done/failed belum
// diberitahu).
db.exec('CREATE INDEX IF NOT EXISTS idx_generation_job_worker ON generation_job(credential_source, server_poll, status, updated_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_generation_job_user_updated ON generation_job(user_id, updated_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_generation_job_notified ON generation_job(status, notified_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_nexabot_global_queue ON nexabot_global_job(queue_status, priority, created_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_nexabot_global_user ON nexabot_global_job(user_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_nexabot_global_session ON nexabot_global_job(session_id)')
// Kolom payload ditambahkan belakangan: DB produksi yang sudah berisi antrean
// tidak perlu dibuat ulang.
// Hasil probe kredit/paket terakhir per session Nexabot: routing memakai
// akun paling dekat kedaluwarsa dulu dan melewati akun kredit habis, jadi
// saldo + masa berlaku dari body probe harus tersimpan, bukan hanya
// status HTTP-nya. NULL = belum pernah terbaca (bukan nol).
const nexabotSessionColumns = db.prepare('PRAGMA table_info(nexabot_session)').all() as { name: string }[]
for (const [colName, colType] of [
  ['credit_balance', 'REAL'],
  ['credit_checked_at', 'INTEGER'],
  ['package_expires_at', 'INTEGER'],
  ['unlimited_active', 'INTEGER'],
] as const) {
  if (!nexabotSessionColumns.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE nexabot_session ADD COLUMN ${colName} ${colType}`)
  }
}
const globalJobColumns = db.prepare('PRAGMA table_info(nexabot_global_job)').all() as { name: string }[]
if (!globalJobColumns.some((c) => c.name === 'payload_json')) {
  db.exec("ALTER TABLE nexabot_global_job ADD COLUMN payload_json TEXT NOT NULL DEFAULT ''")
}
if (!globalJobColumns.some((c) => c.name === 'charge_usage_id')) {
  db.exec('ALTER TABLE nexabot_global_job ADD COLUMN charge_usage_id INTEGER')
}
if (!globalJobColumns.some((c) => c.name === 'upstream_done_at')) {
  db.exec('ALTER TABLE nexabot_global_job ADD COLUMN upstream_done_at INTEGER')
}

const tokenColumns = db.prepare("PRAGMA table_info(tokens)").all() as { name: string }[]
if (!tokenColumns.some(c => c.name === 'credits')) {
  db.exec("ALTER TABLE tokens ADD COLUMN credits INTEGER DEFAULT NULL")
}
if (!tokenColumns.some(c => c.name === 'credit_group')) {
  db.exec("ALTER TABLE tokens ADD COLUMN credit_group TEXT DEFAULT NULL")
}

db.exec(`
  CREATE TABLE IF NOT EXISTS token_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'confirmed', 'rejected')),
    bulk_id TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (token_id) REFERENCES tokens(id)
  )
`)

const orderColumns = db.prepare("PRAGMA table_info(token_orders)").all() as { name: string }[]
if (!orderColumns.some(c => c.name === 'bulk_id')) {
  db.exec("ALTER TABLE token_orders ADD COLUMN bulk_id TEXT NOT NULL DEFAULT ''")
}
// Token Bank: pembelian sekarang lewat checkout VelianPay. Nominal unik
// disimpan per order supaya webhook/poller bisa mengonfirmasi bulk yang dibayar.
if (!orderColumns.some(c => c.name === 'amount')) {
  db.exec("ALTER TABLE token_orders ADD COLUMN amount INTEGER NOT NULL DEFAULT 0")
}
if (!orderColumns.some(c => c.name === 'amount_total')) {
  db.exec("ALTER TABLE token_orders ADD COLUMN amount_total INTEGER NOT NULL DEFAULT 0")
}
if (!orderColumns.some(c => c.name === 'unique_code')) {
  db.exec("ALTER TABLE token_orders ADD COLUMN unique_code INTEGER NOT NULL DEFAULT 0")
}
for (const [name, sql] of [
  ['paid_amount', 'ALTER TABLE token_orders ADD COLUMN paid_amount INTEGER NOT NULL DEFAULT 0'],
  ['paid_at', 'ALTER TABLE token_orders ADD COLUMN paid_at DATETIME'],
  ['pay_ref', "ALTER TABLE token_orders ADD COLUMN pay_ref TEXT NOT NULL DEFAULT ''"],
] as const) {
  if (!orderColumns.some(c => c.name === name)) db.exec(sql)
}

// Provider tanpa dompet (Roboneo/Framia, dll.) tidak bisa dikreditkan
// otomatis. Permintaan top-up-nya dicatat di sini, lalu admin memverifikasi
// pembayaran dan menyerahkan kunci/saldo provider secara manual.
db.exec(`
  CREATE TABLE IF NOT EXISTS provider_topup_request (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_provider_topup_request_user
  ON provider_topup_request(user_id, created_at DESC)
`)

const adminUser = db.prepare("SELECT id FROM users WHERE role = 'admin' AND email = 'nuallakoko@gmail.com'").get() as { id: number } | undefined
if (adminUser) {
  db.prepare("UPDATE users SET approved = 1 WHERE id = ?").run(adminUser.id)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS createpulse_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS createpulse_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS createpulse_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Wallet MuseAI (MusangAPI — chat, image, video via OpenAI-compatible) ──
// Prepaid Rp per generate. Kredensial MusangAPI server-level (app_settings),
// member membayar lewat saldo ini.
db.exec(`
  CREATE TABLE IF NOT EXISTS muse_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS muse_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS muse_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'video',
    cost INTEGER NOT NULL,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Wallet ARKX Nxbot ────────────────────────────────────────────────────────
// Sama seperti CreatePulse (prepaid Rp per generate), tapi saldo terpisah:
// harga flat Rp 150/generate dan tidak menyentuh ledger CreatePulse.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// `kind` memisahkan top up saldo ('balance') dari pembelian paket Unlimited
// ('unlimited'). Kolom `days` + `expires_at` hanya terisi untuk paket, dan diisi
// saat admin approve — bukan saat user mengajukan. `package_slug` menyimpan
// varian yang dibeli (mist. unlimited_monthly) supaya riwayat & antrian admin
// bisa menampilkan namanya, bukan cuma jumlah hari.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    kind TEXT NOT NULL DEFAULT 'balance' CHECK(kind IN ('balance', 'unlimited')),
    days INTEGER NOT NULL DEFAULT 0,
    package_slug TEXT NOT NULL DEFAULT '',
    started_at DATETIME,
    expires_at DATETIME,
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// Migrasi DB lama: kolom paket Unlimited ditambahkan kalau belum ada.
const nexabotTopupColumns = db.prepare("PRAGMA table_info(nexabot_topup)").all() as { name: string }[]
if (!nexabotTopupColumns.some(c => c.name === 'kind')) {
  db.exec("ALTER TABLE nexabot_topup ADD COLUMN kind TEXT NOT NULL DEFAULT 'balance'")
}
if (!nexabotTopupColumns.some(c => c.name === 'days')) {
  db.exec('ALTER TABLE nexabot_topup ADD COLUMN days INTEGER NOT NULL DEFAULT 0')
}
if (!nexabotTopupColumns.some(c => c.name === 'started_at')) {
  db.exec('ALTER TABLE nexabot_topup ADD COLUMN started_at DATETIME')
}
if (!nexabotTopupColumns.some(c => c.name === 'expires_at')) {
  db.exec('ALTER TABLE nexabot_topup ADD COLUMN expires_at DATETIME')
}
if (!nexabotTopupColumns.some(c => c.name === 'package_slug')) {
  db.exec("ALTER TABLE nexabot_topup ADD COLUMN package_slug TEXT NOT NULL DEFAULT ''")
}
db.exec('CREATE INDEX IF NOT EXISTS idx_nexabot_topup_active ON nexabot_topup(user_id, kind, status)')
// Premium Credit NexaVids 2.0: saldo kredit terpisah (1 kredit = 1 generate
// NexaVids video/gambar). Top up-nya tetap baris nexabot_topup dengan
// package_slug nexavids_* dan kolom credits (kind tetap 'balance' supaya
// CHECK lama tidak perlu dibangun ulang).
if (!nexabotTopupColumns.some(c => c.name === 'credits')) {
  db.exec('ALTER TABLE nexabot_topup ADD COLUMN credits INTEGER NOT NULL DEFAULT 0')
}
// Lot Premium Credit NexaVids 2.0: tiap topup menjadi satu lot yang
// kedaluwarsa 48 jam setelah dikredit. Satuan internal = setengah kredit
// (1 generate NexaVids = 0,5 kredit = 1 unit), pemakaian FIFO lot terdekat
// kedaluwarsanya.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_premium_lot (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    units_remaining INTEGER NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,
    source_topup_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_nexabot_premium_lot_user ON nexabot_premium_lot(user_id, expires_at)')

db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
// Penanda sumber bayar per usage: 1 = dipotong dari saldo Premium Credit
// (refundnya kembali ke kredit, bukan Rupiah), 0 = dari saldo Rupiah biasa.
const nexabotUsageColumns = db.prepare("PRAGMA table_info(nexabot_usage)").all() as { name: string }[]
if (!nexabotUsageColumns.some(c => c.name === 'premium_credit')) {
  db.exec('ALTER TABLE nexabot_usage ADD COLUMN premium_credit INTEGER NOT NULL DEFAULT 0')
}
if (!nexabotUsageColumns.some(c => c.name === 'premium_lot_id')) {
  db.exec('ALTER TABLE nexabot_usage ADD COLUMN premium_lot_id INTEGER NOT NULL DEFAULT 0')
}
// Rincian potongan Premium Credit lintas lot (JSON [{lotId, units}]):
// refund mengembalikan unit persis ke lot asalnya, bukan menumpuk semua
// ke lot pertama. Kosong = usage lama satu lot (premium_lot_id).
if (!nexabotUsageColumns.some(c => c.name === 'premium_lot_allocations')) {
  db.exec("ALTER TABLE nexabot_usage ADD COLUMN premium_lot_allocations TEXT NOT NULL DEFAULT ''")
}
// Idempotensi deduct per batch_id: satu (user, batch_id) hanya boleh punya
// satu usage 'used' — retry deduct dengan batch_id sama mengembalikan
// usage lama, tidak memotong dua kali. Parsial: batch kosong dan label
// kategori lama ('shorts'/'animasi'/'dracin' dipakai ulang tiap job oleh
// worker, bukan kunci idempotensi) dikecualikan, dan usage yang sudah
// refunded tidak menghalangi potongan baru dengan batch_id yang sama.
// Duplikat 'used' lama (sebelum index ini) dibersihkan batch_id-nya
// (baris & nominal tetap utuh) supaya index bisa dibuat di DB produksi.
db.exec(`
  UPDATE nexabot_usage SET batch_id = ''
   WHERE id IN (
     SELECT id FROM (
       SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id, batch_id ORDER BY id ASC) AS rn
         FROM nexabot_usage
        WHERE status = 'used' AND batch_id IS NOT NULL
          AND batch_id NOT IN ('', 'shorts', 'animasi', 'dracin')
     ) WHERE rn > 1
   )
`)
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_nexabot_usage_batch_idempoten
    ON nexabot_usage(user_id, batch_id)
   WHERE status = 'used' AND batch_id IS NOT NULL
     AND batch_id NOT IN ('', 'shorts', 'animasi', 'dracin')
`)

// ─── Tiket pembayaran relay ARKX Nxbot ────────────────────────────────────────
// Relay menyuntikkan kredensial server (kunci/sesi induk), jadi ia harus bisa
// membuktikan bahwa generate ini sudah dibayar lewat /api/nexabot/deduct.
// Klien mengirim `usage_id` itu sebagai header X-Nexabot-Charge; satu baris di
// sini memastikan satu usage hanya bisa menghasilkan SATU job:
//   'reserved' — sedang dipakai submit (boleh diulang saat upstream 429),
//   'consumed' — upstream sudah menerima job; tiket tidak bisa dipakai lagi.
// Tanpa FK ke nexabot_usage: tabel ini hanya jejak pemakaian tiket, bukan
// pemilik data usage (baris usage tidak pernah dihapus).
db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_charge_ticket (
    usage_id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    route TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved', 'consumed')),
    job_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`)

// ─── Wallet ARKX SV labs (token, bukan Rp) ────────────────────────────────────────
// 1 token = Rp 1.700 (lihat shared/pricing.ts). `balance` dihitung dalam
// TOKEN, sedangkan `amount` di seavi_topup adalah Rupiah yang dibayar dan
// `tokens` adalah token yang dikreditkan saat admin approve.
db.exec(`
  CREATE TABLE IF NOT EXISTS seavi_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS seavi_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    tokens INTEGER NOT NULL DEFAULT 0,
    package_slug TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// Migrasi DB lama: kolom paket token ditambahkan kalau belum ada.
const seaviTopupColumns = db.prepare("PRAGMA table_info(seavi_topup)").all() as { name: string }[]
if (!seaviTopupColumns.some(c => c.name === 'tokens')) {
  db.exec('ALTER TABLE seavi_topup ADD COLUMN tokens INTEGER NOT NULL DEFAULT 0')
}
if (!seaviTopupColumns.some(c => c.name === 'package_slug')) {
  db.exec("ALTER TABLE seavi_topup ADD COLUMN package_slug TEXT NOT NULL DEFAULT ''")
}

db.exec(`
  CREATE TABLE IF NOT EXISTS seavi_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// `units` = jumlah job yang sudah dibayar satu baris usage. Dipakai tiket
// kunci server ARKX SV labs: satu potongan untuk Motion Control multi-slot
// membayar beberapa job sekaligus, jadi batasnya harus ikut tercatat.
for (const tabel of ['seavi_usage']) {
  const kolom = db.prepare(`PRAGMA table_info(${tabel})`).all() as { name: string }[]
  if (!kolom.some((c) => c.name === 'units')) {
    db.exec(`ALTER TABLE ${tabel} ADD COLUMN units INTEGER NOT NULL DEFAULT 1`)
  }
}

// ─── Wallet ARKX PSbot (Rupiah, sistem sama dengan ARKX SV labs) ──────────────────────
// Saldo per member dihitung dalam RUPIAH (tarif developer ARKX PSbot = IDR), tapi
// seluruh mesinnya meniru ARKX SV labs: saldo di server, dipotong per generate lewat
// /deduct, relay memasang kunci server dengan tiket pembayaran. Bedanya cuma
// satuan — `balance` di sini Rp, bukan token. `units` di posbot_usage dipakai
// tiket multi-job provider_charge_ticket (jalur yang sama dengan ARKX SV labs).
db.exec(`
  CREATE TABLE IF NOT EXISTS posbot_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS posbot_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS posbot_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Wallet RunningHub (Rupiah, mesin sama dengan ARKX PSbot) ─────────────────
// Member top up Rp, generate memotong tarif flat (shared/pricing.ts), relay
// memasang token master operator dari pool runninghub_master_token.
db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Pool token master RunningHub (milik operator) ────────────────────────
// Admin menempel banyak access token (JWT) / API key; relay merotasinya per
// submit. Token TIDAK PERNAH dikembalikan ke browser — hanya statusnya.
// status: active (siap pakai) | cooldown (saldo habis, tunggu isi/klaim) |
// rejected (ditolak upstream, tunggu ganti token).
db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_master_token (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL DEFAULT '',
    token TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'jwt' CHECK(kind IN ('jwt', 'key')),
    account TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cooldown', 'rejected')),
    cooldown_until INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    last_used_at INTEGER,
    points_balance REAL,
    points_checked_at INTEGER,
    last_claim_day TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`)

// Afinitas task → token pool: task RunningHub terikat akun pembuatnya, jadi
// poll/download harus memakai token yang sama. Disimpan di DB supaya restart
// server tidak menghilangkan afinitas task yang sedang berjalan.
// token_id 0 = token env RUNNINGHUB_ACCESS_TOKEN (entri implisit).
db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_task_token (
    task_id TEXT PRIMARY KEY,
    token_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )
`)

// ─── Wallet Kie AI (Rupiah, mesin sama dengan RunningHub) ─────────────────
// Member top up Rp, generate Motion Control memotong tarif flat
// (shared/pricing.ts, default Rp 2.500/generate), relay memasang token master
// operator dari pool kie_master_token. RunningHub KOID: saldo member
// RunningHub dimigrasi ke sini 1:1 Rupiah (server/lib/kieMigration.ts) dan
// saldo RunningHub di-nol-kan setelah migrasi.
db.exec(`
  CREATE TABLE IF NOT EXISTS kie_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS kie_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS kie_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Pool token master Kie AI (milik operator) ────────────────────────────
// Meniru runninghub_master_token, TANPA kolom klaim harian RunningHub
// (points_balance / last_claim_day): Kie AI tidak punya klaim harian.
// credit_balance = snapshot kredit Kie terakhir dari probe kredit
// (null = belum pernah dicek). Token TIDAK PERNAH dikembalikan ke browser.
// kind 'key' = API key Bearer; kind 'web' = nilai cookie `authorization`
// login web kie.ai (jalur web-auth, lihat server/lib/kieTransport.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS kie_master_token (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL DEFAULT '',
    token TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'key' CHECK(kind IN ('key', 'web')),
    account TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cooldown', 'rejected')),
    cooldown_until INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    last_used_at INTEGER,
    credit_balance REAL,
    credit_checked_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`)
// Migrasi: DB lama punya CHECK kind hanya ('key'). Rebuild dengan CHECK
// dilebarkan ke ('key', 'web') mengikuti pola license_memberships — hanya
// jalan bila SQL tabel belum menyebut 'web' (idempoten; DB baru langsung
// benar dari CREATE di atas). Semua baris + id dipertahankan apa adanya:
// baris rejected lama TIDAK di-convert otomatis — konversi ke web terjadi
// hanya saat admin menambahkan ulang token yang sama sebagai kind web
// (gerbang aktivasi), jadi merge/deploy migrasi ini tidak mengubah
// perilaku member. sqlite_sequence dipulihkan supaya id tidak dipakai
// ulang (afinitas kie_task_token + cache cek bergantung pada id).
{
  const baris = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'kie_master_token'",
  ).get() as { sql?: string } | undefined
  if (baris?.sql && !baris.sql.includes("'web'")) {
    const seqRow = db.prepare(
      "SELECT seq FROM sqlite_sequence WHERE name = 'kie_master_token'",
    ).get() as { seq?: number } | undefined
    const seqLama = typeof seqRow?.seq === 'number' ? seqRow.seq : 0
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE kie_master_token_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT NOT NULL DEFAULT '',
            token TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL DEFAULT 'key' CHECK(kind IN ('key', 'web')),
            account TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cooldown', 'rejected')),
            cooldown_until INTEGER NOT NULL DEFAULT 0,
            last_error TEXT NOT NULL DEFAULT '',
            last_used_at INTEGER,
            credit_balance REAL,
            credit_checked_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          INSERT INTO kie_master_token_new
            (id, label, token, kind, account, status, cooldown_until, last_error,
             last_used_at, credit_balance, credit_checked_at, created_at, updated_at)
          SELECT id, label, token, kind, account, status, cooldown_until, last_error,
             last_used_at, credit_balance, credit_checked_at, created_at, updated_at
          FROM kie_master_token;
          DROP TABLE kie_master_token;
          ALTER TABLE kie_master_token_new RENAME TO kie_master_token;
        `)
        // INSERT ber-id eksplisit hanya menaikkan sequence sampai id
        // terbesar yang masih ada; pulihkan nilai lama bila lebih besar
        // (baris ber-id terbesar mungkin sudah dihapus sebelum migrasi).
        const maks = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM kie_master_token').get() as { m: number }
        const seqBaru = Math.max(seqLama, maks.m)
        db.prepare("DELETE FROM sqlite_sequence WHERE name = 'kie_master_token'").run()
        if (seqBaru > 0) {
          db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('kie_master_token', ?)").run(seqBaru)
        }
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }
}

// Afinitas task → token pool Kie: polling status Kie harus memakai token yang
// sama dengan submit (task terikat akun pembuatnya). token_id 0 = token env
// KIE_MASTER_API_KEY (entri implisit).
db.exec(`
  CREATE TABLE IF NOT EXISTS kie_task_token (
    task_id TEXT PRIMARY KEY,
    token_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )
`)

// ─── Audit migrasi saldo RunningHub → Kie AI ─────────────────────────────
// Satu baris per user yang dimigrasi (idempotency_key = `rh2kie:<user_id>`).
// Migrasi JANGAN pernah dijalankan dua kali untuk user yang sama: endpoint
// /api/kie-wallet/migrate menolak user yang sudah punya baris 'completed'.
// Saldo sumber di-nol-kan di transaksi yang sama dengan pengkreditan Kie.
db.exec(`
  CREATE TABLE IF NOT EXISTS kie_balance_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    runninghub_amount INTEGER NOT NULL,
    kie_amount INTEGER NOT NULL,
    rate TEXT NOT NULL DEFAULT '1:1',
    status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('completed', 'failed')),
    admin_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_kie_migrations_user ON kie_balance_migrations(user_id)')

// ─── Wallet ARKX Drghi (Rupiah, server-managed) ───────────────────────
// API key operator disimpan admin; member membayar saldo Rupiah. Hanya model
// Ready yang diterima relay. `units` dipakai tiket multi-job.
db.exec(`
  CREATE TABLE IF NOT EXISTS dirghi_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS dirghi_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS dirghi_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS sml_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS sml_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS sml_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS muller_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS muller_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
// ─── Antrean batch ARKX Animasi (worker server) ────────────────────────────
// Satu baris per batch (3/4/6 scene) + satu baris per scene supaya restart
// server bisa melanjutkan poll job yang sudah tercatat, dan refund per scene
// idempoten lewat usage_id.
db.exec(`
  CREATE TABLE IF NOT EXISTS animasi_batch (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','stopping','done','failed','stopped')),
    input_json TEXT NOT NULL,
    merged_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS animasi_batch_scene (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','generating','done','error','stopped')),
    usage_id INTEGER,
    upstream_job_id TEXT NOT NULL DEFAULT '',
    upstream_account_id TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    final_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(batch_id, idx),
    FOREIGN KEY (batch_id) REFERENCES animasi_batch(id)
  )
`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_animasi_batch_user ON animasi_batch(user_id)`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_animasi_batch_scene_batch ON animasi_batch_scene(batch_id)`)
// ─── Generate Movie Muse 2.0 (di balik flag GENERATE_MOVIE_MUSE2_ENABLED) ──
// Project series + karakter + part. Tabel dibuat walau flag off (kosong,
// tidak mengganggu tools lain); API menolak 503 selama flag mati.
db.exec(`
  CREATE TABLE IF NOT EXISTS movie_project (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    idea TEXT NOT NULL DEFAULT '',
    genre TEXT NOT NULL DEFAULT 'action',
    ratio TEXT NOT NULL DEFAULT '16:9',
    total_parts INTEGER NOT NULL DEFAULT 5,
    duration_sec INTEGER NOT NULL DEFAULT 30,
    bible TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    merged_url TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS movie_character (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    outfit TEXT NOT NULL DEFAULT '',
    power TEXT NOT NULL DEFAULT '',
    palette TEXT NOT NULL DEFAULT '',
    sheet_url TEXT NOT NULL DEFAULT '',
    sheet_job_id TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES movie_project(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS movie_part (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    part_no INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    synopsis TEXT NOT NULL DEFAULT '',
    cliffhanger TEXT NOT NULL DEFAULT '',
    storyboard_url TEXT NOT NULL DEFAULT '',
    storyboard_job_id TEXT NOT NULL DEFAULT '',
    master_prompt TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    video_job_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','storyboard','prompt','generating','done','failed')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(project_id, part_no),
    FOREIGN KEY (project_id) REFERENCES movie_project(id)
  )
`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_movie_project_user ON movie_project(user_id)`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_movie_character_project ON movie_character(project_id)`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_movie_part_project ON movie_part(project_id)`)
db.exec(`
  CREATE TABLE IF NOT EXISTS movie_merge_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed','cancelled')),
    progress INTEGER NOT NULL DEFAULT 0,
    stage TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    backsound_mode TEXT NOT NULL DEFAULT 'auto',
    custom_backsound_url TEXT NOT NULL DEFAULT '',
    part_count INTEGER NOT NULL DEFAULT 0,
    result_url TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    caption TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES movie_project(id)
  )
`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_movie_merge_project ON movie_merge_job(project_id)`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_movie_merge_user ON movie_merge_job(user_id)`)
// State retry otomatis scene (safety/dialog) dipersist: dulu hanya di
// memori rekursi worker, jadi restart di tengah retry safety membuat
// scene 'generating' tanpa job/usage dan divonis "tidak bisa dilacak"
// (live 2026-12-27 scene 5). Dengan kolom ini resume melanjutkan
// tingkat pelembutan + prompt persisnya.
const sceneColumns = db.prepare('PRAGMA table_info(animasi_batch_scene)').all() as { name: string }[]
const batchColumns = db.prepare('PRAGMA table_info(animasi_batch)').all() as { name: string }[]
for (const [col, ddl] of [
  // Merge manual background: klik Gabung mengantre, worker menggabung.
  // Dulu request HTTP menunggu ffmpeg 1080 preset medium selesai dan
  // timeout 120 dtk di klien / 300 dtk proxy (insiden 28 Des 2026).
  ['merge_status', "ALTER TABLE animasi_batch ADD COLUMN merge_status TEXT NOT NULL DEFAULT ''"],
  ['merge_error', "ALTER TABLE animasi_batch ADD COLUMN merge_error TEXT NOT NULL DEFAULT ''"],
] as const) {
  if (!batchColumns.some((c) => c.name === col)) db.exec(ddl)
}
for (const [col, ddl] of [
  ['upaya_safety', "ALTER TABLE animasi_batch_scene ADD COLUMN upaya_safety INTEGER NOT NULL DEFAULT 0"],
  ['upaya_dialog', "ALTER TABLE animasi_batch_scene ADD COLUMN upaya_dialog INTEGER NOT NULL DEFAULT 0"],
  ['prompt_override', "ALTER TABLE animasi_batch_scene ADD COLUMN prompt_override TEXT NOT NULL DEFAULT ''"],
  // Lease klaim scene: token pemroses + heartbeat updated_at. Scene
  // 'generating' tanpa job/usage TIDAK boleh divonis hilang hanya karena
  // dipindai ulang (live 2026-12-27 scene 1-4+6 divonis "tidak bisa
  // dilacak setelah restart" padahal tidak ada restart di tengah batch:
  // klaim queued->generating tidak meninggalkan jejak pemilik, jadi
  // pemindai berikutnya mengira scene yatim). Lease segar = masih
  // diproses pemiliknya; lease basi = resume otomatis.
  ['klaim_token', "ALTER TABLE animasi_batch_scene ADD COLUMN klaim_token TEXT NOT NULL DEFAULT ''"],
  // Bukti gerbang watermark lolos (applied + terverifikasi bersih).
  // final_url lama sebelum gerbang keras (default 0) TIDAK boleh
  // diunduh/digabung — itulah hasil berwatermark yang masih terlihat
  // pengguna. Scene seperti itu di-retry finishing (rekonsiliasi job
  // sama) sampai flag ini 1, dan tampil di Hasil Saya sebagai
  // "perlu finishing", bukan hilang diam-diam.
  ['watermark_bersih', "ALTER TABLE animasi_batch_scene ADD COLUMN watermark_bersih INTEGER NOT NULL DEFAULT 0"],
  // Bukti verifikasi SKOR TEMPLATE cleaner baru (d62f0e1, live
  // 2026-12-27 18:49 WIB). Scene done berlabel bersih sebelum bukti
  // ini ada adalah klaim lama yang terbukti false positive (sparkle
  // masih terlihat): ditandai perlu finishing ulang di UI, download
  // tidak disembunyikan. Hanya worker yang menulis kolom ini, sesudah
  // cleaner terverifikasi skor template.
  ['watermark_skor_pada', "ALTER TABLE animasi_batch_scene ADD COLUMN watermark_skor_pada TEXT NOT NULL DEFAULT ''"],
  // Finishing ulang scene done: worker mengunduh job asli + cleaner
  // baru; file lama dipertahankan sampai pengganti terverifikasi.
  ['finishing_ulang', "ALTER TABLE animasi_batch_scene ADD COLUMN finishing_ulang INTEGER NOT NULL DEFAULT 0"],
] as const) {
  if (!sceneColumns.some((c) => c.name === col)) db.exec(ddl)
}

// Backfill bukti bersih untuk scene yang selesai SESUDAH gerbang keras
// watermark live (deploy 7ec97c4, backend restart 2026-12-27 16:59 WIB
// = 09:59 UTC) tetapi SEBELUM kolom watermark_bersih ada: sejak gerbang
// itu, status done + final_url hanya ditulis sesudah cleaning applied
// + terverifikasi, jadi buktinya ada di statusnya sendiri. Tanpa
// backfill ini kolom default 0 menyembunyikan scene yang sudah terbukti
// bersih dari Hasil Saya/download/gabungan (live: episode 6/6 bersih
// 17:43 WIB tidak tampil di /hasil). Scene lebih lama TIDAK di-backfill:
// era sebelum peringatan watermark ditulis (sebelum 2026-12-26 malam)
// cleaning bisa gagal diam-diam, jadi scene itu tetap perlu finishing.
// Idempoten: hanya menyentuh flag 0, scene berperingatan watermark
// tidak pernah dinaikkan.
db.exec(`
  UPDATE animasi_batch_scene
  SET watermark_bersih = 1
  WHERE watermark_bersih = 0
    AND status = 'done'
    AND final_url <> ''
    AND updated_at >= '2026-12-27 09:59:00'
    AND error NOT LIKE '%Peringatan: watermark%'
    AND error NOT LIKE '%watermark% belum berhasil dibersihkan%'
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS muller_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    operator_shortfall INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
// Kekurangan settle estimate/r2v ditanggung operator (keputusan owner
// 2026-12-18): dicatat di operator_shortfall, member tidak ditagih tambahan.
// cost tetap jumlah yang benar-benar dibayar member (refund task gagal
// mengembalikan cost penuh, jadi cost tidak boleh melebihi pembayaran member).
const mullerUsageColumns = db.prepare('PRAGMA table_info(muller_usage)').all() as { name: string }[]
if (!mullerUsageColumns.some((c) => c.name === 'operator_shortfall')) {
  db.exec('ALTER TABLE muller_usage ADD COLUMN operator_shortfall INTEGER NOT NULL DEFAULT 0')
}

db.exec(`
  CREATE TABLE IF NOT EXISTS dirghi_task_owner (
    task_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    usage_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// ─── Wallet ARKX Studio (Rupiah, server-managed) ────────────────────────────
// API key operator disimpan admin (app_settings/env); member membayar saldo
// Rupiah per combo model|mode|durasi|resolusi. `units` dipakai tiket relay.
db.exec(`
  CREATE TABLE IF NOT EXISTS universeai_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS universeai_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS universeai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    cost INTEGER NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    batch_id TEXT,
    status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS universeai_task_owner (
    task_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    usage_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// Riwayat sinkronisasi harga ARKX Studio (server/lib/universeaiPriceSync.ts):
// setiap perubahan harga combo yang diterapkan/ditahan/diamati tercatat di
// sini. Snapshot aktifnya sendiri hidup di app_settings.
db.exec(`
  CREATE TABLE IF NOT EXISTS universeai_price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    combo TEXT NOT NULL,
    old_price INTEGER,
    new_price INTEGER,
    action TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)

// ─── Tiket pembayaran relay ARKX SV labs ─────────────────────────────────────────
// Relay menyuntikkan kunci server, jadi ia harus bisa membuktikan bahwa job
// ini sudah dibayar lewat /deduct. `max_jobs`/`used_jobs` membatasi jumlah job
// pada satu usage; klien tidak bisa mengarang jumlahnya karena angka itu
// ditulis server saat potong saldo.
db.exec(`
  CREATE TABLE IF NOT EXISTS provider_charge_ticket (
    provider TEXT NOT NULL,
    usage_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    max_jobs INTEGER NOT NULL DEFAULT 1,
    used_jobs INTEGER NOT NULL DEFAULT 0,
    last_job_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (provider, usage_id)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS provider_maintenance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT UNIQUE NOT NULL,
    is_maintenance INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS generation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    page TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt TEXT NOT NULL DEFAULT '',
    credits INTEGER DEFAULT 0,
    slot_count INTEGER DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'failed')),
    result_url TEXT DEFAULT NULL,
    error TEXT DEFAULT NULL,
    duration_ms INTEGER DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

db.exec(`CREATE INDEX IF NOT EXISTS idx_generation_logs_user_id ON generation_logs(user_id)`)
db.exec(`CREATE INDEX IF NOT EXISTS idx_generation_logs_created_at ON generation_logs(created_at)`)

// ── Anti-spam: catatan percobaan daftar per IP ───────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS register_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_register_attempts_ip_time ON register_attempts(ip, created_at)')

db.exec(`
  CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_email_time ON login_attempts(ip, email, created_at)')

const userCols = db.prepare("PRAGMA table_info(users)").all() as { name: string }[]
if (!userCols.some(c => c.name === 'refresh_token')) {
  db.exec('ALTER TABLE users ADD COLUMN refresh_token TEXT')
}
if (!userCols.some(c => c.name === 'refresh_expires')) {
  db.exec('ALTER TABLE users ADD COLUMN refresh_expires DATETIME')
}
// Refresh token member tidak lagi disimpan plaintext: yang disimpan hash
// SHA-256-nya (`refresh_token_hash`), plus hash token sebelumnya
// (`refresh_prev_hash` s.d. `refresh_prev_expires`) sebagai masa grace
// rotasi. Lihat server/lib/refreshToken.ts untuk desain lengkapnya.
if (!userCols.some(c => c.name === 'refresh_token_hash')) {
  db.exec('ALTER TABLE users ADD COLUMN refresh_token_hash TEXT')
}
if (!userCols.some(c => c.name === 'refresh_prev_hash')) {
  db.exec('ALTER TABLE users ADD COLUMN refresh_prev_hash TEXT')
}
if (!userCols.some(c => c.name === 'refresh_prev_expires')) {
  db.exec('ALTER TABLE users ADD COLUMN refresh_prev_expires DATETIME')
}
// Migrasi sekali jalan (idempoten, aman tiap boot): hash plaintext lama lalu
// kosongkan plaintext-nya. Token di tangan member tidak berubah, jadi tidak
// ada yang ter-logout massal. Baris yang hash-nya SUDAH terisi tapi
// plaintext-nya masih ada (ditulis kode lama saat rollback) sengaja dibiarkan:
// dual-read di matchRefreshToken menerima keduanya dan penulisan berikutnya
// (login/rotasi/logout) membersihkan plaintext-nya.
{
  const legacyRows = db.prepare(
    "SELECT id, refresh_token FROM users WHERE refresh_token IS NOT NULL AND refresh_token <> '' AND refresh_token_hash IS NULL",
  ).all() as { id: number; refresh_token: string }[]
  if (legacyRows.length > 0) {
    const migrate = db.transaction((rows: { id: number; refresh_token: string }[]) => {
      const upd = db.prepare('UPDATE users SET refresh_token_hash = ?, refresh_token = NULL WHERE id = ?')
      for (const row of rows) {
        upd.run(crypto.createHash('sha256').update(row.refresh_token, 'utf8').digest('hex'), row.id)
      }
    })
    migrate(legacyRows)
  }
  db.exec("UPDATE users SET refresh_token = NULL WHERE refresh_token = ''")
}
// Paket Pro (upgrade sekali bayar) disimpan terpisah dari `role`: admin tetap
// punya akses penuh, sedangkan user biasa naik dari free → pro lewat approval.
if (!userCols.some(c => c.name === 'plan')) {
  db.exec("ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'")
}
if (!userCols.some(c => c.name === 'pro_since')) {
  db.exec('ALTER TABLE users ADD COLUMN pro_since DATETIME')
}
// Afiliasi: kode unik tiap member + pencatat siapa yang mengundang saat daftar.
if (!userCols.some(c => c.name === 'referral_code')) {
  db.exec('ALTER TABLE users ADD COLUMN referral_code TEXT')
}
if (!userCols.some(c => c.name === 'referred_by')) {
  db.exec('ALTER TABLE users ADD COLUMN referred_by INTEGER')
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code)')
db.exec('CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by)')

// ── Konfirmasi pembayaran member baru ────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS membership_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_membership_payments_user ON membership_payments(user_id)')

// ── Upgrade Pro (sekali bayar, membuka Gemini Tools) ─────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS pro_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_pro_payments_user ON pro_payments(user_id)')
db.exec('CREATE INDEX IF NOT EXISTS idx_pro_payments_status ON pro_payments(status)')

// ─── Add-on Akun (member aktif: 3 akun email siap pakai / 30 hari) ───────────
// Member yang sudah terdaftar bisa menambah "jatah" akun email siap pakai:
// bayar Rp 100.000 → dapat 3 akun email per periode 30 hari. Akun diserahkan
// admin lewat kolom `accounts` (JSON: [{email, password, note}]); member
// melihatnya di halaman Add-on Akun. Approval menambah masa aktif 30 hari
// (memperpanjang dari expiry terakhir bila masih aktif).
db.exec(`
  CREATE TABLE IF NOT EXISTS account_addon_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    accounts TEXT NOT NULL DEFAULT '[]',
    period_start DATETIME,
    period_end DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_account_addon_payments_user ON account_addon_payments(user_id)')
db.exec('CREATE INDEX IF NOT EXISTS idx_account_addon_payments_status ON account_addon_payments(status)')

// ─── Tautan akun add-on → akun utama member ────────────────────────────────
// Member mendaftarkan sendiri email yang diserahkan admin sebagai akun
// ArkXMotion baru; saat registrasi dengan email yang tercantum di add-on
// ber-status approved & masih aktif, akun otomatis aktif (Pro, tanpa biaya
// join) dan DITAUTKAN ke akun utama yang membayar add-on. saldo_source
// menentukan darimana saldo dipotong: 'parent' = saldo akun utama,
// 'own' = saldo akun add-on sendiri (bisa top up sendiri). Diatur oleh
// PEMILIK akun utama dari halaman Add-on Akun.
db.exec(`
  CREATE TABLE IF NOT EXISTS account_addon_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    addon_user_id INTEGER NOT NULL UNIQUE,
    owner_user_id INTEGER NOT NULL,
    saldo_source TEXT NOT NULL DEFAULT 'parent' CHECK(saldo_source IN ('parent', 'own')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (addon_user_id) REFERENCES users(id),
    FOREIGN KEY (owner_user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_account_addon_links_owner ON account_addon_links(owner_user_id)')

// ── QRIS manual + verifikasi otomatis via email ───────────────────────────
// Tiap pengajuan top-up diberi KODE UNIK 3 digit pada digit terakhir nominal
// (Rp 50.000 → Rp 50.137). User membayar TEPAT segitu, parser email notifikasi
// bank/e-wallet mencocokkan nominal masuk ke `amount_total` baris pending —
// tanpa perlu API payment gateway. Kolom baru ditambahkan secara aditif ke
// tabel top-up lama supaya riwayat lama tidak tersentuh.
const QRIS_PAYMENT_COLUMNS: Array<[string, string]> = [
  ['unique_code', 'INTEGER'],
  ['amount_total', 'INTEGER'],
  ['paid_amount', 'INTEGER'],
  ['paid_at', 'DATETIME'],
  ['pay_ref', "TEXT NOT NULL DEFAULT ''"],
]
for (const tableName of [
  'provider_topup_request',
  'createpulse_topup',
  'muse_topup',
  'nexabot_topup',
  'seavi_topup',
  'posbot_topup',
  'runninghub_topup',
  'kie_topup',
  'dirghi_topup',
  'universeai_topup',
  'sml_topup',
  'muller_topup',
  'membership_payments',
  'pro_payments',
  'account_addon_payments',
]) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[]
  for (const [colName, colType] of QRIS_PAYMENT_COLUMNS) {
    if (!cols.some((c) => c.name === colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colType}`)
    }
  }
  // Pencarian cocok-nominal: pending punya amount_total unik dalam 24 jam.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${tableName}_amount_total ON ${tableName}(amount_total, status)`)
}

// Jejak audit verifikasi otomatis — admin bisa melihat email mana yang cocok
// ke pembayaran mana, dan kenapa sebuah email tidak menghasilkan approve.
db.exec(`
  CREATE TABLE IF NOT EXISTS payment_verify_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT 'email',
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id INTEGER,
    amount INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL,
    email_from TEXT NOT NULL DEFAULT '',
    email_subject TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_payment_verify_log_created ON payment_verify_log(created_at DESC)')

// ── VelianPay (checkout QRIS dinamis + deteksi bayar otomatis) ────────────
// Mapping pembayaran VelianPay → baris top-up kita. Dibuat server saat user
// mengajukan, diperbarui poller/webhook. Baris yang masih pending dan sudah
// lebih dari 7 hari tidak dipoll lagi.
//
// MIGRASI: database lama masih memakai tabel `basunipay_payment`. Kalau ada
// tabel lama dan tabel baru belum ada, rename tabel supaya DATA lama tetap
// terbaca (bukan bikin tabel baru yang kosong). Index lama dibuang, lalu
// index baru dibuat di bawah.
{
  const hasTable = (name: string) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  if (hasTable('basunipay_payment') && !hasTable('velianpay_payment')) {
    db.exec('ALTER TABLE basunipay_payment RENAME TO velianpay_payment')
  }
  db.exec('DROP INDEX IF EXISTS idx_basunipay_payment_status')
  db.exec('DROP INDEX IF EXISTS idx_basunipay_payment_ref')
}
db.exec(`
  CREATE TABLE IF NOT EXISTS velianpay_payment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL UNIQUE,
    payment_id TEXT NOT NULL DEFAULT '',
    ref_table TEXT NOT NULL,
    ref_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    base_amount INTEGER NOT NULL,
    unique_code INTEGER NOT NULL DEFAULT 0,
    payable_amount INTEGER NOT NULL,
    checkout_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'paid_late', 'expired', 'failed', 'cancelled', 'canceled')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
// URL QR (dari qris_branded_image_url) dari checkout VelianPay — ditampilkan
// inline di UI "Bayar TEPAT Rp …" tanpa perlu buka halaman checkout lagi.
{
  const cols = db.prepare("PRAGMA table_info(velianpay_payment)").all() as { name: string }[]
  if (!cols.some((c) => c.name === 'qris_image')) {
    db.exec("ALTER TABLE velianpay_payment ADD COLUMN qris_image TEXT NOT NULL DEFAULT ''")
  }
}
// `paid_late` = gateway menyatakan lunas SETELAH checkout ditutup dan
// pengajuannya tidak lagi pending (rekonsiliasi manual admin). Status ini
// ditulis poller/webhook sejak lama, tetapi CHECK lama tidak memuatnya:
// UPDATE-nya selalu melempar constraint error, sehingga barisnya tidak
// pernah tertandai dan notifikasi/log sesudahnya tidak pernah jalan —
// uang masuk tanpa jejak. SQLite tidak bisa mengubah CHECK di tempat,
// jadi tabel lama dibangun ulang sekali (data + kolom qris_image utuh).
{
  const definisi = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'velianpay_payment'",
  ).get() as { sql: string } | undefined
  if (definisi && !definisi.sql.includes("'paid_late'")) {
    const kolomLama = (db.prepare('PRAGMA table_info(velianpay_payment)').all() as { name: string }[])
      .map((c) => c.name)
    const kolomBaru = [
      'id', 'order_id', 'payment_id', 'ref_table', 'ref_id', 'user_id',
      'base_amount', 'unique_code', 'payable_amount', 'checkout_url',
      'status', 'created_at', 'paid_at', 'updated_at', 'qris_image',
    ]
    const kolomSama = kolomBaru.filter((k) => kolomLama.includes(k))
    db.transaction(() => {
      db.exec(`
        CREATE TABLE velianpay_payment_baru (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id TEXT NOT NULL UNIQUE,
          payment_id TEXT NOT NULL DEFAULT '',
          ref_table TEXT NOT NULL,
          ref_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          base_amount INTEGER NOT NULL,
          unique_code INTEGER NOT NULL DEFAULT 0,
          payable_amount INTEGER NOT NULL,
          checkout_url TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'paid_late', 'expired', 'failed', 'cancelled', 'canceled')),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          paid_at DATETIME,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          qris_image TEXT NOT NULL DEFAULT ''
        )
      `)
      db.exec(
        `INSERT INTO velianpay_payment_baru (${kolomSama.join(', ')})
         SELECT ${kolomSama.join(', ')} FROM velianpay_payment`,
      )
      db.exec('DROP TABLE velianpay_payment')
      db.exec('ALTER TABLE velianpay_payment_baru RENAME TO velianpay_payment')
    })()
  }
}
// Waktu kedaluwarsa checkout dari gateway (QRISGate `expires_at`) — sumber
// countdown jujur di UI member. NULL untuk checkout lama / gateway yang
// tidak mengirim expiry; UI tidak mengarang hitung mundur untuk yang NULL.
{
  const cols = db.prepare("PRAGMA table_info(velianpay_payment)").all() as { name: string }[]
  if (!cols.some((c) => c.name === 'expires_at')) {
    db.exec("ALTER TABLE velianpay_payment ADD COLUMN expires_at TEXT")
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_velianpay_payment_status ON velianpay_payment(status, created_at)')
// Poller adaptif menyaring status='pending' lalu mengurutkan updated_at
// (cek valid terakhir) — indeks ini melayani urutan antrean due-nya.
db.exec('CREATE INDEX IF NOT EXISTS idx_velianpay_payment_status_updated ON velianpay_payment(status, updated_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_velianpay_payment_ref ON velianpay_payment(ref_table, ref_id)')

// ── Pengaturan app (key-value) ───────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
// Kepemilikan voice hasil clone (ElevenLabs langsung; provider membedakan
// dari clone Nexabot supaya voice_id kedua sistem tidak tertukar).
db.exec(`
  CREATE TABLE IF NOT EXISTS cloned_voices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL DEFAULT 'elevenlabs',
    provider_voice_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    gender TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    deleted_at DATETIME,
    UNIQUE(provider, provider_voice_id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_cloned_voices_user ON cloned_voices(user_id, provider, deleted_at)')

// Harga join member baru: normal Rp 350.000, promo Rp 250.000. Keduanya bisa
// diubah admin; `membership_fee` adalah nominal yang benar-benar ditagih.
const originalFeeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'membership_fee_original'").get() as { value: string } | undefined
if (!originalFeeRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('membership_fee_original', '350000')").run()
}
// Terapkan harga baru sekali ke DB lama yang masih memakai default Rp 150.000.
const pricingV2Row = db.prepare("SELECT value FROM app_settings WHERE key = 'pricing_v2'").get() as { value: string } | undefined
if (!pricingV2Row) {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('membership_fee', '250000', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP"
  ).run()
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('pricing_v2', '1')").run()
}
const feeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'membership_fee'").get() as { value: string } | undefined
if (!feeRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('membership_fee', '250000')").run()
}
// Harga upgrade Pro untuk member lama default Rp 50.000 (sekali bayar, bisa diubah admin)
const proFeeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'pro_fee'").get() as { value: string } | undefined
if (!proFeeRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('pro_fee', '50000')").run()
}
// Harga Add-on Akun (3 akun email siap pakai / 30 hari). Bisa diubah admin;
// default Rp 100.000.
const addonFeeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'addon_fee'").get() as { value: string } | undefined
if (!addonFeeRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('addon_fee', '100000')").run()
}

const providers = ['wavespeed', 'magnific', 'roboneo', 'createpulse', 'framia', 'firefly', 'leonardo', 'gemini', 'openai', 'shotstack', 'creatomate', 'riverside', 'nexabot']
for (const p of providers) {
  const exists = db.prepare('SELECT id FROM provider_maintenance WHERE provider = ?').get(p)
  if (!exists) {
    db.prepare('INSERT INTO provider_maintenance (provider, is_maintenance, message) VALUES (?, 0, \'\')').run(p)
  }
}

// ── Notifications (admin → user broadcasts & system alerts) ─────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'info' CHECK(type IN ('info', 'warning', 'success', 'error', 'announcement')),
    target TEXT NOT NULL DEFAULT 'all' CHECK(target IN ('all', 'users', 'admins')),
    user_id INTEGER DEFAULT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    -- Tujuan klik notifikasi, mis. '/queue' (halaman Antrean). Kosong = tidak
    -- ada navigasi khusus; notifikasi admin lama tetap berfungsi tanpa link.
    link TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)')
db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)')
db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at)')
// Migrasi kolom link (lihat CREATE TABLE di atas) + indeks untuk endpoint
// /api/admin/notifications/mine (belum dibaca per user, terbaru dulu).
const notifColumns = db.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]
if (!notifColumns.some((c) => c.name === 'link')) {
  db.exec("ALTER TABLE notifications ADD COLUMN link TEXT NOT NULL DEFAULT ''")
}
db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read, created_at DESC)')

// ── Biaya upstream ARKX Nxbot per job ────────────────────────────────────
// Pertanyaan yang tabel ini jawab: "paket Unlimited yang saya jual menutup biaya
// atau saya yang mensubsidi?" Tanpa catatan ini, pemakaian member yang gratis
// (biaya lokal 0) tidak meninggalkan jejak apa pun, padahal job-nya tetap
// dibayar ke nexabot lewat kredensial yang dipakai.
//
// Dua hal yang dicatat dan dua hal yang SENGAJA tidak:
//  - dicatat: jenis kredensial (cookie sesi vs API key) dan sidik jarinya, supaya
//    terlihat job seorang member memakai kredensial siapa (kredensial miliknya
//    atau kredensial induk) tanpa pernah menyimpan rahasianya;
//  - dicatat: angka biaya HANYA kalau upstream melaporkannya. Kalau tidak,
//    nilainya NULL dan jumlah job-nya yang jadi ukuran — bukan angka karangan;
//  - tidak dicatat: isi kredensial (cookie/API key) dalam bentuk apa pun;
//  - tidak dicatat: rute baca seperti poll job/health/credit, supaya tabelnya
//    tidak tenggelam oleh poll tiap detik.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexabot_upstream_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    route TEXT NOT NULL,
    credential_kind TEXT NOT NULL CHECK(credential_kind IN ('cookie', 'api-key')),
    credential_fingerprint TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    cost_field TEXT,
    cost_value REAL,
    evidence TEXT,
    created_at INTEGER NOT NULL
  )
`)
// user_id sengaja tanpa foreign key: baris boleh tidak teratribusi (relay ini
// terbuka untuk pemanggil tanpa identitas), dan itu keadaan yang sah.
// Kolom ini ditambahkan setelah tabelnya sempat dipakai, jadi migrasinya dicek
// lewat PRAGMA (pola yang sama dengan kolom-kolom users di atas). Isinya:
//   'own-key'     kunci yang dikirim member sendiri
//   'own-cookie'  cookie sesi yang dikirim member sendiri
//   'master'      kunci induk milik server (disuntikkan relay)
//   'client-master' kunci induk yang MASIH dikirim klien — jejak kunci yang
//                   beredar di browser, dan justru yang ingin dihabiskan
const kolomUsage = db.prepare('PRAGMA table_info(nexabot_upstream_usage)').all() as { name: string }[]
if (!kolomUsage.some((c) => c.name === 'credential_source')) {
  db.exec("ALTER TABLE nexabot_upstream_usage ADD COLUMN credential_source TEXT NOT NULL DEFAULT ''")
}
// Session orchestrator yang menangani job (bukan kredensialnya) untuk laporan admin.
if (!kolomUsage.some((c) => c.name === 'session_id')) {
  db.exec('ALTER TABLE nexabot_upstream_usage ADD COLUMN session_id TEXT')
}
db.exec('CREATE INDEX IF NOT EXISTS idx_nxb_usage_source ON nexabot_upstream_usage(credential_source, created_at)')

db.exec('CREATE INDEX IF NOT EXISTS idx_nxb_usage_user ON nexabot_upstream_usage(user_id, created_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_nxb_usage_created ON nexabot_upstream_usage(created_at)')

// ── Pemakaian AI ARKX AUTO Studio (kunci Gemini milik server) ─────────
// Studio memanggil relay ini untuk transkripsi/plan/TTS. Biaya upstream
// ditanggung operator, jadi tiap panggilan dicatat untuk batas harian per
// member (app_settings 'studio_ai_daily_cap').
db.exec(`
  CREATE TABLE IF NOT EXISTS studio_ai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    status INTEGER NOT NULL DEFAULT 0,
    ms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_studio_ai_usage_day ON studio_ai_usage(user_id, created_at)')

// ── Antrean credential dari extension (sync-tokens) ───────────────────
// Dulu antrean ini hanya hidup di memori proses. Setiap deploy me-restart
// server, dan cookie sesi nexabot yang baru dikirim extension tapi belum sempat
// diambil poller app (interval 30 detik) ikut hilang — pengguna melihat sync
// "berhasil" tapi login-nya tidak pernah masuk. Sekarang antrean ditulis ke DB,
// jadi ia melewati restart. Versi Vercel (api/sync-tokens.ts) menyimpannya di
// Postgres per user; tabel ini padanannya untuk server Express.
db.exec(`
  CREATE TABLE IF NOT EXISTS sync_token_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    token TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'token',
    source TEXT,
    created_at INTEGER NOT NULL
  )
`)
// user_id sengaja TANPA foreign key: antrean ini data sementara, dan baris milik
// pengguna yang sudah dihapus cukup dipangkas oleh TTL. FK di sini akan mengubah
// sync yang sah menjadi error 500 begitu ada baris users yang hilang.
db.exec('CREATE INDEX IF NOT EXISTS idx_sync_queue_user_provider ON sync_token_queue(user_id, provider)')
db.exec('CREATE INDEX IF NOT EXISTS idx_sync_queue_created ON sync_token_queue(created_at)')
// Credential yang sama tidak perlu disimpan dua kali untuk user+provider yang
// sama; router memakai INSERT OR IGNORE dan mengandalkan batasan unik ini.
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_queue_unique ON sync_token_queue(user_id, provider, token)')

// ── Klaim hadiah harian RunningHub (cron server) ────────────────────────
// Token disalin dari browser hanya setelah pengguna menyalakan klaim otomatis
// di Providers. Credential ini TIDAK pernah dikembalikan lewat API (yang keluar
// hanya id akun + status); mengganti daftar token menghapus baris yang tidak
// dikirim lagi, jadi token lama tidak menumpuk di DB.
// `last_success_day` memakai hari UTC+8 (reset RunningHub), bukan tanggal lokal
// server, supaya klaim tidak dobel/terlewat saat zona waktu VPS berbeda.
db.exec(`
  CREATE TABLE IF NOT EXISTS runninghub_claim_token (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT NOT NULL,
    account TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','claimed','already','rejected','error')),
    last_message TEXT NOT NULL DEFAULT '',
    last_attempt_at INTEGER,
    last_success_day TEXT,
    attempt_day TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`)
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_rh_claim_user_token ON runninghub_claim_token(user_id, token)')
db.exec('CREATE INDEX IF NOT EXISTS idx_rh_claim_user ON runninghub_claim_token(user_id)')

// ── Afiliasi member ───────────────────────────────────────────────────────
// Komisi 25% dari pembayaran join Pro yang berasal dari link afiliasi member.
// Saldo dan penarikan dicatat terpisah dari saldo generate provider.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_accounts (
    user_id INTEGER PRIMARY KEY,
    balance INTEGER NOT NULL DEFAULT 0,
    total_earned INTEGER NOT NULL DEFAULT 0,
    total_withdrawn INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_commissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affiliate_user_id INTEGER NOT NULL,
    referred_user_id INTEGER NOT NULL,
    payment_id INTEGER NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    rate INTEGER NOT NULL DEFAULT 25,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affiliate_user_id) REFERENCES users(id),
    FOREIGN KEY (referred_user_id) REFERENCES users(id),
    FOREIGN KEY (payment_id) REFERENCES membership_payments(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_user ON affiliate_commissions(affiliate_user_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_referred ON affiliate_commissions(referred_user_id)')
// Komisi afiliasi dari pembayaran LISENSI PERTAMA member baru (join via
// lisensi Rp75.000 menggantikan fee join lama). Tabel terpisah karena
// affiliate_commissions.payment_id ber-FK ke membership_payments; bentuknya
// sama persis supaya overview bisa menggabungkan keduanya.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_commissions_license (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affiliate_user_id INTEGER NOT NULL,
    referred_user_id INTEGER NOT NULL,
    license_payment_id INTEGER NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    rate INTEGER NOT NULL DEFAULT 25,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affiliate_user_id) REFERENCES users(id),
    FOREIGN KEY (referred_user_id) REFERENCES users(id),
    FOREIGN KEY (license_payment_id) REFERENCES license_payments(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_license_user ON affiliate_commissions_license(affiliate_user_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_license_referred ON affiliate_commissions_license(referred_user_id)')
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    destination TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','rejected')),
    admin_note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_withdrawals_user ON affiliate_withdrawals(user_id, created_at DESC)')
db.exec("CREATE INDEX IF NOT EXISTS idx_affiliate_withdrawals_status ON affiliate_withdrawals(status, created_at)")

// ── ARKX API reseller (portal partner) ─────────────────────────────────────
// Satu wallet Rupiah untuk reseller yang memanggil API ARKX dari bot/web
// mereka sendiri. Portal punya akun register/login SENDIRI
// (arkx_api_account), terpisah dari akun member `users` — kredensial portal
// tidak bisa masuk situs member. Partner lama yang terhubung ke member
// (user_id terisi, account_id kosong) tetap bekerja. Persetujuan manual oleh
// admin; API key hanya disimpan sebagai hash SHA-256 (plaintext ditampilkan
// sekali saat dibuat, tidak pernah disimpan/dilog). Wallet dimiliki partner
// (partner_id), bukan member, supaya reseller non-member tetap bisa top up.
db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_account (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
    email TEXT UNIQUE NOT NULL COLLATE NOCASE,
    password TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    refresh_token_hash TEXT,
    refresh_expires DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_partner (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE,
    account_id INTEGER UNIQUE,
    platform_type TEXT NOT NULL DEFAULT '',
    estimated_renders_per_day TEXT NOT NULL DEFAULT '',
    platform_name TEXT NOT NULL DEFAULT '',
    platform_url TEXT NOT NULL DEFAULT '',
    pic_contact TEXT NOT NULL DEFAULT '',
    integration_plan TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'suspended')),
    admin_note TEXT NOT NULL DEFAULT '',
    reviewed_by INTEGER,
    reviewed_at DATETIME,
    concurrent_limit INTEGER NOT NULL DEFAULT 12,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (account_id) REFERENCES arkx_api_account(id)
  )
`)
const arkxAccountColumns = db.prepare('PRAGMA table_info(arkx_api_account)').all() as { name: string }[]
if (!arkxAccountColumns.some(c => c.name === 'reset_token_hash')) {
  db.exec('ALTER TABLE arkx_api_account ADD COLUMN reset_token_hash TEXT')
}
if (!arkxAccountColumns.some(c => c.name === 'reset_expires')) {
  db.exec('ALTER TABLE arkx_api_account ADD COLUMN reset_expires DATETIME')
}

db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_partner_status ON arkx_api_partner(status, created_at)')

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_key (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER NOT NULL,
    user_id INTEGER,
    name TEXT NOT NULL DEFAULT '',
    key_hash TEXT UNIQUE NOT NULL,
    prefix TEXT NOT NULL DEFAULT 'arkx-live-',
    last4 TEXT NOT NULL DEFAULT '',
    revoked_at DATETIME,
    last_used_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_key_partner ON arkx_api_key(partner_id, created_at DESC)')

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER UNIQUE,
    user_id INTEGER UNIQUE,
    balance INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// Kolom QRIS (unique_code/amount_total/paid_*/pay_ref) langsung di CREATE
// TABLE supaya tabel ini bisa ikut mesin auto-approve yang sama dengan
// wallet provider lain (server/lib/qrisPayment.ts, velianpay.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_topup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER,
    user_id INTEGER,
    amount INTEGER NOT NULL,
    credit_amount INTEGER,
    is_first_topup INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    unique_code INTEGER,
    amount_total INTEGER,
    paid_amount INTEGER,
    paid_at DATETIME,
    pay_ref TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_user ON arkx_api_topup(user_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_amount_total ON arkx_api_topup(amount_total, status)')

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_task (
    id TEXT PRIMARY KEY,
    partner_id INTEGER NOT NULL,
    user_id INTEGER,
    api_key_id INTEGER,
    model TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'dirghi',
    status TEXT NOT NULL DEFAULT 'processing' CHECK(status IN ('processing', 'success', 'failed')),
    upstream_task_id TEXT NOT NULL DEFAULT '',
    upstream_account_id TEXT NOT NULL DEFAULT '',
    upstream_kind TEXT NOT NULL DEFAULT '',
    result_url TEXT NOT NULL DEFAULT '',
    result_data TEXT NOT NULL DEFAULT '',
    package_covered INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    charge_amount INTEGER NOT NULL DEFAULT 0,
    charged INTEGER NOT NULL DEFAULT 0,
    refunded INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_task_partner ON arkx_api_task(partner_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_task_status ON arkx_api_task(partner_id, status)')
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_arkx_api_task_idempotency ON arkx_api_task(partner_id, idempotency_key)')

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    partner_id INTEGER,
    task_id TEXT,
    topup_id INTEGER,
    delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL CHECK(reason IN ('topup', 'charge', 'refund', 'package_purchase', 'package_charge', 'admin_adjustment', 'package_grant')),
    note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_ledger_user ON arkx_api_ledger(user_id, created_at DESC)')

db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_package (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER NOT NULL,
    user_id INTEGER,
    amount INTEGER NOT NULL,
    days INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_package_partner ON arkx_api_package(partner_id, expires_at DESC)')

// Migrasi portal mandiri untuk DB yang sudah punya tabel arkx_api_* bentuk
// lama (semua terikat user_id NOT NULL ke member): rebuild enam tabel supaya
// partner bisa dimiliki akun portal (account_id) tanpa member, dan wallet
// dimiliki partner_id. Data lama dipertahankan; partner_id di-backfill dari
// partner yang user_id-nya sama. Idempotent: hanya jalan bila kolom
// account_id belum ada.
{
  const partnerCols = db.prepare('PRAGMA table_info(arkx_api_partner)').all() as { name: string }[]
  if (!partnerCols.some((c) => c.name === 'account_id')) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE arkx_api_partner_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER UNIQUE,
            account_id INTEGER UNIQUE,
            platform_type TEXT NOT NULL DEFAULT '',
            estimated_renders_per_day TEXT NOT NULL DEFAULT '',
            platform_name TEXT NOT NULL DEFAULT '',
            platform_url TEXT NOT NULL DEFAULT '',
            pic_contact TEXT NOT NULL DEFAULT '',
            integration_plan TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'suspended')),
            admin_note TEXT NOT NULL DEFAULT '',
            reviewed_by INTEGER,
            reviewed_at DATETIME,
            concurrent_limit INTEGER NOT NULL DEFAULT 12,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id),
            FOREIGN KEY (account_id) REFERENCES arkx_api_account(id)
          );
          INSERT INTO arkx_api_partner_new
            (id, user_id, platform_type, estimated_renders_per_day, platform_name, platform_url,
             pic_contact, integration_plan, status, admin_note, reviewed_by, reviewed_at,
             concurrent_limit, created_at, updated_at)
          SELECT id, user_id, platform_type, estimated_renders_per_day, platform_name, platform_url,
                 pic_contact, integration_plan, status, admin_note, reviewed_by, reviewed_at,
                 concurrent_limit, created_at, updated_at
            FROM arkx_api_partner;
          DROP TABLE arkx_api_partner;
          ALTER TABLE arkx_api_partner_new RENAME TO arkx_api_partner;

          CREATE TABLE arkx_api_key_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER NOT NULL,
            user_id INTEGER,
            name TEXT NOT NULL DEFAULT '',
            key_hash TEXT UNIQUE NOT NULL,
            prefix TEXT NOT NULL DEFAULT 'arkx-live-',
            last4 TEXT NOT NULL DEFAULT '',
            revoked_at DATETIME,
            last_used_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_key_new SELECT * FROM arkx_api_key;
          DROP TABLE arkx_api_key;
          ALTER TABLE arkx_api_key_new RENAME TO arkx_api_key;

          CREATE TABLE arkx_api_balance_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER UNIQUE,
            user_id INTEGER UNIQUE,
            balance INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_balance_new (id, partner_id, user_id, balance, created_at, updated_at)
          SELECT b.id, p.id, b.user_id, b.balance, b.created_at, b.updated_at
            FROM arkx_api_balance b
            LEFT JOIN arkx_api_partner p ON p.user_id = b.user_id;
          DROP TABLE arkx_api_balance;
          ALTER TABLE arkx_api_balance_new RENAME TO arkx_api_balance;

          CREATE TABLE arkx_api_topup_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER,
            user_id INTEGER,
            amount INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
            proof_note TEXT NOT NULL DEFAULT '',
            admin_note TEXT NOT NULL DEFAULT '',
            unique_code INTEGER,
            amount_total INTEGER,
            paid_amount INTEGER,
            paid_at DATETIME,
            pay_ref TEXT NOT NULL DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_topup_new
            (id, partner_id, user_id, amount, status, proof_note, admin_note, unique_code,
             amount_total, paid_amount, paid_at, pay_ref, created_at, updated_at)
          SELECT t.id, p.id, t.user_id, t.amount, t.status, t.proof_note, t.admin_note,
                 t.unique_code, t.amount_total, t.paid_amount, t.paid_at, t.pay_ref,
                 t.created_at, t.updated_at
            FROM arkx_api_topup t
            LEFT JOIN arkx_api_partner p ON p.user_id = t.user_id;
          DROP TABLE arkx_api_topup;
          ALTER TABLE arkx_api_topup_new RENAME TO arkx_api_topup;

          CREATE TABLE arkx_api_task_new (
            id TEXT PRIMARY KEY,
            partner_id INTEGER NOT NULL,
            user_id INTEGER,
            api_key_id INTEGER,
            model TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'processing' CHECK(status IN ('processing', 'success', 'failed')),
            upstream_task_id TEXT NOT NULL DEFAULT '',
            result_url TEXT NOT NULL DEFAULT '',
            error TEXT NOT NULL DEFAULT '',
            charge_amount INTEGER NOT NULL DEFAULT 0,
            charged INTEGER NOT NULL DEFAULT 0,
            refunded INTEGER NOT NULL DEFAULT 0,
            idempotency_key TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_task_new SELECT * FROM arkx_api_task;
          DROP TABLE arkx_api_task;
          ALTER TABLE arkx_api_task_new RENAME TO arkx_api_task;

          CREATE TABLE arkx_api_ledger_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            partner_id INTEGER,
            task_id TEXT,
            topup_id INTEGER,
            delta INTEGER NOT NULL,
            balance_after INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL CHECK(reason IN ('topup', 'charge', 'refund', 'package_purchase', 'package_charge', 'admin_adjustment', 'package_grant')),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_ledger_new SELECT * FROM arkx_api_ledger;
          DROP TABLE arkx_api_ledger;
          ALTER TABLE arkx_api_ledger_new RENAME TO arkx_api_ledger;
        `)
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_partner_status ON arkx_api_partner(status, created_at)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_key_partner ON arkx_api_key(partner_id, created_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_user ON arkx_api_topup(user_id, created_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_amount_total ON arkx_api_topup(amount_total, status)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_task_partner ON arkx_api_task(partner_id, created_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_task_status ON arkx_api_task(partner_id, status)')
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_arkx_api_task_idempotency ON arkx_api_task(partner_id, idempotency_key)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_ledger_user ON arkx_api_ledger(user_id, created_at DESC)')
  }
}
// Slot bersamaan Motion Control minimal 12: partner lama di bawah 12
// dinaikkan, yang sudah di atas 12 dipertahankan. Idempotent tiap init.
db.exec('UPDATE arkx_api_partner SET concurrent_limit = 12 WHERE concurrent_limit < 12')
{
  const topupCols = db.prepare('PRAGMA table_info(arkx_api_topup)').all() as { name: string }[]
  if (!topupCols.some((c) => c.name === 'credit_amount')) {
    db.exec('ALTER TABLE arkx_api_topup ADD COLUMN credit_amount INTEGER')
  }
  if (!topupCols.some((c) => c.name === 'is_first_topup')) {
    db.exec('ALTER TABLE arkx_api_topup ADD COLUMN is_first_topup INTEGER NOT NULL DEFAULT 0')
  }
}
{
  // Provider + akun upstream per task reseller (Omni Flash ARKX Nxbot butuh
  // afinitas akun untuk polling; task lama = ARKX Drghi).
  const taskCols = db.prepare('PRAGMA table_info(arkx_api_task)').all() as { name: string }[]
  if (!taskCols.some((c) => c.name === 'provider')) {
    db.exec("ALTER TABLE arkx_api_task ADD COLUMN provider TEXT NOT NULL DEFAULT 'dirghi'")
  }
  if (!taskCols.some((c) => c.name === 'upstream_account_id')) {
    db.exec("ALTER TABLE arkx_api_task ADD COLUMN upstream_account_id TEXT NOT NULL DEFAULT ''")
  }
  if (!taskCols.some((c) => c.name === 'upstream_kind')) {
    db.exec("ALTER TABLE arkx_api_task ADD COLUMN upstream_kind TEXT NOT NULL DEFAULT ''")
  }
  if (!taskCols.some((c) => c.name === 'result_data')) {
    db.exec("ALTER TABLE arkx_api_task ADD COLUMN result_data TEXT NOT NULL DEFAULT ''")
  }
  if (!taskCols.some((c) => c.name === 'package_covered')) {
    db.exec('ALTER TABLE arkx_api_task ADD COLUMN package_covered INTEGER NOT NULL DEFAULT 0')
  }
}
{
  // Ledger lama hanya mengenal topup/charge/refund; paket unlimited reseller
  // butuh reason sendiri. Rebuild sekali bila CHECK lama masih terpasang.
  const ledgerSql = (db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'arkx_api_ledger'",
  ).get() as { sql: string } | undefined)?.sql || ''
  if (ledgerSql && !ledgerSql.includes('admin_adjustment')) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE arkx_api_ledger_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            partner_id INTEGER,
            task_id TEXT,
            topup_id INTEGER,
            delta INTEGER NOT NULL,
            balance_after INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL CHECK(reason IN ('topup', 'charge', 'refund', 'package_purchase', 'package_charge', 'admin_adjustment', 'package_grant')),
    note TEXT NOT NULL DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO arkx_api_ledger_new (id, user_id, partner_id, task_id, topup_id, delta, balance_after, reason, created_at)
            SELECT id, user_id, partner_id, task_id, topup_id, delta, balance_after, reason, created_at FROM arkx_api_ledger;
          DROP TABLE arkx_api_ledger;
          ALTER TABLE arkx_api_ledger_new RENAME TO arkx_api_ledger;
        `)
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }
}
{
  const ledgerCols = db.prepare('PRAGMA table_info(arkx_api_ledger)').all() as { name: string }[]
  if (!ledgerCols.some((c) => c.name === 'note')) {
    db.exec("ALTER TABLE arkx_api_ledger ADD COLUMN note TEXT NOT NULL DEFAULT ''")
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_partner ON arkx_api_topup(partner_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_ledger_partner ON arkx_api_ledger(partner_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_task_processing_age ON arkx_api_task(status, created_at)')
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_topup_partner_status ON arkx_api_topup(partner_id, status)')

// Idempotency server-side untuk mutasi portal/admin (buat/rotate key, top up,
// beli paket, adjust saldo, grant/revoke paket). Respons yang disimpan TIDAK
// pernah memuat plaintext API key: replay pembuatan key hanya mengembalikan
// info masked (id/prefix/last4). Kunci idempotency disimpan sebagai hash
// SHA-256. Unik per aktor+endpoint+kunci supaya retry tidak mengulang efek
// uang/key/paket.
db.exec(`
  CREATE TABLE IF NOT EXISTS arkx_api_idempotency (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_key TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    idempotency_key_hash TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(actor_key, endpoint, idempotency_key_hash)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_arkx_api_idempotency_created ON arkx_api_idempotency(created_at)')


// ── ARKX Affiliate Automation (MVP) ─────────────────────────────────────
// Produk/campaign/varian video affiliate per user. Terpisah total dari
// affiliate referral/komisi (affiliate_accounts dst). Semua query route
// wajib scoped user_id.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_auto_product (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    marketplace TEXT NOT NULL DEFAULT 'lainnya',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    image_urls TEXT NOT NULL DEFAULT '',
    storyboard_url TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    affiliate_url TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS affiliate_auto_campaign (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES affiliate_auto_product(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'Indonesia',
    style TEXT NOT NULL DEFAULT 'UGC Product',
    character_note TEXT NOT NULL DEFAULT '',
    character_image_url TEXT NOT NULL DEFAULT '',
    product_variants TEXT NOT NULL DEFAULT '',
    video_duration INTEGER NOT NULL DEFAULT 15,
    audio_mode TEXT NOT NULL DEFAULT 'voiceover',
    voice TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS affiliate_auto_variant (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campaign_id INTEGER NOT NULL REFERENCES affiliate_auto_campaign(id) ON DELETE CASCADE,
    hook TEXT NOT NULL DEFAULT '',
    script TEXT NOT NULL DEFAULT '',
    cta TEXT NOT NULL DEFAULT 'Klik keranjang sekarang jangan sampai habis.',
    outfit TEXT NOT NULL DEFAULT '',
    caption TEXT NOT NULL DEFAULT '',
    hashtags TEXT NOT NULL DEFAULT '',
    video_prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','queued','generating','done','failed','needs_retry')),
    result_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_product_user ON affiliate_auto_product(user_id);
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_campaign_user ON affiliate_auto_campaign(user_id);
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_variant_user ON affiliate_auto_variant(user_id);
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_variant_campaign ON affiliate_auto_variant(campaign_id);
  -- Hitung pemakaian harian (P1-6): berapa video yang mulai digenerate dan
  -- berapa script yang dibuat user per hari (jam server, date('now') = UTC).
  -- Satu baris per user/hari/jenis. Script DULU dihitung dari
  -- affiliate_auto_variant.created_at, tapi itu bisa diakali: hapus varian
  -- lalu buat lagi dan hitungannya kembali 0 (P1-1, audit 7 Des 2026).
  -- Karena itu pembuatan script dicatat di sini juga — menghapus varian
  -- tidak mengembalikan kuota.
  CREATE TABLE IF NOT EXISTS affiliate_auto_daily_usage (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hari TEXT NOT NULL,
    jenis TEXT NOT NULL CHECK(jenis IN ('video', 'script')),
    jumlah INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, hari, jenis)
  );
  -- Antrean bulk yang diproses SERVER (bukan browser): satu baris per run.
  -- status: running (loop aktif / menunggu tick), stopping (user minta
  -- berhenti — loop menyelesaikan varian yang sedang jalan lalu berhenti),
  -- done, stopped, failed. Tidak ada status 'interrupted': kalau server
  -- restart, tick berikutnya MELANJUTKAN run dari varian terakhir (bukan
  -- menandainya gagal); lihat affiliateBulkWorker. Kolom current_*
  -- menyimpan varian/job yang sedang diproses supaya resume setelah restart
  -- bisa melanjutkan polling job upstream yang sama, bukan submit ulang
  -- (dan menagih dobel).
  CREATE TABLE IF NOT EXISTS affiliate_auto_bulk_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campaign_id INTEGER NOT NULL REFERENCES affiliate_auto_campaign(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','stopping','done','stopped','failed')),
    total INTEGER NOT NULL DEFAULT 0,
    selesai INTEGER NOT NULL DEFAULT 0,
    berhasil INTEGER NOT NULL DEFAULT 0,
    gagal INTEGER NOT NULL DEFAULT 0,
    current_variant_id INTEGER,
    current_upstream_job_id TEXT NOT NULL DEFAULT '',
    current_upstream_account_id TEXT NOT NULL DEFAULT '',
    current_usage_id INTEGER,
    variant_ids TEXT NOT NULL DEFAULT '[]',
    log TEXT NOT NULL DEFAULT '[]',
    error TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  -- Satu antrean aktif per campaign (guard ala P0-1 di level DB).
  CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_auto_bulk_run_aktif
    ON affiliate_auto_bulk_run(campaign_id) WHERE status IN ('running', 'stopping');
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_bulk_run_user ON affiliate_auto_bulk_run(user_id);
  -- Job per varian untuk antrean bulk paralel (2026-12-09): satu run tidak
  -- lagi hanya melacak SATU varian in-flight di kolom current_* (itu saling
  -- menimpa begitu 2+ varian jalan bersamaan). Tiap varian in-flight punya
  -- barisnya sendiri — resume/stop/refund membaca dari sini.
  CREATE TABLE IF NOT EXISTS affiliate_auto_bulk_run_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES affiliate_auto_bulk_run(id) ON DELETE CASCADE,
    variant_id INTEGER NOT NULL REFERENCES affiliate_auto_variant(id) ON DELETE CASCADE,
    upstream_job_id TEXT NOT NULL DEFAULT '',
    upstream_account_id TEXT NOT NULL DEFAULT '',
    usage_id INTEGER,
    status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','done','failed')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (run_id, variant_id)
  );
  CREATE INDEX IF NOT EXISTS idx_affiliate_auto_bulk_run_job_run ON affiliate_auto_bulk_run_job(run_id);
  -- ARKX Shorts Studio (ARKX Nxbot): satu baris per short yang digenerate.
  -- Pipeline jalan di server (script AI -> voice ElevenLabs -> gambar -> ffmpeg),
  -- jadi progres harus tahan refresh/tutup tab. usage_id dipakai refund otomatis.
  CREATE TABLE IF NOT EXISTS shorts_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed')),
    stage TEXT NOT NULL DEFAULT '',
    progress INTEGER NOT NULL DEFAULT 0,
    input_json TEXT NOT NULL DEFAULT '{}',
    script_json TEXT NOT NULL DEFAULT '',
    result_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    usage_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_shorts_job_user ON shorts_job(user_id, status);
`)
// Job Shorts via API resmi YT Short Nxbot: upstream id disimpan agar poll
// bisa dilanjutkan setelah restart, bukan gagal+refund membabi-buta.
const kolomShortsJob = db.prepare('PRAGMA table_info(shorts_job)').all() as { name: string }[]
if (!kolomShortsJob.some((c) => c.name === 'upstream_job_id')) {
  db.exec("ALTER TABLE shorts_job ADD COLUMN upstream_job_id TEXT NOT NULL DEFAULT ''")
}
if (!kolomShortsJob.some((c) => c.name === 'upstream_account_id')) {
  db.exec("ALTER TABLE shorts_job ADD COLUMN upstream_account_id TEXT NOT NULL DEFAULT ''")
}
// Pilihan varian per run bulk (generate satuan lewat antrean server):
// DB lama belum punya kolomnya — '[]' = semua varian eligible.
const kolomBulkRun = db.prepare('PRAGMA table_info(affiliate_auto_bulk_run)').all() as { name: string }[]
if (!kolomBulkRun.some((c) => c.name === 'variant_ids')) {
  db.exec("ALTER TABLE affiliate_auto_bulk_run ADD COLUMN variant_ids TEXT NOT NULL DEFAULT '[]'")
}
// Gerbang keras watermark Affiliate (samakan Animasi/Drama Cina): hasil
// yang cleaning-nya gagal/blur/tidak terverifikasi exact TIDAK disimpan
// berwatermark. Job upstream + usage-nya disimpan di varian supaya Retry
// berikutnya mengulang FINISHING job yang sama (unduh + bersihkan +
// simpan) tanpa potong saldo dan tanpa submit/generate baru. Kolom
// dikosongkan saat varian done atau saat refund terminal (job kedaluwarsa).
const kolomVarianAffiliate = db.prepare('PRAGMA table_info(affiliate_auto_variant)').all() as { name: string }[]
for (const [col, ddl] of [
  ['finishing_job_id', "ALTER TABLE affiliate_auto_variant ADD COLUMN finishing_job_id TEXT NOT NULL DEFAULT ''"],
  ['finishing_account_id', "ALTER TABLE affiliate_auto_variant ADD COLUMN finishing_account_id TEXT NOT NULL DEFAULT ''"],
  ['finishing_usage_id', 'ALTER TABLE affiliate_auto_variant ADD COLUMN finishing_usage_id INTEGER'],
] as const) {
  if (!kolomVarianAffiliate.some((c) => c.name === col)) db.exec(ddl)
}
// Backfill job per varian dari kolom current_* run yang masih aktif (DB lama
// dari era sekuensial): INSERT OR IGNORE + UNIQUE (run_id, variant_id)
// membuatnya idempotent di tiap boot.
db.prepare(
  `INSERT OR IGNORE INTO affiliate_auto_bulk_run_job
     (run_id, variant_id, upstream_job_id, upstream_account_id, usage_id, status)
   SELECT id, current_variant_id, current_upstream_job_id, current_upstream_account_id, current_usage_id, 'running'
   FROM affiliate_auto_bulk_run
   WHERE status IN ('running', 'stopping') AND current_variant_id IS NOT NULL`,
).run()
// Foto karakter per campaign (upgrade konsistensi): DB lama belum punya kolomnya.
const kolomCampaign = db.prepare('PRAGMA table_info(affiliate_auto_campaign)').all() as { name: string }[]
if (!kolomCampaign.some((c) => c.name === 'character_image_url')) {
  db.exec("ALTER TABLE affiliate_auto_campaign ADD COLUMN character_image_url TEXT NOT NULL DEFAULT ''")
}
// Durasi video per campaign (5/10/15 detik, default 15 — Omni Flash hanya
// menerima nilai itu): DB lama belum punya kolomnya — campaign lama tetap
// 15 detik (perilaku lama).
// Daftar varian produk (warna/tipe, satu per baris) untuk menu pamer
// varian: DB lama belum punya kolomnya — kosong = perilaku lama.
if (!kolomCampaign.some((c) => c.name === 'product_variants')) {
  db.exec("ALTER TABLE affiliate_auto_campaign ADD COLUMN product_variants TEXT NOT NULL DEFAULT ''")
}
if (!kolomCampaign.some((c) => c.name === 'video_duration')) {
  db.exec('ALTER TABLE affiliate_auto_campaign ADD COLUMN video_duration INTEGER NOT NULL DEFAULT 15')
}
// Campaign lama yang terlanjur tersimpan 20/30 detik (ditolak Omni Flash)
// dinormalisasi ke 15 sekali jalan; idempoten.
db.exec('UPDATE affiliate_auto_campaign SET video_duration = 15 WHERE video_duration NOT IN (5, 10, 15)')
if (!kolomCampaign.some((c) => c.name === 'audio_mode')) {
  db.exec("ALTER TABLE affiliate_auto_campaign ADD COLUMN audio_mode TEXT NOT NULL DEFAULT 'voiceover'")
}

// Foto produk jamak (maks 3, urut varian warna) per produk: DB lama hanya
// punya image_url tunggal. image_url tetap foto pertama (kompatibilitas),
// image_urls = array JSON semua foto; baris lama di-backfill dari image_url.
const kolomProduk = db.prepare('PRAGMA table_info(affiliate_auto_product)').all() as { name: string }[]
if (!kolomProduk.some((c) => c.name === 'image_urls')) {
  db.exec("ALTER TABLE affiliate_auto_product ADD COLUMN image_urls TEXT NOT NULL DEFAULT ''")
}
for (const baris of db.prepare("SELECT id, image_url FROM affiliate_auto_product WHERE image_url <> '' AND image_urls = ''").all() as Array<{ id: number; image_url: string }>) {
  db.prepare('UPDATE affiliate_auto_product SET image_urls = ? WHERE id = ?').run(JSON.stringify([baris.image_url]), baris.id)
}
// Storyboard produk: SATU gambar berisi panel 3 foto produk (kiri→kanan
// urut varian) yang dikirim sebagai satu media referensi — solusi upload
// pilihan pengguna di samping grid otomatis server. Kosong = perilaku lama.
if (!kolomProduk.some((c) => c.name === 'storyboard_url')) {
  db.exec("ALTER TABLE affiliate_auto_product ADD COLUMN storyboard_url TEXT NOT NULL DEFAULT ''")
}

// Outfit & nuansa per varian (fitur ganti kostum bulk, 22 Des 2026): DB lama
// belum punya kolomnya — CREATE TABLE di blok affiliate sudah memuatnya
// untuk instalasi baru.
const kolomVarian = db.prepare('PRAGMA table_info(affiliate_auto_variant)').all() as { name: string }[]
if (!kolomVarian.some((c) => c.name === 'outfit')) {
  db.exec("ALTER TABLE affiliate_auto_variant ADD COLUMN outfit TEXT NOT NULL DEFAULT ''")
}

// Status needs_retry (anomali audio final sesudah retry 3x): DB lama
// CHECK-nya belum mengizinkan, rebuild sekali dengan data dipertahankan.
{
  const baris = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'affiliate_auto_variant'",
  ).get() as { sql?: string } | undefined
  if (baris?.sql && !baris.sql.includes("'needs_retry'")) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE affiliate_auto_variant_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            campaign_id INTEGER NOT NULL REFERENCES affiliate_auto_campaign(id) ON DELETE CASCADE,
            hook TEXT NOT NULL DEFAULT '',
            script TEXT NOT NULL DEFAULT '',
            cta TEXT NOT NULL DEFAULT 'Klik keranjang sekarang jangan sampai habis.',
            outfit TEXT NOT NULL DEFAULT '',
            caption TEXT NOT NULL DEFAULT '',
            hashtags TEXT NOT NULL DEFAULT '',
            video_prompt TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','queued','generating','done','failed','needs_retry')),
            result_url TEXT NOT NULL DEFAULT '',
            error TEXT NOT NULL DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
          INSERT INTO affiliate_auto_variant_new
            (id, user_id, campaign_id, hook, script, cta, outfit, caption, hashtags, video_prompt, status, result_url, error, created_at, updated_at)
          SELECT id, user_id, campaign_id, hook, script, cta, outfit, caption, hashtags, video_prompt, status, result_url, error, created_at, updated_at
          FROM affiliate_auto_variant;
          DROP TABLE affiliate_auto_variant;
          ALTER TABLE affiliate_auto_variant_new RENAME TO affiliate_auto_variant;
          CREATE INDEX IF NOT EXISTS idx_affiliate_auto_variant_user ON affiliate_auto_variant(user_id);
          CREATE INDEX IF NOT EXISTS idx_affiliate_auto_variant_campaign ON affiliate_auto_variant(campaign_id);
        `)
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }
}

// CTA wajib semua gaya affiliate: varian lama CTA kosong/salah
// (bukti live Hanger 27 Des 2026, UI hanya placeholder) dilengkapi
// permanen saat boot. Idempotent.
db.exec("UPDATE affiliate_auto_variant SET cta = 'Klik keranjang sekarang jangan sampai habis.' WHERE cta IS NULL OR trim(cta) <> 'Klik keranjang sekarang jangan sampai habis.'")

// Migrasi P1-1 (audit 7 Des 2026): tabel affiliate_auto_daily_usage di DB
// lama punya CHECK(jenis IN ('video')) yang menolak baris 'script', dan
// CREATE TABLE IF NOT EXISTS di atas tidak mengubah tabel yang sudah ada.
// Rebuild tabelnya dengan CHECK yang dilebarkan; data dipertahankan
// (INSERT ... SELECT). Idempotent: hanya jalan bila SQL tabel belum
// menyebut 'script'.
{
  const baris = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'affiliate_auto_daily_usage'",
  ).get() as { sql?: string } | undefined
  if (baris?.sql && !baris.sql.includes("'script'")) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE affiliate_auto_daily_usage_new (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            hari TEXT NOT NULL,
            jenis TEXT NOT NULL CHECK(jenis IN ('video', 'script')),
            jumlah INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, hari, jenis)
          );
          INSERT INTO affiliate_auto_daily_usage_new (user_id, hari, jenis, jumlah)
          SELECT user_id, hari, jenis, jumlah FROM affiliate_auto_daily_usage;
          DROP TABLE affiliate_auto_daily_usage;
          ALTER TABLE affiliate_auto_daily_usage_new RENAME TO affiliate_auto_daily_usage;
        `)
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }
}

// ── MAAM — Multi-Agent Account Manager (port web, Fase 1) ────────────────
// Diadaptasi dari aryarifki/MAAM (Apache-2.0) dan
// ldjx7/multi-agent-account-manager (Apache-2.0).
// Fase 1 hanya menyimpan record akun placeholder TANPA cookie/token asli:
// auth_state 'unknown', quota_text NULL, sampai layanan validasi sesi ada.
db.exec(`
  CREATE TABLE IF NOT EXISTS maam_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    uuid TEXT NOT NULL,
    alias TEXT NOT NULL DEFAULT '',
    auto_alias INTEGER NOT NULL DEFAULT 0,
    proxy_url TEXT,
    proxy_via_relay INTEGER NOT NULL DEFAULT 0,
    proxy_pool_id TEXT, proxy_pool_node_id TEXT,
    timezone TEXT, avatar_url TEXT,
    quota_text TEXT, quota_percent REAL, quota_detail TEXT,
    auth_state TEXT NOT NULL DEFAULT 'unknown' CHECK(auth_state IN ('unknown','authenticated','logged_out')),
    cookie_expires_at_ms INTEGER, cookie_session_only INTEGER NOT NULL DEFAULT 0,
    lightweight_chat INTEGER NOT NULL DEFAULT 0,
    cue_agents TEXT,
    active_cue_agent_uid TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, provider_id, uuid)
  );
  CREATE INDEX IF NOT EXISTS idx_maam_accounts_user ON maam_accounts(user_id);
  CREATE INDEX IF NOT EXISTS idx_maam_accounts_provider ON maam_accounts(user_id, provider_id);

  CREATE TABLE IF NOT EXISTS maam_custom_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    name TEXT NOT NULL, short_name TEXT NOT NULL DEFAULT '',
    entry_url TEXT NOT NULL, allowed_hosts TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, provider_id)
  );

  CREATE TABLE IF NOT EXISTS maam_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    settings_json TEXT NOT NULL DEFAULT '{}',
    selected_provider_id TEXT NOT NULL DEFAULT 'muse',
    active_provider_id TEXT, active_uuid TEXT,
    theme_mode TEXT NOT NULL DEFAULT 'system',
    language TEXT NOT NULL DEFAULT 'id',
    ui_zoom_percent INTEGER NOT NULL DEFAULT 100,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`)

// P1-7: kolom proxy_display (string tampilan proxy ter-masking, diisi saat
// write) supaya snapshot tidak menjalankan PBKDF2 120k per akun per request.
// Akun lama tanpa kolom ini tetap dibaca lewat fallback dekripsi di maam.ts.
const kolomMaamAccounts = db.prepare('PRAGMA table_info(maam_accounts)').all() as { name: string }[]
if (!kolomMaamAccounts.some((c) => c.name === 'proxy_display')) {
  db.exec('ALTER TABLE maam_accounts ADD COLUMN proxy_display TEXT')
}

// Email akun agent: kolom sendiri supaya daftar Multi-Agent bisa menampilkan
// email akun (alias dahulu sering diisi email, tapi tidak punya kolom khas).
// Migrasi aditif + isi dari alias lama yang berbentuk email — akun existing
// langsung menampilkan email tanpa harus diedit ulang.
if (!kolomMaamAccounts.some((c) => c.name === 'email')) {
  db.exec('ALTER TABLE maam_accounts ADD COLUMN email TEXT')
  db.exec("UPDATE maam_accounts SET email = alias WHERE alias LIKE '%@%'")
}

// ─── License System V1 (khusus MEMBER BARU — additive, terpisah) ───────────
// Addendum proteksi existing: modul ini TIDAK mengubah tabel/kolom existing.
// Klasifikasi hidup di tabel sendiri; akun TANPA baris di license_memberships
// diperlakukan sebagai member EXISTING (fail-open) oleh License Guard, jadi
// semua akun yang sudah ada saat modul ini dipasang tetap normal selamanya.
// Hanya registrasi normal SETELAH modul aktif yang ditulis auth.ts sebagai
// MONTHLY_LICENSE. Kolom users.plan TIDAK PERNAH ditimpa modul ini.
db.exec(`
  CREATE TABLE IF NOT EXISTS license_memberships (
    user_id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'MONTHLY_LICENSE' CHECK(kind IN ('EXISTING', 'MONTHLY_LICENSE', 'LIFETIME')),
    status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK(status IN ('PENDING_PAYMENT', 'ACTIVE', 'EXPIRED')),
    period_start DATETIME,
    period_end DATETIME,
    classified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_license_memberships_kind ON license_memberships(kind, status)')
// Migrasi: DB lama punya CHECK kind tanpa 'LIFETIME'. Rebuild dengan CHECK
// dilebarkan (pola sama seperti affiliate_auto_daily_usage di atas) — hanya
// jalan bila SQL tabel belum menyebut 'LIFETIME'; data dipertahankan.
{
  const baris = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'license_memberships'",
  ).get() as { sql?: string } | undefined
  if (baris?.sql && !baris.sql.includes("'LIFETIME'")) {
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE license_memberships_new (
            user_id INTEGER PRIMARY KEY,
            kind TEXT NOT NULL DEFAULT 'MONTHLY_LICENSE' CHECK(kind IN ('EXISTING', 'MONTHLY_LICENSE', 'LIFETIME')),
            status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK(status IN ('PENDING_PAYMENT', 'ACTIVE', 'EXPIRED')),
            period_start DATETIME,
            period_end DATETIME,
            classified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
          INSERT INTO license_memberships_new (user_id, kind, status, period_start, period_end, classified_at, updated_at)
          SELECT user_id, kind, status, period_start, period_end, classified_at, updated_at FROM license_memberships;
          DROP TABLE license_memberships;
          ALTER TABLE license_memberships_new RENAME TO license_memberships;
          CREATE INDEX idx_license_memberships_kind ON license_memberships(kind, status);
        `)
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }
}
// Audit upgrade Lifetime manual (admin approve setelah user bayar manual ke
// admin, di luar gateway): satu baris per upgrade yang disetujui.
db.exec(`
  CREATE TABLE IF NOT EXISTS lifetime_upgrades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    admin_id INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (admin_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_lifetime_upgrades_user ON lifetime_upgrades(user_id, created_at DESC)')

// Pembayaran lisensi Rp75.000/30 hari — transaksi TERPISAH dari top up wallet.
// Kolom unique_code/amount_total/paid_amount/paid_at/pay_ref sengaja sama
// bentuknya dengan tabel QRIS existing supaya createVelianpayPayment +
// poller existing bisa memprosesnya via ref_table='license_payments' tanpa
// mengubah velianpay.ts / webhook. Transaksi ini TIDAK PERNAH menyentuh
// saldo wallet provider mana pun (lihat approveLicensePaymentRow).
db.exec(`
  CREATE TABLE IF NOT EXISTS license_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    transaction_type TEXT NOT NULL DEFAULT 'LICENSE_PAYMENT',
    channel TEXT NOT NULL DEFAULT 'VELIANPAY' CHECK(channel IN ('VELIANPAY', 'PAYGATEME')),
    qris_payload TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL DEFAULT 0,
    unique_code INTEGER,
    amount_total INTEGER,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    proof_note TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    paid_amount INTEGER,
    paid_at DATETIME,
    pay_ref TEXT NOT NULL DEFAULT '',
    gateway_ref TEXT NOT NULL DEFAULT '',
    period_start DATETIME,
    period_end DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_license_payments_user ON license_payments(user_id)')
db.exec('CREATE INDEX IF NOT EXISTS idx_license_payments_status ON license_payments(status)')
db.exec('CREATE INDEX IF NOT EXISTS idx_license_payments_amount_total ON license_payments(amount_total, status)')
// Migrasi aditif bila tabel license_payments telanjur dibuat versi sebelumnya.
{
  const cols = db.prepare("PRAGMA table_info(license_payments)").all() as { name: string }[]
  if (!cols.some((c) => c.name === 'channel')) {
    db.exec("ALTER TABLE license_payments ADD COLUMN channel TEXT NOT NULL DEFAULT 'VELIANPAY'")
  }
  if (!cols.some((c) => c.name === 'qris_payload')) {
    db.exec("ALTER TABLE license_payments ADD COLUMN qris_payload TEXT NOT NULL DEFAULT ''")
  }
}

// Harga lisensi + saklar guard. Guard default '1' (aktif untuk member baru)
// sesuai keputusan owner; matikan via app_settings license_guard_enabled='0'
// untuk rollback tanpa deploy ulang. Member existing tidak terpengaruh saklar
// ini dalam keadaan apa pun (tidak punya baris license_memberships).
const licenseFeeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'license_fee'").get() as { value: string } | undefined
if (!licenseFeeRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('license_fee', '75000')").run()
}
const licenseGuardRow = db.prepare("SELECT value FROM app_settings WHERE key = 'license_guard_enabled'").get() as { value: string } | undefined
if (!licenseGuardRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('license_guard_enabled', '1')").run()
}
// Bonus saldo member baru: sekali seumur akun saat lisensi PERTAMA aktif
// (approveLicensePaymentRow). Baris grant unik per user adalah kunci
// idempotensinya — replay webhook/approve ganda tidak bisa menggandakan.
// Nominal + saklar di app_settings supaya admin bisa mengubah/mematikan
// tanpa deploy ulang. Default Rp3.000 = 10 video Product Showcase 15 detik
// pada tarif saat fitur ini dibuat; saldo masuk ke nexabot_balance.
db.exec(`
  CREATE TABLE IF NOT EXISTS new_member_bonus_grants (
    user_id INTEGER PRIMARY KEY,
    wallet_user_id INTEGER NOT NULL,
    license_payment_id INTEGER NOT NULL UNIQUE,
    topup_id INTEGER,
    amount INTEGER NOT NULL,
    balance_after INTEGER,
    reason TEXT NOT NULL DEFAULT 'Bonus member baru',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (wallet_user_id) REFERENCES users(id),
    FOREIGN KEY (license_payment_id) REFERENCES license_payments(id)
  )
`)
const newMemberBonusAmountRow = db.prepare("SELECT value FROM app_settings WHERE key = 'new_member_bonus_amount'").get() as { value: string } | undefined
if (!newMemberBonusAmountRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('new_member_bonus_amount', '3000')").run()
}
const newMemberBonusEnabledRow = db.prepare("SELECT value FROM app_settings WHERE key = 'new_member_bonus_enabled'").get() as { value: string } | undefined
if (!newMemberBonusEnabledRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('new_member_bonus_enabled', '1')").run()
}
// PayGateMe (channel lisensi terpisah): default MATI sampai owner mengisi
// QRIS statis merchant sendiri / menjalankan sidecar. Static QRIS sendiri
// bukan rahasia (memang dicetak sebagai QR), tapi disimpan di settings
// server-side dan tidak pernah dikembalikan ke client.
const paygatemeEnabledRow = db.prepare("SELECT value FROM app_settings WHERE key = 'paygateme_enabled'").get() as { value: string } | undefined
if (!paygatemeEnabledRow) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('paygateme_enabled', '0')").run()
}

// Migrasi skala unit Premium Credit: setengah kredit (2 unit/kredit) →
// seperempat kredit (4 unit/kredit), supaya HappyWAN 15 detik bisa ditagih
// tepat 0,75 kredit sesuai docs. Saldo lot lama dan catatan usage yang sudah
// terpotong (untuk refund) dikalikan 2 SEKALI, ditandai di app_settings.
{
  const SKALA = '4'
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'premium_units_scale'").get() as { value: string } | undefined
  if ((row?.value || '') !== SKALA) {
    db.transaction(() => {
      db.prepare('UPDATE nexabot_premium_lot SET units_remaining = units_remaining * 2').run()
      db.prepare('UPDATE nexabot_usage SET premium_credit = premium_credit * 2 WHERE premium_credit > 0').run()
      db.prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES ('premium_units_scale', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
      ).run(SKALA)
    })()
    console.log('[db] migrasi skala Premium Credit ke seperempat kredit selesai')
  }
}

// Penanda kredit refund per usage wallet (audit Animasi Paket 1): status
// `refunded` saja tidak membuktikan saldo benar-benar masuk — jalur lama
// mengubah status dulu baru mengkredit tanpa transaksi, crash di antaranya
// menghilangkan saldo permanen. `refund_credited_at` diisi DALAM transaksi
// yang sama dengan kreditnya (autoRefundUsage + refund wallet klien +
// Premium Credit); baris refunded berpenanda kosong sesudah migrasi ini
// berarti kreditnya tertinggal dan direkonsiliasi autoRefundUsage.
// Baris refunded LAMA di-backfill sebagai sudah terkredit saat kolom pertama
// dibuat: yang crash dan yang sehat tidak bisa dibedakan, dan mengkredit
// ulang semuanya akan menggandakan saldo mayoritas member.
for (const tabelUsage of [
  'createpulse_usage', 'muse_usage', 'nexabot_usage', 'seavi_usage',
  'posbot_usage', 'runninghub_usage', 'kie_usage', 'dirghi_usage',
  'sml_usage', 'muller_usage', 'universeai_usage',
]) {
  const kolom = db.prepare(`PRAGMA table_info(${tabelUsage})`).all() as { name: string }[]
  if (kolom.length === 0 || kolom.some((c) => c.name === 'refund_credited_at')) continue
  db.transaction(() => {
    db.exec(`ALTER TABLE ${tabelUsage} ADD COLUMN refund_credited_at DATETIME`)
    db.exec(
      `UPDATE ${tabelUsage} SET refund_credited_at = COALESCE(created_at, CURRENT_TIMESTAMP) WHERE status = 'refunded'`,
    )
  })()
}

export default db

// ── Komisi Afiliasi Berulang 25% (upgrade 24 Des 2026) ─────────────────────
// Melengkapi affiliate_commisions (join lama) & affiliate_commissions_license
// (join lisensi pertama) TANPA mengubah keduanya. Satu baris per transaksi
// sukses (tx_key unik), dipanggil dari dalam transaksi approval yang sama
// supaya status pembayaran + komisi + saldo affiliate atomik.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_transaction_commissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tx_key TEXT NOT NULL UNIQUE,
    affiliate_user_id INTEGER NOT NULL,
    referred_user_id INTEGER NOT NULL,
    ref_table TEXT NOT NULL,
    ref_id INTEGER NOT NULL,
    transaction_type TEXT NOT NULL,
    gross_amount INTEGER NOT NULL,
    commission_rate INTEGER NOT NULL DEFAULT 25,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('pending','available','reversed','withdrawn')),
    note TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affiliate_user_id) REFERENCES users(id),
    FOREIGN KEY (referred_user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_tx_comm_affiliate ON affiliate_transaction_commissions(affiliate_user_id, created_at DESC)')
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_tx_comm_referred ON affiliate_transaction_commissions(referred_user_id)')
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_tx_comm_ref ON affiliate_transaction_commissions(ref_table, ref_id)')
// Audit log setiap perubahan saldo/komisi affiliate (kredit, reversal, koreksi admin, withdrawal).
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affiliate_user_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    amount_delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id INTEGER NOT NULL DEFAULT 0,
    actor TEXT NOT NULL DEFAULT 'system',
    detail TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affiliate_user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_audit_affiliate ON affiliate_audit_log(affiliate_user_id, created_at DESC)')
// Status aktif/nonaktif affiliate (default aktif untuk semua akun lama).
/** ALTER ADD COLUMN yang aman dijalankan ulang (idempoten). */
function tambahKolomJikaBelum(tabel: string, kolom: string, definisi: string) {
  const ada = (db.prepare(`PRAGMA table_info(${tabel})`).all() as Array<{ name: string }>).some((c) => c.name === kolom)
  if (!ada) db.exec(`ALTER TABLE ${tabel} ADD COLUMN ${kolom} ${definisi}`)
}
tambahKolomJikaBelum('affiliate_accounts', 'status', "TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled'))")
// Saldo komisi yang dipakai membeli paket/saldo generate (bukan tarik tunai).
tambahKolomJikaBelum('affiliate_accounts', 'total_spent_packages', 'INTEGER NOT NULL DEFAULT 0')
// Riwayat pembelian paket dari saldo komisi. idempotency_key unik per member
// mencegah klik ganda/retry memotong saldo dua kali untuk pembelian yang sama.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_package_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    wallet_user_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('balance','unlimited','premium')),
    slug TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL,
    topup_id INTEGER,
    idempotency_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed','rejected')),
    detail TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, idempotency_key),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_pkg_purchase_user ON affiliate_package_purchases(user_id, created_at DESC)')
// Tabel versi awal hanya mengizinkan status 'completed'; beli paket dari
// komisi kini pengajuan approval manual (pending/completed/rejected).
{
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='affiliate_package_purchases'").get() as { sql?: string } | undefined)?.sql || ''
  if (sql && !sql.includes("'pending'")) {
    db.exec(`
      CREATE TABLE affiliate_package_purchases_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
        wallet_user_id INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('balance','unlimited','premium')),
        slug TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '',
        amount INTEGER NOT NULL, topup_id INTEGER, idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed','rejected')),
        detail TEXT NOT NULL DEFAULT '', created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, idempotency_key), FOREIGN KEY (user_id) REFERENCES users(id)
      );
      INSERT INTO affiliate_package_purchases_new SELECT * FROM affiliate_package_purchases;
      DROP TABLE affiliate_package_purchases;
      ALTER TABLE affiliate_package_purchases_new RENAME TO affiliate_package_purchases;
      CREATE INDEX IF NOT EXISTS idx_aff_pkg_purchase_user ON affiliate_package_purchases(user_id, created_at DESC);
    `)
  }
}

// Upgrade withdrawal 5 status + data bank + bukti transfer (kompatibel dengan
// baris lama: status lama 'pending'/'paid'/'rejected' tetap valid).
tambahKolomJikaBelum('affiliate_withdrawals', 'bank_name', "TEXT NOT NULL DEFAULT ''")
tambahKolomJikaBelum('affiliate_withdrawals', 'account_number', "TEXT NOT NULL DEFAULT ''")
tambahKolomJikaBelum('affiliate_withdrawals', 'account_holder', "TEXT NOT NULL DEFAULT ''")
tambahKolomJikaBelum('affiliate_withdrawals', 'proof_url', "TEXT NOT NULL DEFAULT ''")
tambahKolomJikaBelum('affiliate_withdrawals', 'paid_at', 'DATETIME')
// Ledger AVAILABLE / RESERVED / PAID untuk seluruh perubahan saldo affiliate.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_balance_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affiliate_user_id INTEGER NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('available','reserved','paid')),
    action TEXT NOT NULL,
    delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id INTEGER NOT NULL DEFAULT 0,
    actor TEXT NOT NULL DEFAULT 'system',
    detail TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affiliate_user_id) REFERENCES users(id)
  )
`)
db.exec('CREATE INDEX IF NOT EXISTS idx_aff_balance_ledger_user ON affiliate_balance_ledger(affiliate_user_id, created_at DESC)')

// Migrasi CHECK status affiliate_withdrawals lama (3 status) -> 5 status.
// SQLite tidak bisa ALTER CHECK langsung: rebuild tabel dengan data lama.
;(function migrasiStatusWithdrawal() {
  const cols = db.prepare('PRAGMA table_info(affiliate_withdrawals)').all() as Array<{ name: string }>
  const nama = new Set(cols.map((c) => c.name))
  const perlu = ['bank_name', 'account_number', 'account_holder', 'proof_url', 'paid_at']
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='affiliate_withdrawals'").get() as { sql?: string } | undefined)?.sql || ''
  if (sql.includes("'processing'") && perlu.every((c) => nama.has(c))) return
  db.transaction(() => {
    db.exec(`
      CREATE TABLE affiliate_withdrawals_baru (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        destination TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','processing','paid','rejected')),
        admin_note TEXT NOT NULL DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        processed_at DATETIME,
        bank_name TEXT NOT NULL DEFAULT '',
        account_number TEXT NOT NULL DEFAULT '',
        account_holder TEXT NOT NULL DEFAULT '',
        proof_url TEXT NOT NULL DEFAULT '',
        paid_at DATETIME,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `)
    db.exec(`
      INSERT INTO affiliate_withdrawals_baru
        (id, user_id, amount, destination, note, status, admin_note, created_at, processed_at,
         bank_name, account_number, account_holder, proof_url, paid_at)
      SELECT id, user_id, amount, destination, note, status, admin_note, created_at, processed_at,
             ${nama.has('bank_name') ? 'bank_name' : "''"},
             ${nama.has('account_number') ? 'account_number' : "''"},
             ${nama.has('account_holder') ? 'account_holder' : "''"},
             ${nama.has('proof_url') ? 'proof_url' : "''"},
             ${nama.has('paid_at') ? 'paid_at' : 'NULL'}
        FROM affiliate_withdrawals
    `)
    db.exec('DROP TABLE affiliate_withdrawals')
    db.exec('ALTER TABLE affiliate_withdrawals_baru RENAME TO affiliate_withdrawals')
    db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_withdrawals_user ON affiliate_withdrawals(user_id, created_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_affiliate_withdrawals_status ON affiliate_withdrawals(status, created_at)')
  })()
})()

// Affiliate Automation V2 dihapus total (1 Jan 2027, keputusan operator):
// kode, endpoint, UI, dan worker sudah dibuang. Tabelnya dulu dibuat lazy
// di balik flag mati dan tidak pernah dipakai live; drop idempoten ini
// membersihkan sisa tabel kosong bila sempat terbentuk. Tabel affiliate
// lama (affiliate_auto_*, affiliate_accounts, komisi) TIDAK disentuh.
db.exec(`
  DROP TABLE IF EXISTS affiliate_v2_attempt;
  DROP TABLE IF EXISTS affiliate_v2_job;
  DROP TABLE IF EXISTS affiliate_v2_batch;
  DROP TABLE IF EXISTS affiliate_v2_product_truth;
  DROP TABLE IF EXISTS affiliate_v2_campaign;
`)
