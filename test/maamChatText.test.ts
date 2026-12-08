import test from 'node:test'
import assert from 'node:assert/strict'
import { parseChatTextSegments, stripHatchWidgets } from '../src/lib/maamChatText.ts'

test('tautan markdown menjadi segmen link dengan label file', () => {
  const segs = parseChatTextSegments('Buka ini:\n\n📎 [tes-link.html](https://vm.example.com/media/raw/workspace/your_files/tes-link/tes-link.html)\n')
  const link = segs.find((s) => s.type === 'link')
  assert.ok(link && link.type === 'link')
  assert.equal(link.label, 'tes-link.html')
  assert.equal(link.url, 'https://vm.example.com/media/raw/workspace/your_files/tes-link/tes-link.html')
})

test('URL polos menjadi link; tanda baca akhir teks tetap teks', () => {
  const segs = parseChatTextSegments('Lihat https://a.example/x.html. Selesai')
  const links = segs.filter((s) => s.type === 'link')
  assert.equal(links.length, 1)
  assert.equal(links[0]!.type === 'link' ? links[0]!.url : '', 'https://a.example/x.html')
  const joined = segs.map((s) => (s.type === 'text' ? s.value : s.label)).join('')
  assert.ok(joined.includes('Selesai'))
})

test('token hatch_widget dibuang dari teks', () => {
  assert.equal(stripHatchWidgets('halo [[hatch_widget:abc-123]] dunia'), 'halo  dunia')
  const segs = parseChatTextSegments('[[hatch_widget:web-artifact-build-completed-xyz]]')
  assert.deepEqual(segs, [])
})

test('tautan markdown relatif proxy ARKX menjadi segmen link yang bisa diklik', () => {
  const segs = parseChatTextSegments('Ini:\n\n📎 [absensi-uji.html](/api/maam/media-proxy?accountId=24&path=workspace%2Fabsensi-uji.html)\n')
  const link = segs.find((s) => s.type === 'link')
  assert.ok(link && link.type === 'link')
  assert.equal(link.label, 'absensi-uji.html')
  assert.equal(link.url, '/api/maam/media-proxy?accountId=24&path=workspace%2Fabsensi-uji.html')
})

test('kurung siku biasa tanpa target URL tetap teks', () => {
  assert.deepEqual(parseChatTextSegments('teks [dalam kurung] biasa'), [
    { type: 'text', value: 'teks [dalam kurung] biasa' },
  ])
})

test('teks biasa tetap satu segmen teks', () => {
  assert.deepEqual(parseChatTextSegments('halo biasa'), [{ type: 'text', value: 'halo biasa' }])
  assert.deepEqual(parseChatTextSegments(''), [])
})
