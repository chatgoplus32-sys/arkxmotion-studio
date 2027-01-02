// ─── Test pemasangan hasil job ke Generate Movie ────────────────────────────
// Bug 2 Jan 2027: video part selesai di upstream tidak terpasang ke part.
// DB sementara sendiri, upstream dipalsukan — tidak ada generate berbayar.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-movie-attach.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-movie-attach'

const db = (await import('../server/db.js')).default as any
const { pasangHasilMovieJob } = await import('../server/lib/movieJobAttach.js')
const worker = await import('../server/lib/queueWorker.js')

db.prepare(`INSERT INTO users (id, email, password, name, role, plan) VALUES (1, 'a@test.id', 'x', 'Admin', 'admin', 'pro')`).run()
const proyek = db.prepare(
  `INSERT INTO movie_project (user_id, title) VALUES (1, 'Penjaga Gerbang Kota Hujan')`,
).run()
const projectId = Number(proyek.lastInsertRowid)
db.prepare(
  `INSERT INTO movie_part (project_id, part_no, title, storyboard_url, storyboard_job_id, video_job_id, status)
   VALUES (?, 1, 'Tembok Terakhir', 'https://cdn/sb.png', 'sb-job', 'vid-job', 'generating')`,
).run(projectId)
db.prepare(
  `INSERT INTO movie_character (project_id, name, sheet_job_id) VALUES (?, 'Kaelen', 'sheet-job')`,
).run(projectId)

const bacaPart = () => db.prepare('SELECT * FROM movie_part WHERE project_id = ? AND part_no = 1').get(projectId) as any

test('hasil video done terpasang ke part + status done, idempoten tidak menimpa URL lain', () => {
  const r = pasangHasilMovieJob('vid-job', 'done', 'https://cdn/part1.mp4')
  assert.equal(r.video, 1)
  assert.equal(bacaPart().video_url, 'https://cdn/part1.mp4')
  assert.equal(bacaPart().status, 'done')
  const r2 = pasangHasilMovieJob('vid-job', 'done', 'https://cdn/lain.mp4')
  assert.equal(r2.video, 0)
  assert.equal(bacaPart().video_url, 'https://cdn/part1.mp4')
})

test('hasil sheet done terpasang ke karakter', () => {
  const r = pasangHasilMovieJob('sheet-job', 'done', 'https://cdn/sheet.png')
  assert.equal(r.sheet, 1)
  const c = db.prepare('SELECT * FROM movie_character WHERE project_id = ?').get(projectId) as any
  assert.equal(c.sheet_url, 'https://cdn/sheet.png')
})

test('gagal terminal: part tanpa video jadi failed, part done tidak disentuh', () => {
  db.prepare(
    `INSERT INTO movie_part (project_id, part_no, title, video_job_id, status)
     VALUES (?, 2, 'Part 2', 'vid-gagal', 'generating')`,
  ).run(projectId)
  const r = pasangHasilMovieJob('vid-gagal', 'failed', null)
  assert.equal(r.video, 1)
  const p2 = db.prepare('SELECT * FROM movie_part WHERE project_id = ? AND part_no = 2').get(projectId) as any
  assert.equal(p2.status, 'failed')
  pasangHasilMovieJob('vid-job', 'failed', null)
  assert.equal(bacaPart().status, 'done')
  assert.equal(bacaPart().video_url, 'https://cdn/part1.mp4')
})

test('finalisasi NexaVids server: unduh premium -> simpan, tanpa cleaner', async () => {
  const deps: any = {
    unduhOmni: async () => null,
    unduhVeo: async () => null,
    unduhNexavids: async () => new Response(Buffer.from('fake-mp4'), {
      status: 200, headers: { 'content-type': 'video/mp4' },
    }),
    bersihkan: async () => { throw new Error('cleaner tidak boleh dipanggil untuk NexaVids') },
    simpan: async (buf: Buffer, ext: string, mime: string) => {
      assert.equal(buf.toString(), 'fake-mp4')
      assert.equal(ext, 'mp4')
      assert.equal(mime, 'video/mp4')
      return 'https://cdn/final.mp4'
    },
  }
  assert.equal(await worker.finalisasiHasilNexavids('vid-job', deps), 'https://cdn/final.mp4')
  deps.unduhNexavids = async () => null
  assert.equal(await worker.finalisasiHasilNexavids('vid-job', deps), null)
})
