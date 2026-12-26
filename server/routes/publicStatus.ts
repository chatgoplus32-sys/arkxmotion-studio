import { Router, Response } from 'express'
import { buildPublicStatus } from '../lib/publicStatus.js'

const router = Router()

// Status layanan publik: tanpa login, tanpa data member/internal.
// Cache singkat supaya halaman status yang dibuka banyak member tidak
// membebani DB; status tetap cukup segar untuk keputusan generate.
router.get('/', (_req, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=30')
  res.json(buildPublicStatus())
})

export default router
