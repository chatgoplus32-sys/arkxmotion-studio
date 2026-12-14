/**
 * Notifikasi hasil run tim MAAM: in-app (lonceng) + Telegram admin.
 * Dipanggil di transisi terminal run; kegagalan notifikasi tidak boleh
 * menggagalkan run.
 */
import { createNotification } from './notifications.js'
import { alertRunGrup } from './alerts.js'

export interface RunNotification {
  userId: number
  groupId: number
  groupName: string
  status: 'done' | 'error'
  prompt: string
  error?: string
}

/** Kirim notifikasi hasil run; tidak pernah melempar. */
export function beritahuRunGrup(opts: RunNotification): void {
  const cuplikan = String(opts.prompt || '').trim().replace(/\s+/g, ' ').slice(0, 120) || `Grup #${opts.groupId}`
  try {
    createNotification({
      userId: opts.userId,
      type: opts.status === 'done' ? 'success' : 'error',
      title: opts.status === 'done' ? `Tim selesai: ${opts.groupName}` : `Tim gagal: ${opts.groupName}`,
      message: opts.status === 'done'
        ? `${cuplikan} — hasil run siap ditinjau.`
        : `${cuplikan} — ${opts.error || 'run gagal, coba lagi.'}`,
      link: '/generate/multi-agent',
    })
  } catch (e) {
    console.warn('[maam] notifikasi in-app gagal:', (e as Error)?.message || e)
  }
  try {
    alertRunGrup({
      groupName: opts.groupName,
      status: opts.status,
      prompt: opts.prompt,
      error: opts.error,
    })
  } catch (e) {
    console.warn('[maam] notifikasi Telegram gagal:', (e as Error)?.message || e)
  }
}
