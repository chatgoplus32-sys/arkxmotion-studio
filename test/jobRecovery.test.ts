import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function harness(jobOverride?: any) {
  let token: string | null = 'test'
  let tick: (() => Promise<void>) | undefined
  let visible = false
  let failure: Error | null = null
  const patches: any[] = []
  let polls = 0
  let results = 0
  let lists = 0
  let refunds = 0
  let failuresAdded = 0
  let failuresDismissed = 0
  let lastUniverseAiAlt: string[] | undefined
  const job = jobOverride || { provider: 'nexabot', job_id: 'test-job', page: 'video-edit' }
  const exports: any = {}
  const modules: Record<string, any> = {
    '@/stores/authStore': { useAuthStore: { getState: () => ({ token, refresh: async () => false }) } },
    '@/lib/providerServerKey': { SERVER_KEY: 'server-managed' },
    '@/lib/backgroundTasks': {
      GENERATION_PAGE_PATH: { 'video-edit': '/video-edit' },
      startGenerationTask: () => 'task', removeActiveTask: () => {},
      addResumeFailure: () => { failuresAdded++ }, dismissResumeFailure: () => { failuresDismissed++ }, addResult: () => { results++ },
    },
    '@/lib/pendingCharges': {
      pairPendingCharge: () => {}, hasResumeCharge: () => false,
      takeResumeCharge: () => ({ provider: 'nexabot', usageId: 77, at: Date.now() }),
      clearResumeCharge: () => {},
    },
    '@/lib/nexabot': {
      pollNexabotJob: async () => { polls++; if (failure) throw failure },
      saveNexabotResult: async () => ({ ok: true, url: '/test.mp4' }),
    },
    '@/lib/universeai': {
      pollUniverseAiStatus: async (_id: string, opts: any) => {
        polls++; lastUniverseAiAlt = opts?.altTaskIds
        if (failure) throw failure
        return { url: '/ua.mp4' }
      },
    },
  }
  const source = readFileSync(new URL('../src/lib/jobTracking.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(compiled, {
    exports, require: (id: string) => { assert.ok(modules[id], id); return modules[id] },
    localStorage: { getItem: () => token },
    window: { setInterval: (fn: any) => { tick = fn; return 1 }, clearInterval: () => {}, location: { pathname: '/video-edit' } },
    fetch: async (url: string, options: any) => {
      if (options?.method === 'PATCH') { patches.push(Object.assign(JSON.parse(options.body), { _url: String(url) })); return Response.json({ ok: true }) }
      if (url.includes('/claim/')) return Response.json({ claimed: true })
      if (url.includes('/refund')) { refunds++; return Response.json({ ok: true }) }
      lists++
      return Response.json({ jobs: visible ? [job] : [] })
    },
  })
  return { api: exports, patches, get polls() { return polls }, get results() { return results }, get lists() { return lists }, get refunds() { return refunds }, get lastUniverseAiAlt() { return lastUniverseAiAlt },
    get failuresAdded() { return failuresAdded }, get failuresDismissed() { return failuresDismissed },
    setVisible: () => { visible = true }, setToken: (value: string | null) => { token = value },
    setFailure: (error: Error | null) => { failure = error },
    tick: async () => { tick?.(); await new Promise(resolve => setImmediate(resolve)) },
  }
}

test('periodic recovery discovers jobs after grace and after login', async () => {
  const h = harness()
  h.setToken(null)
  const stop = h.api.startGenerationJobRecovery()
  await h.tick()
  assert.equal(h.lists, 0)
  h.setToken('test')
  await h.tick()
  assert.equal(h.polls, 0)
  h.setVisible()
  await h.tick()
  assert.equal(h.results, 1)
  stop()
})

test('job yang dipantau server (server_poll=1) tidak dipoll/refund browser', async () => {
  // Kasus nyata 23 Des 2026: job extend di antrean server, lalu browser ikut
  // mem-poll dan me-refund potongan yang sedang dipakai server → job gagal
  // dengan "Tiket pembayaran sudah tidak berlaku".
  const h = harness({ provider: 'nexabot', job_id: 'server-job', page: 'video-edit', server_poll: 1 })
  h.setVisible()
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.polls, 0, 'browser tidak boleh mem-poll job milik server')
  assert.equal(h.refunds, 0, 'browser tidak boleh me-refund job milik server')
})

test('network interruption releases job as pending and can resume successfully', async () => {
  const h = harness()
  h.setVisible()
  h.setFailure(new Error('Network timeout'))
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.patches[0].status, 'pending')
  assert.equal(h.refunds, 0, 'interruption bukan kegagalan terminal — saldo tidak boleh direfund')
  h.setFailure(null)
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.results, 1)
})

test('only confirmed provider failure is terminal', async () => {
  const h = harness()
  h.setVisible()
  h.setFailure(Object.assign(new Error('rejected by provider'), { name: 'NexabotJobFailed' }))
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.patches[0].status, 'failed')
  assert.equal(h.refunds, 1, 'kegagalan terminal harus mengembalikan saldo potongan job itu')
})

test('job tidak ditemukan (404/TTL): failed, tidak notifikasi "Perlu diulang", tidak retry', async () => {
  const h = harness()
  h.setVisible()
  h.setFailure(new Error('Job tidak ditemukan'))
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.patches[0].status, 'failed', 'job hilang harus ditandai failed supaya tidak di-retry tiap 30 detik')
  assert.equal(h.refunds, 1, 'job hilang terminal → saldo potongan dikembalikan')
  assert.equal(h.failuresAdded, 0, 'job yang tidak bisa diulang tidak boleh memunculkan notifikasi "Perlu diulang"')
  assert.equal(h.failuresDismissed, 1, 'entri lama dibersihkan')

  // Siklus berikutnya tidak boleh menambah notifikasi lagi.
  await h.api.resumePendingGenerationJobs()
  assert.equal(h.failuresAdded, 0)
})

test('resume ARKX Studio: alt_task_ids diteruskan dan PATCH memakai provider universeai', async () => {
  const h = harness({ provider: 'universeai', job_id: 'ua-1', page: 'image-to-video', alt_task_ids: ['ua-alt'] })
  h.setVisible()
  h.setFailure(Object.assign(new Error('Generate ARKX Studio gagal di server model — saldo kembali.'), { name: 'UniverseAiJobFailed' }))
  await h.api.resumePendingGenerationJobs()
  assert.deepEqual(h.lastUniverseAiAlt, ['ua-alt'], 'ID alternatif satu submit harus diteruskan ke polling resume')
  assert.equal(h.patches[0].status, 'failed')
  assert.match(h.patches[0]._url, /\/universeai\/ua-1/, 'PATCH gagal terminal ARKX Studio tidak boleh jatuh ke provider nexabot')
})
