import { useEffect, useRef, useState } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { createMaamAccount, saveMaamSecret, type MaamProvider } from '@/lib/maam'

const PROVIDERS: { id: MaamProvider; label: string }[] = [
  { id: 'muse', label: 'Muse / Meta' },
  { id: 'hark', label: 'Hark' },
  { id: 'cue', label: 'Cue / Manus' },
  { id: 'dot', label: 'ChatGPT / Dot' },
  { id: 'xiaodou', label: 'Xiaodou / Doubao' },
]

export function AccountForm({ onCreated }: { onCreated: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [provider, setProvider] = useState<MaamProvider>('muse')
  const [alias, setAlias] = useState('')
  const [role, setRole] = useState('')
  const [instructions, setInstructions] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [waitingLogin, setWaitingLogin] = useState(false)
  const [extDetected, setExtDetected] = useState<boolean | null>(null)
  const waitTimer = useRef<number | null>(null)

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'ARKX_MUSE_PONG') setExtDetected(true)
    }
    window.addEventListener('message', onMsg)
    window.postMessage({ type: 'ARKX_MUSE_PING' }, location.origin)
    const t = window.setTimeout(() => setExtDetected((v) => v ?? false), 1500)
    return () => {
      window.removeEventListener('message', onMsg)
      window.clearTimeout(t)
      if (waitTimer.current) window.clearInterval(waitTimer.current)
    }
  }, [])

  const startBrowserLogin = () => {
    window.open('https://muse.ai/login', '_blank', 'noopener,noreferrer')
    setWaitingLogin(true)
    if (waitTimer.current) window.clearInterval(waitTimer.current)
    // Akun hasil capture extension muncul sendiri di daftar — refresh berkala.
    waitTimer.current = window.setInterval(() => onCreated(), 5000)
    window.setTimeout(() => {
      if (waitTimer.current) window.clearInterval(waitTimer.current)
      setWaitingLogin(false)
    }, 3 * 60 * 1000)
  }

  const submit = async () => {
    setBusy(true)
    try {
      const account = await createMaamAccount({
        provider, alias: alias || provider, role: role || undefined, instructions: instructions || undefined,
      })
      if (secret.trim()) await saveMaamSecret(account.id, 'cookie', secret.trim())
      addToast('Akun MAAM ditambahkan', 'success')
      setAlias('')
      setRole('')
      setInstructions('')
      setSecret('')
      onCreated()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menambah akun', 'error')
    }
    setBusy(false)
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/40 p-4">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">Tambah Akun Agent</div>
        <Badge variant="outline">5 provider</Badge>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[11px] text-muted-foreground">
          Provider
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as MaamProvider)}
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-muted-foreground">
          Nama akun
          <input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="mis. Hark utama"
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[11px] text-muted-foreground">
          Peran karyawan AI (mis. Peneliti, Penulis, Programmer)
          <input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Peran akun ini"
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
        <label className="text-[11px] text-muted-foreground">
          Instruksi tetap
          <input
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="mis. Riset dari sumber terpercaya, sertakan sitasi"
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
      </div>
      {provider === 'muse' && (
        <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={startBrowserLogin}>
              🌐 Login via Browser
            </Button>
            <span className="text-[11px] text-muted-foreground">
              {extDetected === false
                ? 'Extension Muse belum terdeteksi — pasang dari menu Plugins, lalu kembali ke sini.'
                : extDetected
                  ? 'Extension Muse aktif.'
                  : 'Memeriksa extension…'}
            </span>
          </div>
          <div className="text-[11px] leading-relaxed text-muted-foreground">
            1) Klik tombol di atas — muse.ai terbuka di tab baru. 2) Login seperti biasa di tab itu.
            3) Extension otomatis menangkap sesi loginmu dan akun Muse langsung terdaftar di daftar bawah
            (cek beberapa detik setelah login). Tidak perlu copy-paste cookies.
            {waitingLogin ? ' Menunggu login… daftar akun diperbarui otomatis.' : ''}
          </div>
        </div>
      )}
      <label className="block text-[11px] text-muted-foreground">
        Cookie / token (opsional, dienkripsi di server)
        <textarea
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          rows={2}
          placeholder="Cookie atau token — tidak akan ditampilkan lagi setelah disimpan"
          className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
      </label>
      <Button onClick={submit} disabled={busy}>
        {busy ? 'Menyimpan…' : 'Simpan Akun'}
      </Button>
    </div>
  )
}
