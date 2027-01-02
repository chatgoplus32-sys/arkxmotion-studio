/**
 * Generate Movie Muse 2.0 — logika murni bersama (server + UI + tes).
 *
 * Mesin gambar/video: ARKXVids 2.0 (model upstream `nexavids`, POST
 * /api/v1/premium lewat relay /api/public/nexabot/nexavids). Audit kode
 * 2027-01-02 (src/lib/arkxvids.ts, server/routes/nexabot.ts,
 * shared/pricing.ts):
 *  - mode img: 0–10 gambar referensi; mode i2v: 1–20 gambar referensi;
 *  - durasi video 4–30 detik, prompt maks 12.000 karakter;
 *  - rasio 9:16/16:9/1:1/4:3/3:4/21:9/2:3/3:2;
 *  - biaya FLAT 0,5 Premium Credit per generate, gambar maupun video,
 *    berapa pun durasinya. Paket Premium Credit Rp1.000/kredit
 *    (nexavids_2 = 2 kredit Rp2.000) → tarif member Rp500/generate
 *    (nexavids_img / nexavids_i2v di shared/pricing.ts).
 * Angka lama "image 0,1 PC" TIDAK berlaku untuk ARKXVids; itu jalur lain.
 * Bible teks opsional memakai muse-spark (Rp200/pesan, shared/pricing.ts)
 * bila nanti dihubungkan; MVP menyusun bible terstruktur yang bisa diedit.
 */

export const MOVIE_GENRES = ['action', 'horor', 'drama', 'anime', 'dakwah'] as const
export type MovieGenre = (typeof MOVIE_GENRES)[number]

export const MOVIE_RATIOS = ['16:9', '9:16'] as const
export type MovieRatio = (typeof MOVIE_RATIOS)[number]

export const MOVIE_PRICE = {
  /** Satu generate gambar ARKXVids (character sheet / storyboard / thumbnail). */
  imageRp: 500,
  /** Satu generate video part ARKXVids (4–30 detik, flat). */
  videoRp: 500,
  /** Premium Credit per generate (gambar maupun video). */
  premiumCreditPerGenerate: 0.5,
  /** Rupiah per Premium Credit dari paket topup (nexavids_*). */
  rpPerPremiumCredit: 1000,
} as const

export interface MovieProjectInput {
  title: string
  idea: string
  genre: MovieGenre
  ratio: MovieRatio
  totalParts: number
  durationSec: number
}

export interface MovieCharacterInput {
  name: string
  role: string
  appearance: string
  outfit: string
  power: string
  palette: string
}

export interface MoviePartInput {
  partNo: number
  title: string
  synopsis: string
  cliffhanger: string
}

export function validateMovieProject(input: Partial<MovieProjectInput>): string | null {
  if (!String(input.title || '').trim()) return 'Judul series wajib diisi.'
  if (String(input.title).length > 120) return 'Judul maksimal 120 karakter.'
  if (!String(input.idea || '').trim()) return 'Ide cerita wajib diisi.'
  if (String(input.idea).length > 2000) return 'Ide cerita maksimal 2.000 karakter.'
  if (!MOVIE_GENRES.includes(input.genre as MovieGenre)) return 'Genre harus action, horor, drama, anime, atau dakwah.'
  if (!MOVIE_RATIOS.includes(input.ratio as MovieRatio)) return 'Rasio harus 16:9 atau 9:16.'
  const parts = Number(input.totalParts)
  if (!Number.isInteger(parts) || parts < 1 || parts > 60) return 'Jumlah part harus 1–60.'
  const dur = Number(input.durationSec)
  if (!Number.isInteger(dur) || dur < 4 || dur > 30) return 'Durasi per part harus 4–30 detik (batas ARKXVids 2.0).'
  return null
}

export interface MovieCostEstimate {
  characterSheets: number
  storyboards: number
  videos: number
  thumbnail: number
  totalGenerate: number
  totalPremiumCredit: number
  totalRp: number
  perPartRp: number
}

/** Estimasi jujur: tiap sheet/storyboard/video/thumbnail = 1 generate Rp500. */
export function estimateMovieCost(opts: {
  characterCount: number
  partCount: number
  includeThumbnail?: boolean
}): MovieCostEstimate {
  const characters = Math.max(0, Math.floor(opts.characterCount) || 0)
  const parts = Math.max(0, Math.floor(opts.partCount) || 0)
  const thumbnail = opts.includeThumbnail === false ? 0 : 1
  const totalGenerate = characters + parts * 2 + thumbnail
  return {
    characterSheets: characters,
    storyboards: parts,
    videos: parts,
    thumbnail,
    totalGenerate,
    totalPremiumCredit: totalGenerate * MOVIE_PRICE.premiumCreditPerGenerate,
    totalRp: totalGenerate * MOVIE_PRICE.imageRp,
    perPartRp: MOVIE_PRICE.imageRp + MOVIE_PRICE.videoRp,
  }
}

const GENRE_STYLE: Record<MovieGenre, string> = {
  action: 'photorealistic live-action cinematic action-fantasy movie, dramatic camera angles, volumetric light, rain-slick neon city, teal-gold color grading, anamorphic lens',
  horor: 'photorealistic live-action cinematic horror movie, low-key lighting, fog, practical shadows, slow dread camera movement, desaturated teal-black color grading, anamorphic lens',
  drama: 'photorealistic live-action cinematic drama movie, natural window light, intimate close-ups, shallow depth of field, warm color grading, anamorphic lens',
  anime: 'authentic full Japanese anime movie style, not overly cartoonish, complex epic movement flowing between panels, detailed backgrounds, cinematic lighting',
  dakwah: 'photorealistic live-action cinematic Islamic reminder movie, soft golden hour light, calm reverent atmosphere, respectful wardrobe, warm color grading, anamorphic lens',
}

export function genreStyle(genre: MovieGenre): string {
  return GENRE_STYLE[genre] || GENRE_STYLE.action
}

/** Prompt bible untuk LLM (muse-spark) — dipakai bila jalur teks dihubungkan. */
export function buildBiblePrompt(p: MovieProjectInput): string {
  return [
    `Buat bible series movie "${p.title}" genre ${p.genre}, ${p.totalParts} part, tiap part ${p.durationSec} detik, rasio ${p.ratio}.`,
    `Ide: ${p.idea}`,
    'Jawab Bahasa Indonesia dengan struktur persis: SINOPSIS, ARC BESAR (per 10 part), KARAKTER (maks 4, nama/peran/penampilan/kostum/kekuatan/palet warna), DAFTAR PART (judul, sinopsis 2 kalimat, cliffhanger tiap part).',
    'Tiap part harus berdiri sebagai tontonan 30 detik: hook 3 detik pertama, konflik, aksi, twist, cliffhanger.',
  ].join('\n')
}

/** Bible terstruktur awal (bisa diedit user) tanpa panggilan LLM berbayar. */
export function buildBibleDraft(p: MovieProjectInput): string {
  const arcs: string[] = []
  for (let start = 1; start <= p.totalParts; start += 10) {
    const end = Math.min(p.totalParts, start + 9)
    arcs.push(`- Part ${start}–${end}: arc ${Math.ceil(start / 10)} — konflik naik, satu rahasia besar terbuka di part ${end}.`)
  }
  return [
    `SINOPSIS\n${p.idea.trim()}`,
    `ARC BESAR\n${arcs.join('\n')}`,
    'KARAKTER\nIsi 2–4 karakter utama di langkah Karakter (nama, peran, penampilan, kostum, kekuatan, palet warna). Wajah dan kostum dikunci lewat character sheet detail.',
    `DAFTAR PART (${p.totalParts} part × ${p.durationSec} detik)\nTiap part: hook 0–3 detik, konflik, aksi, twist, cliffhanger di detik terakhir supaya penonton balik ke part berikutnya.`,
  ].join('\n\n')
}

/** Prompt character sheet DETAIL — bukan cuma wajah depan berdiri. */
export function buildCharacterSheetPrompt(p: MovieProjectInput, c: MovieCharacterInput): string {
  return [
    `Professional cinematic character design sheet, landscape 16:9, ${genreStyle(p.genre)}, clean dark studio background, one character only, same exact face and outfit in every panel.`,
    `Character: ${c.name}, ${c.role}. Appearance: ${c.appearance}. Outfit: ${c.outfit}. Weapon/power: ${c.power}. Color palette: ${c.palette}.`,
    'Sheet layout, highly detailed, NOT just a front portrait: top row full-body turnaround front view, side profile view, back view; middle row four facial expressions close-up (calm, angry shouting, sad, shocked); bottom row two dynamic action poses using the weapon/power; side column costume detail close-ups, weapon detail, power effect detail, color palette swatches.',
    `Small clean labels: ${c.name.toUpperCase()}, FRONT, SIDE, BACK, EXPRESSIONS, ACTION, DETAILS. Consistent identity, cinematic lighting, ultra detailed, movie production character bible page, no watermark.`,
  ].join(' ')
}

/** Panel storyboard: 10 panel membagi durasi part rata. */
export function storyboardPanels(durationSec: number): { start: number; end: number; label: string }[] {
  const panels = []
  for (let i = 0; i < 10; i++) {
    const start = Math.round((durationSec * i) / 10)
    const end = Math.round((durationSec * (i + 1)) / 10)
    panels.push({ start, end, label: `${start}-${end}s` })
  }
  return panels
}

export function buildStoryboardPrompt(
  p: MovieProjectInput,
  part: MoviePartInput,
  characters: MovieCharacterInput[],
  continuity: string,
): string {
  const labels = storyboardPanels(p.durationSec).map((x) => x.label).join(', ')
  const cast = characters.map((c) => `${c.name} (${c.appearance}; ${c.outfit}; ${c.power})`).join('; ')
  return [
    `Professional cinematic movie storyboard sheet, landscape ${p.ratio}, ${genreStyle(p.genre)}, 10 landscape panels in 2 rows of 5, each panel labeled with clean white timestamp text: ${labels}.`,
    `Title at top: ${p.title.toUpperCase()} - PART ${part.partNo} ${part.title.toUpperCase()}.`,
    `Use the reference character sheets for exact identity and costumes: ${cast}.`,
    continuity ? `Continuity from previous part: ${continuity}` : 'This is the opening part: establish hero, world, and the main threat.',
    `Story: ${part.synopsis} End on cliffhanger: ${part.cliffhanger}`,
    'Panel rhythm: hook, conflict, escalation, action, twist, cliffhanger. Consistent faces and costumes, dramatic varied camera angles (aerial, low angle, extreme close-up, dutch angle, over-shoulder, wide hero shot). Ultra detailed, movie storyboard production sheet, no extra main characters, no watermark.',
  ].join(' ')
}

/**
 * Master prompt video part. Urutan referensi tetap: @Image1 storyboard,
 * @Image2.. character sheet sesuai urutan karakter.
 */
export function buildMasterPrompt(
  p: MovieProjectInput,
  part: MoviePartInput,
  characters: MovieCharacterInput[],
  continuity: string,
): string {
  const refs = characters.map((c, i) => `@Image${i + 2} ${c.name}`).join(', ')
  const panels = storyboardPanels(p.durationSec)
  const beats = [
    'Hook: threat appears, hero reacts',
    'Conflict escalates, dialogue reveals stakes',
    'First clash, power effect erupts',
    'Partner/rival enters, camera whip pan',
    'Revelation line, emblem/power awakens',
    'Enemy attack, hero shield/block in slow motion',
    'Hero counterattack, signature weapon move',
    'Emotional beat, clue about the main arc',
    'Finishing move, gate/threat sealed or escaped',
    `Cliffhanger: ${part.cliffhanger}`,
  ]
  const lines = panels.map((panel, i) => `${panel.label} ${beats[i]}.`)
  return [
    `Generate one continuous ${p.durationSec}-second ${genreStyle(p.genre)} scene in ${p.ratio}, exactly following the 10 storyboard panels in @Image1 in order, smooth professional movie motion, no cuts that break continuity, consistent faces and costumes from ${refs} in every second.`,
    continuity ? `Continuity: ${continuity}` : '',
    `Story Part ${part.partNo} "${part.title}": ${part.synopsis}`,
    ...lines,
    'Audio: clear Indonesian dialogue, cinematic score matching the genre, effects synced to action. Dialogue always louder and clearer than music and effects.',
    `Negative: no face change, no costume change, no extra main characters, no text overlay except final title card, no watermark, no distorted hands, no blurry faces.`,
  ].filter(Boolean).join('\n')
}

/** Ringkasan continuity untuk part berikutnya dari part-part selesai. */
export function buildContinuity(parts: { partNo: number; title: string; synopsis: string; cliffhanger: string; status: string }[]): string {
  const done = parts.filter((x) => x.status === 'done').sort((a, b) => a.partNo - b.partNo)
  if (!done.length) return ''
  const last = done[done.length - 1]
  return `Part ${last.partNo} "${last.title}" berakhir: ${last.cliffhanger} (ringkasan: ${last.synopsis})`
}

export function buildCaption(p: MovieProjectInput, part: MoviePartInput): string {
  const tag = p.title.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  return [
    `${p.title} — Part ${part.partNo} "${part.title}" 🎬`,
    part.synopsis,
    part.cliffhanger,
    `Part berikutnya menyusul, follow biar tidak ketinggalan.`,
    `#${tag} #FilmAksi #SeriesIndonesia #VideoAI #AIVideo #ActionMovie #ReelsIndonesia #FYP #ARKXMOTION`,
  ].join('\n')
}

export function buildThumbnailPrompt(p: MovieProjectInput, characters: MovieCharacterInput[]): string {
  const cast = characters.map((c) => c.name).join(', ')
  return [
    `Epic cinematic movie poster thumbnail, ${p.ratio}, ${genreStyle(p.genre)}, ultra detailed, dramatic composition for social media cover.`,
    `Use the reference character sheets for exact identity and costumes: ${cast}. Hero center front, partner left dynamic pose, villain looming larger in background, main threat/world behind them.`,
    `Bold cinematic title text: ${p.title.toUpperCase()}. High contrast, faces sharp and readable at small thumbnail size, no watermark, no extra text.`,
  ].join(' ')
}

/** Rencana gabung full movie (ffmpeg server) — dieksekusi worker tahap lanjut. */
export function buildMergePlan(p: MovieProjectInput, doneParts: number): string[] {
  return [
    `Intro 3 detik: thumbnail slow zoom + teks emboss ARKX MOTION STUDIO PRESENT + judul ${p.title}`,
    `${doneParts} part digabung xfade energy-flash 0,7 detik antar part (tanpa kartu episode, perpindahan tidak terlihat), audio acrossfade sejajar`,
    'Watermark emboss ARKX MOTION STUDIO transparan pojok kanan bawah sepanjang movie',
    `Backsound sinematik genre ${p.genre}, ducking otomatis di bawah dialog`,
    'Outro bersih: judul + ARKX MOTION STUDIO, fade out',
    'Export 1920x1080 (16:9) / 1080x1920 (9:16), H.264 CRF 22 maxrate 6 Mbps, AAC 192k, faststart',
    'Thumbnail + caption SEO + hashtag per part dan full movie',
  ]
}

// ─── Bible LLM terstruktur ──────────────────────────────────────────────────
export interface MovieBibleCharacter extends MovieCharacterInput {}
export interface MovieBiblePart { partNo: number; title: string; synopsis: string; cliffhanger: string }
export interface MovieBible {
  title: string
  synopsis: string
  arcs: string[]
  characters: MovieBibleCharacter[]
  parts: MovieBiblePart[]
  continuityRules: string[]
}

const teksBersih = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : ''

/** Prompt bible JSON ketat untuk LLM situs (Gemini Studio). */
export function buildBibleLlmPrompt(p: MovieProjectInput): string {
  return [
    `Kamu penulis bible series movie profesional. Buat bible series "${p.title}" genre ${p.genre}, ${p.totalParts} part, tiap part ${p.durationSec} detik, rasio ${p.ratio}.`,
    `Ide user: ${p.idea}`,
    'Jawab HANYA JSON valid Bahasa Indonesia, tanpa markdown, bentuk persis:',
    '{"title":"judul final","synopsis":"sinopsis 3-5 kalimat","arcs":["arc babak 1", "..."],"characters":[{"name":"","role":"","appearance":"penampilan detail untuk character sheet","outfit":"kostum detail","power":"senjata/kekuatan","palette":"palet warna"}],"parts":[{"partNo":1,"title":"","synopsis":"2 kalimat: hook, konflik, aksi, twist","cliffhanger":"kalimat cliffhanger akhir part"}],"continuityRules":["aturan kontinuitas"]}',
    `Aturan: characters 2-4 tokoh utama saja; parts tepat ${p.totalParts} berurutan partNo 1..${p.totalParts}; arcs membagi part per babak (maks 6); tiap part berdiri sebagai tontonan ${p.durationSec} detik dengan hook 3 detik pertama dan cliffhanger detik terakhir; penampilan/kostum/palet harus spesifik dan konsisten supaya character sheet tidak berubah antar part.`,
  ].join('\n')
}

/** Ambil JSON dari jawaban LLM (toleran pagar markdown/teks pengantar). */
export function ekstrakJsonBible(raw: string): unknown {
  const teks = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(teks) } catch { /* cari kurung terluar */ }
  const awal = teks.indexOf('{'); const akhir = teks.lastIndexOf('}')
  if (awal < 0 || akhir <= awal) throw new Error('Jawaban LLM tidak berisi JSON bible.')
  return JSON.parse(teks.slice(awal, akhir + 1))
}

/** Validasi + normalisasi bible LLM. Melempar daftar masalah bila tidak sah. */
export function validasiBible(raw: unknown, p: MovieProjectInput): MovieBible {
  const masalah: string[] = []
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const title = teksBersih(o.title, 120) || p.title
  const synopsis = teksBersih(o.synopsis, 2000)
  if (synopsis.length < 30) masalah.push('sinopsis minimal 30 karakter')
  const arcs = (Array.isArray(o.arcs) ? o.arcs : []).map((x: unknown) => teksBersih(x, 600)).filter(Boolean).slice(0, 6)
  if (!arcs.length) masalah.push('arcs wajib minimal 1 babak')
  const characters: MovieBibleCharacter[] = (Array.isArray(o.characters) ? o.characters : [])
    .slice(0, 4)
    .map((c: any) => ({
      name: teksBersih(c?.name, 80), role: teksBersih(c?.role, 200),
      appearance: teksBersih(c?.appearance, 600), outfit: teksBersih(c?.outfit, 600),
      power: teksBersih(c?.power, 400), palette: teksBersih(c?.palette, 200),
    }))
    .filter((c) => c.name)
  if (characters.length < 2) masalah.push('karakter wajib 2-4 tokoh utama bernama')
  for (const c of characters) {
    if (!c.appearance || !c.outfit) masalah.push(`karakter ${c.name} wajib penampilan + kostum detail`)
  }
  const partsMentah = Array.isArray(o.parts) ? o.parts : []
  const parts: MovieBiblePart[] = partsMentah.map((x: any, i: number) => ({
    partNo: Number(x?.partNo) || i + 1,
    title: teksBersih(x?.title, 160) || `Part ${i + 1}`,
    synopsis: teksBersih(x?.synopsis, 2000),
    cliffhanger: teksBersih(x?.cliffhanger, 600),
  })).sort((a, b) => a.partNo - b.partNo)
  if (parts.length !== p.totalParts) masalah.push(`parts wajib tepat ${p.totalParts}, diterima ${parts.length}`)
  parts.forEach((part, i) => {
    if (part.partNo !== i + 1) masalah.push(`partNo harus berurutan 1..${p.totalParts}`)
    if (part.synopsis.length < 20) masalah.push(`sinopsis part ${part.partNo} terlalu pendek`)
    if (!part.cliffhanger) masalah.push(`cliffhanger part ${part.partNo} wajib diisi`)
  })
  const continuityRules = (Array.isArray(o.continuityRules) ? o.continuityRules : [])
    .map((x: unknown) => teksBersih(x, 400)).filter(Boolean).slice(0, 10)
  if (!continuityRules.length) masalah.push('continuityRules wajib minimal 1 aturan')
  if (masalah.length) throw new Error(`Bible LLM tidak valid: ${[...new Set(masalah)].join('; ')}`)
  return { title, synopsis, arcs, characters, parts, continuityRules }
}

/** Render bible terstruktur jadi teks yang bisa diedit user di UI. */
export function renderBibleText(b: MovieBible): string {
  return [
    `SINOPSIS\n${b.synopsis}`,
    `ARC BESAR\n${b.arcs.map((a) => `- ${a}`).join('\n')}`,
    `KARAKTER\n${b.characters.map((c) => `- ${c.name} (${c.role}): ${c.appearance}. Kostum: ${c.outfit}. Kekuatan: ${c.power}. Palet: ${c.palette}.`).join('\n')}`,
    `DAFTAR PART\n${b.parts.map((x) => `- Part ${x.partNo} "${x.title}": ${x.synopsis} Cliffhanger: ${x.cliffhanger}`).join('\n')}`,
    `ATURAN CONTINUITY\n${b.continuityRules.map((r) => `- ${r}`).join('\n')}`,
  ].join('\n\n')
}

// ─── Merge full movie: batas + keamanan URL ─────────────────────────────────
export const MOVIE_MERGE_LIMITS = {
  maxParts: 20,
  maxTotalDurationSec: 660,
  maxPartBytes: 250 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  introSec: 3,
  outroSec: 2.5,
  xfadeSec: 0.7,
} as const

export type MovieBacksoundMode = 'auto' | 'none' | 'custom'

/**
 * URL media part yang boleh diambil server untuk merge. Hanya URL yang
 * sudah tersimpan di project milik user (server tidak menerima URL dari
 * klien untuk part), dan bentuknya harus https publik port 443 tanpa
 * kredensial, atau path internal R2/disk aplikasi. Host privat ditolak di
 * sini; resolusi DNS anti-SSRF tetap dilakukan fetchSafePublic server.
 */
export function urlMediaMovieAman(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw || raw.length > 2000) return false
  if (raw.startsWith('/api/public/r2-object/') || raw.startsWith('/api/public/r2-file/')) {
    const key = raw.split('/').slice(4).join('/')
    return !!key && !key.includes('..') && !key.includes('\\') && !/[\s\x00-\x1f]/.test(key)
  }
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  if (u.port && Number(u.port) !== 443) return false
  const host = u.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return false
  return true
}

/** Caption full movie SEO + hashtag. */
export function buildFullMovieCaption(p: MovieProjectInput, partCount: number): string {
  const tag = p.title.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  return [
    `${p.title} — Episode 1-${partCount} Full Movie 🎬`,
    p.idea.trim(),
    `#${tag} #FullMovie #FilmAksi #SeriesIndonesia #VideoAI #AIVideo #ActionMovie #ReelsIndonesia #FYP #ARKXMOTION`,
  ].join('\n')
}
