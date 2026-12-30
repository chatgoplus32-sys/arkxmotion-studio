// ─── Harga efektif provider (publik, read-only) ─────────────────────────────
// Dipakai halaman landing dan verifikasi cepat tanpa login. Aman dibuka karena
// isinya memang tarif yang ditampilkan ke calon user — bukan saldo, bukan data
// user. Harga ARKX Nxbot ikut pengaturan admin (app_settings), sedangkan CreatePulse
// masih konstanta kode; keduanya diambil dari shared/pricing.ts supaya angka yang
// tampil tidak pernah berbeda dari yang benar-benar dipotong server.
import { Router, Response } from 'express'
import {
  CREATEPULSE_MIN_TOPUP,
  NEXABOT_MIN_TOPUP,
  NEXABOT_UNLIMITED_SLUG,
  SEAVI_MIN_TOPUP,
  SEAVI_PACKAGES,
  SEAVI_TOKEN_PRICE,
  POSBOT_MIN_TOPUP,
  POSBOT_TOPUP_MAX,
  POSBOT_TOPUP_PRESETS,
  RUNNINGHUB_MIN_TOPUP,
  MUSE_MIN_TOPUP,
  DIRGHI_MIN_TOPUP,
  DIRGHI_TOPUP_MAX,
  DIRGHI_TOPUP_PRESETS,
  UNIVERSEAI_MIN_TOPUP,
  UNIVERSEAI_TOPUP_MAX,
  UNIVERSEAI_TOPUP_PRESETS,
  KIE_MIN_TOPUP,
  KIE_TOPUP_MAX,
  KIE_TOPUP_PRESETS,
  KIE_CHARGE,
  CLIPPER_MIN_TOPUP,
  CLIPPER_TOPUP_MAX,
  CLIPPER_TOPUP_PRESETS,
  CLIPPER_CLIP_PRICE,
  isBoosterPackage,
} from '../../shared/pricing.js'
import { getNexabotPricing } from './nexabotWallet.js'
import { getProviderPricing } from '../lib/providerPricing.js'

const router = Router()

/** Bentuk respons endpoint publik (kontrak untuk landing & klien lama). */
const rentang = (values: number[]) => ({ min: Math.min(...values), max: Math.max(...values) })

export function buildPublicPricing() {
  const nexabot = getNexabotPricing()
  const seavi = getProviderPricing('seavi')
  const posbot = getProviderPricing('posbot')
  const runninghub = getProviderPricing('runninghub')
  const createpulse = getProviderPricing('createpulse')
  const muse = getProviderPricing('muse')
  const dirghi = getProviderPricing('dirghi')
  const universeai = getProviderPricing('universeai')
  const kie = getProviderPricing('kie')

  const createpulseModels = { ...createpulse.catalog }
  const museModels = { ...muse.catalog }
  const posbotModels = { ...posbot.catalog }
  const createpulseRange = rentang([createpulse.default ?? 1, ...Object.values(createpulseModels)])
  const museRange = rentang([muse.default ?? 1, ...Object.values(museModels)])
  const posbotRange = rentang([posbot.default ?? 1, ...Object.values(posbotModels)])

  return {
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
        // Premium Booster belum dijual — jangan tampilkan di pricing publik.
        packages: nexabot.packages.filter((p) => !isBoosterPackage(p.slug)),
      },
      createpulse: {
        name: 'CreatePulse',
        min_topup: CREATEPULSE_MIN_TOPUP,
        default_price: createpulse.default,
        price_range: createpulseRange,
        models: createpulseModels,
      },
      muse: {
        name: 'MuseAI',
        min_topup: MUSE_MIN_TOPUP,
        default_price: muse.default,
        price_range: museRange,
        models: museModels,
      },
      seavi: {
        name: 'ARKX SV labs',
        min_topup: SEAVI_MIN_TOPUP,
        price_per_token: SEAVI_TOKEN_PRICE,
        default_charge: seavi.default,
        packages: SEAVI_PACKAGES.map((p) => ({ ...p })),
        models: { ...seavi.catalog },
      },
      posbot: {
        name: 'ARKX PSbot',
        min_topup: POSBOT_MIN_TOPUP,
        max_topup: POSBOT_TOPUP_MAX,
        default_charge: posbot.default,
        presets: [...POSBOT_TOPUP_PRESETS],
        price_range: posbotRange,
        models: posbotModels,
      },
      dirghi: {
        name: 'ARKX Drghi',
        min_topup: DIRGHI_MIN_TOPUP,
        max_topup: DIRGHI_TOPUP_MAX,
        default_charge: dirghi.default,
        presets: [...DIRGHI_TOPUP_PRESETS],
        price_range: rentang([dirghi.default ?? 1, ...Object.values(dirghi.catalog)]),
        models: { ...dirghi.catalog },
      },
      universeai: {
        name: 'ARKX Studio',
        min_topup: UNIVERSEAI_MIN_TOPUP,
        max_topup: UNIVERSEAI_TOPUP_MAX,
        default_charge: universeai.default,
        presets: [...UNIVERSEAI_TOPUP_PRESETS],
        price_range: rentang([universeai.default ?? 1, ...Object.values(universeai.catalog)]),
        models: { ...universeai.catalog },
        disabled: universeai.disabled || [],
      },
      kie: {
        name: 'Kie AI',
        min_topup: KIE_MIN_TOPUP,
        max_topup: KIE_TOPUP_MAX,
        // Harga efektif per model dari System Settings (override admin sudah
        // diterapkan getProviderPricing) — halaman Motion membacanya supaya
        // label harga mengikuti perubahan admin tanpa reload di server.
        // `flat_generate` dipertahankan untuk klien lama (= tarif default).
        flat_generate: kie.default ?? KIE_CHARGE,
        default_charge: kie.default,
        price_range: rentang([kie.default ?? KIE_CHARGE, ...Object.values(kie.catalog)]),
        models: { ...kie.catalog },
        presets: [...KIE_TOPUP_PRESETS],
      },
      clipper: {
        name: 'Clipper',
        min_topup: CLIPPER_MIN_TOPUP,
        max_topup: CLIPPER_TOPUP_MAX,
        price_per_clip: CLIPPER_CLIP_PRICE,
        presets: [...CLIPPER_TOPUP_PRESETS],
      },
      runninghub: {
        name: 'RunningHub',
        // Provider KOID: top up ditutup, data dipertahankan untuk klien lama.
        topup_closed: true,
        min_topup: RUNNINGHUB_MIN_TOPUP,
        // `flat_generate` dipertahankan untuk klien lama — nilainya = tarif default per model.
        flat_generate: runninghub.default,
        default_charge: runninghub.default,
        price_range: rentang([runninghub.default ?? 1, ...Object.values(runninghub.catalog)]),
        models: { ...runninghub.catalog },
      },
    },
  }
}

router.get('/', (_req, res: Response) => {
  try {
    // Tarif publik boleh di-cache sebentar (tidak perlu realtime per milidetik).
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300')
    res.json(buildPublicPricing())
  } catch (error) {
    console.error('Public pricing error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
