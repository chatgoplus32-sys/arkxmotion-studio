import { useCallback, useEffect, useState } from 'react'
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
  // Null sampai katalog benar-benar termuat: jangan pernah menampilkan Rp0
  // atau harga tebakan saat loading/error.
  const [topup, setTopup] = useState<{ minTopup: number; firstTopupMin: number; firstTopupDeduction: number } | null>(null)
  const [pkg, setPkg] = useState<{ price: number; days: number } | null>(null)
  const [catalogueState, setCatalogueState] = useState<'loading' | 'ready' | 'error'>('loading')
  const loadCatalogue = useCallback(() => {
    setCatalogueState('loading')
    fetchArkxCatalogue()
      .then((c) => {
        setModels(c.models)
        setTopup({ minTopup: c.minTopup, firstTopupMin: c.firstTopupMin, firstTopupDeduction: c.firstTopupDeduction })
        setPkg(c.nexabotUnlimitedPackage)
        setCatalogueState('ready')
      })
      .catch(() => setCatalogueState('error'))
  }, [])
  useEffect(() => { loadCatalogue() }, [loadCatalogue])
  const exampleModel = models[0]?.id || 'kling_2.6_std'

  return (
    <PortalLayout>

      <div className="space-y-10 text-sm leading-relaxed">
        <section>
          <h1 className="mb-2 text-3xl font-black">Dokumentasi ARKX API</h1>
          <p className="text-muted-foreground">
            API Motion Control dan semua fitur ARKX Nxbot untuk bot dan web generator. Semua harga dalam Rupiah per generate, atau paket unlimited ARKX Nxbot mingguan.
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
          <div className="max-w-full overflow-x-auto rounded-xl border border-border" role="region" aria-label="Tabel model dan harga (geser horizontal bila sempit)" tabIndex={0}>
            <table className="w-full min-w-[720px] text-left">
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
                    <td className="p-3 font-medium">{m.label}<div className="text-xs text-muted-foreground">{m.category}{m.modes?.length ? ` · mode ${m.modes.join(', ')}` : ''}</div></td>
                    <td className="p-3"><code>{m.id}</code></td>
                    <td className="p-3">{m.resolution}</td>
                    <td className="p-3">{m.maxDurationSeconds > 0 ? `${m.maxDurationSeconds} dtk` : '-'}</td>
                    <td className="p-3">{formatRp(m.price)}/generate</td>
                  </tr>
                ))}
                {models.length === 0 && (
                  <tr>
                    <td className="p-3 text-muted-foreground" colSpan={5}>
                      {catalogueState === 'error' ? (
                        <>Katalog gagal dimuat, harga belum bisa ditampilkan. <button type="button" className="font-semibold text-primary underline" onClick={loadCatalogue}>Coba lagi</button></>
                      ) : 'Memuat katalog…'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Saldo & Top Up</h2>
          {!topup || !pkg ? (
            <p className="text-muted-foreground">
              {catalogueState === 'error' ? (
                <>Nominal top up dan harga paket gagal dimuat. <button type="button" className="font-semibold text-primary underline" onClick={loadCatalogue}>Coba lagi</button></>
              ) : 'Memuat nominal top up dan harga paket…'}
            </p>
          ) : (
          <>
          <p className="text-muted-foreground">
            Top up pertama minimal <b>{formatRp(topup.firstTopupMin)}</b> dan saldo yang masuk{' '}
            <b>{formatRp(topup.firstTopupMin - topup.firstTopupDeduction)}</b> (nominal dikurangi{' '}
            {formatRp(topup.firstTopupDeduction)}; top up pertama di atas itu saldo masuknya nominal dikurangi{' '}
            {formatRp(topup.firstTopupDeduction)}). Top up berikutnya normal, minimal {formatRp(topup.minTopup)} dan
            saldo masuk penuh sesuai nominal terbayar. Slot bersamaan Motion Control minimal 12.
          </p>
          <p className="mt-3 text-muted-foreground">
            <b>Paket unlimited ARKX Nxbot {formatRp(pkg.price)}/{pkg.days} hari:</b> beli/perpanjang dari dashboard
            partner memakai saldo wallet. Selama aktif, semua fitur ARKX Nxbot (Omni Flash, Omni Lama, gambar,
            musik, TTS, ElevenLabs, clone voice) dipotong Rp0 dan task ditandai <code>package_covered: true</code>;
            rate limit dan slot bersamaan tetap berlaku. Beli lagi saat aktif memperpanjang {pkg.days} hari dari
            expiry aktif. Setelah kedaluwarsa harga per generate berlaku lagi otomatis.
            Motion Control <b>tidak</b> termasuk paket dan tetap per generate.
            Status paket juga ada di <code>GET /api/v1/user/balance</code>.
          </p>
          </>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Generate Video</h2>
          <p className="mb-3 text-muted-foreground">
            <code>POST /api/v1/video/generate</code> — Motion Control butuh <code>image_url</code> (foto karakter)
            dan <code>video_url</code> (video referensi gerak), keduanya URL http/https yang bisa diakses publik.
            <code> aspect_ratio</code> 9:16 atau 16:9, <code>prompt</code> opsional maks 2500 karakter.
            Saldo dipotong sekali saat task diterima; respons 202 berisi <code>task_id</code>.
            Kirim header <code>Idempotency-Key</code> unik per pesanan agar retry tidak memotong dua kali.
            Permintaan ulang dengan key yang sama mengembalikan task yang sama dengan <code>idempotent_replay: true</code> tanpa potongan kedua.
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
          <h2 className="mb-2 text-xl font-black">Generate Omni Flash</h2>
          <p className="mb-3 text-muted-foreground">
            Model <code>omni_flash</code> memakai field <code>mode</code> dan <code>media</code> berupa array
            base64 data URI (<code>data:image/…;base64,…</code> atau <code>data:video/…;base64,…</code>), bukan URL.
            Mode: <code>t2v</code> tanpa media, <code>sfv</code> tepat 1 gambar, <code>i2v</code> 1–5 gambar,
            <code> r2v</code> 1 video + maksimal 1 gambar, <code>extend</code> tepat 1 video.
            <code> prompt</code> wajib. <code>aspect_ratio</code> 9:16 atau 16:9.
            <code> resolution</code> 720 atau 1080 untuk t2v/sfv/i2v/r2v (extend selalu 1080p).
            <code> duration</code> 1–60 detik, default 15, untuk t2v/sfv/i2v/extend; r2v mengikuti video sumber.
            Harga Omni Flash tercantum di tabel model di atas dan dipotong sekali per generate.
          </p>
          <Code>{`curl -X POST ${BASE}/api/v1/video/generate \
  -H "Authorization: Bearer arkx-live-xxxxxxxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-omni-12345" \
  -d '{
    "model": "omni_flash",
    "mode": "i2v",
    "prompt": "karakter tersenyum lalu melambai ke kamera",
    "media": ["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ..."],
    "aspect_ratio": "9:16",
    "resolution": 720,
    "duration": 15
  }'`}</Code>
        </section>


        <section>
          <h2 className="mb-2 text-xl font-black">Semua Fitur ARKX Nxbot</h2>
          <p className="mb-3 text-muted-foreground">
            Semua fitur memakai endpoint yang sama <code>POST /api/v1/video/generate</code> dengan
            <code> model</code> dari tabel di atas, lalu status/result/download yang sama.
            Fitur sinkron (gambar premium, ElevenLabs, clone voice) langsung berstatus <code>success</code>
            di respons generate. Media selalu base64 data URI, bukan URL, kecuali
            <code> reference_images</code> gambar premium yang juga menerima URL https.
          </p>
          <ul className="list-disc space-y-2 pl-5 text-muted-foreground">
            <li><code>omni_lama</code> — mode <code>t2v</code> tanpa media atau <code>sfv</code> tepat 1 gambar;
              durasi tetap 10 detik, <code>aspect_ratio</code> 9:16/16:9, <code>resolution</code> 720/1080.</li>
            <li><code>nexabot_image</code> — <code>prompt</code> maks 3000 karakter, <code>image_model</code> salah satu
              opsi di <code>GET /api/v1/models</code> (default nano_banana_2). Model nano memakai
              <code> aspect_ratio</code> (+ <code>resolution</code> 0.5K/1K/2K/4K khusus nano_banana_2/pro);
              model gpt/mai memakai <code>image_size</code>. <code>reference_images</code> maks 10.</li>
            <li><code>nexabot_gpt_image</code> — job GPT Image: <code>prompt</code>, <code>aspect_ratio</code>
              1:1/16:9/9:16, <code>references</code> maks 10 data URI gambar. Polling sampai sukses lalu unduh.</li>
            <li><code>nexabot_music</code> — cukup <code>prompt</code> deskripsi musik.</li>
            <li><code>nexabot_tts</code> — <code>prompt</code> teks yang dibacakan + <code>voice</code> opsional
              (default Achernar; daftar voice ada di opsi model <code>GET /api/v1/models</code>).</li>
            <li><code>nexabot_elevenlabs</code> — <code>text</code> + <code>speaker_id</code> wajib;
              opsional <code>language_code</code> (default id-id), <code>elevenlabs_model</code>,
              <code> style/stability/similarity_boost</code> 0–1, <code>speed</code> 0.7–1.2, <code>pitch</code> -12..12.
              Hasil berisi <code>result.timestamps</code> bila upstream mengirimnya.</li>
            <li><code>nexabot_voice_clone</code> — <code>name</code>, <code>gender</code> female/male, dan
              <code> audio</code> data URI wav/mp3/m4a (sample 15–60 detik, maks 10 MB).
              Hasil berisi <code>result.voice_id</code> untuk dipakai sebagai <code>speaker_id</code> ElevenLabs.</li>
          </ul>
          <div className="mt-4 space-y-4">
            <Code>{`# Musik / TTS / gambar (ganti model + field sesuai daftar di atas)
curl -X POST ${BASE}/api/v1/video/generate \\
  -H "Authorization: Bearer <redacted>" \\
  -H "Content-Type: application/json" \\
  -d '{ "model": "nexabot_music", "prompt": "lo-fi piano santai untuk kafe" }'

curl -X POST ${BASE}/api/v1/video/generate \\
  -H "Authorization: Bearer <redacted>" \\
  -H "Content-Type: application/json" \\
  -d '{ "model": "nexabot_image", "image_model": "nano_banana_2",
        "prompt": "poster kopi minimalis", "aspect_ratio": "9:16", "resolution": "2K" }'`}</Code>
            <Code>{`# Daftar voice ElevenLabs (preset + clone milik akunmu)
curl ${BASE}/api/v1/nexabot/voices \\
  -H "Authorization: Bearer <redacted>"

# Hapus voice clone milik akunmu
curl -X DELETE ${BASE}/api/v1/nexabot/voices/VOICE_ID \\
  -H "Authorization: Bearer <redacted>"`}</Code>
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-black">Status, Hasil & Unduh</h2>
          <p className="mb-3 text-muted-foreground">
            Polling status tiap 3–5 detik sampai <code>success</code> atau <code>failed</code>. Respons sukses berisi <code>download_url</code> bila ada file hasil dan <code>result</code> untuk data tambahan (mis. voice_id clone, timestamp ElevenLabs); <code>result_url</code> bisa kosong untuk fitur ARKX Nxbot, jadi unduh lewat endpoint download dengan API key yang sama.
            Task yang gagal direfund otomatis ke saldo. Segera unduh dan simpan hasil di storage kamu sendiri. Untuk hasil ARKX Nxbot, selalu unduh lewat endpoint download ini: file dibersihkan dari watermark oleh server sebelum dikirim — <code>result_url</code> mentah bisa masih berwatermark.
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
            <li><code>409 TASK_PROCESSING / RESULT_NOT_READY</code> — hasil belum siap, polling lagi nanti.</li>
            <li><code>422 TASK_FAILED</code> — generate gagal final (saldo sudah direfund bila sempat terpotong).</li>
            <li><code>502 GENERATE_REJECTED / UPSTREAM_UNAVAILABLE</code> — mesin render menolak atau sedang tidak tersedia.</li>
            <li><code>503 MODEL_UNAVAILABLE</code> — model atau daftar voice tidak tersedia; saldo tidak dipotong.</li>
            <li><code>403 VOICE_NOT_ALLOWED</code> — <code>speaker_id</code> bukan voice preset atau clone milik akunmu.</li>
            <li>Submit yang tidak terkonfirmasi membalas <b>202</b> dengan <code>code: SUBMIT_AMBIGUOUS</code> — task tetap <code>processing</code>, polling status; bila akhirnya gagal/basi, saldo direfund otomatis.</li>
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
