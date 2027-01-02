/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Drama Cina — halaman sendiri (menu "Drama Cina", item pertama grup Buat).
// Dulu mode di dalam ARKX Animasi (/generate/arkx-health); sejak PR pindah
// menu, alur Dracin hidup di sini dan halaman Healthy kembali hanya
// Topik + Narasi Bebas.
// Cerita + prompt ditulis Gemini, video dibuat ARKX Nxbot Omni Flash 1.2.
// Lip sync dan suara dialog OTOMATIS dari model video — tanpa TTS
// terpisah, tanpa tempel audio, tanpa pemisahan suara per tokoh.

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  downloadNexabotResult,
  pollNexabotJob,
  runWithNexabotThrottleRetry,
  saveNexabotResult,
  submitNexabot,
  compressForApi,
} from '@/lib/nexabot';
import { fileToBase64 } from '@/lib/oneover';
import { chargeNexabotWallet, refundNexabotWallet, fetchNexabotWallet, nexabotFreeForModel, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet';
import { startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks';
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback';
import { concatVideosFFmpeg } from '@/lib/ffmpeg-compress';
import { fetchVideoFile } from '@/lib/videoChunks';
import { uploadBlobToCdn } from '@/lib/cdn';
import { persistResultToR2 } from '@/lib/backgroundTasks';
import { pastikanKarakterKonsisten } from '@/lib/omniScript';
import {
  DRACIN_JUMLAH_SCENE,
  DRACIN_TROPE_KATALOG,
  susunPromptVideoDracinBaru,
  gantiPlaceholderTokoh,
  bersihkanPlaceholderDracin,
  validasiRencanaDracin,
  validasiSceneDracin,
  bangunSceneDracin,
  normalisasiCastDracin,
  promptIdeCeritaDracin,
  promptJudulOtomatisDracin,
  promptTokohDracin,
  promptRencanaDracin,
  promptSceneDracin,
  promptSheetKarakterDracin,
  pesanErrorSheetDracin,
  urlSheetPersistenDracin,
  mediaSheetPerSceneDracin,
  parseReferensiWajahDracin,
  pesanTokenKedaluwarsaDracin,
  DRACIN_MODEL_SHEET,
  type DracinCerita,
  type DracinTokoh,
  type DracinLokasi,
  type DracinRencana,
  type DracinScene,
} from '@/lib/dracinBaru';
import {
  callGeminiRelay,
  tanganiErrorApi,
  muatStatusAiServer,
  Type,
  type GeminiCallInfo,
} from '@/lib/geminiRelay';
import { CopyButton } from '@/components/CopyButton';
import { PageHeader, PageContent } from '@/components/layout';
import { useAuthStore } from '@/stores/authStore';
import {
  ambilDraftDracinServer,
  simpanDraftDracinServer,
  hapusDraftDracinServer,
  pilihDraftDracin,
  draftDracinKosong,
  type DraftDracin,
} from '@/lib/dracinDraftServer';
import { Sparkles, Loader2, Check, X, ArrowRight, Video, AlertCircle, Image as ImageIcon, List, Upload, KeyRound, Lock } from 'lucide-react';

interface DracinBatchScene { scene: number; role: string; status: 'idle' | 'running' | 'done' | 'error'; url?: string; jobId?: string; error?: string; perluFinishingUlang?: boolean; finishingUlang?: boolean }

// Sheet cast + status referensi persisten antar reload — tanpa ini
// generate ulang berjalan tanpa referensi (visual datar, cast berubah).
const KUNCI_SHEET_DRACIN = 'arkxHealthDracinSheets';
const KUNCI_REFERENSI_WAJAH_DRACIN = 'arkxHealthDracinReferensiWajah';
// Form judul/konsep ketikan sendiri: fallback lokal draft server,
// supaya ketikan belum-terpilih pun tidak hilang saat reload offline.
const KUNCI_FORM_DRACIN = 'arkxHealthDracinForm';

/** Sheet satu tokoh di state halaman. `sidik` mengikat sheet ke identitas
 *  tokoh persis saat sheet dibuat (id+nama+penampilan+outfit): sheet tokoh
 *  lama tidak boleh terpasang ke tokoh baru yang kebetulan memakai id sama. */
interface SheetImageDracin { url: string; loading: boolean; error?: string; tahap?: string; sidik?: string }

const sidikTokohDracin = (t: Pick<DracinTokoh, 'id' | 'nama' | 'penampilanEn' | 'outfitEn'>): string =>
  JSON.stringify([t.id, t.nama, t.penampilanEn, t.outfitEn]);

/** Sidik sheet: identitas tokoh + URL foto wajah referensi saat sheet
 *  dibuat. Ganti/hapus referensi = sidik berubah = sheet lama basi.
 *  Tanpa referensi formatnya sama persis seperti sebelumnya, jadi sheet
 *  lama member tetap berlaku. */
const sidikSheetDracin = (
  t: Pick<DracinTokoh, 'id' | 'nama' | 'penampilanEn' | 'outfitEn'>,
  urlReferensiWajah = '',
): string => urlReferensiWajah
  ? JSON.stringify([t.id, t.nama, t.penampilanEn, t.outfitEn, urlReferensiWajah])
  : sidikTokohDracin(t);

/** Hanya URL https yang dianggap referensi terpasang dan boleh dikirim ke
 *  model video. blob:/data:/http/path lokal hanya untuk pratinjau. */
const urlHttpsDracin = (url: unknown): url is string =>
  typeof url === 'string' && /^https:\/\//i.test(url);

const formatRupiahDracin = (n: number): string => `Rp${Math.round(n).toLocaleString('id-ID')}`;

/** Batas panjang input halaman. Yang eksplisit di server batch Dracin:
 *  role scene maks 40, voiceover maks 2.500, prompt video maks 12.000
 *  karakter (server/routes/dracin.ts + shared/dracinSafety). Input lain
 *  dibatasi aman supaya snapshot episode (maks 300.000 karakter di
 *  server) dan prompt Gemini tidak membengkak / terpotong diam-diam. */
const BATAS_INPUT_DRACIN = {
  kataKunci: 200, judul: 200, konsep: 2000, latar: 300,
  namaTokoh: 60, peranTokoh: 120, sifatTokoh: 300,
  penampilanTokoh: 1000, outfitTokoh: 1000,
  beatScene: 2000, dialogScene: 500, narasiScene: 300,
  roleScene: 40, voiceoverScene: 2500, promptScene: 12000,
  modelGemini: 100,
} as const;

/** Pesan error server yang manusiawi: utamakan data.message server;
 *  kode mentah seperti license_expired / pro_required tidak pernah
 *  ditampilkan apa adanya ke member. */
const pesanServerDracin = (data: any, fallback: string): string => {
  const kode = String(data?.error || '');
  if (kode === 'license_expired') {
    return `${String(data?.message || 'Lisensi bulananmu sudah kedaluwarsa.')} Perpanjang lisensi dulu untuk memakai Drama Cina — belum ada potongan saldo.`;
  }
  if (kode === 'pro_required') {
    return String(data?.message || 'Drama Cina hanya untuk member Pro. Upgrade ke Pro dulu untuk memakai fitur ini.');
  }
  if (typeof data?.message === 'string' && data.message.trim()) return data.message.trim();
  if (kode && !/^[a-z0-9_]+$/i.test(kode)) return kode;
  return fallback;
};

/** Waktu batch server (created_at/updated_at SQLite UTC) → epoch ms. */
const waktuBatchDracin = (batch: any): number => {
  const mentah = String(batch?.updated_at || batch?.created_at || '');
  if (!mentah) return 0;
  const iso = /Z$|[+-]\d{2}:?\d{2}$/.test(mentah) ? mentah : `${mentah.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

/** Penanda foto manual yang belum diunggah (untuk hitung peringatan sheet
 *  kurang). Berbentuk https supaya lolos saringan yang sama dengan media
 *  sungguhan; tidak pernah dikirim — saat submit diganti URL unggahan asli
 *  dan unggahan non-https ditolak sebelum batch dibuat. */
const FOTO_MANUAL_PLACEHOLDER_DRACIN = 'https://foto-manual.arkx.invalid/referensi';

/** Baca sheet persisten: hanya pulih bila sidik tersimpan cocok persis
 *  dengan tokoh saat ini dan URL-nya https. Data lama tanpa sidik TIDAK
 *  dipasang membabi buta — dibuang dan tokohnya terhitung sheet kurang. */
const parseSheetLokalDracin = (
  raw: string | null,
  tokoh: DracinTokoh[],
  referensiWajah: Record<string, string> = {},
): { images: Record<string, SheetImageDracin>; nonaktif: string[] } => {
  const kosong = { images: {} as Record<string, SheetImageDracin>, nonaktif: [] as string[] };
  try {
    const data = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== 'object') return kosong;
    const images: Record<string, SheetImageDracin> = {};
    for (const t of tokoh) {
      const url = data.images?.[t.id];
      const sidik = data.sidik?.[t.id];
      if (urlHttpsDracin(url) && sidik === sidikSheetDracin(t, referensiWajah[t.id] || '')) {
        images[t.id] = { url, loading: false, sidik };
      }
    }
    const nonaktif = (Array.isArray(data.nonaktif) ? data.nonaktif : [])
      .filter((id: unknown): id is string => typeof id === 'string' && Boolean(images[id]));
    return { images, nonaktif: [...new Set<string>(nonaktif)] };
  } catch {
    return kosong;
  }
};

/** Tulis snapshot sheet persisten apa adanya (bukan gabung ke simpanan
 *  lama): sheet tokoh yang berubah/dihapus harus benar-benar hilang dari
 *  simpanan, bukan hidup lagi setelah reload. Hanya URL https yang
 *  sidiknya cocok dengan tokoh saat ini yang ditulis, beserta sidiknya. */
const tulisSheetDracin = (
  images: Record<string, SheetImageDracin>,
  nonaktif: string[],
  tokoh: DracinTokoh[],
  referensiWajah: Record<string, string> = {},
) => {
  try {
    const simpanImages: Record<string, string> = {};
    const simpanSidik: Record<string, string> = {};
    for (const t of tokoh) {
      const img = images[t.id];
      if (img && urlHttpsDracin(img.url) && img.sidik === sidikSheetDracin(t, referensiWajah[t.id] || '')) {
        simpanImages[t.id] = img.url;
        simpanSidik[t.id] = img.sidik;
      }
    }
    if (!Object.keys(simpanImages).length) {
      localStorage.removeItem(KUNCI_SHEET_DRACIN);
      return;
    }
    localStorage.setItem(KUNCI_SHEET_DRACIN, JSON.stringify({
      images: simpanImages,
      nonaktif: [...new Set(nonaktif.filter((id) => Boolean(simpanImages[id])))],
      sidik: simpanSidik,
    }));
  } catch { /* penyimpanan lokal opsional */ }
};

export default function DracinPage() {
  const authToken = useAuthStore((state) => state.token);
  const authUser = useAuthStore((state) => state.user);
  const [appError, setAppError] = useState('');
  // Area aksi asal error: selain banner atas, error yang sama dirender
  // inline dekat tombol/scene terkait (errorDekatDracin) — di mobile
  // banner atas sering jauh di luar layar saat member di langkah bawah.
  type AreaErrorDracin = 'ide' | 'ceritaSendiri' | 'tokoh' | 'tokohManual' | 'prompt' | 'fotoKarakter' | 'sheet' | 'video' | 'batch' | 'lanjut';
  const [appErrorArea, setAppErrorArea] = useState<AreaErrorDracin | ''>('');
  const tampilErrorDracin = (pesan: string, area: AreaErrorDracin) => {
    setAppError(pesan);
    setAppErrorArea(area);
  };
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  // Pengaturan AI: kunci Gemini dikelola admin di System Settings (app_settings 'studio_gemini_key')
  // dan dipanggil lewat relay /api/public/studio-ai — member tidak pernah menyimpan key sendiri.
  // Pengaturan model di halaman ini hanya bisa diubah admin; member melihat versi read-only.
  const pengaturanDikunci = authUser?.role !== 'admin';
  const [aiModel, setAiModel] = useState(() => { try { return localStorage.getItem('arkxHealthModel') || 'gemini-3.1-flash-lite'; } catch { return 'gemini-3.1-flash-lite'; } });
  const [aiServer, setAiServer] = useState<{ configured: boolean | null; loading: boolean }>({ configured: null, loading: true });
  const [aiDailyCap, setAiDailyCap] = useState<number | null>(null);
  const [aiUsed, setAiUsed] = useState<number | null>(null);
  // Batal panggilan Gemini: AbortController di wrapper halaman. Relay
  // bersama belum menerima signal, jadi batal menghentikan penantian di
  // halaman ini dan hasil yang datang belakangan diabaikan; panggilan
  // yang sudah sampai server mungkin tetap diproses & kuota terpakai.
  const geminiAbortRef = useRef<AbortController | null>(null);
  const [geminiBerjalan, setGeminiBerjalan] = useState(false);
  const batalkanGeminiDracin = () => { geminiAbortRef.current?.abort(); };
  const sisaKuotaGeminiDracin = aiDailyCap != null && aiUsed != null
    ? Math.max(0, aiDailyCap - aiUsed) : null;
  const saveAiModel = (event: React.FormEvent) => {
    event.preventDefault();
    try { localStorage.setItem('arkxHealthModel', aiModel.trim() || 'gemini-3.1-flash-lite'); } catch {}
    setAiSettingsOpen(false);
  };
  // Status kunci server (terbuka) — dipakai untuk menampilkan aktif/belum di Pengaturan AI.
  const loadAiStatus = useCallback(async () => {
    const s = await muatStatusAiServer(authToken);
    setAiServer({ configured: s.configured, loading: s.loading });
    if (s.dailyCap != null) setAiDailyCap(s.dailyCap);
    if (s.used != null) setAiUsed(s.used);
  }, [authToken]);
  useEffect(() => { void loadAiStatus(); }, [loadAiStatus]);

  // Saldo + harga ARKX Nxbot member. Harga satuan otoritatif dari server
  // (wallet.price, /api/nexabot/balance — default shared/pricing Rp150,
  // bisa dioverride admin); NEXABOT_PRICE_FALLBACK hanya cermin tampilan
  // sebelum server menjawab, bukan hardcode harga final.
  const [dracinWallet, setDracinWallet] = useState<NexabotWallet | null>(null);
  const [dracinWalletMemuat, setDracinWalletMemuat] = useState(false);
  const [dracinConfirmError, setDracinConfirmError] = useState('');
  const muatWalletDracin = useCallback(async (): Promise<NexabotWallet | null> => {
    if (!authToken) return null;
    setDracinWalletMemuat(true);
    try {
      const w = await fetchNexabotWallet(authToken);
      if (w) setDracinWallet(w);
      return w;
    } finally {
      setDracinWalletMemuat(false);
    }
  }, [authToken]);
  useEffect(() => { if (authToken) void muatWalletDracin(); }, [muatWalletDracin]);
  const adminDracin = authUser?.role === 'admin';
  const hargaSatuanDracin = dracinWallet?.price ?? NEXABOT_PRICE_FALLBACK;
  const gratisSheetDracin = adminDracin || nexabotFreeForModel(dracinWallet, 'img');
  const gratisEpisodeDracin = adminDracin || nexabotFreeForModel(dracinWallet, 'i2v');
  const labelGratisDracin = adminDracin
    ? 'Gratis · admin'
    : dracinWallet?.unlimited?.active
      ? 'Gratis · Paket Unlimited aktif'
      : dracinWallet?.booster_unlimited?.active
        ? 'Gratis · Premium Booster aktif'
        : '';
  /** Cek saldo total SEBELUM submit (sheet 1 unit, episode 6 unit).
   *  Mengembalikan pesan blokir yang jelas, atau null bila boleh jalan
   *  (admin / Unlimited / Booster yang menanggung model ini = gratis). */
  const cekSaldoDracin = async (jumlahUnit: number, model: 'img' | 'i2v', konteks: string): Promise<string | null> => {
    if (adminDracin) return null;
    const w = await muatWalletDracin();
    if (!w) {
      return `Saldo ARKX Nxbot belum bisa diperiksa, jadi ${konteks} belum dimulai dan tidak ada potongan. Periksa koneksi lalu coba lagi.`;
    }
    if (nexabotFreeForModel(w, model)) return null;
    const total = jumlahUnit * (w.price ?? NEXABOT_PRICE_FALLBACK);
    if (w.balance < total) {
      return `Saldo ARKX Nxbot tidak cukup untuk ${konteks}: perlu ${formatRupiahDracin(total)} (${jumlahUnit} × ${formatRupiahDracin(w.price ?? NEXABOT_PRICE_FALLBACK)}), saldo Anda ${formatRupiahDracin(w.balance)}, kurang ${formatRupiahDracin(total - w.balance)}. Top up dulu, atau aktifkan Paket Unlimited/Booster. Belum ada potongan.`;
    }
    return null;
  };

  // Panggilan Gemini lewat relay server — wrapper tipis di atas lib bersama.
  const callGeminiAPI = async (prompt: string, systemInstruction: string, schema: any, mediaData?: { mimeType: string, data: string }) => {
    const controller = new AbortController();
    geminiAbortRef.current = controller;
    setGeminiBerjalan(true);
    try {
      return await Promise.race([
        callGeminiRelay(prompt, systemInstruction, schema, {
          model: aiModel.trim() || 'gemini-3.1-flash-lite',
          authToken,
          onCallInfo: (info) => { if (!controller.signal.aborted) setAiCallInfo(info); },
          onUsed: () => setAiUsed((u) => (u == null ? u : u + 1)),
          onNeedAiSettings: () => setAiSettingsOpen(true),
          mediaData,
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            const e = new Error('Panggilan Gemini dibatalkan. Bila permintaan sudah sampai server, kuota hari ini mungkin tetap terpakai satu panggilan.');
            e.name = 'AbortError';
            reject(e);
          }, { once: true });
        }),
      ]);
    } finally {
      if (geminiAbortRef.current === controller) geminiAbortRef.current = null;
      setGeminiBerjalan(false);
      void loadAiStatus();
    }
  };

  const handleApiError = (error: any, defaultMessage: string, area: AreaErrorDracin) =>
    // Setter sengaja mengabaikan pengosongan otomatis 8 detik dari
    // tanganiErrorApi: error inline harus sempat dibaca member mobile;
    // dibersihkan saat aksi berikutnya dimulai (setAppError('')).
    tanganiErrorApi(error, defaultMessage, (pesan) => { if (pesan) tampilErrorDracin(pesan, area); });

  // === State Dracin (struktur BBU: 5 langkah) ===
  const [dracinCeritas, setDracinCeritas] = useState<DracinCerita[]>([]);
  const [dracinCerita, setDracinCerita] = useState<DracinCerita | null>(null);
  const [dracinTokoh, setDracinTokoh] = useState<DracinTokoh[]>([]);
  const [dracinLokasi, setDracinLokasi] = useState<DracinLokasi[]>([]);
  const [dracinRencana, setDracinRencana] = useState<DracinRencana | null>(null);
  const [dracinScenes, setDracinScenes] = useState<DracinScene[]>([]);
  const [dracinSheets, setDracinSheets] = useState<{ tokoh: DracinTokoh; prompt: string }[]>([]);
  const [dracinSheetImages, setDracinSheetImages] = useState<Record<string, SheetImageDracin>>({});
  // Tokoh terbaru untuk cek sidik saat sheet async selesai (tokoh bisa
  // diedit selagi sheet dibuat — hasil lama tidak boleh terpasang).
  const dracinTokohRef = useRef<DracinTokoh[]>([]);
  useEffect(() => { dracinTokohRef.current = dracinTokoh; }, [dracinTokoh]);
  // Foto wajah referensi buatan member per tokoh (opsional): dipakai saat
  // generate character sheet supaya wajahnya karakter buatan sendiri.
  const [dracinReferensiWajah, setDracinReferensiWajah] = useState<Record<string, { url: string; loading?: boolean; error?: string }>>({});
  const dracinReferensiWajahRef = useRef<Record<string, { url: string; loading?: boolean; error?: string }>>({});
  useEffect(() => { dracinReferensiWajahRef.current = dracinReferensiWajah; }, [dracinReferensiWajah]);
  const urlReferensiWajahDracin = (id: string): string => {
    const url = dracinReferensiWajahRef.current[id]?.url || '';
    return urlHttpsDracin(url) ? url : '';
  };
  const petaReferensiWajahDracin = (): Record<string, string> => Object.fromEntries(
    Object.entries(dracinReferensiWajahRef.current)
      .filter(([, v]) => urlHttpsDracin(v?.url))
      .map(([id, v]) => [id, v.url]),
  );
  const [dracinEpisode, setDracinEpisode] = useState(1);
  // P0-3 penanda draft lokal (Part 2): timestamp draft terakhir; pemulihan
  // batch server yang lebih lama TIDAK boleh menimpa draft yang lebih baru.
  const draftTersimpanPadaRef = useRef(0);
  // Draft server lintas perangkat: simpan hanya sesudah muatan server
  // pertama BERHASIL (keadaan kosong perangkat baru tidak boleh
  // menimpa draft + sheet berbayar di server), dan pemulihan batch
  // menunggu muatan ini supaya snapshot batch lama tidak menimpa
  // draft server yang lebih baru.
  const [draftServerDimuat, setDraftServerDimuat] = useState(false);
  const draftServerUntukUserRef = useRef<number | null>(null);
  const draftPernahAdaRef = useRef(false);
  const draftSidikTerakhirRef = useRef('');
  const draftServerSiapRef = useRef<{ janji: Promise<void>; selesai: () => void } | null>(null);
  if (!draftServerSiapRef.current) {
    let selesai = () => {};
    const janji = new Promise<void>((resolve) => { selesai = resolve; });
    draftServerSiapRef.current = { janji, selesai };
  }
  const [draftInfoDracin, setDraftInfoDracin] = useState('');
  const [pemulihanServerDracin, setPemulihanServerDracin] = useState<any | null>(null);
  // Konfirmasi edit tokoh penghapus scene: sekali per rangkaian edit,
  // bukan tiap ketikan. Direset tiap scene baru selesai dibuat.
  const konfirmasiEditTokohRef = useRef(false);
  // Cerita buatan sendiri: judul + konsep/sinopsis ketikan pengguna sendiri,
  // bukan hanya daftar ide dari Gemini.
  const [kataKunciDracin, setKataKunciDracin] = useState('');
  const [judulSendiri, setJudulSendiri] = useState('');
  const [konsepSendiri, setKonsepSendiri] = useState('');
  const [latarSendiri, setLatarSendiri] = useState('');
  // Tokoh buatan sendiri: nama/peran diketik pengguna, sisanya bisa diedit
  // di kartu tokoh seperti tokoh hasil generate.
  const [namaTokohManual, setNamaTokohManual] = useState('');
  const [peranTokohManual, setPeranTokohManual] = useState('');
  const [loadingDracin, setLoadingDracin] = useState(false);
  const [dracinStatus, setDracinStatus] = useState('');
  // Error Langkah 4 ditampilkan inline di dekat tombolnya — banner atas
  // halaman sering di luar layar saat member di Langkah 4 (live 2026-12-23:
  // kegagalan pertama tidak terlihat alasannya).
  const [dracinPromptError, setDracinPromptError] = useState('');
  // Pulihkan episode Dracin terakhir (judul + tokoh + lokasi) supaya
  // "Lanjut Episode Berikutnya" tetap bisa dipakai setelah reload.
  // Key dipertahankan dari halaman lama (arkxHealthDracinBaru) supaya
  // episode yang sedang berjalan tidak hilang saat pindah halaman.
  useEffect(() => {
    try {
      // Form judul/konsep fallback lokal (draft server menyusul dan
      // menang bila lebih baru).
      try {
        const form = JSON.parse(localStorage.getItem(KUNCI_FORM_DRACIN) || 'null');
        if (form && typeof form === 'object') {
          if (typeof form.kataKunci === 'string') setKataKunciDracin(form.kataKunci);
          if (typeof form.judul === 'string') setJudulSendiri(form.judul);
          if (typeof form.konsep === 'string') setKonsepSendiri(form.konsep);
          if (typeof form.latar === 'string') setLatarSendiri(form.latar);
          if (Number.isFinite(Number(form.tersimpanPada))) {
            draftTersimpanPadaRef.current = Math.max(draftTersimpanPadaRef.current, Number(form.tersimpanPada));
          }
        }
      } catch { /* form lokal opsional */ }
      const raw = localStorage.getItem('arkxHealthDracinBaru');
      if (!raw) return;
      const tersimpan = JSON.parse(raw);
      if (Number.isFinite(Number(tersimpan?.tersimpanPada))) {
        draftTersimpanPadaRef.current = Math.max(draftTersimpanPadaRef.current, Number(tersimpan.tersimpanPada));
        setDraftInfoDracin(`Draft lokal tersimpan ${new Date(draftTersimpanPadaRef.current).toLocaleString('id-ID')} — draft yang lebih baru dari batch server tidak akan ditimpa pemulihan server.`);
      }
      if (tersimpan?.cerita && Array.isArray(tersimpan?.tokoh) && tersimpan.tokoh.length) {
        setDracinCerita(tersimpan.cerita);
        setDracinTokoh(tersimpan.tokoh);
        // Sheet + status referensi terpasang dipulihkan: thumbnail tampil
        // lagi di Langkah 5 dan generate memakai sheet cast yang sama.
        const referensiPulih = parseReferensiWajahDracin(localStorage.getItem(KUNCI_REFERENSI_WAJAH_DRACIN), tersimpan.tokoh);
        const referensiState = Object.fromEntries(Object.entries(referensiPulih.images).map(([id, url]) => [id, { url }]));
        dracinReferensiWajahRef.current = referensiState;
        setDracinReferensiWajah(referensiState);
        const sheetPulih = parseSheetLokalDracin(localStorage.getItem(KUNCI_SHEET_DRACIN), tersimpan.tokoh, referensiPulih.images);
        setDracinSheetImages(sheetPulih.images);
        setDracinReferensiNonaktif(sheetPulih.nonaktif);
        // Tulis balik snapshot bersih: data lama tanpa sidik / sidik tak
        // cocok / URL non-https dibuang dari simpanan, bukan dipasang.
        tulisSheetDracin(sheetPulih.images, sheetPulih.nonaktif, tersimpan.tokoh, referensiPulih.images);
        if (Object.keys(sheetPulih.images).length) {
          setDracinSheets((tersimpan.tokoh as DracinTokoh[]).map((t) => ({
            tokoh: t,
            prompt: promptSheetKarakterDracin(t, tersimpan.cerita, Boolean(referensiPulih.images[t.id])),
          })));
        }
        if (Array.isArray(tersimpan?.lokasi)) setDracinLokasi(tersimpan.lokasi);
        if (Number.isFinite(Number(tersimpan?.episode))) setDracinEpisode(Math.max(1, Number(tersimpan.episode)));
        // Prompt yang sudah jadi ikut dipulihkan supaya tidak perlu menulis
        // ulang lewat Gemini (dan lanjut episode punya frame akhir).
        if (tersimpan?.rencana && Array.isArray(tersimpan?.scenes) && tersimpan.scenes.length) {
          setDracinRencana(bersihkanPlaceholderDracin(tersimpan.rencana, tersimpan.tokoh));
          setDracinScenes(bersihkanPlaceholderDracin(tersimpan.scenes, tersimpan.tokoh));
          const rencanaPulih = tersimpan.rencana as DracinRencana;
          const rasioPulih = (() => { try { return localStorage.getItem('arkxHealthDracinRatio'); } catch { return null; } })();
          const rasioFix: '9:16' | '16:9' = rasioPulih === '16:9' ? '16:9' : '9:16';
          setOmniScenes((tersimpan.scenes as DracinScene[]).map((s) => {
            const lokasi = (rencanaPulih.locations || []).find((l) => l.id === s.locationId);
            const dialog = (s.lines || []).map((l) => {
              const pembicara = (tersimpan.tokoh as DracinTokoh[]).find((t) => t.id === l.who);
              return `${pembicara ? pembicara.nama : l.who}: "${gantiPlaceholderTokoh(l.text, tersimpan.tokoh)}"`;
            }).join(' ');
            return {
              scene: s.no,
              role: s.purpose || 'Drama',
              voiceover: dialog,
              visual: gantiPlaceholderTokoh(s.beat, tersimpan.tokoh),
              video_prompt: susunPromptVideoDracinBaru(s, lokasi, tersimpan.tokoh, rasioFix,
                (s.cast || []).filter((id) => sheetPulih.images[id] && !sheetPulih.nonaktif.includes(id))),
            };
          }));
        }
      }
    } catch { /* riwayat rusak = mulai dari nol */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const simpanRiwayatDracin = (
    cerita: DracinCerita,
    tokoh: DracinTokoh[],
    lokasi: DracinLokasi[],
    episode: number,
    rencana: DracinRencana | null = null,
    scenes: DracinScene[] = [],
  ) => {
    try {
      const tersimpanPada = Date.now();
      draftTersimpanPadaRef.current = tersimpanPada;
      localStorage.setItem('arkxHealthDracinBaru', JSON.stringify({ cerita, tokoh, lokasi, episode, rencana, scenes, tersimpanPada }));
      setDraftInfoDracin(`Draft lokal tersimpan ${new Date(tersimpanPada).toLocaleString('id-ID')} — draft yang lebih baru dari batch server tidak akan ditimpa pemulihan server.`);
    } catch { /* penyimpanan lokal opsional */ }
  };

  // === State batch video (dracin-only) ===
  const [omniAspectRatio, setOmniAspectRatio] = useState<'9:16' | '16:9'>(() => {
    try { return localStorage.getItem('arkxHealthDracinRatio') === '16:9' ? '16:9' : '9:16'; } catch { return '9:16'; }
  });
  const durasiPerVideoDracin = 15;
  // Subtitle Indonesia terbakar, default nyala (ciri khas dracin);
  // bisa dimatikan untuk yang mau edit subtitle sendiri.
  const [subtitleDracin, setSubtitleDracin] = useState<boolean>(() => {
    try { return localStorage.getItem('arkxHealthDracinSubtitle') !== '0'; } catch { return true; }
  });
  // Finishing gabungan episode: 1080 tajam sesuai rasio (vertikal
  // 1080×1920, landscape 1920×1080), kompres CRF 19, audio native.
  const dimensiFinishingDracin = omniAspectRatio === '16:9'
    ? { targetWidth: 1920, targetHeight: 1080, crf: 19 }
    : { targetWidth: 1080, targetHeight: 1920, crf: 19 };
  const labelFinishingDracin = `${dimensiFinishingDracin.targetWidth}×${dimensiFinishingDracin.targetHeight}`;
  // Foto karakter referensi (opsional): dikirim sebagai ingredient i2v yang
  // sama ke semua scene agar wajah/pakaian karakter konsisten.
  const [omniKarakterFoto, setOmniKarakterFoto] = useState<File | null>(null);
  // Tokoh pemilik foto referensi: foto hanya ditempel ke scene yang memuat
  // tokoh ini (kosong = semua scene, perilaku lama).
  const [omniKarakterFotoUntuk, setOmniKarakterFotoUntuk] = useState('');
  // Sheet yang sudah jadi OTOMATIS terpasang sebagai referensi tokohnya;
  // daftar ini hanya tokoh yang referensinya dilepas manual oleh member.
  const [dracinReferensiNonaktif, setDracinReferensiNonaktif] = useState<string[]>([]);
  const simpanSheetDracin = (
    images: Record<string, SheetImageDracin>,
    nonaktif: string[],
    tokoh: DracinTokoh[] = dracinTokoh,
  ) => tulisSheetDracin(images, nonaktif, tokoh, petaReferensiWajahDracin());
  const simpanReferensiWajahDracin = (
    referensi: Record<string, { url: string; loading?: boolean; error?: string }>,
    tokoh: DracinTokoh[] = dracinTokohRef.current,
  ) => {
    try {
      const images: Record<string, string> = {};
      const sidik: Record<string, string> = {};
      for (const t of tokoh) {
        const url = referensi[t.id]?.url || '';
        if (urlHttpsDracin(url)) {
          images[t.id] = url;
          // Sidik identitas format lib (parseReferensiWajahDracin).
          sidik[t.id] = [t.id, t.nama, t.penampilanEn, t.outfitEn]
            .map((x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|').replace(/^/, 'v1|');
        }
      }
      if (!Object.keys(images).length) localStorage.removeItem(KUNCI_REFERENSI_WAJAH_DRACIN);
      else localStorage.setItem(KUNCI_REFERENSI_WAJAH_DRACIN, JSON.stringify({ images, sidik }));
    } catch { /* penyimpanan lokal opsional */ }
  };
  // Tulis snapshot sheet persisten setiap sheet/tokoh/nonaktif berubah.
  // Snapshot (bukan gabung): sheet tokoh yang diedit/dihapus/dibuat ulang
  // ikut hilang dari simpanan. Mount sebelum tokoh pulih tidak menulis.
  useEffect(() => {
    if (dracinTokoh.length) {
      simpanSheetDracin(dracinSheetImages, dracinReferensiNonaktif, dracinTokoh);
      simpanReferensiWajahDracin(dracinReferensiWajah, dracinTokoh);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dracinSheetImages, dracinReferensiNonaktif, dracinTokoh, dracinReferensiWajah]);
  // Scene yang sudah valid disimpan antar-tekanan tombol: bila satu scene
  // gagal repair, scene lain yang sudah bagus tidak ditulis ulang dari nol
  // (live Episode 1: 4 kali tekan ulang sebelum berhasil).
  const dracinSceneCacheRef = useRef(new Map<string, DracinScene>());
  const [omniKarakterPreview, setOmniKarakterPreview] = useState('');
  const omniKarakterPreviewRef = useRef('');
  const omniKarakterMediaRef = useRef<{ file: File; dataUri: string } | null>(null);
  const pilihOmniKarakterFoto = (file: File | null) => {
    if (file && !file.type.startsWith('image/')) {
      tampilErrorDracin('Foto karakter harus berupa gambar.', 'fotoKarakter');
      return;
    }
    if (file && file.size > 10 * 1024 * 1024) {
      tampilErrorDracin('Foto karakter maksimal 10MB.', 'fotoKarakter');
      return;
    }
    if (omniKarakterPreviewRef.current) URL.revokeObjectURL(omniKarakterPreviewRef.current);
    omniKarakterPreviewRef.current = file ? URL.createObjectURL(file) : '';
    omniKarakterMediaRef.current = null;
    setOmniKarakterFoto(file);
    setOmniKarakterPreview(omniKarakterPreviewRef.current);
  };
  const [omniScenes, setOmniScenes] = useState<{ scene: number; role: string; voiceover: string; visual: string; video_prompt: string }[]>([]);
  // Info diagnosa: model Gemini mana yang dipakai, berapa lama, atau pesan error aslinya.
  const [aiCallInfo, setAiCallInfo] = useState<GeminiCallInfo | null>(null);

  // ── Draft server lintas perangkat ────────────────────────────────────
  // Judul/konsep/tokoh/rencana/scene + character sheet berbayar
  // tersimpan per user di server; localStorage tetap fallback.
  const bangunDraftDracin = (tersimpanPada: number): DraftDracin => {
    const sheetImages: Record<string, string> = {};
    const sheetSidik: Record<string, string> = {};
    for (const t of dracinTokoh) {
      const img = dracinSheetImages[t.id];
      if (img && urlHttpsDracin(img.url) && img.sidik === sidikSheetDracin(t, urlReferensiWajahDracin(t.id))) {
        sheetImages[t.id] = img.url;
        sheetSidik[t.id] = img.sidik;
      }
    }
    const refImages = petaReferensiWajahDracin();
    const refSidik: Record<string, string> = {};
    for (const t of dracinTokoh) {
      if (refImages[t.id]) {
        refSidik[t.id] = [t.id, t.nama, t.penampilanEn, t.outfitEn]
          .map((x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|').replace(/^/, 'v1|');
      }
    }
    return {
      versi: 1,
      tersimpanPada,
      kataKunci: kataKunciDracin,
      judul: judulSendiri,
      konsep: konsepSendiri,
      latar: latarSendiri,
      cerita: dracinCerita,
      tokoh: dracinTokoh,
      lokasi: dracinLokasi,
      episode: dracinEpisode,
      rencana: dracinRencana,
      scenes: dracinScenes,
      sheets: {
        images: sheetImages,
        nonaktif: dracinReferensiNonaktif.filter((id) => Boolean(sheetImages[id])),
        sidik: sheetSidik,
      },
      referensiWajah: { images: refImages, sidik: refSidik },
      rasio: omniAspectRatio,
      subtitle: subtitleDracin,
    };
  };

  /** Terapkan draft server yang lebih baru dari draft lokal perangkat
   *  ini, lalu tulis balik ke localStorage sebagai fallback offline. */
  const terapkanDraftServerDracin = (draft: DraftDracin) => {
    draftSidikTerakhirRef.current = JSON.stringify({ ...draft, tersimpanPada: 0 });
    draftPernahAdaRef.current = true;
    draftTersimpanPadaRef.current = draft.tersimpanPada;
    setKataKunciDracin(draft.kataKunci || '');
    setJudulSendiri(draft.judul || '');
    setKonsepSendiri(draft.konsep || '');
    setLatarSendiri(draft.latar || '');
    const cerita = (draft.cerita && typeof draft.cerita === 'object')
      ? draft.cerita as DracinCerita : null;
    const tokoh = (Array.isArray(draft.tokoh) ? draft.tokoh : []) as DracinTokoh[];
    const lokasi = (Array.isArray(draft.lokasi) ? draft.lokasi : []) as DracinLokasi[];
    const rencana = (draft.rencana && typeof draft.rencana === 'object')
      ? draft.rencana as DracinRencana : null;
    const scenes = (Array.isArray(draft.scenes) ? draft.scenes : []) as DracinScene[];
    setDracinCerita(cerita);
    setDracinTokoh(tokoh);
    setDracinLokasi(lokasi);
    setDracinEpisode(Math.max(1, Number(draft.episode) || 1));
    setOmniAspectRatio(draft.rasio === '16:9' ? '16:9' : '9:16');
    setSubtitleDracin(draft.subtitle !== false);
    const referensiPulih = parseReferensiWajahDracin(JSON.stringify(draft.referensiWajah || {}), tokoh);
    const referensiState = Object.fromEntries(Object.entries(referensiPulih.images).map(([id, url]) => [id, { url }]));
    dracinReferensiWajahRef.current = referensiState;
    setDracinReferensiWajah(referensiState);
    const sheetPulih = parseSheetLokalDracin(JSON.stringify(draft.sheets || {}), tokoh, referensiPulih.images);
    setDracinSheetImages(sheetPulih.images);
    setDracinReferensiNonaktif(sheetPulih.nonaktif);
    setDracinSheets(cerita && Object.keys(sheetPulih.images).length
      ? tokoh.filter((t) => sheetPulih.images[t.id]).map((t) => ({
        tokoh: t,
        prompt: promptSheetKarakterDracin(t, cerita, Boolean(referensiPulih.images[t.id])),
      }))
      : []);
    if (rencana && scenes.length && tokoh.length) {
      const rencanaBersih = bersihkanPlaceholderDracin(rencana, tokoh);
      const scenesBersih = bersihkanPlaceholderDracin(scenes, tokoh);
      setDracinRencana(rencanaBersih);
      setDracinScenes(scenesBersih);
      setOmniScenes(scenesBersih.map((s) => {
        const lok = (rencanaBersih.locations || []).find((l) => l.id === s.locationId);
        const dialog = (s.lines || []).map((l) => {
          const pembicara = tokoh.find((t) => t.id === l.who);
          return `${pembicara ? pembicara.nama : l.who}: "${gantiPlaceholderTokoh(l.text, tokoh)}"`;
        }).join(' ');
        return {
          scene: s.no,
          role: s.purpose || 'Drama',
          voiceover: dialog,
          visual: gantiPlaceholderTokoh(s.beat, tokoh),
          video_prompt: susunPromptVideoDracinBaru(s, lok, tokoh, draft.rasio === '16:9' ? '16:9' : '9:16',
            (s.cast || []).filter((id) => sheetPulih.images[id] && !sheetPulih.nonaktif.includes(id))),
        };
      }));
    } else {
      setDracinRencana(null);
      setDracinScenes([]);
      setOmniScenes([]);
    }
    try {
      localStorage.setItem(KUNCI_FORM_DRACIN, JSON.stringify({
        kataKunci: draft.kataKunci, judul: draft.judul, konsep: draft.konsep,
        latar: draft.latar, tersimpanPada: draft.tersimpanPada,
      }));
      if (cerita && tokoh.length) {
        localStorage.setItem('arkxHealthDracinBaru', JSON.stringify({
          cerita, tokoh, lokasi, episode: draft.episode,
          rencana, scenes, tersimpanPada: draft.tersimpanPada,
        }));
      }
      localStorage.setItem('arkxHealthDracinRatio', draft.rasio === '16:9' ? '16:9' : '9:16');
      localStorage.setItem('arkxHealthDracinSubtitle', draft.subtitle !== false ? '1' : '0');
    } catch { /* fallback lokal opsional */ }
    tulisSheetDracin(sheetPulih.images, sheetPulih.nonaktif, tokoh, referensiPulih.images);
    setDraftInfoDracin(`Draft dimuat dari server (${new Date(draft.tersimpanPada).toLocaleString('id-ID')}) — bisa dilanjut dari perangkat lain, termasuk character sheet yang sudah dibuat.`);
  };

  // Muat draft server sekali per user sesudah login. Server menang
  // hanya bila lebih baru; draft lokal yang lebih baru didorong naik
  // (migrasi draft lama perangkat ini ke server).
  useEffect(() => {
    if (!authToken || !authUser?.id) return;
    if (draftServerUntukUserRef.current === authUser.id) return;
    // Ganti akun di sesi yang sama: matikan simpan-server sampai draft
    // user baru termuat, supaya form user lama tidak tersimpan ke
    // draft user baru.
    setDraftServerDimuat(false);
    draftServerUntukUserRef.current = authUser.id;
    void (async () => {
      try {
        const { draft, gagal } = await ambilDraftDracinServer();
        if (gagal) {
          // Server tidak menjawab: jangan aktifkan simpan-server sesi
          // ini (keadaan lokal lama bisa menimpa draft server yang
          // lebih baru). Draft lokal tetap bekerja sebagai fallback.
          setDraftInfoDracin('Draft server belum bisa dimuat — draft lokal perangkat ini tetap tersimpan dan bisa dipakai.');
          return;
        }
        setDraftServerDimuat(true);
        const pilihan = pilihDraftDracin(draftTersimpanPadaRef.current, draft);
        if (draft && pilihan === 'server') {
          terapkanDraftServerDracin(draft);
        } else if (pilihan === 'lokal') {
          draftPernahAdaRef.current = true;
          // Dorong draft lokal lama ke server lewat efek simpan di
          // bawah (sidik dikosongkan supaya tidak dianggap sudah sama).
          draftSidikTerakhirRef.current = '';
          setDraftInfoDracin('Draft lokal perangkat ini lebih baru — disimpan ke server supaya bisa dilanjut dari perangkat lain.');
        }
      } finally {
        draftServerSiapRef.current?.selesai();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, authUser?.id]);

  // Simpan perubahan draft ke server (debounce 1,5 detik) + fallback
  // lokal. Admin = member: jalur yang sama persis.
  useEffect(() => {
    if (!draftServerDimuat) return;
    if (!authUser?.id || draftServerUntukUserRef.current !== authUser.id) return;
    const timer = window.setTimeout(() => {
      const draft = bangunDraftDracin(Date.now());
      try {
        localStorage.setItem(KUNCI_FORM_DRACIN, JSON.stringify({
          kataKunci: draft.kataKunci, judul: draft.judul, konsep: draft.konsep,
          latar: draft.latar, tersimpanPada: draft.tersimpanPada,
        }));
      } catch { /* fallback lokal opsional */ }
      const sidik = JSON.stringify({ ...draft, tersimpanPada: 0 });
      if (sidik === draftSidikTerakhirRef.current) return;
      if (draftDracinKosong(draft)) {
        // Semua dikosongkan pengguna: hapus draft server juga, jangan
        // sampai draft lama hidup lagi di perangkat lain.
        if (draftPernahAdaRef.current) {
          draftPernahAdaRef.current = false;
          draftSidikTerakhirRef.current = sidik;
          void hapusDraftDracinServer();
        }
        return;
      }
      draftSidikTerakhirRef.current = sidik;
      void simpanDraftDracinServer(draft).then((hasil) => {
        if (hasil.ok) {
          draftPernahAdaRef.current = true;
          draftTersimpanPadaRef.current = hasil.draft.tersimpanPada;
          setDraftInfoDracin(`Draft tersimpan di server ${new Date(hasil.draft.tersimpanPada).toLocaleTimeString('id-ID')} — bisa dilanjut dari perangkat lain.`);
        } else if (hasil.ok === false && hasil.konflik && hasil.draftServer) {
          terapkanDraftServerDracin(hasil.draftServer);
        }
        // Gagal jaringan: draft lokal tetap ada; perubahan berikutnya
        // mencoba simpan lagi.
      });
    }, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftServerDimuat,
    kataKunciDracin, judulSendiri, konsepSendiri, latarSendiri,
    dracinCerita, dracinTokoh, dracinLokasi, dracinEpisode,
    dracinRencana, dracinScenes, dracinSheetImages,
    dracinReferensiNonaktif, dracinReferensiWajah,
    omniAspectRatio, subtitleDracin,
  ]);
  const [omniConfirmOpen, setOmniConfirmOpen] = useState(false);
  const omniConfirmOpenRef = useRef(false);
  useEffect(() => { omniConfirmOpenRef.current = omniConfirmOpen; }, [omniConfirmOpen]);
  const [omniBatch, setOmniBatch] = useState<DracinBatchScene[]>([]);
  const [loadingOmniBatch, setLoadingOmniBatch] = useState(false);
  const [mergingBatch, setMergingBatch] = useState(false);
  // true hanya selama gabungan dibuat lokal (ffmpeg di perangkat ini):
  // teks progres/simpan harus beda dari batch server (tab jangan ditutup,
  // hasil lokal tidak tersimpan di server).
  const [mergeLokalBerjalan, setMergeLokalBerjalan] = useState(false);
  const [omniBatchStatus, setOmniBatchStatus] = useState('');
  // lengkap=false = gabungan sebagian (<6 scene): episode BELUM selesai,
  // tombol Lanjut Part tidak boleh tampil sebagai selesai penuh.
  // sumber: 'server' = tersimpan di server (bisa diunduh lagi setelah
  // reload); 'lokal' = blob di perangkat ini saja, wajib diunduh sekarang.
  const [omniMerged, setOmniMerged] = useState<{ url: string; scenes: number; lengkap: boolean; sumber: 'server' | 'lokal'; perluVerifikasi?: boolean } | null>(null);
  const dracinBatchIdRef = useRef<number | null>(null);
  // Kunci idempotensi submit episode: sama untuk percobaan yang sama
  // (double-click/retry/respons hilang), baru setelah batch berhasil.
  const dracinClientBatchIdRef = useRef<string>('');
  // Semua fetch batch server WAJIB bertimeout: satu request status
  // yang menggantung pernah membekukan panel Affiliate selamanya
  // (guard poll tidak pernah lepas). Pola sama dicegah di sini.
  const fetchBatchDracin = (url: string, init: RequestInit = {}, timeoutMs = 30_000) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const dracinPollJalanRef = useRef(false);
  const dracinPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Lupakan batch episode lama saat cerita/tokoh/episode direset, supaya
   *  reload tidak menghidupkan gabungan+Lanjut milik episode sebelumnya.
   *  BUKAN dipanggil saat merge selesai — batchId harus bertahan supaya
   *  tombol Lanjut pulih setelah reload. */
  const lupakanBatchDracin = () => {
    dracinBatchIdRef.current = null;
    if (dracinPollRef.current) clearInterval(dracinPollRef.current);
    dracinPollRef.current = null;
    try { localStorage.removeItem('arkx-dracin.batchId'); } catch { /* opsional */ }
  };
  const mergedVideoUrlRef = useRef('');
  const omniBatchObjectUrlsRef = useRef(new Set<string>());
  const lupakanObjectUrlBatch = (url?: string) => {
    if (!url || !omniBatchObjectUrlsRef.current.has(url)) return;
    URL.revokeObjectURL(url);
    omniBatchObjectUrlsRef.current.delete(url);
  };
  const clearOmniMerged = () => {
    if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
    mergedVideoUrlRef.current = '';
    setOmniMerged(null);
  };
  useEffect(() => () => {
    if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
  }, []);

  // ============================================================================
  // DRACIN — skema Gemini + handler 5 langkah (struktur BBU)
  // ============================================================================
  const SKEMA_IDE_DRACIN = {
    type: Type.OBJECT,
    properties: {
      stories: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            trope: { type: Type.STRING },
            hook: { type: Type.STRING },
            janji_emosi: { type: Type.STRING },
            genre: { type: Type.STRING },
            setting_en: { type: Type.STRING },
            synopsis: { type: Type.STRING },
          },
          required: ['title', 'trope', 'hook', 'janji_emosi', 'genre', 'setting_en', 'synopsis'],
        },
      },
    },
    required: ['stories'],
  };
  const SKEMA_JUDUL_DRACIN = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      trope: { type: Type.STRING },
      hook: { type: Type.STRING },
      janji_emosi: { type: Type.STRING },
      genre: { type: Type.STRING },
      setting_en: { type: Type.STRING },
      synopsis: { type: Type.STRING },
    },
    required: ['title', 'trope', 'hook', 'janji_emosi', 'genre', 'setting_en', 'synopsis'],
  };
  const SKEMA_TOKOH_DRACIN = {
    type: Type.OBJECT,
    properties: {
      characters: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            nama: { type: Type.STRING },
            peran: { type: Type.STRING },
            umur: { type: Type.NUMBER },
            sifat: { type: Type.ARRAY, items: { type: Type.STRING } },
            penampilan_en: { type: Type.STRING },
            outfit_en: { type: Type.STRING },
          },
          required: ['nama', 'peran', 'umur', 'sifat', 'penampilan_en', 'outfit_en'],
        },
      },
    },
    required: ['characters'],
  };
  const SKEMA_RENCANA_DRACIN = {
    type: Type.OBJECT,
    properties: {
      logline: { type: Type.STRING },
      premis_trope: { type: Type.STRING },
      luka_tokoh: { type: Type.STRING },
      rahasia: { type: Type.STRING },
      lapisan_rahasia: { type: Type.STRING },
      musuh_dekat: { type: Type.STRING },
      acara_tenggat: { type: Type.STRING },
      janji_cerita: { type: Type.STRING },
      penghinaan: { type: Type.STRING },
      taruhan: { type: Type.STRING },
      cliffhanger_akhir: { type: Type.STRING },
      pertanyaan_inti: { type: Type.STRING },
      kebenaran_tersembunyi: { type: Type.STRING },
      janji_hook: { type: Type.STRING },
      setup_payoff: { type: Type.STRING },
      payoff: { type: Type.STRING },
      locations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            name: { type: Type.STRING },
            description_en: { type: Type.STRING },
          },
          required: ['id', 'name', 'description_en'],
        },
      },
      scenes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            no: { type: Type.NUMBER },
            location_id: { type: Type.STRING },
            cast: { type: Type.ARRAY, items: { type: Type.STRING } },
            beat: { type: Type.STRING },
            purpose: { type: Type.STRING },
            emosi: { type: Type.STRING },
            aksi: { type: Type.STRING },
            turn: { type: Type.STRING },
            masuk: { type: Type.STRING },
            perkenalan: { type: Type.STRING },
            petunjuk_rahasia: { type: Type.STRING },
            info_baru: { type: Type.STRING },
            pemicu_visual: { type: Type.STRING },
            perubahan: { type: Type.STRING },
            keluar: { type: Type.STRING },
          },
          required: ['no', 'location_id', 'cast', 'beat', 'purpose', 'emosi', 'aksi', 'turn', 'masuk', 'info_baru', 'pemicu_visual', 'perubahan', 'keluar'],
        },
      },
    },
    required: ['logline', 'premis_trope', 'luka_tokoh', 'rahasia', 'lapisan_rahasia', 'musuh_dekat', 'acara_tenggat', 'janji_cerita', 'penghinaan', 'taruhan', 'cliffhanger_akhir', 'pertanyaan_inti', 'kebenaran_tersembunyi', 'janji_hook', 'setup_payoff', 'payoff', 'locations', 'scenes'],
  };
  const SKEMA_SCENE_DRACIN = {
    type: Type.OBJECT,
    properties: {
      scenes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            no: { type: Type.NUMBER },
            shot_en: { type: Type.STRING },
            blocking_en: { type: Type.STRING },
            beats: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  en: { type: Type.STRING },
                },
                required: ['start', 'end', 'en'],
              },
            },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  who: { type: Type.STRING },
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                  delivery_en: { type: Type.STRING },
                },
                required: ['who', 'start', 'end', 'text'],
              },
            },
            emosi: { type: Type.STRING },
            aksi: { type: Type.STRING },
            turn: { type: Type.STRING },
            pemicu_visual: { type: Type.STRING },
            perubahan: { type: Type.STRING },
            narasi: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                },
                required: ['start', 'end', 'text'],
              },
            },
            end_state_en: { type: Type.STRING },
          },
          required: ['no', 'shot_en', 'blocking_en', 'beats', 'lines', 'emosi', 'aksi', 'turn', 'pemicu_visual', 'perubahan', 'narasi', 'end_state_en'],
        },
      },
    },
    required: ['scenes'],
  };

  const cekKunciDracin = (area: AreaErrorDracin): boolean => {
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      tampilErrorDracin('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.', area);
      return false;
    }
    return true;
  };

  const buatIdeCeritaDracin = async () => {
    if (loadingDracin) return;
    setAppError('');
    if (!cekKunciDracin('ide')) return;
    setLoadingDracin(true);
    // Satu judul/ide yang diketik pengguna menjadi titik berangkat rekomendasi.
    const seedJudul = judulSendiri.trim();
    const seedKonsep = konsepSendiri.trim();
    const seed = kataKunciDracin.trim() || seedJudul || seedKonsep
      ? { kataKunci: kataKunciDracin.trim(), judul: seedJudul, konsep: seedKonsep, latar: latarSendiri.trim() }
      : undefined;
    setDracinStatus(seed ? 'Mencarikan 10 judul teratas dari kata kunci Anda…' : 'Menulis 10 judul teratas…');
    try {
      const parsed = await callGeminiAPI(promptIdeCeritaDracin(seed), 'Kamu penulis judul drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema.', SKEMA_IDE_DRACIN);
      let daftar: DracinCerita[] = (Array.isArray(parsed?.stories) ? parsed.stories : [])
        .map((s: any) => ({
          judul: String(s?.title || ''),
          trope: String(s?.trope || ''),
          hook: String(s?.hook || ''),
          janjiEmosi: String(s?.janji_emosi || ''),
          kataKunci: kataKunciDracin.trim(),
          genre: String(s?.genre || ''),
          settingEn: String(s?.setting_en || ''),
          sinopsis: String(s?.synopsis || ''),
        }))
        .filter((s) => s.judul && s.sinopsis)
        .filter((s, i, arr) => arr.findIndex((x) => x.judul.toLowerCase() === s.judul.toLowerCase()) === i)
        .slice(0, 10);
      if (seed?.judul && seed?.konsep) {
        // Ide persis milik pengguna selalu ikut jadi pilihan pertama,
        // diikuti rekomendasi variasinya (total tetap 10).
        const milikSaya: DracinCerita = {
          judul: seed.judul,
          genre: 'Konsep sendiri',
          settingEn: seed.latar || 'modern-day Indonesia, present day',
          sinopsis: seed.konsep,
        };
        daftar = [milikSaya, ...daftar.filter((s) => !(s.judul === milikSaya.judul && s.sinopsis === milikSaya.sinopsis))].slice(0, 10);
      }
      if (daftar.length < 10) throw new Error(`Gemini hanya mengembalikan ${daftar.length} judul unik dari 10 yang diminta. Coba lagi.`);
      setDracinCeritas(daftar);
    } catch (e) {
      handleApiError(e, 'Gagal membuat ide cerita Dracin.', 'ide');
    } finally {
      setLoadingDracin(false);
      setDracinStatus('');
    }
  };

  /** Bersihkan sheet + status nonaktif tokoh tertentu (identitas berubah,
   *  dihapus, atau id dipakai tokoh baru). Snapshot persisten ikut bersih
   *  lewat effect simpanSheetDracin. */
  const bersihkanSheetTokohDracin = (ids: string[]) => {
    if (!ids.length) return;
    setDracinSheetImages((prev) => {
      const berikut = { ...prev };
      ids.forEach((id) => { delete berikut[id]; });
      return berikut;
    });
    setDracinReferensiNonaktif((prev) => prev.filter((id) => !ids.includes(id)));
  };

  /** Bersihkan foto wajah referensi tokoh tertentu (identitas berubah,
   *  dihapus, id dipakai tokoh baru) + sheet-nya: sheet dibuat dari wajah
   *  referensi lama tidak boleh terpasang ke tokoh/referensi baru. */
  const bersihkanReferensiWajahTokohDracin = (ids: string[]) => {
    if (!ids.length) return;
    setDracinReferensiWajah((prev) => {
      const berikut = { ...prev };
      ids.forEach((id) => { delete berikut[id]; });
      dracinReferensiWajahRef.current = berikut;
      return berikut;
    });
    bersihkanSheetTokohDracin(ids);
  };

  /** Upload/ganti foto wajah referensi satu tokoh. Diunggah langsung ke
   *  CDN (URL https persisten) sebelum generate sheet; ganti/hapus foto
   *  membatalkan sheet lama tokoh itu. Upload gratis, harga sheet tetap. */
  const pilihReferensiWajahDracin = async (tokoh: DracinTokoh, file: File | null) => {
    if (!file) {
      bersihkanReferensiWajahTokohDracin([tokoh.id]);
      setDracinSheets([]);
      return;
    }
    if (!file.type.startsWith('image/')) {
      const pesan = `Foto wajah ${tokoh.nama} harus berupa gambar.`;
      tampilErrorDracin(pesan, 'sheet');
      setDracinReferensiWajah((prev) => ({ ...prev, [tokoh.id]: { url: prev[tokoh.id]?.url || '', error: pesan } }));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      const pesan = `Foto wajah ${tokoh.nama} maksimal 10MB.`;
      tampilErrorDracin(pesan, 'sheet');
      setDracinReferensiWajah((prev) => ({ ...prev, [tokoh.id]: { url: prev[tokoh.id]?.url || '', error: pesan } }));
      return;
    }
    setAppError('');
    setDracinReferensiWajah((prev) => ({ ...prev, [tokoh.id]: { url: prev[tokoh.id]?.url || '', loading: true } }));
    try {
      const up = await uploadBlobToCdn(file, file.name);
      if (!up.ok || !up.url || !urlHttpsDracin(up.url)) {
        throw new Error(up.error || 'Foto wajah terunggah tetapi URL-nya bukan https, jadi belum bisa dipakai referensi. Coba unggah lagi.');
      }
      // Tokoh berubah selagi unggah: jangan pasang ke identitas baru.
      const tokohKini = dracinTokohRef.current.find((t) => t.id === tokoh.id);
      if (!tokohKini || sidikTokohDracin(tokohKini) !== sidikTokohDracin(tokoh)) {
        setDracinReferensiWajah((prev) => ({ ...prev, [tokoh.id]: { url: '', error: `Tokoh ${tokoh.nama} berubah selagi foto diunggah, jadi foto itu tidak dipasang.` } }));
        return;
      }
      setDracinReferensiWajah((prev) => {
        const berikut = { ...prev, [tokoh.id]: { url: up.url as string } };
        dracinReferensiWajahRef.current = berikut;
        return berikut;
      });
      // Referensi baru = sheet lama tidak berlaku lagi.
      bersihkanSheetTokohDracin([tokoh.id]);
      setDracinSheets([]);
    } catch (e: any) {
      setDracinReferensiWajah((prev) => ({ ...prev, [tokoh.id]: { url: prev[tokoh.id]?.url || '', error: String(e?.message || 'Foto wajah gagal diunggah.') } }));
    }
  };

  const pilihCeritaDracin = (cerita: DracinCerita) => {
    setDracinCerita(cerita);
    setDracinTokoh([]);
    setDracinLokasi([]);
    setDracinRencana(null);
    setDracinScenes([]);
    setDracinSheets([]);
    setDracinSheetImages({});
    setDracinReferensiNonaktif([]);
    setDracinReferensiWajah({});
    dracinReferensiWajahRef.current = {};
    try { localStorage.removeItem(KUNCI_SHEET_DRACIN); localStorage.removeItem(KUNCI_REFERENSI_WAJAH_DRACIN); } catch { /* opsional */ }
    setDracinEpisode(1);
    setOmniScenes([]);
    setOmniBatch([]);
    setOmniBatchStatus('');
    setOmniKarakterFotoUntuk('');
    clearOmniMerged();
    lupakanBatchDracin();
    draftTersimpanPadaRef.current = 0; setDraftInfoDracin(''); setPemulihanServerDracin(null); konfirmasiEditTokohRef.current = false;
    try { localStorage.removeItem('arkxHealthDracinBaru'); } catch { /* opsional */ }
  };

  // Pakai judul + konsep ketikan sendiri sebagai cerita terpilih.
  const pakaiKonsepSendiriDracin = () => {
    const judul = judulSendiri.trim();
    const sinopsis = konsepSendiri.trim();
    if (!judul || !sinopsis) {
      tampilErrorDracin('Isi judul dan konsep/sinopsis versi Indonesia dulu, baru pakai konsepnya.', 'ceritaSendiri');
      return;
    }
    setAppError('');
    pilihCeritaDracin({
      judul,
      genre: 'Konsep sendiri',
      settingEn: latarSendiri.trim() || 'modern-day Indonesia, present day',
      sinopsis,
    });
  };

  // Judul otomatis dari Gemini: satu pasang judul (Cina + Indonesia) yang
  // mengisi form cerita sendiri — benihnya konsep/latar/judul yang sedang
  // diketik pengguna bila ada. Hasilnya tetap bisa diedit sebelum dipakai;
  // sinopsis hanya mengisi konsep bila kosong (ketikan sendiri tidak ditimpa).
  const buatJudulOtomatisDracin = async () => {
    if (loadingDracin) return;
    setAppError('');
    if (!cekKunciDracin('ceritaSendiri')) return;
    setLoadingDracin(true);
    setDracinStatus('Membuat judul otomatis dari Gemini…');
    try {
      const parsed = await callGeminiAPI(
        promptJudulOtomatisDracin({
          kataKunci: kataKunciDracin.trim(),
          judul: judulSendiri.trim(),
          konsep: konsepSendiri.trim(),
          latar: latarSendiri.trim(),
        }),
        'Kamu penulis judul drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema.',
        SKEMA_JUDUL_DRACIN,
      );
      const judul = String(parsed?.title || '').trim();
      if (!judul) throw new Error('Gemini tidak mengembalikan judul. Coba lagi.');
      setJudulSendiri(judul);
      const sinopsis = String(parsed?.synopsis || '').trim();
      if (sinopsis && !konsepSendiri.trim()) setKonsepSendiri(sinopsis);
      const setting = String(parsed?.setting_en || '').trim();
      if (setting && !latarSendiri.trim()) setLatarSendiri(setting);
    } catch (e) {
      handleApiError(e, 'Gagal membuat judul otomatis Dracin.', 'ceritaSendiri');
    } finally {
      setLoadingDracin(false);
      setDracinStatus('');
    }
  };

  // Tambah tokoh ketikan sendiri (maks 3). Penampilan/outfit awal dibuat
  // generik sesuai setting cerita dan bisa diedit langsung di kartu tokoh.
  const tambahTokohManualDracin = () => {
    if (!dracinCerita || loadingDracin) return;
    const nama = namaTokohManual.trim();
    if (!nama) {
      tampilErrorDracin('Isi nama tokoh dulu untuk menambah tokoh sendiri.', 'tokohManual');
      return;
    }
    if (dracinTokoh.length >= 3) {
      tampilErrorDracin('Maksimal 3 tokoh. Hapus satu tokoh dulu bila ingin menambah yang lain.', 'tokohManual');
      return;
    }
    if (!pastikanEditTokohDracin('Menambah tokoh')) return;
    const terpakai = new Set(dracinTokoh.map((t) => t.id));
    const id = (['c1', 'c2', 'c3'] as const).find((x) => !terpakai.has(x));
    if (!id) return;
    setAppError('');
    const peran = peranTokohManual.trim() || 'Tokoh utama';
    const tokohBaru: DracinTokoh = {
      id,
      nama,
      peran,
      umur: 25,
      sifat: [],
      penampilanEn: `A person named ${nama} (${peran}) with a natural appearance fitting the story setting: ${dracinCerita.settingEn || 'present day'}. Distinct hairstyle and facial features; refine the details in the character card.`,
      outfitEn: `Everyday clothing fitting the story setting: ${dracinCerita.settingEn || 'present day'}, visually distinct outfit colors from the other characters.`,
    };
    const diperbarui = [...dracinTokoh, tokohBaru].sort((a, b) => a.id.localeCompare(b.id));
    bersihkanReferensiWajahTokohDracin([id]);
    lupakanBatchDracin();
    setDracinTokoh(diperbarui);
    setDracinRencana(null);
    setDracinScenes([]);
    setDracinSheets([]);
    setOmniScenes([]);
    setOmniBatch([]);
    clearOmniMerged();
    if (!omniKarakterFotoUntuk) setOmniKarakterFotoUntuk(id);
    simpanRiwayatDracin(dracinCerita, diperbarui, dracinLokasi, dracinEpisode, null, []);
    setNamaTokohManual('');
    setPeranTokohManual('');
  };

  /** Scene yang sudah jadi akan terhapus bila tokoh diubah/dihapus/ditambah:
   *  minta konfirmasi dulu (sekali per rangkaian edit), batal = tidak ada
   *  perubahan apa pun. */
  const pastikanEditTokohDracin = (aksi: string): boolean => {
    if (!dracinScenes.length || konfirmasiEditTokohRef.current) return true;
    const ok = window.confirm(`${aksi} akan menghapus ${dracinScenes.length} scene Episode ${dracinEpisode} yang sudah dibuat (rencana & prompt ikut terhapus dan harus dibuat ulang lewat Gemini). Lanjutkan?`);
    if (ok) konfirmasiEditTokohRef.current = true;
    return ok;
  };

  const hapusTokohDracin = (id: string) => {
    if (loadingDracin) return;
    if (!pastikanEditTokohDracin('Menghapus tokoh ini')) return;
    const tersisa = dracinTokoh.filter((t) => t.id !== id);
    bersihkanReferensiWajahTokohDracin([id]);
    lupakanBatchDracin();
    setDracinTokoh(tersisa);
    setDracinRencana(null);
    setDracinScenes([]);
    setDracinSheets([]);
    setOmniScenes([]);
    setOmniBatch([]);
    clearOmniMerged();
    if (omniKarakterFotoUntuk === id) setOmniKarakterFotoUntuk(tersisa[0]?.id || '');
    if (dracinCerita) simpanRiwayatDracin(dracinCerita, tersisa, dracinLokasi, dracinEpisode, null, []);
  };

  const buatTokohDracin = async () => {
    if (!dracinCerita || loadingDracin) return;
    setAppError('');
    if (!cekKunciDracin('tokoh')) return;
    setLoadingDracin(true);
    setDracinStatus('Menyusun karakter…');
    try {
      const parsed = await callGeminiAPI(promptTokohDracin(dracinCerita), 'Kamu casting director drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema.', SKEMA_TOKOH_DRACIN);
      const daftar: DracinTokoh[] = (Array.isArray(parsed?.characters) ? parsed.characters : [])
        .slice(0, 3)
        .map((c: any, i: number) => ({
          id: (`c${i + 1}`) as DracinTokoh['id'],
          nama: String(c?.nama || ''),
          peran: String(c?.peran || ''),
          umur: Number(c?.umur) || 0,
          sifat: Array.isArray(c?.sifat) ? c.sifat.map((s: any) => String(s)) : [],
          penampilanEn: String(c?.penampilan_en || ''),
          outfitEn: String(c?.outfit_en || ''),
        }))
        .filter((t) => t.nama && t.penampilanEn);
      if (daftar.length < 2) throw new Error('Gemini tidak mengembalikan cukup karakter. Coba lagi.');
      setDracinTokoh(daftar);
      setDracinRencana(null);
      setDracinScenes([]);
      setDracinSheets([]);
      // Karakter dibuat ulang = identitas baru: sheet lama (walau id sama)
      // dan status nonaktifnya dibuang dari state + simpanan lokal.
      setDracinSheetImages({});
      setDracinReferensiNonaktif([]);
      setDracinReferensiWajah({});
      dracinReferensiWajahRef.current = {};
      try { localStorage.removeItem(KUNCI_SHEET_DRACIN); localStorage.removeItem(KUNCI_REFERENSI_WAJAH_DRACIN); } catch { /* opsional */ }
      lupakanBatchDracin();
      setOmniScenes([]);
      setOmniBatch([]);
      setOmniKarakterFotoUntuk(daftar[0]?.id || '');
      clearOmniMerged();
      simpanRiwayatDracin(dracinCerita, daftar, [], dracinEpisode, null, []);
    } catch (e) {
      handleApiError(e, 'Gagal membuat karakter Dracin.', 'tokoh');
    } finally {
      setLoadingDracin(false);
      setDracinStatus('');
    }
  };

  // Edit karakter manual: rencana & scene yang sudah dibuat tidak berlaku
  // lagi (tokoh berubah), jadi ikut direset supaya tidak ada prompt basi.
  const ubahTokohDracin = (id: string, patch: Partial<DracinTokoh>) => {
    if (!pastikanEditTokohDracin('Mengedit tokoh')) return;
    const lama = dracinTokoh.find((t) => t.id === id);
    const identitasBerubah = Boolean(lama) && (
      (patch.nama !== undefined && patch.nama !== lama!.nama)
      || (patch.penampilanEn !== undefined && patch.penampilanEn !== lama!.penampilanEn)
      || (patch.outfitEn !== undefined && patch.outfitEn !== lama!.outfitEn)
    );
    if (identitasBerubah) bersihkanReferensiWajahTokohDracin([id]);
    lupakanBatchDracin();
    const diperbarui = dracinTokoh.map((t) => (t.id === id ? { ...t, ...patch } : t));
    setDracinTokoh(diperbarui);
    setDracinRencana(null);
    setDracinScenes([]);
    setDracinSheets([]);
    setOmniScenes([]);
    setOmniBatch([]);
    clearOmniMerged();
    if (dracinCerita) simpanRiwayatDracin(dracinCerita, diperbarui, dracinLokasi, dracinEpisode, null, []);
  };

  const buatSheetDracin = () => {
    if (!dracinCerita || !dracinTokoh.length) return;
    setDracinSheets(dracinTokoh.map((t) => ({ tokoh: t, prompt: promptSheetKarakterDracin(t, dracinCerita, Boolean(urlReferensiWajahDracin(t.id))) })));
  };

  /** Generate character sheet langsung. Saldo ARKX Nxbot dipotong seperti
   *  gambar biasa; gagal otomatis direfund tiketnya. */
  const buatGambarSheetDracin = async (tokoh: DracinTokoh, prompt: string) => {
    if (!authToken) { tampilErrorDracin('Login dulu untuk membuat character sheet.', 'sheet'); return; }
    const admin = authUser?.role === 'admin';
    const urlReferensiAwal = urlReferensiWajahDracin(tokoh.id);
    const sidikAwal = sidikSheetDracin(tokoh, urlReferensiAwal);
    // Prompt dibangun ulang dari referensi TERKINI (prompt di kartu bisa
    // basi bila foto baru diunggah setelah prompt sheet dibuat).
    const promptFinal = dracinCerita
      ? promptSheetKarakterDracin(tokoh, dracinCerita, Boolean(urlReferensiAwal))
      : prompt;
    const mulaiSheet = Date.now();
    const setTahap = (tahap: string) => setDracinSheetImages((prev) => ({
      ...prev,
      [tokoh.id]: { ...prev[tokoh.id], url: prev[tokoh.id]?.url || '', loading: true, tahap: `${tahap} · ${Math.round((Date.now() - mulaiSheet) / 1000)} detik` },
    }));
    setTahap('Memeriksa saldo');
    // Harga jujur: cek saldo total dulu, blokir sebelum potong bila kurang.
    const masalahSaldo = await cekSaldoDracin(1, 'img', `character sheet ${tokoh.nama}`);
    if (masalahSaldo) {
      tampilErrorDracin(masalahSaldo, 'sheet');
      setDracinSheetImages((prev) => ({
        ...prev,
        [tokoh.id]: { ...prev[tokoh.id], url: prev[tokoh.id]?.url || '', loading: false, error: masalahSaldo },
      }));
      return;
    }
    setTahap('Mengirim sheet');
    const detakSheet = setInterval(() => {
      setDracinSheetImages((prev) => {
        const kini = prev[tokoh.id];
        if (!kini?.loading) return prev;
        const dasar = (kini.tahap || 'Membuat sheet').replace(/ · \d+ detik$/, '');
        return { ...prev, [tokoh.id]: { ...kini, tahap: `${dasar} · ${Math.round((Date.now() - mulaiSheet) / 1000)} detik` } };
      });
    }, 1000);
    let tiket: number | null = null;
    try {
      if (!admin) {
        const potong = await chargeNexabotWallet(authToken, 'img');
        tiket = potong.usageId ?? null;
      }
      // Jalur job ASYNC mode img (submit → poll → download) model GPT
      // Image 2 (DRACIN_MODEL_SHEET; arahan Citra: jangan Nano Banana),
      // sama seperti text-to-image EditImage yang terbukti. Jalur sinkron
      // /api/v1/image kena HTTP 524 Cloudflare (~100 detik) — live
      // 2026-12-23 sheet putus >2 menit & retry 37 detik tanpa hasil.
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth) => {
          setTahap('Mengirim sheet');
          const submitted = await submitNexabot(
            {
              mode: 'img', prompt: promptFinal, model: DRACIN_MODEL_SHEET, aspect: 2,
              // Foto wajah referensi member: dikirim di semua field yang
              // diteruskan relay mode img (pola edit ber-referensi yang
              // sudah terbukti), supaya GPT Image 2 menjaga wajah sama.
              ...(urlReferensiAwal ? {
                media: [urlReferensiAwal], images: [urlReferensiAwal], refs: [urlReferensiAwal],
                reference_images: [urlReferensiAwal], references: [urlReferensiAwal],
              } : {}),
            },
            auth,
          );
          if (!submitted.ok || !submitted.jobId) {
            throw new Error(submitted.error || 'Submit sheet gagal');
          }
          setTahap('Menunggu hasil sheet');
          const job = await pollNexabotJob(submitted.jobId, auth, () => setTahap('Menunggu hasil sheet'));
          if (job.status === 'failed') throw new Error(job.error || 'Job sheet gagal');
          setTahap('Mengunduh sheet');
          // Simpan server-side dulu (URL https persisten di R2/disk):
          // downloadNexabotResult mengembalikan blob: yang mati setelah
          // reload, dan upload CDN dari browser bisa gagal diam-diam —
          // itulah yang menghilangkan sheet setelah muat ulang
          // (live 2026-12-24). Download blob hanya cadangan terakhir.
          const tersimpan = await saveNexabotResult(submitted.jobId, auth, `dracin-sheet-${tokoh.id}.png`).catch(() => null);
          if (tersimpan?.ok && tersimpan.url && urlSheetPersistenDracin(tersimpan.url)) return tersimpan.url;
          const dl = await downloadNexabotResult(submitted.jobId, auth);
          if (!dl.ok || !dl.url) throw new Error(dl.error || 'Download sheet gagal');
          return dl.url;
        },
        {
          master: true,
          ticket: tiket,
          hooks: { log: (msg, level) => console.log('[dracin/sheet]', level || 'info', msg), notify: () => {} },
        },
      );
      let finalUrl = url;
      if (!urlSheetPersistenDracin(finalUrl)) {
        // Cadangan blob: unggah ke CDN (dua percobaan) agar URL-nya
        // persisten; blob mentah tidak pernah disimpan ke localStorage.
        for (let coba = 0; coba < 2 && !urlSheetPersistenDracin(finalUrl); coba++) {
          try {
            const dl = await fetch(url, { signal: AbortSignal.timeout(60_000) });
            if (!dl.ok) break;
            const blob = await dl.blob();
            const up = await uploadBlobToCdn(new File([blob], `dracin-sheet-${tokoh.id}.png`, { type: blob.type || 'image/png' }), `dracin-sheet-${tokoh.id}.png`);
            if (up.ok && up.url && urlSheetPersistenDracin(up.url)) finalUrl = up.url;
          } catch { /* coba lagi sekali, lalu tampilkan blob apa adanya */ }
        }
      }
      persistResultToR2(`dracin-sheet-${tokoh.id}`, finalUrl);
      clearInterval(detakSheet);
      // Tokoh berubah selagi sheet dibuat: hasil ini milik identitas lama,
      // jangan dipasang ke tokoh baru walau id-nya sama.
      const tokohKini = dracinTokohRef.current.find((t) => t.id === tokoh.id);
      if (!tokohKini || sidikSheetDracin(tokohKini, urlReferensiWajahDracin(tokoh.id)) !== sidikAwal) {
        // Sheet dibuang karena identitas berubah: member tidak menerima
        // apa-apa, jadi tiketnya direfund (dulu saldo hangus diam-diam).
        // Refund sheet terbuang lewat jalur server-side khusus: job-nya
        // sukses (tiket consumed) sehingga refund generik pasti ditolak
        // guard. Server memverifikasi bukti job gambar selesai.
        let refundBerhasil: boolean | null = null;
        if (tiket != null && !admin) {
          refundBerhasil = await fetch('/api/nexabot/refund-sheet-terbuang', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ usage_id: tiket }),
            signal: AbortSignal.timeout(30_000),
          }).then((r) => r.ok).catch(() => false);
        }
        const catatanRefund = tiket == null || admin
          ? ''
          : refundBerhasil
            ? ' Saldo sheet yang terbuang sudah dikembalikan.'
            : ' Saldo sheet yang terbuang BELUM berhasil dikembalikan otomatis — hubungi admin sebelum membuat ulang supaya tidak terpotong dua kali.';
        setDracinSheetImages((prev) => ({
          ...prev,
          [tokoh.id]: { url: '', loading: false, error: `Tokoh ${tokoh.nama} berubah selagi sheet dibuat, jadi sheet lama dibuang dan tidak terpasang.${catatanRefund} Buat ulang sheet untuk tokoh yang sekarang.` },
        }));
        void muatWalletDracin();
        return;
      }
      setDracinSheetImages((prev) => {
        const berikut: Record<string, SheetImageDracin> = {
          ...prev,
          [tokoh.id]: {
            url: finalUrl,
            loading: false,
            sidik: sidikAwal,
            // Non-https = hanya pratinjau, belum terpasang sebagai referensi.
            error: urlHttpsDracin(finalUrl) ? undefined
              : 'Sheet jadi, tetapi URL-nya bukan https sehingga belum terpasang sebagai referensi dan tidak dikirim saat generate. Buat ulang gambar sampai URL-nya https.',
          },
        };
        simpanSheetDracin(berikut, dracinReferensiNonaktif, dracinTokohRef.current);
        return berikut;
      });
      void muatWalletDracin();
    } catch (e: any) {
      // Refund dulu, baru member boleh "Coba lagi" manual. Tanpa retry
      // otomatis: charge sheet tanpa batch_id idempoten, mengulang otomatis
      // setelah koneksi putus bisa memotong saldo dua kali.
      let refundBerhasil: boolean | null = null;
      if (tiket != null && !admin) {
        refundBerhasil = (await refundNexabotWallet(authToken, tiket).catch(() => null)) != null;
      }
      clearInterval(detakSheet);
      const pesan = pesanErrorSheetDracin(e, { tiketTerpotong: tiket != null && !admin, refundBerhasil });
      setDracinSheetImages((prev) => ({ ...prev, [tokoh.id]: { ...prev[tokoh.id], url: prev[tokoh.id]?.url || '', loading: false, error: pesan } }));
      void muatWalletDracin();
    }
  };

  /** Foto manual per tokoh: pemilik spesifik = hanya tokoh itu; "Semua
   *  scene" (omniKarakterFotoUntuk kosong) = foto yang sama untuk SEMUA
   *  tokoh cast di setiap scene, bukan hanya tokoh pertama. */
  const fotoManualPerTokohDracin = (urlFoto: string): Record<string, string> => {
    if (!urlFoto) return {};
    if (omniKarakterFotoUntuk) return { [omniKarakterFotoUntuk]: urlFoto };
    const ids = new Set<string>([
      ...dracinTokoh.map((t) => t.id),
      ...dracinScenes.flatMap((sc) => sc.cast || []),
    ]);
    return Object.fromEntries([...ids].map((id) => [id, urlFoto]));
  };

  /** Media referensi yang BENAR-BENAR terkirim per scene + tokoh yang
   *  kurang. Sheet hanya dihitung bila URL https dan sidiknya cocok
   *  dengan tokoh saat ini; foto manual hanya bila URL https (placeholder
   *  peringatan pun https, unggahan asli non-https disaring di sini). */
  const hitungMediaDracin = (
    scenes: Array<{ cast?: string[] }>,
    fotoManual: Record<string, string>,
  ) => {
    const sheetTerpasang = Object.fromEntries(
      Object.entries(dracinSheetImages)
        .filter(([id, img]) => {
          const t = dracinTokoh.find((x) => x.id === id);
          return Boolean(t && img && !img.loading && urlHttpsDracin(img.url) && img.sidik === sidikSheetDracin(t, urlReferensiWajahDracin(id)));
        })
        .map(([id, img]) => [id, { url: img.url, loading: false }]),
    );
    const fotoHttps = Object.fromEntries(
      Object.entries(fotoManual).filter(([, url]) => urlHttpsDracin(url)),
    );
    return mediaSheetPerSceneDracin(scenes, dracinTokoh, sheetTerpasang, dracinReferensiNonaktif, fotoHttps);
  };

  /** Id referensi terkirim satu scene, urutan persis urutan cast scene —
   *  urutan yang sama dengan media yang diunggah untuk scene itu. */
  const referensiTerkirimDracin = (cast: string[], media: Record<string, string> | undefined): string[] =>
    (cast || []).filter((id) => urlHttpsDracin(media?.[id]));

  // Petakan scene Dracin ke pipeline scene (omniScenes): video_prompt sudah
  // final dari susunPromptVideoDracinBaru, voiceover hanya gabungan teks
  // dialog untuk label UI (bukan untuk TTS).
  const petakanSceneDracinKeOmni = (scenes: DracinScene[], rencana: DracinRencana, rasio: '9:16' | '16:9' = omniAspectRatio) => {
    const { mediaByScene } = hitungMediaDracin(
      scenes,
      omniKarakterFoto ? fotoManualPerTokohDracin(FOTO_MANUAL_PLACEHOLDER_DRACIN) : {},
    );
    setOmniScenes(scenes.map((s, idx) => {
      const lokasi = rencana.locations.find((l) => l.id === s.locationId);
      // Urutan voiceover = urutan suara sebenarnya (jendela waktu),
      // narasi pembuka/penutup menyela dialog — audit transkrip tidak
      // boleh menghukum narator penutup sebagai ekor anomali.
      const suaraUrut = [
        ...(s.narasi || []).map((n) => ({ start: n.start, label: 'Narator', text: n.text })),
        ...s.lines.map((l) => {
          const pembicara = dracinTokoh.find((t) => t.id === l.who);
          return { start: l.start, label: pembicara ? pembicara.nama : l.who, text: l.text };
        }),
      ].sort((a, b) => a.start - b.start);
      const dialog = suaraUrut.map((x) => `${x.label}: "${gantiPlaceholderTokoh(x.text, dracinTokoh)}"`).join(' ');
      const narasiTeks = '';
      return {
        scene: s.no,
        role: s.purpose || (s.no === 1 ? 'Hook' : s.no === DRACIN_JUMLAH_SCENE ? 'Cliffhanger' : 'Drama'),
        voiceover: [narasiTeks, dialog].filter(Boolean).join(' '),
        visual: gantiPlaceholderTokoh(s.beat, dracinTokoh),
        video_prompt: susunPromptVideoDracinBaru(s, lokasi, dracinTokoh, rasio, referensiTerkirimDracin(s.cast, mediaByScene[idx])),
      };
    }));
  };

  // Ganti rasio: prompt batch dibangun ulang dengan rasio baru supaya teks
  // prompt, dialog konfirmasi, dan parameter submit selalu sinkron.
  const pilihRasioDracin = (rasio: '9:16' | '16:9') => {
    setOmniAspectRatio(rasio);
    try { localStorage.setItem('arkxHealthDracinRatio', rasio); } catch { /* opsional */ }
    if (dracinRencana && dracinScenes.length) petakanSceneDracinKeOmni(dracinScenes, dracinRencana, rasio);
  };

  // Prompt omniScenes harus selalu menyebut referensi yang saat ini
  // terpasang: sheet jadi/dilepas atau foto diganti setelah rencana dibuat
  // tidak boleh meninggalkan blok REFERENCE IMAGES basi.
  useEffect(() => {
    if (dracinRencana && dracinScenes.length) petakanSceneDracinKeOmni(dracinScenes, dracinRencana);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dracinScenes, dracinRencana, dracinTokoh, dracinSheetImages, dracinReferensiNonaktif, omniKarakterFoto, omniKarakterFotoUntuk, omniAspectRatio]);

  // Petakan jawaban rencana Gemini (bible + rantai masuk/info/keluar).
  // Satu jalur untuk episode pertama maupun lanjutan — dulu episode
  // lanjutan memetakan cast tanpa normalisasi nama→id.
  const petakanRencanaDracin = (parsed: any): DracinRencana => ({
    logline: String(parsed?.logline || ''),
    premisTrope: String(parsed?.premis_trope || ''),
    lukaTokoh: String(parsed?.luka_tokoh || ''),
    rahasia: String(parsed?.rahasia || ''),
    lapisanRahasia: String(parsed?.lapisan_rahasia || ''),
    musuhDekat: String(parsed?.musuh_dekat || ''),
    acaraTenggat: String(parsed?.acara_tenggat || ''),
    janjiCerita: String(parsed?.janji_cerita || ''),
    penghinaan: String(parsed?.penghinaan || ''),
    taruhan: String(parsed?.taruhan || ''),
    cliffhangerAkhir: String(parsed?.cliffhanger_akhir || ''),
    pertanyaanInti: String(parsed?.pertanyaan_inti || ''),
    kebenaranTersembunyi: String(parsed?.kebenaran_tersembunyi || ''),
    janjiHook: String(parsed?.janji_hook || ''),
    setupPayoff: String(parsed?.setup_payoff || ''),
    payoff: String(parsed?.payoff || ''),
    locations: (Array.isArray(parsed?.locations) ? parsed.locations : []).map((l: any) => ({
      id: String(l?.id || ''),
      nama: String(l?.name || ''),
      descriptionEn: String(l?.description_en || ''),
    })),
    scenes: (Array.isArray(parsed?.scenes) ? parsed.scenes : []).map((sc: any) => ({
      no: Number(sc?.no) || 0,
      locationId: String(sc?.location_id || ''),
      cast: normalisasiCastDracin(sc?.cast, dracinTokoh),
      beat: String(sc?.beat || ''),
      purpose: String(sc?.purpose || ''),
      emosi: String(sc?.emosi || ''),
      aksi: String(sc?.aksi || ''),
      turn: String(sc?.turn || ''),
      masuk: String(sc?.masuk || ''),
      perkenalan: String(sc?.perkenalan || ''),
      petunjukRahasia: String(sc?.petunjuk_rahasia || ''),
      infoBaru: String(sc?.info_baru || ''),
      pemicuVisual: String(sc?.pemicu_visual || ''),
      perubahan: String(sc?.perubahan || ''),
      keluar: String(sc?.keluar || ''),
    })),
  });

  // Ringkasan yang sudah terjadi (beat + dialog + frame akhir) untuk
  // penulis batch/episode berikutnya — tanpa ini scene 4–6 mengarang
  // ulang reveal yang sudah dibuka scene 1–3.
  const ringkasanSceneDracin = (scenes: DracinScene[]): string => scenes
    .slice()
    .sort((a, b) => a.no - b.no)
    .map((sc) => {
      const dialog = sc.lines.map((l) => {
        const pembicara = dracinTokoh.find((t) => t.id === l.who);
        return `${pembicara ? pembicara.nama : l.who}: "${gantiPlaceholderTokoh(l.text, dracinTokoh)}"`;
      }).join(' ');
      return `Scene ${sc.no} (${sc.purpose}): ${sc.beat}${dialog ? ` Dialog: ${dialog}` : ''} Frame akhir: ${sc.endStateEn}`;
    })
    .join('\n');

  const bibleRencanaDracin = (rencana: DracinRencana | null): string => !rencana ? '' : [
    rencana.premisTrope ? `- premisTrope: ${rencana.premisTrope}` : '',
    rencana.lukaTokoh ? `- lukaTokoh: ${rencana.lukaTokoh}` : '',
    rencana.rahasia ? `- rahasia: ${rencana.rahasia}` : '',
    rencana.lapisanRahasia ? `- lapisanRahasia: ${rencana.lapisanRahasia}` : '',
    rencana.musuhDekat ? `- musuhDekat: ${rencana.musuhDekat}` : '',
    rencana.acaraTenggat ? `- acaraTenggat: ${rencana.acaraTenggat}` : '',
    rencana.janjiCerita ? `- janjiCerita: ${rencana.janjiCerita}` : '',
    rencana.penghinaan ? `- penghinaan: ${rencana.penghinaan}` : '',
    rencana.taruhan ? `- taruhan: ${rencana.taruhan}` : '',
    rencana.cliffhangerAkhir ? `- cliffhangerAkhir: ${rencana.cliffhangerAkhir}` : '',
    rencana.pertanyaanInti ? `- Pertanyaan inti: ${rencana.pertanyaanInti}` : '',
    rencana.kebenaranTersembunyi ? `- Kebenaran tersembunyi: ${rencana.kebenaranTersembunyi}` : '',
    rencana.janjiHook ? `- Janji hook: ${rencana.janjiHook}` : '',
    rencana.setupPayoff ? `- Setup → payoff: ${rencana.setupPayoff}` : '',
    rencana.payoff ? `- Payoff: ${rencana.payoff}` : '',
  ].filter(Boolean).join('\n');

  // Tulis satu batch scene (maks 5) + validasi + ulang sekali bila ada
  // scene yang tidak valid, mengikuti pola BBU (writeScenes).
  const tulisSceneDracinBatch = async (nomor: number[], rencana: DracinRencana, akhirSebelumnya: string, konteksSebelumnya = ''): Promise<DracinScene[]> => {
    const tulisSekali = async (daftar: number[], catatan?: string, akhir = akhirSebelumnya) => {
      const parsed = await callGeminiAPI(
        promptSceneDracin(dracinCerita as DracinCerita, dracinTokoh, rencana, daftar, akhir, catatan, konteksSebelumnya),
        'Kamu penulis prompt produksi drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema. Dialog + narasi voice over Bahasa Indonesia.',
        SKEMA_SCENE_DRACIN,
      );
      const mentah = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      const jadi: DracinScene[] = [];
      const gagal: number[] = [];
      const catatanBaru: string[] = [];
      daftar.forEach((no) => {
        const rencanaScene = rencana.scenes.find((s) => s.no === no);
        if (!rencanaScene) return;
        const item = mentah.find((m: any) => Number(m?.no) === no);
        const scene = bangunSceneDracin(item, rencanaScene, dracinTokoh);
        if (!scene) {
          gagal.push(no);
          catatanBaru.push(`Scene ${no}: data scene tidak lengkap`);
          return;
        }
        const masalah = validasiSceneDracin(scene);
        if (masalah.length) {
          gagal.push(no);
          catatanBaru.push(`Scene ${no}: ${masalah.join('; ')}`);
        } else {
          jadi.push(scene);
        }
      });
      return { jadi, gagal, catatanBaru };
    };
    // Repair HANYA scene yang gagal, sampai 5 percobaan perbaikan internal
    // dengan umpan balik aturan spesifik — member tidak boleh disuruh
    // menekan ulang (live Episode 1 2026-12-24: gagal validasi 4 kali
    // berturut-turut sebelum berhasil). Scene yang sudah valid di-cache
    // antar-tekanan berdasarkan rencana+episode, jadi tekanan berikutnya
    // hanya menulis scene yang memang belum jadi.
    const kunciCache = (no: number) => [
      dracinCerita?.judul || '', dracinEpisode,
      dracinTokoh.map((t) => t.nama).join('|'),
      rencana.logline, rencana.scenes.find((x) => x.no === no)?.beat || '', no,
    ].join('::');
    const dariCache = nomor
      .map((no) => dracinSceneCacheRef.current.get(kunciCache(no)))
      .filter((x): x is DracinScene => Boolean(x) && !validasiSceneDracin(x).length);
    const belumAda = nomor.filter((no) => !dariCache.some((x) => x.no === no));
    let jadi = belumAda.length
      ? await tulisSekali(belumAda)
      : { jadi: [] as DracinScene[], gagal: [] as number[], catatanBaru: [] as string[] };
    const terkumpul = [...dariCache, ...jadi.jadi];
    jadi.jadi.forEach((x) => dracinSceneCacheRef.current.set(kunciCache(x.no), x));
    for (let percobaan = 0; percobaan < 5 && jadi.gagal.length; percobaan++) {
      setDracinStatus(`Memperbaiki scene ${jadi.gagal.join(', ')} otomatis (${percobaan + 1}/5)…`);
      const gagalPertama = Math.min(...jadi.gagal);
      const retryAkhir = [...terkumpul]
        .filter((s) => s.no < gagalPertama)
        .sort((a, b) => b.no - a.no)[0]?.endStateEn || akhirSebelumnya;
      jadi = await tulisSekali(jadi.gagal, jadi.catatanBaru.join('\n'), retryAkhir);
      terkumpul.push(...jadi.jadi);
      jadi.jadi.forEach((x) => dracinSceneCacheRef.current.set(kunciCache(x.no), x));
    }
    if (jadi.gagal.length) {
      throw new Error(`Prompt video belum bisa dibuat — ${jadi.catatanBaru.join(' | ')}. Tekan "Buat prompt video" lagi, atau ubah sedikit judul/tokohnya.`);
    }
    return terkumpul.sort((a, b) => a.no - b.no);
  };

  const buatSceneDracin = async () => {
    if (!dracinCerita || dracinTokoh.length < 2 || loadingDracin) {
      if (!dracinCerita || dracinTokoh.length < 2) {
        const pesan = !dracinCerita
          ? 'Pilih cerita Dracin dulu (langkah 2).'
          : `Langkah 4 butuh minimal 2 tokoh untuk drama konfrontasi — sekarang baru ${dracinTokoh.length} tokoh. Tambah/buat tokoh lagi di Langkah 3 dulu.`;
        tampilErrorDracin(pesan, 'prompt');
        setDracinPromptError(pesan);
      }
      return;
    }
    setAppError('');
    setDracinPromptError('');
    if (!cekKunciDracin('prompt')) {
      setDracinPromptError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    setLoadingDracin(true);
    const mulai = Date.now();
    setDracinStatus('Menyusun rencana 6 scene…');
    const detak = setInterval(() => setDracinStatus((s) => `${String(s || 'Menyusun…').replace(/ \(\d+ detik\)$/, '')} (${Math.round((Date.now() - mulai) / 1000)} detik)`), 1000);
    try {
      let rencana = dracinRencana;
      if (!rencana) {
        // Rencana tidak valid direpair internal sampai 3 kali, bukan
        // langsung dilempar ke member sebagai error tekan-ulang.
        let catatanRencana: string | undefined;
        for (let percobaan = 0; percobaan < 3 && !rencana; percobaan++) {
          if (percobaan) setDracinStatus(`Memperbaiki rencana episode otomatis (${percobaan}/3)…`);
          const parsed = await callGeminiAPI(promptRencanaDracin(dracinCerita, dracinTokoh, undefined, catatanRencana), 'Kamu head writer drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema.', SKEMA_RENCANA_DRACIN);
          const kandidat = petakanRencanaDracin(parsed);
          const masalah = validasiRencanaDracin(kandidat, dracinTokoh);
          if (!masalah.length) rencana = kandidat;
          else if (percobaan === 2) throw new Error(`Rencana cerita belum valid: ${masalah.slice(0, 3).join('; ')}`);
          else catatanRencana = masalah.join('\n');
        }
        if (!rencana) throw new Error('Rencana cerita belum bisa dibuat.');
        setDracinRencana(bersihkanPlaceholderDracin(rencana, dracinTokoh));
        setDracinLokasi(rencana.locations);
      }
      setDracinStatus('Menulis scene 1–3…');
      const batch1 = await tulisSceneDracinBatch([1, 2, 3], rencana, '');
      setDracinStatus('Menulis scene 4–6…');
      const akhir3 = batch1.find((s) => s.no === 3)?.endStateEn || '';
      const batch2 = await tulisSceneDracinBatch([4, 5, 6], rencana, akhir3, ringkasanSceneDracin(batch1));
      const semua = [...batch1, ...batch2].sort((a, b) => a.no - b.no);
      setDracinScenes(bersihkanPlaceholderDracin(semua, dracinTokoh));
      konfirmasiEditTokohRef.current = false;
      petakanSceneDracinKeOmni(semua, rencana);
      simpanRiwayatDracin(dracinCerita, dracinTokoh, rencana.locations, dracinEpisode, rencana, semua);
    } catch (e: any) {
      setDracinPromptError(String(e?.message || 'Gagal membuat prompt video Dracin.'));
      handleApiError(e, 'Gagal membuat prompt video Dracin.', 'prompt');
    } finally {
      clearInterval(detak);
      setLoadingDracin(false);
      setDracinStatus('');
    }
  };

  // Lanjut episode: judul + tokoh + lokasi DIKUNCI, Gemini merencanakan
  // 6 scene baru yang lanjut dari frame akhir episode sebelumnya.
  const lanjutEpisodeDracin = async () => {
    if (!dracinCerita || !dracinTokoh.length || loadingDracin) return;
    const terakhir = dracinScenes[dracinScenes.length - 1];
    if (!terakhir) {
      tampilErrorDracin('Buat episode dulu sebelum lanjut Part berikutnya.', 'lanjut');
      return;
    }
    setAppError('');
    if (!cekKunciDracin('lanjut')) return;
    setLoadingDracin(true);
    const episodeBaru = dracinEpisode + 1;
    setDracinStatus(`Menyusun rencana Episode ${episodeBaru}…`);
    try {
      const ringkasanLalu = ringkasanSceneDracin(dracinScenes);
      // promptRencanaDracin belum punya field lanjutan khusus untuk
      // rahasia/cliffhanger/premis/penghinaan/taruhan/narasi scene 6,
      // jadi semuanya dimasukkan terstruktur ke ringkasanSebelumnya
      // (dan bibleSebelumnya) supaya benar-benar sampai ke prompt.
      const scene6Lalu = dracinScenes.find((sc) => sc.no === 6) || terakhir;
      const narasiScene6 = (scene6Lalu.narasi || []).map((n) => n.text).filter(Boolean).join(' ');
      const konteksWajibLalu = [
        dracinRencana?.premisTrope ? `- premisTrope: ${dracinRencana.premisTrope}` : '',
        dracinRencana?.lukaTokoh ? `- lukaTokoh: ${gantiPlaceholderTokoh(dracinRencana.lukaTokoh, dracinTokoh)}` : '',
        dracinRencana?.rahasia ? `- rahasia: ${gantiPlaceholderTokoh(dracinRencana.rahasia, dracinTokoh)}` : '',
        dracinRencana?.musuhDekat ? `- musuhDekat: ${gantiPlaceholderTokoh(dracinRencana.musuhDekat, dracinTokoh)}` : '',
        dracinRencana?.acaraTenggat ? `- acaraTenggat: ${gantiPlaceholderTokoh(dracinRencana.acaraTenggat, dracinTokoh)}` : '',
        dracinRencana?.janjiCerita ? `- janjiCerita: ${gantiPlaceholderTokoh(dracinRencana.janjiCerita, dracinTokoh)}` : '',
        dracinRencana?.penghinaan ? `- penghinaan: ${gantiPlaceholderTokoh(dracinRencana.penghinaan, dracinTokoh)}` : '',
        dracinRencana?.taruhan ? `- taruhan: ${gantiPlaceholderTokoh(dracinRencana.taruhan, dracinTokoh)}` : '',
        dracinRencana?.cliffhangerAkhir ? `- cliffhangerAkhir: ${gantiPlaceholderTokoh(dracinRencana.cliffhangerAkhir, dracinTokoh)}` : '',
        narasiScene6 ? `- narasi scene 6: "${narasiScene6}"` : '',
      ].filter(Boolean).join('\n');
      const parsed = await callGeminiAPI(
        promptRencanaDracin(dracinCerita, dracinTokoh, {
          episodeSebelumnya: dracinEpisode,
          akhirSebelumnya: terakhir.endStateEn,
          ringkasanSebelumnya: [
            konteksWajibLalu
              ? `KONTEKS WAJIB EPISODE SEBELUMNYA (rahasia, cliffhanger, premis, penghinaan, taruhan, dan narasi penutup ini harus dibayar/dilanjutkan, bukan di-reset):\n${konteksWajibLalu}`
              : '',
            ringkasanLalu,
          ].filter(Boolean).join('\n\n'),
          lokasiSebelumnya: dracinLokasi,
          bibleSebelumnya: bibleRencanaDracin(dracinRencana),
        }),
        'Kamu head writer drama pendek Indonesia ala dracin TikTok. Output JSON sesuai skema.',
        SKEMA_RENCANA_DRACIN,
      );
      const rencana = petakanRencanaDracin(parsed);
      // Lokasi benar-benar dikunci: abaikan lokasi karangan Gemini,
      // pakai lokasi episode sebelumnya apa adanya.
      if (dracinLokasi.length) rencana.locations = dracinLokasi;
      const masalah = validasiRencanaDracin(rencana, dracinTokoh);
      if (masalah.length) throw new Error(`Rencana episode lanjutan belum valid: ${masalah.slice(0, 3).join('; ')}`);
      setDracinRencana(bersihkanPlaceholderDracin(rencana, dracinTokoh));
      setDracinLokasi(rencana.locations);
      setDracinStatus(`Menulis scene Episode ${episodeBaru}…`);
      const batch1 = await tulisSceneDracinBatch([1, 2, 3], rencana, terakhir.endStateEn, ringkasanLalu);
      const batch2 = await tulisSceneDracinBatch([4, 5, 6], rencana, batch1.find((s) => s.no === 3)?.endStateEn || '', `${ringkasanLalu}\n${ringkasanSceneDracin(batch1)}`);
      const semua = [...batch1, ...batch2].sort((a, b) => a.no - b.no);
      setDracinScenes(bersihkanPlaceholderDracin(semua, dracinTokoh));
      konfirmasiEditTokohRef.current = false;
      setDracinEpisode(episodeBaru);
      clearOmniMerged();
      setOmniBatch([]);
      setOmniBatchStatus('');
      lupakanBatchDracin();
      petakanSceneDracinKeOmni(semua, rencana);
      simpanRiwayatDracin(dracinCerita, dracinTokoh, rencana.locations, episodeBaru, rencana, semua);
    } catch (e) {
      handleApiError(e, 'Gagal membuat episode lanjutan Dracin.', 'lanjut');
    } finally {
      setLoadingDracin(false);
      setDracinStatus('');
    }
  };

  // ============================================================================
  // BATCH VIDEO — dracin-only: 1 video ARKX Nxbot Omni Flash 1.2 per scene,
  // lalu gabung via ffmpeg. Prompt video sudah final (dialog + lip sync
  // otomatis dari model video). Tanpa TTS, tanpa tempel audio, tanpa
  // subtitle, tanpa musik — audio bawaan model dipertahankan.
  // ============================================================================
  /** Edit dialog/narasi/beat satu scene sebelum bayar. Prompt video
   *  dibangun ulang otomatis dari scene terbaru (effect petakan), dan
   *  draft lokal diperbarui dengan timestamp baru. */
  const ubahSceneDracin = (no: number, patch: Partial<DracinScene>) => {
    const berikut = dracinScenes.map((sc) => (sc.no === no ? { ...sc, ...patch } : sc));
    setDracinScenes(berikut);
    if (dracinCerita) simpanRiwayatDracin(dracinCerita, dracinTokoh, dracinLokasi, dracinEpisode, dracinRencana, berikut);
  };

  /** Validasi semua scene SEBELUM modal konfirmasi bayar dibuka:
   *  aturan scene yang sama seperti hasil Gemini + batas server
   *  (prompt maks 12.000, voiceover maks 2.500, role maks 40). */
  const validasiSebelumBayarDracin = (): string | null => {
    for (const sc of dracinScenes) {
      const masalah = validasiSceneDracin(sc);
      if (masalah.length) return `Scene ${sc.no} belum valid: ${masalah.slice(0, 3).join('; ')}. Perbaiki dialog/beat scene itu di Langkah 4 dulu — belum ada potongan.`;
      if ((sc.purpose || '').length > BATAS_INPUT_DRACIN.roleScene) return `Scene ${sc.no}: label/role melebihi ${BATAS_INPUT_DRACIN.roleScene} karakter (batas server).`;
    }
    for (const sc of omniScenes) {
      if (sc.video_prompt.length > BATAS_INPUT_DRACIN.promptScene) return `Prompt scene ${sc.scene} terlalu panjang (${sc.video_prompt.length} karakter, maks ${BATAS_INPUT_DRACIN.promptScene.toLocaleString('id-ID')} — batas server). Persingkat dialog/beat scene itu dulu.`;
      if (sc.voiceover.length > BATAS_INPUT_DRACIN.voiceoverScene) return `Dialog scene ${sc.scene} terlalu panjang (maks ${BATAS_INPUT_DRACIN.voiceoverScene.toLocaleString('id-ID')} karakter — batas server). Persingkat dulu.`;
    }
    return null;
  };

  const generateDracinBatch = () => {
    if (loadingOmniBatch || loadingDracin) return;
    if (omniScenes.length === 0) return;
    const masalahScene = validasiSebelumBayarDracin();
    if (masalahScene) { tampilErrorDracin(masalahScene, 'video'); return; }
    setAppError('');
    if (!authToken) {
      tampilErrorDracin('Login dulu untuk membuat video dengan saldo ARKX Nxbot.', 'video');
      return;
    }
    setDracinConfirmError('');
    setOmniConfirmOpen(true);
    void muatWalletDracin();
  };

  // Satu job video dari sebuah prompt scene (charge → submit → poll → save).
  // Mengurus saldonya sendiri: di-refund bila gagal.
  // Gabung lokal (fallback bila tidak ada batch server / merge server
  // gagal). JUJUR: ffmpeg.wasm browser tidak membakar subtitle
  // (libass+font tidak terjamin di core wasm) — hasil lokal TANPA
  // subtitle; versi lengkap hanya dari merge
  // server. Status/UI wajib menyebut itu, bukan mengklaim sebaliknya.
  const mergeBatchVideosLokal = async (urls: string[], catatanServer = '') => {
    if (urls.length < 2) return;
    setMergingBatch(true);
    setMergeLokalBerjalan(true);
    setAppError('');
    try {
      const files: File[] = [];
      for (let i = 0; i < urls.length; i++) {
        setOmniBatchStatus(`${catatanServer ? 'Merge server gagal — menggabungkan lokal di perangkat ini. ' : ''}Mengunduh scene ${i + 1}/${urls.length} untuk digabung…`);
        files.push(await fetchVideoFile(urls[i], `scene_${i + 1}.mp4`));
      }
      setOmniBatchStatus(`Menggabungkan semua scene + finishing ${labelFinishingDracin} (kompres tajam, audio native, TANPA subtitle — merge lokal) via ffmpeg di perangkat ini…`);
      const merged = await concatVideosFFmpeg(files, (msg) => setOmniBatchStatus(msg), dimensiFinishingDracin);
      const mergedUrl = URL.createObjectURL(merged);
      if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
      mergedVideoUrlRef.current = mergedUrl;
      const lengkap = urls.length >= DRACIN_JUMLAH_SCENE;
      setOmniMerged({ url: mergedUrl, scenes: urls.length, lengkap, sumber: 'lokal' });
      setOmniBatchStatus(lengkap
        ? `Gabungan lokal ${urls.length} scene selesai di perangkat ini — finishing ${labelFinishingDracin}, ${urls.length * 15} detik, TANPA subtitle. Unduh MP4-nya sekarang; gabungan lokal tidak tersimpan di server. Untuk versi lengkap ber-subtitle, tekan Merge Ulang di Server.`
        : `Gabungan lokal sebagian ${urls.length} dari ${DRACIN_JUMLAH_SCENE} scene selesai di perangkat ini — finishing ${labelFinishingDracin}, episode belum selesai, TANPA subtitle. Unduh MP4-nya sekarang; gabungan lokal tidak tersimpan di server.`);
    } catch (e: any) {
      tampilErrorDracin(`${catatanServer ? `Merge server gagal (${catatanServer}). ` : ''}Video per scene berhasil dibuat, tetapi gabungan lokal juga gagal: ${e?.message || e}. Masing-masing scene bisa diunduh terpisah di bawah.`, 'batch');
      setOmniBatchStatus('');
    } finally {
      setMergingBatch(false);
      setMergeLokalBerjalan(false);
    }
  };

  /** Tombol Gabungkan: coba merge server dulu; bila gagal (atau tidak ada
   *  batch server), WAJIB lanjut ke merge lokal dengan URL scene yang
   *  sudah selesai — bukan berhenti di error banner. */
  const gabungkanBatchDracin = async () => {
    if (loadingOmniBatch || mergingBatch) return;
    const doneUrls = omniBatch.filter((b) => b.status === 'done' && b.url).map((b) => b.url as string);
    if (doneUrls.length < 2) return;
    const batchId = dracinBatchIdRef.current;
    if (batchId && authToken) {
      setMergingBatch(true);
      setAppError('');
      setOmniBatchStatus(`Menggabungkan scene + finishing ${labelFinishingDracin} di server (background)… tab boleh ditinggal.`);
      try {
        // Background: POST langsung kembali 202, hasil dipolling.
        // Dulu request menunggu ffmpeg dan timeout 120 dtk.
        const res = await fetchBatchDracin(`/api/dracin/batches/${batchId}/merge`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        }, 15_000);
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(pesanServerDracin(data, 'Gagal mengantrekan gabungan di server'));
        pantauBatchServerDracin(batchId);
      } catch (e: any) {
        setMergingBatch(false);
        tampilErrorDracin(`Gagal mengantrekan gabungan: ${e?.message || e}`, 'batch');
      }
      return;
    }
    await mergeBatchVideosLokal(doneUrls);
  };

  // ── Batch server Drama Cina (bisa ditinggal seperti ARKX Animasi) ─────────
  const retrySceneBerjalanRef = useRef(false);
  useEffect(() => () => { if (dracinPollRef.current) clearInterval(dracinPollRef.current); }, []);

  const petakanSceneServerDracin = (batch: any): DracinBatchScene[] =>
    (batch.scenes || []).map((x: any, i: number) => ({
      scene: batch.input?.scenes?.[i]?.scene ?? i + 1,
      role: batch.input?.scenes?.[i]?.role ?? '',
      status: x.status === 'done' ? 'done' : x.status === 'error' || x.status === 'stopped' ? 'error' : x.status === 'generating' ? 'running' : 'idle',
      // Download hanya final_url bersih tanpa watermark; video_url mentah
      // upstream berwatermark tidak pernah jadi fallback unduh.
      url: x.final_url || undefined,
      error: x.error || undefined,
      perluFinishingUlang: x.perlu_finishing_ulang === true,
      finishingUlang: x.finishing_ulang === true,
    }));

  const pantauBatchServerDracin = (batchId: number) => {
    if (dracinPollRef.current) clearInterval(dracinPollRef.current);
    const tick = async () => {
      if (dracinPollJalanRef.current) return;
      dracinPollJalanRef.current = true;
      try {
        const res = await fetchBatchDracin(`/api/dracin/batches/${batchId}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        }, 10_000);
        const data = await res.json().catch(() => null);
        const batch = data?.batch;
        if (!res.ok || !batch) throw new Error(pesanServerDracin(data, `Gagal memantau batch (HTTP ${res.status})`));
        if (dracinBatchIdRef.current !== batchId) return; // batch lama sudah dilupakan (reset/lanjut)
        setOmniBatch(petakanSceneServerDracin(batch));
        const selesai = (batch.scenes || []).filter((x: any) => x.status === 'done').length;
        const aktif = (batch.scenes || []).filter((x: any) => x.status === 'generating').length;
        if (batch.merge_status === 'queued' || batch.merge_status === 'running') {
          setMergingBatch(true);
          setOmniBatchStatus('Menggabungkan scene di server (background)… tab boleh ditinggal.');
          return;
        }
        setMergingBatch(false);
        if (batch.status === 'queued' || batch.status === 'running' || batch.status === 'stopping') {
          setLoadingOmniBatch(true);
          setOmniBatchStatus(batch.status === 'stopping'
            ? 'Menghentikan batch di server…'
            : `Berjalan di server: ${selesai}/${batch.scenes.length} scene selesai${aktif ? ` · ${aktif} sedang dibuat` : ''}. Tab boleh ditutup.`);
          return;
        }
        if (dracinPollRef.current) clearInterval(dracinPollRef.current);
        dracinPollRef.current = null;
        setLoadingOmniBatch(false);
        if (batch.merged_url) {
          // Gabungan sebagian (<6 scene selesai) bukan episode selesai.
          // batchId SENGAJA tidak dihapus: setelah reload panel gabungan
          // dan tombol Lanjut Part (bila lengkap) pulih dari batch ini.
          const lengkap = selesai >= DRACIN_JUMLAH_SCENE;
          setOmniMerged({ url: batch.merged_url, scenes: selesai, lengkap, sumber: 'server', perluVerifikasi: batch.merged_perlu_verifikasi === true });
          setOmniBatchStatus(lengkap
            ? `Gabungan ${selesai} scene selesai di server — ${selesai * 15} detik.`
            : `Gabungan sebagian ${selesai} dari ${DRACIN_JUMLAH_SCENE} scene selesai di server — episode belum selesai, ulangi scene yang gagal.`);
        } else if (batch.status === 'stopped') {
          setOmniBatchStatus('Batch dihentikan. Scene yang belum jalan tidak ditagih.');
        } else if (batch.merge_status === 'failed') {
          tampilErrorDracin(`Scene berhasil tetapi gagal digabung: ${batch.merge_error || batch.error || 'coba Gabungkan lagi'}`, 'batch');
          setOmniBatchStatus(`${selesai}/${batch.scenes.length} scene berhasil. Tekan Gabungkan lagi untuk mengulang merge di background.`);
        } else {
          tampilErrorDracin(batch.error || 'Batch selesai dengan kegagalan. Lihat scene yang error untuk mengulang.', 'batch');
          setOmniBatchStatus(`${selesai}/${batch.scenes.length} scene berhasil.`);
        }
      } catch (e: any) {
        // Token kedaluwarsa: batch server TIDAK hilang — status Indonesia
        // + arahan login ulang; polling lanjut dan tersambung lagi begitu
        // token baru masuk (effect pemulihan di bawah). Scene selesai
        // tidak ditagih ulang.
        const pesanToken = pesanTokenKedaluwarsaDracin(e);
        setOmniBatchStatus(pesanToken || `Memantau server… (${e?.message || 'jaringan'})`);
      } finally {
        dracinPollJalanRef.current = false;
      }
    };
    void tick();
    dracinPollRef.current = setInterval(tick, 3000);
  };

  const hentikanBatchDracin = async () => {
    const batchId = dracinBatchIdRef.current;
    if (!batchId || !authToken) return;
    setOmniBatchStatus('Menghentikan batch di server…');
    try {
      await fetchBatchDracin(`/api/dracin/batches/${batchId}/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch { /* polling menangkap status stopping */ }
  };

  const confirmDracinBatch = async () => {
    if (loadingOmniBatch) return;
    if (!authToken) {
      tampilErrorDracin('Login dulu untuk membuat video dengan saldo ARKX Nxbot.', 'video');
      return;
    }
    // Cek saldo total episode sebelum submit apa pun; kurang = blokir
    // dengan pesan jelas, modal tetap terbuka, belum ada potongan.
    // loadingOmniBatch dikunci sejak awal supaya klik ganda selama cek
    // saldo tidak membuat dua batch.
    setLoadingOmniBatch(true);
    setDracinConfirmError('');
    const masalahSaldo = await cekSaldoDracin(omniScenes.length, 'i2v', `episode ${omniScenes.length} scene`);
    if (!omniConfirmOpenRef.current) { setLoadingOmniBatch(false); return; } // member membatalkan selagi cek saldo
    if (masalahSaldo) {
      setDracinConfirmError(masalahSaldo);
      tampilErrorDracin(masalahSaldo, 'video');
      setLoadingOmniBatch(false);
      return;
    }
    setOmniConfirmOpen(false);
    setLoadingOmniBatch(true);
    setAppError('');
    clearOmniMerged();
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
    setOmniBatch(omniScenes.map((sc) => ({ scene: sc.scene, role: sc.role, status: 'idle' as const })));
    try {
      // Foto referensi per tokoh diunggah sekali; scene hanya menerima foto
      // tokoh yang ada di cast-nya (mediaByScene).
      let fotoPerTokoh: Record<string, string> = {};
      if (omniKarakterFoto) {
        const up = await uploadBlobToCdn(omniKarakterFoto, omniKarakterFoto.name);
        if (!up.ok || !up.url) throw new Error(up.error || 'Foto karakter gagal diunggah.');
        if (!urlHttpsDracin(up.url)) {
          throw new Error('Foto karakter terunggah tetapi URL-nya bukan https, jadi tidak dikirim sebagai referensi. Hapus foto itu atau coba unggah lagi — belum ada potongan saldo.');
        }
        // "Semua scene" = foto untuk semua tokoh cast tiap scene;
        // pemilik spesifik = hanya tokoh itu.
        fotoPerTokoh = fotoManualPerTokohDracin(up.url);
      }
      // SEMUA sheet cast tiap scene dikirim (urutan cast); foto manual
      // menimpa sheet tokohnya. Hanya URL https bersidik cocok yang
      // dihitung. Helper yang sama dipakai peringatan "sheet belum
      // terpasang" di modal, jadi yang diperingatkan = yang dikirim.
      const { mediaByScene } = hitungMediaDracin(dracinScenes, fotoPerTokoh);
      setOmniBatchStatus('Membuat batch di server…');
      if (!dracinClientBatchIdRef.current) {
        dracinClientBatchIdRef.current = (globalThis.crypto?.randomUUID?.() || `dracin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
      }
      const res = await fetchBatchDracin('/api/dracin/batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientBatchId: dracinClientBatchIdRef.current,
          scenes: omniScenes.map((scene, idx) => {
            // Prompt dibangun ulang tepat sebelum submit: blok REFERENCE
            // IMAGES hanya menyebut media yang benar-benar terkirim
            // untuk scene/shot ini, urutan cast scene.
            const dsIdx = idx;
            const ds = dracinScenes[dsIdx] || dracinScenes.find((x) => x.no === scene.scene);
            const lokasi = ds ? dracinLokasi.find((l) => l.id === ds.locationId) : undefined;
            return {
              scene: scene.scene,
              role: scene.role,
              voiceover: scene.voiceover,
              video_prompt: ds
                ? susunPromptVideoDracinBaru(ds, lokasi, dracinTokoh, omniAspectRatio, referensiTerkirimDracin(ds.cast, mediaByScene[dsIdx]))
                : scene.video_prompt,
            };
          }),
          aspectRatio: omniAspectRatio,
          model: 'omni_flash',
          draft_updated_at: draftTersimpanPadaRef.current || Date.now(),
          // Snapshot episode disimpan server bersama batch: reload /
          // pindah perangkat memulihkan form + panel dari sini, bukan
          // hanya localStorage browser ini.
          episode: {
            cerita: dracinCerita, tokoh: dracinTokoh, lokasi: dracinLokasi,
            episode: dracinEpisode, rencana: dracinRencana, scenes: dracinScenes,
            // Snapshot resume: rasio + sheet/foto yang benar-benar terkirim
            // + foto wajah referensi, supaya pemulihan server memakai
            // rasio/sheet/foto yang sama (bukan tebakan browser ini).
            rasio: omniAspectRatio,
            aspectRatio: omniAspectRatio,
            sheets: Object.fromEntries(Object.entries(dracinSheetImages)
              .filter(([, img]) => urlHttpsDracin(img?.url)).map(([id, img]) => [id, img.url])),
            fotoPerTokoh,
            referensiWajah: petaReferensiWajahDracin(),
          },
          duration: durasiPerVideoDracin,
          format: 'scene',
          subtitle: subtitleDracin,
          // Kontrak server: array pasangan, urutan array = urutan cast
          // scene (cast boleh c2,c1) supaya referensi tidak bergeser.
          mediaByScene: omniScenes.map((_, idx) => {
            const dsIdx = idx;
            const ds = dracinScenes[dsIdx];
            if (!ds) return [];
            return ds.cast
              .filter((tokohId) => mediaByScene[dsIdx]?.[tokohId])
              .map((tokohId) => ({ tokohId, url: mediaByScene[dsIdx][tokohId] }));
          }),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.batch) throw new Error(pesanServerDracin(data, `Gagal membuat batch (HTTP ${res.status})`));
      const batchId = data.batch.id as number;
      dracinClientBatchIdRef.current = '';
      dracinBatchIdRef.current = batchId;
      try { localStorage.setItem('arkx-dracin.batchId', String(batchId)); } catch {}
      setOmniBatchStatus('Batch berjalan di server…');
      pantauBatchServerDracin(batchId);
      void muatWalletDracin();
    } catch (e: any) {
      tampilErrorDracin(e?.message || 'Gagal memulai batch', 'video');
      setLoadingOmniBatch(false);
    }
  };

  const retryFailedScenes = async () => {
    // Boleh ditekan walau batch masih berjalan/selesai-sebagian: scene
    // gagal diantrekan ulang di server, scene selesai tidak ditagih
    // ulang. Guard hanya mencegah klik ganda saat request retry jalan.
    if (retrySceneBerjalanRef.current) return;
    const batchId = dracinBatchIdRef.current;
    if (!batchId || !authToken) {
      tampilErrorDracin('Batch server tidak ditemukan — buat ulang batch dari awal.', 'batch');
      return;
    }
    const failedIdx = omniBatch.map((b, i) => (b.status === 'error' ? i : -1)).filter((i) => i >= 0);
    if (failedIdx.length === 0) return;
    retrySceneBerjalanRef.current = true;
    setLoadingOmniBatch(true);
    setAppError('');
    try {
      for (const idx of failedIdx) {
        const res = await fetchBatchDracin(`/api/dracin/batches/${batchId}/retry-scene`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idx }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(pesanServerDracin(data, `Gagal mengulang scene ${idx + 1} (HTTP ${res.status})`));
      }
      pantauBatchServerDracin(batchId);
    } catch (e: any) {
      // Token kedaluwarsa saat ulangi scene: pesan Indonesia + login
      // ulang; batch & scene selesai di server tetap pulih lewat
      // pemulihan authToken, lalu tombol ini bisa ditekan lagi.
      const pesanToken = pesanTokenKedaluwarsaDracin(e);
      tampilErrorDracin(pesanToken || e?.message || 'Gagal mengulang scene gagal', 'batch');
      if (pesanToken) setOmniBatchStatus(pesanToken);
      setLoadingOmniBatch(false);
    } finally {
      retrySceneBerjalanRef.current = false;
    }
  };

  /** Generate Lagi satu scene yang SUDAH selesai (hasil kurang puas):
   *  endpoint retry-scene yang sama, harga sama Rp150/scene (harga satuan
   *  wallet; gratis hanya bila admin/Unlimited/Booster menanggungnya).
   *  Hasil lama scene itu diganti dan gabungan perlu dibuat ulang. */
  const generateLagiSceneDracin = async (idx: number) => {
    if (retrySceneBerjalanRef.current) return;
    const batchId = dracinBatchIdRef.current;
    if (!batchId || !authToken) {
      tampilErrorDracin('Batch server tidak ditemukan — buat ulang batch dari awal.', 'batch');
      return;
    }
    const labelHarga = gratisEpisodeDracin ? labelGratisDracin : formatRupiahDracin(hargaSatuanDracin);
    if (!window.confirm(`Generate Lagi Scene ${omniBatch[idx]?.scene ?? idx + 1} seharga ${labelHarga}? Video scene ini dibuat ulang dan hasil lamanya diganti; gabungan episode perlu dibuat ulang sesudahnya. Scene lain tidak ditagih ulang.`)) return;
    const masalahSaldo = await cekSaldoDracin(1, 'i2v', `Generate Lagi scene ${idx + 1}`);
    if (masalahSaldo) { tampilErrorDracin(masalahSaldo, 'batch'); return; }
    retrySceneBerjalanRef.current = true;
    setLoadingOmniBatch(true);
    setAppError('');
    try {
      const res = await fetchBatchDracin(`/api/dracin/batches/${batchId}/retry-scene`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ idx, generate_lagi: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(pesanServerDracin(data, `Gagal Generate Lagi scene ${idx + 1} (HTTP ${res.status})`));
      clearOmniMerged();
      setOmniBatchStatus(`Generate Lagi Scene ${omniBatch[idx]?.scene ?? idx + 1} berjalan di server (${labelHarga}) — sesudah selesai, gabungkan lagi episodenya.`);
      pantauBatchServerDracin(batchId);
      void muatWalletDracin();
    } catch (e: any) {
      const pesanToken = pesanTokenKedaluwarsaDracin(e);
      tampilErrorDracin(pesanToken || e?.message || 'Gagal Generate Lagi scene', 'batch');
      setLoadingOmniBatch(false);
    } finally {
      retrySceneBerjalanRef.current = false;
    }
  };

  // Finishing ulang watermark scene done (klaim bersih lama sebelum
  // cleaner skor template): unduh job asli + cleaner baru di server,
  // tanpa potong saldo baru. File lama hanya diganti bila pengganti
  // terverifikasi bersih; gagal = file lama tetap.
  const finishingUlangScenes = async (idxList: number[]) => {
    if (retrySceneBerjalanRef.current || idxList.length === 0) return;
    const batchId = dracinBatchIdRef.current;
    if (!batchId || !authToken) {
      tampilErrorDracin('Batch server tidak ditemukan — buat ulang batch dari awal.', 'batch');
      return;
    }
    retrySceneBerjalanRef.current = true;
    setLoadingOmniBatch(true);
    setAppError('');
    try {
      for (const idx of idxList) {
        const res = await fetchBatchDracin(`/api/dracin/batches/${batchId}/finishing-ulang`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idx }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(pesanServerDracin(data, `Gagal finishing ulang scene ${idx + 1} (HTTP ${res.status})`));
      }
      setOmniBatchStatus('Finishing ulang watermark berjalan di server — tanpa potong saldo baru, file lama diganti hanya bila hasil baru terverifikasi bersih.');
      pantauBatchServerDracin(batchId);
    } catch (e: any) {
      const pesanToken = pesanTokenKedaluwarsaDracin(e);
      tampilErrorDracin(pesanToken || e?.message || 'Gagal finishing ulang watermark', 'batch');
      if (pesanToken) setOmniBatchStatus(pesanToken);
      setLoadingOmniBatch(false);
    } finally {
      retrySceneBerjalanRef.current = false;
    }
  };

  /** Terapkan snapshot episode dari respons batch server: cerita/tokoh/
   *  rencana/scene + rasio, sheet, dan foto referensi dari server bila
   *  tersedia (input.aspectRatio, input.mediaByScene, episode.rasio/
   *  sheets/fotoPerTokoh/referensiWajah) — bukan tebakan browser ini. */
  const terapkanSnapshotServerDracin = (batch: any) => {
    const ep = batch.input?.episode;
    const rasioServer: '9:16' | '16:9' | null =
      ep?.rasio === '16:9' || ep?.aspectRatio === '16:9' || batch.input?.aspectRatio === '16:9' ? '16:9'
      : ep?.rasio === '9:16' || ep?.aspectRatio === '9:16' || batch.input?.aspectRatio === '9:16' ? '9:16' : null;
    if (rasioServer) {
      setOmniAspectRatio(rasioServer);
      try { localStorage.setItem('arkxHealthDracinRatio', rasioServer); } catch { /* opsional */ }
    }
    if (ep?.cerita && Array.isArray(ep?.tokoh) && ep.tokoh.length) {
      const tokohServer = ep.tokoh as DracinTokoh[];
      setDracinCerita(ep.cerita);
      setDracinTokoh(tokohServer);
      if (Array.isArray(ep.lokasi)) setDracinLokasi(ep.lokasi);
      if (Number.isFinite(Number(ep.episode))) setDracinEpisode(Math.max(1, Number(ep.episode)));
      if (ep.rencana) setDracinRencana(bersihkanPlaceholderDracin(ep.rencana, tokohServer));
      // Foto wajah referensi dari snapshot server.
      const refServer: Record<string, string> = {};
      if (ep.referensiWajah && typeof ep.referensiWajah === 'object') {
        for (const t of tokohServer) {
          const url = ep.referensiWajah[t.id];
          if (urlHttpsDracin(url)) refServer[t.id] = url;
        }
      }
      if (Object.keys(refServer).length) {
        const refState = Object.fromEntries(Object.entries(refServer).map(([id, url]) => [id, { url }]));
        dracinReferensiWajahRef.current = refState;
        setDracinReferensiWajah(refState);
      }
      // Sheet dari snapshot server; bila tidak ada, dari mediaByScene
      // batch (media yang benar-benar terkirim per scene).
      const sheetServer: Record<string, string> = {};
      if (ep.sheets && typeof ep.sheets === 'object') {
        for (const t of tokohServer) if (urlHttpsDracin(ep.sheets[t.id])) sheetServer[t.id] = ep.sheets[t.id];
      }
      if (ep.fotoPerTokoh && typeof ep.fotoPerTokoh === 'object') {
        for (const t of tokohServer) if (!sheetServer[t.id] && urlHttpsDracin(ep.fotoPerTokoh[t.id])) sheetServer[t.id] = ep.fotoPerTokoh[t.id];
      }
      if (Array.isArray(batch.input?.mediaByScene)) {
        for (const perScene of batch.input.mediaByScene) {
          const pasangan = Array.isArray(perScene) ? perScene : Object.entries(perScene || {}).map(([tokohId, url]) => ({ tokohId, url }));
          for (const m of pasangan) {
            if (m?.tokohId && !sheetServer[m.tokohId] && urlHttpsDracin(m.url)) sheetServer[m.tokohId] = m.url;
          }
        }
      }
      if (Object.keys(sheetServer).length) {
        const images: Record<string, SheetImageDracin> = {};
        for (const t of tokohServer) {
          if (sheetServer[t.id]) images[t.id] = { url: sheetServer[t.id], loading: false, sidik: sidikSheetDracin(t, refServer[t.id] || '') };
        }
        setDracinSheetImages(images);
        setDracinReferensiNonaktif([]);
        setDracinSheets(tokohServer.filter((t) => images[t.id]).map((t) => ({
          tokoh: t,
          prompt: promptSheetKarakterDracin(t, ep.cerita, Boolean(refServer[t.id])),
        })));
      }
      if (Array.isArray(ep.scenes) && ep.scenes.length) {
        const scenesBersih = bersihkanPlaceholderDracin(ep.scenes, tokohServer);
        setDracinScenes(scenesBersih);
        setOmniScenes(scenesBersih.map((sc: DracinScene) => ({
          scene: sc.no,
          role: sc.purpose || 'Drama',
          voiceover: (sc.lines || []).map((l) => {
            const pembicara = tokohServer.find((t) => t.id === l.who);
            return `${pembicara ? pembicara.nama : l.who}: "${gantiPlaceholderTokoh(l.text, tokohServer)}"`;
          }).join(' '),
          visual: gantiPlaceholderTokoh(sc.beat, tokohServer),
          video_prompt: susunPromptVideoDracinBaru(sc, (ep.lokasi || []).find((l: DracinLokasi) => l.id === sc.locationId), tokohServer, rasioServer || omniAspectRatio),
        })));
      }
    }
    setPemulihanServerDracin(null);
    dracinBatchIdRef.current = batch.id;
    try { localStorage.setItem('arkx-dracin.batchId', String(batch.id)); } catch {}
    pantauBatchServerDracin(batch.id);
  };

  // Pemulihan batch: id batch persisten di localStorage; panel +
  // progres disambung lagi setelah reload DAN setelah login ulang
  // (authToken berubah → pantau ulang dengan token baru). Dulu batch
  // hilang setelah login ulang dan generate harus diulang dari awal
  // (risiko charge ganda).
  useEffect(() => {
    if (!authToken) return;
    let batchId = dracinBatchIdRef.current;
    if (!batchId) {
      try {
        const tersimpan = Number(localStorage.getItem('arkx-dracin.batchId'));
        if (Number.isFinite(tersimpan) && tersimpan > 0) batchId = tersimpan;
      } catch { /* opsional */ }
    }
    if (batchId) {
      dracinBatchIdRef.current = batchId;
      pantauBatchServerDracin(batchId);
      return;
    }
    // Tidak ada batchId lokal (reload/browser baru): pulihkan batch
    // dracin terakhir dari server + snapshot episodenya, supaya form
    // dan panel hasil tidak kosong sesudah reload.
    // P0-3: bila draft lokal LEBIH BARU dari batch server terakhir
    // (mis. Part 2 sudah disusun sesudah batch lama selesai), draft
    // dipertahankan — pemulihan server hanya DITAWARKAN, tidak menimpa.
    void (async () => {
      try {
        // Tunggu muatan draft server dulu (maks 4 detik): draft yang
        // lebih baru dari batch tidak boleh ditimpa snapshot batch,
        // dan perbandingan waktunya butuh timestamp draft server.
        if (draftServerSiapRef.current) {
          await Promise.race([
            draftServerSiapRef.current.janji,
            new Promise((resolve) => window.setTimeout(resolve, 4000)),
          ]);
        }
        const res = await fetchBatchDracin('/api/dracin/batches', {
          headers: { Authorization: `Bearer ${authToken}` },
        }, 10_000);
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          // license_expired / pro_required tampil manusia, bukan kode mentah.
          if (data?.error === 'license_expired' || data?.error === 'pro_required') {
            tampilErrorDracin(pesanServerDracin(data, 'Drama Cina belum bisa dipakai.'), 'batch');
          }
          return;
        }
        const batch = data?.batches?.[0];
        if (!batch?.id || dracinBatchIdRef.current) return;
        const waktuBatch = waktuBatchDracin(batch);
        if (draftTersimpanPadaRef.current > 0 && waktuBatch > 0 && draftTersimpanPadaRef.current > waktuBatch) {
          setPemulihanServerDracin(batch);
          setDraftInfoDracin(`Draft lokal Anda (${new Date(draftTersimpanPadaRef.current).toLocaleString('id-ID')}) lebih baru dari batch server terakhir (${new Date(waktuBatch).toLocaleString('id-ID')}), jadi draft dipertahankan dan pemulihan server tidak menimpanya.`);
          return;
        }
        terapkanSnapshotServerDracin(batch);
      } catch { /* pemulihan opsional */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  // (i) Indikator progres header: batch/merge Dracin terdaftar sebagai
  // task 'dracin' (PAGE_META GenerationIndicator) selama berjalan,
  // sama untuk admin dan member; dilepas saat selesai/berhenti.
  const tugasHeaderDracinRef = useRef<string | null>(null);
  useEffect(() => {
    const berjalan = loadingOmniBatch || mergingBatch;
    if (berjalan && !tugasHeaderDracinRef.current) {
      tugasHeaderDracinRef.current = startGenerationTask({
        page: 'dracin',
        model: `Drama Cina · Episode ${dracinEpisode}`,
        prompt: dracinCerita?.judul || 'Drama Cina',
        provider: 'ARKX Nxbot',
      });
    }
    if (!berjalan && tugasHeaderDracinRef.current) {
      removeActiveTask(tugasHeaderDracinRef.current);
      tugasHeaderDracinRef.current = null;
    }
  }, [loadingOmniBatch, mergingBatch, dracinEpisode, dracinCerita]);
  useEffect(() => () => {
    if (tugasHeaderDracinRef.current) removeActiveTask(tugasHeaderDracinRef.current);
  }, []);

  // Tokoh cast yang belum punya sheet/foto referensi terpasang —
  // diperingatkan jelas sebelum generate, bukan diam-diam tanpa referensi.
  const mediaSaatIniDracin = hitungMediaDracin(
    dracinScenes,
    omniKarakterFoto ? fotoManualPerTokohDracin(FOTO_MANUAL_PLACEHOLDER_DRACIN) : {},
  );
  const sheetKurangDracin = omniScenes.length ? mediaSaatIniDracin.kurang : [];
  const totalEpisodeDracin = omniScenes.length * hargaSatuanDracin;
  const saldoKurangDracin = !gratisEpisodeDracin && dracinWallet && dracinWallet.balance < totalEpisodeDracin
    ? totalEpisodeDracin - dracinWallet.balance
    : 0;

  // (g) Caption + hashtag siap posting dari cerita/scene episode ini.
  const captionPostingDracin = (() => {
    if (!dracinCerita) return '';
    const hook = dracinCerita.hook || dracinScenes[0]?.lines?.[0]?.text || dracinCerita.sinopsis;
    const cliff = dracinRencana?.cliffhangerAkhir ? gantiPlaceholderTokoh(dracinRencana.cliffhangerAkhir, dracinTokoh) : '';
    const kataTag = [dracinCerita.trope, dracinCerita.genre]
      .flatMap((x) => String(x || '').split(/[^\p{L}\p{N}]+/u))
      .filter((x) => x.length >= 3)
      .slice(0, 4)
      .map((x) => `#${x.charAt(0).toUpperCase()}${x.slice(1)}`);
    const tags = [...new Set(['#DramaCina', '#Dracin', '#DramaIndonesia', '#DramaPendek', '#FYP', ...kataTag, `#Part${dracinEpisode}`])].join(' ');
    return [
      `${dracinCerita.judul} — Part ${dracinEpisode}`,
      hook ? `"${gantiPlaceholderTokoh(String(hook), dracinTokoh)}"` : '',
      dracinCerita.sinopsis,
      cliff ? `Akhirnya… ${cliff} Lanjut Part ${dracinEpisode + 1}?` : `Lanjut Part ${dracinEpisode + 1}? Tulis di komentar!`,
      tags,
    ].filter(Boolean).join('\n\n');
  })();

  // Error inline dekat aksi asal error (selain banner atas): di mobile
  // member sering jauh dari banner saat menekan tombol langkah bawah.
  const errorDekatDracin = (area: AreaErrorDracin) => (
    appError && appErrorArea === area ? (
      <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 break-words">{appError}</p>
    ) : null
  );

  return (
    <PageContent>
      <PageHeader
        eyebrow="Drama Pendek Indonesia ala Dracin · 6 scene × 15 detik"
        title="Drama Cina Versi Indonesia"
        desc="Alur drama Cina TikTok/Reels versi Indonesia: tokoh & latar Indonesia, dialog + narasi voice over Bahasa Indonesia, hook penghinaan, turn tiap scene, cliffhanger Part 2. 6 scene × 15 detik = 1 episode 90 detik (Omni Flash 1.2)."
        actions={
          <button
            type="button"
            onClick={() => { void loadAiStatus(); setAiSettingsOpen(true); }}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-bold transition-all border-amber-200 bg-amber-50 text-amber-700"
            title={aiServer.configured ? 'Kunci Gemini server aktif — fitur generasi siap' : 'Kunci Gemini server belum diisi admin'}
          >
            <KeyRound className="w-4 h-4" />
            {aiServer.configured ? 'Gemini: Aktif' : 'Gemini: Belum aktif'}
          </button>
        }
      />

      {appError && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700 shadow-sm">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="text-sm font-medium">{appError}</p>
        </div>
      )}

      {(sisaKuotaGeminiDracin != null || draftInfoDracin) && (
        <div className="rounded-xl border border-border bg-surface px-4 py-3 text-xs text-muted-foreground leading-relaxed space-y-1">
          {sisaKuotaGeminiDracin != null && (
            <p>Sisa kuota Gemini hari ini: <strong className="text-foreground">{sisaKuotaGeminiDracin} dari {aiDailyCap} panggilan</strong> (terpakai {aiUsed}).</p>
          )}
          {draftInfoDracin && <p>{draftInfoDracin}</p>}
          {pemulihanServerDracin && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="font-bold text-foreground">Ada batch server yang lebih lama dari draft Anda.</span>
              <button type="button" onClick={() => terapkanSnapshotServerDracin(pemulihanServerDracin)} className="rounded-lg border border-indigo-300 bg-card px-3 py-1.5 font-bold text-indigo-700 hover:bg-primary/10">Pakai hasil server (timpa draft)</button>
              <button type="button" onClick={() => setPemulihanServerDracin(null)} className="rounded-lg border border-border bg-card px-3 py-1.5 font-bold text-muted-foreground hover:bg-surface">Pertahankan draft saya</button>
            </div>
          )}
        </div>
      )}
      {geminiBerjalan && (
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-3 rounded-xl border border-indigo-100 bg-primary/10 px-4 py-3 text-xs text-indigo-800">
          <span className="inline-flex items-center gap-2 font-bold"><Loader2 className="h-4 w-4 animate-spin" />{dracinStatus || 'Memanggil Gemini…'}</span>
          <button type="button" onClick={batalkanGeminiDracin} className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-bold text-rose-700 hover:bg-rose-50">Batalkan panggilan Gemini</button>
          <span className="text-indigo-700/80">Batal menghentikan penantian di halaman ini; bila permintaan sudah sampai server, kuota mungkin tetap terpakai.</span>
        </div>
      )}

      <div className="space-y-6">
        <div className="workspace-panel bg-card border border-border rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-100 text-xs font-bold mb-4">NEXABOT · OMNI FLASH 1.2</div>
              <h2 className="text-2xl font-bold text-foreground mb-2">Drama Cina versi Indonesia · 1 episode 90 detik.</h2>
              <p className="text-sm font-medium text-muted-foreground leading-relaxed">Ketik kata kunci atau pilih trope, pilih 1 dari 10 judul teratas, lalu ikuti langkahnya. Ceritanya hidup: dihina di scene 1, bukti berbalik di tengah, cliffhanger di akhir — lanjut Part 2 kapan saja.</p>
            </div>
            <div className="shrink-0 rounded-xl bg-primary/10 border border-indigo-100 px-5 py-3 text-center">
              <div className="text-3xl font-extrabold text-indigo-700">15<span className="text-sm ml-1">detik</span></div>
              <div className="text-xs font-semibold text-indigo-500 mt-1">per scene · 6 scene</div>
            </div>
          </div>

          <div className="bg-surface border border-border rounded-xl px-4 py-3 mb-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span><strong className="text-foreground">Model:</strong> <code>ARKX Nxbot · Omni Flash 1.2</code></span>
            <span><strong className="text-foreground">API:</strong> Relay ARKX Nxbot (t2v/i2v)</span>
            <span><strong className="text-foreground">Output:</strong> MP4 {labelFinishingDracin} · kompres tajam · bersih tanpa watermark · audio native + subtitle Indonesia terbakar</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-6">
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Format Video</span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Format Video">
                {([['9:16', 'Vertikal 9:16 · Reels / Shorts'], ['16:9', 'Landscape 16:9 · YouTube']] as const).map(([nilai, label]) => (
                  <button
                    key={nilai}
                    type="button"
                    role="radio"
                    aria-checked={omniAspectRatio === nilai}
                    disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                    onClick={() => pilihRasioDracin(nilai)}
                    className={`touch-manipulation rounded-xl border px-4 py-3 text-sm font-bold transition disabled:opacity-50 ${omniAspectRatio === nilai ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-border bg-surface text-foreground hover:bg-secondary'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Episode</span>
              <p className="bg-surface border border-border rounded-xl px-4 py-3.5 text-foreground font-bold">6 scene × 15 detik = 90 detik per episode</p>
              <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">Dialog + narasi voice over Bahasa Indonesia{subtitleDracin ? ', subtitle Indonesia terbakar' : ', tanpa subtitle'}.</p>
              <div className="flex items-center gap-2 mt-2.5" role="radiogroup" aria-label="Subtitle Drama Cina">
                <span className="text-xs font-bold text-muted-foreground">Subtitle</span>
                {([[true, 'Nyala'], [false, 'Mati']] as const).map(([nilai, label]) => (
                  <button
                    key={String(nilai)}
                    type="button"
                    role="radio"
                    aria-checked={subtitleDracin === nilai}
                    disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                    onClick={() => { setSubtitleDracin(nilai); try { localStorage.setItem('arkxHealthDracinSubtitle', nilai ? '1' : '0'); } catch {} }}
                    className={`touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${subtitleDracin === nilai ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-border bg-surface text-foreground hover:bg-secondary'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mb-5 space-y-6">
            {/* Langkah 1 — Kata kunci / trope, Langkah 2 — Pilih judul */}
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 1 · Kata Kunci / Trope</span>
              <label className="block mb-2"><span className="text-[11px] font-bold text-muted-foreground">Ketik contoh kata kunci (atau ketuk trope di bawah)</span><input type="text" value={kataKunciDracin} maxLength={BATAS_INPUT_DRACIN.kataKunci} onChange={e => setKataKunciDracin(e.target.value)} disabled={loadingDracin || loadingOmniBatch} placeholder="mis. istri dihina mertua ternyata pewaris" className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2.5 text-sm font-bold text-foreground" /></label>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {DRACIN_TROPE_KATALOG.map((t) => (
                  <button key={t.id} type="button" disabled={loadingDracin || loadingOmniBatch || mergingBatch} onClick={() => setKataKunciDracin(t.kataKunci)} className={`touch-manipulation rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${kataKunciDracin === t.kataKunci ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-border bg-surface text-foreground hover:bg-secondary'}`}>{t.label}</button>
                ))}
              </div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 2 · Pilih Judul (10 teratas)</span>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={buatIdeCeritaDracin} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-sm font-bold px-4 py-2.5">
                  {loadingDracin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {kataKunciDracin.trim() || judulSendiri.trim() || konsepSendiri.trim()
                    ? 'Carikan 10 judul teratas dari kata kunci saya'
                    : dracinCeritas.length ? 'Buat 10 judul baru' : 'Buat 10 judul teratas'}
                </button>
                {dracinCerita && <span className="inline-flex items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">Terpilih: {dracinCerita.judul}</span>}
              </div>
              {errorDekatDracin('ide')}
              <div className="mt-3 rounded-xl border border-dashed border-primary/50 bg-primary/10 p-3 space-y-2">
                <p className="text-xs font-bold text-indigo-800">Atau tulis cerita Anda sendiri</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Judul cerita saya</span><input type="text" value={judulSendiri} maxLength={BATAS_INPUT_DRACIN.judul} onChange={e => setJudulSendiri(e.target.value)} disabled={loadingDracin || loadingOmniBatch} placeholder="mis. Cinta di Kampung Halaman" className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm font-bold text-foreground" /></label>
                </div>
                <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Konsep / sinopsis saya (Bahasa Indonesia)</span><textarea value={konsepSendiri} maxLength={BATAS_INPUT_DRACIN.konsep} onChange={e => setKonsepSendiri(e.target.value)} disabled={loadingDracin || loadingOmniBatch} rows={3} placeholder="Tulis konsep Anda: siapa yang dihina, rahasia apa yang disembunyikan, balas dendamnya bagaimana. Dialog + narasi Bahasa Indonesia." className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground resize-y" /></label>
                <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Latar (EN, opsional)</span><input type="text" value={latarSendiri} maxLength={BATAS_INPUT_DRACIN.latar} onChange={e => setLatarSendiri(e.target.value)} disabled={loadingDracin || loadingOmniBatch} placeholder="Kosongkan untuk modern-day Indonesia, present day" className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground" /></label>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={buatJudulOtomatisDracin} disabled={loadingDracin || loadingOmniBatch} className="inline-flex touch-manipulation items-center gap-2 rounded-xl border border-indigo-200 bg-card hover:bg-primary/10 disabled:bg-secondary disabled:text-muted-foreground text-indigo-700 text-sm font-bold px-4 py-2.5">
                    {loadingDracin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    Judul otomatis dari Gemini
                  </button>
                  <button type="button" onClick={pakaiKonsepSendiriDracin} disabled={!judulSendiri.trim() || !konsepSendiri.trim() || loadingDracin || loadingOmniBatch} className="inline-flex touch-manipulation items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-sm font-bold px-4 py-2.5">Pakai judul &amp; konsep saya</button>
                </div>
                {errorDekatDracin('ceritaSendiri')}
                <p className="text-[11px] text-muted-foreground">Belum ada judul? Klik “Judul otomatis dari Gemini” — judul, konsep, dan latar terisi dari Gemini (benihnya dari isian di atas bila ada) dan tetap bisa diedit sebelum dipakai.</p>
              </div>
              {dracinCeritas.length > 0 && (
                <div className="grid gap-2 mt-3">
                  {dracinCeritas.map((cerita, idx) => {
                    const terpilih = Boolean(dracinCerita)
                      && dracinCerita!.judul === cerita.judul
                      && dracinCerita!.sinopsis === cerita.sinopsis;
                    return (
                      <div
                        key={`${cerita.judul}-${idx}`}
                        role="button"
                        tabIndex={loadingDracin || loadingOmniBatch || mergingBatch ? -1 : 0}
                        aria-pressed={terpilih}
                        aria-label={`${terpilih ? 'Cerita terpilih' : 'Pilih cerita ini'}: ${cerita.judul}`}
                        onClick={() => { if (!loadingDracin && !loadingOmniBatch && !mergingBatch) pilihCeritaDracin(cerita); }}
                        onKeyDown={(e) => { if (!loadingDracin && !loadingOmniBatch && !mergingBatch && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pilihCeritaDracin(cerita); } }}
                        className={`cursor-pointer touch-manipulation rounded-xl border p-3 transition ${terpilih ? 'border-primary/60 bg-primary/10 ring-2 ring-primary/30' : 'border-border bg-surface hover:border-primary/50 hover:bg-primary/10'} ${loadingDracin || loadingOmniBatch || mergingBatch ? 'pointer-events-none opacity-60' : ''}`}
                      >
                        <p className="text-sm font-extrabold text-foreground">{idx + 1}. {cerita.judul}</p>
                        <p className="text-[11px] font-bold text-indigo-600 mt-0.5">{cerita.trope || cerita.genre}</p>
                        {cerita.hook && <p className="text-xs text-foreground mt-1 leading-relaxed"><strong>Hook:</strong> {cerita.hook}</p>}
                        {cerita.janjiEmosi && <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed"><strong>Janji emosi:</strong> {cerita.janjiEmosi}</p>}
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{cerita.sinopsis}</p>
                        <span className="mt-2 inline-block text-xs font-bold text-indigo-600">{terpilih ? '✓ Judul terpilih — lanjut ke Langkah 3 Tokoh' : 'Ketuk untuk memilih judul ini'}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {/* Langkah 3 — Tokoh */}
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 3 · Tokoh Indonesia (maks 3)</span>
              <button type="button" onClick={buatTokohDracin} disabled={!dracinCerita || loadingDracin || loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-primary/10 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-sm font-bold px-4 py-2.5">
                {loadingDracin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {dracinTokoh.length ? 'Buat ulang karakter' : 'Buat karakter otomatis'}
              </button>
              {!dracinCerita && <p className="text-[11px] text-muted-foreground mt-1.5">Pilih judul dulu di langkah 2.</p>}
              {errorDekatDracin('tokoh')}
              {dracinCerita && (
                <div className="mt-3 rounded-xl border border-dashed border-primary/50 bg-primary/10 p-3 space-y-2">
                  <p className="text-xs font-bold text-indigo-800">Atau tambah tokoh dengan nama Anda sendiri</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Nama tokoh</span><input type="text" value={namaTokohManual} maxLength={BATAS_INPUT_DRACIN.namaTokoh} onChange={e => setNamaTokohManual(e.target.value)} disabled={loadingDracin || loadingOmniBatch || mergingBatch || dracinTokoh.length >= 3} placeholder="mis. Sari" className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm font-bold text-foreground" /></label>
                    <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Perannya</span><input type="text" value={peranTokohManual} maxLength={BATAS_INPUT_DRACIN.peranTokoh} onChange={e => setPeranTokohManual(e.target.value)} disabled={loadingDracin || loadingOmniBatch || mergingBatch || dracinTokoh.length >= 3} placeholder="mis. Gadis desa yang berani" className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground" /></label>
                  </div>
                  <button type="button" onClick={tambahTokohManualDracin} disabled={!namaTokohManual.trim() || dracinTokoh.length >= 3 || loadingDracin || loadingOmniBatch || mergingBatch} className="inline-flex touch-manipulation items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-sm font-bold px-4 py-2.5">Tambah tokoh sendiri{dracinTokoh.length >= 3 ? ' (maks 3)' : ''}</button>
                  {errorDekatDracin('tokohManual')}
                  <p className="text-[11px] text-muted-foreground">Penampilan dan outfit awalnya generik — lengkapi di kartu tokoh di bawah.</p>
                </div>
              )}
              {dracinTokoh.length > 0 && (
                <div className="grid gap-3 mt-3">
                  {dracinTokoh.map((tokoh) => (
                    <div key={tokoh.id} className="rounded-xl border border-border bg-surface p-3 grid gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Tokoh {tokoh.id}</span>
                        <button type="button" onClick={() => hapusTokohDracin(tokoh.id)} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="touch-manipulation shrink-0 rounded-lg border border-rose-200 bg-card px-2.5 py-1.5 text-[11px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50">Hapus tokoh</button>
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Nama</span><input type="text" value={tokoh.nama} maxLength={BATAS_INPUT_DRACIN.namaTokoh} onChange={e => ubahTokohDracin(tokoh.id, { nama: e.target.value })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm font-bold text-foreground" /></label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Peran</span><input type="text" value={tokoh.peran} maxLength={BATAS_INPUT_DRACIN.peranTokoh} onChange={e => ubahTokohDracin(tokoh.id, { peran: e.target.value })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground" /></label>
                        <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Umur</span><input type="number" min={1} max={99} maxLength={2} value={tokoh.umur || ''} onChange={e => ubahTokohDracin(tokoh.id, { umur: Number(e.target.value) || 0 })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground" /></label>
                      </div>
                      <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Sifat (pisah dengan koma)</span><input type="text" value={tokoh.sifat.join(', ')} maxLength={BATAS_INPUT_DRACIN.sifatTokoh} onChange={e => ubahTokohDracin(tokoh.id, { sifat: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground" /></label>
                      <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Penampilan (EN, untuk image generator)</span><textarea value={tokoh.penampilanEn} maxLength={BATAS_INPUT_DRACIN.penampilanTokoh} onChange={e => ubahTokohDracin(tokoh.id, { penampilanEn: e.target.value })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground resize-y min-h-[64px]" /></label>
                      <label className="block"><span className="text-[11px] font-bold text-muted-foreground">Outfit (EN, untuk image generator)</span><textarea value={tokoh.outfitEn} maxLength={BATAS_INPUT_DRACIN.outfitTokoh} onChange={e => ubahTokohDracin(tokoh.id, { outfitEn: e.target.value })} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground resize-y min-h-[64px]" /></label>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* Langkah 4 — Rencana episode */}
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 4 · Rencana Episode & Prompt Video (arc 6 scene)</span>
              <button type="button" onClick={buatSceneDracin} disabled={!dracinCerita || dracinTokoh.length < 2 || loadingDracin || loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-sm font-bold px-4 py-2.5">
                {loadingDracin ? <Loader2 className="w-4 h-4 animate-spin" /> : <List className="w-4 h-4" />}
                {loadingDracin ? (dracinStatus || 'Menyusun…') : dracinScenes.length ? 'Buat ulang rencana & prompt 6 scene' : 'Buat rencana episode & prompt 6 scene'}
              </button>
              {dracinCerita && dracinTokoh.length < 2 && (
                <p role="alert" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-800">Langkah 4 terkunci: butuh minimal 2 tokoh untuk drama konfrontasi — sekarang baru {dracinTokoh.length} tokoh. Tambah/buat tokoh lagi di Langkah 3 dulu.</p>
              )}
              {dracinPromptError && !loadingDracin && (
                <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 break-words">{dracinPromptError}</p>
              )}
              {dracinRencana && (
                <div className="mt-2 rounded-xl border border-indigo-100 bg-primary/10 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p>Inti cerita: <strong className="text-foreground">{gantiPlaceholderTokoh(dracinRencana.logline, dracinTokoh)}</strong></p>
                  {dracinRencana.penghinaan && <p className="mt-1"><strong className="text-foreground">Penghinaan:</strong> {gantiPlaceholderTokoh(dracinRencana.penghinaan, dracinTokoh)}</p>}
                  {dracinRencana.lukaTokoh && <p className="mt-1"><strong className="text-foreground">Luka tokoh:</strong> {gantiPlaceholderTokoh(dracinRencana.lukaTokoh, dracinTokoh)}</p>}
                  {dracinRencana.rahasia && <p className="mt-1"><strong className="text-foreground">Rahasia (penonton tahu duluan):</strong> {gantiPlaceholderTokoh(dracinRencana.rahasia, dracinTokoh)}</p>}
                  {dracinRencana.musuhDekat && <p className="mt-1"><strong className="text-foreground">Musuh dekat:</strong> {gantiPlaceholderTokoh(dracinRencana.musuhDekat, dracinTokoh)}</p>}
                  {dracinRencana.acaraTenggat && <p className="mt-1"><strong className="text-foreground">Acara tenggat:</strong> {gantiPlaceholderTokoh(dracinRencana.acaraTenggat, dracinTokoh)}</p>}
                  {dracinRencana.janjiCerita && <p className="mt-1"><strong className="text-foreground">Janji cerita:</strong> {gantiPlaceholderTokoh(dracinRencana.janjiCerita, dracinTokoh)}</p>}
                  {dracinRencana.taruhan && <p className="mt-1"><strong className="text-foreground">Taruhan:</strong> {gantiPlaceholderTokoh(dracinRencana.taruhan, dracinTokoh)}</p>}
                  {dracinRencana.cliffhangerAkhir && <p className="mt-1"><strong className="text-foreground">Cliffhanger Part 2:</strong> {gantiPlaceholderTokoh(dracinRencana.cliffhangerAkhir, dracinTokoh)}</p>}
                  <div className="mt-2 grid gap-1">
                    {dracinRencana.scenes.map((sc) => (
                      <p key={sc.no}><strong className="text-foreground">Scene {sc.no} · {sc.purpose}</strong> — emosi: {gantiPlaceholderTokoh(sc.emosi, dracinTokoh)}; aksi: {gantiPlaceholderTokoh(sc.aksi, dracinTokoh)}; turn: {gantiPlaceholderTokoh(sc.turn, dracinTokoh)}</p>
                    ))}
                  </div>
                </div>
              )}
              {dracinScenes.length > 0 && (
                <div className="grid gap-3 mt-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <p className="text-sm font-extrabold text-foreground flex items-center gap-2"><Check className="w-4 h-4 text-emerald-600" /> {dracinScenes.length} scene siap dicopy · Episode {dracinEpisode}</p>
                      <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">Cerita, tokoh, rencana, dan prompt scene tersimpan lokal di browser ini (bukan di server) — pindah perangkat/browser berarti mulai lagi. Video per scene dibuat dan disimpan di server.</p>
                    </div>
                    <CopyButton
                      text={omniScenes.map(s2 => `Scene ${s2.scene} (${s2.role} · 15 detik)\nNarasi: ${s2.voiceover}\nVisual: ${s2.visual}\nVideo Prompt: ${s2.video_prompt}`).join('\n\n---\n\n')}
                      label="Copy Semua Scene"
                      className="inline-flex items-center justify-center gap-2 bg-secondary hover:bg-secondary text-foreground px-4 py-2.5 rounded-xl text-xs font-bold transition-colors shadow-sm shrink-0"
                    />
                  </div>
                  {dracinScenes.map((scene, idx) => {
                    const lokasi = dracinLokasi.find((l) => l.id === scene.locationId);
                    return (
                      <div key={scene.no} className="rounded-xl border border-border bg-surface p-3">
                        <p className="text-sm font-extrabold text-foreground">Scene {scene.no} · {scene.purpose}</p>
                        <p className="text-[11px] font-bold text-indigo-600 mt-0.5">Lokasi: {lokasi?.nama || scene.locationId}</p>
                        <label className="block mt-2"><span className="text-[11px] font-bold text-muted-foreground">Beat / prompt scene (bisa diedit sebelum bayar)</span>
                          <textarea value={scene.beat} maxLength={BATAS_INPUT_DRACIN.beatScene} disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                            onChange={e => ubahSceneDracin(scene.no, { beat: e.target.value })}
                            className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground resize-y min-h-[56px]" /></label>
                        {(scene.emosi || scene.aksi || scene.turn) && <p className="text-[11px] text-indigo-700 mt-1 leading-relaxed">Emosi: {gantiPlaceholderTokoh(scene.emosi || '', dracinTokoh)} · Aksi: {gantiPlaceholderTokoh(scene.aksi || '', dracinTokoh)} · Turn: {gantiPlaceholderTokoh(scene.turn || '', dracinTokoh)}</p>}
                        {(scene.narasi || []).map((n, i) => (
                          <label key={`n${i}`} className="block mt-2"><span className="text-[11px] font-bold text-amber-700">Narator ({n.start}–{n.end} dtk) — bisa diedit</span>
                            <textarea value={n.text} maxLength={BATAS_INPUT_DRACIN.narasiScene} disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                              onChange={e => ubahSceneDracin(scene.no, { narasi: (scene.narasi || []).map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
                              className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground resize-y" /></label>
                        ))}
                        <div className="mt-2 space-y-1">
                          {scene.beats.map((b, i) => (
                            <p key={i} className="text-xs text-muted-foreground leading-relaxed"><span className="font-mono font-bold text-foreground">{Number.isInteger(b.start) ? b.start : b.start.toFixed(1)}–{Number.isInteger(b.end) ? b.end : b.end.toFixed(1)} dtk:</span> {gantiPlaceholderTokoh(b.en, dracinTokoh)}</p>
                          ))}
                        </div>
                        {scene.lines.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {scene.lines.map((l, i) => {
                              const pembicara = dracinTokoh.find((t) => t.id === l.who);
                              return (
                                <label key={i} className="block"><span className="text-[11px] font-bold text-indigo-700">Dialog {pembicara ? pembicara.nama : l.who} ({l.start}–{l.end} dtk) — bisa diedit sebelum bayar</span>
                                  <textarea value={l.text} maxLength={BATAS_INPUT_DRACIN.dialogScene} disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                                    onChange={e => ubahSceneDracin(scene.no, { lines: scene.lines.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
                                    className="mt-1 w-full bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground resize-y" /></label>
                              );
                            })}
                          </div>
                        )}
                        <div className="mt-2"><CopyButton text={susunPromptVideoDracinBaru(scene, lokasi, dracinTokoh, omniAspectRatio, referensiTerkirimDracin(scene.cast, mediaSaatIniDracin.mediaByScene[idx]))} label={`Copy prompt scene ${scene.no}`} className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2 rounded-xl" /></div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {captionPostingDracin && dracinScenes.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-sm font-extrabold text-emerald-900">Caption + hashtag siap posting</p>
                <textarea readOnly value={captionPostingDracin} rows={7} aria-label="Caption dan hashtag siap posting"
                  className="mt-2 w-full bg-card border border-emerald-200 rounded-lg px-3 py-2 text-xs text-foreground resize-y" />
                <div className="mt-2"><CopyButton text={captionPostingDracin} label="Salin caption + hashtag" className="inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-xl" /></div>
              </div>
            )}
            {/* Langkah 5b — Pengaturan + foto referensi */}
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 5 · Character Sheet & Foto Referensi — Pengaturan</span>
              <p className="text-xs text-muted-foreground leading-relaxed">Tetap 6 scene × 15 detik = 90 detik per episode. Format video mengikuti pilihan di atas ({omniAspectRatio}). Dialog + narasi voice over Bahasa Indonesia, musik dramatis lembut, satu pembicara dalam satu waktu.</p>
              <div className="mt-3">
                <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Foto Karakter Konsisten (opsional)</span>
                {omniKarakterFoto ? (
                  <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <img src={omniKarakterPreview} alt="Foto karakter referensi" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-foreground">{omniKarakterFoto.name}</p>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">{omniKarakterFotoUntuk
                          ? 'Foto ini hanya ditempel ke scene yang menampilkan tokoh pemiliknya.'
                          : 'Foto ini ditempel ke semua scene untuk semua tokoh cast (pilihan Semua scene).'}</p>
                      </div>
                      <button type="button" onClick={() => pilihOmniKarakterFoto(null)} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="shrink-0 touch-manipulation rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-surface disabled:opacity-50">Hapus</button>
                    </div>
                    <div>
                      <span className="block text-[11px] font-bold text-muted-foreground mb-1.5">Foto ini milik tokoh:</span>
                      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Pemilik foto karakter">
                        <button
                          type="button" role="radio" aria-checked={omniKarakterFotoUntuk === ''}
                          disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                          onClick={() => setOmniKarakterFotoUntuk('')}
                          className={`touch-manipulation rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${omniKarakterFotoUntuk === '' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-card text-muted-foreground hover:bg-surface'}`}
                        >
                          Semua scene
                        </button>
                        {dracinTokoh.map((t) => (
                          <button
                            key={t.id}
                            type="button" role="radio" aria-checked={omniKarakterFotoUntuk === t.id}
                            disabled={loadingDracin || loadingOmniBatch || mergingBatch}
                            onClick={() => setOmniKarakterFotoUntuk(t.id)}
                            className={`touch-manipulation rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${omniKarakterFotoUntuk === t.id ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-card text-muted-foreground hover:bg-surface'}`}
                          >
                            {t.nama || t.id}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border bg-surface px-4 py-3 hover:border-primary/50">
                    <Upload className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <span>
                      <span className="block text-sm font-bold text-foreground">Upload foto karakter</span>
                      <span className="block text-[11px] text-muted-foreground leading-relaxed">Satu foto wajah/karakter jelas, lalu pilih tokoh pemiliknya. Tanpa foto, karakter dibuat bebas oleh AI.</span>
                    </span>
                    <input type="file" accept="image/*" className="hidden" disabled={loadingDracin || loadingOmniBatch || mergingBatch} onChange={e => pilihOmniKarakterFoto(e.target.files?.[0] || null)} />
                  </label>
                )}
                {errorDekatDracin('fotoKarakter')}
              </div>
            </div>
            {/* Langkah 5 — Character sheet */}
            <div>
              <span className="block text-xs font-bold text-muted-foreground mb-2 uppercase tracking-wider">Langkah 5 · Character Sheet (lanjutan)</span>
              {dracinTokoh.length > 0 && (
                <div className="mb-3 rounded-xl border border-indigo-100 bg-primary/10 p-3">
                  <p className="text-sm font-extrabold text-foreground">Foto wajah referensi per tokoh (opsional)</p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-0.5">Upload foto wajah buatanmu sendiri untuk tiap tokoh sebelum generate sheet — sheet dibuat dengan wajah yang sama, pose/outfit mengikuti tokohnya. Tanpa foto, wajah dibuat bebas oleh AI seperti biasa. Upload gratis; biaya generate sheet tidak berubah. Ganti/hapus foto membuat sheet lama tokoh itu tidak berlaku lagi.</p>
                  <div className="grid gap-2 mt-2">
                    {dracinTokoh.map((tokoh) => {
                      const ref = dracinReferensiWajah[tokoh.id];
                      return (
                        <div key={tokoh.id} className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
                          {ref?.url
                            ? <img src={ref.url} alt={`Foto wajah referensi ${tokoh.nama}`} className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                            : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-surface text-muted-foreground"><ImageIcon className="h-5 w-5" /></span>}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-foreground">{tokoh.nama}</p>
                            <p className="text-[11px] text-muted-foreground leading-relaxed">{ref?.loading
                              ? 'Mengunggah foto wajah…'
                              : ref?.url
                                ? 'Wajah referensi terpasang — sheet berikutnya memakai wajah ini.'
                                : 'Belum ada foto wajah — sheet dibuat bebas oleh AI.'}</p>
                            {ref?.error && <p className="text-[11px] text-rose-600 leading-relaxed">{ref.error}</p>}
                          </div>
                          <label className={`shrink-0 touch-manipulation rounded-lg border border-indigo-300 bg-white px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 ${ref?.loading || loadingDracin || loadingOmniBatch || mergingBatch ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}>
                            {ref?.loading ? 'Mengunggah…' : ref?.url ? 'Ganti foto' : 'Upload foto wajah'}
                            <input type="file" accept="image/*" className="hidden" disabled={ref?.loading || loadingDracin || loadingOmniBatch || mergingBatch} onChange={e => { void pilihReferensiWajahDracin(tokoh, e.target.files?.[0] || null); e.target.value = ''; }} />
                          </label>
                          {ref?.url && (
                            <button type="button" onClick={() => void pilihReferensiWajahDracin(tokoh, null)} disabled={ref?.loading || loadingDracin || loadingOmniBatch || mergingBatch} className="shrink-0 touch-manipulation rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-surface disabled:opacity-50">Hapus</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <button type="button" onClick={buatSheetDracin} disabled={!dracinTokoh.length || loadingDracin} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-primary/10 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-sm font-bold px-4 py-2.5">
                <ImageIcon className="w-4 h-4" />
                {dracinSheets.length ? 'Buat ulang prompt sheet' : 'Buat prompt character sheet'}
              </button>
              <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">Satu prompt untuk satu gambar 16:9 per karakter. Sheet yang sudah jadi otomatis terpasang sebagai foto referensi tokohnya saat generate episode (bisa dilepas per tokoh).</p>
              <p className="text-[11px] font-bold text-foreground mt-1.5 leading-relaxed">
                Biaya generate sheet: {gratisSheetDracin ? labelGratisDracin : `${formatRupiahDracin(hargaSatuanDracin)} per tokoh`}
                {authToken && <> · Saldo ARKX Nxbot Anda: {dracinWallet ? formatRupiahDracin(dracinWallet.balance) : dracinWalletMemuat ? 'memuat…' : 'belum terbaca'}</>}
              </p>
              {errorDekatDracin('sheet')}
              {dracinSheets.length > 0 && (
                <div className="grid gap-2 mt-3">
                  {dracinSheets.map(({ tokoh, prompt }) => (
                    <div key={tokoh.id} className="rounded-xl border border-border bg-surface p-3">
                      <p className="text-sm font-extrabold text-foreground">{tokoh.nama}</p>
                      <p className="text-xs text-emerald-700 font-mono bg-emerald-50 p-3 rounded-xl border border-emerald-500/30 leading-relaxed mt-2 whitespace-pre-wrap">{prompt}</p>
                      {dracinSheetImages[tokoh.id]?.url && (
                        <img src={dracinSheetImages[tokoh.id]!.url} alt={`Character sheet ${tokoh.nama}`} className="mt-2 w-full rounded-lg border border-border" />
                      )}
                      {dracinSheetImages[tokoh.id]?.error && <p className="mt-1 text-[11px] text-rose-600">{dracinSheetImages[tokoh.id]!.error}</p>}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <CopyButton text={prompt} label={`Copy prompt ${tokoh.nama}`} className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2 rounded-xl" />
                        <button type="button" onClick={() => void buatGambarSheetDracin(tokoh, prompt)} disabled={dracinSheetImages[tokoh.id]?.loading || !authToken} className="inline-flex items-center gap-2 rounded-xl border border-indigo-300 bg-white hover:bg-indigo-50 disabled:opacity-50 text-indigo-700 text-xs font-bold px-4 py-2">
                          {dracinSheetImages[tokoh.id]?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                          {dracinSheetImages[tokoh.id]?.loading
                            ? (dracinSheetImages[tokoh.id]?.tahap || `Membuat sheet ${tokoh.nama}…`)
                            : `${dracinSheetImages[tokoh.id]?.error
                              ? 'Coba lagi'
                              : dracinSheetImages[tokoh.id]?.url ? 'Buat ulang gambar' : 'Generate sheet (ARKX Nxbot)'} · ${gratisSheetDracin ? 'Gratis' : formatRupiahDracin(hargaSatuanDracin)}`}
                        </button>
                        {dracinSheetImages[tokoh.id]?.url && (() => {
                          const tokohKini = dracinTokoh.find((t) => t.id === tokoh.id);
                          const sheetValid = Boolean(tokohKini)
                            && urlHttpsDracin(dracinSheetImages[tokoh.id]!.url)
                            && dracinSheetImages[tokoh.id]!.sidik === sidikSheetDracin(tokohKini!, urlReferensiWajahDracin(tokoh.id));
                          if (!sheetValid) {
                            return <span className="inline-flex items-center rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold px-4 py-2">Belum terpasang sebagai referensi (URL bukan https / tokoh berubah) — buat ulang gambar</span>;
                          }
                          const terpasang = !dracinReferensiNonaktif.includes(tokoh.id);
                          return (
                            <button
                              type="button"
                              aria-pressed={terpasang}
                              onClick={() => {
                                setDracinReferensiNonaktif((prev) => {
                                  const berikut = terpasang
                                    ? [...prev, tokoh.id]
                                    : prev.filter((x) => x !== tokoh.id);
                                  simpanSheetDracin(dracinSheetImages, berikut);
                                  return berikut;
                                });
                                setAppError('');
                              }}
                              className={`inline-flex items-center gap-2 rounded-xl border text-xs font-bold px-4 py-2 ${terpasang ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700' : 'border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-700'}`}
                            >
                              {terpasang
                                ? `✓ Referensi ${tokoh.nama} terpasang — ketuk untuk melepas`
                                : `Pakai sebagai foto referensi ${tokoh.nama}`}
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {loadingDracin && <div role="status" aria-live="polite" className="bg-primary/10 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{dracinStatus || 'Memproses…'}</p></div>}
          </div>

          <span className="block text-xs font-bold text-muted-foreground mt-4 mb-2 uppercase tracking-wider">Langkah 6 · Generate Episode (6 scene × 15 detik)</span>
          <button onClick={generateDracinBatch} disabled={loadingDracin || loadingOmniBatch || mergingBatch || omniScenes.length === 0} className="w-full mt-3 py-3 border border-indigo-200 bg-primary/10 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 font-bold rounded-xl flex items-center justify-center gap-2 transition-all">
            {loadingOmniBatch ? <Loader2 className="w-5 h-5 animate-spin" /> : <Video className="w-5 h-5" />}
            {loadingOmniBatch ? 'Membuat video per scene…' : omniScenes.length > 0 ? `Buat Video ${omniScenes.length} Scene · ${omniScenes.length * 15} Detik — Gabung Otomatis · ${gratisEpisodeDracin ? 'Gratis' : formatRupiahDracin(totalEpisodeDracin)}` : 'Buat prompt video Dracin dulu untuk membuat video'}
          </button>
          {errorDekatDracin('video')}
          {aiCallInfo && (
            <div role="status" aria-live="polite" className={`mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed ${aiCallInfo.status === 'ok' ? 'border-emerald-500/30 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
              {aiCallInfo.status === 'ok' ? (
                <>Model Gemini: <strong>{aiCallInfo.model}</strong> · selesai dalam <strong>{(aiCallInfo.ms / 1000).toFixed(1)} detik</strong>{aiCallInfo.dicoba.length > 1 ? <> · cadangan dipakai: {aiCallInfo.dicoba.join(' → ')}</> : null}</>
              ) : (
                <>Gagal. Model dicoba: <strong>{aiCallInfo.dicoba.join(' → ')}</strong>. Pesan asli: <span className="font-mono break-words">{aiCallInfo.pesan || 'tidak ada pesan'}</span></>
              )}
            </div>
          )}
          {(loadingOmniBatch || mergingBatch) && <div role="status" aria-live="polite" className="mt-4 bg-primary/10 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{omniBatchStatus || 'Memproses…'}{dracinBatchIdRef.current && !mergeLokalBerjalan && (loadingOmniBatch || mergingBatch) && <button type="button" onClick={() => void hentikanBatchDracin()} className="ml-2 inline-flex min-h-[28px] items-center rounded-lg border border-rose-300 bg-white px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50">Berhenti</button>}</p><p className="text-xs mt-2 leading-relaxed">{mergeLokalBerjalan
              ? 'Gabungan dibuat lokal di perangkat ini TANPA subtitle (subtitle hanya dari merge server) — jangan tutup tab sampai selesai, lalu unduh MP4-nya; hasil gabungan lokal tidak tersimpan di server.'
              : mergingBatch && !loadingOmniBatch
                ? 'Gabungan dibuat di server — setelah selesai hasilnya tersimpan di server dan bisa diunduh lagi setelah reload.'
                : 'Batch berjalan di server — tab boleh ditutup, progres tersimpan di server dan bisa disambung lagi setelah reload. Tiap scene dipotong sendiri; yang gagal otomatis direfund.'}</p></div>}
          <div className="mt-4 text-xs text-muted-foreground leading-relaxed space-y-2">
            <p>Video dibuat lewat <strong>relay ARKX Nxbot</strong> dengan kunci server; biayanya {gratisEpisodeDracin ? labelGratisDracin : `${formatRupiahDracin(hargaSatuanDracin)} per scene (${formatRupiahDracin(DRACIN_JUMLAH_SCENE * hargaSatuanDracin)} per episode 6 scene)`} dipotong dari saldo ARKX Nxbot Anda{authToken && dracinWallet ? ` (saldo Anda ${formatRupiahDracin(dracinWallet.balance)})` : ''}. Jika prompt video scene sudah dibuat, tombol utama otomatis membuat 1 video per scene berurutan lalu menggabungkannya jadi satu video (6 × 15 detik) via ffmpeg — gagal di satu scene tidak menggagalkan scene lain; saldo scene gagal dikembalikan otomatis. API key Gemini tidak perlu diisi — cerita &amp; prompt scene disusun lewat <button onClick={() => { void loadAiStatus(); setAiSettingsOpen(true); }} className="text-indigo-600 font-bold hover:text-indigo-800">relay server</button> dengan kunci milik admin (kuota harian per member).</p>
            <p>Setiap pembuatan video meminta konfirmasi dan memotong saldo satu kali; bila gagal, saldo dikembalikan otomatis. Video per scene dan gabungan server disimpan di server; bila gabungan dibuat lokal di perangkat ini (fallback saat merge server gagal), unduh MP4-nya karena gabungan lokal tidak tersimpan di server. <a href="https://nexabot.id/api-docs" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-bold hover:text-indigo-800">Dokumentasi ARKX Nxbot ↗</a></p>
          </div>
        </div>

        {omniBatch.length > 0 && <section className="bg-card border border-border rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Video per scene dan hasil gabungan">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
            <div>
              <h3 className="text-lg font-bold text-foreground flex items-center gap-2"><Video className="w-5 h-5 text-indigo-600" /> Video {omniBatch.length} scene → 1 video</h3>
              <p className="text-xs text-muted-foreground mt-1">{omniBatch.length} scene · {omniBatch.length * 15} detik bila digabung · 1 video = 1 potongan saldo ARKX Nxbot · gagal = otomatis kembali.</p>
            </div>
          </div>
          <div className="grid gap-2 mb-4">
            {omniBatch.map((b, i) => (
              <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-border px-4 py-2.5 bg-surface">
                <div className="flex items-center gap-2 min-w-[140px]">
                  {b.status === 'done' && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                  {b.status === 'running' && <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />}
                  {b.status === 'error' && <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                  {b.status === 'idle' && <span className="w-4 h-4 inline-block rounded-full border border-border shrink-0" />}
                  <span className="text-sm font-bold text-foreground">Scene {b.scene}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 bg-primary/10 border border-indigo-100 rounded px-2 py-0.5">{b.role}</span>
                </div>
                <div className="flex-1 min-w-0">
                  {b.status === 'error'
                    ? <p className="text-xs text-rose-600 break-words">{b.error}</p>
                    : b.status === 'done' && b.error
                      ? <p className="text-xs text-amber-700 break-words">{b.error}</p>
                      : <p className="text-xs text-muted-foreground truncate">{b.status === 'done' ? (b.perluFinishingUlang ? 'Selesai · klaim bersih lama belum terverifikasi skor template — finishing ulang disarankan' : `Job ${b.jobId || ''} · selesai · bersih tanpa watermark terverifikasi`) : b.status === 'running' ? (b.finishingUlang ? 'Finishing ulang watermark dari job asli…' : (b.error || 'Sedang dibuat ARKX Nxbot…')) : 'Menunggu giliran…'}</p>}
                </div>
                {b.status === 'done' && b.url && <a href={b.url} download={`dracin-scene-${b.scene}.mp4`} className="text-xs font-bold text-indigo-600 hover:text-indigo-800 shrink-0">Unduh MP4</a>}
                {b.status === 'done' && (
                  <button type="button" onClick={() => void finishingUlangScenes([i])} disabled={loadingOmniBatch || mergingBatch} className="text-xs font-bold text-amber-700 hover:text-amber-900 disabled:opacity-50 shrink-0">Finishing ulang watermark</button>
                )}
                {b.status === 'done' && (
                  <button type="button" onClick={() => void generateLagiSceneDracin(i)} disabled={loadingOmniBatch || mergingBatch} className="text-xs font-bold text-indigo-700 hover:text-indigo-900 disabled:opacity-50 shrink-0">Generate Lagi · {gratisEpisodeDracin ? labelGratisDracin : formatRupiahDracin(hargaSatuanDracin)}</button>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {omniBatch.some(b => b.status === 'error') && (
              <button onClick={retryFailedScenes} disabled={mergingBatch} className="inline-flex items-center gap-2 px-4 py-2.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-bold rounded-xl transition-colors">
                <Loader2 className={`w-4 h-4 ${loadingOmniBatch ? 'animate-spin' : 'hidden'}`} /> Ulangi Scene Gagal ({omniBatch.filter(b => b.status === 'error').length})
              </button>
            )}
            {omniBatch.some(b => b.status === 'done' && b.perluFinishingUlang) && (
              <button onClick={() => void finishingUlangScenes(omniBatch.map((b, i) => (b.status === 'done' && b.perluFinishingUlang ? i : -1)).filter((i) => i >= 0))} disabled={loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 px-4 py-2.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 text-xs font-bold rounded-xl transition-colors">
                Finishing ulang watermark ({omniBatch.filter(b => b.status === 'done' && b.perluFinishingUlang).length} scene · tanpa potong saldo)
              </button>
            )}
            <button
              onClick={() => void gabungkanBatchDracin()}
              disabled={loadingOmniBatch || mergingBatch || omniBatch.filter(b => b.status === 'done' && b.url).length < 2}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
            >
              {mergingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
              Gabungkan {omniBatch.filter(b => b.status === 'done' && b.url).length} Scene Jadi 1 Video ({omniBatch.filter(b => b.status === 'done' && b.url).length * 15} dtk)
            </button>
          </div>
          {errorDekatDracin('batch')}
          {omniMerged && (
            <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                <p className="text-sm font-bold text-emerald-800"><Check className="w-4 h-4 inline mr-1" />{omniMerged.lengkap
                  ? `Gabungan ${omniMerged.scenes} scene siap — ${omniMerged.scenes * 15} detik`
                  : `Gabungan sebagian ${omniMerged.scenes} dari ${DRACIN_JUMLAH_SCENE} scene siap — ${omniMerged.scenes * 15} detik, episode belum selesai`}</p>
                <a href={omniMerged.url} download={`dracin-anim-${omniMerged.scenes}-scene-${omniMerged.scenes * 15}detik.mp4`} className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition-colors"><Video className="w-4 h-4" /> Unduh MP4</a>
              </div>
              <div className="rounded-xl overflow-hidden bg-slate-900 border border-emerald-500/30 flex justify-center"><video src={omniMerged.url} controls playsInline preload="metadata" aria-label="Video gabungan semua scene" className="w-full max-h-[480px]" /></div>
              {omniMerged.perluVerifikasi && (
                <p className="text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-xl px-3 py-2 mt-2">Gabungan ini dibuat dari scene klaim-bersih lama yang belum terverifikasi skor template — bisa masih memuat watermark. Tekan Finishing ulang watermark; sesudah semua scene terverifikasi, gabungan dibuat ulang otomatis dari file bersih.</p>
              )}
              {omniBatch.some((b) => b.status === 'done' && /watermark/i.test(b.error || '')) && (
                <p className="text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-xl px-3 py-2 mt-2">Peringatan: ada scene yang watermark-nya belum berhasil dibersihkan otomatis (lihat catatan per scene di atas) — gabungan ini bisa masih memuat watermark di scene itu. Periksa pojok kanan-bawah sebelum diunggah.</p>
              )}
              {omniMerged.sumber === 'lokal' && (
                <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5">
                  <p className="text-xs font-bold text-amber-900">Gabungan lokal ini TANPA subtitle.</p>
                  <p className="text-[11px] text-amber-800/90 mt-1 leading-relaxed">Subtitle Indonesia terbakar hanya dibuat merge server. Gabungan lokal juga tidak tersimpan di server — unduh MP4-nya sekarang, atau buat versi lengkapnya di server (tanpa potong saldo).</p>
                  {dracinBatchIdRef.current && authToken && (
                    <button type="button" onClick={() => void gabungkanBatchDracin()} disabled={loadingOmniBatch || mergingBatch} className="mt-2 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-xs font-bold px-4 py-2.5">
                      {mergingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
                      Merge Ulang di Server (subtitle)
                    </button>
                  )}
                </div>
              )}
              <p className="text-[11px] text-emerald-800/80 mt-2">{omniMerged.sumber === 'lokal'
                ? 'Gabungan ini dibuat lokal di perangkat ini dan tidak tersimpan di server — unduh MP4-nya sekarang; menutup tab/reload menghilangkan gabungan lokal ini (video per scene tetap di server).'
                : 'Hasil gabungan disimpan di server — tetap bisa diunduh setelah tab ditutup.'}</p>
            </div>
          )}
          {omniMerged && !omniMerged.lengkap && (
            <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-bold text-amber-900">Episode {dracinEpisode} belum selesai — baru {omniMerged.scenes} dari {DRACIN_JUMLAH_SCENE} scene tergabung.</p>
              <p className="text-[11px] text-amber-800/80 mt-1 leading-relaxed">Ulangi scene yang gagal lalu gabungkan lagi. Tombol Lanjut Part muncul setelah 6 scene lengkap tergabung.</p>
            </div>
          )}
          {omniMerged?.lengkap && (
            <div className="mt-5 rounded-xl border border-indigo-200 bg-primary/10 p-4">
              <p className="text-sm font-bold text-indigo-900">Episode {dracinEpisode} selesai — cerita bisa lanjut ke Episode {dracinEpisode + 1}.</p>
              <p className="text-[11px] text-indigo-800/80 mt-1 leading-relaxed">Judul, tokoh, dan lokasi dikunci — Gemini merencanakan 6 scene baru yang lanjut dari frame akhir episode ini.</p>
              <button type="button" onClick={lanjutEpisodeDracin} disabled={loadingDracin || loadingOmniBatch || mergingBatch} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white text-xs font-bold px-4 py-2.5">
                {loadingDracin ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                {loadingDracin ? (dracinStatus || 'Menyusun…') : `Lanjut Part ${dracinEpisode + 1} / Episode Berikutnya`}
              </button>
              {errorDekatDracin('lanjut')}
            </div>
          )}
        </section>}

        {omniConfirmOpen && <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={event => { if (event.target === event.currentTarget) setOmniConfirmOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="dracin-confirm-title" aria-describedby="dracin-confirm-note" className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl p-6 sm:p-8 anim-zoom-in max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 mb-4"><h3 id="dracin-confirm-title" className="text-xl font-bold text-foreground">Konfirmasi generasi video</h3><button onClick={() => setOmniConfirmOpen(false)} aria-label="Tutup konfirmasi" className="p-1 rounded-lg text-muted-foreground hover:bg-secondary"><X className="w-5 h-5" /></button></div>
            <p id="dracin-confirm-note" className="text-sm text-muted-foreground leading-relaxed mb-5">Anda akan membuat <strong>{omniScenes.length} video (masing-masing {durasiPerVideoDracin} detik)</strong> lewat ARKX Nxbot, lalu menggabungkannya otomatis jadi <strong>satu video {omniScenes.length * durasiPerVideoDracin} detik</strong> via ffmpeg. Biaya episode ini <strong>{gratisEpisodeDracin ? labelGratisDracin : `${omniScenes.length} × ${formatRupiahDracin(hargaSatuanDracin)} = ${formatRupiahDracin(totalEpisodeDracin)}`}</strong> dipotong dari <strong>saldo ARKX Nxbot</strong> Anda per scene dan dikembalikan otomatis untuk scene yang gagal. Audio & lip sync berasal dari model video (Omni Flash 1.2) — tanpa TTS terpisah dan tanpa kuota Google untuk suara.</p>
            <dl className="bg-surface border border-border rounded-xl p-4 space-y-2 text-sm mb-5"><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Model</dt><dd className="font-bold text-foreground text-xs">ARKX Nxbot · Omni Flash 1.2</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Output</dt><dd className="font-bold text-foreground">{omniScenes.length} video · {omniScenes.length * durasiPerVideoDracin} detik (digabung jadi 1)</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Format</dt><dd className="font-bold text-foreground">{omniAspectRatio} · MP4 {labelFinishingDracin} kompres tajam</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Biaya episode</dt><dd className="font-bold text-foreground">{gratisEpisodeDracin ? labelGratisDracin : `${omniScenes.length} × ${formatRupiahDracin(hargaSatuanDracin)} = ${formatRupiahDracin(totalEpisodeDracin)}`}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Saldo ARKX Nxbot Anda</dt><dd className="font-bold text-foreground">{dracinWallet ? formatRupiahDracin(dracinWallet.balance) : dracinWalletMemuat ? 'memuat…' : 'belum terbaca'}</dd></div>{saldoKurangDracin > 0 && <div className="flex justify-between gap-3"><dt className="font-bold text-rose-700">Kekurangan saldo</dt><dd className="font-bold text-rose-700">{formatRupiahDracin(saldoKurangDracin)}</dd></div>}</dl>
            {sheetKurangDracin.length > 0 && (
              <p role="alert" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2.5 leading-relaxed mb-4">
                ⚠️ Character sheet belum terpasang untuk: {sheetKurangDracin.join(', ')}. Tanpa sheet, wajah/busana tokoh bisa berubah tiap scene dan emosi konfrontasi melemah. Buat sheet-nya dulu di Langkah 5, atau lanjut tetap tanpa referensi untuk tokoh itu.
              </p>
            )}
            {saldoKurangDracin > 0 && (
              <p role="alert" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2.5 leading-relaxed mb-4">
                Saldo ARKX Nxbot tidak cukup untuk episode ini: perlu {formatRupiahDracin(totalEpisodeDracin)}, saldo Anda {dracinWallet ? formatRupiahDracin(dracinWallet.balance) : '-'}, kurang {formatRupiahDracin(saldoKurangDracin)}. Top up dulu, atau aktifkan Paket Unlimited/Booster. Belum ada potongan.
              </p>
            )}
            {dracinConfirmError && saldoKurangDracin === 0 && (
              <p role="alert" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2.5 leading-relaxed mb-4">{dracinConfirmError}</p>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed mb-6">Topik dikirim ke ARKX Nxbot memakai kunci server. Tidak ada permintaan sebelum Anda menekan tombol lanjut di bawah, dan submit tidak diulang otomatis setelah job terbentuk.</p>
            <div className="flex flex-col sm:flex-row gap-3"><button onClick={() => setOmniConfirmOpen(false)} className="px-4 py-3 border border-border rounded-xl text-muted-foreground hover:bg-surface font-bold">Batal</button><button onClick={() => void confirmDracinBatch()} disabled={saldoKurangDracin > 0} className="flex-1 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-secondary disabled:text-muted-foreground text-white font-bold rounded-xl">{saldoKurangDracin > 0 ? `Saldo kurang ${formatRupiahDracin(saldoKurangDracin)}` : `Lanjutkan · Buat ${omniScenes.length} Scene · ${gratisEpisodeDracin ? 'Gratis' : formatRupiahDracin(totalEpisodeDracin)}`}</button></div>
          </section>
        </div>}
      </div>

      {aiSettingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={event => { if (event.target === event.currentTarget) setAiSettingsOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="ai-settings-title" className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl p-6 sm:p-8 anim-zoom-in max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 mb-3"><h2 id="ai-settings-title" className="text-xl font-bold text-foreground flex items-center gap-2"><KeyRound className="w-5 h-5 text-indigo-600" /> Pengaturan AI</h2><button onClick={() => setAiSettingsOpen(false)} aria-label="Tutup pengaturan AI" className="p-2 rounded-lg hover:bg-secondary text-muted-foreground"><X className="w-5 h-5" /></button></div>
            <p className="text-sm text-muted-foreground leading-relaxed mb-6">Cerita &amp; prompt scene dibuat lewat relay <code>/api/public/studio-ai</code> dengan kunci Gemini milik server — member tidak perlu (dan tidak bisa) menyimpan key sendiri. Refresh / login ulang tidak akan meminta isi key lagi.</p>
            {aiServer.loading ? (
              <div className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 text-xs text-muted-foreground text-center">Memeriksa status kunci server…</div>
            ) : aiServer.configured ? (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 leading-relaxed">✅ <b>Kunci Gemini server AKTIF</b>{aiDailyCap != null && <> — batas <b>{aiDailyCap} panggilan/hari</b> per member</>}{aiUsed != null && <> (hari ini kamu terpakai <b>{aiUsed}{aiDailyCap != null ? `/${aiDailyCap}` : ''}</b>)</>}. Fitur generasi siap dipakai.</div>
            ) : aiServer.configured === false ? (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 leading-relaxed">⚠️ <b>Kunci Gemini server BELUM diisi.</b> {pengaturanDikunci ? <>Minta admin menambahkan <code>"studio_gemini_key"</code> di <b>System Settings → AI Studio (Gemini)</b>.</> : <>Isi di <b>System Settings → AI Studio (Gemini)</b> supaya fitur generasi aktif untuk semua member Pro / Unlimited.</>}</div>
            ) : (
              <div className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 text-xs text-muted-foreground leading-relaxed">Tidak bisa menghubungi server untuk memeriksa status kunci. Coba muat ulang halaman.</div>
            )}
            {!pengaturanDikunci && <p className="-mt-2 mb-4 text-[11px] text-muted-foreground leading-relaxed">Kunci Gemini dikelola di <b>Admin → System Settings → AI Studio (Gemini)</b> — bukan di halaman ini. Halaman ini hanya memilih model.</p>}
            <form onSubmit={saveAiModel} className="space-y-4">
              <div><label htmlFor="gemini-model" className="block text-sm font-bold text-foreground mb-2">Model Gemini</label><input id="gemini-model" type="text" value={aiModel} maxLength={BATAS_INPUT_DRACIN.modelGemini} onChange={e => setAiModel(e.target.value)} disabled={pengaturanDikunci} placeholder="gemini-3.1-flash-lite" className="w-full border border-border rounded-xl px-4 py-3 text-foreground focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-primary/60 disabled:bg-secondary disabled:text-muted-foreground disabled:cursor-not-allowed" />{pengaturanDikunci && <p className="text-xs text-amber-700 mt-2 flex items-center gap-1"><Lock className="w-3.5 h-3.5" /> Model dikunci oleh admin: member tidak bisa mengubahnya.</p>}</div>
              <div className="rounded-xl bg-primary/10 border border-indigo-100 p-4 text-xs text-indigo-800 leading-relaxed">Prompt dan file yang Anda proses dikirim lewat relay server ke Google Gemini (kunci milik server, kuota dihitung per member per hari). Video dibuat oleh ARKX Nxbot memakai saldo ARKX Nxbot Anda.</div>
              <div className="flex flex-wrap gap-3 pt-2"><button type="submit" className="flex-1 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl">Simpan model</button><button type="button" onClick={() => setAiSettingsOpen(false)} className="px-4 py-3 border border-border rounded-xl text-muted-foreground hover:bg-surface font-semibold">Tutup</button></div>
            </form>
          </section>
        </div>
      )}
    </PageContent>
  );
}
