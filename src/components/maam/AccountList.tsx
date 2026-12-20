import { useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react'
import { Button, Badge } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { Trash2, PlugZap, Mail } from 'lucide-react'
import { deleteMaamAccount, saveMaamSecret, setMaamAccountAutoApprove, startMaamDotOAuth, testMaamAccount, type MaamStateAccount } from '@/lib/maam'
import { formatMaamError } from '@/lib/maamApiError'
import { MAX_COOKIE_FILE_BYTES, normalizeCookieInput, parseCookiePaste } from '@/lib/maamCookiePaste'
import { formatQuotaExtra, formatQuotaReset, quotaRemainingPercent, quotaUsedPercent, timezoneShort } from '@/lib/maamQuota'
import { maamStatusLabel } from '@/lib/maamSummary'

const LABELS: Record<string, string> = {
  muse: 'Muse / Meta',
  hark: 'Hark',
  cue: 'Cue / Manus',
  dot: 'ChatGPT / Dot',
  xiaodou: 'Xiaodou',
}

/**
 * Kartu akun ala MAAM desktop: nama (alias — di MAAM biasanya diisi email
 * akun, karena endpoint Muse tidak mengembalikan email), tag zona waktu,
 * paket + progress bar pemakaian, tanggal reset, dan sisa limit.
 * Bila kuota belum pernah berhasil diambil, tampilkan status jujur —
 * jangan angka palsu.
 */
/**
 * Form tambah/ganti cookie untuk akun yang SUDAH ada — jalur yang dulu tidak
 * ada: form Tambah Akun selalu membuat akun baru, sementara teks di bawah
 * akun lama menyuruh "simpan cookie akun ini dulu". Cookie disimpan lewat
 * endpoint yang sama dengan form (POST /accounts/:id/secrets), hasilnya
 * ditampilkan menetap di baris ini (bukan hanya toast 4 detik).
 */
function AccountCookieForm({ account, onSaved }: { account: MaamStateAccount; onSaved: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileBusy, setFileBusy] = useState(false)
  const [result, setResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const raw = e.clipboardData?.getData('text')
    if (!raw) return
    const parsed = parseCookiePaste(raw)
    if (parsed.format === 'json' || parsed.format === 'netscape') {
      e.preventDefault()
      setDraft(parsed.header)
    }
  }

  const uploadFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_COOKIE_FILE_BYTES) {
      setResult({ kind: 'error', text: 'File cookie terlalu besar (maks 1 MB) — unduh ulang dari ekstensi.' })
      return
    }
    setFileBusy(true)
    const reader = new FileReader()
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : ''
      const parsed = parseCookiePaste(raw)
      if (!parsed.header) {
        setResult({ kind: 'error', text: 'Format file cookie tidak dikenali — pakai file .txt/.json hasil ekspor ekstensi Muse.' })
      } else {
        setDraft(parsed.header)
        setFileName(file.name)
        setResult({ kind: 'success', text: `${parsed.count} cookie dikenali dari file ${file.name}.` })
      }
      setFileBusy(false)
    }
    reader.onerror = () => {
      setResult({ kind: 'error', text: 'Gagal membaca file cookie — coba unduh ulang dari ekstensi.' })
      setFileBusy(false)
    }
    reader.readAsText(file)
  }

  const save = async () => {
    const normalized = draft.trim() ? normalizeCookieInput(draft.trim()) : ''
    if (!normalized) {
      setResult({
        kind: 'error',
        text: draft.trim()
          ? 'Cookie tidak dikenali — format harus header (nama=nilai; …), JSON, atau Netscape cookies.txt. Unggah ulang file dari ekstensi.'
          : 'Isi cookie dulu — tempel atau unggah file cookie.',
      })
      return
    }
    setBusy(true)
    setResult(null)
    try {
      await saveMaamSecret(account.id, 'cookie', normalized)
      setResult({ kind: 'success', text: 'Cookie tersimpan — klik Uji untuk menampilkan paket dan limit.' })
      addToast('Cookie akun tersimpan', 'success')
      setDraft('')
      setFileName('')
      onSaved()
    } catch (e) {
      const formatted = formatMaamError(e)
      setResult({
        kind: 'error',
        text: formatted.detail ? `${formatted.title} (${formatted.detail})` : formatted.title,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2">
      <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} disabled={busy}>
        {open ? 'Tutup' : account.has_secret ? 'Ganti cookie' : '＋ Tambah cookie'}
      </Button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-border p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={handlePaste}
            rows={2}
            placeholder="Cookie atau token — tidak akan ditampilkan lagi setelah disimpan"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.json"
              className="hidden"
              onChange={uploadFile}
            />
            <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy || fileBusy}>
              {fileBusy ? 'Membaca file…' : '📁 Unggah file cookie'}
            </Button>
            <span className="text-[11px] text-muted-foreground">
              {fileName ? `File: ${fileName}` : draft ? `${parseCookiePaste(draft).count} cookie dikenali · ${draft.length} karakter` : 'Header, JSON, atau Netscape — format dikenali otomatis.'}
            </span>
          </div>
          <Button size="sm" onClick={save} disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan cookie'}
          </Button>
          {result && (
            <div
              role="status"
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                result.kind === 'success' ? 'border-green-500/40 bg-green-500/10' : 'border-red-500/40 bg-red-500/10'
              }`}
            >
              {result.text}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function AccountList({ accounts, onRefresh }: { accounts: MaamStateAccount[]; onRefresh: () => void }) {
  const addToast = useToastStore((s) => s.addToast)
  const [testing, setTesting] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  const [result, setResult] = useState<Record<number, string>>({})

  const runTest = async (id: number) => {
    setTesting(id)
    try {
      const r = await testMaamAccount(id)
      setResult((prev) => ({ ...prev, [id]: r.note || r.auth }))
      // Hasil Uji sudah disimpan server — muat ulang supaya status + kuota
      // terbaru tampil di daftar.
      onRefresh()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal uji akun', 'error')
    }
    setTesting(null)
  }

  const remove = async (id: number) => {
    setDeleting(id)
    try {
      await deleteMaamAccount(id)
      addToast('Akun dihapus', 'success')
      setConfirmDelete(null)
      onRefresh()
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Gagal menghapus akun', 'error')
    } finally {
      setDeleting(null)
    }
  }

  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        Belum ada akun. Tambahkan akun pertamamu lewat formulir “Tambah Akun” di atas, simpan kredensialnya, lalu klik Uji.
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {accounts.map((a) => {
        const quota = a.quota ?? null
        const used = quotaUsedPercent(quota)
        const quotaLabel = quota?.plan_label || `Kuota ${LABELS[a.provider] || a.provider}`
        const remaining = quotaRemainingPercent(quota)
        const resetText = formatQuotaReset(quota)
        const extraText = formatQuotaExtra(quota)
        const tz = timezoneShort(a.timezone)
        return (
          <div key={a.id} className="rounded-xl border border-border bg-card/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                  {(a.alias || a.provider).charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{a.alias}</span>
                    {tz && (
                      <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">{tz}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {LABELS[a.provider] || a.provider} · {a.has_secret ? 'Kredensial tersimpan' : 'Belum ada kredensial'}
                    {a.role ? ` · ${a.role}` : ''}
                  </div>
                  {a.email && (
                    <div className="mt-1 flex items-center gap-1.5 text-[12px] text-foreground/80" title={a.email}>
                      <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{a.email}</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={maamStatusLabel(a.status_auth) === 'Terhubung' ? 'success' : 'warning'}>{maamStatusLabel(a.status_auth)}</Badge>
                <Button size="sm" variant="outline" onClick={() => runTest(a.id)} disabled={testing === a.id}>
                  <PlugZap className="h-3.5 w-3.5 mr-1" /> Uji
                </Button>
                {a.provider === 'dot' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        window.location.href = await startMaamDotOAuth(a.id)
                      } catch (e) {
                        addToast(e instanceof Error ? e.message : 'Gagal memulai login ChatGPT', 'error')
                      }
                    }}
                  >
                    Login ChatGPT
                  </Button>
                )}
                {confirmDelete === a.id ? (
                  <>
                    <span className="text-[11px] font-medium text-destructive">Hapus akun ini?</span>
                    <Button size="sm" variant="destructive" onClick={() => remove(a.id)} disabled={deleting === a.id}>
                      {deleting === a.id ? 'Menghapus…' : 'Ya, hapus'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirmDelete(null)} disabled={deleting === a.id}>
                      Batal
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => setConfirmDelete(a.id)}
                    aria-label={`Hapus akun ${a.alias}`}
                    title={`Hapus akun ${a.alias}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>

            {a.instructions && (
              <div className="mt-2 text-[11px] text-muted-foreground italic">“{a.instructions.slice(0, 80)}”</div>
            )}

            {quota && used !== null ? (
              <div className="mt-3 space-y-1">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{quotaLabel}</span>
                  <span className="font-semibold text-primary">{used}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={100} aria-label={`Pemakaian kuota ${quotaLabel}`}>
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${used}%` }} />
                </div>
                {resetText && <div className="text-[11px] text-muted-foreground">{resetText}</div>}
                <div className="flex flex-wrap gap-x-3 text-[11px]">
                  {extraText && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary">{extraText}</span>
                  )}
                  {remaining !== null && !extraText && (
                    <span className="text-muted-foreground">Sisa {remaining}%</span>
                  )}
                  {quota.plan_value && quota.plan_value !== `Terpakai ${used}%` && (
                    <span className="text-muted-foreground">{quota.plan_value}</span>
                  )}
                </div>
              </div>
            ) : quota ? (
              <div className="mt-3 space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{quotaLabel}</span>
                  {extraText && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">{extraText}</span>
                  )}
                </div>
                {quota.plan_value && <div className="text-[11px] text-muted-foreground">{quota.plan_value}</div>}
                {resetText && <div className="text-[11px] text-muted-foreground">{resetText}</div>}
              </div>
            ) : (
              <div className="mt-2 text-[11px] text-muted-foreground">
                {a.has_secret
                  ? 'Kuota belum tersedia — klik Uji untuk menyinkronkan paket dan limit akun ini.'
                  : 'Belum ada cookie — tambah lewat tombol di bawah, lalu klik Uji untuk menampilkan paket dan limit.'}
              </div>
            )}

            {/* Auto-Approve per akun (default mati) — setiap approval otomatis
                dicatat di maam_audit_log dan tampil di tab Grup → Riwayat. */}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              <label className="inline-flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={!!a.auto_approve}
                  onChange={async (e) => {
                    const enabled = e.target.checked
                    if (enabled && !window.confirm(`Aktifkan auto-approve untuk ${a.alias}? Permintaan agen ini akan disetujui otomatis tanpa ditanya dulu (tetap tercatat di log).`)) return
                    try {
                      await setMaamAccountAutoApprove(a.id, enabled)
                      addToast(enabled ? 'Auto-approve aktif untuk akun ini' : 'Auto-approve dimatikan', 'success')
                      onRefresh()
                    } catch (err) {
                      addToast(err instanceof Error ? err.message : 'Gagal mengubah auto-approve', 'error')
                    }
                  }}
                  className="h-3.5 w-3.5"
                />
                Auto-approve
              </label>
              <span className="text-muted-foreground">Setujui permintaan agen ini otomatis (tercatat di log).</span>
            </div>

            <AccountCookieForm account={a} onSaved={onRefresh} />

            {result[a.id] && <div className="mt-2 text-[11px] text-muted-foreground">{result[a.id]}</div>}
          </div>
        )
      })}
    </div>
  )
}
