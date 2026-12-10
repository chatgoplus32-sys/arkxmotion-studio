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

export interface ShortsInput {
  topic: string
  seconds: number
  voiceId: string
  language: string
  tone: string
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

/** Jumlah scene dari durasi: ±8 detik per scene, 3-8 scene. */
export function jumlahScene(seconds: number): number {
  const d = [15, 30, 45, 60].includes(Number(seconds)) ? Number(seconds) : 30
  return Math.min(8, Math.max(3, Math.round(d / 8)))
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
  return {
    topic: String(raw.topic || ''),
    seconds,
    voiceId: String(raw.voiceId || ''),
    language: String(raw.language || 'Indonesia'),
    tone: String(raw.tone || 'edukasi'),
    scenes: jumlahScene(seconds),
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
    `Topik: ${input.topic}`,
    `Total narasi MAKSIMAL ${kata} kata (1,8 kata/detik; WAJIB selesai sebelum detik terakhir). Bagi menjadi tepat ${input.scenes} scene.`,
    'Tiap scene: narration (1-2 kalimat pendek yang mengalir menyambung dari scene sebelumnya) dan imagePrompt (bahasa Inggris, deskripsi visual adegan untuk gambar 9:16, tanpa teks di gambar).',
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

// ── 4. ffmpeg ─────────────────────────────────────────────────────────────
async function durasiAudio(file: string): Promise<number> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  const d = Number(String(stdout).trim())
  return Number.isFinite(d) && d > 0 ? d : 5
}

/** SRT per scene: narasi dipecah ±6 kata, durasinya dibagi rata di scene. */
export function buatSrt(scenes: { narration: string; seconds: number }[]): string {
  const fmt = (t: number) => {
    const ms = Math.max(0, Math.round(t * 1000))
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
  }
  let t = 0
  let n = 0
  const out: string[] = []
  for (const sc of scenes) {
    const kata = sc.narration.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
    const grup: string[] = []
    for (let i = 0; i < kata.length; i += 6) grup.push(kata.slice(i, i + 6).join(' '))
    const per = grup.length ? sc.seconds / grup.length : sc.seconds
    for (const g of grup) {
      n += 1
      out.push(String(n), `${fmt(t)} --> ${fmt(t + per)}`, g, '')
      t += per
    }
  }
  return out.join('\n')
}

async function rakitVideo(
  dir: string,
  scenes: { image: string; audio: string; narration: string }[],
): Promise<Buffer> {
  const srt: { narration: string; seconds: number }[] = []
  const segs: string[] = []
  for (let i = 0; i < scenes.length; i++) {
    const dur = await durasiAudio(path.join(dir, scenes[i].audio))
    srt.push({ narration: scenes[i].narration, seconds: dur })
    const seg = `seg-${i}.mp4`
    const fadeStart = Math.max(0, dur - 0.3)
    await exec('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-i', path.join(dir, scenes[i].image),
      '-i', path.join(dir, scenes[i].audio),
      '-filter_complex',
      `[0:v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,` +
      `zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=720x1280:fps=30,` +
      `format=yuv420p,fade=t=in:st=0:d=0.3,fade=t=out:st=${fadeStart.toFixed(2)}:d=0.3[v]`,
      '-map', '[v]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
      '-c:a', 'aac', '-b:a', '160k', '-shortest', path.join(dir, seg),
    ])
    segs.push(seg)
  }
  fs.writeFileSync(path.join(dir, 'list.txt'), segs.map((s) => `file '${s}'`).join('\n'))
  fs.writeFileSync(path.join(dir, 'subs.srt'), buatSrt(srt))
  await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', 'gabung.mp4'], { cwd: dir })
  await exec('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', 'gabung.mp4',
    '-vf', "subtitles=subs.srt:force_style='FontName=DejaVu Sans,FontSize=15,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1,Alignment=2,MarginV=48'",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', 'final.mp4',
  ], { cwd: dir })
  return fs.readFileSync(path.join(dir, 'final.mp4'))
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
      const buf = await jalankanNexabot('nexabot_elevenlabs', {
        text: script.scenes[i].narration,
        speaker_id: input.voiceId,
        language_code: 'id-id',
      })
      audio[i] = `audio-${i}.mp3`
      fs.writeFileSync(path.join(dir, audio[i]), buf)
      setJob(id, { progress: 15 + perScene * (i + 1), stage: `Voice-over ${i + 1}/${script.scenes.length}` })
    }

    setJob(id, { stage: 'Membuat gambar', progress: 45 })
    const images: string[] = []
    for (let i = 0; i < script.scenes.length; i++) {
      const buf = await jalankanNexabot('nexabot_image', {
        prompt: script.scenes[i].imagePrompt,
        image_model: 'nano_banana_2',
        aspect_ratio: '9:16',
        resolution: '1K',
      })
      images[i] = `img-${i}.jpg`
      fs.writeFileSync(path.join(dir, images[i]), buf)
      setJob(id, { progress: 45 + Math.round(25 * (i + 1) / script.scenes.length), stage: `Gambar ${i + 1}/${script.scenes.length}` })
    }

    setJob(id, { stage: 'Merakit video', progress: 75 })
    const mp4 = await rakitVideo(dir, script.scenes.map((s, i) => ({ image: images[i], audio: audio[i], narration: s.narration })))
    const stored = await storeMedia(mp4, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'shorts' })
    const url = stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
    setJob(id, { status: 'done', stage: 'Selesai', progress: 100, result_url: url })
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
