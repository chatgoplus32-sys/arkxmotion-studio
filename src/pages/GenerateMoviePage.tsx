/**
 * Generate Movie Muse 2.0 — satu tools series movie:
 * ide → bible → character sheet detail → storyboard per part →
 * master prompt → video part (ARKXVids 2.0) → lanjut part → full movie.
 * Di balik flag GENERATE_MOVIE_MUSE2_ENABLED (default OFF).
 * Biaya jujur: Rp500 per generate gambar/video (0,5 Premium Credit).
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { chargeNexabotWallet, refundNexabotWallet, fetchNexabotWallet } from '@/lib/nexabotWallet'
import {
  MOVIE_GENRES, estimateMovieCost,
  type MovieGenre, type MovieRatio,
} from '../../shared/generateMovie'

async function api(token: string | null, path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`/api/generate-movie${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`)
  return data
}

async function urlKeDataUri(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new Error('Gagal membaca gambar referensi'))
    r.readAsDataURL(blob)
  })
}

export default function GenerateMoviePage() {
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  const [projects, setProjects] = useState<any[]>([])
  const [project, setProject] = useState<any | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [form, setForm] = useState({ title: '', idea: '', genre: 'action' as MovieGenre, ratio: '16:9' as MovieRatio, totalParts: 5, durationSec: 30 })
  const [charForm, setCharForm] = useState({ name: '', role: '', appearance: '', outfit: '', power: '', palette: '' })
  const [partForm, setPartForm] = useState({ partNo: 1, title: '', synopsis: '', cliffhanger: '' })
  const [prompts, setPrompts] = useState<{ storyboard?: string; master?: string; caption?: string }>({})
  const [mergePlan, setMergePlan] = useState<any | null>(null)
  const [backsoundMode, setBacksoundMode] = useState<'auto' | 'none' | 'custom'>('auto')
  const [customBacksoundUrl, setCustomBacksoundUrl] = useState('')
  const [mergeJob, setMergeJob] = useState<any | null>(null)

  const muat = useCallback(async () => {
    if (!token) return
    const data = await api(token, '/projects')
    setProjects(data.projects || [])
  }, [token])

  useEffect(() => { muat().catch((e) => setError(String(e.message || e))) }, [muat])

  const jalan = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError('')
    try { await fn() } catch (e: any) { setError(String(e?.message || e)) } finally { setBusy('') }
  }

  /**
   * Satu generate ARKXVids (img/i2v) lewat relay + tiket wallet yang ada.
   * onSubmitted dipanggil SEGERA sesudah submit diterima supaya jobId
   * tercatat ke part/karakter sebelum polling — polling berhenti, tab
   * reload, atau save gagal tidak lagi mengyatimkan hasil (worker server
   * memasang hasil ke part, tombol Ambil Hasil mengambil tanpa bayar lagi).
   */
  const generateArkxvids = async (mode: 'img' | 'i2v', prompt: string, images: string[], filename: string,
    onSubmitted?: (jobId: string) => Promise<void>,
    onTerminalFailed?: (jobId: string) => Promise<void>) => {
    if (!token) throw new Error('Login dulu.')
    const lib = await import('@/lib/nexabot')
    const wallet = await fetchNexabotWallet(token).catch(() => null)
    // Pola ARKXVids live (Image to Video/Edit Image): admin skip saldo,
    // relay server membebaskan tiket untuk admin (upstream tetap 0,5 PC
    // dari pool server). Member tetap /deduct Rp500/Premium Credit.
    const isAdmin = user?.role === 'admin'
    const charge = isAdmin
      ? { usageId: null as number | null }
      : await chargeNexabotWallet(token, mode === 'img' ? 'nexavids_img' : 'nexavids_i2v')
    const auth: any = wallet?.server_key?.available || isAdmin
      ? { master: true, ticket: charge.usageId }
      : { apiKey: lib.getNexabotApiKey() || undefined, ticket: charge.usageId }
    let jobIdTerakhir = ''
    try {
      const submitted = await lib.submitNexabotNexavids({
        mode, prompt, aspectRatio: project.ratio,
        durationSec: mode === 'i2v' ? project.duration_sec : undefined,
        images: images.length ? images : undefined,
      }, auth)
      if (!submitted.ok || !submitted.jobId) throw new Error(submitted.error || 'Submit ARKXVids gagal')
      jobIdTerakhir = submitted.jobId
      if (onSubmitted) await onSubmitted(submitted.jobId).catch(() => null)
      await lib.pollNexabotJob(submitted.jobId, auth, undefined, {
        path: `/nexavids/job/${submitted.jobId}`, maxAttempts: 1400,
        maxTotalMs: 90 * 60 * 1000, stuckMs: 45 * 60 * 1000,
      })
      const saved = await lib.saveNexabotResult(submitted.jobId, auth, filename, `/nexavids/save/${submitted.jobId}`, { aspectRatio: project.ratio })
      if (!saved.ok || !saved.url) throw new Error(saved.error || 'Simpan hasil gagal')
      return { url: saved.url, jobId: submitted.jobId }
    } catch (e: any) {
      // Refund hanya bila job benar-benar gagal terminal / belum ter-submit.
      // Polling macet/sesi kedaluwarsa/transient: job bisa masih jalan dan
      // selesai di upstream — refund di sini membuat hasil yatim + saldo
      // kembali padahal video jadi. Worker server me-refund bila terminal.
      const terminal = e?.name === 'NexabotJobFailed' || /submit|gagal di upstream|status failed/i.test(String(e?.message || ''))
      if (charge.usageId && terminal) await refundNexabotWallet(token, charge.usageId).catch(() => null)
      if (terminal && onTerminalFailed && jobIdTerakhir) await onTerminalFailed(jobIdTerakhir).catch(() => null)
      throw e
    }
  }

  /** Ambil hasil job yang sudah ter-submit tanpa generate/bayar ulang. */
  const ambilHasilJob = async (jobId: string, filename: string) => {
    if (!token) throw new Error('Login dulu.')
    const lib = await import('@/lib/nexabot')
    const wallet = await fetchNexabotWallet(token).catch(() => null)
    const isAdmin = user?.role === 'admin'
    const auth: any = wallet?.server_key?.available || isAdmin
      ? { master: true, ticket: null }
      : { apiKey: lib.getNexabotApiKey() || undefined, ticket: null }
    await lib.pollNexabotJob(jobId, auth, undefined, {
      path: `/nexavids/job/${jobId}`, maxAttempts: 1400,
      maxTotalMs: 90 * 60 * 1000, stuckMs: 45 * 60 * 1000,
    })
    const saved = await lib.saveNexabotResult(jobId, auth, filename, `/nexavids/save/${jobId}`, { aspectRatio: project.ratio })
    if (!saved.ok || !saved.url) throw new Error(saved.error || 'Simpan hasil gagal')
    return { url: saved.url, jobId }
  }

  const estimate = estimateMovieCost({
    characterCount: project?.characters?.length ?? 3,
    partCount: project?.total_parts ?? form.totalParts,
  })

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4">
      <header>
        <h1 className="text-2xl font-bold">Generate Movie Muse 2.0</h1>
        <p className="text-sm opacity-80">
          Satu tools series movie: ide → bible → character sheet detail → storyboard →
          master prompt → video part → full movie. Mesin ARKXVids 2.0,
          Rp500 per generate gambar/video (0,5 Premium Credit, durasi s/d 30 detik).
          Estimasi project ini: {estimate.totalGenerate} generate = Rp{estimate.totalRp.toLocaleString('id-ID')}
          {' '}({estimate.totalPremiumCredit} Premium Credit).
        </p>
      </header>
      {error && <div className="rounded border border-red-500/50 p-3 text-sm">{error}</div>}
      {busy && <div className="rounded border p-3 text-sm">⏳ {busy}… jangan tutup halaman, job tetap tercatat.</div>}

      <section className="space-y-3 rounded-xl border p-4">
        <h2 className="font-semibold">1. Ide Series</h2>
        <input className="w-full rounded border bg-transparent p-2" placeholder="Judul, mis. Penjaga Gerbang: 60 Malam"
          value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <textarea className="w-full rounded border bg-transparent p-2" rows={3} placeholder="Ide cerita…"
          value={form.idea} onChange={(e) => setForm({ ...form, idea: e.target.value })} />
        <div className="flex flex-wrap gap-2">
          <select className="rounded border bg-transparent p-2" value={form.genre}
            onChange={(e) => setForm({ ...form, genre: e.target.value as MovieGenre })}>
            {MOVIE_GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select className="rounded border bg-transparent p-2" value={form.ratio}
            onChange={(e) => setForm({ ...form, ratio: e.target.value as MovieRatio })}>
            <option value="16:9">16:9 Movie</option><option value="9:16">9:16 Reels/TikTok</option>
          </select>
          <label className="p-2 text-sm">Part <input type="number" min={1} max={60} className="w-16 rounded border bg-transparent p-1"
            value={form.totalParts} onChange={(e) => setForm({ ...form, totalParts: Number(e.target.value) })} /></label>
          <label className="p-2 text-sm">Detik/part <input type="number" min={4} max={30} className="w-16 rounded border bg-transparent p-1"
            value={form.durationSec} onChange={(e) => setForm({ ...form, durationSec: Number(e.target.value) })} /></label>
          <button className="rounded bg-primary px-4 py-2 text-primary-foreground" disabled={!!busy}
            onClick={() => jalan('Membuat project + bible', async () => {
              const data = await api(token, '/projects', 'POST', form)
              setProject(data.project); await muat()
            })}>Buat Project + Bible</button>
        </div>
        {projects.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {projects.map((p) => (
              <button key={p.id} className="rounded border px-3 py-1 text-sm" onClick={() => jalan('Memuat project', async () => {
                const data = await api(token, `/projects/${p.id}`); setProject(data.project)
              })}>{p.title}</button>
            ))}
          </div>
        )}
      </section>

      {project && (
        <>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">2. Bible Series — {project.title}</h2>
            <textarea className="w-full rounded border bg-transparent p-2" rows={8} value={project.bible}
              onChange={(e) => setProject({ ...project, bible: e.target.value })} />
            <div className="flex flex-wrap gap-2">
            <button className="rounded bg-primary px-4 py-2 text-primary-foreground" disabled={!!busy}
              onClick={() => jalan('Membuat bible AI (Gemini, tanpa potong saldo)', async () => {
                try {
                  const data = await api(token, `/projects/${project.id}/bible-ai`, 'POST', {})
                  setProject(data.project)
                } catch (e: any) {
                  // Fallback draft dari server tetap dimuat supaya bisa diedit.
                  const data = await api(token, `/projects/${project.id}`).catch(() => null)
                  if (data?.project) setProject(data.project)
                  throw e
                }
              })}>Buat Bible Otomatis (AI)</button>
            <button className="rounded border px-4 py-2" disabled={!!busy}
              onClick={() => jalan('Menyimpan bible', async () => {
                const data = await api(token, `/projects/${project.id}`, 'PATCH', { bible: project.bible })
                setProject(data.project)
              })}>Simpan Bible</button>
            </div>
            <p className="text-xs opacity-70">Bible AI memakai kuota harian AI Studio (biaya operator), tanpa potong saldo. Karakter + rencana part terisi otomatis dan tetap bisa diedit. Bila AI gagal, draft terstruktur diisi sebagai fallback.</p>
          </section>

          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">3. Karakter + Character Sheet Detail (Rp500/sheet)</h2>
            <div className="grid gap-2 md:grid-cols-2">
              {(['name', 'role', 'appearance', 'outfit', 'power', 'palette'] as const).map((k) => (
                <input key={k} className="rounded border bg-transparent p-2" placeholder={k}
                  value={charForm[k]} onChange={(e) => setCharForm({ ...charForm, [k]: e.target.value })} />
              ))}
            </div>
            <button className="rounded bg-primary px-4 py-2 text-primary-foreground" disabled={!!busy}
              onClick={() => jalan('Menambah karakter', async () => {
                const data = await api(token, `/projects/${project.id}/characters`, 'POST', charForm)
                setProject(data.project)
              })}>Tambah Karakter</button>
            <div className="grid gap-3 md:grid-cols-2">
              {project.characters.map((c: any) => (
                <div key={c.id} className="space-y-2 rounded border p-3">
                  <div className="font-medium">{c.name} — {c.role}</div>
                  {c.sheet_url && <img src={c.sheet_url} alt={`Character sheet ${c.name}`} className="w-full rounded" />}
                  <button className="rounded border px-3 py-1 text-sm" disabled={!!busy}
                    onClick={() => jalan(`Generate character sheet ${c.name}`, async () => {
                      const data = await api(token, `/projects/${project.id}/characters/${c.id}/sheet-prompt`)
                      const hasil = await generateArkxvids('img', data.sheetPrompt, [], `movie-sheet-${c.id}.png`,
                        async (jobId) => {
                          const catat = await api(token, `/projects/${project.id}/characters/${c.id}`, 'PATCH', { sheetJobId: jobId })
                          setProject(catat.project)
                        })
                      const simpan = await api(token, `/projects/${project.id}/characters/${c.id}`, 'PATCH',
                        { sheetUrl: hasil.url, sheetJobId: hasil.jobId })
                      setProject(simpan.project)
                    })}>{c.sheet_url ? 'Regenerate Sheet' : 'Generate Sheet Detail'}</button>
                  {c.sheet_job_id && !c.sheet_url && (
                    <button className="rounded border px-3 py-1 text-sm" disabled={!!busy}
                      onClick={() => jalan(`Mengambil hasil sheet ${c.name}`, async () => {
                        const hasil = await ambilHasilJob(c.sheet_job_id, `movie-sheet-${c.id}.png`)
                        const simpan = await api(token, `/projects/${project.id}/characters/${c.id}`, 'PATCH',
                          { sheetUrl: hasil.url, sheetJobId: hasil.jobId })
                        setProject(simpan.project)
                      })}>Ambil Hasil Sheet (tanpa generate ulang)</button>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">4. Part: Storyboard + Master Prompt + Video (Rp1.000/part)</h2>
            <div className="flex flex-wrap gap-2">
              <label className="p-2 text-sm">Part <input type="number" min={1} max={project.total_parts}
                className="w-16 rounded border bg-transparent p-1" value={partForm.partNo}
                onChange={(e) => setPartForm({ ...partForm, partNo: Number(e.target.value) })} /></label>
              <input className="rounded border bg-transparent p-2" placeholder="Judul part"
                value={partForm.title} onChange={(e) => setPartForm({ ...partForm, title: e.target.value })} />
            </div>
            <textarea className="w-full rounded border bg-transparent p-2" rows={3} placeholder="Sinopsis part…"
              value={partForm.synopsis} onChange={(e) => setPartForm({ ...partForm, synopsis: e.target.value })} />
            <input className="w-full rounded border bg-transparent p-2" placeholder="Cliffhanger akhir part…"
              value={partForm.cliffhanger} onChange={(e) => setPartForm({ ...partForm, cliffhanger: e.target.value })} />
            <button className="rounded bg-primary px-4 py-2 text-primary-foreground" disabled={!!busy}
              onClick={() => jalan('Menyusun storyboard prompt + master prompt', async () => {
                const data = await api(token, `/projects/${project.id}/parts`, 'POST', partForm)
                setPrompts({ storyboard: data.storyboardPrompt, master: data.masterPrompt, caption: data.caption })
                setProject(data.project)
              })}>Susun Prompt Part</button>
            {prompts.master && (
              <details className="rounded border p-3">
                <summary className="cursor-pointer font-medium">Master prompt + caption (siap copy)</summary>
                <pre className="mt-2 whitespace-pre-wrap text-xs">{prompts.master}</pre>
                <pre className="mt-2 whitespace-pre-wrap text-xs">{prompts.caption}</pre>
              </details>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {project.parts.map((part: any) => (
                <div key={part.id} className="space-y-2 rounded border p-3">
                  <div className="font-medium">Part {part.part_no}: {part.title} <span className="opacity-70">({part.status})</span></div>
                  {part.storyboard_url && <img src={part.storyboard_url} alt={`Storyboard part ${part.part_no}`} className="w-full rounded" />}
                  {part.video_url && <video src={part.video_url} controls className="w-full rounded" />}
                  <div className="flex flex-wrap gap-2">
                    <button className="rounded border px-3 py-1 text-sm" disabled={!!busy || !prompts.storyboard}
                      onClick={() => jalan(`Generate storyboard part ${part.part_no}`, async () => {
                        const refs: string[] = []
                        for (const c of project.characters) if (c.sheet_url) refs.push(await urlKeDataUri(c.sheet_url))
                        const hasil = await generateArkxvids('img', prompts.storyboard || '', refs.slice(0, 10), `movie-storyboard-${part.part_no}.png`,
                          async (jobId) => {
                            const catat = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                              { storyboardJobId: jobId, status: 'generating' })
                            setProject(catat.project)
                          },
                          async () => {
                            const gagal = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH', { status: 'failed' })
                            setProject(gagal.project)
                          })
                        const simpan = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                          { storyboardUrl: hasil.url, storyboardJobId: hasil.jobId, status: 'storyboard' })
                        setProject(simpan.project)
                      })}>Generate Storyboard</button>
                    <button className="rounded border px-3 py-1 text-sm" disabled={!!busy || !part.storyboard_url}
                      onClick={() => jalan(`Generate video part ${part.part_no}`, async () => {
                        const refs = [await urlKeDataUri(part.storyboard_url)]
                        for (const c of project.characters) if (c.sheet_url) refs.push(await urlKeDataUri(c.sheet_url))
                        const hasil = await generateArkxvids('i2v', part.master_prompt, refs.slice(0, 20), `movie-part-${part.part_no}.mp4`,
                          async (jobId) => {
                            const catat = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                              { videoJobId: jobId, status: 'generating' })
                            setProject(catat.project)
                          },
                          async () => {
                            const gagal = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH', { status: 'failed' })
                            setProject(gagal.project)
                          })
                        const simpan = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                          { videoUrl: hasil.url, videoJobId: hasil.jobId, status: 'done' })
                        setProject(simpan.project)
                        setPartForm({ partNo: Math.min(project.total_parts, part.part_no + 1), title: '', synopsis: '', cliffhanger: '' })
                      })}>Generate Video Part</button>
                    {part.storyboard_job_id && !part.storyboard_url && (
                      <button className="rounded border px-3 py-1 text-sm" disabled={!!busy}
                        onClick={() => jalan(`Mengambil hasil storyboard part ${part.part_no}`, async () => {
                          const hasil = await ambilHasilJob(part.storyboard_job_id, `movie-storyboard-${part.part_no}.png`)
                          const simpan = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                            { storyboardUrl: hasil.url, storyboardJobId: hasil.jobId, status: 'storyboard' })
                          setProject(simpan.project)
                        })}>Ambil Hasil Storyboard</button>
                    )}
                    {part.video_job_id && !part.video_url && (
                      <button className="rounded border px-3 py-1 text-sm" disabled={!!busy}
                        onClick={() => jalan(`Mengambil hasil video part ${part.part_no}`, async () => {
                          const hasil = await ambilHasilJob(part.video_job_id, `movie-part-${part.part_no}.mp4`)
                          const simpan = await api(token, `/projects/${project.id}/parts/${part.part_no}`, 'PATCH',
                            { videoUrl: hasil.url, videoJobId: hasil.jobId, status: 'done' })
                          setProject(simpan.project)
                        })}>Ambil Hasil Video (tanpa generate ulang)</button>
                    )}
                  </div>
                  {part.status === 'generating' && (
                    <p className="text-xs opacity-70">Job tercatat di server — hasil terpasang otomatis ke part ini walau halaman ditutup. Bila tombol aktif lagi tanpa video, klik Ambil Hasil, jangan generate ulang.</p>
                  )}
                  {part.status === 'failed' && (
                    <p className="text-xs text-red-400">Generate terakhir gagal di upstream. Saldo member dikembalikan otomatis bila terpotong; silakan generate ulang.</p>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">5. Gabung Full Movie + Thumbnail + Caption</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select className="rounded border bg-transparent p-2" value={backsoundMode}
                onChange={(e) => setBacksoundMode(e.target.value as any)}>
                <option value="auto">Backsound otomatis per genre</option>
                <option value="none">Tanpa backsound</option>
                <option value="custom">Backsound sendiri (URL)</option>
              </select>
              {backsoundMode === 'custom' && (
                <input className="min-w-64 flex-1 rounded border bg-transparent p-2" placeholder="URL audio backsound sendiri (https)"
                  value={customBacksoundUrl} onChange={(e) => setCustomBacksoundUrl(e.target.value)} />
              )}
              <button className="rounded bg-primary px-4 py-2 text-primary-foreground" disabled={!!busy}
                onClick={() => jalan('Menggabungkan full movie di server', async () => {
                  const mulai = await api(token, `/projects/${project.id}/merge`, 'POST',
                    { backsoundMode, customBacksoundUrl })
                  let job: any = null
                  for (let i = 0; i < 600; i++) {
                    const data = await api(token, `/projects/${project.id}/merge/${mulai.jobId}`)
                    job = data.job; setMergeJob(job)
                    if (['done', 'failed', 'cancelled'].includes(job.status)) break
                    await new Promise((r) => setTimeout(r, 3000))
                  }
                  if (job?.status === 'failed') throw new Error(job.error || 'Merge gagal')
                  const data = await api(token, `/projects/${project.id}`)
                  setProject(data.project)
                })}>Gabung Full Movie (Gratis)</button>
              {mergeJob && ['queued', 'running'].includes(mergeJob.status) && (
                <button className="rounded border px-3 py-2" onClick={() => jalan('Membatalkan merge', async () => {
                  await api(token, `/projects/${project.id}/merge/${mergeJob.id}/cancel`, 'POST', {})
                })}>Batalkan</button>
              )}
              <button className="rounded border px-4 py-2" disabled={!!busy}
                onClick={() => jalan('Menyiapkan rencana gabung', async () => {
                  setMergePlan(await api(token, `/projects/${project.id}/merge-plan`))
                })}>Lihat Rencana + Prompt Thumbnail</button>
            </div>
            <p className="text-xs opacity-70">Merge gratis/termasuk (server sendiri, tanpa potong saldo): intro ARKX MOTION STUDIO PRESENT emboss, transisi halus antar part, watermark emboss, backsound ducking di bawah dialog, outro bersih, 1080p terkompres. Backsound auto prosedural; genre dakwah bukan nasheed rekaman asli, pakai tanpa backsound / URL sendiri bila perlu.</p>
            {mergeJob && (
              <div className="space-y-2 text-sm">
                <div>Status merge: {mergeJob.status} {mergeJob.progress ? `${mergeJob.progress}%` : ''} {mergeJob.stage}</div>
                <div className="h-2 overflow-hidden rounded bg-black/20">
                  <div className="h-full bg-primary transition-all" style={{ width: `${mergeJob.progress || 0}%` }} />
                </div>
                {mergeJob.thumbnail_url && <img src={mergeJob.thumbnail_url} alt="Thumbnail full movie" className="w-full max-w-md rounded" />}
                {mergeJob.result_url && (
                  <>
                    <video src={mergeJob.result_url} controls className="w-full rounded" />
                    <a className="inline-block rounded border px-3 py-1" href={mergeJob.result_url} download>Unduh Full Movie</a>
                    {mergeJob.caption && <pre className="whitespace-pre-wrap rounded border p-3 text-xs">{mergeJob.caption}</pre>}
                  </>
                )}
              </div>
            )}
            {project.merged_url && !mergeJob?.result_url && (
              <div className="space-y-2 text-sm">
                {project.thumbnail_url && <img src={project.thumbnail_url} alt="Thumbnail full movie" className="w-full max-w-md rounded" />}
                <video src={project.merged_url} controls className="w-full rounded" />
                <a className="inline-block rounded border px-3 py-1" href={project.merged_url} download>Unduh Full Movie</a>
              </div>
            )}
            {mergePlan && (
              <div className="space-y-2 text-sm">
                <div>Part selesai: {mergePlan.doneParts} {mergePlan.ready ? '— siap digabung' : '— minimal 2 part selesai'}</div>
                <ul className="list-disc pl-5">{mergePlan.plan.map((x: string) => <li key={x}>{x}</li>)}</ul>
                <details className="rounded border p-3">
                  <summary className="cursor-pointer font-medium">Prompt thumbnail</summary>
                  <pre className="mt-2 whitespace-pre-wrap text-xs">{mergePlan.thumbnailPrompt}</pre>
                </details>
                <div className="opacity-80">{mergePlan.note}</div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
