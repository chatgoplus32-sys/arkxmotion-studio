import type { MaamAccount, MaamCredential, MaamEvent, MaamStatus } from '../maamTypes.js'
import type { MaamProtocol, MaamSendInput } from './index.js'
import { dispatcherForAccount } from '../maamProxy.js'
import { fetchMuseSubscription } from '../maamMuseQuota.js'

export const museProtocol: MaamProtocol = {
  async status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus> {
    try {
      const dispatcher = await dispatcherForAccount(account)
      const sub = await fetchMuseSubscription(creds.cookies || '', { dispatcher })
      if (sub.auth === 'logged_out') return { auth: 'logged_out', note: sub.note }
      if (sub.auth === 'unknown') return { auth: 'unknown', note: sub.note ?? 'Tidak bisa memeriksa sesi Muse' }
      // Sesi valid. Kuota mungkin null bila endpoint langganan Muse tidak
      // merespons — itu ditampilkan jujur di UI, bukan angka palsu.
      // Chat tetap mode status-only: kanal Noise/Protobuf untuk kirim pesan
      // belum tersedia di adapter web.
      return {
        auth: 'authenticated',
        quota: sub.quota,
        note: sub.note ?? 'Mode status-only: kanal Noise/Protobuf untuk chat belum tersedia di adapter web',
      }
    } catch (e) {
      return { auth: 'unknown', note: `Tidak bisa memeriksa akun Muse: ${e instanceof Error ? e.message.slice(0, 100) : 'error'}` }
    }
  },

  async *send(_account: MaamAccount, _creds: MaamCredential, _input: MaamSendInput): AsyncIterable<MaamEvent> {
    yield { type: 'error', text: 'Muse Noise gateway tidak tersedia di adapter web', at: Date.now() }
    yield { type: 'done', at: Date.now() }
  },

  async resolveApproval() {},
  async logout() {},
}
