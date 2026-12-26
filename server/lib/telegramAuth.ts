// Validasi initData Telegram Mini App (dokumentasi resmi Telegram: "Validating
// data received via the Mini App").
//
// Modul ini SENGAJA tidak membuat atau mengubah akun: login Telegram hanya
// berlaku untuk akun yang chat id-nya sudah tertaut. Penautan dan pembuatan
// sesi dikerjakan rute terpisah yang memeriksa hasil validasi ini.
import crypto from 'node:crypto'

export interface TelegramUser {
  id: string
  username?: string
  firstName?: string
}

export type TelegramAuthResult =
  | { ok: true; user: TelegramUser; authDate: number }
  | { ok: false; error: string }

const DEFAULT_MAX_AGE_SECONDS = 15 * 60

export function validateInitData(
  initData: string,
  botToken: string,
  opts: { maxAgeSeconds?: number; now?: number } = {},
): TelegramAuthResult {
  if (!initData || !botToken) return { ok: false, error: 'initData/token kosong' }

  const params = new URLSearchParams(initData)
  const hash = params.get('hash') || ''
  if (!hash) return { ok: false, error: 'hash tidak ada' }
  params.delete('hash')

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex')

  const given = Buffer.from(hash, 'hex')
  const want = Buffer.from(expected, 'hex')
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    return { ok: false, error: 'Tanda tangan initData tidak sah' }
  }

  const authDate = Number(params.get('auth_date') || 0)
  const now = opts.now ?? Date.now()
  const maxAge = opts.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS
  if (!authDate || now / 1000 - authDate > maxAge || authDate - now / 1000 > 60) return { ok: false, error: 'initData kedaluwarsa' }

  let raw: any
  try { raw = JSON.parse(params.get('user') || '') } catch { return { ok: false, error: 'user tidak ada' } }
  if (!raw?.id) return { ok: false, error: 'user tidak ada' }

  return {
    ok: true,
    authDate,
    user: {
      id: String(raw.id),
      username: raw.username ? String(raw.username) : undefined,
      firstName: raw.first_name ? String(raw.first_name) : undefined,
    },
  }
}
