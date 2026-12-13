/** ID task Muller dari jawaban POST/GET /tasks.
 *
 * Relay dan browser HARUS memakai urutan prioritas yang sama: kalau beda,
 * tiket pembayaran tercatat dengan ID yang lain dari ID yang dipolling, dan
 * penjaga refund tidak bisa membuktikan bahwa job sudah dibuat.
 *
 * Bentuk yang diketahui: {id} (dokumen resmi), {data:{id}}, {task_id},
 * {task:{id}}, {job_id}. `data?.data` lebih diutamakan supaya mengikuti
 * `mullerTaskId()` di klien.
 */
export function mullerJobId(data: any): string {
  const d = data?.data ?? data
  return String(
    d?.id || d?.job_id || d?.task_id || d?.taskId || d?.task?.id
    || data?.job_id || data?.id || data?.task_id || data?.taskId
    || '',
  ).trim()
}
