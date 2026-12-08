// Parser teks chat MAAM menjadi segmen teks/tautan (murni, bisa diuji unit).
// Tautan markdown dari server ([label](url)) dan URL polos sama-sama
// dirender sebagai tautan yang bisa diklik; token widget Muse
// ([[hatch_widget:...]]) yang tidak punya padanan kartu di web dibuang.
export type ChatTextSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; url: string; label: string }

export function stripHatchWidgets(text: string): string {
  return text.replace(/\[\[hatch_widget:[^\]]+\]\]/g, '')
}

export function parseChatTextSegments(text: string): ChatTextSegment[] {
  const clean = stripHatchWidgets(text)
  // Target markdown boleh absolut (https://…) atau relatif dari origin
  // yang sama (/api/maam/media-proxy?…) — keduanya harus bisa diklik.
  const re = /\[([^\]]+)\]\((https?:[^)\s]+|\/[^)\s]*)\)|(https?:\/\/[^\s]+)/g
  const segs: ChatTextSegment[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    if (m.index > last) segs.push({ type: 'text', value: clean.slice(last, m.index) })
    if (m[1] !== undefined && m[2]) {
      segs.push({ type: 'link', url: m[2], label: m[1] })
      last = re.lastIndex
    } else if (m[3]) {
      let url = m[3]
      let trail = ''
      const tm = url.match(/[.,;:!?]+$/)
      if (tm) {
        trail = tm[0]
        url = url.slice(0, -tm[0].length)
      }
      if (url.endsWith(')') && !url.includes('(')) {
        trail = `)${trail}`
        url = url.slice(0, -1)
      }
      segs.push({ type: 'link', url, label: url })
      if (trail) segs.push({ type: 'text', value: trail })
      last = re.lastIndex
    }
  }
  if (last < clean.length) segs.push({ type: 'text', value: clean.slice(last) })
  return segs.filter((s) => s.type === 'link' || s.value.length > 0)
}
