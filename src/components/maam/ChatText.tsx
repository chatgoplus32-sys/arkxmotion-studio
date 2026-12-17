import { useRef, useState } from 'react'
import { ExternalLink, FileText, Loader2 } from 'lucide-react'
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
