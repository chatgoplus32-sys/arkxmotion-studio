import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { portalResetPassword } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'

export default function PortalResetPasswordPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const addToast = useToastStore((s) => s.addToast)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async () => {
    if (password.length < 8) {
      addToast('Password minimal 8 karakter.', 'error')
      return
    }
    if (password !== confirm) {
      addToast('Konfirmasi password tidak sama.', 'error')
      return
    }
    setSubmitting(true)
    try {
      await portalResetPassword(token, password)
      addToast('Password berhasil direset. Silakan masuk.', 'success')
      navigate('/portal/login')
    } catch (e: any) {
      addToast(e?.message || 'Reset password gagal.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PortalLayout>
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-5 sm:p-8">
        <h1 className="text-2xl font-black">Reset Password Portal</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Buat password baru untuk akun portal reseller kamu.
        </p>
        {!token ? (
          <p className="mt-5 text-sm text-muted-foreground">
            Link reset tidak lengkap. Minta link baru di{' '}
            <Link to="/portal/forgot-password" className="font-semibold text-primary underline">
              lupa password portal
            </Link>
            .
          </p>
        ) : (
          <div className="mt-5 space-y-4">
            <label className="block text-sm font-medium">
              Password baru
              <Input
                className="mt-1"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 8 karakter"
                autoComplete="new-password"
              />
            </label>
            <label className="block text-sm font-medium">
              Konfirmasi password
              <Input
                className="mt-1"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Ulangi password baru"
                autoComplete="new-password"
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
            </label>
            <Button className="w-full" loading={submitting} onClick={submit}>
              Simpan Password Baru
            </Button>
          </div>
        )}
      </div>
    </PortalLayout>
  )
}
