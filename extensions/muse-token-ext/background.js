/**
 * Background Muse Login Capture.
 * - Menyimpan token sesi ARKXMotion dari bridge (arkxmotion-studio.win).
 * - Saat content script muse.ai/meta.ai melaporkan sesi login, mengambil
 *   semua cookie muse.ai/meta.ai (termasuk HttpOnly) lalu POST ke
 *   /api/maam/browser-capture — server mendaftarkan akunnya otomatis.
 */
'use strict';

var API_BASE = 'https://arkxmotion-studio.win';
var DOMAINS = ['muse.ai', '.muse.ai', 'meta.ai', '.meta.ai'];

async function gatherCookies() {
  var seen = new Map();
  for (var i = 0; i < DOMAINS.length; i++) {
    var list = await chrome.cookies.getAll({ domain: DOMAINS[i] });
    for (var j = 0; j < list.length; j++) {
      var c = list[j];
      var key = c.name + '|' + c.domain + '|' + (c.path || '/');
      if (!seen.has(key)) seen.set(key, c.name + '=' + c.value);
    }
  }
  return Array.from(seen.values()).join('; ');
}

async function captureSession(hint) {
  var stored = await chrome.storage.local.get(['arkxToken']);
  var token = stored && stored.arkxToken;
  if (!token) {
    await chrome.storage.local.set({
      museLastCapture: { at: Date.now(), ok: false, error: 'Buka ARKXMotion dulu agar extension terhubung' },
    });
    return;
  }
  var cookies = await gatherCookies();
  if (!cookies || cookies.indexOf('=') === -1) return;

  var body = { provider: 'muse', cookies: cookies };
  if (hint) body.aliasHint = String(hint).slice(0, 80);

  var res = await fetch(API_BASE + '/api/maam/browser-capture', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(body),
  });
  var data = await res.json().catch(function () { return {}; });
  await chrome.storage.local.set({
    museLastCapture: {
      at: Date.now(),
      ok: res.ok,
      status: res.status,
      created: data.created,
      accountId: data.accountId,
      error: res.ok ? '' : (data.error || 'HTTP ' + res.status),
    },
  });
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return undefined;

  if (msg.type === 'ARKX_MUSE_APP_TOKEN' && msg.token) {
    chrome.storage.local.set({ arkxToken: msg.token });
    return undefined;
  }

  if (msg.type === 'MUSE_SESSION_OK') {
    captureSession(msg.hint || '')
      .then(function () { sendResponse({ ok: true }); })
      .catch(function (e) {
        chrome.storage.local.set({
          museLastCapture: { at: Date.now(), ok: false, error: String((e && e.message) || e) },
        });
        sendResponse({ ok: false });
      });
    return true; // async response
  }

  return undefined;
});
