import db from '../db.js'

let ensured = false

export function ensureMaamTables(): void {
  if (ensured) return

  // Tabel maam_accounts dimiliki skema Fase 1 di server/db.ts (provider_id,
  // auth_state, proxy_display, ...). Di sini hanya ditambah kolom Fase 2+
  // (role, instructions) lewat ALTER di bawah — jangan buat ulang tabelnya.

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
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_accounts_user_provider ON maam_accounts(user_id, provider_id)`)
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

  // ── VPN WireGuard (Keamanan & Jaringan) ───────────────────────────────
  // Konfigurasi .conf pengguna disimpan TERENKRIPSI (envelope MAAM, kunci
  // MAAM_ENCRYPTION_KEY). Koneksi dijalankan sebagai proses lokal tanpa root:
  // sing-box membuat HTTP inbound 127.0.0.1:<port> yang meneruskan ke peer
  // WireGuard, lalu akun MAAM di-bind ke port itu. Private key TIDAK PERNAH
  // dikembalikan ke klien dan file runtime dihapus setelah proses start.
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_vpn_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'wireguard' CHECK(kind IN ('wireguard')),
      conf_enc TEXT NOT NULL,
      key_fp TEXT NOT NULL DEFAULT '',
      endpoint TEXT NOT NULL DEFAULT '',
      addresses TEXT NOT NULL DEFAULT '',
      allowed_ips TEXT NOT NULL DEFAULT '',
      dns TEXT NOT NULL DEFAULT '',
      mtu INTEGER,
      socks_port INTEGER,
      status TEXT NOT NULL DEFAULT 'disconnected' CHECK(status IN ('disconnected', 'connected', 'error')),
      exit_ip TEXT NOT NULL DEFAULT '',
      country_code TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      connected_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_vpn_profiles_user ON maam_vpn_profiles(user_id)`)

  // ── Papan tugas tim (handoff antar "karyawan AI") ─────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo', 'doing', 'review', 'done')),
      assignee_account_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (group_id) REFERENCES maam_groups(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_group_tasks_group ON maam_group_tasks(group_id, user_id, status)`)

  // Workspace file tim: tautan lampiran (maam_attachments) ke grup.
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      attachment_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(group_id, attachment_id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (group_id) REFERENCES maam_groups(id)
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_maam_group_files_group ON maam_group_files(group_id, user_id)')

  // Ketergantungan tugas: tugas kedua menunggu yang pertama 'done'.
  const taskCols = db.prepare('PRAGMA table_info(maam_group_tasks)').all() as { name: string }[]
  if (!taskCols.some((c) => c.name === 'depends_on')) {
    db.exec('ALTER TABLE maam_group_tasks ADD COLUMN depends_on INTEGER')
  }

  // ── Memori tim: keputusan/konvensi yang otomatis ikut tiap run ─────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      note TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (group_id) REFERENCES maam_groups(id)
    )
  `)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_maam_group_memory_group ON maam_group_memory(group_id, user_id)`)

  // ── Template tim: susunan anggota+peran+instruksi yang bisa dipakai ulang.
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      config TEXT NOT NULL DEFAULT '{}',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)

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
  // Akun bisa di-bind ke profil VPN WireGuard (diutamakan di atas proxy pool).
  if (!accountCols.some((c) => c.name === 'vpn_profile_id')) {
    db.exec('ALTER TABLE maam_accounts ADD COLUMN vpn_profile_id INTEGER')
  }
  // Auto-Approve per akun (default MATI). Bila hidup, permintaan approval agen
  // itu dijawab setuju otomatis dan dicatat di maam_audit_log.
  if (!accountCols.some((c) => c.name === 'auto_approve')) {
    db.exec('ALTER TABLE maam_accounts ADD COLUMN auto_approve INTEGER NOT NULL DEFAULT 0')
  }
  // Batas harian per agen (0 = tanpa batas) dan ambang jeda kuota (0 = 100%).
  if (!accountCols.some((c) => c.name === 'daily_limit')) {
    db.exec('ALTER TABLE maam_accounts ADD COLUMN daily_limit INTEGER NOT NULL DEFAULT 0')
  }
  if (!accountCols.some((c) => c.name === 'quota_pause_percent')) {
    db.exec('ALTER TABLE maam_accounts ADD COLUMN quota_pause_percent INTEGER NOT NULL DEFAULT 0')
  }
  // Memori bisa milik tim (account_id NULL) atau satu anggota saja.
  const memoryCols = db.prepare('PRAGMA table_info(maam_group_memory)').all() as { name: string }[]
  if (!memoryCols.some((c) => c.name === 'account_id')) {
    db.exec('ALTER TABLE maam_group_memory ADD COLUMN account_id INTEGER')
  }
  const memberCols = db.prepare('PRAGMA table_info(maam_group_members)').all() as { name: string }[]
  if (!memberCols.some((c) => c.name === 'instructions')) {
    db.exec("ALTER TABLE maam_group_members ADD COLUMN instructions TEXT NOT NULL DEFAULT ''")
  }

  // Batas karakter keluaran per run (guard biaya/token). Default 60.000
  // karakter (~15k token) cukup untuk satu putaran tim; admin bisa ubah per tim.
  const groupCols = db.prepare('PRAGMA table_info(maam_groups)').all() as { name: string }[]
  if (!groupCols.some((c) => c.name === 'max_run_chars')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN max_run_chars INTEGER NOT NULL DEFAULT 60000')
  }
  // Anggaran harian tim (0 = tanpa batas) dan ambang jeda kuota anggota
  // (0 = pakai aturan akun / default 100%).
  if (!groupCols.some((c) => c.name === 'daily_run_limit')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN daily_run_limit INTEGER NOT NULL DEFAULT 0')
  }
  if (!groupCols.some((c) => c.name === 'quota_pause_percent')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN quota_pause_percent INTEGER NOT NULL DEFAULT 0')
  }
  // Rantai otomatis: run selesai + ada handoff → run lanjutan dibuat sendiri.
  if (!groupCols.some((c) => c.name === 'auto_chain')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN auto_chain INTEGER NOT NULL DEFAULT 0')
  }
  if (!groupCols.some((c) => c.name === 'auto_chain_max')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN auto_chain_max INTEGER NOT NULL DEFAULT 3')
  }
  if (!groupCols.some((c) => c.name === 'auto_chain_approval')) {
    db.exec('ALTER TABLE maam_groups ADD COLUMN auto_chain_approval INTEGER NOT NULL DEFAULT 0')
  }

  // Riwayat run: kolom ringkas untuk ditampilkan di UI (aditif).
  const runCols = db.prepare('PRAGMA table_info(maam_group_runs)').all() as { name: string }[]
  for (const [kolom, tipe] of [
    ['workflow', "TEXT NOT NULL DEFAULT ''"],
    ['prompt_preview', "TEXT NOT NULL DEFAULT ''"],
    ['error', "TEXT NOT NULL DEFAULT ''"],
    // Tugas papan yang dijalankan run ini: status tugas diperbarui server
    // walau tab klien ditutup di tengah run.
    ['task_id', 'INTEGER'],
    // Ringkasan deterministik run (status · jumlah agen · karakter) untuk
    // riwayat: tidak memanggil model lagi, jadi tidak menambah biaya.
    ['summary', "TEXT NOT NULL DEFAULT ''"],
    // Kedalaman rantai otomatis (0 = run biasa) untuk membatasi lanjutan.
    ['chain_depth', 'INTEGER NOT NULL DEFAULT 0'],
  ] as const) {
    if (!runCols.some((c) => c.name === kolom)) db.exec(`ALTER TABLE maam_group_runs ADD COLUMN ${kolom} ${tipe}`)
  }

  // Pemakaian per agen per run (karakter keluaran) — dasar laporan biaya tim.
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_run_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      run_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      chars INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_maam_run_usage_run ON maam_run_usage(run_id, user_id)')

  // ── Jadwal otomatis tim ("karyawan AI" bekerja sendiri) ────────────────
  // next_run_at = epoch ms (mudah dibandingkan), interval dalam menit.
  db.exec(`
    CREATE TABLE IF NOT EXISTS maam_group_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL DEFAULT 1440,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER NOT NULL,
      last_run_at DATETIME,
      last_status TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (group_id) REFERENCES maam_groups(id)
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_maam_group_schedules_due ON maam_group_schedules(enabled, next_run_at)')

  // Run yang masih 'running' dari proses sebelumnya pasti tertinggal
  // (kerja in-memory hilang saat restart) — tandai interrupted agar UI
  // dan statistik tidak menggantung selamanya.
  try {
    db.exec(`UPDATE maam_group_runs SET status = 'interrupted', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'`)
  } catch { /* tabel belum ada di DB yang sangat lama */ }

  ensured = true
}
