import { useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, FileText, Loader2 } from 'lucide-react'
import { parseChatTextSegments } from '@/lib/maamChatText'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'

/**
 * Link media VM Muse (…metaaivm.com/media/raw/<path>) tidak bisa dibuka
 * langsung dari browser (host-nya tidak ter-resolve publik dan butuh sesi
 * Muse) — arahkan ke proxy ARKX milik akun tersebut bila accountId ada.
 */
function proxyHref(url: string, accountId?: number): string {
  if (!accountId) return url
  const m = url.match(/\.metaaivm\.com\/media\/raw\/(.+)$/)
  return m ? `/api/maam/media-proxy?accountId=${accountId}&path=${encodeURIComponent(m[1])}` : url
}

/**
 * Buka tab penampung SEKETIKA dalam gestur klik pengguna. Popup blocker
 * browser HP menolak window/tab yang dibuka setelah fetch selesai
 * (izin gestur hanya bertahan beberapa detik), yang membuat klik pertama
 * pada tautan file sering gagal dan baru berhasil setelah dicoba lagi.
 * Tab ini kemudian diarahkan ke blob file setelah fetch terautentikasi.
 */
function preparePopupWindow(): Window | null {
  const popup = window.open('', '_blank')
  if (!popup) return null
  try {
    popup.opener = null
    popup.document.open()
    popup.document.write(
      '<!doctype html><title>Membuka file…</title>'
      + '<body style="font-family:system-ui,sans-serif;padding:24px;color:#555">Membuka file…</body>',
    )
    popup.document.close()
  } catch { /* about:blank tetap bisa diarahkan langsung ke blob */ }
  return popup
}

function showPopupError(popup: Window | null, message: string): void {
  if (!popup || popup.closed) return
  try {
    // textContent, bukan innerHTML: pesan error tidak boleh menjadi markup.
    const p = popup.document.createElement('p')
    p.style.cssText = 'font-family:system-ui,sans-serif;padding:24px;color:#555'
    p.textContent = message
    popup.document.body.replaceChildren(p)
  } catch { /* abaikan */ }
  setTimeout(() => { try { if (!popup.closed) popup.close() } catch { /* abaikan */ } }, 2500)
}

type MediaKind = 'video' | 'image' | 'audio'

const MEDIA_EXTS: Record<string, MediaKind> = {
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image',
  mp3: 'audio', wav: 'audio', m4a: 'audio', ogg: 'audio',
}

/** Jenis media dari ekstensi path (URL asli maupun path proxy Muse). */
function mediaKindOf(url: string): MediaKind | null {
  const clean = url.split(/[?#]/)[0] || ''
  const ext = clean.split('.').pop()?.toLowerCase() || ''
  return MEDIA_EXTS[ext] || null
}

function mediaFilename(url: string): string {
  try {
    const p = decodeURIComponent(url.split(/[?#]/)[0] || '')
    return p.split('/').filter(Boolean).pop() || 'media'
  } catch {
    return 'media'
  }
}

/**
 * Kartu media inline di dalam chat: video/gambar/audio langsung bisa
 * diputar dari balasan agent (seperti di Muse), bukan sekadar tautan.
 * Media Muse di-fetch terautentikasi lewat proxy (blob) karena host
 * metaaivm tidak bisa dibuka langsung browser; media eksternal dimainkan
 * langsung dari URL-nya. Keterangan kedaluwarsa ditampilkan apa adanya:
 * file workspace Muse mengandalkan sesi akun, tautan eksternal bisa mati
 * kapan saja — unduh adalah arsip permanennya.
 */
function MediaEmbed({ href, originalUrl, kind, isProxied }: { href: string; originalUrl: string; kind: MediaKind; isProxied: boolean }) {
  const addToast = useToastStore((s) => s.addToast)
  const [objUrl, setObjUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(isProxied)
  const [failed, setFailed] = useState(false)
  const filename = mediaFilename(originalUrl)

  useEffect(() => {
    if (!isProxied) return
    let alive = true
    let created: string | null = null
    ;(async () => {
      try {
        const res = await fetch(href, { headers: { Authorization: `Bearer ${useAuthStore.getState().token}` } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        if (!alive) return
        created = URL.createObjectURL(blob)
        setObjUrl(created)
      } catch {
        if (alive) setFailed(true)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [href])

  const download = async () => {
    try {
      if (objUrl) {
        const a = document.createElement('a')
        a.href = objUrl
        a.download = filename
        document.body.appendChild(a)
        a.click()
        a.remove()
        return
      }
      const res = await fetch(href)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const u = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = u
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(u), 60_000)
    } catch {
      window.open(href, '_blank', 'noopener')
    }
  }

  const src = isProxied ? objUrl : href
  return (
    <span className="my-2 block max-w-sm overflow-hidden rounded-xl border border-border bg-background/60">
      {failed ? (
        <span className="block px-3 py-2.5 text-xs text-muted-foreground">
          Media gagal dimuat — tautan mungkin sudah kedaluwarsa atau sesi Muse berakhir.
        </span>
      ) : loading || (isProxied && !src) ? (
        <span className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> Memuat media…
        </span>
      ) : kind === 'video' ? (
        <video src={src || undefined} controls playsInline preload="metadata" className="max-h-72 w-full bg-black" />
      ) : kind === 'image' ? (
        <img src={src || undefined} alt={filename} className="max-h-72 w-full object-contain bg-black/20" />
      ) : (
        <audio src={src || undefined} controls preload="metadata" className="w-full px-2 py-1" />
      )}
      <span className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => void download()}
          disabled={isProxied && !objUrl}
          className="inline-flex min-h-9 items-center gap-1 rounded-md bg-primary/15 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/25 disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" /> Unduh / Simpan
        </button>
        <span className="text-[11px] leading-snug text-muted-foreground">
          {isProxied
            ? 'Media Muse — tampil dari workspace agent; unduh untuk arsip permanen.'
            : 'Tautan eksternal bisa kedaluwarsa — unduh segera untuk menyimpan.'}
        </span>
      </span>
    </span>
  )
}

/** Render teks chat dengan tautan (markdown/URL polos) sebagai chip yang bisa diklik. */
export function ChatText({ text, accountId }: { text: string; accountId?: number }) {
  const addToast = useToastStore((s) => s.addToast)
  const [openingHref, setOpeningHref] = useState<string | null>(null)
  const segments = parseChatTextSegments(text)
  const openingTokenRef = useRef(0)
  const openingPopupRef = useRef<Window | null>(null)

  const openProxied = async (href: string, popup: Window | null, token: number) => {
    setOpeningHref(href)
    try {
      const authToken = useAuthStore.getState().token
      const res = await fetch(href, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objUrl = URL.createObjectURL(blob)
      // Klik yang lebih baru sudah menggantikan yang ini — jangan rebut tab.
      if (token !== openingTokenRef.current) {
        URL.revokeObjectURL(objUrl)
        return
      }
      // Blob URL dipertahankan cukup lama agar tab hasil tetap bisa dimuat ulang.
      setTimeout(() => URL.revokeObjectURL(objUrl), 10 * 60_000)
      if (popup && !popup.closed) {
        popup.location.href = objUrl
        popup.focus()
      } else {
        const a = document.createElement('a')
        a.href = objUrl
        a.target = '_blank'
        a.rel = 'noreferrer'
        document.body.appendChild(a)
        a.click()
        a.remove()
      }
    } catch (e) {
      if (token !== openingTokenRef.current) return
      const message = e instanceof Error ? `Gagal membuka file: ${e.message}` : 'Gagal membuka file'
      showPopupError(popup, message)
      addToast(message, 'error')
    } finally {
      if (token === openingTokenRef.current) {
        setOpeningHref(null)
        openingPopupRef.current = null
      }
    }
  }

  return (
    <>
      {segments.map((s, i) => {
        if (s.type === 'text') return <span key={i}>{s.value}</span>
        const href = proxyHref(s.url, accountId)
        const isProxied = href.startsWith('/api/maam/media-proxy')
        const isOpening = openingHref === href
        const mediaKind = mediaKindOf(s.url)
        if (mediaKind) {
          return <MediaEmbed key={i} href={href} originalUrl={s.url} kind={mediaKind} isProxied={isProxied} />
        }
        return (
          <a
            key={i}
            href={href}
            target="_blank"
            rel="noreferrer"
            title={s.url}
            aria-busy={isProxied && isOpening ? true : undefined}
            onClick={isProxied ? (e) => {
              e.preventDefault()
              // Klik baru menggantikan pembukaan sebelumnya (tab lama ditutup),
              // bukan digantung diam-diam sampai yang pertama selesai.
              openingTokenRef.current += 1
              const token = openingTokenRef.current
              try { if (openingPopupRef.current && !openingPopupRef.current.closed) openingPopupRef.current.close() } catch { /* abaikan */ }
              // Sinkron dalam gestur klik: tab dibuka sekarang, bukan setelah fetch.
              const popup = preparePopupWindow()
              openingPopupRef.current = popup
              void openProxied(href, popup, token)
            } : undefined}
            className={`mx-0.5 inline-flex min-h-9 max-w-full touch-manipulation select-none items-center gap-1 rounded-md bg-primary/15 px-2.5 py-1.5 align-middle font-medium text-primary underline-offset-2 hover:underline ${isOpening ? 'pointer-events-none opacity-70' : ''}`}
          >
            {isProxied && isOpening
              ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              : <FileText className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{isProxied && isOpening ? 'Membuka…' : s.label}</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
          </a>
        )
      })}
    </>
  )
}
