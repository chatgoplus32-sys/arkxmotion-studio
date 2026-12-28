// ─── Regresi tampilan ARKX AUTO Studio rusak (28 Des 2026) ───
// Screenshot pengguna: /studio/ latar putih, logo raksasa, panel
// "ARKX AUTO — Diagnostik" terbuka kosong. Akar masalah: conf nginx LIVE
// basi (tidak ikut ter-deploy) melayani dist/studio statis dari disk
// dengan CSP utama, sehingga <style> + skrip inline studio terblokir dan
// gerbang Pro Node terlewati (curl tanpa login 200). Conf repo sudah
// benar; yang hilang adalah sinkronisasinya saat deploy.
//
// Test ini mengunci: (1) deploy me-merge blok Studio bertanda dari conf
// repo ke vhost live (BUKAN salin-utuh: conf repo menunjuk berkas TLS
// yang tidak ada di VPS, vhost live punya quic/http2/snippet/location
// tambahan yang tidak boleh ditimpa) dengan backup + nginx -t + reload,
// idempoten, dan memulihkan conf lama bila gagal;
// (2) panel diagnostik tertutup tanpa bergantung CSS halaman dan
// handler Log/Muat/Tutup mengisi + menampilkan/menyembunyikan panel;
// (3) versi cache service worker naik supaya shell lama terbuang.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const baca = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('panel diagnostik tertutup tanpa CSS halaman, Log/Muat/Tutup berfungsi', () => {
  const html = baca('public/studio/index.html')
  const panel = html.match(/id="amdiagPanel"[^>]*style="([^"]*)"/)
  assert.ok(panel, 'panel diagnostik ada')
  // Inline display:none, BUKAN flex: [hidden] dari <style> halaman bisa
  // terblokir CSP, panel kosong tidak boleh menutupi halaman.
  assert.match(panel[1], /display:none/)
  assert.doesNotMatch(panel[1], /display:flex/)
  // Klik Log mengisi laporan (dengan fallback bila report() melempar)
  // lalu menampilkan panel; Tutup menyembunyikan lagi; Muat mengisi ulang.
  assert.match(html, /function isi\(\)\{try\{txt\.value=report\(\)/)
  assert.match(html, /panel\.hidden=false;panel\.style\.display="flex"/)
  assert.match(html, /panel\.hidden=true;panel\.style\.display="none"/)
  assert.match(html, /amdiagRefresh"\)\.addEventListener\("click",isi\)/)
  // Teks laporan kontras di atas latar panel.
  assert.match(html, /id="amdiagText"[^>]*color:#DCE6F5/)
})

test('service worker versi cache naik dari v5 (shell rusak lama terbuang)', () => {
  const sw = baca('public/studio/sw.js')
  const versi = sw.match(/const VERSION = 'v(\d+)'/)
  assert.ok(versi && Number(versi[1]) >= 6, `VERSION sw.js harus >= v6, dapat ${versi?.[0]}`)
})

test('deploy fungsional: blok Studio di-merge ke vhost live, TLS/location lain utuh, idempoten, rusak dipulihkan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-nginx-sync-'))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd, encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    }).trim()
  // Conf repo: jalur TLS yang TIDAK ada di VPS di luar blok bertanda —
  // tidak boleh ikut tersalin ke vhost live (itulah yang menggagalkan
  // sinkronisasi salin-utuh 28 Des 2026).
  const confRepo = (isiBlok: string) => [
    'server {',
    '    listen 443 ssl;',
    '    ssl_certificate /etc/arkxmotion-studio/tls/fullchain.pem;',
    '    include /etc/letsencrypt/options-ssl-nginx.conf;',
    '    # >>> ARKX STUDIO (blok dikelola deploy)',
    isiBlok,
    '    # <<< ARKX STUDIO',
    '    location / { try_files $uri /index.html; }',
    '}',
    '',
  ].join('\n')
  const blokStudio = [
    '    location = /studio { proxy_pass http://127.0.0.1:6000; }',
    '    location ^~ /studio/ {',
    '        proxy_pass http://127.0.0.1:6000;',
    '        add_header Content-Security-Policy "script-src \'self\' \'unsafe-inline\'" always;',
    '    }',
  ].join('\n')
  try {
    const origin = path.join(tmp, 'origin.git')
    const work = path.join(tmp, 'work')
    const push = path.join(tmp, 'push')
    execFileSync('git', ['init', '--bare', '-b', 'main', origin])
    execFileSync('git', ['clone', origin, push])
    const tulis = (rel: string, isi: string) => {
      fs.mkdirSync(path.dirname(path.join(push, rel)), { recursive: true })
      fs.writeFileSync(path.join(push, rel), isi)
    }
    tulis('nginx/arkxmotion-studio.conf', confRepo(blokStudio))
    tulis('package-lock.json', '{}')
    tulis('scripts/update-sitemap.mjs', '')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v1'); git(push, 'push', 'origin', 'main')
    execFileSync('git', ['clone', origin, work])
    fs.mkdirSync(path.join(work, 'node_modules/.bin'), { recursive: true })
    fs.mkdirSync(path.join(work, 'scripts'), { recursive: true })
    fs.mkdirSync(path.join(work, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(work, 'dist/index.html'), 'v1')
    const stub = (file: string, isi: string) => { fs.writeFileSync(file, isi); fs.chmodSync(file, 0o755) }
    stub(path.join(work, 'node_modules/.bin/vite'), '#!/bin/bash\nexit 0\n')
    stub(path.join(work, 'node_modules/.bin/tsc'), '#!/bin/bash\nexit 0\n')
    const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin)
    stub(path.join(bin, 'pm2'), '#!/bin/bash\nexit 0\n')
    stub(path.join(bin, 'curl'), '#!/bin/bash\nexit 0\n')
    // Vhost live contoh persis realitas VPS: quic/http2, sertifikat
    // letsencrypt live, snippet, location tambahan, TANPA blok Studio
    // (hanya sisa sisipan manual lama tanpa tanda untuk = /studio).
    const dst = path.join(tmp, 'sites-available-arkxmotion-studio')
    const vhostLive = [
      'server {',
      '    listen 443 ssl quic;',
      '    http2 on;',
      '    server_name arkxmotion-studio.win;',
      '    ssl_certificate /etc/letsencrypt/live/arkxmotion-studio.win/fullchain.pem;',
      '    include snippets/arkx-headers.conf;',
      '    location /nexabot/ { proxy_pass http://127.0.0.1:3000; }',
      '    location = /studio { proxy_pass http://127.0.0.1:6000; }',
      '    location / { try_files $uri /index.html; }',
      '}',
      '',
    ].join('\n')
    fs.writeFileSync(dst, vhostLive)
    // nginx stub: -t gagal bila conf terpasang mengandung RUSAK.
    stub(path.join(bin, 'nginx'),
      `#!/bin/bash\nif [ "$1" = "-t" ]; then grep -q RUSAK "${dst}" && exit 1; exit 0; fi\nexit 0\n`)
    stub(path.join(bin, 'systemctl'),
      `#!/bin/bash\necho reload >> "${path.join(tmp, 'reloads')}"\nexit 0\n`)
    fs.copyFileSync(new URL('../scripts/deploy-webhook.sh', import.meta.url),
      path.join(work, 'scripts/deploy-webhook.sh'))
    const env = {
      ...process.env, PATH: `${bin}:${process.env.PATH}`,
      DEPLOY_LOG: path.join(tmp, 'log'), DEPLOY_LOCK: path.join(tmp, 'lock'),
      DEPLOY_PENDING: path.join(tmp, 'pending'), DEPLOY_STATUS: path.join(tmp, 'status'),
      DEPLOY_HEARTBEAT: path.join(tmp, 'hb'), DEPLOY_HOLDER: path.join(tmp, 'holder'),
      DEPLOY_RETRY_DELAY: '0', DEPLOY_HEALTH_TRIES: '2',
      NGINX_CONF_DST: dst,
    }
    const deploy = () => {
      try {
        execFileSync('bash', ['scripts/deploy-webhook.sh'], { cwd: work, env, encoding: 'utf8' })
        return 0
      } catch (e: any) { return e.status as number }
    }
    const hitung = (teks: string, pola: RegExp) => (teks.match(pola) || []).length

    // Push v2 (docs saja): deploy tetap me-merge blok Studio ke vhost live.
    tulis('docs/catatan.md', 'v2')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v2'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 0)
    const sesudah = fs.readFileSync(dst, 'utf8')
    assert.equal(hitung(sesudah, /location = \/studio \{/g), 1, 'blok Studio terpasang sekali, sisipan manual lama terganti')
    assert.equal(hitung(sesudah, /location \^~ \/studio\/ \{/g), 1)
    assert.match(sesudah, /# >>> ARKX STUDIO/)
    assert.ok(sesudah.indexOf('location ^~ /studio/') < sesudah.indexOf('location / {'),
      'blok Studio sebelum location /')
    // Realitas live utuh, jalur berkas repo yang tidak ada tidak ikut.
    for (const wajib of ['listen 443 ssl quic;', 'http2 on;',
      '/etc/letsencrypt/live/arkxmotion-studio.win/fullchain.pem',
      'include snippets/arkx-headers.conf;', 'location /nexabot/']) {
      assert.ok(sesudah.includes(wajib), `vhost live utuh: ${wajib}`)
    }
    assert.ok(!sesudah.includes('/etc/arkxmotion-studio/tls/'), 'jalur TLS repo tidak disalin')
    assert.ok(!sesudah.includes('options-ssl-nginx.conf'), 'include repo yang tidak ada di VPS tidak disalin')
    assert.ok(fs.readFileSync(path.join(tmp, 'reloads'), 'utf8').includes('reload'), 'nginx di-reload')
    const backups = fs.readdirSync(tmp).filter((f) => f.includes('.bak-'))
    assert.equal(backups.length, 1, 'vhost lama di-backup sekali')
    assert.equal(fs.readFileSync(path.join(tmp, backups[0]), 'utf8'), vhostLive)

    // Push v3 (docs saja): idempoten — vhost tidak berubah, tanpa backup baru.
    tulis('docs/catatan.md', 'v3')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v3'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 0)
    assert.equal(fs.readFileSync(dst, 'utf8'), sesudah, 'jalan kedua tidak mengubah vhost')
    assert.equal(fs.readdirSync(tmp).filter((f) => f.includes('.bak-')).length, 1,
      'tanpa backup baru saat sudah sama')

    // Push v4 blok Studio rusak: nginx -t gagal -> vhost lama dipulihkan,
    // deploy aplikasi TIDAK ikut macet (gagal-lembut + alert), status ok.
    tulis('nginx/arkxmotion-studio.conf', confRepo(blokStudio + '\n    RUSAK'))
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v4'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 0)
    assert.equal(fs.readFileSync(dst, 'utf8'), sesudah, 'vhost lama dipulihkan, bukan RUSAK')
    assert.match(fs.readFileSync(path.join(tmp, 'status'), 'utf8'), /^ok /)
    assert.match(fs.readFileSync(path.join(tmp, 'log'), 'utf8'), /sinkron conf nginx gagal/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
