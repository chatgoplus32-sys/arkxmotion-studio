// background.js — service worker ekstensi "Muse.ai Session Cookies".
//
// Tugasnya untuk "Login via Browser": atas perintah halaman Multi-Agent
// (ARKX_MUSE_LOGIN_START dari content script), hapus semua cookie muse.ai,
// buka tab login Muse yang bersih, dan setelah login berhasil kirim header
// cookie-nya kembali ke halaman ARKX supaya halaman yang menyimpannya lewat
// API ARKX sendiri.
//
// PRIVASI: isi cookie TIDAK PERNAH ditulis ke log, TIDAK PERNAH dikirim ke
// host lain, dan TIDAK PERNAH disimpan di storage ekstensi — header hanya
// lewat di memori menuju tab ARKX. Ekstensi juga TIDAK PERNAH memegang token
// login ARKX; pemanggilan API dilakukan halaman itu sendiri.
//
// Catatan MV3: service worker bisa dihentikan Chrome sewaktu-waktu, jadi
// tidak ada setInterval polling. Penangkapan dipicu event (tabs.onUpdated,
// cookies.onChanged, tabs.onRemoved, alarms), dan state login yang sedang
// berjalan disimpan di chrome.storage.session (tahan restart worker selama
// sesi browser; fallback memori bila API tidak tersedia, mis. browser lama).

const MUSE_LOGIN_URL = 'https://muse.ai/login'
const MUSE_DOMAINS = ['muse.ai', '.muse.ai']
const CAPTURE_TIMEOUT_MS = 10 * 60 * 1000
const ALARM_NAME = 'arkx-muse-login-timeout'
const STATE_KEY = 'arkxMuseLoginCapture'

let memState = null

async function getState() {
  if (chrome.storage && chrome.storage.session) {
    const out = await chrome.storage.session.get(STATE_KEY)
    return out[STATE_KEY] || null
  }
  return memState
}

async function setState(state) {
  memState = state
  if (chrome.storage && chrome.storage.session) {
    if (state) await chrome.storage.session.set({ [STATE_KEY]: state })
    else await chrome.storage.session.remove(STATE_KEY)
  }
}

async function clearState() {
  await setState(null)
  try { await chrome.alarms.clear(ALARM_NAME) } catch (e) { /* abaikan */ }
}

function cookieUrl(c) {
  return (c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path
}

async function readMuseCookies() {
  const all = []
  for (const domain of MUSE_DOMAINS) {
    const found = await chrome.cookies.getAll({ domain })
    for (const c of found) {
      if (!all.some((x) => x.name === c.name && x.domain === c.domain)) all.push(c)
    }
  }
  return all
}

async function clearMuseCookies() {
  const cookies = await readMuseCookies()
  await Promise.all(
    cookies.map((c) => chrome.cookies.remove({ url: cookieUrl(c), name: c.name }).catch(() => {})),
  )
  return cookies.length
}

function buildCookieHeader(cookies) {
  const seen = new Set()
  const parts = []
  for (const c of cookies) {
    if (seen.has(c.name)) continue
    seen.add(c.name)
    parts.push(`${c.name}=${c.value}`)
  }
  return parts.join('; ')
}

// Cookie sesi asli bernilai panjang; flag pendek seperti persetujuan cookie
// ("true", "1") bukan bukti login — jangan jadikan pemicu capture.
function hasSessionCookies(cookies) {
  return cookies.some((c) => c.value && c.value.length >= 10)
}

function isLoginUrl(url) {
  return typeof url === 'string' && url.includes('muse.ai/login')
}

async function notifyArkx(tabId, msg) {
  if (!tabId) return
  try { await chrome.tabs.sendMessage(tabId, msg) } catch (e) { /* tab ARKX sudah tutup */ }
}

async function finishCapture(state, reason) {
  // reason: 'done' | 'cancelled' | 'timeout' | 'tab_error'
  if (reason === 'done') {
    const cookies = await readMuseCookies()
    const header = buildCookieHeader(cookies)
    await notifyArkx(state.arkxTabId, {
      type: 'ARKX_MUSE_LOGIN_DONE',
      requestId: state.requestId,
      cookies: header,
      count: cookies.length,
    })
  } else {
    await notifyArkx(state.arkxTabId, {
      type: 'ARKX_MUSE_LOGIN_FAILED',
      requestId: state.requestId,
      reason,
    })
  }
  await clearState()
  if (state.loginTabId) {
    try { await chrome.tabs.remove(state.loginTabId) } catch (e) { /* tab sudah tutup */ }
  }
}

// Dipanggil setiap ada perubahan tab / cookie: kalau login sudah selesai
// (tab keluar dari halaman login + cookie sesi ada), tangkap dan selesai.
async function maybeCapture() {
  const state = await getState()
  if (!state) return
  let tab
  try {
    tab = await chrome.tabs.get(state.loginTabId)
  } catch (e) {
    await finishCapture(state, 'cancelled')
    return
  }
  if (!tab || isLoginUrl(tab.url)) return
  const cookies = await readMuseCookies()
  if (!hasSessionCookies(cookies)) return
  await finishCapture(state, 'done')
}

async function startCapture(requestId, aliasHint, arkxTabId) {
  const existing = await getState()
  if (existing) {
    await notifyArkx(arkxTabId, {
      type: 'ARKX_MUSE_LOGIN_FAILED',
      requestId,
      reason: 'already_running',
    })
    return
  }
  await clearMuseCookies()
  let tab
  try {
    tab = await chrome.tabs.create({ url: MUSE_LOGIN_URL })
  } catch (e) {
    await notifyArkx(arkxTabId, {
      type: 'ARKX_MUSE_LOGIN_FAILED',
      requestId,
      reason: 'tab_error',
    })
    return
  }
  await setState({
    requestId,
    aliasHint: aliasHint || '',
    arkxTabId,
    loginTabId: tab.id,
    startedAt: Date.now(),
  })
  try {
    await chrome.alarms.create(ALARM_NAME, { when: Date.now() + CAPTURE_TIMEOUT_MS })
  } catch (e) { /* alarm tidak tersedia — timeout halaman tetap berjaga */ }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'ARKX_MUSE_LOGIN_START') return false
  void startCapture(msg.requestId, msg.aliasHint || '', sender.tab ? sender.tab.id : null)
  return false
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return
  void maybeCapture()
})

chrome.cookies.onChanged.addListener((change) => {
  if (!change.cookie || !MUSE_DOMAINS.some((d) => change.cookie.domain.endsWith(d))) return
  void maybeCapture()
})

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const state = await getState()
    if (state && tabId === state.loginTabId) await finishCapture(state, 'cancelled')
  })()
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM_NAME) return
  void (async () => {
    const state = await getState()
    if (state) await finishCapture(state, 'timeout')
  })()
})
