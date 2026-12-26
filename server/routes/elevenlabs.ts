import { Router, Request, Response, raw } from 'express'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import db from '../db.js'
import { diskPublicUrl, storeMedia } from '../lib/mediaStorage.js'
import {
  elevenlabsApiKey,
  elevenlabsBase,
  elevenlabsErrorMessage,
  elevenlabsKeyStatus,
} from '../lib/elevenlabsKey.js'
import {
  consumeChargeTicket,
  isAdminUser,
  releaseChargeTicket,
  reserveChargeTicket,
} from '../lib/nexabotChargeTicket.js'
import { autoRefundUsage } from '../lib/autoRefund.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

/**
 * ElevenLabs langsung — jalur Clone Voice/TTS yang tidak bergantung engine
 * clone Nexabot (mati di semua jalur sejak 17 Des 2026 malam).
 *
 * - API key operator hanya di server (System Settings / env), header
 *   `xi-api-key` dipasang di sini; browser tidak pernah melihatnya.
 * - Member wajib login. Pembayaran memakai tiket wallet yang sama seperti
 *   jalur server Nexabot (`X-Nexabot-Charge` dari /deduct): admin bebas,
 *   member lain wajib tiket; gagal pra-job = tiket dilepas + saldo refund.
 * - Kepemilikan clone dicatat di `cloned_voices` (provider='elevenlabs')
 *   karena satu kunci dipakai bersama: TTS/hapus memeriksa pemilik, dan
 *   voice_id ElevenLabs tidak pernah dicampur ke daftar Nexabot (frontend
 *   membedakan lewat field `source`).
 */

const router = Router()

export function ensureClonedVoicesTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloned_voices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT 'elevenlabs',
      provider_voice_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME,
      UNIQUE(provider, provider_voice_id)
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_cloned_voices_user ON cloned_voices(user_id, provider, deleted_at)')
}
ensureClonedVoicesTable()

interface TiketHasil {
  ok: boolean
  usageId?: number | null
  status?: number
  reason?: string
}

/** Tiket wallet untuk pemakaian kunci operator (pola tiketServer Nexabot). */
function tiketElevenlabs(req: Request, userId: number): TiketHasil {
  if (isAdminUser(userId)) return { ok: true, usageId: null }
  const header = req.headers['x-nexabot-charge']
  const mentah = Array.isArray(header) ? header[0] : header
  const cek = reserveChargeTicket(walletUserIdFor(userId), mentah, 'submit', 'elevenlabs')
  if (!cek.ok) return { ok: false, status: 402, reason: cek.reason || 'Pembayaran generate ini belum terverifikasi.' }
  return { ok: true, usageId: cek.usageId ?? null }
}

function selesaikanTiket(usageId: number | null | undefined, sukses: boolean): void {
  if (!usageId) return
  if (sukses) {
    consumeChargeTicket(usageId, null)
  } else {
    releaseChargeTicket(usageId)
    autoRefundUsage('nexabot_usage', 'nexabot_balance', usageId)
  }
}

function kunciAtauTolak(res: Response): string | null {
  const key = elevenlabsApiKey()
  if (!key) {
    res.status(503).json({
      ok: false,
      error: 'Kunci ElevenLabs belum diatur admin di System Settings.',
      code: 'ELEVENLABS_NOT_CONFIGURED',
    })
    return null
  }
  return key
}

/** Ambil field teks sederhana dari body multipart (untuk nama/gender clone). */
function fieldMultipart(body: Buffer, field: string): string {
  const teks = body.toString('latin1')
  const pola = new RegExp(`name="${field}"\\r\\n\\r\\n([^\\r\\n]*)`)
  const cocok = teks.match(pola)
  return cocok ? cocok[1].trim() : ''
}

// Status untuk frontend: apakah jalur ElevenLabs langsung tersedia.
router.get('/status', authenticateToken, (_req: AuthRequest, res: Response) => {
  res.json({ ok: true, configured: elevenlabsKeyStatus().configured })
})

// Daftar clone ElevenLabs milik member ini (dari DB, bukan upstream).
router.get('/voices', authenticateToken, (req: AuthRequest, res: Response) => {
  const rows = db.prepare(
    `SELECT provider_voice_id, name, gender FROM cloned_voices
     WHERE user_id = ? AND provider = 'elevenlabs' AND deleted_at IS NULL
     ORDER BY id DESC LIMIT 100`,
  ).all(req.user!.id) as { provider_voice_id: string; name: string; gender: string }[]
  res.json({
    ok: true,
    configured: elevenlabsKeyStatus().configured,
    voices: rows.map((r) => ({
      id: r.provider_voice_id,
      name: r.name || 'Cloned Voice',
      provider: 'elevenlabs',
      source: 'elevenlabs',
      gender: r.gender || undefined,
      isCloned: true,
    })),
  })
})

// Clone: multipart diteruskan apa adanya ke POST /v1/voices/add
// (field name + files + labels dari frontend; gender masuk labels).
router.post('/voice-clone', authenticateToken, raw({ type: () => true, limit: '30mb' }), async (req: AuthRequest, res: Response) => {
  const key = kunciAtauTolak(res)
  if (!key) return
  const body = req.body as Buffer
  if (!body || body.length === 0) {
    return res.status(400).json({ ok: false, error: 'Sample audio kosong.' })
  }
  const tiket = tiketElevenlabs(req, req.user!.id)
  if (!tiket.ok) return res.status(tiket.status || 402).json({ ok: false, error: tiket.reason })

  const nama = fieldMultipart(body, 'name') || 'Cloned Voice'
  const gender = fieldMultipart(body, 'gender')
  try {
    const upstream = await fetch(`${elevenlabsBase()}/voices/add`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': String(req.headers['content-type'] || 'multipart/form-data'),
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(120_000),
    })
    const text = await upstream.text()
    let data: any = null
    try { data = JSON.parse(text) } catch { /* ditangani di bawah */ }
    const voiceId = data?.voice_id ? String(data.voice_id) : ''
    if (!upstream.ok || !voiceId) {
      selesaikanTiket(tiket.usageId, false)
      const pesan = elevenlabsErrorMessage(text, `ElevenLabs menolak clone (HTTP ${upstream.status}).`)
      const butuhPaket = /plan|subscription|upgrade|cloning/i.test(pesan)
      return res.status(upstream.status >= 400 ? upstream.status : 502).json({
        ok: false,
        error: butuhPaket
          ? `${pesan} (Instant Voice Cloning butuh paket ElevenLabs Starter ke atas.)`
          : pesan,
      })
    }
    db.prepare(
      `INSERT INTO cloned_voices (user_id, provider, provider_voice_id, name, gender)
       VALUES (?, 'elevenlabs', ?, ?, ?)
       ON CONFLICT(provider, provider_voice_id) DO UPDATE SET
         user_id = excluded.user_id, name = excluded.name,
         gender = excluded.gender, deleted_at = NULL`,
    ).run(req.user!.id, voiceId, nama.slice(0, 120), gender.slice(0, 20))
    selesaikanTiket(tiket.usageId, true)
    res.json({
      ok: true,
      voice: {
        id: voiceId,
        name: nama,
        provider: 'elevenlabs',
        source: 'elevenlabs',
        gender: gender || undefined,
        isCloned: true,
        requiresVerification: !!data?.requires_verification,
      },
    })
  } catch (err: any) {
    selesaikanTiket(tiket.usageId, false)
    res.status(502).json({ ok: false, error: `Tidak bisa menghubungi ElevenLabs: ${err?.message || 'jaringan gagal'}` })
  }
})

/** Nama model ala Nexabot → model ElevenLabs nyata yang dukung Bahasa Indonesia. */
export function petakanModelElevenlabs(model: unknown): string {
  const m = String(model || '').trim()
  if (m === 'eleven_v3' || m === 'eleven_multilingual_v2' || m === 'eleven_flash_v2_5') return m
  if (m === 'eleven_turbo_v2_5' || m === 'eleven_turbo_v2' || m === 'eleven_flash_v2') return 'eleven_flash_v2_5'
  // eleven_v4 ala Nexabot tidak ada di API ElevenLabs publik.
  return 'eleven_multilingual_v2'
}

interface TimestampKata { text: string; start: number; end?: number }

/** alignment per karakter ElevenLabs → timestamp per kata untuk SRT. */
export function alignmentKeTimestampKata(alignment: any): TimestampKata[] {
  const chars: string[] = alignment?.characters || []
  const starts: number[] = alignment?.character_start_times_seconds || []
  const ends: number[] = alignment?.character_end_times_seconds || []
  const hasil: TimestampKata[] = []
  let kata = ''
  let mulai = 0
  let akhir = 0
  const tutup = () => {
    if (kata) hasil.push({ text: kata, start: mulai, end: akhir })
    kata = ''
  }
  chars.forEach((c, i) => {
    if (/\s/.test(c)) {
      tutup()
      return
    }
    if (!kata) mulai = Number(starts[i]) || 0
    kata += c
    akhir = Number(ends[i]) || mulai
  })
  tutup()
  return hasil
}

// TTS: with-timestamps supaya SRT tetap ada; audio disimpan via mediaStorage
// dan dibalas dalam bentuk yang sama seperti jalur Nexabot.
router.post('/tts', authenticateToken, async (req: AuthRequest, res: Response) => {
  const key = kunciAtauTolak(res)
  if (!key) return
  const text = String(req.body?.text || '').trim()
  const speakerId = String(req.body?.speakerId || req.body?.voice_id || '').trim()
  if (!text || !speakerId) {
    return res.status(400).json({ ok: false, error: 'text dan speakerId wajib diisi.' })
  }
  // Clone milik member lain tidak boleh dipakai; voice tak dikenal dianggap
  // preset ElevenLabs (tetap butuh tiket karena memakai kunci operator).
  const pemilik = db.prepare(
    `SELECT user_id FROM cloned_voices
     WHERE provider = 'elevenlabs' AND provider_voice_id = ? AND deleted_at IS NULL`,
  ).get(speakerId) as { user_id: number } | undefined
  if (pemilik && pemilik.user_id !== req.user!.id && !isAdminUser(req.user!.id)) {
    return res.status(403).json({ ok: false, error: 'Voice clone ini milik member lain.' })
  }

  const tiket = tiketElevenlabs(req, req.user!.id)
  if (!tiket.ok) return res.status(tiket.status || 402).json({ ok: false, error: tiket.reason })

  const angka = (v: unknown, def: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : def
  }
  try {
    const upstream = await fetch(
      `${elevenlabsBase()}/text-to-speech/${encodeURIComponent(speakerId)}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.slice(0, 10_000),
          model_id: petakanModelElevenlabs(req.body?.model),
          voice_settings: {
            stability: angka(req.body?.stability, 0.5),
            similarity_boost: angka(req.body?.similarityBoost, 0.75),
            style: angka(req.body?.style, 0),
            use_speaker_boost: true,
            speed: (() => {
              const n = Number(req.body?.speed)
              return Number.isFinite(n) && n > 0 ? Math.min(2, Math.max(0.5, n)) : 1
            })(),
          },
        }),
        signal: AbortSignal.timeout(120_000),
      },
    )
    const bodyText = await upstream.text()
    let data: any = null
    try { data = JSON.parse(bodyText) } catch { /* ditangani di bawah */ }
    if (!upstream.ok || !data?.audio_base64) {
      selesaikanTiket(tiket.usageId, false)
      return res.status(upstream.status >= 400 ? upstream.status : 502).json({
        ok: false,
        error: elevenlabsErrorMessage(bodyText, `ElevenLabs menolak TTS (HTTP ${upstream.status}).`),
      })
    }
    const buffer = Buffer.from(String(data.audio_base64), 'base64')
    const stored = await storeMedia(buffer, { ext: 'mp3', mimeType: 'audio/mpeg', prefix: 'elevenlabs' })
    const url = stored.cdnUrl || diskPublicUrl(req, stored.key)
    selesaikanTiket(tiket.usageId, true)
    res.json({
      ok: true,
      result: {
        audioUrl: url,
        url,
        timestamps: alignmentKeTimestampKata(data.alignment),
        voice_id: speakerId,
        source: 'elevenlabs',
      },
    })
  } catch (err: any) {
    selesaikanTiket(tiket.usageId, false)
    res.status(502).json({ ok: false, error: `Tidak bisa menghubungi ElevenLabs: ${err?.message || 'jaringan gagal'}` })
  }
})

// Hapus clone: hanya pemilik (atau admin); upstream dulu, lalu soft-delete DB.
router.delete('/voices/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const key = kunciAtauTolak(res)
  if (!key) return
  const voiceId = String(req.params.id || '').trim()
  const row = db.prepare(
    `SELECT user_id FROM cloned_voices
     WHERE provider = 'elevenlabs' AND provider_voice_id = ? AND deleted_at IS NULL`,
  ).get(voiceId) as { user_id: number } | undefined
  if (!row) return res.status(404).json({ ok: false, error: 'Voice clone tidak ditemukan.' })
  if (row.user_id !== req.user!.id && !isAdminUser(req.user!.id)) {
    return res.status(403).json({ ok: false, error: 'Voice clone ini milik member lain.' })
  }
  try {
    const upstream = await fetch(`${elevenlabsBase()}/voices/${encodeURIComponent(voiceId)}`, {
      method: 'DELETE',
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(30_000),
    })
    if (!upstream.ok && upstream.status !== 404) {
      const text = await upstream.text()
      return res.status(upstream.status).json({
        ok: false,
        error: elevenlabsErrorMessage(text, `ElevenLabs menolak hapus voice (HTTP ${upstream.status}).`),
      })
    }
    db.prepare(
      `UPDATE cloned_voices SET deleted_at = CURRENT_TIMESTAMP
       WHERE provider = 'elevenlabs' AND provider_voice_id = ?`,
    ).run(voiceId)
    res.json({ ok: true, deleted: voiceId })
  } catch (err: any) {
    res.status(502).json({ ok: false, error: `Tidak bisa menghubungi ElevenLabs: ${err?.message || 'jaringan gagal'}` })
  }
})

export default router
