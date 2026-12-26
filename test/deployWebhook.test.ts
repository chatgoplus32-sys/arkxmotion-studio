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
