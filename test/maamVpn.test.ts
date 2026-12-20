/**
 * VPN WireGuard Multi-Agent:
 *  - .conf diparse & divalidasi (IPv4/IPv6 endpoint),
 *  - disimpan TERENKRIPSI (private key tidak pernah plaintext di DB / respons),
 *  - konfigurasi sing-box dibangun benar (HTTP inbound lokal + endpoint WG),
 *  - connect menjalankan proses tunnel (binary palsu di test), status
 *    Tersambung/Terputus, dan akun yang ter-bind memakai tunnel itu,
 *  - binary tidak ada -> gagal jelas (status error), bukan direct diam-diam.
 */
process.env.MAAM_ENCRYPTION_KEY ??= 'ab'.repeat(32)
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-vpn-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
const { createMaamAccount } = await import('../server/lib/maamAccounts.js')
const { parseWireguardConf, buildSingboxConfig, saveVpnProfile, listVpnProfiles, connectVpnProfile, disconnectVpnProfile, deleteVpnProfile } = await import('../server/lib/maamVpn.js')
const { resolveMaamProxy, dispatcherForAccount, testMaamProxyNode } = await import('../server/lib/maamProxy.js')
const { getMaamAccountRow } = await import('../server/lib/maamAccounts.js')

ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'vpn@test.local', 'x', 'VPN Owner')

const PRIVATE_KEY = 'PRIVATE-KEY-JANGAN-BOCOR-1234567890='
const CONF = `[Interface]
PrivateKey = ${PRIVATE_KEY}
Address = 10.66.0.2/32, fd00::2/128
DNS = 1.1.1.1
MTU = 1420

[Peer]
PublicKey = PEER-PUBLIC-KEY-ABCDEFGHIJKLMNOPQRSTUV=
PresharedKey = PSK-XYZ-XYZ-XYZ=
Endpoint = 203.0.113.10:51820
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
`

after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('parse .conf WireGuard: interface + peer, IPv4 & IPv6 endpoint', () => {
  const c = parseWireguardConf(CONF)
  assert.deepEqual(c.addresses, ['10.66.0.2/32', 'fd00::2/128'])
  assert.deepEqual(c.dns, ['1.1.1.1'])
  assert.equal(c.mtu, 1420)
  assert.equal(c.privateKey, PRIVATE_KEY)
  assert.equal(c.peers.length, 1)
  assert.equal(c.peers[0]!.endpointHost, '203.0.113.10')
  assert.equal(c.peers[0]!.endpointPort, 51820)
  assert.equal(c.peers[0]!.persistentKeepalive, 25)

  const v6 = parseWireguardConf(CONF.replace('203.0.113.10:51820', '[2001:db8::1]:51821'))
  assert.equal(v6.peers[0]!.endpointHost, '2001:db8::1')
  assert.equal(v6.peers[0]!.endpointPort, 51821)

  assert.throws(() => parseWireguardConf(''), /kosong/)
  assert.throws(() => parseWireguardConf('[Interface]\nAddress = 10.0.0.2/32'), /\[Peer\]/)
  assert.throws(() => parseWireguardConf(CONF.replace('Endpoint = 203.0.113.10:51820', 'Endpoint = tanpa-port')), /host:port/)
  assert.throws(() => parseWireguardConf(CONF.replace(`PrivateKey = ${PRIVATE_KEY}`, '')), /PrivateKey/)
})

test('konfigurasi sing-box: HTTP inbound lokal + endpoint WireGuard + route final', () => {
  const cfg = buildSingboxConfig(parseWireguardConf(CONF), 20999) as any
  assert.equal(cfg.inbounds[0].type, 'http')
  assert.equal(cfg.inbounds[0].listen, '127.0.0.1')
  assert.equal(cfg.inbounds[0].listen_port, 20999)
  assert.equal(cfg.endpoints[0].type, 'wireguard')
  assert.deepEqual(cfg.endpoints[0].address, ['10.66.0.2/32', 'fd00::2/128'])
  assert.equal(cfg.endpoints[0].peers[0].address, '203.0.113.10')
  assert.equal(cfg.endpoints[0].peers[0].port, 51820)
  assert.equal(cfg.endpoints[0].peers[0].pre_shared_key, 'PSK-XYZ-XYZ-XYZ=')
  assert.equal(cfg.route.final, 'wg-out')
  assert.equal(cfg.dns.servers[0].detour, 'wg-out')
  // Format DNS sing-box >= 1.12: type+server, BUKAN legacy address (dihapus 1.14)
  assert.deepEqual(cfg.dns.servers[0], { type: 'udp', tag: 'wg-dns', server: '1.1.1.1', detour: 'wg-out' })
  assert.equal(cfg.dns.final, 'wg-dns')
})

test('konfigurasi sing-box: DNS skema/port/IPv6 dipetakan ke format baru', () => {
  const conf = parseWireguardConf(CONF)
  conf.dns = ['tls://9.9.9.9', '8.8.8.8:5353', '[2606:4700:4700::1111]']
  const cfg = buildSingboxConfig(conf, 20999) as any
  assert.deepEqual(cfg.dns.servers[0], { type: 'tls', tag: 'wg-dns', server: '9.9.9.9', detour: 'wg-out' })
  assert.deepEqual(cfg.dns.servers[1], { type: 'udp', tag: 'wg-dns-2', server: '8.8.8.8', server_port: 5353, detour: 'wg-out' })
  assert.deepEqual(cfg.dns.servers[2], { type: 'udp', tag: 'wg-dns-3', server: '2606:4700:4700::1111', detour: 'wg-out' })
})

test('.conf tersimpan terenkripsi & tidak pernah dikembalikan ke klien', () => {
  const p = saveVpnProfile(1, 'WG Test', CONF)
  assert.equal(p.status, 'disconnected')
  assert.equal(p.endpoint, '203.0.113.10:51820')
  assert.deepEqual(p.addresses, ['10.66.0.2/32', 'fd00::2/128'])
  assert.equal(p.hasConf, true)
  assert.ok(!JSON.stringify(p).includes(PRIVATE_KEY), 'respons publik tidak boleh memuat private key')

  const raw = db.prepare('SELECT conf_enc FROM maam_vpn_profiles WHERE id = ?').get(p.id) as { conf_enc: string }
  assert.ok(raw.conf_enc.startsWith('v1:'), 'disimpan sebagai envelope terenkripsi')
  assert.ok(!raw.conf_enc.includes(PRIVATE_KEY), 'private key tidak plaintext di DB')
  assert.ok(!raw.conf_enc.includes('Endpoint'), 'isi .conf tidak plaintext di DB')
})

test('connect tanpa binary gagal jelas + status error (bukan direct diam-diam)', async () => {
  const p = listVpnProfiles(1)[0]!
  const lama = process.env.MAAM_SINGBOX_BIN
  process.env.MAAM_SINGBOX_BIN = '/tidak/ada/sing-box'
  try {
    await assert.rejects(() => connectVpnProfile(1, p.id), /sing-box tidak ditemukan/)
  } finally {
    if (lama === undefined) delete process.env.MAAM_SINGBOX_BIN
    else process.env.MAAM_SINGBOX_BIN = lama
  }
  const row = db.prepare('SELECT status, last_error FROM maam_vpn_profiles WHERE id = ?').get(p.id) as any
  assert.equal(row.status, 'error')
  assert.match(row.last_error, /sing-box/)
})

test('connect/disconnect dengan tunnel (binary palsu) & akun ter-bind memakai VPN', async () => {
  const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-singbox-'))
  const fakeBin = path.join(fakeDir, 'sing-box')
  fs.writeFileSync(fakeBin, `#!/usr/bin/env node
const fs = require('fs')
const net = require('net')
const args = process.argv.slice(2)
if (args[0] === 'version') { console.log('sing-box fake'); process.exit(0) }
const cfg = JSON.parse(fs.readFileSync(args[2], 'utf8'))
const port = cfg.inbounds[0].listen_port
const srv = net.createServer((s) => s.end())
srv.listen(port, '127.0.0.1')
setTimeout(() => process.exit(0), 30000)
`, { mode: 0o755 })
  const lama = process.env.MAAM_SINGBOX_BIN
  process.env.MAAM_SINGBOX_BIN = fakeBin
  try {
    const p = listVpnProfiles(1)[0]!
    const conn = await connectVpnProfile(1, p.id)
    assert.equal(conn.status, 'connected')
    assert.ok(conn.socksPort && conn.socksPort > 20000)

    // Akun ter-bind -> request keluar lewat tunnel lokal, bukan direct.
    const acc = await createMaamAccount(1, { provider: 'hark', alias: 'Akun VPN' })
    db.prepare('UPDATE maam_accounts SET vpn_profile_id = ? WHERE id = ?').run(p.id, acc.id)
    const resolved = await resolveMaamProxy(1, acc.id)
    assert.equal(resolved?.url, `http://127.0.0.1:${conn.socksPort}`)
    assert.equal(resolved?.viaVpn, true)
    // Akun VPN-saja: dispatcher chat harus ada (bukan direct diam-diam).
    assert.ok(await dispatcherForAccount(getMaamAccountRow(1, acc.id)))
    // Uji tunnel lokal diizinkan hanya dengan bukti viaVpn; tanpa itu tetap
    // diblokir sebagai alamat proxy lokal.
    const ujiTunnel = await testMaamProxyNode(resolved!.url, { allowLocalTunnel: true })
    assert.doesNotMatch(ujiTunnel.error || '', /tidak diizinkan/i)
    const ujiTanpaBukti = await testMaamProxyNode(resolved!.url)
    assert.match(ujiTanpaBukti.error || '', /tidak diizinkan/i)

    const disc = await disconnectVpnProfile(1, p.id)
    assert.equal(disc.status, 'disconnected')
    assert.equal(disc.socksPort, null)
    await assert.rejects(() => resolveMaamProxy(1, acc.id), /VPN akun terputus/)
  } finally {
    if (lama === undefined) delete process.env.MAAM_SINGBOX_BIN
    else process.env.MAAM_SINGBOX_BIN = lama
    fs.rmSync(fakeDir, { recursive: true, force: true })
  }
})

test('profil milik user lain tidak bisa diakses/dihapus', async () => {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(2, 'other@test.local', 'x', 'Other')
  const p = listVpnProfiles(1)[0]!
  assert.equal(listVpnProfiles(2).length, 0)
  await assert.rejects(() => deleteVpnProfile(2, p.id), /not found/)
  await deleteVpnProfile(1, p.id)
  assert.equal(listVpnProfiles(1).length, 0)
})
