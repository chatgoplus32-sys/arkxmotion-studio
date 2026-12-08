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
