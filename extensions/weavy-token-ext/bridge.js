/**
 * Bridge content script on arkxmotion-studio.win.
 * Menjembatani postMessage dari page ke background ekstensi, dan memberi
 * jawaban PONG supaya page bisa deteksi ekstensi terpasang dalam <2 detik.
 */
(function () {
  'use strict';
  var VERSION = '1.4.0';
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var d = event.data;
    if (!d) return;

    // Deteksi cepat: ekstensi aktif atau tidak
    if (d.type === 'ARKX_WEAVY_PING') {
      window.postMessage({ type: 'ARKX_WEAVY_PONG', version: VERSION }, location.origin);
      return;
    }

    if (d.type === 'ARKX_WEAVY_RELAY' && d.id) {
      chrome.runtime.sendMessage({ type: 'WEAVY_RELAY', id: d.id, payload: d.payload }, function (res) {
        window.postMessage({
          type: 'ARKX_WEAVY_RELAY_RESULT',
          id: d.id,
          result: res || { ok: false, error: 'Ekstensi tidak merespons' }
        }, location.origin);
      });
    }
  });
})();
