/**
 * SEGEL: verifikasi lokasi proxy (IP keluar + negara) untuk memastikan
 * endpoint Singapura sebelum di-bind ke akun Muse, plus preset VPN Singapore.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-lokasi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
const { negaraDariIp } = await import('../server/lib/maamProxy.js')
const { ringkasLokasiProxy } = await import('../src/lib/maam.js')

test.after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ } }
})

test('negaraDariIp: membaca negara dari IP keluar, gagal = kosong', async () => {
  const ip = '103.10.20.30'
  const mock = (async (url: any) => {
    assert.match(String(url), /103\.10\.20\.30/)
    return new Response(JSON.stringify({ country_name: 'Singapore', country_code: 'SG' }), { status: 200 })
  }) as unknown as typeof fetch
  assert.deepEqual(await negaraDariIp(ip, mock), { country: 'Singapore', countryCode: 'SG' })
  const gagal = (async () => { throw new Error('jaringan') }) as unknown as typeof fetch
  assert.deepEqual(await negaraDariIp(ip, gagal), {})
  assert.deepEqual(await negaraDariIp('', mock), {})
})

test('ringkasLokasiProxy: format IP · negara · latensi', () => {
  assert.equal(ringkasLokasiProxy({ ok: true, exitIp: '1.2.3.4', countryCode: 'SG', latencyMs: 120 }), '1.2.3.4 · SG · 120 ms')
  assert.equal(ringkasLokasiProxy({ ok: true, exitIp: '1.2.3.4', latencyMs: 80 }), '1.2.3.4 · 80 ms')
  assert.equal(ringkasLokasiProxy({ ok: false, latencyMs: 10, error: 'ECONNREFUSED' }), 'Gagal: ECONNREFUSED')
  assert.equal(ringkasLokasiProxy(undefined), '')
})

// Panel Proxy Pool sudah dihapus dari UI (20 Des 2026): poolnya kosong
// dan jalur keluar akun memakai VPN WireGuard (tab VPN). Backend pool
// tetap ada; segel UI-nya diganti pemeriksaan tab MultiAgent.
