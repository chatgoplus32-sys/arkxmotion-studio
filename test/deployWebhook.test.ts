import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { verifikasiSignatureGithub } from '../server/routes/deployWebhook.ts'

test('signature github valid diterima, salah ditolak', () => {
  const body = Buffer.from('{"ref":"refs/heads/main"}')
  const sig = 'sha256=' + crypto.createHmac('sha256', 'rahasia').update(body).digest('hex')
  assert.equal(verifikasiSignatureGithub(body, sig, 'rahasia'), true)
  assert.equal(verifikasiSignatureGithub(body, sig, 'salah'), false)
  assert.equal(verifikasiSignatureGithub(body, '', 'rahasia'), false)
  assert.equal(verifikasiSignatureGithub(body, sig, ''), false)
})

test('deploy webhook lancar: lock, antrean, reset origin, health check', async () => {
  const { readFileSync } = await import('node:fs')
  const script = readFileSync(new URL('../scripts/deploy-webhook.sh', import.meta.url), 'utf8')
  assert.ok(script.includes('flock -n'), 'deploy bersamaan harus dicegah lock')
  assert.ok(script.includes('PENDING'), 'push saat deploy berjalan harus diantrekan, bukan dibuang')
  assert.ok(script.includes('git reset --hard origin/main'), 'file kotor hasil build tidak boleh menggagalkan deploy')
  assert.ok(script.includes('npm ci'), 'dependensi baru harus terpasang')
  assert.ok(script.includes('/api/health'), 'deploy wajib verifikasi health')
  assert.ok(script.includes('/api/health/live'), 'health check ringkas liveness lokal, bukan cek upstream dalam')
  assert.ok(script.includes('sudah live di'), 'push antre yang sudah termasuk deploy sebelumnya harus dilewati, bukan build ulang')
  assert.ok(script.includes('dist-next'), 'build frontend ke dist-next lalu swap, tanpa jendela dist kosong')
  assert.ok(!script.includes('npm run build'), 'deploy tidak menjalankan tsc frontend penuh (~47 dtk); vite + cek backend saja')
  assert.ok(script.includes('tsconfig.backend.json'), 'perubahan backend tetap typecheck sebelum restart')
  const route = readFileSync(new URL('../server/routes/deployWebhook.ts', import.meta.url), 'utf8')
  assert.ok(route.includes('scripts/deploy-webhook.sh'))
  assert.ok(!route.includes('antre: true'), 'push tidak boleh lagi dibuang sebagai antre tanpa dijalankan')
})

test('deploy webhook keras: watchdog lock, retry, rollback, status atomik', async () => {
  const { readFileSync } = await import('node:fs')
  const script = readFileSync(new URL('../scripts/deploy-webhook.sh', import.meta.url), 'utf8')
  assert.ok(script.includes('ARKX_DEPLOY_COPIED'), 'script menyalin diri: reset --hard tidak menimpa script yang berjalan')
  assert.ok(script.includes('flock -w'), 'push antre menunggu lock, tidak keluar meninggalkan pending')
  assert.ok(script.includes('WATCHDOG'), 'lock macet heartbeat basi disembuhkan watchdog')
  assert.ok(script.includes('+refs/heads/main:refs/remotes/origin/main'), 'fetch refspec paksa anti incorrect old value')
  assert.ok(script.includes('MAX_PERCOBAAN'), 'deploy gagal retry otomatis terbatas')
  assert.ok(script.includes('rollback()'), 'health gagal rollback ke versi lama')
  assert.ok(script.includes('restart ulang sekali'), 'health gagal restart ulang sebelum rollback')
  assert.ok(script.includes('disk_balikin'), 'build gagal disk kembali ke commit live lama')
  assert.ok(script.includes('status_tulis()'), 'status file ditulis atomik')
  assert.ok(script.includes('trap cleanup EXIT'), 'terhenti pun status tetap akurat')
  assert.ok(script.includes('timeout -k'), 'semua tahap dibungkus timeout, tidak menggantung')
  assert.ok(script.includes('pm2 start ecosystem.config.cjs'), 'proses pm2 hilang di-start ulang')
  assert.ok(script.includes('alert()'), 'gagal final ada alert, bukan diam-diam')
})

test('deploy webhook fungsional: live, build gagal versi lama, health gagal rollback', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-deploy-test-'))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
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
    tulis('src/app.ts', 'v1')
    tulis('server/app.ts', 'good')
    tulis('package-lock.json', '{}')
    tulis('scripts/update-sitemap.mjs', '')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v1'); git(push, 'push', 'origin', 'main')
    execFileSync('git', ['clone', origin, work])
    // Stub vite/tsc/pm2/curl di work (untracked, reset tidak menyentuh).
    fs.mkdirSync(path.join(work, 'node_modules/.bin'), { recursive: true })
    fs.mkdirSync(path.join(work, 'scripts'), { recursive: true })
    fs.mkdirSync(path.join(work, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(work, 'dist/index.html'), 'v1')
    const stub = (file: string, isi: string) => { fs.writeFileSync(file, isi); fs.chmodSync(file, 0o755) }
    stub(path.join(work, 'node_modules/.bin/vite'),
      '#!/bin/bash\n[ -f FAIL_BUILD ] && exit 1\nmkdir -p dist-next\ncat src/app.ts > dist-next/index.html\n')
    stub(path.join(work, 'node_modules/.bin/tsc'), '#!/bin/bash\nexit 0\n')
    const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin)
    stub(path.join(bin, 'pm2'), '#!/bin/bash\nexit 0\n')
    stub(path.join(bin, 'curl'), '#!/bin/bash\ngrep -q BAD server/app.ts 2>/dev/null && exit 22\nexit 0\n')
    fs.copyFileSync(new URL('../scripts/deploy-webhook.sh', import.meta.url), path.join(work, 'scripts/deploy-webhook.sh'))
    const env = {
      ...process.env, PATH: `${bin}:${process.env.PATH}`,
      DEPLOY_LOG: path.join(tmp, 'log'), DEPLOY_LOCK: path.join(tmp, 'lock'),
      DEPLOY_PENDING: path.join(tmp, 'pending'), DEPLOY_STATUS: path.join(tmp, 'status'),
      DEPLOY_HEARTBEAT: path.join(tmp, 'hb'), DEPLOY_HOLDER: path.join(tmp, 'holder'),
      DEPLOY_RETRY_DELAY: '0', DEPLOY_HEALTH_TRIES: '2',
    }
    const deploy = () => {
      try {
        execFileSync('bash', ['scripts/deploy-webhook.sh'], { cwd: work, env, encoding: 'utf8' })
        return 0
      } catch (e: any) { return e.status as number }
    }
    const status = () => fs.readFileSync(path.join(tmp, 'status'), 'utf8')

    // Push v2 -> live.
    tulis('src/app.ts', 'v2')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v2'); git(push, 'push', 'origin', 'main')
    const v2 = git(push, 'rev-parse', 'HEAD')
    assert.equal(deploy(), 0)
    assert.match(status(), new RegExp(`^ok ${v2} `))
    assert.equal(fs.readFileSync(path.join(work, 'dist/index.html'), 'utf8'), 'v2')

    // Push v3 build gagal -> status gagal jelas, HEAD+dist tetap v2.
    tulis('src/app.ts', 'v3'); tulis('FAIL_BUILD', 'x')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v3'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 1)
    assert.match(status(), /^gagal .*tahap=build-frontend/)
    assert.equal(git(work, 'rev-parse', 'HEAD'), v2, 'disk kembali ke commit live lama')
    assert.equal(fs.readFileSync(path.join(work, 'dist/index.html'), 'utf8'), 'v2', 'frontend lama tetap live')

    // Push v4 health gagal -> rollback-ok ke v2, dist v2, HEAD v2.
    fs.rmSync(path.join(push, 'FAIL_BUILD'))
    tulis('src/app.ts', 'v4'); tulis('server/app.ts', 'BAD')
    git(push, 'add', '-A'); git(push, 'commit', '-m', 'v4'); git(push, 'push', 'origin', 'main')
    assert.equal(deploy(), 1)
    assert.match(status(), new RegExp(`^rollback-ok ${v2} `))
    assert.equal(git(work, 'rev-parse', 'HEAD'), v2)
    assert.equal(fs.readFileSync(path.join(work, 'dist/index.html'), 'utf8'), 'v2')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
