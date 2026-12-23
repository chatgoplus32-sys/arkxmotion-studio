// ─── ARKX Shorts Studio: worker pipeline ────────────────────────────────────
// Satu "short" dibangun bertahap di server supaya tab boleh ditutup:
//   1. script & rencana scene  → Gemini (relay AI Studio, kunci server)
//   2. voice-over per scene   → ElevenLabs lewat ARKX Nxbot (jalur /elevenlabs)
//   3. gambar per scene       → ARKX Nxbot image (9:16)
//   4. rakit video            → ffmpeg (Ken Burns + subtitle dibakar + audio)
//   5. simpan hasil           → mediaStorage (R2/disk), job jadi done
// Gagal di tahap mana pun: status failed, saldo direfund lewat autoRefundUsage,
// dan pemilik diberi notifikasi. Progres + script disimpan di DB sehingga UI
// bisa poll/resume tanpa menyimpan apa pun di browser.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import db from '../db.js'
import { GEMINI_BASE, studioGeminiKey, studioModelOrder } from './studioAi.js'
import {
  validateNexabotPayload, submitNexabotFeature, fetchNexabotStatus, fetchNexabotDownload,
} from './arkxNexabot.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import { autoRefundUsage } from './autoRefund.js'
import { createNotification } from './notifications.js'

const exec = promisify(execFile)
const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))
const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')

/** Opsi Editing halaman (dipakai route untuk validasi input). */
export const SHORTS_MOTION_API = new Set([
  'auto', 'none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down',
  'rotate', 'shake', 'float', 'pulse', 'drift',
])
export const SHORTS_TRANSITION_API = new Set([
  'mix', 'fade', 'slide', 'zoom', 'wipe', 'circle', 'smooth', 'glitch', 'none',
])
export const SHORTS_ORIENTATION_API = new Set(['portrait', 'landscape'])
export const SHORTS_SUB_COLORS = ['#FFD400', '#39FF14', '#00E5FF', '#FF3B6B', '#FFFFFF', '#FF8A00'] as const

/** Gaya musik pilihan member -> prompt musik Nxbot. */
const MUSIK_PROMPT: Record<string, string> = {
  auto: 'matching the mood of the script',
  epic: 'epic cinematic orchestral trailer music, building drums',
  lofi: 'lo-fi hip hop chill beat',
  pop: 'upbeat pop instrumental',
  dark: 'suspenseful dark ambient tension',
  piano: 'emotional piano',
  corporate: 'corporate tech upbeat',
}

export interface ShortsInput {
  topic: string
  seconds: number
  voiceId: string
  language: string
  tone: string
  /** 'topic' = AI menulis; 'script' = pakai script member sendiri. */
  source?: 'topic' | 'script'
  scriptText?: string
  /** Jumlah gambar/scene (3-10). */
  scenes?: number
  imageStyle?: string
  /** Kecepatan voice ElevenLabs 0,9-1,2. */
  voiceSpeed?: number
  /** karaoke|bold|box|neon|classic|none */
  subStyle?: string
  /** top|middle|bottom */
  subPosition?: string
  motion?: 'auto' | 'none'
  quality?: number
  /** 'auto' atau gaya musik; 'none' = tanpa musik. */
  music?: string
  /** 'smooth' = fade antar scene; 'cut' = potongan keras. */
  transition?: 'smooth' | 'cut'
  /** 'image' atau 'video' (BAWAAN sekarang) = Omni Flash 1.2 t2v per scene. */
  visual?: 'image' | 'video'
  /** portrait (9:16) atau landscape (16:9). */
  orientation?: 'portrait' | 'landscape'
  /** Warna subtitle dari picker halaman (#RRGGBB). */
  subColor?: string
  /** Volume musik latar 0,05-0,4. */
  musicVolume?: number
}
interface Scene { narration: string; imagePrompt: string }
interface Script { title: string; hook: string; scenes: Scene[]; caption: string; hashtags: string }

interface JobRow {
  id: number
  user_id: number
  status: string
  input_json: string
  script_json: string
  result_url: string
  usage_id: number | null
}

/** Jumlah scene dari durasi — sama dengan dashboard Nxbot:
 *  15 dtk = 4, 30 dtk = 7, 45 dtk = 10, 60 dtk = 13 gambar. */
export function jumlahScene(seconds: number): number {
  switch (Number(seconds)) {
    case 15: return 4
    case 30: return 7
    case 45: return 10
    case 60: return 13
    default: return 7
  }
}

/** Batas kata narasi untuk durasi (1,8 kata/detik, sama seperti affiliate). */
export function maksKataShorts(seconds: number): number {
  return Math.round(1.8 * (Number(seconds) || 30))
}

function setJob(id: number, patch: { stage?: string; progress?: number; script_json?: string; result_url?: string; error?: string; status?: string }): void {
  const sets: string[] = []
  const args: unknown[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    sets.push(`${k} = ?`)
    args.push(v)
  }
  sets.push('updated_at = CURRENT_TIMESTAMP')
  db.prepare(`UPDATE shorts_job SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
}

function scriptInput(row: JobRow): ShortsInput & { scenes: number } {
  const raw = JSON.parse(row.input_json || '{}') as Partial<ShortsInput>
  const seconds = [15, 30, 45, 60].includes(Number(raw.seconds)) ? Number(raw.seconds) : 30
  const style = String(raw.subStyle || 'karaoke')
  return {
    topic: String(raw.topic || ''),
    seconds,
    voiceId: String(raw.voiceId || ''),
    language: String(raw.language || 'Indonesia'),
    tone: String(raw.tone || 'edukasi'),
    source: raw.source === 'script' ? 'script' : 'topic',
    scriptText: String(raw.scriptText || '').slice(0, 4000),
    scenes: Math.min(13, Math.max(3, Math.floor(Number(raw.scenes)) || jumlahScene(seconds))),
    imageStyle: String(raw.imageStyle || 'auto'),
    voiceSpeed: Math.min(1.2, Math.max(0.7, Number(raw.voiceSpeed) || 1)),
    subStyle: ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(style) ? style : 'karaoke',
    subPosition: ['top', 'middle', 'bottom'].includes(String(raw.subPosition)) ? String(raw.subPosition) : 'bottom',
    motion: raw.motion === 'none' ? 'none' : 'auto',
    quality: Number(raw.quality) === 1080 ? 1080 : 720,
    music: String(raw.music || 'auto').slice(0, 40),
    transition: ['cut', 'none'].includes(String(raw.transition)) ? 'cut' : 'smooth',
    // Omni Flash 1.2 per scene adalah jalur bawaan (diminta operator 23 Des
    // 2026); 'image' tetap bisa dipilih lewat input.visual bila dikirim.
    visual: raw.visual === 'image' ? 'image' : 'video',
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    subColor: SHORTS_SUB_COLORS.includes(String(raw.subColor || '') as any) ? String(raw.subColor) : '#FFD400',
    musicVolume: Math.min(0.4, Math.max(0.05, Number(raw.musicVolume) || 0.16)),
  }
}

function notifikasi(userId: number, ok: boolean, message: string, link: string): void {
  try {
    createNotification({
      userId,
      type: ok ? 'success' : 'error',
      title: ok ? 'Shorts selesai' : 'Shorts gagal',
      message,
      link,
    })
  } catch { /* notifikasi tidak boleh menggagalkan worker */ }
}

// ── 1. Script ──────────────────────────────────────────────────────────────
async function buatScript(input: ShortsInput & { scenes: number }): Promise<Script> {
  const key = studioGeminiKey()
  if (!key) throw new Error('Kunci Gemini server belum diatur admin')
  const kata = maksKataShorts(input.seconds)
  const prompt = [
    `Buat script YouTube Short vertikal berdurasi ${input.seconds} detik dalam bahasa ${input.language} dengan tone ${input.tone}.`,
    input.source === 'script' && input.scriptText
      ? `Pakai script milik member berikut, rapikan tanda baca dan bagi ke scene tanpa mengubah maksudnya (ringkas bila melebihi durasi): "${input.scriptText}"`
      : `Topik: ${input.topic}`,
    `Total narasi MAKSIMAL ${kata} kata (1,8 kata/detik; WAJIB selesai sebelum detik terakhir). Bagi menjadi tepat ${input.scenes} scene.`,
    'Tiap scene: narration (1-2 kalimat pendek yang mengalir menyambung dari scene sebelumnya) dan imagePrompt (bahasa Inggris, deskripsi visual adegan untuk gambar 9:16, tanpa teks di gambar).',
    `Jumlah scene tepat ${input.scenes}.`,
    `Orientasi video: ${input.orientation === 'landscape' ? '16:9 horizontal' : '9:16 vertikal'} — imagePrompt harus menggambarkan bingkai ${input.orientation === 'landscape' ? '16:9' : '9:16'}.`,
    input.imageStyle && input.imageStyle !== 'auto'
      ? `Gaya gambar untuk SEMUA imagePrompt: ${input.imageStyle}. Tulis di setiap imagePrompt.`
      : 'Gaya gambar: sesuaikan dengan topik (fotorealistis atau ilustrasi yang cocok), konsisten antar scene.',
    'Hook adalah kalimat pembuka yang bikin berhenti scroll (maks 10 kata) dan WAJIB jadi bagian narasi scene pertama.',
    'caption siap posting + hashtags (5-10, dipisah spasi).',
    'Jangan mengarang klaim medis, garansi, 100%, atau superlatif. Bahasa natural, tanpa bullet.',
  ].join('\n')
  const schema = {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      hook: { type: 'STRING' },
      scenes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { narration: { type: 'STRING' }, imagePrompt: { type: 'STRING' } },
          required: ['narration', 'imagePrompt'],
        },
      },
      caption: { type: 'STRING' },
      hashtags: { type: 'STRING' },
    },
    required: ['title', 'hook', 'scenes', 'caption', 'hashtags'],
  }
  let lastError = ''
  for (const model of studioModelOrder('gemini-3.1-flash-lite')) {
    const res = await fetch(`${GEMINI_BASE}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, Accept: 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        systemInstruction: { parts: [{ text: 'Kamu penulis script YouTube Shorts. Output JSON sesuai skema.' }] },
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.8 },
      }),
      signal: AbortSignal.timeout(90_000),
    })
    if (res.status === 404 || res.status === 429) { lastError = `AI HTTP ${res.status}`; continue }
    if (!res.ok) throw new Error(`AI script gagal (HTTP ${res.status})`)
    const data: any = await res.json()
    const teks = (data.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || '').join('')
    const parsed = JSON.parse(teks) as Script
    const scenes = (Array.isArray(parsed.scenes) ? parsed.scenes : [])
      .map((s) => ({ narration: String(s?.narration || '').trim(), imagePrompt: String(s?.imagePrompt || '').trim() }))
      .filter((s) => s.narration)
    if (scenes.length === 0) throw new Error('AI tidak mengembalikan scene yang lengkap')
    return {
      title: String(parsed.title || 'Shorts').slice(0, 120),
      hook: String(parsed.hook || '').slice(0, 200),
      scenes: scenes.slice(0, input.scenes),
      caption: String(parsed.caption || '').slice(0, 1000),
      hashtags: String(parsed.hashtags || '').slice(0, 300),
    }
  }
  throw new Error(`Semua model AI script sedang sibuk${lastError ? ` (${lastError})` : ''}`)
}

// ── 2/3. Nxbot: submit → poll → unduh ──────────────────────────────────────
async function jalankanNexabot(modelId: string, payload: Record<string, unknown>): Promise<Buffer> {
  const valid = validateNexabotPayload(modelId, payload)
  if (!valid.ok) throw new Error('error' in valid ? valid.error : 'Payload ARKX Nxbot tidak valid')
  const sub = await submitNexabotFeature(valid.value)
  if (!sub.ok) throw new Error('error' in sub ? sub.error : 'Generate ARKX Nxbot gagal')
  if (sub.completed && sub.resultUrl) {
    const res = await fetch(sub.resultUrl, { signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new Error(`Gagal mengunduh hasil ARKX Nxbot (HTTP ${res.status})`)
    return Buffer.from(await res.arrayBuffer())
  }
  const taskId = sub.upstreamTaskId
  const accountId = sub.accountId
  const tenggat = Date.now() + 8 * 60 * 1000
  while (Date.now() < tenggat) {
    const st = await fetchNexabotStatus(valid.value.kind, taskId, accountId)
    if (st.state === 'success') {
      if (st.resultUrl) {
        const res = await fetch(st.resultUrl, { signal: AbortSignal.timeout(120_000) })
        if (res.ok) return Buffer.from(await res.arrayBuffer())
      }
      const resp = await fetchNexabotDownload(valid.value.kind, taskId, accountId)
      if (resp) return Buffer.from(await resp.arrayBuffer())
      throw new Error('Hasil ARKX Nxbot kosong')
    }
    if (st.state === 'failed') throw new Error(st.error || 'Generate ARKX Nxbot gagal')
    await tidur(3000)
  }
  throw new Error('Waktu tunggu ARKX Nxbot habis')
}

/**
 * Ulangi langkah Nxbot yang gagal SESAAAT (cooldown akun kreatif upstream,
 * 502/503/504, timeout, koneksi putus, submit belum terkonfirmasi). Upstream
 * 23 Des 2026 membalas "All creative accounts are temporarily unavailable
 * (cooldown)" secara berkala; tanpa retry, satu short yang utuh langsung
 * gagal hanya karena jendela cooldown. Saldo selalu direfund upstream bila
 * submit tidak menghasilkan job.
 */
async function jalankanNexabotTahanGangguan(
  modelId: string,
  payload: Record<string, unknown>,
  label: string,
  maks = 5,
): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await jalankanNexabot(modelId, payload)
    } catch (e: any) {
      const pesan = String(e?.message || e)
      const transient = /cooldown|temporarily unavailable|belum terkonfirmasi|502|503|504|timeout|ECONNRESET|fetch failed/i.test(pesan)
      if (!transient || attempt >= maks) throw e
      const jeda = Math.min(120_000, 20_000 * attempt)
      console.warn(`[shorts] ${label} gagal sesaat (${pesan.slice(0, 100)}) — ulang ${attempt + 1}/${maks} dalam ${Math.round(jeda / 1000)}s`)
      await tidur(jeda)
    }
  }
}


// ── 4. ffmpeg ─────────────────────────────────────────────────────────────
async function durasiAudio(file: string): Promise<number> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  const d = Number(String(stdout).trim())
  return Number.isFinite(d) && d > 0 ? d : 5
}

/** Format waktu ASS: H:MM:SS.cc */
function assTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100))
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`
}

/** Bersihkan teks untuk ASS (tag override `{}` dan baris baru). */
function assEscape(text: string): string {
  return text.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * Subtitle ASS dengan sinkronisasi per kata (karaoke) dan gaya ala dashboard:
 * karaoke / bold / box / neon / classic / none, posisi atas/tengah/bawah.
 * Waktu tiap kata dibagi proporsional sesuai panjang huruf dalam scene-nya,
 * jadi sorotan bergerak mengikuti kata yang sedang diucapkan.
 */
export function buatAss(
  scenes: { narration: string; seconds: number }[],
  style = 'karaoke',
  position = 'bottom',
  colorHex = '#FFD400',
): string {
  // #RRGGBB -> &H00BBGGRR (format warna ASS: AABBGGRR).
  const hex = /^#[0-9a-f]{6}$/i.test(colorHex) ? colorHex.slice(1) : 'FFD400'
  const warna = `&H00${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toUpperCase()
  if (style === 'none') return ''
  const align = position === 'top' ? 8 : position === 'middle' ? 5 : 2
  const marginV = position === 'top' ? 64 : position === 'middle' ? 0 : 56
  // Warna ASS = &HAABBGGRR. Kuning #FACC15 -> &H0015CCFA.
  const preset: Record<string, { size: number; bold: number; primary: string; secondary: string; outline: number; shadow: number; border: number; back: string }> = {
    karaoke: { size: 34, bold: 1, primary: warna, secondary: '&H00FFFFFF', outline: 2, shadow: 1, border: 1, back: '&H80000000' },
    bold: { size: 40, bold: 1, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 3, shadow: 2, border: 1, back: '&H80000000' },
    box: { size: 34, bold: 1, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 0, shadow: 0, border: 3, back: '&HA0000000' },
    neon: { size: 36, bold: 1, primary: '&H00FFFF00', secondary: '&H00FFFF00', outline: 3, shadow: 3, border: 1, back: '&H80000000' },
    classic: { size: 26, bold: 0, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 2, shadow: 1, border: 1, back: '&H80000000' },
  }
  const st = preset[style] || preset.karaoke
  const header = [
    '[Script Info]', 'ScriptType: v4.00+', 'WrapStyle: 1', 'ScaledBorderAndShadow: yes', 'PlayResX: 720', 'PlayResY: 1280', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,DejaVu Sans,${st.size},${st.primary},${st.secondary},&H00000000,${st.back},${st.bold},0,0,0,100,100,0,0,${st.border},${st.outline},${st.shadow},${align},24,24,${marginV},1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  let t = 0
  for (const sc of scenes) {
    const kata = assEscape(sc.narration).split(' ').filter(Boolean)
    const grup: string[][] = []
    for (let i = 0; i < kata.length; i += 3) grup.push(kata.slice(i, i + 3))
    const per = grup.length ? sc.seconds / grup.length : sc.seconds
    for (const g of grup) {
      const total = g.reduce((n, w) => n + w.length + 1, 0)
      let teks = ''
      for (const w of g) {
        const cs = Math.max(1, Math.round((per * 100 * (w.length + 1)) / total))
        teks += `{\\k${cs}}${w} `
      }
      header.push(`Dialogue: 0,${assTime(t)},${assTime(t + per)},Default,,0,0,0,,${teks.trim()}`)
      t += per
    }
  }
  return header.join('\n') + '\n'
}

export async function rakitVideo(
  dir: string,
  scenes: { image?: string; video?: string; audio: string; narration: string }[],
  opts: { width: number; height: number; motion?: string; subStyle: string; subPosition: string; subColor?: string; musicVolume?: number; musik?: string | null; transition?: 'smooth' | 'cut' },
): Promise<{ buffer: Buffer; seconds: number }> {
  const W = opts.width, H = opts.height
  const srt: { narration: string; seconds: number }[] = []
  const segs: string[] = []
  for (let i = 0; i < scenes.length; i++) {
    const dur = await durasiAudio(path.join(dir, scenes[i].audio))
    srt.push({ narration: scenes[i].narration, seconds: dur })
    const seg = `seg-${i}.mp4`
    const fadeStart = Math.max(0, dur - 0.3)
    const video = !!scenes[i].video
    // Video AI bisa lebih pendek dari narasi (upstream membulatkan durasi):
    // tpad menahan frame terakhir sampai narasi selesai, bukan -shortest
    // yang justru memotong suara di tengah kalimat.
    const gerak = video
      ? `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,tpad=stop_mode=clone:stop_duration=${dur.toFixed(2)}`
      : opts.motion === 'none'
        ? `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`
        : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},` +
          `zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=30`
    await exec('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      ...(video ? ['-i', path.join(dir, scenes[i].video!)] : ['-loop', '1', '-i', path.join(dir, scenes[i].image!)]),
      '-i', path.join(dir, scenes[i].audio),
      '-filter_complex',
      `[0:v]${gerak},trim=duration=${dur.toFixed(2)},setpts=PTS-STARTPTS,format=yuv420p${opts.transition === 'cut' ? '' : `,fade=t=in:st=0:d=0.3,fade=t=out:st=${fadeStart.toFixed(2)}:d=0.3`}[v]`,
      '-map', '[v]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
      '-c:a', 'aac', '-b:a', '160k', '-shortest', path.join(dir, seg),
    ])
    segs.push(seg)
  }
  fs.writeFileSync(path.join(dir, 'list.txt'), segs.map((s) => `file '${s}'`).join('\n'))
  await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', 'gabung.mp4'], { cwd: dir })

  const ass = buatAss(srt, opts.subStyle, opts.subPosition, opts.subColor)
  if (ass) fs.writeFileSync(path.join(dir, 'subs.ass'), ass)
  const adaMusik = !!opts.musik
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', 'gabung.mp4']
  if (adaMusik) args.push('-i', opts.musik!)
  const vf = ass ? ['-vf', 'ass=subs.ass'] : []
  if (adaMusik) {
    args.push(
      '-filter_complex',
      `[0:a]asplit=2[voice][sc];[1:a]volume=${Math.min(0.4, Math.max(0.05, opts.musicVolume ?? 0.4))},aloop=loop=-1:size=2147483647[m];[m][sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=400[duck];[voice][duck]amix=inputs=2:duration=first:dropout_transition=2[a]`,
      ...vf, '-map', '0:v', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-b:a', '192k', 'final.mp4',
    )
  } else {
    args.push(...vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', 'final.mp4')
  }
  await exec('ffmpeg', args, { cwd: dir })
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(dir, 'final.mp4')])
  const seconds = Math.round((Number(String(stdout).trim()) || 0) * 10) / 10
  return { buffer: fs.readFileSync(path.join(dir, 'final.mp4')), seconds }
}

// ── Orkestrasi job ────────────────────────────────────────────────────────
async function proses(id: number): Promise<void> {
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(id) as JobRow | undefined
  if (!row || row.status !== 'queued') return
  const input = scriptInput(row)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-shorts-'))
  try {
    setJob(id, { status: 'running', stage: 'Membuat script', progress: 5 })
    const script = await buatScript(input)
    setJob(id, { script_json: JSON.stringify(script), stage: 'Membuat voice-over', progress: 15 })

    const perScene = Math.max(8, Math.round(65 / script.scenes.length))
    const audio: string[] = []
    for (let i = 0; i < script.scenes.length; i++) {
      // `language` membuat relay memilih jalur API resmi NexaVoice
      // (POST /api/v1/voice) yang mendukung parameter ini dan terbukti
      // jalan, bukan endpoint web /api/generators/voice yang bisa 500.
      const buf = await jalankanNexabotTahanGangguan('nexabot_elevenlabs', {
        text: script.scenes[i].narration,
        speaker_id: input.voiceId,
        language_code: 'id-id',
        language: String(input.language || 'indonesian').toLowerCase(),
        speed: input.voiceSpeed,
      }, 'Voice-over', 5)
      audio[i] = `audio-${i}.mp3`
      fs.writeFileSync(path.join(dir, audio[i]), buf)
      setJob(id, { progress: 15 + perScene * (i + 1), stage: `Voice-over ${i + 1}/${script.scenes.length}` })
    }

    const pakaiVideo = input.visual === 'video'
    setJob(id, { stage: pakaiVideo ? 'Membuat video per scene' : 'Membuat gambar', progress: 45 })
    const visuals: { image?: string; video?: string }[] = []
    for (let i = 0; i < script.scenes.length; i++) {
      if (pakaiVideo) {
        // Durasi video mengikuti panjang voice-over scene (dipotong lagi saat rakit).
        const dur = Math.min(60, Math.max(5, Math.ceil(await durasiAudio(path.join(dir, audio[i])))))
        const buf = await jalankanNexabotTahanGangguan('omni_flash', {
          model: 'omni_flash',
          mode: 't2v',
          prompt: `${script.scenes[i].imagePrompt}. Vertical 9:16 short, natural cinematic camera motion.`,
          aspect_ratio: '9:16',
          resolution: input.quality === 1080 ? 1080 : 720,
          duration: dur,
        }, 'Video scene', 3)
        visuals[i] = { video: `vid-${i}.mp4` }
        fs.writeFileSync(path.join(dir, visuals[i].video!), buf)
      } else {
        const buf = await jalankanNexabot('nexabot_image', {
          prompt: script.scenes[i].imagePrompt,
          image_model: 'nano_banana_2',
          aspect_ratio: '9:16',
          resolution: '1K',
        })
        visuals[i] = { image: `img-${i}.jpg` }
        fs.writeFileSync(path.join(dir, visuals[i].image!), buf)
      }
      setJob(id, { progress: 45 + Math.round(25 * (i + 1) / script.scenes.length), stage: `${pakaiVideo ? 'Video' : 'Gambar'} ${i + 1}/${script.scenes.length}` })
    }

    let musik: string | null = null
    if (input.music && input.music !== 'none') {
      setJob(id, { stage: 'Membuat musik latar', progress: 72 })
      try {
        const buf = await jalankanNexabot('nexabot_music', {
          prompt: `instrumental background music, ${MUSIK_PROMPT[input.music] || input.tone}, no vocals, loopable`,
        })
        musik = 'music.mp3'
        fs.writeFileSync(path.join(dir, musik), buf)
      } catch (e) {
        // Musik hanya pemanis: jangan gagalkan short yang sudah jadi.
        console.warn('[shorts] musik latar dilewati:', (e as Error)?.message)
        musik = null
      }
    }

    setJob(id, { stage: 'Merakit video', progress: 75 })
    const hasilRakit = await rakitVideo(
      dir,
      script.scenes.map((s, i) => ({ ...visuals[i], audio: audio[i], narration: s.narration })),
      {
        ...(() => {
          const pendek = input.quality === 1080 ? 1080 : 720
          const panjang = input.quality === 1080 ? 1920 : 1280
          return input.orientation === 'landscape'
            ? { width: panjang, height: pendek }
            : { width: pendek, height: panjang }
        })(),
        motion: input.motion, subStyle: input.subStyle || 'karaoke', subPosition: input.subPosition || 'bottom',
        subColor: input.subColor, musicVolume: input.musicVolume, musik, transition: input.transition || 'smooth',
      },
    )
    const stored = await storeMedia(hasilRakit.buffer, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'shorts' })
    const url = stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
    // Simpan durasi hasil supaya UI bisa menampilkan berapa detik videonya.
    setJob(id, {
      status: 'done', stage: 'Selesai', progress: 100, result_url: url,
      script_json: JSON.stringify({ ...script, renderedSeconds: hasilRakit.seconds }),
    })
    notifikasi(row.user_id, true, `${script.title} — short kamu sudah jadi dan bisa diunduh.`, '/generate/shorts')
  } catch (err: any) {
    const pesan = String(err?.message || err).slice(0, 500)
    setJob(id, { status: 'failed', stage: 'Gagal', error: pesan })
    if (row.usage_id) {
      try { autoRefundUsage('nexabot_usage', 'nexabot_balance', row.usage_id) } catch { /* refund dicatat terpisah */ }
    }
    notifikasi(row.user_id, false, `Short gagal dibuat: ${pesan}. Saldo otomatis dikembalikan.`, '/generate/shorts')
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* abaikan */ }
  }
}

// Satu job berat (ffmpeg) pada satu waktu; sisanya antre berurutan.
let rantai: Promise<void> = Promise.resolve()

/** Masukkan job ke antrean proses. Tidak melempar. */
export function kickShortsJob(id: number): void {
  rantai = rantai.then(() => proses(id)).catch((e) => console.error('[shorts] job gagal:', e))
}

/**
 * Pemulihan saat boot: job yang masih `running` dianggap mati bersama proses
 * lama → gagal + refund; job `queued` dimasukkan lagi ke antrean.
 */
export function pulihkanShortsJobs(): void {
  const mati = db.prepare("SELECT id, user_id, usage_id FROM shorts_job WHERE status = 'running'").all() as JobRow[]
  for (const m of mati) {
    setJob(m.id, { status: 'failed', stage: 'Gagal', error: 'Server restart saat proses berjalan' })
    if (m.usage_id) { try { autoRefundUsage('nexabot_usage', 'nexabot_balance', m.usage_id) } catch { /* abaikan */ } }
    notifikasi(m.user_id, false, 'Short gagal karena server restart. Saldo otomatis dikembalikan.', '/generate/shorts')
  }
  const antre = db.prepare("SELECT id FROM shorts_job WHERE status = 'queued' ORDER BY id").all() as { id: number }[]
  for (const q of antre) kickShortsJob(q.id)
}
