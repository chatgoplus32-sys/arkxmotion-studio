import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { portalLogin } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'

export default function PortalLoginPage() {
  const navigate = useNavigate()
  const addToast = useToastStore((s) => s.addToast)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async () => {
    setSubmitting(true)
    try {
      await portalLogin(identifier.trim(), password)
      navigate('/portal/dashboard')
    } catch (e: any) {
      addToast(e?.message || 'Login gagal.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PortalLayout>
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-5 sm:p-8">
        <h1 className="text-2xl font-black">Masuk Portal API</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Akun portal reseller terpisah dari akun member ARKX Motion Studio.
        </p>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Username / email
            <Input
              className="mt-1"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="username atau email portal"
              autoComplete="username"
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </label>
          <label className="block text-sm font-medium">
            Password
            <Input
              className="mt-1"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password akun portal"
              autoComplete="current-password"
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </label>
          <Button className="w-full" loading={submitting} onClick={submit}>
            Masuk
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Lupa password?{' '}
            <Link to="/portal/forgot-password" className="font-semibold text-primary underline">
              Reset password portal
            </Link>
          </p>
          <p className="text-center text-sm text-muted-foreground">
            Belum punya akun portal?{' '}
            <Link to="/portal/register" className="font-semibold text-primary underline">
              Daftar sebagai reseller API
            </Link>
          </p>
        </div>
      </div>
    </PortalLayout>
  )
}
