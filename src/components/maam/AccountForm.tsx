import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { createMaamAccount, browserCaptureMaamCookies, saveMaamSecret, type MaamProvider } from '@/lib/maam'
import { formatMaamError } from '@/lib/maamApiError'
import {
  ARKX_MUSE_PING,
  ARKX_MUSE_PONG,
  BROWSER_LOGIN_TIMEOUT_MS,
  browserLoginFailureText,
  buildBrowserLoginStartMessage,
  createBrowserLoginRequestId,
  parseBrowserLoginMessage,
} from '@/lib/maamBrowserLogin'
import { MAX_COOKIE_FILE_BYTES, normalizeCookieInput, parseCookiePaste } from '@/lib/maamCookiePaste'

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
  const [dailyLimit, setDailyLimit] = useState(0)
  const [quotaPause, setQuotaPause] = useState(0)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [pasteBusy, setPasteBusy] = useState(false)
  const [fileBusy, setFileBusy] = useState(false)
  const [fileName, setFileName] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [waitingLogin, setWaitingLogin] = useState(false)
  const [extDetected, setExtDetected] = useState<boolean | null>(null)
  // Hasil submit terakhir — ditampilkan MENETAP sampai ditutup, bukan hanya
  // toast 4 detik: kegagalan Simpan yang dulu hilang tanpa jejak kini bisa
  // dibaca, disalin kode + request-id-nya, dan dilaporkan.
  const [submitStatus, setSubmitStatus] = useState<{
    kind: 'success' | 'error' | 'partial'
    title: string
    detail: string
  } | null>(null)
  const waitTimer = useRef<number | null>(null)
  // Login via browser yang sedang berjalan: requestId untuk mencocokkan
  // pesan DONE/FAILED dari ekstensi, alias yang diketik saat tombol diklik.
  const loginRequestRef = useRef<string | null>(null)
  const loginAliasRef = useRef('')
  // onCreated dari parent bisa berganti antar render; effect pesan (sekali
  // pasang) harus selalu memanggil versi terbaru.
  const onCreatedRef = useRef(onCreated)
  onCreatedRef.current = onCreated

  const stopBrowserLoginWait = () => {
    loginRequestRef.current = null
    setWaitingLogin(false)
    if (waitTimer.current) {
      window.clearTimeout(waitTimer.current)
      waitTimer.current = null
    }
  }

  // Cookie hasil capture ekstensi dikirim ke server lewat API halaman ini
  // (token ARKX tetap di halaman — ekstensi tidak pernah memegangnya).
  const finishBrowserLogin = async (cookies: string, count: number) => {
    try {
      const res = await browserCaptureMaamCookies('muse', cookies, loginAliasRef.current || undefined)
      setSubmitStatus({
        kind: 'success',
        title: res.created ? 'Akun Muse ditambahkan lewat browser.' : 'Cookie akun Muse diperbarui.',
        detail: `${count} cookie tertangkap — akun sudah tampil di daftar bawah. Klik “Uji” pada akun itu untuk menampilkan paket dan limit.`,
      })
      onCreatedRef.current()
    } catch (e) {
      const formatted = formatMaamError(e)
      const detail = formatted.detail ? `${formatted.title} (${formatted.detail})` : formatted.title
      setSubmitStatus({
        kind: 'error',
        title: 'Login berhasil, tetapi cookie gagal disimpan.',
        detail,
      })
    }
  }

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      // Hanya pesan dari halaman ini sendiri (diteruskan content script
      // ekstensi) yang diproses — pesan dari origin lain diabaikan.
      if (e.origin !== window.location.origin) return
      if (e.data?.type === ARKX_MUSE_PONG) {
        setExtDetected(true)
        return
      }
      const result = parseBrowserLoginMessage(e.data)
      if (!result) return
      // Abaikan pesan dari login lain / yang sudah kedaluwarsa.
      if (result.requestId !== loginRequestRef.current) return
      stopBrowserLoginWait()
      if (result.kind === 'done') {
        void finishBrowserLogin(result.cookies, result.count)
      } else {
        setSubmitStatus({
          kind: 'error',
          title: 'Login via browser gagal.',
          detail: browserLoginFailureText(result.reason),
        })
      }
    }
    window.addEventListener('message', onMsg)
    window.postMessage({ type: ARKX_MUSE_PING }, location.origin)
    const t = window.setTimeout(() => setExtDetected((v) => v ?? false), 1500)
    return () => {
      window.removeEventListener('message', onMsg)
      window.clearTimeout(t)
      if (waitTimer.current) window.clearTimeout(waitTimer.current)
    }
  }, [])

  const startBrowserLogin = () => {
    if (loginRequestRef.current) return
    // Tanpa ekstensi, tombol ini dulu cuma membuka tab login buta dan
    // menunggu tanpa kabar — sekarang beri tahu jelas dan biarkan tempel
    // manual sebagai jalan keluar.
    if (extDetected !== true) {
      setSubmitStatus({
        kind: 'error',
        title: 'Extension Muse belum terdeteksi.',
        detail:
          'Pasang ekstensi “Muse.ai Session Cookies” dari menu Plugins, lalu muat ulang halaman ini. ' +
          'Sementara itu, cookie masih bisa ditempel manual di kolom bawah.',
      })
      return
    }
    const requestId = createBrowserLoginRequestId()
    loginRequestRef.current = requestId
    loginAliasRef.current = alias.trim()
    setWaitingLogin(true)
    setSubmitStatus(null)
    window.postMessage(buildBrowserLoginStartMessage(requestId, alias.trim() || undefined), window.location.origin)
    // Ekstensi juga membatalkan sendiri setelah 10 menit; timeout halaman
    // ini menjaga status tidak menggantung bila pesan balasan hilang.
    waitTimer.current = window.setTimeout(() => {
      loginRequestRef.current = null
      setWaitingLogin(false)
      setSubmitStatus({
        kind: 'error',
        title: 'Login via browser gagal.',
        detail: browserLoginFailureText('timeout'),
      })
    }, BROWSER_LOGIN_TIMEOUT_MS)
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

  // Unggah file cookie: jalan yang tidak butuh izin clipboard sama sekali.
  // Di browser HP, baca clipboard maupun tempel tahan lama bisa gagal total —
  // file cookies.txt / cookies.json hasil ekspor ekstensi dibaca langsung
  // dari perangkat, lalu diubah ke format header seperti tempelan biasa.
  const unggahFileCookie = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Kosongkan input supaya file yang sama bisa dipilih ulang.
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_COOKIE_FILE_BYTES) {
      addToast('File cookie terlalu besar (maks 1 MB) — unduh ulang dari ekstensi.', 'error')
      return
    }
    setFileBusy(true)
    const reader = new FileReader()
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : ''
      if (!raw.trim()) {
        addToast('File cookie kosong — periksa file yang diunduh dari ekstensi.', 'error')
        setFileBusy(false)
        return
      }
      const parsed = parseCookiePaste(raw)
      if (!parsed.header) {
        addToast('Format file cookie tidak dikenali — pakai file .txt/.json hasil ekspor ekstensi Muse.', 'error')
        setFileBusy(false)
        return
      }
      setSecret(parsed.header)
      setFileName(file.name)
      if (parsed.count > 0) {
        addToast(`${parsed.count} cookie dikenali dari file ${file.name}.`, 'success')
      } else {
        addToast(`File ${file.name} diunggah sebagai token — pastikan isinya cookie atau token yang valid.`, 'success')
      }
      setFileBusy(false)
    }
    reader.onerror = () => {
      addToast('Gagal membaca file cookie — coba unduh ulang dari ekstensi.', 'error')
      setFileBusy(false)
    }
    reader.readAsText(file)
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
    setSubmitStatus(null)
    try {
      const account = await createMaamAccount({
        provider, alias: alias || provider,
        role: role || undefined, instructions: instructions || undefined,
        timezone: timezone.trim() || undefined,
        dailyLimit: Number(dailyLimit) || 0,
        quotaPausePercent: Number(quotaPause) || 0,
      })
      // Normalisasi sekali lagi saat simpan: tempelan manual JSON/Netscape
      // yang lolos dari onPaste tetap tersimpan sebagai header.
      const normalized = secret.trim() ? normalizeCookieInput(secret.trim()) : ''
      if (normalized) {
        try {
          await saveMaamSecret(account.id, 'cookie', normalized)
        } catch (e) {
          // Akun sudah dibuat, tapi cookie gagal disimpan: jangan tutup dengan
          // toast sukses — beri tahu jelas dan biarkan isi kolom tetap ada
          // supaya bisa ditempel ulang tanpa mengetik dari awal.
          const formatted = formatMaamError(e)
          const detail = formatted.detail ? `${formatted.title} (${formatted.detail})` : formatted.title
          addToast(
            `Akun dibuat, tetapi cookie gagal disimpan: ${formatted.title}. Cookie bisa ditambahkan ke akun itu dari daftar di bawah.`,
            'error',
          )
          setSubmitStatus({
            kind: 'partial',
            title: `Akun “${account.alias}” dibuat, tetapi cookie gagal disimpan.`,
            detail: `${detail} — cookie bisa ditambahkan ke akun itu dari daftar di bawah.`,
          })
          onCreated()
          setBusy(false)
          return
        }
      }
      addToast('Akun MAAM ditambahkan', 'success')
      setSubmitStatus({
        kind: 'success',
        title: `Akun “${account.alias}” ditambahkan.`,
        detail: normalized ? 'Cookie tersimpan.' : 'Tanpa cookie — tambah cookie lewat daftar akun di bawah.',
      })
      setAlias('')
      setRole('')
      setInstructions('')
      setTimezone('')
      setDailyLimit(0)
      setQuotaPause(0)
      setSecret('')
      setFileName('')
      onCreated()
    } catch (e) {
      const formatted = formatMaamError(e)
      const detail = formatted.detail ? `${formatted.title} (${formatted.detail})` : formatted.title
      addToast(detail, 'error')
      setSubmitStatus({ kind: 'error', title: 'Gagal menambah akun.', detail })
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
      {provider === 'dot' && (
        <div className="rounded-xl border border-blue-500/40 bg-blue-500/10 p-3 text-xs text-muted-foreground">
          ChatGPT / Dot tidak memakai cookie. Buat akunnya dulu di sini, lalu klik <b>Login ChatGPT</b> pada akun itu di daftar akun untuk menghubungkannya.
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[11px] text-muted-foreground">
          Batas run/hari (0 = tanpa batas)
          <input
            type="number"
            min={0}
            max={10000}
            value={dailyLimit}
            onChange={(e) => setDailyLimit(Number(e.target.value) || 0)}
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
        <label className="text-[11px] text-muted-foreground">
          Jeda bila kuota ≥ % (0 = 100%)
          <input
            type="number"
            min={0}
            max={100}
            value={quotaPause}
            onChange={(e) => setQuotaPause(Number(e.target.value) || 0)}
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
            <Button size="sm" onClick={startBrowserLogin} disabled={waitingLogin}>
              {waitingLogin ? 'Menunggu login…' : '🌐 Login via Browser'}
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
            1) Klik tombol di atas — ekstensi menghapus cookie muse.ai lama, lalu membuka tab login
            yang bersih. 2) Login seperti biasa di tab itu. 3) Setelah login, akun Muse langsung
            tersimpan di daftar bawah — tidak perlu copy-paste cookies. Untuk akun berikutnya,
            klik lagi: tab login bersih dibuka ulang, akun yang sudah tersimpan tidak terganggu.
            Tempel manual di kolom bawah tetap bisa dipakai kalau ekstensi belum terpasang.
            {waitingLogin ? ' Menunggu login di tab Muse… selesaikan login di sana, tab akan tertutup sendiri.' : ''}
            {' Tips multi-akun: pakai profil browser terpisah untuk tiap akun Muse (Chrome: menu profil → Tambahkan profil; atau jendela tamu/browser lain) — sesi tiap profil tidak saling menimpa, dan cookie yang sudah tersimpan di ARKX tetap berlaku setelah browser ditutup.'}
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
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.json"
          className="hidden"
          onChange={unggahFileCookie}
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || fileBusy}
        >
          {fileBusy ? 'Membaca file…' : '📁 Unggah file cookie'}
        </Button>
        <span className="text-[11px] text-muted-foreground">
          {fileName
            ? `File: ${fileName}`
            : 'Tidak perlu clipboard — pakai cookies.txt / cookies.json dari ekstensi.'}
        </span>
      </div>
      {submitStatus && (
        <div
          role="status"
          className={`rounded-xl border px-3 py-2 text-sm ${
            submitStatus.kind === 'success'
              ? 'border-green-500/40 bg-green-500/10'
              : submitStatus.kind === 'partial'
                ? 'border-amber-500/40 bg-amber-500/10'
                : 'border-red-500/40 bg-red-500/10'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium">{submitStatus.title}</div>
              {submitStatus.detail && (
                <div className="mt-0.5 break-words text-[11px] text-muted-foreground">{submitStatus.detail}</div>
              )}
            </div>
            <button
              type="button"
              aria-label="Tutup status"
              onClick={() => setSubmitStatus(null)}
              className="shrink-0 rounded px-1 text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          </div>
        </div>
      )}
      <Button onClick={submit} disabled={busy}>
        {busy ? 'Menyimpan…' : 'Simpan Akun'}
      </Button>
    </div>
  )
}
