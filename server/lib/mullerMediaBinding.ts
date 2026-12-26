// ─── Binding media tiket charge ARKX Muller ────────────────────────────────
// Deduct per_second (Lip Sync/Motion/Upscale) mengukur durasi mediaUrl di
// server (mediaDuration.ts) lalu memotong saldo sebesar detik itu. Tanpa
// binding, tiket hasil deduct media PENDEK bisa dipakai submit media
// PANJANG ke relay /tasks: upstream menagih akun server per detik media
// panjang, member hanya membayar yang pendek (selisih jadi operator_shortfall
// di mullerSettle, tidak pernah ditagih ke member).
//
// Tabel ini mengikat satu usage (tiket) ke model + mediaUrl persis yang
// diukur saat deduct. Relay mengecek binding SEBELUM klaim tiket
// (providerChargeTicket): media/model tidak sama → submit ditolak 402,
// tiket tidak terkonsumsi, saldo tidak dipotong lagi — member bisa submit
// ulang media yang benar dengan tiket yang sama, atau refund tiketnya
// (job belum dibuat, refundGuard mengizinkan). Tidak ada charge dobel.
//
// Semua deduct /tasks (bukan riset, bukan draft faceless/motion) menulis
// binding, termasuk model flat (media_url_hash kosong): tanpa itu tiket
// model flat murah bisa dipakai submit model per_second media panjang.
// Tiket riset/draft tidak punya binding sehingga tidak bisa dipakai /tasks,
// dan tiket lama sebelum binding ini ada juga ditolak di /tasks (refundable,
// deduct ulang) — lebih aman daripada membiarkan celah undercharge terbuka.
import crypto from 'node:crypto'
import db from '../db.js'

db.exec(`
  CREATE TABLE IF NOT EXISTS muller_charge_media_binding (
    usage_id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    media_url_hash TEXT NOT NULL DEFAULT '',
    media_seconds INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`)
// Varian bertarif beda (mode/durasi/resolusi) ikut terikat tiket: deduct
// membayar varian tertentu, submit tidak boleh naik varian diam-diam.
{
  const kolom = (db.prepare('PRAGMA table_info(muller_charge_media_binding)').all() as { name: string }[])
    .map((r) => r.name)
  if (!kolom.includes('mode')) db.exec("ALTER TABLE muller_charge_media_binding ADD COLUMN mode TEXT NOT NULL DEFAULT ''")
  if (!kolom.includes('duration')) db.exec('ALTER TABLE muller_charge_media_binding ADD COLUMN duration REAL')
  if (!kolom.includes('resolution')) db.exec("ALTER TABLE muller_charge_media_binding ADD COLUMN resolution TEXT NOT NULL DEFAULT ''")
}

/**
 * Normalisasi URL media untuk dibandingkan: trim, buang fragment (tidak
 * pernah dikirim ke server media), buang port default. Path/query persis —
 * URL bertanda tangan yang berbeda dianggap media berbeda.
 */
export function normalisasiUrlMediaBinding(urlMentah: unknown): string {
  const s = String(urlMentah || '').trim()
  try {
    const u = new URL(s)
    u.hash = ''
    if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = ''
    return u.toString()
  } catch {
    return s
  }
}

function hashUrlMedia(urlMentah: unknown): string {
  return crypto.createHash('sha256').update(normalisasiUrlMediaBinding(urlMentah)).digest('hex')
}

/** Field body /tasks yang bisa membawa media acuan berbayar per detik. */
const FIELD_MEDIA = new Set([
  'audio', 'video', 'audio_url', 'video_url', 'media', 'media_url',
  'reference_audio', 'reference_video', 'input_audio', 'input_video',
  'audios', 'videos', 'media_urls', 'audio_urls', 'video_urls',
])

/**
 * Semua URL media acuan di body submit, termasuk alias dan bentuk bersarang
 * (params/input) atau array/objek {url}. Foto di `images` sengaja tidak
 * ikut: Lip Sync/Motion sah mengirim foto wajah/gambar acuan di sana,
 * yang ditagih per detik adalah audio/video-nya.
 */
export function urlMediaDariBodyTugas(body: unknown): string[] {
  const hasil: string[] = []
  const kumpulkan = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.trim()) hasil.push(v.trim())
    } else if (Array.isArray(v)) {
      for (const item of v) kumpulkan(item)
    } else if (v && typeof v === 'object' && typeof (v as any).url === 'string') {
      kumpulkan((v as any).url)
    }
  }
  const jalan = (v: unknown, kedalaman: number): void => {
    if (!v || typeof v !== 'object' || kedalaman > 4) return
    if (Array.isArray(v)) {
      for (const item of v) jalan(item, kedalaman + 1)
      return
    }
    for (const [kunci, nilai] of Object.entries(v as Record<string, unknown>)) {
      if (FIELD_MEDIA.has(kunci)) kumpulkan(nilai)
      else jalan(nilai, kedalaman + 1)
    }
  }
  jalan(body, 0)
  return hasil
}

/**
 * Tulis binding tiket saat deduct. Dipanggil wallet di transaksi yang sama
 * dengan insert usage, supaya tidak ada tiket berbayar tanpa binding.
 * `mediaUrl` hanya untuk model per_second (yang durasinya diukur server);
 * model flat cukup terikat modelnya.
 */
export function ikatMediaTiketMuller(opts: {
  usageId: number
  userId: number
  model: string
  mediaUrl?: string
  mediaSeconds?: number
  mode?: string
  duration?: number
  resolution?: string
}): void {
  db.prepare(
    `INSERT INTO muller_charge_media_binding (usage_id, user_id, model, media_url_hash, media_seconds, mode, duration, resolution)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(usage_id) DO UPDATE SET
       user_id = excluded.user_id, model = excluded.model,
       media_url_hash = excluded.media_url_hash, media_seconds = excluded.media_seconds,
       mode = excluded.mode, duration = excluded.duration, resolution = excluded.resolution`,
  ).run(
    opts.usageId,
    opts.userId,
    String(opts.model || ''),
    opts.mediaUrl ? hashUrlMedia(opts.mediaUrl) : '',
    opts.mediaSeconds != null ? Math.round(opts.mediaSeconds) : null,
    String(opts.mode || '').trim().toLowerCase(),
    opts.duration != null && Number.isFinite(Number(opts.duration)) ? Number(opts.duration) : null,
    String(opts.resolution || '').trim().toLowerCase(),
  )
}

function fieldVarian(body: unknown, nama: string): unknown {
  if (!body || typeof body !== 'object') return undefined
  const b = body as Record<string, any>
  if (b[nama] !== undefined) return b[nama]
  for (const wadah of ['params', 'input', 'options']) {
    const dalam = b[wadah]
    if (dalam && typeof dalam === 'object' && dalam[nama] !== undefined) return dalam[nama]
  }
  return undefined
}

export type CekBindingMedia = { ok: true } | { ok: false; error: string }

/**
 * Cek submit /tasks terhadap binding tiketnya. Murni baca: penolakan di
 * sini tidak mengonsumsi jatah tiket dan tidak memotong saldo, jadi submit
 * ulang dengan media yang benar memakai tiket yang sama tanpa charge dobel.
 */
export function cekBindingMediaTiketMuller(opts: {
  usageId: number
  userId: number
  model: string
  body: unknown
}): CekBindingMedia {
  const row = db
    .prepare('SELECT user_id, model, media_url_hash, mode, duration, resolution FROM muller_charge_media_binding WHERE usage_id = ?')
    .get(opts.usageId) as {
      user_id: number; model: string; media_url_hash: string
      mode: string; duration: number | null; resolution: string
    } | undefined
  if (!row || row.user_id !== opts.userId) {
    return {
      ok: false,
      error:
        'Tiket pembayaran ini tidak terikat order generate ini — saldo tidak dipotong lagi. ' +
        'Muat ulang aplikasi, potong saldo untuk generate ini, lalu coba lagi (tiket lama bisa direfund).',
    }
  }
  if (row.model !== String(opts.model || '')) {
    return {
      ok: false,
      error:
        `Tiket pembayaran ini untuk model ${row.model}, bukan ${String(opts.model || '-')} — ` +
        'saldo tidak dipotong lagi. Potong saldo untuk model yang akan digenerate, lalu coba lagi.',
    }
  }
  // Binding varian: field yang dibayar harus sama persis bila disubmit;
  // field eksplisit di submit tanpa binding = naik varian tanpa bayar.
  // Pengecualian sah: deduct musik membayar durasi tapi submit tidak
  // mengirim durasi — ketiadaan field submit tidak ditolak.
  const varianSalah = (label: string, dibayar: string, disubmit: string) => ({
    ok: false as const,
    error:
      `${label} yang disubmit (${disubmit || '-'}) berbeda dari yang dibayar saat saldo dipotong (${dibayar || '-'}) — ` +
      'submit ditolak dan saldo tidak dipotong lagi. Submit varian yang sama persis, ' +
      'atau refund tiket ini lalu potong saldo untuk varian baru.',
  })
  const modeSubmit = fieldVarian(opts.body, 'mode')
  if (modeSubmit !== undefined && String(modeSubmit).trim().toLowerCase() !== (row.mode || '')) {
    return varianSalah('Mode', row.mode, String(modeSubmit))
  }
  const durasiSubmit = fieldVarian(opts.body, 'duration')
  if (durasiSubmit !== undefined
      && (row.duration == null || Number(durasiSubmit) !== Number(row.duration))) {
    return varianSalah('Durasi', row.duration == null ? '' : `${row.duration} dtk`, `${durasiSubmit} dtk`)
  }
  const resolusiSubmit = fieldVarian(opts.body, 'resolution')
  if (resolusiSubmit !== undefined
      && String(resolusiSubmit).trim().toLowerCase() !== (row.resolution || '')) {
    return varianSalah('Resolusi', row.resolution, String(resolusiSubmit))
  }
  if (row.media_url_hash) {
    const terkirim = urlMediaDariBodyTugas(opts.body)
    if (!terkirim.length || terkirim.some((url) => hashUrlMedia(url) !== row.media_url_hash)) {
      return {
        ok: false,
        error:
          'Media yang disubmit berbeda dari media yang dibayar per detik saat saldo dipotong — ' +
          'submit ditolak dan saldo tidak dipotong lagi. Submit media yang sama persis, ' +
          'atau refund tiket ini lalu potong saldo untuk media baru.',
      }
    }
  }
  return { ok: true }
}
