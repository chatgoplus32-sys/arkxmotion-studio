// ─── Regresi tampilan ARKX AUTO Studio rusak (28 Des 2026) ───
// Screenshot pengguna: /studio/ latar putih, logo raksasa, panel
// "ARKX AUTO — Diagnostik" terbuka kosong. Akar masalah: conf nginx LIVE
// basi (tidak ikut ter-deploy) melayani dist/studio statis dari disk
// dengan CSP utama, sehingga <style> + skrip inline studio terblokir dan
// gerbang Pro Node terlewati (curl tanpa login 200). Conf repo sudah
// benar; yang hilang adalah sinkronisasinya saat deploy.
//
// Test ini mengunci: (1) deploy menyinkronkan conf repo ke VPS dengan
// backup + nginx -t + reload, dan memulihkan conf lama bila gagal;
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

test('deploy fungsional: conf nginx basi disinkronkan, conf rusak dipulihkan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-nginx-sync-'))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd, encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    }).trim()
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
    tulis('nginx/arkxmotion-studio.conf', 'conf-repo-v1\n')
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
    // nginx stub: -t gagal bila conf terpasang mengandung RUSAK.
    const dst = path.join(tmp, 'sites-available-arkxmotion-studio')
    fs.writeFileSync(dst, 'conf-live-basi\n')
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

    // Push v2 (docs saja): deploy tetap menyinkronkan conf live yang basi.
    tulis('docs/catatan.md', 'v2')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v2'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 0)
    assert.equal(fs.readFileSync(dst, 'utf8'), 'conf-repo-v1\n', 'conf live jadi conf repo')
    assert.ok(fs.readFileSync(path.join(tmp, 'reloads'), 'utf8').includes('reload'), 'nginx di-reload')
    const backups = fs.readdirSync(tmp).filter((f) => f.includes('.bak-'))
    assert.equal(backups.length, 1, 'conf lama di-backup sekali')
    assert.equal(fs.readFileSync(path.join(tmp, backups[0]), 'utf8'), 'conf-live-basi\n')

    // Push v3 conf rusak: nginx -t gagal -> conf lama dipulihkan, deploy
    // aplikasi TIDAK ikut macet (gagal-lembut + alert), status tetap ok.
    tulis('nginx/arkxmotion-studio.conf', 'RUSAK\n')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v3'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 0)
    assert.equal(fs.readFileSync(dst, 'utf8'), 'conf-repo-v1\n', 'conf lama dipulihkan, bukan RUSAK')
    assert.match(fs.readFileSync(path.join(tmp, 'status'), 'utf8'), /^ok /)
    assert.match(fs.readFileSync(path.join(tmp, 'log'), 'utf8'), /sinkron conf nginx gagal/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
