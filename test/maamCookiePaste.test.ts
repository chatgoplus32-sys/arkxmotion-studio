import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_COOKIE_FILE_BYTES, normalizeCookieInput, parseCookiePaste } from '../src/lib/maamCookiePaste.ts'

test('header dibiarkan apa adanya', () => {
  const out = parseCookiePaste('sessionid=abc123; datr=xyz; dpr=2')
  assert.equal(out.format, 'header')
  assert.equal(out.count, 3)
  assert.equal(out.header, 'sessionid=abc123; datr=xyz; dpr=2')
})

test('header dengan awalan "Cookie:" dan spasi berlebih dinormalisasi', () => {
  const out = parseCookiePaste('Cookie:  a=1 ;b=2 ')
  assert.equal(out.format, 'header')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'a=1; b=2')
})

test('JSON array cookie diubah ke header', () => {
  const json = JSON.stringify([
    { name: 'sessionid', value: 'abc123', domain: 'muse.ai', httpOnly: true },
    { name: 'datr', value: 'xyz', domain: '.muse.ai' },
  ])
  const out = parseCookiePaste(json)
  assert.equal(out.format, 'json')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'sessionid=abc123; datr=xyz')
})

test('objek JSON tunggal diubah ke header', () => {
  const out = parseCookiePaste(JSON.stringify({ name: 'sessionid', value: 'abc123' }))
  assert.equal(out.format, 'json')
  assert.equal(out.count, 1)
  assert.equal(out.header, 'sessionid=abc123')
})

test('Netscape cookies.txt diubah ke header', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.muse.ai\tTRUE\t/\tTRUE\t1796700000\tsessionid\tabc123',
    '.muse.ai\tTRUE\t/\tFALSE\t1796700000\tdatr\txyz',
    '',
  ].join('\n')
  const out = parseCookiePaste(netscape)
  assert.equal(out.format, 'netscape')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'sessionid=abc123; datr=xyz')
})

test('entri tanpa nama dilewati, nilai boleh mengandung "="', () => {
  const out = parseCookiePaste('a=1=2; =kosong; b=3')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'a=1=2; b=3')
})

test('token polos tanpa "=" tidak diubah dan count 0', () => {
  const out = parseCookiePaste('eyJhbGciOiJIUzI1NiJ9.c2VjcmV0')
  assert.equal(out.format, 'token')
  assert.equal(out.count, 0)
  assert.equal(out.header, 'eyJhbGciOiJIUzI1NiJ9.c2VjcmV0')
})

test('tempelan kosong menghasilkan header kosong', () => {
  const out = parseCookiePaste('   \n  ')
  assert.equal(out.count, 0)
  assert.equal(out.header, '')
})

test('batas ukuran file cookie adalah 1 MB', () => {
  assert.equal(MAX_COOKIE_FILE_BYTES, 1_048_576)
})

test('isi file Netscape dengan CRLF (hasil unduhan Windows) diubah ke header', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.muse.ai\tTRUE\t/\tTRUE\t1796700000\tsessionid\tabc123',
    '.muse.ai\tTRUE\t/\tFALSE\t1796700000\tdatr\txyz',
  ].join('\r\n')
  const out = parseCookiePaste(netscape)
  assert.equal(out.format, 'netscape')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'sessionid=abc123; datr=xyz')
})

test('header banyak cookie (>=7) tidak salah terbaca sebagai Netscape spasi — regresi unggahan lalu Simpan cookie', () => {
  const header = '__Host-hatch_one_tap=v1%3Aabc; hatch_sess=s1; hatch_native_auth_device=d1; hatch_gw=g1; hatch_vml=v1; datr=d2; sb=s2; dpr=2'
  const out = parseCookiePaste(header)
  assert.equal(out.format, 'header')
  assert.equal(out.count, 8)
  assert.equal(out.header, header)
  // Jalur simpan form mem-parse ULANG header hasil unggahan JSON:
  assert.equal(normalizeCookieInput(out.header), header)
})

test('upload JSON Muse lalu simpan: hasil parse awal tetap bisa disimpan', () => {
  const json = JSON.stringify([
    { name: '__Host-hatch_one_tap', value: 'v1%3Aabc' },
    { name: 'hatch_sess', value: 's1' },
    { name: 'hatch_native_auth_device', value: 'd1' },
    { name: 'hatch_gw', value: 'g1' },
    { name: 'hatch_vml', value: 'v1' },
    { name: 'datr', value: 'd2' },
    { name: 'sb', value: 's2' },
  ])
  const uploaded = parseCookiePaste(json)
  assert.equal(uploaded.format, 'json')
  assert.equal(uploaded.count, 7)
  assert.equal(normalizeCookieInput(uploaded.header), uploaded.header)
  assert.ok(normalizeCookieInput(uploaded.header).includes('hatch_sess=s1'))
})

test('Netscape dengan pemisah spasi tetap dikenali', () => {
  const out = parseCookiePaste('.muse.ai TRUE / TRUE 1796700000 sessionid abc123\n.muse.ai TRUE / FALSE 1796700000 datr xyz')
  assert.equal(out.format, 'netscape')
  assert.equal(out.count, 2)
  assert.equal(out.header, 'sessionid=abc123; datr=xyz')
})

test('JSON kamus cookie {nama: nilai} diubah ke header', () => {
  const out = parseCookiePaste(JSON.stringify({ hatch_sess: 's1', datr: 'd2' }))
  assert.equal(out.format, 'json')
  assert.equal(out.header, 'hatch_sess=s1; datr=d2')
})

test('normalizeCookieInput: token polos dan sampah multi-baris tidak lolos sebagai cookie', () => {
  assert.equal(normalizeCookieInput('eyJhbGciOiJIUzI1NiJ9.c2VjcmV0'), 'eyJhbGciOiJIUzI1NiJ9.c2VjcmV0')
  assert.equal(normalizeCookieInput('bukan cookie\nbaris kedua'), '')
  assert.equal(normalizeCookieInput('   '), '')
})

test('isi file JSON dengan baris baru di akhir diubah ke header', () => {
  const json = JSON.stringify([{ name: 'sessionid', value: 'abc123' }]) + '\n'
  const out = parseCookiePaste(json)
  assert.equal(out.format, 'json')
  assert.equal(out.count, 1)
  assert.equal(out.header, 'sessionid=abc123')
})
