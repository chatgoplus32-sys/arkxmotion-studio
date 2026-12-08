/**
 * Content script di muse.ai / meta.ai.
 * Deteksi login mengikuti MAAM asli (`protocol_muse.rs::auth_check`):
 * POST /api/auth/check dengan body {} — sesi valid HANYA bila JSON
 * respons berisi `"ok": true`. HTTP 200 saja BUKAN tanda login
 * (endpoint menjawab 200 dengan ok:false saat belum login), dan
 * deteksi lama yang mengandalkan status HTTP tidak pernah capture
 * setelah pengguna benar-benar login.
 */
(function () {
  'use strict';
  var wasOk = false;
  var busy = false;

  async function check() {
    if (busy) return;
    busy = true;
    try {
      var res = await fetch('/api/auth/check', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
      });
      var data = null;
      try { data = await res.json(); } catch (e) { /* body bukan JSON */ }
      var ok = Boolean(data && data.ok === true);
      var hint = '';
      if (ok && data) {
        hint = String(data.email || data.name || (data.user && (data.user.email || data.user.name)) || '');
      }
      if (ok && !wasOk) {
        chrome.runtime.sendMessage({ type: 'MUSE_SESSION_OK', hint: hint });
      }
      wasOk = ok;
    } catch (e) { /* jaringan sesaat — coba lagi pada interval berikut */ }
    busy = false;
  }

  check();
  setInterval(check, 3000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) check();
  });
  window.addEventListener('popstate', check);
})();
