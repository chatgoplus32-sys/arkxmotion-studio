import { useEffect, useState } from 'react'

/**
 * Bar tipis di paling atas yang mengikuti progres baca halaman panjang
 * (halaman legal, dokumentasi). Hanya membaca posisi scroll window yang
 * dipakai halaman-halaman publik di luar shell aplikasi.
 */
export function ReadingProgress() {
  const [pct, setPct] = useState(0)

  useEffect(() => {
    const hitung = () => {
      const el = document.documentElement
      const max = el.scrollHeight - el.clientHeight
      setPct(max > 0 ? Math.min(100, Math.max(0, (el.scrollTop / max) * 100)) : 0)
    }
    hitung()
    window.addEventListener('scroll', hitung, { passive: true })
    window.addEventListener('resize', hitung)
    return () => {
      window.removeEventListener('scroll', hitung)
      window.removeEventListener('resize', hitung)
    }
  }, [])

  return (
    <div
      role="progressbar"
      aria-label="Progres membaca"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="fixed inset-x-0 top-0 z-[60] h-[3px] bg-transparent"
    >
      <div
        className="h-full bg-gradient-to-r from-[#0066FF] via-cyan-300 to-[#8B5CF6] shadow-[0_0_12px_rgba(0,240,255,0.6)] transition-[width] duration-150 ease-out"
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}
