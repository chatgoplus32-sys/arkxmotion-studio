/**
 * Chunk error interceptor — catches failed dynamic imports at the
 * network level and triggers a single cache-bust reload.
 *
 * This runs BEFORE React renders, so it catches errors that would
 * otherwise crash the entire app before ErrorBoundary can handle them.
 */

let reloaded = false

export function initChunkErrorInterceptor() {
  // Halaman stabil 15 detik tanpa error chunk -> reset hitungan reload,
  // supaya kegagalan lama tidak menghukum sesi ini selamanya.
  setTimeout(() => {
    try { sessionStorage.removeItem('arkx.chunk-interceptor') } catch { /* abaikan */ }
  }, 15_000)

  // Intercept failed script loads (dynamic imports)
  window.addEventListener('error', (event) => {
    // Only handle script loading errors
    const target = event.target as HTMLScriptElement
    // Hanya script same-origin (chunk aplikasi). Script pihak ketiga
    // (analytics/ads) yang gagal TIDAK boleh me-reload halaman.
    if (target && target.tagName === 'SCRIPT' && target.src && target.src.startsWith(location.origin)) {
      console.warn('[ChunkInterceptor] Script load failed:', target.src)
      triggerReload()
    }
  }, true) // Use capture phase to catch before React

  // Also intercept unhandled promise rejections from dynamic imports
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    const msg = String(reason?.message || reason || '')
    if (/Failed to fetch.*imported module|ChunkLoadError|Loading chunk|dynamically imported module|Unexpected end of input|Unexpected token '<'|Importing a module script failed|Invalid or unexpected token/i.test(msg)) {
      console.warn('[ChunkInterceptor] Chunk load rejection:', msg)
      event.preventDefault() // Prevent default unhandled rejection
      triggerReload()
    }
  })
}

function triggerReload() {
  if (reloaded) return // Prevent infinite loop
  reloaded = true

  // Check if we've already tried reloading in this session
  const key = 'arkx.chunk-interceptor'
  const count = parseInt(sessionStorage.getItem(key) || '0', 10)
  sessionStorage.setItem(key, String(count + 1))

  if (count < 1) {
    // First failure: simple reload
    console.warn('[ChunkInterceptor] First failure, reloading page...')
    setTimeout(() => location.reload(), 200)
  } else if (count < 2) {
    // Second failure: cache-bust reload
    console.warn('[ChunkInterceptor] Second failure, cache-bust reload...')
    const url = new URL(location.href)
    url.searchParams.set('_cb', String(Date.now()))
    setTimeout(() => location.replace(url.toString()), 200)
  } else {
    // Sudah 2x reload di sesi ini dan chunk tetap gagal: berhenti.
    // Tanpa batas ini halaman reload ?_cb= terus-menerus (loop ~5 detik
    // teramati di produksi 2026-12-17) dan pengunjung tidak bisa klik apa pun.
    console.warn('[ChunkInterceptor] Reload limit reached, not reloading again.')
  }
}
