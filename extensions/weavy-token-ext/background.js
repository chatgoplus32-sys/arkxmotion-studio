// ARKXMotion Extension — Weavy (token grab + direct API relay)
//
// Background service worker punya host_permissions untuk api.weavy.ai, sehingga:
//  - CORS TIDAK berlaku (extension origin ≠ page origin, tapi diizinkan via host_permissions)
//  - Request keluar dari IP residential member → tidak kena Cloudflare WAF datacenter block
//
// Hasilnya generate bisa LANGSUNG dari halaman ARKXMotion tanpa perlu tab
// app.weavy.ai dibuka. Tab dipakai hanya sebagai fallback kalau background
// kena Cloudflare challenge.

const API_URL = 'https://arkxmotion-studio.win';
const WEAVY_API = 'https://api.weavy.ai/api';
const FIREBASE_KEY = 'AIzaSyC-qLy3TFyXMogJPfMkZJ9H_q46hEu1sxI';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'TOKEN_GRABBED' && msg.provider === 'weavy') {
    chrome.storage.local.set({
      arkx_weavy: { token: msg.token, timestamp: Date.now(), url: sender.tab?.url || '' }
    });
    syncToken('weavy', msg.token);
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
    chrome.notifications?.create({
      type: 'basic', iconUrl: 'icon.png',
      title: 'ARKXMotion — Weavy',
      message: 'Token berhasil di-grab & sync. Generate sekarang bisa langsung!',
    });
  }

  if (msg.type === 'TOKEN_ERROR' && msg.provider === 'weavy') {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  }

  if (msg.type === 'GET_TOKEN') {
    chrome.storage.local.get('arkx_weavy', (data) => sendResponse(data.arkx_weavy || null));
    return true;
  }

  if (msg.type === 'OPEN_ARKXMOTION') chrome.tabs.create({ url: API_URL });

  // Relay: page ARKXMotion → background → fetch LANGSUNG ke api.weavy.ai
  if (msg.type === 'WEAVY_RELAY') {
    handleRelay(msg.payload).then(sendResponse).catch((err) => {
      sendResponse({ ok: false, error: (err && err.message) || 'Relay error' });
    });
    return true;
  }
});

async function refreshToken(refreshToken) {
  try {
    const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refreshToken),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return null;
    const d = await r.json().catch(() => ({}));
    return d.id_token || null;
  } catch (e) { return null; }
}

async function resolveAccessToken(token) {
  if (!token) return null;
  const isJwt = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.trim());
  if (isJwt) return token.trim();
  return refreshToken(token.trim());
}

/** Fetch LANGSUNG dari background (host_permissions → CORS bypass, IP residential). */
async function fetchDirect(accessToken, opts) {
  const h = Object.assign({
    Authorization: 'Bearer ' + accessToken,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Origin: 'https://app.weavy.ai',
    Referer: 'https://app.weavy.ai/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  }, opts.headers || {});
  if (opts.body !== undefined && typeof opts.body === 'object') h['Content-Type'] = 'application/json';
  const init = {
    method: opts.method || 'GET',
    headers: h,
    signal: AbortSignal.timeout(opts.timeoutMs || 60000),
    credentials: 'include',
  };
  if (opts.body !== undefined) init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  const r = await fetch(WEAVY_API + opts.path, init);
  const text = await r.text();
  // Cloudflare challenge / block page = bukan JSON → anggap gagal
  const isHtml = /^\s*<(!doctype|html)/i.test(text);
  if (isHtml) return { ok: false, status: r.status, error: 'Cloudflare challenge dari Weavy — coba lagi beberapa saat' };
  let data;
  try { data = JSON.parse(text); } catch (e) { data = text; }
  if (!r.ok) {
    return { ok: false, status: r.status, error: (data && data.error) || (typeof data === 'string' ? data.slice(0, 200) : 'HTTP ' + r.status), data };
  }
  return { ok: true, status: r.status, data };
}

/** Fallback: relay lewat content script di tab app.weavy.ai (sudah punya cf_clearance). */
async function fetchViaTab(payload, accessToken) {
  const tabs = await chrome.tabs.query({ url: '*://app.weavy.ai/*' });
  if (!tabs.length) return { ok: false, error: 'Background kena Cloudflare challenge & tidak ada tab app.weavy.ai untuk fallback. Buka app.weavy.ai lalu login.' };
  const tab = tabs[0];
  try { await chrome.tabs.sendMessage(tab.id, { type: 'PING_RELAY' }); }
  catch (e) { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }); }
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id, {
      type: 'WEAVY_RELAY_EXEC', id: payload.id, path: payload.path,
      method: payload.method, authToken: payload.authToken, body: payload.body, headers: payload.headers,
    }, (res) => {
      if (chrome.runtime.lastError) { resolve({ ok: false, error: chrome.runtime.lastError.message }); return; }
      resolve(res || { ok: false, error: 'Tab relay tidak merespons' });
    });
  });
}

async function handleRelay(payload) {
  const access = await resolveAccessToken(payload.authToken);
  if (!access) return { ok: false, error: 'Token Weavy expired — buka app.weavy.ai lalu grab token baru lewat ekstensi' };
  const opts = { path: payload.path, method: payload.method, body: payload.body, headers: payload.headers, timeoutMs: payload.timeoutMs };
  console.log('[weavy-relay]', opts.method || 'GET', opts.path, 'timeout', opts.timeoutMs || 'default');
  // 1) Coba LANGSUNG dari background (cepat, tanpa tab)
  let res = await fetchDirect(access, opts);
  if (res.ok) return res;
  // 2) Fallback lewat tab Weavy kalau background kena challenge
  const viaTab = await fetchViaTab(payload, access);
  if (viaTab.ok) return viaTab;
  return { ok: false, status: res.status, error: res.error + ' · fallback: ' + (viaTab.error || 'gagal') };
}

async function syncToken(provider, token) {
  try {
    await fetch(API_URL + '/api/sync-tokens', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, token, source: 'extension' }),
    });
  } catch (e) {}
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' && tab.url && tab.url.includes('app.weavy.ai')) {
    chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(function () {});
  }
});
