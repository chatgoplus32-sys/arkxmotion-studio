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
      role TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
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
      key_fp TEXT NOT NULL DEFAULT '',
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

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      workflow TEXT NOT NULL DEFAULT 'parallel',
      max_relay_hops INTEGER NOT NULL DEFAULT 2,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (group_id) REFERENCES maam_groups(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER,
      account_id INTEGER,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_direct_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_external_agents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_cipher TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_groups_user ON maam_groups(user_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_messages_group ON maam_messages(group_id)`)

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_proxy_pools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_proxy_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      pool_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      fail_count INTEGER NOT NULL DEFAULT 0,
      cooldown_until INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (pool_id) REFERENCES maam_proxy_pools(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_proxy_nodes_pool ON maam_proxy_nodes(pool_id)`)

  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      size INTEGER NOT NULL DEFAULT 0,
      storage_key TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_attachments_user ON maam_attachments(user_id)`)

  const secretCols = db.prepare('PRAGMA table_info(maam_secrets)').all() as { name: string }[]
  if (!secretCols.some((c) => c.name === 'key_fp')) {
    db.exec("ALTER TABLE maam_secrets ADD COLUMN key_fp TEXT NOT NULL DEFAULT ''")
  }
  const accountCols = db.prepare('PRAGMA table_info(maam_accounts)').all() as { name: string }[]
  if (!accountCols.some((c) => c.name === 'role')) {
    db.exec("ALTER TABLE maam_accounts ADD COLUMN role TEXT NOT NULL DEFAULT ''")
  }
  if (!accountCols.some((c) => c.name === 'instructions')) {
    db.exec("ALTER TABLE maam_accounts ADD COLUMN instructions TEXT NOT NULL DEFAULT ''")
  }
  const memberCols = db.prepare('PRAGMA table_info(maam_group_members)').all() as { name: string }[]
  if (!memberCols.some((c) => c.name === 'instructions')) {
    db.exec("ALTER TABLE maam_group_members ADD COLUMN instructions TEXT NOT NULL DEFAULT ''")
  }

  ensured = true
}
