#!/usr/bin/env node
// Jalankan: npx tsx scripts/migrate-nexabot-sessions.mjs
// Migrasi akun pool lama menjadi empat session terenkripsi. Idempoten.
import { migrateFromLegacyPool } from '../server/lib/nexabotSessionManager.js'

const count = migrateFromLegacyPool()
console.log(`✅ ${count} session Nexabot siap (kredensial terenkripsi, plaintext tidak dihapus).`)
