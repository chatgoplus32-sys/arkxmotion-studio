import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

function harness() {
  const store = new Map<string, string>()
  const exports: any = {}
  const source = read('src/lib/backgroundTasks.ts')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(compiled, {
    exports,
    require: (id: string) => {
      if (id === '@/lib/videoStorage') return { saveVideoBlob: async () => {}, loadVideoBlob: async () => null, deleteVideoBlob: async () => {} }
      if (id === '@/lib/notify') return { notifyResultReady: () => {} }
      throw new Error(`modul tak terduga: ${id}`)
    },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    },
    window: { dispatchEvent: () => true },
    Event,
    AbortController,
    console,
  })
  return exports
}

test('End Task meng-abort proses terdaftar; pindah tab/menu tidak', () => {
  const api = harness()
  const id = api.startGenerationTask({ page: 'motion', model: 'Kling MC', provider: 'dirghi' })
  const signal = api.getGenerationSignal(id)
  assert.equal(signal.aborted, false)
  // Simulasi pindah menu/tab: tidak ada API yang dipanggil, signal tetap hidup.
  assert.equal(api.isGenerationStopped(id), false)
  assert.doesNotThrow(() => api.throwIfGenerationStopped(id))
  assert.equal(api.getActiveTasks().length, 1)

  assert.equal(api.forceStopGenerationTask(id), true)
  assert.equal(signal.aborted, true)
  assert.equal(api.isGenerationStopped(id), true)
  assert.throws(() => api.throwIfGenerationStopped(id), /End Task/)
  assert.equal(api.getActiveTasks().length, 0)
})

test('End Task pada entri upstream ikut menghentikan loop halaman yang sama', () => {
  const api = harness()
  const sesi = api.startGenerationTask({ page: 'motion', model: 'Kling MC', provider: 'dirghi' })
  api.addActiveTask({
    id: 'DS-1', taskId: 'DS-1', roomId: '', token: '', model: 'Kling MC',
    prompt: '', startedAt: Date.now(), page: 'motion', provider: 'dirghi',
  })
  api.forceStopGenerationTask('DS-1')
  assert.equal(api.getGenerationSignal(sesi).aborted, true)
})

test('forceStopAll meng-abort semua proses terdaftar', () => {
  const api = harness()
  const a = api.startGenerationTask({ page: 'motion', model: 'A' })
  const b = api.startGenerationTask({ page: 'clipper', model: 'B' })
  assert.equal(api.forceStopAllGenerationTasks(), 2)
  assert.equal(api.getGenerationSignal(a).aborted, true)
  assert.equal(api.getGenerationSignal(b).aborted, true)
  assert.equal(api.getActiveTasks().length, 0)
})

test('semua halaman generate terdaftar keep-alive, termasuk clipper/dola', () => {
  const keep = read('src/components/layout/KeepAliveRoutes.tsx')
  const tasks = read('src/lib/backgroundTasks.ts')
  for (const p of ['/tools/clipper', '/dashboard/clipping', '/generate/dola-chat', '/tools/weavy-bridge', '/hasil']) {
    assert.ok(keep.includes(`'${p}'`) || tasks.includes(`'${p}'`), `${p} harus keep-alive`)
  }
  assert.match(keep, /arkxmotion-tasks-changed/, 'eviksi mengikuti perubahan task')
  assert.match(keep, /runningPaths\.has\(t\.path\)/, 'halaman dengan task aktif dilindungi')
})

test('tidak ada abort saat unmount / tombol stop di halaman generate', () => {
  for (const f of ['src/pages/ClipperTool.tsx', 'src/pages/Assets.tsx']) {
    assert.ok(!read(f).includes('useEffect(() => () =>') || !/useEffect\(\(\) => \(\) => .*abort/.test(read(f)), `${f} tidak boleh abort saat unmount`)
  }
  for (const f of ['src/pages/BulkFashion.tsx', 'src/pages/UGC.tsx', 'src/pages/WatermarkRemover.tsx']) {
    assert.ok(!read(f).includes('onClick={handleStop}'), `${f} stop hanya lewat Settings`)
    assert.ok(!read(f).includes('engineAbort.current?.abort()} variant'), `${f} stop hanya lewat Settings`)
  }
  assert.match(read('src/pages/Settings.tsx'), /tidak bisa dibatalkan/, 'Settings jujur soal job upstream')
})
