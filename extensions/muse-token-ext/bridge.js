/**
 * Bridge di arkxmotion-studio.win: membaca token sesi ARKXMotion dari
 * localStorage lalu menyerahkannya ke background extension (chrome.storage).
 * Background memakainya untuk POST /api/maam/browser-capture atas nama user.
 */
(function () {
  'use strict';
  var VERSION = '1.0.0';

  function sendToken() {
    try {
      var token = localStorage.getItem('arkxmotion_token');
      if (token) {
        chrome.runtime.sendMessage({ type: 'ARKX_MUSE_APP_TOKEN', token: token });
      }
    } catch (e) { /* abaikan */ }
  }

  sendToken();
  setInterval(sendToken, 15000);

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var d = event.data;
    if (!d) return;
    if (d.type === 'ARKX_MUSE_PING') {
      window.postMessage({ type: 'ARKX_MUSE_PONG', version: VERSION }, location.origin);
      sendToken();
    }
  });
})();
