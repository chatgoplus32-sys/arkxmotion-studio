import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Input, Select, Textarea } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { portalRegister, PORTAL_ESTIMATES, PORTAL_PLATFORM_TYPES } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'

export default function PortalRegisterPage() {
  const navigate = useNavigate()
  const addToast = useToastStore((s) => s.addToast)
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({
    username: '',
    email: '',
    password: '',
    name: '',
    platformType: PORTAL_PLATFORM_TYPES[0],
    estimatedRendersPerDay: PORTAL_ESTIMATES[0],
    platformName: '',
    platformUrl: '',
    picContact: '',
    integrationPlan: '',
  })
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value })

  const submit = async () => {
    setSubmitting(true)
    try {
      await portalRegister(form)
      addToast('Akun portal dibuat. Pengajuan menunggu persetujuan admin.', 'success')
      navigate('/portal/dashboard')
    } catch (e: any) {
      addToast(e?.message || 'Pendaftaran gagal.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PortalLayout wide>
      <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-card p-5 sm:p-8">
        <h1 className="text-2xl font-black">Daftar Portal API Reseller</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Buat akun portal khusus API — tidak perlu akun member. Pengajuan ditinjau manual oleh admin
          berdasarkan aktivitas bot/web kamu; setelah disetujui kamu bisa membuat API key dan top up saldo.
        </p>
        <form onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium">
            Username
            <Input className="mt-1" value={form.username} onChange={set('username')} placeholder="username portal" autoComplete="username" />
          </label>
          <label className="text-sm font-medium">
            Email
            <Input className="mt-1" type="email" value={form.email} onChange={set('email')} placeholder="email@kamu.com" autoComplete="email" />
          </label>
          <label className="text-sm font-medium">
            Password (min. 8 karakter)
            <Input className="mt-1" type="password" value={form.password} onChange={set('password')} placeholder="Password akun portal" autoComplete="new-password" />
          </label>
          <label className="text-sm font-medium">
            Nama (opsional)
            <Input className="mt-1" value={form.name} onChange={set('name')} placeholder="Nama kamu / tim" autoComplete="name" />
          </label>
          <label className="text-sm font-medium">
            Jenis platform
            <Select
              className="mt-1"
              value={form.platformType}
              onChange={set('platformType')}
              options={PORTAL_PLATFORM_TYPES.map((t) => ({ value: t, label: t }))}
            />
          </label>
          <label className="text-sm font-medium">
            Estimasi render / hari
            <Select
              className="mt-1"
              value={form.estimatedRendersPerDay}
              onChange={set('estimatedRendersPerDay')}
              options={PORTAL_ESTIMATES.map((t) => ({ value: t, label: `${t} render` }))}
            />
          </label>
          <label className="text-sm font-medium">
            Nama bot / web
            <Input className="mt-1" value={form.platformName} onChange={set('platformName')} placeholder="Nama platform kamu" />
          </label>
          <label className="text-sm font-medium">
            Link / handle bot atau web
            <Input className="mt-1" value={form.platformUrl} onChange={set('platformUrl')} placeholder="@namabot atau https://…" />
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            Kontak PIC (Telegram / WhatsApp)
            <Input className="mt-1" value={form.picContact} onChange={set('picContact')} placeholder="@username atau 08…" />
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            Rencana integrasi (opsional)
            <Textarea className="mt-1" value={form.integrationPlan} onChange={set('integrationPlan')} placeholder="Ceritakan singkat bagaimana API akan dipakai." />
          </label>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button type="submit" loading={submitting}>
            Daftar & Ajukan Akses API
          </Button>
          <p className="text-sm text-muted-foreground">
            Sudah punya akun portal?{' '}
            <Link to="/portal/login" className="font-semibold text-primary underline">
              Masuk
            </Link>
          </p>
        </div>
        </form>
      </div>
    </PortalLayout>
  )
}
