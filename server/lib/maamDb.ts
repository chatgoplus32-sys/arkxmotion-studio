import db from '../db.js'

let ensured = false

export function ensureMaamTables(): void {
  if (ensured) return

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      alias TEXT NOT NULL DEFAULT '',
      uuid TEXT NOT NULL DEFAULT '',
      status_auth TEXT NOT NULL DEFAULT 'unknown',
      quota_json TEXT,
      cookie_expiry TEXT,
      proxy_url TEXT,
      proxy_pool_id INTEGER,
      lightweight_chat INTEGER NOT NULL DEFAULT 0,
      active_agent TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_secrets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      fingerprint TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (account_id) REFERENCES maam_accounts(id)
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      account_id INTEGER,
      action TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_oauth_states (
      state TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      account_id INTEGER,
      code_verifier TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_accounts_user ON maam_accounts(user_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_accounts_user_provider ON maam_accounts(user_id, provider)`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_secrets_account ON maam_secrets(account_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_secrets_user ON maam_secrets(user_id)`)

  ensured = true
}
