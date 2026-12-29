// ─── Skema aditif Affiliate Automation V2 (Fase 1 Paket 2 + Paket 7) ─────
// Hanya membuat tabel berawalan affiliate_v2_ secara aditif; tabel lama tidak
// diubah dan tidak ada foreign key ke tabel affiliate lama. Satu-satunya
// foreign key keluar namespace V2 adalah ke users, sejajar tabel lama.
// Pembuatan dipanggil malas dari layanan V2 (di belakang gerbang flag
// Paket 1), bukan dari registrasi server, jadi selama flag mati tidak ada
// perubahan skema apa pun di produksi. Menjalankannya dua kali no-op.
import type Database from 'better-sqlite3'
import db from '../db.js'

let sudahDibuat = false

export function ensureAffiliateV2Schema(database: Database.Database = db): void {
  if (database === db && sudahDibuat) return
  database.exec(`
    CREATE TABLE IF NOT EXISTS affiliate_v2_campaign (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL CHECK(platform IN ('tiktok','shopee')),
      style_key TEXT NOT NULL,
      visible_mode TEXT NOT NULL,
      character_source TEXT NOT NULL DEFAULT 'ai_default'
        CHECK(character_source IN ('ai_default','face_photo')),
      character_image_url TEXT NOT NULL DEFAULT '',
      face_photo_delete_at DATETIME,
      -- Pratinjau karakter Fase 2 Paket 6: dibuat sekali per campaign lewat
      -- adaptor mockable, disetujui user sebelum submit batch pertama.
      character_preview_url TEXT NOT NULL DEFAULT '',
      character_preview_status TEXT NOT NULL DEFAULT 'belum'
        CHECK(character_preview_status IN ('belum','menunggu_persetujuan','disetujui','ditolak')),
      character_preview_json TEXT NOT NULL DEFAULT '{}',
      character_sheet_json TEXT NOT NULL DEFAULT '{}',
      character_approved_at DATETIME,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','active','archived')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_campaign_user
      ON affiliate_v2_campaign(user_id);

    CREATE TABLE IF NOT EXISTS affiliate_v2_product_truth (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      campaign_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','locked')),
      version INTEGER NOT NULL DEFAULT 1,
      product_name TEXT NOT NULL,
      short_name TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'lainnya',
      category_source TEXT NOT NULL DEFAULT 'detected' CHECK(category_source IN ('detected','user')),
      platform TEXT NOT NULL CHECK(platform IN ('tiktok','shopee')),
      campaign_url TEXT NOT NULL DEFAULT '',
      variants_json TEXT NOT NULL DEFAULT '[]',
      selected_variant TEXT NOT NULL DEFAULT '',
      visible_features_json TEXT NOT NULL DEFAULT '[]',
      user_claims_json TEXT NOT NULL DEFAULT '[]',
      forbidden_claims_json TEXT NOT NULL DEFAULT '[]',
      price_text TEXT NOT NULL DEFAULT '',
      promo_text TEXT NOT NULL DEFAULT '',
      price_confirmed_at DATETIME,
      target_audience TEXT NOT NULL DEFAULT '',
      pain_points_json TEXT NOT NULL DEFAULT '[]',
      user_used_product INTEGER NOT NULL DEFAULT 0,
      photo_rights_confirmed INTEGER NOT NULL DEFAULT 0,
      photo_urls_json TEXT NOT NULL DEFAULT '[]',
      field_sources_json TEXT NOT NULL DEFAULT '{}',
      consent_version TEXT NOT NULL DEFAULT '',
      confirmed_at DATETIME,
      locked_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (campaign_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_product_truth_user
      ON affiliate_v2_product_truth(user_id);
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_product_truth_campaign
      ON affiliate_v2_product_truth(campaign_id, version DESC);

    CREATE TABLE IF NOT EXISTS affiliate_v2_batch (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      campaign_id INTEGER NOT NULL
        REFERENCES affiliate_v2_campaign(id) ON DELETE CASCADE,
      -- 5/10/15 untuk batch utama; 1 hanya untuk batch pilot satu video,
      -- ditegakkan layanan job.
      size INTEGER NOT NULL CHECK(size IN (1,5,10,15)),
      seed TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','completed','partially_failed','failed','cancelled')),
      submit_idempotency_key TEXT NOT NULL,
      versions_json TEXT NOT NULL DEFAULT '{}',
      price_snapshot_json TEXT NOT NULL DEFAULT '{}',
      delivered_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      completed_count INTEGER NOT NULL DEFAULT 0,
      is_pilot INTEGER NOT NULL DEFAULT 0,
      parent_batch_id INTEGER REFERENCES affiliate_v2_batch(id) ON DELETE SET NULL,
      -- Pilot Fase 2 Paket 6: batch induk menahan sisa job sampai pilot
      -- delivered atau keputusan user lanjut/batal sesudah pilot gagal.
      pilot_batch_id INTEGER REFERENCES affiliate_v2_batch(id) ON DELETE SET NULL,
      pilot_state TEXT NOT NULL DEFAULT 'tidak_ada'
        CHECK(pilot_state IN ('tidak_ada','menunggu_pilot','pilot_lolos',
          'pilot_gagal_menunggu_keputusan','dilanjutkan_user','dibatalkan_user')),
      pilot_decision_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      finished_at DATETIME,
      UNIQUE (user_id, submit_idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_batch_user
      ON affiliate_v2_batch(user_id);
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_batch_campaign
      ON affiliate_v2_batch(campaign_id, status);
    -- Satu batch utama aktif per campaign, guard di level database
    -- meneruskan pola lama. Batch pilot dikecualikan agar pilot bisa
    -- berjalan sebelum batch induknya aktif.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_v2_batch_one_active
      ON affiliate_v2_batch(campaign_id)
      WHERE status = 'active' AND is_pilot = 0;

    CREATE TABLE IF NOT EXISTS affiliate_v2_job (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL
        REFERENCES affiliate_v2_batch(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      video_index INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN (
        'planned','script_validated','queued','generating','finishing','qa',
        'delivered','retrying','failed_terminal','refunded','cancelled'
      )),
      angle_json TEXT NOT NULL DEFAULT '{}',
      dialog TEXT NOT NULL DEFAULT '',
      hook TEXT NOT NULL DEFAULT '',
      cta TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      prompt_json TEXT NOT NULL DEFAULT '{}',
      validator_report_json TEXT NOT NULL DEFAULT '{}',
      attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK(attempt_count >= 0 AND attempt_count <= 3),
      charge_usage_id INTEGER,
      charge_amount INTEGER NOT NULL DEFAULT 0,
      charge_idempotency_key TEXT,
      refund_amount INTEGER NOT NULL DEFAULT 0,
      refund_idempotency_key TEXT UNIQUE,
      refunded_at DATETIME,
      result_url TEXT NOT NULL DEFAULT '',
      -- File final hasil finishing (Fase 2 Paket 4): file persis yang
      -- diperiksa QA Paket 5. result_url hanya diisi sesudah QA lolos
      -- dan harus menunjuk file yang sama; raw upstream tidak pernah
      -- tercatat di sini.
      final_file_url TEXT NOT NULL DEFAULT '',
      final_file_key TEXT NOT NULL DEFAULT '',
      final_file_json TEXT NOT NULL DEFAULT '{}',
      finishing_idempotency_key TEXT,
      finishing_started_at DATETIME,
      -- Klaim QA (Fase 2 Paket 5): lease anti-dobel + kunci per percobaan.
      qa_idempotency_key TEXT,
      qa_started_at DATETIME,
      qa_report_json TEXT NOT NULL DEFAULT '{}',
      -- Retry terklasifikasi Fase 2 Paket 6. Retry finishing/QA/bisukan
      -- ekor tidak membakar attempt generate; penghitungnya terpisah.
      finishing_retry_count INTEGER NOT NULL DEFAULT 0,
      qa_retry_count INTEGER NOT NULL DEFAULT 0,
      tail_mute_count INTEGER NOT NULL DEFAULT 0,
      retry_target TEXT CHECK(retry_target IS NULL OR retry_target IN ('queued','finishing','qa')),
      retry_not_before DATETIME,
      retry_json TEXT NOT NULL DEFAULT '{}',
      error_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (batch_id, video_index)
    );
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_job_batch
      ON affiliate_v2_job(batch_id, status);
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_job_user
      ON affiliate_v2_job(user_id, status);

    CREATE TABLE IF NOT EXISTS affiliate_v2_attempt (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL
        REFERENCES affiliate_v2_job(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL
        CHECK(attempt_number >= 1 AND attempt_number <= 3),
      upstream_job_id TEXT NOT NULL DEFAULT '',
      upstream_account_id TEXT NOT NULL DEFAULT '',
      qa_classification TEXT NOT NULL DEFAULT '',
      retry_reason TEXT NOT NULL DEFAULT '',
      -- Metrik ekonomi per percobaan (tahap, durasi, biaya bila adaptor
      -- melaporkannya, klasifikasi, tindakan retry) untuk faktor retry.
      metrics_json TEXT NOT NULL DEFAULT '{}',
      started_at DATETIME,
      finished_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (job_id, attempt_number)
    );
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_attempt_job
      ON affiliate_v2_attempt(job_id);
    CREATE INDEX IF NOT EXISTS idx_affiliate_v2_attempt_user
      ON affiliate_v2_attempt(user_id);
  `)
  // Kolom billing Fase 2 Paket 3 untuk tabel yang sudah tercipta sebelum
  // paket ini: aditif di namespace V2 saja, dijalankan ulang no-op.
  const kolomJob = database
    .prepare("PRAGMA table_info(affiliate_v2_job)")
    .all() as { name: string }[]
  const punya = new Set(kolomJob.map((kolom) => kolom.name))
  if (!punya.has('charge_amount')) {
    database.exec('ALTER TABLE affiliate_v2_job ADD COLUMN charge_amount INTEGER NOT NULL DEFAULT 0')
  }
  if (!punya.has('charge_idempotency_key')) {
    database.exec('ALTER TABLE affiliate_v2_job ADD COLUMN charge_idempotency_key TEXT')
  }
  if (!punya.has('refund_amount')) {
    database.exec('ALTER TABLE affiliate_v2_job ADD COLUMN refund_amount INTEGER NOT NULL DEFAULT 0')
  }
  // Kolom finishing Fase 2 Paket 4 untuk tabel yang sudah tercipta:
  // aditif di namespace V2 saja, dijalankan ulang no-op.
  const kolomFinishing: [string, string][] = [
    ['final_file_url', "TEXT NOT NULL DEFAULT ''"],
    ['final_file_key', "TEXT NOT NULL DEFAULT ''"],
    ['final_file_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['finishing_idempotency_key', 'TEXT'],
    ['finishing_started_at', 'DATETIME'],
  ]
  for (const [nama, definisi] of kolomFinishing) {
    if (!punya.has(nama)) {
      database.exec(`ALTER TABLE affiliate_v2_job ADD COLUMN ${nama} ${definisi}`)
    }
  }
  // Kolom klaim QA Fase 2 Paket 5 untuk tabel yang sudah tercipta.
  const kolomQa: [string, string][] = [
    ['qa_idempotency_key', 'TEXT'],
    ['qa_started_at', 'DATETIME'],
  ]
  for (const [nama, definisi] of kolomQa) {
    if (!punya.has(nama)) {
      database.exec(`ALTER TABLE affiliate_v2_job ADD COLUMN ${nama} ${definisi}`)
    }
  }
  // Kolom Paket 6 untuk tabel yang sudah tercipta: aditif V2 saja,
  // ALTER eksplisit hanya ke tabel affiliate_v2_ sendiri.
  const kolomPaket6: [string, string, string][] = [
    // [tabel, kolom, definisi] — tabel dicek di bawah sebelum ALTER.
    ['affiliate_v2_campaign', 'character_preview_url', "TEXT NOT NULL DEFAULT ''"],
    ['affiliate_v2_campaign', 'character_preview_status', "TEXT NOT NULL DEFAULT 'belum'"],
    ['affiliate_v2_campaign', 'character_preview_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['affiliate_v2_campaign', 'character_sheet_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['affiliate_v2_campaign', 'character_approved_at', 'DATETIME'],
    ['affiliate_v2_batch', 'pilot_batch_id', 'INTEGER'],
    ['affiliate_v2_batch', 'pilot_state', "TEXT NOT NULL DEFAULT 'tidak_ada'"],
    ['affiliate_v2_batch', 'pilot_decision_at', 'DATETIME'],
    ['affiliate_v2_job', 'finishing_retry_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['affiliate_v2_job', 'qa_retry_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['affiliate_v2_job', 'tail_mute_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['affiliate_v2_job', 'retry_target', 'TEXT'],
    ['affiliate_v2_job', 'retry_not_before', 'DATETIME'],
    ['affiliate_v2_job', 'retry_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['affiliate_v2_attempt', 'metrics_json', "TEXT NOT NULL DEFAULT '{}'"],
  ]
  for (const [tabel, nama, definisi] of kolomPaket6) {
    const ada = new Set(
      (database.prepare(`PRAGMA table_info(${tabel})`).all() as { name: string }[]).map(
        (k) => k.name,
      ),
    )
    if (ada.has(nama)) continue
    if (tabel === 'affiliate_v2_campaign') {
      database.exec(`ALTER TABLE affiliate_v2_campaign ADD COLUMN ${nama} ${definisi}`)
    } else if (tabel === 'affiliate_v2_batch') {
      database.exec(`ALTER TABLE affiliate_v2_batch ADD COLUMN ${nama} ${definisi}`)
    } else if (tabel === 'affiliate_v2_job') {
      database.exec(`ALTER TABLE affiliate_v2_job ADD COLUMN ${nama} ${definisi}`)
    } else if (tabel === 'affiliate_v2_attempt') {
      database.exec(`ALTER TABLE affiliate_v2_attempt ADD COLUMN ${nama} ${definisi}`)
    }
  }
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_v2_job_charge_key
      ON affiliate_v2_job(charge_idempotency_key)
      WHERE charge_idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_v2_job_finishing_key
      ON affiliate_v2_job(finishing_idempotency_key)
      WHERE finishing_idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_v2_job_qa_key
      ON affiliate_v2_job(qa_idempotency_key)
      WHERE qa_idempotency_key IS NOT NULL;
  `)
  if (database === db) sudahDibuat = true
}
