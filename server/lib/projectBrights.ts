import db from '../db.js'
import {
  describeProjectBrightsStatus,
  ProjectBrightsError,
  type ProjectBrightsStatus,
} from '../../shared/projectBrights.js'

const ENABLED_SETTING = 'projectbrights_enabled'
const AUDIT_LOG_PREFIX = '[projectbrights]'

export function getProjectBrightsEnabled(): boolean {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(ENABLED_SETTING) as { value: string } | undefined
  return row?.value === '1'
}

export function setProjectBrightsEnabled(enabled: boolean): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
  ).run(ENABLED_SETTING, enabled ? '1' : '0')
}

export function getProjectBrightsStatus(): ProjectBrightsStatus {
  return describeProjectBrightsStatus(getProjectBrightsEnabled())
}

/**
 * Titik masuk tunggal sebelum operasi generate apa pun. Selalu menolak sampai
 * ada metode integrasi resmi yang didokumentasikan.
 */
export function assertProjectBrightsAuthorized(): never {
  console.warn(`${AUDIT_LOG_PREFIX} generate ditolak: belum ada otorisasi resmi`)
  throw new ProjectBrightsError()
}

/** Belum ada log sensitif yang disimpan; pengembalian kosong disengaja. */
export function getProjectBrightsAuditLogs(): Array<{ at: string; event: string; detail: string }> {
  return []
}
