/**
 * SEGEL repo bersama MAAM:
 * - nama file deterministik & aman,
 * - info repo masuk ke prompt tim,
 * - simpanHasilAgen tidak melempar walau repo tidak tersedia (best-effort).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { namaFileAgen, infoRepoUntukPrompt, simpanHasilAgen } = await import('../server/lib/maamRepo.js')

test('nama file agen deterministik dan aman', () => {
  assert.equal(namaFileAgen(0, 'jerico'), '00-jerico.md')
  assert.equal(namaFileAgen(6, 'DevOps & Security'), '06-devops-security.md')
  assert.equal(namaFileAgen(12, 'Ranie'), '12-ranie.md')
})

test('info repo bisa dibaca tanpa repo nyata', () => {
  const info = infoRepoUntukPrompt(999999)
  assert.match(info, /Repo bersama tim/)
  assert.match(info, /projects\/999999\//)
})

test('simpanHasilAgen best-effort, tidak melempar saat repo kosong', () => {
  assert.doesNotThrow(() =>
    simpanHasilAgen({
      groupId: 999999,
      urutan: 0,
      alias: 'uji',
      peran: 'QA',
      tugas: 'tugas',
      hasil: 'hasil',
    }),
  )
})

test('orchestrator menyimpan hasil tiap agen ke repo', () => {
  const s = fs.readFileSync(new URL('../server/lib/maamOrchestrator.ts', import.meta.url), 'utf8')
  const n = (s.match(/simpanHasilAgen\(/g) || []).length
  assert.ok(n >= 4, `pemanggilan simpanHasilAgen ada di jalur route/paralel/relay/review (${n})`)
  assert.ok(s.includes('infoRepoUntukPrompt(groupId)'), 'info repo masuk konteks prompt')
})
