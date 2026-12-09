// ─── Harga efektif provider (publik, read-only) — versi Vercel ──────────────
// Cermin dari server/routes/publicPricing.ts. Tanpa autentikasi dan tanpa
// menulis apa pun ke DB: kalau `app_settings` belum ada, harga ARKX Nxbot jatuh ke
// default dari shared/pricing.ts (bukan error).
import type { VercelRequest, VercelResponse } from '../vercel-types.ts'
import { neon } from '@neondatabase/serverless'
import {
  CREATEPULSE_MIN_TOPUP,
  CREATEPULSE_DEFAULT_PRICE,
  CREATEPULSE_MODEL_PRICES,
  NEXABOT_MIN_TOPUP,
  NEXABOT_UNLIMITED_SLUG,
  NEXABOT_PRICING_SETTING_KEYS,
  SEAVI_MIN_TOPUP,
  SEAVI_PACKAGES,
  SEAVI_TOKEN_PRICE,
  SEAVI_DEFAULT_CHARGE,
  SEAVI_MODEL_TOKENS,
  POSBOT_MIN_TOPUP,
  POSBOT_TOPUP_MAX,
  POSBOT_TOPUP_PRESETS,
  POSBOT_DEFAULT_CHARGE,
  POSBOT_MODEL_PRICES,
  DIRGHI_MIN_TOPUP,
  DIRGHI_TOPUP_MAX,
  DIRGHI_TOPUP_PRESETS,
  DIRGHI_DEFAULT_CHARGE,
  DIRGHI_MODEL_PRICES,
  getDirghiPriceRange,
  KIE_MIN_TOPUP,
  KIE_TOPUP_MAX,
  KIE_TOPUP_PRESETS,
  KIE_CHARGE,
  CLIPPER_MIN_TOPUP,
  CLIPPER_TOPUP_MAX,
  CLIPPER_TOPUP_PRESETS,
  CLIPPER_CLIP_PRICE,
  isBoosterPackage,
  parseNexabotPricing,
  getCreatepulsePriceRange,
  getPosbotPriceRange,
  type NexabotPricing,
} from '../../shared/pricing.js'

async function readNexabotPricing(): Promise<NexabotPricing> {
  const url = process.env.DATABASE_URL
  // Default lengkap (termasuk varian paket) supaya respons selalu punya bentuk
  // yang sama walau DB belum diatur admin.
  if (!url) return parseNexabotPricing({})
  try {
    const sql = neon(url)
    // Semua kunci harga (per generate + tiap varian paket) dibaca sekali jalan.
    const rows = await sql`SELECT key, value FROM app_settings WHERE key = ANY(${NEXABOT_PRICING_SETTING_KEYS})`
    const saved: Record<string, string> = {}
    for (const r of rows || []) saved[String(r.key)] = String(r.value)
    return parseNexabotPricing(saved)
  } catch (e) {
    console.warn('[public/pricing] pricing read failed, using defaults:', e)
    return parseNexabotPricing({})
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  try {
    const nexabot = await readNexabotPricing()
    const createpulse = getCreatepulsePriceRange()

    // Cache CDN singkat — tarif tidak perlu realtime, tapi juga tidak boleh basi lama.
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300')
    return res.status(200).json({
      ok: true,
      currency: 'IDR',
      updated_at: new Date().toISOString(),
      providers: {
        nexabot: {
          name: 'ARKX Nxbot',
          price_per_generate: nexabot.price,
          min_topup: NEXABOT_MIN_TOPUP,
          // `package` = varian utama (kompatibilitas klien lama), `packages` =
          // semua varian Unlimited yang bisa dipilih user.
          package: {
            slug: NEXABOT_UNLIMITED_SLUG,
            label: `Unlimited ${nexabot.unlimitedDays} hari`,
            price: nexabot.unlimitedPrice,
            days: nexabot.unlimitedDays,
          },
          packages: nexabot.packages.filter((p) => !isBoosterPackage(p.slug)),
        },
        createpulse: {
          name: 'CreatePulse',
          min_topup: CREATEPULSE_MIN_TOPUP,
          default_price: CREATEPULSE_DEFAULT_PRICE,
          price_range: createpulse,
          models: { ...CREATEPULSE_MODEL_PRICES },
        },
        seavi: {
          name: 'ARKX SV labs',
          min_topup: SEAVI_MIN_TOPUP,
          price_per_token: SEAVI_TOKEN_PRICE,
          default_charge: SEAVI_DEFAULT_CHARGE,
          packages: SEAVI_PACKAGES.map((p) => ({ ...p })),
          models: { ...SEAVI_MODEL_TOKENS },
        },
        posbot: {
          name: 'ARKX PSbot',
          min_topup: POSBOT_MIN_TOPUP,
          max_topup: POSBOT_TOPUP_MAX,
          default_charge: POSBOT_DEFAULT_CHARGE,
          presets: [...POSBOT_TOPUP_PRESETS],
          price_range: getPosbotPriceRange(),
          models: { ...POSBOT_MODEL_PRICES },
        },
        dirghi: {
          name: 'ARKX Drghi',
          min_topup: DIRGHI_MIN_TOPUP,
          max_topup: DIRGHI_TOPUP_MAX,
          default_charge: DIRGHI_DEFAULT_CHARGE,
          presets: [...DIRGHI_TOPUP_PRESETS],
          price_range: getDirghiPriceRange(),
          models: { ...DIRGHI_MODEL_PRICES },
        },
        kie: {
          name: 'Kie AI',
          min_topup: KIE_MIN_TOPUP,
          max_topup: KIE_TOPUP_MAX,
          flat_generate: KIE_CHARGE,
          presets: [...KIE_TOPUP_PRESETS],
        },
        clipper: {
          name: 'Clipper',
          min_topup: CLIPPER_MIN_TOPUP,
          max_topup: CLIPPER_TOPUP_MAX,
          price_per_clip: CLIPPER_CLIP_PRICE,
          presets: [...CLIPPER_TOPUP_PRESETS],
        },
      },
    })
  } catch (err: any) {
    console.error('Public pricing error:', err)
    return res.status(500).json({ error: err.message || 'Internal server error' })
  }
}
