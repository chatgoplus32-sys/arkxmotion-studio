import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { useToastStore } from '@/stores/toastStore'
import { portalForgotPassword } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'

export default function PortalForgotPasswordPage() {
  const addToast = useToastStore((s) => s.addToast)
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [devLink, setDevLink] = useState<string | null>(null)
  const [supportLink, setSupportLink] = useState<string | null>(null)

  const submit = async () => {
    setSubmitting(true)
    try {
      const data = await portalForgotPassword(email.trim())
      setSent(true)
      setDevLink(data?.devResetLink || null)
      setSupportLink(data?.supportLink || null)
      addToast('Jika email terdaftar, link reset dikirim ke email tersebut.', 'success')
    } catch (e: any) {
      addToast(e?.message || 'Gagal mengirim link reset.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PortalLayout>
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-5 sm:p-8">
        <h1 className="text-2xl font-black">Lupa Password Portal</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Masukkan email akun portal reseller. Link reset berlaku 15 menit.
        </p>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Email portal
            <Input
              className="mt-1"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@contoh.com"
              autoComplete="email"
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </label>
          <Button className="w-full" loading={submitting} onClick={submit}>
            Kirim Link Reset
          </Button>
          {sent && (
            <p className="text-sm text-muted-foreground">
              Jika email terdaftar, link reset sudah dikirim. Cek inbox dan folder spam.
            </p>
          )}
          {devLink && (
            <p className="break-all text-sm">
              Link reset (mode dev):{' '}
              <a href={devLink} className="font-semibold text-primary underline">{devLink}</a>
            </p>
          )}
          {supportLink && (
            <p className="text-sm text-muted-foreground">
              Email belum terkirim?{' '}
              <a href={supportLink} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline">
                Hubungi admin via WhatsApp
              </a>
            </p>
          )}
          <p className="text-center text-sm text-muted-foreground">
            Ingat password?{' '}
            <Link to="/portal/login" className="font-semibold text-primary underline">
              Masuk portal
            </Link>
          </p>
        </div>
      </div>
    </PortalLayout>
  )
}
