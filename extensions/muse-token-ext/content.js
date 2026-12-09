// content.js — jembatan antara halaman ARKX Multi-Agent dan service worker.
//
// Halaman tidak bisa berbicara langsung dengan background service worker,
// dan background tidak bisa memanggil API ARKX (token login ARKX hanya ada
// di halaman). Jadi content script ini hanya meneruskan pesan:
//
//   halaman --(window.postMessage)--> content script --(chrome.runtime)-->
//   background, dan sebaliknya untuk hasil capture.
//
// Isi cookie HANYA lewat sebagai pesan; tidak disimpan, tidak di-log.
(function () {
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin) return
    const data = e.data
    if (!data || typeof data !== 'object') return
    if (data.type === 'ARKX_MUSE_PING') {
      window.postMessage({ type: 'ARKX_MUSE_PONG' }, window.location.origin)
      return
    }
    if (data.type === 'ARKX_MUSE_LOGIN_START') {
      chrome.runtime.sendMessage({
        type: 'ARKX_MUSE_LOGIN_START',
        requestId: data.requestId,
        aliasHint: data.aliasHint || '',
      })
    }
  })

  chrome.runtime.onMessage.addListener((msg) => {
    if (
      msg &&
      (msg.type === 'ARKX_MUSE_LOGIN_DONE' || msg.type === 'ARKX_MUSE_LOGIN_FAILED')
    ) {
      window.postMessage(msg, window.location.origin)
    }
  })
})()
