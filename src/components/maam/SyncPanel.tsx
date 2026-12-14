import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { exportMaamSyncBundle, importMaamSyncBundle } from '@/lib/maam'

/** Server: export menuntut passphrase >= 12; import menerima bundle lama (>= 4). */
const EXPORT_MIN = 12
const IMPORT_MIN = 4

export function SyncPanel() {
  const addToast = useToastStore((s) => s.addToast)
  const [passphrase, setPassphrase] = useState('')
  const [includeProxy, setIncludeProxy] = useState(false)
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  // Ref, bukan getElementById: satu komponen = satu elemen, tidak bergantung id global.
  const fileRef = useRef<HTMLInputElement | null>(null)

  const download = async () => {
    if (busy) return
    setBusy('export')
    try {
      const data = await exportMaamSyncBundle(passphrase, includeProxy)
      const bytes = Uint8Array.from(atob(data.bundle), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes]))
      const a = document.createElement('a')
      a.href = url
      a.download = data.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      // Cabut SETELAH unduhan sempat dimulai (sebelumnya langsung -> bisa gagal).
      window.setTimeout(() => URL.revokeObjectURL(url), 10000)
      setResult(`Diekspor: ${data.filename}`)
      addToast('Bundle .maam diunduh', 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengekspor bundle', 'error')
    } finally {
      setBusy(null)
    }
  }

  const upload = async () => {
    if (busy) return
    const input = fileRef.current
    const file = input?.files?.[0]
    if (!file) return addToast('Pilih file .maam dulu', 'warning')
    setBusy('import')
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const base64 = dataUrl.split(',')[1] || ''
      const res = await importMaamSyncBundle(passphrase, base64)
      setResult(`Diimpor: ${res.accounts} akun, ${res.groups} grup${res.conflicts.length ? ` · konflik: ${res.conflicts.length}` : ''}`)
      addToast('Bundle diimpor', 'success')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal mengimpor bundle', 'error')
    } finally {
      // Reset supaya file yang sama bisa dipilih ulang.
      if (input) input.value = ''
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card/40 p-4">
      <div className="text-sm font-medium">Sinkronisasi &amp; Backup</div>
      <div className="text-[11px] text-muted-foreground">
        Cloud sync tidak tersedia di web. Export/import manual memakai file .maam terenkripsi AES-256-GCM dengan passphrase kamu.
      </div>
      <label className="block text-[11px] text-muted-foreground">
        Passphrase (export minimal {EXPORT_MIN} karakter · import bundle lama minimal {IMPORT_MIN})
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
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={download} disabled={passphrase.length < EXPORT_MIN || busy !== null}>
          {busy === 'export' ? 'Mengekspor…' : 'Export .maam'}
        </Button>
        <input ref={fileRef} type="file" accept=".maam,application/json" className="text-xs" aria-label="File .maam untuk diimpor" />
        <Button variant="outline" onClick={upload} disabled={passphrase.length < IMPORT_MIN || busy !== null}>
          {busy === 'import' ? 'Mengimpor…' : 'Import .maam'}
        </Button>
      </div>
      {passphrase.length > 0 && passphrase.length < EXPORT_MIN && (
        <div className="text-[11px] text-amber-500">Passphrase &lt; {EXPORT_MIN} karakter: import masih bisa, tetapi export akan ditolak server.</div>
      )}
      {result && <div className="rounded-lg bg-secondary/50 p-3 text-xs">{result}</div>}
    </div>
  )
}
