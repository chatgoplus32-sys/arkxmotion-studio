import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Restore dead blob URLs from IndexedDB BEFORE React renders.
// After a page reload, all blob: URLs are dead. This replaces them
// with fresh blob URLs by loading video data from IndexedDB.
import { restoreIdbVideos, getActiveTasks } from '@/lib/backgroundTasks'
import { startGenerationJobRecovery } from '@/lib/jobTracking'
import { startPendingSeaviRefundFlush } from '@/lib/seaviWallet'
import { initTelegramWebApp } from '@/lib/telegramWebApp'

// Mini App Telegram: siapkan viewport. initData disimpan untuk login Telegram
// bila fitur itu diaktifkan (validasi wajib di server).
const telegramApp = initTelegramWebApp()
if (telegramApp.inTelegram) {
  try { sessionStorage.setItem('arkx.telegram.initData', telegramApp.initData) } catch { /* mode privat */ }
}

// Kirim error klien ke server (maks 5 per sesi) supaya bug member terlihat
// di log tanpa menunggu laporan manual. sendBeacon: tidak memblokir UI.
{
  let terkirim = 0
  const lapor = (message: string, stack?: string) => {
    if (terkirim >= 5 || !message) return
    terkirim++
    try {
      const body = JSON.stringify({ message: message.slice(0, 500), stack: (stack || '').slice(0, 1000), url: location.pathname })
      if (!navigator.sendBeacon?.('/api/public/client-error', new Blob([body], { type: 'application/json' }))) {
        void fetch('/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
      }
    } catch { /* abaikan */ }
  }
  window.addEventListener('error', (e) => lapor(String(e.message || ''), e.error?.stack))
  window.addEventListener('unhandledrejection', (e) => {
    const r: any = e.reason
    lapor(String(r?.message || r || ''), r?.stack)
  })
}

restoreIdbVideos().then(() => {
  // Lanjutkan job ARKX Nxbot/ARKX PSbot yang tertinggal dari sesi sebelumnya (tab
  // ditutup saat generate). Hasilnya masuk ke panel generasi & galeri.
  void startGenerationJobRecovery()
  // Refund token Seavi yang gagal karena jaringan member putus: coba lagi
  // antreannya sekarang dan setiap koneksi kembali online.
  startPendingSeaviRefundFlush()
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          // Pastikan SW selalu versi terbaru — tanpa ini SW lama bisa bertahan
          // dan halaman tetap memakai kode lama sampai cache browser habis.
          reg.update().catch(() => {})
          const activateWaiting = () => {
            const waiting = reg.waiting
            if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' })
          }
          reg.addEventListener('updatefound', activateWaiting)
          activateWaiting()
          // Cek SW baru tiap 60 detik supaya update tidak menunggu reload.
          window.setInterval(() => reg.update().catch(() => {}), 60000)
        })
        .catch((e) => console.warn('[sw] register failed:', e))
    })
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )

  // Resume polling background (RunningHub/Roboneo) HANYA setelah first paint,
  // dan hanya bila ada task yang bisa dilanjutkan (task ephemeral sudah dibuang
  // oleh restore di atas). Modul polling + klien provider-nya tidak lagi masuk
  // bundle awal — dulu main.tsx menarik backgroundTasks → tokenRotation →
  // roboneo/leonardo/oneover/nexabot/emixKie secara statis sebelum React
  // sempat render.
  if (getActiveTasks().some((t) => !t.ephemeral)) {
    void import('@/lib/backgroundPolling')
      .then((m) => m.startBackgroundPolling())
      .catch(() => {})
  }
})
