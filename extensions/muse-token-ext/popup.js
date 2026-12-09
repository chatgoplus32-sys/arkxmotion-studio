const MUSE_URL = "https://muse.ai";
const DOMAINS = ["muse.ai", ".muse.ai"];

const $ = (id) => document.getElementById(id);
const statusEl = $("status"), listEl = $("list"), listWrap = $("list-wrap"),
  countEl = $("count"), outputEl = $("output"), copiedEl = $("copied");

let cookies = [];

function fmtExpiry(c) {
  if (c.session) return "sesi";
  if (!c.expirationDate) return "-";
  return new Date(c.expirationDate * 1000).toLocaleString("id-ID");
}
function showCopied() {
  copiedEl.hidden = false;
  setTimeout(() => { copiedEl.hidden = true; }, 1500);
}
async function copyText(text) {
  await navigator.clipboard.writeText(text);
  showCopied();
}
function toHeader(list) {
  return list.map((c) => `${c.name}=${c.value}`).join("; ");
}
function toNetscape(list) {
  const lines = ["# Netscape HTTP Cookie File", "# Diekspor dari muse.ai — JANGAN DIBAGIKAN", ""];
  for (const c of list) {
    const domain = c.domain.startsWith(".") ? c.domain : c.domain;
    const flag = domain.startsWith(".") ? "TRUE" : "FALSE";
    const exp = c.session ? "0" : String(Math.floor(c.expirationDate || 0));
    lines.push([domain, flag, c.path, c.secure ? "TRUE" : "FALSE", exp, c.name, c.value].join("\t"));
  }
  return lines.join("\n");
}
function toJson(list) {
  return JSON.stringify(list.map((c) => ({
    name: c.name, value: c.value, domain: c.domain, path: c.path,
    secure: c.secure, httpOnly: c.httpOnly, session: c.session,
    expirationDate: c.expirationDate || null, sameSite: c.sameSite || null,
  })), null, 2);
}
function download(filename, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function load() {
  statusEl.className = "status loading";
  statusEl.textContent = "Memeriksa login muse.ai…";
  outputEl.value = "";
  try {
    const all = [];
    for (const domain of DOMAINS) {
      const found = await chrome.cookies.getAll({ domain });
      for (const c of found) if (!all.some((x) => x.name === c.name && x.domain === c.domain)) all.push(c);
    }
    cookies = all.sort((a, b) => a.name.localeCompare(b.name));
    countEl.textContent = String(cookies.length);
    if (!cookies.length) {
      statusEl.className = "status out";
      statusEl.textContent = "Belum login di muse.ai — buka muse.ai dulu, login, lalu klik Muat ulang.";
      listWrap.hidden = true;
      return;
    }
    statusEl.className = "status ok";
    statusEl.textContent = `Login terdeteksi — ${cookies.length} cookie muse.ai di browser ini.`;
    listWrap.hidden = false;
    listEl.innerHTML = "";
    for (const c of cookies) {
      const li = document.createElement("li");
      const val = c.httpOnly ? "••••••••" : (c.value.length > 24 ? c.value.slice(0, 24) + "…" : c.value);
      li.innerHTML = `<b></b> <span class="meta"></span><br><code></code> <span class="exp"></span>`;
      li.querySelector("b").textContent = c.name;
      li.querySelector(".meta").textContent = `${c.domain} · ${c.httpOnly ? "httpOnly" : "bisa dibaca JS"}`;
      li.querySelector("code").textContent = val;
      li.querySelector(".exp").textContent = `· kedaluwarsa: ${fmtExpiry(c)}`;
      listEl.appendChild(li);
    }
  } catch (e) {
    statusEl.className = "status out";
    statusEl.textContent = "Gagal membaca cookie: " + (e && e.message ? e.message : e);
  }
}

$("refresh").addEventListener("click", load);
$("open-muse").addEventListener("click", () => chrome.tabs.create({ url: MUSE_URL }));
$("copy-header").addEventListener("click", async () => {
  if (!cookies.length) return;
  const t = toHeader(cookies);
  outputEl.value = t;
  await copyText(t);
});
$("copy-json").addEventListener("click", async () => {
  if (!cookies.length) return;
  const t = toJson(cookies);
  outputEl.value = t;
  await copyText(t);
});
$("copy-netscape").addEventListener("click", async () => {
  if (!cookies.length) return;
  const t = toNetscape(cookies);
  outputEl.value = t;
  await copyText(t);
});
$("download-txt").addEventListener("click", () => { if (cookies.length) download("muse-ai-cookies.txt", toNetscape(cookies)); });
$("download-json").addEventListener("click", () => { if (cookies.length) download("muse-ai-cookies.json", toJson(cookies)); });

load();
