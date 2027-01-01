/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Relay Gemini server (/api/public/studio-ai) — dipakai bersama ARKX Animasi
// (HealthAnimPage) dan Drama Cina (DracinPage). Kunci Gemini disimpan admin
// di app_settings; browser tidak pernah memegang kunci. Relay juga melakukan
// fallback 404/429 ke model cadangan server-side; percobaan di bawah tetap
// dipertahankan untuk kegagalan jaringan/validasi skema.

// Tipe skema JSON untuk responseSchema Gemini.
export const Type = {
  OBJECT: 'OBJECT',
  ARRAY: 'ARRAY',
  STRING: 'STRING',
  NUMBER: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
} as const;

// Model tercepat yang masih aktif. Kalau model utama sibuk (503), kena limit
// sementara (429), atau sudah dipensiunkan Google (404), permintaan otomatis
// pindah ke model berikutnya supaya narasi/prompt tidak gagal total.
export const MODEL_CADANGAN = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-flash-latest'];

// Model 2.5/3.x "berpikir" dulu sebelum menjawab; itu yang membuat permintaan
// JSON kecil terasa lama. Setting-nya beda per generasi.
export const thinkingConfigUntuk = (model: string) => {
  if (/^gemini-3/i.test(model)) return { thinkingLevel: 'low' };
  if (/2\.5/i.test(model) && !/pro/i.test(model)) return { thinkingBudget: 128 };
  return null;
};

export interface GeminiCallInfo {
  status: 'ok' | 'error';
  model: string;
  ms: number;
  pesan?: string;
  dicoba: string[];
}

export interface GeminiRelayOptions {
  model: string;
  authToken: string | null | undefined;
  onCallInfo?: (info: GeminiCallInfo) => void;
  onUsed?: () => void;
  onNeedAiSettings?: () => void;
  mediaData?: { mimeType: string; data: string };
  signal?: AbortSignal;
}

// Panggilan Gemini lewat relay server (/api/public/studio-ai) — kuncinya disimpan
// admin di app_settings, member Pro/Unlimited/admin boleh memakainya, dengan batas
// harian per member. Browser tidak pernah memegang kunci Gemini.
export async function callGeminiRelay(prompt: string, systemInstruction: string, schema: any, opts: GeminiRelayOptions): Promise<any> {
  const modelDiminta = opts.model.trim() || 'gemini-3.1-flash-lite';
  if (!/^[a-zA-Z0-9._-]+$/.test(modelDiminta)) throw new Error('Nama model Gemini tidak valid.');
  const daftarModel = [...new Set([modelDiminta, ...MODEL_CADANGAN])];

  if (!opts.authToken) {
    opts.onNeedAiSettings?.();
    throw new Error('Sesi login tidak dikenali — login ulang lalu coba lagi.');
  }
  const authToken = opts.authToken;

  const parts: any[] = [{ text: prompt }];
  if (opts.mediaData) {
    parts.push({ inlineData: { mimeType: opts.mediaData.mimeType, data: opts.mediaData.data } });
  }

  const mulai = Date.now();
  const batasTotal = 100000;
  let pesanTerakhir = '';
  let modelTerakhir = '';
  const dicoba: string[] = [];

  for (const model of daftarModel) {
    modelTerakhir = model;
    dicoba.push(model);
    // Kalau model menolak setting thinking, ulangi model yang sama tanpa itu.
    let thinkingConfig = thinkingConfigUntuk(model);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - mulai > batasTotal) break;
      try {
        const res = await fetch(`/api/public/studio-ai/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({
            contents: [{ parts }],
            systemInstruction: { parts: [{ text: systemInstruction }] },
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: schema,
              temperature: 0.7,
              topP: 0.95,
              topK: 40,
              ...(thinkingConfig ? { thinkingConfig } : {}),
            },
          }),
          // Batas per percobaan: model yang macet tidak boleh menggantung halaman.
          signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(40000)]) : AbortSignal.timeout(40000),
        });

        if (res.ok) {
          const result = await res.json();
          const text = (result.candidates?.[0]?.content?.parts || [])
            .filter((p: any) => !p.thought)
            .map((p: any) => p.text || '')
            .join('');
          if (!text) {
            pesanTerakhir = `Model ${model} mengembalikan jawaban kosong.`;
            break;
          }
          try {
            const hasil = JSON.parse(text);
            opts.onCallInfo?.({ status: 'ok', model, ms: Date.now() - mulai, dicoba: [...dicoba] });
            opts.onUsed?.();
            return hasil;
          } catch {
            pesanTerakhir = `Format jawaban model ${model} tidak valid.`;
            break;
          }
        }

        const err = await res.json().catch(() => null);
        const pesan = err?.error?.message || `HTTP ${res.status}`;
        pesanTerakhir = pesan;

        if (res.status === 400 && thinkingConfig && /thinking/i.test(pesan)) {
          thinkingConfig = null;
          attempt--;
          continue;
        }
        if (res.status === 404) break; // model dipensiunkan → langsung model berikutnya
        if (res.status === 429 || res.status >= 500) {
          if (attempt < 1 && Date.now() - mulai < batasTotal) {
            await new Promise(resolve => setTimeout(resolve, 800 + Math.random() * 700));
            continue;
          }
          break;
        }
        break; // 4xx lain (key/izin/skema) → coba model berikutnya
      } catch (error: any) {
        // Batal oleh user: berhenti total, jangan coba model berikutnya.
        if (opts.signal?.aborted) throw error;
        if (error?.name === 'TimeoutError') {
          pesanTerakhir = `Model ${model} tidak menjawab dalam 40 detik.`;
          break;
        }
        pesanTerakhir = String(error?.message || 'Gagal menghubungi Gemini.');
        if (attempt < 1) {
          await new Promise(resolve => setTimeout(resolve, 700));
          continue;
        }
        break;
      }
    }
  }

  opts.onCallInfo?.({ status: 'error', model: modelTerakhir, ms: Date.now() - mulai, pesan: pesanTerakhir, dicoba: [...dicoba] });

  if (/Pro \/ Unlimited/i.test(pesanTerakhir)) {
    throw new Error('Fitur ini memakai kunci Gemini server dan hanya tersedia untuk member Pro / Unlimited. Upgrade ke Pro dulu agar bisa generate.');
  }
  if (/studio_gemini_key|Kunci Gemini server belum diisi/i.test(pesanTerakhir)) {
    opts.onNeedAiSettings?.();
    throw new Error('Kunci Gemini server belum diisi admin. Hubungi admin untuk mengisi "studio_gemini_key" di System Settings → AI Studio (Gemini).');
  }
  if (/Batas AI Studio hari ini tercapai/i.test(pesanTerakhir)) {
    throw new Error(pesanTerakhir);
  }
  if (/Sesi login tidak dikenali/i.test(pesanTerakhir)) {
    opts.onNeedAiSettings?.();
    throw new Error('Sesi login tidak dikenali — login ulang lalu coba lagi.');
  }
  if (/quota|billing|prepayment/i.test(pesanTerakhir)) {
    throw new Error('Limit API Gemini Anda sedang penuh. Tunggu beberapa menit lalu coba lagi.');
  }
  throw new Error(`Narasi/prompt gagal dibuat: ${pesanTerakhir || 'semua model Gemini tidak merespons.'} Coba lagi sebentar lagi.`);
}

// Tampilkan pesan error panggilan Gemini ke banner error halaman.
export function tanganiErrorApi(error: any, defaultMessage: string, setAppError: (msg: string) => void) {
  const errorMessage = error?.message || defaultMessage;
  setAppError(errorMessage.toLowerCase().includes('quota') ? "⚠️ Limit API Gemini Anda telah tercapai." : `❌ ${errorMessage}`);
  setTimeout(() => setAppError(''), 8000);
}

export interface StatusAiServer {
  configured: boolean | null;
  loading: boolean;
  dailyCap: number | null;
  used: number | null;
}

// Status kunci Gemini server (terbuka) + pemakaian hari ini — dipakai untuk
// menampilkan aktif/belum di Pengaturan AI & tombol API Key.
export async function muatStatusAiServer(authToken: string | null | undefined): Promise<StatusAiServer> {
  let configured: boolean | null = null;
  let dailyCap: number | null = null;
  let used: number | null = null;
  try {
    const r = await fetch('/api/public/studio-ai/status', { cache: 'no-store' });
    const d = await r.json().catch(() => null);
    configured = !!d?.configured;
    if (Number.isFinite(Number(d?.dailyCap))) dailyCap = Number(d.dailyCap);
  } catch {
    configured = null;
  }
  try {
    if (!authToken) return { configured, loading: false, dailyCap, used };
    const r = await fetch('/api/public/studio-ai/usage', { cache: 'no-store', headers: { Authorization: `Bearer ${authToken}` } });
    const d = await r.json().catch(() => null);
    if (d?.ok && Number.isFinite(Number(d?.used))) used = Number(d.used);
    if (Number.isFinite(Number(d?.dailyCap))) dailyCap = Number(d.dailyCap);
  } catch { /* usage opsional */ }
  return { configured, loading: false, dailyCap, used };
}
