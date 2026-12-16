/**
 * Pemilih ID tugas dari respons submit ARKX Studio (UniverseAI).
 *
 * Upstream bisa mengirim beberapa id sekaligus: `id` pesanan, `task_id`,
 * `job_id`, atau objek bersarang. Polling hanya berhasil dengan ID TUGAS yang
 * benar, jadi kandidat diurutkan berdasarkan prioritas nama kunci, lalu
 * kedalaman (id bersarang lebih spesifik daripada id level atas), lalu urutan
 * kemunculan. Semua kandidat dikembalikan supaya relay bisa mencoba yang
 * berikutnya bila yang pertama ditolak upstream.
 */
const PRIORITY = [
  'task_id', 'taskId',
  'job_id', 'jobId',
  'generation_id', 'generationId',
  'video_id', 'videoId',
  'prediction_id', 'predictionId',
  'request_id', 'requestId',
  'id',
]

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

export function pickUniverseAiTaskIds(data: unknown, limit = 4): string[] {
  const found: Array<{ rank: number; depth: number; order: number; value: string }> = []
  let order = 0
  const walk = (node: unknown, depth: number): void => {
    if (node == null || depth > 6) return
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 20)) walk(item, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const rank = PRIORITY.indexOf(key)
      if (rank >= 0 && (typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
        found.push({ rank, depth, order: order++, value: String(value).trim() })
      } else {
        walk(value, depth + 1)
      }
    }
  }
  walk(data, 0)
  found.sort((a, b) => a.rank - b.rank || b.depth - a.depth || a.order - b.order)
  const out: string[] = []
  for (const f of found) {
    if (ID_RE.test(f.value) && !out.includes(f.value)) out.push(f.value)
    if (out.length >= limit) break
  }
  return out
}
