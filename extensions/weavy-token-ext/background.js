// ARKXMotion Extension — Weavy (token grab + generation relay)
const API_URL = 'https://arkxmotion-studio.win';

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
      message: 'Token berhasil di-grab & sync ke Token Manager!',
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

  if (msg.type === 'OPEN_ARKXMOTION') {
    chrome.tabs.create({ url: API_URL });
  }

  // Relay generasi: ARKXMotion page → background → tab app.weavy.ai → fetch API
  if (msg.type === 'WEAVY_RELAY') {
    handleRelay(msg.payload, sendResponse);
    return true;
  }
});

async function handleRelay(payload, sendResponse) {
  try {
    // Cari tab app.weavy.ai yang sudah login (cf_clearance aktif)
    const tabs = await chrome.tabs.query({ url: '*://app.weavy.ai/*' });
    if (!tabs.length) {
      sendResponse({ ok: false, error: 'Tab app.weavy.ai belum dibuka. Buka app.weavy.ai & login dulu, lalu generate lagi.' });
      return;
    }
    // Pastikan content script aktif di tab目标 (inject sebagai cadangan)
    const tab = tabs[0];
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'PING_RELAY' });
    } catch (e) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    }
    chrome.tabs.sendMessage(tab.id, { type: 'WEAVY_RELAY_EXEC', id: payload.id, path: payload.path, method: payload.method, authToken: payload.authToken, body: payload.body, headers: payload.headers }, (res) => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message || 'Gagal menghubungi tab Weavy' });
        return;
      }
      sendResponse(res || { ok: false, error: 'Relay tidak merespons' });
    });
  } catch (err) {
    sendResponse({ ok: false, error: (err && err.message) || 'Relay error' });
  }
}

async function syncToken(provider, token) {
  try {
    await fetch(API_URL + '/api/sync-tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, token, source: 'extension' }),
    });
  } catch (e) {}
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' && tab.url && tab.url.includes('app.weavy.ai')) {
    chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(function () {});
  }
});
