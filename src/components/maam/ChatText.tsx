import { ExternalLink, FileText } from 'lucide-react'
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

/** Render teks chat dengan tautan (markdown/URL polos) sebagai chip yang bisa diklik. */
export function ChatText({ text, accountId }: { text: string; accountId?: number }) {
  const addToast = useToastStore((s) => s.addToast)
  const segments = parseChatTextSegments(text)

  const openProxied = async (href: string) => {
    try {
      const token = useAuthStore.getState().token
      const res = await fetch(href, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objUrl
      a.target = '_blank'
      a.rel = 'noreferrer'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000)
    } catch (e) {
      addToast(e instanceof Error ? `Gagal membuka file: ${e.message}` : 'Gagal membuka file', 'error')
    }
  }

  return (
    <>
      {segments.map((s, i) => {
        if (s.type === 'text') return <span key={i}>{s.value}</span>
        const href = proxyHref(s.url, accountId)
        const isProxied = href.startsWith('/api/maam/media-proxy')
        return (
          <a
            key={i}
            href={href}
            target="_blank"
            rel="noreferrer"
            title={s.url}
            onClick={isProxied ? (e) => { e.preventDefault(); void openProxied(href) } : undefined}
            className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 align-baseline font-medium text-primary underline-offset-2 hover:underline"
          >
            <FileText className="h-3 w-3 shrink-0" />
            <span className="truncate">{s.label}</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
          </a>
        )
      })}
    </>
  )
}
