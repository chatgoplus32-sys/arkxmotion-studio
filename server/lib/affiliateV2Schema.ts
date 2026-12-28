// ─── Skema aditif Affiliate Automation V2 (Fase 1 Paket 2) ───────────────
// Hanya membuat tabel berawalan affiliate_v2_ secara aditif; tabel lama tidak
// diubah. Paket 2 membuat affiliate_v2_product_truth saja, tabel V2 lain
// menyusul di Paket 7 di modul yang sama. Pembuatan dipanggil malas dari
// layanan truth sheet (di belakang gerbang flag Paket 1), jadi selama flag
// mati tidak ada perubahan skema apa pun di produksi.
import type Database from 'better-sqlite3'
import db from '../db.js'

let sudahDibuat = false

export function ensureAffiliateV2Schema(database: Database.Database = db): void {
  if (database === db && sudahDibuat) return
  database.exec(`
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
  `)
  if (database === db) sudahDibuat = true
}
