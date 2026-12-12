# ARKX AUTO Studio (bundle statis)

Aplikasi ini **bukan** bagian dari aplikasi React utama. Source proyeknya
dibangun di luar repo ini, lalu hasilnya (bundle jadi) disalin ke folder ini:

- `index.html` — shell aplikasi + shim URL relay (`/api/public/studio-ai/...`
  menggantikan panggilan langsung ke Gemini) dan auth token dari origin yang sama.
- `assets/` — JS/CSS ber-hash + logo.
- `sw.js` — service worker PWA (shell network-first). **Setiap mengganti
  bundle, naikkan `VERSION`** di sw.js agar pengguna tidak terjebak cache lama.
- `manifest.json`, `icons/` — metadata PWA.

## Cara memperbarui

1. Build aplikasi Studio dari proyek aslinya.
2. Salin `index.html` + `assets/` hasil build ke folder ini (hapus berkas
   bundle lama yang tidak lagi dirujuk index.html).
3. Naikkan `VERSION` di `sw.js` (mis. v5 → v6).
4. Commit bundle baru, push ke `main`, verifikasi `/studio/` di production.

Relay AI-nya ada di repo ini: `server/routes/studioAi.ts` + `server/lib/studioAi.ts`
(kunci Gemini server, gerbang Pro/Unlimited, batas harian, fallback model).
Halaman React `/generate/video-edit` hanya mengalihkan ke `/studio/`.
