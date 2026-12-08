'use strict';

chrome.storage.local.get(['museLastCapture'], function (res) {
  var el = document.getElementById('status');
  var last = res && res.museLastCapture;
  if (!last) {
    el.textContent = 'Belum ada capture. Buka ARKXMotion (tab Multi-Agent), lalu login di Muse.';
    return;
  }
  if (last.ok) {
    el.textContent = 'Terakhir ' + new Date(last.at).toLocaleTimeString('id-ID') +
      ' — akun Muse ' + (last.created ? 'terdaftar' : 'sudah ada') +
      ' (ID ' + last.accountId + ').';
  } else {
    el.textContent = 'Capture terakhir gagal: ' + (last.error || 'tidak diketahui');
  }
});

document.getElementById('open-login').addEventListener('click', function () {
  chrome.tabs.create({ url: 'https://muse.ai/login' });
});

document.getElementById('capture-now').addEventListener('click', function () {
  var el = document.getElementById('status');
  el.textContent = 'Mengambil sesi…';
  chrome.runtime.sendMessage({ type: 'MUSE_CAPTURE_NOW' }, function () {
    chrome.storage.local.get(['museLastCapture'], function (res) {
      var last = res && res.museLastCapture;
      if (last && last.ok) {
        el.textContent = 'Berhasil — akun Muse ' + (last.created ? 'terdaftar' : 'sudah ada') +
          ' (ID ' + last.accountId + '). Buka Multi-Agent untuk melihatnya.';
      } else {
        el.textContent = 'Gagal: ' + ((last && last.error) || 'tidak diketahui') +
          '. Pastikan sudah login di tab Muse dan ARKXMotion pernah dibuka.';
      }
    });
  });
});
