import assert from 'node:assert/strict'
import test from 'node:test'
import { totalDariContentRange, unduhParalelBilaBisa } from '../server/lib/nexabotDownload.js'

function responsRange(data: Buffer, awal: number, akhir: number): Response {
  return new Response(new Uint8Array(data.subarray(awal, akhir + 1)), {
    status: 206,
    headers: { 'content-range': `bytes ${awal}-${akhir}/${data.length}` },
  })
}

test('totalDariContentRange: parse total, tolak bentuk lain', () => {
  assert.equal(totalDariContentRange('bytes 0-0/12345'), 12345)
  assert.equal(totalDariContentRange('bytes 0-0/*'), null)
  assert.equal(totalDariContentRange(null), null)
  assert.equal(totalDariContentRange(''), null)
})

test('unduh paralel: file besar dirakit utuh dari potongan', async () => {
  const data = Buffer.alloc(1024 * 1024, 7)
  for (let i = 0; i < data.length; i += 4096) data[i] = i / 4096
  const rentangDiminta: string[] = []
  const hasil = await unduhParalelBilaBisa({
    maksBytes: 10 * 1024 * 1024,
    minParalelBytes: 1024,
    jumlahPotongan: 4,
    fetchRange: async (awal, akhir) => {
      rentangDiminta.push(`${awal}-${akhir}`)
      return responsRange(data, awal, akhir)
    },
  })
  assert.equal(hasil.potongan, 4)
  assert.ok(hasil.buffer)
  assert.equal(hasil.buffer.length, data.length)
  assert.ok(hasil.buffer.equals(data))
  assert.equal(rentangDiminta[0], '0-0')
})

test('unduh paralel: Range diabaikan (200) -> respons utuh diteruskan', async () => {
  const data = Buffer.from('file utuh')
  const hasil = await unduhParalelBilaBisa({
    maksBytes: 1024,
    fetchRange: async () => new Response(new Uint8Array(data), { status: 200 }),
  })
  assert.equal(hasil.buffer, null)
  assert.equal(hasil.response?.status, 200)
  assert.equal(Buffer.from(await hasil.response!.arrayBuffer()).toString(), 'file utuh')
})

test('unduh paralel: file kecil -> pemanggil unduh penuh jalur lama', async () => {
  const data = Buffer.alloc(100, 1)
  let panggilan = 0
  const hasil = await unduhParalelBilaBisa({
    maksBytes: 1024,
    minParalelBytes: 8 * 1024 * 1024,
    fetchRange: async (awal, akhir) => {
      panggilan++
      return responsRange(data, awal, akhir)
    },
  })
  assert.equal(hasil.buffer, null)
  assert.equal(hasil.response, null)
  assert.equal(panggilan, 1)
})

test('unduh paralel: potongan gagal -> jatuh ke unduhan penuh', async () => {
  const data = Buffer.alloc(4096, 3)
  const hasil = await unduhParalelBilaBisa({
    maksBytes: 1024 * 1024,
    minParalelBytes: 1024,
    jumlahPotongan: 4,
    fetchRange: async (awal, akhir) => {
      if (awal > 0 && awal < 2048) return new Response('gagal', { status: 502 })
      return responsRange(data, awal, akhir)
    },
  })
  assert.equal(hasil.buffer, null)
  assert.equal(hasil.response, null)
  assert.equal(hasil.potongan, 0)
})

test('unduh paralel: error upstream diteruskan apa adanya', async () => {
  const hasil = await unduhParalelBilaBisa({
    maksBytes: 1024,
    fetchRange: async () => new Response('tidak ada', { status: 404 }),
  })
  assert.equal(hasil.buffer, null)
  assert.equal(hasil.response?.status, 404)
})
