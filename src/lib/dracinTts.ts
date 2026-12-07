/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Voice over Dracin lewat NexaBot TTS (mode 'tts'), BUKAN lewat /api/tts
// (Gemini TTS) — supaya voice over tidak menggerus kuota Google Studio
// yang dipakai bersama skrip/prompt (studioDailyCap default 40/hari).
//
// Pembagian tugas yang disepakati (Isabella, 2026-12-08):
// - Google (Gemini) HANYA untuk skrip, prompt video, tokoh, dan perbaikan
//   dialog — lewat callGeminiAPI / relay server.
// - Semua generate, termasuk voice over + lip sync, lewat NexaBot.
//   Suara tokoh Dracin pindah 1:1 — daftar 30 suara NexaBot TTS sama
//   persis dengan suara Gemini (Achernar, Puck, Zephyr, dst.), jadi tidak
//   ada pemetaan suara baru.
//
// Biaya: 1 potongan saldo NexaBot per scene (6 per episode), gratis bila
// paket Unlimited aktif atau admin — sama seperti 1 potongan video per
// scene. Gagal = gagal dengan pesan jelas + refund; TIDAK ADA fallback
// diam-diam ke /api/tts, karena fallback itu akan menggerus kuota Google
// lagi tanpa sepengetahuan user.

// Relatif + ekstensi .js: modul ini juga dimuat test Node (tsx) yang memakai
// resolusi nodenext dan tidak tahu alias `@/`, sedangkan Vite memetakan
// './x.js' ke './x.ts' saat build (lihat src/lib/nexabot.ts).
import {
  downloadNexabotResult,
  pollNexabotJob,
  runWithNexabotThrottleRetry,
  saveNexabotResult,
  submitNexabot,
} from './nexabot.js';
import { chargeNexabotWallet, refundNexabotWallet, type NexabotCharge } from './nexabotWallet.js';
import {
  genderSuaraDracin,
  MAKS_KATA_DIALOG_DRACIN,
  potongVoiceoverOmni,
  suaraDracinUntukGender,
  type GenderTokohDracin,
  type NarasiVoiceId,
} from './omniScript.js';

/** Jalankan satu job TTS NexaBot sampai dapat URL audio (MP3). */
export type JalankanJobTtsNexabot = (
  teks: string,
  voice: NarasiVoiceId,
  tiket: number | null,
  onStatus?: (msg: string) => void,
) => Promise<string>;

/** Dependensi yang bisa diganti di test — default-nya jalur NexaBot asli. */
export interface DracinTtsDeps {
  /** Potong saldo NexaBot untuk 1 generate TTS. Default: chargeNexabotWallet. */
  chargeSaldo?: (token: string, model: string) => Promise<NexabotCharge>;
  /** Kembalikan saldo bila job gagal. Default: refundNexabotWallet. */
  refundSaldo?: (token: string, usageId: number) => Promise<number | null>;
  /** Job TTS NexaBot. Default: submit → poll → simpan/unduh (pola video). */
  jalankanJobTts?: JalankanJobTtsNexabot;
  /** Unduh URL audio menjadi Blob. Default: fetch(url) → blob. */
  ambilAudio?: (url: string) => Promise<Blob>;
}

// Jalur asli: pola yang sama dengan runOmniBatchScene untuk video —
// charge sudah dilakukan pemanggil, di sini submit → poll → simpan ke
// server (fallback unduh). Tiket potongan diteruskan ke session fallback
// supaya relay mau memakai kredensial server (X-Nexabot-Charge).
const jalankanJobTtsDefault: JalankanJobTtsNexabot = async (teks, voice, tiket, onStatus) => {
  const { runNexabotJobWithSessionFallback } = await import('@/pages/image-to-video/nexabotSessionFallback');
  return runNexabotJobWithSessionFallback<string>(
    async (auth, via) => {
      onStatus?.(`Mengirim dialog ke NexaBot TTS (${via})…`);
      const submit = await runWithNexabotThrottleRetry(
        () =>
          submitNexabot({ mode: 'tts', prompt: teks, voice }, auth, {
            onRetry: ({ status, delayMs, message }) => {
              onStatus?.(
                `${message}${status ? ` (HTTP ${status})` : ''} — submit diulang dalam ${Math.ceil(delayMs / 1000)}s…`,
              );
            },
          }),
        {
          onThrottle: (waitSeconds) =>
            onStatus?.(`Server NexaBot dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis…`),
        },
      );
      if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'NexaBot gagal membuat job TTS.');
      onStatus?.('Suara tokoh sedang dibuat NexaBot…');
      await pollNexabotJob(submit.jobId, auth, (msg) => onStatus?.(msg), {
        onRetry: ({ status, delayMs, message }) => {
          onStatus?.(
            `${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s…`,
          );
        },
      });
      onStatus?.('Menyimpan suara tokoh ke server…');
      const saved = await saveNexabotResult(submit.jobId, auth, `dracin-tts-${submit.jobId}.mp3`);
      if (saved.ok && saved.url) return saved.url;
      const unduh = await downloadNexabotResult(submit.jobId, auth);
      if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil suara NexaBot tidak bisa diunduh.');
      return unduh.url;
    },
    {
      master: true,
      ticket: tiket,
      hooks: {
        log: (msg, level) => console.log('[dracin-tts]', level || 'info', msg),
        notify: () => {},
      },
    },
  );
};

const ambilAudioDefault = async (url: string): Promise<Blob> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Unduh audio NexaBot gagal (HTTP ${res.status}).`);
  return res.blob();
};

// Cache per voice + teks (seperti cache /api/tts di halaman) supaya retry
// scene tidak memotong saldo + membuat job TTS lagi untuk teks yang sama.
const cacheSuaraDracin = new Map<string, File>();

/** Bersihkan cache suara Dracin — dipakai test; di halaman, cache hidup selama sesi halaman. */
export function bersihkanCacheVoiceoverDracin(): void {
  cacheSuaraDracin.clear();
}

/**
 * Buat voice over 1 scene Dracin lewat NexaBot TTS (mode 'tts', suara tokoh).
 * Mengembalikan File MP3 yang siap ditempel ke video scene (ffmpeg).
 *
 * Aturan keras: bila NexaBot gagal di titik mana pun, saldo yang sudah
 * terpotong dikembalikan dan error dilempar dengan pesan jelas — TIDAK
 * ADA fallback ke /api/tts (Google). Narasi Bebas tetap memakai
 * /api/tts lewat buatVoiceoverNarasi di halaman; helper ini Dracin saja.
 *
 * Suara mengikuti gender (2026-12-08): bila gender tokoh diketahui dan
 * suara yang diminta tidak cocok gender itu (misal tokoh cowok bersuara
 * Kore), suara diganti otomatis ke suara gender yang benar SEBELUM
 * charge — supaya tidak ada saldo terbuang untuk suara yang salah.
 * Dialog dipotong 45 kata (MAKS_KATA_DIALOG_DRACIN), bukan 33 — supaya
 * suara mengisi ~13-14 detik dari 15 detik scene (mitigasi lip sync
 * opsi A: ekor bisu menyusut; BUKAN lip sync sungguhan).
 */
export async function buatVoiceoverDracinNexabot(
  teks: string,
  voice: NarasiVoiceId,
  token: string,
  isAdmin: boolean,
  deps: DracinTtsDeps = {},
  onStatus?: (msg: string) => void,
  gender?: GenderTokohDracin | null,
): Promise<File> {
  const bersih = potongVoiceoverOmni(teks, MAKS_KATA_DIALOG_DRACIN);
  if (!bersih) throw new Error('Teks voiceover scene kosong.');
  if (!token) throw new Error('Login dulu untuk membuat suara tokoh dengan saldo NexaBot.');
  // Ganti suara SEBELUM charge: suara yang tidak cocok gender tokoh
  // tidak boleh sampai memotong saldo.
  const genderSuara = genderSuaraDracin(voice);
  const voiceAkhir: NarasiVoiceId =
    gender && genderSuara && genderSuara !== gender ? suaraDracinUntukGender(gender) : voice;
  const kunciCache = `${voiceAkhir}\n${bersih}`;
  const tersimpan = cacheSuaraDracin.get(kunciCache);
  if (tersimpan) return tersimpan;

  const chargeSaldo = deps.chargeSaldo ?? chargeNexabotWallet;
  const refundSaldo = deps.refundSaldo ?? refundNexabotWallet;
  const jalankanJobTts = deps.jalankanJobTts ?? jalankanJobTtsDefault;
  const ambilAudio = deps.ambilAudio ?? ambilAudioDefault;

  let tiket: number | null = null;
  try {
    if (!isAdmin) {
      const potong = await chargeSaldo(token, 'tts');
      tiket = potong.usageId ?? null;
    }
    const urlAudio = await jalankanJobTts(bersih, voiceAkhir, tiket, onStatus);
    const blob = await ambilAudio(urlAudio);
    if (!blob.size) throw new Error('Voice over NexaBot kosong.');
    const berkas = new File([blob], `dracin-${voiceAkhir.toLowerCase()}.mp3`, { type: blob.type || 'audio/mpeg' });
    cacheSuaraDracin.set(kunciCache, berkas);
    return berkas;
  } catch (e: unknown) {
    if (tiket != null && !isAdmin) await refundSaldo(token, tiket).catch(() => null);
    const pesan = e instanceof Error ? e.message : String(e || 'Voice over NexaBot gagal.');
    throw new Error(
      pesan.includes('NexaBot') || pesan.includes('Login dulu')
        ? pesan
        : `Voice over NexaBot gagal: ${pesan}`,
    );
  }
}
