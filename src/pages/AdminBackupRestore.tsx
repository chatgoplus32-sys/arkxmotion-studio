import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'

interface Entry { source: 'r2' | 'local'; key: string; name: string; sizeBytes: number; modifiedAt: string | null }
interface Data {
  status: any
  r2: Entry[]
  local: Entry[]
  r2Error: string | null
  audit: Array<Record<string, any>>
}

const inputCls = 'flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm'
const fmtSize = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const fmtWaktu = (iso: string | null) => iso ? new Date(iso).toLocaleString('id-ID') : '-'

export default function AdminBackupRestorePage() {
  const { token } = useAuthStore()
  const addToast = useToastStore((s) => s.addToast)
  const headers = useMemo(
    () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }),
    [token],
  )
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState('')
  const [intervalHours, setIntervalHours] = useState('6')
  const [keepR2, setKeepR2] = useState('30')
  const [keepLocal, setKeepLocal] = useState('7')
  const [restoreTarget, setRestoreTarget] = useState<Entry | null>(null)
  const [confirmation, setConfirmation] = useState('')

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/backup', { headers })
    if (!r.ok) { addToast('Gagal memuat status backup', 'error'); return }
    const d = await r.json()
    setData(d)
    if (d.status?.settings) {
      setIntervalHours(String(d.status.settings.intervalHours))
      setKeepR2(String(d.status.settings.keepR2))
      setKeepLocal(String(d.status.settings.keepLocal))
    }
  }, [headers, addToast])

  useEffect(() => { load() }, [load])

  const backupSekarang = async () => {
    setBusy('run')
    try {
      const r = await fetch('/api/admin/backup/run', { method: 'POST', headers })
      const d = await r.json()
      addToast(d.ok ? `Backup selesai (${d.offsite === 'uploaded' ? 'terunggah ke R2' : d.offsite || 'lokal'})` : `Backup gagal: ${d.error || ''}`, d.ok ? 'success' : 'error')
      await load()
    } finally { setBusy('') }
  }

  const simpanJadwal = async () => {
    setBusy('settings')
    try {
      const r = await fetch('/api/admin/backup/settings', {
        method: 'PUT', headers,
        body: JSON.stringify({ intervalHours: Number(intervalHours), keepR2: Number(keepR2), keepLocal: Number(keepLocal) }),
      })
      const d = await r.json()
      addToast(r.ok ? 'Jadwal & retensi backup disimpan' : `Gagal: ${d.error || ''}`, r.ok ? 'success' : 'error')
      await load()
    } finally { setBusy('') }
  }

  const unduh = async (e: Entry) => {
    setBusy('dl-' + e.key)
    try {
      const r = await fetch(`/api/admin/backup/download?source=${e.source}&key=${encodeURIComponent(e.key)}`, { headers })
      if (!r.ok) { addToast('Unduhan gagal', 'error'); return }
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = e.name; a.click()
      URL.revokeObjectURL(url)
    } finally { setBusy('') }
  }

  const restore = async () => {
    if (!restoreTarget) return
    setBusy('restore')
    try {
      const r = await fetch('/api/admin/backup/restore', {
        method: 'POST', headers,
        body: JSON.stringify({ source: restoreTarget.source, key: restoreTarget.key, confirmation }),
      })
      const d = await r.json()
      if (r.ok) {
        addToast('Restore terjadwal: backup pengaman dibuat, server restart, database ditukar saat boot', 'success')
        setRestoreTarget(null); setConfirmation('')
      } else addToast(`Restore ditolak: ${d.error || ''}`, 'error')
      await load()
    } finally { setBusy('') }
  }

  const st = data?.status
  const daftar = (judul: string, entries: Entry[]) => (
    <Section title={judul}>
      {entries.length === 0 ? <p className="text-sm text-muted-foreground">Tidak ada backup.</p> : (
        <div className="space-y-2">
          {entries.map((e) => (
            <div key={e.source + e.key} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{e.name}</div>
                <div className="text-xs text-muted-foreground">{fmtWaktu(e.modifiedAt)} · {fmtSize(e.sizeBytes)}</div>
              </div>
              <Button variant="outline" disabled={!!busy} onClick={() => unduh(e)}>Unduh</Button>
              <Button variant="outline" disabled={!!busy} onClick={() => { setRestoreTarget(e); setConfirmation('') }}>Restore</Button>
            </div>
          ))}
        </div>
      )}
    </Section>
  )

  return (
    <PageContent>
      <PageHeader eyebrow="Admin" title="Backup &" highlight="Restore" desc="Backup database otomatis ke Cloudflare R2, unduh, dan restore aman khusus admin" />
      <Section title="Status">
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge>{st?.r2?.configured ? 'R2 terkonfigurasi' : 'R2 belum dikonfigurasi'}</Badge>
          <Badge>{st?.scheduler?.running ? `Otomatis tiap ${st.settings?.intervalHours} jam` : 'Scheduler tidak jalan'}</Badge>
          <Badge>Berikutnya: {fmtWaktu(st?.scheduler?.nextRunAt || null)}</Badge>
          <Badge>Unggahan terakhir: {fmtWaktu(st?.r2?.lastUploadAt || null)}</Badge>
          {st?.pendingRestore && <Badge>Restore tertunda: {st.pendingRestore.key}</Badge>}
        </div>
        {data?.r2Error && <p className="mt-2 text-sm text-destructive">R2: {data.r2Error}</p>}
        {st?.r2?.lastError && <p className="mt-2 text-sm text-destructive">Error terakhir: {st.r2.lastError}</p>}
        <div className="mt-4">
          <Button disabled={!!busy} onClick={backupSekarang}>{busy === 'run' ? 'Membuat backup…' : 'Backup Sekarang'}</Button>
        </div>
      </Section>

      <Section title="Jadwal & Retensi">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">Interval otomatis (jam, 1–168)
            <input className={inputCls} type="number" min={1} max={168} value={intervalHours} onChange={(e) => setIntervalHours(e.target.value)} />
          </label>
          <label className="text-sm">Simpan backup R2 (terbaru)
            <input className={inputCls} type="number" min={1} max={200} value={keepR2} onChange={(e) => setKeepR2(e.target.value)} />
          </label>
          <label className="text-sm">Simpan backup lokal (terbaru)
            <input className={inputCls} type="number" min={1} max={100} value={keepLocal} onChange={(e) => setKeepLocal(e.target.value)} />
          </label>
        </div>
        <div className="mt-3">
          <Button disabled={!!busy} onClick={simpanJadwal}>Simpan Jadwal</Button>
        </div>
      </Section>

      {daftar('Backup di R2 (off-site)', data?.r2 || [])}
      {daftar('Backup Lokal Server', data?.local || [])}

      {restoreTarget && (
        <Section title="Konfirmasi Restore">
          <p className="text-sm">
            Restore <b>{restoreTarget.name}</b> ({fmtWaktu(restoreTarget.modifiedAt)}). Sistem akan:
            memvalidasi berkas, membuat backup pengaman dari database saat ini, lalu restart
            API + worker dan menukar database saat boot. Database lama disimpan sebagai
            pre-restore. Data sesudah waktu backup ini akan hilang dari database aktif.
          </p>
          <label className="mt-3 block text-sm">Ketik RESTORE untuk konfirmasi
            <input className={inputCls} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} placeholder="RESTORE" />
          </label>
          <div className="mt-3 flex gap-2">
            <Button disabled={busy === 'restore' || confirmation !== 'RESTORE'} onClick={restore}>
              {busy === 'restore' ? 'Memproses…' : 'Restore Sekarang'}
            </Button>
            <Button variant="outline" disabled={!!busy} onClick={() => setRestoreTarget(null)}>Batal</Button>
          </div>
        </Section>
      )}

      <Section title="Riwayat Audit">
        {(data?.audit || []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada catatan.</p> : (
          <div className="space-y-1 text-sm">
            {(data?.audit || []).map((a, i) => (
              <div key={i} className="rounded-lg border border-border px-3 py-2">
                <span className="text-muted-foreground">{fmtWaktu(a.at)}</span> · <b>{a.action}</b>
                {a.key ? ` · ${a.key}` : ''}{a.adminId ? ` · admin #${a.adminId}` : ''}
                {a.error ? ` · ${a.error}` : ''}
              </div>
            ))}
          </div>
        )}
      </Section>
    </PageContent>
  )
}
