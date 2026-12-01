/**
 * Kontrak bersama untuk integrasi ProjectBrights.
 *
 * ProjectBrights saat ini TIDAK menyediakan API publik/terotorisasi dan ToS-nya
 * melarang automasi, cookie sharing, dan reselling. Modul ini sengaja hanya
 * mengekspos status "authorization required" — tidak ada endpoint generate yang
 * diarang, tidak ada kredensial, tidak ada kapabilitas yang diklaim.
 */
export const PROJECTBRIGHTS_ID = 'projectbrights'
export const PROJECTBRIGHTS_NAME = 'ProjectBrights'
export const PROJECTBRIGHTS_SITE_URL = 'https://projectbrights.com/create'
export const PROJECTBRIGHTS_TERMS_URL = 'https://projectbrights.com/terms'

export type ProjectBrightsStatusKind = 'authorization_required' | 'disabled' | 'ready'

export interface ProjectBrightsStatus {
  provider: typeof PROJECTBRIGHTS_ID
  name: typeof PROJECTBRIGHTS_NAME
  enabled: boolean
  /** Selalu false sampai ada API/izin resmi yang terdokumentasi. */
  authorized: boolean
  status: ProjectBrightsStatusKind
  message: string
  /** Tidak ada kapabilitas terverifikasi sampai ada dokumentasi resmi. */
  capabilities: string[]
  termsUrl: string
  siteUrl: string
}

const AUTHORIZATION_MESSAGE =
  'ProjectBrights belum menyediakan API resmi/terotorisasi dan Syarat Layanan mereka melarang otomasi, skrip, dan pembagian akun. Integrasi generate dinonaktifkan sampai ada izin tertulis atau API resmi.'

export function describeProjectBrightsStatus(enabled: boolean): ProjectBrightsStatus {
  return {
    provider: PROJECTBRIGHTS_ID,
    name: PROJECTBRIGHTS_NAME,
    enabled,
    authorized: false,
    status: enabled ? 'authorization_required' : 'disabled',
    message: enabled
      ? AUTHORIZATION_MESSAGE
      : 'Provider dinonaktifkan oleh admin. Aktifkan untuk melihat status otorisasi.',
    capabilities: [],
    termsUrl: PROJECTBRIGHTS_TERMS_URL,
    siteUrl: PROJECTBRIGHTS_SITE_URL,
  }
}

export const PROJECTBRIGHTS_ERROR_CODE = 'AUTHORIZATION_REQUIRED' as const

export class ProjectBrightsError extends Error {
  readonly code = PROJECTBRIGHTS_ERROR_CODE

  constructor(message = AUTHORIZATION_MESSAGE) {
    super(message)
    this.name = 'ProjectBrightsError'
  }
}
