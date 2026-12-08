/**
 * Content script di muse.ai / meta.ai.
 * Memantau status login via /api/auth/check (endpoint yang sama dengan
 * adapter server). Begitu sesi terdeteksi login, background diminta
 * mengambil cookie (termasuk HttpOnly, via chrome.cookies) dan
 * mendaftarkan akunnya ke Multi Agent Manager.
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
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      var ok = res.ok;
      var hint = '';
      if (ok) {
        try {
          var data = await res.json();
          hint = String((data && (data.email || data.name || (data.user && data.user.email))) || '');
        } catch (e) { /* body bukan JSON — tetap anggap login dari status */ }
      }
      if (ok && !wasOk) {
        chrome.runtime.sendMessage({ type: 'MUSE_SESSION_OK', hint: hint });
      }
      wasOk = ok;
    } catch (e) { /* jaringan sesaat — coba lagi pada interval berikut */ }
    busy = false;
  }

  check();
  setInterval(check, 4000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) check();
  });
})();
