import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { createMaamAccount, saveMaamSecret, type MaamProvider } from '@/lib/maam'
import { parseCookiePaste } from '@/lib/maamCookiePaste'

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
  const [timezone, setTimezone] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [pasteBusy, setPasteBusy] = useState(false)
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

  // Tempel dari clipboard: di browser HP, tempel tahan-lama sering tidak memicu
  // apa-apa di textarea React — tombol ini membaca clipboard secara eksplisit.
  // Tempelan JSON array / Netscape cookies.txt diubah otomatis ke format header.
  const tempelDariClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      addToast('Browser ini tidak mengizinkan baca clipboard — tempel manual dengan tahan lama di kolom.', 'error')
      return
    }
    setPasteBusy(true)
    try {
      const raw = await navigator.clipboard.readText()
      if (!raw.trim()) {
        addToast('Clipboard kosong — salin cookie dulu, lalu tekan tombol ini lagi.', 'error')
        return
      }
      const parsed = parseCookiePaste(raw)
      setSecret(parsed.header)
      if (parsed.count > 0) {
        addToast(`${parsed.count} cookie ditempel (${parsed.header.length} karakter).`, 'success')
      } else {
        addToast('Ditempel sebagai token — pastikan isinya cookie atau token yang valid.', 'success')
      }
    } catch {
      addToast('Tidak bisa membaca clipboard — izinkan akses clipboard untuk situs ini, atau tempel manual dengan tahan lama di kolom.', 'error')
    } finally {
      setPasteBusy(false)
    }
  }

  // Tempelan langsung (Ctrl+V / tahan lama): ubah JSON / Netscape jadi header
  // saat itu juga, supaya yang tersimpan selalu format yang dipakai server.
  const handleSecretPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const raw = e.clipboardData?.getData('text')
    if (!raw) return
    const parsed = parseCookiePaste(raw)
    if (parsed.format === 'json' || parsed.format === 'netscape') {
      e.preventDefault()
      setSecret(parsed.header)
      addToast(
        `${parsed.count} cookie dikenali dari format ${parsed.format === 'json' ? 'JSON' : 'Netscape'} dan diubah ke format header.`,
        'success',
      )
    }
  }

  const submit = async () => {
    setBusy(true)
    try {
      const account = await createMaamAccount({
        provider, alias: alias || provider, role: role || undefined, instructions: instructions || undefined,
        timezone: timezone.trim() || undefined,
      })
      // Normalisasi sekali lagi saat simpan: tempelan manual JSON/Netscape
      // yang lolos dari onPaste tetap tersimpan sebagai header.
      const normalized = secret.trim() ? parseCookiePaste(secret.trim()).header : ''
      if (normalized) {
        try {
          await saveMaamSecret(account.id, 'cookie', normalized)
        } catch (e) {
          // Akun sudah dibuat, tapi cookie gagal disimpan: jangan tutup dengan
          // toast sukses — beri tahu jelas dan biarkan isi kolom tetap ada
          // supaya bisa ditempel ulang tanpa mengetik dari awal.
          addToast(
            `Akun dibuat, tetapi cookie gagal disimpan: ${e instanceof Error ? e.message : 'gagal menyimpan'}. Tempel ulang cookie lalu simpan lagi.`,
            'error',
          )
          onCreated()
          setBusy(false)
          return
        }
      }
      addToast('Akun MAAM ditambahkan', 'success')
      setAlias('')
      setRole('')
      setInstructions('')
      setTimezone('')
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
            placeholder="mis. email akun Muse"
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
        <label className="text-[11px] text-muted-foreground">
          Zona waktu (opsional)
          <input
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            placeholder="cth. Asia/Jakarta"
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
          onPaste={handleSecretPaste}
          rows={2}
          placeholder="Cookie atau token — tidak akan ditampilkan lagi setelah disimpan"
          className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={tempelDariClipboard} disabled={busy || pasteBusy}>
          {pasteBusy ? 'Menempel…' : '📋 Tempel dari clipboard'}
        </Button>
        <span className="text-[11px] text-muted-foreground">
          {secret
            ? `${parseCookiePaste(secret).count} cookie dikenali · ${secret.length} karakter`
            : 'Tempel Header, JSON, atau Netscape — format dikenali otomatis.'}
        </span>
      </div>
      <Button onClick={submit} disabled={busy}>
        {busy ? 'Menyimpan…' : 'Simpan Akun'}
      </Button>
    </div>
  )
}
