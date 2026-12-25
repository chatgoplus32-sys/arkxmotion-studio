import { Response, NextFunction } from 'express'
import db from '../db.js'
import type { AuthRequest } from './auth.js'

/**
 * Gerbang API fitur Pro. Member Free hanya Image to Video + Edit Image;
 * fitur lain (Affiliate Automation, ARKX Animasi, Drama Cina, Shorts
 * Studio, dll) wajib Pro/admin. Dipakai sesudah authenticateToken.
 */
export function requirePro(feature = 'Fitur ini') {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(req.user!.id) as
      | { role: string; plan: string }
      | undefined
    if (row?.role === 'admin' || row?.plan === 'pro') return next()
    return res.status(403).json({
      error: 'pro_required',
      message: `${feature} hanya untuk member Pro. Member Free hanya bisa Image to Video dan Edit Image — upgrade ke Pro untuk membuka semua fitur.`,
    })
  }
}
