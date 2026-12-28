// ─── Video Faceless/Motion Grafis provider Gemini BYOK ─────────────────────
// Pengguna memasukkan API key Gemini miliknya sendiri; kunci disimpan
// terenkripsi AES-256-GCM (sessionCrypto), tidak pernah dikembalikan utuh,
// tidak pernah masuk log. Pipeline: naskah Gemini -> TTS Gemini per scene ->
// gambar Gemini per scene (faceless) / kartu teks (motion) -> render ffmpeg
// (Ken Burns + caption karaoke ASS) -> simpan Hasil Saya. Tanpa potongan
// saldo ARKX: biaya kuota ditanggung kunci pengguna.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import db from '../db.js'
import { decryptCredential, encryptCredential } from './sessionCrypto.js'
import { mintaGeminiTts, wavDariJawabanTts } from './geminiTts.js'
import { buatAss } from './shortsWorker.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import { createNotification } from './notifications.js'
import {
  hintKunciGemini, jumlahSceneGemini, voiceProvider, type FacelessJobInput,
} from '../../shared/facelessProvider.js'

const execFileAsync = promisify(execFile)
const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
const TEXT_MODEL = 'gemini-3.5-flash'
const IMAGE_MODEL = 'gemini-2.5-flash-image'

db.exec(`
  CREATE TABLE IF NOT EXISTS faceless_gemini_key (
    user_id INTEGER PRIMARY KEY,
    ciphertext TEXT NOT NULL,
    hint TEXT NOT NULL DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS faceless_provider_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    service TEXT NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    stage TEXT NOT NULL DEFAULT '',
    progress INTEGER NOT NULL DEFAULT 0,
    input_json TEXT NOT NULL DEFAULT '{}',
    script_json TEXT NOT NULL DEFAULT '',
    result_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_faceless_provider_job_user ON faceless_provider_job(user_id, status);
`)

function kunciEnkripsi(): string {
  const k = process.env.FACELESS_GEMINI_ENCRYPTION_KEY
    || process.env.NEXABOT_SESSION_ENCRYPTION_KEY
    || process.env.JWT_SECRET || ''
  if (!k) throw new Error('Enkripsi kunci Gemini belum dikonfigurasi server')
  return k
}

export function simpanKunciGemini(userId: number, apiKey: string): string {
  const hint = hintKunciGemini(apiKey)
  db.prepare(
    `INSERT INTO faceless_gemini_key (user_id, ciphertext, hint, updated_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id) DO UPDATE SET ciphertext = excluded.ciphertext,
       hint = excluded.hint, updated_at = CURRENT_TIMESTAMP`,
  ).run(userId, encryptCredential(apiKey.trim(), kunciEnkripsi()), hint)
  return hint
}

export function statusKunciGemini(userId: number): { tersimpan: boolean; hint: string } {
  const row = db.prepare('SELECT hint FROM faceless_gemini_key WHERE user_id = ?').get(userId) as { hint: string } | undefined
  return { tersimpan: !!row, hint: row?.hint || '' }
}

export function hapusKunciGemini(userId: number): void {
  db.prepare('DELETE FROM faceless_gemini_key WHERE user_id = ?').run(userId)
}

/** Hanya untuk pipeline server; jangan pernah kirim hasil ini ke klien/log. */
export function ambilKunciGemini(userId: number): string | null {
  const row = db.prepare('SELECT ciphertext FROM faceless_gemini_key WHERE user_id = ?').get(userId) as { ciphertext: string } | undefined
  if (!row) return null
  try {
    return decryptCredential(row.ciphertext, kunciEnkripsi())
  } catch {
    return null
  }
}

interface Scene { narration: string; imagePrompt: string }
interface Naskah { title: string; scenes: Scene[]; caption: string; hashtags: string[] }

export function parseNaskahGemini(teks: string, maksScene: number): Naskah | null {
  try {
    const bersih = teks.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const j = JSON.parse(bersih)
    const scenes = (Array.isArray(j?.scenes) ? j.scenes : [])
      .map((s: any) => ({
        narration: String(s?.narration || '').trim().slice(0, 300),
        imagePrompt: String(s?.imagePrompt || s?.image_prompt || '').trim().slice(0, 400),
      }))
      .filter((s: Scene) => s.narration)
      .slice(0, maksScene)
    if (!scenes.length) return null
    return {
      title: String(j?.title || 'Video Faceless').slice(0, 120),
      scenes,
      caption: String(j?.caption || '').slice(0, 500),
      hashtags: (Array.isArray(j?.hashtags) ? j.hashtags : []).map((h: any) => String(h).slice(0, 40)).slice(0, 10),
    }
  } catch {
    return null
  }
}

async function panggilGemini(apiKey: string, model: string, body: unknown): Promise<any> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  })
  const data: any = await res.json().catch(() => null)
  if (!res.ok) {
    // Pesan upstream bisa memuat detail kunci: jangan teruskan mentah.
    const sebab = res.status === 400 || res.status === 401 || res.status === 403
      ? 'API key Gemini ditolak — periksa kunci di pengaturan provider'
      : res.status === 429
        ? 'Kuota API key Gemini habis/terbatas — coba lagi nanti atau ganti kunci'
        : `Gemini gagal (HTTP ${res.status})`
    throw new Error(sebab)
  }
  return data
}

function teksJawaban(data: any): string {
  return (data?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('')
}

async function buatNaskah(apiKey: string, input: FacelessJobInput): Promise<Naskah> {
  const scenes = jumlahSceneGemini(input.duration)
  const kata = Math.round(1.8 * input.duration)
  const gaya = input.service === 'motion'
    ? 'Motion grafis edukasi: kartu teks besar, angka, perbandingan'
    : `Video faceless jenis ${input.jenis}`
  const prompt = [
    `Tulis naskah ${gaya} Bahasa Indonesia tentang: ${input.topic}`,
    `Durasi ${input.duration} detik, total narasi maksimal ${kata} kata, tepat ${scenes} scene.`,
    'Hook kuat di scene pertama. Setiap scene: narration (kalimat yang dibacakan persis) dan imagePrompt (prompt gambar vertikal 9:16 Bahasa Inggris, tanpa teks/wajah close-up).',
    'Balas HANYA JSON valid: {"title":"...","scenes":[{"narration":"...","imagePrompt":"..."}],"caption":"...","hashtags":["#..."]}',
  ].join('\n')
  const data = await panggilGemini(apiKey, TEXT_MODEL, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json' },
  })
  const naskah = parseNaskahGemini(teksJawaban(data), scenes)
  if (!naskah) throw new Error('Naskah Gemini tidak terbaca — coba lagi')
  return naskah
}

async function buatGambar(apiKey: string, prompt: string): Promise<Buffer> {
  const data = await panggilGemini(apiKey, IMAGE_MODEL, {
    contents: [{ role: 'user', parts: [{ text: `${prompt}. Vertical 9:16, cinematic, no text, no watermark.` }] }],
    generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
  })
  const part = (data?.candidates?.[0]?.content?.parts || []).find((p: any) => p?.inlineData?.data)
  if (!part) throw new Error('Gambar Gemini kosong untuk satu scene')
  return Buffer.from(part.inlineData.data, 'base64')
}

async function ffmpeg(args: string[]): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
      timeout: 15 * 60_000, maxBuffer: 16 * 1024 * 1024,
    })
  } catch (e: any) {
    throw new Error(`Render ffmpeg gagal: ${String(e?.stderr || e?.message || e).slice(-300)}`)
  }
}

async function durasiFile(file: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-protocol_whitelist', 'file,crypto,pipe', '-v', 'error',
      '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ], { timeout: 30_000 })
    const d = Number(String(stdout).trim())
    return Number.isFinite(d) && d > 0 ? d : 4
  } catch {
    return 4
  }
}

function setJob(id: number, patch: Record<string, unknown>): void {
  const sets = Object.keys(patch).map((k) => `${k} = ?`)
  db.prepare(`UPDATE faceless_provider_job SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(...Object.values(patch), id)
}

async function prosesGemini(id: number): Promise<void> {
  const row = db.prepare('SELECT * FROM faceless_provider_job WHERE id = ?').get(id) as any
  if (!row || row.status !== 'queued') return
  const input = JSON.parse(row.input_json || '{}') as FacelessJobInput
  const apiKey = ambilKunciGemini(row.user_id)
  if (!apiKey) {
    setJob(id, { status: 'failed', stage: 'Gagal', error: 'API key Gemini belum tersimpan — isi dulu di pilihan provider' })
    return
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-faceless-gemini-'))
  try {
    setJob(id, { status: 'running', stage: 'Menulis naskah (Gemini)', progress: 10 })
    const naskah = await buatNaskah(apiKey, input)
    setJob(id, { script_json: JSON.stringify(naskah), stage: 'Membuat suara narasi (Gemini TTS)', progress: 30 })

    const voice = voiceProvider(input.voice)
    const sceneFiles: { video: string; audio: string; seconds: number; narration: string }[] = []
    for (let i = 0; i < naskah.scenes.length; i++) {
      const sc = naskah.scenes[i]
      const res = await mintaGeminiTts(apiKey, { text: sc.narration, voice, delivery: 'energetic' })
      const data: any = await res.json().catch(() => null)
      const wav = res.ok ? wavDariJawabanTts(data) : null
      if (!wav) {
        throw new Error(res.status === 429
          ? 'Kuota API key Gemini habis/terbatas — coba lagi nanti atau ganti kunci'
          : 'Suara narasi Gemini gagal — periksa API key/kuota')
      }
      const audioPath = path.join(dir, `scene-${i}.wav`)
      await fsp.writeFile(audioPath, wav)
      const seconds = Math.max(2, await durasiFile(audioPath))

      const videoPath = path.join(dir, `scene-${i}.mp4`)
      if (input.service === 'faceless') {
        setJob(id, { stage: `Membuat gambar scene ${i + 1}/${naskah.scenes.length} (Gemini)`, progress: 30 + Math.round(40 * (i / naskah.scenes.length)) })
        const img = await buatGambar(apiKey, sc.imagePrompt || input.topic)
        const imgPath = path.join(dir, `scene-${i}.png`)
        await fsp.writeFile(imgPath, img)
        const frames = Math.round(seconds * 30)
        await ffmpeg([
          '-loop', '1', '-i', imgPath, '-i', audioPath,
          '-filter_complex',
          `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z='min(zoom+0.0012,1.18)':d=${frames}:s=720x1280:fps=30[v]`,
          '-map', '[v]', '-map', '1:a', '-t', seconds.toFixed(3),
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', videoPath,
        ])
      } else {
        // Motion grafis: kartu gradien gelap; teks besar dibakar ASS di akhir.
        await ffmpeg([
          '-f', 'lavfi', '-i', `gradients=s=720x1280:c0=0x0B1526:c1=0x123B7A:c2=0x00A8FF:nb_colors=3:speed=0.02:d=${seconds.toFixed(3)}:r=30`,
          '-i', audioPath, '-map', '0:v', '-map', '1:a', '-t', seconds.toFixed(3),
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', videoPath,
        ])
      }
      sceneFiles.push({ video: videoPath, audio: audioPath, seconds, narration: sc.narration })
    }

    setJob(id, { stage: 'Merender video + caption per kata', progress: 85 })
    const listPath = path.join(dir, 'list.txt')
    await fsp.writeFile(listPath, sceneFiles.map((s) => `file '${s.video}'`).join('\n'))
    const gabungPath = path.join(dir, 'gabung.mp4')
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', gabungPath])
    const ass = buatAss(sceneFiles.map((s) => ({ narration: s.narration, seconds: s.seconds })),
      input.service === 'motion' ? 'bold' : 'karaoke', input.service === 'motion' ? 'middle' : 'bottom')
    const assPath = path.join(dir, 'sub.ass')
    await fsp.writeFile(assPath, ass)
    const outPath = path.join(dir, 'out.mp4')
    await ffmpeg([
      '-i', gabungPath, '-vf', `ass=${assPath}`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy', '-movflags', '+faststart', outPath,
    ])
    const buffer = await fsp.readFile(outPath)
    const stored = await storeMedia(buffer, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'faceless-gemini' })
    const url = stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
    setJob(id, { status: 'done', stage: 'Selesai', progress: 100, result_url: url })
    try {
      createNotification({
        userId: row.user_id, type: 'success',
        title: input.service === 'motion' ? 'Motion Grafis selesai' : 'Video Faceless selesai',
        message: `${naskah.title} — video Gemini API kamu sudah jadi.`,
        link: input.service === 'motion' ? '/generate/motion-grafis' : '/generate/faceless',
      })
    } catch { /* notifikasi best-effort */ }
  } catch (e: any) {
    const pesan = String(e?.message || e).slice(0, 400)
    console.error(`[faceless-gemini] job ${id} gagal: ${pesan}`)
    setJob(id, { status: 'failed', stage: 'Gagal', error: pesan })
    try {
      createNotification({
        userId: row.user_id, type: 'error',
        title: 'Video Faceless gagal',
        message: `${pesan}. Tidak ada saldo ARKX yang dipotong.`,
        link: input.service === 'motion' ? '/generate/motion-grafis' : '/generate/faceless',
      })
    } catch { /* best-effort */ }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

let rantai: Promise<void> = Promise.resolve()
const diantre = new Set<number>()
export function kickFacelessGeminiJob(id: number): void {
  if (diantre.has(id)) return
  diantre.add(id)
  rantai = rantai.then(() => prosesGemini(id))
    .catch((e) => console.error('[faceless-gemini] job gagal:', e))
    .finally(() => diantre.delete(id))
}

export function kickQueuedFacelessGeminiJobs(): number {
  const antre = db.prepare(
    "SELECT id FROM faceless_provider_job WHERE status = 'queued' AND provider = 'gemini' ORDER BY id",
  ).all() as { id: number }[]
  for (const q of antre) kickFacelessGeminiJob(q.id)
  // Job running yatim sesudah restart: gagalkan jelas (tanpa potongan saldo).
  db.prepare(
    `UPDATE faceless_provider_job SET status = 'failed', stage = 'Gagal',
       error = 'Server restart saat render — buat ulang, tidak ada saldo dipotong',
       updated_at = CURRENT_TIMESTAMP
     WHERE status = 'running' AND provider = 'gemini'
       AND updated_at < datetime('now', '-30 minutes')`,
  ).run()
  return antre.length
}
