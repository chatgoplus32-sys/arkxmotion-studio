import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const LANDING = readFileSync(path.join(ROOT, 'src/pages/LandingPage.tsx'), 'utf8')
const APP = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
const INDEX_HTML = readFileSync(path.join(ROOT, 'index.html'), 'utf8')
const LOGIN = readFileSync(path.join(ROOT, 'src/pages/Login.tsx'), 'utf8')
const ROUTE_META = readFileSync(path.join(ROOT, 'src/components/seo/RouteMeta.tsx'), 'utf8')
const TERMS = readFileSync(path.join(ROOT, 'src/pages/TermsPage.tsx'), 'utf8')
const PRIVACY = readFileSync(path.join(ROOT, 'src/pages/PrivacyPage.tsx'), 'utf8')

/**
 * Prioritas #3 audit UI (landing page): guard source-level supaya perbaikan
 * tidak hilang diam-diam di commit berikutnya. Tidak ada browser di sini —
 * verifikasi visual tetap tugas James setelah deploy.
 */

// 3. Menu "Komunitas" tidak boleh aktif saat visitor sudah di FAQ/footer.
test('scroll-spy landing: tidak ada override "paling bawah" yang memaksa Komunitas aktif', () => {
  assert.ok(!LANDING.includes('palingBawah'), 'override palingBawah masih ada')
  assert.ok(!LANDING.includes("els[els.length - 1].id"), 'fallback ke item nav terakhir masih ada')
})

test('scroll-spy landing: aktif ditentukan section yang dilintasi garis baca', () => {
  assert.ok(LANDING.includes('rect.top <= garis && rect.bottom > garis'), 'logika containment garis baca tidak ditemukan')
  assert.ok(LANDING.includes("setAktif(id)"), 'aktif harus bisa kosong (tidak ada item aktif di FAQ/footer)')
})

// 4. Ikon fitur harus bermakna.
test('ikon fitur: tidak ada lagi ikon kode, kaca pembesar, atau centang-kotak', () => {
  // Virtual Try-On dulu kurung kode (</>).
  assert.ok(!LANDING.includes('M16 7l4 3-4 3M8 7L4 10l4 3M14 4l-4 16'), 'ikon kode Virtual Try-On masih ada')
  // AI Upscaler dulu kaca pembesar (search).
  assert.ok(!LANDING.includes('M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z'), 'ikon kaca pembesar AI Upscaler masih ada')
  // Watermark Remover dulu kotak + centang.
  assert.ok(!LANDING.includes('M4 4h16v16H4zM8 12l3 3 5-6'), 'ikon centang Watermark Remover masih ada')
})

test('ikon fitur: try-on pakai shirt, upscaler pakai maximize, watermark pakai eraser', () => {
  assert.ok(LANDING.includes('M20.38 3.46'), 'ikon shirt Virtual Try-On tidak ditemukan')
  assert.ok(LANDING.includes('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7 7'), 'ikon maximize AI Upscaler tidak ditemukan')
  assert.ok(LANDING.includes('m7 21-4.3-4.3'), 'ikon eraser Watermark Remover tidak ditemukan')
  // Voice Over sudah benar memakai mic (lucide) — jangan diganti kaca pembesar.
  assert.ok(LANDING.includes('M19 10v2a7 7 0 01-14 0v-2a7 7 0 0114 0zM12 19v3m-4 0h8'), 'ikon mic Voice Over hilang')
})

// 1+2. Closing CTA ada di ujung halaman (setelah FAQ), bukan di tengah.
test('closing CTA: banner "Wujudkan Ide Kreatifmu" berada setelah section FAQ', () => {
  const faqAt = LANDING.indexOf('id="faq"')
  const ctaAt = LANDING.indexOf('Wujudkan Ide Kreatifmu')
  assert.ok(faqAt > 0 && ctaAt > 0, 'section FAQ atau banner CTA tidak ditemukan')
  assert.ok(ctaAt > faqAt, 'banner CTA masih di tengah halaman, sebelum FAQ')
})

// 2. Footer lengkap: Terms/Privacy/Contact benar-benar ada (bukan tautan mati).
test('footer: ada tautan Syarat Layanan, Kebijakan Privasi, dan kontak WhatsApp', () => {
  assert.ok(LANDING.includes('to="/terms"'), 'tautan /terms tidak ada di footer')
  assert.ok(LANDING.includes('to="/privacy"'), 'tautan /privacy tidak ada di footer')
  assert.ok(LANDING.includes('Chat Admin di WhatsApp'), 'tautan kontak admin tidak ada di footer')
  assert.ok(LANDING.includes('Saluran WhatsApp ARKXMOTION STUDIO'), 'tautan saluran WhatsApp tidak ada di footer')
})

test('halaman legal: route /terms dan /privacy terdaftar dan file-nya ada', () => {
  assert.ok(existsSync(path.join(ROOT, 'src/pages/TermsPage.tsx')), 'TermsPage.tsx tidak ada')
  assert.ok(existsSync(path.join(ROOT, 'src/pages/PrivacyPage.tsx')), 'PrivacyPage.tsx tidak ada')
  assert.ok(APP.includes('path="/terms"'), 'route /terms tidak terdaftar di App.tsx')
  assert.ok(APP.includes('path="/privacy"'), 'route /privacy tidak terdaftar di App.tsx')
  assert.ok(TERMS.includes('Syarat Layanan'), 'TermsPage tidak memuat judul Syarat Layanan')
  assert.ok(PRIVACY.includes('Kebijakan Privasi'), 'PrivacyPage tidak memuat judul Kebijakan Privasi')
  assert.ok(ROUTE_META.includes("'/terms'"), 'meta /terms tidak ada di RouteMeta')
  assert.ok(ROUTE_META.includes("'/privacy'"), 'meta /privacy tidak ada di RouteMeta')
})

// 7. Tautan WhatsApp tampil sebagai label, bukan URL mentah.
test('saluran WhatsApp: URL mentah tidak lagi tampil sebagai teks tautan', () => {
  const occurrences = LANDING.split('whatsapp.com/channel/0029Vb9HqCB3wtb4NTdsId1U').length - 1
  assert.equal(occurrences, 1, `URL mentah saluran muncul ${occurrences}x — harus tepat 1x (di konstanta WA_COMMUNITY_URL)`)
  assert.ok(LANDING.includes('Saluran WhatsApp ARKXMOTION STUDIO'), 'label tautan saluran tidak ditemukan')
})

// 7. Tombol Chat Admin menghilang saat footer terlihat.
test('FAB WhatsApp: disembunyikan saat footer terlihat', () => {
  assert.ok(LANDING.includes('id="site-footer"'), 'footer tidak punya id site-footer')
  assert.ok(LANDING.includes('footerVisible'), 'state footerVisible tidak ditemukan')
  assert.ok(LANDING.includes('showWaFab && !footerVisible'), 'FAB tidak memeriksa footerVisible')
})

// Sisa temuan mobile: FAB menutupi tombol CTA penutup (full-width di HP)
// dan tepi kartu saat menggulir — sembunyikan juga saat CTA terlihat dan
// selama visitor aktif menggulir.
test('FAB WhatsApp: disembunyikan saat closing CTA terlihat', () => {
  assert.ok(LANDING.includes('id="closing-cta"'), 'closing CTA tidak punya id closing-cta')
  assert.ok(LANDING.includes('ctaVisible'), 'state ctaVisible tidak ditemukan')
  assert.ok(LANDING.includes('!ctaVisible'), 'FAB tidak memeriksa ctaVisible')
  assert.ok(LANDING.includes("getElementById('closing-cta')"), 'observer tidak mengamati closing CTA')
})

test('FAB WhatsApp: disembunyikan selama visitor aktif menggulir', () => {
  assert.ok(LANDING.includes('scrolling'), 'state scrolling tidak ditemukan')
  assert.ok(LANDING.includes('!scrolling'), 'FAB tidak memeriksa scrolling')
  assert.ok(LANDING.includes('setTimeout(() => setScrolling(false), 700)'), 'debounce tampil lagi setelah guliran berhenti tidak ditemukan')
})

// 5. Angka provider konsisten dan dihitung dari PROVIDER_CONFIGS (24).
test('jumlah provider: tidak ada lagi angka basi "20 provider" / "8 provider"', () => {
  assert.ok(!INDEX_HTML.includes('20 provider'), 'index.html masih menyebut 20 provider')
  assert.ok(!ROUTE_META.includes('20 provider'), 'RouteMeta masih menyebut 20 provider')
  assert.ok(!LOGIN.includes('8 provider'), 'Login masih menyebut 8 provider')
  assert.ok(ROUTE_META.includes('PROVIDER_COUNT'), 'RouteMeta harus memakai PROVIDER_COUNT')
  assert.ok(LOGIN.includes('PROVIDER_COUNT'), 'Login harus memakai PROVIDER_COUNT')
})

// 6. Hero image di-preload (LCP).
test('hero image: index.html memuat preload dengan srcset yang sama seperti LandingPage', () => {
  assert.ok(INDEX_HTML.includes('rel="preload"'), 'preload hero tidak ada di index.html')
  assert.ok(INDEX_HTML.includes('hero-fantasy-480.webp 480w'), 'preload hero tidak memuat srcset 480w')
  assert.ok(INDEX_HTML.includes('hero-fantasy.webp 1024w'), 'preload hero tidak memuat srcset 1024w')
})

// 1. Grid statistik komunitas menyesuaikan jumlah kartu (tidak ada kolom kosong).
test('komunitas: grid statistik adaptif terhadap jumlah kartu', () => {
  assert.ok(LANDING.includes('communityStats'), 'communityStats tidak ditemukan')
  assert.ok(LANDING.includes("communityStats.length >= 4 ? 'lg:grid-cols-4'"), 'grid komunitas tidak adaptif')
})
