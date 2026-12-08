/**
 * Background Muse Login Capture.
 * - Menyimpan token sesi ARKXMotion dari bridge (arkxmotion-studio.win).
 * - Saat content script muse.ai/meta.ai melaporkan sesi login (POST
 *   /api/auth/check -> {"ok":true}), mengambil semua cookie yang berlaku
 *   untuk muse.ai/meta.ai (termasuk HttpOnly, via chrome.cookies) lalu
 *   POST ke /api/maam/browser-capture — server mendaftarkan akunnya.
 * - Popup bisa memicu pengambilan manual ("Ambil Sesi Sekarang") untuk
 *   akun yang sesinya sudah terlanjur login sebelum extension terpasang.
 */
'use strict';

var API_BASE = 'https://arkxmotion-studio.win';
var DOMAINS = ['muse.ai', '.muse.ai', 'meta.ai', '.meta.ai'];
var URLS = ['https://muse.ai/', 'https://www.muse.ai/', 'https://meta.ai/', 'https://www.meta.ai/'];
var SESSION_NAME_RE = /sess|auth|token|sid|session/i;

async function gatherCookies() {
  var seen = new Map();
  function add(list) {
    for (var j = 0; j < list.length; j++) {
      var c = list[j];
      var key = c.name + '|' + c.domain + '|' + (c.path || '/');
      if (!seen.has(key)) seen.set(key, c);
    }
  }
  for (var i = 0; i < DOMAINS.length; i++) {
    try { add(await chrome.cookies.getAll({ domain: DOMAINS[i] })); } catch (e) { /* abaikan */ }
  }
  for (var u = 0; u < URLS.length; u++) {
    try { add(await chrome.cookies.getAll({ url: URLS[u] })); } catch (e) { /* abaikan */ }
  }
  return Array.from(seen.values());
}

function looksLikeSession(cookies) {
  return cookies.some(function (c) {
    return SESSION_NAME_RE.test(c.name) || String(c.value || '').length >= 32;
  });
}

async function captureSession(hint, manual) {
  var stored = await chrome.storage.local.get(['arkxToken']);
  var token = stored && stored.arkxToken;
  if (!token) {
    await chrome.storage.local.set({
      museLastCapture: { at: Date.now(), ok: false, error: 'Buka ARKXMotion dulu agar extension terhubung' },
    });
    return;
  }
  var jar = await gatherCookies();
  var cookies = jar.map(function (c) { return c.name + '=' + c.value; }).join('; ');
  if (!cookies || cookies.indexOf('=') === -1) {
    await chrome.storage.local.set({
      museLastCapture: { at: Date.now(), ok: false, error: 'Tidak ada cookie Muse/Meta ditemukan — sudah login?' },
    });
    return;
  }
  if (manual && !looksLikeSession(jar)) {
    await chrome.storage.local.set({
      museLastCapture: { at: Date.now(), ok: false, error: 'Sesi login belum terdeteksi — login dulu di tab Muse' },
    });
    return;
  }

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
    captureSession(msg.hint || '', false)
      .then(function () { sendResponse({ ok: true }); })
      .catch(function (e) {
        chrome.storage.local.set({
          museLastCapture: { at: Date.now(), ok: false, error: String((e && e.message) || e) },
        });
        sendResponse({ ok: false });
      });
    return true; // async response
  }

  if (msg.type === 'MUSE_CAPTURE_NOW') {
    captureSession('', true)
      .then(function () { sendResponse({ ok: true }); })
      .catch(function (e) { sendResponse({ ok: false, error: String((e && e.message) || e) }); });
    return true;
  }

  return undefined;
});
