import { useState } from 'react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { exportMaamSyncBundle, importMaamSyncBundle } from '@/lib/maam'

export function SyncPanel() {
  const addToast = useToastStore((s) => s.addToast)
  const [passphrase, setPassphrase] = useState('')
  const [includeProxy, setIncludeProxy] = useState(false)
  const [result, setResult] = useState('')

  const download = async () => {
    try {
      const data = await exportMaamSyncBundle(passphrase, includeProxy)
      const bytes = Uint8Array.from(atob(data.bundle), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes]))
      const a = document.createElement('a')
      a.href = url
      a.download = data.filename
      a.click()
      URL.revokeObjectURL(url)
      addToast('Bundle .maam diunduh', 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengekspor bundle', 'error')
    }
  }

  const upload = async () => {
    try {
      const input = document.getElementById('maam-import-file') as HTMLInputElement | null
      const file = input?.files?.[0]
      if (!file) return addToast('Pilih file .maam dulu', 'warning')
      const bundle = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const base64 = bundle.split(',')[1] || ''
      const res = await importMaamSyncBundle(passphrase, base64)
      setResult(`Diimpor: ${res.accounts} akun, ${res.groups} grup${res.conflicts.length ? ` · konflik: ${res.conflicts.length}` : ''}`)
      addToast('Bundle diimpor', 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengimpor bundle', 'error')
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Sinkronisasi & Backup</div>
      <div className="text-[11px] text-muted-foreground">Cloud sync tidak tersedia di web. Export/import manual memakai file .maam terenkripsi AES-256-GCM dengan passphrase kamu.</div>
      <label className="block text-[11px] text-muted-foreground">
        Passphrase (minimal 4 karakter)
        <input
          type="password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={includeProxy} onChange={(e) => setIncludeProxy(e.target.checked)} />
        Sertakan konfigurasi proxy
      </label>
      <div className="flex flex-wrap gap-2">
        <Button onClick={download} disabled={passphrase.length < 4}>Export .maam</Button>
        <input id="maam-import-file" type="file" accept=".maam,application/json" className="text-xs" />
        <Button variant="outline" onClick={upload} disabled={passphrase.length < 4}>Import .maam</Button>
      </div>
      {result && <div className="rounded-lg bg-secondary/50 p-3 text-xs">{result}</div>}
    </div>
  )
}
