import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Badge, Input, Label, Select } from '@/components/ui'
import { useProviderManager } from '@/stores/providerManager'
import { useToastStore } from '@/stores/toastStore'
import { GEMINI_MODELS, geminiModel, setGeminiModel } from '@/lib/geminiRotation'
import { KeyRound, Plus, Trash2, ShieldCheck, RefreshCw, Loader2, AlertTriangle, Megaphone } from 'lucide-react'
import { AFFILIATE_AUTOMATION_ENABLED } from '@/lib/featureFlags'

const GEMINI_BASE = 'https://generativelanguage.googleapis.com'

function mask(key: string): string {
  const k = String(key || '')
  return k.length > 10 ? `${k.slice(0, 6)}…${k.slice(-4)}` : '••••'
}

function statusBadge(status: string) {
  if (status === 'active') return <Badge variant="success">Aktif</Badge>
  if (status === 'empty') return <Badge variant="warning">Kena limit</Badge>
  if (status === 'invalid' || status === 'expired') return <Badge variant="destructive">Tidak valid</Badge>
  return <Badge variant="secondary">Belum dicek</Badge>
}

export default function GeminiKeysPage() {
  const keys = useProviderManager((s) => s.keys.gemini || [])
  const addKey = useProviderManager((s) => s.addKey)
  const removeKey = useProviderManager((s) => s.removeKey)
  const updateKeyStatus = useProviderManager((s) => s.updateKeyStatus)
  const toast = useToastStore((s) => s.addToast)

  const [nama, setNama] = useState('')
  const [nilai, setNilai] = useState('')
  const [model, setModel] = useState(geminiModel())
  const [cekId, setCekId] = useState('')

  const tambah = () => {
    const key = nilai.trim()
    if (key.length < 20) { toast('API key Gemini terlalu pendek', 'error'); return }
    if (keys.some((k) => k.key === key)) { toast('API key itu sudah ada', 'error'); return }
    addKey('gemini', key, nama.trim() || `Gemini ${keys.length + 1}`)
    setNama(''); setNilai('')
    toast('API key Gemini ditambahkan', 'success')
  }

  const cek = async (id: string, key: string) => {
    setCekId(id)
    try {
      const res = await fetch(`${GEMINI_BASE}/v1beta/models`, { headers: { 'x-goog-api-key': key } })
      const data = await res.json().catch(() => null)
      if (res.ok && !data?.error) {
        updateKeyStatus('gemini', id, 'active')
        toast(`Key ${mask(key)} valid`, 'success')
      } else if (res.status === 429 || data?.error?.status === 'RESOURCE_EXHAUSTED') {
        updateKeyStatus('gemini', id, 'empty')
        toast(`Key ${mask(key)} kena limit kuota`, 'error')
      } else if (res.status === 401 || res.status === 403) {
        updateKeyStatus('gemini', id, 'invalid')
        toast(`Key ${mask(key)} ditolak Gemini`, 'error')
      } else {
        toast(`Key ${mask(key)}: ${data?.error?.message || `HTTP ${res.status}`}`, 'error')
      }
    } catch (e: any) {
      toast(`Gagal cek key: ${e?.message || e}`, 'error')
    } finally { setCekId('') }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="ARKX TOOLS"
        title="Gemini API"
        highlight="Keys"
        desc="Pasang beberapa API key Gemini milikmu. Saat satu key kena limit, generate script otomatis pindah ke key berikutnya."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <Section title="Tambah key" icon={<Plus className="h-4 w-4" />}>
            <Label htmlFor="gemini-nama" hint="Opsional">Nama key</Label>
            <Input id="gemini-nama" value={nama} onChange={(e) => setNama(e.target.value)} placeholder="mis. Key utama" className="mt-1.5" />
            <Label htmlFor="gemini-key" className="mt-3 block">API key Gemini</Label>
            <Input id="gemini-key" type="password" value={nilai} onChange={(e) => setNilai(e.target.value)} placeholder="AIza…" className="mt-1.5" autoComplete="off" />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Dapatkan dari aistudio.google.com → Get API key. Key disimpan di browser ini (localStorage), tidak dikirim ke server ARKX.
            </p>
            <Button onClick={tambah} className="mt-3 min-h-[44px] w-full"><Plus className="h-4 w-4" /> Tambah key</Button>
          </Section>

          <Section title="Model Gemini" icon={<ShieldCheck className="h-4 w-4" />}>
            <Label htmlFor="gemini-model">Model untuk generate script</Label>
            <Select
              id="gemini-model"
              className="mt-1.5"
              value={model}
              onChange={(e) => { setModel(e.target.value); setGeminiModel(e.target.value) }}
              options={GEMINI_MODELS.map((m) => ({ value: m, label: m }))}
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">Model harus tersedia di key yang kamu pasang. Kalau key menolak model, coba model lain.</p>
          </Section>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <Section
            title={`Key terpasang (${keys.length})`}
            icon={<KeyRound className="h-4 w-4" />}
            right={<Badge variant="outline">urutan = prioritas rotasi</Badge>}
          >
            {keys.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada key. Tambahkan minimal satu di kiri.</p>
            ) : (
              <div className="space-y-2">
                {keys.map((k, i) => (
                  <div key={k.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-orange-500/15 text-xs font-black text-orange-400">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{k.name || `Gemini ${i + 1}`}</p>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">{mask(k.key)}</p>
                    </div>
                    {statusBadge(k.status)}
                    <Button size="sm" variant="outline" onClick={() => void cek(k.id, k.key)} disabled={!!cekId} className="min-h-[36px]">
                      {cekId === k.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Cek
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => removeKey('gemini', k.id)} aria-label={`Hapus ${k.name || k.id}`} className="min-h-[36px]">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 rounded-xl border border-border bg-surface/50 p-3 text-[11px] text-muted-foreground">
              <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                Rotasi mencoba key dari atas ke bawah. Key yang kena limit ditandai “Kena limit” dan dilewati; key yang ditolak Gemini ditandai “Tidak valid”. Urutan prioritas mengikuti urutan di daftar ini (hapus lalu tambah ulang untuk mengubah urutan).
              </p>
            </div>
          </Section>

          {AFFILIATE_AUTOMATION_ENABLED && (
          <Section title="Dipakai di mana" icon={<Megaphone className="h-4 w-4" />}>
            <p className="text-sm text-muted-foreground">
              Generate script di <Link to="/generate/affiliate-automation" className="font-semibold text-primary underline">ARKX Affiliate Automation</Link> memakai key-key ini lebih dulu. Kalau semuanya gagal, sistem otomatis kembali ke AI ARKX supaya pekerjaan tidak berhenti.
            </p>
          </Section>
          )}
        </div>
      </div>
    </PageContent>
  )
}
