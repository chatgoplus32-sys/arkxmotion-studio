// ─── Relay ARKX Muller (mullerai.id/api/open/v1) ──────────────────────────
// Server-managed: member tanpa kunci sendiri memakai kunci server (System
// Settings) setelah tiket wallet terverifikasi; kunci member (mlr_live_… via
// Authorization/X-Muller-Key) tetap diterima apa adanya. Relay hanya
// meneruskan ke host tetap di bawah (tanpa SSRF), tidak pernah mencatat
// kunci, dan meneruskan status + body upstream apa adanya.
import { Router, Request, Response } from 'express'
import crypto from 'node:crypto'
import { mullerJobId } from '../lib/mullerJobId.js'
import db from '../db.js'
import { decideCredential } from '../lib/providerRelay.js'
import { canAccessProviderJob, noteChargeTicketJob, pesanJobTidakDitemukan, recordProviderJobOwner, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { autoRefundUsage } from '../lib/autoRefund.js'
import { biayaAkhirTaskMuller, settleMullerUsage } from '../lib/mullerSettle.js'
import { userIdFromToken } from '../lib/appToken.js'
import { alertGenerateBerhasil } from '../lib/alerts.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import {
  ambilScriptMuller, bolehAksesScriptMuller, catatScriptMuller,
  lepasTiketScriptMuller, tandaiScriptMuller, type MullerScriptService,
} from '../lib/mullerScripts.js'
import { cekBindingMediaTiketMuller } from '../lib/mullerMediaBinding.js'

const router = Router()

// Penanda notifikasi Telegram sekali per task Muller (polling berkali-kali
// tidak boleh mengirim ulang notifikasi yang sama).
db.exec(`
  CREATE TABLE IF NOT EXISTS generate_notified (
    provider TEXT NOT NULL,
    job_id TEXT NOT NULL,
    user_id INTEGER,
    model TEXT NOT NULL DEFAULT '',
    notified INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (provider, job_id)
  )
`)

/** Status task Muller yang berarti hasil sudah jadi. */
export function statusTaskMullerSelesai(status: unknown): boolean {
  return ['completed', 'succeeded', 'success', 'done', 'finished', 'ready'].includes(String(status || '').toLowerCase())
}

function appUserIdDariReq(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : (h as string | undefined))
}

/** Catat task Muller yang baru dibuat (untuk notifikasi saat selesai). */
export function catatTaskMuller(opts: { jobId: string; userId: number | null; model: string }): void {
  try {
    db.prepare(
      `INSERT INTO generate_notified (provider, job_id, user_id, model) VALUES ('muller', ?, ?, ?)
       ON CONFLICT(provider, job_id) DO UPDATE SET model = CASE WHEN generate_notified.model = '' THEN excluded.model ELSE generate_notified.model END`,
    ).run(opts.jobId, opts.userId, String(opts.model || '').slice(0, 120))
  } catch (e) {
    console.warn('[muller] catat task gagal:', (e as Error)?.message || e)
  }
}

/**
 * Notifikasi Telegram "GENERATE BERHASIL" untuk task Muller yang selesai.
 * Dipanggil dari relay GET /tasks/:id (satu-satunya tempat semua halaman
 * Muller melaporkan selesai). Idempoten: satu notifikasi per task.
 */
export function notifMullerSelesai(opts: {
  jobId: string
  userId: number | null
  usageId: number | null
}): boolean {
  try {
    const u = opts.usageId != null
      ? db.prepare('SELECT user_id, model, cost FROM muller_usage WHERE id = ?').get(opts.usageId) as { user_id: number; model: string; cost: number } | undefined
      : undefined
    const userId = opts.userId ?? u?.user_id ?? null
    if (!userId) return false
    db.prepare("INSERT OR IGNORE INTO generate_notified (provider, job_id, user_id) VALUES ('muller', ?, ?)").run(opts.jobId, userId)
    const klaim = db.prepare(
      "UPDATE generate_notified SET notified = 1, user_id = COALESCE(user_id, ?) WHERE provider = 'muller' AND job_id = ? AND notified = 0",
    ).run(userId, opts.jobId)
    if (klaim.changes === 0) return false
    const row = db.prepare("SELECT model FROM generate_notified WHERE provider = 'muller' AND job_id = ?").get(opts.jobId) as { model: string } | undefined
    const harga = Number(u?.cost) > 0 ? `Rp ${Number(u?.cost).toLocaleString('id-ID')}` : 'Sesuai saldo/paket'
    alertGenerateBerhasil({
      userId,
      trxId: opts.usageId != null ? `AM-${opts.usageId}` : `AM-${opts.jobId.slice(0, 8).toUpperCase()}`,
      model: u?.model || row?.model || 'ARKX Muller',
      hargaLabel: harga,
    })
    return true
  } catch (e) {
    console.warn('[muller] notif generate gagal:', (e as Error)?.message || e)
    return false
  }
}

const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')

function kunciKlien(req: Request): string {
  const langsung = req.headers['x-muller-key']
  const v = Array.isArray(langsung) ? langsung[0] : langsung
  if (v && String(v).trim()) return String(v).trim()
  const auth = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  return m ? m[1].trim() : ''
}

interface TeruskanOpts {
  /** Model tagih yang harus cocok dengan tiket (binding model). */
  expectedModel?: string
  /** Batas waktu upstream khusus (menulis naskah bisa 1–3 menit). */
  timeoutMs?: number
  /** Hook sesudah jawaban upstream terbaca (sebelum diteruskan ke klien). */
  onUpstream?: (ctx: { status: number; ok: boolean; data: any; usageId: number | null }) => void
}

async function teruskan(
  req: Request,
  res: Response,
  jalur: string,
  init: { method: string; body?: unknown; idempotencyKey?: string },
  consuming = false,
  opts?: TeruskanOpts,
): Promise<void> {
  const kunciMemberMentah = kunciKlien(req)
  const kunciMember = kunciMemberMentah === '__arkxmotion_server_key__' ? '' : kunciMemberMentah
  const keputusan = decideCredential('muller', req, !!kunciMember, consuming, opts?.expectedModel ?? null)
  // Anti-IDOR status task + jangan bocorkan akun operator.
  if (keputusan.kind === 'server') {
    const appId = appUserIdDariReq(req)
    const admin = appId != null && isAdminUser(appId)
    if (init.method === 'GET' && jalur.startsWith('/tasks/')) {
      const jid = decodeURIComponent(jalur.slice('/tasks/'.length))
      if (!canAccessProviderJob('muller', jid, appId, admin)) {
        res.status(404).json({ ok: false, error: pesanJobTidakDitemukan('Task ARKX Muller') })
        return
      }
    }
    if (jalur === '/ledger' && !admin) {
      res.status(403).json({ ok: false, error: 'Riwayat kredit hanya untuk kunci Muller milik Anda sendiri.' })
      return
    }
  }
  if (keputusan.kind === 'reject') {
    res.status(keputusan.status).json({ ok: false, error: keputusan.error })
    return
  }
  const kunci = keputusan.kind === 'server' ? keputusan.secret : kunciMember
  const usageId = keputusan.kind === 'server' ? keputusan.usageId : null
  try {
    const upstream = await fetch(`${MULLER_BASE}${jalur}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${kunci}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? (init.method === 'POST' ? 60_000 : 30_000)),
    })
    const teks = await upstream.text()
    let data: any = null
    try { data = teks ? JSON.parse(teks) : null } catch { /* teks mentah */ }
    const jobId = mullerJobId(data)
    if (jalur.startsWith('/research/') && usageId != null) {
      // Riset tidak punya ID job. Bukti server bahwa data benar-benar diambil
      // adalah `cost > 0` pada jawaban — setelah itu refund klien DITOLAK oleh
      // refundGuard. Bila gratis/kosong/ditolak pasti, saldo langsung kembali
      // dari server (tanpa mengandalkan browser yang masih terbuka).
      const cost = Number(data?.cost)
      if (upstream.ok && data?.ok !== false && cost > 0) {
        noteChargeTicketJob('muller', usageId, `riset:${usageId}`)
      } else if ((!upstream.ok || data?.ok === false || cost === 0) && upstream.status < 500) {
        releaseChargeTicket('muller', usageId)
        autoRefundUsage('muller_usage', 'muller_balance', usageId)
      }
    } else {
      if (upstream.ok && data?.ok !== false && jobId) {
        if (usageId != null) noteChargeTicketJob('muller', usageId, jobId)
        if (keputusan.kind === 'server') recordProviderJobOwner('muller', jobId, appUserIdDariReq(req), usageId)
        if (jalur === '/tasks') {
          catatTaskMuller({ jobId, userId: appUserIdDariReq(req), model: String((init.body as any)?.model || '') })
          // cost jawaban order = jumlah yang ditahan/ditagih upstream. Bila
          // beda dari potongan wallet (harga berubah di antara deduct dan
          // order, tarif video acuan, changelog belum tercermin di /pricing),
          // sesuaikan sekarang; settle estimate final menyusul saat selesai.
          const costOrder = Number(data?.cost)
          if (usageId != null && Number.isFinite(costOrder) && costOrder > 0) {
            settleMullerUsage(usageId, costOrder)
          }
        }
      } else if ((!upstream.ok || data?.ok === false) && upstream.status < 500) {
        // Ditolak pasti sebelum job dibuat → lepas tiket & kembalikan saldo.
        if (usageId != null) {
          releaseChargeTicket('muller', usageId)
          autoRefundUsage('muller_usage', 'muller_balance', usageId)
        }
      }
    }
    // Task gagal terminal di upstream: kredit Muller direfund ke akun server,
    // jadi tiket wallet member ikut dikembalikan (idempoten via status usage).
    if (init.method === 'GET' && jalur.startsWith('/tasks/')) {
      const stTask = String(data?.status ?? data?.data?.status ?? '').toLowerCase()
      if (upstream.ok && statusTaskMullerSelesai(stTask)) {
        // Semua halaman Muller (Image to Video, Motion, Edit Image, Lip Sync,
        // Upscale, Musik) memantau lewat relay ini, jadi notifikasi cukup di sini.
        const jid = decodeURIComponent(jalur.slice('/tasks/'.length))
        // Polling tidak membawa tiket charge; usage ditemukan dari tiket job.
        let usageTiket = usageId
        if (usageTiket == null) {
          try {
            const rowTiket = db.prepare("SELECT usage_id FROM provider_charge_ticket WHERE provider = 'muller' AND last_job_id = ?").get(jid) as { usage_id: number } | undefined
            usageTiket = rowTiket?.usage_id ?? null
          } catch { /* settle/notif jalur lain tetap menangani */ }
        }
        // Harga estimate (±) & tarif video acuan: sesuaikan wallet member ke
        // biaya akhir upstream sebelum notifikasi membaca harga usage.
        settleMullerUsage(usageTiket, biayaAkhirTaskMuller(data))
        notifMullerSelesai({ jobId: jid, userId: appUserIdDariReq(req), usageId: usageTiket })
      }
      if (['failed', 'error', 'cancelled', 'canceled', 'timeout'].includes(stTask)) {
        try {
          const jid = decodeURIComponent(jalur.slice('/tasks/'.length))
          const rowTiket = db.prepare("SELECT usage_id FROM provider_charge_ticket WHERE provider = 'muller' AND last_job_id = ?").get(jid) as { usage_id: number } | undefined
          if (rowTiket) {
            releaseChargeTicket('muller', rowTiket.usage_id)
            autoRefundUsage('muller_usage', 'muller_balance', rowTiket.usage_id)
          }
        } catch { /* refund jalur lain tetap menangani */ }
      }
    }
    try {
      opts?.onUpstream?.({ status: upstream.status, ok: upstream.ok && data?.ok !== false, data, usageId })
    } catch (e) {
      console.warn('[muller] hook relay gagal:', (e as Error)?.message || e)
    }
    if (jalur === '/balance' && keputusan.kind === 'server') {
      const appId = appUserIdDariReq(req)
      if (appId == null || !isAdminUser(appId)) {
        const saldo = [data?.balance, data?.data?.balance, data?.credit, data?.credits, data?.data?.credits]
          .find((v) => typeof v === 'number')
        res.status(upstream.status).json({
          ok: upstream.ok && data?.ok !== false,
          credits_available: typeof saldo === 'number' ? saldo > 0 : undefined,
        })
        return
      }
    }
    res.status(upstream.status)
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.send(teks)
  } catch (err: any) {
    const timeout = err?.name === 'TimeoutError' || /abort/i.test(String(err?.message || ''))
    res.status(timeout ? 504 : 502).json({
      ok: false,
      error: timeout ? 'ARKX Muller tidak merespons dalam batas waktu' : 'Gagal menghubungi ARKX Muller',
    })
  }
}

/** Katalog model + harga live. */
router.get('/models', (req: Request, res: Response) => {
  void teruskan(req, res, '/models', { method: 'GET' })
})

/** Buat task (berbayar di akun Muller member). */
router.post('/tasks', (req: Request, res: Response) => {
  const mentah = req.body && typeof req.body === 'object' ? req.body : {}
  if (!mentah.model) {
    res.status(400).json({ ok: false, error: 'model wajib diisi' })
    return
  }
  // Hasil generate member tidak boleh terkirim ke Telegram akun operator
  // (bawaan upstream send_to_telegram=true). Halaman ARKX sudah mengirim
  // false; relay memaksanya supaya jalur mana pun tidak bisa membocorkan
  // hasil member ke Telegram yang tertaut ke kunci server.
  const body = { ...mentah, send_to_telegram: false }
  // Binding media tiket: deduct per_second membayar detik mediaUrl tertentu,
  // jadi submit kunci server wajib model + media yang sama persis. Dicek
  // SEBELUM klaim tiket di teruskan/decideCredential — penolakan di sini
  // tidak mengonsumsi jatah tiket dan tidak memotong saldo lagi, sehingga
  // submit ulang media yang benar memakai tiket yang sama (tanpa charge
  // dobel) dan tiket yang salah media tetap bisa direfund. Kunci member
  // sendiri & admin tidak memakai uang operator, jadi tidak diikat.
  if (!kunciKlien(req)) {
    const appId = appUserIdDariReq(req)
    if (appId != null && !isAdminUser(appId)) {
      const headerTiket = req.headers['x-provider-charge']
      const tiket = Number(Array.isArray(headerTiket) ? headerTiket[0] : headerTiket)
      if (Number.isInteger(tiket) && tiket > 0) {
        const cek = cekBindingMediaTiketMuller({
          usageId: tiket,
          userId: walletUserIdFor(appId),
          model: String(mentah.model),
          body: mentah,
        })
        if (cek.ok === false) {
          res.status(402).json({ ok: false, code: 'tiket_media_tidak_cocok', error: cek.error })
          return
        }
      }
    }
  }
  // Idempotency-Key wajib di API Muller: pakai dari klien bila ada, kalau tidak
  // buat unik per request supaya kirim ulang tidak menagih dua kali.
  const idem = String((req.headers['idempotency-key'] as string | undefined) || req.headers['x-idempotency-key'] || crypto.randomUUID()).slice(0, 80)
  void teruskan(req, res, '/tasks', { method: 'POST', body, idempotencyKey: idem }, true, { expectedModel: String(mentah.model) })
})

router.get('/tasks/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
    res.status(400).json({ ok: false, error: 'ID task tidak valid' })
    return
  }
  void teruskan(req, res, `/tasks/${encodeURIComponent(id)}`, { method: 'GET' })
})

/** Saldo Kredit akun Muller. */
router.get('/balance', (req: Request, res: Response) => {
  void teruskan(req, res, '/balance', { method: 'GET' })
})

// ─── Riset TikTok Shop (/research/*) ────────────────────────────────────────
// Semua segmen di-whitelist; query string diteruskan apa adanya. Segmen
// berbayar memakai jalur consuming: saldo sudah dipotong di wallet dan tiket
// dikirim sebagai X-Provider-Charge. Relay yang mencatat bukti hasilnya —
// bukan browser — yang menentukan apakah refund boleh done.
const RISET_SEGMEN = ['products', 'creators', 'videos', 'lives', 'shops', 'detail', 'related', 'categories', 'resolve', 'prices', 'product-analysis', 'category-rank']
const RISET_BERBAYAR = new Set(['products', 'creators', 'videos', 'lives', 'shops', 'detail', 'related', 'product-analysis'])
for (const segmen of RISET_SEGMEN) {
  const berbayar = RISET_BERBAYAR.has(segmen)
  router.get(`/research/${segmen}`, (req: Request, res: Response) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    void teruskan(req, res, `/research/${segmen}${qs}`, { method: 'GET' }, berbayar, { expectedModel: 'riset' })
  })
  router.post(`/research/${segmen}`, (req: Request, res: Response) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    void teruskan(req, res, `/research/${segmen}${qs}`, { method: 'POST', body }, berbayar, { expectedModel: 'riset' })
  })
}

/** Riwayat potongan kredit akun Muller member. */
router.get('/ledger', (req: Request, res: Response) => {
  void teruskan(req, res, '/ledger', { method: 'GET' })
})

// ─── Video Faceless & Motion Grafis (/faceless/*, /motion/*) ───────────────
// Layanan komposit naskah-dulu-bayar-kemudian (bukan model /tasks):
// options/scripts/revise/status GRATIS upstream → tidak consuming, wallet
// tidak dipotong. Approve consuming: wallet sudah dipotong sebesar price
// draft (deduct terikat draft di mullerWallet) dan tiketnya wajib cocok
// dengan draft ini; approve ditolak <500 → refund otomatis jalur teruskan;
// status akhir failed → refund wallet (Kredit upstream kembali ke akun
// server). Draft kunci server bersama dijaga pemetaan kepemilikan
// (mullerScripts.ts): member lain tidak bisa lihat/revise/approve draft
// orang lain; kunci member sendiri tetap diterima apa adanya.
const SCRIPT_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/

function pemilikDariReq(req: Request): { userId: number | null; hasClientKey: boolean; isAdmin: boolean } {
  const appId = appUserIdDariReq(req)
  return {
    // Wallet/tiket memakai wallet pemilik (akun add-on → induk), kepemilikan
    // draft mengikuti wallet yang sama supaya deduct & approve selalu cocok.
    userId: appId != null ? walletUserIdFor(appId) : null,
    hasClientKey: !!kunciKlien(req),
    isAdmin: appId != null && isAdminUser(appId),
  }
}

function scriptBolehDiakses(req: Request, res: Response, service: MullerScriptService, id: string): boolean {
  if (!SCRIPT_ID_RE.test(id)) {
    res.status(400).json({ ok: false, error: 'ID naskah tidak valid' })
    return false
  }
  const row = ambilScriptMuller(service, id)
  if (!bolehAksesScriptMuller(row, pemilikDariReq(req))) {
    // 404, bukan 403: keberadaan draft member lain tidak dibocorkan.
    res.status(404).json({ ok: false, error: 'Naskah tidak ditemukan' })
    return false
  }
  return true
}

function kodeErrorUpstream(data: any): string {
  const d = data?.data ?? data
  const code = d?.error?.code ?? data?.error?.code ?? d?.error_code ?? data?.error_code ?? ''
  return String(code || '').slice(0, 80)
}

function hargaDariDraft(data: any): number {
  const d = data?.data ?? data
  const price = Number(d?.price ?? d?.cost)
  return Number.isFinite(price) && price > 0 ? Math.round(price) : 0
}

for (const service of ['faceless', 'motion'] as MullerScriptService[]) {
  const label = service === 'faceless' ? 'Video Faceless' : 'Motion Grafis'

  // Pilihan jenis/gaya, AI, suara + contoh, harga per durasi & AI (gratis).
  router.get(`/${service}/options`, (req: Request, res: Response) => {
    void teruskan(req, res, `/${service}/options`, { method: 'GET' })
  })

  // Tulis naskah (gratis, Kredit belum dipotong; bisa 1–3 menit terutama
  // news_context/riset fakta → timeout khusus 180 detik).
  router.post(`/${service}/scripts`, (req: Request, res: Response) => {
    const mentah = req.body && typeof req.body === 'object' ? req.body : {}
    const topic = String(mentah.topic || '').trim()
    if (!topic) {
      res.status(400).json({ ok: false, error: 'Topik wajib diisi' })
      return
    }
    const duration = Number(mentah.duration)
    if (mentah.duration !== undefined && ![30, 60, 120].includes(duration)) {
      res.status(400).json({ ok: false, error: 'Durasi harus 30, 60, atau 120 detik' })
      return
    }
    // Media sendiri yang sah (id upl_…/link https) — dihitung sebelum
    // validasi media_mode supaya only_mine tanpa media ditolak di sini,
    // bukan gagal render sesudah saldo dipotong.
    const mediaSah = Array.isArray(mentah.media)
      ? mentah.media
        .map((m: unknown) => String(m || '').trim())
        .filter((m: string) => /^upl_[A-Za-z0-9_-]+$/.test(m) || /^https:\/\//i.test(m))
        .slice(0, 13)
      : []
    if (service === 'faceless' && String(mentah.media_mode || '') === 'only_mine' && mediaSah.length === 0) {
      res.status(400).json({
        ok: false,
        code: 'media_mode_only_mine_tanpa_media',
        error: 'Mode "Hanya media saya" butuh media sendiri, tapi upload media belum tersedia di ARKX — pakai "Campuran stok Muller". Naskah tidak dibuat dan saldo tidak dipotong.',
      })
      return
    }
    // Whitelist field kontrak Muller saja; media hanya id upl_…/link https.
    const body: Record<string, unknown> = { topic: topic.slice(0, 2000) }
    if (mentah.duration !== undefined) body.duration = duration
    for (const f of ['ai', 'voice'] as const) {
      if (mentah[f]) body[f] = String(mentah[f]).slice(0, 40)
    }
    if (service === 'faceless') {
      if (mentah.type) body.type = String(mentah.type).slice(0, 40)
      if (mentah.media_mode) body.media_mode = String(mentah.media_mode).slice(0, 20)
    } else {
      if (mentah.style) body.style = String(mentah.style).slice(0, 40)
      if (mentah.news_context === true) body.news_context = true
    }
    if (mediaSah.length) body.media = mediaSah
    const pemilik = pemilikDariReq(req)
    void teruskan(req, res, `/${service}/scripts`, { method: 'POST', body }, false, {
      timeoutMs: 180_000,
      onUpstream: ({ ok, data }) => {
        if (!ok) return
        const id = mullerJobId(data)
        if (id) {
          catatScriptMuller({
            service, scriptId: id, userId: pemilik.userId,
            ownKey: pemilik.hasClientKey, price: hargaDariDraft(data),
            status: String((data?.data ?? data)?.status || 'draft'),
          })
        }
      },
    })
  })

  // Ubah naskah (gratis terbatas upstream, free_revisions_left).
  router.post(`/${service}/scripts/:id/revise`, (req: Request, res: Response) => {
    const id = String(req.params.id || '')
    if (!scriptBolehDiakses(req, res, service, id)) return
    const instruction = String(req.body?.instruction || '').trim()
    if (!instruction) {
      res.status(400).json({ ok: false, error: 'Instruksi perubahan wajib diisi' })
      return
    }
    const row = ambilScriptMuller(service, id)
    if (row?.usage_id != null && row.status === 'draft') {
      // Saldo sudah dipotong untuk harga draft ini; ubah naskah bisa mengubah
      // harga dan membuat tiket tidak cocok. Selesaikan approve dulu.
      res.status(409).json({ ok: false, error: 'Saldo sudah dipotong untuk naskah ini — setujui dulu atau tunggu refund sebelum mengubah naskah' })
      return
    }
    void teruskan(req, res, `/${service}/scripts/${encodeURIComponent(id)}/revise`,
      { method: 'POST', body: { instruction: instruction.slice(0, 2000) } }, false, {
        timeoutMs: 180_000,
        onUpstream: ({ ok, data }) => {
          if (ok) tandaiScriptMuller(service, id, { price: hargaDariDraft(data), status: 'draft' })
        },
      })
  })

  // Setujui naskah → Kredit dipotong upstream sebesar price draft, render
  // mulai. Consuming: tiket wallet wajib tiket draft ini persis (deduct
  // terikat draft), bukan tiket order lain yang lebih murah.
  router.post(`/${service}/scripts/:id/approve`, (req: Request, res: Response) => {
    const id = String(req.params.id || '')
    if (!scriptBolehDiakses(req, res, service, id)) return
    const pemilik = pemilikDariReq(req)
    const row = ambilScriptMuller(service, id)
    if (row && ['processing', 'completed'].includes(row.status)) {
      res.status(409).json({ ok: false, error: 'Naskah ini sudah disetujui dan sedang/sudah dibuat videonya' })
      return
    }
    if (!pemilik.hasClientKey && !pemilik.isAdmin) {
      const header = req.headers['x-provider-charge']
      const tiket = Number(Array.isArray(header) ? header[0] : header)
      if (!row || row.usage_id == null || tiket !== row.usage_id) {
        res.status(402).json({ ok: false, error: `Saldo ARKX Muller belum dipotong untuk naskah ${label} ini` })
        return
      }
    }
    void teruskan(req, res, `/${service}/scripts/${encodeURIComponent(id)}/approve`,
      // Sama seperti /tasks: hasil member tidak boleh terkirim ke Telegram
      // akun operator (bawaan upstream send_to_telegram=true).
      { method: 'POST', body: { send_to_telegram: false } }, true, {
        expectedModel: `muller-${service}`,
        timeoutMs: 120_000,
        onUpstream: ({ status, ok, data, usageId }) => {
          if (ok) {
            // Jejak jalur bersama approve→status: id/status jawaban approve
            // upstream (tanpa kunci/body) supaya gagal render berikutnya
            // bisa ditelusuri dari log server, bukan ditebak.
            const dApprove = data?.data ?? data
            console.info(`[muller] approve ${service} ${id} diterima upstream HTTP ${status} id=${String(dApprove?.id || '-').slice(0, 60)} status=${String(dApprove?.status || '-').slice(0, 30)}`)
            tandaiScriptMuller(service, id, { status: 'processing', price: hargaDariDraft(data) })
            catatTaskMuller({ jobId: id, userId: pemilik.userId, model: `muller-${service}` })
            // Harga final = price draft; bila jawaban approve memuat biaya
            // berbeda, settle: kelebihan kembali, kekurangan operator.
            const biaya = hargaDariDraft(data)
            if (usageId != null && biaya > 0) settleMullerUsage(usageId, biaya)
          } else {
            console.warn(`[muller] approve ${service} ${id} ditolak upstream HTTP ${status} code=${kodeErrorUpstream(data) || '-'}`)
            if (status < 500 && usageId != null) {
              // Ditolak pasti: teruskan sudah refund wallet; lepas kaitan tiket
              // supaya member bisa deduct ulang untuk draft yang sama.
              lepasTiketScriptMuller(usageId)
            }
          }
        },
      })
  })

  // Status draft/processing/completed(video_url,caption,hashtags)/failed.
  router.get(`/${service}/:id`, (req: Request, res: Response) => {
    const id = String(req.params.id || '')
    if (!scriptBolehDiakses(req, res, service, id)) return
    const pemilik = pemilikDariReq(req)
    void teruskan(req, res, `/${service}/${encodeURIComponent(id)}`, { method: 'GET' }, false, {
      onUpstream: ({ data }) => {
        const st = String((data?.data ?? data)?.status || '').toLowerCase()
        if (!st) return
        tandaiScriptMuller(service, id, { status: st, price: hargaDariDraft(data) })
        const row = ambilScriptMuller(service, id)
        if (statusTaskMullerSelesai(st)) {
          notifMullerSelesai({ jobId: id, userId: pemilik.userId ?? row?.user_id ?? null, usageId: row?.usage_id ?? null })
        }
        if (['failed', 'error', 'cancelled', 'canceled', 'timeout', 'rejected'].includes(st)) {
          // Sebab gagal harus terlihat operator: status + error.code upstream
          // (tanpa kunci, tanpa body utuh).
          const d = data?.data ?? data
          const pesan = String(typeof d?.error === 'string' ? d.error : d?.error?.message ?? '').slice(0, 200)
          console.warn(`[muller] render ${service} ${id} status=${st} code=${kodeErrorUpstream(data) || '-'}${pesan ? ` message=${pesan}` : ''}`)
          if (row?.usage_id != null) {
            // Gagal terminal: Kredit upstream kembali ke akun server, wallet
            // member ikut dikembalikan (idempoten via status usage).
            releaseChargeTicket('muller', row.usage_id)
            autoRefundUsage('muller_usage', 'muller_balance', row.usage_id)
            lepasTiketScriptMuller(row.usage_id)
          }
        }
      },
    })
  })
}

export default router
