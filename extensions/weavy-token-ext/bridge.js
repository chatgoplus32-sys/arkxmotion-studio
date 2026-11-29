/**
 * Bridge content script on arkxmotion-studio.win.
 * Page (weavy.ts) posts ARKX_WEAVY_RELAY with a payload → bridge forwards to
 * background via chrome.runtime.sendMessage → background routes to Weavy tab
 * content script → result posted back to page via window.postMessage.
 */
(function () {
  'use strict';
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.type !== 'ARKX_WEAVY_RELAY' || !d.id) return;
    chrome.runtime.sendMessage({ type: 'WEAVY_RELAY', id: d.id, payload: d.payload }, function (res) {
      window.postMessage({ type: 'ARKX_WEAVY_RELAY_RESULT', id: d.id, result: res || { ok: false, error: 'No response from extension' } }, '*');
    });
  });
})();
