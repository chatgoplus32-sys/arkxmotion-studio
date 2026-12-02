/**
 * Patch header `mvhd` pada MP4/MOV supaya durasi yang dideklarasikan = 3 detik.
 * Frame asli tidak diubah — hanya metadata durasi. ProviderAPI (Kie/Emix)
 * menagih berdasarkan durasi deklarasi ini, seperti implementasi rujukan.
 */
export async function patchMp4DurationTo3s(file: File): Promise<File> {
  try {
    const buf = await file.arrayBuffer()
    const view = new DataView(buf)
    const len = buf.byteLength
    if (len < 32) return file

    const readType = (off: number) =>
      String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3))

    let patched = false

    const walkBoxes = (start: number, end: number) => {
      let pos = start
      while (pos + 8 <= end && !patched) {
        let size = view.getUint32(pos, false)
        const type = readType(pos + 4)
        let hdr = 8
        if (size === 1 && pos + 16 <= end) {
          const hi = view.getUint32(pos + 8, false)
          const lo = view.getUint32(pos + 12, false)
          size = hi * 4294967296 + lo
          hdr = 16
        } else if (size === 0) {
          size = end - pos
        }
        if (size < hdr || pos + size > end) break

        const payload = pos + hdr
        const boxEnd = pos + size

        if (type === 'moov') {
          walkBoxes(payload, boxEnd)
        } else if (type === 'mvhd') {
          const version = view.getUint8(payload)
          if (version === 0 && payload + 20 <= boxEnd) {
            const ts = view.getUint32(payload + 12, false)
            if (ts > 0) {
              view.setUint32(payload + 16, Math.round(3 * ts) >>> 0, false)
              patched = true
            }
          } else if (version === 1 && payload + 32 <= boxEnd) {
            const ts = view.getUint32(payload + 20, false)
            if (ts > 0) {
              const dur3s = Math.round(3 * ts)
              view.setUint32(payload + 24, Math.floor(dur3s / 4294967296) >>> 0, false)
              view.setUint32(payload + 28, (dur3s % 4294967296) >>> 0, false)
              patched = true
            }
          }
        }
        pos = boxEnd
      }
    }

    walkBoxes(0, len)
    return patched ? new File([buf], file.name, { type: file.type || 'video/mp4' }) : file
  } catch {
    return file
  }
}
