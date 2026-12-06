import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatRp } from '@/lib/payment'
import { fetchArkxCatalogue, type ArkxApiModel } from '@/lib/arkxApi'
import PortalLayout from './PortalLayout'

const BASE = 'https://arkxmotion-studio.win'

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-xl bg-black/80 p-4 text-xs leading-relaxed text-emerald-200">
      <code>{children}</code>
    </pre>
  )
}

export default function PortalDocsPage() {
  const [models, setModels] = useState<ArkxApiModel[]>([])
  const [topup, setTopup] = useState({ minTopup: 0, firstTopupMin: 0, firstTopupDeduction: 0 })
  useEffect(() => {
    fetchArkxCatalogue()
      .then((c) => {
        setModels(c.models)
        setTopup({ minTopup: c.minTopup, firstTopupMin: c.firstTopupMin, firstTopupDeduction: c.firstTopupDeduction })
      })
      .catch(() => {})
  }, [])
  const exampleModel = models[0]?.id || 'kling_2.6_std'

  return (
    <PortalLayout>

      <div className="space-y-10 text-sm leading-relaxed">
        <section>
          <h1 className="mb-2 text-3xl font-black">Dokumentasi ARKX API</h1>
          <p className="text-muted-foreground">
            API Motion Control asinkron untuk bot dan web generator. Semua harga dalam Rupiah per generate.
            Daftar akun portal di <Link className="text-primary underline" to="/portal/register">portal reseller</Link>, buat API key
            setelah disetujui, top up saldo lewat QRIS, lalu panggil endpoint di bawah.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Autentikasi</h2>
          <p className="mb-3 text-muted-foreground">
            Kirim API key sebagai <code>Authorization: Bearer arkx-live-…</code> atau header <code>X-API-Key</code>.
            Simpan key di server kamu saja — jangan taruh di kode frontend publik.
          </p>
          <Code>{`curl ${BASE}/api/v1/user/balance \\
  -H "Authorization: Bearer arkx-live-xxxxxxxx"`}</Code>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Model & Harga</h2>
          <p className="mb-3 text-muted-foreground">
            Daftar ini dibaca dari katalog yang sama dengan portal dan API, jadi harga yang kamu lihat adalah
            harga yang dipotong. Kamu juga bisa mengambilnya lewat <code>GET /api/v1/models</code>.
          </p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[560px] text-left">
              <thead className="bg-muted/50">
                <tr>
                  <th className="p-3">Model</th>
                  <th className="p-3">ID</th>
                  <th className="p-3">Resolusi</th>
                  <th className="p-3">Durasi maks</th>
                  <th className="p-3">Harga</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.id} className="border-t border-border">
                    <td className="p-3 font-medium">{m.label}</td>
                    <td className="p-3"><code>{m.id}</code></td>
                    <td className="p-3">{m.resolution}</td>
                    <td className="p-3">{m.maxDurationSeconds} dtk</td>
                    <td className="p-3">{formatRp(m.price)}/generate</td>
                  </tr>
                ))}
                {models.length === 0 && (
                  <tr><td className="p-3 text-muted-foreground" colSpan={5}>Memuat katalog…</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Saldo & Top Up</h2>
          <p className="text-muted-foreground">
            Top up pertama minimal <b>{formatRp(topup.firstTopupMin)}</b> dan saldo yang masuk{' '}
            <b>{formatRp(topup.firstTopupMin - topup.firstTopupDeduction)}</b> (nominal dikurangi{' '}
            {formatRp(topup.firstTopupDeduction)}; top up pertama di atas itu saldo masuknya nominal dikurangi{' '}
            {formatRp(topup.firstTopupDeduction)}). Top up berikutnya normal, minimal {formatRp(topup.minTopup)} dan
            saldo masuk penuh sesuai nominal terbayar. Slot bersamaan Motion Control minimal 12.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Generate Video</h2>
          <p className="mb-3 text-muted-foreground">
            <code>POST /api/v1/video/generate</code> — Motion Control butuh <code>image_url</code> (foto karakter)
            dan <code>video_url</code> (video referensi gerak), keduanya URL http/https yang bisa diakses publik.
            <code> aspect_ratio</code> 9:16 atau 16:9, <code>prompt</code> opsional maks 2500 karakter.
            Saldo dipotong sekali saat task diterima; respons 202 berisi <code>task_id</code>.
            Kirim header <code>Idempotency-Key</code> unik per pesanan agar retry tidak memotong dua kali.
          </p>
          <Code>{`curl -X POST ${BASE}/api/v1/video/generate \\
  -H "Authorization: Bearer arkx-live-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-12345" \\
  -d '{
    "model": "${exampleModel}",
    "image_url": "https://contoh.com/foto-karakter.jpg",
    "video_url": "https://contoh.com/video-referensi.mp4",
    "aspect_ratio": "9:16",
    "prompt": "karakter mengikuti gerakan video referensi"
  }'`}</Code>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Status, Hasil & Unduh</h2>
          <p className="mb-3 text-muted-foreground">
            Polling status tiap 3–5 detik sampai <code>success</code> atau <code>failed</code>.
            Task yang gagal direfund otomatis ke saldo. Segera unduh dan simpan hasil di storage kamu sendiri.
          </p>
          <Code>{`# Status
curl ${BASE}/api/v1/video/status/arkx_TASK_ID \\
  -H "Authorization: Bearer arkx-live-xxxxxxxx"

# Hasil (JSON berisi result_url)
curl ${BASE}/api/v1/video/result/arkx_TASK_ID \\
  -H "Authorization: Bearer arkx-live-xxxxxxxx"

# Unduh (redirect 302 ke file hasil)
curl -L ${BASE}/api/v1/video/download/arkx_TASK_ID \\
  -H "Authorization: Bearer arkx-live-xxxxxxxx" -o hasil.mp4`}</Code>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Error</h2>
          <p className="mb-3 text-muted-foreground">
            Semua error berbentuk <code>{'{ success: false, code, error }'}</code>. Kode yang umum:
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li><code>401 INVALID_API_KEY / API_KEY_REVOKED</code> — key salah atau sudah dicabut.</li>
            <li><code>402 INSUFFICIENT_BALANCE</code> — saldo kurang, top up lewat dashboard partner.</li>
            <li><code>403 PARTNER_SUSPENDED</code> — akun partner ditangguhkan admin.</li>
            <li><code>400 MODEL_NOT_AVAILABLE / VALIDATION_ERROR</code> — model/payload tidak valid, saldo tidak dipotong.</li>
            <li><code>429 RATE_LIMITED / CONCURRENCY_LIMIT / MODEL_BUSY</code> — tunggu lalu coba lagi.</li>
            <li><code>404 TASK_NOT_FOUND</code> — task bukan milik akunmu atau tidak ada.</li>
          </ul>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Praktik Baik</h2>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Cek saldo sebelum generate massal; tangani 402 dengan pesan top up ke pengguna kamu.</li>
            <li>Pakai Idempotency-Key per pesanan pengguna agar retry aman.</li>
            <li>Hormati slot bersamaan akunmu; antrekan sisanya di sistem kamu.</li>
            <li>Unduh hasil segera setelah sukses dan sajikan dari CDN/storage kamu sendiri.</li>
          </ul>
        </section>
      </div>
    </PortalLayout>
  )
}
