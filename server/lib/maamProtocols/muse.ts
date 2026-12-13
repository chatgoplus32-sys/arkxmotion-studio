import crypto from 'node:crypto'
import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { fetchMuseSubscription } from '../maamMuseQuota.js'
import { emailFromCredential } from '../maamEmail.js'
import { readMaamAttachmentBytes } from '../maamAttachments.js'
import {
  buildMuseUploadRelPath,
  connectMuseNoise,
  extractPresentationLinks,
  guessMimeByName,
  museMediaProxyPath,
  MUSE_FS_CHUNK_BYTES,
  MuseAuthError,
  MuseFallbackError,
  pendingApprovalFromList,
  SERVICE_DAEMON,
  SERVICE_SENTINEL,
  type MuseNoiseConn,
  type PresentationLink,
} from './museNoise.js'

function friendlyMuseError(e: unknown): string {
  if (e instanceof MuseAuthError) return 'Sesi Muse sudah kedaluwarsa — simpan cookie baru, lalu kirim lagi.'
  if (e instanceof MuseFallbackError) return e.message
  const msg = e instanceof Error ? e.message : 'error'
  return `Gagal menghubungi gateway Muse: ${msg.slice(0, 160)}`
}

function isIdleActivity(code: string): boolean {
  return ['', 'idle', 'ready', 'done', 'completed', 'finished', 'stopped', 'error', 'failed'].includes(code)
}

function isApprovalActivity(code: string): boolean {
  return code.includes('approv') || code.includes('permission') || code.includes('consent') || code.includes('confirm')
}

function extractTranscriptText(payload: any): string {
  const msgs = payload?.transcript?.messages
  if (!Array.isArray(msgs)) return ''
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m?.role !== 'assistant') continue
    const parts = m?.content
    if (!Array.isArray(parts)) return ''
    return parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('')
  }
  return ''
}

function hasPendingWork(payload: any, lastActivity: string): boolean {
  const stop = String(payload?.stop_reason ?? payload?.finish_reason ?? '').trim().toLowerCase()
  if (['tool_use', 'tool_calls', 'requires_action', 'approval'].includes(stop)) return true
  const status = String(payload?.status ?? '').trim().toLowerCase()
  if (['waiting_approval', 'pending_approval', 'in_progress', 'running'].includes(status)) return true
  if (Array.isArray(payload?.actions) && payload.actions.length > 0) return true
  return Boolean(lastActivity) && !isIdleActivity(lastActivity) && lastActivity !== 'waiting_for_subagents'
}

/**
 * Ubah lampiran menjadi items /chat/stream ala MAAM desktop:
 * gambar <= 4MB inline base64; sisanya ditulis ke VM lewat /fs/write
 * per chunk 512KiB lalu dirujuk sebagai file_ref.
 */
async function buildMuseAttachmentItems(
  conn: MuseNoiseConn,
  account: MaamAccount,
  attachments: MaamSendInput['attachments'],
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = []
  for (const [idx, att] of (attachments || []).entries()) {
    let bytes: Buffer | null = null
    let name = att.name
    let mime = att.mime || ''
    if (att.id) {
      const rec = await readMaamAttachmentBytes(account.user_id, att.id)
      if (rec) {
        bytes = rec.bytes
        name = rec.name || name
        mime = rec.mime || mime
      }
    }
    if (!bytes && att.url) {
      try {
        const r = await fetch(att.url, { signal: AbortSignal.timeout(30_000) })
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer())
          if (buf.length > 0) bytes = buf
        }
      } catch { /* lanjut ke error di bawah */ }
    }
    if (!bytes) {
      throw new MuseFallbackError(`Lampiran "${name}" tidak bisa dibaca server — unggah ulang file-nya`)
    }
    if (!mime) mime = guessMimeByName(name)

    if (mime.startsWith('image/') && bytes.length <= 4 * 1024 * 1024) {
      items.push({ type: 'image', mime_type: mime, data_base64: bytes.toString('base64'), filename: name })
      continue
    }

    const relPath = buildMuseUploadRelPath(name, idx)
    // Daemon terkini menolak path absolut ("absolute paths are not allowed")
    // — kirim path relatif persis seperti relPath.
    const fsPath = relPath
    if (bytes.length === 0) {
      const body = JSON.stringify({ path: fsPath, data_base64: '', overwrite: true, append: false, create_parent: true })
      const { status } = await conn.unaryJson(SERVICE_DAEMON, 'POST', '/fs/write', Buffer.from(body), 20_000)
      if (status < 200 || status >= 300) {
        throw new MuseFallbackError(`Upload lampiran "${name}" gagal (HTTP ${status})`)
      }
    } else {
      const chunks = Math.ceil(bytes.length / MUSE_FS_CHUNK_BYTES)
      for (let i = 0; i < chunks; i++) {
        const chunk = bytes.subarray(i * MUSE_FS_CHUNK_BYTES, (i + 1) * MUSE_FS_CHUNK_BYTES)
        const body = JSON.stringify({
          path: fsPath,
          data_base64: chunk.toString('base64'),
          overwrite: i === 0,
          append: i > 0,
          create_parent: i === 0,
        })
        const { status } = await conn.unaryJson(SERVICE_DAEMON, 'POST', '/fs/write', Buffer.from(body), 30_000)
        if (status < 200 || status >= 300) {
          throw new MuseFallbackError(`Upload lampiran "${name}" gagal pada bagian ${i + 1}/${chunks} (HTTP ${status})`)
        }
      }
    }
    items.push({ type: 'file_ref', mime_type: mime, path: relPath, filename: name })
  }
  return items
}

/**
 * Keputusan approval yang menunggu di generator stream yang masih hidup.
 * resolveApproval() menandainya di sini; generator kemudian mengirim
 * keputusan itu sendiri lewat koneksi yang sama (seperti desktop),
 * bukan membuka koneksi baru dan mengirim prompt baru.
 */
const liveApprovalWaiters = new Map<string, { resolve: (d: 'approve' | 'reject') => void }>()

async function* streamMuseReply(conn: MuseNoiseConn, accountId?: number): AsyncGenerator<MaamEvent> {
  const ignored = new Set<string>()
  const emittedLinks = new Set<string>()
  const emittedPaths = new Set<string>()
  const displayUrl = (l: PresentationLink): string => {
    if (!accountId) return l.url
    const m = l.url.match(/\/media\/raw\/(.+)$/)
    if (m) return museMediaProxyPath(accountId, m[1])
    if (l.path) return museMediaProxyPath(accountId, l.path)
    return l.url
  }
  function* linkLines(links: PresentationLink[]): Generator<MaamEvent> {
    for (const l of links) {
      if (emittedLinks.has(l.url)) continue
      if (l.path && emittedPaths.has(l.path)) continue
      emittedLinks.add(l.url)
      if (l.path) emittedPaths.add(l.path)
      yield { type: 'text', text: `\n\n📎 [${l.label}](${displayUrl(l)})\n`, at: Date.now() }
    }
  }
  let replyText = ''
  let curMsgHasText = false
  let needSep = false
  let sawDone = false
  let settleAt = 0
  let lastActivity = ''
  let lastStatusText = ''
  let taskActive = false
  let lastTextAt = Date.now()
  let lastProbeAt = 0
  let lastEventAt = Date.now()
  const hardDeadline = Date.now() + 240_000

  const probeApproval = async (): Promise<{ type: 'approval'; approvalId: string; text?: string; at: number } | null> => {
    const ap = await conn.fetchPendingApproval(ignored, 2500)
    return ap ? { type: 'approval', approvalId: ap.approvalId, text: ap.text, at: Date.now() } : null
  }

  /**
   * Jeda di tengah stream sampai pengguna memutuskan, kirim keputusan
   * lewat koneksi yang sama, lalu lanjutkan membaca balasan agen.
   * Mengembalikan false hanya bila generator ditinggalkan pemanggil.
   */
  async function* pauseForApproval(ap: { approvalId: string; text?: string }): AsyncGenerator<MaamEvent, boolean> {
    ignored.add(ap.approvalId)
    const decisionPromise = new Promise<'approve' | 'reject'>((resolve) => {
      liveApprovalWaiters.set(ap.approvalId, { resolve })
    })
    try {
      yield { type: 'approval', approvalId: ap.approvalId, text: ap.text, at: Date.now() }
      const decision = await decisionPromise
      const wire = decision === 'approve' ? 'allow_once' : 'deny'
      const { status } = await conn.unaryJson(
        SERVICE_SENTINEL, 'POST', `/approvals/${ap.approvalId}/decide`,
        Buffer.from(JSON.stringify({ approval_id: ap.approvalId, decision: wire, notification_channel: 'ui' })),
        15_000,
      )
      if (status === 401 || status === 403) throw new MuseAuthError('Sesi Muse sudah kedaluwarsa — simpan cookie baru')
      if (status < 200 || status >= 300) throw new MuseFallbackError(`Submit approval gagal (HTTP ${status})`)
      lastTextAt = Date.now()
      lastEventAt = Date.now()
      return true
    } finally {
      liveApprovalWaiters.delete(ap.approvalId)
    }
  }

  while (Date.now() < hardDeadline) {
    const now = Date.now()
    if (settleAt && now >= settleAt) {
      const ap = await probeApproval()
      if (ap) {
        yield* pauseForApproval(ap)
        settleAt = replyText.trim() ? Date.now() + 2000 : 0
        continue
      }
      if (replyText.trim()) return
      settleAt = 0
    }
    // Semua event diam lama setelah message_done: selesai tanpa menunggu
    // status idle (yang bisa tertunda jauh setelah jawabannya tampil).
    // Event aktivitas apa pun (status/task/presentation) menahan ini —
    // pesan perantara agen multi-langkah tidak boleh memotong stream
    // saat agen masih bekerja tanpa teks baru.
    if (sawDone && replyText.trim() && now - lastTextAt >= 20000 && now - lastEventAt >= 20000 && !isApprovalActivity(lastActivity) && !taskActive) {
      const ap = await probeApproval()
      if (ap) { yield* pauseForApproval(ap); continue }
      return
    }
    if (now - lastTextAt >= 2000 && now - lastProbeAt >= 2500) {
      lastProbeAt = now
      const ap = await probeApproval()
      if (ap) { yield* pauseForApproval(ap); continue }
    }
    if (now - lastEventAt > 90_000) {
      if (replyText.trim()) return
      yield { type: 'error', text: 'Muse tidak merespons — tidak ada balasan diterima dari gateway. Coba kirim lagi.', at: Date.now() }
      return
    }

    let ev
    try {
      ev = await conn.readNextEvent(1000)
    } catch {
      break
    }
    if (ev === 'timeout') continue
    lastEventAt = Date.now()
    if (ev.kind === 'response') conn.pushSubBytes(ev.body)
    else if (ev.kind === 'bodyChunk') conn.pushSubBytes(ev.data)
    // reset stream lain tidak mematikan subscribe — abaikan.

    while (conn.queuedLines.length > 0) {
      const line = conn.queuedLines.shift()!
      let parsed: any
      try { parsed = JSON.parse(line) } catch { continue }
      const name = String(parsed?.event || '')
      const payload = parsed?.payload ?? {}

      if (name === 'delta.message_start') {
        curMsgHasText = false
        settleAt = 0
      } else if (name === 'delta.text_append') {
        const t = typeof payload?.text === 'string'
          ? payload.text.replace(/\[\[hatch_widget:[^\]]+\]\]/g, '')
          : ''
        if (t) {
          if (needSep && replyText.trim()) {
            replyText += '\n\n'
            yield { type: 'text', text: '\n\n', at: Date.now() }
            needSep = false
          }
          replyText += t
          curMsgHasText = true
          settleAt = 0
          lastTextAt = Date.now()
          yield { type: 'text', text: t, at: Date.now() }
        }
      } else if (name === 'agent.status') {
        const code = String(payload?.activity_code ?? payload?.status ?? '').trim().toLowerCase()
        lastActivity = code
        // Narasi aktivitas agen ("sedang menulis file…") diteruskan sebagai
        // status agar UI bisa menunjukkannya hidup-hidup, bukan diam.
        const activityText = typeof payload?.activity_text === 'string' ? payload.activity_text.trim() : ''
        if (activityText && activityText !== lastStatusText) {
          lastStatusText = activityText
          yield { type: 'status', text: activityText, at: Date.now() }
        }
        if (isApprovalActivity(code)) {
          const ap = await probeApproval()
          if (ap) { yield* pauseForApproval(ap); settleAt = 0; continue }
        }
        if (isIdleActivity(code) && sawDone && replyText.trim() && !taskActive) {
          const ap = await probeApproval()
          if (ap) { yield* pauseForApproval(ap); settleAt = 0; continue }
          return
        }
        if (code && code !== 'waiting_for_subagents') settleAt = 0
      } else if (name === 'delta.message_done') {
        if (!curMsgHasText) {
          const mt = extractTranscriptText(payload)
          if (mt.trim() && mt.trim() !== replyText.trim()) {
            if (replyText.trim()) {
              replyText += '\n\n'
              yield { type: 'text', text: '\n\n', at: Date.now() }
            }
            replyText += mt
            lastTextAt = Date.now()
            yield { type: 'text', text: mt, at: Date.now() }
          }
        }
        // Link dari bagian konten transcript (file/link lampiran balasan).
        {
          const partLinks: PresentationLink[] = []
          const msgs = payload?.transcript?.messages
          if (Array.isArray(msgs)) {
            for (let mi = msgs.length - 1; mi >= 0; mi--) {
              if (msgs[mi]?.role !== 'assistant') continue
              const parts = msgs[mi]?.content
              if (Array.isArray(parts)) {
                for (const p of parts) {
                  const u = [p?.url, p?.href, p?.image_url].find((v) => typeof v === 'string' && /^https?:\/\//i.test(v))
                  if (typeof u === 'string') {
                    const label = [p?.title, p?.label, p?.name].find((v) => typeof v === 'string' && v.trim())
                    partLinks.push({ url: u, label: (label as string | undefined) || u.split('/').pop() || u })
                  }
                }
              }
              break
            }
          }
          yield* linkLines(partLinks)
        }
        // Path workspace yang disebut agen di teksnya -> tautan proxy ARKX.
        if (accountId) {
          for (const m of replyText.matchAll(/\b(workspace\/[^\s`)\]]+)/g)) {
            const p = m[1].replace(/[.,]$/, '')
            yield* linkLines([{ url: museMediaProxyPath(accountId, p), label: p.split('/').pop() || p, path: p }])
          }
        }
        sawDone = true
        curMsgHasText = false
        needSep = replyText.trim().length > 0
        const ap = await probeApproval()
        if (ap) { yield* pauseForApproval(ap) }
        if (replyText.trim()) {
          settleAt = hasPendingWork(payload, lastActivity) || taskActive ? 0 : Date.now() + 2000;
          // (settle 2 dtk ala desktop: status berikutnya membatalkannya bila agen lanjut bekerja)
        }
      } else if (name === 'delta.presentation') {
        // Kartu artefak/file dari Muse: tautannya ada di data.file.variants.original.
        yield* linkLines(extractPresentationLinks(payload, conn.mediaBaseUrl))
      } else if (name === 'task.status') {
        const st = String(payload?.status ?? '').trim().toLowerCase()
        const count = Number(payload?.active_subagent_count ?? 0)
        const terminal = ['', 'completed', 'done', 'finished', 'idle', 'stopped', 'error', 'failed', 'cancelled', 'canceled', 'succeeded', 'success']
        taskActive = count > 0 || (st !== '' && !terminal.includes(st))
      } else if (name === 'approvals.snapshot') {
        const ap = pendingApprovalFromList(payload?.pending_approvals, ignored)
        if (ap) {
          yield* pauseForApproval(ap)
          settleAt = 0
          continue
        }
      } else {
        const low = name.toLowerCase()
        if (low.startsWith('tool.') || low.includes('tool_call') || low.includes('tool_use')) settleAt = 0
        const hint = [payload?.approval_id, payload?.approvalId]
          .find((v) => typeof v === 'string' && v.trim()) as string | undefined
        const pStatus = String(payload?.status || '').toLowerCase()
        const terminal = ['resolved', 'approved', 'denied', 'auto_allow', 'dismissed', 'expired', 'cancelled', 'completed']
          .some((k) => low.includes(k))
          || ['approved', 'auto_allowed', 'auto_allow', 'denied', 'resolved', 'timed_out', 'cancelled', 'completed', 'expired'].includes(pStatus)
        if (!terminal && (low.includes('permission') || low.includes('approval') || low.includes('confirm')
          || low.includes('consent') || low.includes('authorize') || low.includes('egress') || hint)) {
          const ap = await probeApproval()
          if (ap) { yield* pauseForApproval(ap); settleAt = 0; continue }
          if (hint && !ignored.has(hint) && (!pStatus || pStatus === 'pending')) {
            yield* pauseForApproval({ approvalId: hint })
            settleAt = 0
            continue
          }
        }
      }
    }
  }

  if (replyText.trim()) return
  yield { type: 'error', text: 'Muse tidak merespons — balasan tidak lengkap diterima dari gateway. Coba kirim lagi.', at: Date.now() }
}

export const museProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    try {
      const dispatcher = await dispatcherForAccount(account)
      const sub = await fetchMuseSubscription(creds.cookies || '', { dispatcher })
      if (sub.auth === 'logged_out') return { auth: 'logged_out', note: sub.note }
      if (sub.auth === 'unknown') return { auth: 'unknown', note: sub.note ?? 'Tidak bisa memeriksa sesi Muse' }
      return {
        auth: 'authenticated',
        quota: sub.quota,
        note: sub.note,
        // Endpoint Muse tidak mengembalikan email; coba dari claim JWT cookie.
        email: emailFromCredential(creds),
      }
    } catch (e) {
      return { auth: 'unknown', note: `Tidak bisa memeriksa akun Muse: ${e instanceof Error ? e.message.slice(0, 100) : 'error'}` }
    }
  },

  async *send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent> {
    const cookie = creds.cookies || ''
    if (!cookie.trim()) {
      yield { type: 'error', text: 'Belum ada cookie Muse tersimpan — simpan cookie akun ini dulu, lalu kirim lagi.', at: Date.now() }
      return
    }
    let conn: MuseNoiseConn | null = null
    try {
      yield { type: 'status', text: 'Menyiapkan VM Muse…', at: Date.now() }
      const dispatcher = await dispatcherForAccount(account)
      conn = await connectMuseNoise(cookie, dispatcher)
      yield { type: 'status', text: 'Terhubung ke Muse…', at: Date.now() }
      await conn.sendRequest(1, SERVICE_DAEMON, 'POST', '/chat/subscribe',
        Buffer.from(JSON.stringify({ delta_stream: true })))
      const items = await buildMuseAttachmentItems(conn, account, input.attachments)
      if (input.prompt.trim() || items.length === 0) {
        items.push({ type: 'text', text: input.prompt })
      }
      const body = JSON.stringify({ items, node_id: crypto.randomUUID(), capabilities: ['delta_stream'] })
      const sid = conn.allocStreamId()
      await conn.sendRequest(sid, SERVICE_DAEMON, 'POST', '/chat/stream', Buffer.from(body))
      yield { type: 'status', text: 'Muse sedang bekerja…', at: Date.now() }
      yield* streamMuseReply(conn, account.id)
    } catch (e) {
      yield { type: 'error', text: friendlyMuseError(e), at: Date.now() }
    } finally {
      conn?.close()
    }
  },

  async resolveApproval(account: MaamAccount, creds: MaamCredential, approvalId: string, decision: 'approve' | 'reject'): Promise<void> {
    const cookie = creds.cookies || ''
    if (!cookie.trim()) throw new Error('Belum ada cookie Muse tersimpan')
    const clean = approvalId.trim()
    if (!clean || /[/?#\\]/.test(clean) || clean.includes('..')) throw new Error('Approval ID tidak valid')
    // Stream yang masih hidup menunggu di pauseForApproval: cukup beri sinyal,
    // generatornya sendiri yang mengirim keputusan lewat koneksi yang sama.
    const liveWaiter = liveApprovalWaiters.get(clean)
    if (liveWaiter) {
      liveWaiter.resolve(decision)
      return
    }
    const dispatcher = await dispatcherForAccount(account)
    const conn = await connectMuseNoise(cookie, dispatcher)
    try {
      await conn.sendRequest(1, SERVICE_DAEMON, 'POST', '/chat/subscribe',
        Buffer.from(JSON.stringify({ delta_stream: true })))
      await conn.awaitSubscribeAck(2000)
      const wire = decision === 'approve' ? 'allow_once' : 'deny'
      const { status } = await conn.unaryJson(
        SERVICE_SENTINEL, 'POST', `/approvals/${clean}/decide`,
        Buffer.from(JSON.stringify({ approval_id: clean, decision: wire, notification_channel: 'ui' })),
        15_000,
      )
      if (status === 401 || status === 403) throw new Error('Sesi Muse sudah kedaluwarsa — simpan cookie baru')
      if (status < 200 || status >= 300) throw new Error(`Submit approval gagal (HTTP ${status})`)
    } finally {
      conn.close()
    }
  },

  async logout() {},
}
