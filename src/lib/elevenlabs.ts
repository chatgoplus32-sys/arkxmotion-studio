import { appAuthHeaders, type NexabotVoiceOption, type NexabotVoiceTimestamp } from './nexabot'

/**
 * Klien ElevenLabs langsung (/api/public/elevenlabs).
 *
 * Jalur ini terpisah dari Nexabot: API key operator hanya ada di server,
 * voice hasil clone ditandai `source: 'elevenlabs'` supaya voice_id-nya
 * tidak pernah dikirim ke endpoint Nexabot (dan sebaliknya).
 */

const BASE = '/api/public/elevenlabs'

async function headersFresh(ticket?: number | null): Promise<Record<string, string>> {
  let auth: Record<string, string> = appAuthHeaders()
  try {
    const { getAppAuthToken } = await import('./cdn')
    const token = await getAppAuthToken()
    if (token) auth = { Authorization: `Bearer ${token}` }
  } catch { /* pakai token tersimpan */ }
  return {
    ...auth,
    ...(ticket ? { 'X-Nexabot-Charge': String(ticket) } : {}),
  }
}

async function bacaJson(res: Response): Promise<any> {
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `ElevenLabs gagal (HTTP ${res.status})`)
  }
  return data
}

/** Apakah admin sudah memasang kunci ElevenLabs di server. */
export async function fetchElevenlabsConfigured(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/status`, { headers: await headersFresh() })
    if (!res.ok) return false
    const data = await res.json().catch(() => null)
    return !!data?.configured
  } catch {
    return false
  }
}

/** Clone langsung: multipart name + files + labels (gender masuk labels). */
export async function submitElevenlabsVoiceClone(
  params: { file: File; name: string; gender: string },
  ticket?: number | null,
): Promise<NexabotVoiceOption> {
  const form = new FormData()
  form.append('name', params.name)
  form.append('files', params.file)
  form.append('gender', params.gender)
  form.append('labels', JSON.stringify({ language: 'id', gender: params.gender }))
  const res = await fetch(`${BASE}/voice-clone`, {
    method: 'POST',
    headers: await headersFresh(ticket),
    body: form,
  })
  const data = await bacaJson(res)
  const voice = data?.voice
  if (!voice?.id) throw new Error('ElevenLabs tidak mengembalikan voice_id.')
  return { ...voice, source: 'elevenlabs', isCloned: true }
}

/** Clone ElevenLabs milik member ini (dari DB server). */
export async function fetchElevenlabsVoices(): Promise<NexabotVoiceOption[]> {
  const res = await fetch(`${BASE}/voices`, { headers: await headersFresh() })
  const data = await bacaJson(res)
  return (Array.isArray(data?.voices) ? data.voices : []).map((v: any) => ({
    ...v,
    source: 'elevenlabs' as const,
    isCloned: true,
  }))
}

export interface ElevenlabsTtsResult {
  url: string
  timestamps: NexabotVoiceTimestamp[]
  voiceId?: string
  creditCost?: number | null
  creditBalance?: number | null
}

export async function submitElevenlabsTts(
  params: {
    speakerId: string
    text: string
    model?: string
    stability?: number
    similarityBoost?: number
    style?: number
    speed?: number
  },
  ticket?: number | null,
): Promise<ElevenlabsTtsResult> {
  const res = await fetch(`${BASE}/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await headersFresh(ticket)) },
    body: JSON.stringify(params),
  })
  const data = await bacaJson(res)
  const result = data?.result || data
  const url = result?.audioUrl || result?.url
  if (!url) throw new Error('ElevenLabs tidak mengembalikan URL audio.')
  return {
    url,
    timestamps: Array.isArray(result?.timestamps) ? result.timestamps : [],
    voiceId: result?.voice_id,
  }
}

export async function deleteElevenlabsVoice(id: string): Promise<void> {
  const res = await fetch(`${BASE}/voices/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: await headersFresh(),
  })
  await bacaJson(res)
}
