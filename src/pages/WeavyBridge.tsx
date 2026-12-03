import { useMemo, useState } from 'react'
import { PageContent, PageHeader } from '@/components/layout'
import { Button, Label, Section } from '@/components/ui'
import { AlertCircle, CheckCircle2, Copy, ExternalLink } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'

/**
 * Jembatan Weavy — bookmarklet dipasang di tab app.weavy.ai milik member.
 *
 * Semua egress server ke api.weavy.ai diblok WAF Cloudflare (403), jadi satu-
 * satunya jalur yang bisa memakai token member adalah browser yang sudah login
 * di app.weavy.ai (same-origin, IP residential + cookie cloudflare asli).
 * Bookmarklet ini mengambil antrean dari ARKX, menjalankan fetch di tab Weavy,
 * lalu mengirim hasilnya kembali ke server ARKX.
 */
export default function WeavyBridgePage() {
  const token = useAuthStore((s) => s.token)
  const [copied, setCopied] = useState(false)
  const [connection, setConnection] = useState<string | null>(null)

  const bookmarklet = useMemo(() => {
    const base = typeof window === 'undefined' ? 'https://arkxmotion-studio.win' : window.location.origin
    const appToken = token || ''
    return `javascript:(function(){if(window.__arkxWv)return;window.__arkxWv=1;var B=${JSON.stringify(base)},T=${JSON.stringify(appToken)},F=async()=>{try{var r=await fetch(B+'/api/public/weavy-bridge/pending',{headers:{'X-App-Token':T}}),j=await r.json();if(!j.ok||!j.request)return;var q=j.request,s=0,d=null;try{var p=await fetch('/api'+q.path,{method:q.method,headers:{'Authorization':'Bearer '+q.token,'Content-Type':'application/json',Accept:'application/json'},body:q.method==='GET'||q.method==='HEAD'?void 0:JSON.stringify(q.body||{})});s=p.status;var t=await p.text();try{d=JSON.parse(t)}catch(e){d=t}}catch(e){s=0;d={error:String(e)}}await fetch(B+'/api/public/weavy-bridge/result',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':T},body:JSON.stringify({id:q.id,status:s,data:d})})}catch(e){}};setInterval(F,1500);F();alert('ARKX Weavy Bridge aktif — jangan tutup tab app.weavy.ai.')})()`
  }, [token])

  const salin = async () => {
    try {
      await navigator.clipboard.writeText(bookmarklet)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setConnection('Clipboard diblokir browser — pilih teks di kolom lalu salin manual.')
    }
  }

  const cekKoneksi = async () => {
    setConnection('Mengecek…')
    try {
      const res = await fetch('/api/public/weavy-bridge/pending', { headers: { 'X-App-Token': token || '' } })
      const j = await res.json()
      setConnection(res.ok && j.ok
        ? '✅ Terhubung. Bookmarklet sudah bisa mengambil antrean dari ARKX.'
        : `⚠️ ${j?.error || 'Gagal terhubung'} — pastikan Anda sudah login ARKX.`)
    } catch (err: any) {
      setConnection(`⚠️ ${err?.message || 'Gagal terhubung'}`)
    }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="Tools"
        title="Weavy"
        highlight="Bridge"
        desc="Pasang jembatan di tab app.weavy.ai agar Motion Control bisa generate memakai token Weavy Anda. Server ARKX tidak bisa menjangkau Weavy langsung (WAF memblok semua IP server)."
      />

      <div className="flex flex-wrap gap-2 mb-6">
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">Tanpa ekstensi Chrome</span>
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">Memakai sesi Weavy Anda sendiri</span>
        <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">Tab harus tetap terbuka</span>
      </div>

      {!token && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm flex items-start gap-2">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Login dulu ke ARKX, lalu buka halaman ini lagi untuk membuat bookmarklet.</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="1️⃣ Pasang bookmarklet" className="!p-6">
          <ol className="list-decimal list-inside space-y-2 text-sm text-muted-foreground">
            <li>Buka tab baru dan login ke <a href="https://app.weavy.ai" target="_blank" rel="noreferrer" className="text-primary underline inline-flex items-center gap-1">app.weavy.ai <ExternalLink className="h-3 w-3" /></a>.</li>
            <li>Salin kode bookmarklet di bawah ke clipboard.</li>
            <li>Buat bookmark baru di browser, nama bebas (mis. <em>ARKX Weavy Bridge</em>), tempel kode itu sebagai <strong>URL/Alamat</strong>.</li>
            <li>Di tab <code>app.weavy.ai</code>, klik bookmark tersebut. Akan muncul notifikasi <em>“ARKX Weavy Bridge aktif”</em>.</li>
            <li>Biarkan tab itu terbuka selagi generate/cek limit di ARKX.</li>
          </ol>

          <div className="mt-4">
            <Label className="mb-2 block">Kode bookmarklet</Label>
            <textarea
              readOnly
              value={bookmarklet}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full h-28 px-3 py-2 rounded-lg bg-surface-secondary border border-border font-mono text-[10px] text-muted-foreground resize-none"
            />
            <Button onClick={() => void salin()} disabled={!token} className="w-full mt-2" variant="secondary">
              {copied ? <CheckCircle2 className="h-4 w-4 mr-2" /> : <Copy className="h-4 w-4 mr-2" />}
              {copied ? 'Tersalin ✓' : 'Salin kode bookmarklet'}
            </Button>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Kode ini mengandung token login ARKX Anda. Buat ulang jika Anda logout/login lagi.
            </p>
          </div>
        </Section>

        <Section title="2️⃣ Verifikasi & pakai" className="!p-6">
          <Button onClick={() => void cekKoneksi()} disabled={!token} className="w-full">
            Cek koneksi bridge
          </Button>
          {connection && (
            <p className="mt-3 p-3 rounded-lg bg-surface-secondary border border-border text-xs text-foreground">
              {connection}
            </p>
          )}

          <div className="mt-4 space-y-3 text-sm text-muted-foreground">
            <p>Setelah bookmarklet aktif:</p>
            <ul className="list-disc list-inside space-y-1.5">
              <li>Buka <strong>Kelola Token → Weavy</strong>, klik <strong>Cek Limit &amp; Status</strong>.</li>
              <li>Buka <strong>Motion → Weavy</strong>, pilih model Kling Motion Control, unggah foto + video referensi, lalu Generate.</li>
            </ul>
          </div>

          <div className="mt-4 p-3 rounded-lg bg-primary/5 border border-primary/20 text-[11px] text-muted-foreground">
            Cara kerja: ARKX mengantre permintaan → bookmarklet di tab Weavy mengambilnya → fetch dijalankan dari tab tersebut (same-origin, sudah lolos Cloudflare) → hasil dikirim balik ke ARKX. Tidak ada kredensial proxy yang dipakai untuk Weavy.
          </div>

          <a
            href="/generate/motion"
            className="mt-4 inline-flex items-center gap-1 text-sm text-primary hover:underline"
          >
            Buka Motion Control →
          </a>
        </Section>
      </div>
    </PageContent>
  )
}
