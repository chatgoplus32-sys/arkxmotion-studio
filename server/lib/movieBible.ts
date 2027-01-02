// ─── Bible LLM Generate Movie Muse 2.0 ─────────────────────────────────────
// Reuse Gemini server yang sudah dipakai Dracin/Narasi/Affiliate:
// kunci studioGeminiKey(), kuota harian reserve/finalize/refund Studio,
// urutan model fallback whitelist studioAi. TIDAK ada provider/key baru dan
// TIDAK potong saldo member: biaya teks ditanggung operator seperti jalur
// Studio lain, dibatasi kuota harian AI Studio per member (admin bebas).
import {
  GEMINI_BASE, studioGeminiKey, studioModelOrder, markStudioModelUnavailable,
  reserveStudioUsage, finalizeStudioUsage, refundStudioUsage, pesanBatasStudioAi,
} from './studioAi.js'
import {
  buildBibleLlmPrompt, ekstrakJsonBible, validasiBible,
  type MovieBible, type MovieProjectInput,
} from '../../shared/generateMovie.js'

export interface HasilBibleLlm {
  bible: MovieBible
  model: string
  percobaan: number
}

type FetchFn = typeof fetch

async function panggilGemini(
  userId: number, prompt: string, fetchFn: FetchFn,
): Promise<{ teks: string; model: string }> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('Bible AI belum dikonfigurasi admin (kunci Gemini server kosong).')
  let terakhir = ''
  for (const model of studioModelOrder('gemini-3-flash-preview')) {
    const reservasi = reserveStudioUsage(userId, model, 'movie-bible')
    if (reservasi.ok === false) {
      throw new Error(pesanBatasStudioAi(reservasi.terpakai, reservasi.batas, reservasi.resetAt))
    }
    const mulai = Date.now()
    let status = 0
    try {
      const res = await fetchFn(`${GEMINI_BASE}/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.8,
            responseMimeType: 'application/json',
            maxOutputTokens: 8192,
          },
        }),
        signal: AbortSignal.timeout(90_000),
      })
      status = res.status
      if (!res.ok) {
        terakhir = `Gemini ${model} HTTP ${res.status}`
        if (res.status === 429 || res.status === 404) markStudioModelUnavailable(model)
        refundStudioUsage(reservasi.id)
        continue
      }
      const j: any = await res.json().catch(() => null)
      const teks = (j?.candidates?.[0]?.content?.parts || [])
        .map((x: any) => x?.text || '').join('').trim()
      if (!teks) {
        terakhir = `Gemini ${model} menjawab kosong`
        refundStudioUsage(reservasi.id)
        continue
      }
      finalizeStudioUsage(reservasi.id, model, status, Date.now() - mulai)
      return { teks, model }
    } catch (e: any) {
      terakhir = String(e?.message || e)
      refundStudioUsage(reservasi.id)
      if (/Batas AI Studio/.test(terakhir)) throw e
    }
  }
  throw new Error(`Bible AI gagal: ${terakhir || 'semua model Gemini tidak menjawab'}`)
}

/**
 * Buat bible terstruktur via LLM. Jawaban tidak valid -> satu kali repair
 * dengan daftar masalah validasi (pola retry Dracin). Gagal total melempar
 * error jujur; pemanggil jatuh ke draft terstruktur yang bisa diedit.
 */
export async function buatBibleLlm(
  userId: number,
  project: MovieProjectInput,
  fetchFn: FetchFn = fetch,
): Promise<HasilBibleLlm> {
  const prompt = buildBibleLlmPrompt(project)
  let masalahTerakhir = ''
  for (let percobaan = 1; percobaan <= 2; percobaan++) {
    const promptKirim = percobaan === 1
      ? prompt
      : `${prompt}\n\nJawaban sebelumnya tidak valid: ${masalahTerakhir}. Perbaiki dan jawab ulang HANYA JSON valid sesuai bentuk di atas.`
    const { teks, model } = await panggilGemini(userId, promptKirim, fetchFn)
    try {
      return { bible: validasiBible(ekstrakJsonBible(teks), project), model, percobaan }
    } catch (e: any) {
      masalahTerakhir = String(e?.message || e)
      if (percobaan === 2) throw new Error(masalahTerakhir)
    }
  }
  throw new Error('Bible AI gagal dibuat.')
}
