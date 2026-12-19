import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { Wallet, ArrowRight } from 'lucide-react'
import { formatRp } from '@/lib/payment'
import { fetchRunninghubWallet } from '@/lib/runninghubWallet'

/**
 * Top up RunningHub DITUTUP SEMENTARA (provider KOID/mati, keputusan James
 * 2026-12-05). Halaman ini sengaja TIDAK lagi menampilkan form top up —
 * member yang membuka /topup/runninghub langsung (bookmark/link lama)
 * melihat pengumuman yang sama, bukan form yang tidak berfungsi atau error
 * kosong.
 *
 * Yang tetap jalan: saldo RunningHub yang sudah ada (ditampilkan di sini),
 * riwayat top up lama, dan migrasi saldo ke Kie AI (tombol di Admin Topup
 * tab Kie). Server juga menolak pengajuan top up baru dengan 410
 * (POST /api/runninghub-wallet/topup), jadi penutupan ini bukan cuma
 * kosmetik di UI.
 */
export default function RunningHubTopupPage() {
  const { token } = useAuthStore()
  const [balance, setBalance] = useState<number | null>(null)

  const fetchWallet = useCallback(async () => {
    if (!token) return
    try {
      const w = await fetchRunninghubWallet(token)
      if (w) setBalance(w.balance)
    } catch (e) { console.warn('[RunningHubTopup] Failed to fetch wallet:', e) }
  }, [token])

  useEffect(() => { fetchWallet() }, [fetchWallet])

  return (
    <PageContent width="narrow">
      <PageHeader
        eyebrow="RunningHub"
        title="Top Up"
        highlight="Dihentikan Sementara"
        desc="Provider RunningHub sudah tidak aktif, jadi top up baru tidak dibuka untuk sementara."
      />

      <Section title="Top Up RunningHub Dihentikan Sementara">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 text-center">
          <div className="text-4xl mb-3">⏸️</div>
          <div className="text-lg font-semibold text-amber-400">
            Top up RunningHub dihentikan sementara
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Provider RunningHub sudah tidak aktif (KOID), jadi kami menutup pengajuan top up baru
            untuk sementara. Saldo RunningHub kamu yang sudah ada <b className="text-foreground">tidak hilang</b> —
            saldo itu dimigrasi 1:1 Rupiah ke saldo Kie AI, supaya kamu bisa langsung generate
            Motion Control (Kling 2.6/3.0 &amp; Aa2gen) dengan tarif Rp 1.500/generate.
          </p>

          {balance !== null && (
            <div className="mx-auto mt-4 flex max-w-xs items-center gap-3 rounded-xl border border-border bg-background/40 p-4 text-left">
              <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10">
                <Wallet className="h-5 w-5 text-primary" />
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Sisa saldo RunningHub kamu</div>
                <div className="text-xl font-bold">{formatRp(balance)}</div>
              </div>
            </div>
          )}

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <Link to="/topup/kie">
              <Button className="w-full sm:w-auto">
                Top Up Kie AI <ArrowRight className="ml-1 h-4 w-4" />
              </Button>
            </Link>
            <Link to="/saldo">
              <Button variant="outline" className="w-full sm:w-auto">
                Lihat Saldo Layanan
              </Button>
            </Link>
          </div>

          <p className="mt-4 text-[11px] text-muted-foreground">
            Top up RunningHub yang sudah diajukan sebelum penutupan dan masih pending tetap
            diproses otomatis bila pembayarannya lunas. Ada pertanyaan? Hubungi admin.
          </p>
        </div>
      </Section>
    </PageContent>
  )
}
