import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Section, Button, Badge, Input, Select, Textarea } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { formatRp } from '@/lib/payment'
import { QrisPanel, VelianpayCheckoutButton } from '@/components/QrisPayment'
import { arkxPartnerFetch, downloadArkxTaskResult, clearPortalTokens, createIdempotencyKey, fetchArkxCatalogue, getPortalToken, isArkxAuthError, PORTAL_ESTIMATES, PORTAL_PLATFORM_TYPES, type ArkxApiModel, type ArkxMe, type ArkxTask } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'
import { KeyRound, RefreshCw, Trash2, Wallet } from 'lucide-react'

export default function PortalDashboardPage() {
  const navigate = useNavigate()
  const { token: memberToken } = useAuthStore()
  const hasSession = Boolean(getPortalToken() || memberToken)
  const addToast = useToastStore((s) => s.addToast)
  const [me, setMe] = useState<ArkxMe | null>(null)
  const [amount, setAmount] = useState(150000)
  const [customAmount, setCustomAmount] = useState('')
  const [topupLoading, setTopupLoading] = useState(false)
  const [qris, setQris] = useState<{ checkoutUrl?: string; payableAmount?: number; qrisImage?: string; checkoutExpiresAt?: string | null; amountTotal?: number } | null>(null)
  const [keyName, setKeyName] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [keyLoading, setKeyLoading] = useState(false)
  const [packageLoading, setPackageLoading] = useState(false)
  const [revokingKeyId, setRevokingKeyId] = useState<number | null>(null)
  const [downloadingTaskId, setDownloadingTaskId] = useState<string | null>(null)
  const [rotatingKeyId, setRotatingKeyId] = useState<number | null>(null)
  const [models, setModels] = useState<ArkxApiModel[]>([])
  const [modelsError, setModelsError] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const meLoadedRef = useRef(false)
  // Guard in-flight sinkron: klik ganda sebelum state loading ter-render
  // tidak mengirim request kedua.
  const inFlightRef = useRef<Set<string>>(new Set())
  const runGuarded = useCallback(async (group: string, fn: () => Promise<void>) => {
    if (inFlightRef.current.has(group)) return
    inFlightRef.current.add(group)
    try {
      await fn()
    } finally {
      inFlightRef.current.delete(group)
    }
  }, [])

  useEffect(() => {
    fetchArkxCatalogue()
      .then((c) => { setModels(c.models); setModelsError(false) })
      .catch(() => setModelsError(true))
  }, [])

  const load = useCallback(async () => {
    if (!hasSession) return
    try {
      const data = await arkxPartnerFetch('/me', {}, memberToken)
      meLoadedRef.current = true
      setLoadError(null)
      setMe(data)
    } catch (e: any) {
      if (isArkxAuthError(e)) {
        // Sesi tidak valid/kedaluwarsa dan refresh gagal: jangan macet di
        // "Memuat…" — bersihkan sesi portal dan kembali ke login.
        clearPortalTokens()
        navigate('/portal/login', { replace: true })
        return
      }
      const message = e?.message || 'Dashboard gagal dimuat.'
      // Polling yang gagal tidak mengosongkan dashboard yang sudah tampil.
      if (meLoadedRef.current) addToast(message, 'error')
      else setLoadError(message)
    }
  }, [hasSession, memberToken, addToast, navigate])

  useEffect(() => {
    load()
  }, [load])

  const adaPending = me?.topups.some((t) => t.status === 'pending')
  useEffect(() => {
    if (!adaPending) return
    const timer = setInterval(load, 8000)
    return () => clearInterval(timer)
  }, [adaPending, load])

  const partner = me?.partner
  const approved = partner?.status === 'approved'
  const effectiveAmount = customAmount ? parseInt(customAmount, 10) : amount

  const submitTopup = () =>
    runGuarded('topup', async () => {
      if (!hasSession || !me) return
      if (!Number.isInteger(effectiveAmount) || effectiveAmount < me.minTopup) {
        addToast(`Minimal top up ${formatRp(me.minTopup)}`, 'error')
        return
      }
      setTopupLoading(true)
      try {
        const data = await arkxPartnerFetch('/topup', {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey() },
          body: JSON.stringify({ amount: effectiveAmount }),
        }, memberToken)
        setQris({
          checkoutUrl: data.qris?.checkoutUrl,
          payableAmount: data.qris?.payableAmount,
          qrisImage: data.qris?.qrisImage,
          checkoutExpiresAt: data.qris?.checkoutExpiresAt ?? null,
          amountTotal: data.topup?.amount_total,
        })
        addToast('Scan QRIS untuk membayar — saldo masuk otomatis setelah terverifikasi.', 'success')
        load()
      } catch (e: any) {
        addToast(e?.message || 'Top up gagal diajukan.', 'error')
      } finally {
        setTopupLoading(false)
      }
    })

  const createKey = (rotateId?: number) =>
    runGuarded('key', async () => {
      if (!hasSession) return
      setKeyLoading(true)
      if (rotateId) setRotatingKeyId(rotateId)
      try {
        const headers = { 'Idempotency-Key': createIdempotencyKey() }
        const data = rotateId
          ? await arkxPartnerFetch(`/keys/${rotateId}/rotate`, { method: 'POST', headers, body: '{}' }, memberToken)
          : await arkxPartnerFetch('/keys', { method: 'POST', headers, body: JSON.stringify({ name: keyName }) }, memberToken)
        setNewKey(data.key.apiKey)
        setKeyName('')
        addToast('API key dibuat. Simpan sekarang — hanya ditampilkan sekali.', 'success')
        load()
      } catch (e: any) {
        addToast(e?.message || 'API key gagal dibuat.', 'error')
      } finally {
        setKeyLoading(false)
        setRotatingKeyId(null)
      }
    })

  const buyPackage = () =>
    runGuarded('package', async () => {
      if (!hasSession || !me?.nexabotPackage) return
      setPackageLoading(true)
      try {
        const data = await arkxPartnerFetch('/package/nexabot-unlimited', {
          method: 'POST',
          headers: { 'Idempotency-Key': createIdempotencyKey() },
          body: '{}',
        }, memberToken)
        addToast(
          data.extended
            ? 'Paket unlimited ARKX Nxbot diperpanjang 7 hari dari expiry aktif.'
            : 'Paket unlimited ARKX Nxbot aktif 7 hari. Semua fitur ARKX Nxbot Rp0 selama paket aktif.',
          'success',
        )
        load()
      } catch (e: any) {
        addToast(e?.message || 'Pembelian paket gagal.', 'error')
      } finally {
        setPackageLoading(false)
      }
    })

  const revokeKey = (id: number) =>
    runGuarded(`revoke-key:${id}`, async () => {
      if (!hasSession) return
      setRevokingKeyId(id)
      try {
        await arkxPartnerFetch(`/keys/${id}/revoke`, { method: 'POST', body: '{}' }, memberToken)
        addToast('API key dicabut.', 'success')
        load()
      } catch (e: any) {
        addToast(e?.message || 'API key gagal dicabut.', 'error')
      } finally {
        setRevokingKeyId(null)
      }
    })

  const unduhTask = async (t: ArkxTask) => {
    if (downloadingTaskId) return
    setDownloadingTaskId(t.task_id)
    try {
      const hasil = await downloadArkxTaskResult(t.task_id, memberToken)
      const a = document.createElement('a')
      a.href = hasil.url
      a.download = hasil.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(hasil.url), 5000)
    } catch (e: any) {
      // Fallback terakhir: file hasil publik (provider lain mentah).
      if (t.result_url) {
        window.open(t.result_url, '_blank', 'noopener')
        addToast('Dibuka dari penyimpanan hasil.', 'info')
      } else {
        addToast(e?.message || 'Unduhan gagal.', 'error')
      }
    } finally {
      setDownloadingTaskId(null)
    }
  }

  const [reapply, setReapply] = useState({
    platformType: PORTAL_PLATFORM_TYPES[0],
    estimatedRendersPerDay: PORTAL_ESTIMATES[0],
    platformName: '',
    platformUrl: '',
    picContact: '',
    integrationPlan: '',
  })
  const [reapplyLoading, setReapplyLoading] = useState(false)
  const submitReapply = () =>
    runGuarded('reapply', async () => {
      setReapplyLoading(true)
      try {
        await arkxPartnerFetch('/apply', { method: 'POST', body: JSON.stringify(reapply) }, memberToken)
        addToast('Pengajuan baru terkirim. Admin akan meninjau lagi.', 'success')
        load()
      } catch (e: any) {
        addToast(e?.message || 'Pengajuan gagal dikirim.', 'error')
      } finally {
        setReapplyLoading(false)
      }
    })

  if (!hasSession) return <Navigate to="/portal/login" replace />

  return (
    <PortalLayout wide>
      <div className="mb-8">
        <div className="text-xs font-bold uppercase tracking-wide text-primary">ARKX API</div>
        <h1 className="text-3xl font-black">Dashboard Partner</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Saldo Rupiah, API key, paket unlimited ARKX Nxbot, dan riwayat generate untuk bot/web kamu.
          {me?.account ? <> Masuk sebagai <b>{me.account.username}</b> ({me.account.email}).</> : null}{' '}
          <Link to="/portal/docs" className="font-semibold text-primary underline">Dokumentasi API</Link>
        </p>
      </div>
      <div>
        {!me ? (
          loadError ? (
            <Section title="Dashboard gagal dimuat">
              <p className="mb-4 text-sm text-muted-foreground">{loadError}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => { setLoadError(null); load() }}>Coba Lagi</Button>
                <Link to="/portal/login" className="rounded-xl border border-border px-5 py-3 font-semibold">Masuk Ulang</Link>
              </div>
            </Section>
          ) : (
            <p className="text-sm text-muted-foreground">Memuat…</p>
          )
        ) : !partner ? (
          <Section title="Belum jadi partner">
            <p className="mb-4 text-sm text-muted-foreground">
              Ajukan akun partner dulu lewat portal. Setelah disetujui admin, dashboard ini aktif.
            </p>
            <Link to="/portal/register" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">Daftar di Portal</Link>
          </Section>
        ) : !approved ? (
          <Section title="Status pengajuan">
            <p className="text-sm text-muted-foreground">
              Platform <b>{partner.platformName}</b> berstatus <Badge>{partner.status}</Badge>
              {partner.adminNote ? <> — catatan admin: {partner.adminNote}</> : null}
            </p>
            {partner.status === 'pending' && (
              <p className="mt-2 text-sm text-muted-foreground">
                Admin sedang meninjau platform kamu. API key dan top up aktif setelah pengajuan disetujui.
              </p>
            )}
            {partner.status === 'suspended' && (
              <p className="mt-2 text-sm text-muted-foreground">
                Akun partner ditangguhkan admin. API key tidak bisa dipakai sampai diaktifkan lagi — hubungi admin ARKX.
              </p>
            )}
            {partner.status === 'rejected' && (
              <div className="mt-4">
                <p className="mb-3 text-sm text-muted-foreground">Perbarui data platform lalu kirim pengajuan lagi:</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium">
                    Jenis platform
                    <Select className="mt-1" value={reapply.platformType} onChange={(e) => setReapply({ ...reapply, platformType: e.target.value })} options={PORTAL_PLATFORM_TYPES.map((x) => ({ value: x, label: x }))} />
                  </label>
                  <label className="text-sm font-medium">
                    Estimasi render / hari
                    <Select className="mt-1" value={reapply.estimatedRendersPerDay} onChange={(e) => setReapply({ ...reapply, estimatedRendersPerDay: e.target.value })} options={PORTAL_ESTIMATES.map((x) => ({ value: x, label: `${x} render` }))} />
                  </label>
                  <label className="text-sm font-medium">
                    Nama bot / web
                    <Input className="mt-1" value={reapply.platformName} onChange={(e) => setReapply({ ...reapply, platformName: e.target.value })} />
                  </label>
                  <label className="text-sm font-medium">
                    Link / handle bot atau web
                    <Input className="mt-1" value={reapply.platformUrl} onChange={(e) => setReapply({ ...reapply, platformUrl: e.target.value })} />
                  </label>
                  <label className="text-sm font-medium sm:col-span-2">
                    Kontak PIC (Telegram / WhatsApp)
                    <Input className="mt-1" value={reapply.picContact} onChange={(e) => setReapply({ ...reapply, picContact: e.target.value })} />
                  </label>
                  <label className="text-sm font-medium sm:col-span-2">
                    Rencana integrasi (opsional)
                    <Textarea className="mt-1" value={reapply.integrationPlan} onChange={(e) => setReapply({ ...reapply, integrationPlan: e.target.value })} />
                  </label>
                </div>
                <Button className="mt-4" loading={reapplyLoading} onClick={submitReapply}>Kirim Pengajuan Lagi</Button>
              </div>
            )}
          </Section>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Wallet className="h-4 w-4" /> Saldo ARKX API</div>
                <div className="mt-1 text-2xl font-black">{formatRp(me.balance)}</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm text-muted-foreground">Platform</div>
                <div className="mt-1 truncate font-bold">{partner.platformName}</div>
                <div className="text-xs text-muted-foreground">{partner.platformType}</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm text-muted-foreground">Slot bersamaan</div>
                <div className="mt-1 text-2xl font-black">{me.activeTasks ?? 0} / {partner.concurrentLimit}</div>
                <div className="text-xs text-muted-foreground">task aktif / slot (Motion Control min 12)</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm text-muted-foreground">Status akun & top up</div>
                <div className="mt-1"><Badge variant="success">{partner.status}</Badge></div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {me.isFirstTopup
                    ? `Top up pertama belum dilakukan (min ${formatRp(me.firstTopupMin)}, saldo masuk ${formatRp(me.firstTopupMin - me.firstTopupDeduction)})`
                    : 'Top up pertama selesai; top up berikutnya normal'}
                </div>
              </div>
            </div>

            {me.usageSummary && (
              <Section title="Ringkasan Usage" sub="Jumlah task dan belanja saldo (task refund tidak dihitung belanja).">
                <div className="overflow-x-auto">
                  <table className="responsive-table w-full min-w-[520px] text-left text-sm">
                    <thead><tr className="text-muted-foreground"><th className="p-2">Periode</th><th className="p-2">Task</th><th className="p-2">Sukses</th><th className="p-2">Gagal</th><th className="p-2">Belanja</th></tr></thead>
                    <tbody>
                      {([
                        ['Hari ini', me.usageSummary.today],
                        ['7 hari terakhir', me.usageSummary.last7Days],
                        ['30 hari terakhir', me.usageSummary.last30Days],
                      ] as const).map(([label, w]) => (
                        <tr key={label} className="border-t border-border">
                          <td data-label="Periode" className="p-2 font-medium">{label}</td>
                          <td data-label="Task" className="p-2">{w.tasks}</td>
                          <td data-label="Sukses" className="p-2">{w.success}</td>
                          <td data-label="Gagal" className="p-2">{w.failed}</td>
                          <td data-label="Belanja" className="p-2">{formatRp(w.spend)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!!me.usageByModel?.length && (
                  <ul className="mt-3 space-y-1 text-sm">
                    {me.usageByModel.map((row) => (
                      <li key={row.model} className="flex flex-wrap justify-between gap-3 border-b border-border/60 py-1">
                        <span><code className="text-xs">{row.model}</code> · {row.tasks} task (30 hari)</span>
                        <span>{formatRp(row.spend)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}

            {me.nexabotPackage && (
              <Section
                title="Paket Unlimited ARKX Nxbot"
                sub={`Semua fitur ARKX Nxbot Rp0/generate selama paket aktif. Motion Control tetap per generate. Harga ${formatRp(me.nexabotPackage.price)} / ${me.nexabotPackage.days} hari, dibayar dari saldo wallet.`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">
                    {me.nexabotPackage.active && me.nexabotPackage.expiresAt
                      ? <>Status <Badge variant="success">aktif</Badge> sampai <b>{new Date(me.nexabotPackage.expiresAt).toLocaleString('id-ID')}</b>. Beli lagi untuk memperpanjang {me.nexabotPackage.days} hari dari expiry ini.</>
                      : <>Status <Badge>tidak aktif</Badge>. Setelah kedaluwarsa, harga per generate ARKX Nxbot berlaku lagi otomatis.</>}
                  </p>
                  <Button loading={packageLoading} onClick={buyPackage}>
                    {me.nexabotPackage.active ? 'Perpanjang' : 'Beli'} {formatRp(me.nexabotPackage.price)}
                  </Button>
                </div>
              </Section>
            )}

            <Section title="Model & Harga" sub="Harga per generate dari katalog server yang sama dengan portal, docs, dan API.">
              <ul className="space-y-1 text-sm">
                {models.map((m) => (
                  <li key={m.id} className="flex flex-wrap justify-between gap-3 border-b border-border/60 py-1">
                    <span>{m.label} <code className="text-xs text-muted-foreground">{m.id}</code>{m.modes?.length ? <span className="text-muted-foreground"> · mode {m.modes.join(', ')}</span> : null}{m.provider === 'nexabot' && me.nexabotPackage?.active ? <span className="text-emerald-500"> · Rp0 dengan paket aktif</span> : null}</span>
                    <b>{formatRp(m.price)}/generate</b>
                  </li>
                ))}
                {models.length === 0 && <li className="text-muted-foreground">{modelsError ? 'Katalog gagal dimuat — muat ulang halaman untuk melihat harga.' : 'Memuat katalog…'}</li>}
              </ul>
            </Section>

            <Section title="Top Up Saldo (QRIS)" sub="Scan QRIS lalu tunggu — pembayaran terverifikasi dan saldo masuk otomatis, tanpa tombol konfirmasi.">
              <p className="mb-3 rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                {me.isFirstTopup
                  ? <>Top up pertama minimal <b>{formatRp(me.firstTopupMin)}</b>, saldo masuk <b>{formatRp(me.firstTopupMin - me.firstTopupDeduction)}</b> (nominal dikurangi {formatRp(me.firstTopupDeduction)}). Top up berikutnya normal, minimal {formatRp(10000)} dan saldo masuk penuh.</>
                  : <>Top up berikutnya normal: minimal {formatRp(me.minTopup)}, saldo masuk penuh sesuai nominal terbayar.</>}
              </p>
              <div className="mb-3 flex flex-wrap gap-2">
                {me.topupPresets.map((preset) => (
                  <button
                    key={preset}
                    onClick={() => { setAmount(preset); setCustomAmount('') }}
                    className={`rounded-lg border px-3 py-2 text-sm ${!customAmount && amount === preset ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                  >
                    {formatRp(preset)}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input
                    aria-label="Nominal top up lain"
                    inputMode="numeric"
                    placeholder={`Nominal lain (min ${formatRp(me.minTopup)})`}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                </div>
                <Button loading={topupLoading} onClick={submitTopup}>Buat QRIS{Number.isInteger(effectiveAmount) && effectiveAmount > 0 ? ` ${formatRp(effectiveAmount)}` : ''}</Button>
              </div>
              {qris && (
                <div className="mt-4">
                  {qris.checkoutUrl || qris.qrisImage ? (
                    <VelianpayCheckoutButton url={qris.checkoutUrl} payable={qris.payableAmount} image={qris.qrisImage} expiresAt={qris.checkoutExpiresAt} />
                  ) : (
                    <QrisPanel exactAmount={qris.amountTotal} />
                  )}
                  <p className="text-xs text-muted-foreground">Setelah membayar, saldo bertambah otomatis. Halaman ini memperbarui sendiri.</p>
                </div>
              )}
            </Section>

            <Section title="API Key" sub="Plaintext hanya ditampilkan sekali saat dibuat. Yang tersimpan di server hanya hash-nya.">
              {newKey && (
                <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                  <div className="mb-1 text-sm font-semibold">API key baru — simpan sekarang:</div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 break-all rounded-lg bg-black/70 px-3 py-2 text-xs text-emerald-200">{newKey}</code>
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(newKey)
                          addToast('API key disalin.', 'success')
                        } catch {
                          addToast('Gagal menyalin otomatis — seleksi teks key lalu salin manual.', 'error')
                        }
                      }}
                    >
                      Salin
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setNewKey(null)}>Sudah disimpan</Button>
                  </div>
                </div>
              )}
              <div className="mb-4 flex flex-col gap-3 sm:flex-row">
                <div className="flex-1">
                  <Input aria-label="Nama API key" placeholder="Nama key (mis. bot-telegram)" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
                </div>
                <Button loading={keyLoading && rotatingKeyId === null} disabled={keyLoading || revokingKeyId !== null} onClick={() => createKey()}>
                  <KeyRound className="mr-1 h-4 w-4" /> Buat API Key
                </Button>
              </div>
              <div className="space-y-2">
                {me.keys.map((k) => (
                  <div key={k.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3 text-sm">
                    <code>{k.prefix}…{k.last4}</code>
                    <span className="text-muted-foreground">{k.name || 'tanpa nama'}</span>
                    {k.revoked_at ? <Badge variant="destructive">dicabut</Badge> : <Badge variant="success">aktif</Badge>}
                    <span className="text-xs text-muted-foreground">
                      {k.last_used_at ? `terakhir dipakai ${new Date(k.last_used_at).toLocaleString('id-ID')}` : 'belum pernah dipakai'}
                    </span>
                    {!k.revoked_at && (
                      <span className="ml-auto flex gap-2">
                        <Button size="sm" variant="outline" loading={rotatingKeyId === k.id} disabled={keyLoading || revokingKeyId !== null} onClick={() => createKey(k.id)}>
                          <RefreshCw className="mr-1 h-3 w-3" /> Rotasi
                        </Button>
                        <Button size="sm" variant="destructive" loading={revokingKeyId === k.id} disabled={keyLoading || (revokingKeyId !== null && revokingKeyId !== k.id)} onClick={() => revokeKey(k.id)}>
                          <Trash2 className="mr-1 h-3 w-3" /> Cabut
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
                {me.keys.length === 0 && <p className="text-sm text-muted-foreground">Belum ada API key.</p>}
              </div>
            </Section>

            <Section title="Riwayat Generate">
              <div className="overflow-x-auto">
                <table className="responsive-table w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="text-muted-foreground"><th className="p-2">Task</th><th className="p-2">Model</th><th className="p-2">Status</th><th className="p-2">Biaya</th><th className="p-2">Waktu</th></tr></thead>
                  <tbody>
                    {me.tasks.map((t) => (
                      <tr key={t.task_id} className="border-t border-border">
                        <td data-label="Task" className="max-w-[180px] truncate p-2"><code className="text-xs">{t.task_id}</code></td>
                        <td data-label="Model" className="p-2">{t.model}</td>
                        <td data-label="Status" className="p-2">
                          <Badge variant={t.status === 'success' ? 'success' : t.status === 'failed' ? 'destructive' : 'warning'}>{t.status}</Badge>
                          {t.refunded && <span className="ml-1 text-xs text-muted-foreground">refund</span>}
                          {t.package_covered && <span className="ml-1 text-xs text-emerald-500">paket unlimited</span>}
                          {t.status === 'success' && <Button size="sm" variant="outline" className="ml-2" loading={downloadingTaskId === t.task_id} disabled={downloadingTaskId !== null} onClick={() => void unduhTask(t)}>Unduh bersih</Button>}
                          {typeof t.result?.voice_id === 'string' && <span className="ml-2 text-xs text-muted-foreground">voice_id: {t.result.voice_id}</span>}
                        </td>
                        <td data-label="Biaya" className="p-2">{formatRp(t.charge_amount)}</td>
                        <td data-label="Waktu" className="p-2 text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</td>
                      </tr>
                    ))}
                    {me.tasks.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Belum ada generate lewat API.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section title="Riwayat Saldo & Top Up">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-bold">Ledger</h3>
                  <ul className="space-y-1 text-sm">
                    {me.ledger.map((row) => (
                      <li key={row.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                        <span>{row.reason.replaceAll('_', ' ')}{row.note ? <span className="ml-2 text-xs text-muted-foreground">{row.note}</span> : null}<span className="ml-2 text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('id-ID')}</span></span>
                        <span className={row.delta >= 0 ? 'text-emerald-500' : ''}>{row.delta >= 0 ? '+' : ''}{formatRp(row.delta)}</span>
                      </li>
                    ))}
                    {me.ledger.length === 0 && <li className="text-muted-foreground">Belum ada mutasi.</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 font-bold">Top Up</h3>
                  <ul className="space-y-1 text-sm">
                    {me.topups.map((t) => (
                      <li key={t.id} className="flex justify-between gap-3 border-b border-border/60 py-1">
                        <span>bayar {formatRp(t.amount_total || t.amount)}{t.credit_amount != null ? <> · saldo masuk {formatRp(t.credit_amount)}</> : null}{t.is_first_topup ? ' · top up pertama' : ''}<span className="ml-2 text-xs text-muted-foreground">{new Date(t.created_at).toLocaleString('id-ID')}</span></span>
                        <Badge variant={t.status === 'approved' ? 'success' : t.status === 'rejected' ? 'destructive' : 'warning'}>{t.status}</Badge>
                      </li>
                    ))}
                    {me.topups.length === 0 && <li className="text-muted-foreground">Belum ada top up.</li>}
                  </ul>
                </div>
              </div>
            </Section>
          </div>
        )}
      </div>
    </PortalLayout>
  )
}
