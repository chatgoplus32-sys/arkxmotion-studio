// ─── Skema aditif V2 (Fase 1 Paket 7, 29 Des 2026) ────────────────────────
// Mengunci kontrak desain Paket 7: lima tabel namespace affiliate_v2_
// tercipta aditif dan idempoten, tabel lama dan datanya tidak berubah,
// tabel truth sheet Paket 2 yang sudah ada tetap utuh, tidak ada foreign
// key ke tabel affiliate lama, dan skema tidak dibuat dari registrasi
// server (pola malas di belakang gerbang flag, jadi produksi tidak berubah
// selama flag mati).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function dbBaru(): Database.Database {
  const database = new Database(':memory:')
  database.pragma('foreign_keys = ON')
  // Tabel lama disederhanakan: users sebagai satu-satunya FK keluar yang
  // sah, plus satu tabel affiliate lama berisi data sentinel.
  database.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL
    );
    CREATE TABLE affiliate_auto_product (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL
    );
    INSERT INTO users (id, email, password, name) VALUES (1, 'a@test.local', 'x', 'A');
    INSERT INTO affiliate_auto_product (id, user_id, name) VALUES (1, 1, 'Produk Lama');
  `)
  return database
}

function daftarTabel(database: Database.Database): string[] {
  const rows = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as { name: string }[]
  return rows.map((row) => row.name)
}

test('skema dibuat aditif dan idempoten, tabel lama tidak berubah', () => {
  const database = dbBaru()
  ensureAffiliateV2Schema(database)
  ensureAffiliateV2Schema(database)

  const tabel = daftarTabel(database)
  for (const nama of [
    'affiliate_v2_campaign',
    'affiliate_v2_product_truth',
    'affiliate_v2_batch',
    'affiliate_v2_job',
    'affiliate_v2_attempt',
  ]) {
    assert.ok(tabel.includes(nama), `tabel ${nama} tercipta`)
  }
  const lama = database
    .prepare('SELECT name FROM affiliate_auto_product WHERE id = 1')
    .get() as { name: string }
  assert.equal(lama.name, 'Produk Lama')
  const kolomLama = database
    .prepare("PRAGMA table_info(affiliate_auto_product)")
    .all() as { name: string }[]
  assert.deepEqual(
    kolomLama.map((k) => k.name),
    ['id', 'user_id', 'name'],
  )
  database.close()
})

test('tabel truth sheet Paket 2 yang sudah ada tetap utuh beserta datanya', () => {
  const database = dbBaru()
  // Bentuk tabel persis hasil Paket 2 sebelum Paket 7 ada.
  database.exec(`
    CREATE TABLE affiliate_v2_product_truth (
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
    INSERT INTO affiliate_v2_product_truth (user_id, campaign_id, product_name, platform)
      VALUES (1, 42, 'Tumbler Lama', 'tiktok');
  `)
  const kolomSebelum = database
    .prepare('PRAGMA table_info(affiliate_v2_product_truth)')
    .all() as { name: string }[]

  ensureAffiliateV2Schema(database)
  ensureAffiliateV2Schema(database)

  const baris = database
    .prepare('SELECT product_name FROM affiliate_v2_product_truth WHERE campaign_id = 42')
    .get() as { product_name: string }
  assert.equal(baris.product_name, 'Tumbler Lama')
  const kolomSesudah = database
    .prepare('PRAGMA table_info(affiliate_v2_product_truth)')
    .all() as { name: string }[]
  assert.deepEqual(
    kolomSesudah.map((k) => k.name),
    kolomSebelum.map((k) => k.name),
  )
  database.close()
})

test('tidak ada foreign key ke tabel affiliate lama, hanya users dan namespace V2', () => {
  const database = dbBaru()
  ensureAffiliateV2Schema(database)
  for (const tabel of [
    'affiliate_v2_campaign',
    'affiliate_v2_product_truth',
    'affiliate_v2_batch',
    'affiliate_v2_job',
    'affiliate_v2_attempt',
  ]) {
    const fks = database.prepare(`PRAGMA foreign_key_list(${tabel})`).all() as {
      table: string
    }[]
    for (const fk of fks) {
      assert.ok(
        fk.table === 'users' || fk.table.startsWith('affiliate_v2_'),
        `${tabel} menunjuk ${fk.table}`,
      )
    }
  }
  database.close()
})

test('indeks unik parsial satu batch aktif dan kunci idempotensi ada di skema', () => {
  const database = dbBaru()
  ensureAffiliateV2Schema(database)
  const indeks = database
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index'")
    .all() as { name: string; sql: string | null }[]
  const parsial = indeks.find((i) => i.name === 'idx_affiliate_v2_batch_one_active')
  assert.ok(parsial, 'indeks satu batch aktif ada')
  assert.match(parsial.sql ?? '', /WHERE status = 'active'/)
  const batchSql = database
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'affiliate_v2_batch'")
    .get() as { sql: string }
  assert.match(batchSql.sql, /UNIQUE \(user_id, submit_idempotency_key\)/)
  const jobSql = database
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'affiliate_v2_job'")
    .get() as { sql: string }
  assert.match(jobSql.sql, /refund_idempotency_key TEXT UNIQUE/)
  assert.match(jobSql.sql, /attempt_count <= 3/)
  database.close()
})

test('skema tidak dibuat dari registrasi server, pola malas di belakang gerbang flag', () => {
  const index = fs.readFileSync(path.join(root, 'server/index.ts'), 'utf8')
  assert.ok(
    !index.includes('ensureAffiliateV2Schema'),
    'server/index.ts tidak memanggil pembuatan skema V2 saat startup',
  )
  assert.ok(
    !index.includes('affiliateV2Jobs'),
    'server/index.ts tidak mendaftarkan layanan job V2 saat startup',
  )
})
