import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_COOKIE_FILE_BYTES, parseCookiePaste } from '../src/lib/maamCookiePaste.ts'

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

test('isi file JSON dengan baris baru di akhir diubah ke header', () => {
  const json = JSON.stringify([{ name: 'sessionid', value: 'abc123' }]) + '\n'
  const out = parseCookiePaste(json)
  assert.equal(out.format, 'json')
  assert.equal(out.count, 1)
  assert.equal(out.header, 'sessionid=abc123')
})
