// Batch ARKX Animasi (+ Product Showcase, API yang sama) untuk Hasil
// Saya dan resume lintas perangkat.
//
// Dulu Hasil Saya hanya memuat batch Drama Cina dari server; batch
// Animasi hanya bisa disambung dari localStorage browser yang sama,
// jadi pindah HP = batch berjalan/gagal tidak terlihat dan hasil
// scene/gabungan tidak tampil. Modul murni ini memetakan respons
// GET /api/animasi/batches (milik user sendiri, disaring server)
// menjadi item Hasil Saya + memilih batch yang layak di-resume
// otomatis. Gerbang watermark server dihormati apa adanya: scene
// tanpa final_url bersih tidak pernah jadi item unduh.

export interface BatchAnimasiServer {
  id: number
  status: string
  error?: string
  merged_url?: string
  merged_perlu_verifikasi?: boolean
  merge_status?: string
  merge_error?: string
  created_at?: string
  updated_at?: string
  input?: {
    mode?: string
    scenes?: Array<{ voiceover?: string; role?: string }>
  } | null
  scenes?: Array<{
    idx?: number
    status: string
    error?: string
    final_url?: string
    watermark_bersih?: boolean
    perlu_finishing_ulang?: boolean
  }>
}

export interface ItemHasilBatchAnimasi {
  /** Ref hapus persisten Hasil Saya (sumber animasi-server). */
  refId: string
  url: string
  title: string
  prompt: string
  source: 'ARKX Animasi' | 'Product Showcase'
  duration: number
  createdAt?: string
  perluFinishing?: boolean
  /** Kartu status batch (berjalan/gagal): ketuk = lanjutkan di halaman asal. */
  statusBatch?: 'berjalan' | 'gagal'
  lanjutKe: string
}

export function modeBatchAnimasi(batch: BatchAnimasiServer): 'animasi' | 'showcase' {
  return batch.input?.mode === 'showcase' ? 'showcase' : 'animasi'
}

export function ruteLanjutBatchAnimasi(batch: BatchAnimasiServer): string {
  return modeBatchAnimasi(batch) === 'showcase'
    ? `/generate/product-showcase?batch=${batch.id}`
    : `/generate/arkx-health?batch=${batch.id}`
}

function isoDariSqlite(mentah?: string): string | undefined {
  if (!mentah) return undefined
  const iso = /Z$|[+-]\d{2}:?\d{2}$/.test(mentah) ? mentah : `${mentah.replace(' ', 'T')}Z`
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined
}

function judulBatch(batch: BatchAnimasiServer): string {
  const voiceover = String(batch.input?.scenes?.[0]?.voiceover || '').trim()
  if (voiceover) return voiceover.length > 60 ? `${voiceover.slice(0, 60)}…` : voiceover
  return modeBatchAnimasi(batch) === 'showcase' ? 'Product Showcase' : 'ARKX Animasi'
}

/** Petakan daftar batch server menjadi item Hasil Saya. */
export function petakanBatchAnimasiKeHasil(batches: unknown): ItemHasilBatchAnimasi[] {
  if (!Array.isArray(batches)) return []
  const hasil: ItemHasilBatchAnimasi[] = []
  for (const mentah of batches as BatchAnimasiServer[]) {
    const batch = mentah
    if (!batch || !Number.isFinite(Number(batch.id))) continue
    const showcase = modeBatchAnimasi(batch) === 'showcase'
    const source = showcase ? 'Product Showcase' as const : 'ARKX Animasi' as const
    const lanjutKe = ruteLanjutBatchAnimasi(batch)
    const judul = judulBatch(batch)
    const dibuat = isoDariSqlite(batch.updated_at || batch.created_at)
    const scenes = Array.isArray(batch.scenes) ? batch.scenes : []
    let adaHasil = false

    scenes.forEach((sc, i) => {
      if (sc.status === 'done' && sc.final_url) {
        adaHasil = true
        hasil.push({
          refId: `batch-${batch.id}-scene-${i}`,
          url: sc.final_url,
          title: `${judul} — Scene ${i + 1}`,
          prompt: sc.perlu_finishing_ulang
            ? `Klaim bersih lama belum terverifikasi skor template — finishing ulang watermark di ${source} tanpa potong saldo baru.`
            : String(batch.input?.scenes?.[i]?.voiceover || ''),
          source, duration: 15, createdAt: dibuat, lanjutKe,
        })
        return
      }
      if (sc.watermark_bersih === false && /belum terbukti bersih/.test(String(sc.error || ''))) {
        adaHasil = true
        hasil.push({
          refId: `batch-${batch.id}-scene-${i}-finishing`,
          url: `animasi-finishing://batch-${batch.id}-scene-${i}`,
          title: `${judul} — Scene ${i + 1}`,
          prompt: `Perlu finishing — watermark belum terbukti bersih, selesaikan di ${source} tanpa potong saldo baru.`,
          source, duration: 15, createdAt: dibuat, perluFinishing: true, lanjutKe,
        })
      }
    })

    if (batch.merged_url) {
      adaHasil = true
      hasil.push({
        refId: `batch-${batch.id}-merged`,
        url: batch.merged_url,
        title: `${judul} — ${showcase ? 'Video gabungan' : 'Gabungan scene'}`,
        prompt: batch.merged_perlu_verifikasi
          ? `Gabungan dari scene klaim-bersih lama belum terverifikasi — finishing ulang watermark di ${source}, gabungan dibuat ulang otomatis.`
          : '',
        source, duration: scenes.length * 15, createdAt: dibuat, lanjutKe,
      })
    }

    // Batch yang masih berjalan / gagal tanpa gabungan tetap tampil
    // sebagai kartu status yang bisa dibuka/dilanjut dari perangkat
    // mana pun — bukan hilang hanya karena belum ada file hasil.
    const berjalan = ['queued', 'running', 'stopping'].includes(batch.status)
      || ['queued', 'running'].includes(String(batch.merge_status || ''))
    const gagalTanpaGabungan = !batch.merged_url
      && (batch.status === 'failed' || batch.status === 'stopped'
        || scenes.some((sc) => sc.status === 'error' || sc.status === 'stopped'))
    if (berjalan || gagalTanpaGabungan) {
      const selesai = scenes.filter((sc) => sc.status === 'done').length
      hasil.push({
        refId: `batch-${batch.id}-status`,
        url: `animasi-batch://batch-${batch.id}`,
        title: judul,
        prompt: berjalan
          ? `Berjalan di server: ${selesai}/${scenes.length} scene selesai — ketuk untuk memantau/melanjutkan dari perangkat ini.`
          : `${String(batch.merge_error || batch.error || 'Batch belum selesai.').slice(0, 160)} Ketuk untuk membuka dan mengulang scene yang gagal.`,
        source,
        duration: scenes.length * 15,
        createdAt: dibuat,
        statusBatch: berjalan ? 'berjalan' : 'gagal',
        lanjutKe,
      })
    } else if (!adaHasil && batch.status === 'done') {
      // Selesai tanpa file yang boleh diserahkan (gerbang watermark):
      // tetap beri jalan membuka batch-nya, jangan hilang diam-diam.
      hasil.push({
        refId: `batch-${batch.id}-status`,
        url: `animasi-batch://batch-${batch.id}`,
        title: judul,
        prompt: `Batch selesai tetapi belum ada hasil yang bisa diunduh — ketuk untuk membuka di ${source}.`,
        source, duration: scenes.length * 15, createdAt: dibuat,
        statusBatch: 'gagal', lanjutKe,
      })
    }
  }
  return hasil
}

/**
 * Batch yang di-resume otomatis saat halaman dibuka di perangkat baru
 * (tanpa batchId lokal/query): batch aktif terbaru untuk mode ini,
 * atau batch gagal/berhenti terbaru yang belum tergabung (perlu
 * retry). Batch selesai+tergabung TIDAK di-resume otomatis — membuka
 * halaman untuk membuat baru tidak boleh selalu menimpa form dengan
 * batch lama; hasil lama dibuka lewat Hasil Saya (?batch=id).
 */
export function batchAnimasiUntukResume(
  batches: unknown,
  mode: 'animasi' | 'showcase',
): BatchAnimasiServer | null {
  if (!Array.isArray(batches)) return null
  const milikMode = (batches as BatchAnimasiServer[])
    .filter((b) => b && Number.isFinite(Number(b.id)) && modeBatchAnimasi(b) === mode)
  const aktif = milikMode.find((b) =>
    ['queued', 'running', 'stopping'].includes(b.status)
    || ['queued', 'running'].includes(String(b.merge_status || '')))
  if (aktif) return aktif
  return milikMode.find((b) =>
    !b.merged_url
    && (b.status === 'failed' || b.status === 'stopped'
      || (b.scenes || []).some((sc) => sc.status === 'error' || sc.status === 'stopped'))) || null
}
