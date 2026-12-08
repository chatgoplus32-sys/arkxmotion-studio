import { ExternalLink, FileText } from 'lucide-react'
import { parseChatTextSegments } from '@/lib/maamChatText'

/** Render teks chat dengan tautan (markdown/URL polos) sebagai chip yang bisa diklik. */
export function ChatText({ text }: { text: string }) {
  const segments = parseChatTextSegments(text)
  return (
    <>
      {segments.map((s, i) => (
        s.type === 'text' ? (
          <span key={i}>{s.value}</span>
        ) : (
          <a
            key={i}
            href={s.url}
            target="_blank"
            rel="noreferrer"
            title={s.url}
            className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 align-baseline font-medium text-primary underline-offset-2 hover:underline"
          >
            <FileText className="h-3 w-3 shrink-0" />
            <span className="truncate">{s.label}</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
          </a>
        )
      ))}
    </>
  )
}
