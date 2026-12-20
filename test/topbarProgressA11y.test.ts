/**
 * SEGEL audit bar: topbar memakai target sentuh >=44px dengan label cari
 * yang terlihat di HP, dan semua bar progres (Motion, ImageToVideo,
 * GenerationIndicator) mempunyai semantik progressbar.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('topbar: tombol 44px dan label Cari ringkas di HP', () => {
  const h = baca('../src/components/layout/Header.tsx')
  assert.ok(h.includes('min-h-11 min-w-11'), 'tombol toggle sidebar minimal 44px')
  assert.ok(h.includes('flex h-11 min-w-0 flex-1'), 'tombol pencarian setinggi 44px & fleksibel di HP')
  assert.ok(h.includes('hidden flex-1 text-left sm:inline'), 'label Cari hanya >=sm agar klaster HP muat')
  assert.ok(baca('../src/components/ui/ThemeToggle.tsx').includes('h-11 w-11'), 'ThemeToggle 44px')
  assert.ok(baca('../src/components/ui/NotificationPanel.tsx').includes('h-11 w-11'), 'NotificationPanel 44px')
  assert.ok(baca('../src/components/layout/GenerationIndicator.tsx').includes('min-h-[44px]'), 'GenerationIndicator 44px')
})

test('bar progres bersemantik di semua halaman generate', () => {
  assert.ok(baca('../src/pages/Motion.tsx').includes('role="progressbar"'), 'Motion punya progressbar')
  const itv = baca('../src/pages/ImageToVideo.tsx')
  assert.ok((itv.match(/role="progressbar"/g) || []).length >= 2, 'ImageToVideo punya >=2 progressbar (generate + kompres)')
  assert.ok(baca('../src/components/layout/GenerationIndicator.tsx').includes('role="progressbar"'), 'GenerationIndicator punya progressbar')
  assert.ok(baca('../src/components/layout/Sidebar.tsx').includes('min-h-[36px] w-11'), 'toggle mini sidebar lebih besar')
})

test('quick wins responsif: komponen 44px, hapus foto ITV 40px, tabel admin min-w, teks dashboard >=10px', () => {
  const baca2 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  assert.ok(baca2('../src/components/ui/Button.tsx').includes("'h-11 px-3 text-xs sm:h-9'"), 'Button sm 44px HP / 36px desktop')
  assert.ok(baca2('../src/components/ui/Button.tsx').includes("'h-11 w-11'"), 'Button icon 44px')
  assert.ok(baca2('../src/components/ui/Input.tsx').includes('text-base sm:h-10 sm:text-sm'), 'Input 44px + 16px di HP')
  assert.ok(baca2('../src/components/ui/Select.tsx').includes('text-base sm:h-10 sm:text-sm'), 'Select 16px di HP')
  assert.ok(baca2('../src/components/layout/Sidebar.tsx').includes('min-h-11 min-w-11'), 'tombol tutup drawer 44px')
  const itv = baca2('../src/pages/ImageToVideo.tsx')
  assert.ok(!itv.includes('rounded-full w-5 h-5 bg-black/60'), 'hapus foto 20px hilang')
  assert.ok(baca2('../src/pages/AdminUsers.tsx').includes('min-w-[720px]'), 'tabel admin min-w')
  const dash = baca2('../src/pages/Dashboard.tsx')
  assert.ok(!dash.includes('text-[8.5px]') && !dash.includes('text-[9px]'), 'teks dashboard min 10px')
  assert.ok(dash.includes('online ·'), 'ringkasan status 1 baris di HP')
})

test('B1-B5: state drawer terpisah, bottom-nav HP, tabel kartu, CTA lengket ITV, xl dashboard', () => {
  const baca3 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const store = baca3('../src/stores/appStore.ts')
  assert.ok(store.includes('mobileNavOpen'), 'store punya state drawer mobile terpisah')
  assert.ok(store.includes('arkx:sidebar-mini'), 'preferensi mini desktop tersimpan')
  const app = baca3('../src/App.tsx')
  assert.ok(!app.includes('setSidebarCollapsed(mq.matches)'), 'resize tidak lagi menimpa preferensi mini')
  assert.ok(app.includes('MobileBottomNav'), 'bottom nav HP ada')
  assert.ok(baca3('../src/index.css').includes('.responsive-table'), 'CSS tabel kartu ada')
  assert.ok(baca3('../src/pages/AdminMemberOverview.tsx').includes('responsive-table'), 'Member&Saldo pakai tabel responsif')
  assert.ok(baca3('../src/pages/AdminUsers.tsx').includes('responsive-table'), 'AdminUsers pakai tabel responsif')
  assert.ok(!baca3('../src/pages/ImageToVideo.tsx').includes('bilah aksi lengket HP'), 'bilah lengket ITV dihilangkan total')
  assert.ok(baca3('../src/pages/Dashboard.tsx').includes('xl:grid-cols-4'), 'dashboard punya tingkat xl')
})

test('bilah Buat Video ITV di atas bottom-nav + Hapus Semua di Hasil', () => {
  const baca4 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const itv = baca4('../src/pages/ImageToVideo.tsx')
  assert.ok(!itv.includes('bilah aksi lengket'), 'bilah Buat Video lengket dihilangkan total dari ITV')
  assert.ok(!itv.includes('ctaTerlihat'), 'observer bilah lengket dihapus')
  const assets = baca4('../src/pages/Assets.tsx')
  assert.ok(assets.includes('Hapus Semua'), 'tombol Hapus Semua ada di Hasil')
  assert.ok(assets.includes('hapusSemuaFiltered'), 'handler hapus semua ada')
  assert.ok(assets.includes('confirmHapusSemua'), 'konfirmasi dua langkah hapus semua ada')
})

test('saldo SML benar-benar di-fetch di halaman Saldo (bukan hardcode null)', () => {
  const baca5 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const s = baca5('../src/pages/SaldoLayanan.tsx')
  assert.ok(/fetch(WalletBalance\([^)]*)?\(?[^\n]*\/api\/sml\/balance/.test(s) || s.includes("fetchWalletBalance(token, '/api/sml/balance')") || s.includes("fetch('/api/sml/balance'"), 'SaldoLayanan memanggil endpoint saldo SML')
  assert.ok(s.includes("fetchWalletBalance(token, '/api/muller/balance')"), 'SaldoLayanan memanggil endpoint saldo Muller')
  assert.ok(s.includes('sml: { amount: sml,'), 'state sml memakai hasil fetch')
  assert.ok(s.includes("cache: 'no-store'") || s.includes("fetchWalletBalance"), 'fetch SML lewat helper no-store (hindari jebakan 304)')
})

test('kartu saldo CreatePulse dihilangkan dari halaman Saldo', () => {
  const baca6 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const s = baca6('../src/pages/SaldoLayanan.tsx')
  assert.ok(!s.includes("key: 'createpulse',\n    label: 'CreatePulse'"), 'definisi kartu CreatePulse harus hilang dari SERVICES')
  assert.ok(s.includes("key: 'nexabot'"), 'kartu lain tetap ada')
})

test('audit ulang bar: search ikon-saja di HP, spacer safe-area, toast offset, desc internal tampil', () => {
  const baca7 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const h = baca7('../src/components/layout/Header.tsx')
  assert.ok(h.includes('hidden flex-1 text-left sm:inline'), 'teks Cari hanya >=sm (ikon saja di HP)')
  assert.ok(baca7('../src/App.tsx').includes('56px+env(safe-area-inset-bottom)+12px'), 'spacer bawah safe-area penuh')
  assert.ok(baca7('../src/components/ui/Toast.tsx').includes('bottom-[calc(56px+env(safe-area-inset-bottom)+16px)]'), 'toast di atas bottom-nav')
  const sb = baca7('../src/components/layout/Sidebar.tsx')
  const internal = sb.slice(sb.indexOf('return (\n          <Link'))
  assert.ok(internal.includes('item.desc'), 'menu internal kini me-render desc')
  const dash = baca7('../src/pages/Dashboard.tsx')
  assert.ok(dash.includes('belum terhubung'), 'ringkasan status HP lengkap')
})

test('sisa audit: urutan statistik HP, judul tablet lg, label portal, cap badge aktivitas', () => {
  const baca8 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const dash = baca8('../src/pages/Dashboard.tsx')
  assert.ok(dash.includes('max-lg:contents') && dash.includes('max-lg:order-2'), 'statistik naik sebelum rail di HP via order')
  assert.ok(dash.includes('max-lg:order-3'), 'rail kanan tetap terakhir di HP')
  assert.ok(baca8('../src/components/layout/Header.tsx').includes('hidden min-w-0 flex-1 lg:block'), 'judul header tampil >=lg (tidak terhimpit di tablet)')
  const portal = baca8('../src/pages/PortalDashboard.tsx')
  assert.ok(portal.includes('data-label="Periode"') && portal.includes('data-label="Status"'), 'label kolom portal lengkap')
  assert.ok(baca8('../src/components/ui/NotificationPanel.tsx').includes("localNotifs.length > 99 ? '99+'"), 'badge Aktivitas di-cap 99+')
  assert.ok(baca8('../src/components/layout/Sidebar.tsx').includes('min-h-16'), 'brand mini tidak meluber')
})

test('model Veo 3.1 ARKX Nxbot dihilangkan dari picker Image to Video', () => {
  const baca9 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const c = baca9('../src/pages/image-to-video/constants.ts')
  assert.ok(!c.includes("value: 'nb:veo_t2v'"), 'veo_t2v hilang dari daftar model')
  assert.ok(!c.includes("value: 'nb:veo_i2v'"), 'veo_i2v hilang dari daftar model')
  assert.ok(c.includes('omni_flash') || c.includes('Omni Flash'), 'model Omni tetap ada')
  assert.ok(!c.includes('nb:veo_t2v') && !c.includes('nb:veo_i2v'), 'konfigurasi durasi Veo juga dibersihkan')
})

test('audit desktop: CSS aksen pulih, token light lengkap, layout lg lega, statistik naik', () => {
  const baca10 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const css = baca10('../src/index.css')
  assert.ok(css.includes('@layer base {\n  * { border-color: var(--color-border); }'), 'reset border masuk @layer base')
  assert.ok(css.includes('background-color: var(--color-surface)'), '.panel pakai background-color (gradient hidup)')
  assert.ok(css.includes('--color-surface: #ffffff') && css.includes('--color-ring: #0080cc'), 'token light lengkap')
  assert.ok(css.includes('--gradient-neon:'), 'token ghost didefinisikan')
  const itv = baca10('../src/pages/ImageToVideo.tsx')
  assert.ok(itv.includes('lg:grid-cols-2 xl:grid-cols-3 gap-3'), 'grid form lega di lg')
  assert.ok(itv.includes('[&>*]:min-w-[64px]'), 'thumbnail input >=64px')
  assert.ok(baca10('../src/pages/Motion.tsx').includes('lg:grid-cols-[minmax(0,1fr)_320px]'), 'rail Motion lebih kecil di lg')
  const dash = baca10('../src/pages/Dashboard.tsx')
  assert.ok(dash.indexOf('STATS ROW') < dash.indexOf('MAIN GRID'), 'statistik di atas grid utama di desktop')
  assert.ok(baca10('../src/components/layout/Header.tsx').includes('sm:w-[180px] xl:w-[250px]'), 'header ringan di lg')
})

test('10/10 polish desktop: overlay viewport, chip favorit, token warna, radius portal, mini otomatis', () => {
  const baca11 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  for (const f of ['../src/pages/ImageToVideo.tsx', '../src/pages/Motion.tsx']) {
    assert.ok(baca11(f).includes('fixed inset-0 z-[80]'), `${f} overlay kompres terkunci viewport`)
  }
  const sb = baca11('../src/components/layout/Sidebar.tsx')
  assert.ok(sb.includes('Sering Dipakai') && sb.includes('flex flex-wrap gap-1.5'), 'favorit jadi chip ringkas')
  assert.ok(!sb.includes('bg-warning/10 font-semibold text-warning'), 'gaya aktif favorit tidak dobel')
  const itv = baca11('../src/pages/ImageToVideo.tsx')
  assert.ok(!/emerald-|amber-500|purple-400/.test(itv), 'paleta ImageToVideo memakai token')
  assert.ok(!/emerald-|amber-500|purple-400/.test(baca11('../src/pages/Motion.tsx')), 'paleta Motion memakai token')
  assert.ok(baca11('../src/pages/Portal.tsx').includes('rounded-[20px]'), 'radius Portal selaras 20px')
  assert.ok(baca11('../src/stores/appStore.ts').includes('window.innerWidth < 1280'), 'mini-rail otomatis di zona 1024-1279')
})

test('Muller: video kembali di Image to Video (terkelompok), motion di Motion Control', () => {
  const baca12 = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const itv = baca12('../src/pages/ImageToVideo.tsx')
  assert.ok(itv.includes("'universeai', 'muller']"), 'muller ada di I2V_PROVIDER_IDS (model video)')
  assert.ok(itv.includes('familyLabel: (m as any).familyLabel'), 'picker Muller menampilkan keluarga model')
  assert.ok(itv.includes('<ModelPicker'), 'pemilih model kartu ramah pemula dipakai')
  assert.ok(!itv.includes('🀄'), 'banner ARKX Muller di atas daftar layanan sudah dihapus')
  assert.ok(itv.includes("pid === 'muller' ? mullerCatalog.length"), 'hitungan model Muller memakai katalog dinamis')
  assert.ok(itv.includes('mullerServerReady'), 'kartu Muller siap dipakai via sesi server')
  assert.ok(baca12('../src/pages/Motion.tsx').includes("mullerKategori(m) === 'motion'"), 'Motion Control hanya model motion')
})
