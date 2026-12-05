// ─── Polling background task generasi ───────────────────────────────────────
//
// Dipisah dari lib/backgroundTasks.ts supaya shell (main.tsx, layout) tidak
// menarik klien provider (Roboneo/RunningHub) ke bundle awal. Modul ini hanya
// di-import dinamis — dari main.tsx setelah first paint (dan hanya bila ada
// task yang bisa dilanjutkan), atau secara statis dari halaman generator
// (lazy chunk) yang memang membutuhkannya.
//
// Perilaku identik dengan sebelumnya: resume task RunningHub/Roboneo setelah
// reload, auto-rotate key RunningHub yang mati di tengah polling, retry saat
// server sibuk, dan force-stop.
import {
  getActiveTasks,
  removeActiveTask,
  addResult,
  addBgLog,
  type ActiveTask,
} from '@/lib/backgroundTasks'
import { detectTokenError } from '@/lib/tokenRotation'
import { useProviderManager } from '@/stores/providerManager'

// Kunci localStorage task aktif — sama dengan di backgroundTasks.ts (konstanta
// itu privat di sana, jadi diduplikasi di sini; nilainya harus tetap sama).
const ACTIVE_KEY = 'arkxmotion_active_tasks'

const TASK_TIMEOUT_MS = 3600000

const _controllers = new Map<string, AbortController>()
const _active = new Set<string>()
const _pollTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

export function forceStopTask(taskId: string): boolean {
  const ctrl = _controllers.get(taskId)
  if (ctrl) {
    ctrl.abort()
    _controllers.delete(taskId)
    _active.delete(taskId)
    const timeout = _pollTimeouts.get(taskId)
    if (timeout) { clearTimeout(timeout); _pollTimeouts.delete(taskId) }
    removeActiveTask(taskId)
    addBgLog(`⛔ Force stopped task: ${taskId.slice(0, 20)}...`, 'error')
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    return true
  }
  removeActiveTask(taskId)
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  return false
}

export function forceStopAllTasks(): number {
  let count = 0
  for (const [, ctrl] of _controllers) {
    ctrl.abort()
    count++
  }
  _controllers.clear()
  _active.clear()
  for (const [, timeout] of _pollTimeouts) { clearTimeout(timeout) }
  _pollTimeouts.clear()
  const tasks = getActiveTasks()
  for (const t of tasks) {
    addBgLog(`⛔ Force stopped task: ${t.model} (${t.taskId.slice(0, 20)}...)`, 'error')
  }
  localStorage.removeItem(ACTIVE_KEY)
  addBgLog(`⛔ All tasks force stopped (${count} active)`, 'error')
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  return count
}

/** Mark a task as actively polled so startBackgroundPolling() won't start a duplicate poll. */
export function markTaskActivelyPolled(taskId: string) {
  _active.add(taskId)
}
export function getActiveControllerCount(): number {
  return _controllers.size
}

export function startBackgroundPolling() {
  const tasks = getActiveTasks().filter((t) => !t.ephemeral)
  if (tasks.length === 0) return

  for (const task of tasks) {
    if (_active.has(task.taskId)) continue
    _active.add(task.taskId)

    const ctrl = new AbortController()
    _controllers.set(task.taskId, ctrl)

    addBgLog(`🔄 Resuming background poll: ${task.model} (${task.taskId.slice(0, 20)}...)`, 'info')

    const elapsed = Date.now() - task.startedAt
    if (elapsed > TASK_TIMEOUT_MS) {
      addBgLog(`⏰ Task timeout exceeded (${Math.floor(elapsed / 60000)}m). Stopping.`, 'error')
      removeActiveTask(task.taskId)
      _active.delete(task.taskId)
      _controllers.delete(task.taskId)
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
      continue
    }

    const timeout = setTimeout(() => {
      if (_active.has(task.taskId)) {
        addBgLog(`⏰ Task timeout (${TASK_TIMEOUT_MS / 60000}m). Force stopping.`, 'error')
        forceStopTask(task.taskId)
      }
    }, TASK_TIMEOUT_MS - elapsed)
    _pollTimeouts.set(task.taskId, timeout)

    pollWithRetry(task, ctrl, 0)
  }
}

const MAX_BG_RETRIES = 3
const MAX_BG_ROTATIONS = 5
const _rotations = new Map<string, number>()

function updateActiveTaskToken(taskId: string, token: string) {
  const tasks = getActiveTasks()
  const t = tasks.find((x) => x.taskId === taskId)
  if (t) {
    t.token = token
    try { localStorage.setItem(ACTIVE_KEY, JSON.stringify(tasks)) } catch { /* abaikan */ }
  }
}

function nextRunningHubKey(failedToken: string): string | null {
  try {
    const keys = useProviderManager.getState().keys?.runninghub || []
    const usable = keys.filter((k: any) => k.status !== 'invalid' && k.status !== 'expired')
    if (usable.length < 2) return null
    const idx = usable.findIndex((k: any) => k.key === failedToken)
    const next = usable[(idx + 1) % usable.length]
    if (!next || next.key === failedToken) return null
    return next.key
  } catch { return null }
}

function pollWithRetry(task: ActiveTask, ctrl: AbortController, attempt: number) {
  if (ctrl.signal.aborted) return

  // Klien provider hanya di-load saat task provider itu benar-benar dipoll —
  // bukan saat modul ini di-import. Task RunningHub tidak menarik Roboneo
  // dan sebaliknya.
  const pollFn = async (): Promise<string> => {
    if (task.provider === 'runninghub') {
      const { pollRunningHubTask } = await import('@/lib/runninghub')
      return pollRunningHubTask(task.taskId, (status, pct) => {
        if (!ctrl.signal.aborted) {
          addBgLog(`⏳ ${task.model}: ${status} — ${pct}%`)
        }
      }, TASK_TIMEOUT_MS - (Date.now() - task.startedAt), task.token || undefined, task.model || undefined)
    }
    const { pollRoboneoI2V } = await import('@/lib/roboneo')
    return pollRoboneoI2V(task.token, task.taskId, task.roomId,
      (status, pct) => {
        if (!ctrl.signal.aborted) {
          addBgLog(`⏳ ${task.model}: ${status} — ${pct}%`)
        }
      },
      TASK_TIMEOUT_MS - (Date.now() - task.startedAt),
      ctrl.signal,
      task.nodeId,
    )
  }

  pollFn()
    .then((url) => {
      if (ctrl.signal.aborted) return
      const t = _pollTimeouts.get(task.taskId)
      if (t) { clearTimeout(t); _pollTimeouts.delete(task.taskId) }
      _rotations.delete(task.taskId)
      addResult({ id: task.taskId, url, prompt: task.prompt, date: new Date().toISOString(), page: task.page })
      removeActiveTask(task.taskId)
      _active.delete(task.taskId)
      _controllers.delete(task.taskId)
      addBgLog(`✅ Background task done ✓ ${url.slice(0, 60)}...`, 'success')
      try { if (navigator.serviceWorker?.controller) navigator.serviceWorker.controller.postMessage({ type: 'TASK_DONE', url }) } catch (e) { console.warn('[backgroundTasks] ServiceWorker postMessage failed:', e) }
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    })
    .catch((err) => {
      if (ctrl.signal.aborted) return

      // Auto-rotate: key RunningHub mati di tengah polling background
      // (expired/invalid/saldo) → ganti key lain & lanjut tanpa mengulang task.
      if (task.provider === 'runninghub' && detectTokenError('runninghub', err)) {
        const used = _rotations.get(task.taskId) || 0
        const next = used < MAX_BG_ROTATIONS ? nextRunningHubKey(task.token) : null
        if (next) {
          _rotations.set(task.taskId, used + 1)
          task.token = next
          updateActiveTaskToken(task.taskId, next)
          addBgLog(`🔄 ${task.model}: key bermasalah (${String(err.message || err).slice(0, 80)}), rotasi & lanjut polling...`, 'warn')
          setTimeout(() => {
            if (!ctrl.signal.aborted) {
              pollWithRetry(task, ctrl, 0)
            }
          }, 3000)
          return
        }
        addBgLog(`❌ ${task.model}: tidak ada key RunningHub lain untuk rotasi`, 'error')
      }

      const isBusy = /busy|sibuk|try again|later|overload|capacity|queue|结果接口获取失败|error_code.*6/i.test(err.message)
      if (isBusy && attempt < MAX_BG_RETRIES) {
        const waitSec = 10 + attempt * 10
        addBgLog(`⚠️ ${task.model}: server sibuk, retry ${attempt + 1}/${MAX_BG_RETRIES} dalam ${waitSec}s...`, 'warn')
        setTimeout(() => {
          if (!ctrl.signal.aborted) {
            pollWithRetry(task, ctrl, attempt + 1)
          }
        }, waitSec * 1000)
        return
      }

      const t = _pollTimeouts.get(task.taskId)
      if (t) { clearTimeout(t); _pollTimeouts.delete(task.taskId) }
      addBgLog(`❌ Background task error: ${err.message}`, 'error')
      removeActiveTask(task.taskId)
      _active.delete(task.taskId)
      _controllers.delete(task.taskId)
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    })
}
