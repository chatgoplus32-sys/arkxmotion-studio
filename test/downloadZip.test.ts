// downloadFilesAsZip dipakai "Download semua video" Affiliate Automation
// (dan Upscaler): unduhan berurutan, nama unik, info.txt, laporan gagal.
import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'

import { downloadFilesAsZip, namaFileUnikDiZip } from '../src/lib/download-zip.ts'

test('namaFileUnikDiZip: nama tabrakan diberi akhiran -2, -3, ...', () => {
  const used = new Set<string>()
  assert.equal(namaFileUnikDiZip('varian-01-hook.mp4', used), 'varian-01-hook.mp4')
  assert.equal(namaFileUnikDiZip('varian-01-hook.mp4', used), 'varian-01-hook-2.mp4')
  assert.equal(namaFileUnikDiZip('varian-01-hook.mp4', used), 'varian-01-hook-3.mp4')
  assert.equal(namaFileUnikDiZip('tanpa-ekstensi', used), 'tanpa-ekstensi')
  assert.equal(namaFileUnikDiZip('tanpa-ekstensi', used), 'tanpa-ekstensi-2')
})

interface LinkStub {
  href: string
  download: string
  clickedDownload: string | null
  click: () => void
}

function pasangDomStub() {
  const captured: { blob: Blob | null } = { blob: null }
  const link: LinkStub = {
    href: '',
    download: '',
    clickedDownload: null,
    click() { this.clickedDownload = this.download },
  }
  const g = globalThis as any
  const prev = {
    fetch: g.fetch,
    document: g.document,
    window: g.window,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  }
  g.window = g
  g.document = {
    createElement: (_tag: string) => link,
    body: { appendChild: (_n: unknown) => {}, removeChild: (_n: unknown) => {} },
  }
  URL.createObjectURL = (blob: Blob) => { captured.blob = blob; return 'blob:zip' }
  URL.revokeObjectURL = (_url: string) => {}
  return {
    link,
    captured,
    pulihkan() {
      g.fetch = prev.fetch
      g.document = prev.document
      g.window = prev.window
      URL.createObjectURL = prev.createObjectURL
      URL.revokeObjectURL = prev.revokeObjectURL
    },
  }
}

test('downloadFilesAsZip sekuensial: isi ZIP benar, satu gagal dilaporkan, info.txt ikut', async () => {
  const dom = pasangDomStub()
  const urutanFetch: string[] = []
  const g = globalThis as any
  const prevFetch = g.fetch
  g.fetch = async (url: string) => {
    urutanFetch.push(url)
    if (url === 'https://cdn.test/gagal.mp4') return { ok: false, status: 404, blob: async () => new Blob([]) }
    return { ok: true, status: 200, blob: async () => new Blob([`isi-${url}`], { type: 'video/mp4' }) }
  }
  const progres: Array<[number, number, string]> = []
  let zipMulai = false
  try {
    const hasil = await downloadFilesAsZip(
      [
        { url: 'https://cdn.test/a.mp4', filename: 'varian-01-hook.mp4' },
        { url: 'https://cdn.test/gagal.mp4', filename: 'varian-02-hook.mp4' },
        { url: 'https://cdn.test/b.mp4', filename: 'varian-01-hook.mp4' },
      ],
      'affiliate-campaign-2026-12-09.zip',
      'campaign',
      {
        sequential: true,
        infoText: 'daftar varian\n',
        onProgress: (selesai, total, nama) => progres.push([selesai, total, nama]),
        onZipStart: () => { zipMulai = true },
      },
    )
    assert.equal(hasil.success, 2)
    assert.deepEqual(hasil.failed, ['varian-02-hook.mp4'])
    assert.deepEqual(urutanFetch, [
      'https://cdn.test/a.mp4',
      'https://cdn.test/gagal.mp4',
      'https://cdn.test/b.mp4',
    ])
    assert.deepEqual(progres, [
      [1, 3, 'varian-01-hook.mp4'],
      [2, 3, 'varian-02-hook.mp4'],
      [3, 3, 'varian-01-hook.mp4'],
    ])
    assert.equal(zipMulai, true)
    assert.equal(dom.link.clickedDownload, 'affiliate-campaign-2026-12-09.zip')
    assert.ok(dom.captured.blob)

    const zip = await JSZip.loadAsync(await dom.captured.blob!.arrayBuffer())
    const namaFile = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort()
    assert.deepEqual(namaFile, [
      'campaign/info.txt',
      'campaign/varian-01-hook-2.mp4',
      'campaign/varian-01-hook.mp4',
    ])
    assert.equal(await zip.file('campaign/info.txt')!.async('string'), 'daftar varian\n')
  } finally {
    g.fetch = prevFetch
    dom.pulihkan()
  }
})

test('downloadFilesAsZip: semua gagal → lempar error, tidak membuat ZIP', async () => {
  const dom = pasangDomStub()
  const g = globalThis as any
  const prevFetch = g.fetch
  g.fetch = async () => ({ ok: false, status: 500, blob: async () => new Blob([]) })
  try {
    await assert.rejects(
      downloadFilesAsZip([{ url: 'https://cdn.test/x.mp4', filename: 'x.mp4' }], 'x.zip', 'f', { sequential: true }),
      /Tidak ada file yang berhasil diunduh/,
    )
    assert.equal(dom.link.clickedDownload, null)
  } finally {
    g.fetch = prevFetch
    dom.pulihkan()
  }
})
