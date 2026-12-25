import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { roboneoProxyPlugin } from './vite-plugin-roboneo.js'
import path from 'path'
import { fileURLToPath } from 'url'

// ── Path alias: '@/' → src/ ──
// Hitung absolute path relatif ke file config ini. PENTING (Windows): pakai
// fileURLToPath — new URL(...).pathname menghasilkan "/D:/KOKO%20MITION/..."
// (URL-encode + leading slash) yang tidak valid sebagai filesystem path dan
// bikin build error "The filename, directory name, or volume label syntax
// is incorrect".
const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss(), roboneoProxyPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    // Pisah vendor dari chunk entry supaya hash-nya stabil antar deploy:
    // pengunjung lama tidak mengunduh ulang React/Router/lucide (yang tidak
    // berubah) hanya karena kode aplikasi berubah — aset ber-hash di-cache
    // immutable 1 tahun. Total byte kunjungan pertama sama, kunjungan ulang
    // jauh lebih ringan.
    rolldownOptions: {
      output: {
        manualChunks(id) {
          // Library provider besar dipisah dari chunk halaman: di-cache
          // immutable antar deploy & dipakai bersama Image to Video /
          // Edit Image, jadi halaman tidak mengunduh ulang 480 KB.
          if (/src\/lib\/nexabot\.ts$/.test(id)) return 'lib-nexabot'
          if (/src\/lib\/roboneo\.ts$/.test(id)) return 'lib-roboneo'
          if (/src\/lib\/(seavi|posbot|dirghi|universeai|muller|leonardo|framia|runninghub)\.ts$/.test(id)) return 'lib-providers'
          if (!id.includes('node_modules')) return undefined
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|zustand)/.test(id)) {
            return 'vendor-react'
          }
          if (id.includes('node_modules/lucide-react')) return 'vendor-lucide'
          return undefined
        },
      },
    },
  },
  server: {
    proxy: {
      '/catbox': {
        target: 'https://catbox.moe',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/catbox/, '/user/api.php'),
      },
      '/api': {
        target: 'http://localhost:6000',
        changeOrigin: true,
      },
    },
  },
})
