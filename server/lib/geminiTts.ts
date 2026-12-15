// ─── Gemini TTS bersama: /api/tts dan worker ARKX Animasi ───────────────────
// Satu sumber untuk model, daftar voice, gaya delivery, batas teks, dan
// konversi PCM→WAV. Dipakai route (gating Pro/rate limit/usage) dan worker
// batch server (bisa ditinggal tanpa tab terbuka) supaya keduanya tidak bisa
// menyimpang diam-diam.

export const TTS_MODEL = 'gemini-3.8-flash-tts'
export const MAX_TEXT_CHARS = 2500

export const ALLOWED_VOICES = new Set([
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede',
  'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba',
  'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
])

// Arah pembacaan TIDAK PERNAH jadi narasi — dipisah dari teks.
export const DELIVERY: Record<string, string> = {
  natural: 'natural, clear, conversational',
  warm: 'warm, friendly, sincere',
  energetic: 'energetic, confident, lively',
  calm: 'calm, gentle, unhurried',
  professional: 'professional, clear, confident',
  storytelling: 'expressive, engaging storytelling',
}

export function isWav(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 44 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WAVE'
  )
}

export function wrapPcmAsWav(pcm: Uint8Array, sampleRate = 24000): Uint8Array {
  if (!pcm.length || pcm.length % 2) throw new Error('invalid-pcm')
  const wav = new Uint8Array(44 + pcm.length)
  const view = new DataView(wav.buffer)
  const write = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
  write(0, 'RIFF'); view.setUint32(4, 36 + pcm.length, true); write(8, 'WAVE')
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true)
  view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, pcm.length, true)
  wav.set(pcm, 44)
  return wav
}

/** Panggil endpoint TTS Gemini (respons mentah dikembalikan untuk pemanggil). */
export function mintaGeminiTts(
  apiKey: string,
  opts: { text: string; voice: string; delivery: string },
): Promise<globalThis.Response> {
  const gaya = DELIVERY[opts.delivery] || DELIVERY.natural
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: opts.text, speech_metadata: { style: gaya } }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          responseFormat: { audio: { mimeType: 'AUDIO_WAV', sampleRate: 24000 } },
          speechConfig: { voiceConfig: { voice: opts.voice } },
        },
      }),
      signal: AbortSignal.timeout(75000),
    },
  )
}

/** Ambil WAV dari jawaban TTS Gemini; null bila upstream tidak mengirim audio. */
export function wavDariJawabanTts(response: any): Buffer | null {
  const parts = response?.candidates?.[0]?.content?.parts || []
  const audioPart = parts.find((part: any) => part?.inlineData?.data || part?.inline_data?.data)
  const encoded = audioPart?.inlineData?.data || audioPart?.inline_data?.data
  if (!encoded) return null
  const binary = Buffer.from(encoded, 'base64')
  let bytes: Uint8Array = new Uint8Array(binary)
  const mime = String(audioPart?.inlineData?.mimeType || audioPart?.inline_data?.mime_type || '').toLowerCase()
  if (!isWav(bytes) && /^audio\/(l16|pcm)(;|$)/.test(mime)) {
    const rate = Number(mime.match(/rate=(\d+)/)?.[1] || 24000)
    bytes = wrapPcmAsWav(bytes, [8000, 16000, 22050, 24000, 44100, 48000].includes(rate) ? rate : 24000)
  }
  return isWav(bytes) ? Buffer.from(bytes) : null
}
